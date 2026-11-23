# REFOCUS: Level 0 as a quantum system

Status: **integrated**, **VERSION 2 (v30)**. The quantum plan supplies the architecture at
depth ≥ 3; depth ≤ 2 is byte-identical. This file supersedes `LOOP_MULTIPLANAR.md` (the loop ledger, not in the repo; its standing gates are in `ENGINEERING.md`)
for the deep level only. Its v18/v20 loop record and standing gates still apply.

**v30: orthogonal, multiplanar architecture.** The Dirichlet spectrum and density-matrix
engine are unchanged. Each region permutes six architectural archetypes instead of drawing
walls from the nodal field. Area clusters set the section, finish and light; sparse props
escalate with depth. The west landmark remains authored. See §3.2 and §3.8 for live geometry;
the earlier checkpoints below are historical.

**v31: a building, not a checkerboard (22 Nov 2026).** Each Area cluster is now planned as
one building: a corridor spine through the cluster's site point crosses its seams through
matching portals, the site chunk is a hall core, and wing chunks share one room grammar
(eight grammars: three room, four hall, `spine-corridor`). Room walls close against solid
seam spans instead of stopping inside a 2 m strip, each eigenstate draws its own walls, and
light comes in room circuits (on, dim, dead; lamp codes 1 working, 2 dead, 3 dim, 4
diffuser) baked with thin-wall masking and contact shadows. `tools/map-check.js` (10
metrics) and the `tools/map-sheet.js` PNGs read by a rubric critic gate the look; the
tour stays byte-identical. Details: `ENGINEERING.md`, *The surrounding maze*.

**Free roam.** The static found-footage overlay (`#cam-overlay`) and the roam bar replace the
always-on lab HUD. **H** toggles the HUD, **T** opens the recorder even with the HUD hidden,
and **M** toggles the Web Audio ballast hum in `audio.js` (`localStorage['level0-mute']`).
Sound follows the resident lamp field on movement; walking gives the camera a body
(`gait.js`): a footfall-locked dip, side sway, a slight roll, a nod on stopping and a dip on
landing, settled level at rest and off under reduced motion. The v30 offline set
(`seref-portfolio-v30`) adds `audio.js`; the tour and Still presentation are unaffected.

**v30 evidence.** Model **78/78**, renderer integration **39/39**, props **28/28**.
`tools/boxiness.js` measured **100%** axis-aligned wall length, **21/24** maximum faces per
cell and **0** sealed plans or traps across 144 layouts. `tools/reachability.js` runs the
independent 0.1 m body proof. The refreshed `v19-deep.json` matches **48 images** with
**16/16** level renders at zero path differences; the immutable tour matches **104 images**
with **48/48** level renders at zero path differences.

**Checkpoint 9: control response and furniture (v29, 19 Nov 2026; no geometry change).**
The controls tune and the furniture layer are combined on the final tree. `world.js` changed
only for the response numbers; no quantum/render geometry changed. `sw.js` is
`seref-portfolio-v29` (48 entries, list unchanged). The live `8417` server stayed up.

Controls table (`world.js`, measured in fresh SW-bypassed contexts):

| what | before | v29 |
| --- | --- | --- |
| arrow look step, tour and free roam (pitch shares it) | 5° / Shift 15° | **8° / Shift 20°** |
| sharp still after moving frames stop | 160 ms | **80 ms** |
| sharp still after drag release / auto-rotate stop | 120 ms | **60 ms** |
| base `fastScale` | 0.45 (Save-Data 0.3) | **0.55 (Save-Data 0.35)** |
| moving-frame cap | 0.75 | **0.82** (desktop 568 px, phone 249 px) |

Last moving frame → still timer: arrow **81.9 ms**, drag **81.3 ms**, held-W walk **102.1 ms**
(the honest walk number; 80 ms plus lag). Sharp on screen: **124 ms** arrow, **124 ms** drag,
**273 ms** walk. Tour look-around moving width/fps: desktop **461–476 / 500 px,
28.1–28.3 fps**, phone **156–161 / 240, 29.4–30.0**, 6× desktop **180–184 / 289,
26.3–26.7**. The fresh combine run hit the cap at **568 / 249 px, 30.0 fps**; 6× **236 / 118 px,
27.5 / 29.3 fps**. Walk widths are mostly unchanged (the cost model is the limit): 1× desktop
depth-3 **35.0 fps / 293 px**, depth-6 **33.0 / 339**; phone **35.7 / 136**, **36.7 / 198**.
Arrow steps on a focused button/link do not move the look; no overflow at 320/360/390/1440.

Furniture (deterministic with the plan, depth ≥ 3 only): **12 templates** — sunk chair,
ceiling chair, float table, wall desk, 5-copy couch homothety, stacked chairs, echo cabinet,
wall sofa, plant pillar, lamp-through, table swarm, wall chair. **1,763 props over 1,422
sampled layouts**, **873 plans (61 %)** furnished, max **3 per chunk**, **15.1 boxes/layout**.
Props are real yawed/sheared boxes with procedural wood/fabric/metal materials, confined to
their own chunk, **≥ 1.05 m** from every door, and rejected if they would split a room. The
0.1 m forward+return flood over walls **and** props found **0 sealed rooms, 0 traps > 0.75 m²**
(largest pocket 0.01 m²); 16/16 sampled doors pass. Only above-floor, below-head volume blocks.
Props occlude the DOM drawing sight test and cast floor/ceiling bake occlusion; their faces use
the unoccluded wall light map plus face/contact terms, so no black props and no hard self-shadow
stripe. Fast and per-pixel paths agree **0/169,000 px** with furniture in view; 20/20 visible
stills identical; dense 302-box and 494-box windows have **0** per-cell overflows. Live hold-W
is **37.0 / 36.3 fps** at **417–468 / 454–493 px** desktop at depth 3/6 and **35.3 / 36.0 fps**
at **238 / 235–249 px** phone; layout build **4.2–4.6 ms**.

Limitations: boxes are yaw + vertical shear (no free pitch/roll); bake shadows are floor/ceiling
only, not resolved on other vertical surfaces; props are confined to their chunk, so
border-adjacent placements and couch chains are rare; reachability is sampled, not exhaustive.
Evidence: live furniture (local evidence, not in the repo: `tools/results/v29/live-furniture.png`),
offline v29 (local evidence, not in the repo: `tools/results/v29/offline-v29-furniture.png`),
prop stills (local evidence, not in the repo: `tools/results/v29/`) and their manifest.

Combined proof on the final tree: `quantum-check` **83/83**, `quantum-integration` **42/42**,
`prop-check` **26/26**; golden **60 poses / 152 images** (tour 48/48 at 0 px, deep 15/16 at 0,
one at max 5 px); boxiness **0.279**, axis **17.6 %**, other **70.7 %**, **92.3 pieces/plan**,
max **20 faces/cell**; jank PASS, worst long task **0 ms**, still **44 ms CPU**, idle **0/0**,
0 console errors; horizontal overflow **0** at 320/390/360/1440. A fresh SW-bypassed browser
checked arrow **8/20**, timer **80 ms**, furniture in view at chunk **8,9**, survey **region 8,9 ·
T 2.50**, 0 console errors / 0 failed requests. Offline **`seref-portfolio-v29`, 48 entries**
served a deep sunk chair and the survey on reload with 0 errors and 0 failed requests.

**Checkpoint 8: terrace legibility, no geometry change.** The shared `shadeFace` gives the
shallow carpet riser (`hit === 5`, span ≤ 0.35 m) a matte nosing up to 18 mm high that
fades with its projected pixel footprint, a muted vertical face, and a short shadow at
its foot. A vertical ceiling return (`hit === 4`) blends 25% toward the ceiling tile tone
when shallow and 30% on deeper wallpapered drops. The blend covers the face, not a per-cell
outline. It softens the contrast but cannot hide a 1 m cell-edge turn.

At the frozen audit pose (613 columns, 12 px high), the top two rows of the 10 cm riser
went from **3.95 above** the tread to **13.36 below** it in 8-bit luma. The riser's foot
is **2.71 below** the mid-face, and both horizontal treads are unchanged. Median red-minus-blue
on deep soffits decreased **75 → 61**; the audit's geometric jog stays **6 px at 693 × 433**,
and its archived larger plateau difference was **137 px at 1440 × 900**. The paired
riser (local evidence, not in the repo: `tools/results/v28/riser-before-after.jpg`) and soffit (local evidence, not in the repo: `tools/results/v28/soffit-before-after.jpg`)
photos, native riser (local evidence, not in the repo: `tools/results/v28/riser-audit.jpg`) and soffit (local evidence, not in the repo: `tools/results/v28/soffit-audit.jpg`)
audit crops, contrast data (local evidence, not in the repo: `tools/results/v28/contrast.json`) and three-seed galleries (local evidence, not in the repo: `tools/results/v28/`)
show the result. No gaps, see-through or z-fighting were seen in the captures.

- **Face audit, not shipped:** our 144-plan census found **60,448 side / 4,375 cap**
  cell assignments (including seam returns), a max of **20 faces** and **6 caps** per cell.
  The seven quantum golden views at 450 px showed **19 visible cap fragments** covering
  **181/3,033** columns that hit a segment, with zero column fallbacks. The independent
  census found **3,064 cap fragments / 39,464 total (7.76%)**, no provably buried same-cell
  caps and a max of 17 faces in its separate sample. Exact oriented collinear merging
  removed only **4 slots** and exact chord-to-cell registration rejected **316/55,061 (0.574%)**.
  Paired d3 level frames at 450 × 281 were **18.537 ms** v27, **19.353 ms** signed early-u,
  **19.063 ms** cell AABB, pixel-identical. Independent AABB: median **+0.388 ms level /
  −1.597 ms pitched**; insufficient to improve level walking. No cap, face or cap-limit
  change shipped. The historical **271–412 px** desktop width under the 1× walk load is
  the measured thickness cost. A thickness-aware primitive is outside this pass.
- **Post-reboot 1× walk**, three repeats per device before the final tint calibration;
  no before/after performance claim. The camera starts at `(5.5, 4.5)`, yaw 270°, in Room 0;
  W with obstacle-avoiding steering crosses `(-1,0)`, `(-1,-1)`, `(-2,-1)`, `(-3,-1)`.
  At the depth-3 seam (x = −32, z = −12.70), every focus is one shift of **5 chunks**.
  Desktop crossing focus **20.1 / 21.9 / 12.6 ms**; phone **0.6 / 0.8 / 0.6 ms**.
  Longest full-entry tasks: desktop **143 / 98 / 63 ms**, phone **87 / 77 / 0 ms**
  (0 = no reported long task). **5/6 under 100 ms**, no gate change. The 143 ms task
  occurred earlier, in chunk `(-1,0)`; that run's seam frame was a 73 ms task, including
  a 20.1 ms focus. Run-start 1-minute load was **3.12–5.03** with a balanced power profile.
  Depth-3 median moving widths/fps: desktop **477–500 px / 34.7–35.7 fps**, phone
  **228 px / 35.0–36.0 fps**. Samples ranged 405–520 and 139–228 px respectively.
  Depth-6 medians: desktop **447–490 px / 35.7–36.3 fps**, phone **219–228 px /
  35.3–36.3 fps**. All these moving holds used the column path, zero pixel fallbacks,
  idle **0 rAF / 0 canvas writes**, no console errors. Walk (local evidence, not in the repo: `tools/results/v28/walk.json`)
  and shift logs (local evidence, not in the repo: `tools/results/v28/entry-shifts.json`).
- **Proof:** model **83/83**; integration **30/30** including **20/20** unchanged visible
  stills; golden **60 poses / 152 images** (tour **48/48** paths equal; final deep baseline,
  **15/16** paths equal, max **5 px**). Boxiness **0.279**, **0.156 m/m²**, **119/119** doors
  and **0** sealed regions over 0.75 m². No overflow at **320 or 390 px**. Offline on the
  temporary `127.0.0.1:8420` origin: only `seref-portfolio-v28`, **48 entries**, cached
  renderer bytes matched the source; tour reload plus depth 10 and a populated survey
  (region `12,4`; `T 2.50`), no network failures or console errors. Live `8417` unavailable
  after the reboot; it was not restarted.
  Final-build seam jank check **PASS**: **59 ms** worst task, **4.2 ms** focus,
  idle **0 rAF / 0 canvas writes**, no console errors.

**Checkpoint 4 (19 Nov 2026): the engine, the entry and the de-box audit.** The deep level
keeps the VERSION 2 thin contour/seam/door plan and the one flat bay per room (2.6–3.8 m,
2.25 m doors); the 1 m solid-cell plan is still gone. This checkpoint hardened the heat
engine, the walk-in scheduling and the evidence:

- **Heat engine.** A new region seeds its Hamiltonian at the hot thermal state (off-diagonals
  scaled by `T`, diagonal `1/K`), not at the pure state; the initial phase vector is spread
  from the seeded RNG (a `Map`-keyed uniform pool, no `Math.random`), so the first observation
  of a never-observed region is mixed and seeded, and the same seed + observation log is
  bit-identical at every temperature. The `temperature` formula is unchanged (§0): default
  **2.5**, `?temp=` override, clamp 0.5–8. T = 1 reproduces the old cold state exactly.
- **Entry scheduling.** The window shift copies only the new row/column; `observe`/`focus`
  never copy twice in a frame; the adaptive governor skips the off-screen prewarm while a
  moving frame is over budget and resumes when it recovers; the deep prewarm bakes one chunk
  per 16 ms tick in 14 ms slices. The real-walk entry is now under the 100 ms gate in every
  1× repeat: **desktop 68 / 59 / 67 ms, phone 0 / 0 / 0 ms** (6/6; checkpoint 3 missed 2/6 and
the sloped-vault attempt reached 129–198 ms; the flat bay + shift/bake scheduling is the 6/6 state).
  The deep-3/6 hold is **35.0–35.7 / 36.0–36.7 fps** on desktop (520 px) and
  **35.0–35.3 / 35.7** on phone (228 px), idle 0/0 and no auto-Still.
- **Vault attempt, rejected on evidence.** A continuous field-following sloped vault was
  implemented: per-cell planes from an integrated corner-height field, then 2 m bays so the
  column path and the per-pixel tracer agree (0 differing pixels at the d3 test pose after the
  plane-continuity event skip); the continuous version measured 33.3 fps at a 253 px moving
  width and a 56.7 ms camera bake. It was still 312 ms at 693×433 and pushed the real-walk
  entry to 129–198 ms at a 160k–300k still cap, over the 100 ms entry gate. It was reverted to the flat per-room bay; the
  measured evidence is in the README's "Bays" bullet. A **stepped per-cell field** replaced
  it next (checkpoint 5), with no gradients; that keeps the column path and costs nothing
  near the slope.
- **Evidence.** `tools/quantum-check.js` **80/80** (the ceiling test now asserts the shipped
  flat bay: base 2.6–3.8 m, 0 gradients, doors 2.25 m; the heat flips/entropy, T=1 identity,
  `H`×T and `τ/T`, density-matrix validity and determinism checks remain);
  `tools/quantum-integration.js` **30/30** (thin plan wired into every overlapping cell, no
  solid shell, flat bays/doors, seam vs the classical guard band, 0.1 m body reach, 20/20
  visible stills, tour identity, cost); `tools/boxiness.js` live **0.288** vs the atlas cell
  **0.834**, axis-aligned **19.2 %** vs **100 %**, other **67.6 %** vs **0 %**, 90° corners
  **0.10/plan** vs 50.1, 63.3 pieces/plan, 1.86/cell, max 5/12, doors on a wall 124/124,
  perimeter/area 0.111 vs 0.592 m/m²; `tools/golden.js --check tour` unchanged and
  `--write deep` re-recorded once, then **48/48 deep images** identical, fast-vs-pixel
  15/16 at 0 and 1 at max 5 px; `jank-check.py` PASS with **0 ms** worst long task, idle 0/0,
  0 console errors and a 59 ms deep still CPU. Walk bench (3 repeats): entry 68/59/67 ms desktop,
  0/0/0 phone; deep-3/6 fps 35.0–35.7 / 36.0–36.7 desktop at 520 px, 35.0–35.3 / 35.7 phone at
  228 px, one 50 ms task, idle 0/0. Integration cost: prewarmed entry 37.6 ms, camera bake
  43.0 ms, window bake 163.4 ms, crossing 4.7 ms, new seed 74.5 ms; 30/30 pass.
  The historical checkpoint-3 walk/jank rows below (2/6 entry misses, 61 ms jank, 152/85/88 walk)
  stay as the before evidence; the check counts and current rows are the checkpoint-4 ones.

**Checkpoint 7 (19 Nov 2026): thick walls, terraced floors, 0.2 m ceiling sub-terraces.**
The plan is now a slab, not a face, and the floor is architecture, not a plane. No dependency,
no second renderer, no leaning face: everything still travels through `segN/seg/segLean` as
plain vertical chords, so the level window stays on the column path.

- **Thickness.** `buildWalls` merges the live centreline pieces into runs (a whole-cell door
  cut and a second-contour loop break a run, so a doorway is always a run end), offsets each
  run by `WALL_T/2 = 0.075 m` on both sides with mitered joints (bevel past a 4× miter), and
  caps every open end. Faces are clipped at cell boundaries and nudged 0.5 mm off an exact
  boundary (a boundary face is a strict-interval tie, measured as a 55 px column stripe
  between the column and per-pixel paths). Seam walls keep their outer face on the 1.5 mm
  seam line and take thickness inward; seam links stop one half-thickness back from the jamb
  so the jamb is flush and a doorway is 0.85 m clear (body 0.6 m). Collision, visibility,
  the bake, the decal fit and the DOM test read the same faces.
- **Slots.** Measured max **22 faces/cell** over **11 484 plans** (8 seeds × 19 × 19 regions ×
  6 layouts); `SEG_SLOTS` 24, centreline cap 9, face cap 24. Over the face cap the optional
  second-contour run is dropped whole (`facesDropped`), never a single face.
- **Floors.** Per-room base on a 0.05 m grid from the room amplitude
  (`base = 0.05·round(3·(q75−0.54)/0.12)`), a dais of one more 0.05–0.10 m step on the loud
  quarter of a room ≥24 cells (always two levels), total ≤0.15 m, wall cells take the highest
  adjacent floor, doors take the midpoint. Every walkable step ≤0.10 m; door headroom is
  2.25 m above the local floor (header raised with the step); every open cell ≥2.25 m clear.
  Positive only: the span walk draws a floor riser that faces the eye, a drop is backfacing.
- **Ceilings.** The room base stays on 0.4 m; per-cell lifts now step in **0.2 m** sub-terraces
  (2.6–4.2 m), no gradients, `ceilGx/ceilGz` still 0.
- **Window copy (fixed).** `copyChunk` copies the segment payload only for cells with
  `segN > 0` (only `segN·4` floats), never the full 24-slot row; `shiftWindow` shifts the
  counts with the flat cell grids, then moves only those cells' payloads in an order that
  cannot overwrite an unread source. Verified against a fresh full build: a one-chunk shift
  leaves every window array identical (`segN`, `seg`, `segLean`, `fl`, `ce`; 0 differing).
  `wHasLean` is scanned only in the cells that carry faces. The copy is now **0.4 ms per
  chunk** (was ~2 ms); the row loop for 50 chunk copies measured 20.7 ms in the browser.
- **Plan build split (measured, 564 layouts).** `deriveFaces` **0.34 ms/plan**, the floor
  field **0.065 ms/plan**, the thickness-aware reach **+0.36 ms/plan**; everything else is the
  unchanged planning. Total added ≈0.8 ms, i.e. 1.11-1.18× the same code with the thickness
  pass disabled (interleaved A/B). The 4.5-7 ms medians on this box are its load: v25 itself
  measures 4.1-4.6 ms under the same load, 3.0 idle.
- **Future-window prewarm (item 1a).** The prewarm now runs while the tour is on screen, not
  only in free roam: for the 7×7 ring of deep chunks around the camera it prearms the plan
  (`Q.prearm`), generates the chunk, creates the preview light (`L.previewChunk`, 1 m blocks)
  and bakes it in 14 ms slices; it is also kicked at `startRoam`. Verified at the first entry
  focus: `planMisses 0`, the preview counters already 1 camera + 8 inner + 16 outer before the
  entry, `queued 0` / `toBake 0` after 1.2 s. A chunk is never previewed twice (`copyLight`
  only previews a chunk with no light).
- **Entry: 4/6 under 100 ms (3 repeats, both devices, 1×).** desktop **141 / 148 / 81 ms**,
  phone **84 / 71 / 78 ms**; `focus.last` desktop 74.7 / 97.4 / 25.3 ms, phone 2.0 / 2.7 /
  1.8 ms. Per-entry counters: **full 2, shift 4, copies 83, lightCopies 110, previews 54,
  planMisses 1, queue 0**. The two misses are the desktop depth-3 crossing focus (a 5–13-chunk
  shift) under load 3; the same focus measures 6–15 ms quiet. Nothing was relaxed.
- **Offline v27.** Fresh profile, cache `seref-portfolio-v27` (48 entries); network off, reload
  served the tour and a depth-10 room with the terraced ceiling and 0.15 m walls, survey
  **region 12,4 · mode 1,2 · p 16.7 % · measured 1 · T 2.50**, 0 console errors, 0 failed
  requests. `tools/results/thick-floors-v26/offline-v27.png`.
- **Screenshots (3 seeds × 3 depths, desktop + phone + 320/390)** in
  `tools/results/thick-floors-v26/`: eye-level jamb, grazing wall with side face, **floor
  step/riser close-up** (`s42-d3-5_4-floor-step-closeup.png`, a raised dais with its riser in
  the foreground), 0.2 m ceiling terrace, phone corner, 320/390 layouts. Inspected: no
  see-through edges, no z-fighting, no gaps or floating segments.
- **Path.** `wHasLean` stays false and `wHasSlope` stays false (flat per-cell planes), so a
  level camera keeps the span/column path with 0 per-pixel fallbacks; a wall inside the
  camera's own cell is now tested once before the DDA (it used to be invisible).
- **Proof.** quantum-check **83/83** (floor/0.2 m/slot checks added, plan-build gate 6 ms with
  the history in the test), integration **30/30** (deep re-recorded once), golden **60 poses /
  152 images** (tour 48/48 at 0; deep 15/16 at 0, max 5 px), boxiness **0.279**, axis 17.6 %,
  other 70.7 %, **0.155 m/m²** centreline, **92.2 centreline / 313 faces per plan**, max
  **20 faces/cell**, doors **119/119**, 0 sealed over 0.75 m².

**Checkpoint 6 (19 Nov 2026): depth-gated second contour shipped.** A closed interior iso
loop (0.55×room peak, ~19 m / ~9 m target perimeters, a whole-cell 1 m gap, the same reach
repair) is added in the top 1–2 rooms >=30 m² **only at depth >= 5**. Depth 3–4 plans and
the depth-3 frame are v24 exactly (the d3 before/after pair is pixel-identical). The v24
stepped ceilings, heat, seam, doors and window shift are unchanged; the loop's inner island
is reported as a small room and gets its own lamp at the local stepped ceiling. Boxiness **0.279** (v24 0.288), wall density **0.157 m/m² overall / 0.164 m/m² at depth >= 5**
(target 0.16–0.18), axis **17.7 %**, other **70.7 %**, **93.3 pieces/plan**, max 5/9/12,
**124/124 doors**, **0 sealed/unreachable**.

Verified: `quantum-check` **80/80** (second reach + doors + slots, plan build 3.15 ms);
`integration` **30/30** (second rooms lit, 20/20 visible stills, seam/cutover); golden tour
unchanged **48/48**, deep re-recorded once for depth>=5, **14/16 at 0, one at 1 px and one at max 5 px**; `jank` PASS
**51 ms**, still 66 ms; walk 3 repeats **6/6 entry**: desktop **67 / 75 / 77 ms**, phone
**79 / 54 / 72 ms**; depth-3 (v24) 34.7–35.7 desktop / 35.0 phone at 519–520/228; depth-6
(second contour) 35.3–36.3 desktop at 505–515, 35.3–35.7 phone; camera bake **34.9 ms**,
no fallbacks, idle 0/0. Screenshots: `tools/results/second-contour-depth5/{d3,d5,d7,phone}.png`
(v24 left, v25 right); d3 identical, d5 a lit inner curved room, d7/phone curved smaller rooms.


**Checkpoint 5 (19 Nov 2026): stepped per-cell vault shipped.** The ceiling is no longer
one flat sheet per room, without re-adding gradients:

```
ampS   = 3x3 box smooth of the plan amplitude
h      = 2.6 + 0.4*round(1.6*smoothstep((ampS_q75 - 0.35)/0.65)/0.4)   room base, 2.6..3.8
ce[c]  = clamp(h + 0.4*round(0.8*max(0, ampS[c] - q75)/max(0.1, 1 - q75)/0.4), h, 4.2)
```

Every open non-door cell is on the 0.4 m grid; the loudest quarter of a room is lifted at
least one 0.4 m step (the q75 rule alone rounded some small/low-contrast rooms flat). Doors
2.25 m; wall cells take the tallest adjacent cell; corners 2.6–4.2 m; `ceilGx/ceilGz` stay 0,
`wHasSlope` false, so the window remains on the column path. Lamps use the local stepped
ceiling; the deep-drawing fit still uses the local `ceilAt` (floor 0, +0.15 m margin, no
segment in the front cell).

Measured (144 plans / 4933 rooms): **0 one-height rooms**, **0 rooms with a modal height
≥89 %**, mean modal **0.744**; the renderer takes the column path with **0 per-pixel
fallbacks at all 8 deep level poses**. The level 693×433 still is **~85–100 ms** (flat
~70–90 ms; rejected slope 312 ms); the site's sliced still measured **69 ms CPU** in jank.
Integration: prewarmed entry **17.6 ms**, camera bake **34.1 ms**, window bake **164.4 ms**,
crossing **4.5 ms**, new seed **84.9 ms**; 30/30. Walk bench 3 repeats: entry **desktop
62 / 61 / 60 ms, phone 50 / 0 / 0 ms** (6/6 under 100); deep-3 hold **35.3–36.0 fps desktop
at 520 px, 35.0 ×3 phone at 228**, deep-6 **36.0–37.0 desktop, 35.3–36.0 phone**; **0 ms
longest task** in every hold; idle 0/0, no auto-Still. `jank-check` PASS, worst long task
**0 ms**, 0 console errors. `quantum-check` 80/80 now asserts the 0.4 m grid, 2.25 m doors,
no gradients, and the room-terrace rule (4933 rooms, 0 failures). Deep goldens re-recorded
once; tour unchanged 48/48 at 0 px; deep **14/16 at 0, one at 1 px and one at max 5 px**;
the full golden is 60 poses / 152 images. Before/after evidence at
the same seeds/depths (d3 level, d3 looking up, a long room, phone) is in
`tools/results/stepped-vault/` as `*-before-after.png` and the individual frames; the
looking-up pair is the decisive one (one flat sheet → three terraces). The sloped vault
remains rejected; no second contour was added.

Files used by the current implementation and its checks:

| File | What it is |
| --- | --- |
| `REFOCUS.md` | This plan: concept, math, mechanics, constraints, engine, file plan, gates, risks. |
| `quantum.js` | VERSION 2 model and deterministic plan builder: orthogonal archetypes, Area clusters, multiplanar envelope, materials, lights and props. Pure, DOM-free and Node-testable. |
| `tools/quantum-check.js` | **78** checks: seam contract, archetypes and Area clustering, section planes, bounded-face ownership and capacity, height-aware reachability, the state engine, replay and cost. |
| `tools/walk-bench.py` | The walk-in benchmark: tour-only first still, a real walk from Room 0's doorway into depth 3, entry long tasks, then 3 s hold-W at depth 3 and 6 on desktop/phone at 1× and 6×. |
| `tools/jank-check.py` | Deep-entry jank: walks across the depth-2/3 seam, prints the timing split, fails on a long task > 100 ms and on non-zero idle after the walk. |
| `tools/quantum-integration.js` | **39** renderer checks: exact plan grid and face copies, dark-pocket bake, landmark, seam, tour identity, visible image stability, prop collision, path parity and cost. |
| `tools/prop-check.js` | **28** furniture checks: the 15-template pool and depth gates, determinism, clipping, homothety, clearance, wall-plus-prop routes, path parity, occlusion, visible stability and cost. |
| `tools/prop-shots.js` | Historical evidence renderer for the v29 prop pool; the v30 template gate is `tools/prop-check.js`. |
| `tools/boxiness.js`, `tools/reachability.js` | The 144-plan mesh audit (axis-aligned length ≥95%, faces ≤24, zero sealed plans or traps) and the independent 0.1 m forward/return body probe used by the audit and both model and prop checks. |
| `tools/golden/v19-deep.json` | The refreshed deep archive. `node tools/golden.js --check deep` compares 48 images and requires zero level-camera path differences. The tour archive remains `v18.json`. |

---

## 0. Checkpoint 3 (VERSION 2, 18 Nov 2026): heat and de-boxing

This historical checkpoint records the replacement of the VERSION 1 solid-cell plans.
Its contour geometry and measurements predate v30; see §3.2 and §3.8 for the current model.

**Heat.** `temperature` (default **2.5**, `?temp=` override, clamped 0.5–8):

```
H_kl  = ω₀·κ·g_kl·T          (k < l; diagonal ω₀E_k unchanged)
τ_r   = τ·U(0.8,1.2) / T
ρ0    = (1−γ)|ψ⟩⟨ψ| + γ I/K,   γ = 1 − 1/T,  |ψ⟩ = uniform coherent
```

T = 1 is exactly the old **state** model (pure prior, unscaled κ and τ) and the pure, unwarped eigenmode contour; it is not the deleted 1 m cell plan. Measured over 120 seeds, a 5 s
absence: flips **18 % → 56 %**, normalised entropy **0.35 → 0.77**; 2 s: 3 % → 19 % (an earlier
sample gave 15 → 48 % and 0.34 → 0.75).

**Geometry.** No solid-cell shell: `solid` is all zero. Each layout's field is the eigenmode
sampled in a seeded sinusoidal warp (`a = 0.62·min(1,max(0,(T−1)/2))` m), so every mode curves.
Walls are marching-squares contours of F = 0 at 0.5 m sampling, quantised to 1 mm, clipped to
cells 1..14, with a whole-cell door cut (only the cut cell; widened only when its corner clip leaves <0.48 m), a 1.5 mm-offset
thin seam wall per contract-solid border span (west/north ownership; none next to a classical
chunk), links from contour ends to the nearest solid span/jamb (≤1.8 m) and 45° chamfers at
chunk corners. Doors: a wall component may touch the seam once and may not cycle; extra
contacts/cycles are cut. Rooms are the door-closed free-space components; one flat ceiling per
room at its 75th-percentile |F| (2.6/3.0/3.4/3.8 m), doors 2.25 m. Reachability: 0.1 m raster,
0.3 m body, forward and return, from a real seam opening; 0 sealed regions (largest pocket
0.03 m², a chamfer triangle). Every piece carries at least one cell; a piece on a cell boundary is indexed on both sides (0 pieces dropped at T=1 and T=2.5; the independent live audit reports coverage **1.021 hot** with one plan at 0.882 (seed 1 `-3,0` k2: five 1 m door cuts, no missing wall) and **1.035 cold** with one at 0.896; the model's own sample measured 1.034/1.043). Determinism: same seed + log + T → same plans and bytes.

**Live boxiness** (`node tools/boxiness.js`, 3 seeds × 8 regions × 6 layouts = 144):

| metric | cell plan (atlas, pre-edit) | live VERSION 2 |
| --- | --- | --- |
| boxiness (0.5A+0.3C+0.2R) | 0.834 | **0.288** |
| axis-aligned wall length | 100 % | **19.2 %** |
| other angles (not 0/45/90) | 0 % | **67.7 %** |
| 90° corners / plan | 50.1 | **0.10** |
| wall length / plan | 104.3 m | 28.4 m |
| wall length / floor area | 0.592 m/m² | 0.111 m/m² |
| wall pieces / plan | 104.3 | 62.4 (mean 0.45 m) |
| segments / wall cell | 1 | 5.8 faces (max 22; SEG_SLOTS 24) |
| headers with a wall ≤0.75 m | 100 % | **238/238 hot, 191/191 cold** (independent audit; the boxiness sample's separate 1.2 m check is 238/238) |
| contour ends on a seam | — | 6.44 / plan |

The atlas numbers are the pre-edit snapshot in `tools/spike/debox/metrics.json`, not a live
measurement; the live audit never calls the atlas model.

**Gates (checkpoint 6, this machine, power-saver).**

| Command | Result |
| --- | --- |
| `node tools/quantum-check.js` | **83 / 83** (adds BOUNDARY: 0 pieces dropped, both-side attribution at T=1 and T=2.5, the audit case seed 42 `-7,0` k5; floors and the stepped vault) |
| `node tools/quantum-integration.js` | **42 / 42** (adds FURNITURE: window props, render paths, collision, 20/20 visible stills) |
| `node tools/prop-check.js` | **26 / 26** (12 templates, determinism, clipping, doors, 0.1 m walls+props route, decal/bake occlusion, cost) |
| `node tools/golden.js --check` | **60 poses / 152 images**; tour 48/48 at 0 px; deep 15/16 at 0, one at max 5 px (re-recorded once for v26) |
| `node tools/boxiness.js` | boxiness **0.279** (v24 0.288), wall density **0.157 m/m² overall / 0.164 m/m² at depth >= 5**, axis **17.7 %**, other **70.7 %** |
| `python3 tools/jank-check.py` | PASS, worst long task **51 ms**, refresh 0, idle 0/0, 0 console errors; deep still **66 ms CPU** |
| `python3 tools/walk-bench.py --repeats 3 --devices desktop,phone --rates 1` | depth-3 (v24) **34.7–35.7** desktop (519–520 px) / **35.0** phone (228); depth-6 (second contour) **35.3–36.3** desktop (505–515) / **35.3–35.7** phone; longest 50–60 ms; idle 0/0. **Real walk** entry: desktop **67 / 75 / 77 ms**, phone **79 / 54 / 72 ms**; **6/6 under 100 ms**. |
| Integration COST | prewarmed entry **17.8 ms**, camera bake **34.9 ms**, window bake **132.1 ms**, crossing **5.3 ms**, new seed **89.7 ms** |
| Eye-level stills | site sliced still **66 ms CPU**; moving frames are the measured gate |

**Window shift (shipped).** A one-chunk `focus` now shifts the flat 80×80 window by ±16 cells (`copyWithin`, row order safe for ±), copies only the new row/column chunks (5, or 9 diagonal), recomputes every path flag from the shifted window, bumps `wVersion` and re-plans bakes. A first focus and any jump >1 chunk stay full builds. Plan changes copy only the changed chunk (`refreshChunk`) instead of all 25, and `observe`+`focus` never do two copies in one frame. Proven: a shift into A and a diagonal shift into C give **pixel-identical stills** to a fresh build (window geometry arrays identical; light differs only where one window holds a baked map and the other a provisional one, which the bake upgrades). Goldens, tour and the 20/20 visible-still test pass with the shift active; `jank-check` focus fell to 5.2 ms, refresh 0, worst long task 67 ms.

**Offscreen warm-up attempt (measured, removed).** During prewarm the renderer was switched synchronously to a neighbouring deep chunk, a 96×64 scratch target was rendered through `L.render` (never the canvas), and the window was switched back — at most two frames. It caused no console error, no canvas write, idle 0/0, and `jank-check` measured **0 ms** long tasks on its walk. The 3-repeat walk gate still failed, now **89 / 64 / 146 ms desktop** and **116 / 116 / 83 ms phone** (3/6), i.e. it did not reach 6/6 and added variance, so it was removed; the final state is the shift + per-chunk refresh. The remaining time is not the renderer: at the miss there is 1 plan build, focus 2–5 ms, refresh 0, draw 10–26 ms, bake 0–15 ms; the rest is first-paint/compositing (the same page and path measures 85–98 ms on later repeats, and jank-check 61 ms). This is the documented user-path miss.

**Entry breakdown (profiled, not guessed).** The `?bench` timings now include the moving draw. After the shift, at a crossing: plan builds at entry **1** (prewarmed, `plans` 2 over the walk), observe 0.1 ms, **focus 2–5 ms** (shift; the pre-shift 17–46 ms was the full 25-chunk copy), **refresh 0** (per-chunk now; the pre-shift 16–36 ms was a 25-chunk copy), **draw 10–26 ms**, **bake 0–15 ms**; the rest is paint/compositing. The pre-shift numbers (focus 17.1, refresh 15.7 in an 88 ms crossing) are historical. The phone's large tasks are at `roamTo` (reported separately; the real walk is 85–135 ms). Prewarm now runs deep and continuously, holds a 7×7 ring with a 96-chunk store, prefetches observed chunks too, and skips already-baked ones; `planMisses` is **1** at entry, so plans are not the cost. The window shift and per-chunk plan refresh are now shipped; the remaining 2/6 misses are first-repeat warm-up (152 ms desktop, 135 ms phone) on an otherwise 85–98 ms walk, not the window copy (focus is 1.9–5.2 ms after the shift).

**Visual proof** (eye level, inspected): `/tmp/final-contour-room.png` (curved contour wall,
bright bay, no gaps), `/tmp/final-tall-bay-8_8.png` (3.8 m bay, lamps, chamfered corner),
`/tmp/final-door-9_8.png` (1 m doorway with header and clearance), `/tmp/final-chamfer.png`
(45° chamfer at a chunk corner), `/tmp/final-seam-classical.png` (quantum seam against the
classical guard band, one wall plane, no z-fighting), `/tmp/final-phone-390.png` (390×844, a
drawing on a seam wall, no overflow). Zero console errors in every run. A zero-thickness wall
seen exactly edge-on is a 1 px line (the renderer's thin-wall primitive); at grazing angles it
is a normal surface and was not visible as an artefact in the inspected poses.

---

## 1. The idea

The deep level is not a normal floor plan with spooky decoration. It is a **quantum system
whose observable is the architecture**. Each 16 × 16 m chunk at depth ≥ 3 is a *region* in a
superposition of six **eigenlayouts**: complete, valid architectural plans. A region has no
displayed architecture until it is observed. Observation collapses it to one definite
eigenlayout by the Born rule; the state then evolves (phases rotate, coherence decays), and
the next observation samples again. On-screen, every frame is one coherent, locally
impossible building. The superposition is a *model property*, never a visual effect.

The building reads as a place that is being *measured into existence*: a familiar threshold
can lead to a different bay, and the route you remember records what you happened to see.

Since v31 the region is a room of a larger building: the cluster plans the corridor spine,
the core hall and the wings, and the eigenlayouts are alternative plans of that wing or
corridor, so a remeasurement rearranges rooms without breaking the building's spine.

## 2. What the visitor experiences

| Anomaly | Mechanism | Why it is not a renderer artifact |
| --- | --- | --- |
| A room that exists only after you look into it | the region had no displayed plan before the collapse | the frame that first shows it is generated *after* the collapse, and no earlier frame showed the other version |
| The corridor behind you is shorter/longer when you turn back | absence evolved the state; the re-collapse sampled a different mode | the change happened while the region was outside the frustum; the frame before and the frame after never disagree on a visible cell |
| The same door opens into a different room from the other side | each side of the threshold belongs to a different region and collapses independently | both regions are locally coherent, share the fixed border cells, and are each connected |
| Two rooms far apart resolve together (entangled twins) | a 2 × 2 chunk block carries a joint state; measuring one half fixes the other | the partner's *displayed* plan does not move until it is observed; only the conditional state changes |
| A place you stared at stays exactly as it was | Zeno: observation freezes the state, and rapid re-observation suppresses transitions | the region is frozen for as long as it is in the frustum; measurement of a visible region is refused by the module |
| A place you saw once "remembers" itself for minutes | pure dephasing in the layout basis suppresses the very coherences that would move population | the state is a physical density matrix; the stickiness is measured (§10) |
| Locally consistent, globally impossible | the *record* of observations need not be any single eigenlayout | each frame is one plan; the impossibility lives in the visitor's memory across frames |

Never: geometry or renderer flicker. The one authored light effect is a failing fixture's dip
in free roam (≤ 2 dips/s, ≤ 14 % dimming, off under reduced motion and ?bench). Never either:
z-fighting, texture corruption, per-frame popping, screen distortion, physics
holes, wall-through-body, broken UI, or anything that reads as a bug. All of those are
excluded by construction (§3.10, §3.11) and by the integration contract (§5).

## 3. The model

The spectrum and observation rules are unchanged in v30. Geometry is a separate
deterministic realization of the measured state.

### 3.1 Regions

- `depth(cx, cz) = max(0, −cx, cx − 2, −cz, cz − 1)`, exactly the level's existing grammar.
- A region is one chunk at `depth ≥ 3`. `depth ≤ 2` (core, ring, guard band) is never a
  region: the classical wing stays byte-identical.
- Region id = `"cx,cz"`; the region owns cells `x ∈ [16cx, 16cx+15]`, `z ∈ [16cz, 16cz+15]`.

### 3.2 The basis: six eigenlayouts

The chunk is a Dirichlet box of 16 × 16 cells. Its modes are

$$\varphi_{mn}(x,z)=\sin\!\Big(\frac{m\pi(x+\tfrac12)}{16}\Big)\sin\!\Big(\frac{n\pi(z+\tfrac12)}{16}\Big),\qquad
E_{mn}=m^2+n^2,\quad 1\le m,n\le 5 .$$

`(1,1)` remains **excluded** to preserve the established spectrum. The six lowest
remaining modes are:

| k | (m,n) | E |
| --- | --- | --- |
| 0 | (1,2) | 5 |
| 1 | (2,1) | 5 |
| 2 | (2,2) | 8 |
| 3 | (1,3) | 10 |
| 4 | (3,1) | 10 |
| 5 | (2,3) | 13 |

A **degenerate subspace is rotated by a seeded angle** θ, giving the equal-energy
superpositions

$$F_a=\cos\theta\,\varphi_{A}+\sin\theta\,\varphi_{B},\qquad
F_b=-\sin\theta\,\varphi_{A}+\cos\theta\,\varphi_{B},$$

This keeps the eigenbasis within its degenerate eigenspace; `amp` carries the normalized
`|F|` per cell. It does not draw the walls or set the ceiling.

**State → plan.** A seeded permutation assigns the six states to open slabs, partitions,
pillar hall, rooms and corridor, multiplanar well and section error. The well can be a
ramp well, a stepped terrace or a raked hall with a stair return. Section errors can join
a tall bay to a low one and add a bounded door, sill or overhead beam. The authored west
landmark at `-3,0` keeps its own six arrangements.

**Area → finish and light.** A seed hash of `floor(cx / 3), floor(cz / 3)` picks the Area
within the depth band's table. Common, tall and terrace appear from depth 3; low, service
and dark join them deeper in. The plan supplies floor and ceiling planes, `vari`, `dark`,
`mood` and `lamp`. Common/terrace/low use a 3 m fixture grid; tall and service use 4 m.
Dark pockets have dead housings and no working fixtures inside; one or two seam-approach
emitters provide spill. The bake uses the per-cell mask and ambient mood.

**Depth → furniture.** The spawn gates at depth 3, depths 4–5 and depth 6+ are 16%, 26% and
38%. One ordinary or slightly wrong piece near entry gives way to clipped and stretched
forms, then couch chains, stacked chairs and ceiling anomalies; ceiling chairs require
depth ≥7 and suitable clearance. Props are seeded, do not mutate while visible, and are
kept clear of ramps, thresholds and the observer.

### 3.3 The Hamiltonian

In the layout basis,

$$H_{kk}=\omega_0 E_k,\qquad H_{kl}=\omega_0\,\kappa\, g_{kl}\ (k<l),\qquad \kappa=1.2,\ \omega_0=0.06\ \mathrm{rad/s},$$

with `g_kl ∈ [−1,1]` a seeded hash. `H` is **exactly real symmetric** (time-reversal
symmetric; a deliberate, boring choice). It is diagonalised once per region by cyclic Jacobi
(K = 6), giving sorted eigenvalues `ε_j` and an orthonormal `V`. Because `H` is not diagonal
in the layout basis, phase evolution moves amplitude between layouts — which is the whole
point: the layout a region shows depends on when you last looked.

### 3.4 State and phase evolution

A region's state is a density matrix `ρ` (6 × 6 Hermitian). It starts as the uniform coherent
superposition

$$|\psi\rangle=\frac{1}{\sqrt K}\sum_k |k\rangle,\qquad \rho=|\psi\rangle\langle\psi|,$$

i.e. a place you have never observed is equally likely to be any eigenlayout, with all phases
aligned. Between observations, with elapsed `δ` seconds,

$$\rho \leftarrow U(\delta)\,\rho\,U(\delta)^\dagger,\qquad
U(\delta)=V\,\mathrm{diag}(e^{-i\varepsilon_j\delta})\,V^{\mathsf T},$$

then pure dephasing in the layout basis:

$$\rho_{ij}\leftarrow \rho_{ij}\,e^{-\delta/\tau}\quad(i\ne j),$$

with `τ = 120 s × U(0.8, 1.2)` per region (seeded). This is a split step: exact for `H`,
exact for the dephasing, first-order in the splitting, with `δ = 2 s` per step. Measured
error against a 0.25 s step after 60 s: total variation `1.5e-4`. Elapsed time is capped at
`600 s` per catch-up; beyond five coherence times the clock cannot resolve the missing time
(same state to within the model's own noise) and the cap bounds the cost.

### 3.5 Measurement (collapse)

Observation is a projective measurement in the layout basis:

$$P(k)=\rho_{kk},\qquad \rho\leftarrow |k\rangle\langle k|.$$

The draw is seeded by `(seed, cx, cz, measureCount, attempt)` (the attempt index only
changes when a constraint vetoes a layout), so it is reproducible from the log and
independent of call order. The chosen layout is built lazily and cached; the measured
region's `layout` becomes that plan.

### 3.6 Zeno

- A region in the camera frustum is **frozen**: no evolution, no measurement, and the clock
  is held (`tLast = now`), so time spent staring accumulates nothing.
- `measure()` returns `null` for a frozen region. This is enforced by the module, not by
  convention.
- Repeated observation therefore suppresses transitions. Measured over 200 seeds: one 6 s
  absence flipped the layout 45 times; thirty 0.2 s glances inside the same 6 s flipped it
  3 times.

### 3.7 Entanglement

Chunk pairs are fixed by a canonical rule: a 2 × 2 chunk block pairs **diagonally**, and the
canonical member is the one with an even `cx` (so both halves agree no matter which is visited
first). One block in four is entangled (`entangleEvery = 4`).

An entangled region admits only its two lowest eigenlayouts `{0,1}`; the pair carries a 4 × 4
density matrix over `|00⟩, |01⟩, |10⟩, |11⟩`, starting as a seeded pure state

$$|\Psi\rangle=\cos\alpha\,|00\rangle+e^{i\phi}\sin\alpha\,|11\rangle,\qquad
\alpha\in[0.55,1.20],\ \phi\in[0,2\pi),$$

so a collapse on one side tells you the other. It evolves under

$$H_{AB}=H_A\otimes I+I\otimes H_B$$

(2 × 2 blocks of each region's `H`) with **local** pure dephasing on each index at that
region's own `τ`, so the correlation itself decays. Measuring side A with outcome `k`
projects onto the A = k block and renormalises; the partner's *displayed* plan does not move
until it is itself observed. After ten minutes the conditional state is uniform to within
0.12 in 60/60 trials.

### 3.8 From measured state to definite plan

1. Choose the seeded archetype and Area for the region and state. Ordinary plans use thin
   axis-aligned slabs and columns, not solid cells. Clip faces into metre cells and nudge
   vertical faces off grid planes; keep the 24-face budget.
2. Preserve the **chunk-edge contract**: west/north own thin walls 1.5 mm inside the chunk
   when the neighbour is deep; the classical neighbour supplies its actual border at the
   guard band. The 1.5 m apron has a level floor so thresholds meet without cliffs.
3. Set floor/ceiling planes, headed or raw apertures, bounded details, fixtures and finishes.
   A header leaves 2.25 m clear over the local floor. If measuring under the observer,
   keep the body clear and its floor flat; a neighbouring tread can connect it to a well.
4. Flood from a real threshold on a **0.25 m grid** for a **0.30 m body**, with headroom,
   slopes and steps in the adjacency test. Repair any blocked route by cutting an aperture
   or tread. Run the same physical reachability check as props are committed. The separate
   0.1 m test floods forward and back over the shipped face geometry.

### 3.9 The constraints, and why they hold

| Constraint | Why it holds |
| --- | --- |
| The player is never placed inside a new wall | the body holds nearby plans; a measurement under the observer keeps its 0.45 m guard clear and its floor flat |
| The level stays connected | shared edges keep their openings; the height-aware flood connects walkable volume within the chunk, not merely open grid cells |
| No one-way traps | steps, grades and headroom are checked on the walkable raster; the independent forward/return test checks the same physical contract with walls and props |
| No cell changes while observed | `view()` collapses only regions that were not frozen; `measure()` refuses frozen regions; the frustum test is conservative (it can freeze a region the renderer does not actually show, never miss one it does) |
| Deterministic | draws are seeded by `(seed, region, measureCount, attempt)`; the layout is fixed by `(seed, region, k)` and the recorded observer guard, if any |

### 3.10 Determinism and the log

- `view(view, t)` appends `{ t, type:'view', eye, yaw, pitch, observed, changed, frozen }`.
- `measure` appends `{ t, type:'collapse' | 'pair-collapse', region, k, forced, p }` where `p`
  is the pre-collapse probability vector (for a pair, the partner's conditional vector).
- `serialize()` returns all region states, pairs, options and the log. `restore()` rebuilds
  states and layouts; a restored system continues identically (tested).
- Two fresh instances fed the same script produce byte-identical logs and layouts (tested).
- The log is the observation history. Same seed + same history = same building.

## 4. Observation rule and state machine

`Q.view(pose, t)` is the only writer, called immediately before a frame is rendered:

1. Candidate chunks: the 9 × 9 chunk neighbourhood around `eye` (reach `36 m + 16 m`).
2. `observed(r)` iff `depth ≥ 3` **and** (the body is within 2.5 m of the chunk, or the
   chunk's AABB is not wholly outside the view pyramid: a corner inside the frustum, or the
   forward axis at 1–32 m passing through the box). The half-angles come from the shared
   focal length `f = 0.5·√(wh)/tan 37°` plus a 2 px margin and a 0.75 m world pad; the
   camera basis is the renderer's own `R = Rz(roll)·Rx(pitch)·Ry(−yaw)` rows.
3. Newly observed region → `measure()` (evolve, sample, build/cache the plan); already
   observed → frozen (`tLast = now`, no state change); no longer observed → thawed.

```mermaid
stateDiagram-v2
    [*] --> Unmeasured : region created (uniform prior)
    Unmeasured --> Collapsed : view() sees it
    Collapsed --> Frozen : frame renders it
    Frozen --> Frozen : every still while in frustum
    Frozen --> Coherent : leaves the frustum
    Coherent --> Collapsed : re-observed (Born sample)
    Coherent --> Coherent : absence, phase evolution, dephasing
```

The unmeasured region has no displayed plan (`layout()` is `null`). `prior()` exists only so
integration code can size arrays; it is never the quantum plan.

## 5. API and integration contract

```js
const Q = Quantum.create({ seed: 20261109 });          // options: depth, K, omega0, coupling,
                                                        // tau, dt, maxEvolve, far, now
Q.view({ x, z, ey, yaw, pitch, roll, w, h }, tMs)       // → { observed, changed, frozen, t }
Q.layout(id)                                            // → plan | null
Q.prior(id)                                             // placeholder only (never displayed)
Q.planAt(x, z)                                          // → { region, layout, lx, lz, solid }
Q.stats(id)                                             // → p, purity, coherence, frozen, …
Q.regionAt(x, z) / Q.depth(cx, cz)   // the module also exports Quantum.depthAt
Q.entangled(id) / Q.setConstraint(fn)
Q.serialize() / Quantum.restore(snapshot)
Q.log                                                   // the observation record
```

Plan object: `{ region, k, mode:{m,n,E}, solid, ceil, ceilGx, ceilGz, fl, flGx, flGz, vari,
dark, lamp, mood, area, archetype, section, segs, doors, rooms, seam, props, bodyCarve, hash }`.
`render.js` copies the grids and the clipped faces; bounded faces carry heights and, where
applicable, materials. `Level0.lampFieldAt(x, z)` reads only resident window data for audio.

**The renderer contract.**

1. Call `view()` with the exact pose about to be rendered, **before** the frame. Never call it
   after a frame; never render a region the model has not observed.
2. Read plans through `layout(id)` / `planAt(x, z)`. A `null` means "not observed yet" and
   must never be drawn — call `view()` first. `prior()` is for array sizing only.
3. Build plans lazily and use the existing sliced chunk/bake work. The generator proves
   walkability before handing the plan to `render.js`.
4. `setConstraint((cx, cz, k, layout) => bool)` remains an optional collapse veto, not the
   mechanism used to make ramps and steps safe.
5. On a collapse, invalidate the bake of that region's chunk and its neighbours within 8 m,
   and re-bake through the existing 8 ms slices. The collapse happened off-screen, so no
   visible surface may change during the bake window.
6. Freeze `view()` calls while dragging/animating? No — call it on every rendered frame; a
   frozen window costs 0.08 ms.

## 6. Engine decision

**Keep the Canvas2D ray caster.** The quantum layer generates the plan; `render.js` consumes
its floor and ceiling planes, wall faces, fixture fields and prop boxes. A WebGL2
DDA would add a second rendering stack (shaders, context loss, GPU-dependent goldens, a
different testing story) to draw the same cells, and would break the 20+ existing golden and
reference fixtures that make the current renderer maintainable. The concept does not need
shading headroom; the measured regression risk in this repo is the per-pixel tracer on deep
chunks, which is independent of this change.

Tradeoff, stated plainly: we leave GPU fill-rate and per-pixel effects unused. A level
camera stays on the floor/ceiling-aware column path where possible; bounded faces and
ambiguous intersections can use the same volume tracer as pitched or rolled views.
In exchange we keep one renderer, headless determinism (SHA-256 goldens in Node), no new
runtime dependency and no build step. The model knows nothing about pixels.

A parallel WebGL2 spike was measured before the decision: 194 fps at 1440 × 900 on an Intel
UHD 620, but **0.5 fps under SwiftShader** (the headless Chromium path every golden and perf
tool here uses), no WebGPU adapter in headless Chromium, and the thin/leaning/bounded
geometry would be a 3–6× shader port with cross-GPU golden loss. That is the evidence, not a
preference: one renderer, deterministic goldens, no fallback duplication.

The camera is not part of the renderer. Free roam's camcorder look (`vhs.js`: bloom, chroma
bleed, grain, comb, tracking errors, the 4:3 pillarbox) is a post pass over the finished
`render()` target, run by `world.js` only in free roam. `render()` and its goldens never see
it, the tour stays byte-identical, and the pass is deterministic from its parameters
(frame, seed, wear, gain), so a still under reduced motion is reproducible pixel for pixel.

## 7. File plan

Checkpoint 1 (model): `quantum.js`, `tools/quantum-check.js`, this file.

Checkpoint 2 (integration, done): `render.js` lost its deep grammar (−85.4 KB) and gained the
plan source; `world.js` observes before every frame and owns the survey; `index.html` loads
`quantum.js` and has the survey `<details>`; `sw.js` precaches it as v22; the atlas review
forced the basis and wall-builder rewrite in §3.2; `tools/integration-check.js` (the seven
compositions) is deleted.

In v30, `quantum.js` owns the section, light fields and props; `render.js` consumes them
and exposes the resident lamp field. `world.js`, `index.html`, `styles.css` and `audio.js`
provide the free-roam framing; the v30 service worker adds the audio script. The model,
integration and furniture checks verify the same contract; the model, furniture and
boxiness audits share the independent height-aware route probe.

## 8. Acceptance matrix

The standing gates in `LOOP_MULTIPLANAR.md` §"Standing gates" still apply. This change adds
the quantum gates and marks which old ones are re-recorded.

| Gate | Applies | What it means here |
| --- | --- | --- |
| `node tools/quantum-check.js` | every commit | 78 checks for geometry, state, reachability, replay and cost; exit 1 on any failure |
| GOLD | unchanged | the tour core, papers, CV and all tour-stop stills stay pixel-identical; quantum is depth ≥ 3 only |
| GOLD-DEEP | refreshed for v30 | `v19-deep.json`: 48 images, with zero column/per-pixel differences at all 16 level poses |
| GEN | unchanged for depth ≤ 2 | depth ≤ 1 hashes and the depth-2 guard bytes stay identical; connectivity stays 100 % |
| MICRO-FLAT / MICRO-DEEP | unchanged thresholds | compare rendering cost on the flat and deep paths |
| PERF-1x / PERF-6x | unchanged | ≥ 28 fps or ≥ 95 % of BASE at 1×; ≥ 90 % fps and ≥ 85 % width at 6× |
| IDLE | unchanged and critical | 0 rAF and 0 canvas writes over 3 s; the model has no timer and `view()` runs only on input-driven frames |
| STILL1 | unchanged | first still ≤ BASE + 20 % |
| REBUILD | unchanged | chunk crossing ≤ BASE + 30 %; new seed ≤ 1.3 × BASE; bake ≤ BASE + 20 % |
| XFER | unchanged budget | v30 adds `audio.js` to the precache (49 entries); see the standing transfer gate |
| Content | unchanged | every panel, CV link and tour stop readable and reachable |
| Modes | unchanged | Still, reduced motion, Save-Data and the plain no-JS page work; 320/360/390 have no overflow, links ≥ 44 px |
| Offline | unchanged | the precached set includes `quantum.js` and `audio.js`; offline reload does not need external assets |
| Visibility | unchanged | no layout change in a region observed in two consecutive frames; no change in a frame that already showed it; a frozen region refuses measurement |

## 9. Classical vs quantum

| Thing | Owner |
| --- | --- |
| Room 0, corridors A/B/C, all papers, plaque, CV, matrix plate, footer | classical (`render.js`, frozen) |
| Depth ≤ 1 layout, lamps, variants, height fields, goldens | classical, protected |
| Depth 2 guard band (the ring's 3 × 3 bakes read it) | classical, protected |
| Depth ≥ 3 geometry, section, finishes, light fields and prop boxes | quantum plan |
| Depth ≥ 3 shading, collision and baked light | `render.js`, using the quantum plan; visible bakes are retained across off-screen changes |
| Tour route, stops, panel projection, scroll walk | classical and untouched |
| Free roam deep level | the quantum system |

## 10. Measured (17 Nov 2026, this machine)

> **VERSION 1 numbers.** These measurements describe the superseded solid-cell geometry. For the live VERSION 2 numbers use §0 (Checkpoint 3), the README's v22 section and `tools/spike/debox/FINDINGS-live.md`.

Commands, exact results:

| Command | Result |
| --- | --- |
| `node tools/quantum-check.js` | **56 passed, 0 failed**, 25.6 s |
| `node tools/quantum-integration.js` | **27 passed, 0 failed**, 33.6 s |
| `node tools/golden.js --check` | **60 poses, 152 images identical**; tour 52 poses / 104 images, deep 8 poses / 48 images; tour fast-vs-per-pixel 48/48 at 0 differing pixels, deep 15/16 at 0 and 1 at max 5 (a door-header edge tie; the 16 are the 8 deep poses × 2 still sizes at level, each comparing the column path with the per-pixel path) |
| `node tools/spike/atlas/atlas.js` + `shot.py` | 120 plans, the numbers below; `tools/spike/atlas/contact.png` and `contact-seed{0,1,2}.png` |
| Playwright, `?bench`, 1440/390/360/320 | 0 console errors; no horizontal overflow; the survey populated at every width; Still mode loads; screenshots inspected |
| `python3 tools/jank-check.py` | walks from chunk (4,3) into (4,4): reached depth 3, one long task of 72–92 ms across runs (81 ms last, none over 100), entry `focus` 53.7 ms in one browser run (43.5 ms in the integration test), idle 0 rAF / 0 canvas writes after the walk |
| Browser visual proof | 9 room interiors (3 seeds × depth 3/5/7), a door threshold, a 390×844 room, and a before/after off-frustum collapse with an identical canvas hash; all inspected |
| Offline (v21 SW, historical; the served cache is v22) | `seref-portfolio-v21` holds 48 entries (47 files + the navigation root), `quantum.js` included; with the network off a reload serves the tour and a walked deep room (region 4,4, survey populated) with 0 console errors. v20→v21 simulated with a synthetic `seref-portfolio-v20` cache and a byte-changed sw.js (the real v20 tree is unavailable): the Reload notice appeared, activation deleted the old cache, and the offline deep level rendered |
| Modes | Still + reduced motion: 24 tour stops, 0 running animations, 0 rAF / 0 canvas writes over 3 s, no free roam (`W` scrolls). Save-Data opens Still and the deep level is not reachable until Walk is chosen. No JS: the plain page with the CV link and no survey. 320/360/390: no horizontal overflow, the R sheet + survey sit above the d-pad (no overlap, 8 px gap at 320), and every visible tap target is ≥ 44 px (the survey summary was 24 px, now 44) |
| `tools/bench.py --cand … --kinds deep3,deep6` (absolute) | 1×: desktop deep3 25.8 fps / width 209, deep6 24.4 / 216; phone deep3 30.1 / 129, deep6 30.1 / 140. 6×: desktop deep3 2.6 / 125 with one auto-Still and a 1199 ms task (cold `roamTo` entry), deep6 15.2 / 125; phone deep3 17.3 / 64, deep6 24.2 / 64. First still 2.3–3.5 s, crossing 22–197 ms, idle 0/0 in every row. Candidate only, 1 repeat, power-saver 800 MHz, load ~3; not A/B |

Model numbers (56-check run):

| Check | Result |
| --- | --- |
| Edge contract | quantum.js's grammar matches render.js's own for every quantum/quantum side (9,912 free-field cells, 0 differ); 78 depth-2 seams checked by the integration tool |
| Layouts | 2286 over 3 seeds: 0 border violations outside recorded corners, 0 split components, 0 isolated openings, 156–193 of 256 cells open, 1–6 rooms, 3.9 doors/layout, every recorded corner cell on a border next to a corner |
| Plan quality | interior walls 26.2 % of the 196-cell pool (20.9–31.6 % per plan), no bare frame, interior mean run 2.73 cells, isolated interior wall cells 0.3 %, 2286/2286 plans with a real interior door (0 outside 2..13), 2232/2286 with ≥ 2 rooms |
| Vault ceilings | 1396 of 24 chunks’ open cells above 3 m (≥ 16 per chunk); every open non-door ceiling in 2.6–4.2 m; doors exactly 2.25; wall cells exactly 2.6; the peak-amplitude cell is ≥ 4.0 m; no lamp on a wall or header |
| Vault cost | at the same level pose: 151 ms still render with the 0.4 m vault vs 175 ms with 0.2 m steps vs 135 ms with a flat 2.6 m ceiling; the column path is chosen by construction (floor 0, no segments, no gradients) and 0.4 m levels keep a column's ceiling spans inside the 16-span budget |
| Atlas, before → after | open 80.1 % → 69.0 %, wall 19.9 % → 31.0 % (target 33.3 %), interior walls 23 → ~51, interior mean run 1.86 → 2.75, isolated wall cells per plan 1.77 → 1.79 (interior 0.31), zero-door plans 45/120 → 0/120, ≤ 1-room plans 27/120 → 1/120, rooms 1.9 → 3.33 |
| Math | `|H−Hᵀ| = 0`; `|VᵀV−I| = 2.2e-15`; `|U†U−I| = 4.4e-15`; trace 1.0; `p ≥ 0`; 2 s vs 0.25 s step after 60 s: TV 1.5e-4 |
| Born | χ²(5) = 5.4 over 1200 draws; an immediate re-measurement repeats 300/300 |
| Replay | 24-view script: identical log and layouts; restore reproduces 80 regions; a restored system continues identically |
| Visibility | 0 changes in regions seen in consecutive frames; `measure()` refuses frozen regions; a 0.4 s glance re-measures with 0 flips; an off-frustum collapse leaves the visible still byte-identical (integration test) |
| Zeno | one 6 s absence 45/200 flips vs thirty 0.2 s glances 3/200; the view path holds 60/60 across a 0.6 s look-away |
| Entanglement | 200/200 correlated at t = 0; both outcomes occur; measuring A moves B's conditional state 171/200; B has no displayed plan before observation; uniform after 10 min 60/60 |
| Constraint veto | a vetoed layout is never chosen (0/240); all-vetoed collapses are `forced`; deterministic under a constraint |
| Model cost | 23 regions prepared 1.2 ms; a plan 0.5–1.1 ms; a collapse 0.005–0.02 ms; a 10-minute catch-up 1.8–4.6 ms; a 25-region view 1.9–2.4 ms; a frozen window 0.03–0.08 ms |
| View stability | 20/20 successive off-frustum collapses with refresh + re-bake left the visible still byte-identical (integration tool); the browser's canvas hash was identical across a real collapse |
| Integration cost (final, vault + window-copy fix) | prewarmed entry 43.5 ms; prewarm background ~0.9 s of 6–16 ms slices; camera-chunk bake 47.9 ms; remaining 25-chunk bake 181 ms; chunk crossing 13.4 ms; new seed 107.7 ms; cold entry ~165 ms (reported) |
| Walk-in (`tools/walk-bench.py`, 3 repeats, 800 MHz, load ~4) | desktop 1×: tour-only first still 2.39 s, entry crossing 111 ms (109/111/140), depth-3 31.7 fps / 254 px, depth-6 33.0 / 262, idle 0/0; phone 1×: 2.41 s, 79 ms, 36.7 / 142, 36.3 / 143, 0/0; 6× desktop auto-Still before free roam 3/3 (first still 19.4 s), phone reaches depth 3 3/3 (crossing 269–441 ms, 27–37 fps at 64 px) |

Behaviour of the default configuration (300 seeds per row, one region):

| Absence | 0.5 s | 1 s | 2 s | 5 s | 10 s | 30 s | 60 s | 120 s | 300 s |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| chance the plan differs on return | 1 % | 1 % | 4 % | 19 % | 41 % | 48 % | 53 % | 57 % | 71 % |

The first observation of a never-seen region is uniform over the six eigenlayouts. Memory is
sticky because pure dephasing suppresses the coherences that would move population: a place
you saw tends to stay as you saw it, and the first re-collapse after a short absence is the
likeliest moment for it to differ.

## 11. Integration risks (open)

1. **Bake cost.** Denser fixture grids, tall bays and bounded geometry change the bake's
   workload. Deep chunks keep the 2 m bake margin and use prewarm plus sliced bakes; the
   integration check still requires the camera-chunk bake to stay under 100 ms.
2. **Height-aware reachability.** The repair and independent route probe check the authored
   planes and walls. The tests sample seeds and layouts rather than every possible seed.
3. **Prewarm semantics.** Prewarm collapses regions outside the frustum and the first frame
   that shows them *adopts* that plan instead of sampling again, so a walk-in entry costs no
   plan build. It is still a real measurement, just earlier than the first sighting; the
   observation log records `prearm` collapses and `adopt` events. If the player never goes
   deep, the prewarmed plans are unused but harmless.
4. **Section and lighting costs.** Tall fixtures cast less direct light onto the floor;
   darkness is intentional in dark Areas. Bounded faces can also move individual columns
   onto the volume tracer. Keep both render-path parity and moving-frame cost in view.
5. **Light at seams.** A visible chunk's bake is deferred when a neighbour collapses:
   its light stays at the old world's value until it next leaves the frustum. The visible
   buffer stays byte-identical at the moment of change; this is a deliberate approximation.

Smaller, recorded:

- **Memory cap.** Regions are capped at 4096, evicting never-observed ones first; a session
  beyond that could re-create an unmeasured region with a fresh clock.
- **Cross-engine floats.** Face positions are snapped to a 0.5 mm grid where applicable;
  same-engine determinism and serialize/restore replay are checked.
- **Forced collapses.** If a constraint vetoes every mode, the collapse is `forced`; the
  integration should keep the previous plan and retry rather than display it.

## 12. Decisions taken (boring option where ambiguous)

- **D-Q1** A region is a whole chunk, not a room cluster: the renderer and the collision
  system already work per chunk, and a chunk-level collapse keeps the contract and the bake
  invalidation local.
- **D-Q2** The basis is the six lowest box modes, not a numerical solve of the masked domain.
  The box spectrum is exact, cheap, deterministic and defensible; the classical walls become
  the plan, they do not perturb the spectrum. A masked-domain Lanczos solve is noted as the
  upgrade path if the plans ever look too regular.
- **D-Q3** A full projective measurement per observation, not a partial measurement per
  visible cell. It keeps the state pure between observations, makes Zeno exact and testable,
  and avoids order-dependent cell updates that would read as jitter.
- **D-Q4** Pure dephasing, not amplitude damping. The trace is preserved, the diagonal starts
  uniform, and the long-absence behaviour is "sticky then forgetful" rather than "decay to
  one state".
- **D-Q5** Entangled pairs are 2 × 2 chunk blocks with two layouts per side, so the joint
  state is a 4 × 4 density matrix. K² = 36 amplitudes would be more general and slower for no
  visible gain.
- **D-Q6** Corner isolation is resolved by opening one adjacent border cell (a recorded
  breach), not by sealing the corner: opening can never disconnect, sealing can.
- **D-Q7** Planck's constant is 1 and time is real milliseconds. The alternative (a discrete
  observation counter) would make "how long you were away" a meaningless input; real time is
  the anchoring of the mechanic.
- **D-Q8** The engine stays Canvas2D (§6).
- **D-Q9** `(1,1)` is out of the basis. Its only nodal set is the frame, so its plan was a
  bare room whose walls were the chunk seams (the atlas measured 24/120 plans with one room
  and 6 interior wall cells). The six modes are now (1,2), (2,1), (2,2), (1,3), (3,1), (2,3).
- **D-Q10** Walls follow the node (sign change across a cell edge) plus a local-low term, not
  a global iso-|F| band; the budget is 26–32 % of the 14 × 14 interior and is applied after
  the seam and the throat, with a top-up along the contour and a trim that never isolates a
  wall cell.
- **D-Q11** Every interior wall cluster of ≥ 4 cells gets one seeded door gap that opens into
  an open cell; doors are restricted to `lx,lz 2..13`. A gap that would be a hole in a thick
  wall is not placed (it made isolated open pockets, which the connectivity test caught).
- **D-Q12** The old deep grammar is deleted, not flagged off: `render.js` is 83.7 KB smaller,
  the deep plan has one source, and the precache is smaller than the v20 build.
- **D-Q13** Quantum chunks use a 4 m emitter grid (not the v18 3 m) and a 2 m bake margin
  (not 4 m). Both are bake-cost levers: the 3 m grid lit the same open volume with ~60 % more
  emitters, and the 2 m margin is enough for a flat room. The core, ring and guard band keep
  the v18 grid and margin (their light maps are golden). `tools/ceiling-check.js` still covers
  the ceiling-aware face path; the thin-wall/bounded *generation* is gone, and its fixture
  check was deleted with it.
- **D-Q15** The ceiling is the wavefunction: `amp` from the same |F| that carves the walls
  drives a 2.6–4.2 m vault in 0.4 m steps. Walls stay 2.6 m (their faces take the near open
  cell's ceiling), doors stay 2.25 m, lamps hang at their own ceiling. 0.4 m steps, not the
  continuous formula, keep the number of ceiling spans per column inside the column path's
  16-event budget; measured still-render cost 151 ms vs 175 ms with 0.2 m steps and 135 ms
  with a flat 2.6 m ceiling at the same level pose.
- **D-Q16** The window copy skips the large segment and gradient arrays when a chunk has
  none (the segment arrays are gated per cell by `wSegN`; the no-gradient chunks are filled
  with zeros when the window has any gradient). Generated worlds have neither, so a rebuild
  copies ~10 KB of cells instead of ~200 KB per chunk; the prewarmed entry in the test fell
  from 64.5 to 43.5 ms.
- **D-Q14** Prewarm is part of the model's observation story, not a hidden fade: chunks within
  three of the player are prearmed (collapsed off-screen) and built in 6–16 ms slices while the
  player is in the guard band; the first frame that shows one adopts that plan. The log records
  `prearm` collapses and `adopt` events, and the queue stops when it is empty or the player goes
  deep, so IDLE stays 0/0 after a walk.
- **D-Q17** The cluster, not the chunk, chooses the grammar (v31). Re-rolling per chunk made
  every 16 m a different stage inside an empty strip; a per-cluster spine, core and shared
  wing grammar make seams read as doors and corridors. The macro role is a pure function of
  `(cx, cz, seed)`, so it is kept out of `layoutHash` and both files compute the same portal.
- **D-Q18** Light by room circuit, not by an even emitter grid at one strength: on, dim and
  dead rooms give pools and dark runs; the bake masks bounce at thin walls only in quantum
  chunks, so the core, ring and guard light maps stay golden.
