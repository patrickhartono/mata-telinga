# Spec 00: Project Overview

## Artistic goal

A personalized audiovisual composition for the web. The user's head position in
physical space (captured via webcam) drives:

1. A virtual camera inside a Three.js scene (creating real parallax, not simulated
   mouse-driven parallax).
2. The position of a 3D audio listener (spatial audio responds to head movement).

Personalization happens through a calibration ritual at session start. This ritual
is both a technical necessity (per-user, per-webcam, per-seating parameters differ)
and an artistic device (the work visibly "tunes itself" to the individual).

## System layers

```
┌─────────────────────────────────────────────────────┐
│ PERCEPTION       MediaPipe Face Landmarker          │
│                  → features (interocular dist,      │
│                     nose xy, head rotation)          │
└──────────────────────┬──────────────────────────────┘
                       │ tracker:frame
                       ▼
┌─────────────────────────────────────────────────────┐
│ CALIBRATION      Onboarding ritual (4 stages)       │
│                  → collects (feature, target) pairs │
│                  → trains 3 regression models       │
└──────────────────────┬──────────────────────────────┘
                       │ calibration:complete
                       ▼
┌─────────────────────────────────────────────────────┐
│ MAPPING          Regression inference + smoothing   │
│                  → (x, y, z) in world units         │
└──────────────────────┬──────────────────────────────┘
                       │ position:update
        ┌──────────────┴──────────────┐
        ▼                             ▼
┌──────────────────┐          ┌──────────────────┐
│ VISUAL CONSUMER  │          │ AUDIO CONSUMER   │
│ Three.js camera  │          │ Tone.js Listener │
└──────────────────┘          └──────────────────┘
```

## Event contracts

| Event                    | Payload                                    | Emitter       |
|--------------------------|--------------------------------------------|---------------|
| `tracker:frame`          | `{ features, faceDetected, timestamp }`    | FaceTracker   |
| `tracker:lost`           | `{}`                                       | FaceTracker   |
| `calibration:stage`      | `{ stage, progress }`                      | Onboarding    |
| `calibration:complete`   | `{ model }`                                | Onboarding    |
| `position:update`        | `{ x, y, z, raw, smoothed }`               | Mapping       |
| `hud:toggle`             | `{ visible }`                              | HUD           |

## Phases

- **Phase 1**: Tracking foundation (see `01-tracking.md`) — current.
- **Phase 2**: Onboarding ritual UI + calibration data collection (`02-calibration.md`).
- **Phase 3**: Regression training + inference + smoothing (`03-mapping.md`).
- **Phase 4**: Three.js visual consumer with user's shaders (`04-visual.md`).
- **Phase 5**: Tone.js audio consumer.

Each phase is independently testable via the HUD and event logs.
