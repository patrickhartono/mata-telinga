// One-euro filter (Casiez, Roussel & Vogel, 2012).
//
// A speed-adaptive low-pass filter for noisy 1-D time-series: when the
// signal is nearly still, the cutoff is low (strong smoothing, very
// little jitter); when it moves fast, the cutoff rises (preserves
// responsiveness, accepts more noise). `beta` controls how aggressively
// the cutoff tracks signal speed.
//
// Pure — no DOM, no bus, no external clock. Feed it `filter(value, now)`
// where `now` is a monotonic timestamp (e.g. `performance.now()`); the
// filter estimates its own frequency from the delta between successive
// calls, so the `freq` constructor arg is only used until the second
// sample arrives.

export class OneEuroFilter {
  /**
   * @param {number} freq       approximate sampling rate (Hz)
   * @param {number} minCutoff  minimum cutoff frequency (Hz) at zero speed
   * @param {number} beta       speed-to-cutoff coefficient
   * @param {number} dCutoff    cutoff frequency for the derivative estimate
   */
  constructor(freq = 30, minCutoff = 1.0, beta = 0.007, dCutoff = 1.0) {
    this._freq = freq;
    this._minCutoff = minCutoff;
    this._beta = beta;
    this._dCutoff = dCutoff;

    /** @type {number | null} */ this._xPrev = null;
    /** @type {number | null} */ this._dxPrev = null;
    /** @type {number | null} */ this._tPrev = null;
  }

  /**
   * @param {number} value      raw measurement this tick
   * @param {number} timestamp  monotonic ms (performance.now() style)
   * @returns {number}          smoothed value
   */
  filter(value, timestamp) {
    // First sample: seed state, pass through.
    if (this._tPrev === null || this._xPrev === null) {
      this._tPrev = timestamp;
      this._xPrev = value;
      this._dxPrev = 0;
      return value;
    }

    // Adapt sampling frequency from the actual inter-sample gap.
    const dt = (timestamp - this._tPrev) / 1000; // seconds
    if (dt > 0) this._freq = 1 / dt;

    // Smoothed derivative (velocity estimate) via a fixed-cutoff LPF.
    const dx = (value - this._xPrev) * this._freq;
    const dxFiltered = lowPass(dx, this._dxPrev, alpha(this._dCutoff, this._freq));

    // Speed-adaptive cutoff: faster = higher cutoff = less smoothing.
    const cutoff = this._minCutoff + this._beta * Math.abs(dxFiltered);
    const xFiltered = lowPass(value, this._xPrev, alpha(cutoff, this._freq));

    this._tPrev = timestamp;
    this._xPrev = xFiltered;
    this._dxPrev = dxFiltered;

    return xFiltered;
  }

  /** Drop state — next call seeds from scratch. */
  reset() {
    this._xPrev = null;
    this._dxPrev = null;
    this._tPrev = null;
  }
}

function alpha(cutoff, freq) {
  const tau = 1 / (2 * Math.PI * cutoff);
  const te = 1 / freq;
  return 1 / (1 + tau / te);
}

function lowPass(x, xPrev, a) {
  return a * x + (1 - a) * xPrev;
}
