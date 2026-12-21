#!/usr/bin/env python3
"""Browser bench for the Level 0 portfolio: A/B frame rate, idle, first still, rebuild and
transfer, under recorded machine conditions.

Python Playwright 1.58 drives /usr/bin/chromium headless (docs/ENGINEERING.md, Bench tooling; the
bundled ms-playwright builds do not launch here). It ports the instrumentation of
an earlier scout bench so its numbers are comparable in kind. tools/ is not linked from
the site.

Usage (repo root; the servers are plain `python3 -m http.server`):
  # tour poses, look poses and generated-world poses for the scenarios and golden tests
  python3 tools/page/bench.py --poses --cand http://127.0.0.1:8417/ [--base http://127.0.0.1:8418/]
  # A/B, interleaved ABAB, 3 repeats per side, medians, gate table, tools/results/A9.json
  python3 tools/page/bench.py --base http://127.0.0.1:8418/ --cand http://127.0.0.1:8417/ --label A9 --compare
  # A/A noise check (the same server on both sides)
  python3 tools/page/bench.py --base http://127.0.0.1:8418/ --cand http://127.0.0.1:8418/ --label aa --compare
  # hookless A/B against an export without window.__l0
  python3 tools/page/bench.py --base http://127.0.0.1:8419/ --cand http://127.0.0.1:8417/ --kinds walk,holdW
  # one side, a subset, a kill switch (D-16: becomes ?bench&off=heights)
  python3 tools/page/bench.py --cand http://127.0.0.1:8417/ --devices desktop --rates 6 --kinds walk --off heights

Scenarios (--kinds), each in a fresh incognito context,
loaded and settled at 1x before the CPU throttle (--rates) is switched on:
  walk     scrollTo(2600 scaled by scroll range against the desktop range), wait for the
           still, then scrollBy(0, 14) every 16 ms for 3 s (docs/ENGINEERING.md, Bench gates).
  holdW    press the visible [data-roam] button by coordinates (desktop .roam-btn, phone
           .dock-roam), then hold W for 3 s on the keyboard (as the scout did, phone too).
  midwalk  walk out through the first collar way out into the generated world, then
           __l0.roamTo the mid pose of tools/level0/poses.json (seed 20261109), hold
           W 3 s.                                                             (?bench)
  farwalk  the same at the far pose, which requests and bakes new tiles.     (?bench)
  pitched  the far pose at pitch -30 degrees, hold W 3 s.                  (?bench)
  seed     enter roam in the core, press the page's own "New seed" button (#seed-new,
           world.js seedBtn) with Math.random pinned for that call, so both sides get
           the same seed; the new-seed block is the click handler's synchronous time,
           the minimum over that click and two more first clicks in fresh contexts.
Every run also measures, at 1x right after load, the first still and an idle window,
and, after the scenario (throttle still on), another idle window. The world scenarios
enter the procedural world through the collar way out (a real walk), request the target
tile if it is not resident, then roamTo the fixed pose. New-world tile meshes and light
bakes arrive asynchronously from the WorldTiles worker; their event ms are recorded in
the result JSON (entryStream, poseStream, poseStreamMotion) as profile evidence. The
New seed click is preceded in the same task by a 150 ms busy-spin (WARM_SPIN_MS), so
that short one-off timing does not depend on how far the idle CPU clock fell during the
preceding quiet wait.

--compare judges the Standing gates of docs/ENGINEERING.md. The PERF-6x long-task row judges
the tasks after each run's opening frames (maxAfterAdaptMs): the opening frames are the 1 or 2
frames before the first one narrower than the window's first frame (drawn at the size the 1x cost
model left when the throttle came on; OPENING_MAX_FRAMES); none when no frame is narrower or the
first narrower frame comes later, and then maxAfterAdaptMs is the full-window longest task. It
passes iff cand's longest after the opening frames is
<= max(120 ms, BASE's), each side the maximum over its runs, and cand's full-window longest task
is <= max(250 ms, 2 x BASE's) (guard). The full-window longest task and the opening frames are
recorded and shown, otherwise report only. Result files record benchSha256, the sha256 of the
bench.py that ran.

Without --no-hook, ?bench is used when both sides' world.js contain the hook; the same URL
form is always used for both sides. Exit codes: 0 ok, 1 a gate failed or the session is too
noisy (--compare), 2 a run failed twice or the setup failed.
"""

import argparse
import asyncio
import datetime
import glob
import gzip
import hashlib
import os
import json
import math
import pathlib
import re
import statistics
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

from playwright.async_api import async_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
POSES_PATH = ROOT / 'tools' / 'level0' / 'poses.json'
RESULTS_DIR = ROOT / 'tools' / 'results'
CHROMIUM = '/usr/bin/chromium'

DEVICES = {
    'desktop': {'viewport': {'width': 1440, 'height': 900}, 'device_scale_factor': 1, 'is_mobile': False, 'has_touch': False},
    'phone': {'viewport': {'width': 390, 'height': 844}, 'device_scale_factor': 3, 'is_mobile': True, 'has_touch': True},
}
KINDS = ['walk', 'holdW', 'midwalk', 'farwalk', 'pitched', 'seed']
HOOK_KINDS = {'midwalk', 'farwalk', 'pitched'}
HOLD_KINDS = {'holdW', 'midwalk', 'farwalk', 'pitched'}
WORLD_KIND = {'midwalk': ('mid', 0), 'farwalk': ('far', 0), 'pitched': ('far', -30)}   # pose key, pitch
WALK_Y = 2600                  # desktop scroll target before the walk
QUIET_MS = 1000
MOTION_S = 3.0
DEFAULT_SEED = 20261109        # render/01-chunks.js:52 `let SEED = 20261109`
SEED_RANDOM = 0.123456789      # Math.random() during the bench's New seed click -> seed 530242871
KB = 1000                      # README "447 KB" is 447,252 B
# Busy-spin in the page right before each short timed one-off action (the New seed click),
# in the same task. After the bench's 1 s quiet waits the idle cores sit near 0.8 GHz
# (intel_pstate, powersave), and a 5-25 ms burst then runs partly before the clock ramps:
# same-build chunk crossings at 1x were bimodal, 6-23 ms without the spin and 5.3-7.4 ms
# with it (A2 investigation, tools/results/A2-findings.json).
WARM_SPIN_MS = 150
# PERF-6x long-task guard: the row also fails if cand's full-window longest task exceeds
# max(LT_GUARD_FLOOR_MS, LT_GUARD_FACTOR x BASE's), so a gross start hitch is not hidden by
# judging the tasks after the opening frames. It failed no recorded A/A pair
# (tools/results/A2-aa-lt-recheck.json), so it is gated.
LT_GUARD_FLOOR_MS = 250
LT_GUARD_FACTOR = 2
# The PERF-6x window opens with the 1-2 frames drawn at the width the 1x cost model left; they
# count as opening frames only when the first frame narrower than the window's first comes at
# index <= OPENING_MAX_FRAMES. Recorded 6x runs (tools/results/A2-aa-lt-recheck.json): 190 of the
# 191 inherited-wide opens had 1 or 2 such frames; the two already-narrow opens (constant width,
# then a mid-window dip) had 25 and 42; one run under load 3.7 had 5.
OPENING_MAX_FRAMES = 2

# ---------------------------------------------------------------- in-page instrumentation
# Counts as in the scout: moving frames = putImageData on canvas.world-canvas-fast (with its
# width), stills = putImageData on #scene, rAF calls, long tasks. Added: the moving frame's
# own ms from the #scene-perf text world.js writes right after that putImageData (read in a
# microtask, so after drawFast returns), and the camera eye of the last Level0.render call
# (world.js renders the moving frame just before uploading it), for the distance walked.
INIT = r"""(() => {
  if (window.__bench) return;
  const B = window.__bench = { fast: [], still: [], raf: 0, longtasks: [], firstStill: null, statusHiddenAt: null,
    eye: [null, null, null], stillAt: null, tiles: [], lights: [] };
  const put = CanvasRenderingContext2D.prototype.putImageData;
  CanvasRenderingContext2D.prototype.putImageData = function () {
    const r = put.apply(this, arguments);
    const c = this.canvas, t = performance.now();
    if (c.classList && c.classList.contains('world-canvas-fast')) {
      const f = [t, c.width, c.height, null, B.eye[0], B.eye[2]];
      B.fast.push(f);
      queueMicrotask(() => {
        const p = document.getElementById('scene-perf');
        const m = p && /moving (\d+)\D(\d+) \u00b7 ([\d.]+) ms/.exec(p.textContent);
        if (m && +m[1] === f[1] && +m[2] === f[2]) f[3] = +m[3];
      });
    } else if (c.id === 'scene') {
      B.still.push([t, c.width, c.height]);
      if (B.firstStill === null) {
        B.firstStill = t;
        queueMicrotask(() => { const s = document.getElementById('scene-status'); if (s && s.hidden) B.statusHiddenAt = performance.now(); });
      }
    }
    return r;
  };
  const raf = window.requestAnimationFrame;
  window.requestAnimationFrame = function (cb) { B.raf++; return raf.call(window, cb); };
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) B.longtasks.push([e.startTime, e.duration]); })
      .observe({ type: 'longtask', buffered: true });
  } catch (e) { B.longtaskError = String(e); }
  let L0;
  Object.defineProperty(window, 'Level0', {
    configurable: true, enumerable: true,
    get() { return L0; },
    set(v) {
      L0 = v;
      if (v && typeof v.render === 'function') {
        const render = v.render;
        v.render = function (t, e) { if (e) { B.eye[0] = e[0]; B.eye[1] = e[1]; B.eye[2] = e[2]; } return render.apply(this, arguments); };
      }
    },
  });
  let GL;
  Object.defineProperty(window, 'Level0GL', {
    configurable: true, enumerable: true,
    get() { return GL; },
    set(v) {
      GL = v;
      if (v && typeof v.frame === 'function') {
        const frame = v.frame;
        v.frame = function (o) {
          const r = frame.apply(this, arguments);
          if (r && o && o.sharp === false && o.eye) {
            B.eye[0] = o.eye[0]; B.eye[1] = o.eye[1]; B.eye[2] = o.eye[2];
            const c = document.getElementById('scene-gl'), t = performance.now();
            const f = [t, c ? c.width : 0, c ? c.height : 0, null, o.eye[0], o.eye[2]];
            B.fast.push(f);
            queueMicrotask(() => {
              const p = document.getElementById('scene-perf');
              const m = p && /moving (\d+)\D(\d+) \u00b7 ([\d.]+) ms/.exec(p.textContent);
              if (m && +m[1] === f[1] && +m[2] === f[2]) f[3] = +m[3];
            });
          }
          return r;
        };
      }
    },
  });
})();"""

COUNTERS_JS = """() => { const B = window.__bench, h = window.__l0;
  return { raf: B.raf, fast: B.fast.length, still: B.still.length,
    moving: document.documentElement.classList.contains('moving'),
    settled: h && typeof h.settled === 'function' ? !!h.settled() : null, now: performance.now() }; }"""

LOAD_JS = """() => { const B = window.__bench, s = document.getElementById('scene'), st = document.getElementById('scene-status');
  return { firstStillMs: B.firstStill && Math.round(B.firstStill), statusHiddenMs: B.statusHiddenAt && Math.round(B.statusHiddenAt),
    statusHiddenNow: st ? st.hidden : null, stillCanvas: s ? [s.width, s.height] : null, stillsAtLoad: B.still.length,
    rootClass: document.documentElement.className, scrollRange: document.documentElement.scrollHeight - innerHeight,
    longTasksAtLoad: B.longtasks.map((x) => Math.round(x[1])), longtaskError: B.longtaskError || null,
    hook: typeof window.__l0, seed: window.Level0 && window.Level0.seed ? window.Level0.seed() : null }; }"""

ARM_JS = """() => { const B = window.__bench, root = document.documentElement;
  B.stillAt = null;
  if (!B.mo) { B.mo = new MutationObserver(() => { if (B.stillAt === null && root.classList.contains('still')) B.stillAt = performance.now(); });
    B.mo.observe(root, { attributes: true, attributeFilter: ['class'] }); }
  return { rootClass: root.className, scrollY: scrollY, eye: B.eye.slice(), fastIndex: B.fast.length, now: performance.now() }; }"""

STATE_JS = """() => { const B = window.__bench, st = document.getElementById('scene-status');
  return { fast: B.fast, longtasks: B.longtasks, scrollY: scrollY, eye: B.eye.slice(), stillAt: B.stillAt,
    roamPressed: (document.querySelector('[data-roam]') || {}).ariaPressed || null, rootClass: document.documentElement.className,
    status: st && !st.hidden ? st.textContent : null, statusKind: st ? st.dataset.kind || null : null,
    perfText: (document.getElementById('scene-perf') || {}).textContent || null, now: performance.now() }; }"""

WALK_JS = """() => new Promise((res) => { const t0 = performance.now();
  const id = setInterval(() => { window.scrollBy(0, 14); const t = performance.now();
    if (t - t0 >= 3000) { clearInterval(id); res({ t0, t1: t }); } }, 16); })"""

ROAM_BTN_JS = """() => { const vis = [...document.querySelectorAll('[data-roam]')]
    .filter((b) => !b.hidden && b.getClientRects().length).map((b) => [b, b.getBoundingClientRect()])
    .filter(([b, r]) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth);
  if (!vis.length) return null;
  const [b, r] = vis[0];
  return { cls: b.className, x: r.left + r.width / 2, y: r.top + r.height / 2 }; }"""

BLUR_JS = """() => { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  const b = document.querySelector('[data-roam]');
  return { pressed: b ? b.getAttribute('aria-pressed') : null, roaming: document.documentElement.classList.contains('roaming'),
    bodyFocused: document.activeElement === document.body || document.activeElement === null, scrollY: scrollY }; }"""

SEED_JS = """([rnd, spin]) => { const b = document.getElementById('seed-new'), o = document.getElementById('seed-out');
  if (!b) return null;
  const before = o ? o.textContent : null, R = Math.random;
  const ts = performance.now();
  while (performance.now() - ts < spin) {}
  Math.random = () => rnd;
  const t0 = performance.now();
  try { b.click(); } finally { Math.random = R; }
  const t1 = performance.now();
  return { t0, t1, syncMs: t1 - t0, spinMs: t0 - ts, seedBefore: before, seedAfter: o ? o.textContent : null,
    roaming: document.documentElement.classList.contains('roaming') }; }"""

TIMINGS_JS = "() => (window.__l0 && window.__l0.timings ? JSON.parse(JSON.stringify(window.__l0.timings)) : null)"
ROAMTO_JS = "([x, z, yaw, pitch]) => window.__l0.roamTo(x, z, yaw, pitch)"
STREAM_SETUP_JS = """() => { const B = window.__bench;
  if (B.streamHooked) return true;
  B.streamHooked = true; B.tiles = []; B.lights = [];
  WorldTiles.onTile((e) => B.tiles.push([Math.round(performance.now()), Math.round(e.ms || 0), e.key]));
  WorldTiles.onLight((e) => B.lights.push([Math.round(performance.now()), Math.round(e.ms || 0), e.key]));
  return true; }"""
STREAM_READ_JS = """(reset) => { const B = window.__bench;
  const out = { tiles: B.tiles.slice(), lights: B.lights.slice() };
  if (reset) { B.tiles = []; B.lights = []; }
  return out; }"""
WORLD_READY_JS = """() => ({ missing: window.Level0GL && window.Level0GL.stats ? window.Level0GL.stats().missing : null,
  settled: window.__l0 && typeof window.__l0.settled === 'function' ? !!window.__l0.settled() : null })"""
ENTER_WORLD_JS = """async ([wayIndex, beyond]) => {
  const D = Math.PI / 180;
  const raf = () => new Promise((r) => requestAnimationFrame(r));
  const key = (code, down, fast) => document.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup',
    { code, shiftKey: !!fast, bubbles: true, cancelable: true }));
  const settle = async (maxMs) => { const t0 = performance.now();
    while (!__l0.settled() && performance.now() - t0 < maxMs) await raf();
    return __l0.settled(); };
  const way = Level0Seam.waysOut(Level0.seed())[wayIndex];
  if (!way) return { ok: false, error: 'no way out' };
  const pts = way.path.map((p) => [p.x / 4, p.z / 4]);
  if (!__l0.roamTo(pts[0][0], pts[0][1], 0, 0)) return { ok: false, error: 'roamTo mouth returned null' };
  await settle(30000);
  const walkTo = async (tx, tz, maxMs) => { const t0 = performance.now();
    while (performance.now() - t0 < maxMs) {
      const r = __l0.roam(), dx = tx - r.x, dz = tz - r.z;
      if (Math.hypot(dx, dz) < 0.28) return true;
      __l0.look(Math.atan2(dx, dz) / D, 0);
      await raf();
    }
    return false;
  };
  key('ShiftLeft', true, true); key('KeyW', true, true);
  let ok = true;
  for (const [x, z] of pts.slice(1)) if (!await walkTo(x, z, 15000)) { ok = false; break; }
  if (ok) {
    const [ax, az] = pts[pts.length - 2], [bx, bz] = pts[pts.length - 1];
    const len = Math.hypot(bx - ax, bz - az) || 1;
    if (!await walkTo(bx + (bx - ax) / len * beyond, bz + (bz - az) / len * beyond, 10000)) ok = false;
  }
  key('KeyW', false, true); key('ShiftLeft', false, true);
  await settle(30000);
  const r = __l0.roam();
  return { ok, x: +r.x.toFixed(3), z: +r.z.toFixed(3), feet: r.feet, yaw: +r.yaw.toFixed(2),
    side: Level0Seam.side(r.x, r.feet, r.z), generation: window.Level0GL ? Level0GL.generation() : null,
    stats: window.Level0GL ? Level0GL.stats() : null };
}"""
TILE_JS = """async ([x, z]) => {
  const raf = () => new Promise((r) => requestAnimationFrame(r));
  const tx = Math.floor(x / 32), tz = Math.floor(z / 32), band = 0;
  const key = WorldTiles.request(tx, tz, band, 0);
  const t0 = performance.now();
  while (performance.now() - t0 < 20000) {
    if (WorldTiles.get(key)) {
      WorldTiles.requestLight(key);
      return { ok: true, key, ms: Math.round(performance.now() - t0) };
    }
    await raf();
  }
  return { ok: false, key };
}"""


# ---------------------------------------------------------------- helpers
def now_iso():
    return datetime.datetime.now().astimezone().isoformat(timespec='seconds')


def read_sys(path):
    try:
        return pathlib.Path(path).read_text().strip()
    except OSError:
        return None


def cpu_freqs():
    """scaling_cur_freq of every CPU, kHz."""
    out = []
    for p in sorted(glob.glob('/sys/devices/system/cpu/cpu[0-9]*/cpufreq/scaling_cur_freq')):
        v = read_sys(p)
        if v and v.isdigit():
            out.append(int(v))
    return out


def conditions():
    """Machine conditions; the bench never changes any of them (D-20)."""
    try:
        profile = subprocess.run(['powerprofilesctl', 'get'], capture_output=True, text=True, timeout=5).stdout.strip() or None
    except (OSError, subprocess.SubprocessError):
        profile = None
    freqs = cpu_freqs()
    cf = '/sys/devices/system/cpu/cpu0/cpufreq/'
    ac = read_sys('/sys/class/power_supply/AC/online')
    return {
        't': now_iso(), 'profile': profile, 'governor': read_sys(cf + 'scaling_governor'),
        'driver': read_sys(cf + 'scaling_driver'), 'epp': read_sys(cf + 'energy_performance_preference'),
        'maxFreqKHz': int(read_sys(cf + 'scaling_max_freq') or 0) or None,
        'cpu0FreqKHz': int(read_sys(cf + 'scaling_cur_freq') or 0) or None,
        'meanFreqKHz': round(sum(freqs) / len(freqs)) if freqs else None,
        'acOnline': int(ac) if ac and ac.isdigit() else None,
        'loadavg': [round(x, 2) for x in os.getloadavg()],
    }


STABLE_KEYS = ('profile', 'governor', 'driver', 'epp', 'maxFreqKHz', 'acOnline')


def median(xs):
    xs = [x for x in xs if x is not None]
    return statistics.median(xs) if xs else None


def r1(x, n=1):
    return None if x is None else round(x, n)


def with_query(url, bench, off, on):
    if not bench:
        return url
    q = 'bench'
    if off:
        q += '&off=' + urllib.parse.quote(off, safe=',')
    if on:
        q += '&on=' + urllib.parse.quote(on, safe=',')
    return url + ('&' if '?' in url else '?') + q


def fetch(url, timeout=30):
    req = urllib.request.Request(url, headers={'Cache-Control': 'no-cache'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def has_hook(url):
    app = urllib.parse.urljoin(url, 'level0/app/')
    try:
        try:
            parts = json.loads(fetch(urllib.parse.urljoin(app, 'parts.json')))
        except urllib.error.HTTPError as e:
            if e.code != 404:
                raise
            return b'window.__l0' in fetch(urllib.parse.urljoin(url, 'world.js'))
        return any(b'window.__l0' in fetch(urllib.parse.urljoin(app, part)) for part in parts)
    except OSError as e:
        raise SystemExit(f'bench: cannot fetch Level 0 app scripts from {url}: {e}')


def xfer(url):
    """Raw and gzip (level 9, mtime 0) bytes of what a first visit loads: index.html, its
    stylesheet and every engine script of its inline list. None for a side without that list."""
    html = fetch(urllib.parse.urljoin(url, 'index.html'))
    m = re.search(rb'(\[[^\[\]]*\])\s*\.forEach\(function\s*\(f\)', html)
    if not m:
        return None
    entries = ['index.html', 'page/styles.css'] + [a.decode() for a in re.findall(rb"'([^']*)'", m.group(1))]
    gz = lambda b: len(gzip.compress(b, compresslevel=9, mtime=0))
    files = []
    for e in entries:
        body = html if e == 'index.html' else fetch(urllib.parse.urljoin(url, e))
        files.append({'entry': e, 'raw': len(body), 'gzip': gz(body), 'sha256': hashlib.sha256(body).hexdigest()[:16]})
    js = [f for f in files if f['entry'].endswith('.js')]
    return {
        'files': files,
        'totalRaw': sum(f['raw'] for f in files), 'totalGzip': sum(f['gzip'] for f in files),
        'jsGzip': sum(f['gzip'] for f in js), 'jsRaw': sum(f['raw'] for f in js), 'jsFiles': [f['entry'] for f in js],
    }


def load_poses():
    if not POSES_PATH.exists():
        raise SystemExit(f'bench: {POSES_PATH.relative_to(ROOT)} is missing; the world scenarios need it. '
                         'Run `python3 tools/page/bench.py --poses --cand http://127.0.0.1:8417/` first.')
    return json.loads(POSES_PATH.read_text())


def world_pose(poses, key, seed=DEFAULT_SEED):
    for p in poses.get('world', []):
        if p['seed'] == seed and p.get('key') == key:
            return p
    raise SystemExit(f'bench: tools/level0/poses.json has no world pose {key!r}, seed {seed}; rerun --poses')


# ---------------------------------------------------------------- page steps
async def counters(page):
    return await page.evaluate(COUNTERS_JS)


async def wait_quiet(page, hooked, quiet_ms=QUIET_MS, max_ms=30000):
    """rAF and write counts unchanged for quiet_ms, no html.moving, and __l0.settled() if hooked."""
    start = time.monotonic()
    last = await counters(page)
    since = time.monotonic()
    while (time.monotonic() - start) * 1000 < max_ms:
        await asyncio.sleep(0.1)
        c = await counters(page)
        if c['raf'] != last['raf'] or c['fast'] != last['fast'] or c['still'] != last['still'] or c['moving'] \
                or (hooked and c['settled'] is False):
            last, since = c, time.monotonic()
            continue
        if (time.monotonic() - since) * 1000 >= quiet_ms:
            return {'ok': True, 'waitedMs': round((time.monotonic() - start) * 1000)}
    return {'ok': False, 'waitedMs': round((time.monotonic() - start) * 1000)}


async def idle_window(page, seconds=3.0):
    a = await counters(page)
    await asyncio.sleep(seconds)
    b = await counters(page)
    return {'rafCalls': b['raf'] - a['raf'], 'movingWrites': b['fast'] - a['fast'],
            'stillWrites': b['still'] - a['still'], 'ms': round(b['now'] - a['now'])}


async def heap(cdp):
    h = await cdp.send('Runtime.getHeapUsage')
    return {'usedMB': round(h['usedSize'] / 1048576, 2), 'totalMB': round(h['totalSize'] / 1048576, 2)}


def tdelta(a, b):
    if not a or not b:
        return None
    out = {}
    for k in b:
        if isinstance(b[k], dict) and k in a:
            out[k] = {'n': b[k]['n'] - a[k]['n'], 'ms': round(b[k]['total'] - a[k]['total'], 2)}
            if 'chunks' in b[k]:
                out[k]['chunks'] = b[k]['chunks'] - a[k]['chunks']
    return out


def stream_summary(ev):
    """Summarise WorldTiles mesh/light worker events recorded by STREAM_SETUP_JS."""
    def side(rows):
        ms = [r[1] for r in rows]
        return {'n': len(ms), 'totalMs': sum(ms), 'medianMs': r1(median(ms), 2), 'maxMs': max(ms, default=None)}
    return {'tiles': side(ev.get('tiles', [])), 'lights': side(ev.get('lights', []))}


async def wait_world_ready(page, max_ms=45000):
    """Wait until the streamer has no missing tile near the pose and the app is settled."""
    start = time.monotonic()
    while (time.monotonic() - start) * 1000 < max_ms:
        st = await page.evaluate(WORLD_READY_JS)
        if st['settled'] and st['missing'] == 0:
            return {'ok': True, 'waitedMs': round((time.monotonic() - start) * 1000)}
        await asyncio.sleep(0.1)
    return {'ok': False, 'waitedMs': round((time.monotonic() - start) * 1000)}


async def press_roam(page, device):
    btn = await page.evaluate(ROAM_BTN_JS)
    if not btn:
        raise RuntimeError('no visible [data-roam] button')
    # Locator.click/tap would scroll the page first, and any scroll ends free roam.
    if device == 'phone':
        await page.touchscreen.tap(btn['x'], btn['y'])
    else:
        await page.mouse.click(btn['x'], btn['y'])
    await asyncio.sleep(0.05)
    st = await page.evaluate(BLUR_JS)
    if not st['roaming']:
        raise RuntimeError(f'roam button {btn["cls"]} did not start free roam: {st}')
    return {**btn, **st}


async def hold_w(page):
    t0 = await page.evaluate('performance.now()')
    await page.keyboard.down('KeyW')
    await asyncio.sleep(MOTION_S)
    t1 = await page.evaluate('performance.now()')
    await page.keyboard.up('KeyW')
    return t0, t1


def summarize(fast, longtasks, t0, t1):
    f = [x for x in fast if t0 <= x[0] <= t1]
    w = [x[1] for x in f]
    dips = sum(1 for i in range(1, len(w)) if w[i] < w[i - 1])
    span = f[-1][0] - f[0][0] if len(f) > 1 else 0
    lt = [[round(s - t0), round(d)] for s, d in longtasks if t0 <= s <= t1]
    ms = [x[3] for x in f if x[3] is not None]
    # The window opens with 1-2 frames at the size the 1x cost model left (the throttle comes on
    # while the still is shown): the opening frames are the frames before the first frame narrower
    # than the window's first frame, counted only when there are at most OPENING_MAX_FRAMES of them.
    # maxAfterAdaptMs is the longest task that starts after the last of them (PERF-6x judges it).
    # With no narrower frame, or a later one (a window that opened already narrow and dipped
    # mid-window), there are no opening frames (openingFrames 0) and maxAfterAdaptMs is maxMs.
    # firstNarrowerIndex and firstToMedian are recorded for audit only.
    narrower = next((i for i in range(1, len(w)) if w[i] < w[0]), None)
    adapt = narrower if narrower is not None and narrower <= OPENING_MAX_FRAMES else None
    after = f[adapt - 1][0] - t0 if adapt is not None else None
    lt_max = max((d for _, d in lt), default=0)
    return {
        'windowMs': round(t1 - t0), 'frames': len(f),
        'fpsWindow': r1(len(f) / ((t1 - t0) / 1000)) if t1 > t0 else None,
        'fpsIntervals': r1((len(f) - 1) / span * 1000) if span else None,
        'width': {'min': min(w), 'median': median(w), 'max': max(w), 'first': w[0], 'last': w[-1]} if w else None,
        'heights': sorted({x[2] for x in f})[:6],
        'dips': dips,
        'frameMs': {'median': r1(median(ms)), 'max': r1(max(ms)), 'n': len(ms)} if ms else None,
        'longTasks': {'count': len(lt), 'maxMs': lt_max, 'openingFrames': adapt or 0,
                      'firstNarrowerIndex': narrower, 'firstToMedian': round(w[0] / median(w), 3) if w else None,
                      'openingEndMs': round(after) if after is not None else None,
                      'maxAfterAdaptMs': lt_max if after is None else max((d for s, d in lt if s > after), default=0),
                      'list': lt},
        'widthSeq': w[:200], 'msSeq': ms[:200],
    }


def travel(eye0, fast_after, eye1, t1):
    """Camera path length and net displacement (x/z metres) from the arm point to the
    still after the motion, plus `stalled` (under 0.2 m in the last second of the window)."""
    pts = []
    if eye0 and eye0[0] is not None:
        pts.append((eye0[0], eye0[2]))
    pts += [(x[4], x[5]) for x in fast_after if x[4] is not None]
    if eye1 and eye1[0] is not None:
        pts.append((eye1[0], eye1[2]))
    if len(pts) < 2:
        return None
    path = sum(math.dist(pts[i - 1], pts[i]) for i in range(1, len(pts)))
    last = [(x[4], x[5]) for x in fast_after if x[4] is not None and t1 - 1000 <= x[0] <= t1]
    stalled = len(last) >= 3 and math.dist(last[0], last[-1]) < 0.2
    return {'pathM': round(path, 2), 'netM': round(math.dist(pts[0], pts[-1]), 2), 'stalled': stalled,
            'start': [round(v, 3) for v in pts[0]], 'end': [round(v, 3) for v in pts[-1]]}


async def new_page(browser, device, errors):
    ctx = await browser.new_context(**DEVICES[device])
    await ctx.add_init_script(INIT)
    page = await ctx.new_page()
    page.on('console', lambda m: errors.append({'type': 'console', 'text': m.text[:300]}) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append({'type': 'pageerror', 'text': str(e)[:300]}))
    cdp = await ctx.new_cdp_session(page)
    await cdp.send('Network.enable')
    await cdp.send('Network.setBypassServiceWorker', {'bypass': True})
    await cdp.send('Emulation.setCPUThrottlingRate', {'rate': 1})
    await page.bring_to_front()
    return ctx, page, cdp


async def seed_first_click(browser, spec):
    """syncMs of a first New seed click in a fresh context: the seed run's steps without its
    idle windows (load, quiet, roam by the button, quiet, throttle, warm spin and click)."""
    ctx, page, cdp = await new_page(browser, spec['device'], [])
    try:
        await page.goto(spec['url'], wait_until='load', timeout=60000)
        await wait_quiet(page, spec['hooked'])
        await press_roam(page, spec['device'])
        await wait_quiet(page, spec['hooked'])
        await cdp.send('Emulation.setCPUThrottlingRate', {'rate': spec['rate']})
        await asyncio.sleep(0.2)
        s = await page.evaluate(SEED_JS, [SEED_RANDOM, WARM_SPIN_MS])
        if not s:
            raise RuntimeError('no #seed-new button')
        return s['syncMs']
    finally:
        await ctx.close()


async def run_once(browser, spec, poses):
    """One scenario run; returns its record (raises on failure)."""
    device, kind, rate, hooked = spec['device'], spec['kind'], spec['rate'], spec['hooked']
    out = {'ok': False}
    errors = []
    ctx, page, cdp = await new_page(browser, device, errors)
    try:
        await page.goto(spec['url'], wait_until='load', timeout=60000)
        settle = await wait_quiet(page, hooked)
        load = await page.evaluate(LOAD_JS)
        if hooked and load['hook'] != 'object':
            raise RuntimeError(f'window.__l0 is {load["hook"]} at {spec["url"]}')
        out['load'] = {**load, 'settle': settle, 'heap': await heap(cdp)}
        out['idleLoad'] = await idle_window(page)
        t_start = await page.evaluate(TIMINGS_JS) if hooked else None

        if kind == 'walk':
            y = WALK_Y if device == 'desktop' else round(WALK_Y * load['scrollRange'] / spec['deskRange'])
            out['startY'] = y
            await page.evaluate(f'window.scrollTo(0, {y})')
            out['preSettle'] = await wait_quiet(page, hooked)
        elif kind in ('holdW', 'seed'):
            out['roamBtn'] = await press_roam(page, device)
            out['preSettle'] = await wait_quiet(page, hooked)
        else:
            key, pitch = WORLD_KIND[kind]
            pose = world_pose(poses, key)
            out['pose'] = {k: pose[k] for k in ('name', 'key', 'seed', 'x', 'z', 'yaw', 'freeRunM', 'floor', 'ceiling', 'zone')} | {'pitch': pitch}
            await page.evaluate(STREAM_SETUP_JS)
            out['entry'] = await page.evaluate(ENTER_WORLD_JS, [0, 3.0])
            if not out['entry'].get('ok') or out['entry'].get('side') != 'new':
                raise RuntimeError(f'entry through collar way out failed: {out["entry"]}')
            out['entry']['settle'] = await wait_quiet(page, hooked, max_ms=60000)
            out['entry']['ready'] = await wait_world_ready(page)
            out['entryStream'] = stream_summary(await page.evaluate(STREAM_READ_JS, True))
            res = await page.evaluate(TILE_JS, [pose['x'], pose['z']])
            if not res.get('ok'):
                raise RuntimeError(f'world tile for pose not resident: {res}')
            out['tilePrefetch'] = res
            t_a = await page.evaluate(TIMINGS_JS)
            got = await page.evaluate(ROAMTO_JS, [pose['x'], pose['z'], pose['yaw'], pitch])
            if not got:
                raise RuntimeError('__l0.roamTo returned null (pose tile not resident or Still mode)')
            out['roamTo'] = got
            out['teleport'] = tdelta(t_a, await page.evaluate(TIMINGS_JS))
            out['ready'] = await wait_world_ready(page)
            out['preSettle'] = await wait_quiet(page, hooked, max_ms=60000)
            out['poseStream'] = stream_summary(await page.evaluate(STREAM_READ_JS, True))

        await cdp.send('Emulation.setCPUThrottlingRate', {'rate': rate})
        await asyncio.sleep(0.2)
        arm = await page.evaluate(ARM_JS)
        t_m0 = await page.evaluate(TIMINGS_JS) if hooked else None

        if kind == 'walk':
            w = await page.evaluate(WALK_JS)
            t0, t1 = w['t0'], w['t1']
        elif kind == 'seed':
            s = await page.evaluate(SEED_JS, [SEED_RANDOM, WARM_SPIN_MS])
            if not s:
                raise RuntimeError('no #seed-new button')
            t0, t1 = s['t0'], s['t0'] + MOTION_S * 1000
            await asyncio.sleep(MOTION_S)
        else:
            t0, t1 = await hold_w(page)
        mid = await page.evaluate(STATE_JS)
        out['postSettle'] = await wait_quiet(page, hooked, max_ms=60000)
        end = await page.evaluate(STATE_JS)
        fast_after = [x for x in end['fast'] if x[0] >= t0]
        m = summarize(end['fast'], end['longtasks'], t0, t1)
        root_after = end['rootClass'].split()
        auto_still = 'still' in root_after and 'still' not in arm['rootClass'].split()
        m.update({
            'startY': arm['scrollY'], 'endY': mid['scrollY'], 'scrollDelta': mid['scrollY'] - arm['scrollY'],
            'rootBefore': arm['rootClass'], 'rootClass': mid['rootClass'], 'rootAfter': end['rootClass'],
            'autoStill': auto_still, 'stillAtMs': round(end['stillAt'] - t0) if end['stillAt'] is not None else None,
            'status': mid['status'] or end['status'], 'statusKind': mid['statusKind'], 'roamPressed': mid['roamPressed'],
            'travel': travel(arm['eye'], fast_after, end['eye'], t1),
            'framesAfterWindow': len([x for x in fast_after if x[0] > t1]),
        })
        if kind == 'seed':
            lt = [[round(st - t0), round(d)] for st, d in end['longtasks'] if t0 - 1000 <= st <= t1]
            # Long tasks holding the click, less the bench's own warm spin in the same task.
            over = [round(d - s['spinMs']) for st, d in end['longtasks'] if st <= s['t1'] and st + d >= t0]
            m['seed'] = {**s, 'longTasks': lt, 'blockMs': round(max([s['syncMs']] + over), 2)}
        out['motion'] = m
        out['idle'] = await idle_window(page)
        out['heapAfter'] = await heap(cdp)

        if hooked:
            t_m1 = await page.evaluate(TIMINGS_JS)
            out['timingsMotion'] = tdelta(t_m0, t_m1)
            if kind in WORLD_KIND:
                out['poseStreamMotion'] = stream_summary(await page.evaluate(STREAM_READ_JS, True))
            out['timings'] = await page.evaluate(TIMINGS_JS)
            out['timingsFromLoad'] = tdelta(t_start, out['timings'])
        if kind == 'seed':
            # Two more first clicks, each in its own fresh context with the same steps (load, quiet,
            # roam, quiet, throttle, warm spin, click). About one first click in twelve ran 26-35 ms
            # instead of 18-22 ms at 1x; interference only adds time, so the run's new-seed block is
            # the minimum of the three. (Repeat clicks in one page are not used: they run warm,
            # about 12 ms instead of 20.)
            clicks = [m['seed']['syncMs']]
            for _ in range(2):
                clicks.append(await seed_first_click(browser, spec))
            m['seed'].update({'firstSyncMs': clicks[0], 'clicksSyncMs': [round(x, 2) for x in clicks], 'syncMs': min(clicks)})
        await cdp.send('Emulation.setCPUThrottlingRate', {'rate': 1})
        out['ok'] = True
    finally:
        out['errors'] = errors
        try:
            await ctx.close()
        except Exception:   # the browser may be gone after a crash
            pass
    return out


async def desk_range(browser, url, hooked):
    errors = []
    ctx, page, _ = await new_page(browser, 'desktop', errors)
    try:
        await page.goto(url, wait_until='load', timeout=60000)
        await wait_quiet(page, hooked)
        return await page.evaluate('document.documentElement.scrollHeight - innerHeight')
    finally:
        await ctx.close()


# ---------------------------------------------------------------- session
class Session:
    def __init__(self, pw, args):
        self.pw, self.args, self.browser = pw, args, None

    async def ensure(self):
        if self.browser is None or not self.browser.is_connected():
            self.browser = await self.pw.chromium.launch(executable_path=CHROMIUM, headless=True)
        return self.browser

    async def close(self):
        if self.browser is not None:
            try:
                await self.browser.close()
            except Exception:
                pass

    async def run(self, spec, poses):
        """Run with a timeout; a failure is recorded and retried once."""
        attempts = []
        for attempt in (1, 2):
            cond0 = conditions()
            t = time.monotonic()
            try:
                browser = await self.ensure()
                rec = await asyncio.wait_for(run_once(browser, spec, poses), timeout=self.args.timeout)
            except Exception as e:   # noqa: BLE001 (any failure is recorded, not dropped)
                rec = {'ok': False, 'error': f'{type(e).__name__}: {e}'[:800]}
                if self.browser is not None and not self.browser.is_connected():
                    self.browser = None
            rec = {k: spec[k] for k in ('side', 'device', 'kind', 'rate', 'repeat', 'url')} | \
                  {'attempt': attempt, 'seconds': round(time.monotonic() - t, 1), 'condBefore': cond0} | rec | {'condAfter': conditions()}
            attempts.append(rec)
            if rec['ok']:
                break
            print(f'  run failed (attempt {attempt}): {rec["error"]}', file=sys.stderr)
        return attempts


def line(rec):
    if not rec['ok']:
        return f'{rec["side"]:4} {rec["device"]:7} {rec["kind"]:7} {rec["rate"]:>2}x #{rec["repeat"]} FAILED {rec.get("error", "")[:120]}'
    m = rec['motion']
    w = m['width'] or {}
    s = f'{rec["side"]:4} {rec["device"]:7} {rec["kind"]:7} {rec["rate"]:>2}x #{rec["repeat"]} fps {m["fpsWindow"]}/{m["fpsIntervals"]} ' \
        f'w {w.get("min")}/{w.get("median")}/{w.get("max")} lt {m["longTasks"]["maxMs"]}/{m["longTasks"]["maxAfterAdaptMs"]}' \
        f' open {m["longTasks"]["openingFrames"]} ' \
        f'idle {rec["idleLoad"]["rafCalls"]}/{rec["idleLoad"]["movingWrites"]}/{rec["idleLoad"]["stillWrites"]}' \
        f' {rec["idle"]["rafCalls"]}/{rec["idle"]["movingWrites"]}/{rec["idle"]["stillWrites"]} first {rec["load"]["firstStillMs"]}' \
        f' load {rec["condBefore"]["loadavg"][0]}'
    if m['autoStill']:
        s += ' AUTO-STILL'
    if m.get('seed'):
        s += f' seedSync {m["seed"]["syncMs"]:.1f}ms'
    if rec.get('crossing'):
        s += f' cross {rec["crossing"]["crossMs"]}ms'
    return s


def aggregate(runs):
    ok = [r for r in runs if r['ok']]
    M = lambda f: median([f(r) for r in ok])
    mo = lambda r: r['motion']
    agg = {
        'n': len(ok), 'failed': len([r for r in runs if not r['ok']]),
        'fpsWindow': r1(M(lambda r: mo(r)['fpsWindow'])), 'fpsIntervals': r1(M(lambda r: mo(r)['fpsIntervals'])),
        'fpsRuns': [mo(r)['fpsWindow'] for r in ok],
        'widthMedian': M(lambda r: (mo(r)['width'] or {}).get('median')),
        'widthMin': min([mo(r)['width']['min'] for r in ok if mo(r)['width']], default=None),
        'widthMax': max([mo(r)['width']['max'] for r in ok if mo(r)['width']], default=None),
        'frameMsMedian': r1(M(lambda r: (mo(r)['frameMs'] or {}).get('median'))),
        'longTaskMax': max([mo(r)['longTasks']['maxMs'] for r in ok], default=None),
        'longTaskMaxAfterAdapt': max([mo(r)['longTasks']['maxAfterAdaptMs'] for r in ok], default=None),
        'openingFramesRuns': [mo(r)['longTasks']['openingFrames'] for r in ok],
        'autoStillRuns': sum(1 for r in ok if mo(r)['autoStill']),
        'firstStillMs': M(lambda r: r['load']['firstStillMs']),
        'heapUsedMB': M(lambda r: r['load']['heap']['usedMB']),
        'idleLoad': [sum(r['idleLoad'][k] for r in ok) for k in ('rafCalls', 'movingWrites', 'stillWrites')],
        'idle': [sum(r['idle'][k] for r in ok) for k in ('rafCalls', 'movingWrites', 'stillWrites')],
        'netM': r1(M(lambda r: (mo(r)['travel'] or {}).get('netM')), 2),
        'stalledRuns': sum(1 for r in ok if (mo(r)['travel'] or {}).get('stalled')),
        'scrollDelta': M(lambda r: mo(r)['scrollDelta']),
        'loadavg': [r['condBefore']['loadavg'][0] for r in ok],
        'errors': sum(len(r['errors']) for r in ok),
    }
    if any(r.get('poseStream') for r in ok):
        agg['tileBakeMs'] = {'median': r1(M(lambda r: r['poseStream']['tiles']['medianMs']), 2),
                             'max': max((r['poseStream']['tiles']['maxMs'] or 0 for r in ok if r.get('poseStream')), default=None)}
        agg['lightBakeMs'] = {'median': r1(M(lambda r: r['poseStream']['lights']['medianMs']), 2),
                              'max': max((r['poseStream']['lights']['maxMs'] or 0 for r in ok if r.get('poseStream')), default=None)}
    if any(mo(r).get('seed') for r in ok):
        agg['seedSyncMs'] = r1(M(lambda r: mo(r)['seed']['syncMs']), 2)
        agg['seedBlockMs'] = r1(M(lambda r: mo(r)['seed']['blockMs']), 2)
    return agg


def noise(runs_a, runs_b, aa, rate, agg_a, agg_b, kind):
    """Noise rule for one scenario (ENGINEERING.md "Standing gates")."""
    reasons = []
    allr = [r for r in runs_a + runs_b if r['ok']]
    for r in allr:
        for c in (r['condBefore'], r['condAfter']):
            if c['loadavg'][0] > 4:
                reasons.append(f'load {c["loadavg"][0]} > 4 ({r["side"]} #{r["repeat"]})')
                break
    by_rep = {}
    for r in allr:
        by_rep.setdefault(r['repeat'], {})[r['side']] = r
    for rep, pair in sorted(by_rep.items()):
        if 'base' in pair and 'cand' in pair:
            d = abs(pair['base']['condBefore']['loadavg'][0] - pair['cand']['condBefore']['loadavg'][0])
            if d > 1.5:
                reasons.append(f'A/B load differs by {d:.2f} > 1.5 (#{rep})')
    ref = allr[0]['condBefore'] if allr else None
    for r in allr:
        for c in (r['condBefore'], r['condAfter']):
            changed = [k for k in STABLE_KEYS if c.get(k) != ref.get(k)]
            if changed:
                reasons.append(f'{",".join(changed)} changed ({r["side"]} #{r["repeat"]})')
                break
    # intel_pstate powersave is not pinned: the instantaneous frequency between runs swings
    # widely, so only a large shift of the side medians counts as changed conditions.
    fa = median([r['condBefore']['meanFreqKHz'] for r in runs_a if r['ok']])
    fb = median([r['condBefore']['meanFreqKHz'] for r in runs_b if r['ok']])
    if fa and fb and abs(fa - fb) / max(fa, fb) > 0.5:
        reasons.append(f'mean CPU frequency shifted {fa / 1000:.0f} vs {fb / 1000:.0f} MHz')
    aa_diff = None
    if aa and kind != 'seed' and agg_a['fpsWindow'] and agg_b['fpsWindow']:   # seed draws ~1 frame: no fps to compare
        aa_diff = abs(agg_b['fpsWindow'] - agg_a['fpsWindow']) / agg_a['fpsWindow'] * 100
        lim = 5 if rate == 1 else 10
        if aa_diff > lim:
            reasons.append(f'A/A fps differs {aa_diff:.1f}% > {lim}%')
    return {'noisy': bool(reasons), 'reasons': sorted(set(reasons)), 'aaFpsDiffPct': r1(aa_diff, 2)}


def gates(scen, runs, xf, aa):
    rows = []

    def row(gate, where, metric, base, cand, limit, ok, note='', **extra):
        rows.append({'gate': gate, 'scenario': where, 'metric': metric, 'base': base, 'cand': cand,
                     'limit': limit, 'pass': bool(ok), 'note': note, **extra})

    for s in scen:
        a, b, where = s['base'], s['cand'], f'{s["device"]} {s["kind"]} {s["rate"]}x'
        if not a['n'] or not b['n']:
            row('DATA', where, 'ok runs', a['n'], b['n'], '>= 1 each', False, 'no runs')
            continue
        nn = lambda *v: all(x is not None for x in v)
        if s['rate'] == 1 and s['kind'] in ('walk', 'holdW', 'midwalk', 'farwalk'):
            lim = min(28, 0.95 * a['fpsWindow']) if nn(a['fpsWindow']) else None
            row('PERF-1x', where, 'fps', a['fpsWindow'], b['fpsWindow'], f'>= {lim:.1f}' if nn(lim) else 'no data',
                nn(lim, b['fpsWindow']) and b['fpsWindow'] >= lim)
            lim = 0.9 * a['widthMedian'] if nn(a['widthMedian']) else None
            row('PERF-1x', where, 'median width', a['widthMedian'], b['widthMedian'], f'>= {lim:.1f}' if nn(lim) else 'no data',
                nn(lim, b['widthMedian']) and b['widthMedian'] >= lim)
        if s['rate'] == 6 and s['kind'] in ('walk', 'midwalk', 'farwalk', 'pitched'):
            lim = 0.9 * a['fpsWindow'] if nn(a['fpsWindow']) else None
            row('PERF-6x', where, 'fps', a['fpsWindow'], b['fpsWindow'], f'>= {lim:.1f}' if nn(lim) else 'no data',
                nn(lim, b['fpsWindow']) and b['fpsWindow'] >= lim)
            lim = 0.85 * a['widthMedian'] if nn(a['widthMedian']) else None
            row('PERF-6x', where, 'median width', a['widthMedian'], b['widthMedian'], f'>= {lim:.1f}' if nn(lim) else 'no data',
                nn(lim, b['widthMedian']) and b['widthMedian'] >= lim)
            # Judged on the tasks after each run's opening frames (manager decision it2), plus a coarse
            # guard on the full-window longest task; the full-window values and opening frames are shown.
            lim = max(120, a['longTaskMaxAfterAdapt'] or 0)
            glim = max(LT_GUARD_FLOOR_MS, LT_GUARD_FACTOR * (a['longTaskMax'] or 0))
            g_ok = (b['longTaskMax'] or 0) <= glim
            row('PERF-6x', where, 'longest task ms after the opening frames', a['longTaskMaxAfterAdapt'], b['longTaskMaxAfterAdapt'],
                f'<= {lim}; guard: full window <= {glim}', (b['longTaskMaxAfterAdapt'] or 0) <= lim and g_ok,
                f'guard (gated) full window: base {a["longTaskMax"]} cand {b["longTaskMax"]} {"pass" if g_ok else "FAIL"};'
                f' report only: opening frames per run base {a["openingFramesRuns"]} cand {b["openingFramesRuns"]}',
                fullWindowMs={'base': a['longTaskMax'], 'cand': b['longTaskMax'], 'guardLimit': glim, 'guardPass': g_ok},
                openingFramesRuns={'base': a['openingFramesRuns'], 'cand': b['openingFramesRuns']})
            row('PERF-6x', where, 'auto-Still runs', a['autoStillRuns'], b['autoStillRuns'], 'cand 0 unless base > 0',
                b['autoStillRuns'] == 0 or a['autoStillRuns'] > 0)
        il = b['idleLoad'] + b['idle']
        row('IDLE', where, 'rAF/moving/still after load; after scenario', f'{a["idleLoad"]}; {a["idle"]}',
            f'{b["idleLoad"]}; {b["idle"]}', 'cand all 0', not any(il))
        if b['errors']:
            row('ERRORS', where, 'console/page errors', a['errors'], b['errors'], '0', False)
        if s['kind'] in WORLD_KIND and a.get('teleportBakePerChunkMs') and b.get('teleportBakePerChunkMs') is not None:
            lim = 1.2 * a['teleportBakePerChunkMs']
            row('REBUILD', where, 'bake ms per chunk (teleport, 1x)', a['teleportBakePerChunkMs'], b['teleportBakePerChunkMs'],
                f'<= {lim:.2f}', b['teleportBakePerChunkMs'] <= lim)
        if s['kind'] == 'seed' and a.get('seedSyncMs') and b.get('seedSyncMs') is not None:
            lim = 1.3 * a['seedSyncMs']
            row('REBUILD', where, 'new-seed block ms', a['seedSyncMs'], b['seedSyncMs'], f'<= {lim:.2f}', b['seedSyncMs'] <= lim)
        nz = s['noise']
        row('NOISE', where, 'noise rule' + (' (A/A fps diff %)' if aa else ''), '', nz['aaFpsDiffPct'] if aa else '',
            'clean', not nz['noisy'], '; '.join(nz['reasons']))
    for dev in sorted({s['device'] for s in scen}):
        side_first = lambda side: median([r['load']['firstStillMs'] for r in runs if r['ok'] and r['side'] == side and r['device'] == dev])
        fa, fb = side_first('base'), side_first('cand')
        if fa and fb:
            row('STILL1', dev, 'median first still ms', fa, fb, f'<= {1.2 * fa:.0f}', fb <= 1.2 * fa)
    if xf.get('base') and xf.get('cand'):
        a, b = xf['base'], xf['cand']
        row('XFER', 'first visit', 'raw bytes', a['totalRaw'], b['totalRaw'], f'<= {a["totalRaw"] + 45 * KB}',
            b['totalRaw'] <= a['totalRaw'] + 45 * KB)
        row('XFER', 'first visit', 'JS gzip bytes', a['jsGzip'], b['jsGzip'], f'<= {a["jsGzip"] + 15 * KB}', b['jsGzip'] <= a['jsGzip'] + 15 * KB)
    return rows


def print_table(scen, rows, xf):
    print('\nScenario medians (base | cand): fpsWindow, median width, longest task full window/after the opening frames,'
          ' auto-Still runs, first still')
    for s in scen:
        a, b = s['base'], s['cand']
        f = lambda g: f'{g.get("fpsWindow")} fps w{g.get("widthMedian")} lt{g.get("longTaskMax")}/{g.get("longTaskMaxAfterAdapt")}' \
                      f' still{g.get("autoStillRuns")} first{g.get("firstStillMs")}'
        extra = ' noisy: ' + '; '.join(s['noise']['reasons']) if s['noise']['noisy'] else ''
        print(f'  {s["device"]:7} {s["kind"]:7} {s["rate"]:>2}x | {f(a)} | {f(b)}{extra}')
    for side, x in xf.items():
        if x:
            print(f'  XFER {side}: {len(x["files"])} files {x["totalRaw"]} B, gzip {x["totalGzip"]}, JS gzip {x["jsGzip"]}')
    if rows:
        print('\nGate table')
        for r in rows:
            print(f'  {"PASS" if r["pass"] else "FAIL"} {r["gate"]:8} {r["scenario"]:22} {r["metric"]}: base {r["base"]} cand {r["cand"]}'
                  f' (limit {r["limit"]}){"  " + r["note"] if r["note"] else ""}')


async def bench(args):
    bench_sha = hashlib.sha256(pathlib.Path(__file__).read_bytes()).hexdigest()   # the bench.py that runs
    sides = {}
    if args.base:
        sides['base'] = args.base
    if args.cand:
        sides['cand'] = args.cand
    if not sides:
        raise SystemExit('bench: give --cand URL (and --base URL for A/B)')
    hooks = {k: has_hook(u) for k, u in sides.items()}
    use_hook = all(hooks.values()) and not args.no_hook
    if (args.off or args.on) and not use_hook:
        raise SystemExit('bench: --off/--on need ?bench on both sides (D-16); a side has no hook or --no-hook is set')
    kinds = args.kinds.split(',') if args.kinds else [k for k in KINDS if use_hook or k not in HOOK_KINDS]
    bad = [k for k in kinds if k not in KINDS]
    if bad:
        raise SystemExit(f'bench: unknown kinds {bad}; known: {KINDS}')
    if not use_hook and HOOK_KINDS & set(kinds):
        raise SystemExit(f'bench: {sorted(HOOK_KINDS & set(kinds))} need window.__l0 on both sides (hooks: {hooks}, --no-hook {args.no_hook})')
    devices = args.devices.split(',')
    rates = [float(x) if '.' in x else int(x) for x in args.rates.split(',')]
    poses = load_poses() if HOOK_KINDS & set(kinds) else None
    urls = {k: with_query(u, use_hook, args.off, args.on) for k, u in sides.items()}
    aa = args.aa or (len(sides) == 2 and sides['base'].rstrip('/') == sides['cand'].rstrip('/'))
    started, t_start = now_iso(), time.monotonic()
    cond0 = conditions()
    print(f'bench: {urls} hook={use_hook} aa={aa} kinds={kinds} devices={devices} rates={rates} repeats={args.repeats}')
    print(f'conditions: {cond0}')
    if cond0['loadavg'][0] > 4:
        print('warning: 1-min load is over 4; the noise rule will flag these runs', file=sys.stderr)
    xf = {k: xfer(u) for k, u in sides.items()}
    runs = []
    async with async_playwright() as pw:
        ses = Session(pw, args)
        try:
            ranges = {}
            if 'walk' in kinds and 'phone' in devices:
                for k, u in urls.items():
                    await ses.ensure()
                    ranges[k] = await desk_range(ses.browser, u, use_hook)
                print(f'desktop scroll ranges: {ranges}')
            order = list(sides)   # base first: ABAB
            for device in devices:
                for kind in kinds:
                    for rate in rates:
                        for rep in range(1, args.repeats + 1):
                            for side in order:
                                spec = {'side': side, 'device': device, 'kind': kind, 'rate': rate, 'repeat': rep,
                                        'url': urls[side], 'hooked': use_hook, 'deskRange': ranges.get(side)}
                                for rec in await ses.run(spec, poses):
                                    runs.append(rec)
                                    print(line(rec), flush=True)
        finally:
            await ses.close()
    scen = []
    for device in devices:
        for kind in kinds:
            for rate in rates:
                pick = lambda side: [r for r in runs if r['side'] == side and r['device'] == device and r['kind'] == kind
                                     and r['rate'] == rate and (r['ok'] or r['attempt'] == 2)]
                ra, rb = pick('base'), pick('cand')
                s = {'device': device, 'kind': kind, 'rate': rate, 'base': aggregate(ra), 'cand': aggregate(rb)}
                s['noise'] = noise(ra, rb, aa, rate, s['base'], s['cand'], kind)
                scen.append(s)
    rows = gates(scen, runs, xf, aa) if args.compare and len(sides) == 2 else []
    print_table(scen, rows, xf)
    failed_runs = [r for r in runs if not r['ok'] and r['attempt'] == 2]
    result = {
        'tool': 'tools/page/bench.py', 'benchSha256': bench_sha, 'label': args.label, 'argv': sys.argv, 'started': started, 'finished': now_iso(),
        'elapsedS': round(time.monotonic() - t_start), 'urls': urls, 'hooks': hooks, 'useHook': use_hook, 'aa': aa,
        'kinds': kinds, 'devices': devices, 'rates': rates, 'repeats': args.repeats, 'off': args.off, 'on': args.on,
        'conditions': {'start': cond0, 'end': conditions()}, 'deskRange': ranges, 'xfer': xf,
        'scenarios': scen, 'gates': rows, 'gatesPass': all(r['pass'] for r in rows) if rows else None,
        'failedRuns': len(failed_runs), 'runs': runs,
    }
    if args.label or args.out:
        p = pathlib.Path(args.out).resolve() if args.out else RESULTS_DIR / f'{args.label}.json'
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(result, indent=1) + '\n')
        print(f'wrote {p}')
    print(f'elapsed {result["elapsedS"]} s')
    if failed_runs:
        print(f'{len(failed_runs)} runs failed twice', file=sys.stderr)
        return 2
    if rows and not result['gatesPass']:
        print('gate table: FAIL (' + ', '.join(f'{r["gate"]} {r["scenario"]} {r["metric"]}' for r in rows if not r['pass']) + ')', file=sys.stderr)
        return 1
    return 0


# ---------------------------------------------------------------- --poses
LOOKS = [
    {'name': 'plaque-pitched', 'stop': {'kind': 'plaque', 'slot': 0}, 'look': {'yaw': 0, 'pitch': 20, 'roll': 0}},
    {'name': 'matrix-pitched-rolled', 'stop': {'kind': 'matrix', 'slot': 0}, 'look': {'yaw': 25, 'pitch': -15, 'roll': 10}},
]
WORLD_SPECS = [
    {'key': 'mid', 'name': f'seed{DEFAULT_SEED}-mid', 'target': 42, 'band': [36, 50]},
    {'key': 'far', 'name': f'seed{DEFAULT_SEED}-far', 'target': 89, 'band': [80, 100]},
]
WORLD_RULE = (
    'Home region of the seed from WorldGen.create(seed, {maxDistricts: 20, maxTiles: 48}). '
    'world.support(x, 0, z, 0) gives the floor/ceiling spans; flat = |floor| <= 0.01 m, ceiling - floor >= 2.2 m, '
    'no grade. First way out of Level0Seam.waysOut(seed)[0]; exit = way.path[3] / 4 (metres). '
    'Candidate grid 0.5 m within +/- 100 m of the exit, on the new side of the collar seam '
    '(Level0Seam.side(x, 0, z) == new). Open floor: flat at (x, z) and at 8 points 0.37 m around it (body radius). '
    'Heading: the cardinal of [0, 90, 180, -90] with the longest straight flat run (offset +/- 0.3 m checked every '
    '0.25 m, capped at 12 m; first heading wins a tie); require >= 8 m. Pick the candidate nearest the target '
    'distance from the exit (ties: longer run, lower x, lower z). mid targets 42 m, far 89 m. '
    'The pose is the body at floor 0, eye 1.6 m above the floor, pitch 0; the bench requests the 32 m tile '
    '(WorldTiles.request, lod 0, band 0) if not resident, then roamTo the pose.'
)

VIEW_JS = """() => { const c = document.getElementById('scene'), L = window.Level0;
  return { poses: window.__l0.poses(), still: [c.width, c.height], css: [c.clientWidth, c.clientHeight], dpr: devicePixelRatio,
    seed: L.seed(), EYE: L.EYE, CEIL: L.CEIL, CS: L.CS, coarse: matchMedia('(pointer: coarse)').matches,
    scrollRange: document.documentElement.scrollHeight - innerHeight }; }"""

WORLD_POSES_JS = """([seed, specs]) => {
  const World = window.WorldGen;
  if (!World) throw Error('WorldGen missing');
  const world = World.create(seed, { maxDistricts: 20, maxTiles: 48 });
  const way = World.describe(world).home.waysOut[0];
  if (!way) throw Error('no way out');
  const exit = [way.path[3].x / 4, way.path[3].z / 4];
  const sup = (x, z) => world.support(x, 0, z, 0);
  const slim = (p) => p ? { floor: p.floor, ceiling: p.ceiling, gradeX: p.gradeX, gradeZ: p.gradeZ, zone: p.zone } : null;
  const flat = (p) => !!p && Math.abs(p.floor) <= 0.01 && p.ceiling - p.floor >= 2.2 && !p.gradeX && !p.gradeZ;
  const OFF = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.707, 0.707], [-0.707, 0.707], [0.707, -0.707], [-0.707, -0.707]];
  const open = (x, z) => flat(sup(x, z)) && OFF.every(([ux, uz]) => flat(sup(x + ux * 0.37, z + uz * 0.37)));
  const HEAD = [[0, 0, 1], [90, 1, 0], [180, 0, -1], [-90, -1, 0]];
  const runAlong = (x, z, yaw) => {
    const h = HEAD.find((q) => q[0] === yaw), dx = h[1], dz = h[2];
    let run = 0;
    for (let t = 0.25; t <= 12.0001; t += 0.25) {
      const ok = [[0, 0], [dz * 0.3, -dx * 0.3], [-dz * 0.3, dx * 0.3]]
        .every(([ox, oz]) => flat(sup(x + dx * t + ox, z + dz * t + oz)));
      if (!ok) break;
      run = t;
    }
    return run;
  };
  const poses = [], probes = [];
  for (const sp of specs) {
    let best = null;
    for (let z = Math.ceil((exit[1] - 100) / 0.5) * 0.5; z <= exit[1] + 100; z += 0.5) {
      for (let x = Math.ceil((exit[0] - 100) / 0.5) * 0.5; x <= exit[0] + 100; x += 0.5) {
        const de = Math.hypot(x - exit[0], z - exit[1]);
        if (de < sp.band[0] || de > sp.band[1]) continue;
        if (Level0Seam.side(x, 0, z) !== 'new') continue;
        if (!open(x, z)) continue;
        let yaw = null, run = 0;
        for (const h of HEAD) {
          const r = runAlong(x, z, h[0]);
          if (r > run) { run = r; yaw = h[0]; }
        }
        if (run < 8) continue;
        const key = [Math.abs(de - sp.target), -run, x, z];
        if (!best || key.some((v, i) => v < best.key[i] && key.slice(0, i).every((u, j) => u === best.key[j]))) {
          best = { key, x, z, de, yaw, run };
        }
      }
    }
    if (!best) throw Error('no pose for ' + sp.key);
    const p = sup(best.x, best.z);
    poses.push({ name: sp.name, key: sp.key, seed, x: best.x, z: best.z, yaw: best.yaw,
      freeRunM: best.run, distanceFromExitM: Math.round(best.de * 100) / 100,
      floor: p.floor, ceiling: p.ceiling, zone: p.zone, pitch: 0, roll: 0, ey: 1.6,
      tile: [Math.floor(best.x / 32), Math.floor(best.z / 32)] });
    probes.push({ key: sp.key, x: best.x, z: best.z, side: Level0Seam.side(best.x, 0, best.z), support: slim(p),
      circle: OFF.map(([ux, uz]) => ({ x: best.x + ux * 0.37, z: best.z + uz * 0.37, ...slim(sup(best.x + ux * 0.37, best.z + uz * 0.37)) })),
      runM: best.run, yaw: best.yaw });
  }
  return { exit, poses, probes };
}"""


async def poses_mode(args):
    url = with_query(args.cand or 'http://127.0.0.1:8417/', True, None, None)
    parts = (directory / name for directory in (ROOT / 'level0/app', ROOT / 'level0/render', ROOT / 'level0/world')
             for name in json.loads((directory / 'parts.json').read_text()))
    out = {
        'about': 'Poses for tools/page/bench.py (generated-world scenarios) and the Node golden tests. Written by `python3 tools/page/bench.py --poses`.',
        'source': url, 'generated': now_iso(),
        'sha256': {f.relative_to(ROOT).as_posix(): hashlib.sha256(f.read_bytes()).hexdigest() for f in parts},
        'conventions': {
            'units': 'x, z in world metres (the core is 0-48 x 0-32; generated-world tiles are 32 m); yaw, pitch, roll in degrees.',
            'yaw': 'heading; 0 looks along +z, 90 along +x (world.js:1264, 1305-1307). Pitch positive looks up.',
            'rotation': 'Level0.setRotation(yaw, pitch, roll): R = Rz(roll) . Rx(pitch) . Ry(-yaw) (render.js:650-662).',
            'eye': 'eye = [x, ey, z]. At a tour stop the still is drawn at stopScroll(i) = start of the crane, where world.js poseAt() '
                   '(world.js:392-397) gives ey = eyArrive; stored as `ey`. In free roam (world poses) ey = Level0.EYE = 1.6 (world.js:441).',
            'focal': 'kf = f / w with f = 0.5 * sqrt(w * h) / tan(37 deg), w, h = the #scene canvas CSS size (world.js:269-278 measureView); '
                     'render(target, eye, R, 0, target.h, kf) scales it by the target width. Stored per viewport as `kf`.',
            'still': 'the #scene canvas size the still renders at (world.js resizeTarget: DPR 1 on coarse pointers, cap 300000 desktop / 200000 touch).',
            'look': 'camera = stop pose + look offset: yaw = wrap(stop yaw + look yaw), pitch = clamp(look pitch, -60, 60), roll = look roll (world.js:467-470).',
        },
        'viewports': {}, 'worldRule': WORLD_RULE,
    }
    errors = []
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(executable_path=CHROMIUM, headless=True)
        try:
            pages = {}
            for dev in ('desktop', 'phone'):
                ctx, page, _ = await new_page(browser, dev, errors)
                pages[dev] = ctx
                await page.goto(url, wait_until='load', timeout=60000)
                q = await wait_quiet(page, True)
                if not q['ok']:
                    raise SystemExit(f'bench --poses: {dev} never settled')
                v = await page.evaluate(VIEW_JS)
                cw, ch = v['css']
                f = 0.5 * math.sqrt(cw * ch) / math.tan(math.radians(37))
                tour = [p | {'ey': p['eyArrive'], 'roll': 0} for p in v['poses']]
                vp = DEVICES[dev]['viewport']
                out['viewports'][dev] = {
                    'viewport': {'w': vp['width'], 'h': vp['height'], 'dpr': DEVICES[dev]['device_scale_factor']},
                    'canvasCss': [cw, ch], 'still': v['still'], 'f': f, 'kf': f / cw, 'coarse': v['coarse'],
                    'scrollRange': v['scrollRange'], 'tourCount': len(tour), 'tour': tour,
                }
                if dev == 'desktop':
                    consts = {k: v[k] for k in ('EYE', 'CEIL', 'CS')}
                    if v['seed'] != DEFAULT_SEED:
                        raise SystemExit(f'bench --poses: default seed is {v["seed"]}, expected {DEFAULT_SEED} (render/01-chunks.js:52)')
                    world_page = page
            counts = {d: out['viewports'][d]['tourCount'] for d in out['viewports']}
            if len(set(counts.values())) != 1 or 0 in counts.values():
                raise SystemExit(f'bench --poses: tour pose counts differ or are 0: {counts}')
            out['tourCount'] = counts['desktop']
            out['constants'] = consts
            wp = await world_page.evaluate(WORLD_POSES_JS, [DEFAULT_SEED, WORLD_SPECS])
            out['world'] = wp['poses']
            out['worldExit'] = wp['exit']
            out['worldProbes'] = wp['probes']
            looks = []
            for lk in LOOKS:
                per = {}
                for dev, vp in out['viewports'].items():
                    st = next(p for p in vp['tour'] if p['kind'] == lk['stop']['kind'] and p['slot'] == lk['stop']['slot'] and not p['loop'])
                    yaw = ((st['yaw'] + lk['look']['yaw'] + 180) % 360 + 360) % 360 - 180
                    per[dev] = {'i': st['i'], 'x': st['x'], 'z': st['z'], 'ey': st['ey'], 'yaw': yaw,
                                'pitch': max(-60, min(60, lk['look']['pitch'])), 'roll': lk['look']['roll']}
                looks.append(lk | {'perViewport': per})
            out['look'] = looks
            for ctx in pages.values():
                await ctx.close()
            if args.base:
                burl = with_query(args.base, True, None, None)
                same = {}
                for dev in ('desktop', 'phone'):
                    ctx, page, _ = await new_page(browser, dev, errors)
                    await page.goto(burl, wait_until='load', timeout=60000)
                    await wait_quiet(page, True)
                    bp = await page.evaluate('() => window.__l0.poses()')
                    same[dev] = bp == [{k: v for k, v in p.items() if k not in ('ey', 'roll')} for p in out['viewports'][dev]['tour']]
                    await ctx.close()
                out['baseCheck'] = {'url': burl, 'sameTourPoses': same}
        finally:
            await browser.close()
    if errors:
        raise SystemExit(f'bench --poses: page errors {errors}')
    POSES_PATH.write_text(json.dumps(out, indent=1) + '\n')
    print(f'wrote {POSES_PATH.relative_to(ROOT)}: tour {counts}, look {len(out["look"])}, world {len(out["world"])}')
    for p in out['world']:
        print(f'  {p["name"]}: x {p["x"]} z {p["z"]} yaw {p["yaw"]} run {p["freeRunM"]} m, distance from exit {p["distanceFromExitM"]} m,'
              f' floor {p["floor"]} ceiling {p["ceiling"]} zone {p["zone"]} tile {p["tile"]}')
    if 'baseCheck' in out:
        print(f'  base {out["baseCheck"]["url"]} same tour poses: {out["baseCheck"]["sameTourPoses"]}')
        if not all(out['baseCheck']['sameTourPoses'].values()):
            return 1
    return 0


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n\n')[0], formatter_class=argparse.RawDescriptionHelpFormatter,
                                 epilog=__doc__.split('\n\n', 1)[1])
    ap.add_argument('--base', help='BASE URL (A side), e.g. http://127.0.0.1:8418/')
    ap.add_argument('--cand', help='candidate URL (B side), e.g. http://127.0.0.1:8417/')
    ap.add_argument('--devices', default='desktop,phone', help='desktop,phone')
    ap.add_argument('--rates', default='1,6', help='CPU throttle rates, e.g. 1,6')
    ap.add_argument('--kinds', help=f'subset of {",".join(KINDS)} (default: all the URLs support)')
    ap.add_argument('--repeats', type=int, default=3, help='runs per side per scenario (default 3)')
    ap.add_argument('--compare', action='store_true', help='print and store the Standing-gates table; exit 1 on a failure '
                    '(PERF-6x long tasks: after the opening frames, plus the full-window guard; see below)')
    ap.add_argument('--aa', action='store_true', help='A/A mode (implied when --base equals --cand)')
    ap.add_argument('--off', help='kill switches to turn off (?bench&off=...)')
    ap.add_argument('--on', help='kill switches to turn on (?bench&on=...)')
    ap.add_argument('--no-hook', action='store_true', help='never add ?bench (hookless scenarios only)')
    ap.add_argument('--label', help='write tools/results/<label>.json (and store the label)')
    ap.add_argument('--out', help='write the result JSON to this path instead (scratch runs)')
    ap.add_argument('--timeout', type=float, default=240, help='seconds per run attempt (default 240)')
    ap.add_argument('--poses', action='store_true', help='write tools/level0/poses.json from --cand (with ?bench); --base is checked for the same tour poses')
    args = ap.parse_args()
    if args.repeats < 1:
        ap.error('--repeats must be >= 1')
    code = asyncio.run(poses_mode(args) if args.poses else bench(args))
    sys.exit(code)


if __name__ == '__main__':
    main()
