#!/usr/bin/env python3
"""Deep-entry jank check: walk from the guard band into depth >= 3 and fail on a long task.

    python3 -m http.server 8417 --bind 127.0.0.1     # in the repo
    python3 tools/page/jank-check.py [--url URL] [--walk-ms N]

It drives headless Chromium through Playwright (the same /usr/bin/chromium the bench uses)
with ?bench, starts in a depth-2 chunk that has a clear crossing into depth 3, waits for the
prewarm to finish, then holds W across the seam. A PerformanceObserver records every long
task; the check fails on any task over 100 ms. It also prints the hook's timings split
(observe / focus / refresh / plans), the first-still CPU and the idle counts after the walk.

Development only: not linked from the site and not precached.
"""
import argparse
import json
import sys

from playwright.sync_api import sync_playwright

CHROME = "/usr/bin/chromium"
START = (68.5, 60.5)          # chunk (4,3), depth 2, clear at z = 64 into chunk (4,4)
LONG_TASK_LIMIT = 100.0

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
        pg.evaluate(f"__l0.roamTo({START[0]},{START[1]},0,0)")
        pg.wait_for_function("window.__l0.settled()", timeout=30000)
        pg.wait_for_timeout(3000)                      # prewarm + prebake the next window
        before = pg.evaluate(TIMINGS)
        pg.evaluate("window.__lt = [];")
        pg.keyboard.down("KeyW")
        pg.wait_for_timeout(args.walk_ms)
        pg.keyboard.up("KeyW")
        pg.wait_for_function("window.__l0.settled()", timeout=30000)
        pg.wait_for_timeout(300)
        long_tasks = pg.evaluate("window.__lt")
        after = pg.evaluate(TIMINGS)
        roam = pg.evaluate("__l0.roam()")
        pg.evaluate(IDLE)
        pg.wait_for_timeout(3000)
        idle = pg.evaluate("window.__idle")
        pg.screenshot(path="/tmp/jank-entry.png")
        ctx.close()
        b.close()

    depth = max(0, -int(roam["x"] // 16), int(roam["x"] // 16) - 2,
                -int(roam["z"] // 16), int(roam["z"] // 16) - 1)
    print("start", START, "-> roam", json.dumps(roam), "depth", depth)
    print("long tasks during entry", long_tasks)
    print("timings before", json.dumps(before))
    print("timings after ", json.dumps(after))
    print("idle after walk", idle)
    print("console errors", errors)
    if errors:
        print("FAIL: console errors")
        sys.exit(1)
    if depth < 3:
        print("FAIL: the walk did not reach depth >= 3 (blocked at the seam)")
        sys.exit(1)
    worst = max(long_tasks) if long_tasks else 0
    if worst > LONG_TASK_LIMIT:
        print(f"FAIL: long task {worst} ms > {LONG_TASK_LIMIT} ms")
        sys.exit(1)
    if idle["raf"] or idle["writes"]:
        print("FAIL: not idle after the walk")
        sys.exit(1)
    print("PASS: entered depth", depth, "worst long task", worst, "ms, idle 0/0")


if __name__ == "__main__":
    main()
