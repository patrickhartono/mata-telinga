// Phase 4 visual: a dense tunnel of solid "picture-frame" rings, lit
// from the vanishing point. The nearest frame extends past the viewport
// edges so you feel inside it; ~60 frames recede to a bright focal
// point where a bloomed emissive sphere marks the end of the tunnel.
//
// Bypasses MappingLayer for camera control: subscribes directly to
// tracker:frame on the bus and computes camera offset from raw
// MediaPipe features against a per-session adaptive baseline. The
// regression model output (position:update) is not consumed here;
// MappingLayer keeps running for any future consumer.
//
// Layer separation: visual/ never imports from mapping/, calibration/,
// tracking/, or hud/. Cross-layer signal arrives via the bus only.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass }     from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

// ---- Tunnel geometry -----------------------------------------
const FRAME_COUNT   = 60;
const FRAME_SPACING = 1.5;    // z delta per frame
const FRAME_WALL    = 0.12;   // thin border — rings read as outlines, not tubes
const FRAME_DEPTH   = 0.06;   // shallow extrude so side-wall thickness collapses
const EDGE_BLEED    = 1.8;    // outer dims ×1.8 past "exact fill" so nearest
                              // frame extends past the viewport — you are inside it
// Far frame z = −(FRAME_COUNT − 1) × FRAME_SPACING = −88.5

// ---- Vanishing-point glow sphere -----------------------------
const GLOW_POS_Z    = -60;
const GLOW_RADIUS   = 0.3;
const GLOW_SEGMENTS = 16;

// ---- Camera --------------------------------------------------
const CAMERA_FOV     = 90;
const CAMERA_BASE_Z  = 3;
const CAMERA_LOOKAT  = new THREE.Vector3(0, 0, -100);
const CAMERA_NEAR    = 0.1;
const CAMERA_FAR     = 400;

// ---- Lighting ------------------------------------------------
// PointLight at the vanishing point — physically-plausible r² falloff
// so near frames are naturally dimmer than deep ones.
const LIGHT_INTENSITY   = 12;   // brighter focal for the shorter reach
const LIGHT_DISTANCE    = 45;   // far-half of tunnel only — near frames sit in shadow
const LIGHT_DECAY       = 2;
const AMBIENT_INTENSITY = 0.04; // near frames now genuinely dark

// ---- Adaptive-baseline parameters ----------------------------
const BASELINE_ALPHA            = 0.005;
const BASELINE_STATIONARY_YAW   = 0.1;
const BASELINE_STATIONARY_PITCH = 0.1;
const BASELINE_STATIONARY_IOD   = 0.01;
const YAW_DEV_RANGE   = 0.5;
const PITCH_DEV_RANGE = 0.4;
const IOD_DEV_RANGE   = 0.04;

// ---- Camera offset gains -------------------------------------
const HEAD_X_GAIN = 0.4;
const HEAD_Y_GAIN = 0.3;
const HEAD_Z_GAIN = 0.5;
const LERP_FACTOR = 0.15;

// ---- Post-processing -----------------------------------------
const BLOOM_STRENGTH  = 1.2;
const BLOOM_RADIUS    = 0.5;
const BLOOM_THRESHOLD = 0.4;   // only clearly-lit surfaces bloom — sharper focal

// ---- Render --------------------------------------------------
const MAX_DPR = 2;

export class Scene {
  /** @param {import('../core/EventBus.js').EventBus} bus */
  constructor(bus) {
    this._bus = bus;

    // --- Body / html margin reset (imperative, not via CSS file) ---
    document.documentElement.style.margin   = '0';
    document.documentElement.style.padding  = '0';
    document.documentElement.style.overflow = 'hidden';
    document.body.style.margin   = '0';
    document.body.style.padding  = '0';
    document.body.style.overflow = 'hidden';

    // --- Canvas + renderer ---
    this._canvas = document.createElement('canvas');
    this._canvas.style.cssText = [
      'position: fixed',
      'top: 0',
      'left: 0',
      'width: 100vw',
      'height: 100vh',
      'display: block',
      'margin: 0',
      'z-index: 1',
    ].join(';');
    this._renderer = new THREE.WebGLRenderer({
      canvas:          this._canvas,
      antialias:       true,
      alpha:           false,
      powerPreference: 'high-performance',
    });
    this._renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_DPR));

    // --- Scene + camera ---
    this._scene = new THREE.Scene();
    this._scene.background = new THREE.Color(0x000000);

    this._camera = new THREE.PerspectiveCamera(
      CAMERA_FOV, 1, CAMERA_NEAR, CAMERA_FAR,
    );
    this._camera.position.set(0, 0, CAMERA_BASE_Z);
    this._camera.lookAt(CAMERA_LOOKAT);

    // --- Materials ---
    // Frame: PBR so it responds to lights. Non-metallic, moderately rough
    // so the lighting gradient reads softly rather than like a mirror.
    this._frameMaterial = new THREE.MeshStandardMaterial({
      color:     0xffffff,
      metalness: 0.0,
      roughness: 0.6,
    });
    // Glow sphere: unlit so it stays pure bright white regardless of
    // where lights end up. Bloom amplifies it into the focal halo.
    this._glowMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

    // --- Corridor: built/rebuilt by _buildCorridor() so dimensions
    //     adapt to viewport aspect ratio on resize. ---
    /** @type {THREE.Mesh[]} */
    this._corridorMeshes = [];
    /** @type {THREE.ExtrudeGeometry[]} */
    this._frameGeoms = [];

    // --- Vanishing-point glow sphere ---
    const glowGeom = new THREE.SphereGeometry(GLOW_RADIUS, GLOW_SEGMENTS, GLOW_SEGMENTS);
    this._glow = new THREE.Mesh(glowGeom, this._glowMat);
    this._glow.position.set(0, 0, GLOW_POS_Z);
    this._scene.add(this._glow);
    this._glowGeom = glowGeom;

    // --- Lights ---
    this._light = new THREE.PointLight(
      0xffffff, LIGHT_INTENSITY, LIGHT_DISTANCE, LIGHT_DECAY,
    );
    this._light.position.set(0, 0, GLOW_POS_Z);
    this._scene.add(this._light);

    this._ambient = new THREE.AmbientLight(0xffffff, AMBIENT_INTENSITY);
    this._scene.add(this._ambient);

    // --- Post-processing ---
    this._composer = new EffectComposer(this._renderer);
    this._renderPass = new RenderPass(this._scene, this._camera);
    this._bloomPass  = new UnrealBloomPass(
      new THREE.Vector2(1, 1),
      BLOOM_STRENGTH,
      BLOOM_RADIUS,
      BLOOM_THRESHOLD,
    );
    this._composer.addPass(this._renderPass);
    this._composer.addPass(this._bloomPass);

    // --- Adaptive-baseline + offset state ---
    /** @type {{yaw: number, pitch: number, iod: number} | null} */
    this._baseline = null;
    this._targetOffset   = new THREE.Vector3(0, 0, 0);
    this._smoothedOffset = new THREE.Vector3(0, 0, 0);

    // --- FPS + loop state ---
    this._running     = false;
    this._frameCount  = 0;
    this._lastFpsTime = 0;
    this._fps         = 0;
    this._rafId       = null;
    /** @type {(() => void) | null} */
    this._unsubFrame  = null;

    this._onTrackerFrame = this._onTrackerFrame.bind(this);
    this._onResize       = this._onResize.bind(this);
    this._loop           = this._loop.bind(this);
  }

  start() {
    document.body.appendChild(this._canvas);
    this._applySize();              // also builds the initial corridor
    window.addEventListener('resize', this._onResize);
    this._unsubFrame = this._bus.on('tracker:frame', this._onTrackerFrame);

    this._lastFpsTime = performance.now();
    this._frameCount  = 0;
    this._running     = true;
    this._loop();
  }

  stop() {
    this._running = false;
    if (this._rafId !== null) cancelAnimationFrame(this._rafId);
    this._rafId = null;
    window.removeEventListener('resize', this._onResize);
    this._unsubFrame?.();
    this._unsubFrame = null;

    for (const g of this._frameGeoms) g.dispose();
    this._glowGeom.dispose();
    this._glowMat.dispose();
    this._frameMaterial.dispose();
    this._bloomPass.dispose();
    this._composer.dispose();
    this._renderer.dispose();
    this._canvas.remove();
  }

  /** Last-measured fps (updated once per second). */
  get fps() { return this._fps; }

  _onTrackerFrame({ features }) {
    const yaw   = features.rotation.yaw;
    const pitch = features.rotation.pitch;
    const iod   = features.interocularDistance;

    // First frame seeds the baseline; no camera movement yet.
    if (this._baseline === null) {
      this._baseline = { yaw, pitch, iod };
      return;
    }

    const yawDev   = yaw   - this._baseline.yaw;
    const pitchDev = pitch - this._baseline.pitch;
    const iodDev   = iod   - this._baseline.iod;

    // Slow baseline drift only when the user is roughly stationary so
    // active head motion never corrupts the reference pose.
    const stationary =
      Math.abs(yawDev)   < BASELINE_STATIONARY_YAW &&
      Math.abs(pitchDev) < BASELINE_STATIONARY_PITCH &&
      Math.abs(iodDev)   < BASELINE_STATIONARY_IOD;
    if (stationary) {
      const a = BASELINE_ALPHA;
      this._baseline.yaw   = this._baseline.yaw   * (1 - a) + yaw   * a;
      this._baseline.pitch = this._baseline.pitch * (1 - a) + pitch * a;
      this._baseline.iod   = this._baseline.iod   * (1 - a) + iod   * a;
    }

    const xNorm = THREE.MathUtils.clamp(yawDev   / YAW_DEV_RANGE,   -1, 1);
    const yNorm = THREE.MathUtils.clamp(pitchDev / PITCH_DEV_RANGE, -1, 1);
    const zNorm = THREE.MathUtils.clamp(iodDev   / IOD_DEV_RANGE,   -1, 1);

    // Mirror flip on x (display is mirrored; tracker emits raw image-space).
    this._targetOffset.set(
      -xNorm * HEAD_X_GAIN,
       yNorm * HEAD_Y_GAIN,
       zNorm * HEAD_Z_GAIN,
    );
  }

  _loop() {
    if (!this._running) return;
    this._rafId = requestAnimationFrame(this._loop);

    // Frame-count FPS.
    this._frameCount++;
    const now = performance.now();
    if (now - this._lastFpsTime >= 1000) {
      this._fps = (this._frameCount * 1000) / (now - this._lastFpsTime);
      console.log('[fps]', this._fps.toFixed(1));
      this._frameCount = 0;
      this._lastFpsTime = now;
    }

    // Smooth camera toward latest target.
    this._smoothedOffset.lerp(this._targetOffset, LERP_FACTOR);
    this._camera.position.set(
      this._smoothedOffset.x,
      this._smoothedOffset.y,
      CAMERA_BASE_Z + this._smoothedOffset.z,
    );
    this._camera.lookAt(CAMERA_LOOKAT);

    this._composer.render();
  }

  /**
   * (Re)build the corridor at the current viewport aspect. Called from
   * the constructor's first _applySize() and on every window resize.
   */
  _buildCorridor() {
    // Tear down previous meshes + geometries.
    for (const m of this._corridorMeshes) this._scene.remove(m);
    for (const g of this._frameGeoms) g.dispose();
    this._corridorMeshes.length = 0;
    this._frameGeoms.length     = 0;

    // Outer dims: the visible rectangle at first frame × EDGE_BLEED so
    // the nearest frame extends well past the viewport ("inside" feel).
    const fovRad        = (CAMERA_FOV * Math.PI) / 180;
    const visibleHeight = 2 * Math.tan(fovRad / 2) * CAMERA_BASE_Z;
    const visibleWidth  = visibleHeight * this._camera.aspect;
    const outerW = visibleWidth  * EDGE_BLEED;
    const outerH = visibleHeight * EDGE_BLEED;
    const innerW = Math.max(outerW - 2 * FRAME_WALL, 0.1);
    const innerH = Math.max(outerH - 2 * FRAME_WALL, 0.1);

    // One shared shape used for every frame — geometry data itself is
    // identical across frames, only the mesh position differs.
    const shape = new THREE.Shape();
    shape.moveTo(-outerW / 2, -outerH / 2);
    shape.lineTo( outerW / 2, -outerH / 2);
    shape.lineTo( outerW / 2,  outerH / 2);
    shape.lineTo(-outerW / 2,  outerH / 2);
    shape.closePath();

    const hole = new THREE.Path();
    hole.moveTo(-innerW / 2, -innerH / 2);
    hole.lineTo( innerW / 2, -innerH / 2);
    hole.lineTo( innerW / 2,  innerH / 2);
    hole.lineTo(-innerW / 2,  innerH / 2);
    hole.closePath();
    shape.holes.push(hole);

    for (let i = 0; i < FRAME_COUNT; i++) {
      const geom = new THREE.ExtrudeGeometry(shape, {
        depth:        FRAME_DEPTH,
        bevelEnabled: false,
      });
      // Center the extrusion on z=0 so position.z places the frame ring
      // symmetrically around its nominal depth.
      geom.translate(0, 0, -FRAME_DEPTH / 2);

      const mesh = new THREE.Mesh(geom, this._frameMaterial);
      mesh.position.z = -i * FRAME_SPACING;
      this._scene.add(mesh);
      this._corridorMeshes.push(mesh);
      this._frameGeoms.push(geom);
    }
  }

  _applySize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this._renderer.setSize(w, h, false);
    this._composer.setSize(w, h);
    this._bloomPass.setSize(w, h);
    this._camera.aspect = w / h;
    this._camera.updateProjectionMatrix();
    this._buildCorridor();
  }

  _onResize() { this._applySize(); }
}
