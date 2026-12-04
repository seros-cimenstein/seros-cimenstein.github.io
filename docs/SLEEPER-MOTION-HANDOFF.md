# Sleeper motion: proposals and where things stand (handoff, 2026-12-04)

Read this first in a fresh session about the Sleeper's walk. Taste rules for him live in `docs/TASTE.md` (drunk like Pushistov, upright, never falls or sits, feet land heel first, fore-and-aft bob, randomness changes his choices not his joint limits).

## State right now

- **Live:** v82 on `main` (commit `cf5a704`), also on branch `level0/procedural-kane-a24`. The live walker is still the hand-built v64-line walker in `shared/stride.js`, driven by `level0/app/16-people.js`.
- **v81** (`1c79031`): slower moods (shuffle 0.18–0.30, amble 0.30–0.50, lurch 0.55–0.75, run 1.00–1.30 m/s, run about 1 mood in 30). Below 0.9 m/s steps stretch up to 1.6x, and balance noise (sway, foot misplacement, step jitter, stumbles) eases to 15 % at 0.2 m/s (`byB`, `w.calm` in stride.js). Reason: a drunk walker had a floor of ~0.45 m/s path speed at 2.4 steps/s whatever he was asked.
- **v82** (`cf5a704`): slow feet no longer snap. Below 0.9 m/s (`w.slow`), a catch-cut swing takes at least 0.3 s from lift-off and 0.2 s to come down, and the swing foot eases toward the balance's moving aim at ~10/s. At an amble: swings under 0.2 s went 26 % to 0 %, fastest tenth of swings 6.3 to 4.4 m/s peak. At pace unchanged (applying it there made legs cross past the 3 cm check).
- **Known, not fixed:** at slow speeds his legs overlap a little: about 3.9 cm past standing vs the 3 cm limit (v80 had 3.8, v81 4.6). `tools/level0/people-check.js` never caught it because its leg-crossing check only walks him at 1.0 m/s.
- **Uncommitted, not mine to drop:** `shared/ragdoll.js` (+421 lines) is the unfinished option 2 physics walk (below). Untracked `v77/` folder is an old snapshot. Both were left out of every commit.
- These v81/v82 changes are patches to the old walker, i.e. option 3, which the last proposal advised against.

## The decision: three options (Dec 4, 08:09)

The user said the animation still looked very bad. Answer: stop tuning the hand-built walk.

1. **Real captured motion plus our randomness** (recommended then).
   - Real drunk-walk recordings: Mixamo (free drunk walk, stagger, drunk idle) and the CMU motion capture library (free for any use).
   - Map onto his 21-joint skeleton.
   - Our layer on top: each step picks a different clip and blends; timing and step length vary; feet lock to the floor; stumbles and catch steps still come from his balance.
   - Pro: looks real from day one; per-step mixing stops repetition. Con: breaks the "procedural, no clips" rule; clips become raw material.
2. **Physics walking, like GTA IV's Euphoria. THE USER PICKED THIS ("2").**
   - He walks as a ragdoll with muscles; balance keeps him up. The ragdoll code already does this for sitting and getting up.
   - Pro: truest stagger. Con: hard and slow to tune; may fall or jitter a long time before it looks good.
3. **Keep patching the current walker.** "Not worth it. We've done that from v64 to v80."

Steps to do before any code:
- Get 1–2 reference clips (Pushistov, or a real drunk walk).
- Ask what bugs the user most: legs, arms, upper body, speed, stiffness.
- Build a side-by-side video, reference vs him, same camera. Judge every change on that video, not on stills or check numbers.

## Option 2 progress (session 01a23d1d, stopped Dec 4 ~11:34, uncommitted in `shared/ragdoll.js`)

Built:
- A `walk(r, x, z, floorY, heading, T = 0.85)` mode on the ragdoll; `walkSub(r, world, inp)` per substep.
- Muscles pull joints toward targets (`pull`, `aim`, `kneeAt`); the stance foot has no inverse mass (the carpet holds it); `pinFeet`, `plant` (a foot eases flat from where it touched).
- Balance on a centre of mass he perceives a moment late (`HIST = 40` substeps of history): drunk-slow.
- Foot placement: forward by Raibert 1986 (where the CoM will be at touchdown plus half the next stance's travel plus a share of the speed error); sideways by Hof 2008 (just outside the capture point at touchdown). Stays on its own side of the stance ankle (`STEP_GAP 0.15`), no wider than `STEP_WIDE 0.42`, steps sooner when out of reach.
- `drawStep`: per-step timing, width, aim error, lift, landing, toe-out.
- `wander`: slow noise on sway x/z, heading, lean, roll, head.
- Slows into turns; `WALK_MAX 1.5` m/s; `ACC_MAX 90` m/s² muscle cap; `CATCH_DOWN 0.12`.

Where it stood:
- Stands, walks, turns (90° checked; 180° in-place was being worked on).
- Speed only ~40 % of what was asked.
- 5 of 24 random 60 s runs still fell.
- Drunk look too subtle: no catches registering yet.
- Arms read too wide from the front.
- Not wired into the game (`16-people.js` still drives `Stride`). The live Sleeper never uses the ragdoll; `tools/level0/sleeper-runtime-check.js` expects the old bench controls to do nothing.
- Note: the Sleeper's moods were later lowered (v81) to 0.18–1.30 m/s, well inside the physics walk's 1.5 m/s cap.

Next: side-by-side video against a reference clip, then fix the falls and the low speed, then wire it in place of `Stride` in `16-people.js`.

## Earlier proposals, oldest first

**Motion built from his real support** (Dec 2, 20:49; in `docs/PEOPLE.md` and TASTE.md)
- Every action starts from the pose he is actually in.
- Randomness changes his choices, never his joint limits or the weight his planted limbs carry.

**Physics-walking research** (Dec 3, 12:02; first time physics walking came up)
- He should look unsteady because his weight gets ahead of his feet, not because his joints shake. From across the room you should see which foot saved him, and that it was a little late.
- [SIMBICON](https://www.cs.ubc.ca/~van/papers/Simbicon.htm): joints keep trying to hold a pose while the body is pushed off it, so his heavy upper body can carry into a turn without the whole rig rotating in lockstep.
- [Generalized Biped Walking Control](https://www.cs.ubc.ca/~van/papers/2010-TOG-gbwc/): place the next foot from where the weight is going, not where it is.
- Suggested first test: a slow turn around a partition. Outside foot stays planted, chest carries too far, free foot takes a wide catch step. Beside a shaft, with no carpet for that wide step, he must slow or turn differently: same intent, different movement because the building changed.

**Getting the v73 drunkenness back** (Dec 3, 13:33). v73 (`4fd4984`) vs the walk live then, drunk 0.85, 6 seeds × 40 s:
- Sideways sway 11.7 vs 4.3 cm
- Wandering off his line 1.79 vs 0.23 m
- Heading spread 22° vs 2.5°
- Step timing spread 32 vs 13 %
- Stride length spread 42 vs 11 %
- Step width spread 23 vs 6 cm
- Stumbles 18 vs 0 per minute
- Research: sideways sway was the strongest drunk sign in a phone-sensor study ([Suffoletto 2020](https://www.jsad.com/doi/10.15288/jsad.2020.81.505)); uneven step timing rises after drinking ([Kao 2012](https://dl.acm.org/doi/pdf/10.1145/2370216.2370354), 3-person pilot). Pushistov is described as head lolling, half-conscious, little control of his limbs.
- Fix recommended and then built: use the rolled stride and heading again, weaken the ankle brake with drink, add the random sideways push back, bring back stumbles with a catch step and arms out, never a fall. Don't go back to v73 wholesale (it falls and sits); v64 (`897f092`) crossed its legs on 28 % of steps.

**Leg-crossing fixes** (Dec 3, 18:30). Picked A + C, B light, D as safety net; live since v77/v78.
- A: swing the leg around the planted one (bow out or in front), never through it.
- B: minimum ankle gap at landing (~14 cm), only the final spot.
- C: knees point outward as the ankles close in.
- D: final pass pushes only the knees apart if the thick leg shapes overlap.
- Causes found: step width could go negative, straight-line swing through the planted ankle, knees unaware of each other, thighs ~20 cm thick with fur.

**Drunk walk as an algorithm** (Dec 4, 07:55; research before the v79 foot-landing fix)
1. Body as a falling stick (inverted pendulum); each foot lands where it stops the fall: the capture point ([SIMBICON](https://www.cs.ubc.ca/~van/papers/Simbicon.htm), Euphoria).
2. Slow, weak balance: corrections 100–200 ms late and a bit too weak, so he overshoots and sways.
3. Slow smooth noise drifts heading and lean.
4. Random draws once per step, not per frame (David Rosen, [GDC 2014](https://www.gdcvault.com/play/1020583/Animation-Bootcamp-An-Indie-Approach); [Rune Johansen](https://runevision.com/thesis/)).
5. Placement error; a bigger miss starts a catch step; a stagger is a run of catch steps.
6. Drunk-gait numbers: wider steps, more toe-out, uneven rhythm, lots of sway.
7. One temperature dial: 0.15 sober, 0.85 drunk.
- The old walker had all seven; v79 added the missing landing (heel first, no downward speed, Winter 1992).

## Boards with films and charts

- http://127.0.0.1:7879/b/pushistov-drunk-walk (v64/v73/v76+ comparisons, leg-fix and bob GIFs, ankle chart)
- http://127.0.0.1:7879/b/sleeper-pushistov-silhouette-procedural-motion-v74
- http://127.0.0.1:7879/b/sleeper-movement-in-the-halls

## Checks to run after Sleeper motion changes

From the repo root:
- `node tools/level0/people-check.js` (98 checks; leg-crossing only at 1.0 m/s, see the known issue above)
- `node tools/level0/sleeper-support-check.js`
- `node tools/level0/sleeper-runtime-check.js`
- Bump `sw.js` VERSION and the matching line in `tools/page/page-check.py` for each release.

Past sessions to dig into with `archive`: `01a23d1d-ad85` (options, option 2 build), `01a23b9b-8d66` (physics research, v73 comparison), `01a23c3d-ea41` (v76, bob), `01a23857-9283` (support-based motion), `01a240b2-0a58` (this one: v81, v82).
