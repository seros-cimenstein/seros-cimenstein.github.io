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
| **Roam** | Use **Roam** or **WASD** to leave the tour and explore. **Esc** returns to the tour; **V** switches the VHS effect off or on. |

## How it works

The portfolio is plain HTML, CSS and JavaScript: no build step, no frameworks, and no fonts or scripts from other servers. A software ray caster draws Level 0, and the tour uses the same camera to place the papers on the walls. If the renderer cannot start, the same content appears in a CSS room.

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
node tools/lib/engine.js --check             # inline engine list matches the manifests
node tools/level0/golden.js --check          # GOLD ok: 60 poses, 152 images identical
node tools/level0/quantum-check.js           # 86/86
node tools/level0/quantum-integration.js     # 28/28
node tools/level0/quantum-eviction.js
node tools/level0/storey-check.js            # 19/19
node tools/level0/boxiness.js
node tools/level0/ceiling-check.js
node tools/level0/biome-check.js             # v6 replay, territory coverage and fitted walks
node tools/level0/biome-material-check.js    # floor, facing walls, ceiling planes and sound
node tools/level0/people-check.js            # the Sleeper's walk and posed body
node tools/level0/sleeper-runtime-check.js
node tools/level0/gait-check.js              # 13/13
node tools/level0/vhs-check.js               # 6/6
node tools/level0/walk-check.js              # stairs, ladders, chutes, drops, jump and crouch through every structure
node tools/level0/surface-check.js           # "ok": true
node tools/level0/map-check.js               # MAP ok: 8/8 (deep-map experience metrics)
node tools/level0/map-sheet.js --seed 42     # topdown/frames/return PNGs in /tmp/map-sheet
node tools/level0/map-sheet.js --upper-return --seed 20261109  # walk the stair both ways and capture the same partition from both floors
python3 -m http.server 8417 &                 # then:
python3 tools/page/page-check.py             # PAGE ok: N checks (Playwright, /usr/bin/chromium)
```

</details>

## Project layout

- `index.html`: all content; the inline `<head>` script picks Walk or Still and loads the engine (`?bench` adds the test hooks).
- `page/styles.css`: the CSS room (used without the renderer), plus the `html.world` (walk) and `html.still` rules.
- `sw.js`: removes the offline cache and service worker that earlier versions installed; nothing registers it.
- `level0/app/`: the walk: route, panel projection, free roam, modes and HUD.
- `shared/arch.js`: shared site plan and depth pacing; also holds the deep seam contract. Load it first.
- `level0/render/`: the ray-casting renderer; no DOM access.
- `level0/deep/`: the layout model for the yellow-wallpaper maze of empty rooms, passages and fluorescent fixtures.
- `level0/feel/audio.js`: synthesized free-roam sound.
- `level0/feel/vhs.js`: the camcorder post pass for free roam (VHS look; V switches it off).
- `shared/gait.js`: the free-roam body's motion (footfalls, sway, nod, landing, take-off), varied stride by stride; no DOM access.
- `level0/feel/body.js`: the free-roam body in the stacked building (stairs, ladders, chutes, falls, jump, crouch); no DOM access.
- `shared/figure.js`, `shared/ragdoll.js`: the Sleeper's body and his physics walk ([PEOPLE.md](docs/PEOPLE.md)).
- `tools/`: development checks and benches; not linked from the site.

Project anatomy and load order: [MAP.md](MAP.md).

Design notes and benches: [ENGINEERING.md](docs/ENGINEERING.md). Biomes: [BIOMES.md](docs/BIOMES.md).
