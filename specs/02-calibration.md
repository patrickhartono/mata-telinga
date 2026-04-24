# Spec 02: Onboarding Calibration Ritual

## Goal

A first-run experience that personalizes the system to this user's body, webcam,
and seating. The user is guided through a ~25-30 second ritual in which they
perform a series of smooth head movements. During the ritual the system collects
(feature, target) training pairs and, at the end, trains three ml5 regression
models — one each for world-space x, y, z. After the ritual, the system transitions
to the main experience (placeholder for Phase 4) and the mapping layer begins
emitting `position:update` events on every tracker frame.

This phase is deliberately expressive. It is not merely a setup screen; it is the
user's first encounter with the piece. Treat it as a small rite.

## Visual concept — particle field with eye anchoring

The screen is dark. A field of small particles (~1500-2500) drifts slowly across
the viewport in a Brownian-ish ambient motion. When a face is detected, the
particles begin to respond to the user's eye positions — they are weakly attracted
toward the midpoint between the two eyes (projected to screen space), forming a
soft, drifting cloud that tracks the user's gaze center. The effect should feel
like iron filings responding to a magnet buried behind the screen.

During sampling stages, the attraction strength pulses — the particles converge
more tightly when the system is actively recording, then relax between stages.
On stage completion, a brief expansion burst radiates outward from the eye
midpoint.

Technical approach:
- Use a full-viewport `<canvas>` with 2D context (not WebGL — keep the surface
  simple so the shader work stays concentrated in Phase 4).
- Particles are plain objects with `{ x, y, vx, vy }`. Update each frame: small
  random jitter + pull toward current eye anchor (if face detected) + damping.
- Render as small alpha-blended circles, additive blending for soft glow.
- The canvas sits above the webcam `<video>` element (which is dimmed or hidden
  during onboarding — decide in implementation). HUD remains on top, toggleable.

Instructions appear as thin, small-caps typography low on the screen. Minimal
motion on the text — fade in, hold, fade out.

## Ritual structure

Five stages. Total target duration ~26 seconds.

| # | Name            | Duration | Instruction                                    | Target collection                           |
|---|-----------------|----------|------------------------------------------------|---------------------------------------------|
| 0 | Neutral         | 4 s      | "Look at the center. Breathe."                 | Sample baseline features for the last 2 s.   |
| 1 | Horizontal      | 6 s      | "Slowly turn left, then right, then center."   | Sample continuously; target x interpolates.  |
| 2 | Vertical        | 6 s      | "Slowly look up, then down, then center."      | Sample continuously; target y interpolates.  |
| 3 | Depth           | 6 s      | "Lean forward, then back, then return."        | Sample continuously; target z interpolates.  |
| 4 | Confirmation    | 4 s      | "Return to center. Training the model…"        | Train regressions; display completion.       |

Target interpolation: within a sweep stage, the expected target follows a smooth
cosine curve across the stage's duration — e.g. horizontal target x goes
`0 → -1 → 0 → +1 → 0` following a `-sin(2π · t/duration)` shape. This assumes the
user follows the instruction at roughly the guided pace; small timing mismatches
are tolerable because the regression averages across many samples. We do not
ask the user to time themselves to a metronome — the pacing is implicit in the
instruction text and the pulse of the particles.

Sampling rate: one sample per `tracker:frame`. With ~30 fps and 6 s sweep that's
~180 samples per axis, comfortably sufficient for a 3-feature → 1-output
regression.

## Inputs

- `tracker:frame` events from Phase 1 (features per frame).
- `tracker:lost` — if the face is lost mid-stage, pause the stage timer, show a
  "Face lost — return to view" message, and resume when `tracker:frame` returns.

## Outputs

- Emits `calibration:stage` at each stage transition: `{ stage, name, progress }`.
  `progress` is 0..1 within the current stage.
- Emits `calibration:sample` on each collected sample during sweep stages (useful
  for HUD visualization): `{ stage, features, target }`.
- Emits `calibration:complete` once training finishes: `{ model }`, where `model`
  is an object exposing `predict(features) → { x, y, z }`. This object is the
  handoff to the Mapping layer.
- Emits `calibration:failed` if training diverges or face is lost for >5 s mid-
  ritual, with a retry prompt.

## Feature vector for regression

Input features per sample — a 5-dimensional vector:

```
[ interocularDistance, nose.x, nose.y, rotation.yaw, rotation.pitch ]
```

Rationale:
- IOD drives depth.
- Nose x/y drives lateral position.
- Yaw and pitch provide fine rotational cues that let the regression distinguish
  "turned head" from "moved head laterally" — this is the hybrid control
  decision from planning.
- Roll is excluded: it's mostly noise for parallax purposes and would pollute the
  regression. (If Phase 4 needs roll for something expressive — e.g. camera tilt —
  we can add it later without retraining.)

Output: three independent scalar regressions. Each ml5 neural network has input
shape 5, one hidden layer (sensible defaults — 16 units), output shape 1. Task
`'regression'`.

Training runs in the Confirmation stage. ml5 training is async; show the
"Training the model…" instruction while it runs and extend the stage if needed
(up to 10 s hard cap before emitting `calibration:failed`).

## File structure additions

```
src/
├── calibration/
│   ├── OnboardingRitual.js     # state machine: stage timing, sample collection
│   ├── CalibrationUI.js        # particle field, instruction text, fade logic
│   ├── ParticleField.js        # particle system, eye-anchoring dynamics
│   ├── RegressionTrainer.js    # ml5 wrapper — 3 parallel regressions
│   └── CalibrationModel.js     # lightweight object returned by training
└── core/
    └── AppState.js             # new — tracks { phase: 'onboarding' | 'running' }
```

`main.js` changes: on startup, construct `OnboardingRitual` and `CalibrationUI`
first. When `calibration:complete` fires, store the model in `AppState`, unmount
the onboarding UI, and (for Phase 2) simply log "ready" — the Mapping layer
and the Phase 4 visual will consume the model later.

## Behavior

- App starts in `phase: 'onboarding'`. Main.js constructs the ritual components
  before starting the face tracker — but the tracker can start immediately; the
  onboarding UI simply waits for the first detected face before beginning
  Stage 0.
- First-face-detected triggers a 1.5 s "settling" pause before Stage 0 starts,
  so the user isn't ambushed.
- Each stage advances automatically when its timer elapses. There is no
  user-triggered "next" button — the ritual is a continuous motion.
- Instruction text fades in over 400 ms at stage start, holds, fades out over
  300 ms at stage end.
- On `tracker:lost` mid-sweep: pause the stage timer (freeze `progress`), dim
  particles, show "Return to view" text. On tracker recovery, wait 800 ms for
  settling, then resume. If lost for >5 s total across the ritual, fail and
  restart from Stage 0.
- Samples are only collected during Stages 1-3, not Stage 0 or 4.
- Stage 0 samples are used solely to compute a "neutral feature" — this is
  subtracted from all subsequent samples before feeding the regression, so each
  user's regression learns *deviations from their own neutral*, not absolute
  feature values. This is the "personalization" core.

## Visual details

- Background: true black (`#000000`).
- Particles: fill `rgba(200, 220, 255, α)` where α varies per particle (0.2-0.6).
  Radius 0.8-2 px. Additive blending via `ctx.globalCompositeOperation = 'lighter'`.
- Particle count: 2000. Target 60 fps; if fps drops below 45, halve the count
  once (one-shot adaptive degradation; no further changes).
- Eye anchor: midpoint between landmarks 33 and 263, projected to canvas
  coordinates. If face not detected, anchor relaxes to viewport center.
- Attraction force: `F = k * (anchor - particle.pos)`, with `k = 0.0008` in
  ambient state, `k = 0.004` during active sweep, interpolated smoothly at stage
  transitions.
- Damping per frame: `v *= 0.94`.
- Burst on stage complete: briefly add outward radial velocity to all particles
  within 120 px of the anchor. Single impulse, not sustained.

Typography: a thin humanist sans (system `ui-sans-serif`, letter-spacing 0.15em,
uppercase). Font-size 14-16 px. Color `rgba(220, 220, 220, 0.85)`. Positioned
`bottom: 12vh`, center-aligned.

## Out of scope

- Audio. No drone, no click, no tone. Silent onboarding. Audio lands in Phase 5.
- Three.js. No 3D scene yet — the visual consumer is Phase 4.
- Persistence of the trained model across sessions. Each session recalibrates.
- Responsive mobile layout. Desktop only.
- User ability to skip, replay, or manually advance stages. The ritual runs once,
  continuously, per session.
- A "calibration quality score". We trust the regression; Phase 4 will surface
  any badness as uncomfortable camera behavior, which we address there if needed.

## Definition of done

- [ ] On cold load, after webcam permission, the onboarding view appears:
      black background, drifting particles, no instruction text yet.
- [ ] When a face is first detected, the particles begin anchoring to the eye
      midpoint within 1-2 s. Moving the face moves the particle cluster.
- [ ] After the 1.5 s settling pause, Stage 0 instruction fades in.
- [ ] Stages advance automatically per the table above. Instruction text
      updates at each stage with a fade transition.
- [ ] During sweep stages, particles visibly tighten around the anchor (stronger
      attraction).
- [ ] `calibration:sample` events fire during sweep stages only (verifiable via
      a temporary `console.count` in main.js during testing).
- [ ] Covering the camera mid-ritual freezes the stage timer and shows a
      "Return to view" message. Uncovering resumes after ~800 ms.
- [ ] In the Confirmation stage, training runs without blocking the UI (particle
      animation continues).
- [ ] On completion, `calibration:complete` fires with a model object that
      exposes `predict(features)` and returns `{ x, y, z }` numbers. The
      onboarding view unmounts and a placeholder "ready" message logs to console.
- [ ] Immediately after completion, feeding live `tracker:frame` features into
      `model.predict()` produces values where:
        - moving head left/right changes x monotonically
        - moving head up/down changes y monotonically
        - leaning forward/back changes z monotonically
      (Not necessarily in [-1, 1] range — just monotonic and reasonable.)
- [ ] Layer separation holds: `calibration/` does not import from `tracking/`
      or `hud/`. All cross-layer communication via EventBus.
- [ ] HUD toggle (H key) still works throughout the ritual and after.
- [ ] No regressions in Phase 1 behavior — tracker still emits, HUD still
      shows FPS and features.
