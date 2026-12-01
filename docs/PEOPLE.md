# People in Level 0: plan

**Status: Phases 1 and 3 done.** Şeref and Pushistov are modelled (`shared/figure.js`) and drawn by the renderer (`level0/render/11-figures.js`); with `?bench`, `__l0.meet(d, turn, side, who)` stands one of them (`'seref'`, the default, or `'pushistov'`) `d` m ahead. Neither walks yet or is in the maze yet. Cost is still far over the 2 ms target (headless Chromium, 480 × 270, one run: Şeref about +18 ms at 2.4 m and +59 ms at 0.9 m; Pushistov about +27 ms at 2.4 m and +99 ms at 0.9 m); that is Phase 6.

## The list (saved as asked)

1. Add **Şeref** (me) as someone you can meet in Level 0, modelled from his mirror photo
   (`~/Downloads/phone/20261130_223121.jpg`; the first try used an Instagram story).
2. Add **Pushistov**, researched first (see below).
3. Both get **walk and run animations that are procedural and random**: no two steps the same.
4. Each walker has a **temperature**:
   - Şeref's is low, so he walks like a sane person;
   - Pushistov's is much higher, so he walks like a drunk man.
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

### Pushistov

Sources:
- [Atomic Heart wiki, P-3](https://atomicheart.fandom.com/wiki/P-3);
- the 2012 development stills and the "Apple pie" achievement art from the same page.

- **What he is:** In *Atomic Heart*, when the hero P-3 enters Limbo he turns into a "Pushistov". It is a **faceless humanoid covered all over in white fur**. The name is from Russian *пушистый*, "fluffy".
- **The apple:** An **apple is stuck in the top of his head**, and the fur around it is soaked red. The developers nicknamed him "Newton", after the apple that supposedly fell on Newton's head. In the 2012 still the apple looks pale and sits in a red, bloody crown. In the achievement art it is a glossy orange-red apple.
- **Body:** The 2012 full-body still shows a lean human build, not bulky. He is fully covered in short, dense white fur. His arms end in rounded fur mitts with no visible fingers. Red blood runs from the head down onto the neck and chest. In that still he staggers, arms flung out wide for balance and knees bent. That pose is the reference for his drunk walk.
- **Where it fits here:** He is a lost, faceless thing stumbling through the yellow rooms. That fits the Kane Pixels mood the taste file asks for: things that are "wrong" but still look real, and quiet that keeps you listening.
- **How he was built:** A first version by Gemini 4 Neon was rejected. Neon and Gemini 4 Hydrogen then each started again in their own sandbox, from a figure with no Pushistov in it, the three stills above and these facts only, free to change the renderer as they saw fit. Hydrogen's was kept: lean, fine short fur and blood running down the blank face in streaks, like the 2012 still; Neon's fur came out in lumpy clumps. Şeref's note on it, "a bit more puffy, he looks way too skinny", went back to the same Hydrogen conversation: thicker neck, torso, limbs and mitts, and a deeper coat. He is 43 round cones at 1.80 m in a relaxed stand, materials fur, head fur and apple. His body is the smooth union of the cones grown by a fur shell about 2.6 cm deep (about 1.9 cm on the head); the ray marches 3 to 7 steps inside the shell against a 32³ noise table built once, which gives wispy tips on the silhouette and shading inside the tufts. The apple is traced on its own, outside the union, so it stays crisp and lodged rather than melted into the skull. Blood is evaluated once per pixel: pooled at the crown, uneven streaks over forehead, temples and nape, drips down the neck and chest.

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
- **Materials:** each shape has a material id. For Şeref these are skin, head, hair, jacket, sleeve, jeans, shoe, tee and gaiter; the glasses, the tee's print, pockets and soles are painted. For Pushistov they are fur, apple and blood-soaked fur.
- **Built from a recipe:** each person is a small table of lengths, radii and materials, so a third person later costs one table.
- **Pushistov's fur:** a soft offset on the outside of the body, plus fine noise from a hash, so the edge looks fuzzy and not smooth. Light that grazes the edge makes it glow, like the white fur in the stills. The apple is a sphere sunk into the top of the head, with a red falloff in the fur around it.

### 2. Drawing (`level0/render/12-figures.js`, new)

- **Registry:** a figure list like the crumb registry: `figureSet(id, recipe, pose)`, `figureClear`.
- **Depth:** both render paths write a per-pixel depth (one `Float32Array` on the target) so a figure can hide behind a pillar.
  - `renderColumns` already knows the wall `t` per column, and the floor/ceiling `t` is closed form.
  - `renderPixels` has `t` per pixel.
- **Per-pixel tracing, only where needed:**
  1. Each frame, project the figure's bounding cylinder to a screen rectangle.
  2. Only pixels inside it cast a ray against the body: first a cheap cylinder test, then about 24 sphere-tracing steps, stopping at that pixel's world depth.
- **Shading:** the surface normal comes from the shape gradient. Light comes from the same lamp field that lights the carpet and walls at that spot, plus a little shape-based darkening in creases and armpits. The VHS and still-mode passes then treat it like the rest of the frame.
- **Shadow:** a soft dark ellipse under each foot and under the body, added in carpet shading the same way the crumb shadow is. It moves with the feet.
- **Cost target:** at most 2 ms extra per frame with one figure filling a third of the screen, measured with `?bench`.

### 3. Walking and running (`shared/stride.js`, new)

The walker is distance-driven like the camera's gait in `shared/gait.js`, and reuses its per-stride random draws. It outputs a full pose and not just a camera offset.

- **Basic walk:**
  - the step phase follows distance travelled;
  - the feet are planted on the floor and the knees follow with two-bone IK, so feet don't slide;
  - the pelvis bobs and sways;
  - the chest twists against the pelvis;
  - the arms swing opposite the legs;
  - the head stays steadier than the body.
- **Run:** a faster cadence, a moment with both feet off the ground, a forward lean, bent elbows and a bigger bob. Walk and run blend by speed.
- **A fresh roll every footfall:** stride length, step width, timing, bob, sway, arm swing and head turn are all redrawn on each step, so the motion never loops.
- **Temperature `T` (0 to 1)** scales how wild those draws are and turns on drunk behaviour:

| Effect | Şeref, T = 0.15 | Pushistov, T = 0.85 |
|---|---|---|
| Stride length spread | ±4% | ±30% |
| Step width spread | ±2 cm | ±18 cm, sometimes crossing over |
| Step timing spread | ±3% | ±35%, with hesitations |
| Heading | steady, small corrections | drifts in a random walk; he leans and then follows the lean |
| Body lean | small, upright | large and late, chasing his balance |
| Stumble chance per step | none | about 12%: a quick catch step and arms out |
| Arm swing | even | uneven, sometimes flung out wide |
| Head | steady, looks around now and then | lolls with spring lag |
| Running | clean jog | a lurching run that falls back to a stagger |

- **Balance model for the drunk walk:** a simple inverted pendulum. When the body's lean gets past the support foot, the next foot is placed under it. That is why a drunk walk zig-zags and catches itself, instead of just shaking.
- **Walls:** the walker uses the same collision queries as the player (`06-queries.js`), so neither figure clips through walls or pillars. A stagger into a wall becomes a shoulder bump and a turn away.

### 4. Where they show up (`level0/app/16-people.js`, new)

Defaults chosen (change any of them by saying so):

- **Şeref:** now and then seen at the far end of a corridor, walking calmly across, or around a corner, in the Kane Pixels style. He walks away if you get close, and never runs at you.
- **Pushistov:** rarer, deeper in the maze. He stumbles along his own path and doesn't chase you.
- **Sound:** soft footsteps through the existing synth (`feel/audio.js`), louder as they get nearer. Pushistov's are muffled and uneven.
- **Setting:** "People in the halls" (on by default), next to the breadcrumb settings.
- They don't appear in the tour, so the tour golden stays identical.

### 5. Checks

- `tools/level0/people-check.js`, new:
  - replays seeded walks;
  - feet don't slide more than 1 cm while planted;
  - no clipping into walls;
  - Şeref's path stays smooth;
  - Pushistov's heading wander and stumble rate land in their target ranges;
  - two seeds give different walks.
- Regular checks: `engine.js --check`, `page-check.py`, and the tour golden (unchanged).
- `?bench` frame time with one figure on screen.
- Visual: still shots and short GIFs on the board for every phase, judged by eye against the photo and the stills before anything is called done.

## Phases

| # | Phase | Done when |
|---|---|---|
| 1 | **Model Şeref**: skeleton, shapes and materials from the photo; figure tracing, depth and shadow in the renderer; standing in a test room | front, side and back shots on the board next to the photo look like him and lit like the room |
| 2 | Şeref's walk and run, T = 0.15 | GIFs look calm and natural; people-check passes |
| 3 | Model Pushistov: fur, apple, blood | shots next to the 2012 still and the achievement art |
| 4 | Pushistov's drunk walk and run, T = 0.85 | GIFs read as a drunk man's walk, catches included; people-check passes |
| 5 | Put both in the maze: wander, sound, setting | seen around corners in real roam, no errors |
| 6 | Speed, docs, release | bench within budget; engine, page and golden checks pass; sw bumped; live |
