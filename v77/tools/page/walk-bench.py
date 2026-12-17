#!/usr/bin/env python3
"""Walk-in benchmark: the real path from the tour into the quantum deep level.

    python3 -m http.server 8417 --bind 127.0.0.1     # in the repo
    python3 tools/page/walk-bench.py [--url URL] [--repeats 3] [--devices desktop,phone] [--rates 1,6]

Each run loads the page fresh (measuring the tour-only first still from navigation), enters
free roam inside Room 0, walks west through the core doorway and out into the procedural
level with W held and a greedy wall-avoiding look, records the long tasks of that entry,
then holds W for 3 s at depth >= 3 and again at depth >= 6. It reports fps (moving frames per
second, capped by the site at ~30), the moving width, the longest long task after the entry,
and whether the site switched itself to Still. It writes /tmp/walk-bench.json.

The walk is a real movement path: position changes only through the site's own free-roam
code. `__l0.look()` is a test hook that changes the heading without moving the body.

Development only: not linked from the site and not precached.
"""
import argparse
import json
import math
import statistics
import sys
from playwright.sync_api import sync_playwright

CHROME = "/usr/bin/chromium"
START = (5.5, 4.5, 270)       # in Room 0, facing the west doorway
DEPTH6 = (8 * 16 + 8, 7 * 16 + 8, 0)   # chunk (8,7), depth 6

STEER = """(yaws) => {
  const r = __l0.roam();
  if (!r) return null;
  const out = [];
  for (const yaw of yaws) {
    const a = yaw * Math.PI / 180, dx = Math.sin(a), dz = Math.cos(a);
    let d = 0;
    while (d < 8) {
      const nx = r.x + dx * (d + 0.5), nz = r.z + dz * (d + 0.5);
      if (__l0.solid(nx, nz)) break;
      d += 0.5;
    }
    out.push(d);
  }
  return out;
}"""

FRAMES = """(() => {
  window.__frames = 0;
  const c = document.querySelector('.world-canvas-fast');
  if (!c) return false;
  const ctx = c.getContext('2d');
  if (!ctx.__wrapped) {
    const put = ctx.putImageData.bind(ctx);
    ctx.putImageData = (img, x, y) => { window.__frames++; return put(img, x, y); };
    ctx.__wrapped = true;
  }
  return true;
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


def depth(x, z):
    cx, cz = math.floor(x / 16), math.floor(z / 16)
    return max(0, -cx, cx - 2, -cz, cz - 1)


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

    def walk_to_depth(self, target_depth, max_s=30.0):
        """Hold W and steer west until the camera's chunk reaches target_depth."""
        self.marks = {}
        self.pg.evaluate(LONGTASK)
        self.marks["roamTo"] = self.pg.evaluate("performance.now()")
        pose = self.pg.evaluate(f"__l0.roamTo({START[0]},{START[1]},{START[2]},0)")
        if not pose:
            # the site had already switched itself to Still before free roam
            return False, 0, None, True
        self.pg.wait_for_function("window.__l0.settled()", timeout=30000)
        self.marks["walk"] = self.pg.evaluate("performance.now()")
        self.pg.keyboard.down("KeyW")
        reached = False
        moved_at = self.pg.evaluate("({x:__l0.roam().x, z:__l0.roam().z})")
        stall = 0
        t = 0.0
        while t < max_s:
            self.pg.wait_for_timeout(400)
            t += 0.4
            st = self.pg.evaluate("(() => { const r = __l0.roam(); return r ? {x:r.x,z:r.z,yaw:r.yaw} : null; })()")
            if st is None:
                self.pg.keyboard.up("KeyW")
                return False, 0, None, True
            if depth(st["x"], st["z"]) >= target_depth:
                reached = True
                self.marks["reached"] = self.pg.evaluate("performance.now()")
                self.marks["timings"] = self.pg.evaluate("JSON.stringify(__l0.timings)")
                break
            if math.hypot(st["x"] - moved_at["x"], st["z"] - moved_at["z"]) < 0.15:
                stall += 1
            else:
                stall = 0
                moved_at = st
            base = st["yaw"]
            offsets = (0, -20, 20, -40, 40, -60, 60, -90, 90)
            if stall > 2:
                offsets = (-90, 90, -120, 120, 180, -60, 60, -30, 30)
            yaws = [(base + o + 360) % 360 for o in offsets]
            dists = self.pg.evaluate(STEER, yaws)
            if dists is None:
                self.pg.keyboard.up("KeyW")
                return False, 0, None, True
            best = max(range(len(yaws)), key=lambda i: dists[i] - abs(offsets[i]) * 0.02)
            self.pg.evaluate(f"__l0.look({yaws[best]})")
        self.pg.keyboard.up("KeyW")
        self.marks["release"] = self.pg.evaluate("performance.now()")
        self.pg.wait_for_function("window.__l0.settled()", timeout=60000)
        self.marks["settled"] = self.pg.evaluate("performance.now()")
        self.walk_long_tasks = self.pg.evaluate("window.__lt")
        roam = self.pg.evaluate("__l0.roam()")
        if not roam:
            return reached, 0, None, True
        return reached, depth(roam["x"], roam["z"]), roam, False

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
    rows = []
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME, args=["--no-sandbox"])
        for rep in range(1, args.repeats + 1):
            # interleave the rates and devices within one repeat
            for rate in rates:
                for device in devices:
                    run = Run(b, args.url, device, rate)
                    reached, reached_depth, roam, stillEarly = run.walk_to_depth(3)
                    tasks = run.walk_long_tasks or []
                    marks = run.marks or {}
                    walk_t = marks.get("walk", 0); reached_t = marks.get("reached", 1e18)
                    roam_t = marks.get("roamTo", walk_t)
                    entry = max((x["d"] for x in tasks if walk_t <= x["t"] <= reached_t), default=0) if tasks else 0
                    roam = max((x["d"] for x in tasks if roam_t <= x["t"] < walk_t), default=0) if tasks else 0
                    settle = max((x["d"] for x in tasks if x["t"] > reached_t), default=0) if tasks else 0
                    overall = max((x["d"] for x in tasks), default=0) if tasks else 0
                    deep3 = run.hold_w() if reached and not stillEarly else None
                    d6 = None
                    deep6 = None
                    if not stillEarly and not run.pg.evaluate("document.documentElement.classList.contains('still')"):
                        # depth 6: a teleport after the entry, so the row measures hold-W only
                        run.pg.evaluate(f"__l0.roamTo({DEPTH6[0]},{DEPTH6[1]},{DEPTH6[2]},0)")
                        run.pg.wait_for_function("window.__l0.settled()", timeout=60000)
                        d6 = depth(*run.pg.evaluate("(() => { const r=__l0.roam(); return r ? [r.x,r.z] : [0,0]; })()"))
                        if not run.pg.evaluate("document.documentElement.classList.contains('still')"):
                            deep6 = run.hold_w()
                    idle = run.idle()
                    pw = None
                    try:
                        pw = run.pg.evaluate("window.__l0 && __l0.prewarm ? __l0.prewarm() : null")
                    except Exception:
                        pass
                    row = {
                        "repeat": rep, "device": device, "rate": rate,
                        "first_still_nav_ms": round(run.first_still),
                        "entry_reached_depth": reached_depth,
                        "entry_walk_longest_task": overall,
                        "entry_walk_task": entry,
                        "entry_roam_task": roam,
                        "entry_crossing_task": entry,
                        "entry_settle_task": settle,
                        "entry_tasks": run.walk_long_tasks,
                        "entry_marks": getattr(run, "marks", None),
                        "prewarm": pw,
                        "entry_auto_still": stillEarly or run.pg.evaluate("document.documentElement.classList.contains('still')"),
                        "deep3": deep3, "depth6_chunk_depth": d6, "deep6": deep6,
                        "idle": idle, "errors": run.errors,
                    }
                    rows.append(row)
                    print(json.dumps(row))
                    run.close()
        b.close()
    with open(args.out, "w") as f:
        json.dump(rows, f, indent=1)
    print("wrote", args.out)
    # Hard entry gate: the real tour -> deep walk must not leave a >100 ms long task at 1x.
    # The gate is the real walk (walk start -> depth reached); the roamTo hook is reported
    # separately. A cold teleport build is not the walking user path.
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
