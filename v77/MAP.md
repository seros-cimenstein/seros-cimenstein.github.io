# Project map

```text
├── Front door (/)
│   ├── index.html — content and route selection
│   ├── page/
│   │   ├── app.js — install button and service worker registration
│   │   ├── styles.css — page and Level 0 presentation
│   │   ├── fonts/ — Clark Hand faces
│   │   ├── icons/ — site and install icons
│   │   └── media/ — project imagery
│   ├── Seref_Cimen_CV.pdf — linked CV
│   ├── manifest.webmanifest — install metadata
│   └── sw.js — network-first cache and offline navigation
├── Level 0 (/; shares index.html)
│   ├── level0/deep/
│   │   ├── parts.json — browser load order
│   │   ├── 01-contract.js — constants, chunk seams, box modes, grammar selection and recall order
│   │   ├── 02-finishes.js — yellow office finish and depth-based fog tint
│   │   ├── 04-walls.js — layout geometry pipeline, wall helpers and face budgets
│   │   ├── 05-skeleton.js — open floors of free-standing partitions, their crowding field, and pillared halls
│   │   ├── 06-relief.js — the connector a module shares with the storey above or below (ramp hall, stair, ladder room, floor drop) and its fittings, or an enclosed low or sunken room (steps or a ramp)
│   │   ├── 07-faces-lights.js — faces clipped to metre cells and lamp plans
│   │   ├── 08-reach.js — room extraction, walkable flood and reachability repair
│   │   ├── 09-linalg.js — eigensolver, unitary evolution and matrix products
│   │   ├── 10-camera.js — camera frustum, chunk visibility and body proximity
│   │   ├── 11-layout.js — seam ownership, layout finalization and hashing
│   │   ├── 12-state.js — region states, evolution, collapse and entangled pairs
│   │   ├── 13-system.js — simulation lifecycle, serialized state and replay
│   │   └── quantum.js — installs layers and exposes the quantum model
│   ├── level0/render/
│   │   ├── parts.json — browser load order
│   │   ├── 01-chunks.js — fixed tour, classical chunks, seams and seed
│   │   ├── 02-deep-plan.js — adapts quantum plans and diagnostic shells to chunks
│   │   ├── 03-store.js — chunk cache and least-recently-used eviction
│   │   ├── 04-window.js — resident grids, camera origin, versions and bake scheduling
│   │   ├── 06-queries.js — world-space geometry and visibility queries
│   │   ├── 07-lighting.js — preview and final light-map bakes
│   │   ├── 08-textures.js — seeded surface textures and light-map sampling
│   │   ├── 09-tone.js — tone, tint, fog and texture offsets
│   │   ├── 10-raycaster.js — cameras, ray traversal and shading
│   │   ├── 11-figures.js — people traced as solid bodies, lit like the room
│   │   └── render.js — installs layers and exposes the canvas renderer
│   ├── level0/app/
│   │   ├── parts.json — browser load order
│   │   ├── 01-deep.js — quantum observation, prewarming and return visits
│   │   ├── 02-panels.js — scene controls, panel wall slots and Clark's drawing placements
│   │   ├── 03-paths.js — tour stops, pathfinding and scroll distances
│   │   ├── 04-camera.js — tour and roam camera poses and look offsets
│   │   ├── 05-projection.js — tour panel and drawing projection and visibility
│   │   ├── 06-hud.js — pose display and quantum survey
│   │   ├── 07-frames.js — frame budgets, stills and light-bake scheduling
│   │   ├── 08-modes.js — Walk and Still modes, relayout and seed control
│   │   ├── 09-roam.js — free-roam movement, noclip, controls, sound, fixture flicker and the VHS camcorder state
│   │   ├── 10-input.js — tour input, visibility, resize and motion preferences
│   │   ├── 11-bench.js — benchmark instrumentation and test hook
│   │   ├── 12-settings.js — free-roam settings in the lab HUD (quality, view distance, VHS, animations, noclip)
│   │   ├── 13-trail.js — the walked trail, breadcrumbs on the carpet, and the ones that get eaten
│   │   ├── 14-sketch.js — Clark's pencil sketch map of the rooms you have walked
│   │   ├── 15-phone.js — phone comforts in free roam: full screen, screen kept awake, tilt to look
│   │   └── world.js — installs layers and starts the page driver
│   ├── level0/drawings/ — Clark's drawings (SVG), tour only
│   └── level0/feel/
│       ├── audio.js — synthesized roam sound
│       ├── vhs.js — camcorder post pass for free roam (VHS, on by default)
│       └── body.js — roam body: stairs, ladders, chutes, falls, jump and crouch
├── Lab (/?lab)
│   ├── lab.html — lab page, HUD and import map
│   ├── lab/app/
│   │   └── main.js — boot, frame loop and test hook
│   ├── lab/planner/
│   │   ├── 01-util.js — planner math, random draws and constants
│   │   ├── 02-site.js — jittered grid, buildings and deterministic shared doors
│   │   ├── 03-plans.js — cell grammar, room connectivity and anomaly budgets
│   │   ├── 04-finishes.js — building colors, finishes and material palettes
│   │   ├── 05-rooms.js — builds room shells and coordinates lighting and furnishing
│   │   ├── 06-lights.js — lamp placement and circuit pacing
│   │   ├── 07-placement.js — footprints, wall placement and keep-out checks
│   │   ├── 08-props.js — prop geometry and wall-backed positioning
│   │   ├── 09-architecture.js — interior architectural features
│   │   ├── 10-program.js — ordinary room furnishing programs
│   │   ├── 11-anomalies.js — constructs the planned room anomalies
│   │   └── gen.js — assembles the per-seed planner and builder API
│   ├── lab/scene/
│   │   ├── 01-cell-store.js — cell layouts, epochs and shared door toggles
│   │   ├── 02-materials.js — texture cache, shaders and shared scene uniforms
│   │   ├── 03-light-math.js — deterministic dirt noise and lighting bounds
│   │   ├── 04-bake.js — tessellates boxes, bakes lighting and installs meshes
│   │   ├── 05-streaming.js — schedules nearby layouts and bakes; records timings
│   │   ├── 06-queries.js — collision, ray, room and site queries
│   │   ├── 07-lamps.js — live lamp levels and baked-mesh shader channels
│   │   ├── 08-sound.js — hum and reverb from lamps and rooms
│   │   ├── 09-events.js — dread, stretch, seal and knock events
│   │   ├── 10-landmarks.js — camera poses from epoch-zero plans
│   │   ├── 11-diagnostics.js — scene description and debug inspection API
│   │   ├── layout.js — records one cell’s boxes and lamps without WebGL
│   │   └── world.js — assembles the streamed scene and its API
│   ├── lab/body/
│   │   ├── physics.js — floors, collision and headroom
│   │   └── player.js — movement, viewpoint and controls
│   ├── lab/feel/
│   │   ├── audio.js — synthesized lab sound
│   │   └── post.js — WebGL post-processing
│   ├── lab/textures/
│   │   └── surfaces.js — procedural surface textures
│   └── vendor/three/ — local three.js modules and add-ons
├── Shared
│   ├── shared/arch.js — site plan, circulation, pacing, deep seams and lab zones
│   ├── shared/gait.js — gait and body motion
│   └── shared/figure.js — people as round-cone recipes (Şeref)
├── Tools
│   ├── tools/level0/ — model, renderer and experience probes; image goldens
│   ├── tools/lab/ — layout checks, plan sheets and landmark captures
│   ├── tools/page/ — browser checks and performance benches
│   └── tools/lib/engine.js — engine list and shared Node loaders
└── Docs
    ├── README.md — run and check commands
    ├── MAP.md — this map
    ├── docs/ENGINEERING.md — design and measurement history
    ├── docs/REFOCUS.md — development notes
    └── .omp/agents/ — role scopes and review rubrics
```

## How Level 0 loads

The inline engine list in `index.html` loads classic scripts in order: shared architecture, deep parts, renderer parts, audio/gait, page-driver parts, then `page/app.js`. Each split folder follows its `parts.json`, entry last. Each numbered script registers an installer in `QuantumParts`, `Level0Parts` or `WorldParts`. The entry calls the installers with a shared object, runs their returned `link()` functions after installation, then builds the public API or starts the page driver.

To add a part, create an `NN-name.js` layer, register its installer, add it before the entry in that folder’s `parts.json`, and update the entry’s installer list. Paste the output of `node tools/lib/engine.js --print` into the inline engine list in `index.html`, then run `node tools/lib/engine.js --check`.

## How the lab loads

`lab.html` maps `three` and `three/addons/` to the bundled modules in `vendor/three/`. It loads the shared architecture and gait scripts before the `lab/app/main.js` ES module. The entry imports the scene, player, audio and post-processing modules; the scene imports the planner. The lab does not use Level 0’s part manifests or installer registries.

## Which check proves what

Run from the repo root. Browser commands expect a local server on port 8417 and Playwright with Chromium.

| Check command | Covers |
| --- | --- |
| `node tools/level0/golden.js --check` | 152 identical images across 60 poses; also compares baked light maps. |
| `node tools/level0/quantum-check.js` | Deep geometry, seams, reachability, lighting plans and quantum simulation rules. |
| `node tools/level0/storey-check.js` | Connectors match across storeys, headroom, a way back up from every floor drop, and an invisible storey move. |
| `node tools/level0/quantum-integration.js` | Plan-to-renderer agreement, protected tour, visibility and cost. |
| `node tools/level0/map-check.js` | Eleven deep-map gates for rooms, circulation, light and continuity. |
| `node tools/level0/boxiness.js` | Axis alignment, face budgets, sealed plans and traps. |
| `node tools/level0/surface-check.js` | Synthetic fixture for render-path agreement at floor and ceiling changes and wall faces. |
| `node tools/level0/ceiling-check.js` | Render paths match an independent ceiling march; column events are preallocated. |
| `node tools/level0/gait-check.js` | Strides, footfalls, camera motion, landing, take-off, stride-to-stride variation, crouch and reduced motion. |
| `node tools/level0/walk-check.js` | The roam body through every multi-storey structure: routes up and down, no sinking, jumps, hopping stairs, crouch and chutes. |
| `node tools/lab/lab-check.mjs` | Lab palettes, circulation, reachability, pacing, lights and layout cost. |
| `python3 tools/page/page-check.py` | Recruiter and Level 0 behavior, fallbacks, offline cache and idle roam. |
| `python3 tools/lab/lab-frames.py --seed 42` | Captures lab landmark views and fails on console errors. |
| `node tools/lib/engine.js --check` | Inline engine list matches the part manifests and shared scripts. |
