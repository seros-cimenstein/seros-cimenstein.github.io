/* People's walk and run (docs/PEOPLE.md, phases 2 and 4): procedural and seeded, never
   looping. Pure and DOM-free; nothing is allocated per step.

   Balance. The body is a linear inverted pendulum over the stance foot: the centre of mass
   falls away from it (x'' = ω²(x − s), ω = √(g / z0)), and each footfall goes where the
   pendulum will need it, read from its divergent part ξ = x + v/ω (the capture point)
   predicted at touchdown. Cadence, width and heading vary from step to step. A hot walker
   occasionally scuffs a step, letting his weight run past the short foothold. The opposite
   hand comes out late, the next foothold aims for the escaping capture point, and the load
   settles over two quieter steps. The rest of the walk does not share that disturbance.

   Stride.create(recipe, seed, T) → walker; Stride.reset(w, x, z, heading) stands it;
   Stride.resume(w, rag, inp) takes the live pose, root momentum and contacts after rising.
   Stride.step(w, dt, input) moves it (input: speed m/s, run 0..1, goal heading in radians
   or NaN, solid(x, z) optional for walls, push(x, z, r) optional: a circle of radius r pushed
   out of the walls, returning [x, z]; floorSpan(x0, z0, x, z) optional, fraction of a move
   with continuous floor support). The body keeps w.side clear of walls and the arms give
   way near them. After a step w.x, w.z and w.yawDeg place the root and w.pose holds
   body-local joint positions and rotations for Figure.place(recipe, w.x, floorY, w.z,
   w.yawDeg, out, w.pose). Stride.drift(w, lo, hi) lets T wander between lo and hi on two
   waves (reset() keeps it going). By default a severe stumble can raise w.fallNow for the
   caller's ragdoll; allowFall: false keeps the scuff and catch without that handoff. */

/* Opt in with create(recipe, seed, T, { loadBearing: true }). That walker holds
   world-space contacts, drives its mass from them, and changes support only after
   a checked landing. Its terrain input adds groundAt(x,z) (height or NaN) and
   footSpan(x0,z0,x,z) (continuous clearance and support for a shoe). */
(function () {
  'use strict';

  const G = 9.81, PI = Math.PI, TAU = PI * 2;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
  const wrapPi = (a) => { while (a > PI) a -= TAU; while (a < -PI) a += TAU; return a; };

  // Joints, as every recipe names them. Side 0 is R (+x), side 1 is L.
  const NAMES = ['pelvis', 'waist', 'chest', 'neck', 'head',
    'shR', 'elR', 'wrR', 'haR', 'shL', 'elL', 'wrL', 'haL',
    'hipR', 'knR', 'anR', 'ftR', 'hipL', 'knL', 'anL', 'ftL'];
  const PEL = 0, WAI = 1, CHE = 2, NEC = 3, HEA = 4;
  const ARM = [[5, 6, 7, 8], [9, 10, 11, 12]];   // shoulder, elbow, wrist, hand
  const LEG = [[13, 14, 15, 16], [17, 18, 19, 20]]; // hip, knee, ankle, ball of the foot
  const SGN = [1, -1];
  const HEEL = 0.06; // support point: this far behind the ball of the foot
  // Eight unit directions on the floor: the four sides, then the four corners.
  const PROBE = [1, 0, -1, 0, 0, 1, 0, -1, 0.7071, 0.7071, -0.7071, 0.7071, 0.7071, -0.7071, -0.7071, -0.7071];

  // xorshift32 over w.rs, as in gait.js; roughly normal draws from three uniforms.
  function rand(w) {
    let x = w.rs;
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    w.rs = x || 0x9e3779b9;
    return w.rs / 4294967296;
  }
  const gauss = (w) => (rand(w) + rand(w) + rand(w) - 1.5) * 2;

  /* ---------- 3 × 3 rotations, row-major in Float64Arrays at an offset ---------- */
  // M = Ry(yaw) · Rx(pitch) · Rz(roll). Pitch > 0 tips +y toward +z (forward); roll > 0 tips
  // +y toward −x; yaw > 0 turns +z toward +x.
  function euler(M, o, yaw, pitch, roll) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cr = Math.cos(roll), sr = Math.sin(roll);
    M[o] = cy * cr + sy * sp * sr; M[o + 1] = -cy * sr + sy * sp * cr; M[o + 2] = sy * cp;
    M[o + 3] = cp * sr; M[o + 4] = cp * cr; M[o + 5] = -sp;
    M[o + 6] = -sy * cr + cy * sp * sr; M[o + 7] = sy * sr + cy * sp * cr; M[o + 8] = cy * cp;
  }
  // C = A · B (C must not alias A or B).
  function mul(A, ao, B, bo, C, co) {
    for (let i = 0; i < 3; i++) {
      const a0 = A[ao + i * 3], a1 = A[ao + i * 3 + 1], a2 = A[ao + i * 3 + 2];
      C[co + i * 3] = a0 * B[bo] + a1 * B[bo + 3] + a2 * B[bo + 6];
      C[co + i * 3 + 1] = a0 * B[bo + 1] + a1 * B[bo + 4] + a2 * B[bo + 7];
      C[co + i * 3 + 2] = a0 * B[bo + 2] + a1 * B[bo + 5] + a2 * B[bo + 8];
    }
  }
  // The shortest rotation taking unit u to unit v.
  function minRot(M, o, ux, uy, uz, vx, vy, vz) {
    const c = ux * vx + uy * vy + uz * vz;
    const kx = uy * vz - uz * vy, ky = uz * vx - ux * vz, kz = ux * vy - uy * vx;
    const s2 = kx * kx + ky * ky + kz * kz, q = 1 / Math.max(1e-9, 1 + c);
    M[o] = 1 + (kx * kx - s2) * q; M[o + 1] = -kz + kx * ky * q; M[o + 2] = ky + kx * kz * q;
    M[o + 3] = kz + ky * kx * q; M[o + 4] = 1 + (ky * ky - s2) * q; M[o + 5] = -kx + ky * kz * q;
    M[o + 6] = -ky + kz * kx * q; M[o + 7] = kx + kz * ky * q; M[o + 8] = 1 + (kz * kz - s2) * q;
  }

  function foot() {
    // x, z: support point on the floor; h: the ball's lift; yaw, pitch (heel up > 0).
    // l*: where the swing started; t*: where it is going.
    return { down: true, x: 0, z: 0, h: 0, yaw: 0, pitch: 0, lx: 0, lz: 0, lh: 0,
      lyaw: 0, lpitch: 0, lt: 0, tx: 0, tz: 0, tyaw: 0, bx: 0, bz: 0, scuff: 1 };
  }
  const stepDraw = () => ({ T: 0.56, L: 0, W: 0.17, th: 0, yawN: 0, arm: 1, lift: 1, off: 0, Lk: 1, ex: 0 });

  function create(recipe, seed, temperature, opts = {}) {
    const rest = new Float64Array(NAMES.length * 3);
    NAMES.forEach((n, i) => { const j = recipe.joints[n]; rest[i * 3] = j[0]; rest[i * 3 + 1] = j[1]; rest[i * 3 + 2] = j[2]; });
    const dist = (a, b) => Math.hypot(rest[a * 3] - rest[b * 3], rest[a * 3 + 1] - rest[b * 3 + 1], rest[a * 3 + 2] - rest[b * 3 + 2]);
    const w = {
      recipe, rest, T: clamp(+temperature || 0, 0, 1), rs: (seed >>> 0) || 0x2545f491,
      L1: [dist(13, 14), dist(17, 18)], L2: [dist(14, 15), dist(18, 19)],
      hipHalf: (rest[13 * 3] - rest[17 * 3]) / 2, hipY: rest[13 * 3 + 1], anY: rest[15 * 3 + 1],
      z0: rest[PEL * 3 + 1], omega: Math.sqrt(G / rest[PEL * 3 + 1]),
      t: 0, x: 0, z: 0, vx: 0, vz: 0, yaw: 0, yawDeg: 0, sx: 0, sz: 0, stance: 0, stepStart: 0,
      run: 0, runGoal: 0, stagger: 0, standing: true, transfer: 0,
      cur: stepDraw(), nxt: stepDraw(), etaX: 0, etaZ: 0,
      feet: [foot(), foot()],
      balance: 'steady', settle: 0, tripX: 0, tripZ: 0, tripSize: 0, tripArm: 0, mayFall: false, catchNow: 0,
      pelY: rest[PEL * 3 + 1], lf: 0, lr: 0, drop: 0, twist: 0,
      arm: [0, 0], armV: [0, 0], flail: [0, 0], guard: [1, 1], lurch: 0, load: 0,
      // Balance flings: arms thrown out to the side or one forward, as Pushistov does every
      // second or two (docs/PEOPLE.md, frame study). Targets and eased values per side.
      flA: [0, 0], flP: [0, 0], flAT: [0, 0], flPT: [0, 0], flEnd: 0, flNext: 0,
      hp: 0, hpv: 0, hr: 0, hrv: 0, look: 0, lookT: 0, lookNext: 0, avx: 0, avz: 0,
      steps: 0, stumbles: 0, footfall: 0, stumbleNow: 0, fallNow: 0, turn: 0, over: 0, inp: null, heat: null,
      // Falls, drift and organic upper-body looseness draw from their own stream, so the base walk is the seed's walk.
      fs: { rs: (((seed >>> 0) ^ 0x5bd1e995) >>> 0) || 0x9e3779b9 },
      org: new Float64Array(6), orgG: new Float64Array(6), orgT: new Float64Array(6), idle: 0,
      pose: { names: NAMES, pos: new Float64Array(NAMES.length * 3), rot: new Float64Array(NAMES.length * 9) },
      jointV: new Float64Array(NAMES.length * 3), prev: new Float64Array(NAMES.length * 3),
      recovery: { t: 0, pos: new Float64Array(NAMES.length * 3), rot: new Float64Array(NAMES.length * 9) },
      m: new Float64Array(9 * 8), fz: new Float64Array(2),
    };
    // How far a hanging arm reaches out from his middle, fur and all, plus room for a drunk
    // lean and twist to carry it further: the walls are kept this far off.
    w.side = Math.max(0.3, Math.hypot(rest[ARM[0][3] * 3], rest[ARM[0][3] * 3 + 2]) + 0.15);
    // Who this walker is, drawn once: cadence, arm swing, toe-out, step width, lift, a limp.
    w.me = {
      cad: 0.95 + 0.1 * rand(w), arm: 0.85 + 0.3 * rand(w), toe: 0.06 + 0.08 * rand(w),
      width: 0.15 + 0.05 * rand(w), lift: 0.85 + 0.3 * rand(w), limp: (rand(w) - 0.5) * 0.12,
    };
    if (opts.loadBearing) w.ground = {};
    return w;
  }

  // Temperature spreads, set at the sober (0.15) and drunk (0.85) ends of docs/PEOPLE.md's table.
  const byT = (w, sober, drunk) => Math.max(0, sober + (drunk - sober) * (w.T - 0.15) / 0.7);

  // Drunk, but not evenly: T wanders between lo and hi as two waves, a slow one that rises
  // and falls over 2 to 4 minutes and a quick one over 20 to 50 s. Each half-wave draws its
  // own length and height as it crosses the middle, so T never jumps and never repeats.
  function drift(w, lo, hi) {
    const f = w.fs;
    w.heat = { mid: (lo + hi) / 2, half: (hi - lo) / 2, ph: [rand(f) * TAU, rand(f) * TAU], amp: [0, 0], per: [0, 0] };
    wave(w, 0); wave(w, 1);
    heat(w, 0);
  }
  function wave(w, k) {
    const h = w.heat, f = w.fs;
    h.per[k] = k ? 20 + 30 * rand(f) : 120 + 120 * rand(f);
    h.amp[k] = h.half * (k ? 0.1 + 0.15 * rand(f) : 0.5 + 0.25 * rand(f));
  }
  function heat(w, dt) {
    const h = w.heat;
    let T = h.mid;
    for (let k = 0; k < 2; k++) {
      const was = Math.floor(h.ph[k] / PI);
      h.ph[k] += dt * TAU / h.per[k];
      if (h.ph[k] >= TAU) h.ph[k] -= TAU;
      if (Math.floor(h.ph[k] / PI) !== was) wave(w, k);
      T += h.amp[k] * Math.sin(h.ph[k]);
    }
    w.T = clamp(T, 0, 1);
  }

  function reset(w, x, z, heading, inp = null) {
    w.t = 0; w.x = x; w.z = z; w.vx = 0; w.vz = 0; w.yaw = heading;
    w.yawDeg = heading * 180 / PI;
    const rx = Math.cos(heading), rz = -Math.sin(heading);
    for (let s = 0; s < 2; s++) {
      const f = w.feet[s];
      f.down = true; f.h = 0; f.pitch = 0; f.yaw = heading; f.scuff = 1;
      f.x = x + rx * SGN[s] * w.hipHalf; f.z = z + rz * SGN[s] * w.hipHalf;
    }
    w.stance = 0; w.sx = w.feet[0].x; w.sz = w.feet[0].z; w.stepStart = 0;
    w.cur.th = heading; w.cur.T = 0.56; w.cur.L = 0; w.cur.W = w.me.width;
    w.nxt.th = heading; w.nxt.T = 0.56; w.nxt.L = 0; w.nxt.W = w.me.width;
    w.etaX = w.etaZ = 0;
    w.pelY = w.rest[PEL * 3 + 1];
    w.steps = 0; w.stumbles = 0; w.footfall = 0; w.stumbleNow = 0; w.catchNow = 0; w.fallNow = 0;
    w.balance = 'steady'; w.tripSize = 0; w.settle = 0; w.mayFall = false; w.standing = true; w.transfer = 0;
    // Standing still and steady: no swing, sway, lean, loll or stumble carried over.
    for (let s = 0; s < 2; s++) {
      w.arm[s] = 0; w.armV[s] = 0; w.flail[s] = 0; w.guard[s] = 1;
      w.flA[s] = w.flP[s] = w.flAT[s] = w.flPT[s] = 0;
    }
    w.flEnd = 0; w.flNext = 0.8;
    w.lr = w.lf = w.twist = w.drop = w.lurch = w.load = 0;
    w.hp = w.hpv = w.hr = w.hrv = w.look = w.lookT = w.lookNext = 0;
    w.avx = w.avz = 0; w.stagger = w.run = w.runGoal = w.idle = w.recovery.t = 0;
    w.cur.arm = w.nxt.arm = 1; w.inp = null;
    w.org.fill(0); w.orgG.fill(0); w.orgT.fill(0);
    if (w.ground) {
      Object.assign(w.ground, {
        floor: 0, yawV: 0, yawA: 0, ax: 0, az: 0, weight: 0, contactAt: 0, contactSide: 0,
        planAt: 0, brake: 1, scale: 1, shortened: 0, sway: 0, swayGoal: 0, swayT: 0,
        reach: 0, blocked: false, lost: false, route: false,
      });
      w.inp = inp;
      w.ground.floor = heightAt(w, inp, x, z);
      for (const f of w.feet) f.ground = heightAt(w, inp, f.x, f.z);
      if (!Number.isFinite(w.ground.floor) || w.feet.some(f => !Number.isFinite(f.ground))) w.ground.lost = true;
    }
    pose(w, 0);
    measure(w, 0);
  }

  const RECOVER = 0.26;
  function resume(w, rag, inp) {
    reset(w, rag.x, rag.z, rag.ayaw);
    const v = w.recovery, p = rag.pose.pos, r = rag.pose.rot;
    const c = Math.cos(w.yaw), s = Math.sin(w.yaw), floor = rag.y - rag.floor;
    w.inp = inp;
    w.avx = w.vx = rag.vx || 0; w.avz = w.vz = rag.vz || 0;
    euler(w.m, 0, -w.yaw, 0, 0);
    for (let j = 0; j < NAMES.length; j++) {
      const i = j * 3;
      v.pos[i] = c * p[i] - s * p[i + 2]; v.pos[i + 1] = p[i + 1] + floor;
      v.pos[i + 2] = s * p[i] + c * p[i + 2];
      mul(w.m, 0, r, j * 9, v.rot, j * 9);
    }
    for (let side = 0; side < 2; side++) {
      const f = w.feet[side], ft = LEG[side][3], i = ft * 3, q = ft * 9;
      f.yaw = wrapPi(w.yaw + Math.atan2(v.rot[q + 2], v.rot[q + 8]));
      f.pitch = clamp(Math.atan2(-v.rot[q + 5], Math.hypot(v.rot[q + 2], v.rot[q + 8])), -0.35, 0.60);
      f.x = w.x + p[i] - Math.sin(f.yaw) * HEEL;
      f.z = w.z + p[i + 2] - Math.cos(f.yaw) * HEEL;
      f.h = v.pos[i + 1] - w.rest[i + 1];
      f.down = !!(rag.contact && rag.contact[ft]) || f.h < 0.025;
      if (!f.down) lift(w, f);
    }
    const a = w.feet[0], b = w.feet[1], support = rag.supportFoot;
    if (a.down !== b.down) w.stance = a.down ? 0 : 1;
    else if (support === 0 || support === 1) w.stance = support;
    else w.stance = Math.hypot(w.x + w.vx / w.omega - a.x, w.z + w.vz / w.omega - a.z) <
      Math.hypot(w.x + w.vx / w.omega - b.x, w.z + w.vz / w.omega - b.z) ? 0 : 1;
    const f = w.feet[w.stance];
    w.sx = f.x; w.sz = f.z;
    w.standing = a.down && b.down;
    pose(w, 0);
    // Keep the exact incoming pose while the live foot anchors and moving pelvis take
    // over. The short-lived difference is relative to the solver, not a frozen world pose.
    for (let i = 0; i < v.pos.length; i++) v.pos[i] -= w.pose.pos[i];
    v.t = RECOVER;
    reconcile(w, 0);
    measure(w, 0);
    for (let i = 0; i < w.jointV.length; i += 3) {
      w.jointV[i] = w.vx;
      w.jointV[i + 2] = w.vz;
    }
    for (let side = 0; side < 2; side++) if (w.feet[side].down) w.jointV.fill(0, LEG[side][3] * 3, LEG[side][3] * 3 + 3);
  }

  function reconcile(w, dt) {
    const v = w.recovery;
    if (v.t <= 0) return;
    v.t = Math.max(0, v.t - dt);
    const k = smooth(v.t / RECOVER), P = w.pose.pos, R = w.pose.rot, Q = v.rot;
    for (let i = 0; i < P.length; i++) P[i] += v.pos[i] * k;
    for (let i = 0; i < R.length; i += 9) {
      // Normalize two interpolated axes and rebuild the third so plush offsets don't shear.
      let x = lerp(R[i], Q[i], k), y = lerp(R[i + 3], Q[i + 3], k), z = lerp(R[i + 6], Q[i + 6], k);
      let u = lerp(R[i + 1], Q[i + 1], k), b = lerp(R[i + 4], Q[i + 4], k), c = lerp(R[i + 7], Q[i + 7], k);
      const d = Math.hypot(x, y, z);
      if (d < 1e-6) continue;
      x /= d; y /= d; z /= d;
      const dot = x * u + y * b + z * c;
      u -= x * dot; b -= y * dot; c -= z * dot;
      const e = Math.hypot(u, b, c);
      if (e < 1e-6) continue;
      u /= e; b /= e; c /= e;
      R[i] = x; R[i + 3] = y; R[i + 6] = z; R[i + 1] = u; R[i + 4] = b; R[i + 7] = c;
      R[i + 2] = y * c - z * b; R[i + 5] = z * u - x * c; R[i + 8] = x * b - y * u;
    }
  }

  function measure(w, dt) {
    const P = w.pose.pos, V = w.jointV, B = w.prev, c = Math.cos(w.yaw), s = Math.sin(w.yaw);
    for (let i = 0; i < P.length; i += 3) {
      const x = w.x + c * P[i] + s * P[i + 2], y = P[i + 1] + (w.ground ? w.ground.floor : 0), z = w.z - s * P[i] + c * P[i + 2];
      V[i] = dt > 0 ? (x - B[i]) / dt : 0;
      V[i + 1] = dt > 0 ? (y - B[i + 1]) / dt : 0;
      V[i + 2] = dt > 0 ? (z - B[i + 2]) / dt : 0;
      B[i] = x; B[i + 1] = y; B[i + 2] = z;
    }
  }

  function openAt(inp, x, z) { return !inp.solid || !inp.solid(x, z); }

  // The next step's own duration, length, width and heading.
  function draw(w, s, inp, steer = true) {
    const spd = Math.max(0, +inp.speed || 0);
    const idle = spd < 0.18 ? 1 - spd / 0.18 : 0;
    w.idle = idle;
    const T0 = lerp(0.50, 0.34, w.run) * w.me.cad;
    let T = T0 * (1 + byT(w, 0.03, 0.23) * 0.5 * gauss(w)), Lmul = 1;
    if (rand(w) < byT(w, 0, 0.06)) { T *= 1.25; Lmul = 0.72; }          // a hesitation
    T = clamp(T, 0.26, 0.95);
    if (idle > 0) T = lerp(T, 1.85 + 0.65 * rand(w.fs), idle);
    let L = spd * T * Lmul * (1 + byT(w, 0.04, 0.20) * 0.5 * gauss(w)) * (1 + w.me.limp * SGN[w.stance]);
    if (idle > 0) L *= (1 - idle * 0.90);
    L = clamp(L, -0.1, lerp(0.75, 1.3, w.run));
    const W = clamp(w.me.width + byT(w, 0.02, 0.09) * 0.5 * gauss(w), 0.11, 0.34);
    let th = w.cur.th + byT(w, 0.008, 0.16) * gauss(w);
    // A hot walker follows his lean: the heading drifts toward where the body is going.
    const sp = Math.hypot(w.vx, w.vz);
    if (sp > 0.2) th += byT(w, 0, 0.15) * wrapPi(Math.atan2(w.vx, w.vz) - w.cur.th);
    // He still means to go somewhere: pulled back to the goal, never more than so far off it.
    if (Number.isFinite(inp.goal)) {
      const off = wrapPi(th - inp.goal) * (1 - lerp(0.25, 0.08, w.T)), lim = lerp(0.35, 0.6, w.T);
      th = inp.goal + clamp(off, -lim, lim);
    }
    // Walls ahead: turn toward the first open bearing, either side first at random. A wall
    // close at one side eases him back toward the open side.
    if (steer && inp.solid) {
      const look = 0.5 + 0.45 * spd, c = Math.cos(th), sn = Math.sin(th);
      const wr = !openAt(inp, w.x + c * 0.8, w.z - sn * 0.8), wl = !openAt(inp, w.x - c * 0.8, w.z + sn * 0.8);
      if (wr !== wl) th += wr ? -0.12 : 0.12;
      if (!openAt(inp, w.x + Math.sin(th) * look, w.z + Math.cos(th) * look)) {
        const first = rand(w) < 0.5 ? 1 : -1;
        for (let k = 1; k <= 6; k++) {
          const a = th + first * (k & 1 ? 1 : -1) * 0.45 * ((k + 1) >> 1);
          if (openAt(inp, w.x + Math.sin(a) * look, w.z + Math.cos(a) * look)) { th = a; break; }
        }
        L *= 0.85;
      }
    }
    s.T = T; s.L = L; s.W = W; s.th = wrapPi(th);
    s.yawN = byT(w, 0.03, 0.18) * 0.5 * gauss(w);
    s.arm = 1 + byT(w, 0.05, 0.28) * 0.5 * gauss(w);
    s.lift = w.me.lift * (1 + byT(w, 0.05, 0.3) * 0.5 * gauss(w));
    if (w.ground) {
      // The loaded walker keeps this step's own draws: where it veers, how far it reaches,
      // and how far off his line the foot lands.
      s.off = Number.isFinite(inp.goal) ? wrapPi(s.th - inp.goal) : 0;
      s.Lk = spd * T > 1e-3 ? clamp(L / (spd * T), 0.45, 1.6) : 1;
      s.ex = byT(w, 0.004, 0.075) * gauss(w);
    }
    // A drunk run falls back to a stagger for a few steps, then picks up again.
    if (w.stagger > 0) w.stagger--;
    else if (inp.run > 0.5 && rand(w) < byT(w, 0, 0.06)) w.stagger = 2 + ((rand(w) * 3) | 0);
    w.runGoal = w.stagger > 0 || w.balance !== 'steady' ? 0 : clamp(+inp.run || 0, 0, 1);
  }

  function lift(w, f) {
    f.down = false; f.lx = f.x; f.lz = f.z; f.lh = f.h; f.lyaw = f.yaw; f.lpitch = f.pitch; f.lt = w.t;
  }
  // Floor distance from foot `side`'s hip to its support point.
  function footFar(w, f, side) {
    return Math.hypot(w.x + Math.cos(w.yaw) * SGN[side] * w.hipHalf - f.x, w.z - Math.sin(w.yaw) * SGN[side] * w.hipHalf - f.z);
  }
  // How far the pelvis may sink to reach a foot: a walk dips a little, a run more, a drunk more.
  function dipMax(w) { return lerp(0.08, 0.14, w.run) + 0.04 * w.T; }
  // Floor distance a leg reaches from its hip with the pelvis sunk all the way (plus the heel's give).
  function legReach(w, drop = 0) {
    const L = 0.995 * (w.L1[0] + w.L2[0]), dy = w.hipY - dipMax(w) - w.anY + drop;
    return Math.sqrt(Math.max(0, L * L - dy * dy)) + 0.02;
  }

  // His legs never pass through each other: a foot keeps GAP across the body (body-local x)
  // from the other one, on its own side; apart() is how far a spot for it falls short.
  const GAP = 0.15;
  function apart(w, side, x, z) {
    const o = w.feet[1 - side];
    return GAP - ((x - o.x) * Math.cos(w.yaw) - (z - o.z) * Math.sin(w.yaw)) * SGN[side];
  }

  // Where the swing foot (side) must land: the capture point at touchdown, less the offset
  // the next step needs, plus this swing's placement error; never past the leg's reach.
  function target(w, f, side) {
    const om = w.omega, tau = Math.max(0, w.stepStart + w.cur.T - w.t);
    const down = w.feet[w.stance].down;
    const xix = w.x + w.vx / om, xiz = w.z + w.vz / om;
    let tdx, tdz, cx, cz;
    if (down) {
      const e1 = Math.exp(om * tau), ch = Math.cosh(om * tau), sh = Math.sinh(om * tau);
      tdx = w.sx + (xix - w.sx) * e1; tdz = w.sz + (xiz - w.sz) * e1;
      cx = w.sx + (w.x - w.sx) * ch + w.vx / om * sh; cz = w.sz + (w.z - w.sz) * ch + w.vz / om * sh;
    } else {
      tdx = xix + w.vx * tau; tdz = xiz + w.vz * tau; cx = w.x + w.vx * tau; cz = w.z + w.vz * tau;
    }
    // The pendulum only acts while a foot is down: a run's flight takes its share of the step.
    const n = w.nxt, Ts = n.T * Math.min(1, 1 + lerp(0.18, -0.32, w.run)), e2 = Math.exp(om * Ts);
    const fx = Math.sin(n.th), fz = Math.cos(n.th), rx = fz, rz = -fx;
    const a = n.L * Ts / n.T / (e2 - 1), b = SGN[side] * n.W / (e2 + 1);
    // Recover momentum with the next support, not by pulling a planted foot. Increase
    // the outside margin only in the direction this swing leg can actually step.
    const margin = w.balance === 'catch' ? Math.max(0, (w.tripX * rx + w.tripZ * rz) * SGN[side]) * (0.06 + 0.09 * w.tripSize) : 0;
    let tx = tdx - a * fx + (b + SGN[side] * margin) * rx + w.etaX;
    let tz = tdz - a * fz + (b + SGN[side] * margin) * rz + w.etaZ;
    const sy = Math.sin(w.yaw), cy = Math.cos(w.yaw), s = SGN[side], other = w.feet[1 - side];
    const hx = cx + cy * s * w.hipHalf, hz = cz - sy * s * w.hipHalf, reach = legReach(w);
    // Intersect the reach disc with the no-crossing half-plane before seeking clear carpet.
    // A wall or a very late swing can leave no spot meeting both; reach takes priority.
    const ax = cy * s, az = -sy * s;
    const edge = clamp(GAP - ((hx - other.x) * ax + (hz - other.z) * az), -reach, reach);
    const across = clamp((tx - hx) * ax + (tz - hz) * az, edge, reach);
    const fore = (tx - hx) * sy + (tz - hz) * cy;
    const maxFore = Math.sqrt(Math.max(0, reach * reach - across * across));
    w.over = Math.max(0, Math.hypot(tx - hx, tz - hz) - reach);
    const along = clamp(fore, -maxFore, maxFore);
    tx = hx + across * ax + along * sy; tz = hz + across * az + along * cy;
    if (!openAt(w.inp, tx, tz)) {
      const bx = hx + Math.max(0, edge) * ax, bz = hz + Math.max(0, edge) * az;
      tx = lerp(tx, bx, 0.65); tz = lerp(tz, bz, 0.65);
      if (!openAt(w.inp, tx, tz)) { tx = bx; tz = bz; }
      if (!openAt(w.inp, tx, tz) && openAt(w.inp, f.lx, f.lz) && Math.hypot(f.lx - hx, f.lz - hz) <= reach) {
        tx = f.lx; tz = f.lz;
      }
    }
    if (w.inp.floorSpan) {
      const t = w.inp.floorSpan(w.x, w.z, tx, tz);
      if (t < 1) {
        if (openAt(w.inp, f.lx, f.lz) && Math.hypot(f.lx - hx, f.lz - hz) <= reach &&
            w.inp.floorSpan(w.x, w.z, f.lx, f.lz) === 1) {
          tx = f.lx; tz = f.lz;
        } else {
          tx = lerp(w.x, tx, t); tz = lerp(w.z, tz, t);
        }
      }
    }
    f.tx = tx; f.tz = tz;
    f.tyaw = n.th + SGN[side] * w.me.toe + n.yawN;
  }

  function touchdown(w, side, inp) {
    const f = w.feet[side];
    f.down = true; f.x = f.tx; f.z = f.tz; f.yaw = f.tyaw; f.h = 0; f.pitch = 0;
    w.sx = f.x; w.sz = f.z; w.stance = side;
    w.stepStart = w.t;
    w.steps++; w.footfall = 1;
    w.turn = wrapPi(w.nxt.th - w.cur.th);
    const c = w.cur, n = w.nxt;
    c.T = n.T; c.L = n.L; c.W = n.W; c.th = n.th; c.yawN = n.yawN; c.arm = n.arm; c.lift = n.lift;
    const om = w.omega, ex = w.x + w.vx / om - w.sx, ez = w.z + w.vz / om - w.sz;
    const fx = Math.sin(c.th), fz = Math.cos(c.th);
    if (w.balance === 'trip') {
      w.balance = 'catch';
      c.T = clamp(c.T * 0.78, 0.27, 0.45);
      // Keep the outside leg available when the catch is obstructed; walk steering will
      // still turn toward open carpet, but it doesn't jerk the torso away from the loss.
      c.th = wrapPi(w.yaw + clamp(wrapPi(c.th - w.yaw), -0.26, 0.26));
    } else if (w.balance === 'catch') {
      w.balance = 'settle'; w.settle = 2; w.catchNow = 1;
      // A possible fall waits for the failed recovery, with momentum still beyond the foot.
      if (w.mayFall && (ex * w.tripX + ez * w.tripZ > 0.06 || Math.hypot(ex, ez) > 0.24)) w.fallNow = 1;
      w.mayFall = false;
    } else if (w.balance === 'settle' && --w.settle === 0) w.balance = 'steady';
    draw(w, n, inp);
    if (Math.hypot(ex, ez) > 0.22 + Math.abs(c.L) * 0.4) c.T = Math.max(0.26, c.T * 0.6);
    const sd = byT(w, 0.004, 0.022) * (w.balance === 'steady' ? 1 : 0.18);
    w.etaX = sd * gauss(w); w.etaZ = sd * gauss(w);
    if (w.balance === 'catch' && w.mayFall) {
      // A severe scuff can leave the catch foot a little behind the escaping weight.
      // The resulting support, not the random draw, decides whether he goes down.
      w.etaX -= 0.15 * w.tripX; w.etaZ -= 0.15 * w.tripZ;
    }
    const other = w.feet[1 - side];
    other.scuff = 1;
    if (other.down && inp.speed <= 0.12 && Math.hypot(w.vx, w.vz) < 0.27 && w.balance === 'steady') {
      w.standing = true; w.transfer = 0;
    }
    if (w.balance === 'steady' && w.steps > 1 && inp.speed >= 0.36 && rand(w) < byT(w, 0, 0.15)) {
      const q = 0.72 + 0.28 * rand(w), lateral = SGN[side] * (0.64 + 0.20 * rand(w));
      const forward = Math.sqrt(1 - lateral * lateral);
      w.tripSize = q;
      w.tripX = lateral * fz + forward * fx; w.tripZ = -lateral * fx + forward * fz;
      w.tripArm = 1 - side;
      // The swing scuffs low and falls short/outside the path of the moving body.
      const short = clamp(Math.abs(c.L) * (0.34 + 0.16 * q), 0.085, 0.26);
      w.etaX -= short * fx + q * 0.055 * lateral * fz;
      w.etaZ -= short * fz - q * 0.055 * lateral * fx;
      other.scuff = 0.30 + 0.13 * (1 - q);
      w.balance = 'trip'; w.stumbles++; w.stumbleNow = 1;
      const k = (w.T - 0.6) / 0.25;
      w.mayFall = inp.allowFall !== false && k > 0 && w.steps > 6 &&
        rand(w.fs) < 0.070 * Math.pow(k, 1.6) * (1 + w.run);
    }
  }

  function moveRoot(w, h, inp, ax, az) {
    const x0 = w.x, z0 = w.z;
    w.vx += ax * h; w.vz += az * h; w.x += w.vx * h; w.z += w.vz * h;
    // Whatever the force could not stop gets pushed out. Check the corrected route
    // before using that root for balance or drawing, even if its endpoint is safe.
    if (inp.push) {
      const q = inp.push(w.x, w.z, w.side), dx = q[0] - w.x, dz = q[1] - w.z, d = Math.hypot(dx, dz);
      if (d > 1e-9) {
        const nx = -dx / d, nz = -dz / d;
        w.x = q[0]; w.z = q[1];
        const vn = w.vx * nx + w.vz * nz;
        if (vn > 0) { w.vx -= nx * vn; w.vz -= nz * vn; }
      }
    } else if (inp.solid) {
      for (let k = 0; k < 8; k++) {
        const dx = PROBE[k * 2], dz = PROBE[k * 2 + 1];
        if (!inp.solid(w.x + dx * w.side, w.z + dz * w.side)) continue;
        let lo = 0, hi = w.side;
        for (let i = 0; i < 6; i++) { const mid = (lo + hi) / 2; if (inp.solid(w.x + dx * mid, w.z + dz * mid)) hi = mid; else lo = mid; }
        w.x -= dx * (w.side - lo); w.z -= dz * (w.side - lo);
        const vn = w.vx * dx + w.vz * dz;
        if (vn > 0) { w.vx -= dx * vn; w.vz -= dz * vn; }
      }
    }
    if (inp.floorSpan && (w.x !== x0 || w.z !== z0) && inp.floorSpan(x0, z0, w.x, w.z) < 1) {
      w.x = x0; w.z = z0; w.vx = 0; w.vz = 0;
    }
  }

  const MAX_FORCE = 7.2;                // m/s² (reaction per unit mass, limited by traction)
  const MAX_TORQUE = 7.5;               // rad/s² (yaw torque per unit of inertia)
  const LOAD_DELAY = 0.018;             // the sole meets the floor before accepting weight
  const PLAN_DT = 1 / 30;

  function heightAt(w, inp, x, z) {
    return inp && inp.groundAt ? inp.groundAt(x, z) : w.ground.floor;
  }

  function shoeRoute(inp, x0, z0, x, z) {
    if (inp.footSpan) return inp.footSpan(x0, z0, x, z) === 1;
    return openAt(inp, x, z) && (!inp.floorSpan || inp.floorSpan(x0, z0, x, z) === 1);
  }

  // Candidate is in the intersection of the leg's reach disc and its own side of
  // the other boot. The small reserve gives the body room to yaw while the shoe is en route.
  function shoeTarget(w, f, s, ax, az, hx, hz, reach, x, z) {
    const edge = 0.022 + apart(w, s, hx, hz);
    if (edge > reach) return false;
    const across = clamp((x - hx) * ax + (z - hz) * az, Math.max(-reach, edge), reach);
    const maxFore = Math.sqrt(Math.max(0, reach * reach - across * across));
    const along = clamp((x - hx) * -az + (z - hz) * ax, -maxFore, maxFore);
    x = hx + across * ax - along * az; z = hz + across * az + along * ax;
    const inp = w.inp;
    if (!shoeRoute(inp, f.x, f.z, x, z) || !shoeRoute(inp, w.x, w.z, x, z)) return false;
    const y = heightAt(w, inp, x, z);
    if (!Number.isFinite(y) || Math.hypot(x - hx, z - hz) > legReach(w, w.ground.floor - y)) return false;
    f.tx = x; f.tz = z; f.ty = y;
    return true;
  }

  function planLoaded(w, f, side, goal, speed, end) {
    const g = w.ground, sg = SGN[side], rx = Math.cos(w.yaw) * sg, rz = -Math.sin(w.yaw) * sg;
    const fx = Math.sin(goal), fz = Math.cos(goal);
    const tau = clamp(end - w.t, 0, 0.24);
    const dx = w.vx * tau + g.ax * 0.35 * tau * tau, dz = w.vz * tau + g.az * 0.35 * tau * tau;
    const hx = w.x + dx + rx * w.hipHalf, hz = w.z + dz + rz * w.hipHalf;
    const alongV = w.vx * fx + w.vz * fz, acrossV = w.vx * fz - w.vz * fx;
    // The free shoe chases the lateral momentum still pointing out of the turn. Ahead of the
    // body it leaves the requested speed on the next step, scaled by this step's own drawn
    // reach; a scuffed (tripping) swing lands short. The drawn width and off-line error land
    // it where a drunk foot lands, and the body then has to catch up with that support.
    const short = w.balance === 'trip' ? 0.5 + 0.2 * (1 - w.tripSize) : 1;
    const ahead = speed * w.cur.T * 0.46 * w.cur.Lk * short + clamp((alongV - speed) * 0.18, -0.18, 0.17);
    const hot = Math.min(1, byT(w, 0, 1));
    const across = clamp(acrossV * 0.34, -0.27, 0.27) + w.cur.ex;
    const width = w.cur.W * 0.19 + (w.cur.W - w.me.width) * 0.7 * hot + w.cur.yawN * 0.08;
    const x = hx + fx * ahead + fz * across + rx * width, z = hz + fz * ahead - fx * across + rz * width;
    const reach = 0.91 * legReach(w);
    g.planAt = w.t + PLAN_DT;
    g.blocked = false;
    if (shoeTarget(w, f, side, rx, rz, hx, hz, reach, x, z)) {
      g.route = true; g.scale = 1;
      return;
    }
    // Retreat toward the hip (first just shortening the catch), then try under the
    // current body and toward the liftoff point. Every option must be supported and clear.
    g.blocked = true; g.shortened++;
    const bx = hx + rx * width, bz = hz + rz * width;
    g.route = shoeTarget(w, f, side, rx, rz, hx, hz, reach, lerp(bx, x, 0.52), lerp(bz, z, 0.52)) ||
      shoeTarget(w, f, side, rx, rz, hx, hz, reach, bx, bz) ||
      shoeTarget(w, f, side, rx, rz, hx - dx, hz - dz, reach, f.lx, f.lz);
    g.scale = g.route ? 0.43 : 0.06;
  }

  function beginLoaded(w, f, inp) {
    w.standing = false;
    w.stepStart = w.t;
    draw(w, w.cur, inp, false);
    // Draw an interval between footfalls; reserve a part of it for
    // double support instead of dropping the stance foot during a run.
    const hotT = Math.min(1, byT(w, 0, 1));
    w.cur.T *= 1 + 0.2 * hotT * gauss(w.fs);
    w.cur.T = clamp(w.cur.T - lerp(0.095, 0.052, w.run), 0.23, lerp(0.57, 0.82, hotT));
    // The catch after a scuff is a quick one.
    if (w.balance === 'catch') w.cur.T = clamp(w.cur.T * 0.7, 0.23, 0.4);
    lift(w, f);
    f.ty = f.ground;
    w.ground.planAt = w.t;
    w.ground.route = false;
  }

  function loadedSub(w, h, inp) {
    const g = w.ground;
    if (g.lost) return;
    w.t += h;
    const side = 1 - w.stance, f = w.feet[side], s = w.feet[w.stance];
    const speed = Math.max(0, +inp.speed || 0);
    const walking = speed >= (w.standing ? 0.17 : 0.13);
    w.run += (clamp(+inp.run || 0, 0, 1) * g.brake - w.run) * Math.min(1, h * 3.5);
    g.brake += (g.scale - g.brake) * Math.min(1, h * (g.scale < g.brake ? 14 : 4));

    if (w.standing) {
      w.transfer = walking ? Math.min(1, w.transfer + h / 0.17) : Math.max(0, w.transfer - h / 0.13);
      g.weight = 0.5 * (1 - smooth(w.transfer));
    } else if (f.down) {
      g.weight = smooth((w.t - g.contactAt - LOAD_DELAY) / lerp(0.106, 0.035, w.run));
    }
    const cx = lerp(s.x, f.x, g.weight), cz = lerp(s.z, f.z, g.weight);
    // He veers where this step's heading draw (which follows his own lean) takes him.
    const goal = Number.isFinite(inp.goal) ? wrapPi(inp.goal + w.cur.off + w.cur.yawN * 0.60) : w.yaw;
    const intent = wrapPi(goal - w.yaw), turning = smooth(Math.abs(intent) / 0.38);
    const fx = Math.sin(goal), fz = Math.cos(goal), ox = w.x - cx, oz = w.z - cz;
    const px = Math.sin(w.yaw + intent * 0.48), pz = Math.cos(w.yaw + intent * 0.48);
    const along = w.vx * px + w.vz * pz, across = w.vx * fz - w.vz * fx;
    const reach = legReach(w);
    g.reach = reach;
    const hot = Math.min(1, byT(w, 0, 1));
    // His own sway: a sideways push redrawn every 0.3–0.7 s, eased in so it never jerks.
    if (w.t >= g.swayT) { g.swayGoal = byT(w, 0, 1.4) * gauss(w.fs); g.swayT = w.t + 0.3 + 0.4 * rand(w.fs); }
    g.sway += (g.swayGoal - g.sway) * Math.min(1, h * 6);
    // A scuffed swing leaves the body going on over the short step, mostly to one side.
    const ph = clamp((w.t - w.stepStart) / w.cur.T, 0, 1);
    const slip = w.balance === 'trip' ? 1.75 * w.tripSize * smooth((ph - 0.15) / 0.35) * smooth((1 - ph) / 0.17) : 0;
    // Gravity and the reaction along the loaded leg displace the body from its support.
    // The ankle/hip drive is limited, especially across the shoe: this is why a turn
    // keeps its old momentum until a foot can contact farther outside. A drunk ankle
    // barely resists the sideways drift; the next foot has to catch it.
    const drive = clamp((speed * g.brake - along) * 4.3, -4.6, 4.6);
    const ankle = clamp(-across * lerp(5.2, 1.0, turning) * lerp(1, 0.2, hot), -1.55, 1.55);
    const om2 = w.omega * w.omega;
    let ax = 0.62 * om2 * ox + drive * px + (ankle + g.sway) * fz + slip * w.tripX;
    let az = 0.62 * om2 * oz + drive * pz - (ankle + g.sway) * fx + slip * w.tripZ;
    const hold = w.standing ? 1 - 0.68 * smooth(w.transfer) : Math.max(walking ? 0 : 0.54, 1 - g.brake);
    ax = lerp(ax, -16 * ox - 7 * w.vx, hold);
    az = lerp(az, -16 * oz - 7 * w.vz, hold);
    // A leg near full extension takes up the strain; never release it just because
    // the other foot is late. Brake outward motion before reaching the joint limit.
    for (let i = 0; i < 2; i++) {
      const foot = w.feet[i];
      if (!foot.down) continue;
      const dx = w.x + Math.cos(w.yaw) * SGN[i] * w.hipHalf - foot.x;
      const dz = w.z - Math.sin(w.yaw) * SGN[i] * w.hipHalf - foot.z;
      const limit = Math.min(reach, legReach(w, g.floor - foot.ground));
      const d = Math.hypot(dx, dz);
      if (d < 1e-6) continue;
      const nx = dx / d, nz = dz / d;
      const stretch = smooth((d / limit - 0.43) / 0.42);
      const outward = Math.max(0, w.vx * nx + w.vz * nz);
      const brake = stretch * (5.5 + outward * 7.5);
      ax -= nx * brake; az -= nz * brake;
      // Leave enough distance to stop even at run speed, rather than waiting for
      // the leg to be nearly straight and asking it for an impossible impulse.
      const needed = outward * outward / (2 * Math.max(0.025, lerp(0.90, 0.80, w.run) * limit - d));
      if (needed > 2.5) {
        const reserve = smooth((needed - 2.5) / lerp(2, 1.2, w.run)) * Math.min(needed, MAX_FORCE);
        const extra = Math.max(0, reserve + ax * nx + az * nz);
        ax -= nx * extra; az -= nz * extra;
      }
    }
    const effort = Math.max(1, Math.hypot(ax, az) / MAX_FORCE);
    g.ax = ax /= effort; g.az = az /= effort;
    // g.ax and g.az are the contact reaction, before any external collision impulse.
    moveRoot(w, h, inp, ax, az);

    // Yaw has inertia as well: planted-shoe friction limits the motor, and the
    // horizontal ground reaction acts at a lever from the body, not its centre.
    const facing = walking ? (g.scale > 0.1 ? goal : s.yaw) : w.yaw;
    const footYaw = s.yaw + wrapPi(f.yaw - s.yaw) * g.weight;
    const torsion = wrapPi(w.yaw - footYaw);
    g.yawA = clamp(11 * wrapPi(facing - w.yaw) - 4.3 * g.yawV + 2.0 * (ox * az - oz * ax) -
      16 * Math.sign(torsion) * Math.max(0, Math.abs(torsion) - 0.36), -MAX_TORQUE, MAX_TORQUE);
    g.yawV = clamp(g.yawV + g.yawA * h, -1.9, 1.9);
    const yaw = wrapPi(w.yaw + g.yawV * h);
    if (((s.x - f.x) * Math.cos(yaw) - (s.z - f.z) * Math.sin(yaw)) * SGN[w.stance] >= GAP - 1e-6) w.yaw = yaw;
    else g.yawV *= Math.max(0, 1 - 32 * h);

    if (w.standing) {
      if (!walking) g.scale = 1;
      if (w.transfer >= 1) beginLoaded(w, f, inp);
      return;
    }
    if (f.down) {
      if (g.weight < 1) return;
      // Both legs carried load in double support, with exactly the same root velocity state.
      w.stance = side; w.sx = f.x; w.sz = f.z; g.weight = 0;
      if (!walking) { w.standing = true; w.transfer = 1; }
      else beginLoaded(w, s, inp);
      return;
    }

    const end = w.stepStart + w.cur.T;
    if (w.t >= g.planAt) planLoaded(w, f, side, goal, walking ? speed * g.brake : 0, end);
    const u = clamp((w.t - f.lt) / w.cur.T, 0, 1);
    if (g.route) {
      const dx = f.tx - f.x, dz = f.tz - f.z;
      const factor = Math.min(1, h / Math.max(h, end - w.t + h), h * lerp(2.9, 5.5, w.run) / (Math.hypot(dx, dz) || 1));
      f.x += dx * factor; f.z += dz * factor;
      f.ground = lerp(f.ground, f.ty, factor);
    }
    f.yaw = f.lyaw + wrapPi(goal + SGN[side] * w.me.toe - f.lyaw) * smooth(u);
    f.h = lerp(0.065, 0.142, w.run) * w.cur.lift * Math.sin(PI * u);
    f.pitch = -0.16 * Math.sin(PI * u);
    if (u < 1) return;

    // Integration may still be catching up to a revised target. Don't fake a contact
    // by snapping the boot there, or load either boot on a stale terrain decision.
    f.h = 0.020;
    if (!g.route || Math.hypot(f.x - f.tx, f.z - f.tz) > 1e-6 ||
        apart(w, side, f.x, f.z) > 1e-6) return;
    const floor = heightAt(w, inp, f.x, f.z);
    if (!Number.isFinite(floor) || !shoeRoute(inp, w.x, w.z, f.x, f.z)) {
      g.route = false; g.scale = 0.06;
      return;
    }
    if (footFar(w, f, side) > Math.min(reach, legReach(w, g.floor - floor))) return;
    f.down = true; f.h = 0; f.pitch = 0; f.ground = floor;
    g.contactAt = w.t; g.contactSide = side; g.weight = 0;
    const out = (w.vx * fz - w.vz * fx) * SGN[side];
    w.footfall = 1; w.steps++;
    if (out > 0.17 && turning > 0.25 && !g.blocked) w.catchNow = 1;
    // Balance after a scuff: the short step lands (catch), one more settles, then steady.
    // He never goes down here; the stumble is caught by the next reachable foot.
    if (w.balance === 'trip') { w.balance = 'catch'; w.catchNow = 1; }
    else if (w.balance === 'catch') { w.balance = 'settle'; w.settle = 2; }
    else if (w.balance === 'settle') { if (--w.settle <= 0) w.balance = 'steady'; }
    else if (w.steps > 3 && speed >= 0.36 && !g.blocked && rand(w.fs) < byT(w, 0, 0.2)) {
      const q = 0.72 + 0.28 * rand(w.fs), lateral = SGN[side] * (0.64 + 0.20 * rand(w.fs));
      const forward = Math.sqrt(1 - lateral * lateral);
      w.tripSize = q; w.tripArm = 1 - side;
      w.tripX = lateral * fz + forward * fx; w.tripZ = -lateral * fx + forward * fz;
      w.balance = 'trip'; w.stumbles++; w.stumbleNow = 1; w.mayFall = false;
    }
  }

  function sub(w, h, inp) {
    w.t += h;
    w.run += (w.runGoal - w.run) * Math.min(1, h * 3);
    if (w.standing) {
      if (inp.speed >= 0.17 && w.recovery.t < 0.16) w.transfer += h;
      else w.transfer = Math.max(0, w.transfer - 2 * h);
    }
    const ph = clamp((w.t - w.stepStart) / w.cur.T, 0, 1);
    // The body keeps moving as the swing is interrupted. This bounded perturbation runs
    // once per scuff and vanishes before the next support takes the load.
    const slip = w.balance === 'trip' ? 1.75 * w.tripSize * smooth((ph - 0.15) / 0.35) * smooth((1 - ph) / 0.17) : 0;
    let ax = slip * w.tripX, az = slip * w.tripZ;
    // A shoulder or a hanging arm that meets a wall is shoved off it. With inp.push (a circle
    // pushed out of the walls, for worlds of thin wall slabs) the shove runs along the push;
    // else along each of 8 probes that finds solid().
    if (inp.push) {
      const q = inp.push(w.x, w.z, w.side + 0.1), dx = q[0] - w.x, dz = q[1] - w.z, d = Math.hypot(dx, dz);
      if (d > 1e-9) {
        const nx = -dx / d, nz = -dz / d;
        ax -= nx * 6; az -= nz * 6;
        const vn = w.vx * nx + w.vz * nz;
        if (vn > 0) { w.vx -= nx * vn * 0.5; w.vz -= nz * vn * 0.5; }
      }
    } else if (inp.solid) {
      for (let k = 0; k < 8; k++) {
        const dx = PROBE[k * 2], dz = PROBE[k * 2 + 1];
        if (!inp.solid(w.x + dx * w.side, w.z + dz * w.side)) continue;
        ax -= dx * 6; az -= dz * 6;
        const vn = w.vx * dx + w.vz * dz;
        if (vn > 0) { w.vx -= dx * vn * 0.5; w.vz -= dz * vn * 0.5; }
      }
    }
    const om2 = w.omega * w.omega, fs = w.feet[w.stance], fo = w.feet[1 - w.stance];
    if (fs.down) {
      // Standing/pausing on both feet: ankles hold balance between the two feet instead of
      // falling off one foot like a marching pendulum.
      if ((w.standing || w.idle > 0) && fo.down) {
        const shift = w.standing ? 0.68 * smooth(w.transfer / 0.18) : 0;
        const mx = lerp((fs.x + fo.x) * 0.5, fs.x, shift) + 0.12 * shift * Math.sin(w.yaw);
        const mz = lerp((fs.z + fo.z) * 0.5, fs.z, shift) + 0.12 * shift * Math.cos(w.yaw);
        const blend = w.standing ? 1 : w.idle;
        ax += lerp(om2 * (w.x - w.sx), 18 * (mx - w.x) - 6 * w.vx, blend);
        az += lerp(om2 * (w.z - w.sz), 18 * (mz - w.z) - 6 * w.vz, blend);
      } else {
        ax += om2 * (w.x - w.sx); az += om2 * (w.z - w.sz);
      }
    }
    // Faster than he means to go (a shove, a stumble): hips and ankles brake it off.
    const vs = Math.hypot(w.vx, w.vz), cap = Math.max(0.6, 1.25 * (+inp.speed || 0));
    if (vs > cap) { const b = 4 * (vs - cap) / vs; ax -= b * w.vx; az -= b * w.vz; }
    moveRoot(w, h, inp, ax, az);
    // A planted foot the leg can no longer reach comes up, whatever the phase.
    const far = legReach(w);

    if (fo.down && footFar(w, fo, 1 - w.stance) > far) lift(w, fo);
    if (fs.down && footFar(w, fs, w.stance) > far) lift(w, fs); // a stagger hop
    // Heels rise as the body passes over a planted foot.
    const bfx = Math.sin(w.yaw), bfz = Math.cos(w.yaw), heelMax = lerp(0.55, 0.85, w.run);
    for (let s = 0; s < 2; s++) {
      const f = w.feet[s];
      if (f.down) {
        const goal = w.standing ? 0 : heelMax * smooth(((w.x - f.x) * bfx + (w.z - f.z) * bfz - 0.10) / 0.30);
        f.pitch += (goal - f.pitch) * Math.min(1, h * 24);
      }
    }
    if (w.standing) {
      if (fo.down && fs.down && w.transfer < 0.21) return;
      w.standing = false;
      w.stepStart = w.t;
      draw(w, w.cur, inp);
      w.cur.T = clamp(w.cur.T, 0.34, 0.55);
      draw(w, w.nxt, inp);
      return;
    }
    // Lift-off: walking keeps both feet down a moment; running leaves the ground; pausing keeps
    // both feet planted longer so slowing down fades into a swaying stand instead of marching.
    const hold = w.balance === 'catch' ? 0.045 : lerp(lerp(0.18, -0.32, w.run), 0.78, w.idle);
    if (fo.down && ph >= Math.max(0, hold)) lift(w, fo);
    if (hold < 0 && fs.down && ph >= 1 + hold) lift(w, fs);
    if (!fo.down) {
      target(w, fo, 1 - w.stance);
      // Out of reach, or the body already far past the stance foot: the balance is running
      // away, so the foot comes down as soon as it can.
      if (w.over > 0.02 || (fs.down && footFar(w, fs, w.stance) > 0.9 * far)) {
        const tEnd = Math.max(fo.lt + 0.2, w.t + 0.02);
        if (tEnd < w.stepStart + w.cur.T) {
          w.cur.T = tEnd - w.stepStart;
          target(w, fo, 1 - w.stance);
        }
      }
      const T = w.cur.T;
      const u = clamp((w.t - fo.lt) / Math.max(1e-3, w.stepStart + T - fo.lt), 0, 1), s = smooth(u);
      fo.x = fo.lx + (fo.tx - fo.lx) * s; fo.z = fo.lz + (fo.tz - fo.lz) * s;
      // The swing goes round the planted leg, never through it.
      const ea = apart(w, 1 - w.stance, fo.x, fo.z);
      if (ea > 0) { fo.x += Math.cos(w.yaw) * SGN[1 - w.stance] * ea; fo.z -= Math.sin(w.yaw) * SGN[1 - w.stance] * ea; }
      fo.yaw = fo.lyaw + wrapPi(fo.tyaw - fo.lyaw) * s;
      fo.h = fo.lh * (1 - smooth(u)) + lerp(0.06, 0.15, w.run) * w.cur.lift * fo.scuff * Math.pow(Math.sin(PI * u), 0.8);
      fo.pitch = u < 0.8 ? lerp(fo.lpitch, -0.2, smooth(u / 0.8)) : lerp(-0.2, 0, (u - 0.8) / 0.2);
    }
    if (w.t >= w.stepStart + w.cur.T) touchdown(w, 1 - w.stance, inp);

    // The body turns toward the step heading, a little toward where it is drifting.
    let goal = w.cur.th;
    const sp = Math.hypot(w.vx, w.vz);
    if (sp > 0.15) goal += 0.3 * wrapPi(Math.atan2(w.vx, w.vz) - goal);
    w.yaw = wrapPi(w.yaw + wrapPi(goal - w.yaw) * Math.min(1, h * 5));
  }

  // Re-collapsed terrain can remove a contact before the next clock tick.
  function checkContacts(w, inp) {
    for (const f of w.feet) {
      if (!f.down) continue;
      const y = heightAt(w, inp, f.x, f.z);
      if (!Number.isFinite(y) || Math.abs(y - f.ground) > 0.04 || !shoeRoute(inp, f.x, f.z, f.x, f.z)) return false;
    }
    return true;
  }

  function step(w, dt, inp) {
    w.footfall = 0; w.stumbleNow = 0; w.catchNow = 0; w.fallNow = 0; w.inp = inp;
    const g = w.ground;
    if (g && (g.lost || !checkContacts(w, inp))) { g.lost = true; return w; }
    const spd = Math.max(0, +inp.speed || 0);
    w.idle = spd < 0.18 ? 1 - spd / 0.18 : 0;
    if (w.heat) heat(w, dt);
    const orgHot = byT(w, 0, 1);
    if (orgHot > 0 && dt > 0) {
      for (let i = 0; i < 6; i++) {
        w.orgT[i] -= dt;
        if (w.orgT[i] <= 0) { w.orgG[i] = (rand(w.fs) - 0.5) * 2; w.orgT[i] = 1.1 + 2.4 * rand(w.fs); }
        w.org[i] += (w.orgG[i] - w.org[i]) * Math.min(1, dt * 1.5);
      }
    }
    const chunks = Math.max(1, Math.ceil(dt / (1 / 30))), q = dt / chunks;
    const n = Math.max(1, Math.ceil(q / (g ? 0.01 : 0.005))), h = q / n;
    const integrate = g ? loadedSub : sub;
    for (let k = 0; k < chunks; k++) {
      let i = 0;
      do { integrate(w, h, inp); i++; } while (i < n && !w.fallNow);
      const used = i * h;
      if (g) {
        const y = heightAt(w, inp, w.x, w.z);
        if (!Number.isFinite(y)) { g.lost = true; break; }
        g.floor = y;
      }
      pose(w, used);
      reconcile(w, used);
      measure(w, used);
      if (w.fallNow) break;
    }
    return w;
  }

  /* ---------- Pose: body-local joints and rotations from the walker's state ---------- */
  // World offset (dx, dz) to body-local, into m[0] (x across, +x is R) and m[1] (z forward).
  function toLocal(w, dx, dz) {
    const cy = Math.cos(w.yaw), sy = Math.sin(w.yaw);
    w.m[0] = dx * cy - dz * sy; w.m[1] = dx * sy + dz * cy;
  }
  // Joint child hung off its parent, the rest offset turned by joint rj's rotation.
  function hang(w, child, parent, rj) {
    const rest = w.rest, P = w.pose.pos, R = w.pose.rot, r = rj * 9;
    const ox = rest[child * 3] - rest[parent * 3], oy = rest[child * 3 + 1] - rest[parent * 3 + 1], oz = rest[child * 3 + 2] - rest[parent * 3 + 2];
    P[child * 3] = P[parent * 3] + R[r] * ox + R[r + 1] * oy + R[r + 2] * oz;
    P[child * 3 + 1] = P[parent * 3 + 1] + R[r + 3] * ox + R[r + 4] * oy + R[r + 5] * oz;
    P[child * 3 + 2] = P[parent * 3 + 2] + R[r + 6] * ox + R[r + 7] * oy + R[r + 8] * oz;
  }
  // A leg bone's rotation: the rest bone turned to the foot's heading fyl, then onto the posed bone.
  function legBone(w, j0, j1, fyl) {
    const rest = w.rest, P = w.pose.pos, m = w.m;
    const c = Math.cos(fyl), sn = Math.sin(fyl);
    const rx = rest[j1 * 3] - rest[j0 * 3], ry = rest[j1 * 3 + 1] - rest[j0 * 3 + 1], rz = rest[j1 * 3 + 2] - rest[j0 * 3 + 2];
    const rl = Math.hypot(rx, ry, rz);
    const vx = P[j1 * 3] - P[j0 * 3], vy = P[j1 * 3 + 1] - P[j0 * 3 + 1], vz = P[j1 * 3 + 2] - P[j0 * 3 + 2];
    const vl = Math.hypot(vx, vy, vz);
    minRot(m, 0, (rx * c + rz * sn) / rl, ry / rl, (-rx * sn + rz * c) / rl, vx / vl, vy / vl, vz / vl);
    euler(m, 9, fyl, 0, 0);
    mul(m, 0, m, 9, w.pose.rot, j0 * 9);
  }

  function pose(w, dt) {
    const rest = w.rest, P = w.pose.pos, R = w.pose.rot, m = w.m, Tt = w.T, fz = w.fz;
    const k = dt > 0 ? Math.min(1, dt * 60) : 1;
    w.yawDeg = w.yaw * 180 / PI;

    // Feet: the ball's local position and the foot's rotation.
    for (let s = 0; s < 2; s++) {
      const f = w.feet[s], an = LEG[s][2], ft = LEG[s][3];
      f.bx = f.x + Math.sin(f.yaw) * HEEL; f.bz = f.z + Math.cos(f.yaw) * HEEL;
      toLocal(w, f.bx - w.x, f.bz - w.z);
      P[ft * 3] = m[0];
      P[ft * 3 + 1] = rest[ft * 3 + 1] + f.h + (w.ground ? f.ground - w.ground.floor : 0);
      P[ft * 3 + 2] = m[1];
      fz[s] = m[1];
      euler(R, ft * 9, wrapPi(f.yaw - w.yaw), f.pitch, 0);
      R.copyWithin(an * 9, ft * 9, ft * 9 + 9);
      // Ankle: the rest ankle hung off the ball, turned with the foot.
      const ox = rest[an * 3] - rest[ft * 3], oy = rest[an * 3 + 1] - rest[ft * 3 + 1], oz = rest[an * 3 + 2] - rest[ft * 3 + 2], r = ft * 9;
      P[an * 3] = P[ft * 3] + R[r] * ox + R[r + 1] * oy + R[r + 2] * oz;
      P[an * 3 + 1] = P[ft * 3 + 1] + R[r + 3] * ox + R[r + 4] * oy + R[r + 5] * oz;
      P[an * 3 + 2] = P[ft * 3 + 2] + R[r + 6] * ox + R[r + 7] * oy + R[r + 8] * oz;
    }

    // Lean: the pendulum's tilt over the stance foot, chased late by a hot walker.
    const fs = w.feet[w.stance];
    const g = w.ground, fo = w.feet[1 - w.stance];
    const cx = g ? lerp(fs.x, fo.x, g.weight) : w.sx, cz = g ? lerp(fs.z, fo.z, g.weight) : w.sz;
    const drift = g && !w.standing ? 0.19 : 0;
    toLocal(w, fs.down ? (w.x - cx + drift * w.vx) / w.z0 : 0, fs.down ? (w.z - cz + drift * w.vz) / w.z0 : 0);
    const tau = byT(w, 0.06, 0.17) + 0.02;
    w.lr += (m[0] - w.lr) * Math.min(1, dt / tau); w.lf += (m[1] - w.lf) * Math.min(1, dt / tau);
    const ph = clamp((w.t - w.stepStart) / w.cur.T, 0, 1);
    const tip = w.balance === 'trip' ? smooth((ph - 0.18) / 0.52) :
      w.balance === 'catch' ? 1 - 0.42 * smooth(ph) : 0;
    w.lurch += (tip * w.tripSize - w.lurch) * (1 - Math.exp(-dt * 9));
    const temperature = byT(w, 0, 1), hot = g ? Math.min(1, temperature) : 0, o = w.org;
    const poseHeat = g ? hot : temperature; // Preserve the unloaded walk and its ragdoll handoff.
    // Balance flings, from the Pushistov frame study (docs/PEOPLE.md): every second or two
    // one or both arms go out to the side for 0.3-0.6 s, or one swings up forward with the
    // shoulder; a lurch off the support throws them out too, the far arm highest.
    if (g && dt > 0) {
      if (hot > 0 && !w.standing && w.t >= w.flNext) {
        const lead = rand(w.fs) < 0.5 ? 0 : 1, big = hot * (0.55 + 0.55 * rand(w.fs));
        if (rand(w.fs) < 0.68) {
          w.flAT[lead] = big; w.flAT[1 - lead] = big * (0.35 + 0.6 * rand(w.fs));
          w.flPT[0] = w.flPT[1] = 0.1 * hot;
        } else {
          w.flPT[lead] = hot * (0.45 + 0.5 * rand(w.fs)); w.flAT[lead] = 0.25 * hot;
          w.flPT[1 - lead] = 0; w.flAT[1 - lead] = 0.1 * hot;
        }
        w.flEnd = w.t + 0.3 + 0.3 * rand(w.fs);
        w.flNext = w.flEnd + (0.6 + 1.8 * rand(w.fs)) / Math.max(0.35, hot);
      }
      if (w.t >= w.flEnd || w.standing) w.flAT[0] = w.flAT[1] = w.flPT[0] = w.flPT[1] = 0;
      const thrown = hot * 0.55 * smooth((Math.abs(w.lr) - 0.34) / 0.12), far = w.lr > 0 ? 1 : 0;
      for (let s = 0; s < 2; s++) {
        const aT = Math.min(0.85, Math.max(w.flAT[s], thrown * (s === far ? 1 : 0.55))), pT = w.flPT[s];
        w.flA[s] += (aT - w.flA[s]) * (1 - Math.exp(-dt * (aT > w.flA[s] ? 9 : 4)));
        w.flP[s] += (pT - w.flP[s]) * (1 - Math.exp(-dt * (pT > w.flP[s] ? 7 : 3.5)));
      }
    }
    toLocal(w, w.tripX || 0, w.tripZ || 0);
    // A drunk back hunches, rolls well over each support and twists with a flung arm.
    const lean = clamp((0.42 + 0.16 * Tt) * w.lf + 0.30 * w.lurch * m[1], -0.42, 0.42) + 0.16 * w.run + 0.045 * Tt + 0.09 * hot;
    const rollMax = 0.38 + 0.06 * hot;
    const roll = clamp(-(0.38 + 0.18 * Tt + (g ? 0.25 : 0) + 0.22 * hot) * w.lr - 0.31 * w.lurch * m[0], -rollMax, rollMax);
    const twistMax = 0.25 + 0.2 * hot;
    const twistT = clamp(-(0.35 + 0.2 * hot) * (fz[0] - fz[1]) + 0.28 * (w.flP[0] - w.flP[1]), -twistMax, twistMax);
    w.twist += (twistT - w.twist) * k * 0.5;
    const dropT = (fs.down ? (w.stance === 0 ? 0.035 : -0.035) : 0) * (1 - w.run) * (g ? 1 - 2 * g.weight : 1);
    w.drop += (dropT - w.drop) * k * 0.3;

    // Pelvis height: a bob, never higher than the planted legs reach.
    const load = g ? 0.021 * Math.sin(PI * g.weight) * (w.standing ? 0 : 1) :
      w.balance === 'settle' && w.settle === 2 ? 0.048 * w.tripSize * (1 - smooth(ph / 0.7)) : 0;
    w.load += (load - w.load) * (1 - Math.exp(-dt * 15));
    const bob = w.standing ? 0 : lerp(-0.016 * Math.cos(TAU * ph), -0.035 * Math.cos(TAU * (ph - 0.3)), w.run);
    let pel = rest[PEL * 3 + 1] - 0.012 - 0.03 * w.run + bob - w.load;
    euler(R, PEL * 9, w.twist * 0.6, lean * 0.25, roll * 0.3 + w.drop);
    for (let s = 0; s < 2; s++) {
      if (!w.feet[s].down) continue;
      const hip = LEG[s][0], an = LEG[s][2], Lmax = 0.995 * (w.L1[s] + w.L2[s]);
      const x = rest[hip * 3] - rest[PEL * 3], y = rest[hip * 3 + 1] - rest[PEL * 3 + 1], z = rest[hip * 3 + 2] - rest[PEL * 3 + 2];
      const dx = rest[PEL * 3] + R[0] * x + R[1] * y + R[2] * z - P[an * 3];
      const dz = rest[PEL * 3 + 2] + R[6] * x + R[7] * y + R[8] * z - P[an * 3 + 2];
      const dh = Math.min(Lmax * 0.999, Math.hypot(dx, dz));
      pel = Math.min(pel, P[an * 3 + 1] + Math.sqrt(Lmax * Lmax - dh * dh) - (R[3] * x + R[4] * y + R[5] * z));
    }
    // A drunk body rolls and lurches further off its feet: let the knees take up to 5 cm more.
    w.pelY = Math.max(rest[PEL * 3 + 1] - dipMax(w) - 0.05 * hot, dt > 0 ? Math.min(pel, w.pelY + (pel - w.pelY) * Math.min(1, dt * 14)) : pel);
    P[PEL * 3] = rest[PEL * 3]; P[PEL * 3 + 1] = w.pelY; P[PEL * 3 + 2] = rest[PEL * 3 + 2];

    // Spine: pelvis, waist and chest share the lean; the chest turns against the pelvis.
    // On a hot walker, wandering ragdoll-like slouch and lazy shoulder slump layer gently on top.
    const slouch = poseHeat * o[0] * (0.085 + 0.05 * hot), slump = poseHeat * o[1] * (0.075 + 0.05 * hot);
    const spine = 0.35 + 0.15 * hot;
    euler(m, 0, -w.twist * 0.5 + poseHeat * o[1] * 0.05, lean * 0.35 + slouch * 0.5, roll * spine + slump * 0.5); mul(R, PEL * 9, m, 0, R, WAI * 9);
    euler(m, 0, -w.twist * 0.7 - poseHeat * o[0] * 0.05, lean * 0.4 + slouch * 0.6, roll * spine + slump * 0.6); mul(R, WAI * 9, m, 0, R, CHE * 9);

    // Head: steady on a sober walker; on a drunk one it lolls on a soft spring, kicked by the
    // body's sway, plus slow dazed wandering yaw/pitch/roll drift.
    const ax = dt > 0 ? (w.vx - w.avx) / dt : 0, az = dt > 0 ? (w.vz - w.avz) / dt : 0;
    w.avx = w.vx; w.avz = w.vz;
    toLocal(w, ax, az);
    const kS = lerp(40, 20, hot), zeta = lerp(0.93, 0.62, Tt) - 0.1 * hot, cS = 2 * zeta * Math.sqrt(kS);
    const hpT = -lean * (1 - 0.8 * Tt) * 0.7 - clamp(m[1], -8, 8) * 0.013 * Tt + (g ? hot * (0.10 + o[3] * 0.16) : poseHeat * o[3] * 0.08);
    const hrT = -roll * (1 - 0.8 * Tt) * 0.7 + clamp(m[0], -8, 8) * (0.016 + 0.02 * hot) * Tt + poseHeat * o[2] * (0.06 + 0.2 * hot);
    if (dt > 0) {
      w.hpv += (kS * (hpT - w.hp) - cS * w.hpv) * dt; w.hp += w.hpv * dt;
      w.hrv += (kS * (hrT - w.hr) - cS * w.hrv) * dt; w.hr += w.hrv * dt;
      if (w.t >= w.lookNext) { w.lookT = (rand(w) - 0.5) * 0.6 * (1 - Tt); w.lookNext = w.t + 1.5 + 3 * rand(w); }
      w.look += (w.lookT - w.look) * Math.min(1, dt * 3);
    }
    const hYaw = w.look + poseHeat * o[2] * 0.30;
    euler(m, 0, hYaw * 0.4, w.hp * 0.5, w.hr * 0.5); mul(R, CHE * 9, m, 0, R, NEC * 9);
    euler(m, 0, hYaw * 0.6, w.hp * 0.5, w.hr * 0.5); mul(R, NEC * 9, m, 0, R, HEA * 9);

    // Joint positions down the spine.
    hang(w, WAI, PEL, PEL); hang(w, CHE, WAI, WAI); hang(w, NEC, CHE, CHE); hang(w, HEA, NEC, NEC);

    // Arms swing against the legs, lag on a spring, and fling out when he loses his balance.
    // Near a wall an arm gives way: it blends toward a tucked pose (no swing, held in at the
    // side, forearm a little forward) just as far as it must to stay out of the wall, at once,
    // and swings free again over a fraction of a second once there is room.
    const reachOut = w.balance === 'trip' ? smooth((ph - 0.54) / 0.40) :
      w.balance === 'catch' ? 1 - 0.28 * smooth(ph) : 0;
    const stride = Math.max(0.25, Math.abs(w.cur.L) + 0.1);
    const amp = (lerp(0.32, 0.55, w.run) + 0.12 * hot) * w.me.arm * w.cur.arm;
    const kA = lerp(60, 30, hot);
    const walls = w.inp && (w.inp.push || w.inp.solid) ? w.inp : null;
    for (let s = 0; s < 2; s++) {
      const phiT = amp * clamp((fz[1 - s] - fz[s]) / stride, -1.2, 1.2);
      if (dt > 0) {
        w.armV[s] += (kA * (phiT - w.arm[s]) - 2 * 0.7 * Math.sqrt(kA) * w.armV[s]) * dt;
        w.arm[s] += w.armV[s] * dt;
        // Reach with the opposite mitt, delayed until the short step is nearly down. The
        // other arm follows only a little; both come back in as the catch takes the weight.
        const flT = 0.03 * Tt + reachOut * w.tripSize * (s === w.tripArm ? 0.78 : 0.17);
        w.flail[s] += (flT - w.flail[s]) * (1 - Math.exp(-dt * (flT > w.flail[s] ? 10 : 7)));
      } else w.arm[s] = phiT;
      const armDrift = poseHeat * o[4 + s];
      const phi = w.arm[s] + armDrift * 0.07 + w.flail[s] * 0.22 + w.flP[s];
      const abd = Math.max(0.04, 0.07 + w.flail[s] + w.flA[s] + Math.abs(armDrift) * 0.04);
      // A thrown-out arm goes nearly straight at the elbow, the mitt hanging loose.
      const bend = Math.max(0.10, lerp(0.22, 1.35, w.run) + 0.25 * Math.max(0, phi) + 0.3 * w.flail[s] + armDrift * 0.08 - 0.5 * w.flA[s]);
      // guard 1 swings free, 0 is the tuck. It eases down as a wall comes within a hand's
      // breadth (EASE) and back up at 3 a second; only a wall it did not see coming drops it
      // further at once. The body keeps w.side from walls, so the tuck always fits.
      let g = 1;
      if (walls) {
        let gs = 1;
        for (;;) {
          armAt(w, s, lerp(TUCK_PHI, phi, gs), lerp(TUCK_ABD, abd, gs), lerp(TUCK_BEND, bend, gs));
          if (gs <= 0 || armClear(w, s, walls, EASE)) break;
          gs = Math.max(0, gs - 0.125);
        }
        const was = dt > 0 ? w.guard[s] : gs;
        g = w.guard[s] = gs < was ? Math.max(gs, was - dt * 4) : Math.min(gs, was + dt * 3);
      }
      for (;;) {
        armAt(w, s, lerp(TUCK_PHI, phi, g), lerp(TUCK_ABD, abd, g), lerp(TUCK_BEND, bend, g));
        if (!walls || g <= 0 || armClear(w, s, walls, 0)) break;
        g = Math.max(0, g - 0.125);
      }
    }

    // Legs: two-bone IK from the hip to the ankle, the knee toward the foot's heading.
    for (let s = 0; s < 2; s++) {
      const hip = LEG[s][0], kn = LEG[s][1], an = LEG[s][2];
      R.copyWithin(hip * 9, PEL * 9, PEL * 9 + 9);
      hang(w, hip, PEL, PEL);
      const L1 = w.L1[s], L2 = w.L2[s];
      let dx = P[an * 3] - P[hip * 3], dy = P[an * 3 + 1] - P[hip * 3 + 1], dz = P[an * 3 + 2] - P[hip * 3 + 2];
      let d = Math.hypot(dx, dy, dz);
      const dMax = 0.999 * (L1 + L2), dMin = Math.abs(L1 - L2) + 0.02;
      if (d > dMax || d < dMin) {
        const nd = clamp(d, dMin, dMax);
        dx *= nd / d; dy *= nd / d; dz *= nd / d; d = nd;
        P[an * 3] = P[hip * 3] + dx; P[an * 3 + 1] = P[hip * 3 + 1] + dy; P[an * 3 + 2] = P[hip * 3 + 2] + dz;
      }
      const ux = dx / d, uy = dy / d, uz = dz / d;
      const fyl = wrapPi(w.feet[s].yaw - w.yaw);
      let px = Math.sin(fyl) + SGN[s] * 0.15, py = 0, pz = Math.cos(fyl);
      const pu = px * ux + py * uy + pz * uz;
      px -= pu * ux; py -= pu * uy; pz -= pu * uz;
      const pl = Math.hypot(px, py, pz) || 1;
      const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d), hh = Math.sqrt(Math.max(0, L1 * L1 - a * a));
      P[kn * 3] = P[hip * 3] + ux * a + px / pl * hh;
      P[kn * 3 + 1] = P[hip * 3 + 1] + uy * a + py / pl * hh;
      P[kn * 3 + 2] = P[hip * 3 + 2] + uz * a + pz / pl * hh;
      legBone(w, hip, kn, fyl);
      legBone(w, kn, an, fyl);
    }
  }

  // The tucked arm a wall leaves him: no swing, held in at the side, hanging straight. EASE is
  // how far ahead of a wall the arm starts to give way.
  const TUCK_PHI = 0, TUCK_ABD = -0.06, TUCK_BEND = 0.15, EASE = 0.15;
  function armAt(w, s, phi, abd, bend) {
    const R = w.pose.rot, m = w.m;
    const sh = ARM[s][0], el = ARM[s][1], wr = ARM[s][2], ha = ARM[s][3];
    euler(m, 0, 0, -phi, SGN[s] * abd); mul(R, CHE * 9, m, 0, R, sh * 9);
    euler(m, 0, 0, -bend, 0); mul(R, sh * 9, m, 0, R, el * 9);
    R.copyWithin(wr * 9, el * 9, el * 9 + 9); R.copyWithin(ha * 9, el * 9, el * 9 + 9);
    hang(w, sh, CHE, CHE); hang(w, el, sh, sh); hang(w, wr, el, el); hang(w, ha, wr, el);
  }
  // Elbow, wrist and mitt, each grown by its plush and fur (the mitt also by its reach past the
  // joint, which points forward once the forearm comes up) plus `more`: all out of the walls?
  // With inp.push, a circle the push leaves where it is; else a ring of 8 solid() samples.
  const ARM_R = [0.08, 0.085, 0.115];
  function armClear(w, s, inp, more) {
    const P = w.pose.pos, c = Math.cos(w.yaw), sn = Math.sin(w.yaw);
    for (let j = 1; j < 4; j++) {
      const q = ARM[s][j] * 3, lx = P[q], lz = P[q + 2];
      const x = w.x + lx * c + lz * sn, z = w.z - lx * sn + lz * c, r = ARM_R[j - 1] + more;
      if (inp.push) {
        const p = inp.push(x, z, r);
        if (Math.abs(p[0] - x) + Math.abs(p[1] - z) > 1e-6) return false;
      } else for (let k = 0; k < 8; k++) if (inp.solid(x + PROBE[k * 2] * r, z + PROBE[k * 2 + 1] * r)) return false;
    }
    return true;
  }

  const Stride = { NAMES, create, reset, resume, step, pose, drift };
  if (typeof window !== 'undefined') window.Stride = Stride;
  if (typeof module !== 'undefined') module.exports = Stride;
})();
