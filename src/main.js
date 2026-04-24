// Entry point: wires the EventBus, FaceTracker, and the Phase 1 HUD +
// Phase 2 onboarding ritual together.

import { EventBus } from './core/EventBus.js';
import { AppState } from './core/AppState.js';
import { FaceTracker } from './tracking/FaceTracker.js';
import { DebugHUD } from './hud/DebugHUD.js';
import { RegressionTrainer } from './calibration/RegressionTrainer.js';
import { OnboardingRitual } from './calibration/OnboardingRitual.js';
import { CalibrationUI } from './calibration/CalibrationUI.js';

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

bus.on('calibration:failed', ({ reason }) => {
  console.warn('[calibration:failed]', reason);
});

bus.on('calibration:complete', ({ model }) => {
  state.setModel(model);
  state.setPhase('running');
  // CalibrationUI removes its canvas from the DOM on completion, which
  // exposes the webcam video underneath. The trained model is now stored
  // on AppState and will be consumed by Phase 3's Mapping layer.
  console.log('[app] ready — calibration model installed');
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
