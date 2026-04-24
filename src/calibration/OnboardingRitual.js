// OnboardingRitual: state machine driving the 5-stage calibration.
// Subscribes to tracker:frame / tracker:lost from Phase 1 on the shared
// bus; emits calibration:{stage,sample,complete,failed}. Does not touch
// the DOM; does not import from tracking/ or hud/.
//
// Stage advancement is completion-based (not pure timer):
//   Stage 0 (Neutral):    min 4s AND face stable (yaw+pitch within ±5°
//                         of their 2s-window mean).
//   Stages 1-3 (sweep):   min 4s AND both extremes reached.
//     - Stage 1: yaw ≤ -20° AND yaw ≥ +20° at some point in the stage.
//     - Stage 2: pitch ≤ -15° AND pitch ≥ +15°.
//     - Stage 3: IOD ≤ 0.09  AND IOD ≥ 0.14.
//   Stage 4 (Confirmation): training promise resolves (or fails).
// All stages except 4 also honour a 15s safety cap — if coverage isn't
// complete by then we advance anyway with a console.warn.

const STAGES = [
  { index: 0, name: 'neutral',      sweepPeriod: 4000, axis: null },
  { index: 1, name: 'horizontal',   sweepPeriod: 6000, axis: 'x'  },
  { index: 2, name: 'vertical',     sweepPeriod: 6000, axis: 'y'  },
  { index: 3, name: 'depth',        sweepPeriod: 6000, axis: 'z'  },
  { index: 4, name: 'confirmation', sweepPeriod: 4000, axis: null },
];

const INITIAL_SETTLE_MS   = 1500;  // grace between first-face and Stage 0
const RECOVERY_SETTLE_MS  =  800;  // grace after face re-acquired mid-ritual
const NEUTRAL_WINDOW_MS   = 2000;  // sample only the last 2s of Stage 0
const MAX_FACE_LOST_MS    = 5000;  // cumulative outage before failure
const TRAINING_CAP_MS     = 10000; // from Stage-4 start before failure

const MIN_STAGE_MS        = 6000;  // every stage must run at least this long
const MAX_STAGE_MS        = 15000; // safety cap — advance anyway after this
const COVERAGE_HOLD_MS    = 1500;  // deliberate pause after coverage complete
const STABILITY_WINDOW_MS = 2000;  // rolling buffer used for Stage 0 stability
const STABILITY_TOL_RAD   = (5  * Math.PI) / 180;  // ±5°
const YAW_THRESHOLD_RAD   = (20 * Math.PI) / 180;  // ±20°
const PITCH_THRESHOLD_RAD = (15 * Math.PI) / 180;  // ±15°
const IOD_LOWER           = 0.09;
const IOD_UPPER           = 0.14;

export class OnboardingRitual {
  /**
   * @param {import('../core/EventBus.js').EventBus} bus
   * @param {import('./RegressionTrainer.js').RegressionTrainer} trainer
   */
  constructor(bus, trainer) {
    this._bus = bus;
    this._trainer = trainer;
    this._reset();
    // Pre-bound so we can cleanly unsubscribe in stop().
    this._onFrame = this._onFrame.bind(this);
    this._onLost  = this._onLost.bind(this);
  }

  start() {
    this._unsubFrame = this._bus.on('tracker:frame', this._onFrame);
    this._unsubLost  = this._bus.on('tracker:lost',  this._onLost);
  }

  stop() {
    this._unsubFrame?.();
    this._unsubLost?.();
  }

  _reset() {
    /** @type {'waiting' | 0 | 1 | 2 | 3 | 4 | 'done'} */
    this._state = 'waiting';
    this._stageStartTime = 0;        // ms (performance.now frame)
    this._resumeAt = 0;              // early-return until this timestamp
    /** @type {number | null} */
    this._lostAt = null;             // non-null while face is lost
    this._faceLostTotal = 0;
    /** @type {number[][]} */
    this._neutralSamples = [];
    /** @type {number[] | null} */
    this._neutral = null;
    /** @type {number[] | null} */
    this._firstFeature = null;
    this._trainingStarted = false;
    this._trainingCancelled = false;
    this._maxStageWarned = false;

    // Coverage tracking state — reset per stage in _advanceStage().
    /** @type {Array<{t:number, yaw:number, pitch:number}>} */
    this._stabilityBuffer = [];
    this._coverageLower = false;
    this._coverageUpper = false;
    this._coverageStable = false;
    /** @type {number | null} */
    this._coverageCompleteAt = null;
  }

  _onFrame(payload) {
    const { features, timestamp: now } = payload;

    // Initial state: first face ever seen -> schedule Stage 0 after settle.
    if (this._state === 'waiting') {
      this._firstFeature = flatten(features);
      this._state = 0;
      this._stageStartTime = now + INITIAL_SETTLE_MS;
      this._resumeAt = now + INITIAL_SETTLE_MS;
      return;
    }

    if (this._state === 'done') return;

    // Recovering from face loss: absorb outage + upcoming resettle into
    // stageStartTime so progress freezes naturally during the outage.
    if (this._lostAt !== null) {
      const outage = now - this._lostAt;
      this._faceLostTotal += outage;
      this._lostAt = null;
      if (this._faceLostTotal > MAX_FACE_LOST_MS) {
        this._fail('face lost too long');
        return;
      }
      this._stageStartTime += outage + RECOVERY_SETTLE_MS;
      this._resumeAt = now + RECOVERY_SETTLE_MS;
      return;
    }

    const stage = STAGES[this._state];
    const elapsed = now - this._stageStartTime;
    const progress = Math.min(1, Math.max(0, elapsed / MIN_STAGE_MS));

    // Coverage tracking runs only post-settle; during settle the flags stay
    // in their stage-initial state so the emitted payload still makes sense.
    let justHit = null;
    if (now >= this._resumeAt) {
      justHit = this._updateCoverage(stage, features, now);
    }

    this._bus.emit('calibration:stage', {
      stage: stage.index,
      name: stage.name,
      progress,
      coverage: this._buildCoveragePayload(stage, justHit),
    });

    // Still in a settle window? Skip sampling and advancement.
    if (now < this._resumeAt) return;

    if (stage.index === 0) {
      // Stage 0: collect neutral samples only during the last 2s.
      if (elapsed >= stage.sweepPeriod - NEUTRAL_WINDOW_MS) {
        this._neutralSamples.push(flatten(features));
      }
    } else if (stage.index >= 1 && stage.index <= 3) {
      // Stages 1-3: cosine sweep (cycles if stage extends past nominal
      // sweepPeriod); neutral-subtract; push to trainer.
      const target = -Math.sin((2 * Math.PI * elapsed) / stage.sweepPeriod);
      const raw = flatten(features);
      const normalized = raw.map((v, i) => v - this._neutral[i]);
      try {
        this._trainer.addSample(normalized, target, stage.axis);
      } catch (err) {
        this._fail(`addSample failed: ${err.message}`);
        return;
      }
      this._bus.emit('calibration:sample', {
        stage: stage.index,
        features: raw,
        target,
      });
    } else if (stage.index === 4) {
      // Stage 4: kick off training on entry; wait for resolution.
      if (!this._trainingStarted) {
        this._trainingStarted = true;
        this._runTraining();
      }
      if (elapsed > TRAINING_CAP_MS) {
        this._trainingCancelled = true;
        this._fail('training exceeded 10s cap');
      }
      return; // Stage 4 never auto-advances via the completion-based path.
    }

    if (this._shouldAdvance(stage, elapsed)) {
      this._advanceStage(now);
    }
  }

  _onLost() {
    if (this._state === 'waiting' || this._state === 'done') return;
    if (this._lostAt !== null) return; // already marked
    this._lostAt = performance.now();
  }

  /**
   * Update per-stage coverage flags and return 'lower' | 'upper' | 'stable'
   * on the single tick where a flag flips from false to true, else null.
   */
  _updateCoverage(stage, features, now) {
    if (stage.index === 0) {
      this._stabilityBuffer.push({
        t: now,
        yaw: features.rotation.yaw,
        pitch: features.rotation.pitch,
      });
      // Trim entries older than the stability window.
      while (
        this._stabilityBuffer.length > 0 &&
        this._stabilityBuffer[0].t < now - STABILITY_WINDOW_MS
      ) {
        this._stabilityBuffer.shift();
      }
      const wasStable = this._coverageStable;
      this._coverageStable = this._isStable();
      return this._coverageStable && !wasStable ? 'stable' : null;
    }

    if (stage.index >= 1 && stage.index <= 3) {
      const value =
        stage.index === 1 ? features.rotation.yaw
      : stage.index === 2 ? features.rotation.pitch
      : features.interocularDistance;
      const lo =
        stage.index === 1 ? -YAW_THRESHOLD_RAD
      : stage.index === 2 ? -PITCH_THRESHOLD_RAD
      : IOD_LOWER;
      const hi =
        stage.index === 1 ? YAW_THRESHOLD_RAD
      : stage.index === 2 ? PITCH_THRESHOLD_RAD
      : IOD_UPPER;

      const wasLower = this._coverageLower;
      const wasUpper = this._coverageUpper;
      if (value <= lo) this._coverageLower = true;
      if (value >= hi) this._coverageUpper = true;

      if (this._coverageLower && !wasLower) return 'lower';
      if (this._coverageUpper && !wasUpper) return 'upper';
    }

    return null;
  }

  _isStable() {
    const buf = this._stabilityBuffer;
    if (buf.length < 2) return false;
    const span = buf[buf.length - 1].t - buf[0].t;
    if (span < STABILITY_WINDOW_MS) return false;

    let yawSum = 0;
    let pitchSum = 0;
    for (const s of buf) {
      yawSum += s.yaw;
      pitchSum += s.pitch;
    }
    const yawMean = yawSum / buf.length;
    const pitchMean = pitchSum / buf.length;
    for (const s of buf) {
      if (Math.abs(s.yaw - yawMean) > STABILITY_TOL_RAD) return false;
      if (Math.abs(s.pitch - pitchMean) > STABILITY_TOL_RAD) return false;
    }
    return true;
  }

  _buildCoveragePayload(stage, justHit) {
    if (stage.index === 0) {
      return {
        type: 'neutral',
        stable: this._coverageStable,
        complete: this._coverageStable,
        justHit,
      };
    }
    if (stage.index >= 1 && stage.index <= 3) {
      return {
        type: 'sweep',
        lower: this._coverageLower,
        upper: this._coverageUpper,
        complete: this._coverageLower && this._coverageUpper,
        justHit,
      };
    }
    return {
      type: 'training',
      complete: false,
      justHit: null,
    };
  }

  _shouldAdvance(stage, elapsed) {
    if (elapsed < MIN_STAGE_MS) {
      this._coverageCompleteAt = null;
      return false;
    }

    if (elapsed >= MAX_STAGE_MS) {
      if (!this._maxStageWarned) {
        console.warn(
          `[ritual] stage ${stage.index} (${stage.name}) reached ${MAX_STAGE_MS}ms without coverage complete; advancing anyway`,
        );
        this._maxStageWarned = true;
      }
      return true;
    }

    const coverageMet =
      stage.index === 0
        ? this._coverageStable
        : this._coverageLower && this._coverageUpper;

    if (!coverageMet) {
      this._coverageCompleteAt = null;
      return false;
    }

    // Coverage met — enforce a 1.5 s deliberate hold before advancing so
    // the user feels the system acknowledge the gesture before the next
    // stage rushes in. The "Good. Hold for a moment." text in the UI
    // fires on the same coverage-complete edge.
    if (this._coverageCompleteAt === null) {
      this._coverageCompleteAt = performance.now();
      return false;
    }
    return (performance.now() - this._coverageCompleteAt) >= COVERAGE_HOLD_MS;
  }

  _advanceStage(now) {
    // Leaving Stage 0: compute the neutral feature vector.
    if (this._state === 0) {
      if (this._neutralSamples.length > 0) {
        this._neutral = meanOfVectors(this._neutralSamples);
      } else {
        console.warn(
          '[OnboardingRitual] no neutral samples; falling back to first feature',
        );
        this._neutral = this._firstFeature;
      }
    }
    this._state = /** @type {1|2|3|4} */ (this._state + 1);
    this._stageStartTime = now;

    // Reset per-stage coverage state for the new stage.
    this._stabilityBuffer.length = 0;
    this._coverageLower = false;
    this._coverageUpper = false;
    this._coverageStable = false;
    this._coverageCompleteAt = null;
    this._maxStageWarned = false;
  }

  async _runTraining() {
    try {
      const model = await this._trainer.train(this._neutral);
      if (this._trainingCancelled) return;
      this._bus.emit('calibration:complete', { model });
      this._state = 'done';
    } catch (err) {
      if (this._trainingCancelled) return;
      this._fail(`training error: ${err.message}`);
    }
  }

  _fail(reason) {
    this._bus.emit('calibration:failed', { reason });
    this._reset();
  }
}

function flatten(features) {
  return [
    features.interocularDistance,
    features.nose.x,
    features.nose.y,
    features.rotation.yaw,
    features.rotation.pitch,
  ];
}

function meanOfVectors(vectors) {
  const d = vectors[0].length;
  const sum = new Array(d).fill(0);
  for (const v of vectors) {
    for (let i = 0; i < d; i++) sum[i] += v[i];
  }
  return sum.map((s) => s / vectors.length);
}
