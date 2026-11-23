/* Roam's body: a distance-driven gait, a nod and drop on springs, a lean into strafes.
   Pure: no DOM, no allocation per step. World turns the outputs into a pose offset,
   a lens shift (nod) and a CSS roll with its overscan zoom. */
(function () {
  'use strict';

  const PI = Math.PI, DEG = PI / 180;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  function create() {
    return {
      phase: 0, steps: 0, amt: 0, run: 0, idle: 1, fwd: 0, lean: 0,
      nod: 0, nodV: 0, drop: 0, dropV: 0,
      out: { dy: 0, side: 0, yaw: 0, roll: 0, nod: 0, zoom: 1, step: 0 },
    };
  }

  function zeroOut(o) {
    o.dy = 0; o.side = 0; o.yaw = 0; o.roll = 0; o.nod = 0; o.zoom = 1;
  }

  // Motion state only: run is gait (stride, sound), kept when motion is off.
  function zeroBody(g) {
    g.amt = 0; g.fwd = 0; g.lean = 0;
    g.nod = 0; g.nodV = 0; g.drop = 0; g.dropV = 0;
  }

  function reset(g) {
    zeroBody(g);
    g.run = 0;
    g.phase = 0; g.steps = 0; g.idle = 1;
    zeroOut(g.out);
    g.out.step = 0;
  }

  // At rest within a tenth of a pixel of lens shift (0.01 deg nod) and a millimetre of drop.
  function settled(g) {
    return g.amt < 5e-3 && Math.abs(g.nod) < 1e-2 && Math.abs(g.nodV) < 0.1 &&
      Math.abs(g.drop) < 2e-4 && Math.abs(g.dropV) < 2e-3 && Math.abs(g.lean) < 2e-3;
  }

  // i = { dt, moved, fwd, lat, run, impact, motion, aspect }: moved is the distance actually
  // covered this frame (m), fwd/lat the camera-relative velocity (m/s), impact the landing
  // speed (m/s, 0 when not landing). The phase advances with distance, so a body pressed
  // against a wall takes no steps; the footfall is the cusp of |sin(phase)|, where dy dips.
  function step(g, i) {
    const out = g.out, dt = i.dt, moved = i.moved;
    out.step = 0;
    if (!(dt > 0)) { zeroOut(out); return out; }

    const speed = moved / dt;
    g.run += ((i.run && speed > 2.2 ? 1 : 0) - g.run) * Math.min(1, dt * 5);

    // After a rest, the first footfall comes a little under half a stride in.
    if (moved < 1e-4) g.idle += dt;
    else {
      if (g.idle > 0.25) g.phase = Math.floor(g.phase / PI) * PI + 0.55 * PI;
      g.idle = 0;
    }

    const stride = 0.72 + (0.95 - 0.72) * g.run;
    const k0 = Math.floor(g.phase / PI);
    g.phase += moved / stride * PI;
    const k1 = Math.floor(g.phase / PI);
    if (k1 !== k0 && i.impact === 0) {
      g.steps += k1 - k0;
      out.step = (k1 & 1) ? -1 : 1;
    }

    if (!i.motion) {
      zeroBody(g);
      g.fwd = i.fwd;
      zeroOut(out);
      return out;
    }

    const want = clamp((speed - 0.15) / 1.0, 0, 1);
    g.amt += (want - g.amt) * Math.min(1, dt * (want > g.amt ? 5 : 9));

    // Springs: semi-implicit Euler in sub-steps of at most 1/120 s.
    const accel = clamp((i.fwd - g.fwd) / dt, -8, 8);
    g.fwd = i.fwd;
    if (i.impact > 0) {
      const k = Math.min(i.impact, 6);
      g.dropV -= k * 0.32;
      g.nodV -= k * 2.2;
    }
    const n = Math.max(1, Math.ceil(dt * 120)), h = dt / n;
    for (let s = 0; s < n; s++) {
      g.nodV += (-121 * g.nod - 11 * g.nodV + 8 * accel) * h;   // ω 11, ζ 0.5
      g.nod += g.nodV * h;
      g.dropV += (-144 * g.drop - 13.2 * g.dropV) * h;          // ω 12, ζ 0.55
      g.drop += g.dropV * h;
    }
    g.lean += (-clamp(i.lat, -3.2, 3.2) * 0.12 - g.lean) * Math.min(1, dt * 6);

    const s = Math.sin(g.phase), b = Math.abs(s) - 0.6, r = g.run, amt = g.amt;
    const rollAmp = lerp(0.35, 0.60, r) * amt;
    out.dy = b * lerp(0.040, 0.065, r) * amt + g.drop;
    out.side = s * lerp(0.012, 0.020, r) * amt;
    out.roll = -s * rollAmp + g.lean;
    out.yaw = Math.sin(g.phase + 0.9) * lerp(0.28, 0.40, r) * amt;
    out.nod = b * lerp(0.35, 0.60, r) * amt + g.nod;
    const env = (rollAmp + Math.abs(g.lean)) * DEG;
    out.zoom = env > 0 ? Math.cos(env) + Math.sin(env) * i.aspect : 1;

    if (moved < 1e-4 && settled(g)) {
      zeroBody(g);
      g.run = 0;
      zeroOut(out);
    }
    return out;
  }

  const Gait = { create, reset, step, settled };
  if (typeof window !== 'undefined') window.Gait = Gait;
  if (typeof module !== 'undefined') module.exports = Gait;
})();
