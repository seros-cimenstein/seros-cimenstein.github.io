# People in Level 0: the Sleeper

**Status:** the Sleeper is modelled (`shared/figure.js`), drawn by the renderer (`level0/render/11-figures.js`), walks on a simulated body (`shared/ragdoll.js`) and wanders the maze in free roam (`level0/app/16-people.js`, section 4). With `?bench`, `__l0.people({on, summon, at, manual, tick, dt, clear})` drives him for the test tools. Cost is still far over the 2 ms target (headless Chromium, 480 × 270, one run: about +27 ms at 2.4 m and +102 ms at 0.9 m); speed is the open phase.

## The brief

1. A strange resident for the maze: **the Sleeper**, our own design (see below).
2. His walk and run are **procedural and random**: no two steps the same.
3. He has a **temperature**, high enough that he walks like a drunk man.

## Research

### The Sleeper

The Sleeper lives in the Level 0 maze. His silhouette, coat and stagger take their cue from Pushistov in *Atomic Heart*.

- **What he is:** a faceless figure about 1.74 m tall, in worn cream plush fur about 2.3 cm deep, clumped and scruffy at the outline, like someone who has been sleeping rough in these halls. The fur darkens to a dingy yellow-grey where carpet damp has soaked up from his feet.
- **Body:** a soft S-curve back (rounded upper back, the lumbar easing in, one round seat blending into the thighs), thick legs right down to the ankle, heavy arms hanging a little forward into round mitts. Şeref's note on an earlier shape, "ass and back of him is weird also legs of his are skinny", set these three.
- **Head:** bowed and faceless, as if he dozed off standing and never woke. No apple, no bald patch and no matted patch on the shoulder.
- **Where it fits here:** a lost, harmless thing in the yellow rooms. That fits the Kane Pixels mood the taste file asks for: things that are "wrong" but still look real, and quiet that keeps you listening.
- **How he is built:** one 21-joint simulated body walks him. Round cones form the body under its fur shell, rendered and occluded with the rest of the room.

### Pushistov feel: movement and acceptance criteria

- Keep the look: worn cream fur, a scruffy clumped outline, a bowed head, damp up to the shins, no apple and no shoulder patch. The renderer peels up to six fur shells where his limbs overlap on screen, so no see-through gaps show between them. At ten metres the weight shift and catch-step should identify him.
- No animation clips. Every action — idle, turn, shuffle, amble, lurch, run, stumble, catch, pause — grows out of his actual pose, momentum, balance and contacts. Vary choices per action, not per frame; steady moments should stay steady.
- **Random choices, believable weight:** use the seed to vary hesitation, effort and step placement within the body's limits. Don't shake joints for variety. If his weight carries him past his support, let him take a catch-step instead of snapping him upright.
- **Acceptance:** same seed and inputs reproduce the walk; across seeds, step placement, catches and body path visibly differ, not just their timing. Watch from the side and behind for sliding contacts, clipping or pose snaps; then judge the whole stagger around a corner in roam. Reject any replay with backward-bending joints, stretched limbs, a planted foot skating under load, or a sudden change of speed without a push or impact.

## Rules that shape the build

- **No flat cut-outs in the 3D world** (TASTE.md). So no sprites or billboards. He is a **solid body that the renderer draws itself**, lit by the same lamp field as the walls and carpet, with a contact shadow on the carpet.
- No new libraries. Everything is plain JS inside the existing raycaster, with no allocation per frame (ENGINEERING.md rules).
- Seeded randomness (xorshift, like `shared/gait.js`). Checks can replay any walk, while in play every walk is different.

## How it works

```mermaid
flowchart LR
  you(("You<br/>roam Level 0<br/>turn a corner"))
  brain(("Wander<br/>picks a path<br/>through rooms"))
  you -->|"comes near"| brain
  walk(("Walker<br/>steps and sway<br/>temperature"))
  brain -->|"where to go"| walk
  body(("Body<br/>bones and shapes<br/>fur"))
  walk -->|"pose each frame"| body
  draw(("Renderer<br/>traces the body<br/>lights it"))
  body -->|"shapes to draw"| draw
  draw -.->|"lit figure"| you
```

### 1. Body (`shared/figure.js`)

- **Skeleton:** 21 joints: pelvis, waist, chest, neck, head and paired shoulders, elbows, wrists, hands, hips, knees, ankles and feet.
- **Flesh:** each bone gets a rounded shape: a capsule, or a squashed sphere for the head, chest, pelvis and feet. The shapes are blended with a smooth union so the joints don't look like stacked balls.
- **Materials:** each shape has a material id; the Sleeper's are fur and head fur.
- **Built from a recipe:** each person is a small table of lengths, radii and materials, so another person later costs one table.
- **The Sleeper's fur:** a soft shell on the outside of the body, plus fine noise, so the edge looks fuzzy and not smooth. Light that grazes the edge makes it glow a little.

### 2. Drawing (`level0/render/11-figures.js`)

- **Registry:** a figure list: `figureSet(id, body)`, `figureClear(id)`, and `figureSeen(id)` (pixels of that body drawn since the last call, -1 when no frame was drawn).
- **Depth:** both render paths write a per-pixel depth (one `Float32Array` on the target) so a figure can hide behind a pillar.
  - `renderColumns` already knows the wall `t` per column, and the floor/ceiling `t` is closed form.
  - `renderPixels` has `t` per pixel.
- **Per-pixel tracing, only where needed:**
  1. Each frame, project the figure's bounding cylinder to a screen rectangle.
  2. Only pixels inside it cast a ray against the body: first a cheap cylinder test, then sphere-tracing steps, stopping at that pixel's world depth.
- **Shading:** the surface normal comes from the shape gradient. Light comes from the same lamp field that lights the carpet and walls at that spot, plus a little shape-based darkening in creases and armpits. The VHS and still-mode passes then treat it like the rest of the frame.
- **Shadow:** a soft dark patch under the feet and the body, added in carpet shading. It moves with the feet.
- **Cost target:** at most 2 ms extra per frame with one figure filling a third of the screen, measured with `?bench`.

### 3. Walking (`shared/ragdoll.js`)

`Ragdoll.create(recipe, seed)`, `Ragdoll.walk(r, x, z, floorY, heading, T)` and then `Ragdoll.step(r, dt, world, {speed, goal})` each frame. There is no pose playback: the 21 joints are Verlet particles at 120 Hz under gravity, held by bone lengths, a solid barrel trunk, anatomical joint ranges and full-volume plush and fur capsules, and a balance controller keeps him up. It outputs a full pose: a body-local position and rotation for each of the 21 joints, which `Figure.place(..., pose)` turns into the posed cones. The same seed replays the same walk.

- **Balance:** the legs' push on the floor holds his centre of mass up and tips it like an inverted pendulum about the centre of pressure under his feet. Each step lands where the capture point will be at touchdown, less the step's share of the walking speed (Pratt et al. 2006, Hof 2008). Placed there, an error is gone a step later. That is why the drunk walk zig-zags and catches itself instead of just shaking.
- **Muscles:** each joint is pulled toward a target set from its parent, with limited strength, and pushes the parent back as hard. So the trunk lags and overshoots, the arms swing and the head lolls by themselves, and the capsules keep the legs out of each other.
- **Drink:** his temperature (`T`, 0.85 by default) slows and blurs the feedback: he senses his own state late, his feet land off their mark and his trunk is weaker. His trunk leans and rolls with it.
- **Steps:** each one draws its own timing, width, aim error, lift, landing and toe-out. A footfall keeps 18 cm to its own side of the stance ankle and no more than 42 cm out. A swing cut short by a catch still takes 0.18 s to come down. Faster than 1.5 m/s a man his size has to run, not walk.
- **Landing:** the heel lands first and stays where it landed; only the raised toe rolls down, easing from where it touched, so a foot never drops the last few centimetres in one frame.
- **Saves:** sideways momentum is caught by the other foot before he reverses, an unexpected shove gets a recovery step, and the opposite arm counters it while the chest comes back over the hips.
- **Walls:** the world gives `ground(x, y, z, out)` and `push(x, y, z, r)`, plus the optional `floorSpan` and `footSpan` (the supported fraction of a proposed body or foot move). In Level 0 `push` takes him out of the solid cells on his storey, the deep maze's 0.45 m wall slabs (`L.segPush`) and guardrails (`L.propPush`), the same queries the player's body uses. A landing that is not supported is refused, so he stays on walkable floor rather than stepping over a pit or into a shaft.
- **Fur on the move:** `Figure.place` also writes each cone's bone frame, and `traceFur` looks the fur and its wear up at rest through it, so the plush rides on the limbs instead of crawling as they move.

References:

- [SIMBICON (Yin et al.)](https://www.cs.ubc.ca/~van/papers/Simbicon.htm) demonstrates real-time simulated bipeds that adjust to pushes, steps and slopes. For the Sleeper, the joints get targets and limited strength rather than each limb being drawn directly at its target.
- [Generalized Biped Walking Control (Coros et al.)](https://www.cs.ubc.ca/~van/papers/2010-TOG-gbwc/) combines joint tracking with predicted foot placement and gravity compensation.
- Judge the same turn on flat carpet, beside a partition and at an open shaft. From ten metres away his late catch should be readable; close up, no planted sole sliding, knee snapping or step onto air. Measure frame time on a phone before extending the solver.

**Pushistov frame study.** This follows the 2012 Pushistov clip ([YouTube 7r3xirdi86k](https://www.youtube.com/watch?v=7r3xirdi86k)), stepped frame by frame, and the 2018 trailer's head shot.

- Steps come every 0.5–0.6 s. Every second or two, one or both arms are thrown out to the side, nearly straight, for 0.3–0.6 s, then drop and hang. Sometimes one arm swings up forward instead, and the shoulder comes with it.
- The back is rounded. The trunk rolls over each support and twists with a flung arm, and the head lolls side to side.

### 4. Where he shows up (`level0/app/16-people.js`)

- **When and where:** free roam only, out in the maze (lamp-field depth 2 or more, never the core rooms or the tour). After 40–90 s of moving roam frames he may come, then 2–4 min after each time he leaves. He is put down out of sight 9–18 m off on your floor level, upright, in a spot with open floor round it and headroom, so you meet him at the far end of a corridor or past a corner.
- **Moods:** his locomotion fades smoothly between slow shuffles (0.18–0.30 m/s), drunk ambles (0.30–0.50 m/s), hurried lurches (0.55–0.75 m/s), short run bursts (1.00–1.30 m/s, never into a dead end) and dazed swaying pauses. Speed and heading ease continuously rather than snapping.
- **Intent:** he crosses your path, wanders away, or approaches you (from 3.2–24 m away), kept out of your camera by a 1.08 m personal-space bubble, then pauses, curves past or turns off.
- **Leaving:** when unseen and 35 m off, when unseen after 2 min out, when he ends up on another storey, or when a room change turns his spot to wall or takes his floor.
- **Seen and frames:** seen means drawn: the renderer counts his pixels each frame (`L.figureSeen(id)`, `render/11-figures.js`), so a pillar or wall in the way hides him exactly as the picture does. While he is on screen the frame loop keeps running (`animating()` in `07-frames.js`); off screen he keeps walking on a 4 Hz timer, which draws a frame now and then while he is roughly in front of you (inside the view cone, within 30 m, no solid cell between) to find out whether he shows.
- **Sound:** his footfalls go through `BackroomsAudio.far(vari, ceilH, pan, k, lp)` (`feel/audio.js`): the room's own footstep, panned to where he is, loudness `k` = min(0.5, 1.6/d) with a random roll per step (louder on a catch), heard to 24 m, through a 1.1 kHz lowpass in sight and a 420 Hz one at under half the loudness through walls.
- **Settings:** "People in the halls" (on by default, remembered as `level0-people`). Off: he goes at once. "Sleeper on the map" (off by default, `level0-sleepermap`) marks him on the sketch map as a blue dot with a heading tick while he is out on your storey, or a hollow dot on the sheet's edge pointing to him when he is off it (`14-sketch.js`, position from `S.sleeperAt()`).
- **Take me to the Sleeper** (Settings button, `meetSleeper` in `16-people.js`): calls him now if he is away (timer and core-rooms rule waived; turns People in the halls on), then puts you 5–7 m from him on his floor, facing him with a clear line of sight, and closes the HUD. If no spot is found it says so.
- **Tests:** under `?bench` he is off unless a tool asks: `__l0.people({on, summon, at: [x, z, yaw], manual, tick, dt, clear})` (described at `peopleTool`), so the tour golden and the bench tools are untouched.

### 5. Checks

- `node tools/level0/people-check.js` walks the body through every mood for 15 s each, with a right angle, a reversal and an external shove: he stays upright and turns around, catches sideways momentum with the other foot before reversing, answers a shove with a recovery step, keeps planted heels put, lands heel first without dropping, keeps slow legs, swinging arms and mitts clear of the legs, keeps arm lengths and elbows in order, and keeps head and arms inside a 1.6 m hall.
- `node tools/level0/sleeper-runtime-check.js` runs `16-people.js` on the real `Ragdoll` and `Figure`: he spawns upright, walks a low rise, pauses, keeps a heel-first toe out of a wall and stays on the near bank of a trench.
- Regular checks: `engine.js --check`, `page-check.py`, and the tour golden (unchanged).
- `?bench` frame time with him on screen.
- Visual: still shots and short clips on the board, judged by eye before anything is called done.

## Phases

| # | Phase | Done when |
|---|---|---|
| 1 | Model the Sleeper: fur and wear (**done**) | front, side and back shots on the board, judged by eye |
| 2 | His drunk walk on the simulated body (**done**) | clips read as a drunk man's walk, catches included; people-check passes |
| 3 | Put him in the maze: wander, sound, settings (**done**) | seen around corners in real roam, no errors |
| 4 | Speed | bench within budget; engine, page and golden checks pass |
