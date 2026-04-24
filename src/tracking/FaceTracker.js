// MediaPipe Face Landmarker wrapper; emits tracker:frame and tracker:lost.

import { FilesetResolver, FaceLandmarker } from '@mediapipe/tasks-vision';
import {
  extractInterocularDistance,
  extractNose,
  extractRotation,
  extractEyeMidpoint,
} from './features.js';

// Runtime assets. The JS library comes from npm (per spec), but the WASM
// runtime + model weights are fetched at init. Pinned to the resolved npm
// version so the wasm matches the JS bindings.
const WASM_BASE =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.34/wasm';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

export class FaceTracker {
  /**
   * @param {import('../core/EventBus.js').EventBus} bus
   * @param {HTMLVideoElement} videoEl
   */
  constructor(bus, videoEl) {
    this._bus = bus;
    this._video = videoEl;
    /** @type {FaceLandmarker | null} */
    this._landmarker = null;
    /** @type {number | null} */
    this._rafId = null;
    this._lastVideoTime = -1;
    this._wasDetected = false;
  }

  /**
   * Request webcam, initialize the Face Landmarker, and begin the rAF loop.
   * Returns a promise that rejects on permission denial or init failure.
   */
  async start() {
    // 1. Request webcam. Rejection bubbles to the caller.
    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    this._video.srcObject = stream;
    await new Promise((resolve) =>
      this._video.addEventListener('loadeddata', resolve, { once: true }),
    );

    // 2. Initialize Face Landmarker.
    const fileset = await FilesetResolver.forVisionTasks(WASM_BASE);
    this._landmarker = await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
      runningMode: 'VIDEO',
      numFaces: 1,
      outputFacialTransformationMatrixes: true,
    });

    // 3. Start the detection loop.
    this._loop();
  }

  /** Stop the loop, release the landmarker, and halt the webcam stream. */
  stop() {
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    this._landmarker?.close();
    this._landmarker = null;
    const stream = /** @type {MediaStream | null} */ (this._video.srcObject);
    stream?.getTracks().forEach((t) => t.stop());
    this._video.srcObject = null;
    this._wasDetected = false;
    this._lastVideoTime = -1;
  }

  _loop = () => {
    this._rafId = requestAnimationFrame(this._loop);
    if (!this._landmarker) return;

    // Skip re-detecting a frame the video hasn't advanced past.
    const videoTime = this._video.currentTime;
    if (videoTime === this._lastVideoTime) return;
    this._lastVideoTime = videoTime;

    const timestamp = performance.now();
    const result = this._landmarker.detectForVideo(this._video, timestamp);

    const hasFace =
      result.faceLandmarks.length > 0 &&
      result.facialTransformationMatrixes.length > 0;

    if (hasFace) {
      const landmarks = result.faceLandmarks[0];
      const matrix = result.facialTransformationMatrixes[0].data;
      const features = {
        interocularDistance: extractInterocularDistance(landmarks),
        nose: extractNose(
          landmarks,
          this._video.videoWidth,
          this._video.videoHeight,
        ),
        rotation: extractRotation(matrix),
        eyeMidpoint: extractEyeMidpoint(landmarks),
      };
      this._bus.emit('tracker:frame', {
        features,
        faceDetected: true,
        timestamp,
      });
      this._wasDetected = true;
    } else if (this._wasDetected) {
      this._bus.emit('tracker:lost', {});
      this._wasDetected = false;
    }
  };
}
