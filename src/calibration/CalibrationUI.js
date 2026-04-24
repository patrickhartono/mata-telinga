// Onboarding view: a standalone <canvas> + instruction text + face-lost
// indicator. Subscribes to tracker:* and calibration:* events from the
// bus; owns its own rAF loop so particles keep animating through face
// loss and Stage-4 training. Does not import from tracking/ or hud/.

import { ParticleField, ATTRACTION } from './ParticleField.js';

const STAGE_TEXT = {
  0: 'Look at the center. Breathe.',
  1: 'Slowly turn left, then right, then center.',
  2: 'Slowly look up, then down, then center.',
  3: 'Lean forward, then back, then return.',
  4: 'Data collected. Training your model…',
};

const STAGE_COMPLETE_TEXT = 'Good. Hold for a moment.';
const READY_TEXT          = 'Ready.';
const FAILED_TEXT         = 'Calibration failed. Starting over…';

// How long "Ready." is held on screen before the host fades out.
const READY_HOLD_MS = 1500;

const SWEEP_STAGES = new Set([1, 2, 3]);

// Smoothing factor for attraction lerp toward target k. Small = slower.
const K_LERP = 0.05;

// Fade-out duration when ritual completes (matches CSS transition).
const FADE_OUT_MS = 800;

// Text swap sequencing: fade out -> swap -> fade in.
const TEXT_SWAP_MS = 300;

// Per-stage indicator visual parameters.
const ARROW_FONT_PX   = 80;
const LABEL_FONT_PX   = 36;
const ARROW_EDGE_PAD  = 100;  // px from viewport edge for arrow placement
const LABEL_EDGE_PAD  = 200;  // px from viewport edge for "BACK"/"FORWARD"
const DIM_COLOR       = 'rgba(255, 255, 255, 0.12)';
const LIT_ALPHA       = 1.0;
const GLOW_COLOR      = 'rgba(255, 255, 255, 1)';
const LIT_SHADOW_BLUR = 30;
const PULSE_DECAY     = 0.92;  // per-frame multiplier; ~500 ms visible decay
const DOT_BASE_R      = 6;     // px
const DOT_PULSE_HZ    = 1.2;   // breathing cycle period ≈ 1.2 s

// Loading spinner (Stage 4) — three dots, offset-phase fade cycling.
const SPINNER_DOT_R   = 5;
const SPINNER_SPACING = 18;
const SPINNER_PERIOD  = 900;   // ms per full cycle

export class CalibrationUI {
  /**
   * @param {import('../core/EventBus.js').EventBus} bus
   * @param {HTMLElement} hostEl
   */
  constructor(bus, hostEl) {
    this._bus = bus;
    this._host = hostEl;

    this._host.style.cssText = [
      'position: fixed',
      'inset: 0',
      'opacity: 1',
      'transition: opacity 800ms ease',
      'pointer-events: none',
    ].join(';');

    this._canvas = document.createElement('canvas');
    this._canvas.width = window.innerWidth;
    this._canvas.height = window.innerHeight;
    this._canvas.style.cssText = [
      'position: fixed',
      'inset: 0',
      'width: 100vw',
      'height: 100vh',
      'display: block',
      'background: #000',
    ].join(';');
    this._ctx = this._canvas.getContext('2d');
    this._host.appendChild(this._canvas);

    this._instruction = this._makeTextEl({
      bottom: '12vh',
      color: 'rgba(220, 220, 220, 0.85)',
      transitionMs: 400,
    });
    this._host.appendChild(this._instruction);

    this._lostText = this._makeTextEl({
      top: '50%',
      color: 'rgba(220, 180, 180, 0.9)',
      transitionMs: 300,
      translateY: '-50%',
    });
    this._lostText.textContent = 'Return to view';
    this._host.appendChild(this._lostText);

    this._field = new ParticleField(this._canvas);
    this._currentStage = null;
    this._targetK = ATTRACTION.AMBIENT;
    this._currentK = ATTRACTION.AMBIENT;
    /** @type {{x:number, y:number} | null} */
    this._lastAnchor = null;
    this._running = false;
    this._lastFrameTime = 0;
    this._rafId = null;
    this._unsubs = [];

    // Coverage state mirrors what the ritual emits on calibration:stage.
    // type: 'sweep' | 'neutral' | 'training' | null
    this._coverage = emptyCoverage();
    // Per-extreme pulse intensities, 0..1, decay per frame.
    this._pulses = { lower: 0, upper: 0, stable: 0 };
    // Tracks the previous tick's coverage.complete so we can fire STATE A
    // (text swap to "Good. Hold for a moment.") exactly on the false→true
    // edge within a sweep stage.
    this._lastCompleteState = false;
  }

  start() {
    this._running = true;
    this._lastFrameTime = performance.now();
    this._loop();

    this._unsubs.push(this._bus.on('tracker:frame', this._onTrackerFrame));
    this._unsubs.push(this._bus.on('tracker:lost', this._onTrackerLost));
    this._unsubs.push(this._bus.on('calibration:stage', this._onStage));
    this._unsubs.push(this._bus.on('calibration:complete', this._onComplete));
    this._unsubs.push(this._bus.on('calibration:failed', this._onFailed));
  }

  stop() {
    this._running = false;
    if (this._rafId !== null) cancelAnimationFrame(this._rafId);
    for (const off of this._unsubs) off();
    this._unsubs.length = 0;
  }

  _loop = () => {
    if (!this._running) return;
    this._rafId = requestAnimationFrame(this._loop);
    const now = performance.now();
    const dt = now - this._lastFrameTime;
    this._lastFrameTime = now;

    // Smooth attraction transition toward target (ambient vs active).
    this._currentK += (this._targetK - this._currentK) * K_LERP;
    this._field.setAttraction(this._currentK);

    this._field.tick(dt);
    this._field.draw(this._ctx);
    this._drawCoverageOverlay(this._ctx, now);
  };

  _onTrackerFrame = (payload) => {
    const mid = payload.features.eyeMidpoint;
    if (mid) {
      // Mirror horizontally so the cloud follows the user's on-screen
      // reflection (Phase 1 features are raw image-space).
      const anchor = {
        x: this._canvas.width * (1 - mid.x),
        y: this._canvas.height * mid.y,
      };
      this._field.setAnchor(anchor);
      this._lastAnchor = anchor;
    }
    if (this._lostText.style.opacity !== '0') {
      this._lostText.style.opacity = '0';
    }
  };

  _onTrackerLost = () => {
    this._field.setAnchor(null);
    this._lostText.style.opacity = '1';
  };

  _onStage = ({ stage, coverage }) => {
    // Stage transition side-effects (text fade, attraction target, burst).
    if (stage !== this._currentStage) {
      const prev = this._currentStage;
      this._currentStage = stage;
      this._updateInstructionText(stage);
      this._targetK = SWEEP_STAGES.has(stage)
        ? ATTRACTION.ACTIVE
        : ATTRACTION.AMBIENT;
      if (prev !== null && this._lastAnchor) {
        this._field.burstAt(this._lastAnchor);
      }
      // Fresh stage → fresh indicator + pulses.
      this._coverage = emptyCoverage();
      this._pulses.lower = 0;
      this._pulses.upper = 0;
      this._pulses.stable = 0;
      this._lastCompleteState = false;
    }

    // Per-tick coverage update. Overwrite flags, trigger pulse if just-hit.
    if (coverage) {
      this._coverage = {
        type: coverage.type ?? null,
        lower: coverage.lower === true,
        upper: coverage.upper === true,
        stable: coverage.stable === true,
        complete: coverage.complete === true,
      };
      if (coverage.justHit === 'lower') this._pulses.lower = 1;
      else if (coverage.justHit === 'upper') this._pulses.upper = 1;
      else if (coverage.justHit === 'stable') this._pulses.stable = 1;

      // STATE A: in a sweep stage, when coverage.complete flips false→true,
      // swap the instruction text to "Good. Hold for a moment." so the user
      // knows the system has registered both extremes. The ritual's 4 s min
      // means we'll hold on this text for up to a second before the next
      // stage's text takes over.
      if (
        this._coverage.type === 'sweep' &&
        this._coverage.complete &&
        !this._lastCompleteState
      ) {
        this._swapInstructionText(STAGE_COMPLETE_TEXT);
      }
      this._lastCompleteState = this._coverage.complete;
    }
  };

  _onComplete = () => {
    if (this._lastAnchor) this._field.burstAt(this._lastAnchor);

    // STATE C: swap to a larger, prominent "Ready." and hold it for a
    // moment before the host fades out. Gives the user a positive beat
    // before the UI disappears.
    this._swapInstructionText(READY_TEXT, { emphasize: true });

    setTimeout(() => {
      this._host.style.opacity = '0';
      setTimeout(() => {
        this.stop();
        this._host.remove();
      }, FADE_OUT_MS);
    }, READY_HOLD_MS);
  };

  _onFailed = () => {
    // STATE D: the ritual auto-restarts on next tracker:frame. UI just
    // surfaces the message; when the next calibration:stage event arrives,
    // the regular text-swap will take over with Stage 0's instruction.
    this._swapInstructionText(FAILED_TEXT);
    this._currentStage = null;
    this._coverage = emptyCoverage();
    this._lastCompleteState = false;
  };

  _drawCoverageOverlay(ctx, now) {
    // Decay pulses every frame so they fade after a "just hit" spike.
    this._pulses.lower  *= PULSE_DECAY;
    this._pulses.upper  *= PULSE_DECAY;
    this._pulses.stable *= PULSE_DECAY;

    const type = this._coverage.type;
    if (!type) return; // 'waiting' state — no overlay yet.

    const cx = this._canvas.width  / 2;
    const cy = this._canvas.height / 2;

    if (type === 'sweep') {
      this._drawStageIndicators(ctx, now);
    } else if (type === 'neutral') {
      this._drawPulsingDot(ctx, cx, cy, now);
    } else if (type === 'training') {
      this._drawLoadingSpinner(ctx, cx, cy, now);
    }
  }

  _drawStageIndicators(ctx, now) {
    const { lower, upper } = this._coverage;
    const { lower: pL, upper: pU } = this._pulses;
    const w = this._canvas.width;
    const h = this._canvas.height;

    switch (this._currentStage) {
      case 1:
        // Horizontal: yaw POSITIVE → LEFT arrow (covers head-turn-left),
        //             yaw NEGATIVE → RIGHT arrow (covers head-turn-right).
        // Empirically corrected from the initial naive sign mapping.
        this._drawArrow(ctx, ARROW_EDGE_PAD,     h / 2, '←', upper, pU, now);
        this._drawArrow(ctx, w - ARROW_EDGE_PAD, h / 2, '→', lower, pL, now);
        break;
      case 2:
        // Vertical: UP arrow = lower (pitch-up extreme hit per user spec),
        //           DOWN arrow = upper (pitch-down extreme hit).
        this._drawArrow(ctx, w / 2, ARROW_EDGE_PAD,     '↑', lower, pL, now);
        this._drawArrow(ctx, w / 2, h - ARROW_EDGE_PAD, '↓', upper, pU, now);
        break;
      case 3:
        // Depth: BACK (lean-back / smaller IOD) on left,
        //        FORWARD (lean-forward / larger IOD) on right.
        this._drawLabel(ctx, LABEL_EDGE_PAD,     h / 2, 'BACK',    lower, pL, now);
        this._drawLabel(ctx, w - LABEL_EDGE_PAD, h / 2, 'FORWARD', upper, pU, now);
        break;
    }
  }

  _drawArrow(ctx, x, y, char, lit, pulse, now) {
    this._drawGlyph(ctx, x, y, char,
      `${ARROW_FONT_PX}px ui-sans-serif, system-ui, sans-serif`, lit, pulse, now);
  }

  _drawLabel(ctx, x, y, text, lit, pulse, now) {
    this._drawGlyph(ctx, x, y, text,
      `bold ${LABEL_FONT_PX}px ui-sans-serif, system-ui, sans-serif`, lit, pulse, now);
  }

  /** Shared renderer for both Unicode arrows and text labels. */
  _drawGlyph(ctx, x, y, glyph, font, lit, pulse, now) {
    ctx.save();
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (lit) {
      // Subtle breathing on alpha while lit — keeps the indicator visibly
      // "alive" after the just-hit pulse has decayed.
      const breathe = 0.92 + 0.08 * Math.sin((2 * Math.PI * now) / 650);
      ctx.shadowBlur = LIT_SHADOW_BLUR;
      ctx.shadowColor = GLOW_COLOR;
      ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(1, LIT_ALPHA) * breathe})`;
    } else {
      ctx.fillStyle = DIM_COLOR;
    }
    ctx.fillText(glyph, x, y);

    // Just-hit pulse overlay: brighter + stronger glow, fading per frame.
    if (pulse > 0.01) {
      ctx.shadowBlur = LIT_SHADOW_BLUR + 30 * pulse;
      ctx.shadowColor = GLOW_COLOR;
      ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(1, 0.5 + pulse)})`;
      ctx.fillText(glyph, x, y);
    }
    ctx.restore();
  }

  _drawLoadingSpinner(ctx, cx, cy, now) {
    ctx.save();
    ctx.shadowBlur = 15;
    ctx.shadowColor = GLOW_COLOR;
    const count = 3;
    for (let i = 0; i < count; i++) {
      // Phase offset by dot so the cycle reads left-to-right.
      const phase =
        (((now + i * (SPINNER_PERIOD / count)) % SPINNER_PERIOD) / SPINNER_PERIOD);
      // 0..1 sine (clamped to positive half) for the alpha envelope.
      const envelope = Math.max(0, Math.sin(phase * 2 * Math.PI));
      const alpha = 0.25 + 0.75 * envelope;
      const x = cx + (i - (count - 1) / 2) * SPINNER_SPACING;
      ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
      ctx.beginPath();
      ctx.arc(x, cy, SPINNER_DOT_R, 0, 2 * Math.PI);
      ctx.fill();
    }
    ctx.restore();
  }

  _drawPulsingDot(ctx, cx, cy, now) {
    // Neutral-stage (Stage 0) only now that Stage 4 has a dedicated spinner.
    const breath = 1 + 0.3 * Math.sin((2 * Math.PI * now) / (DOT_PULSE_HZ * 1000));
    const r = DOT_BASE_R * breath;
    const alpha = this._coverage.stable ? 0.9 : 0.55;

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, 2 * Math.PI);
    ctx.fillStyle = `rgba(220, 220, 220, ${alpha})`;
    ctx.fill();

    // Stability "just hit" → expanding ring pulse.
    if (this._pulses.stable > 0.01) {
      ctx.beginPath();
      ctx.arc(cx, cy, r + 10 * this._pulses.stable, 0, 2 * Math.PI);
      ctx.strokeStyle = `rgba(255, 255, 255, ${this._pulses.stable})`;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.restore();
  }

  _updateInstructionText(stage) {
    this._swapInstructionText(STAGE_TEXT[stage] ?? '');
  }

  /**
   * Fade out, swap text (and optionally emphasize with larger font),
   * then fade in. Shared path for stage-change text and STATE A/C/D text.
   */
  _swapInstructionText(text, { emphasize = false } = {}) {
    this._instruction.style.opacity = '0';
    setTimeout(() => {
      this._instruction.textContent = text;
      this._instruction.style.fontSize = emphasize ? '28px' : '14px';
      this._instruction.style.opacity = '1';
    }, TEXT_SWAP_MS);
  }

  _makeTextEl({ bottom, top, color, transitionMs, translateY }) {
    const el = document.createElement('div');
    const transform = translateY
      ? `translate(-50%, ${translateY})`
      : 'translateX(-50%)';
    el.style.cssText = [
      'position: fixed',
      'left: 50%',
      bottom ? `bottom: ${bottom}` : `top: ${top}`,
      `transform: ${transform}`,
      `color: ${color}`,
      'font: 14px/1.5 ui-sans-serif, system-ui, sans-serif',
      'text-transform: uppercase',
      'letter-spacing: 0.15em',
      'text-align: center',
      'white-space: nowrap',
      'opacity: 0',
      `transition: opacity ${transitionMs}ms ease`,
      'pointer-events: none',
    ].join(';');
    return el;
  }
}

function emptyCoverage() {
  return {
    type: null,
    lower: false,
    upper: false,
    stable: false,
    complete: false,
  };
}
