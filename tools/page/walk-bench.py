#!/usr/bin/env python3
"""Walk-in benchmark: the real path from the tour into the collar and the generated world.

    python3 -m http.server 8417 --bind 127.0.0.1     # in the repo
    python3 tools/page/walk-bench.py [--url URL] [--repeats 3] [--devices desktop,phone] [--rates 1,6]

Each run loads the page fresh (measuring the tour-only first still from navigation), enters
free roam inside Room 0, plans a clearance-aware path through the core and collar to the
first way out (Level0Seam.waysOut), walks it with W held and a look-only steer, and crosses
the switch into the generated world. It records the long tasks of that entry, then holds W
for 3 s in the new world and again at the far generated-world pose from
tools/level0/poses.json (seed 20261109). It reports fps (moving frames per second, capped by
the site at ~30), the moving width, the longest long task after the entry, and whether the
site switched itself to Still. It writes /tmp/walk-bench.json.

The walk is a real movement path: position changes only through the site's own free-roam
code. `__l0.look()` is a test hook that changes the heading without moving the body.

Development only: not linked from the site and not precached.
"""
import argparse
import json
import pathlib
import statistics
import sys
from playwright.sync_api import sync_playwright

CHROME = "/usr/bin/chromium"
ROOT = pathlib.Path(__file__).resolve().parents[2]
START = (5.5, 4.5, 270)       # in Room 0, facing the west doorway


def load_far():
    poses = json.loads((ROOT / "tools/level0/poses.json").read_text())
    for p in poses.get("world", []):
        if p.get("key") == "far":
            return p
    raise SystemExit("walk-bench: tools/level0/poses.json has no world 'far' pose; run bench.py --poses")


ENTER_JS = """async ([sx, sz, syaw, beyond]) => {
  const D = Math.PI / 180;
  const raf = () => new Promise((r) => requestAnimationFrame(r));
  const key = (code, down) => document.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup',
    { code, bubbles: true, cancelable: true }));
  const way = Level0Seam.waysOut(Level0.seed())[0];
  if (!way) return { ok: false, error: 'no way out' };
  const pts = way.path.map((p) => [p.x / 4, p.z / 4]);
  const goal = pts[0];
  const R = 0.34;
  const OFF = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.707, 0.707], [-0.707, 0.707], [0.707, -0.707], [-0.707, -0.707]];
  const clear = (x, z) => OFF.every(([ux, uz]) => !__l0.solid(x + ux * R, z + uz * R));
  const CS = 0.5, PAD = 24;
  const xmin = Math.floor((Math.min(sx, goal[0]) - PAD) / CS) * CS;
  const xmax = Math.ceil((Math.max(sx, goal[0]) + PAD) / CS) * CS;
  const zmin = Math.floor((Math.min(sz, goal[1]) - PAD) / CS) * CS;
  const zmax = Math.ceil((Math.max(sz, goal[1]) + PAD) / CS) * CS;
  const nx = Math.round((xmax - xmin) / CS) + 1, nz = Math.round((zmax - zmin) / CS) + 1;
  const idx = (i, j) => j * nx + i, xy = (i, j) => [xmin + i * CS, zmin + j * CS];
  const si = Math.round((sx - xmin) / CS), sj = Math.round((sz - zmin) / CS);
  const gi = Math.round((goal[0] - xmin) / CS), gj = Math.round((goal[1] - zmin) / CS);
  const pass = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const [x, z] = xy(i, j);
    pass[idx(i, j)] = clear(x, z) ? 1 : 0;
  }
  if (clear(sx, sz)) pass[idx(si, sj)] = 1;
  if (clear(goal[0], goal[1])) pass[idx(gi, gj)] = 1;
  const open = (i, j) => i >= 0 && j >= 0 && i < nx && j < nz && pass[idx(i, j)] === 1;
  const g = new Float64Array(nx * nz).fill(Infinity), from = new Int32Array(nx * nz).fill(-1);
  const closed = new Uint8Array(nx * nz);
  const h = (i, j) => Math.abs(i - gi) + Math.abs(j - gj);
  const heap = [];
  const push = (v) => { heap.push(v); let k = heap.length - 1;
    while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
  const pop = () => { const top = heap[0], last = heap.pop();
    if (heap.length) { heap[0] = last; let k = 0;
      for (;;) { const l = 2 * k + 1, r = l + 1; let s = k;
        if (l < heap.length && heap[l][0] < heap[s][0]) s = l;
        if (r < heap.length && heap[r][0] < heap[s][0]) s = r;
        if (s === k) break; [heap[s], heap[k]] = [heap[k], heap[s]]; k = s; } }
    return top; };
  const sNode = idx(si, sj), gNode = idx(gi, gj);
  g[sNode] = 0; push([h(si, sj), sNode]);
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  let found = false;
  while (heap.length) {
    const [, u] = pop(); if (closed[u]) continue; closed[u] = 1;
    if (u === gNode) { found = true; break; }
    const ui = u % nx, uj = (u / nx) | 0;
    for (const [di, dj] of DIRS) {
      const vi = ui + di, vj = uj + dj; if (!open(vi, vj)) continue;
      if (di && !open(vi, uj)) continue;
      if (dj && !open(ui, vj)) continue;
      const v = idx(vi, vj); if (closed[v]) continue;
      const ng = g[u] + 1;
      if (ng < g[v]) { g[v] = ng; from[v] = u; push([ng + h(vi, vj), v]); }
    }
  }
  if (!found) return { ok: false, error: 'A* found no path to the collar way mouth' };
  const raw = [];
  for (let u = gNode; u !== -1; u = from[u]) { const i = u % nx, j = (u / nx) | 0; raw.push(xy(i, j)); }
  raw.reverse();
  const lineClear = (a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
    const n = Math.max(1, Math.ceil(len / 0.08));
    for (let k = 1; k < n; k++) { const t = k / n; if (!clear(a[0] + dx * t, a[1] + dz * t)) return false; }
    return true; };
  const route = [[sx, sz]];
  let cur = 0;
  while (cur < raw.length - 1) {
    let far = cur + 1;
    for (let j = raw.length - 1; j > cur + 1; j--) if (lineClear(raw[cur], raw[j])) { far = j; break; }
    route.push(raw[far]); cur = far;
  }
  if (Math.hypot(route[route.length - 1][0] - goal[0], route[route.length - 1][1] - goal[1]) > 1e-6) route.push(goal);
  const targets = route.slice(1).concat(pts.slice(1));
  const [ax, az] = pts[pts.length - 2], [bx, bz] = pts[pts.length - 1], len = Math.hypot(bx - ax, bz - az) || 1;
  targets.push([bx + (bx - ax) / len * beyond, bz + (bz - az) / len * beyond]);
  const settle = async (maxMs) => { const t0 = performance.now();
    while (!__l0.settled() && performance.now() - t0 < maxMs) await raf();
    return __l0.settled(); };
  const marks = {};
  marks.plan = performance.now();
  marks.roamTo = performance.now();
  if (!__l0.roamTo(sx, sz, syaw, 0)) return { ok: false, error: 'roamTo start returned null', marks };
  await settle(30000);
  marks.walk = performance.now();
  key('KeyW', true);
  const walkTo = async (tx, tz) => {
    const t0 = performance.now();
    const r0 = __l0.roam();
    const budget = Math.max(8000, Math.hypot(tx - r0.x, tz - r0.z) / 1.6 * 3000 + 3000);
    while (performance.now() - t0 < budget) {
      const r = __l0.roam(), dx = tx - r.x, dz = tz - r.z;
      if (Math.hypot(dx, dz) < 0.28) return true;
      __l0.look(Math.atan2(dx, dz) / D, 0);
      await raf();
    }
    return false;
  };
  let ok = true;
  for (const [tx, tz] of targets) if (!await walkTo(tx, tz)) { ok = false; break; }
  marks.reached = performance.now();
  key('KeyW', false);
  marks.release = performance.now();
  await settle(60000);
  marks.settled = performance.now();
  const r = __l0.roam();
  const side = r ? Level0Seam.side(r.x, r.feet, r.z) : null;
  return { ok, reached: ok && side === 'new', routeN: route.length, marks,
    roam: r ? { x: r.x, z: r.z, yaw: r.yaw, feet: r.feet } : null, side,
    generation: window.Level0GL ? Level0GL.generation() : null,
    stats: window.Level0GL ? Level0GL.stats() : null };
}"""

TILE_JS = """async ([x, z]) => {
  const raf = () => new Promise((r) => requestAnimationFrame(r));
  const tx = Math.floor(x / 32), tz = Math.floor(z / 32);
  const key = WorldTiles.request(tx, tz, 0, 0);
  const t0 = performance.now();
  while (performance.now() - t0 < 30000) {
    if (WorldTiles.get(key)) {
      WorldTiles.requestLight(key);
      return { ok: true, key, ms: Math.round(performance.now() - t0) };
    }
    await raf();
  }
  return { ok: false, key };
}"""

FRAMES = """(() => {
  window.__frames = 0;
  const c = document.querySelector('.world-canvas-fast');
  if (c) {
    const ctx = c.getContext('2d');
    if (ctx && !ctx.__wrapped) {
      const put = ctx.putImageData.bind(ctx);
      ctx.putImageData = (img, x, y) => { window.__frames++; return put(img, x, y); };
      ctx.__wrapped = true;
    }
  }
  if (window.Level0GL && !window.Level0GL.__walkFrames) {
    const frame = window.Level0GL.frame;
    window.Level0GL.frame = function (o) {
      const r = frame.apply(this, arguments);
      if (r && o && o.sharp === false) window.__frames++;
      return r;
    };
    window.Level0GL.__walkFrames = true;
  }
  return !!(c || window.Level0GL);
})()"""

LONGTASK = """(() => {
  window.__lt = [];
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries())
      window.__lt.push({ d: Math.round(e.duration), t: Math.round(e.startTime) }); })
      .observe({ entryTypes: ['longtask'] });
  } catch (e) {}
})()"""

IDLE = """(() => { window.__idle = { raf: 0, writes: 0 };
  const r = window.requestAnimationFrame;
  window.requestAnimationFrame = function (cb) { window.__idle.raf++; return r.call(window, cb); };
  const put = CanvasRenderingContext2D.prototype.putImageData;
  CanvasRenderingContext2D.prototype.putImageData = function (img, x, y) {
    window.__idle.writes++; return put.call(this, img, x, y); }; })()"""


def perf_chars(pg):
    txt = pg.evaluate("document.getElementById('scene-perf').textContent")
    # "moving 520×325 · 12.3 ms" or "still 693×433 · 120 ms CPU"
    if not txt or not txt.startswith("moving"):
        return None
    try:
        size = txt.split()[1]
        return int(size.split("×")[0])
    except Exception:
        return None


class Run:
    def __init__(self, browser, url, device, rate):
        self.device, self.rate = device, rate
        self.errors = []
        self.long_tasks = []
        self.walk_long_tasks = []
        self.marks = {}
        width = 1440 if device == "desktop" else 390
        height = 900 if device == "desktop" else 844
        self.ctx = browser.new_context(
            viewport={"width": width, "height": height},
            device_scale_factor=1 if device == "desktop" else 3,
            is_mobile=device == "phone", has_touch=device == "phone",
        )
        self.pg = self.ctx.new_page()
        self.pg.on("console", lambda m: self.errors.append((m.type, m.text)) if m.type == "error" else None)
        self.pg.on("pageerror", lambda e: self.errors.append(("pageerror", str(e))))
        self.cdp = self.ctx.new_cdp_session(self.pg)
        self.cdp.send("Emulation.setCPUThrottlingRate", {"rate": rate})
        self.pg.goto(url + "?bench", wait_until="load")
        self.pg.wait_for_function("window.__l0", timeout=30000)
        self.pg.wait_for_function("document.documentElement.classList.contains('scene-drawn')", timeout=40000)
        self.first_still = self.pg.evaluate("performance.now()")
        self.pg.wait_for_function("window.__l0.settled()", timeout=40000)

    def close(self):
        self.ctx.close()

    def idle(self):
        self.pg.evaluate(IDLE)
        self.pg.wait_for_timeout(3000)
        return self.pg.evaluate("window.__idle")

    def walk_to_world(self, beyond=3.0):
        """Plan and walk from Room 0 through the first collar way out into the new world."""
        self.marks = {}
        self.pg.evaluate(LONGTASK)
        res = self.pg.evaluate(ENTER_JS, [START[0], START[1], START[2], beyond])
        self.marks = res.get("marks") or {}
        self.walk_long_tasks = self.pg.evaluate("window.__lt")
        self.entry = res
        return res

    def prepare_world_pose(self, pose):
        """Make the pose tile resident, teleport there, and wait for tiles and light."""
        res = self.pg.evaluate(TILE_JS, [pose["x"], pose["z"]])
        if not res.get("ok"):
            return res
        self.pg.wait_for_function("window.__l0.settled()", timeout=60000)
        self.pg.wait_for_function("Level0GL.stats().missing === 0", timeout=60000)
        self.pg.evaluate(f"__l0.roamTo({pose['x']},{pose['z']},{pose['yaw']},0)")
        self.pg.wait_for_function("window.__l0.settled()", timeout=60000)
        self.pg.wait_for_function("Level0GL.stats().missing === 0", timeout=60000)
        side = self.pg.evaluate("(() => { const r = __l0.roam(); return Level0Seam.side(r.x, r.feet, r.z); })()")
        return {**res, "side": side}

    def hold_w(self, seconds=3.0):
        if not self.pg.evaluate(FRAMES):
            return None
        self.pg.evaluate("window.__lt = []; window.__frames = 0;")
        widths = []
        self.pg.keyboard.down("KeyW")
        steps = int(seconds / 0.2)
        for _ in range(steps):
            self.pg.wait_for_timeout(200)
            w = perf_chars(self.pg)
            if w:
                widths.append(w)
        self.pg.keyboard.up("KeyW")
        self.pg.wait_for_function("window.__l0.settled()", timeout=60000)
        frames = self.pg.evaluate("window.__frames")
        lt = self.pg.evaluate("window.__lt")
        still = self.pg.evaluate("document.documentElement.classList.contains('still')")
        return {
            "fps": round(frames / seconds, 1),
            "width_min": min(widths) if widths else None,
            "width_med": statistics.median(widths) if widths else None,
            "width_max": max(widths) if widths else None,
            "longest_task": max((x["d"] for x in lt), default=0) if lt else 0,
            "auto_still": still,
        }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://127.0.0.1:8417/")
    ap.add_argument("--repeats", type=int, default=3)
    ap.add_argument("--devices", default="desktop,phone")
    ap.add_argument("--rates", default="1,6")
    ap.add_argument("--out", default="/tmp/walk-bench.json")
    args = ap.parse_args()
    devices = [d.strip() for d in args.devices.split(",") if d.strip()]
    rates = [int(r) for r in args.rates.split(",") if r.strip()]
    far = load_far()
    rows = []
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME, args=["--no-sandbox"])
        for rep in range(1, args.repeats + 1):
            # interleave the rates and devices within one repeat
            for rate in rates:
                for device in devices:
                    run = Run(b, args.url, device, rate)
                    entry_res = run.walk_to_world(3.0)
                    reached = bool(entry_res.get("reached"))
                    reached_side = entry_res.get("side")
                    tasks = run.walk_long_tasks or []
                    marks = run.marks or {}
                    walk_t = marks.get("walk", 0); reached_t = marks.get("reached", 1e18)
                    roam_t = marks.get("roamTo", walk_t)
                    entry = max((x["d"] for x in tasks if walk_t <= x["t"] <= reached_t), default=0) if tasks else 0
                    roam_task = max((x["d"] for x in tasks if roam_t <= x["t"] < walk_t), default=0) if tasks else 0
                    settle = max((x["d"] for x in tasks if x["t"] > reached_t), default=0) if tasks else 0
                    overall = max((x["d"] for x in tasks), default=0) if tasks else 0
                    stillEarly = not reached or reached_side != "new"
                    world_mid = run.hold_w() if not stillEarly else None
                    far_side = None
                    world_far = None
                    if not stillEarly and not run.pg.evaluate("document.documentElement.classList.contains('still')"):
                        # far pose: request its tile, teleport after the entry, then measure hold-W only
                        fp = run.prepare_world_pose(far)
                        far_side = fp.get("side")
                        if far_side == "new" and not run.pg.evaluate("document.documentElement.classList.contains('still')"):
                            world_far = run.hold_w()
                    idle = run.idle()
                    pw = None
                    try:
                        pw = run.pg.evaluate("window.__l0 && __l0.prewarm ? __l0.prewarm() : null")
                    except Exception:
                        pass
                    row = {
                        "repeat": rep, "device": device, "rate": rate,
                        "first_still_nav_ms": round(run.first_still),
                        "entry_reached_new": reached and reached_side == "new",
                        "entry_side": reached_side,
                        "entry_route_waypoints": entry_res.get("routeN"),
                        "entry_generation": entry_res.get("generation"),
                        "entry_walk_longest_task": overall,
                        "entry_walk_task": entry,
                        "entry_roam_task": roam_task,
                        "entry_crossing_task": entry,
                        "entry_settle_task": settle,
                        "entry_tasks": run.walk_long_tasks,
                        "entry_marks": getattr(run, "marks", None),
                        "prewarm": pw,
                        "entry_auto_still": stillEarly or run.pg.evaluate("document.documentElement.classList.contains('still')"),
                        "world_mid": world_mid, "far_pose_side": far_side, "world_far": world_far,
                        "idle": idle, "errors": run.errors,
                    }
                    rows.append(row)
                    print(json.dumps(row))
                    run.close()
        b.close()
    with open(args.out, "w") as f:
        json.dump(rows, f, indent=1)
    print("wrote", args.out)
    # Hard entry gate: the real tour -> generated-world walk through the collar must not leave
    # a >100 ms long task at 1x. The gate is the real walk (walk start -> new-world reached);
    # the roamTo hook is reported separately. A cold teleport build is not the walking user path.
    bad = [r for r in rows if r["rate"] == 1 and r["entry_walk_task"] >= 100]
    for r in rows:
        print("ENTRY %s %s: walk %d ms (roamTo/settle %d, settling %d, overall %d) prewarm %s" % (
            r["device"], "1x" if r["rate"] == 1 else "6x", r["entry_walk_task"],
            r["entry_roam_task"], r["entry_settle_task"], r["entry_walk_longest_task"], json.dumps(r.get("prewarm"))))
    if bad:
        print("ENTRY FAIL: %d row(s) >= 100 ms (no gate relaxation)" % len(bad))
        sys.exit(1)
    print("ENTRY OK: every 1x walk-in long task < 100 ms")


if __name__ == "__main__":
    main()
