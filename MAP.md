# Project map

```text
├── Front door (/)
│   ├── index.html — content and route selection
│   ├── page/
│   │   ├── styles.css — page and Level 0 presentation
│   │   ├── fonts/ — Clark Hand faces
│   │   ├── icons/ — site icons
│   │   └── media/ — project imagery
│   ├── Seref_Cimen_CV.pdf — linked CV
│   └── sw.js — retires the service worker and offline cache of earlier versions
├── Level 0 (/; shares index.html)
│   ├── level0/deep/
│   │   ├── parts.json — browser load order
│   │   ├── 01-contract.js — constants, chunk seams, box modes, grammar selection and recall order
│   │   ├── 02-finishes.js — territory floor, wall and ceiling planes and depth-based fog tint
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
│   │   ├── 06-hud.js — pose display
│   │   ├── 07-frames.js — frame budgets, stills and light-bake scheduling
│   │   ├── 08-modes.js — Walk and Still modes, relayout and seed control
│   │   ├── 09-roam.js — free-roam movement, noclip, controls, sound, fixture flicker and the VHS camcorder state
│   │   ├── 10-input.js — tour input, visibility, resize and motion preferences
│   │   ├── 11-bench.js — benchmark instrumentation and test hook
│   │   ├── 12-settings.js — free-roam settings in the HUD (quality, view distance, VHS, animations, noclip)
│   │   ├── 13-trail.js — the walked trail the sketch map draws, and the points that get eaten
│   │   ├── 14-sketch.js — Clark's pencil sketch map of the rooms you have walked
│   │   ├── 16-people.js — the Sleeper: where he appears, his walk and his sound
│   │   └── world.js — installs layers and starts the page driver
│   ├── level0/drawings/ — Clark's drawings (SVG), tour only
│   └── level0/feel/
│       ├── audio.js — synthesized roam sound
│       ├── vhs.js — camcorder post pass for free roam (VHS, on by default)
│       └── body.js — roam body: stairs, ladders, chutes, falls, jump and crouch
├── Shared
│   ├── shared/arch.js — site plan, pacing and deep seams
│   ├── shared/gait.js — gait and body motion
│   ├── shared/figure.js — people as round-cone recipes (the Sleeper)
│   └── shared/ragdoll.js — the Sleeper's physics walk
├── Tools
│   ├── tools/level0/ — model, renderer and experience probes; image goldens
│   ├── tools/page/ — browser checks and performance benches
│   └── tools/lib/engine.js — engine list and shared Node loaders
└── Docs
    ├── README.md — run and check commands
    ├── MAP.md — this map
    ├── docs/ENGINEERING.md — design notes and benches
    ├── docs/BIOMES.md — the biomes and their checks
    ├── docs/PEOPLE.md — the Sleeper
    └── docs/TASTE.md — how it should look and feel
```

## How Level 0 loads

The inline engine list in `index.html` loads classic scripts in order: shared architecture, deep parts, renderer parts, VHS and audio, gait and the Sleeper's body, then the page-driver parts. Each split folder follows its `parts.json`, entry last. Each numbered script registers an installer in `QuantumParts`, `Level0Parts` or `WorldParts`. The entry calls the installers with a shared object, runs their returned `link()` functions after installation, then builds the public API or starts the page driver.

To add a part, create an `NN-name.js` layer, register its installer, add it before the entry in that folder’s `parts.json`, and update the entry’s installer list. Paste the output of `node tools/lib/engine.js --print` into the inline engine list in `index.html`, then run `node tools/lib/engine.js --check`.

## Which check proves what

Run from the repo root. Browser commands expect a local server on port 8417 and Playwright with Chromium.

| Check command | Covers |
| --- | --- |
| `node tools/level0/golden.js --check` | 152 identical images across 60 poses; also compares baked light maps. |
| `node tools/level0/quantum-check.js` | Deep geometry, seams, reachability, lighting plans and quantum simulation rules. |
| `node tools/level0/storey-check.js` | Connectors match across storeys, headroom, a way back up from every floor drop, and an invisible storey move. |
| `node tools/level0/quantum-integration.js` | Plan-to-renderer agreement, protected tour, visibility and cost. |
| `node tools/level0/quantum-eviction.js` | The live-region cap; a room evicted from the model comes back with the same geometry on return. |
| `node tools/level0/map-check.js` | Eight deep-map gates for rooms, circulation, light and continuity. |
| `node tools/level0/biome-check.js` | Territory coverage, v6 replay and fitted plans walked with the roam body. |
| `node tools/level0/biome-material-check.js` | Finish planes, facing walls, unchanged depth buffers and floor acoustics. |
| `node tools/level0/boxiness.js` | Axis alignment, face budgets, sealed plans and traps. |
| `node tools/level0/surface-check.js` | Synthetic fixture for render-path agreement at floor and ceiling changes and wall faces. |
| `node tools/level0/ceiling-check.js` | Render paths match an independent ceiling march; column events are preallocated. |
| `node tools/level0/gait-check.js` | Strides, footfalls, camera motion, landing, take-off, stride-to-stride variation, crouch and reduced motion. |
| `node tools/level0/walk-check.js` | The roam body through every multi-storey structure: routes up and down, no sinking, jumps, hopping stairs, crouch and chutes. |
| `node tools/level0/vhs-check.js` | The camcorder pass: repeatable output, reduced motion, untouched pillarbox, bloom and cost. |
| `node tools/level0/people-check.js` | The Sleeper's balance controller and posed body. |
| `node tools/level0/sleeper-runtime-check.js` | The Sleeper in the page driver: spawning upright, supported steps, trenches and walls, removal when his floor changes. |
| `python3 tools/page/page-check.py` | Front door and Level 0 behavior, fallbacks, the roam checkpoint and idle roam. |
| `node tools/lib/engine.js --check` | Inline engine list matches the part manifests and shared scripts. |
