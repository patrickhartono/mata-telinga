// Entry point: wires the EventBus, FaceTracker, and the Phase 1 HUD +
// Phase 2 onboarding ritual together.

import { EventBus } from './core/EventBus.js';
import { AppState } from './core/AppState.js';
import { FaceTracker } from './tracking/FaceTracker.js';
import { DebugHUD } from './hud/DebugHUD.js';
import { RegressionTrainer } from './calibration/RegressionTrainer.js';
import { OnboardingRitual } from './calibration/OnboardingRitual.js';
import { CalibrationUI } from './calibration/CalibrationUI.js';
import { MappingLayer } from './mapping/MappingLayer.js';
import { Scene } from './visual/Scene.js';

const bus = new EventBus();
const state = new AppState();

const video = /** @type {HTMLVideoElement} */ (
  document.getElementById('webcam')
);

// Phase 1 subscribers — HUD is a pure bus consumer.
new DebugHUD(bus);

// Phase 2: construct + start onboarding BEFORE the tracker, so subscribers
// are in place before any tracker:frame fires.
const trainer = new RegressionTrainer();
const ritual = new OnboardingRitual(bus, trainer);
const onboardingHost = /** @type {HTMLElement} */ (
  document.getElementById('onboarding')
);
const onboardingUI = new CalibrationUI(bus, onboardingHost);
ritual.start();
onboardingUI.start();

// Phase 3: bridges calibration model + tracker frames → smoothed
// position:update events for downstream consumers (Phase 4 visual).
const mapping = new MappingLayer(bus);
mapping.start();

// --- DEBUG: verify position:update pipeline end-to-end. Throttle to
// ~1/sec; remove once Phase 3 is confirmed working in the browser. ---
let positionLogCount = 0;
bus.on('position:update', ({ x, y, z, raw }) => {
  positionLogCount++;
  if (positionLogCount % 30 === 0) {
    console.log(
      `[position] x=${x.toFixed(3)} y=${y.toFixed(3)} z=${z.toFixed(3)} ` +
      `raw=(${raw.x.toFixed(3)}, ${raw.y.toFixed(3)}, ${raw.z.toFixed(3)})`,
    );
  }
});
// --- END DEBUG ---

bus.on('calibration:failed', ({ reason }) => {
  console.warn('[calibration:failed]', reason);
});

bus.on('calibration:complete', ({ model }) => {
  state.setModel(model);
  state.setPhase('running');
  console.log('[app] ready — calibration model installed');

  // Phase 4: construct + start the visual scene. It mounts a full-viewport
  // canvas above the webcam video (the video continues streaming frames
  // underneath so MediaPipe keeps working — hiding it broke tracking in
  // Phase 2). The scene's rAF loop is independent of the tracker's and
  // logs `[fps] NN.N` once per second from inside its own loop.
  const scene = new Scene(bus);
  scene.start();
});

// Tracker starts immediately; the onboarding UI waits for the first face.
const tracker = new FaceTracker(bus, video);
tracker.start().catch((err) => {
  console.error('[FaceTracker] start failed:', err);
  showError(err);
});

/**
 * Render a full-viewport error overlay on camera-permission or init failure.
 * @param {unknown} err
 */
function showError(err) {
  const overlay = document.createElement('div');
  overlay.style.cssText = [
    'position: fixed',
    'inset: 0',
    'display: flex',
    'align-items: center',
    'justify-content: center',
    'padding: 2rem',
    'background: rgba(0, 0, 0, 0.9)',
    'color: #eee',
    'font: 14px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace',
    'text-align: center',
    'z-index: 9999',
  ].join(';');

  const box = document.createElement('div');
  box.style.maxWidth = '40rem';

  const title = document.createElement('div');
  title.style.cssText = 'font-size:1.2rem; color:#f88; margin-bottom:1rem;';
  title.textContent =
    (err && /** @type {any} */ (err).name) || 'Camera unavailable';

  const message = document.createElement('div');
  message.textContent =
    (err && /** @type {any} */ (err).message) || String(err);

  const hint = document.createElement('div');
  hint.style.cssText = 'margin-top:1.5rem; color:#888;';
  hint.textContent = 'Check camera permissions and reload.';

  box.append(title, message, hint);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
}
