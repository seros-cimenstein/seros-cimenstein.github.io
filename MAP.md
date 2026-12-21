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
│   ├── level0/world/ — the generated building beyond the collar (page, Web Worker and Node)
│   │   ├── parts.json — load order, shared by the page and the worker
│   │   ├── 01-base.js — quarter-metre grid, tile, band and region sizes, seeded hashes
│   │   ├── 02-regions.js — regions, their great structure, lean and districts
│   │   ├── 03-spans.js — the span table: columns of floor-to-ceiling spans, planes, zones, finishes and parts
│   │   ├── 04-world.js — seeded district-to-tile cache and span queries
│   │   ├── 05-kinds.js — floor finish kinds for zones and single columns
│   │   ├── 06-looks.js — which wings take one of the eleven looks, and what each look biases
│   │   ├── 10-district.js — district typology, crowding, datum and planning helpers
│   │   ├── 11-levels.js — fitting structures and joins into the shared floor
│   │   ├── 12-layout.js — the common floor: reserved turns, loose masses, posts and partitions
│   │   ├── 13-section.js — floors and ceilings that leave the datum
│   │   ├── 14-routes.js — avenues, home ways out and shafts at region scale
│   │   ├── 15-enclosure.js — bearing spines and offset walks through the mass
│   │   ├── 16-passages.js — turns that hide a long view until the last step
│   │   ├── 17-lights.js — ceiling grid, fixtures and circuits
│   │   ├── 20-generate.js — runs the layers for a district and describes its plan
│   │   ├── 30-structures.js — great and lesser structures and the endless shaft
│   │   ├── 40-joins.js — the catalogue of ways one space joins another
│   │   ├── 45-parts.js — built-in parts: doors, frames, glass, rails, ladders, vents, outlets, exit signs, wall lamps
│   │   ├── 50-mesh.js — tile meshes without T-junctions, real stair treads
│   │   ├── 55-bake.js — per-level light maps for a tile
│   │   ├── 58-changes.js — rooms that change unseen, and the saved walk
│   │   ├── 60-worker.js — the generator and bake worker
│   │   ├── 61-tiles.js — the page's tile store, budgets and streaming requests
│   │   └── 70-seam.js — the collar and its Z-shaped ways out, in both worlds
│   ├── level0/gl/ — Roam's WebGL2 renderer
│   │   ├── parts.json — browser load order
│   │   ├── 01-scene.js — span meshes, their light, haze and glossy floors
│   │   ├── 02-tape.js — the VHS shader for both worlds
│   │   ├── 03-stream.js — tiles requested ahead of the walker
│   │   ├── 04-figures.js — people ray-marched in a shader
│   │   ├── gl.js — installs layers and exposes the canvas renderer
│   │   └── preview.html — test page for the headless checks
│   ├── level0/render/ — the ray caster for the CV rooms and the collar
│   │   ├── parts.json — browser load order
│   │   ├── 01-chunks.js — fixed tour, classical chunks, seams and seed
│   │   ├── 02-deep-plan.js — feeds the collar's plan to the ray caster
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
│   │   ├── 01-collar.js — the collar's ways out, the saved walk and return visits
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
│   │   ├── 12-settings.js — free-roam settings in the HUD (quality, view distance, rooms change, VHS, animations, noclip)
│   │   ├── 13-trail.js — the walked trail the sketch map draws, and the points that get eaten
│   │   ├── 14-sketch.js — Clark's pencil sketch map of the rooms you have walked
│   │   ├── 16-people.js — the Sleeper: where he appears, his walk and his sound
│   │   └── world.js — installs layers and starts the page driver
│   ├── level0/drawings/ — Clark's drawings (SVG), tour only
│   └── level0/feel/
│       ├── audio.js — synthesized roam sound
│       ├── vhs.js — camcorder post pass for free roam (VHS, on by default)
│       ├── body.js — roam body: stairs, ladders, chutes, falls, jump and crouch
│       ├── body-world.js — the body's questions answered by the ray caster
│       ├── body-world-spans.js — the same questions answered by the span table
│       └── body-router.js — picks one by the side of the switch
├── Shared
│   ├── shared/arch.js — seed hashing, look presets and the ray caster's cell coordinates
│   ├── shared/gait.js — gait and body motion
│   ├── shared/figure.js — people as round-cone recipes (the Sleeper)
│   └── shared/ragdoll.js — the Sleeper's physics walk
├── Tools
│   ├── tools/level0/ — world, renderer and experience checks; image goldens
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

The inline engine list in `index.html` loads classic scripts in order: shared architecture, renderer parts, VHS and audio, gait and the Sleeper's body, the body's ray-caster side, the generator parts and the tile store, the WebGL2 parts, the body's span side and router, then the page-driver parts. Each split folder follows its `parts.json`, entry last. Renderer, WebGL2 and page-driver scripts each register an installer in `Level0Parts`, `Level0GLParts` or `WorldParts`; the entry calls the installers with a shared object, runs their returned `link()` functions after installation, then builds the public API or starts the page driver. Generator scripts have no entry: each is a plain module (`WorldBase`, `WorldSpans`, `WorldGen` and so on) that also loads in Node and in the worker, which reads the same `level0/world/parts.json`.

To add a renderer, WebGL2 or page-driver part, create an `NN-name.js` layer, register its installer, add it before the entry in that folder’s `parts.json`, and update the entry’s installer list. A generator module only needs its place in `level0/world/parts.json`, after the modules it reads. Paste the output of `node tools/lib/engine.js --print` into the inline engine list in `index.html`, then run `node tools/lib/engine.js --check`.

## Which check proves what

Run from the repo root. Browser commands expect a local server on port 8417 and Playwright with Chromium.

| Check command | Covers |
| --- | --- |
| `node tools/level0/golden.js --check tour` | The CV tour: 104 identical images across 52 poses; also compares baked light maps and the protected chunks around the CV rooms. |
| `node tools/level0/gl-shots.js --check` | Picture goldens of the generated building: the collar, a way out, a stair and a pink-galleries room. |
| `node tools/level0/world-determinism.js` | The same bytes for the same seed and place in any request order, in Node, Chromium's worker and headless Firefox. |
| `node tools/level0/world-solid.js`, `world-seams.js` | No floor above its ceiling, no wall thinner than 0.5 m between walkable columns, nothing floating; neighbouring tiles and districts agree. |
| `node tools/level0/world-walk.js` | The roam body through every stair, ladder, drop, chute and low opening, with a way back from every one-way join. |
| `node tools/level0/world-scale.js` | Room sizes, ceiling bands, solid share and two orders of wall thickness. |
| `node tools/level0/world-eye.js`, `world-reveal.js`, `world-views.js` | What a walker sees: how often the view changes, rooms that look small until the last step, and rooms seen again from above. |
| `node tools/level0/world-variety.js`, `world-pacing.js`, `world-looks.js` | Neighbouring districts differ by eye, time between structures, and the share of classic yellow. |
| `node tools/level0/world-light.js`, `world-fixtures.js`, `world-headers.js` | Fixtures on the grid and no light through walls; built-in parts fit; openings run to the ceiling. |
| `node tools/level0/world-budget.js` | Triangles, vertices and bytes per tile, memory shares and the far-tile time budget. |
| `node tools/level0/world-changes.js`, `world-people.js`, `world-map.js` | Rooms change only out of sight and stay walkable; the Sleeper in the generated building; the sketch map from spans. |
| `node tools/level0/gl-smoke.js`, `gl-parity.js`, `gl-cracks.js`, `gl-figures.js` | WebGL2 context, shaders and recovery; depth against CPU rays; no cracks; people against the ray caster's. |
| `node tools/level0/seam-check.js`, `roam-world2.js` | The switch between the two worlds does not show; a real walk out through a way out and back. |
| `node tools/level0/surface-check.js` | Synthetic fixture for render-path agreement at floor and ceiling changes and wall faces. |
| `node tools/level0/ceiling-check.js` | Render paths match an independent ceiling march; column events are preallocated. |
| `node tools/level0/gait-check.js` | Strides, footfalls, camera motion, landing, take-off, stride-to-stride variation, crouch and reduced motion. |
| `node tools/level0/vhs-check.js` | The camcorder pass: repeatable output, reduced motion, untouched pillarbox, bloom and cost. |
| `node tools/level0/people-check.js` | The Sleeper's balance controller and posed body. |
| `node tools/level0/sleeper-runtime-check.js` | The Sleeper in the page driver: spawning upright, supported steps, trenches and walls, removal when his floor changes. |
| `python3 tools/page/page-check.py` | Front door and Level 0 behavior, fallbacks, the roam checkpoint and idle roam. |
| `node tools/lib/engine.js --check` | Inline engine list matches the part manifests and shared scripts. |
