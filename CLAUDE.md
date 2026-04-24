# Project: Personalized AV Composition (working title)

## Vision

A web-based audiovisual composition where the user's physical position in front of
the screen controls both (a) the parallax of a 3D virtual scene and (b) the spatial
position of the 3D audio field. The piece is *personalized*: it begins with a
calibration ritual — reminiscent of Face ID activation — in which the user "tunes"
the system to their own body, webcam, and seating. The system is not generic; it is
fitted to a specific person in a specific space for a specific session.

This is an artistic research artifact, not a product. Code quality matters, but
expressive intent and perceptual fidelity matter more. When forced to choose between
architectural purity and a moment that "feels right" in the work, choose the
feeling.

## Tech stack

- **Face tracking**: `@mediapipe/tasks-vision` (Face Landmarker). Native 3D landmarks
  + facial transformation matrix. WebGL/WASM accelerated.
- **Regression**: `ml5` (`ml5.neuralNetwork`, task: `'regression'`). Three parallel
  single-output models for x, y, z head position.
- **Visual**: `three` + custom GLSL shaders (user-provided).
- **Audio** (Phase 2, not yet in scope): `tone` with `Panner3D` + `Listener`.
- **Dev**: `vite` for dev server and bundling.

## Architectural principles

1. **Layer separation.** Four layers: Perception → Calibration → Mapping → Consumers
   (Visual, Audio). Each layer has a single responsibility and communicates via
   events on a shared `EventBus`. Do not cross layer boundaries.

2. **Event-driven.** Layers emit typed events. Consumers subscribe. Never reach
   across layers via direct imports of state. The `EventBus` in `src/core/` is the
   only shared surface.

3. **Feature extraction, not raw landmarks.** The tracking layer emits *features*
   (interocular distance, nose position, head rotation euler angles) — not raw 478
   landmarks. Downstream code works with features.

4. **One source of truth.** `src/core/AppState.js` holds global state
   (calibration status, current phase, current mapped position). No duplicate state
   in other modules.

5. **Toggleable HUD.** A debug overlay (key `H` to toggle) shows live values. It is
   always implementable as a pure subscriber to events — it never mutates state.

## Coding conventions

- ES modules, `.js` extension (not `.mjs`).
- Class per file when the file exports a class; filename matches class name.
- Named exports for utilities, default export for classes.
- No TypeScript (keep hackathon velocity high).
- Small files (<200 lines preferred).
- JSDoc on public methods for IDE hinting.

## Current phase

**Phase 1: Tracking foundation.** See `specs/01-tracking.md`. Out of scope for
Phase 1: calibration, regression, Three.js scene, audio. Only MediaPipe tracking,
feature extraction, event emission, and HUD.

## Verification protocol

After implementing a spec, before declaring done:
1. Run `npm run dev` and confirm no console errors.
2. Walk through the spec's "Definition of done" checklist explicitly.
3. Report any deviations or open questions back to the user.

## Explicitly out of scope across all phases (unless the user says otherwise)

- User accounts, persistence, backend.
- Mobile touch controls (desktop + webcam only).
- Multiple faces. Track one face, ignore others.
- Production deployment concerns.
