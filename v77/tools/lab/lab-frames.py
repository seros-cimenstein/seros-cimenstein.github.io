#!/usr/bin/env python3
"""Landmark frames of the /?lab building, for the lab visual critic.

Serve the repo first (python3 -m http.server 8417 --bind 127.0.0.1), then:
  python3 tools/lab/lab-frames.py --seed N [--base http://127.0.0.1:8417/] [--out /tmp/lab-frames]
Python Playwright drives /usr/bin/chromium headless (the bundled builds do not launch here).
It opens lab.html?seed=N, reads __lab.world.debug.landmarks() (poses from the site plan and
epoch-0 plans only), and for each pose bakes the cells around it, teleports (feet at the pose's
height: a deck pose stands on the deck), looks, steps 90 frames and grabs the canvas. Writes
frames-<seed>.png, a 4 x 2 grid in the order below; a landmark the building does not have is a
labelled blank tile. Exits 1 on any console error or a body whose feet end more than 5 cm off
its pose's height.
"""
import argparse
import asyncio
import base64
import os
import sys

from playwright.async_api import async_playwright

CHROMIUM = '/usr/bin/chromium'
NAMES = ['spawn', 'spine', 'lobbyFloor', 'mezzanine', 'finger', 'datumStair', 'boundaryDoor', 'deepRoom']
VIEW = {'width': 960, 'height': 600}
TILE_W, TILE_H, LABEL = 480, 300, 22
FRAMES = 90

# One pose: bake everything wanted around it, teleport (feet height y) onto the laid-out cells,
# look, step the frames, and read the canvas in the same task as the last render (the WebGL
# buffer is not preserved).
SHOOT = '''(p) => {
  const lab = window.__lab;
  lab.world.debug.bakeAround(p.x, p.z);
  lab.teleport(p.x, p.z, p.yawDeg, p.y);
  lab.look(p.yawDeg, p.pitchDeg);
  let s = null;
  for (let k = 0; k < %d; k++) s = lab.frame(1 / 60);
  return { url: document.getElementById('view').toDataURL('image/png'), feetY: s.feetY, x: s.x, z: s.z };
}''' % FRAMES

# 4 x 2 contact sheet drawn on a 2D canvas in the page: no image library needed.
SHEET = '''async ({ shots, tw, th, lh }) => {
  const c = document.createElement('canvas');
  c.width = 4 * tw; c.height = 2 * (th + lh);
  const g = c.getContext('2d');
  g.fillStyle = '#151515'; g.fillRect(0, 0, c.width, c.height);
  g.font = '15px monospace'; g.textBaseline = 'middle';
  for (let k = 0; k < shots.length; k++) {
    const s = shots[k], x = (k % 4) * tw, y = Math.floor(k / 4) * (th + lh);
    if (s.url) {
      const im = new Image();
      im.src = s.url;
      await im.decode();
      g.drawImage(im, x, y + lh, tw, th);
    } else {
      g.fillStyle = '#262626'; g.fillRect(x + 2, y + lh + 2, tw - 4, th - 4);
      g.fillStyle = '#8a8a8a'; g.fillText('not in this building', x + 12, y + lh + th / 2);
    }
    g.fillStyle = '#f0f0f0';
    g.fillText(s.label, x + 8, y + lh / 2);
  }
  return c.toDataURL('image/png');
}'''


async def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--seed', type=int, default=19961123)
    ap.add_argument('--base', default='http://127.0.0.1:8417/')
    ap.add_argument('--out', default='/tmp/lab-frames')
    a = ap.parse_args()
    base = a.base if a.base.endswith('/') else a.base + '/'
    errors = []
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(executable_path=CHROMIUM, headless=True,
                                           args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        try:
            ctx = await browser.new_context(viewport=VIEW, service_workers='block')
            page = await ctx.new_page()
            page.on('console', lambda m: m.type == 'error' and errors.append(m.text))
            page.on('pageerror', lambda e: errors.append(str(e)))
            await page.goto(f'{base}lab.html?seed={a.seed}', wait_until='load')
            await page.wait_for_function("window.__lab && document.documentElement.classList.contains('lab-ready')", timeout=60000)
            poses = {p['name']: p for p in await page.evaluate('__lab.world.debug.landmarks()')}
            shots = []
            for name in NAMES:
                p = poses.get(name)
                if not p:
                    shots.append({'label': f'{name}: missing', 'url': None})
                    continue
                s = await page.evaluate(SHOOT, p)
                label = f"{name}  ({p['x']:.1f}, {p['z']:.1f})  y {s['feetY']:.2f}  yaw {p['yawDeg']:.0f}"
                shots.append({'label': label, 'url': s['url']})
                print(f"{name}: pose ({p['x']:.2f}, {p['z']:.2f}, y {p['y']:.2f}) yaw {p['yawDeg']:.0f} pitch {p['pitchDeg']:.0f}"
                      f" -> body ({s['x']:.2f}, {s['z']:.2f}) feet {s['feetY']:.2f}")
                if abs(s['feetY'] - p['y']) > 0.05:
                    errors.append(f"pose {name}: feet {s['feetY']:.2f} m, pose wants {p['y']:.2f} m")
            url = await page.evaluate(SHEET, {'shots': shots, 'tw': TILE_W, 'th': TILE_H, 'lh': LABEL})
            os.makedirs(a.out, exist_ok=True)
            path = os.path.join(a.out, f'frames-{a.seed}.png')
            with open(path, 'wb') as f:
                f.write(base64.b64decode(url.split(',', 1)[1]))
            print(f'wrote {path} ({sum(1 for s in shots if s["url"])}/{len(NAMES)} landmarks)')
        finally:
            await browser.close()
    if errors:
        for e in errors:
            print('FAIL:', e)
        sys.exit(1)
    print('FRAMES ok: 0 console errors')


if __name__ == '__main__':
    asyncio.run(main())
