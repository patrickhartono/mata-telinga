# Spec 03 + 04: Mapping Layer + Visual Consumer

## Overview

Two phases implemented together because the visual consumer's camera
is the direct consumer of the mapping layer's output. Building them
in isolation would require stub data; building them together lets us
verify the full pipeline end-to-end.

---

# PHASE 3: Mapping Layer

## Goal

Wire calibration model output to a smooth, continuous `position:update`
event stream. Apply one-euro filtering per axis.

## File structure

```
src/
└── mapping/
    ├── MappingLayer.js     # event subscriber + inference + filter
    └── OneEuroFilter.js    # pure one-euro filter, no dependencies
```

## OneEuroFilter.js

Pure JS implementation. Constructor: `new OneEuroFilter(freq,
minCutoff, beta, dCutoff)`. Method: `filter(value, timestamp) →
smoothedValue`. Use standard one-euro algorithm.

Default params for head tracking:
- `minCutoff = 1.0`
- `beta = 0.007`
- `dCutoff = 1.0`
- `freq = 30` (approximate, will self-adapt from timestamps)

## MappingLayer.js

- On `calibration:complete`: store model, create three OneEuroFilter
  instances (x, y, z).
- On `tracker:frame`: if model exists, call `model.predict(features)`,
  filter each axis, emit `position:update`:
  ```js
  { x, y, z, raw: {x,y,z}, smoothed: {x,y,z} }
  ```
- On `tracker:lost`: stop emitting. Do NOT reset filter state.
- Layer separation: no imports from calibration/ or tracking/.
  Receives model via event payload only.

## main.js change

Construct `MappingLayer(bus)` after `OnboardingRitual`. It
self-activates on events.

---

# PHASE 4: Visual Consumer

## Goal

A full-viewport WebGL shader that renders an animated fractal room
with volumetric god rays and a glass superquadric object at its center.
The virtual camera position is driven by `position:update` events from
the mapping layer, creating real head-tracked parallax.

## Architecture

Three.js fullscreen quad + ShaderMaterial. Single GLSL fragment
shader combining three source shaders provided by the user.

### Three.js setup (src/visual/Scene.js)

```js
// Minimal Three.js setup
const renderer = new THREE.WebGLRenderer({ canvas });
const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const quad = new THREE.Mesh(
  new THREE.PlaneGeometry(2, 2),
  shaderMaterial
);
scene.add(quad);
```

Uniforms:
```js
{
  iTime:       { value: 0.0 },
  iResolution: { value: new THREE.Vector2() },
  uHead:       { value: new THREE.Vector3(0, 0, 0) },
  // uHead.x = mapped x, uHead.y = mapped y, uHead.z = mapped z
  // All in roughly [-1, +1] range from regression
}
```

### Shader (src/visual/shaders/main.frag)

Combined GLSL fragment shader. ShaderToy format ported to Three.js
(gl_FragCoord available natively; add these at top):

```glsl
uniform float iTime;
uniform vec2 iResolution;
uniform vec3 uHead;   // head position from mapping layer
```

## Combined shader structure

The shader is built in layers, rendered in this order per pixel:

### Layer 1 — Fractal room + volumetric lighting

Source: user's "dune-inspired" shader.

Keep intact:
- `map(vec3 p)` — fractal SDF (mandelbox-inspired, 3 iterations)
- `fbm(vec3 p)` — fractal noise for fog density
- `renderVolume(ro, rd, depth)` — volumetric god rays + Beer's law fog
- `render(ro, rd)` — surface shading + AO + shadow
- `LIGHT_POS`, `LIGHT_COLOR`, all lighting #defines

Change:
- Remove `iMouse` dependency. Camera is driven by `uHead` instead.
- Camera position:
  ```glsl
  vec3 ro = vec3(uHead.x * 0.4, uHead.y * 0.25 + 0.3, 3.0);
  ro.xz *= rot(0.3 * iTime); // keep the slow orbit animation
  ```
  This gives a slow ambient rotation PLUS parallax offset from head.
- Keep `NUM_STEPS = 32` and `AA = 1` initially.

### Layer 2 — Glass superquadric

Source: user's glass superquadric shader.

Keep intact:
- `sqBase(vec3 p)` — superquadric SDF
- `outerSDF`, `innerSDF` — shell SDFs
- `dotNormal`, `normalOuter`, `normalInner` — normal estimation
- `march(ro, rd, inside)` — dual-shell raymarcher
- `traceGlass(ro, rd)` — full reflection/refraction trace
- `spec(refl, p)` — specular highlights
- `KEY_POS`, `BACK_POS`, `KEY_COL`, `BACK_COL`, all glass #defines
- `ROT` matrix animated by `iTime`
- `GLOW` tracker

Change:
- The glass object uses the **same camera `ro`** as Layer 1.
- The glass `sky(rd)` function should sample Layer 1's environment
  color instead of the simple gradient sky. Replace `sky(rd)` with
  a call to `roomColor(rd)` — a function that returns the fractal
  room's color for a given ray direction (single pass, no volumetrics,
  just surface + ambient for performance).

### Compositing

```glsl
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  // ... setup uv, camera ro/rd shared between both layers ...

  // Layer 1: room + volumetrics
  vec3 roomCol = render(ro, rd);  // fractal room
  float roomDepth = intersect(ro, rd);

  // Layer 2: glass object
  GLOW = 9.0;
  ROT = mat2(cos(0.3*iTime + vec4(0,11,33,0)));
  Hit glassHit = march(ro, rd, false);
  vec3 glassCol = traceGlass(ro, rd);

  // Composite: glass in front if it hits
  vec3 col;
  if (glassHit.mat != MAT_NONE) {
    // Glass with volumetric fog applied on top
    vec4 fog = renderVolume(ro, rd, glassHit.t);
    vec3 glassWithFog = glassCol * exp(fog.a) + fog.rgb;
    col = glassWithFog;
  } else {
    // Room with volumetric fog (already done inside render())
    col = roomCol;
  }

  // Glow from glass edge
  float gs = clamp(0.003 / max(GLOW, 0.002), 0.0, 0.35);
  col += vec3(0.25, 0.5, 1.0) * gs;

  // Post processing (from glass shader, applies to whole image)
  col = ACES(col);
  col = pow(max(col, 0.0), vec3(0.4545));
  col = col * 0.1 + 0.9 * col * col * (3.0 - 2.0 * col);

  // Vignette
  vec2 q = fragCoord / iResolution.xy;
  col *= 0.55 + 0.45 * pow(16. * q.x * q.y * (1.-q.x) * (1.-q.y), 0.1);

  fragColor = vec4(col, 1.0);
}
```

## File structure additions

```
src/
├── visual/
│   ├── Scene.js              # Three.js setup, rAF loop, resize handler
│   ├── ShaderCanvas.js       # manages ShaderMaterial, uniforms update
│   └── shaders/
│       └── main.frag         # combined GLSL fragment shader
```

`main.js` changes:
- After `calibration:complete` (when onboarding unmounts), construct
  and start the visual scene.
- Subscribe to `position:update` → pass x/y/z to `ShaderCanvas`
  which updates `uHead` uniform each frame.
- The visual rAF loop runs independently of the tracking loop.

## Wiring in main.js

```js
bus.on('calibration:complete', ({ model }) => {
  appState.setModel(model);
  appState.setPhase('running');
  const scene = new Scene(bus);
  scene.start();
});

bus.on('position:update', ({ x, y, z }) => {
  // ShaderCanvas reads this via EventBus subscription internally
});
```

## Out of scope

- Audio (Phase 5).
- Multiple objects in the scene.
- Post-processing passes (bloom, DOF) — single-pass only.
- Adaptive quality / resolution scaling (do this only if fps < 20).
- Mobile / touch.

## Definition of done

- [ ] After calibration completes, the shader renders full-viewport
      at ≥20 fps on a mid-range laptop (MacBook Pro M1 or equivalent).
- [ ] Moving head left/right shifts the camera laterally — the room
      appears to parallax correctly (objects at different depths move
      at different rates).
- [ ] Moving head forward/back changes apparent depth/zoom.
- [ ] The glass superquadric is visible at scene center, refracting
      the room environment.
- [ ] God rays / volumetric fog is visible in the room.
- [ ] The ROT animation on the superquadric continues (iTime-driven).
- [ ] HUD still toggleable with H key during the running phase.
- [ ] No regression in calibration — full ritual still works on reload.
- [ ] If fps drops below 20, reduce NUM_STEPS from 32 to 16 and
      report — do not optimize further without user instruction.
