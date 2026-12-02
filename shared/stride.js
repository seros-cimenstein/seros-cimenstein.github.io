/* People's walk and run (docs/PEOPLE.md, phases 2 and 4): procedural and seeded, never
   looping. Pure and DOM-free; nothing is allocated per step.

   Balance. The body is a linear inverted pendulum over the stance foot: the centre of mass
   falls away from it (x'' = ω²(x − s), ω = √(g / z0)), and each footfall goes where the
   pendulum will need it, read from its divergent part ξ = x + v/ω (the capture point)
   predicted at touchdown. Placed there, any error is gone one step later. Every step draws
   its own duration, length, width and heading, spread by the walker's temperature T (0.15
   sober, 0.85 drunk): a hot walker drifts, gets pushed around by his own sway, misplaces his
   feet and now and then catches a toe, and the next footfalls chase his balance. That is
   why a drunk walk zig-zags and catches itself instead of just shaking.

   Stride.create(recipe, seed, T) → walker; Stride.reset(w, x, z, heading) stands it;
   Stride.step(w, dt, input) moves it (input: speed m/s, run 0..1, goal heading in radians
   or NaN, solid(x, z) optional for walls, push(x, z, r) optional: a circle of radius r pushed
   out of the walls, returning [x, z], for walls a point test cannot find). The body keeps
   w.side clear of walls and the arms give way near them. After a step w.x, w.z and w.yawDeg
   place the root and w.pose holds body-local joint positions and rotations for
   Figure.place(recipe, w.x, floorY, w.z, w.yawDeg, out, w.pose). Stride.drift(w, lo, hi)
   lets T wander between lo and hi on two waves (reset() keeps it going). Very drunk, a
   stumble now and then takes him down: w.fallNow is 1 after that step, and the caller lets
   him fall (shared/ragdoll.js). */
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
    return { down: true, x: 0, z: 0, h: 0, yaw: 0, pitch: 0, lx: 0, lz: 0, lyaw: 0, lpitch: 0, lt: 0,
      tx: 0, tz: 0, tyaw: 0, bx: 0, bz: 0, sx: 0, sz: 0, scuff: 1 };
  }
  const stepDraw = () => ({ T: 0.56, L: 0, W: 0.17, th: 0, yawN: 0, arm: 1, lift: 1 });

  function create(recipe, seed, temperature) {
    const rest = new Float64Array(NAMES.length * 3);
    NAMES.forEach((n, i) => { const j = recipe.joints[n]; rest[i * 3] = j[0]; rest[i * 3 + 1] = j[1]; rest[i * 3 + 2] = j[2]; });
    const dist = (a, b) => Math.hypot(rest[a * 3] - rest[b * 3], rest[a * 3 + 1] - rest[b * 3 + 1], rest[a * 3 + 2] - rest[b * 3 + 2]);
    const w = {
      recipe, rest, T: clamp(+temperature || 0, 0, 1), rs: (seed >>> 0) || 0x2545f491,
      L1: [dist(13, 14), dist(17, 18)], L2: [dist(14, 15), dist(18, 19)],
      hipHalf: (rest[13 * 3] - rest[17 * 3]) / 2, hipY: rest[13 * 3 + 1], anY: rest[15 * 3 + 1],
      z0: rest[PEL * 3 + 1], omega: Math.sqrt(G / rest[PEL * 3 + 1]),
      t: 0, x: 0, z: 0, vx: 0, vz: 0, yaw: 0, yawDeg: 0, sx: 0, sz: 0, stance: 0, stepStart: 0,
      run: 0, runGoal: 0, stagger: 0,
      cur: stepDraw(), nxt: stepDraw(), etaX: 0, etaZ: 0,
      feet: [foot(), foot()],
      px: 0, pz: 0, pushTx: 0, pushTz: 0, pushNext: 0,
      pelY: rest[PEL * 3 + 1], lf: 0, lr: 0, drop: 0, twist: 0,
      arm: [0, 0], armV: [0, 0], flail: [0, 0], flailW: [1, 1], guard: [1, 1], stumbleT: 0,
      hp: 0, hpv: 0, hr: 0, hrv: 0, look: 0, lookT: 0, lookNext: 0, avx: 0, avz: 0,
      steps: 0, stumbles: 0, footfall: 0, stumbleNow: 0, fallNow: 0, turn: 0, over: 0, inp: null, heat: null,
      // Falls, drift and organic upper-body looseness draw from their own stream, so the base walk is the seed's walk.
      fs: { rs: (((seed >>> 0) ^ 0x5bd1e995) >>> 0) || 0x9e3779b9 },
      org: new Float64Array(6), orgG: new Float64Array(6), orgT: new Float64Array(6), idle: 0,
      pose: { names: NAMES, pos: new Float64Array(NAMES.length * 3), rot: new Float64Array(NAMES.length * 9) },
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
    w.flailW[0] = 0.6 + 0.8 * rand(w); w.flailW[1] = 0.6 + 0.8 * rand(w);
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

  function reset(w, x, z, heading) {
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
    w.steps = 0; w.stumbles = 0;
    // Standing still and steady: no swing, sway, lean, loll or stumble carried over.
    for (let s = 0; s < 2; s++) { w.arm[s] = 0; w.armV[s] = 0; w.flail[s] = 0; w.guard[s] = 1; }
    w.px = w.pz = w.pushTx = w.pushTz = 0; w.pushNext = 0;
    w.lr = w.lf = w.twist = w.drop = 0; w.hp = w.hpv = w.hr = w.hrv = w.look = w.lookT = 0;
    w.avx = w.avz = 0; w.stumbleT = 0; w.stagger = 0; w.run = 0; w.idle = 0;
    w.org.fill(0); w.orgG.fill(0); w.orgT.fill(0);
    pose(w, 0);
  }

  function openAt(inp, x, z) { return !inp.solid || !inp.solid(x, z); }

  // The next step's own duration, length, width and heading.
  function draw(w, s, inp) {
    const spd = Math.max(0, +inp.speed || 0);
    const idle = spd < 0.18 ? 1 - spd / 0.18 : 0;
    w.idle = idle;
    const T0 = lerp(0.50, 0.34, w.run) * w.me.cad;
    let T = T0 * (1 + byT(w, 0.03, 0.35) * 0.5 * gauss(w)), Lmul = 1;
    if (rand(w) < byT(w, 0, 0.10)) { T *= 1.4; Lmul = 0.5; }            // a hesitation
    T = clamp(T, 0.26, 0.95);
    if (idle > 0) T = lerp(T, 1.85 + 0.65 * rand(w.fs), idle);
    let L = spd * T * Lmul * (1 + byT(w, 0.04, 0.30) * 0.5 * gauss(w)) * (1 + w.me.limp * SGN[w.stance]);
    if (idle > 0) L *= (1 - idle * 0.90);
    L = clamp(L, -0.1, lerp(0.75, 1.3, w.run));
    const W = clamp(w.me.width + byT(w, 0.02, 0.18) * 0.5 * gauss(w), -0.06, 0.40);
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
    if (inp.solid) {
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
    s.arm = 1 + byT(w, 0.05, 0.6) * 0.5 * gauss(w);
    s.lift = w.me.lift * (1 + byT(w, 0.05, 0.3) * 0.5 * gauss(w));
    // A drunk run falls back to a stagger for a few steps, then picks up again.
    if (w.stagger > 0) w.stagger--;
    else if (inp.run > 0.5 && rand(w) < byT(w, 0, 0.06)) w.stagger = 2 + ((rand(w) * 3) | 0);
    w.runGoal = w.stagger > 0 ? 0 : clamp(+inp.run || 0, 0, 1);
  }

  function lift(w, f) {
    f.down = false; f.lx = f.x; f.lz = f.z; f.lyaw = f.yaw; f.lpitch = f.pitch; f.lt = w.t;
  }
  // Floor distance from foot `side`'s hip to its support point.
  function footFar(w, f, side) {
    return Math.hypot(w.x + Math.cos(w.yaw) * SGN[side] * w.hipHalf - f.x, w.z - Math.sin(w.yaw) * SGN[side] * w.hipHalf - f.z);
  }
  // How far the pelvis may sink to reach a foot: a walk dips a little, a run more, a drunk more.
  function dipMax(w) { return lerp(0.08, 0.14, w.run) + 0.04 * w.T; }
  // Floor distance a leg reaches from its hip with the pelvis sunk all the way (plus the heel's give).
  function legReach(w) {
    const L = 0.995 * (w.L1[0] + w.L2[0]), dy = w.hipY - dipMax(w) - w.anY;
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
    let tx = tdx - a * fx + b * rx + w.etaX, tz = tdz - a * fz + b * rz + w.etaZ;
    let e = apart(w, side, tx, tz);
    if (e > 0) { tx += Math.cos(w.yaw) * SGN[side] * e; tz -= Math.sin(w.yaw) * SGN[side] * e; }
    const hx = cx + Math.cos(w.yaw) * SGN[side] * w.hipHalf, hz = cz - Math.sin(w.yaw) * SGN[side] * w.hipHalf;
    const dx = tx - hx, dz = tz - hz, d = Math.hypot(dx, dz), reach = legReach(w);
    w.over = d > reach ? d - reach : 0;
    if (d > reach) { tx = hx + dx * reach / d; tz = hz + dz * reach / d; }
    if (!openAt(w.inp, tx, tz)) { tx = lerp(tx, hx, 0.6); tz = lerp(tz, hz, 0.6); }
    if (!openAt(w.inp, tx, tz)) { tx = hx; tz = hz; }
    // The hip it was pulled toward may itself sit too near the other foot.
    e = apart(w, side, tx, tz);
    if (e > 0 && openAt(w.inp, tx + Math.cos(w.yaw) * SGN[side] * e, tz - Math.sin(w.yaw) * SGN[side] * e)) {
      tx += Math.cos(w.yaw) * SGN[side] * e; tz -= Math.sin(w.yaw) * SGN[side] * e;
    }
    f.tx = tx; f.tz = tz;
    f.tyaw = n.th + SGN[side] * w.me.toe + n.yawN;
  }

  function touchdown(w, side, inp) {
    const f = w.feet[side];
    f.down = true; f.x = f.tx; f.z = f.tz; f.yaw = f.tyaw; f.h = 0; f.pitch = 0;
    w.sx = f.x; w.sz = f.z; w.stance = side;
    w.stepStart += w.cur.T;
    w.steps++; w.footfall = 1;
    w.turn = wrapPi(w.nxt.th - w.cur.th);
    const c = w.cur, n = w.nxt;
    c.T = n.T; c.L = n.L; c.W = n.W; c.th = n.th; c.yawN = n.yawN; c.arm = n.arm; c.lift = n.lift;
    draw(w, n, inp);
    // Way off balance: the next step is a quick catch step.
    const om = w.omega, ex = w.x + w.vx / om - w.sx, ez = w.z + w.vz / om - w.sz;
    if (Math.hypot(ex, ez) > 0.22 + Math.abs(c.L) * 0.4) c.T = Math.max(0.26, c.T * 0.6);
    // This swing's placement error, and now and then a caught toe: the foot lands short.
    const sd = byT(w, 0.004, 0.035);
    w.etaX = sd * gauss(w); w.etaZ = sd * gauss(w);
    const other = w.feet[1 - side];
    other.scuff = 1;
    if (rand(w) < byT(w, 0, 0.12)) {
      const fx = Math.sin(c.th), fz = Math.cos(c.th);
      w.etaX -= 0.45 * c.L * fx + 0.08 * gauss(w) * fz; w.etaZ -= 0.45 * c.L * fz - 0.08 * gauss(w) * fx;
      other.scuff = 0.3;
      w.stumbleT = 0.7; w.stumbles++; w.stumbleNow = 1;
      w.flailW[0] = 0.5 + rand(w); w.flailW[1] = 0.5 + rand(w);
      // And very drunk, now and then he does not catch it: more often the hotter he is, and
      // running; never in his first few steps (just up off the floor, he goes carefully).
      const k = (w.T - 0.6) / 0.25;
      if (k > 0 && w.steps > 6 && rand(w.fs) < 0.035 * Math.pow(k, 1.6) * (1 + w.run)) w.fallNow = 1;
    }
  }

  function sub(w, h, inp) {
    w.t += h;
    w.run += (w.runGoal - w.run) * Math.min(1, h * 3);
    // His own sway: a push redrawn every few tenths of a second, eased in; gentler while pausing.
    if (w.t >= w.pushNext) {
      const A = byT(w, 0.03, 1.0) * (1 - 0.65 * w.idle);
      w.pushTx = A * gauss(w); w.pushTz = A * gauss(w); w.pushNext = w.t + 0.3 + 0.4 * rand(w);
    }
    w.px += (w.pushTx - w.px) * Math.min(1, h * 4); w.pz += (w.pushTz - w.pz) * Math.min(1, h * 4);
    let ax = w.px, az = w.pz;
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
      if (w.idle > 0 && fo.down) {
        const mx = (fs.x + fo.x) * 0.5, mz = (fs.z + fo.z) * 0.5;
        ax += lerp(om2 * (w.x - w.sx), 12 * (mx - w.x) - 5.5 * w.vx, w.idle);
        az += lerp(om2 * (w.z - w.sz), 12 * (mz - w.z) - 5.5 * w.vz, w.idle);
      } else {
        ax += om2 * (w.x - w.sx); az += om2 * (w.z - w.sz);
      }
    }
    // Faster than he means to go (a shove, a stumble): hips and ankles brake it off.
    const vs = Math.hypot(w.vx, w.vz), cap = Math.max(0.6, 1.25 * (+inp.speed || 0));
    if (vs > cap) { const b = 4 * (vs - cap) / vs; ax -= b * w.vx; az -= b * w.vz; }
    w.vx += ax * h; w.vz += az * h; w.x += w.vx * h; w.z += w.vz * h;
    // And never nearer than that: whatever the shove could not stop is pushed straight back out.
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
    // A planted foot the leg can no longer reach comes up, whatever the phase.
    const far = legReach(w);
    if (fo.down && footFar(w, fo, 1 - w.stance) > far) lift(w, fo);
    if (fs.down && footFar(w, fs, w.stance) > far) lift(w, fs); // a stagger hop
    // Heels rise as the body passes over a planted foot.
    const bfx = Math.sin(w.yaw), bfz = Math.cos(w.yaw), heelMax = lerp(0.55, 0.85, w.run);
    for (let s = 0; s < 2; s++) {
      const f = w.feet[s];
      if (f.down) f.pitch = heelMax * smooth(((w.x - f.x) * bfx + (w.z - f.z) * bfz - 0.10) / 0.30);
    }
    // Lift-off: walking keeps both feet down a moment; running leaves the ground; pausing keeps
    // both feet planted longer so slowing down fades into a swaying stand instead of marching.
    const ph = (w.t - w.stepStart) / w.cur.T;
    const hold = lerp(lerp(0.18, -0.32, w.run), 0.78, w.idle);
    if (fo.down && ph >= Math.max(0, hold)) lift(w, fo);
    if (hold < 0 && fs.down && ph >= 1 + hold) lift(w, fs);
    if (!fo.down) {
      target(w, fo, 1 - w.stance);
      // Out of reach, or the body already far past the stance foot: the balance is running
      // away, so the foot comes down as soon as it can.
      if (w.over > 0.02 || (fs.down && footFar(w, fs, w.stance) > 0.9 * far)) {
        const tEnd = Math.max(fo.lt + 0.2, w.t + 0.02);
        if (tEnd < w.stepStart + w.cur.T) w.cur.T = tEnd - w.stepStart;
      }
      const T = w.cur.T;
      const u = clamp((w.t - fo.lt) / Math.max(1e-3, w.stepStart + T - fo.lt), 0, 1), s = smooth(u);
      fo.x = fo.lx + (fo.tx - fo.lx) * s; fo.z = fo.lz + (fo.tz - fo.lz) * s;
      // The swing goes round the planted leg, never through it.
      const ea = apart(w, 1 - w.stance, fo.x, fo.z);
      if (ea > 0) { fo.x += Math.cos(w.yaw) * SGN[1 - w.stance] * ea; fo.z -= Math.sin(w.yaw) * SGN[1 - w.stance] * ea; }
      fo.yaw = fo.lyaw + wrapPi(fo.tyaw - fo.lyaw) * s;
      fo.h = lerp(0.06, 0.15, w.run) * w.cur.lift * fo.scuff * Math.pow(Math.sin(PI * u), 0.8);
      fo.pitch = u < 0.8 ? lerp(fo.lpitch, -0.2, smooth(u / 0.8)) : lerp(-0.2, 0, (u - 0.8) / 0.2);
    }
    if (w.t >= w.stepStart + w.cur.T) touchdown(w, 1 - w.stance, inp);

    // The body turns toward the step heading, a little toward where it is drifting.
    let goal = w.cur.th;
    const sp = Math.hypot(w.vx, w.vz);
    if (sp > 0.15) goal += 0.3 * wrapPi(Math.atan2(w.vx, w.vz) - goal);
    w.yaw = wrapPi(w.yaw + wrapPi(goal - w.yaw) * Math.min(1, h * 5));
  }

  function step(w, dt, inp) {
    w.footfall = 0; w.stumbleNow = 0; w.fallNow = 0; w.inp = inp;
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
    const n = Math.max(1, Math.ceil(dt / 0.005)), h = dt / n;
    for (let i = 0; i < n; i++) sub(w, h, inp);
    pose(w, dt);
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
      P[ft * 3] = m[0]; P[ft * 3 + 1] = rest[ft * 3 + 1] + f.h; P[ft * 3 + 2] = m[1];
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
    toLocal(w, fs.down ? (w.x - w.sx) / w.z0 : 0, fs.down ? (w.z - w.sz) / w.z0 : 0);
    const tau = byT(w, 0.06, 0.35) + 0.02;
    w.lr += (m[0] - w.lr) * Math.min(1, dt / tau); w.lf += (m[1] - w.lf) * Math.min(1, dt / tau);
    const gain = byT(w, 0.35, 1.0) + 0.05;
    const lean = clamp(gain * w.lf, -0.45, 0.45) + 0.16 * w.run + 0.05 * Tt;
    const roll = clamp(-gain * w.lr, -0.4, 0.4);
    const twistT = clamp(-0.35 * (fz[0] - fz[1]), -0.25, 0.25);
    w.twist += (twistT - w.twist) * k * 0.5;
    const dropT = (fs.down ? (w.stance === 0 ? 0.035 : -0.035) : 0) * (1 - w.run);
    w.drop += (dropT - w.drop) * k * 0.3;

    // Pelvis height: a bob, never higher than the planted legs reach.
    const ph = clamp((w.t - w.stepStart) / w.cur.T, 0, 1);
    const bob = lerp(-0.016 * Math.cos(TAU * ph), -0.035 * Math.cos(TAU * (ph - 0.3)), w.run);
    let pel = rest[PEL * 3 + 1] - 0.012 - 0.03 * w.run + bob;
    for (let s = 0; s < 2; s++) {
      if (!w.feet[s].down) continue;
      const hip = LEG[s][0], an = LEG[s][2], Lmax = 0.995 * (w.L1[s] + w.L2[s]);
      const dh = Math.min(Lmax * 0.99, Math.hypot(rest[hip * 3] - P[an * 3], rest[hip * 3 + 2] - P[an * 3 + 2]));
      pel = Math.min(pel, P[an * 3 + 1] + Math.sqrt(Lmax * Lmax - dh * dh) - (rest[hip * 3 + 1] - rest[PEL * 3 + 1]));
    }
    w.pelY = Math.max(rest[PEL * 3 + 1] - dipMax(w), dt > 0 ? Math.min(pel, w.pelY + (pel - w.pelY) * Math.min(1, dt * 14)) : pel);
    P[PEL * 3] = rest[PEL * 3]; P[PEL * 3 + 1] = w.pelY; P[PEL * 3 + 2] = rest[PEL * 3 + 2];

    // Spine: pelvis, waist and chest share the lean; the chest turns against the pelvis.
    // On a hot walker, wandering ragdoll-like slouch and lazy shoulder slump layer gently on top.
    const hot = byT(w, 0, 1), o = w.org;
    const slouch = hot * o[0] * 0.085, slump = hot * o[1] * 0.075;
    euler(R, PEL * 9, w.twist * 0.6, lean * 0.25, roll * 0.3 + w.drop);
    euler(m, 0, -w.twist * 0.5 + hot * o[1] * 0.05, lean * 0.35 + slouch * 0.5, roll * 0.35 + slump * 0.5); mul(R, PEL * 9, m, 0, R, WAI * 9);
    euler(m, 0, -w.twist * 0.7 - hot * o[0] * 0.05, lean * 0.4 + slouch * 0.6, roll * 0.35 + slump * 0.6); mul(R, WAI * 9, m, 0, R, CHE * 9);

    // Head: steady on a sober walker; on a drunk one it lolls on a soft spring, kicked by the
    // body's sway, plus slow dazed wandering yaw/pitch/roll drift.
    const ax = dt > 0 ? (w.vx - w.avx) / dt : 0, az = dt > 0 ? (w.vz - w.avz) / dt : 0;
    w.avx = w.vx; w.avz = w.vz;
    toLocal(w, ax, az);
    const kS = 40, zeta = lerp(0.9, 0.28, Tt), cS = 2 * zeta * Math.sqrt(kS);
    const hpT = -lean * (1 - 0.8 * Tt) * 0.7 - clamp(m[1], -8, 8) * 0.013 * Tt + hot * o[3] * 0.14;
    const hrT = -roll * (1 - 0.8 * Tt) * 0.7 + clamp(m[0], -8, 8) * 0.016 * Tt + hot * o[2] * 0.10;
    if (dt > 0) {
      w.hpv += (kS * (hpT - w.hp) - cS * w.hpv) * dt; w.hp += w.hpv * dt;
      w.hrv += (kS * (hrT - w.hr) - cS * w.hrv) * dt; w.hr += w.hrv * dt;
      if (w.t >= w.lookNext) { w.lookT = (rand(w) - 0.5) * 0.6 * (1 - Tt); w.lookNext = w.t + 1.5 + 3 * rand(w); }
      w.look += (w.lookT - w.look) * Math.min(1, dt * 3);
    }
    const hYaw = w.look + hot * o[2] * 0.30;
    euler(m, 0, hYaw * 0.4, w.hp * 0.5, w.hr * 0.5); mul(R, CHE * 9, m, 0, R, NEC * 9);
    euler(m, 0, hYaw * 0.6, w.hp * 0.5, w.hr * 0.5); mul(R, NEC * 9, m, 0, R, HEA * 9);

    // Joint positions down the spine.
    hang(w, WAI, PEL, PEL); hang(w, CHE, WAI, WAI); hang(w, NEC, CHE, CHE); hang(w, HEA, NEC, NEC);

    // Arms swing against the legs, lag on a spring, and fling out when he loses his balance.
    // Near a wall an arm gives way: it blends toward a tucked pose (no swing, held in at the
    // side, forearm a little forward) just as far as it must to stay out of the wall, at once,
    // and swings free again over a fraction of a second once there is room.
    if (dt > 0) w.stumbleT = Math.max(0, w.stumbleT - dt);
    const stride = Math.max(0.25, Math.abs(w.cur.L) + 0.1);
    const amp = lerp(0.32, 0.55, w.run) * w.me.arm * w.cur.arm;
    const walls = w.inp && (w.inp.push || w.inp.solid) ? w.inp : null;
    for (let s = 0; s < 2; s++) {
      const phiT = amp * clamp((fz[1 - s] - fz[s]) / stride, -1.2, 1.2);
      if (dt > 0) {
        w.armV[s] += (60 * (phiT - w.arm[s]) - 2 * 0.7 * Math.sqrt(60) * w.armV[s]) * dt;
        w.arm[s] += w.armV[s] * dt;
        // Off balance the arms go out to the side; a stumble throws them further, never past ~50°.
        const flT = Math.min(0.9, Tt * w.flailW[s] * (clamp(Math.abs(w.lr) * 3, 0, 1) * 0.3 + (w.stumbleT > 0 ? 0.55 : 0)));
        w.flail[s] += (flT - w.flail[s]) * Math.min(1, dt * 6);
      } else w.arm[s] = phiT;
      const armDrift = hot * o[4 + s];
      const phi = w.arm[s] + armDrift * 0.14;
      const abd = Math.max(0.04, 0.07 + w.flail[s] + hot * Math.abs(armDrift) * 0.07);
      const bend = Math.max(0.10, lerp(0.22, 1.35, w.run) + 0.25 * Math.max(0, phi) + 0.3 * w.flail[s] + armDrift * 0.16);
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

  const Stride = { NAMES, create, reset, step, pose, drift };
  if (typeof window !== 'undefined') window.Stride = Stride;
  if (typeof module !== 'undefined') module.exports = Stride;
})();
