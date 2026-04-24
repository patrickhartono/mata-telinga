// Entry point: wires the EventBus, FaceTracker, and DebugHUD together.

import { EventBus } from './core/EventBus.js';
import { FaceTracker } from './tracking/FaceTracker.js';
import { DebugHUD } from './hud/DebugHUD.js';

const bus = new EventBus();
const video = /** @type {HTMLVideoElement} */ (
  document.getElementById('webcam')
);

// Instantiate the HUD first so it's subscribed before any tracker:* fires.
new DebugHUD(bus);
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
