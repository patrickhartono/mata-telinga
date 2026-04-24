# Spec 01: Tracking Foundation

## Goal

A running dev server that shows the user's webcam feed, runs MediaPipe Face
Landmarker on it, extracts a small set of stable features per frame, emits them on
the event bus, and displays them in a toggleable debug HUD.

At the end of this phase, the user can open the app, grant camera permission, move
their head, and watch numbers move smoothly and sensibly in the HUD.

## Inputs

- User's webcam (via `getUserMedia`).
- No prior state. This is the foundation layer.

## Outputs

- Event `tracker:frame` emitted on the shared `EventBus` every animation frame that
  a face is detected. Payload:
  ```js
  {
    features: {
      interocularDistance: Number,   // pixels, in video image space
      nose: { x: Number, y: Number }, // normalized 0..1 in image space
      rotation: { pitch, yaw, roll }, // radians, from transformation matrix
    },
    faceDetected: true,
    timestamp: Number,                // performance.now()
  }
  ```
- Event `tracker:lost` emitted once when face detection transitions from
  detected→not detected (debounced, don't spam).

## Behavior

- Request webcam on app start. If denied, show a clear error message in the DOM.
- Initialize MediaPipe Face Landmarker with:
  - `runningMode: 'VIDEO'`
  - `numFaces: 1`
  - `outputFacialTransformationMatrixes: true`
  - Use the `@mediapipe/tasks-vision` npm package, not a CDN.
- Run detection on every animation frame using `requestAnimationFrame`.
- Compute features:
  - **Interocular distance**: pixel distance between landmark 33 (left eye outer)
    and landmark 263 (right eye outer). This is a proxy for depth.
  - **Nose**: landmark 1 (nose tip), normalized to [0,1] by dividing by video
    width/height.
  - **Rotation**: extract Euler angles (pitch, yaw, roll) from the 4x4
    `facialTransformationMatrixes[0]`. Use `THREE.Euler.setFromRotationMatrix` if
    `three` is already a dependency, otherwise implement a small helper — do not
    pull in `three` just for this.
- HUD overlay:
  - Fixed position top-right of viewport, semi-transparent dark background, monospace.
  - Shows: FPS, face detected (Y/N), interocular dist (px), nose (x, y), rotation
    (pitch°, yaw°, roll° — display in degrees for readability).
  - Toggle with `H` key. Default: visible.
  - Subscribes to `tracker:frame` — never reads tracker state directly.
- Render the webcam video in the background of the viewport (mirrored
  horizontally, so movement feels natural). This will be replaced by the Three.js
  scene later, but for Phase 1 it grounds the debugging experience.

## File structure for this phase

```
src/
├── main.js                      # entry: start tracker, start HUD
├── core/
│   └── EventBus.js              # tiny pub/sub
├── tracking/
│   ├── FaceTracker.js           # MediaPipe wrapper, emits events
│   └── features.js              # pure functions: extract features from landmarks
└── hud/
    └── DebugHUD.js              # DOM overlay, subscribes to events
```

## Out of scope

- No calibration UI.
- No regression.
- No Three.js scene.
- No audio.
- No state persistence.
- No handling of multiple faces.
- No mobile.

## Definition of done

- [ ] `npm run dev` starts cleanly, no console errors or warnings.
- [ ] Camera permission prompt appears on first load.
- [ ] Webcam feed is visible, mirrored horizontally.
- [ ] FPS in HUD reads ≥25 on a typical laptop (target 30+).
- [ ] Moving head left/right changes `nose.x` predictably.
- [ ] Moving head up/down changes `nose.y` predictably.
- [ ] Leaning forward increases `interocularDistance`; leaning back decreases it.
- [ ] Rotating head changes `rotation` values; the axes feel correct (yaw = turning
      left/right, pitch = nodding, roll = tilting).
- [ ] Pressing `H` hides/shows the HUD.
- [ ] Covering the camera briefly fires `tracker:lost` once (not repeatedly).
- [ ] Uncovering re-starts `tracker:frame` emission.
- [ ] Code respects layer separation: nothing in `tracking/` imports from `hud/` or
      vice versa; they communicate only through `EventBus`.
