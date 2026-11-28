# Portfolio: Şeref Çimen

A static personal site with the CV. The page at `/` is Level 0, a software-rendered Backrooms office you walk through by scrolling, with the name, availability, CV, contact links, featured projects and profile hung on its walls. Plain HTML, CSS and JavaScript: no build step, no frameworks, and no fonts or scripts from other servers.

## Run it

```sh
python3 -m http.server 8417 --bind 127.0.0.1
# the walk:   http://127.0.0.1:8417/
# the lab:    http://127.0.0.1:8417/?lab   (redirects to lab.html; a WebGL building on the same architectural language)
```

Any static file server works, including hosting in a subdirectory: the manifest and the service worker use relative paths only.

## Checks

Run from the repo root.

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

## Files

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
