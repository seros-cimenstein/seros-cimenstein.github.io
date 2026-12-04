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
   or NaN, solid(x, z) optional for walls). After a step w.x, w.z and w.yawDeg place the root
   and w.pose holds body-local joint positions and rotations for
   Figure.place(recipe, w.x, floorY, w.z, w.yawDeg, out, w.pose). */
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
  // Legs out of each other. A landing ankle keeps STEP_GAP on its own side of the planted one
  // when the feet land side by side, and may land CROSS_SLOPE across per metre fore or aft of it
  // (never past CROSS_MAX); a crossover is carried at most CARRY past it, and a catch lands
  // CATCH_W out. SWING_GAP: what a passing swing ankle keeps beside the planted one within
  // SWING_NEAR along the body; FOOT_GAP: what a shoe (support point to the ball, HEEL ahead)
  // keeps from the other, landing or swinging: both cones' radii plus their fur.
  // KNEE_OUT: how much further the knees point out as the feet close in across the body;
  // KNEE_ORDER: how far the feet must cross before the knees may too.
  const STEP_GAP = 0.13, CROSS_SLOPE = 0.47, CROSS_MAX = 0.3, CARRY = 0.45, CATCH_W = 0.25;
  const SWING_GAP = 0.2, SWING_NEAR = 0.32, FOOT_GAP = 0.16;
  const KNEE_OUT = 0.9, KNEE_ORDER = 0.15;
  // The quickest a swing cut short by a catch may finish coming down (s), and the shortest such
  // a swing may be from lift-off: at walking pace and up, then as slow walking eases in (w.slow).
  // Under about 0.3 s a foot reads as snapping into place; at pace a quick catch is what keeps
  // the legs out of each other.
  const CATCH_DOWN = 0.12, CATCH_DOWN_SLOW = 0.2, CATCH_SWING = 0.2, CATCH_SWING_SLOW = 0.3;
  // How fast a slow walker's swinging foot follows the balance's changing aim (1/s). The aim,
  // extrapolated to touchdown, jumps with every wobble early in the swing; followed at once, the
  // foot would too. At pace the foot follows it at once.
  const AIM = 10;
  const gapAt = (along) => STEP_GAP - CROSS_SLOPE * along;
  // Distance between two floor segments (a-b, c-d), clamped to their ends.
  function seg2(ax, az, bx, bz, cx, cz, dx, dz) {
    const ux = bx - ax, uz = bz - az, vx = dx - cx, vz = dz - cz, wx = ax - cx, wz = az - cz;
    const A = ux * ux + uz * uz, B = ux * vx + uz * vz, C = vx * vx + vz * vz, D = ux * wx + uz * wz, E = vx * wx + vz * wz;
    const den = A * C - B * B;
    let s = den > 1e-12 ? clamp((B * E - C * D) / den, 0, 1) : 0, t = (B * s + E) / C;
    if (t < 0) { t = 0; s = clamp(-D / A, 0, 1); } else if (t > 1) { t = 1; s = clamp((B - D) / A, 0, 1); }
    return Math.hypot(wx + ux * s - vx * t, wz + uz * s - vz * t);
  }
  // Gap between a shoe at (x, z) facing yaw and the shoe of foot f.
  const shoeGap = (f, x, z, yaw) => seg2(x, z, x + Math.sin(yaw) * HEEL, z + Math.cos(yaw) * HEEL,
    f.x, f.z, f.x + Math.sin(f.yaw) * HEEL, f.z + Math.cos(f.yaw) * HEEL);
  // Safety-net capsules: thigh, shin and foot per leg (radii include fur and smooth-union
  // bulk), which knee each segment may move (-1: none), and the opposite-leg pairs tested.
  const LEG_SEG = [[13, 14], [14, 15], [17, 18], [18, 19], [15, 16], [19, 20]];
  const LEG_SEG_R = [0.098, 0.084, 0.098, 0.084, 0.084, 0.084];
  const LEG_SEG_KNEE = [14, 14, 18, 18, -1, -1];
  const LEG_PAIRS = [[0, 2], [0, 3], [0, 5], [1, 2], [1, 3], [1, 5], [4, 2], [4, 3]];
  const CL = new Float64Array(3);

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
    // x, z: support point on the floor (the heel); h: the ball's lift; yaw, pitch (heel up > 0).
    // l*: where the swing started; t*: where it is going; r*: the balance's aim, eased (aim:
    // whether this swing has one yet). land: the toe-up angle this swing meets the floor at,
    // peak: how far through the swing the sole is highest, td: when it came down, roll: how long
    // the forefoot takes to settle after the heel lands.
    return { down: true, x: 0, z: 0, h: 0, yaw: 0, pitch: 0, lx: 0, lz: 0, lyaw: 0, lpitch: 0, lt: 0,
      tx: 0, tz: 0, tyaw: 0, rx: 0, rz: 0, aim: false, bx: 0, bz: 0, sx: 0, sz: 0, scuff: 1, land: 0, peak: 1 / 3, td: -1, roll: 0.1 };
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
      arm: [0, 0], armV: [0, 0], flail: [0, 0], flailW: [1, 1], stumbleT: 0,
      hp: 0, hpv: 0, hr: 0, hrv: 0, look: 0, lookT: 0, lookNext: 0, avx: 0, avz: 0,
      steps: 0, stumbles: 0, footfall: 0, stumbleNow: 0, turn: 0, over: 0, inp: null,
      pose: { names: NAMES, pos: new Float64Array(NAMES.length * 3), rot: new Float64Array(NAMES.length * 9) },
      m: new Float64Array(9 * 8), fz: new Float64Array(2),
    };
    // Who this walker is, drawn once: cadence, arm swing, toe-out, step width, lift, a limp.
    w.me = {
      cad: 0.95 + 0.1 * rand(w), arm: 0.85 + 0.3 * rand(w), toe: 0.06 + 0.08 * rand(w),
      width: 0.15 + 0.05 * rand(w), lift: 0.85 + 0.3 * rand(w), limp: (rand(w) - 0.5) * 0.12,
    };
    w.flailW[0] = 0.6 + 0.8 * rand(w); w.flailW[1] = 0.6 + 0.8 * rand(w);
    // v76: latest look on the v64 walker. Animation draws use their own streams.
    Object.assign(w, {
      latestLook: true,
      fs: { rs: (((seed >>> 0) ^ 0x5bd1e995) >>> 0) || 0x9e3779b9 },
      cs: { rs: (Math.imul((seed >>> 0) ^ 0x27d4eb2f, 0x85ebca6b) >>> 0) || 0x9e3779b9 },
      ls: { rs: (Math.imul((seed >>> 0) ^ 0x165667b1, 0xc2b2ae35) >>> 0) || 0x9e3779b9 },
      org: new Float64Array(6), orgG: new Float64Array(6), orgT: new Float64Array(6),
      flA: [0, 0], flP: [0, 0], flAT: [0, 0], flPT: [0, 0], flEnd: 0, flNext: 0.8,
      guard: [1, 1], balance: 'steady', tripSize: 0, tripStyle: 0, tripX: 0, tripZ: 0, tripArm: 0,
      check: 0, lurch: 0, load: 0, settle: 0, catchNow: 0, fallNow: 0, mayFall: false,
      standing: false, transfer: 0, idle: 0, calm: 1, slow: 0,
      side: Math.max(0.3, Math.hypot(rest[ARM[0][3] * 3], rest[ARM[0][3] * 3 + 2]) + 0.15),
      recovery: { t: 0, pos: new Float64Array(NAMES.length * 3), rot: new Float64Array(NAMES.length * 9) },
      jointV: new Float64Array(NAMES.length * 3), prev: new Float64Array(NAMES.length * 3),
    });
    // Opposite-leg plush capsules for the knee safety net, each pair's clearance capped by the
    // standing skeleton so a rest pose is never pushed open.
    w.legPairs = null;
    if (recipe.kind === 'sleeper') {
      const pairs = [];
      for (const [i, k] of LEG_PAIRS) {
        const a = LEG_SEG[i], b = LEG_SEG[k];
        segClosest(rest, a[0], a[1], b[0], b[1], CL);
        pairs.push(a[0], a[1], b[0], b[1], Math.min(LEG_SEG_R[i] + LEG_SEG_R[k], CL[2]), LEG_SEG_KNEE[i], LEG_SEG_KNEE[k]);
      }
      w.legPairs = new Float64Array(pairs);
    }
    w.oppHipMin = new Float64Array(2);
    for (let s = 0; s < 2; s++) {
      const k = LEG[s][1] * 3, h = LEG[1 - s][0] * 3;
      w.oppHipMin[s] = 0.9 * Math.hypot(rest[k] - rest[h], rest[k + 1] - rest[h + 1], rest[k + 2] - rest[h + 2]);
    }
    return w;
  }

  // Temperature spreads, set at the sober (0.15) and drunk (0.85) ends of docs/PEOPLE.md's table.
  const byT = (w, sober, drunk) => Math.max(0, sober + (drunk - sober) * (w.T - 0.15) / 0.7);
  // Like byT, for what knocks his balance (sway, misplaced feet, step jitter, stumbles): eased by
  // w.calm when he walks slowly, so a slow drunk drags along instead of pattering in catch steps.
  // His posture, arms and landings keep the full temperature.
  const byB = (w, sober, drunk) => Math.max(0, sober + (drunk - sober) * (w.T - 0.15) * w.calm / 0.7);

  function reset(w, x, z, heading) {
    w.t = 0; w.x = x; w.z = z; w.vx = 0; w.vz = 0; w.yaw = heading;
    w.yawDeg = heading * 180 / PI;
    const rx = Math.cos(heading), rz = -Math.sin(heading);
    for (let s = 0; s < 2; s++) {
      const f = w.feet[s];
      f.down = true; f.h = 0; f.pitch = 0; f.yaw = heading; f.scuff = 1; f.land = 0; f.td = -1;
      f.x = x + rx * SGN[s] * w.hipHalf; f.z = z + rz * SGN[s] * w.hipHalf;
    }
    w.stance = 0; w.sx = w.feet[0].x; w.sz = w.feet[0].z; w.stepStart = 0;
    w.cur.th = heading; w.cur.T = 0.56; w.cur.L = 0; w.cur.W = w.me.width;
    w.nxt.th = heading; w.nxt.T = 0.56; w.nxt.L = 0; w.nxt.W = w.me.width;
    w.etaX = w.etaZ = 0;
    w.pelY = w.rest[PEL * 3 + 1];
    w.steps = 0; w.stumbles = 0;
    w.standing = false; w.balance = 'steady'; w.tripSize = 0; w.tripStyle = 0;
    w.tripX = 0; w.tripZ = 0; w.tripArm = 0; w.check = 0; w.lurch = 0; w.load = 0;
    w.settle = 0; w.catchNow = 0; w.fallNow = 0; w.mayFall = false; w.transfer = 0;
    w.flA[0] = w.flA[1] = w.flP[0] = w.flP[1] = 0;
    w.flAT[0] = w.flAT[1] = w.flPT[0] = w.flPT[1] = 0;
    w.flEnd = 0; w.flNext = 0.8; w.guard[0] = w.guard[1] = 1;
    w.hp = w.hpv = w.hr = w.hrv = 0; w.look = w.lookT = w.lookNext = 0;
    w.org.fill(0); w.orgG.fill(0); w.orgT.fill(0);
    pose(w, 0);
  }

  function openAt(inp, x, z) { return !inp.solid || !inp.solid(x, z); }

  // The next step's own duration, length, width and heading.
  function draw(w, s, inp) {
    const spd = Math.max(0, +inp.speed || 0);
    // Slow walkers take slower steps, not just shorter ones: below 0.9 m/s the step stretches,
    // up to 1.6x at 0.3 m/s and under, so a shuffle doesn't patter.
    const T0 = lerp(0.50, 0.34, w.run) * w.me.cad * (1 + 0.6 * w.slow);
    let T = T0 * (1 + byB(w, 0.03, 0.35) * 0.5 * gauss(w)), Lmul = 1;
    if (rand(w) < byT(w, 0, 0.10)) { T *= 1.4; Lmul = 0.5; }            // a hesitation
    T = clamp(T, 0.26, 0.95);
    let L = spd * T * Lmul * (1 + byB(w, 0.04, 0.30) * 0.5 * gauss(w)) * (1 + w.me.limp * SGN[w.stance]);
    L = clamp(L, -0.1, lerp(0.75, 1.3, w.run));
    const W = clamp(w.me.width + byB(w, 0.02, 0.18) * 0.5 * gauss(w), -0.06, 0.40);
    let th = w.cur.th + byB(w, 0.008, 0.16) * gauss(w);
    // A hot walker follows his lean: the heading drifts toward where the body is going.
    const sp = Math.hypot(w.vx, w.vz);
    if (sp > 0.2) th += byB(w, 0, 0.15) * wrapPi(Math.atan2(w.vx, w.vz) - w.cur.th);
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

  // Each swing draws how it will land (its own stream, so the steps themselves never move): a
  // sober heel strike comes in toe-up and the forefoot rolls down after; a drunk one is
  // sloppier, some flat-footed slaps, some barely toe-up, the forefoot dropping sooner; the
  // sole peaks a third of the way through the swing, give or take.
  function lift(w, f) {
    f.down = false; f.lx = f.x; f.lz = f.z; f.lyaw = f.yaw; f.lpitch = f.pitch; f.lt = w.t; f.aim = false;
    const r = w.ls;
    f.land = clamp(byT(w, -0.24, -0.13) + byT(w, 0.03, 0.09) * (rand(r) + rand(r) + rand(r) - 1.5) * 2, -0.34, 0.02);
    f.peak = 0.26 + 0.14 * rand(r);
    f.roll = byT(w, 0.12, 0.07) * (0.75 + 0.5 * rand(r));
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

  // Where the swing foot (side) must land: the capture point at touchdown, less the offset
  // the next step needs, plus this swing's placement error; never past the leg's reach.
  function target(w, f, side, h) {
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
    if (f.aim && w.slow > 0) { const k = Math.min(1, h * AIM / w.slow); tx = f.rx + (tx - f.rx) * k; tz = f.rz + (tz - f.rz) * k; }
    f.rx = tx; f.rz = tz; f.aim = true;
    let ty = n.th + SGN[side] * w.me.toe + n.yawN;
    // Light floor: side by side, the landing ankle keeps STEP_GAP on its own side of the planted
    // one; the further fore or aft it lands, the further across it may go (a drunk crossover, legs
    // passing in depth). One that would land too far across for where it lands is carried on
    // past the planted foot, as a real crossover goes in front. Only one past CROSS_MAX is moved
    // out sideways: a sideways shove feeds the body's sway and every later step comes out wider.
    {
      const st = w.feet[w.stance], own = SGN[side], cy = Math.cos(w.yaw), sy = Math.sin(w.yaw);
      const along = (tx - st.x) * sy + (tz - st.z) * cy, lat = own * ((tx - st.x) * cy - (tz - st.z) * sy);
      // Carried the way the swing goes, so the side never flips mid-swing; one already landing
      // past CARRY is left where it is.
      const reachTo = Math.min(CARRY, (STEP_GAP - lat) / CROSS_SLOPE);
      if (lat < gapAt(Math.abs(along)) && Math.abs(along) < reachTo) {
        const back = along < (f.lx - st.x) * sy + (f.lz - st.z) * cy;
        const move = (back ? -reachTo : reachTo) - along;
        tx += move * sy; tz += move * cy;
      }
      // A catch is thrown out wide: the tripped walker lands it at least CATCH_W on its own side.
      const out = w.balance === 'trip' ? Math.max(0, CATCH_W - lat) : Math.max(0, -CROSS_MAX - lat);
      tx += out * own * cy; tz -= out * own * sy;
    }
    const hx = cx + Math.cos(w.yaw) * SGN[side] * w.hipHalf, hz = cz - Math.sin(w.yaw) * SGN[side] * w.hipHalf;
    const dx = tx - hx, dz = tz - hz, d = Math.hypot(dx, dz), reach = legReach(w);
    w.over = d > reach ? d - reach : 0;
    if (d > reach) { tx = hx + dx * reach / d; tz = hz + dz * reach / d; }
    // A shoe landing too near the planted one (after the reach has had its say) first turns
    // toward its heading, the more the nearer, and whatever is still short of FOOT_GAP it lands
    // further away sideways: out on its own side, or further across if it already crosses.
    {
      const st = w.feet[w.stance], cy = Math.cos(w.yaw), sy = Math.sin(w.yaw);
      let short = FOOT_GAP - shoeGap(st, tx, tz, ty);
      if (short > 0) {
        ty += wrapPi(st.yaw - ty) * Math.min(1, short / 0.05);
        short = FOOT_GAP - shoeGap(st, tx, tz, ty);
        const away = SGN[side] * ((tx - st.x) * cy - (tz - st.z) * sy) < 0 ? -SGN[side] : SGN[side];
        if (short > 0) { tx += short * away * cy; tz -= short * away * sy; }
      }
    }
    if (!openAt(w.inp, tx, tz)) { tx = lerp(tx, hx, 0.6); tz = lerp(tz, hz, 0.6); }
    if (!openAt(w.inp, tx, tz)) { tx = hx; tz = hz; }
    f.tx = tx; f.tz = tz;
    f.tyaw = ty;
  }

  function touchdown(w, side, inp) {
    const f = w.feet[side];
    // The heel meets the floor at the swing's landing angle; the forefoot settles in stance.
    f.down = true; f.x = f.tx; f.z = f.tz; f.yaw = f.tyaw; f.td = w.t;
    f.pitch = f.land; f.h = HEEL * Math.max(0, -Math.sin(f.land));
    w.sx = f.x; w.sz = f.z; w.stance = side;
    w.stepStart += w.cur.T;
    w.steps++; w.footfall = 1;
    if (w.balance === 'trip') { w.balance = 'catch'; w.catchNow = 1; }
    else if (w.balance === 'catch') { w.balance = 'settle'; w.settle = 2; }
    else if (w.balance === 'settle' && --w.settle <= 0) w.balance = 'steady';
    w.turn = wrapPi(w.nxt.th - w.cur.th);
    const c = w.cur, n = w.nxt;
    c.T = n.T; c.L = n.L; c.W = n.W; c.th = n.th; c.yawN = n.yawN; c.arm = n.arm; c.lift = n.lift;
    draw(w, n, inp);
    // Way off balance: the next step is a quick catch step.
    const om = w.omega, ex = w.x + w.vx / om - w.sx, ez = w.z + w.vz / om - w.sz;
    if (Math.hypot(ex, ez) > 0.22 + Math.abs(c.L) * 0.4) c.T = Math.max(0.26, c.T * 0.6);
    // This swing's placement error, and now and then a caught toe: the foot lands short.
    const sd = byB(w, 0.004, 0.035);
    w.etaX = sd * gauss(w); w.etaZ = sd * gauss(w);
    const other = w.feet[1 - side];
    other.scuff = 1;
    if (rand(w) < byB(w, 0, 0.12)) {
      const fx = Math.sin(c.th), fz = Math.cos(c.th);
      w.etaX -= 0.45 * c.L * fx + 0.08 * gauss(w) * fz; w.etaZ -= 0.45 * c.L * fz - 0.08 * gauss(w) * fx;
      other.scuff = 0.3;
      w.stumbleT = 0.7; w.stumbles++; w.stumbleNow = 1;
      w.flailW[0] = 0.5 + rand(w); w.flailW[1] = 0.5 + rand(w);
      // Latest catch animation; drawn from cs, never from the v64 walk's rs.
      w.balance = 'trip'; w.tripSize = 0.72 + 0.28 * rand(w.cs);
      w.tripStyle = rand(w.cs) < 0.5 ? 0 : 1;
      const lat = SGN[1 - side] * (0.64 + 0.20 * rand(w.cs)), fwd = Math.sqrt(1 - lat * lat);
      w.tripX = lat * fz + fwd * fx; w.tripZ = -lat * fx + fwd * fz;
      w.tripArm = 1 - side; w.settle = 0;
    }
  }

  // Integrate the root. Whatever the shove could not stop is pushed out to w.side from the
  // walls, so a tucked arm always fits; a correction across unsupported floor is refused.
  function moveRoot(w, h, inp, ax, az) {
    const x0 = w.x, z0 = w.z;
    w.vx += ax * h; w.vz += az * h; w.x += w.vx * h; w.z += w.vz * h;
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

  function sub(w, h, inp) {
    w.t += h;
    w.run += (w.runGoal - w.run) * Math.min(1, h * 3);
    // His own sway: a push redrawn every few tenths of a second, eased in.
    if (w.t >= w.pushNext) {
      const A = byB(w, 0.03, 1.0);
      w.pushTx = A * gauss(w); w.pushTz = A * gauss(w); w.pushNext = w.t + 0.3 + 0.4 * rand(w);
    }
    w.px += (w.pushTx - w.px) * Math.min(1, h * 4); w.pz += (w.pushTz - w.pz) * Math.min(1, h * 4);
    let ax = w.px, az = w.pz;
    // A shoulder or a hanging arm that meets a wall is shoved off it. With inp.push (a circle
    // pushed out of the walls, for worlds of thin wall slabs) the shove runs along the push.
    if (inp.push) {
      const q = inp.push(w.x, w.z, w.side + 0.1), dx = q[0] - w.x, dz = q[1] - w.z, d = Math.hypot(dx, dz);
      if (d > 1e-9) {
        const nx = -dx / d, nz = -dz / d;
        ax -= nx * 6; az -= nz * 6;
        const vn = w.vx * nx + w.vz * nz;
        if (vn > 0) { w.vx -= nx * vn * 0.5; w.vz -= nz * vn * 0.5; }
      }
    }
    // solid() also covers missing floor: a shoulder over an edge is shoved back as from a wall.
    if (inp.solid) {
      for (let k = 0; k < 4; k++) {
        const dx = k === 0 ? 1 : k === 1 ? -1 : 0, dz = k === 2 ? 1 : k === 3 ? -1 : 0;
        if (inp.solid(w.x + dx * 0.3, w.z + dz * 0.3)) { ax -= dx * 6; az -= dz * 6; w.vx -= dx * Math.max(0, w.vx * dx) * 0.5; w.vz -= dz * Math.max(0, w.vz * dz) * 0.5; }
      }
    }
    const om2 = w.omega * w.omega, fs = w.feet[w.stance], fo = w.feet[1 - w.stance];
    if (fs.down) { ax += om2 * (w.x - w.sx); az += om2 * (w.z - w.sz); }
    // Faster than he means to go (a shove, a stumble): hips and ankles brake it off.
    const vs = Math.hypot(w.vx, w.vz), cap = Math.max(0.6, 1.25 * (+inp.speed || 0));
    if (vs > cap) { const b = 4 * (vs - cap) / vs; ax -= b * w.vx; az -= b * w.vz; }
    moveRoot(w, h, inp, ax, az);
    // A planted foot the leg can no longer reach comes up, whatever the phase.
    const far = legReach(w);
    if (fo.down && footFar(w, fo, 1 - w.stance) > far) lift(w, fo);
    if (fs.down && footFar(w, fs, w.stance) > far) lift(w, fs); // a stagger hop
    // A landed foot rolls down onto its forefoot, then its heel rises as the body passes over;
    // the ball lifts while the toe is up, so the foot turns about its heel on the floor.
    const bfx = Math.sin(w.yaw), bfz = Math.cos(w.yaw), heelMax = lerp(0.55, 0.85, w.run);
    for (let s = 0; s < 2; s++) {
      const f = w.feet[s];
      if (!f.down) continue;
      const roll = f.land * (1 - smooth((w.t - f.td) / f.roll));
      f.pitch = roll + heelMax * smooth(((w.x - f.x) * bfx + (w.z - f.z) * bfz - 0.10) / 0.30);
      f.h = HEEL * Math.max(0, -Math.sin(f.pitch));
    }
    // Lift-off: walking keeps both feet down a moment; running leaves the ground.
    const ph = (w.t - w.stepStart) / w.cur.T, hold = lerp(0.18, -0.32, w.run);
    if (fo.down && ph >= Math.max(0, hold)) lift(w, fo);
    if (hold < 0 && fs.down && ph >= 1 + hold) lift(w, fs);
    if (!fo.down) {
      target(w, fo, 1 - w.stance, h);
      // Out of reach, or the body already far past the stance foot: the balance is running
      // away, so the foot comes down as soon as it can, but no faster than CATCH_DOWN: the rest
      // of the swing is squeezed into the time left, from where the foot is now, and still
      // lands softly rather than dropping from mid-air in a frame.
      if (w.over > 0.02 || (fs.down && footFar(w, fs, w.stance) > 0.9 * far)) {
        const end = w.stepStart + w.cur.T;
        const tEnd = Math.max(fo.lt + lerp(CATCH_SWING, CATCH_SWING_SLOW, w.slow), w.t + lerp(CATCH_DOWN, CATCH_DOWN_SLOW, w.slow));
        if (tEnd < end) {
          const u0 = clamp((w.t - fo.lt) / Math.max(1e-3, end - fo.lt), 0, 0.95);
          fo.lt = Math.min(w.t, w.t - u0 * (tEnd - w.t) / (1 - u0));
          w.cur.T = tEnd - w.stepStart;
        }
      }
      const T = w.cur.T;
      const u = clamp((w.t - fo.lt) / Math.max(1e-3, w.stepStart + T - fo.lt), 0, 1), s = smooth(u);
      fo.x = fo.lx + (fo.tx - fo.lx) * s; fo.z = fo.lz + (fo.tz - fo.lz) * s;
      fo.yaw = fo.lyaw + wrapPi(fo.tyaw - fo.lyaw) * s;
      // The swing goes round the planted leg: where its straight path from lift-off to target
      // passes the planted ankle closer than SWING_GAP on the swing's own side, it bows out, most
      // as it passes; and as far as its shoe anywhere on that path would come within FOOT_GAP of
      // the planted one, it is held out for the whole swing. Neither moves either end. Both are
      // drawn from the path's ends, not from where the foot is this frame, so the bow never
      // collapses mid-swing.
      {
        const own = SGN[1 - w.stance], brx = Math.cos(w.yaw), brz = -Math.sin(w.yaw), fx = -brz, fz = brx;
        const a0 = (fo.lx - fs.x) * fx + (fo.lz - fs.z) * fz, l0 = own * ((fo.lx - fs.x) * brx + (fo.lz - fs.z) * brz);
        const a1 = (fo.tx - fs.x) * fx + (fo.tz - fs.z) * fz, l1 = own * ((fo.tx - fs.x) * brx + (fo.tz - fs.z) * brz);
        const tp = Math.abs(a1 - a0) > 1e-6 ? clamp(-a0 / (a1 - a0), 0, 1) : 0.5;
        const near = 1 - smooth(Math.abs(a0 + (a1 - a0) * tp) / SWING_NEAR);
        const pass = Math.max(0, SWING_GAP - (l0 + (l1 - l0) * tp)) * near;
        let shoe = 0;
        for (let i = 1; i < 10; i++) {
          const q = smooth(i / 10), dy = wrapPi(fo.tyaw - fo.lyaw) * q;
          shoe = Math.max(shoe, FOOT_GAP - shoeGap(fs, fo.lx + (fo.tx - fo.lx) * q, fo.lz + (fo.tz - fo.lz) * q, fo.lyaw + dy));
        }
        const sn = Math.sin(PI * u);
        const bow = Math.max(pass * Math.min(1, sn / Math.max(0.5, Math.sin(PI * tp))), shoe * Math.min(1, 2 * sn));
        // Not into a wall: a bow that would put the foot in one is cut back.
        let b = bow;
        while (b > 0.005 && !openAt(w.inp, fo.x + b * own * brx, fo.z + b * own * brz)) b *= 0.5;
        if (b > 0.005) { fo.x += b * own * brx; fo.z += b * own * brz; }
      }
      // The sole rises fast after toe-off, peaks early and comes in slowly: it meets the floor
      // with no downward speed, heel first at the drawn angle (Winter 1992: heel contact speed
      // is near zero vertically). u^m (1-u)^2 peaks at m / (m + 2).
      const m = 2 * fo.peak / (1 - fo.peak);
      const sole = lerp(0.06, 0.15, w.run) * w.cur.lift * fo.scuff
        * Math.pow(u, m) * (1 - u) * (1 - u) / (Math.pow(fo.peak, m) * (1 - fo.peak) * (1 - fo.peak));
      fo.pitch = lerp(fo.lpitch, fo.land, smooth(u / 0.75));
      fo.h = sole + HEEL * Math.max(0, -Math.sin(fo.pitch));
    }
    if (w.t >= w.stepStart + w.cur.T) touchdown(w, 1 - w.stance, inp);

    // The body turns toward the step heading, a little toward where it is drifting.
    let goal = w.cur.th;
    const sp = Math.hypot(w.vx, w.vz);
    if (sp > 0.15) goal += 0.3 * wrapPi(Math.atan2(w.vx, w.vz) - goal);
    w.yaw = wrapPi(w.yaw + wrapPi(goal - w.yaw) * Math.min(1, h * 5));
  }

  function step(w, dt, inp) {
    w.footfall = 0; w.stumbleNow = 0; w.catchNow = 0; w.inp = inp;
    const spd = +inp.speed || 0;
    w.calm = 0.15 + 0.85 * clamp((spd - 0.2) / 0.7, 0, 1);
    // How far into slow walking: 0 from 0.9 m/s up, 1 at 0.3 m/s and under.
    w.slow = clamp((0.9 - spd) / 0.6, 0, 1);
    w.standing = Math.hypot(w.vx, w.vz) < 0.12 && (+inp.speed || 0) < 0.1;
    if (dt > 0 && byT(w, 0, 1) > 0) {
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
    const lurchRate = (w.ground || w.latestLook) ? (tip * w.tripSize > w.lurch ? 8 : 3.5) : 9;
    w.lurch += (tip * w.tripSize - w.lurch) * (1 - Math.exp(-dt * lurchRate));
    // A forward check reads in the reaching mitt and the head; it dies with the catch.
    const checkT = w.tripStyle * w.tripSize * (
      w.balance === 'trip' ? 0.35 * smooth((ph - 0.25) / 0.5) :
      w.balance === 'catch' ? 1 - 0.42 * smooth(ph) :
      w.balance === 'settle' && w.settle === 2 ? 0.34 * (1 - smooth(ph / 0.7)) : 0);
    w.check += (checkT - w.check) * (1 - Math.exp(-dt * (checkT > w.check ? 7 : 4.5)));
    const temperature = byT(w, 0, 1), hot = (g || w.latestLook) ? Math.min(1, temperature) : 0, o = w.org;
    const poseHeat = g ? hot : temperature; // Preserve the unloaded walk and its ragdoll handoff.
    // Balance flings, from the Pushistov frame study (docs/PEOPLE.md): every second or two
    // one or both arms go out to the side for 0.3-0.6 s, or one swings up forward with the
    // shoulder; a lurch off the support throws them out too, the far arm highest.
    if ((g || w.latestLook) && dt > 0) {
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
    // Fore and aft over every support: the chest and head ride forward past the planted foot
    // and rock back onto the catch. Step length and dazed drift set the size, so strides vary.
    const sagAmp = (g || w.latestLook) ? hot * (0.085 + 0.045 * clamp(Math.abs(w.cur.L) / 0.6, 0, 1) + 0.03 * Math.abs(o[3])) : 0;
    const sagBob = sagAmp * Math.sin(TAU * ph + o[4] * 0.3);
    toLocal(w, w.tripX || 0, w.tripZ || 0);
    // A drunk back hunches, rolls well over each support and twists with a flung arm.
    const lean = clamp((0.42 + 0.16 * Tt) * w.lf + 0.30 * w.lurch * m[1] + 0.05 * w.check + sagBob, -0.42, 0.42) + 0.16 * w.run + 0.045 * Tt + 0.09 * hot;
    const rollMax = 0.38 + 0.06 * hot;
    const roll = clamp(-(0.38 + 0.18 * Tt + (g ? 0.25 : 0) + 0.22 * hot) * w.lr - 0.31 * w.lurch * m[0], -rollMax, rollMax);
    const twistMax = 0.25 + 0.2 * hot;
    const twistT = clamp(-(0.35 + 0.2 * hot) * (fz[0] - fz[1]) + 0.28 * (w.flP[0] - w.flP[1]), -twistMax, twistMax);
    w.twist += (twistT - w.twist) * k * 0.5;
    const dropT = (fs.down ? (w.stance === 0 ? 0.035 : -0.035) : 0) * (1 - w.run) * (g ? 1 - 2 * g.weight : 1);
    w.drop += (dropT - w.drop) * k * 0.3;

    // Pelvis height: a bob, never higher than the planted legs reach; and as a swing foot comes
    // in to land, its leg counts too, so the pelvis is lowest at heel strike and the reaching
    // leg never comes up short (the ankle hovering, then dropping to the floor on contact).
    const load = g ? 0.021 * Math.sin(PI * g.weight) * (w.standing ? 0 : 1) :
      w.balance === 'settle' && w.settle === 2 ? 0.048 * w.tripSize * (1 - smooth(ph / 0.7)) : 0;
    w.load += (load - w.load) * (1 - Math.exp(-dt * 15));
    const bob = w.standing ? 0 : lerp(-0.016 * Math.cos(TAU * ph), -0.035 * Math.cos(TAU * (ph - 0.3)), w.run);
    let pel = rest[PEL * 3 + 1] - 0.012 - 0.03 * w.run + bob - w.load;
    euler(R, PEL * 9, w.twist * 0.6, lean * 0.25, roll * 0.3 + w.drop);
    const free = pel;
    for (let s = 0; s < 2; s++) {
      const f = w.feet[s];
      const reach = f.down ? 1 : smooth((clamp((w.t - f.lt) / Math.max(1e-3, w.stepStart + w.cur.T - f.lt), 0, 1) - 0.45) / 0.45);
      if (reach <= 0) continue;
      const hip = LEG[s][0], an = LEG[s][2], Lmax = 0.995 * (w.L1[s] + w.L2[s]);
      const x = rest[hip * 3] - rest[PEL * 3], y = rest[hip * 3 + 1] - rest[PEL * 3 + 1], z = rest[hip * 3 + 2] - rest[PEL * 3 + 2];
      const dx = rest[PEL * 3] + R[0] * x + R[1] * y + R[2] * z - P[an * 3];
      const dz = rest[PEL * 3 + 2] + R[6] * x + R[7] * y + R[8] * z - P[an * 3 + 2];
      const dh = Math.min(Lmax * 0.999, Math.hypot(dx, dz));
      const top = P[an * 3 + 1] + Math.sqrt(Lmax * Lmax - dh * dh) - (R[3] * x + R[4] * y + R[5] * z);
      pel = Math.min(pel, f.down ? top : lerp(free, Math.min(free, top), reach));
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
    const hpT = -lean * (1 - 0.8 * Tt) * 0.7 - clamp(m[1], -8, 8) * 0.013 * Tt + ((g || w.latestLook) ? hot * (0.10 + o[3] * 0.16) : poseHeat * o[3] * 0.08) - 0.18 * w.check + 1.35 * sagBob + 0.12 * w.check * Math.sin(TAU * ph);
    const hrT = -roll * (1 - 0.8 * Tt) * 0.7 + clamp(m[0], -8, 8) * (0.016 + 0.02 * hot) * Tt + poseHeat * o[2] * (0.06 + 0.2 * hot) + 0.05 * w.check * (w.tripArm ? 1 : -1);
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
    const reachOut = w.ground ? w.ground.out :
      w.balance === 'trip' ? smooth((ph - 0.54) / 0.40) :
      w.balance === 'catch' ? 1 - 0.28 * smooth(ph) : 0;
    const stride = Math.max(0.25, Math.abs(w.cur.L) + 0.1);
    const amp = (lerp(0.32, 0.55, w.run) + 0.12 * hot) * w.me.arm * w.cur.arm;
    const kA = lerp(60, 30, hot);
    const walls = w.inp && (w.inp.push || w.inp.solid) ? w.inp : null;
    for (let s = 0; s < 2; s++) {
      const phiT = amp * clamp((fz[1 - s] - fz[s]) / stride, -1.2, 1.2) + (s === w.tripArm ? 0.5 : 0.1) * w.check;
      if (dt > 0) {
        w.armV[s] += (kA * (phiT - w.arm[s]) - 2 * 0.7 * Math.sqrt(kA) * w.armV[s]) * dt;
        w.arm[s] += w.armV[s] * dt;
        // Reach with the opposite mitt, delayed until the short step is nearly down. The
        // other arm follows only a little; both come back in as the catch takes the weight.
        const flT = 0.03 * Tt + reachOut * w.tripSize * (s === w.tripArm ? 0.78 : 0.17) * ((w.ground || w.latestLook) ? 1 - 0.55 * w.tripStyle : 1);
        const flRate = (w.ground || w.latestLook) ? (flT > w.flail[s] ? 6 : 3) : (flT > w.flail[s] ? 10 : 7);
        w.flail[s] += (flT - w.flail[s]) * (1 - Math.exp(-dt * flRate));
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

    // Legs: two-bone IK from the hip to the ankle, the knee toward the foot's heading. As the
    // feet close in across the body from his standing width (and less so the further apart fore
    // and aft), both knees point further out, as a drunk's do, so the thighs bow apart.
    const f0 = w.feet[0], f1 = w.feet[1], sep0 = 2 * w.hipHalf, cy = Math.cos(w.yaw), sy = Math.sin(w.yaw);
    const sepX = (f0.x - f1.x) * cy - (f0.z - f1.z) * sy, sepZ = (f0.x - f1.x) * sy + (f0.z - f1.z) * cy;
    const inward = smooth((sep0 - sepX) / sep0) * (1 - smooth(Math.abs(sepZ) / 0.5));
    const splay = 0.15 + KNEE_OUT * inward;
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
      let px = Math.sin(fyl) + SGN[s] * splay, py = 0, pz = Math.cos(fyl);
      const pu = px * ux + py * uy + pz * uz;
      px -= pu * ux; py -= pu * uy; pz -= pu * uz;
      const pl = Math.hypot(px, py, pz) || 1;
      const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d), hh = Math.sqrt(Math.max(0, L1 * L1 - a * a));
      P[kn * 3] = P[hip * 3] + ux * a + px / pl * hh;
      P[kn * 3 + 1] = P[hip * 3 + 1] + uy * a + py / pl * hh;
      P[kn * 3 + 2] = P[hip * 3 + 2] + uz * a + pz / pl * hh;
    }
    // Safety net: whatever still sinks one leg's plush into the other moves only the knees, so
    // hips, footfalls and bone lengths stay exactly where the walk put them.
    legClear(w);
    for (let s = 0; s < 2; s++) {
      const fyl = wrapPi(w.feet[s].yaw - w.yaw);
      legBone(w, LEG[s][0], LEG[s][1], fyl);
      legBone(w, LEG[s][1], LEG[s][2], fyl);
    }
  }

  // Closest points on two segments; out = [s, t, distance]. No allocation per pose.
  function segClosest(P, ia, ib, ic, id, out) {
    const a = ia * 3, b = ib * 3, c = ic * 3, d = id * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[d] - P[c], vy = P[d + 1] - P[c + 1], vz = P[d + 2] - P[c + 2];
    const wx = P[a] - P[c], wy = P[a + 1] - P[c + 1], wz = P[a + 2] - P[c + 2];
    const A = ux * ux + uy * uy + uz * uz, B = ux * vx + uy * vy + uz * vz, C = vx * vx + vy * vy + vz * vz;
    const D = ux * wx + uy * wy + uz * wz, E = vx * wx + vy * wy + vz * wz;
    let s = 0, t = 0;
    if (A <= 1e-12 && C <= 1e-12) { s = 0; t = 0; }
    else if (A <= 1e-12) t = clamp(E / C, 0, 1);
    else if (C <= 1e-12) s = clamp(-D / A, 0, 1);
    else {
      const den = A * C - B * B;
      s = den > 1e-12 ? clamp((B * E - C * D) / den, 0, 1) : 0;
      t = (B * s + E) / C;
      if (t < 0) { t = 0; s = clamp(-D / A, 0, 1); }
      else if (t > 1) { t = 1; s = clamp((B - D) / A, 0, 1); }
    }
    out[0] = s; out[1] = t;
    out[2] = Math.hypot(wx + ux * s - vx * t, wy + uy * s - vy * t, wz + uz * s - vz * t);
  }
  // Move a knee toward (tx, ty, tz) but keep it on its exact two-bone circle: hip and ankle stay.
  function projectKnee(w, s, tx, ty, tz) {
    const P = w.pose.pos, hip = LEG[s][0] * 3, kn = LEG[s][1] * 3, an = LEG[s][2] * 3;
    let ux = P[an] - P[hip], uy = P[an + 1] - P[hip + 1], uz = P[an + 2] - P[hip + 2];
    const d = Math.hypot(ux, uy, uz);
    if (d < 1e-9) return;
    ux /= d; uy /= d; uz /= d;
    const L1 = w.L1[s], L2 = w.L2[s];
    const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d), r = Math.sqrt(Math.max(0, L1 * L1 - a * a));
    const cx = P[hip] + ux * a, cy = P[hip + 1] + uy * a, cz = P[hip + 2] + uz * a;
    let vx = tx - cx, vy = ty - cy, vz = tz - cz;
    const along = vx * ux + vy * uy + vz * uz;
    vx -= along * ux; vy -= along * uy; vz -= along * uz;
    const vl = Math.hypot(vx, vy, vz);
    if (vl < 1e-9) return;
    P[kn] = cx + vx / vl * r; P[kn + 1] = cy + vy / vl * r; P[kn + 2] = cz + vz / vl * r;
  }
  // A knee stays on its own side of the other hip; crossed thighs would make the capsule
  // normal point further into the crossing instead of apart.
  function kneesApart(w) {
    const P = w.pose.pos;
    for (let pass = 0; pass < 6; pass++) {
      let any = false;
      for (let s = 0; s < 2; s++) {
        const kn = LEG[s][1] * 3, hip = LEG[1 - s][0] * 3, lo = w.oppHipMin[s];
        const dx = P[kn] - P[hip], dy = P[kn + 1] - P[hip + 1], dz = P[kn + 2] - P[hip + 2];
        const d = Math.hypot(dx, dy, dz);
        if (d >= lo || d < 1e-9) continue;
        const k = lo / d;
        projectKnee(w, s, P[hip] + dx * k, P[hip + 1] + dy * k, P[hip + 2] + dz * k);
        any = true;
      }
      if (!any) break;
    }
  }
  const kneeSide = (j) => (j === LEG[0][1] ? 0 : 1);
  function legClear(w) {
    const pairs = w.legPairs;
    if (!pairs) return;
    // Pose positions are body-local: x is his right, whatever his heading.
    const P = w.pose.pos;
    const h0 = LEG[0][0] * 3, a0 = LEG[0][2] * 3, h1 = LEG[1][0] * 3, a1 = LEG[1][2] * 3;
    const order = P[h0] + P[a0] - P[h1] - P[a1];
    kneesApart(w);
    for (let pass = 0; pass < 6; pass++) {
      let any = false;
      for (let i = 0; i < pairs.length; i += 7) {
        const ia = pairs[i], ib = pairs[i + 1], ic = pairs[i + 2], id = pairs[i + 3], lo = pairs[i + 4];
        const ja = pairs[i + 5], jb = pairs[i + 6];
        if (ja < 0 && jb < 0) continue;
        segClosest(P, ia, ib, ic, id, CL);
        const s = CL[0], t = CL[1], d = CL[2];
        if (d >= lo || d < 1e-9) continue;
        const a = ia * 3, b = ib * 3, c = ic * 3, e = id * 3;
        let nx = (P[a] + (P[b] - P[a]) * s - P[c] - (P[e] - P[c]) * t) / d;
        const ny = (P[a + 1] + (P[b + 1] - P[a + 1]) * s - P[c + 1] - (P[e + 1] - P[c + 1]) * t) / d;
        let nz = (P[a + 2] + (P[b + 2] - P[a + 2]) * s - P[c + 2] - (P[e + 2] - P[c + 2]) * t) / d;
        // Segment a is always leg 0's. Its knee belongs on the side the leg's own line (hip to
        // ankle) runs past the other's, the rest order unless the feet are crossed past
        // KNEE_ORDER; a normal pointing across that order would push the knees through each
        // other, so its sideways part is turned back.
        if (nx * (order + KNEE_ORDER * SGN[0]) < 0) nx = -nx;
        // Each side's share goes to its knee, weighted by how near the contact is to it.
        const wa = ja < 0 ? 0 : Math.max(0.25, ja === ia ? 1 - s : s);
        const wb = jb < 0 ? 0 : Math.max(0.25, jb === ic ? 1 - t : t);
        const push = (lo - d) * 0.5 / (wa * wa + wb * wb);
        if (ja >= 0) {
          const oa = ja * 3, ka = push * wa;
          projectKnee(w, kneeSide(ja), P[oa] + nx * ka, P[oa + 1] + ny * ka, P[oa + 2] + nz * ka);
        }
        if (jb >= 0) {
          const ob = jb * 3, kb = push * wb;
          projectKnee(w, kneeSide(jb), P[ob] - nx * kb, P[ob + 1] - ny * kb, P[ob + 2] - nz * kb);
        }
        any = true;
      }
      if (!any) break;
    }
    kneesApart(w);
  }

  const PROBE = [1, 0, -1, 0, 0, 1, 0, -1, 0.7071, 0.7071, -0.7071, 0.7071, 0.7071, -0.7071, -0.7071, -0.7071];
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

  function resume(w, rag, inp) {
    reset(w, rag.x, rag.z, rag.ayaw);
    return w;
  }
  function drift(w, lo, hi) { w.T = clamp(w.T, lo, hi); return w; }


  const Stride = { NAMES, create, reset, resume, step, pose, drift };
  if (typeof window !== 'undefined') window.Stride = Stride;
  if (typeof module !== 'undefined') module.exports = Stride;
})();
