// Pure particle field: soft-glow points that drift ambiently and are
// weakly attracted to an anchor (typically the user's eye midpoint).
// The simulation is frame-locked per the spec (no dt scaling in physics),
// so behavior is tuned for ~60 fps. The host canvas is managed externally;
// this class only reads its dimensions. No DOM access outside the canvas;
// no EventBus dependency.

const AMBIENT_K       = 0.0008;  // attraction constant, ambient drift
const ACTIVE_K        = 0.004;   // attraction constant, during sweep stages
const DAMPING         = 0.94;    // per-frame velocity scale
const JITTER          = 0.3;     // Brownian jitter amplitude (px/frame)
const BURST_VEL       = 8.0;     // radial velocity kick on stage-complete burst
const BURST_RADIUS    = 120;     // burst influence radius (px)
const WARMUP_FRAMES   = 60;      // skip FPS measurement during warmup
const HALVE_THRESHOLD = 45;      // FPS below this triggers one-shot halving

// Re-exported as module constants so CalibrationUI can interpolate between
// the ambient and active attraction values at stage boundaries.
export const ATTRACTION = Object.freeze({
  AMBIENT: AMBIENT_K,
  ACTIVE:  ACTIVE_K,
});

export class ParticleField {
  /**
   * @param {HTMLCanvasElement | {width:number, height:number}} canvas
   * @param {number} [count=2000]
   */
  constructor(canvas, count = 2000) {
    this._canvas = canvas;
    this._k = AMBIENT_K;
    /** @type {{x:number, y:number} | null} */
    this._anchor = null;
    this._halved = false;
    this._fps = 0;
    this._frameCount = 0;

    this._particles = new Array(count);
    this._scatter();
  }

  _scatter() {
    const { width, height } = this._canvas;
    for (let i = 0; i < this._particles.length; i++) {
      this._particles[i] = {
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.5,
        vy: (Math.random() - 0.5) * 0.5,
        alpha: 0.2 + Math.random() * 0.4,    // 0.2 .. 0.6
        radius: 0.8 + Math.random() * 1.2,   // 0.8 .. 2.0
      };
    }
  }

  /** @param {{x:number, y:number} | null} pt null = relax to viewport center */
  setAnchor(pt) {
    this._anchor = pt;
  }

  /** @param {number} k attraction constant; use ATTRACTION.AMBIENT/ACTIVE */
  setAttraction(k) {
    this._k = k;
  }

  /**
   * One-shot outward radial impulse. Used on stage completion to emit a
   * brief expansion burst from the eye anchor.
   * @param {{x:number, y:number}} pt
   */
  burstAt(pt) {
    const r2 = BURST_RADIUS * BURST_RADIUS;
    for (const p of this._particles) {
      const dx = p.x - pt.x;
      const dy = p.y - pt.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < r2 && d2 > 0) {
        const d = Math.sqrt(d2);
        const falloff = 1 - d / BURST_RADIUS;
        p.vx += (dx / d) * BURST_VEL * falloff;
        p.vy += (dy / d) * BURST_VEL * falloff;
      }
    }
  }

  /**
   * Advance the simulation by one frame. `dt` is used only for the FPS
   * measurement that drives one-shot adaptive degradation; the physics
   * itself is frame-locked per spec.
   * @param {number} dt  ms since previous tick (use 0 for first tick)
   */
  tick(dt) {
    const { width, height } = this._canvas;
    // No anchor = no attraction. Jitter + damping alone keep the field in
    // slow Brownian drift. Prevents collapse-to-center when face is lost
    // or not yet detected.
    const anchor = this._anchor;
    const k = anchor ? this._k : 0;

    for (const p of this._particles) {
      if (k !== 0) {
        p.vx += k * (anchor.x - p.x);
        p.vy += k * (anchor.y - p.y);
      }
      p.vx += (Math.random() - 0.5) * JITTER;
      p.vy += (Math.random() - 0.5) * JITTER;
      p.vx *= DAMPING;
      p.vy *= DAMPING;
      p.x += p.vx;
      p.y += p.vy;
      // Toroidal wrap — seamless field, no reflection bunching at edges.
      if (p.x < 0) p.x += width;
      else if (p.x >= width) p.x -= width;
      if (p.y < 0) p.y += height;
      else if (p.y >= height) p.y -= height;
    }

    // One-shot adaptive degradation: if sustained FPS drops below 45 after
    // warmup, halve the particle count exactly once and lock it in.
    this._frameCount++;
    if (this._frameCount > WARMUP_FRAMES && !this._halved && dt > 0) {
      const instFps = 1000 / dt;
      this._fps = this._fps === 0 ? instFps : 0.1 * instFps + 0.9 * this._fps;
      if (this._fps < HALVE_THRESHOLD) {
        this._particles.length = Math.floor(this._particles.length / 2);
        this._halved = true;
      }
    }
  }

  /**
   * Render particles with additive blending. Clears the canvas first, so
   * callers don't need to.
   * @param {CanvasRenderingContext2D} ctx
   */
  draw(ctx) {
    const { width, height } = this._canvas;
    ctx.clearRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'lighter';
    for (const p of this._particles) {
      ctx.fillStyle = `rgba(200, 220, 255, ${p.alpha})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  get particleCount() {
    return this._particles.length;
  }

  get halved() {
    return this._halved;
  }
}
