// Toggleable debug overlay; pure subscriber to tracker:* events.

const RAD_TO_DEG = 180 / Math.PI;
const FPS_ALPHA = 0.1;

export class DebugHUD {
  /** @param {import('../core/EventBus.js').EventBus} bus */
  constructor(bus) {
    this._bus = bus;
    this._el = this._createElement();
    document.body.appendChild(this._el);
    this._visible = true;

    this._fps = 0;
    /** @type {number | null} */
    this._lastTimestamp = null;
    this._faceDetected = false;
    /** @type {null | {interocularDistance:number, nose:{x:number,y:number}, rotation:{pitch:number,yaw:number,roll:number}}} */
    this._features = null;

    this._bus.on('tracker:frame', this._onFrame);
    this._bus.on('tracker:lost', this._onLost);
    window.addEventListener('keydown', this._onKey);

    this._render();
  }

  _onFrame = ({ features, timestamp }) => {
    if (this._lastTimestamp !== null) {
      const dt = timestamp - this._lastTimestamp;
      if (dt > 0) {
        const instantaneous = 1000 / dt;
        this._fps =
          this._fps === 0
            ? instantaneous
            : FPS_ALPHA * instantaneous + (1 - FPS_ALPHA) * this._fps;
      }
    }
    this._lastTimestamp = timestamp;
    this._faceDetected = true;
    this._features = features;
    this._render();
  };

  _onLost = () => {
    this._faceDetected = false;
    this._render();
  };

  _onKey = (e) => {
    if (e.key.toLowerCase() === 'h') {
      this._visible = !this._visible;
      this._el.style.display = this._visible ? 'block' : 'none';
    }
  };

  _render() {
    const lines = [
      `FPS:      ${this._fps.toFixed(1)}`,
      `Face:     ${this._faceDetected ? 'Y' : 'N'}`,
    ];
    if (this._features) {
      const { interocularDistance, nose, rotation } = this._features;
      lines.push(
        `IOD:      ${interocularDistance.toFixed(4)}`,
        `Nose:     x=${nose.x.toFixed(3)}  y=${nose.y.toFixed(3)}`,
        `Rotation: pitch=${(rotation.pitch * RAD_TO_DEG).toFixed(1)}°` +
          `  yaw=${(rotation.yaw * RAD_TO_DEG).toFixed(1)}°` +
          `  roll=${(rotation.roll * RAD_TO_DEG).toFixed(1)}°`,
      );
    }
    this._el.textContent = lines.join('\n');
  }

  _createElement() {
    const el = document.createElement('div');
    el.id = 'debug-hud';
    el.style.cssText = [
      'position: fixed',
      'top: 1rem',
      'right: 1rem',
      'padding: 0.75rem 1rem',
      'background: rgba(0, 0, 0, 0.7)',
      'color: #eee',
      'font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace',
      'white-space: pre',
      'pointer-events: none',
      'border-radius: 6px',
      'z-index: 1000',
    ].join(';');
    return el;
  }
}
