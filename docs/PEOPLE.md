# People in Level 0: plan

**Status: Phases 1, 3 and 4 done; Phase 5 done for the Sleeper.** Şeref and the Sleeper are modelled (`shared/figure.js`) and drawn by the renderer (`level0/render/11-figures.js`); with `?bench`, `__l0.meet(d, turn, side, who)` stands one of them (`'seref'`, the default, or `'sleeper'`) `d` m ahead. The walker (`shared/stride.js`) gives the Sleeper his drunk walk and run: with `?bench`, `__l0.walk('sleeper', {d, side, turn, T, speed, run, seed})` starts one and `__l0.walkTick(n, dt)` moves him `n` fixed frames. Şeref uses the same walker at T = 0.15 (it passes the sober checks), but his clothes still paint in the standing frame, so his own walk is Phase 2. The Sleeper is in the maze (`level0/app/16-people.js`, section 4); Şeref joins him after Phase 2. Cost is still far over the 2 ms target (headless Chromium, 480 × 270, one run: Şeref about +25 ms at 2.4 m and +69 ms at 0.9 m; the Sleeper about +27 ms at 2.4 m and +102 ms at 0.9 m); that is Phase 6.

## The list (saved as asked)

1. Add **Şeref** (me) as someone you can meet in Level 0, modelled from his mirror photo
   (`~/Downloads/phone/20261130_223121.jpg`; the first try used an Instagram story).
2. Add a second, stranger resident: **the Sleeper**, our own design (see below).
3. Both get **walk and run animations that are procedural and random**: no two steps the same.
4. Each walker has a **temperature**:
   - Şeref's is low, so he walks like a sane person;
   - the Sleeper's is much higher, so he walks like a drunk man.
5. Order: save this list, write this plan, then **model Şeref first**.

## Research

### Şeref, from the photo

The first model came from a tiny, blurry Instagram story (58×266 px) and came out too slim; he said "I am not that slim built" and sent a mirror selfie (`~/Downloads/phone/20261130_223121.jpg`). He then asked for a modelling that nobody's earlier attempt had influenced. Two models ran through Antigravity, Gemini 4 Neon and Gemini 4 Hydrogen, both on high, each in its own sandbox. Each started from a blank recipe and empty material painting, and had only the photo, his height and "he wears glasses". Neon's was kept: it reads his build as broad, while Hydrogen made him slim again. His notes on it went back to Neon in the same conversation: "a bit more Caucasian in the face, the face looks really round, otherwise good work", and Merrell Vapor Glove shoes with orange soles. The table is Neon's model after those notes.

| Part | What the model uses |
|---|---|
| Build | 1.78 m, a relaxed stand, gently sloped medium-broad shoulders, arms clear of the waist, toes a little out |
| Hair | thick, voluminous, messy dark brown-black waves, fuller above the temples and crown, choppy bangs on the upper forehead, a clean nape |
| Face | fair skin, a longer and narrower oval with a defined jaw and chin, less cheek fullness, a straighter, higher nose bridge, slightly deep-set eyes under the brow; painted brows, eyes with iris and lid crease, closed lips |
| Glasses | semi-rimless wide rectangles: a thin dark upper rim and bridge, a faint lower edge, silver hinges, temples back to the ears |
| Neck | a dark charcoal gaiter under the chin, with raised overshirt collar flaps around it |
| Top | an open olive-brown utility overshirt with a placket, buttons, two flapped chest pockets, a back yoke and cuffs, over a dark green tee with ochre block letters and a cream line under them |
| Legs | dark charcoal relaxed trousers with a belt, fly and side seams |
| Shoes | Merrell Vapor Glove, his own choice: flat, zero-drop and low-cut, three cones a foot for a wide rounded toe box, a dark mesh upper with side ribs and laces, a thin bright orange Vibram sole wrapping up the toe, arch and heel |

### The Sleeper

The Sleeper lives in the Level 0 maze. His silhouette, coat and stagger take their cue from Pushistov in *Atomic Heart*.

- **What he is:** a faceless figure about 1.74 m tall, in worn cream plush fur about 2.3 cm deep, clumped and scruffy at the outline, like someone who has been sleeping rough in these halls. The fur darkens to a dingy yellow-grey where carpet damp has soaked up from his feet.
- **Body:** a soft S-curve back (rounded upper back, the lumbar easing in, one round seat blending into the thighs), thick legs right down to the ankle, heavy arms hanging a little forward into round mitts. Şeref's note on the earlier shape, "ass and back of him is weird also legs of his are skinny", set these three.
- **Head:** bowed and faceless, as if he dozed off standing and never woke. No apple and no bald patch: since v80 he wears the pre-v76 look again, without the matted patch that read as a chip on his left shoulder.
- **Where it fits here:** a lost, harmless thing in the yellow rooms. That fits the Kane Pixels mood the taste file asks for: things that are "wrong" but still look real, and quiet that keeps you listening.
- **How he is built:** the same 21-joint rig drives the walker and ragdoll. Round cones form the body under its fur shell, rendered and occluded with the rest of the room.

### Pushistov feel: movement and acceptance criteria

- Keep the v64–v75 look (`c3829b6^`): worn cream fur, a scruffy clumped outline, a bowed head, damp up to the shins, no apple and no shoulder patch. The renderer's v78 peel stays, so no see-through gaps show between his limbs. At ten metres the weight shift and catch-step should identify him.
- Extend the seeded walker and active ragdoll rather than adding animation clips. Every action and handoff — idle, turn, shuffle, run, stumble, fall, crawl, sit, rest, rise and resume walking — should grow out of his actual pose, momentum, balance and available contacts. Vary choices per action, not per frame; steady moments should stay steady.
- **Random choices, believable weight:** use the seed to choose among reachable supports and vary hesitation, effort and step placement within the body's limits. Don't shake joints for variety. If only one mitt can reach the carpet, use that mitt every time. If his weight carries him past it, let him take a catch-step or fall instead of snapping him upright.
- **Sitting:** choose where his weight can land and which foot or mitt can take it. In open carpet he might step back, bend and lower himself onto one hip; beside a wall he might brace and slide down. Never reach for a wall that is not there.
- **Standing:** start from the seated or fallen pose he actually ended in. He might tuck a foot under and push off a mitt, or roll onto a knee first. Transfer weight onto the planted foot before the first walking step. A rise is not a sit played backwards.
- **Acceptance:** replay repeated sit–rest–rise cycles in open carpet, beside a wall and in a corner. Same seed and inputs must reproduce the sequence; across repetitions and seeds, support side, contact order and body path should visibly differ, not just duration. Watch from the side and behind for sliding contacts, clipping or pose snaps; then judge the whole stagger around a corner in roam.
- Include a blocked-side rise and an interrupted rise in the seed checks. Reject any replay with backward-bending joints, stretched limbs, a planted foot skating under load, or a sudden change of speed without a push or impact. Review both ordinary actions and the worst stumble at normal speed.

## Rules that shape the build

- **No flat cut-outs in the 3D world** (TASTE.md). So no sprites or billboards. Both figures are **solid bodies that the renderer draws itself**, lit by the same lamp field as the walls and carpet, with a contact shadow on the carpet. This is the same approach the breadcrumbs use.
- No new libraries. Everything is plain JS inside the existing raycaster, with no allocation per frame (ENGINEERING.md rules).
- Seeded randomness (xorshift, like `shared/gait.js`). Checks can replay any walk, while in play every walk is different.

## How it will work

```mermaid
flowchart LR
  you(("You<br/>roam Level 0<br/>turn a corner"))
  brain(("Wander<br/>picks a path<br/>through rooms"))
  you -->|"comes near"| brain
  walk(("Walker<br/>steps and sway<br/>temperature"))
  brain -->|"where to go"| walk
  body(("Body<br/>bones and shapes<br/>fur or shirt"))
  walk -->|"pose each frame"| body
  draw(("Renderer<br/>traces the body<br/>lights it"))
  body -->|"shapes to draw"| draw
  draw -.->|"lit figure"| you
```

### 1. Body (`shared/figure.js`, new)

- **Skeleton:** 21 joints: pelvis, waist, chest, neck, head and paired shoulders, elbows, wrists, hands, hips, knees, ankles and feet.
- **Flesh:** each bone gets a rounded shape: a capsule, or a squashed sphere for the head, chest, pelvis and feet. The shapes are blended with a smooth union so the joints don't look like stacked balls.
- **Materials:** each shape has a material id. For Şeref these are skin, head, hair, jacket, sleeve, jeans, shoe, tee and gaiter; the glasses, the tee's print, pockets and soles are painted. The Sleeper has fur, head fur and apple materials.
- **Built from a recipe:** each person is a small table of lengths, radii and materials, so a third person later costs one table.
- **The Sleeper's fur:** a soft shell on the outside of the body, plus fine noise, so the edge looks fuzzy and not smooth. Light that grazes the edge makes it glow a little.

### 2. Drawing (`level0/render/12-figures.js`, new)

- **Registry:** a figure list like the crumb registry: `figureSet(id, body)`, `figureClear(id)`, and `figureSeen(id)` (pixels of that body drawn since the last call, -1 when no frame was drawn).
- **Depth:** both render paths write a per-pixel depth (one `Float32Array` on the target) so a figure can hide behind a pillar.
  - `renderColumns` already knows the wall `t` per column, and the floor/ceiling `t` is closed form.
  - `renderPixels` has `t` per pixel.
- **Per-pixel tracing, only where needed:**
  1. Each frame, project the figure's bounding cylinder to a screen rectangle.
  2. Only pixels inside it cast a ray against the body: first a cheap cylinder test, then about 24 sphere-tracing steps, stopping at that pixel's world depth.
- **Shading:** the surface normal comes from the shape gradient. Light comes from the same lamp field that lights the carpet and walls at that spot, plus a little shape-based darkening in creases and armpits. The VHS and still-mode passes then treat it like the rest of the frame.
- **Shadow:** a soft dark ellipse under each foot and under the body, added in carpet shading the same way the crumb shadow is. It moves with the feet.
- **Cost target:** at most 2 ms extra per frame with one figure filling a third of the screen, measured with `?bench`.

### 3. Walking and running (`shared/stride.js`, done for the Sleeper)

One walker for both people, pure and seeded (xorshift, like `shared/gait.js`): the same seed replays the same walk, and every step draws its own. It outputs a full pose: a body-local position and rotation for each of the 21 joints every recipe names, which `Figure.place(..., pose)` turns into the posed cones.

- **Balance:** the body is a linear inverted pendulum over the stance foot. Each footfall goes where the capture point (position plus velocity over ω) will be at touchdown, less the offset the next step needs, plus that swing's placement error. Placed there, any error is gone a step later. That is why the drunk walk zig-zags and catches itself instead of just shaking.
- **Catch steps:** when the target is out of the leg's reach, or the body is already far past the stance foot, the swing ends early (a quick step, 0.2 s at the shortest). A planted foot the leg can no longer reach comes up: a trailing foot early, a stance foot as a stagger hop. When he is going faster than he means to (after a shove or a stumble), hips and ankles brake it off.
- **Legs:** feet plant and stay put, the heel peels up about the ball as the body passes, and the swing foot lifts in an arc. The knees follow with two-bone IK toward the foot's heading. The pelvis bobs, but never higher than the planted legs reach and never more than 8 cm lower walking (14 cm running, plus 4 cm × T).
- **Upper body:** the spine leans with the pendulum's tilt (late on a drunk walker), twists against the legs and drops a hip. The arms swing against the legs on a spring and go out to the side when he is off balance (up to about 50° on a stumble). The head is steady on a sober walker and lolls on a soft spring on a drunk one; a sober one looks around now and then.
- **Run:** a quicker cadence (0.34 s against 0.50 s), a moment with both feet off the ground, a forward lean, bent elbows and a bigger bob. A drunk run falls back to a 2 to 4 step stagger now and then.
- **Temperature `T` (0 to 1)** sets the spread of every draw and the drunk behaviour (values at the two ends):

| Effect | Şeref, T = 0.15 | the Sleeper, T = 0.85 |
|---|---|---|
| Step timing spread | ±3% | ±35%, with hesitations (about 10%) |
| Stride length spread | ±4% | ±30% |
| Step width spread | ±2 cm | ±18 cm, sometimes crossing over |
| Heading per step | σ 0.008 rad | σ 0.16 rad; follows his drift, at most 0.6 rad off his goal |
| Own sway | barely | a push of about 1 m/s² redrawn every 0.3–0.7 s |
| Lean | small, quick | full and 0.35 s late |
| Stumble chance per step | none | about 12%: the foot lands short, the arms go out |
| Head | steady, looks around now and then | lolls on a soft spring |
| Running | clean jog | a lurching run that falls back to a stagger |

- **Walls:** the walker takes a `solid(x, z)` point query and, optionally, `push(x, z, r)`: a circle pushed out of the walls, for walls a point test misses. In Level 0 `solid` is a solid cell on his storey or a point within 0.25 m of a wall slab face, and `push` is `L.segPush` (the deep maze's 0.45 m slabs) then `L.propPush` (guardrails), the same queries the player's body uses. Each step looks ahead and turns to the first open bearing, feet never land in a wall, and the body keeps 0.44 m (hand reach plus 0.15) from every wall: a soft shove first, then a hard push back out. The arms give way near a wall: the swing eases toward a tuck at his side (down 4×, back 3× a second) once a wall comes within 0.15 m of an elbow, wrist or mitt, and drops at once if one would touch, so neither a swinging nor a flailing arm goes into a wall.
- **Fur on the move:** `Figure.place` also writes each cone's bone frame, and `traceFur` looks the fur and its wear up at rest through it, so the plush rides on the limbs instead of crawling as they move.

### The Sleeper's walk: v64 steps, latest animation

Since v76 the live encounter walks the Sleeper on the v64 walker again: its integrator, step draws and the capture-point footfall are v64's. The load-bearing walker of v74–v75 (`loadBearing`, planted-sole ground reaction) is retired. The latest animation runs on top: Pushistov arm flings, both catch styles, the fore-and-aft chest and head bob and the dazed drift. Their draws use their own random streams (`fs`, `cs`), so they never move a seed's v64 steps. Since v77 his legs stay out of each other. A footfall keeps 13 cm on its own side of the planted foot when the feet land side by side, and may land further across the further fore or aft it lands (0.47 m across per metre, never past 30 cm): a drunk crossover stays. One that would cross too far is carried on past the planted foot, as a real crossover goes in front, rather than shoved sideways. A sideways shove feeds his sway, and every later step comes out wider. A catch step is thrown out at least 25 cm on its own side. The swing bows round the planted ankle and shoe, the knees point further out as the feet close in, and a last pass moves only the knees out of any contact that remains, never across the order the legs themselves run in.

Since v78 that holds with his fur on and at any heading. The checks had measured bare limbs walking one way; the fur adds about 2 cm a limb, and the knee pass read the legs' order in the wrong frame once he turned. A landing shoe now keeps 16 cm from the planted one, turning toward its heading first. The swing's bow is drawn from where the step starts and ends, so it no longer snaps back mid-swing, and a catch that cuts a step short squeezes the rest of the swing in rather than jumping the foot. The renderer also peels up to six fur shells where his limbs overlap on screen, so no see-through pinholes show where one leg passes behind the other.

Since v79 his feet land instead of dropping. The drop was the pelvis: it only lowered for planted legs, so a long drunk reach came up short and the ankle hovered 3 to 5 cm (up to 14) above the floor until contact, then fell in one frame at up to 4 m/s. Now the reaching leg counts as it comes in, so the pelvis is lowest at heel strike, as in real gait. The sole follows a curve that peaks about a third into the swing and meets the floor with no downward speed (Winter 1992 measured heel contact at about 0.05 m/s); the heel lands first at a drawn toe-up angle and the forefoot rolls down after. Each swing draws its own landing from a separate random stream, so the steps themselves stay the same: a sober walker strikes clean, a drunk one lands sloppier, some flat-footed slaps, the forefoot dropping sooner. A catch that cuts a swing short still takes at least 0.12 s to come down. Landing-frame ankle speed: median 0.5 m/s, 99th percentile 2.2 m/s before; 0.02 and 0.37 m/s now.

- [SIMBICON (Yin et al.)](https://www.cs.ubc.ca/~van/papers/Simbicon.htm) demonstrates real-time simulated bipeds that adjust to pushes, steps and slopes. For the Sleeper, give the joints targets and limited strength rather than drawing each limb directly at its target.
- [Generalized Biped Walking Control (Coros et al.)](https://www.cs.ubc.ca/~van/papers/2010-TOG-gbwc/) combines joint tracking with predicted foot placement and gravity compensation. Here a blocked catch first tries a shorter placement; without a safe landing the walker brakes instead of stepping onto air.
- Judge the same turn on flat carpet, beside a partition and at an open shaft. From ten metres away his late catch should be readable; close up, no planted sole sliding, knee snapping or step onto air. Measure frame time on a phone before extending the solver to the whole rig.

**Drunk steps.** Each step keeps its own drawn heading, reach, width and off-line placement from `draw()`. Now and then a toe catches: that swing lands short, the arms go out, and the next foot catches him. He never goes down. Every landing still passes the same reach and wall checks.

**Pushistov frame study.** This follows the 2012 Pushistov clip ([YouTube 7r3xirdi86k](https://www.youtube.com/watch?v=7r3xirdi86k)), stepped frame by frame, and the 2018 trailer's head shot.

- Steps come every 0.5–0.6 s. Every second or two, one or both arms are thrown out to the side, nearly straight, for 0.3–0.6 s, then drop and hang. Sometimes one arm swings up forward instead, and the shoulder comes with it.
- The back is rounded. The trunk rolls over each support and twists with a flung arm, and the head lolls side to side.
- Matching that, a drunk walker gets balance flings (a timed draw, plus both arms out after a big lurch, the arm on the far side highest). He also gets a hunch, more trunk roll split down the spine, more twist and a softer, swinging head. The pelvis may sink 5 cm further into bent knees.
- At T 0.85, measured over 6 seeds × 40 s on open carpet: 9.5 cm sway, 1.2 m wander off his line, 13° heading spread, 23 % step-time and 28 % stride-length spread, and 13 stumbles a minute, all caught.

### 4. Where they show up (`level0/app/16-people.js`, done for the Sleeper)

**Current behavior:** the Sleeper spawns upright and can shuffle, amble, lurch, run and pause. The old seated spawn, sit, trip and down/recovery sequences below are retired from the encounter. The shared solver and its standalone checks are separate from live behavior.

**Previous encounter design (historical):**

- **The Sleeper (done):** free roam only, out in the maze (lamp-field depth 2 or more, never the core rooms or the tour). After 40–90 s of moving roam frames he may come, then 2–4 min after each time he leaves. He is put down out of sight 9–18 m off on your floor level, in a spot with open floor round it and headroom, so you meet him at the far end of a corridor or past a corner. About a third of spawns find him **already sitting on his ass** on the carpet (preferring to lean near a nearby wall or corner with legroom ahead, facing loosely into the room). Otherwise his locomotion and intent drift smoothly and unpredictably with **fading transitions** (speed, run blend and heading all ease continuously rather than snapping): slow shuffles (0.18–0.30 m/s), drunk ambles (0.30–0.50 m/s, the most common), hurried lurches (0.55–0.75 m/s), rare short drunk run bursts (1.00–1.30 m/s, about 1 mood in 30), dazed swaying pauses (fading cadence down as both feet share weight), and occasionally slowing to a stop and lowering himself onto his ass mid-roam. Since v81 slow walking also means slow steps. Below 0.9 m/s each step stretches, up to 1.6 times as long at 0.3 m/s, and what knocks his balance (his own sway, misplaced feet, step jitter, stumbles) eases down to 15 % of its drunk size at 0.2 m/s, while his posture, arms and landings stay fully drunk. Before that, a drunk walker could not go slower than about 0.45 m/s along his path at 2.4 steps a second, whatever he was asked; a drunk amble now takes about 1.7 steps a second. Since v82 his slow feet no longer snap. Easing in over the same 0.9 to 0.3 m/s, a swing cut short by a catch still takes at least 0.3 s from lift-off (0.2 s at pace) and 0.2 s to come down (0.12 s), and the swinging foot follows the balance's moving aim at about 10/s instead of jumping with every wobble. At an amble no swing is now under 0.2 s (a quarter were), and the fastest tenth of swings peak at 4.4 m/s instead of 6.3. At pace the feet are as before: there a quick catch is what keeps the legs apart. Spatial intent mixes crossing your path (~38%), wandering away (~28%), and **approaching toward you** (~34% when 3.2–24 m away, kept out of your camera by a ~1.08 m personal-space bubble and triggering unpredictable close-range reactions: pausing/swaying near you, curving lazily past, sitting down nearby, or turning off). He leaves when unseen and 35 m off, when unseen after 2 min out, when he ends up on another storey, or when the building re-collapses into him. His walking body is pushed out of solid cells, wall slabs, guardrails and the player bubble.
- **Active ragdoll (`shared/ragdoll.js`):** 21 joints at 120 Hz, with gravity, bone lengths, anatomical hinges, body volume and collisions. A trip starts from the moving body. While down, he can roll, crawl or push up according to how he landed.
- **Sitting and rising:** `Ragdoll.sit` checks carpet and reachable wall or hand support before lowering the pelvis. A seated spawn may be placed directly; an observed transition keeps the incoming pose. `standFromSit` picks clear foot placements, gathers one foot while the other bears weight, then shifts over the soles that actually landed. `Stride.resume` inherits the pose, velocity and planted feet rather than resetting to a neutral stand. Missing support can turn the rise into a fall.
- **Movement checks:** `node tools/level0/sleeper-support-check.js` exercises consecutive sit–rise cycles, seeded replay, wall bracing, corner clearance and losing the floor mid-rise. `node tools/level0/people-check.js` covers gait, walking handoff and fall recovery.
- **How drunk, and falling over on his own:** his temperature is not fixed: `Stride.drift(w, 0.62, 1.0)` lets it wander on two waves, a slow one rising and falling over 2–4 minutes and a quick one over 20–50 s, each half-wave drawing its own length and height as it crosses the middle, so it never jumps and never repeats (it carries on through a fall). Above 0.6 a stumble now and then is not caught: the chance per stumble is 3.5 % × ((T − 0.6) / 0.25)^1.6, doubled running, and never in his first 6 steps after getting up. That is about once every 1–2 minutes at 0.85, every 40 s at his drunkest and almost never at 0.62. He trips: the feet stop and the body goes on over them (Ragdoll.start with `trip`), mostly the way he was going, sometimes to a side (30 %) or back (15 %), at 1–2 m/s more at the head, then the same lie and get-up as any fall. Falls and drift draw from their own random stream, so the walk is still the seed's own walk.
**Unchanged encounter features:**

- **Seen and frames:** seen means drawn: the renderer counts his pixels each frame (`L.figureSeen(id)`, `render/11-figures.js`), so a pillar or wall in the way hides him exactly as the picture does. While he is on screen the frame loop keeps running (`animating()` in `07-frames.js`); off screen he keeps walking on a 4 Hz timer, which draws a frame now and then (every 0.4 m he moves) while he is roughly in front of you (inside the view cone, within 30 m, no solid cell between) to find out whether he shows. Figure slot 1 (the bench hooks use 0).
- **Sound:** his footfalls go through `BackroomsAudio.far(vari, ceilH, pan, k, lp)` (`feel/audio.js`): the room's own footstep, panned to where he is, loudness `k` = min(0.5, 1.6/d) with a ±35 % roll per step (×1.6 on a stumble), heard to 24 m, through a 1.1 kHz lowpass in sight and a 420 Hz one at under half the loudness through walls.
- **Setting:** "People in the halls" (on by default, remembered as `level0-people`), next to the breadcrumb settings. Off: he goes at once. "Sleeper on the map" (off by default, `level0-sleepermap`) marks him on the sketch map as a blue dot with a heading tick while he is out on your storey, or a hollow dot on the sheet's edge pointing to him when he is off it (`14-sketch.js`, position from `S.sleeperAt()`).
- **Take me to the Sleeper** (Settings button, `meetSleeper` in `16-people.js`): calls him now if he is away (timer and core-rooms rule waived; turns People in the halls on), then puts you 5–7 m from him on his floor, facing him with a clear line of sight, and closes the HUD. If no spot is found it says so.
- **Tests:** under `?bench` he is off unless a tool asks: `__l0.people({on, summon, at: [x, z, yaw], manual, tick, dt, clear})` (described at `peopleTool`), so the tour golden and the bench tools are untouched.
- **Şeref (after Phase 2):** now and then seen at the far end of a corridor, walking calmly across, or around a corner, in the Kane Pixels style. He walks away if you get close, and never runs at you.

### 5. Checks

- `tools/level0/people-check.js` (**98** checks): the same seed walks the same and another seed differs; stumble replay, catches wider than walking, no speed snap. For both recipes, sober and drunk, over 4 seeds × 60 s: planted balls never slide (≤ 1 cm a frame), the legs reach the planted ankles (≤ 2 cm), bones keep their length, the body never gets 0.6 m past its foot, and both feet are down a while every walking step. Sober: heading σ under 0.04 rad a step, no stumbles, speed held within 0.25 m/s. Drunk: heading σ 0.08–0.35, stumble rate 6–20%, still gets somewhere. Running has a flight phase sober and drunk. A drunk walker in a 1.6 m corridor never steps into the walls, keeps his arms (with their fur) out of them and gets down it, and in a 3 m room walked into each wall in turn his arms never enter one; both with `solid` alone and with `push`. Posed `Figure.place` gives finite shapes, a head frame on the posed head, and a standing pose within 10 cm of the rest stand. Limbs out of each other, measured across all cross-part drawn shapes (legs, arms, trunk and head) beyond how they touch standing: a weaving drunk walk and a drunk run, 4 seeds each, keep legs and every limb within 3 cm. The v64 walker fails these four (legs 12.7 cm walking, 11.0 cm running) until the leg-crossing fix. Falling, 12 seeds each off a 3.2 m and a 0.9 m drop, met from a different angle each seed: all land and get up within 25 s, no joint goes under the floor, bones keep their length (≤ 5 cm, on landing frames), no limb sinks over 5 cm into another or the body, he walks on, and more than one way of getting up comes up; a floor dropping again under him lying and again while rising makes him fall again each time and get up on the floor below. Tripped, 12 seeds in the open and 12 beside a wall: all go down and get up within 25 s, rise pace varies widely between brisk and really wasted (spread ≥ 5 s), several seeds crawl ≥ 0.6 m on hands and knees before standing, no joint under the floor or through the wall, limbs within 5 cm, more than one way down, and he walks on. Sitting on his ass, 12 seeds in the open and 12 with his back near a wall (mixing instant settled sits and live active-ragdoll sit-downs): all sit upright on the floor, vary in posture across seeds and fidget gently, keep joints out of the floor/wall and limbs within 5 cm, stand back up via `standFromSit` within 25 s, and walk on.
- Regular checks: `engine.js --check`, `page-check.py`, and the tour golden (unchanged).
- `?bench` frame time with one figure on screen.
- Visual: still shots and short GIFs on the board for every phase, judged by eye against the photo and the stills before anything is called done.

## Phases

| # | Phase | Done when |
|---|---|---|
| 1 | **Model Şeref**: skeleton, shapes and materials from the photo; figure tracing, depth and shadow in the renderer; standing in a test room | front, side and back shots on the board next to the photo look like him and lit like the room |
| 2 | Şeref's walk and run, T = 0.15 | GIFs look calm and natural; people-check passes |
| 3 | Model the Sleeper: fur and wear | front, side and back shots on the board, judged by eye |
| 4 | The Sleeper's drunk walk and run, T = 0.85 (**done**) | GIFs read as a drunk man's walk, catches included; people-check passes |
| 5 | Put both in the maze: wander, sound, setting (**done for the Sleeper**) | seen around corners in real roam, no errors |
| 6 | Speed, docs, release | bench within budget; engine, page and golden checks pass; sw bumped; live |
