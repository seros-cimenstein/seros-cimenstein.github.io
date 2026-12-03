/* Roam's body: a distance-driven gait, a nod and drop on springs, a lean into strafes.
   Pure: no DOM, no allocation per step. World turns the outputs into a pose offset,
   a lens shift (nod) and a CSS roll with its overscan zoom.

   No two strides move the same. Each body is one walker, drawn once from its seed: how deep it
   bobs, how much it sways and rolls, and one leg a little heavier than the other. On top of
   that every footfall draws the next stride's own depth, sway, roll, twist and length, which
   the outputs glide to, so the motion never loops. Jumps and landings vary the same way. */
(function () {
  'use strict';

  const PI = Math.PI, DEG = PI / 180;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  // xorshift32 over g.rs: a body's own random stream, seeded so a check can replay it.
  function rand(g) {
    let x = g.rs;
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    g.rs = x || 0x9e3779b9;
    return g.rs / 4294967296;
  }
  // Roughly normal, mean 0, sd about 1 (sum of three uniforms).
  const wobble = (g) => (rand(g) + rand(g) + rand(g) - 1.5) * 2;

  function create(seed) {
    const g = {
      phase: 0, steps: 0, amt: 0, run: 0, idle: 1, fwd: 0, lean: 0,
      nod: 0, nodV: 0, drop: 0, dropV: 0,
      rs: (seed >>> 0) || 0x2545f491,
      me: null,
      // This stride (k) gliding to the next stride's draw (t): bob depth, sway, roll, yaw, length, twist.
      k: { bob: 1, sway: 1, roll: 1, yaw: 1, stride: 1, twist: 0 },
      t: { bob: 1, sway: 1, roll: 1, yaw: 1, stride: 1, twist: 0 },
      out: { dy: 0, side: 0, yaw: 0, roll: 0, nod: 0, zoom: 1, step: 0 },
    };
    g.me = {
      bob: 0.88 + 0.24 * rand(g), sway: 0.85 + 0.3 * rand(g), roll: 0.85 + 0.3 * rand(g),
      yaw: 0.8 + 0.4 * rand(g), limp: (rand(g) - 0.5) * 0.18,
    };
    return g;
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
    for (const k in g.k) g.k[k] = g.t[k] = k === 'twist' ? 0 : 1;
    zeroOut(g.out);
    g.out.step = 0;
  }

  // The next stride's draw; foot is +1 or -1 (which leg lands), the heavier leg dips deeper.
  function drawStride(g, foot) {
    const t = g.t, me = g.me;
    t.bob = me.bob * (1 + foot * me.limp) * clamp(1 + wobble(g) * 0.09, 0.75, 1.25);
    t.sway = me.sway * clamp(1 + wobble(g) * 0.12, 0.7, 1.3);
    t.roll = me.roll * clamp(1 + wobble(g) * 0.12, 0.7, 1.3);
    t.yaw = me.yaw * clamp(1 + wobble(g) * 0.2, 0.5, 1.5);
    t.stride = clamp(1 + wobble(g) * 0.015, 0.96, 1.04);
    t.twist = clamp(wobble(g) * 0.08, -0.2, 0.2);
  }

  // At rest within a tenth of a pixel of lens shift (0.01 deg nod) and a millimetre of drop.
  function settled(g) {
    return g.amt < 5e-3 && Math.abs(g.nod) < 1e-2 && Math.abs(g.nodV) < 0.1 &&
      Math.abs(g.drop) < 2e-4 && Math.abs(g.dropV) < 2e-3 && Math.abs(g.lean) < 2e-3;
  }

  // i = { dt, moved, fwd, lat, run, impact, motion, aspect, air, jump, crouch }: moved is the
  // distance actually covered this frame (m), fwd/lat the camera-relative velocity (m/s),
  // impact the landing speed (m/s, 0 when not landing), air whether the feet are off the floor,
  // jump true on the take-off frame, crouch 0..1. The phase advances with distance walked, so a
  // body pressed against a wall or flying through the air takes no steps; the footfall is the
  // cusp of |sin(phase)|, where dy dips.
  function step(g, i) {
    const out = g.out, dt = i.dt, moved = i.air ? 0 : i.moved, crouch = i.crouch || 0;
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

    const stride = (0.72 + (0.95 - 0.72) * g.run) * (1 - 0.25 * crouch) * g.k.stride;
    const k0 = Math.floor(g.phase / PI);
    g.phase += moved / stride * PI;
    const k1 = Math.floor(g.phase / PI);
    if (k1 !== k0 && i.impact === 0) {
      g.steps += k1 - k0;
      out.step = (k1 & 1) ? -1 : 1;
      drawStride(g, out.step);
    }
    const glide = Math.min(1, dt * 8);
    for (const key in g.k) g.k[key] += (g.t[key] - g.k[key]) * glide;

    if (!i.motion) {
      zeroBody(g);
      g.fwd = i.fwd;
      zeroOut(out);
      return out;
    }

    const want = i.air ? 0 : clamp((speed - 0.15) / 1.0, 0, 1);
    g.amt += (want - g.amt) * Math.min(1, dt * (want > g.amt ? 5 : 9));

    // Springs: semi-implicit Euler in sub-steps of at most 1/120 s.
    const accel = clamp((i.fwd - g.fwd) / dt, -8, 8);
    g.fwd = i.fwd;
    if (i.impact > 0) {
      const k = Math.min(i.impact, 6) * (0.8 + 0.4 * rand(g));
      g.dropV -= k * 0.32;
      g.nodV -= k * 2.2;
    }
    if (i.jump) {
      // Take-off: the legs drive, the head tips back a touch.
      const k = 0.8 + 0.4 * rand(g);
      g.dropV -= 0.35 * k;
      g.nodV += 3.5 * k;
    }
    const n = Math.max(1, Math.ceil(dt * 120)), h = dt / n;
    for (let s = 0; s < n; s++) {
      g.nodV += (-121 * g.nod - 11 * g.nodV + 8 * accel) * h;   // ω 11, ζ 0.5
      g.nod += g.nodV * h;
      g.dropV += (-144 * g.drop - 13.2 * g.dropV) * h;          // ω 12, ζ 0.55
      g.drop += g.dropV * h;
    }
    g.lean += (-clamp(i.lat, -3.2, 3.2) * 0.12 - g.lean) * Math.min(1, dt * 6);

    const s = Math.sin(g.phase), b = Math.abs(s) - 0.6, r = g.run, amt = g.amt, k = g.k;
    const low = 1 - 0.45 * crouch;
    const rollAmp = lerp(0.35, 0.60, r) * amt * k.roll * low;
    out.dy = b * lerp(0.040, 0.065, r) * amt * k.bob * low + g.drop;
    out.side = s * lerp(0.012, 0.020, r) * amt * k.sway * low;
    out.roll = -s * rollAmp + g.lean;
    out.yaw = (Math.sin(g.phase + 0.9) * lerp(0.28, 0.40, r) * k.yaw + k.twist) * amt;
    out.nod = b * lerp(0.35, 0.60, r) * amt * k.bob * low + g.nod;
    const env = (rollAmp + Math.abs(g.lean)) * DEG;
    out.zoom = env > 0 ? Math.cos(env) + Math.sin(env) * i.aspect : 1;

    if (moved < 1e-4 && !i.air && settled(g)) {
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
