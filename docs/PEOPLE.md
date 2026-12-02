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

Our own Level 0 resident, designed here rather than taken from a game or film. A first pass recreated a known game character; it was replaced by this original figure.

- **What he is:** a stocky, faceless figure in worn cream plush fur, about 1.74 m, head bowed as if he dozed off standing in the halls and never woke.
- **Body:** a soft S-curve back (rounded upper back, the lumbar easing in, one round seat blending into the thighs), thick legs right down to the ankle, heavy arms hanging a little forward into round mitts. Şeref's note on the earlier shape, "ass and back of him is weird also legs of his are skinny", set these three.
- **Wear:** the carpet's damp has soaked up his legs from the feet in a ragged tide line, turning the fur a dingy yellow-grey and clumping it; a matted bald patch of grey felt sits on top of his left shoulder.
- **Where it fits here:** a lost, harmless thing in the yellow rooms. That fits the Kane Pixels mood the taste file asks for: things that are "wrong" but still look real, and quiet that keeps you listening.
- **How he is built:** 39 round cones in a slouched stand, materials fur and head fur. His body is the smooth union of the cones grown by a fur shell about 2.3 cm deep (shorter on the head and the bald patch, longer on the mitts); the ray marches 3 to 7 steps inside the shell against a 32³ noise table built once, which gives wispy tips on the silhouette and soft tuft shading inside. The wear is evaluated once per pixel.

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

- **Skeleton:** 16 joints: pelvis, spine, chest, neck, head, and both shoulders, elbows, hands, hips, knees and feet.
- **Flesh:** each bone gets a rounded shape: a capsule, or a squashed sphere for the head, chest, pelvis and feet. The shapes are blended with a smooth union so the joints don't look like stacked balls.
- **Materials:** each shape has a material id. For Şeref these are skin, head, hair, jacket, sleeve, jeans, shoe, tee and gaiter; the glasses, the tee's print, pockets and soles are painted. For the Sleeper they are fur and head fur; the damp and the bald patch are painted.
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

- **Legs never cross through each other:** a foot keeps 15 cm across the body from the other one, on its own side. A landing spot that would cross is moved out, and a swing that would pass through the planted leg goes round it, so a drunk lurch toward the planted side is caught by side-steps, not by one leg through the other. The random draws are untouched; the gap is only a floor.
- **Walls:** the walker takes a `solid(x, z)` point query and, optionally, `push(x, z, r)`: a circle pushed out of the walls, for walls a point test misses. In Level 0 `solid` is a solid cell on his storey or a point within 0.25 m of a wall slab face, and `push` is `L.segPush` (the deep maze's 0.45 m slabs) then `L.propPush` (guardrails), the same queries the player's body uses. Each step looks ahead and turns to the first open bearing, feet never land in a wall, and the body keeps 0.44 m (hand reach plus 0.15) from every wall: a soft shove first, then a hard push back out. The arms give way near a wall: the swing eases toward a tuck at his side (down 4×, back 3× a second) once a wall comes within 0.15 m of an elbow, wrist or mitt, and drops at once if one would touch, so neither a swinging nor a flailing arm goes into a wall.
- **Fur on the move:** `Figure.place` also writes each cone's bone frame, and `traceFur` looks the fur and its wear up at rest through it, so the plush rides on the limbs instead of crawling as they move.

### 4. Where they show up (`level0/app/16-people.js`, done for the Sleeper)

- **The Sleeper (done):** free roam only, out in the maze (lamp-field depth 2 or more, never the core rooms or the tour). After 40–90 s of moving roam frames he may come, then 2–4 min after each time he leaves. He is put down 9–18 m off on your floor level, in a spot with open floor round it and headroom, and only where you can't see it (behind you or round a corner), so you meet him at the far end of a corridor or past a corner. He walks his own way at 0.75–1.0 m/s with the drunk walk: each goal is the longest open way of 12 bearings (scored by free run, a random spread, and a bonus for crossing your line of sight), held 6–15 s or until he has moved under 0.8 m in 2.5 s. A goal is never within 60° of you, and within 5 m he turns away (never within 100°). He leaves when unseen and 35 m off, when unseen 8 s after 2 min out, when he ends up on another storey, or when the building re-collapses into him (a solid cell, or the floor rising over 0.5 m under him): he is just not there any more. His walking body is pushed out of solid cells as well as wall slabs and guardrails, so a drunk lurch never carries him into a wall.
- **Falling (`shared/ragdoll.js`):** when the floor drops more than 0.5 m under him (a hole, a pit, a shaft, or the floor shifting while unseen) he goes limp and falls as a ragdoll: his 21 joints as particles (Verlet, 120 Hz, gravity), held at their bone lengths with a stiff trunk, anatomical joint ranges (so knees, calves, elbows and forearms never jackknife into a stuffed lump) and knee and elbow hinges; each joint and bone middle collides with the floors and ceilings under it (`L.supportAt`) and is pushed out of solid cells, wall slabs and guardrails (`L.isSolid`, `L.segPush`, `L.propPush`), with carpet friction. His own body is full-volume capsules (plush core plus fur shell: spine, shoulder yoke, pelvis bar, flanks, head/neck, upper and lower arms, hands, thighs, shins, feet), with proximal limb capsules inset clear of their sockets so thighs and upper arms still collide at full radius against the trunk and flanks without shrinking clearance to socket distance; every cross-part pair is pushed apart twice per solver iteration, so he sprawls as a solid body instead of crumpling into himself. Landing thuds through the same far-footstep sound, louder by how hard he hit, and crawling plants soft muffled carpet thumps. How wasted he is (`w.T`) drives both stunned time and rise pace: a brisk get-up waits 0.9–2.1 s and moves at 0.9–1.25×; a really wasted one lies 2.4–4.8 s, moves 1.45–2.05× slower, and may sag back down onto his elbows once before heaving up. When face-down, on his back or on his side, drunk falls also often crawl 2–4 alternating hands-and-knees strides across the carpet (steering clear of walls and following slopes, or tumbling back into a fall if he crawls over a drop) before kneeling, lunging and standing. Muscles pull each joint toward the keyed pose, scaled by a fresh random factor each time, and the last pose is the walker's own standing pose (pushed clear of walls if he landed flush against one), so the walk takes over where he stands (about 1.2 cm jump). Whatever the random spread makes of a pose, it is settled onto the floor, so a rising body is never held up clear of the carpet. If the floor goes from under him again while he lies, crawls or gets up, he goes limp again. A shaft with no floor within 5 s of falling takes him for good. After a fall he stays for at least 6 s unseen even on another storey, so you can look over the edge for him.
- **How drunk, and falling over on his own:** his temperature is not fixed: `Stride.drift(w, 0.62, 1.0)` lets it wander on two waves, a slow one rising and falling over 2–4 minutes and a quick one over 20–50 s, each half-wave drawing its own length and height as it crosses the middle, so it never jumps and never repeats (it carries on through a fall). Above 0.6 a stumble now and then is not caught: the chance per stumble is 3.5 % × ((T − 0.6) / 0.25)^1.6, doubled running, and never in his first 6 steps after getting up. That is about once every 1–2 minutes at 0.85, every 40 s at his drunkest and almost never at 0.62. He trips: the feet stop and the body goes on over them (Ragdoll.start with `trip`), mostly the way he was going, sometimes to a side (30 %) or back (15 %), at 1–2 m/s more at the head, then the same lie and get-up as any fall. Falls and drift draw from their own random stream, so the walk is still the seed's own walk.
- **Seen and frames:** seen means drawn: the renderer counts his pixels each frame (`L.figureSeen(id)`, `render/11-figures.js`), so a pillar or wall in the way hides him exactly as the picture does. While he is on screen the frame loop keeps running (`animating()` in `07-frames.js`); off screen he keeps walking on a 4 Hz timer, which draws a frame now and then (every 0.4 m he moves) while he is roughly in front of you (inside the view cone, within 30 m, no solid cell between) to find out whether he shows. Figure slot 1 (the bench hooks use 0).
- **Sound:** his footfalls go through `BackroomsAudio.far(vari, ceilH, pan, k, lp)` (`feel/audio.js`): the room's own footstep, panned to where he is, loudness `k` = min(0.5, 1.6/d) with a ±35 % roll per step (×1.6 on a stumble), heard to 24 m, through a 1.1 kHz lowpass in sight and a 420 Hz one at under half the loudness through walls.
- **Setting:** "People in the halls" (on by default, remembered as `level0-people`), next to the breadcrumb settings. Off: he goes at once. "Sleeper on the map" (off by default, `level0-sleepermap`) marks him on the sketch map as a blue dot with a heading tick while he is out on your storey, or a hollow dot on the sheet's edge pointing to him when he is off it (`14-sketch.js`, position from `S.sleeperAt()`).
- **Take me to the Sleeper** (Settings button, `meetSleeper` in `16-people.js`): calls him now if he is away (timer and core-rooms rule waived; turns People in the halls on), then puts you 5–7 m from him on his floor, facing him with a clear line of sight, and closes the HUD. If no spot is found it says so.
- **Tests:** under `?bench` he is off unless a tool asks: `__l0.people({on, summon, at: [x, z, yaw], manual, tick, dt, clear})` (described at `peopleTool`), so the tour golden and the bench tools are untouched.
- **Şeref (after Phase 2):** now and then seen at the far end of a corridor, walking calmly across, or around a corner, in the Kane Pixels style. He walks away if you get close, and never runs at you.

### 5. Checks

- `tools/level0/people-check.js` (**92** checks, done): the same seed walks the same and another seed differs; for both recipes, sober and drunk, over 4 seeds × 60 s: planted balls never slide (≤ 1 cm a frame), the legs reach the planted ankles (≤ 2 cm), bones keep their length, the body never gets 0.6 m past its foot, and both feet are down a while every walking step. Sober: heading σ under 0.04 rad a step, no stumbles, speed held within 0.25 m/s. Drunk: heading σ 0.08–0.35, stumble rate 6–20%, still gets somewhere. Running has a flight phase sober and drunk. A drunk walker in a 1.6 m corridor never steps into the walls, keeps his arms (with their fur) out of them and gets down it, and in a 3 m room walked into each wall in turn his arms never enter one; both with `solid` alone and with `push`. Posed `Figure.place` gives finite shapes, a head frame on the posed head, and a standing pose within 10 cm of the rest stand. Limbs out of each other, measured across all cross-part drawn shapes (legs, arms, trunk and head) beyond how they touch standing: a weaving drunk walk and a drunk run, 4 seeds each, keep legs and every limb within 3 cm. Falling, 12 seeds each off a 3.2 m and a 0.9 m drop, met from a different angle each seed: all land and get up within 25 s, no joint goes under the floor, bones keep their length (≤ 5 cm, on landing frames), no limb sinks over 5 cm into another or the body, the walker takes over within 3 cm and walks on, and more than one way of getting up comes up; a floor dropping again under him lying and again while rising makes him fall again each time and get up on the floor below. His temperature drifts between 0.62 and 1.0 over most of that span, never faster than 0.03 a second, and differently per seed. Falling over on his own: never sober, under 0.1 a minute at 0.62, 0.25–1 a minute at 0.85 and 1.5× that or more at 1.0. Tripped, 12 seeds in the open and 12 beside a wall: all go down and get up within 25 s, rise pace varies widely between brisk and really wasted (spread ≥ 5 s), several seeds crawl ≥ 0.6 m on hands and knees before standing, no joint under the floor or through the wall, limbs within 5 cm, handover within 3 cm, more than one way down, and he walks on.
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
