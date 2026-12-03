<div align="center">

<img src="docs/logo.svg" width="84" alt="Level 0 doorway logo">

# Portfolio: Şeref Çimen

**Walk through Backrooms Level 0 to read my CV and see what I’ve built.**

At `/`, scroll through a software-rendered office with my name, availability, CV, contact links, featured projects and profile on its walls. The same content is available without the walk.

[Visit the portfolio](https://seros-cimenstein.github.io/) · [Download the CV (PDF)](Seref_Cimen_CV.pdf)

![HTML](https://img.shields.io/badge/HTML-static-e34f26?logo=html5&logoColor=white) ![CSS](https://img.shields.io/badge/CSS-local-663399?logo=css&logoColor=white) ![JavaScript](https://img.shields.io/badge/JavaScript-vanilla-f7df1e?logo=javascript&logoColor=black) ![three.js](https://img.shields.io/badge/Lab-three.js-333333?logo=threedotjs)

<img src="docs/screenshots/level-0.jpg" width="820" alt="Room 0 in Walk mode, with Şeref Çimen’s name, CV download and contact links on the yellow office wall">

<sub>Room 0 in Walk mode, captured from this site running locally. The portfolio content is real; the office is rendered in the browser.</sub>

</div>

---

## What you get

<table>
<tr>
<td width="50%" valign="top">

**Selected work**<br>
Follow the Work sign to browse project cards on the wall. Profile and Contact have signs of their own.

<img src="docs/screenshots/selected-work.jpg" alt="The first project card in Room 1, with a photo from the HORUS simulation">

<sub>Actual portfolio card. It uses the site's existing Gazebo simulation frame, which shows simulated people.</sub>

</td>
<td width="50%" valign="top">

**The lab**<br>
Open `/?lab` to enter a separate WebGL building that follows the same architectural rules.

<img src="docs/screenshots/webgl-lab.jpg" alt="The lab’s camcorder view of fluorescent lights, carpet and an open room lined with pillars">

<sub>Captured in the actual lab; the building is generated, not filmed.</sub>

</td>
</tr>
</table>

## Ways to visit

| Mode | What to do |
|---|---|
| **Walk** | Scroll to follow the tour, or jump to sections with **Work**, **Profile** and **Contact**. Drag to look around. |
| **Still** | Use the mode button to read without the moving tour. Still starts by default if the device requests reduced motion or data saving. |
| **Roam** | Use **Roam** or **WASD** to leave the tour and explore. **Esc** returns to the tour; **V** switches the VHS effect off or on. |
| **Lab** | Go to `/?lab` to explore a separate three.js building with keyboard and mouse or touch controls. |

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
# the lab:    http://127.0.0.1:8417/?lab   (redirects to lab.html; a WebGL building on the same architectural language)
```

Any static file server works, including hosting in a subdirectory: the manifest and the service worker use relative paths only.

## Development checks

<details>
<summary>Commands and expected results</summary>

Run from the repo root. The results in the comments are the expected results, not a report from a fresh run.

```sh
for f in shared/*.js level0/*/*.js lab/*/*.js page/*.js sw.js tools/lib/*.js tools/level0/*.js tools/lab/*.mjs; do
  node --check "$f" || exit 1
done
node tools/lib/engine.js --check             # inline engine list matches the manifests
node tools/level0/golden.js --check          # GOLD ok: 60 poses, 152 images identical
node tools/level0/quantum-check.js
node tools/level0/quantum-integration.js
node tools/level0/gait-check.js              # 13/13
node tools/level0/vhs-check.js               # 6/6
node tools/level0/walk-check.js              # stairs, ladders, chutes, drops, jump and crouch through every structure
node tools/level0/surface-check.js           # "ok": true
node tools/level0/map-check.js               # MAP ok: 11/11 (deep-map experience metrics)
node tools/level0/map-sheet.js --seed 42     # topdown/frames/return PNGs in /tmp/map-sheet
node tools/level0/map-sheet.js --upper-return --seed 20261109  # walk the stair both ways and capture the same partition from both floors
node tools/lab/lab-check.mjs                 # LAB ok: 10/10 (lab building metrics)
node tools/lab/lab-sheet.mjs --seed 42       # lab plan PNG in /tmp/lab-sheet
python3 -m http.server 8417 &                 # then:
python3 tools/page/page-check.py             # PAGE ok: N checks (Playwright, /usr/bin/chromium)
python3 tools/lab/lab-frames.py --seed 42     # lab landmark frames in /tmp/lab-frames (same server)
```

</details>

## Project layout

- `index.html`: all content; the inline `<head>` script picks Walk or Still and loads the engine (`?bench` adds the test hooks).
- `page/styles.css`: the CSS room (used without the renderer), plus the `html.world` (walk) and `html.still` rules.
- `page/app.js`: install button and service worker registration.
- `sw.js`: network-first offline cache.
- `level0/app/`: the walk: route, panel projection, free roam, modes and HUD.
- `shared/arch.js`: shared site plan, circulation and depth pacing; also holds the deep seam contract and the lab's zone rules. Load it first.
- `level0/render/`: the ray-casting renderer; no DOM access.
- `level0/deep/`: the layout model for the yellow-wallpaper maze of empty rooms, passages and fluorescent fixtures.
- `lab.html`, `lab/`: the lab, a three.js building generated from the same language (`lab/planner/` plans it, `lab/scene/layout.js` lays out a cell, `lab/body/physics.js` walks it).
- `level0/feel/audio.js`: synthesized free-roam sound.
- `level0/feel/vhs.js`: the camcorder post pass for free roam (VHS look; V switches it off).
- `shared/gait.js`: the free-roam body's motion (footfalls, sway, nod, landing, take-off), varied stride by stride; no DOM access.
- `level0/feel/body.js`: the free-roam body in the stacked building (stairs, ladders, chutes, falls, jump, crouch); no DOM access.
- `tools/`: development checks and benches; not linked from the site.

Project anatomy and load order: [MAP.md](MAP.md).

Design notes and measurement history: [ENGINEERING.md](docs/ENGINEERING.md).
