// MappingLayer: bridges the trained calibration model to the per-frame
// position:update event stream, with per-axis one-euro smoothing.
//
// Receives the model via the calibration:complete event payload — does
// NOT import from calibration/. Consumes tracker:frame — does NOT
// import from tracking/. The EventBus is the only cross-layer surface.
//
// tracker:lost is not subscribed: Phase 1's FaceTracker already gates
// tracker:frame on face presence, so emission naturally halts while
// the face is lost. Filter state is preserved across the outage so
// the first frame back seeds the derivative from the pre-loss value
// (no resettling artifact at the smoothed output).

import { OneEuroFilter } from './OneEuroFilter.js';

// Per-spec defaults for head-tracking data:
const FILTER_FREQ       = 30;    // Hz, self-adapts from real timestamps
const FILTER_MIN_CUTOFF = 1.0;   // Hz
const FILTER_BETA       = 0.007;
const FILTER_D_CUTOFF   = 1.0;   // Hz

export class MappingLayer {
  /**
   * @param {import('../core/EventBus.js').EventBus} bus
   */
  constructor(bus) {
    this._bus = bus;
    /** @type {{predict: (f: object) => {x:number, y:number, z:number}} | null} */
    this._model = null;
    /** @type {{x:OneEuroFilter, y:OneEuroFilter, z:OneEuroFilter} | null} */
    this._filters = null;
    /** @type {Array<() => void>} */
    this._unsubs = [];

    this._onCalibrationComplete = this._onCalibrationComplete.bind(this);
    this._onTrackerFrame = this._onTrackerFrame.bind(this);
  }

  start() {
    this._unsubs.push(
      this._bus.on('calibration:complete', this._onCalibrationComplete),
    );
    this._unsubs.push(
      this._bus.on('tracker:frame', this._onTrackerFrame),
    );
  }

  stop() {
    for (const off of this._unsubs) off();
    this._unsubs.length = 0;
  }

  _onCalibrationComplete({ model }) {
    this._model = model;
    this._filters = {
      x: makeFilter(),
      y: makeFilter(),
      z: makeFilter(),
    };
  }

  _onTrackerFrame({ features, timestamp }) {
    if (!this._model || !this._filters) return;

    const raw = this._model.predict(features);
    const smoothed = {
      x: this._filters.x.filter(raw.x, timestamp),
      y: this._filters.y.filter(raw.y, timestamp),
      z: this._filters.z.filter(raw.z, timestamp),
    };

    this._bus.emit('position:update', {
      x: smoothed.x,
      y: smoothed.y,
      z: smoothed.z,
      raw,
      smoothed,
    });
  }
}

function makeFilter() {
  return new OneEuroFilter(
    FILTER_FREQ,
    FILTER_MIN_CUTOFF,
    FILTER_BETA,
    FILTER_D_CUTOFF,
  );
}
