# mata-telinga

A web-based audiovisual composition where the user's physical head position —
captured via webcam — drives both the parallax of a virtual 3D scene and the
spatial position of a 3D audio listener. The piece opens with a calibration
ritual that tunes the system to the specific user, webcam, and seating.

Research artifact, not a product. See [`CLAUDE.md`](./CLAUDE.md) and
[`specs/00-overview.md`](./specs/00-overview.md) for the artistic framing and
architecture.

## Status

| Phase | Focus                                              | State      |
|------:|----------------------------------------------------|------------|
| 1     | Tracking foundation (MediaPipe + event bus + HUD)  | ✅ complete |
| 2     | Onboarding ritual + calibration data collection     | pending    |
| 3     | Regression training + inference + smoothing       | pending    |
| 4     | Three.js visual consumer                          | pending    |
| 5     | Tone.js audio consumer                            | pending    |

Phase 1 deliverable: webcam feed, MediaPipe Face Landmarker in VIDEO mode,
per-frame feature extraction (interocular distance, nose position, YXZ Euler
rotation), event bus, and a toggleable debug HUD. All 12 Definition-of-Done
checks in [`specs/01-tracking.md`](./specs/01-tracking.md) pass.

## Tech stack

- **Face tracking**: [`@mediapipe/tasks-vision`](https://www.npmjs.com/package/@mediapipe/tasks-vision)
- **Regression** (Phase 3): [`ml5`](https://www.npmjs.com/package/ml5)
- **Visual** (Phase 4): [`three`](https://www.npmjs.com/package/three)
- **Audio** (Phase 5): `tone` (not yet installed)
- **Dev**: [`vite`](https://www.npmjs.com/package/vite)
- **Runtime**: Node ≥20 (see [`.nvmrc`](./.nvmrc))

## Quick start

```sh
npm install
npm run dev
```

Open <http://localhost:5173> and grant camera permission. Press `H` to toggle
the debug HUD.

Note: MediaPipe WASM runtime and the Face Landmarker model are fetched from
CDN on first load (`cdn.jsdelivr.net` and `storage.googleapis.com`). First
paint after a fresh cache takes a few seconds; subsequent loads are fast.

## Architecture

Four layers communicating only via a typed `EventBus`. No cross-layer imports.

```
Perception (MediaPipe)  →  Calibration  →  Mapping  →  Consumers (Visual, Audio)
        │                       │              │              │
     tracker:frame       calibration:*    position:update    (subscribe)
     tracker:lost
```

Only Phase 1 (Perception + HUD) is implemented so far.

## Project structure

```
.
├── CLAUDE.md              # project conventions for Claude Code
├── PROMPTS.md             # the prompt workflow used to build this
├── specs/                 # per-phase specifications
│   ├── 00-overview.md
│   └── 01-tracking.md
├── index.html             # Vite entrypoint
└── src/
    ├── main.js            # wires bus, tracker, HUD
    ├── core/
    │   └── EventBus.js    # pub/sub (on, off, emit)
    ├── tracking/
    │   ├── FaceTracker.js # MediaPipe wrapper; emits tracker:*
    │   └── features.js    # pure feature-extraction helpers
    └── hud/
        └── DebugHUD.js    # toggleable debug overlay
```

## Controls

| Key | Action                |
|-----|-----------------------|
| `H` | Toggle the debug HUD  |

## License

TBD.
