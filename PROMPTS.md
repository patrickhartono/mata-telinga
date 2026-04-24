# Claude Code Prompts

Copy-paste these into Claude Code in order. Review output between each prompt before
moving on.

---

## Prompt 1 — Orientation

Use this as your very first message in a new Claude Code session, from inside the
project folder.

```
Before doing anything, read the following files in order:

1. CLAUDE.md
2. specs/00-overview.md
3. specs/01-tracking.md

After reading, summarize back to me in 5-8 bullet points:
- The project's artistic goal
- The four-layer architecture and how layers communicate
- What Phase 1 specifically requires
- What is explicitly out of scope for Phase 1
- Any ambiguities or open questions you see in the specs

Do not write any code yet. Do not create any files yet. Just read and summarize.
```

---

## Prompt 2 — Project setup

Send this after Prompt 1's summary looks correct.

```
Good. Now set up the project scaffolding.

Requirements:
- Initialize a Vite vanilla JavaScript project in the current directory.
- Install these dependencies: @mediapipe/tasks-vision, three, ml5.
- Do not install TypeScript or any testing framework.
- Create the folder structure shown in specs/01-tracking.md under src/.
- Create empty placeholder files for FaceTracker.js, features.js, EventBus.js,
  DebugHUD.js, and main.js — each with just a one-line comment describing its
  purpose and an empty export.
- Configure index.html with a title, a <video> element for the webcam, and a
  root container div. Minimal CSS: full viewport, black background, no margins.
- Add an .nvmrc or note in README if a specific Node version is needed.

When done:
- Run `npm install` and confirm it completes without errors.
- Run `npm run dev` to confirm the dev server starts, then stop it.
- Show me the final folder tree and the package.json dependencies block.

Do not implement Phase 1 logic yet. Scaffolding only.
```

---

## Prompt 3 — Phase 1 implementation

Send this after setup is verified.

```
Now implement Phase 1 per specs/01-tracking.md.

Work in this order, and pause between steps to show me the file before moving on:

1. EventBus.js — a tiny pub/sub. Methods: on(event, handler), off(event, handler),
   emit(event, payload). No dependencies. Keep it under 40 lines.

2. features.js — pure functions only. Export:
   - extractInterocularDistance(landmarks)
   - extractNose(landmarks, videoWidth, videoHeight)
   - extractRotation(transformationMatrix) — returns { pitch, yaw, roll } in radians
   Use the landmark indices specified in the spec. For rotation, implement a
   small pure-JS helper to extract Euler angles from a 4x4 row-major matrix.
   Do not import three.js here.

3. FaceTracker.js — class that wraps MediaPipe. Constructor takes an EventBus and
   a <video> element. Methods: start(), stop(). Internally it requests webcam,
   initializes Face Landmarker in VIDEO mode with numFaces: 1 and
   outputFacialTransformationMatrixes: true, then runs a requestAnimationFrame
   loop. Each frame: call detectForVideo, extract features via features.js, emit
   tracker:frame. Debounce tracker:lost so it fires once per transition.

4. DebugHUD.js — class that creates a DOM overlay, subscribes to tracker:frame,
   and updates its display. Shows FPS (computed from frame timestamps), face
   detected Y/N, interocular distance, nose x/y, rotation in degrees. Listens for
   the H key to toggle visibility. Styling inline or in a small CSS block:
   monospace, semi-transparent dark background, fixed top-right, padding.

5. main.js — wire it all together. Create EventBus, get <video> element, create
   FaceTracker, create DebugHUD, call tracker.start(). Handle webcam permission
   denial with a clear in-DOM error message.

After each file, run `npm run dev` mentally (or actually, if convenient) and
predict what should happen. After the last file, run it for real and walk through
the Definition of done checklist from specs/01-tracking.md. Report status of each
checkbox — pass, fail, or uncertain. For any fail or uncertain, describe what you
observe versus what the spec expects.

Do not add features not in the spec. Do not add calibration, regression, Three.js,
or audio. Phase 1 only.
```

---

## Prompt 4 — Triage (only if Prompt 3 reports issues)

Only send this if Prompt 3 reported any failed or uncertain checklist items.

```
For each failed or uncertain item, propose a minimal fix. For each proposal, tell
me:
- The root cause as you understand it
- The smallest change that would fix it
- Any risk the change introduces to other parts of the code

Do not apply the fixes yet. Wait for my confirmation on each one.
```

---

## Notes on working with Claude Code

- Each prompt above is self-contained. If the session ends or you need to restart,
  begin again with Prompt 1 so Claude Code re-reads the specs.
- If Claude Code starts drifting — adding features beyond the spec, creating
  unrequested files, or skipping steps — interrupt and say: "Stop. Re-read
  specs/01-tracking.md. Only implement what is in scope there."
- The "Out of scope" sections in specs exist specifically so you can point to them
  when this happens.
- When Phase 1 passes the Definition of done, come back to the planning chat
  before writing specs/02-calibration.md. Real behavior of Phase 1 should inform
  Phase 2's design.
