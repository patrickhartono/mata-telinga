// Trained-model handoff. Built by RegressionTrainer at the end of the
// onboarding ritual; consumed by Phase 3's Mapping layer via predict().
// Applies neutral-feature subtraction (the personalization core) and runs
// three parallel ml5 regressions to produce normalized (x, y, z).

// The 5-dim feature vector order MUST match RegressionTrainer and
// OnboardingRitual:
//   [interocularDistance, nose.x, nose.y, rotation.yaw, rotation.pitch]

export class CalibrationModel {
  /**
   * @param {{x:any, y:any, z:any}} nets  Three trained ml5 neuralNetworks.
   * @param {number[]} neutral  5-dim baseline (user's neutral pose).
   */
  constructor(nets, neutral) {
    this._nets = nets;
    this._neutral = neutral;
  }

  /** Read-only snapshot of the neutral vector (for HUD / debugging). */
  get neutral() {
    return this._neutral.slice();
  }

  /**
   * Predict normalized (x, y, z) from a Phase 1 `features` object.
   * Output range is roughly [-1, +1] (regression may extrapolate slightly
   * beyond); callers should not assume hard bounds.
   *
   * @param {{
   *   interocularDistance:number,
   *   nose:{x:number, y:number},
   *   rotation:{pitch:number, yaw:number, roll:number}
   * }} features
   * @returns {{x:number, y:number, z:number}}
   */
  predict(features) {
    const vec = [
      features.interocularDistance - this._neutral[0],
      features.nose.x - this._neutral[1],
      features.nose.y - this._neutral[2],
      features.rotation.yaw - this._neutral[3],
      features.rotation.pitch - this._neutral[4],
    ];

    // ml5 predictSync returns [{value, label}, ...] — for a 1-output net
    // that's a single-element array.
    const x = this._nets.x.predictSync(vec)[0].value;
    const y = this._nets.y.predictSync(vec)[0].value;
    const z = this._nets.z.predictSync(vec)[0].value;

    return { x, y, z };
  }
}
