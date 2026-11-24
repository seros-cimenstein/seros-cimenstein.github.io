# Level 0: engineering notes

Design notes and measurement history for Level 0, the opt-in walk at `?level0`.

## Files

| File | What it is |
| --- | --- |
| `index.html` | All content, in reading order: plaque and CV, availability memo, matrix plate, work, profile, contact, footer. A small inline script in `<head>` picks the mode before first paint. |
| `page/styles.css` | The plain Level 0 page (wallpaper, ceiling, papers, carpet), plus the `html.world` and `html.still` rules. The panels use two handwriting fonts. |
| `shared/arch.js` | Shared site plan (clusters, spines, fingers and roles), circulation and depth pacing. Also holds the lab's finish and zoning rules. Its `level0` part defines depth, bay lines and the deep seam contract (`deepEdgeOpenings`), called by both `level0/deep/01-contract.js` and `level0/render/01-chunks.js`. UMD, pure and DOM-free; load it first. |
| `level0/render/` | The renderer: the fixed core and ring, the depth ≤ 2 guard band, and at depth ≥ 3 the wall slabs, planes and fixtures of a plan supplied by `level0/deep/`. Includes procedural textures, per-chunk light bakes, ray casting, collision queries and the rotation matrix. No DOM access. |
| `level0/deep/` | Six eigenlayouts per 16 × 16 m region, with orthogonal rooms, corridors and square pillars and energies from 2D box modes. Owns the plans and lamp fields, the heat dial (`temperature`, default 2.5), time evolution, Born-rule collapse, Zeno freezing and entanglement. Pure, DOM-free and deterministic from `(seed, observation log, temperature)`. |
| `level0/app/` | The walk: stops and paths, mapping scroll to camera, projecting panels, free roam, modes, input and HUD. It wires `level0/deep/` to the renderer, observes before every frame and owns the quantum survey. Only with `?bench` in the URL does it also build `window.__l0`, a hook for test tools: `poses()`, `stopScroll(i)`, `settled()`, `roamTo(x, z, yaw, pitch)`, `timings` and `shownCore()` (described at the hook in `level0/app/11-bench.js`). Without it nothing is exported. |
| `level0/feel/vhs.js` | Camcorder post pass (`VHS.apply(target, params)`) over the rendered free-roam frame. Bloom, YCbCr chroma bleed, grain, head-switching, interlace comb on fast turns, tracking errors and a warm, low-black grade inside the 4:3 pillarbox. DOM-free and deterministic from its parameters; scratch buffers are cached on the target. |
| `level0/feel/audio.js` | Synthesized Web Audio: fluorescent ballast, dead-fixture whine and a quiet air bed through a camcorder-mic EQ and a gentle bus compressor. Footsteps pan left and right into a damped hall delay; `flicker()` dips the hum in step with a failing fixture. Reads the resident lamp field through `level0/app/09-roam.js`; no audio assets or network requests. |
| `shared/gait.js` | The free-roam body, pure and DOM-free (`Gait.create/step/reset/settled`): a gait phase driven by distance walked (footfall at the cusp of `\|sin\|`, 0.72 m walking and 0.95 m running strides), a nod spring that tips the view on stopping, a drop spring for landings and a lean into strafes. It outputs eye height, side sway, yaw sway, roll, nod and the overscan zoom; it allocates nothing per step. `tools/level0/gait-check.js` checks it. |
| `page/app.js` | Install button and service worker registration. On the plain page it is the only script; with `?level0` it loads after the engine. |
| `sw.js` | Offline cache, network-first: the plain page is precached; the engine files are cached when a `?level0` visit fetches them. |
| `manifest.webmanifest`, `page/icons/` | Web app manifest and icons (the SVG is the source; the PNGs were rendered from it). |
| `page/media/horus-sitl.jpg` | A Gazebo simulation frame from HORUS, 480×360, about 9 KB. |
| `page/fonts/clark-hand.woff2`, `page/fonts/clark-hand-calm.woff2` | Clark Hand and Clark Hand Calm: single-stroke fonts, 118 glyphs each (Latin, Turkish letters, digits, arrows and the punctuation the site uses), 25 KB together. Hand is the jittery marker for headings and labels; Calm has less jitter and a lighter line, for paragraphs. |
| `Seref_Cimen_CV.pdf` | The CV. The site links to it and never changes it. |
| `tools/page/bench.py`, `tools/level0/poses.json` | Development only: neither linked from the site nor precached by `sw.js`. `tools/page/bench.py` is a Python Playwright bench (it drives `/usr/bin/chromium`) for frame rate, moving-frame width, long tasks, idle, first still, rebuild timings and precache transfer, interleaved A/B under recorded machine conditions: `python3 tools/page/bench.py --base http://127.0.0.1:8418/ --cand http://127.0.0.1:8417/ --label ID --compare` writes an ID-named JSON file in the generated results directory. `tools/level0/poses.json` (from `tools/page/bench.py --poses`) holds the tour stops at 1440×900 and 390×844, two look poses and eight deep poses. |
| `tools/level0/golden.js`, `tools/level0/golden/v18.json`, `tools/level0/golden/v18-protected.json`, `tools/level0/golden/v19-deep.json` | Development only, like the bench. `tools/level0/golden.js` is a dependency-free Node script that runs `level0/render/` headless. `--check` renders the 24 tour stops, two look poses and eight deep poses at both still sizes (693×433 and 304×658) through `render()` and `renderPixels()`, with an additional −30° pitch at deep poses, and compares SHA-256 hashes of images and baked light maps. `--check tour` uses the immutable `v18.json`; for depths ≤ 2 it checks solid, lamp and variant bytes against `v18-protected.json`, as well as a flat floor, 2.6 m ceiling and no wall segments. `--write deep` records only `v19-deep.json`. Failing images go to `/tmp/l0-golden`. `--check --base DIR` also produces base/diff PNGs and runs the interleaved MICRO gates; `--micro --base DIR` runs those gates alone (median of 21 frames per pose at 520×325 and 228×494). `--label ID` saves the result as JSON. |
| `tools/level0/quantum-check.js` | Development only. Verifies seams, orthogonal layouts, flat floors and doorway clearance, face budgets and reachability, lamp plans and recall, and the model's math, Born sampling, replay, Zeno freezing, entanglement, constraints and cost. REMEMBRANCE checks three recall tiers and six layout hashes, lamps dying on recall loss, and restoration of the loss count and thaw clock. |
| `tools/level0/vhs-check.js` | Development only. **6** checks of the tape pass in Node: determinism (same parameters, same SHA-256), reduced motion freezing the signal, untouched pillarbox columns, scratch-buffer reuse, bloom near a troffer, and the median cost of 20 moving frames (≤ 35 ms/Mpx; it measures 21–27 on a quiet i7-8650U and about 29 under load). Exit 1 on any failure. |
| `tools/level0/gait-check.js` | Development only. **9** checks of the body in Node at 30 fps: footfall spacing (walk 0.72 m, run 0.95 m), the dip on every footfall, running as a different gait (height, cadence and roll ≥ 1.4–1.5× walking), no steps without movement, the stopping nod (forward within 0.3 s, ≤ 1°, settled level within 1.0 s), a 3.1 m/s landing (dip 2.5–7 cm, ≤ 1 cm overshoot, recovered by 0.7 s), reduced motion (level camera, same footfalls), the overscan zoom covering the roll on every frame, and finite output at extreme frame times. Exit 1 on any failure. |
| `tools/page/walk-bench.py` | Development only. Measures the tour-only first still, then enters free roam and walks from the entrance room's west doorway into depth 3. Records entry long tasks, then holds W for 3 s at depths 3 and 6 at 1× and 6× CPU throttle on desktop and phone. Writes `/tmp/walk-bench.json` by default (`--out` overrides it). |
| `tools/page/jank-check.py` | Development only. A Playwright walk from the guard band into depth 3: fails on a long task over 100 ms, prints the observe/focus/refresh timing split and the idle counts after the walk. |
| `tools/level0/quantum-integration.js` | Development only. Checks plan-to-renderer grids and faces, lamp codes and emitters, seam ownership, depth ≤ 2 identity, off-frustum image stability, render-path agreement and cost. |
| `tools/level0/boxiness.js`, `tools/level0/reachability.js` | Development only. The boxiness audit samples 144 plans and requires ≥95% axis-aligned wall length, ≤24 faces per cell and no sealed plans or traps. The independent reachability probe floods the geometry on a 0.1 m grid with a 0.30 m body. |
| `tools/level0/surface-check.js` | Development only. A synthetic renderer fixture with a ceiling drop, a wall segment and a raised floor band. It compares surface ordering in the column path and the per-pixel tracer, including level, reversed, pitched, rolled and lens-shifted views. A difference beyond the 20 px edge tolerance fails. |
| `tools/level0/map-check.js`, `tools/level0/map-sheet.js` | Development only. Both observe sampled deep chunks through the product path, not `sys.measure`. `map-check` reports eleven gates over seeds 20261109, 42 and 1 (`--quick`: first only; `--json FILE`): M1 median largest-room fraction ≤ 0.40, M2 chunks with ≥ 3 m of seam-strip walls ≥ 60 %, M3 same-cluster wing grammar agreement ≥ 0.55, M4 spine runs, M6 chunks with varied circuits ≥ 0.40, M7 dead rooms 8–35 %, M8 median baked p10/p90 contrast ≤ 0.30, M9 zero pockets, M10 median longest wing sightline < 16 m (excluding rooms on the finger band), M11 finger runs and M12 finger sides sharing the spine room ≥ 0.90. It ends `MAP ok: 11/11` or exits 1. `node tools/level0/map-sheet.js [--seed N] [--out DIR]` writes `topdown-`, `frames-`, `return-` PNGs and `stats-` JSON to `/tmp/map-sheet` by default; it also exports the PNG writer and caption font for `tools/lab/lab-sheet.mjs`. |
| `tools/level0/ceiling-check.js` | Development only. A Node brute-force reference for the ceiling height field: it instruments `shade`/`shadeFace` from `level0/render/10-raycaster.js` as the renderer loads, builds four fixture chunks (flat control, a 2.05 m lintel, a descent to 1.95 m, a 4.5 m room), ray-marches the occupied volume at 0.005 m to get an independent depth and surface class per pixel, and compares both render paths with it at six poses including pitched, down-looking and rolled. It also checks the per-column event preallocation. Exit 1 on any disagreement. |
| `lab.html`, `lab/planner/`, `lab/scene/layout.js`, `lab/body/physics.js`, `lab/scene/`, `lab/body/player.js`, `lab/app/main.js`, `lab/textures/surfaces.js`, `lab/feel/post.js`, `lab/feel/audio.js` | The lab (`/?lab`): a three.js building on the shared language. `lab/planner/03-plans.js` plans cells and `lab/planner/05-rooms.js` emits boxes and lamps through a builder; `lab/scene/layout.js` lays out one cell; `lab/body/physics.js` is the floor field, collision and headroom; `lab/scene/` streams cells, bakes light and exposes `debug` (`landmarks()` in `lab/scene/10-landmarks.js`, `regionOf` in `lab/scene/06-queries.js`, `describe` in `lab/scene/11-diagnostics.js`); `lab/body/player.js` the body; `lab/app/main.js` the loop and the `__lab` test hook. See *The lab building*. |
| `tools/lab/lab-check.mjs`, `tools/lab/lab-sheet.mjs`, `tools/lab/lab-frames.py` | Development only. The lab's gate (L1–L10, `LAB ok: 10/10`), its plan sheet (`/tmp/lab-sheet/plan-<seed>.png`, 4 px/m) and its landmark frames (`/tmp/lab-frames/frames-<seed>.png`, Playwright on `/usr/bin/chromium`, fails on any console error). |


## Three ways to see it

The plain recruiter page is the default at `/` and loads none of the engine. `?level0` (or `?bench` for the tools) opts in, for the current tab; *Plain page* in the header goes back.

- **Walk** (`html.world`, the default after opting in): the canvas fills the viewport, and native scroll moves the camera along a route through the building. Each content block (`[data-panel]`) has a wall slot and is projected onto that wall.
- **Still** (`html.still`): the normal page flows over the canvas. When a different section reaches the middle of the screen, the canvas renders one still from that section's stop; the camera jumps rather than walks. Still is the default with `prefers-reduced-motion: reduce` or Save-Data, and the walk switches to Still if reduced motion turns on mid-visit. The *Mode: Walk* / *Mode: Still* button in the header switches modes and remembers the choice in `sessionStorage` for the tab. If walking cannot stay within budget even at the smallest frame size, the page switches itself to Still and says so.
- **Plain page:** the default, and used without JavaScript or without a 2D canvas. Wallpaper, a drop ceiling, taped papers and a carpet floor, all in CSS; the matrix plate is hidden. Every project with its details is readable. If `level0/app/world.js` never takes over on a `?level0` visit, a 4-second safety net in the inline script also falls back to this page.

## The route

The core is carved out of a 48 × 32 m rectangle in `level0/render/01-chunks.js`: the entrance room, corridor A heading east, a connector going south, corridor B heading west, and corridor C back north into the entrance room. Two openings lead out into the procedural level: the entrance room's west doorway and an alcove off corridor A that continues north. Neither is visible from any tour stop. The stops, in page order:

1. Entrance room, north wall: the name plaque, the CV sign, and email and GitHub.
2. Entrance room, east wall: the availability memo.
3. Entrance room, south wall: the matrix plate. The camera faces +z here, so with no look offset R is the identity.
4. Corridor A: the Work sign, then the six project papers on alternating walls (the in-page *Work* link lands on the first), ending with *More work*. There is a dead lamp halfway along.
5. Corridor B: the Profile sign and four pinned papers; another lamp near the end is dead.
6. The west end of corridor B: the office door (contact).
7. Corridor C, west wall: the footer plaque, "You have been here before".
8. The walk ends back at the entrance plaque.

Two deliberate seams are visible on the route: corridor A's ceiling grid is off by a quarter tile from the entrance room's, and corridor C's carpet is shifted and a shade darker at both ends.

## Tour lettering and papers

- **The entrance lettering uses Clark Hand.** The name, role, CV, links and walk hint are real HTML text over the wallpaper. The single-stroke font uses `font-display: swap` and a preload; a system handwriting face is used until it arrives or if it fails.
  - The name has a heavier double pass and a red underline. The role line is in red marker. The CV is in the heaviest box of the group, with a red arrow pointing at it. Email and GitHub are underlined handwriting. The hint is a pencil note on a taped scrap of paper. The boxes, underlines and arrow are small inline SVG backgrounds with non-scaling strokes, so they cost no requests and no per-frame work.
  - In Still mode, the page lies over the render and the name would cross the ceiling, so the lettering sits on an offcut of plain wallpaper. In the no-JS page it is on the CSS wallpaper.
  - Contrast, measured under the glyphs of each line against the lit wallpaper at the entrance stop. The figure is the darkest background pixel within 2 px of a glyph, at 1440×900 and at 390, 360 and 320 phones. Marker (name, CV, links): at least 5.3:1. Red role line: at least 4.8:1. Pencil kicker: at least 4.7:1. In Still mode and the no-JS page, against the flat wallpaper: 6.6:1 or better. The hint's pencil on its paper is 6.7:1. Lower on the wall the lit wallpaper is too dark for small pencil text, which is why the hint got its own paper.
  - Touch targets: CV 190×77 px, email 181×44, GitHub 216×44. Focus shows the site's usual 3 px blue outline, 4 px out.
- **The papers use the same handwriting fonts.** Every paper, sign and plate stays readable in a few seconds.
  - Headings, dates, labels, filters and room numbers use Clark Hand, in his marker, red and pencil. Paragraphs use Clark Hand Calm at 16–16.5 px.
  - Pencil frames, red underlines, boxes and torn tape replace clean borders. The stack line is a pencil list, and links are underlined handwriting 44 px tall. "+ how it works" is a scrawl in a drawn box.
  - Room signs are written on the wall. The filters are marker boxes, and the chosen one is ringed in red.
  - The matrix plate's title, notes, labels and buttons are handwritten. Its numbers stay in monospace, so they are never ambiguous.
  - The HORUS photo is taped to its case file.
- **The papers have hung there a long time.** Each has a yellowed sheet and a faint tide mark in one corner. Some have a torn bottom edge, and each hangs up to 0.9° off true: in Walk mode the paper's quad is rotated on the wall, otherwise CSS rotates it.
  - A few dates and headings get a red ring, a double underline or heavier lettering.
- **Contrast.** On paper (29 sampled lines across the memo, matrix plate, HORUS and DevDeck papers, Skills and the contact door), the 2nd-percentile background pixel next to a glyph gives at least 5.3:1 (manila meta and stack lines), 5.96:1 for pencil on the plate, and 6–12.8:1 elsewhere. Room signs and filters on the lit wallpaper give 6.2–9:1, and the footer on the carpet 8.7–12:1.
  - A single darkest pixel can be lower: 1.8–1.9:1 on two lines, where the red ring around a date passes within 2 px of a letter.
- **Projection and culling.** Panels use a `matrix3d` homography. Hidden papers carry `data-off`, which keeps them off compositor layers while moving.

### Coming back

Nothing jumps, flashes or moves on its own, and nothing near the CV or the links ever changes. These are quiet state changes, the same with reduced motion.

- **The loop.** Reaching the "You have been here before" plaque at the end of corridor C counts as having walked the loop for the rest of the session. The header sign reads "Level 0?".
- **Later visits.** A visit counter in `localStorage` makes any later visit start that way. On a later visit, or on a reload after the loop, one of the entrance room's lamps is also out, which changes its baked light.

Paths between stops come from a breadth-first search over the grid. They are simplified while keeping 0.4 m of clearance from walls, then smoothed with a Catmull-Rom spline. The camera turns away from one wall, faces along the path, and turns to the next wall. Each stop gets a dwell of 0.55 × the viewport height of scroll. A paper taller than the free screen area is read by lowering the eye height 1:1 with scroll, so it behaves like a page scrolling. Filtering projects re-plans the walk so that only the matching papers hang in the corridor.

## The architectural language (`shared/arch.js`)

Two generators build with it: Level 0's deep level (`level0/deep/`, 16 m chunks at depth ≥ 3) and the lab (`lab/planner/`, 14–30 m jittered cells). They stay separate programs with separate renderers, but they speak one language, written once in `shared/arch.js` and realised by each within its renderer's limits. Index space is the same for both: `(cx, cz)` is a chunk or a cell.

- **Site plan.** Modules group into **clusters** around jittered site points (`clusterOf`); a cluster is one building. Each building has a **spine** (`spineOf`), the main corridor along the site row or column. `macroOf` identifies the core, spine and wing modules. A **finger** (`fingerOf`) branches from the spine through the wings perpendicular to it.
- **Pacing.** Both generators use the depth-banded room-light thresholds in `PACE`; in quiet clusters (`quietOf`) the thresholds are halved. The lab also uses the table for its room features.
- **Level 0 part.** `Arch.level0` holds the 16 m chunk depth rule, the world-aligned bay grid (`bayOf`, `bayLines`) and `deepEdgeOpenings`, the seam contract shared by `level0/deep/01-contract.js` and `level0/render/01-chunks.js`. Depth ≤ 2 keeps the classical plan.
- **Lab rules.** Neighbourhood themes weight the lab's building palettes and zoning (`ZONE`, `zoneOf`); `sectionOf` and `setPieceOf` help choose the lab's building forms and special sequences. See *The lab building* below.

## The lab building

`/?lab` redirects to `lab.html`, a three.js walk through an endless building planned by `lab/planner/` (pure: no three.js, no DOM) on jittered 14–30 m cells. Cell depth is `3 + ⌊ring / 2⌋`, so the spawn sits in band 0 and the pace table takes over outward; the lab's epoch (a forgotten cell is replanned) plays the part of Level 0's recall.

- **Site plan.** `gen.siteOf(i, j)` (memoised, epoch-free; `lab/planner/02-site.js`) gives each cell its cluster, spine, finger, role (core, spine, wing), zone, section, quiet and set-piece flags and datum. Spine and finger lanes are world-metre bands derived per grid line, so every cell in a row or column agrees on them.
- **Edges by class.** Same-building edges on the spine or finger carry a **merge** portal over the band (no frame, leaf or wall halves); other same-building edges are party walls with one door (airy zones may add a 3–5 m wide opening); edges between buildings get one framed door. Edges between different floor levels are walls.
- **Grammar by role.** The core is a **lobby**: one double-height hall (`2 × section height`, 5.6–8 m) with a 3 m mezzanine deck at 2.9–3.6 m reached by a straight stair (0.18 m rises, 0.30 m treads, landings), rails on the open edges, lamps under the deck, always lit; a lobby cell shorter than 9 m skips the deck. Spine cells are the building's corridor with 3–6 m side rooms and branch passages into the wings; set-piece buildings run a blind stretch instead. Wings run their finger edge to edge and pick a grammar per building from the zone's weights (suite, cellular bays, open hall, maze in service/dark from depth 5); about one wing column in five is open plan.
- **Split levels.** About a fifth of wing groups from depth 4 sit on a **datum** (±0.54 m, or −0.9 m in pool/dark zones), entered through a stair hall at the end nearer level 0; every room in the group is offset by `rm.y0`.
- **Walking.** `lab/body/physics.js` reads a floor field from step and floor boxes with the feet height: the highest top within a 0.45 m step-up, else the lowest one below, so the body walks under a deck and on it. Walking off an unrailed edge drops (`player.update` in `lab/body/player.js` goes airborne); `__lab.teleport(x, z, yaw, y)` in `lab/app/main.js` sets the feet height.
- **Finishes and light.** One palette per building and role (corridor, room, service, lobby), with one inner room in six as an accent and surface texture seeds per building, so walls match across merge portals. Ceiling heights follow the section (service 2.2 m, corridors ≤ 2.5 m). Room conditions come from a group hash against `pace(depth)` plus the zone adds (halved in quiet buildings); corridor lamps are world-aligned rows, rooms grids, each lamp bouncing light off its own floor (`bounceY`).
- **Pacing.** Each cell gets an anomaly budget: up to two soft ones (outlets, windows, swallowed objects), and at most one structural one drawn from the band's classes (section: stair ceilings, steps to nowhere, wells, soffits, shafts; bay: drywalled, void, high, tiny and double doors; surreal: hanging chairs, ceiling props, carpeted walls, inverted rooms, short pillars, the unreachable balcony). Quiet cells get none.
- **Checks.** `node tools/lab/lab-check.mjs` lays out 13 × 13 cells for seeds 19961123, 42 and 1 at epochs 0 and 1 and prints L1–L10: shared building palettes (96 %), one zone per building and band, every room reachable from its corridor tier with edge-to-edge fingers and merge portals on every spine edge (longest spine runs 82/114/93 m), ≥ 98 % of room area reachable from the spawn, anomaly rates per band, every lobby deck and datum wing reached by a 0.25 m flood with `lab/body/physics.js` (23 % of wings at depth ≥ 4 split-level), dead rooms per band within ±10 points of `PACE`, wall continuity across same-building edges, and no lamp dropped with box count and layout time within 1.25× of the 2026-11-23 baseline (box p95 1169 against 1905). It ends `LAB ok: 10/10`. `tools/lab/lab-sheet.mjs` draws the plan, `tools/lab/lab-frames.py` the eight landmark poses (`debug.landmarks()` in `lab/scene/10-landmarks.js`) for the read-only lab critic (LC1–LC6, PASS needs every criterion ≥ 2 and ≥ 13/18 per seed).

## The quantum deep level

Around the core, Level 0 goes on forever in 16 × 16 m chunks generated from `(chunk x, chunk z, seed)`. Only free roam can reach it; the tour and Still mode never leave the core. From depth 3 outward a region has a definite architecture only once it has been observed. `level0/deep/` supplies the plans; `level0/render/` draws the walls, floor, ceiling and fixtures and bakes their light.

### The surrounding maze

- **Regions and depth.** `depth = max(0, −cx, cx − 2, −cz, cz − 1)` in chunks from the tour core (cx 0–2, cz 0–1). Depth ≤ 1 is the core and its ring; depth 2 is the guard band the ring's 3 × 3 light bakes read. Both stay byte-identical to v18. Every chunk at depth ≥ 3 is one region.
- **Eigenlayouts.** The Dirichlet-box modes `(1,2), (2,1), (2,2), (1,3), (3,1), (2,3)` supply energies and the survey amplitude; a seeded rotation sets the basis within each degenerate pair. Each region has six seeded plans within its grammar. A seeded permutation assigns two modes to each recall tier: `clear`, `shifted-plan` and `shifted-light`.
- **The heat dial.** `temperature` (default **2.5**, override with `?temp=`, clamped 0.5–8) is one physical dial:
  `H_kl = ω₀·κ·g_kl·T` for `k<l`, `τ_r = τ·U(0.8,1.2)/T`, and the prior `ρ₀ = (1−γ)|ψ⟩⟨ψ| + γI/K` with `γ = 1−1/T`. So a hotter region mixes its layouts faster, forgets sooner and starts more mixed; T = 1 reproduces the old model exactly (pure uniform prior, unscaled τ and coupling). Measured over 120 seeds: plan flips after a 5 s absence **18 % (T=1) → 56 % (T=2.5)**; normalised entropy **0.35 → 0.77** (an earlier sample gave 15 → 48 % and 0.34 → 0.75). The R-sheet survey shows the live `T` as a read-only number.
- **Walls and thresholds.** Deep walls are axis-aligned slabs, not solid grid cells. Interior partitions are `WALL_T` = 0.45 m thick, so their ends read as solid faces. Owned seams are `SEAM_T` = 0.30 m thick to keep the 1 m corner opening passable on the 0.25 m walkability grid. Floors are flat at 0 m, ceilings are 2.6 m, and headed doorways leave 2.25 m of clearance. Wall faces are clipped to metre cells within the 24-face budget.
- **Building plan.** `spineOf` picks the main corridor lane and `fingerOf` picks a perpendicular branch through the wings. Same-building seams keep the corridor portals and generally let rooms continue across them; bay lines run on a shared world-aligned grid so partitions meet the right seam posts. Between buildings, seams are walls with door openings and a full-width entrance at the end of a spine or finger. Depth-2 borders follow the classical neighbour's geometry.
- **Grammars.** Spine modules use `spine-corridor`. The core uses `pillar-nave` or `bsp-suite`; most wings share the cluster's `slab-field`, `bsp-suite` or `axial-gallery` grammar, with a seeded share of `pillar-nave` modules. These make empty rooms, corridors, open slabs and plain square pillars. Reachability repair checks clearance and headroom for a 0.30 m body and opens blocked paths.
- **Light circuits.** Each room has an **on**, **dim** or **dead** circuit. The depth pace table sets the dead/dim thresholds, halved in quiet buildings. Room circuits are keyed to building bays; the spine has a row of fixtures on its own circuit in each module. Lamp codes: **1** working, **2** dead housing, **3** dim, **4** diffuser beside a working emitter. The bake respects wall occlusion and adds contact shadow at the wall feet; the core, ring and guard keep the v18 bake.

- **The state.** A never-observed region starts mixed by the heat (above). Its Hamiltonian is diagonal `ω₀E_k` plus seeded symmetric coupling; phase evolution moves amplitude between plans and pure dephasing in the layout basis makes memory sticky. The split step is 2 s (total variation 1.7e-4 against a 0.25 s step after a minute); an absence is capped at 10 minutes.
- **Observation.** `Q.view(pose, now)` runs immediately before every rendered frame (including the tour, where it observes nothing). A region is observed if its AABB is not wholly outside the view pyramid or the body is within 2.5 m. A newly observed region collapses by the Born rule to one definite plan *before* the frame that first shows it; a visible region is frozen and `measure()` refuses it. The change can never be seen: 20/20 off-frustum collapses in the integration test leave the visible still byte-identical.
- **Zeno and entropy.** A 6 s absence flips the plan 48 % of the time at T=2.5; thirty 0.2 s glances inside the same 6 s flip it 2 % (glance 4/200 vs single 35/200 at the test's sample). Staying still freezes the plan completely.
- **Entangled twins.** A 2 × 2 chunk block pairs diagonally, one in four carries a joint state over two plans per side. Measuring one half fixes the other's conditional state; the partner's displayed plan does not move until observed.
- **Seam.** West and north own the thin seam walls, 1.5 mm inside the chunk. At the depth-2/depth-3 boundary the mask matches the classical neighbour's actual border, and its solid cells draw the closed spans. The integration test checks every span, owner, doorway and offset.
- **Finish and fog.** Every deep chunk uses yellow striped wallpaper, carpet and acoustic ceiling tiles under fluorescent troffers. `finishOf(depth)` returns tint, mood, pitch and dead-lamp rate; the tint selects near-black distant fog from depth 6. A collapse defers affected visible light bakes until those chunks are out of view.
- **Recall.** After a measured region has spent at least 2,500 ms thawed, its next observation increases recall loss, up to four. Fixtures at sites with `amp < 0.25` lose power on the returned plan. Snapshots preserve the loss and thaw clock.
- **Seed and survey.** The optional lab HUD's R chip shows the seed and a New seed button. The quantum survey shows the region, mode, collapse probability, coherence, measurement count, entangled twin and `T` in an ordinary `<details>` panel.
- **Render window.** The ray caster reads a 5 × 5-chunk window (80 × 80 cells) with planes, lamps, tint, mood, up to 24 wall faces per cell and baked light maps. A level camera uses a column path; a pitched or rolled one uses the per-pixel volume tracer.
- **Usage.** Run `node tools/level0/quantum-check.js`, `node tools/level0/quantum-integration.js` and `node tools/level0/map-check.js` (eleven gates). `node tools/level0/boxiness.js` samples 144 plans; the independent probe in `tools/level0/reachability.js` checks clearance and headroom.
- **Critic rubric.** A read-only critic scores the `map-sheet` PNGs 0–3 on six criteria: C1 the building continues across seams (no 16 m checkerboard), C2 rooms close and doors join them, C3 a spine visible for ≥ 32 m, C4 lit, dim and dead runs with a dark room beyond a lit one, C5 no generator bugs (stubs in thresholds, lamps on walls, z-fighting, seam slits), C6 the return pair differs at a glance. PASS needs every criterion ≥ 2 and ≥ 13/18 for each seed; any change to what the deep level looks like needs a PASS on fresh sheets.
- **Goldens.** `node tools/level0/golden.js --check deep` compares **48 images** and checks column/per-pixel parity at **16** level views. `--check tour` compares **104 images** in the immutable `tools/level0/golden/v18.json` and checks parity at **48** level views.

### Field recorder

In **Walk**, choose **Roam**, then press **T** while the room or page has focus, or enable the lab HUD and open **Field recorder**. In a quantum region, **Record here** saves the displayed layout and its Born weight as reading **A**; it does not trigger a measurement.

Walk several rooms away and turn your view away, then physically return to the taped region. The direction on the recorder is a bearing, not a route. A nearby return can still be **held** by the camera or body and produces no second reading. Once the region has left observation and resolved again, returning saves reading **B** and reports **Same layout** or **Layout shifted**. A fresh measurement can select the same layout. Prewarming still prepares first visits and bakes known rooms, but it does not suppress the next observation of a previously measured room.

The recorder is optional and holds one tape in memory. Closing it keeps the tape; **Clear tape**, **Back to tour**, **New seed** or reloading discards it. It does not change the guided tour or Still mode.

**Design references.** [The Complex: Expedition](https://store.steampowered.com/app/2172260/The_Complex_Expedition/) and [Found Footage](https://store.steampowered.com/app/1942120/The_Complex_Found_Footage/) are references for slow exploration and dreamlike architecture, not evidence for how those games generate levels. [*Procedural Content Generation in Games*, chapter 3](https://www.pcgbook.com/chapter03.pdf) separates the topology and pacing of dungeon exploration from geometric realization; here the fixed seam openings and walkability rules keep paths connected as interiors vary. OpenStax [§7.1, Wave Functions](https://openstax.org/books/university-physics-volume-3/pages/7-1-wave-functions) and [§7.3, The Schrödinger Equation](https://openstax.org/books/university-physics-volume-3/pages/7-3-the-schrodinger-equation) explain the probability rule and quantum evolution. This model borrows that mathematics for a finite set of layouts. Using the camera and body to observe architecture is fiction, not a claim about how quantum measurement works.

**Earlier browser smoke.** Chromium at 1440 × 900 and touch-emulated 390 × 844: a nearby return to `-3,0` stayed held; two off-frustum revisits advanced the measurement count from 5 to 6 and displayed **Layout shifted** on desktop and **Same layout** on phone. Closing and reopening preserved the tape; changing the seed and rejoining the tour cleared it.

## The matrix and the projection

- `R = Rz(roll) · Rx(pitch) · Ry(−yaw)`, using the standard axis rotation matrices. It takes world directions to camera space (x right, y up, z forward). Yaw is the camera's heading (0° looks along +z, 90° along +x), so the world-to-camera matrix applies its inverse, `Ry(−yaw)`. Each pixel's ray is `d = Rᵀ·(x, y, f)`, and it walks the grid with a 2D DDA until it hits a wall, the carpet or the ceiling.
- The canvas and the HTML panels share one focal length, `f = 0.5·√(w·h) / tan 37°` in CSS pixels. A panel has a world corner `C`, a step per CSS pixel `U` along the wall, and a step `V` down the wall. With `a = R(C − eye)`, `b = R·U` and `c = R·V`, the panel's pixel `(u, v)` lands on the screen through the homography

  `[[cx·b.z + f·b.x, cx·c.z + f·c.x, cx·a.z + f·a.x], [cy·b.z − f·b.y, cy·c.z − f·c.y, cy·a.z − f·a.y], [b.z, c.z, a.z]]`,

  which is written as a CSS `matrix3d` with `transform-origin: 0 0`. At a stop, the standing distance `d` and `|U| = d/f` make the panel project 1:1 in CSS pixels, so text is real-size and sharp. The camera stands as far back as the room allows, as long as the paper stays at most 2.3 m tall and fits its wall slot.
- A panel is hidden if it faces away, has a corner behind the camera, lies entirely off screen, is more than 11 m away, is seen too edge-on, or would be drawn at more than 3× size (nose against the wall). It is also hidden if a wall blocks any of five points across its width; each point is checked with a DDA from the eye. While standing at a stop, other papers that the screen edge would cut are also hidden. The last stop reuses the entrance plaque. Hidden panels stay in the DOM and in the tab order.
- The 3×3 readouts (the bottom-left chip, or the dock's **R** button on phones, plus the matrix plate) and `det R` are read from the same `Float64Array` the renderer and the panels use.
- Textures are small arrays generated in code: 64² wallpaper, 32² carpet, 32² ceiling tile, and a 64² stain map. Every texture period divides 16 m, so the tiling is seamless across chunks. Lighting is baked per chunk from the ceiling lamps: direct light with wall occlusion, a diffusion pass for bounce light, and contact shadow (see the procedural section). There are no image textures and no WebGL.

## Input

- **Scroll** (wheel, touch, keyboard paging): walk. Scrolling is native and uses passive listeners, so it is never blocked or hijacked.
- **Look around:** drag the room with a mouse, swipe sideways on touch, or focus the room (it is the first stop after the skip link) and use the arrow keys. `Q`/`E` roll, and `0` or `Home` resets. The matrix plate's sliders set the same look offset, *Reset look* clears it, and *Auto-rotate* spins it. The offset eases back to the path as you walk.
- **Keyboard focus and links:** focusing anything inside a panel walks to that panel. The header signs, the dock and in-page links walk to their stop.
- **Control response (v29).** The arrow look step and the sharp-still timing are tuned together so a short look does not wait a fifth of a second for a sharp frame:

  | control | before | v29 |
  | --- | --- | --- |
  | arrow look step (tour and free roam; pitch shares it) | 5° / Shift 15° | **8° / Shift 20°** |
  | sharp still after moving frames stop | 160 ms | **80 ms** |
  | sharp still after drag or auto-rotate release | 120 ms | **60 ms** |
  | `fastScale` base (moving frame, relative to the still) | 0.45 (Save-Data 0.3) | **0.55 (Save-Data 0.35)** |
  | moving-frame cap | 0.75 | **0.82** (desktop 568 px, phone 249 px) |

  Measured from the last moving frame: the still timer starts at **81.9 ms** after an arrow, **81.3 ms** after a drag and **102.1 ms** after a held-W walk release (80 ms plus main-thread lag; the honest walk number is 102 ms). The sharp still is on screen at **124 ms** (arrow), **124 ms** (drag) and **273 ms** (walk). The tour look-around moving frame measured **461–476 px median / 500 px max desktop**, **156–161 / 240 phone**, **180–184 / 289 at 6× desktop**, with **28.1–28.3 fps** desktop and **29.4–30.0 fps** phone at 1×. In the fresh combine run the same check hit the new cap instead (desktop 568, phone 249, 30.0 fps; 6× 236 / 118 px at 27.5 / 29.3 fps). Walk widths are mostly unchanged because the cost model, not the cap, limits them there; the v29 walk bench measured desktop depth-3 **35.0 fps at 293 px** and depth-6 **33.0 at 339**, phone **35.7 at 136** and **36.7 at 198** at 1×.
- **Free roam (Walk mode):** press `W`, `A`, `S` or `D` while the room or the page has focus, or press *Roam* (in the header on wide screens, in the dock on phones).
  - `W`/`S` move forward and back, `A`/`D` step sideways, and Shift doubles the speed. Arrows or a drag look around; on phones, swipe sideways.
  - Clicking the room requests Pointer Lock for mouse look. It is never forced, and `Esc` releases it.
  - The body is a 0.30 m circle and the eye normally rides 1.6 m above the floor. `shared/gait.js` drives footfalls from distance walked, so pressing into a wall takes no steps. The eye dips on footfalls, sways and rolls slightly, leans into a strafe and nods on stopping. The nod shifts the lens without taking a level camera off the column path; roll is a CSS rotation with overscan folded into the panel projection. The collider does not sway. Benchmark and reduced-motion modes disable the camera motion.
  - **Framing: camcorder tape.** Free roam is recovered footage. `level0/feel/vhs.js` adds a 4:3 pillarbox, fixture bloom, chroma bleed, grain, auto-gain, interlace comb on fast turns and head-switching at the bottom. The OSD (`#cam-overlay`) reads `PLAY ▸` and `SP` with a counter that runs only while you move. At rest, compositor-only breathing and grain continue; near some fixtures the room briefly dims and the hum stutters. The tape splices once at the depth-3 entry, and wears with depth and recall. Reduced motion freezes the grain and disables breathing, flicker and motion-related tape effects. The guided tour and Still mode stay full-bleed.
  - **Sound:** the roam bar provides *HUD* (**H**), *Audio* (**M** to mute) and *Tour*. **T** opens the recorder even with the HUD closed. Audio starts from the roam gesture, follows the resident lamp field as you move (the hum ducks where lamps are dead), and stops when you leave or hide the page. Footsteps fall on the body's footfalls, left and right foot panned apart, and ring in a hall sized by the ceiling. At depth ≥ 3, coming to rest after at least two steps is answered by one footstep too many, off to one side: on the first rest of a take, then at most once in 30 s of tape and one rest in three. The mute choice persists as `localStorage['level0-mute']`.
  - **Leaving:** scroll, press `R` or `Esc`, or press *Tour*. You rejoin the tour at the nearest stop you can see, with a short glide nearby or a cut and fade from deep space. Keyboard focus moving into a panel also returns to the tour at that panel.
  - **What stays untouched:** keys are captured only when focus is on the page body or the room. Links, buttons, inputs and summaries keep their keys, and Tab, Space and page keys are never taken.
  - **Phones:** in free roam a four-arrow pad (48 px buttons) appears above the dock; it is hidden otherwise. ↑/↓ move forward and back and ←/→ step sideways; a sideways swipe on the room turns. The header label shortens to "Roam".
  - **Entering:** a tour stop stands close to its wall so the paper reads at real size. In the entrance room the camera turns in place towards the west doorway. Elsewhere, if there is less than about 3 m of floor ahead, the camera first glides back (up to 2.4 m, never through a wall) and turns up to 80° towards the longest open view. Either way it takes 0.7 s (instant under reduced motion). The key that entered free roam lets the glide finish and then walks on the new heading; a fresh key press, a d-pad press or a turn cuts it short. The key hint is a caption on the tape (the status region announces the full hint) until the first move.
  - **Still mode / reduced motion:** there is no free movement. `W` and `S` step through the stops one at a time in page order: the plaque, the memo, the matrix plate, the Work sign, each card (one by one, even inside a grid row), and so on. Each step scrolls that panel to the top below the header, and the label and the rendered still follow it. When you scroll yourself, the current stop becomes the first panel in page order that is substantially on screen.

## When it draws

- Nothing runs while idle: no animation loop and no timers. In free roam (not ?bench, not reduced motion) the breathing, the grain and a lamp's flicker are compositor-only CSS/Web Animations; no script runs between them. A walk's release waits for the body to settle (at most 1.0 s, `tools/level0/gait-check.js` check 5) before the sharp still.
- **Column fast path.** With a level camera, every pixel in a column shares one horizontal ray direction. The classical window walks the grid once per column and solves wall, floor and ceiling intersections in closed form. With deep walls and door headers in the window, the span path also records changes in the planes along that ray, up to 32 events per column. When those events or bounded faces need it, a column falls back to the exact volume tracer. Pitched and rolled views use that tracer per pixel. Walking eases look pitch and roll back to level so the fast path resumes.
- **Moving frame size.** Scroll and look input request one animation frame, rendered at reduced resolution. Every moving frame, scroll-driven or animated, is capped at about 30 fps, with a budget of 22 ms per frame (18 ms on touch devices). The base scale is **0.55** (Save-Data 0.35) and the moving cap is **0.82** of the still width (desktop 568 px, phone 249 px).
  - The size comes from the median cost per pixel of the last six frames, tracked separately for the fast and per-pixel paths.
  - **Walk start** (a load change that happened while the scene was still, like a CPU throttle switching on): when the first moving frame after a still takes over 2× the budget, or the first two take over 1.25×, and the render's own cost per pixel is at least 1.4× the still's, the size jumps in one step to what those frames' measured cost predicts.
  - **Big overshoot** (a load change mid-walk): the last frame over 2.5× the budget, or the last two over 1.25×, with the render's cost per pixel at least 1.4× the reference from before the overrun (the median of the older samples). Same one-step jump, then a six-frame hold.
  - **Steady overrun:** when the median of the last six frame times is over 1.3× the budget and the last frame is still over, the size jumps to what the median cost and overhead predict, at most once every six frames.
  - **Small overshoot:** two of the last three frames over 1.15× budget and the cost model asking for a smaller frame. The size steps down at most 15%, at most once every six frames. Slow frames caused by work that doesn't scale with frame size (a panel rasterising as it comes into view, a GC pause) don't change the size.
  - **Regrowth** aims at 85% of the budget. When the recent frames all finished under 0.7× budget, the size grows in about two steps (at most +25% per frame). Under 0.85× it grows 5% per frame. Between 0.85× and 1.15× it holds, so it doesn't grow into the budget and step back down.
  - If continuous motion runs slower than about 25 fps while our own frame takes at least half of the interval, the budget shrinks until it doesn't. When most of the interval is other work (a busy machine, the browser's raster), it doesn't shrink, because a smaller frame wouldn't help.
  - Moving frames are drawn into a small canvas of their own, which CSS stretches over the scene; the compositor scales it bilinearly. Before v14 they were upscaled into the full-size canvas, which cost an upscale and a full-size upload every frame: in a 2 s trace at 6×, 469 ms went to compositor commits. The sharp still is drawn into the main canvas, and the small canvas is hidden in the same paint.
- Continuous frames run only while something animates on purpose: auto-rotate, a held movement key or easing to a stop, or the glide back to the tour. The loop ends as soon as the motion does.
- While moving, panels get `will-change: transform`, so the browser scales their existing bitmaps instead of re-rasterising them every frame. The class comes off when the sharp still is drawn, and the papers are re-rasterised crisp.
- The R readout and the matrix plate only rewrite text that has changed, and the plate updates only while it is on screen.
- When movement stops for **80 ms** (or **60 ms** after a drag or auto-rotate release), a full-resolution still renders on the main thread in slices of about 10 ms. Between slices it yields so input can be handled, and new input cancels it.
- **The tape pass** (`level0/feel/vhs.js`) runs only on drawn free-roam frames, after `render()`: on each moving frame inside the timed render interval, so the moving-frame size model pays for it per pixel (21–27 ms/Mpx in Node, about 4 ms on a 520×325 frame), and once on the sharp still. In a walk-bench A/B (desktop 1×, depth 3) the pass cost about 6 % of the moving width at the same 35–36 fps. Idle stays at zero frames and zero writes; the OSD counter rewrites its text once a second while moving.
- Resolution: on desktop up to DPR 2, capped at 300 000 pixels. On touch devices 1 canvas pixel per CSS pixel, capped at 200 000. With Save-Data the cap is 120 000.
- Light bakes run in 8 ms slices, only while chunks near the camera are unbaked. Before the first one finishes, the panels are already placed and readable over a plain background.
- Rendering stops while the tab is hidden. This was not exercised: headless Chromium always reports the page as visible.

## Offline and install

- `sw.js` is network-first (`seref-portfolio-v35`): online visits always get the current files, and each successful same-origin GET is stored as the offline copy. Install precaches the plain page: `index.html`, `page/styles.css`, `page/app.js`, the manifest, the CV PDF, both fonts, the HORUS photo and the icons. The engine files are cached only after a `?level0` visit fetches them. Offline, a request is answered from the cache; navigations fall back to `./`. Range requests (which PDF viewers make) are answered from the cached full file with `206 Partial Content`; a partial response is never stored. Online 404s pass through unchanged.
- **Publishing a change:** nothing to bump for content changes, since online visits fetch fresh files. Bump `VERSION` in `sw.js` only to change the precache list; activation deletes older caches with the `seref-portfolio-` prefix.
- **Save-Data:** with Save-Data on, `page/app.js` does not register the service worker.
- **Where it works:** service workers and installation need a secure context, meaning HTTPS or `http://localhost` / `127.0.0.1`. Over plain HTTP on the LAN (for example a phone opening `http://192.168.x.x:8417/`), the site works, but there is no offline cache and no install.
- **Install:** an *Install app* button appears only after the browser fires `beforeinstallprompt` (Chromium browsers). Other browsers install from their own menu, for example Safari's *Add to Home Screen*. Installed, the site runs standalone, and it opens offline if it has been visited once. It is a web app, not a native Android or iOS binary.

## Measured

**v29: the west landmark.** Chromium 154 at 1440 × 900 and touch-emulated 390 × 844:
both walked from Room 0 through the west door. Separate walks staged at the Landing
reached all three spaces, descended to the −0.66 m bay and stopped at the Gallery
guard without falling. The inverted plank floor was 1.87 m above the upright eye before and after a natural
revisit. A nearby loop stayed held; an off-frustum return advanced the recorder from
measurement 1 to 2 and returned **Same layout** on both devices in the sampled seed.
The 48-entry v29 cache replayed the Landing offline; no console or request errors.

One actual forward-motion sample in the Delivery Court, about 1.9 s at 1× CPU in
headless Chromium: desktop **28.4 fps / 125–163 px** moving width, touch **29.7 fps /
64–72 px**. Neither sample switched to Still or reported a ≥50 ms long task; no
route-wide longest-task measurement was taken. Still CPU labels sum time across
slices. The touch sample overlapped the separate west-entry check; concurrent host
load was not sampled.

**v29 measurements (19 Nov 2026; control response and furniture, no geometry change).**
- **Controls.** Arrow/Shift arrow look **8°/20°**, pitch 8°; sharp-still timer **80 ms** after motion and **60 ms** after drag/auto; `fastScale` **0.55** (Save-Data 0.35); moving cap **0.82**. Last moving frame → timer fire: arrow **81.9 ms**, drag **81.3 ms**, held-W walk **102.1 ms** (honest; 80 ms plus lag). Sharp on screen: **124 ms** arrow, **124 ms** drag, **273 ms** walk. The fresh combine run measured arrow **81.9 ms / 144.5 ms on screen**, drag **80.8 / 121.3**, walk **80.6 / 107.0**, 0 console errors. Look-around width/fps: desktop **461–476 / 500 px, 28.1–28.3 fps**, phone **156–161 / 240, 29.4–30.0**, 6× desktop **180–184 / 289, 26.3–26.7**; the fresh run hit the new cap at **568 / 249 px, 30.0 fps** and 6× **236 / 118 px, 27.5 / 29.3 fps**. Overflow **0** at 1440/390/360/320; idle 0/0.
- **Furniture.** 12 templates; **1,763 props over 1,422 layouts**, **61 %** of plans, max **3**/chunk, **15.1 boxes/layout**; 0 sealed, 0 traps >0.75 m² on the 0.1 m forward+return flood, doors clear by **1.12 m**; bake occlusion; fast/per-pixel **0/169,000 px** with furniture in view; 20/20 visible stills identical. Live desktop depth-3/6 **37.0 / 36.3 fps at 417–468 / 454–493 px**, phone **35.3 / 36.0 at 238 / 235–249**; layout **4.2–4.6 ms**; dense 302-box and 494-box windows **0** overflows.
- **Combined proof.** `quantum-check` **83/83**, `quantum-integration` **42/42**, `prop-check` **26/26**; golden **60 poses / 152 images** (tour 48/48 at 0 px, deep 15/16 at 0, one at max 5 px); boxiness **0.279** (axis 17.6 %, other 70.7 %, 92.3 pieces/plan, max 20 faces/cell); jank PASS **0 ms**, still **44 ms CPU**, idle 0/0, 0 console errors; **0** horizontal overflow at 320/390/360/1440.
- **Browser and offline.** A fresh SW-bypassed context: arrow **8/20** in tour and roam, sharp timer **80 ms**, furniture visible (sunk chair) at chunk **8,9**, survey **region 8,9 · T 2.50**, 0 console errors / 0 failed requests. Offline **`seref-portfolio-v29`, 48 entries**: deep reload served a sunk chair and the survey (`8,9`, `T 2.50`) with 0 errors and 0 failed requests; live capture and offline capture.

**v28 measurements (19 Nov 2026, historical): terrace legibility, no geometry or moving-size cap change.**

- **Visual proof:** matched riser,
  matched soffit, and galleries from seeds
  20261109, 1 and
  42. In the 12 px-high, 10 cm riser fixture, the nosing
  went from **3.95 luma above** the tread to **13.36 below** it. Deep soffit returns are
  less yellow (median red-minus-blue **75 → 61** of 255); the **6 px** geometric jog stays.
  The jamb, grazing wall and phone frames show no gaps, see-through or z-fighting.
- **Face cost:** boxiness **0.279**, **0.156 m/m²**, **119/119** sampled doors on a wall,
  **0** sealed regions over 0.75 m² and **20 faces/cell** in the 144-plan sample
  (24 slots; the wider v27 sample reached 22). Our seven quantum golden poses show cap faces
  in **181/3,033** horizon columns that hit a segment, including **19** cap fragments; they
  are not redundant. AABB and signed early rejection were slower in the d3 level case.
  The historical **271–412 px** desktop moving width is the measured v27 thickness cost,
  not a lower cap. A thickness-aware primitive would be a separate renderer change.
- **Post-reboot real walk (1×, three runs each, before the final tint calibration):** desktop
  **143 / 98 / 63 ms** and phone **87 / 77 / 0 ms** longest entry tasks: **5/6** under 100 ms;
  0 means no reported long task. Each depth-2 → 3 seam focus copied **5 chunks**: desktop **20.1 / 21.9 /
  12.6 ms**, phone **0.6 / 0.8 / 0.6 ms**. The 143 ms task was earlier in the west wing,
  not in the seam focus. Depth-3 holding W: desktop **34.7–35.7 fps**, median **477–500 px**
  (samples 405–520); phone **35.0–36.0 fps**, median **228 px** (samples 139–228). All were
  column frames with zero fallbacks. These are current-condition results, not a comparison
  to the pre-reboot width above. The walk recorded idle **0 rAF / 0 canvas writes**, no
  console errors. See walk log and
  exact shifts.
- **Proof:** model **83/83**; integration **30/30**, including **20/20** unchanged visible
  frames; golden **60 poses / 152 images**, tour untouched, deep recorded for the final shader.
  Tour paths: **48/48** equal; deep paths: **15/16** equal, max difference **5 px**.
  Final-build seam jank check passed: **59 ms** worst long task, **4.2 ms** seam focus,
  idle **0 rAF / 0 canvas writes**, no console errors.
  Chromium layouts at **320/390 px** have no horizontal overflow. Offline v28:
  **48 precache entries**, depth-10 reload and survey (`12,4`, `T 2.50`), zero request or
  console errors. Browser proof used the independent `127.0.0.1:8420` origin; live `8417`
  was unavailable after the reboot and was not restarted.

**v27 measurements (historical; before the reboot): thick walls and terraces, entry gate red.**
The plan is now a 0.15 m wall slab (two offset faces plus end caps, a doorway 0.85 m clear),
floors are 0–0.15 m positive terraces (walkable steps ≤ 0.10 m, doors 2.25 m clear above the
local floor) and ceilings are 0.2 m sub-terraces; the level window stays on the column path
with 0 perpendicular fallbacks and 15/16 deep stills identical to the per-pixel path (max 5 px).
Proof: `quantum-check` **83/83**, `integration` **30/30** (20/20 visible stills), `golden`
**60 poses / 152 images** (tour 48/48 at 0 px, deep re-recorded once), `boxiness` **0.279**,
max **22 faces/cell** (SEG_SLOTS 24), **313 faces / 92.2 centreline pieces per plan**.
Two window bugs were found and fixed on the way: the column path never tested the camera's own
cell (a wall end 0.5 m away was invisible to it), and a face on an exact cell boundary was a
strict-interval tie (a 55 px column stripe between the paths). A one-chunk window shift is now
byte-identical to a fresh build (all window arrays compared).

- **Plan build.** **4.55 ms median** (3 blocks of 282 layouts) on a box at load 3; the same
  code with only the thickness pass disabled measures 1.11–1.18× faster (A/B, interleaved), so
  ~3.3–3.5 ms idle against v25's 3.00 ms. Measured split over 564 layouts: `deriveFaces`
  **0.34 ms/plan**, the floor field **0.065 ms/plan**, the thickness-aware reach **+0.36
  ms/plan**; the rest is unchanged planning. The test gate is 6 ms with this history in the
  comment; it was not relaxed silently.
- **Entry: 4/6 under 100 ms (3 repeats, both devices, 1×).** desktop **141 / 148 / 81 ms**,
  phone **84 / 71 / 78 ms**. `focus.last` desktop **74.7 / 97.4 / 25.3 ms**, phone **2.0 / 2.7 /
  1.8 ms**; window counters per entry **full 2, shift 4, copies 83, lightCopies 110, previews
  54, planMisses 1, queue 0**. The two misses are the desktop **depth-3 crossing** focus (a
  shift of 5–13 chunks) under a load of 3; the same focus measures 6–15 ms when the box is
  quiet. Plans and lights are prewarmed (previews already exist at entry), the segment copy is
  sparse (0.4 ms/chunk) and any ≤3-chunk jump is a true translation shift. Nothing was relaxed.

- **Render.** 1× hold-W (3 repeats): depth-3 desktop **33.7 fps at 271–337 px**, phone
  **35.7–37.3 at 150–225**; depth-6 desktop **35.3–36.0 at 362–412**, phone **35.0–36.0 at
  182–198**; idle **0 rAF / 0 canvas writes**, 0 console errors. The desktop moving width is
  still below v25's 519 px: the 3× face count per cell (≈20–22 max, SEG_SLOTS 24) is the cost,
  and the face traversal is not yet optimised. Thickness is not negotiable, so the width stays.
- **Bake / cost.** Integration: camera bake **42.3 ms**, window bake **191–221 ms**, crossing
  **5.5–7 ms**, new seed **174–207 ms**, prewarmed entry **30.5 ms**.

**Walk-in, v25 (19 Nov 2026; 800 MHz power-saver, load 3–5; 3 repeats).** Depth-gated second contour at depth >= 5; depth 3–4 are v24. Entry **6/6**: desktop **67 / 75 / 77 ms**, phone **79 / 54 / 72 ms**. Depth-3 (v24) **34.7–35.7 fps desktop** at 519–520 px, **35.0 phone** at 228; depth-6 (second contour) **35.3–36.3 desktop** at 505–515, **35.3–35.7 phone**, longest **50–60 ms**; idle 0/0. Camera bake **34.9 ms**, still **66 ms CPU**, jank PASS **51 ms**, golden tour 48/48, deep **14/16 at 0, one at 1 px and one at max 5 px**, `quantum-check` **80/80**, integration **30/30**; boxiness **0.279** (v24 0.288), wall density **0.157 m/m² overall / 0.164 m/m² at depth >= 5**, axis **17.7 %**, other **70.7 %**, **93.3 pieces/plan**, doors **124/124**, **0 sealed**. Screenshots were captured but are not in this checkout.

**Walk-in, v24 (19 Nov 2026; historical; the depth 3–4 look).** Same bench with the stepped vault. **Every 1× entry long task is under 100 ms**: desktop **62 / 61 / 60 ms**, phone **50 / 0 / 0 ms** (6/6). Deep-3 hold desktop **35.3 / 35.7 / 36.0 fps** at **520 px**, deep-6 **37.0 / 36.0 / 36.3** at 520; phone deep-3 **35.0 ×3** and deep-6 **35.7 / 35.3 / 36.0** at 228; **0 ms longest task** in every hold; idle **0 rAF / 0 canvas writes**, no automatic Still. `python3 tools/page/jank-check.py`: PASS, **0 ms** worst long task, deep still **69 ms CPU**, idle 0/0, 0 console errors. Integration: prewarmed entry 17.6 ms, camera bake 34.1 ms, window 164.4 ms, crossing 4.5 ms, new seed 84.9 ms; 30/30. Golden: tour unchanged 48/48 at 0 px; deep re-recorded once, 14/16 at 0, one at 1 px and one at max 5 px. Level 693×433 still ~85–100 ms (flat ~70–90; rejected slope 312).

**Walk-in, v23 (19 Nov 2026; 800 MHz power-saver, load 3–5; 3 repeats; candidate only, no A/B; flat-ceiling historical).** Same bench; **every 1× entry long task is under 100 ms**: desktop **68 / 59 / 67 ms**, phone **0 / 0 / 0 ms** (6/6; the checkpoint-3 candidate missed 2/6, and the sloped-vault attempt reached 129–198 ms; the shipped flat level plus the shift/bake scheduling is the 6/6 state). Deep-3 hold desktop **35.0 / 35.7 / 35.7 fps** at **520 px** moving width, deep-6 **36.7 / 36.0 / 36.0** at 520; phone deep-3 **35.0 / 35.0 / 35.3** and deep-6 **35.7 / 35.7 / 35.7** at 228; one 50 ms task at desktop deep-3, 0 elsewhere; idle **0 rAF / 0 canvas writes**, no automatic Still. `python3 tools/page/jank-check.py`: PASS, 0 ms worst long task, idle 0/0, 0 console errors, deep still **59 ms CPU**. Camera bake **43.0 ms**, crossing **4.7 ms**, prewarmed entry **37.6 ms**, new seed **74.5 ms** (integration).

**Walk-in, v22 (18 Nov 2026; 800 MHz power-saver, load 3–5; 3 repeats; candidate only, no A/B; historical).** `python3 tools/page/walk-bench.py` loads a fresh page, measures the tour-only first still from navigation, enters free roam inside Room 0, walks west through the doorway into the procedural level with W held and a greedy wall-avoiding look, records the long tasks of that real walk, then holds W for 3 s at depth 3 and depth 6. Real-walk entry long tasks: desktop **152 / 85 / 88 ms**, phone **135 / 98 / 85 ms** (4/6 under 100 ms; the first repeat on each device misses). Deep-3 hold desktop **31.7 fps / 274 px**, deep-6 **35.3 / 414**; phone deep-3 **36.7 / 153**, deep-6 **36.7 / 132**; idle **0 rAF / 0 canvas writes**, no automatic Still. The `roamTo` teleport is measured separately (desktop 87 / 88 / 60 ms, phone 181 / 66 / 156 ms) and is not part of the walk gate. The window shift makes a one-chunk crossing copy only the new row/column; the remaining entry time is first-paint/compositing after 1 plan build.

**v22, the hot de-boxed deep level (18 Nov 2026).** Every contour piece is attributed to ≥1 cell and boundary pieces to both adjacent cells (the VERSION 2 bug: 1/144 hot layouts and 48/144 cold layouts lost wall, now 0 dropped; live audit coverage **1.021 hot** with one 0.882 door-cut plan and **1.035 cold** with one at 0.896; 0 sealed). Door headers are set only when a wall is within **0.75 m** (wide gaps stay at the room ceiling; independent audit 238/238 hot and 191/191 cold headers pass). The deep model’s VERSION 2: the solid-cell plan is gone, replaced by sub-cell nodal contours, thin seam walls, whole-cell graph doors and one flat bay per room; the heat dial defaults to T=2.5 and warps every layout's nodal set. Gates: `node tools/level0/quantum-check.js` **80/80** (contour coverage at T=1/T=2.5, T=1 identity/entropy, segment wiring, 0.1 m forward+return body reachability with 0 sealed regions, math, Born, replay, Zeno, entanglement, cost); `node tools/level0/quantum-integration.js` **29/29** (thin plan wired byte for byte, no solid shell, bays/lamps, seam vs the classical guard band, depth ≤ 2 byte-identity, 20/20 visible stills, tour identity, determinism); `node tools/level0/golden.js --check` **60 poses / 152 images** (tour 48/48 path comparisons at 0 px; deep **15/16 at 0, 1 at max 5 px**); `node tools/level0/boxiness.js` live **0.288** boxiness, **19.2 %** axis, **67.7 %** other angles, **0.10** 90° corners/plan vs the cell plan's 0.834 / 100 % / 0 % / 50.1. Walk-in (`tools/page/walk-bench.py`, 3 repeats, 1×, power-saver): desktop deep 3 **31.7 fps** / deep 6 **35.3** (274 / 414 px), phone **36.7 / 36.7** (153 / 132 px), idle 0 rAF / 0 canvas writes, no auto-Still; 4/6 real-walk entries under 100 ms. Hot: 5 s plan flips 48 % vs 15 % at T=1, entropy 0.75 vs 0.34. Costs: prewarmed entry 25.0 ms, camera bake 55.6 ms, crossing 5.8 ms, new seed 129.6 ms, a layout **2.3 ms median / 2.7 ms mean** (a real regression from 2.0; prewarm hides it, cold teleports pay it). Misses, stated: the 1× walk gate **still fails 2 of 6** — real walk 152/85/88 ms desktop, 135/98/85 ms phone; the `roamTo` teleport is reported separately (87/88/60, 181/66/156 ms). The two misses are the **first repeat on each device** (warm-up); the rest are 85–98 ms. The window shift is shipped: a one-chunk `focus` now shifts the 80×80 arrays and copies only the new row/column (5 chunks, 9 diagonal), with a full rebuild for a first focus or a jump >1 chunk; a plan change copies only the changed chunk (`refreshChunk`). Shifted windows are pixel-identical to a fresh build at A and diagonally at C; path flags are recomputed and the window geometry arrays match. `jank-check` is now **61 ms worst**, focus 5.2 ms, refresh 0, deep still 51 ms CPU. Eye-level stills are 337–593 ms CPU under the power-saver profile. `sw.js` is v22.

**v21, the quantum deep level (17 Nov 2026).** `node tools/level0/quantum-check.js` 56/56, `node tools/level0/quantum-integration.js` 27/27 (including 20 successive off-frustum collapses that each leave the visible still byte-identical), and `node tools/level0/golden.js --check` 60 poses / 152 images identical (tour 52 poses / 104 images with 0 path differences; deep 8 poses / 48 images re-recorded after the 4 m lamp grid and the 2 m quantum bake margin, then again after the vaulted ceilings; 15/16 with 0 and 1 with max 5 door-header edge pixels between the column and per-pixel paths; the 16 are the 8 deep poses × 2 still sizes at level). The atlas review of 120 plans is in the deep-level section: 69.0 % open / 31.0 % wall, no bare frame, 0/120 plans without a door. A Playwright pass at 1440, 390, 360 and 320 found 0 console errors, no horizontal overflow, the survey populated, Still mode working and 0 rAF / 0 canvas writes over 3 s after load, a deep walk and a key release. A walk from the guard band into depth 3 produced one long task of 72–92 ms across runs (81 ms in the last) and none over 100 ms; the prewarmed entry cost 40 ms of synchronous work (53.7 ms of `focus` in one browser run). The seed scenario measures `seedSync` 1.6 ms at 1× (14.4 ms at 6×) with a 158–173 ms settle task afterwards (811–861 ms at 6×); the scenario was noisy (load 4.5). The walk-in numbers are the site's path (the paragraph above, `tools/page/walk-bench.py`). The bench's cold-teleport runs (no A/B; `q21-abs`/`q21-seed`; power-saver at 0.8 GHz, load about 3, candidate only) are kept as the cold case: deep hold-W desktop deep3 25.8 fps at 1× (moving width 159/209/267) and 2.6 fps at 6× (width 125, one automatic switch to Still, longest task 1199 ms); desktop deep6 24.4 fps (144/216/278) and 15.2 fps (125); phone deep3 30.1 fps (80/129/131) and 17.3 fps (64); phone deep6 30.1 fps (84/140/143) and 24.2 fps (64); first still 2.3–3.5 s from navigation; chunk crossing 22–197 ms; idle 0/0. The 1199 ms task is the cold 25-chunk window a `roamTo` teleport builds at 6× on an 800 MHz machine; a walk is prewarmed. The relative PERF/STILL1/REBUILD/XFER gates were **not** run against BASE, so they remain unverified.

**Walk-in, v21 (historical, 18 Nov 2026; 800 MHz power-saver, load 3–5; 3 repeats; candidate only, no A/B).** `python3 tools/page/walk-bench.py` loads a fresh page, measures the tour-only first still from navigation, enters free roam inside Room 0, walks west through the doorway into the procedural level with W held and a greedy wall-avoiding look, records the long tasks of that entry, then holds W for 3 s at depth 3 and depth 6. Median of 3: desktop 1× tour-only first still **2.39 s**, crossing into depth 3 **111 ms** (109/111/140), depth-3 hold **31.7 fps** at a 227–257 px moving width, depth-6 **33.0 fps** at 262 px, idle **0 rAF / 0 canvas writes**, no automatic Still. Phone 1×: **2.41 s**, crossing **79 ms** (69/79/81), depth-3 **36.7 fps** at 142 px, depth-6 **36.3** at 143 px, idle 0/0. At 6× the desktop site switched itself to Still before free roam in 3/3 runs (first still 19.4 s) — the same safety net the v20 BASE used at 6× under power-saver; the phone at 6× reached depth 3 in 3/3 runs (crossing 269–441 ms) and held 27–37 fps at 64 px. The desktop 1× crossing misses the 100 ms target by 11 ms on this 800 MHz machine: the synchronous part is about 60–90 ms (focus 36–45 ms, refresh 15–32 ms, deep placement 5–11 ms) and the rest is the frame, panel projection and deep-drawing paint; at 1.9 GHz it would be about 50–60 ms. The deep-entry hook split (`__l0.timings.observe/focus/refresh`, plans) is what made that attribution possible. The teleport rows (`roamTo`) are kept only as the cold case: they are not the site's path.

**Offline and modes (v25 cache).** Verified on the live site: cache **`seref-portfolio-v25`**, **48 entries** (47 files plus the navigation root, including the then-single-file deep model). An offline reload at **depth 7** served the tour and a **curved second-contour room** with the **terraced ceiling**; the survey showed **region 8,8 · T 2.50**; **0 console errors, 0 page errors, 0 failed requests**. The v21 result stays historical: with `seref-portfolio-v21` installed and the network off, a reload served the tour and a walked deep room (region 4,4, mode 1,2, the survey populated) with 0 console errors. The v24→v25 update was made by bumping the cache name; the v20→v21 update was simulated with a synthetic `seref-portfolio-v20` cache (the real v20 tree is unavailable) and a byte-changed `sw.js` at the same version: the Reload notice appeared, clicking it activated the new worker, the old cache was deleted, and the offline deep level rendered. Still/reduced-motion: 24 tour stops, 0 running animations, 0 rAF and 0 canvas writes over 3 s, and no free roam (`W` scrolls stops only). Save-Data: the site opens in Still and the deep level is not reachable until the visitor switches to Walk (the module is loaded either way). No JavaScript: the plain page with the CV link and no survey. 320/360/390: no horizontal overflow; the R sheet and survey sit above the d-pad (no overlap), and every visible phone tap target is at least 44 px (the survey summary was 24 px and is now 44).

These numbers come from headless Chromium on the development machine, which probably composites in software. Desktop is 1440×900 (canvas 693×433); phone is 390×844 via CDP device metrics with touch emulation (canvas 304×658). CPU throttling is DevTools emulation, not real low-end hardware, and every run was in a front tab. Numbers vary from run to run; each figure describes the run it came from and is not a guarantee.

Moving-frame numbers: "scroll walk" is a scripted `scrollBy(0, 14)` every 16 ms for 3 s; "hold W" holds `W` for 3 s in free roam. Widths are the min / median / max width of the moving frame. The v10 and v12 columns used a copy of the independent perf-QA session's bench. v14 moved moving frames to their own canvas, which that bench doesn't count, so v14 was measured with a small harness that records every moving frame. It follows perf-QA's 6× condition: load and walk at 1×, then switch on 6× throttling and scroll-walk. v15 follows perf-QA's exact procedure instead: load at 1×, go to y ≈ 2600, wait for the still, switch on 6× throttling, then start a fresh 3 s scroll walk; two runs each. The machine was under heavy unrelated load during the v15 runs (load average 9–12 on 8 cores), so expect more noise in that column.

| Case | v10 | v12 | v14 | v15 (two runs) |
|---|---|---|---|---|
| Desktop 1×, scroll walk | 47.5 fps (uncapped), 184–471 px | 29.8 fps, 400 / 470 / 520 px, no long tasks | 30.0 fps, a constant 520 px, 0 dips, one 54 ms long task | 30.1 fps, 404 / 520 / 520 px, 0 dips; 29.8 fps, 411 / 520 / 520 px, 1 dip (520 → 430) |
| Desktop 1×, hold W | 272–485 px | 30.1 fps, a constant 520 px | 29.7 fps, 423 → 520 px, 0 dips, no long tasks | not rerun |
| Desktop 6×, scroll walk | 24.5 fps, 125 / 146 / 161 px, long tasks 78–86 ms | 20.5 fps, 211 / 221 / 287 px, one 63 ms long task | 26.1 fps, 183 / 209 / 251 px, one 111 ms long task (the first frame after the throttle, still at full size) | 23.8 fps, 175 / 227 / 429 px, one 87 ms long task; 23.3 fps, 216 / 216 / 359 px, one 77 ms long task |
| Desktop 6×, hold W | 29.2 fps, 169–200 px | 27.9 fps, 211 / 241 / 259 px | 28.0 fps, 248 / 266 / 282 px, one 86 ms long task | not rerun |
| Phone 1×, scroll walk | 94–213 px | 29.8 fps, 177 / 181 / 228 px | 30.0 fps, a constant 228 px, 0 dips, no long tasks | 30.1 fps, a constant 228 px; 30.1 fps, 155 → 228 px; 0 dips, no long tasks |
| Phone 1×, hold W | not run | 29.9 fps, a constant 228 px | 29.3 fps, 198 → 228 px, 0 dips, one 64 ms long task | not rerun |
| Phone 6×, scroll walk | 29.7 fps, 64 / 80 / 108 px | 27.2 fps, 73 / 100 / 129 px | 28.5 fps, 93 / 119 / 129 px, long tasks 84, 54 ms | 29.1 fps, 113 / 113 / 182 px, one 58 ms long task; 28.9 fps, 93 / 110 / 228 px, one 78 ms long task |
| Phone 6×, hold W | 29.6 fps, 89–115 px | 29.6 fps, 114 / 122 / 131 px | 28.7 fps, 116 / 130 / 136 px, one 117 ms long task | not rerun |

- **Moving frames:** at 1×, moving frames reach the size cap (520 px, 75% of the still's width on desktop; 228 px on phone) within a few frames of the walk starting and stay there. At 6× they are about 30–40% of the still's width.
- **Idle:** 0 `requestAnimationFrame` calls and 0 canvas writes over 3 s after every run, including after load (once the bake queue empties), deep in procedural space, and after releasing a movement key.
- **Procedural level, unthrottled:**
  - Baking one chunk: about 22 ms of CPU in 8 ms slices (nine chunks in 203 ms).
  - Crossing into a neighbouring chunk rebuilds the window in 4.4–9.4 ms (independent QA measurement).
  - Jumping to an unvisited area (a new seed) generates up to 49 chunks and gives 25 of them provisional light in one 38 ms block. At 6× that would be roughly a 230 ms task, once per new seed.
- **v20 (the seven compositions and the thin-wall lighting fix):**
  - **Thin-wall occlusion.** The bake's occlusion helper treated every plain thin wall as a zero-height face at y = −1, so a floor-to-ceiling chord blocked nothing and the bake lit the floor behind every partition as brightly as in front of it, up to 62/255. A plain chord now spans its cell's floor..ceiling, a height-data face blocks over its own span, a horizontal cap only at its height, and a leaning face only where the line's height is within one slice spacing of the slice it crosses. A face is only tested inside the walked cell's interval. The historical occlusion check (12 checks on a synthetic flat room) failed on the old code and passed with the fix. Deep goldens were re-recorded only after that proof (48/48 images identical, fast vs per-pixel 16/16 with 0 differing pixels); the tour section stays strict at 104/104 images and 20/20 light maps.
  - **The compositions.** 51–67 per seed over five seeds (8.6 % of 687 deep chunks), all seven kinds on the default seed, depth 4–5 rare as measured above. Determinism: two fresh instances and a reverse traversal agree per chunk, piece records included, on all five seeds. Safety: a 0.1 m body grid with the shipped collision reaches all seven approach cells and enters no tight chamber, and holding W in the real browser (desktop 1440×900 and phone 390×844, 0 console errors) stops where each piece intends: 3.64 m to the rail in the doorway, 2.20 m to the knee-slit wall, 2.20 m to the skyroom riser, 2.34 m at a leaning wall, 2.20 m up the ramp, 3.77 m into the converging corridor, 3.20 m up the stair (the headroom stops it at 1.65 m).
  - **Cost.** The render loops are untouched: at seven plain deep poses where both builds have identical geometry, an interleaved A/B gives 0.945–1.042 (within noise). At the seven piece poses the world differs, so the ratios only describe the new geometry: 0.53–1.06 for five kinds (a piece has fewer lit surfaces than the office it replaces) and 1.53 for `waist-lean`, which is the documented bounded-face trade — its three leaning waist-high walls send the whole 5 × 5 window to the per-pixel tracer, the same mechanism as the existing lean/parapet pieces.
  - **Cache upgrade, verified end to end** on a persistent Chromium profile: a v19 cache holding the old monolithic renderer (sha256 e5ca54c3…) installs; with the new files on the same origin the browser finds v20, the page shows its Reload toast while still running the old bytes, clicking Reload activates v20, the v19 cache is deleted, the cached renderer and page driver then match the v20 release files (f287f58a…), and a reload with the network off renders the level from the cache. Idle after the walks: 0 `requestAnimationFrame` calls, 0 canvas renders over 2 s, screenshots byte-identical.
- **First still:** about 0.6 s after navigation on desktop, waiting only for the camera's chunk.
- **v17 measurements:**
  - Before a reboot, with load average 12–13 on 8 cores and perf-QA's procedure, desktop 6× scroll walks ran 20.0 and 20.5 fps. Phone 6× ran 26.3 fps twice. Desktop and phone 1× held 30 fps with 0 size dips. Idle afterwards: 0 canvas writes.
  - Checks: no horizontal overflow at 1440, 390, 360 and 320 in Walk, Still and the plain page, including the "Level 0?" header at 320. No visible link, button or toggle under 44 px on phones. Reduced motion leaves no running animations. Offline reload renders with both fonts. 0 console errors. The fast path and the procedural level grew the then-single-file renderer from 19 to 42 KB and the page driver from 48 to 57 KB. They add no assets; generated chunks live only in memory.
- **v15 spike checks** (perf-QA's procedure, the throttle switched on while the scene was still):
  - In five of the six 6× runs, the walk start was caught by one jump on the second frame: desktop 429 → 256, 359 → 236, 412 → 266; phone 182 → 121, 228 → 124. The sixth, the phone run with the injected block, started small enough (145 px) that its first frames weren't slow enough: it stepped 145 → 127 → 109. After that came at most two later corrections per run, each six or more frames apart, and regrowth.
  - A 70 ms main-thread block 1.5 s into the walk: desktop 1× 0 dips; phone 1× one dip (228 → 188, then back to 228 in four frames); 6× desktop 23.8 fps, phone 28.4 fps.
  - Idle 2 s after every run: 0 canvas writes over 2.5 s.
- **v14 spike checks** (v14 harness: the throttle switched on after a 1× walk-in, mid-motion):
  - The throttle onset: the second frame jumps in one step (desktop 520 → 251, phone 228 → 119). After that the size steps down 15% twice more, every six frames, as the frame rate adaptation shrinks the budget towards 30 fps.
  - A 70 ms main-thread block injected 1.5 s into the walk changed nothing at 1× (desktop 520 px and phone 228 px throughout, 0 dips). At 6× it caused no extra step.
  - Idle after every run: 0 canvas writes.
- **v13 checks:**
  - A 60 ms main-thread block injected while holding W at 6× changed the moving-frame width by nothing on phone (135–140 px throughout) or desktop (255–278 px, only growing).
  - Free roam at the pose where QA got stuck in v12 (−16.68, 10.25, heading −90°) now walks on: 11.2 m in 7 s with the new collision, where v12 stayed put. This was run on the real map with the shipped collision code in a script, not by holding W in the browser.
  - In 461 random poses in generated space, the new collision never left the body overlapping a wall.
  - *Back to tour* from deep space lands at the same scroll position as the in-page link to that stop (2277 for the matrix plate at 1440×900, twice), with the plate's heading below the header.
- **Not established:** behaviour on a real low-end phone or PC, and with GPU compositing. v17's absolute frame rates against v15 on an unloaded machine. Hidden-tab behaviour was not tested. The automatic switch to Still mode exists for devices that cannot keep up, but none of these runs triggered it. The 6× desktop scroll walk runs at about 23–24 fps: the cap is 30 and the adaptive budget doesn't fully reach it within a 3 s run.

## Bench gates

These were the standing gates of the development loop; `tools/page/bench.py --compare` judges them.


BASE is the commit named in A6's DONE note. A1–A6 are behaviour-neutral, which A1 and A6 prove. Until A6 is done, BASE is the latest committed A-item: deep and pitched scenarios need the A1 hook, which 91294d6 lacks. Hookless scenarios (walk, core hold-W, idle, first still) are A/B-ed against 91294d6 as well.

All PERF, IDLE, STILL1 and REBUILD comparisons are A/B: candidate on 8417 against BASE on 8418, interleaved (ABAB…), in the same session and under the same recorded conditions. Never compare against README numbers or older result files. Conditions are the power profile (`powerprofilesctl get`), governor and current frequency (`/sys/devices/system/cpu/cpu0/cpufreq/*`), AC (`/sys/class/power_supply/AC/online`) and loadavg. The bench records them; nothing changes them.

- GOLD:
  - `node tools/level0/golden.js --check` passes: every tour-stop pose (8 stops plus the loop, at 1440×900 → 693×433 and 390×844 → 304×658), through `render()` and `renderPixels()`, plus 2 pitched/rolled look poses, is hash-identical to `tools/level0/golden/v18.json`;
  - `__l0.shownCore()` matrix3d strings for the core panels are identical at every stop;
  - required for every item: the tour core, its papers and the CV stay ordinary, and tour-stop stills stay pixel-identical for the whole plan.
- GOLD-DEEP:
  - deep-pose hashes are identical as well;
  - required for items with no visual change (A*, B1, B2, B8, B10, C1, C2, D4, E1);
  - from C3 on, deep goldens are re-recorded per item as an intended change (`--write deep`), with the diff count in the commit message.
- GEN: the historical generator check passed:
  - the geometry hash (solid, lamp, vari, heights, portals) of every chunk with d ≤ 1 equals its baseline;
  - height-aware forward and return reachability is 100% over 11×11 chunks, at the default seed and 20 fixed seeds;
  - `generate()` per chunk ≤ BASE + 1.5 ms median, measured in the same session.
- MICRO-FLAT: Node micro-bench, run against the candidate and BASE in the same session. Render ms per tour pose at 520×325 and 228×494, median of 21: fast path ≤ BASE + 5%, per-pixel path ≤ BASE + 10%.
- MICRO-DEEP(x): at the deep poses (d = 2…10, two seeds), median cost per pixel ≤ x × BASE's deep median in the same session. The fast path uses x = 1.35 unless the item says otherwise; pitched −30° per pixel uses x = 1.6.
- PERF-1x (desktop and phone at 1×):
  - fps for the scroll walk (perf-QA procedure, `docs/ENGINEERING.md:369`) and for hold-W in the core and at deep poses d = 3 and 6 is ≥ 28 fps or ≥ 95% of the same-conditions BASE run, whichever is lower;
  - the median moving width is ≥ 90% of BASE's.
- PERF-6x (6× CPU throttle):
  - scroll walk, deep hold-W and pitched deep hold-W fps are ≥ 90% of BASE's;
  - the median moving width is ≥ 85% of BASE's;
  - no long task after the window's opening frames longer than max(120 ms, BASE's longest after its opening frames in that scenario) (bench: maxAfterAdaptMs; the opening frames are the 1 or 2 frames before the first one narrower than the window's first frame; none when no frame is narrower or the first narrower frame comes later), and the full-window longest task ≤ max(250 ms, 2 × BASE's full-window longest); the full-window longest and the opening frames are otherwise report-only (manager decision it2);
  - an automatic switch to Still mode (root class `still`) fails the gate unless BASE switched in the same scenario too. Under power-saver, BASE's desktop 6× walk switches in 2 of 2 recorded runs.
- IDLE: 0 `requestAnimationFrame` calls and 0 canvas writes over 3 s after load (once the bake queue is empty), after every walk, after a key release deep in roam, and after a light change (G3).
- STILL1: the median first-still time (from navigation start) is ≤ BASE + 20% in the same session.
- REBUILD (same session):
  - chunk-crossing cost (focus) ≤ BASE + 30%;
  - the new-seed block ≤ 1.3 × BASE;
  - the bake per chunk ≤ BASE + 20%.
- XFER: the precached set is ≤ BASE + 45 KB uncompressed (v18: 46 unique files, 443,360 B, plus `sw.js`), with JS gzip growth ≤ 15 KB.
- Noise rule:
  - 3 interleaved repeats per side, medians;
  - rerun if the 1-min load is over 4, or differs by more than 1.5 between the A and B runs, or the power profile, governor, frequency or AC changed during the run;
  - an A/A run (BASE against itself) must show ≤ 5% fps difference at 1× and ≤ 10% at 6×; if it doesn't, the session is too noisy to judge.

### D-01 bench tooling

- tools/page/bench.py uses Python Playwright 1.58 driving `/usr/bin/chromium` (154) through `executable_path`. The cached ms-playwright builds don't match: Playwright wants chromium_headless_shell-1208, and the cache has 1223, so the default launch fails, while launching `/usr/bin/chromium` was verified to work.
- It ports the scout's historical bench instrumentation.
- Node scripts handle deterministic render, generator and collision checks.
- Alternatives were the omp `browser` global (the scout's harness, which can't run outside omp) and `playwright install` (needs network, changes ~/.cache).
