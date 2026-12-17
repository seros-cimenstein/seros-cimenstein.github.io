# Level 0: procedural biomes and time

**Generator 11 · 18 December 2026.** Earlier roam checkpoints are incompatible. The runtime rules below distinguish implemented features from the design notes that follow.

At first, the player should think the building is impossibly large. Only later should they wonder whether they have been here before, on another floor or at another time.

A **biome** is a family of places that share building rules, light, sound and history. It is not a photograph pasted onto a wall, a room repeated at random, or a separate level. Classic yellow Level 0 remains the common case. Long stretches where nothing strange happens give the exceptions weight.

## What runs now

A building's seed determines a central lobe and two narrowing branches. Neighbouring sites compete for ground coordinates before the upper or lower storey thins the footprint. About one deep chunk in five belongs to a territory. Depth 0–2 stays classic. Each perimeter seam is decided separately. Where more than half the shared boundary is wall, a hard edge changes finish at the opening and brings the territory room to full membership. Open floor and the protected tour border keep the slow transition. Slow edges start with 4 m blocks of flooring, then change whole rooms of wall finish, then ceiling, lighting and layout. The facing room supplies the finish on each side of a shared wall, with the biome finish wrapping around its exposed end. Lamp colour and haze blend over a metre between deep rooms.

Finishes persist across room layouts. Only open-floor wings in a territory's core can build the special plans below. Bearing structure, ramps and existing connector footprints take priority. Rejected attempts keep the territory finishes and light bias but use ordinary geometry with the original seed and body guard.

Generator ranges, not measurements of the source photographs:

- **Cleared office.** A blind lane between unequal runs turns back into a wider bay. Ivory cloth and plum half-metre ribbed carpet tiles. The inner partition screens the broad floor until the last step; sometimes a side opening offers a second route.
- **Offset bays.** Two to four peach screens drift or fold above muted teal diamond weave, with no common straight aperture. Both families use a 2.25–3 m lane roll plus up to 1.25 m at the fringe, before wall thickness or additional aperture variation.
- **Approach hall.** About a third of cleared-office or offset-bay sites adjoining a multi-storey atrium or mezzanine become cream and grey-green throughout. Where a supported two-way flight has a view back to its foot, two bends can lead through an existing opening at least two cells wide. The ordinary 2.6 m ceiling ends before the climb. Neither the stamp nor its upper floor is moved.

The other eight families use existing wing layouts rather than fitted plans. The two runners have round downlights at 55% of the usual lamp power. White boxes and service passages keep acoustic tiles and fluorescent troffers.

- **Red runner.** Warm light over dark-veined red carpet, black panels, 22 cm white skirting and a smooth plaster ceiling. Paired passages and muffled footsteps.
- **Blue passage.** A pale diamond weave between navy panels with metal mullions. Cooler light, plaster ceilings and paired passages.
- **White box.** Sparse open floors, white paint over dark planks and bright neutral light. Footsteps carry.
- **Service.** Twin lanes with a 1.2 m band of cream tile under taupe paint, pale half-metre floor tiles and a hard footfall.
- **School after hours.** Rows of piers and cold, often dim troffers under a dark soffit. Brick runs from the 20 cm skirting to 1.9 m above the floor, with pale render above it. Footsteps ring on saw-cut concrete.
- **Green concourse.** Green floor stripes follow the wing, not the room. Steel panels divide an open floor. Narrow strip lights pick out joists and pipes in a dark roof texture. Changes of level use the ordinary stairs.
- **Pool.** Pale blue mosaic rises to 1.1 m beneath white paint. Where the open floor can take a basin, steps descend to a tiled bottom 52.5 or 70 cm below the deck. Still water lies 30 cm below deck across the bottom and lower steps. A refracted view of the submerged piers, treads and bed darkens with distance through the water. Wading slows the body to 70% speed and eases the standing eye down 42 cm in a quarter second. Footsteps splash and the room carries a longer echo.
- **Pink galleries.** Near-neutral light falls on rose paint and pale chipped terrazzo around an existing multi-storey atrium or mezzanine. A site without such an opening draws another family. Both new looks have strips under exposed roof runs.

Across all families, an atrium or mezzanine takes its walls and ceiling from the storey nearest ground. In a full member, the floor finish covers the connector including its stairs and landings. The same finish runs up a sunken room's steps to the last tread. Each riser takes the lower tread's finish, even when the deck above it is classic.

Water, mosaic, terrazzo, dark planks and service tiles reflect the room with one upward ray. Reflections strengthen at grazing angles and fade between 10 and 14 m. Water reflects at its surface, not on the sloping stair pitch. The body and its collision checks still use the solid treads below.

Run `node tools/level0/map-sheet.js --biomes --seed 20261109 --out DIR` for the territory map, counts, nearest full-member centres, paths and misses. `prepare` reports the territory; `layout` after measurement reports whether a special plan was wanted and whether it was built.

`biome-check.js` checks that territories cover 12–28% of deep chunks per seed. Across the twelve seeds, 12–30% of perimeter seams must be hard. Approach halls occupy 12–28% of chunks on sites rolled as cleared offices or offset bays, including those converted to halls.

**Controls.** Under HUD → Settings, Plain rooms is on by default: a region already measured keeps the plan it first showed. Turning it off brings back the full observation model, in which unseen regions may change.

**Checkpoint.** A single local IndexedDB record keeps the last supported pose and world state for the same seed and settings. The page still opens at the CV; entering Roam resumes the walk. Changing the seed or settings can invalidate the record. Storage failure leaves ordinary play available.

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

**Hook:** `shared/arch.js` already has `physCx`, `clusterOf` and `macroOf`; `level0/deep/12-state.js` assigns a region's cluster, role and grammar. Use an independent seeded choice for the family, with a smooth local field like `densityOf` in `05-skeleton.js`. Keep building identity stable across the six layouts. Do not advance an existing random stream just to test eligibility.

## Phase 2 — Procedural architecture

Generate the route as well as the destination. Vary the outline, branches, nested pockets, column obstructions, direction of descent, number of floors and where a view across floors opens. One family should yield both quiet and difficult-to-read layouts. A blocked approach needs a supported alternative; a view of a gallery is not proof that it can be reached.

- **Slow overlap:** a carpet changes first, the ceiling grid persists, the hum shifts and a far partition hints at another family. The old floor may survive around the next corner. Adjacent regions must agree on the same physical joint.
- **Abrupt contrast:** a low turn opens into a large volume, a stair crosses a building boundary or a slot reveals a different era above. Let the sightline change suddenly, not the map. No level selector, teleport, fade or hidden load.
- **Vertical continuity:** agree on openings, supporting columns, slab thickness, tops and undersides before placing partitions. Keep the return route real. Do not choose the two ends of a connector independently.

**Hooks:** `deep/01-contract.js` chooses a grammar; `05-skeleton.js` builds the interior; `06-relief.js` and `shared/arch.js` supply the shared vertical structure. Keep `deepEdgeOpenings`, the west/north seam owners and the depth-2 neighbour contract. Use `04-walls.js` placement guards and atomic batches, leave spine lanes and connector footprints clear, and respect its face budget. Check what remains after `08-reach.js` repairs and `11-layout.js` finalization. If the complete feature cannot fit, keep an ordinary floor rather than a broken fragment. Paths beginning `deep/`, `app/`, `render/` or `feel/` here are under `level0/`.

## Phase 3 — Environmental identity

All eleven families have original finishes in `render/08-textures.js`, selected by `BIOMES` in `shared/arch.js`. Keep other spaces in ordinary yellow materials until a new finish has a reason to be there, such as a resurfaced wing where the old carpet survives on the stairs. Next, vary fixture circuits, reflected light and failed housings coherently. Avoid uniform darkening, sudden palette swaps and a separate audio loop for every chunk.

Use `deep/02-finishes.js`, `07-faces-lights.js` and `render/07-lighting.js` for finishes, circuits and occlusion. Build on `app/09-roam.js` and `feel/audio.js` for hum, footsteps and reverb. A shaft should carry distant sound; a solid slab should muffle it. Test in clean and VHS views, with sound off as well as on. A transition should still read without an effect or interface cue.

## Phase 4 — Time and architectural history

First separate **time spent discovering a place** from **time the place seems to have experienced**. A slow reveal works on a first visit. Displacement needs something the player remembers.

- Keep a stable regional identity and a short, reproducible history of work done there. For example: construction, occupation, partial renovation, abandonment. A completed partition, replaced circuit and worn carpet should tell the same story. Age is not independent random damage on every surface.
- Let neighbouring wings belong to different eras while sharing a bearing wall or bay rhythm. A short absence might appear to span years. An earlier-looking return is an explicit exceptional state, not accidental history loss after cache eviction.
- Preserve enough landmarks for déjà vu. Approach a previously visited floor from a higher opening; reveal a once-inaccessible route, a familiar outline in different light or an earlier state of one wing. Avoid changing every clue at once.
- **Plain rooms stays on by default.** Already measured plans stay put. Do not silently opt players into structural changes or temporal encounters. With changes enabled, use existing observation rules rather than a wall-clock timer. Freeze visible and nearby spaces, including views through vertical openings. Defer connected changes until all affected parts are safe. Keep exits, floor support and routes back valid.

**Hooks:** `app/01-deep.js` and `app/12-settings.js` feed `Q.keep`; `deep/13-system.js` handles observation, thaw, eviction and restoration. Current recall can advance after at least 2.5 seconds thawed, up to four losses. That is a safety mechanism, not an instruction to age a building every 2.5 seconds. Keep a common history across affected rooms, use the existing shifted-plan and shifted-light options for small changes, and persist the chosen state rather than rolling it again on reload.

## Phase 5 — Temporal encounters

Start with sound. Keep only a short local record of actual game movement: positions, storey, foot contacts and relative time. No microphone, camera, uploads or unbounded path log. Replay an occasional footfall through the correct opening, with distance and occlusion. Do not confuse the existing extra step in `app/09-roam.js` with a recording of the player's route.

Later, a distant silhouette could trace a real earlier crossing, or a player could recognize a trail from another elevation. Render sightings in the world with proper depth and obstruction. Skip an event if the path is no longer supported or would cross a wall. Do not reuse the Sleeper as a second player or alter his motion.

A **past self** can replay what happened. An apparent **future self** needs a pair of compatible events: a sound above, then a chance to discover the matching landing. Resolve the pair only if the player takes that route; otherwise let it remain unexplained. Never predict a specific input, force a route or present an invented trajectory as a recording. Keep encounters rare, with long ordinary stretches and no mandatory enemy.

## Phase 6 — Validation

Test each phase before widening its reach. Use the same seed and route before and after, then fresh seeds and unprompted walks. Keep both successful and failed examples.

- **Continuity and movement:** walk both directions through every kind of boundary, from above and below, including narrow turns, stairs and return routes. Verify actual collision, headroom and floor support after repair. Check `tools/level0/map-check.js`, `reachability.js`, `walk-check.js`, `storey-check.js` and `ceiling-check.js`.
- **Time and replay:** compare first sight, lingering, short glances, a long absence, Plain rooms on/off, cross-floor views, eviction and reload. Identical seed, settings, inputs and observation times should reproduce the same result regardless of generation order. Run `quantum-check.js`, `quantum-integration.js` and `quantum-eviction.js`. Explicitly version any change to how a checkpoint is read.
- **Visual review:** use `map-sheet.js`, including `--corner`, `--upper-return` and same-view returns. Record actual walks, not just stills. Look for accidental 16 m seams, repeated templates, unsupported edges, disappearing cues and a reveal visible too early. Apply the [engineering review rubric](ENGINEERING.md#the-surrounding-maze) on fresh sheets. Compare tour and deep goldens; never replace a failing baseline without explaining the intended visual difference.
- **Protected areas:** leave the CV tour, depth 0–2 guard area, hand-drawn work, classic material rules outside selected families, Sleeper model, gait and contacts alone. Verify unselected regions match; run `people-check.js` and `sleeper-runtime-check.js` for encounter or terrain changes.
- **Desktop and phone:** bound active state, history, event count, light work and memory; sample only relevant nearby territory. No world-sized scan, per-frame photo processing or continuous rebake. Compare cold entry, steady walking, turns, stacked views and revisits against the same baseline using `tools/page/bench.py`, `walk-bench.py` and `jank-check.py`. Check real touch controls, frame-time spikes and idle cost, not just average FPS. Verify that no private reference is requested.

## Original brief for the first playable experiment

Choose one small group of photos and agree on the single relationship worth testing. A candidate: **a low approach that hides an unexpectedly wide carpeted floor**. Use a few eligible open-floor wings at depth 3 or greater in one selected building family. Keep the existing seam, ceiling, connector, lights, movement and time systems. Change only the spacing, overlap and length of interior partitions and where the last turn exposes the bay. Vary those relationships across seeds; do not stamp one room.

Walk it both ways with Plain rooms on. Can a player recognize the family in unfamiliar layouts without seeing a boundary, and does the last step change their estimate of the room's size? If not, improve the approach before adding new finishes or time effects. If it works, try an overlapping neighbouring wing, then a supported view from above. Leave history and encounters for their own phases.

Related notes: [project map](../MAP.md), [engineering](ENGINEERING.md), [project preferences](TASTE.md).
