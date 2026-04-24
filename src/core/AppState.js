// Global application state: current phase and (after calibration) the
// trained model. One instance per session, constructed in main.js.

/** @typedef {'onboarding' | 'running'} Phase */

export class AppState {
  constructor() {
    /** @type {Phase} */
    this._phase = 'onboarding';
    /** @type {{predict: (f: object) => {x:number, y:number, z:number}} | null} */
    this._model = null;
  }

  /** @returns {Phase} */
  get phase() {
    return this._phase;
  }

  /** @returns {{predict: (f: object) => {x:number, y:number, z:number}} | null} */
  get model() {
    return this._model;
  }

  /** @param {Phase} phase */
  setPhase(phase) {
    if (phase !== 'onboarding' && phase !== 'running') {
      throw new Error(`AppState.setPhase: invalid phase "${phase}"`);
    }
    this._phase = phase;
  }

  /** @param {{predict: (f: object) => {x:number, y:number, z:number}}} model */
  setModel(model) {
    this._model = model;
  }
}
