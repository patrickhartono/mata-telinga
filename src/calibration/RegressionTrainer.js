// ml5 v1 wrapper: trains three parallel scalar regressions (x, y, z) from
// the 5-dim feature vector produced by Phase 1 tracking. At the end of
// training, hands back a CalibrationModel ready for predict().

import ml5 from 'ml5';
import * as tf from '@tensorflow/tfjs';
import { CalibrationModel } from './CalibrationModel.js';

// Defaults per spec 02: "sensible defaults — 16 units, one hidden layer".
// Kept as a module constant so they're greppable.
const TRAIN_OPTIONS = Object.freeze({
  epochs: 20,
  batchSize: 12,
  shuffle: true,
});

function makeNetwork() {
  return ml5.neuralNetwork({
    inputs: 5,
    outputs: 1,
    task: 'regression',
    layers: [
      { type: 'dense', units: 16, activation: 'relu' },
      { type: 'dense', units: 1 },
    ],
    debug: false,
  });
}

export class RegressionTrainer {
  constructor() {
    /** @type {{x:any, y:any, z:any}} */
    this._nets = {
      x: makeNetwork(),
      y: makeNetwork(),
      z: makeNetwork(),
    };
    this._samplesPerAxis = { x: 0, y: 0, z: 0 };
  }

  /**
   * Add one training sample for the given axis.
   * @param {number[]} features  5-dim vector, already neutral-subtracted.
   * @param {number} target       Scalar in (approximately) [-1, +1].
   * @param {'x'|'y'|'z'} axis
   */
  addSample(features, target, axis) {
    if (!(axis in this._nets)) {
      throw new Error(`RegressionTrainer.addSample: invalid axis "${axis}"`);
    }
    if (features.length !== 5) {
      throw new Error(
        `RegressionTrainer.addSample: expected 5-dim features, got ${features.length}`,
      );
    }
    this._nets[axis].addData(features, [target]);
    this._samplesPerAxis[axis]++;
  }

  get samplesPerAxis() {
    return { ...this._samplesPerAxis };
  }

  /**
   * Train all three networks concurrently and return a CalibrationModel.
   * Throws if any network has zero samples.
   *
   * @param {number[]} neutral  5-dim neutral feature vector (from Stage 0).
   * @returns {Promise<CalibrationModel>}
   */
  async train(neutral) {
    if (neutral.length !== 5) {
      throw new Error(
        `RegressionTrainer.train: neutral must be 5-dim, got ${neutral.length}`,
      );
    }
    for (const axis of /** @type {const} */ (['x', 'y', 'z'])) {
      if (this._samplesPerAxis[axis] === 0) {
        throw new Error(
          `RegressionTrainer.train: no samples for axis "${axis}"`,
        );
      }
    }

    // TF.js 4.x's WebGPU backend can fail initialization with
    // "t.requestAdapterInfo is not a function" on some Chrome builds —
    // which then surfaces as "highest priority backend 'webgpu' has not
    // yet been initialized" when ml5 tries to train. Explicitly pin
    // WebGL to skip the WebGPU attempt entirely.
    try {
      await tf.setBackend('webgl');
      await tf.ready();
    } catch (err) {
      console.warn('[tf] failed to force webgl backend:', err);
    }

    // ml5 needs normalizeData() before train() for regression ranges.
    this._nets.x.normalizeData();
    this._nets.y.normalizeData();
    this._nets.z.normalizeData();

    // ml5 v1.0.1's train() arg-dispatch treats a single-arg call as "the
    // argument IS the finish callback," discards our options, and throws
    // TypeError when it tries to invoke it as a function. Passing an
    // explicit no-op as the second arg routes through the (options,
    // finishCb) branch, which preserves TRAIN_OPTIONS and returns a
    // properly settling promise.
    const noop = () => {};
    await Promise.all([
      this._nets.x.train(TRAIN_OPTIONS, noop),
      this._nets.y.train(TRAIN_OPTIONS, noop),
      this._nets.z.train(TRAIN_OPTIONS, noop),
    ]);

    return new CalibrationModel(this._nets, neutral);
  }
}
