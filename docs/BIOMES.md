# Level 0: procedural biomes and time

The section on what runs now describes the generated building beyond the collar as it is; the phases after it are design notes.

At first, the player should think the building is impossibly large. Only later should they wonder whether they have been here before, on another floor or at another time.

A **biome** is a family of places that share building rules, light, sound and history. It is not a photograph pasted onto a wall, a room repeated at random, or a separate level. Classic yellow Level 0 remains the common case. Long stretches where nothing strange happens give the exceptions weight.

## What runs now

**Switched off.** Every weight in `level0/world/06-looks.js` is 0, so the whole generated building is classic yellow. A look that only changes the finishes reads as the same building repainted. Give one its weight back once it has its own light and its own rooms. What follows describes how the system behaves when a look has weight.

Biomes live in the generated building beyond the collar, drawn by the WebGL2 renderer (`level0/world/06-looks.js`). The CV rooms and the collar stay classic.

- **A wing, not a room.** Each region grows one connected wing of three or four districts, through real openings, and gives it one look on every storey. The look comes from a lottery over the eleven families (weights in `06-looks.js`; approach halls are never drawn directly). Beyond the home region the wing is trimmed to about a fifth of the region's plan area; in the home region it is anchored just past the ring that touches the collar, which stays ordinary. The great structure and the bare CV echo stay yellow.
- **Edges.** A wing running in from the next region may start on a red runner, and a wing may end in an approach hall. One dial drifts along the wing: its passage widens by half a metre per bay, or narrows when approached from the far end, while the shared opening stays put. Columns may override their finish, so a look can fade towards classic at a slow edge: carpet first, walls later, yellow surviving in corners.
- **What a look changes.** Each family brings its finishes, ceiling, fixture kind, lamp power, tint and sound from `BIOMES` in `shared/arch.js`, and biases the district: ceiling tile size, cells between lamps, its favourite join at the edge, passage width, a ceiling-height band and square or plus-shaped supports.
- **Share.** `node tools/level0/world-looks.js` holds classic yellow to 100 % while every look is off, and to 75–85 % of walking time and of rooms over its seeds once one has weight; `--out DIR --stills` saves a still of each look.

Finishes and character, by family:

- **Cleared office.** Ivory cloth and plum half-metre ribbed carpet tiles. Rows of openings at its edges.
- **Offset bays.** Peach screens above muted teal diamond weave, plus-shaped supports, doglegs at its edges and higher ceilings.
- **Approach hall.** Cream and grey-green throughout, at the end of a wing, entered through a projecting throat under a high ceiling.
- **Red runner.** Warm light over dark-veined red carpet, black panels, 22 cm white skirting and a smooth plaster ceiling. Narrow lanes, low ceilings and muffled footsteps.
- **Blue passage.** A pale diamond weave between navy panels with metal mullions. Cooler light, plaster ceilings and narrow passages.
- **White box.** Sparse broad floors under hall-height ceilings, white paint over dark planks and bright neutral light. Footsteps carry.
- **Service.** Narrow lanes with a 1.2 m band of cream tile under taupe paint, pale half-metre floor tiles, low ceilings and a hard footfall.
- **School after hours.** Plus-shaped piers and cold, often dim troffers under a dark soffit. Brick runs from the 20 cm skirting to 1.9 m above the floor, with pale render above it. Footsteps ring on saw-cut concrete.
- **Green concourse.** Green floor stripes on broad floors under hall-height ceilings. Narrow strip lights pick out joists and pipes in a dark roof texture.
- **Pool.** Pale blue mosaic rises to 1.1 m beneath white paint, over a mosaic floor under a low open roof. The room carries a longer echo.
- **Pink galleries.** Near-neutral light on rose paint and pale chipped terrazzo, hall-height ceilings and plus-shaped supports.

Glossy floors (mosaic, terrazzo, dark planks, service tiles) reflect the room in one mirrored pass; the reflection strengthens at grazing angles and fades out by 14 m.

**Controls.** Under HUD → Settings, **Rooms change** is on by default: now and then a walked room beyond the collar changes out of sight. Turning it off stops further changes.

**Checkpoint.** A local IndexedDB record keeps the seed, the position and the list of room changes. The page still opens at the CV; entering Roam resumes the walk. A record that cannot be read starts afresh at the collar. Storage failure leaves ordinary play available.

## Where the photos go

- Drop personal photos and footage directly in `vibe/` at the repository root. Optional subfolders can group related places. No naming scheme required.
- `vibe/reddit/` links to `~/Downloads/Level0-LiminalSpace-References`, a separate local collection from [r/LiminalSpace](https://www.reddit.com/r/LiminalSpace/). Keep public references with their original post links and credit. A public post is not permission to redistribute its media.
- Both collections are private working references. `/vibe/` is ignored by Git. Keep originals, location metadata and identifying details out of commits, site assets, caches and runtime requests. Ship only reviewed rules and original materials. No browser scan or upload of this folder.
- Publish from tracked files only. A static server pointed at the working tree can serve ignored files and follow the `reddit` link. For a public preview, serve a clean export without `vibe/`, not the working directory.

A useful reference need not look like the Backrooms. A waiting room, a passage under a road or an interior that feels outdoors can all contribute. Group images by *what feels wrong*, not just by what the building is called.

## What to take from the footage

Times below are playback positions, not triggers to reproduce in the game.

- [Kane Pixels, Found Footage #2 · 6:13–6:49](https://www.youtube.com/watch?v=sA5PxGHqpTo&t=373s). A dark incline at 6:13, a horizontal opening at 6:28, part of another floor at 6:37, the large atrium at 6:40. Looking up around 6:43 changes the apparent scale again. Design the approach, the first partial view and the turn as carefully as the hall. Let a player who stops or doubles back see a plausible building at every point.
- [The Complex: Expedition · 12:15–13:46](https://www.youtube.com/watch?v=W201XMSNwUQ&t=735s). A narrow yellow hall, green carpet, pink partitions and glossy walks overlap. One old finish survives into the next space. Let materials, proportions and sound cross boundaries at different places rather than all changing at the doorway.
- [Kane Pixels, Informational Video · 2:57–2:58](https://www.youtube.com/watch?v=ZIFhglHn3W0&t=177s). The surroundings remain recognizable as the other researchers disappear. [Damage Control · 7:18](https://www.youtube.com/watch?v=j6klSI8GlXI&t=438s) describes an apparent instantaneous displacement of two months. These are different cues: what a person can notice now and what a later event suggests happened. Keep some evidence stable through a change.

### The eight-minute film: a return from the other side

[Linked Reddit post](https://www.reddit.com/r/accelerate/comments/1yk6ad1/a_glimpse_into_the_strongest_frontier_ai_model_to/) · [video](https://v.redd.it/5xuagkvnee7i1/CMAF_360.mp4) · [audio](https://v.redd.it/5xuagkvnee7i1/CMAF_AUDIO_128.mp4) · [attributed upload](https://x.com/synthwavedd/status/2132192899106251240).

- **0:02:** the tape reads **5:47 PM, March 9, 1994**. This dates the opening, not the return.
- **1:06–1:09:** at the electrical meter, the voice says everything is off but it is still turning. At **1:32** an orange cable enters the wall. A similar cable appears at **3:32** below the large stairs.
- **4:42–4:57:** a figure above the stairs, a call of “Hey!” around **4:46**, then an empty doorway. The figure is present at **4:56.000** and absent by **4:56.167** while the doorway stays in view.
- **6:12:** a vast floor under a low ceiling. At **7:02–7:12**, a cut in the floor reveals the blue office, cable and box below. Recognizing the earlier space matters more than the hole itself.
- **7:46–7:58:** a light and a person in the familiar corridor. The meter dialogue repeats at **7:52–7:55**, about **406 seconds** after the first instance. The timing is supported by matching audio, not an official caption track. The equipment is then seen against yellow walls.

A possible reading is that the camera sees an earlier encounter from another angle. Neither the figure's identity nor a literal time loop is confirmed. Borrow the delayed recognition, not the scene, props, dialogue or exact interval. The game's geometry must never visibly regenerate.

## Phase 1 — Foundations

**Turn a collection into ranges.** For each family, write down a few invariants, what can vary, what cannot occur together and how an ordinary room leads into it. Distinguish measured features from estimates and ideas. For a still photograph, acoustics and changes over time are hypotheses until supported by footage or recordings.

- **Proportions:** ceiling relative to a person, width versus depth, column rhythm, slope, open area, visibility past a partition, and connections above or below.
- **Surface and light:** floor and ceiling scale, material response, wear, colour, fixture spacing, outages, spill, shadow and where the eye first finds a brighter patch.
- **Sound:** perceived room size, hum, footfall decay, muffling through slabs and what carries through an opening.
- **Unease:** name the relationship that creates it. For example, a floor broad enough for a crowd but a ceiling that keeps getting closer. Ask which change would ruin that feeling.

**Example only: a carpeted basement.** These are possible exploration ranges, not independent dice rolls, shipping targets or permission to break clearance.

| Feature | Illustrative range |
| --- | ---: |
| Ceiling | 1.9–3.8 m |
| Width | 8–120 m |
| Length | 12–250 m |
| Column spacing | 2–14 m |
| Storeys | 1–5+ |
| Dead lights | 5–95% |

A very low bay needs a valid passage and adequate headroom. A wider hall might retain sparse supports, or split into compressed aisles. A tall bay must agree with the floor and structure above it. Reject incompatible combinations rather than clipping through a slab.

**Give the territory a shape.** Start from the seed, physical coordinates and building identity. A family can occupy an irregular pocket in one wing, wrap another family, fork, thin out, span buildings or extend vertically. An upper storey may inherit only part of the footprint. A territory is not a rectangle of identical chunks. Separate persistent identity from the layout selected on a visit.

**Hook:** `level0/world/02-regions.js` lays out regions and their districts; `10-district.js` gives each district its typology, crowding and datum; `06-looks.js` assigns the wing. Use an independent seeded choice for the family (every hash names its layer). Do not advance an existing random stream just to test eligibility.

## Phase 2 — Procedural architecture

Generate the route as well as the destination. Vary the outline, branches, nested pockets, column obstructions, direction of descent, number of floors and where a view across floors opens. One family should yield both quiet and difficult-to-read layouts. A blocked approach needs a supported alternative; a view of a gallery is not proof that it can be reached.

- **Slow overlap:** a carpet changes first, the ceiling grid persists, the hum shifts and a far partition hints at another family. The old floor may survive around the next corner. Adjacent regions must agree on the same physical joint.
- **Abrupt contrast:** a low turn opens into a large volume, a stair crosses a building boundary or a slot reveals a different era above. Let the sightline change suddenly, not the map. No level selector, teleport, fade or hidden load.
- **Vertical continuity:** agree on openings, supporting columns, slab thickness, tops and undersides before placing partitions. Keep the return route real. Do not choose the two ends of a connector independently.

**Hooks:** `level0/world/12-layout.js` carves the floor, `13-section.js` moves floors and ceilings, `30-structures.js` and `40-joins.js` supply structures and the joins between spaces, and `70-seam.js` owns the collar and its ways out. Districts agree on shared edges whichever is asked first. If the complete feature cannot fit, the district re-rolls rather than keeping a broken fragment. Paths beginning `world/`, `gl/`, `app/`, `render/` or `feel/` here are under `level0/`.

## Phase 3 — Environmental identity

All eleven families have original finishes in `render/08-textures.js`, selected by `BIOMES` in `shared/arch.js`. Keep other spaces in ordinary yellow materials until a new finish has a reason to be there, such as a resurfaced wing where the old carpet survives on the stairs. Next, vary fixture circuits, reflected light and failed housings coherently. Avoid uniform darkening, sudden palette swaps and a separate audio loop for every chunk.

Use `world/06-looks.js` and `BIOMES` for finishes, `world/17-lights.js` for circuits, `world/55-bake.js` and `gl/01-scene.js` for light and occlusion. Build on `app/09-roam.js` and `feel/audio.js` for hum, footsteps and reverb. A shaft should carry distant sound; a solid slab should muffle it. Test in clean and VHS views, with sound off as well as on. A transition should still read without an effect or interface cue.

## Phase 4 — Time and architectural history

First separate **time spent discovering a place** from **time the place seems to have experienced**. A slow reveal works on a first visit. Displacement needs something the player remembers.

- Keep a stable regional identity and a short, reproducible history of work done there. For example: construction, occupation, partial renovation, abandonment. A completed partition, replaced circuit and worn carpet should tell the same story. Age is not independent random damage on every surface.
- Let neighbouring wings belong to different eras while sharing a bearing wall or bay rhythm. A short absence might appear to span years. An earlier-looking return is an explicit exceptional state, not accidental history loss after cache eviction.
- Preserve enough landmarks for déjà vu. Approach a previously visited floor from a higher opening; reveal a once-inaccessible route, a familiar outline in different light or an earlier state of one wing. Avoid changing every clue at once.
- **Rooms change stays rare.** On by default, about one change per four to six minutes of walking, and one setting turns it off. Do not silently opt players into temporal encounters. Never change visible or nearby spaces, including views through vertical openings. Defer connected changes until all affected parts are safe. Keep exits, floor support and routes back valid.

**Hooks:** `world/58-changes.js` holds the small changes (a gap closes, a wall shifts, the room just left goes dark) and their proofs; `app/01-collar.js` saves them with the walk; `app/12-settings.js` holds the setting. Keep a common history across affected rooms, add new kinds of change as more entries in that list, and persist the chosen state rather than rolling it again on reload.

## Phase 5 — Temporal encounters

Start with sound. Keep only a short local record of actual game movement: positions, storey, foot contacts and relative time. No microphone, camera, uploads or unbounded path log. Replay an occasional footfall through the correct opening, with distance and occlusion. Do not confuse the existing extra step in `app/09-roam.js` with a recording of the player's route.

Later, a distant silhouette could trace a real earlier crossing, or a player could recognize a trail from another elevation. Render sightings in the world with proper depth and obstruction. Skip an event if the path is no longer supported or would cross a wall. Do not reuse the Sleeper as a second player or alter his motion.

A **past self** can replay what happened. An apparent **future self** needs a pair of compatible events: a sound above, then a chance to discover the matching landing. Resolve the pair only if the player takes that route; otherwise let it remain unexplained. Never predict a specific input, force a route or present an invented trajectory as a recording. Keep encounters rare, with long ordinary stretches and no mandatory enemy.

## Phase 6 — Validation

Test each phase before widening its reach. Use the same seed and route before and after, then fresh seeds and unprompted walks. Keep both successful and failed examples.

- **Continuity and movement:** walk both directions through every kind of boundary, from above and below, including narrow turns, stairs and return routes. Verify actual collision, headroom and floor support after repair. Check `tools/level0/world-walk.js`, `world-solid.js`, `world-seams.js`, `seam-check.js` and `ceiling-check.js`.
- **Time and replay:** compare first sight, lingering, short glances, a long absence, Rooms change on/off, cross-floor views and reload. Identical seed, settings and changes should reproduce the same building regardless of generation order. Run `world-determinism.js` and `world-changes.js`. Explicitly version any change to how a checkpoint is read.
- **Visual review:** use `world-sheet.js` plans, sections and eye views, `world-looks.js --out DIR --stills`, and `world-eye.js`, `world-reveal.js` and `world-views.js` for what a walker sees. Record actual walks, not just stills. Look for tile seams, repeated templates, unsupported edges, disappearing cues and a reveal visible too early. Compare the tour goldens and `gl-shots.js`; never replace a failing baseline without explaining the intended visual difference.
- **Protected areas:** leave the CV tour, depth 0–2 guard area, hand-drawn work, classic material rules outside selected families, Sleeper model, gait and contacts alone. Verify unselected regions match; run `people-check.js` and `sleeper-runtime-check.js` for encounter or terrain changes.
- **Desktop and phone:** bound active state, history, event count, light work and memory; sample only relevant nearby territory. No world-sized scan, per-frame photo processing or continuous rebake. Compare cold entry, steady walking, turns, stacked views and revisits against the same baseline using `tools/page/bench.py`, `walk-bench.py` and `jank-check.py`. Check real touch controls, frame-time spikes and idle cost, not just average FPS. Verify that no private reference is requested.

## Original brief for the first playable experiment

Choose one small group of photos and agree on the single relationship worth testing. A candidate: **a low approach that hides an unexpectedly wide carpeted floor**. Use a few eligible open-field districts beyond the collar in one selected family. Keep the existing seam, ceiling, connector, lights, movement and time systems. Change only the spacing, overlap and length of interior partitions and where the last turn exposes the bay. Vary those relationships across seeds; do not stamp one room.

Walk it both ways with Rooms change off. Can a player recognize the family in unfamiliar layouts without seeing a boundary, and does the last step change their estimate of the room's size? If not, improve the approach before adding new finishes or time effects. If it works, try an overlapping neighbouring wing, then a supported view from above. Leave history and encounters for their own phases.

Related notes: [project map](../MAP.md), [engineering](ENGINEERING.md), [project preferences](TASTE.md).
