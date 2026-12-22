<div align="center">

<img src="docs/logo.svg" width="84" alt="Level 0 doorway logo">

# Portfolio: Şeref Çimen

**Walk through Backrooms Level 0 to read my CV and see what I’ve built.**

At `/`, scroll through a software-rendered office with my name, availability, CV, contact links, featured projects and profile on its walls. The same content is available without the walk.

[Visit the portfolio](https://seros-cimenstein.github.io/) · [Download the CV (PDF)](Seref_Cimen_CV.pdf)

![HTML](https://img.shields.io/badge/HTML-static-e34f26?logo=html5&logoColor=white) ![CSS](https://img.shields.io/badge/CSS-local-663399?logo=css&logoColor=white) ![JavaScript](https://img.shields.io/badge/JavaScript-vanilla-f7df1e?logo=javascript&logoColor=black)

<img src="docs/screenshots/level-0.jpg" width="820" alt="Room 0 in Walk mode, with Şeref Çimen’s name, CV download and contact links on the yellow office wall">

<sub>Room 0 in Walk mode, captured from this site running locally. The portfolio content is real; the office is rendered in the browser.</sub>

</div>

---

## What you get

**Selected work**<br>
Follow the Work sign to browse project cards on the wall. Profile and Contact have signs of their own.

<img src="docs/screenshots/selected-work.jpg" width="820" alt="The first project card in Room 1, with a photo from the HORUS simulation">

<sub>Actual portfolio card. It uses the site's existing Gazebo simulation frame, which shows simulated people.</sub>

## Ways to visit

| Mode | What to do |
|---|---|
| **Walk** | Scroll to follow the tour, or jump to sections with **Work**, **Profile** and **Contact**. Drag to look around. |
| **Still** | Use the mode button to read without the moving tour. Still starts by default if the device requests reduced motion or data saving. |
| **Roam** | Use **Roam** or **WASD** to leave the tour and explore. Past the CV rooms, dark ways out lead into a generated building. **Esc** returns to the tour; **V** switches the VHS effect off or on. |

## How it works

The portfolio is plain HTML, CSS and JavaScript: no build step, no frameworks, and no fonts or scripts from other servers. A software ray caster draws the CV rooms, and the tour uses the same camera to place the papers on the walls. Beyond them, Roam walks into a procedurally generated building drawn by a hand-written WebGL2 renderer; without WebGL2 the ways out stay closed and the tour is unchanged. If the ray caster cannot start, the same content appears in a CSS room.

```mermaid
flowchart LR
  you(("You<br/>open the site"))
  page(("Portfolio<br/>static page<br/>loads the content"))
  you -->|"visit Level 0"| page
  route(("Tour camera<br/>scroll position<br/>sets the view"))
  page -->|"start Walk mode"| route
  you -->|"scroll or jump"| route
  render(("Ray caster<br/>Level 0<br/>draws the room"))
  route -->|"camera pose"| render
  walls(("Wall panels<br/>CV and projects<br/>follow the camera"))
  route -->|"camera pose"| walls
```

## Quick start

From the repository root, serve the files with Python 3:

```sh
python3 -m http.server 8417 --bind 127.0.0.1
# the walk:   http://127.0.0.1:8417/
```

Any static file server works, including hosting in a subdirectory: every path is relative.

## Development checks

<details>
<summary>Commands and expected results</summary>

Run from the repo root. The results in the comments are the expected results, not a report from a fresh run.

```sh
for f in shared/*.js level0/*/*.js sw.js tools/lib/*.js tools/level0/*.js; do
  node --check "$f" || exit 1
done
node tools/lib/engine.js --check             # ENGINE ok: inline engine list matches the manifests
node tools/level0/golden.js --check tour     # GOLD ok: 52 poses, 104 images identical (the CV tour)
node tools/level0/ceiling-check.js
node tools/level0/surface-check.js           # "ok": true
node tools/level0/people-check.js            # the Sleeper's walk and posed body
node tools/level0/sleeper-runtime-check.js
node tools/level0/gait-check.js              # 13/13
node tools/level0/vhs-check.js               # 6/6

# The generated building (Node; each starts at seed 42, most take --seed N --seeds COUNT)
node tools/level0/world-determinism.js       # same bytes in any order, in Node, Chromium's worker and Firefox
node tools/level0/world-solid.js             # no floor above its ceiling, no paper walls, nothing floating
node tools/level0/world-seams.js             # tiles and districts agree along shared edges
node tools/level0/world-walk.js              # the roam body up and down every stair, ladder, drop and chute
node tools/level0/world-scale.js             # room sizes, ceiling bands, solid share
node tools/level0/world-eye.js               # what the eye sees changes every 150–360 s, another floor in sight at most 15% of the time
node tools/level0/world-reveal.js            # small rooms that open into deep ones
node tools/level0/world-views.js             # seeing a room again from above
node tools/level0/world-variety.js           # at most 2% of neighbouring districts look alike
node tools/level0/world-pacing.js            # time between structures
node tools/level0/world-light.js             # fixtures on the grid, no light through walls
node tools/level0/world-fixtures.js          # doors, rails, ladders and signs fit
node tools/level0/world-headers.js           # world-headers ok: 0 violations
node tools/level0/world-budget.js            # ok world-budget: 20k tris, 24k verts, 1 MiB/tile, far p95 x4 <= 300 ms
node tools/level0/world-changes.js           # rooms change only out of sight and stay walkable
node tools/level0/world-people.js            # WORLD people ok
node tools/level0/world-map.js               # world-map ok: sketch map sheets in ~/.cache/level0/world-map
node tools/level0/world-looks.js             # world-looks ok: classic 100% while the other looks are off
node tools/level0/world-sheet.js --seed 42 --out DIR  # plan, sections and eye views as PNGs

# The WebGL2 renderer (headless Chromium)
node tools/level0/gl-smoke.js                # GL smoke ok
node tools/level0/gl-parity.js               # GL parity ok: 3 mm tolerance
node tools/level0/gl-cracks.js               # GL cracks ok: 0 marker pixels
node tools/level0/gl-figures.js
node tools/level0/gl-shots.js --check        # GL GOLD ok: 4 poses, identical
node tools/level0/seam-check.js              # the switch in each way out does not show
node tools/level0/roam-world2.js             # a real round trip from the CV rooms and back
python3 -m http.server 8417 &                 # then:
python3 tools/page/page-check.py             # PAGE ok: N checks (Playwright, /usr/bin/chromium)
```

</details>

## Project layout

- `index.html`: all content; the inline `<head>` script picks Walk or Still and loads the engine (`?bench` adds the test hooks).
- `page/styles.css`: the CSS room (used without the renderer), plus the `html.world` (walk) and `html.still` rules.
- `sw.js`: removes the offline cache and service worker that earlier versions installed; nothing registers it.
- `level0/app/`: the walk: route, panel projection, free roam, modes and HUD.
- `level0/app/01-collar.js`: the collar of ways out around the CV rooms, the saved walk and return visits.
- `shared/arch.js`: seed hashing, the looks' material presets and the ray caster's cell coordinates. Load it first.
- `level0/render/`: the ray-casting renderer for the CV rooms and the collar; no DOM access.
- `level0/world/`: the generated building beyond the collar: regions, districts, rooms, joins, built-in parts, lights, the span table, meshes, light bakes and the rooms that change unseen. Runs in a Web Worker and in Node.
- `level0/gl/`: the hand-written WebGL2 renderer for Roam, including the VHS shader both worlds share.
- `level0/feel/audio.js`: synthesized free-roam sound.
- `level0/feel/vhs.js`: the camcorder post pass for free roam (VHS look; V switches it off).
- `shared/gait.js`: the free-roam body's motion (footfalls, sway, nod, landing, take-off), varied stride by stride; no DOM access.
- `level0/feel/body.js`: the free-roam body in the stacked building (stairs, ladders, chutes, falls, jump, crouch); no DOM access. `body-world.js`, `body-world-spans.js` and `body-router.js` answer its questions in the CV rooms, beyond the collar, and across the switch between them.
- `shared/figure.js`, `shared/ragdoll.js`: the Sleeper's body and his physics walk ([PEOPLE.md](docs/PEOPLE.md)).
- `tools/`: development checks and benches; not linked from the site.

Project anatomy and load order: [MAP.md](MAP.md).

Design notes and benches: [ENGINEERING.md](docs/ENGINEERING.md). Biomes: [BIOMES.md](docs/BIOMES.md).
