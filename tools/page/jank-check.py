#!/usr/bin/env python3
"""World-entry jank check: walk through the collar way out across the switch into the new world.

    python3 -m http.server 8417 --bind 127.0.0.1     # in the repo
    python3 tools/page/jank-check.py [--url URL] [--walk-ms N]

It drives headless Chromium through Playwright (the same /usr/bin/chromium the bench uses)
with ?bench, starts in the middle leg of the first collar way out 3 m before the switch
plane (Level0Seam.waysOut) facing across it, waits for the streamer's prewarm to finish
(Level0GL.stats().missing === 0), then holds W across the switch. A PerformanceObserver
records every long task; the check fails on any task over 100 ms. It also prints the hook's
timings split (observe / focus / refresh / plans), the first-still CPU and the idle counts
after the walk.

Development only: not linked from the site and not precached.
"""
import argparse
import json
import sys

from playwright.sync_api import sync_playwright

CHROME = "/usr/bin/chromium"
LONG_TASK_LIMIT = 100.0

START_JS = """() => {
  const w = Level0Seam.waysOut(Level0.seed())[0];
  const pts = w.path.map((p) => [p.x / 4, p.z / 4]);
  const a = pts[1], b = pts[2];
  const dx = Math.sign(b[0] - a[0]), dz = Math.sign(b[1] - a[1]);
  const sw = [w.switch.x / 4, w.switch.z / 4];
  return { x: sw[0] - dx * 3, z: sw[1] - dz * 3, yaw: Math.atan2(dx, dz) * 180 / Math.PI,
    switch: sw, path: pts };
}"""

IDLE = """(() => { window.__idle = { raf: 0, writes: 0 };
  const r = window.requestAnimationFrame;
  window.requestAnimationFrame = function (cb) { window.__idle.raf++; return r.call(window, cb); };
  const put = CanvasRenderingContext2D.prototype.putImageData;
  CanvasRenderingContext2D.prototype.putImageData = function (img, x, y) {
    window.__idle.writes++; return put.call(this, img, x, y); }; })()"""

TIMINGS = """(() => { const t = __l0.timings; const pick = (o) => ({
  last: +o.last.toFixed(1), n: o.n, plans: o.plans || 0 });
  return { observe: pick(t.observe), focus: pick(t.focus), refresh: pick(t.refresh),
           bake: { chunks: t.bake.chunks }, perf: document.getElementById('scene-perf').textContent }; })()"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://127.0.0.1:8417/")
    ap.add_argument("--walk-ms", type=int, default=2600)
    args = ap.parse_args()
    errors = []
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME, args=["--no-sandbox"])
        ctx = b.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
        pg = ctx.new_page()
        pg.on("console", lambda m: errors.append((m.type, m.text)) if m.type == "error" else None)
        pg.on("pageerror", lambda e: errors.append(("pageerror", str(e))))
        pg.goto(args.url + "?bench", wait_until="load")
        pg.wait_for_function("window.__l0 && window.__l0.settled()", timeout=30000)
        pg.evaluate("""(() => { window.__lt = [];
          try { new PerformanceObserver((l) => { for (const e of l.getEntries())
            window.__lt.push(Math.round(e.duration)); }).observe({ entryTypes: ['longtask'] }); }
          catch (e) {} })()""")
        pg.evaluate("""(() => { window.__jt = []; window.__jl = [];
          WorldTiles.onTile((e) => window.__jt.push({ t: Math.round(performance.now()), ms: Math.round(e.ms || 0) }));
          WorldTiles.onLight((e) => window.__jl.push({ t: Math.round(performance.now()), ms: Math.round(e.ms || 0) })); })()""")
        start = pg.evaluate(START_JS)
        pg.evaluate(f"__l0.roamTo({start['x']},{start['z']},{start['yaw']},0)")
        pg.wait_for_function("window.__l0.settled()", timeout=30000)
        # prewarm near the switch: the same readiness call the app's switch gate uses
        pg.wait_for_function("(() => { const r = __l0.roam(); return r && Level0GL.stream([r.x, r.ey, r.z]) && __l0.settled(); })()",
                             timeout=60000)
        before = pg.evaluate(TIMINGS)
        pg.evaluate("window.__lt = []; window.__jt = []; window.__jl = [];")
        pg.keyboard.down("KeyW")
        pg.wait_for_timeout(args.walk_ms)
        pg.keyboard.up("KeyW")
        pg.wait_for_function("window.__l0.settled()", timeout=30000)
        pg.wait_for_timeout(300)
        long_tasks = pg.evaluate("window.__lt")
        after = pg.evaluate(TIMINGS)
        prof = pg.evaluate("({ tiles: window.__jt, lights: window.__jl, stats: Level0GL.stats(), perf: document.getElementById('scene-perf').textContent })")
        roam = pg.evaluate("__l0.roam()")
        side = pg.evaluate("(() => { const r = __l0.roam(); return r ? Level0Seam.side(r.x, r.feet, r.z) : null; })()")
        pg.evaluate(IDLE)
        pg.wait_for_timeout(3000)
        idle = pg.evaluate("window.__idle")
        pg.screenshot(path="/tmp/jank-entry.png")
        ctx.close()
        b.close()

    print("start", start, "-> roam", json.dumps(roam), "side", side)
    print("long tasks during entry", long_tasks)
    print("timings before", json.dumps(before))
    print("timings after ", json.dumps(after))
    tms = sorted(x["ms"] for x in prof["tiles"]); lms = sorted(x["ms"] for x in prof["lights"])
    med = lambda a: (a[len(a) // 2] if len(a) % 2 else (a[len(a) // 2 - 1] + a[len(a) // 2]) / 2) if a else None
    print("stream during entry", json.dumps({
        "tiles": len(tms), "tileWorkerMsMedian": med(tms), "tileWorkerMsMax": tms[-1] if tms else None,
        "lights": len(lms), "lightWorkerMsMedian": med(lms), "lightWorkerMsMax": lms[-1] if lms else None,
        "glStats": prof["stats"], "perf": prof["perf"]}))
    print("idle after walk", idle)
    print("console errors", errors)
    if errors:
        print("FAIL: console errors")
        sys.exit(1)
    if side != "new":
        print("FAIL: the walk did not reach the generated-world side of the seam")
        sys.exit(1)
    worst = max(long_tasks) if long_tasks else 0
    if worst > LONG_TASK_LIMIT:
        print(f"FAIL: long task {worst} ms > {LONG_TASK_LIMIT} ms")
        sys.exit(1)
    if idle["raf"] or idle["writes"]:
        print("FAIL: not idle after the walk")
        sys.exit(1)
    print("PASS: entered new world, worst long task", worst, "ms, idle 0/0")


if __name__ == "__main__":
    main()
