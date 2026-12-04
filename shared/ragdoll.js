/* People falling, sitting and getting up (docs/PEOPLE.md, phase 6): pure and DOM-free; nothing
   allocated per step. A walker who steps off an edge or trips fades from active balance into
   a limp 21-joint Verlet body (120 Hz) with bone lengths, a solid barrel trunk, anatomical
   joint ranges, passive plush elasticity, and full-volume capsules (plush core plus fur shell)
   so he never folds flat onto himself or crushes limbs into his body even against a wall.

   Getting up, crawling, sitting down and resting seated are all driven by the same physics
   solver via soft active-ragdoll muscles. Seated actions plant world-space contacts and build
   their targets from the current body and those supports. Fall recovery uses softer procedural
   drift and crawling; neither branch replaces the simulated pose with a clip.

   Ragdoll.create(recipe, seed, stand) → r.
   Ragdoll.start(r, w, floorY, trip) takes a Stride walker's pose, momentum and drunkenness w.T;
     trip > 0 trips him where he stands with a fading loss of muscle tone rather than an abrupt
     cut.
   Ragdoll.sit(r, w, floorY, world, instant) puts him sitting on his ass on the carpet (either
     already settled when instant is true, or lowered physically from standing when false),
     procedurally randomized (propped back hand, draped front arm, asymmetric splayed/bent legs,
     slouched back, lolling head) and alive with gentle ragdoll breathing/fidgeting.
   Ragdoll.standFromSit(r, world) starts an unscripted active-ragdoll rise from sitting.
   Ragdoll.step(r, dt, world) advances the body; world.ground(x, y, z, out) writes floor and
     ceiling, world.push(x, y, z, rad) returns [x, z] pushed out of walls.
   r.state: 'fall', 'lie', 'sitDown', 'sit', 'rise', 'up'. */
(function () {
  'use strict';

  const PI = Math.PI, TAU = PI * 2, G = 9.81, H = 1 / 120;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

  const NAMES = ['pelvis', 'waist', 'chest', 'neck', 'head',
    'shR', 'elR', 'wrR', 'haR', 'shL', 'elL', 'wrL', 'haL',
    'hipR', 'knR', 'anR', 'ftR', 'hipL', 'knL', 'anL', 'ftL'];
  const N = NAMES.length;
  const PEL = 0, WAI = 1, CHE = 2, NEC = 3, HEA = 4;
  const ARM = [[5, 6, 7, 8], [9, 10, 11, 12]];
  const LEG = [[13, 14, 15, 16], [17, 18, 19, 20]];
  const SGN = [1, -1];
  const PARENT = [-1, 0, 1, 2, 3, 2, 5, 6, 7, 2, 9, 10, 11, 0, 13, 14, 15, 0, 17, 18, 19];

  // Each joint's collision ball (plush core + fur shell). Feet stay at 0.050 m (their rest height)
  // so standing handover lands flush on the carpet without a vertical pop.
  const RAD = [0.138, 0.138, 0.148, 0.075, 0.114,
    0.084, 0.070, 0.060, 0.064, 0.084, 0.070, 0.060, 0.064,
    0.094, 0.080, 0.064, 0.050, 0.094, 0.080, 0.064, 0.050];

  // Long bones whose middles also meet floors and walls.
  const MID = [PEL, CHE, 13, 14, 14, 15, 17, 18, 18, 19, 5, 6, 6, 7, 9, 10, 10, 11];

  // Full-volume capsules [a, b, radius, part, s0] (plush core + fur shell + smooth union bulk).
  // Proximal limbs and flanks start past their sockets (s0 > 0) so thighs and upper arms collide
  // at full radius against the trunk without shrinking clearance to socket distance.
  const SEG = [
    PEL, WAI, 0.160, 0, 0, WAI, CHE, 0.170, 0, 0, CHE, NEC, 0.122, 0, 0,
    5, 9, 0.128, 0, 0, 13, 17, 0.114, 0, 0,
    5, 13, 0.122, 0, 0.16, 9, 17, 0.122, 0, 0.16,
    HEA, HEA, 0.114, 5, 0, NEC, HEA, 0.096, 5, 0.25,
    5, 6, 0.076, 1, 0.35, 6, 7, 0.072, 1, 0, 7, 8, 0.080, 1, 0,
    9, 10, 0.076, 2, 0.35, 10, 11, 0.072, 2, 0, 11, 12, 0.080, 2, 0,
    13, 14, 0.098, 3, 0.35, 14, 15, 0.084, 3, 0, 15, 16, 0.084, 3, 0,
    17, 18, 0.098, 4, 0.35, 18, 19, 0.084, 4, 0, 19, 20, 0.084, 4, 0,
  ];

  // Per-joint active-ragdoll muscle stiffness weights: supporting trunk/hips/feet firmer,
  // arms looser so they lag/dangle, head & neck very soft so the heavy plush head lolls.
  const STIFF = [
    1.10, 0.85, 0.80, 0.42, 0.28,
    0.72, 0.56, 0.52, 0.50,
    0.72, 0.56, 0.52, 0.50,
    0.95, 0.82, 0.80, 0.78,
    0.95, 0.82, 0.80, 0.78,
  ];

  /* ---------- rotations, row-major, as in stride.js ---------- */
  function euler(M, o, yaw, pitch, roll) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cr = Math.cos(roll), sr = Math.sin(roll);
    M[o] = cy * cr + sy * sp * sr; M[o + 1] = -cy * sr + sy * sp * cr; M[o + 2] = sy * cp;
    M[o + 3] = cp * sr; M[o + 4] = cp * cr; M[o + 5] = -sp;
    M[o + 6] = -sy * cr + cy * sp * sr; M[o + 7] = sy * sr + cy * sp * cr; M[o + 8] = cy * cp;
  }
  function mul(A, ao, B, bo, C, co) {
    for (let i = 0; i < 3; i++) {
      const a0 = A[ao + i * 3], a1 = A[ao + i * 3 + 1], a2 = A[ao + i * 3 + 2];
      C[co + i * 3] = a0 * B[bo] + a1 * B[bo + 3] + a2 * B[bo + 6];
      C[co + i * 3 + 1] = a0 * B[bo + 1] + a1 * B[bo + 4] + a2 * B[bo + 7];
      C[co + i * 3 + 2] = a0 * B[bo + 2] + a1 * B[bo + 5] + a2 * B[bo + 8];
    }
  }
  function minRot(M, o, ux, uy, uz, vx, vy, vz) {
    const c = ux * vx + uy * vy + uz * vz;
    const kx = uy * vz - uz * vy, ky = uz * vx - ux * vz, kz = ux * vy - uy * vx;
    const s2 = kx * kx + ky * ky + kz * kz, q = 1 / Math.max(1e-9, 1 + c);
    M[o] = 1 + (kx * kx - s2) * q; M[o + 1] = -kz + kx * ky * q; M[o + 2] = ky + kx * kz * q;
    M[o + 3] = kz + ky * kx * q; M[o + 4] = 1 + (ky * ky - s2) * q; M[o + 5] = -kx + ky * kz * q;
    M[o + 6] = -ky + kz * kx * q; M[o + 7] = kx + kz * ky * q; M[o + 8] = 1 + (kz * kz - s2) * q;
  }

  // xorshift32 over r.rs.
  function rand(r) {
    let x = r.rs;
    x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    r.rs = x || 0x9e3779b9;
    return r.rs / 4294967296;
  }
  const rrange = (r, a, b) => a + (b - a) * rand(r);

  /* ---------- pose parameters (NP = 25) ----------
     0 y, 1 z, 2 pitch, 3 spin, 4 waist, 5 chest, 6 neck,
     7..9 armR (phi, abd, bend), 10..12 armL,
     13..16 legR (flex, abd, knee, ankle), 17..20 legL,
     21 pelX (lateral shift), 22 trunkRoll (sideways slump), 23 headYaw, 24 headRoll. */
  const NP = 25;
  const KEY = {
    //        y      z     pitch  spin  wai   che   nec    armR                armL                 legR                      legL                       x     roll   hY    hR
    stand:   [0.828, -0.01, 0.00, 0,    0.00, 0.00, 0.00,  0.05, 0.07, 0.22,   0.05, 0.07, 0.22,    0.00, 0.03, 0.02, 0.00,   0.00, 0.03, 0.02, 0.00,    0.00,  0.00,  0.00, 0.00],
    prone:   [0.18,  0.00, 1.48,  0,    0.04, 0.04, -0.22, 0.15, 0.42, 0.32,  -0.05, 0.36, 0.22,    0.04, 0.14, 0.18, 0.55,   0.00, 0.10, 0.12, 0.58,    0.00,  0.04,  0.15, 0.10],
    fours:   [0.44, -0.18, 1.24,  0,    0.12, 0.14, -0.24, 1.28, 0.18, 0.32,   1.24, 0.18, 0.34,    1.28, 0.15, 1.46, 0.56,   1.26, 0.15, 1.46, 0.56,    0.00,  0.00,  0.00, 0.00],
    crawlR:  [0.42, -0.16, 1.26, -0.10, 0.14, 0.16, -0.18, 1.66, 0.20, 0.30,   0.92, 0.20, 0.48,    0.94, 0.16, 1.24, 0.55,   1.56, 0.16, 1.56, 0.62,   -0.04, -0.07, -0.14, 0.12],
    crawlL:  [0.42, -0.16, 1.26,  0.10, 0.14, 0.16, -0.18, 0.92, 0.20, 0.48,   1.66, 0.20, 0.30,    1.56, 0.16, 1.56, 0.62,   0.94, 0.16, 1.24, 0.55,    0.04,  0.07,  0.14,-0.12],
    sag:     [0.28, -0.18, 1.38,  0.08, 0.14, 0.14, -0.05, 1.06, 0.26, 1.04,   1.14, 0.22, 0.92,    1.08, 0.16, 1.38, 0.56,   1.14, 0.15, 1.42, 0.56,    0.03,  0.10,  0.12, 0.18],
    kneel:   [0.48, -0.18, 0.18,  0,    0.06, 0.06,  0.05, 0.35, 0.18, 0.55,   0.25, 0.16, 0.45,    0.18, 0.12, 1.48, 0.58,   0.14, 0.12, 1.48, 0.58,    0.00,  0.04,  0.00, 0.06],
    lunge:   [0.50, -0.14, 0.32,  0,    0.06, 0.04, -0.08, 0.72, 0.18, 0.85,   0.25, 0.20, 0.50,    1.72, 0.14, 1.48, 0.00,   0.28, 0.12, 1.48, 0.58,    0.04,  0.06, -0.08, 0.08],
    rise:    [0.72, -0.05, 0.34,  0,    0.06, 0.04, -0.08, 0.45, 0.18, 0.65,   0.30, 0.16, 0.50,    0.75, 0.10, 0.80, -0.05, -0.12, 0.10, 0.55, 0.45,    0.02,  0.04,  0.00, 0.05],
    back:    [0.18,  0.00, 1.48,  PI,   0.02, 0.02,  0.22,-0.08, 0.42, 0.32,  -0.14, 0.38, 0.25,    0.12, 0.16, 0.24, 0.30,   0.08, 0.14, 0.18, 0.30,    0.00,  0.00,  0.18, 0.14],
    side:    [0.22,  0.00, 1.48,  PI/2, 0.14, 0.14,  0.16, 0.52, 0.20, 0.85,   0.45, 0.24, 0.75,    0.58, 0.14, 0.82, 0.30,   0.42, 0.14, 0.70, 0.30,    0.00,  0.08,  0.10, 0.16],
    squat:   [0.46,  0.00, 0.44,  0,    0.08, 0.08, -0.16, 0.72, 0.22, 0.45,   0.65, 0.22, 0.50,    1.72, 0.22, 1.88, -0.60,  1.68, 0.22, 1.85, -0.60,   0.00,  0.05,  0.00, 0.05],
    // Sitting on his ass (matching the sketch): right arm propped behind hip onto carpet,
    // left arm draped lazily forward over thigh/knee, one leg splayed forward and one bent wider.
    sit:     [0.21,  0.00,-0.06,  0,    0.14, 0.16,  0.24,-0.52, 0.30, 0.16,   0.82, 0.12, 0.72,    1.54, 0.30, 0.46, 0.55,   1.92, 0.42, 1.45, 0.28,    0.02,  0.07, -0.14, 0.16],
    // Recovery poses for falls; intentional sitting and rising solve contacts instead.
    sitLean: [0.30,  0.05, 0.44,  0.16, 0.14, 0.12, -0.16, 0.88, 0.32, 0.36,   0.78, 0.24, 0.52,    1.58, 0.28, 1.50, 0.15,   1.82, 0.36, 1.70, -0.20,   0.08,  0.14,  0.08, 0.10],
    sitHeave:[0.46,  0.10, 0.48,  0.06, 0.10, 0.08, -0.18, 0.86, 0.26, 0.45,   0.80, 0.24, 0.52,    1.74, 0.24, 1.78, -0.45,  1.62, 0.24, 1.68, -0.40,   0.04,  0.06,  0.00, 0.06],
    brace:   [0.72,  0.04, 0.34,  0,    0.06, 0.06, -0.12, 0.92, 0.42, 0.40,   0.82, 0.38, 0.48,    0.34, 0.12, 0.52, 0.05,   0.22, 0.12, 0.38, 0.08,    0.00,  0.10,  0.00, 0.08],
  };

  const MAXK = 24;
  const NDRIFT = 6;

  function create(recipe, seed, stand) {
    const rest = new Float64Array(N * 3);
    NAMES.forEach((n, i) => { const j = recipe.joints[n]; rest[i * 3] = j[0]; rest[i * 3 + 1] = j[1]; rest[i * 3 + 2] = j[2]; });
    const reach = new Float64Array(N);
    for (let j = 1; j < N; j++) {
      const p = PARENT[j] * 3, q = j * 3;
      reach[j] = Math.hypot(rest[q] - rest[p], rest[q + 1] - rest[p + 1], rest[q + 2] - rest[p + 2]);
    }
    const d = (a, b) => Math.hypot(rest[a * 3] - rest[b * 3], rest[a * 3 + 1] - rest[b * 3 + 1], rest[a * 3 + 2] - rest[b * 3 + 2]);
    const ds = (a, b) => stand ? Math.hypot(stand[a * 3] - stand[b * 3], stand[a * 3 + 1] - stand[b * 3 + 1], stand[a * 3 + 2] - stand[b * 3 + 2]) : d(a, b);

    // Hard distance constraints [a, b, lo, hi]: exact bones & trunk tetrahedra, anatomical ranges.
    // Ranges always admit the walker's standing pose (stand) so standing handover never fights them.
    const C = [];
    const fix = (a, b) => C.push(a, b, d(a, b), d(a, b));
    const range = (a, b, lo, hi) => C.push(a, b, Math.min(d(a, b) * lo, ds(a, b)), Math.max(d(a, b) * hi, ds(a, b)));
    for (let j = 1; j < N; j++) fix(PARENT[j], j);
    for (const set of [[PEL, 13, 17, WAI], [CHE, 5, 9, NEC]]) {
      for (let i = 0; i < set.length; i++) for (let k = i + 1; k < set.length; k++) if (PARENT[set[k]] !== set[i]) fix(set[i], set[k]);
    }
    range(PEL, CHE, 0.92, 1.00);
    range(13, 5, 0.90, 1.04); range(17, 9, 0.90, 1.04); range(13, 9, 0.93, 1.04); range(17, 5, 0.93, 1.04);
    range(CHE, HEA, 0.96, 1.02); range(5, HEA, 0.94, 1.06); range(9, HEA, 0.94, 1.06);
    range(PEL, HEA, 0.89, 1.00);
    for (let s = 0; s < 2; s++) {
      const [sh, el, wr, ha] = ARM[s], [hip, kn, an, ft] = LEG[s];
      range(sh, wr, 0.52, 1.00); range(el, ha, 0.92, 1.04);
      range(hip, an, 0.50, 1.00); range(kn, ft, 0.86, 1.06);
      range(ARM[s][0], kn, 0.52, 1.14);       // thighs stop cleanly against plush belly/chest bulk
      range(LEG[1 - s][0], kn, 0.90, 1.40);   // knees stay apart instead of scissoring under pelvis
      range(ARM[1 - s][0], el, 0.90, 1.40);   // elbows stay out from across the opposite chest
      range(CHE, el, 0.82, 1.68);             // elbows stay outside the ribcage
      range(WAI, el, 0.82, 2.20);             // elbows stay outside the waist/belly
      range(PEL, kn, 0.88, 1.08);
    }

    // Soft internal plush-elasticity springs [a, b, minDist, k]: strictly equal-and-opposite
    // pairwise pushes (conserving total linear & angular momentum) active while limp, so his
    // thick stuffed limbs keep natural 3D volume instead of collapsing flat like cloth.
    const E = [];
    const soft = (a, b, f, k) => E.push(a, b, d(a, b) * f, k);
    for (let s = 0; s < 2; s++) {
      soft(ARM[s][0], ARM[s][2], 0.78, 0.045);  // forearms resist folding tight against upper arm
      soft(LEG[s][0], LEG[s][2], 0.76, 0.045);  // calves resist folding flat against thigh
      soft(ARM[s][0], LEG[s][1], 0.76, 0.035);  // thighs resist jackknifing up into chest
      soft(CHE, ARM[s][2], 0.86, 0.035);        // wrists resist curling into ribs
    }
    soft(14, 18, 1.15, 0.04);                   // knees naturally stay slightly apart
    soft(15, 19, 1.05, 0.03);                   // ankles naturally stay apart
    soft(6, 10, 1.02, 0.03);                    // elbows keep barrel-chest spread

    // Full-volume capsule pairs from different body parts.
    const S = [];
    for (let i = 0; i < SEG.length; i += 5) for (let k = i + 5; k < SEG.length; k += 5) {
      const a = SEG[i], b = SEG[i + 1], ra = SEG[i + 2], pa = SEG[i + 3], sa0 = SEG[i + 4];
      const c = SEG[k], e = SEG[k + 1], rc = SEG[k + 2], pc = SEG[k + 3], tc0 = SEG[k + 4];
      if (pa === pc) continue;
      if ((sa0 === 0 && (a === c || a === e)) || b === c || b === e || (tc0 === 0 && (c === a || c === b))) continue;
      if ((pa === 5 && (a === NEC || c === NEC)) || (pc === 5 && (a === NEC || c === NEC))) continue;
      segClosest(rest, a, b, sa0, c, e, tc0, CL);
      let lo = Math.min(CL[2], ra + rc);
      if (stand) { segClosest(stand, a, b, sa0, c, e, tc0, CL); lo = Math.min(lo, CL[2]); }
      S.push(a, b, sa0, c, e, tc0, lo);
    }

    let rs = ((seed >>> 0) ^ 0x9e3779b9) >>> 0;
    rs = Math.imul(rs ^ (rs >>> 16), 0x85ebca6b) >>> 0;
    rs = Math.imul(rs ^ (rs >>> 13), 0xc2b2ae35) >>> 0;
    rs = (rs ^ (rs >>> 16)) >>> 0;

    const frames = new Float64Array(4 * 9);
    const r = {
      recipe, rest, reach, cons: new Float64Array(C), soft: new Float64Array(E), self: new Float64Array(S),
      rs: rs || 0x6d2b79f5, stand: stand || null,
      P: new Float64Array(N * 3), Q: new Float64Array(N * 3), T: new Float64Array(N * 3),
      M: new Float64Array(MAXK * NP), dur: new Float64Array(MAXK), stepZ: new Float64Array(MAXK),
      stepY: new Float64Array(MAXK), kind: new Uint8Array(MAXK), nk: 0, kt: 0, ki: 0,
      kp: new Float64Array(NP), kp0: new Float64Array(NP), sitKey: new Float64Array(NP),
      kr: new Float64Array(N * 9), m: new Float64Array(27), g: new Float64Array(2),
      frames, contact: new Uint8Array(N),
      // Continuous active-ragdoll procedural drift & per-joint phase lag.
      drift: new Float64Array(NDRIFT), driftG: new Float64Array(NDRIFT), driftT: new Float64Array(NDRIFT),
      jLag: new Float64Array(N),
      seat: {
        mode: '', hand: -1, wall: false, primary: -1, phase: 0, clock: 0, wait: 0,
        speed: 1, side: 1, lead: 0, sx: 0, sz: 0,
        ready: 0,
        from: new Float64Array(N * 3), goal: new Float64Array(N * 3), stand: new Float64Array(N * 3),
        prev: new Float64Array(N * 3),
        contacts: Array.from({ length: 5 }, () => ({ j: -1, x: 0, y: 0, z: 0, sliding: false, held: false })),
      },
      supportFoot: -1, vx: 0, vz: 0,
      state: 'up', t: 0, still: 0, wait: 0, impact: 0, tFall: 0,
      tone: 0, fadeOut: 0.45, tripVx: 0, tripVz: 0, tripDur: 0, tripT: 0, tripTop: 1.5,
      rampIn: 0.75, slipT: 0, slipNext: 2, mir: 1,
      drunk: 0.7, wasted: 0, pace: 1, crawled: 0, faltered: 0, crawling: false, crawlStep: 0,
      x: 0, y: 0, z: 0, gy: 0, ax: 0, az: 0, ayaw: 0, floor: 0, way: '', air: 0, near: 0,
      pose: { names: NAMES, pos: new Float64Array(N * 3), rot: new Float64Array(N * 9) },
    };
    trunkFrame(r, rest, PEL, frames, 0);
    trunkFrame(r, rest, WAI, frames, 9);
    trunkFrame(r, rest, CHE, frames, 18);
    trunkFrame(r, rest, NEC, frames, 27);
    resetDrift(r);
    return r;
  }

  function resetDrift(r) {
    for (let i = 0; i < NDRIFT; i++) {
      r.drift[i] = 0; r.driftG[i] = (rand(r) - 0.5) * 2; r.driftT[i] = 0.6 + 1.8 * rand(r);
    }
    for (let j = 0; j < N; j++) r.jLag[j] = (rand(r) - 0.5) * 0.24;
  }

  function stepDrift(r, dt) {
    for (let i = 0; i < NDRIFT; i++) {
      r.driftT[i] -= dt;
      if (r.driftT[i] <= 0) {
        r.driftG[i] = (rand(r) - 0.5) * 2;
        r.driftT[i] = 0.7 + 2.4 * rand(r);
      }
      r.drift[i] += (r.driftG[i] - r.drift[i]) * Math.min(1, dt * 1.6);
    }
    if (r.slipT > 0) r.slipT = Math.max(0, r.slipT - dt);
    else if (r.state === 'rise' && !r.seat.mode && r.ki < r.nk - 1 && r.t > 1.0) {
      r.slipNext -= dt;
      if (r.slipNext <= 0) {
        r.slipNext = 1.6 + 2.6 * rand(r);
        if (rand(r) < 0.20 + 0.30 * r.drunk) r.slipT = 0.24 + 0.34 * rand(r);
      }
    }
  }

  // An orthonormal frame [right | up | forward] (columns) for trunk part j from points X.
  function trunkFrame(r, X, j, out, o) {
    let rx, ry, rz, ux, uy, uz;
    const v = (a, b, k) => X[b * 3 + k] - X[a * 3 + k];
    if (j === PEL) { rx = v(17, 13, 0); ry = v(17, 13, 1); rz = v(17, 13, 2); ux = v(PEL, WAI, 0); uy = v(PEL, WAI, 1); uz = v(PEL, WAI, 2); }
    else if (j === WAI) {
      rx = v(17, 13, 0) + v(9, 5, 0); ry = v(17, 13, 1) + v(9, 5, 1); rz = v(17, 13, 2) + v(9, 5, 2);
      ux = v(WAI, CHE, 0); uy = v(WAI, CHE, 1); uz = v(WAI, CHE, 2);
    } else if (j === CHE) { rx = v(9, 5, 0); ry = v(9, 5, 1); rz = v(9, 5, 2); ux = v(CHE, NEC, 0); uy = v(CHE, NEC, 1); uz = v(CHE, NEC, 2); }
    else { rx = v(9, 5, 0); ry = v(9, 5, 1); rz = v(9, 5, 2); ux = v(NEC, HEA, 0); uy = v(NEC, HEA, 1); uz = v(NEC, HEA, 2); }
    let l = Math.hypot(ux, uy, uz) || 1; ux /= l; uy /= l; uz /= l;
    const dp = rx * ux + ry * uy + rz * uz;
    rx -= dp * ux; ry -= dp * uy; rz -= dp * uz;
    l = Math.hypot(rx, ry, rz) || 1; rx /= l; ry /= l; rz /= l;
    const fx = ry * uz - rz * uy, fy = rz * ux - rx * uz, fz = rx * uy - ry * ux;
    out[o] = rx; out[o + 1] = ux; out[o + 2] = fx;
    out[o + 3] = ry; out[o + 4] = uy; out[o + 5] = fy;
    out[o + 6] = rz; out[o + 7] = uz; out[o + 8] = fz;
  }

  // Copy a pose key into dst with optional mirroring and per-fall random variation.
  function copyKey(dst, o, name, mir, r, jitter = 1) {
    const src = KEY[name];
    for (let i = 0; i < NP; i++) dst[o + i] = src[i];
    if (mir < 0) {
      for (let k = 0; k < 3; k++) { const t = dst[o + 7 + k]; dst[o + 7 + k] = dst[o + 10 + k]; dst[o + 10 + k] = t; }
      for (let k = 0; k < 4; k++) { const t = dst[o + 13 + k]; dst[o + 13 + k] = dst[o + 17 + k]; dst[o + 17 + k] = t; }
      dst[o + 3] = -dst[o + 3];
      dst[o + 21] = -dst[o + 21];
      dst[o + 22] = -dst[o + 22];
      dst[o + 23] = -dst[o + 23];
      dst[o + 24] = -dst[o + 24];
    }
    if (jitter > 0 && name !== 'stand') {
      const sp = 0.22 * jitter;
      for (let i = 4; i < 21; i++) dst[o + i] *= 1 + (rand(r) - 0.5) * 2 * sp;
      // Extra independent left/right asymmetry so limbs never mirror mechanically.
      dst[o + 7] += (rand(r) - 0.5) * 0.26 * jitter;
      dst[o + 10] += (rand(r) - 0.5) * 0.26 * jitter;
      dst[o + 8] = Math.max(0.06, dst[o + 8] + (rand(r) - 0.5) * 0.16 * jitter);
      dst[o + 11] = Math.max(0.06, dst[o + 11] + (rand(r) - 0.5) * 0.16 * jitter);
      dst[o + 14] = Math.max(0.06, dst[o + 14] + (rand(r) - 0.5) * 0.12 * jitter);
      dst[o + 18] = Math.max(0.06, dst[o + 18] + (rand(r) - 0.5) * 0.12 * jitter);
      dst[o + 21] += (rand(r) - 0.5) * 0.08 * jitter;
      dst[o + 22] += (rand(r) - 0.5) * 0.16 * jitter;
      dst[o + 23] += (rand(r) - 0.5) * 0.34 * jitter;
      dst[o + 24] += (rand(r) - 0.5) * 0.26 * jitter;
    }
  }

  // Generate a procedurally randomized seated posture on his ass (matching the sketch's
  // slumped back, propped back hand, draped front arm and splayed/bent legs, with organic variants).
  function makeSitPose(r, dst, o, mir) {
    copyKey(dst, o, 'sit', mir, r, 0);
    const style = rand(r); // 0..0.70 propped back hand (sketch), 0.70..0.88 relaxed forward drape, 0.88..1 two hands back
    const prop = mir > 0 ? 7 : 10, front = mir > 0 ? 10 : 7;
    const straight = mir > 0 ? 13 : 17, bent = mir > 0 ? 17 : 13;
    dst[o + 0] = rrange(r, 0.19, 0.23);
    dst[o + 1] = rrange(r, -0.02, 0.02);
    dst[o + 2] = style < 0.70 ? rrange(r, -0.14, 0.04) : style < 0.88 ? rrange(r, 0.02, 0.14) : rrange(r, -0.20, -0.06);
    dst[o + 3] = rrange(r, -0.08, 0.08);
    dst[o + 4] = rrange(r, 0.06, 0.18);
    dst[o + 5] = rrange(r, 0.08, 0.20);
    dst[o + 6] = rrange(r, 0.06, 0.30);
    // Arms: propped hand back onto carpet + front arm draped over thigh/knee/floor (or variant).
    if (style < 0.70) {
      dst[o + prop] = rrange(r, -0.58, -0.34); dst[o + prop + 1] = rrange(r, 0.20, 0.34); dst[o + prop + 2] = rrange(r, 0.08, 0.22);
      dst[o + front] = rrange(r, 0.68, 0.98); dst[o + front + 1] = rrange(r, 0.06, 0.16); dst[o + front + 2] = rrange(r, 0.52, 0.92);
    } else if (style < 0.88) {
      dst[o + prop] = rrange(r, 0.42, 0.78); dst[o + prop + 1] = rrange(r, 0.10, 0.24); dst[o + prop + 2] = rrange(r, 0.42, 0.82);
      dst[o + front] = rrange(r, 0.58, 0.94); dst[o + front + 1] = rrange(r, 0.08, 0.22); dst[o + front + 2] = rrange(r, 0.48, 0.90);
    } else {
      dst[o + prop] = rrange(r, -0.58, -0.34); dst[o + prop + 1] = rrange(r, 0.20, 0.34); dst[o + prop + 2] = rrange(r, 0.08, 0.22);
      dst[o + front] = rrange(r, -0.56, -0.32); dst[o + front + 1] = rrange(r, 0.20, 0.34); dst[o + front + 2] = rrange(r, 0.08, 0.22);
    }
    // Legs: one splayed forward with a relaxed knee, the other bent wider with knee raised.
    dst[o + straight] = rrange(r, 1.48, 1.66); dst[o + straight + 1] = rrange(r, 0.24, 0.40);
    dst[o + straight + 2] = rrange(r, 0.34, 0.62); dst[o + straight + 3] = rrange(r, 0.45, 0.75);
    dst[o + bent] = rrange(r, 1.85, 2.12); dst[o + bent + 1] = rrange(r, 0.32, 0.52);
    dst[o + bent + 2] = rrange(r, 1.35, 1.72); dst[o + bent + 3] = rrange(r, 0.15, 0.45);
    dst[o + 21] = mir * rrange(r, -0.02, 0.05);
    dst[o + 22] = mir * rrange(r, -0.06, 0.12);
    dst[o + 23] = rrange(r, -0.42, 0.42);
    dst[o + 24] = rrange(r, -0.26, 0.26);
  }

  // Takes over a walker: its joints in the world, moving as its body was. Tripped, he does not
  // abruptly cut to zero stiffness; muscle tone fades out over 0.35-0.75 s while his balance
  // tips over his feet and arms reach out weakly to break the fall.
  function takeWalker(r, w, floorY) {
    const P = w.pose.pos, c = Math.cos(w.yaw), s = Math.sin(w.yaw);
    for (let j = 0; j < N; j++) {
      const lx = P[j * 3], ly = P[j * 3 + 1], lz = P[j * 3 + 2];
      const x = w.x + lx * c + lz * s, z = w.z - lx * s + lz * c, y = floorY + ly;
      r.P[j * 3] = x; r.P[j * 3 + 1] = y; r.P[j * 3 + 2] = z;
      const o = j * 3, v = w.jointV;
      r.Q[o] = x - (v ? v[o] : w.vx) * H;
      r.Q[o + 1] = y - (v ? v[o + 1] : 0) * H;
      r.Q[o + 2] = z - (v ? v[o + 2] : w.vz) * H;
    }
  }

  function start(r, w, floorY, trip = 0) {
    takeWalker(r, w, floorY);
    const P = w.pose.pos, s = Math.sin(w.yaw), c = Math.cos(w.yaw);
    r.seat.mode = ''; r.supportFoot = -1;
    r.ax = w.x; r.az = w.z; r.ayaw = w.yaw; r.floor = floorY;
    r.mir = rand(r) < 0.5 ? 1 : -1;
    resetDrift(r);
    if (trip > 0) {
      let dx = w.vx, dz = w.vz;
      const sp = Math.hypot(dx, dz);
      if (sp < 0.2) { dx = s; dz = c; } else { dx /= sp; dz /= sp; }
      const u = rand(r), a = (u < 0.52 ? 0 : u < 0.84 ? (rand(r) < 0.5 ? 0.5 : -0.5) * PI : PI) + (rand(r) - 0.5) * 0.85;
      const ca = Math.cos(a), sa = Math.sin(a), v = trip * (1.05 + 0.95 * rand(r));
      r.tripVx = (dx * ca + dz * sa) * v; r.tripVz = (dz * ca - dx * sa) * v;
      r.tripDur = 0.16 + 0.14 * rand(r); r.tripT = 0; r.tripTop = Math.max(1.2, P[HEA * 3 + 1]);
      r.fadeOut = 0.34 + 0.36 * rand(r);
      r.tone = 0.55 + 0.25 * rand(r);
      copyKey(r.kp, 0, 'brace', r.mir, r, 1.0);
    } else {
      r.tripVx = 0; r.tripVz = 0; r.tripDur = 0; r.tripT = 0; r.tripTop = 1.5;
      r.fadeOut = 0.18 + 0.22 * rand(r);
      r.tone = 0.20 + 0.18 * rand(r);
      copyKey(r.kp, 0, 'brace', r.mir, r, 1.0);
      r.kp[2] += (rand(r) - 0.5) * 1.1;
      r.kp[3] = (rand(r) - 0.5) * 2.4;
      r.kp[22] = (rand(r) - 0.5) * 0.9;
    }
    r.state = 'fall'; r.t = 0; r.still = 0; r.tFall = 0; r.impact = 0; r.gy = floorY; r.air = 0;
    r.crawling = false; r.crawlStep = 0; r.crawled = 0; r.faltered = 0;
    r.drunk = clamp(((w && w.T != null ? w.T : 0.85) - 0.5) / 0.5, 0, 1);
    r.wasted = rand(r) < 0.28 + 0.35 * r.drunk ? 1 : 0;
    r.wait = r.wasted ? 2.2 + 2.4 * rand(r) : 0.8 + 1.2 * rand(r);
    r.pace = r.wasted ? 1.42 + 0.55 * rand(r) : 0.92 + 0.35 * rand(r);
    r.rampIn = r.wasted ? 0.85 + 0.45 * rand(r) : 0.55 + 0.35 * rand(r);
    r.slipT = 0; r.slipNext = 1.4 + 2.0 * rand(r);
    r.contact.fill(0);
    output(r);
  }

  function sit(r, w, floorY, world, instant = false) {
    takeWalker(r, w, floorY);
    r.ax = w.x; r.az = w.z; r.ayaw = w.yaw; r.floor = floorY; r.gy = floorY;
    r.drunk = clamp(((w.T ?? 0.85) - 0.5) / 0.5, 0, 1);
    r.crawling = false; r.crawlStep = 0; r.crawled = 0; r.faltered = 0; r.way = 'sit';
    r.air = 0; r.still = 0; r.tFall = 0; r.impact = 0; r.tone = 0; r.tripDur = 0;
    r.wait = rrange(r, 1.2, 2.6);
    r.contact.fill(0);
    prepareSeat(r, instant ? 'rest' : 'lower');
    const a = r.seat, P = r.P, c = Math.cos(r.ayaw), s = Math.sin(r.ayaw);
    // Don't use sitting muscles to stop a running body or save a step off a ledge.
    if (!instant && Math.hypot(w.vx, w.vz) > 0.75) { loseSeat(r); output(r); return; }
    for (let side = 0; side < 2; side++) {
      const j = LEG[side][3], o = j * 3;
      const y = carpet(r, world, j, P[o], P[o + 2]);
      if (!instant && (!w.feet || w.feet[side].down) && Math.abs(P[o + 1] - y) < 0.055) {
        setSupport(a.contacts[side], j, P[o], y, P[o + 2], true);
      }
    }
    const hipSide = a.contacts[0].held !== a.contacts[1].held ? (a.contacts[0].held ? 1 : -1) : rand(r) < 0.5 ? 1 : -1;
    a.side = hipSide;
    a.sx = P[0] + (instant ? 0 : 0.13 * w.vx - s * 0.10 + c * hipSide * 0.055);
    a.sz = P[2] + (instant ? 0 : 0.13 * w.vz - c * 0.10 - s * hipSide * 0.055);
    const q = world.push(a.sx, r.floor + 0.22, a.sz, 0.235);
    a.sx = q[0]; a.sz = q[1];
    if (!Number.isFinite(carpet(r, world, PEL, a.sx, a.sz))) { loseSeat(r); output(r); return; }
    if (!instant) wallSupport(r, world);
    makeSitPose(r, r.sitKey, 0, hipSide);
    r.sitKey[0] = 0.157;
    r.sitKey[1] = (a.sx - r.ax) * s + (a.sz - r.az) * c;
    r.sitKey[21] = (a.sx - r.ax) * c - (a.sz - r.az) * s;
    r.sitKey[2] = a.wall ? rrange(r, 0.01, 0.18) : rrange(r, 0.23, 0.39);
    r.sitKey[22] = -hipSide * rrange(r, 0.17, 0.28);
    fk(r, r.sitKey, false, false);
    a.goal.set(r.T);
    if (!a.wall) findHand(r, world, a.goal);
    for (let side = 0; side < 2; side++) {
      const j = LEG[side][3], path = a.contacts[3 + side];
      const dx = c * SGN[side], dz = -s * SGN[side];
      const lead = SGN[side] === hipSide ? 0.48 : 0.60;
      for (let i = 0; i < 7; i++) {
        const width = 0.21 + 0.035 * (i % 3), forward = lead - 0.065 * Math.floor(i / 3);
        const x = a.sx + dx * width + s * forward, z = a.sz + dz * width + c * forward;
        const y = carpet(r, world, j, x, z);
        if (Number.isFinite(y)) { setSupport(path, j, x, y, z); break; }
      }
    }
    r.state = instant ? 'sit' : 'sitDown'; r.t = 0;
    if (instant) {
      // Offscreen spawn is the only direct placement; live transitions always keep P and Q.
      r.P.set(a.goal); r.Q.set(a.goal);
      for (let i = 0; i < 150 && a.mode; i++) {
        seatTargets(r, H, world);
        sub(r, world);
      }
      a.goal.set(r.P);
    }
    output(r);
  }

  function standFromSit(r, world) {
    if (r.state !== 'sit' && r.state !== 'sitDown') return;
    const P = r.P, a = r.seat;
    world.ground(P[0], P[1] + 0.3, P[2], r.g);
    if (Number.isFinite(r.g[0])) r.floor = r.g[0];
    // A sliding wall grip is released, not moved across the carpet to be reused as a plant.
    prepareSeat(r, 'rise');
    r.state = 'rise'; r.t = 0; r.way = 'sit'; r.air = 0;
    r.crawling = false; r.crawled = 0; r.faltered = 0;
    if (!chooseFeet(r, world)) { loseSeat(r); return; }
    // Leave the far sole where it already bears weight while gathering the first foot.
    const rear = LEG[1 - a.primary][3], o = rear * 3;
    const y = carpet(r, world, rear, P[o], P[o + 2]);
    if (Math.abs(y - P[o + 1]) < 0.04) setSupport(a.contacts[3], rear, P[o], y, P[o + 2], true);
    if (P[1] - r.floor < 0.42) findHand(r, world, P);
    a.side = a.hand >= 0 ? SGN[a.hand] : SGN[a.primary];
    a.lead = a.hand >= 0 && a.hand !== a.primary && rand(r) < 0.65 ? 1 : 0;
  }

  /* ---------- contact-driven seated actions ---------- */
  function prepareSeat(r, mode) {
    const a = r.seat;
    a.mode = mode; a.from.set(r.P);
    a.hand = -1; a.primary = -1; a.wall = false;
    a.phase = 0; a.clock = 0; a.ready = 0;
    a.wait = mode === 'rest' ? 0 : rrange(r, 0.12, 0.34);
    a.speed = rrange(r, 0.88, 1.14);
    for (const c of a.contacts) { c.j = -1; c.held = false; }
    r.supportFoot = -1;
  }

  function loseSeat(r) {
    r.seat.mode = ''; r.supportFoot = -1;
    r.state = 'fall'; r.t = 0; r.still = 0; r.tFall = 0; r.air = 0;
    r.tone = 0; r.fadeOut = 0.2; r.tripDur = 0;
    r.ax = r.P[0]; r.az = r.P[2];
    r.wasted = 0; r.pace = 1.05; r.rampIn = 0.65; r.slipT = 0; r.slipNext = 2;
  }

  function setSupport(c, j, x, y, z, held = false, sliding = false) {
    c.j = j; c.x = x; c.y = y; c.z = z; c.held = held; c.sliding = sliding;
  }

  function freeAt(world, x, y, z, rad, tolerance = 0.004) {
    const q = world.push(x, y, z, rad);
    return Math.hypot(q[0] - x, q[1] - z) <= tolerance;
  }

  function carpet(r, world, j, x, z) {
    const rad = RAD[j], g = r.g;
    world.ground(x, r.floor + 0.18, z, g);
    if (Math.abs(g[0] - r.floor) > 0.085 || g[1] - g[0] < 2 * rad) return NaN;
    const y = g[0] + rad;
    return freeAt(world, x, y, z, rad + 0.012) ? y : NaN;
  }

  function wallSupport(r, world) {
    const a = r.seat, P = r.P;
    let best = Infinity;
    // Growing a probe centered on the actual shoulder yields the nearby face normal.
    const probe = world.wall ? { push: world.wall } : world;
    for (let side = 0; side < 2; side++) {
      const [sh, , , j] = ARM[side], o = sh * 3;
      const px = P[o], pz = P[o + 2], y = r.floor + 0.99;
      const q = probe.push(px, y, pz, 0.41);
      const dx = q[0] - px, dz = q[1] - pz, d = Math.hypot(dx, dz);
      if (d < 0.03) continue;
      const reach = 0.41 - d - RAD[j];
      if (reach < -0.03 || reach > 0.31) continue;
      const x = px - dx * reach / d, z = pz - dz * reach / d;
      if (!freeAt(world, x, y, z, RAD[j]) || freeAt(probe, x, y, z, RAD[j] + 0.03)) continue;
      if (!freeAt(world, x, r.floor + 0.48, z, RAD[j]) ||
          freeAt(probe, x, r.floor + 0.48, z, RAD[j] + 0.03)) continue;
      const score = reach + rrange(r, 0, 0.08);
      if (score >= best) continue;
      best = score;
      a.hand = side; a.wall = true;
      setSupport(a.contacts[2], j, x, y, z, false, true);
    }
  }

  // Two-bone goal on the anatomical side of the hinge; wrist follows the forearm and
  // the ankle uses the standing sole vector. The physical hard constraints still win.
  function bendTo(r, T, side, hand, x, y, z) {
    const [a, b, c, d] = (hand ? ARM : LEG)[side];
    const o = a * 3, bo = b * 3, co = c * 3, eo = d * 3;
    const cs = Math.cos(r.ayaw), sn = Math.sin(r.ayaw), rest = r.stand || r.rest;
    let fx = 0, fy = 0, fz = 0;
    if (!hand) {
      const lx = rest[co] - rest[eo], lz = rest[co + 2] - rest[eo + 2];
      fx = lx * cs + lz * sn; fy = rest[co + 1] - rest[eo + 1]; fz = -lx * sn + lz * cs;
      x += fx; y += fy; z += fz;
    }
    let ux = x - T[o], uy = y - T[o + 1], uz = z - T[o + 2];
    const len = Math.hypot(ux, uy, uz) || 1e-6;
    ux /= len; uy /= len; uz /= len;
    const l1 = r.reach[b], l2 = r.reach[c] + (hand ? r.reach[d] : 0);
    const dist = clamp(len, (l1 + l2) * 0.52, l1 + l2 - 0.002);
    const along = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
    const bend = Math.sqrt(Math.max(0, l1 * l1 - along * along));
    const sidew = (hand ? 0.85 : 0.20) * SGN[side], fw = hand ? -0.6 : 1;
    let px = cs * sidew + sn * fw, py = hand ? -0.15 : 0.57, pz = -sn * sidew + cs * fw;
    const dot = px * ux + py * uy + pz * uz;
    px -= dot * ux; py -= dot * uy; pz -= dot * uz;
    const pl = Math.hypot(px, py, pz) || 1;
    T[bo] = T[o] + ux * along + px * bend / pl;
    T[bo + 1] = T[o + 1] + uy * along + py * bend / pl;
    T[bo + 2] = T[o + 2] + uz * along + pz * bend / pl;
    x = T[o] + ux * dist; y = T[o + 1] + uy * dist; z = T[o + 2] + uz * dist;
    const f = hand ? r.reach[c] / l2 : 1;
    T[co] = lerp(T[bo], x, f); T[co + 1] = lerp(T[bo + 1], y, f); T[co + 2] = lerp(T[bo + 2], z, f);
    T[eo] = x - fx; T[eo + 1] = y - fy; T[eo + 2] = z - fz;
    return len <= l1 + l2 - 0.006 && len >= (l1 + l2) * 0.51;
  }

  function findHand(r, world, X) {
    const a = r.seat, c = Math.cos(r.ayaw), s = Math.sin(r.ayaw), rise = a.mode === 'rise';
    let best = Infinity;
    // Seeded preference only comes after floor, reach and forearm clearance pass.
    for (let side = 0; side < 2; side++) {
      const [sh, el, wr, j] = ARM[side], o = j * 3, h = sh * 3;
      const reach = r.reach[el] + r.reach[wr] + r.reach[j];
      const py = Math.min(X[h + 1], r.floor + 0.593);
      for (let i = 0; i < 10; i++) {
        const sideGap = i < 9 ? 0.085 + 0.075 * (i % 3) : 0;
        const fore = i < 9 ? (Math.floor(i / 3) - 1) * 0.12 + (rise ? 0.15 : -0.095) : 0;
        const x = i === 9 ? X[o] : X[h] + c * SGN[side] * sideGap + s * fore;
        const z = i === 9 ? X[o + 2] : X[h + 2] - s * SGN[side] * sideGap + c * fore;
        const y = carpet(r, world, j, x, z);
        const d = Math.hypot(x - X[h], y - py, z - X[h + 2]);
        if (!Number.isFinite(y) || d > reach - 0.022 || (i === 9 && Math.abs(X[o + 1] - y) > 0.06)) continue;
        if (!freeAt(world, (x + X[h]) / 2, (y + py) / 2, (z + X[h + 2]) / 2, 0.086)) continue;
        const travel = Math.hypot(X[o] - x, X[o + 1] - y, X[o + 2] - z);
        const bias = rise ? Math.hypot(x - r.P[0], z - r.P[2]) * 0.24 : 0;
        const score = travel * 0.38 + bias + rrange(r, 0, 0.20) - (i === 9 ? 0.055 : 0);
        if (score >= best) continue;
        best = score; a.hand = side;
        setSupport(a.contacts[2], j, x, y, z, rise && travel < 0.018);
      }
    }
  }

  function chooseFeet(r, world) {
    const a = r.seat, P = r.P, S = r.stand || r.rest, Q = r.Q, ch = CHE * 3;
    // Short look-ahead of trunk mass biases the transfer toward his actual momentum.
    const bx = lerp(P[0], P[ch], 0.37) + clamp((P[0] - Q[0]) * 14, -0.12, 0.12);
    const bz = lerp(P[2], P[ch + 2], 0.37) + clamp((P[2] - Q[2]) * 14, -0.12, 0.12);
    let best = Infinity;
    const yaw0 = r.ayaw;
    for (let turn = -1; turn <= 1; turn++) {
      const yaw = yaw0 + turn * 0.24, c = Math.cos(yaw), s = Math.sin(yaw);
      for (let i = 0; i < 20; i++) {
        const side = i % 2, ft = LEG[side][3], o = ft * 3;
        const lat = (Math.floor(i / 2) % 3 - 1) * 0.145;
        const forward = 0.12 + Math.floor(i / 6) * 0.085;
        const x = i >= 18 ? P[o] - S[o] * c - S[o + 2] * s : bx + c * lat + s * forward;
        const z = i >= 18 ? P[o + 2] + S[o] * s - S[o + 2] * c : bz - s * lat + c * forward;
        if (Math.hypot(x - P[0], z - P[2]) > 0.57) continue;
        let clear = true, travel = 0;
        for (let j = 0; j < N && clear; j++) {
          const k = j * 3, xx = x + S[k] * c + S[k + 2] * s, zz = z - S[k] * s + S[k + 2] * c;
          const y = r.floor + S[k + 1];
          clear = freeAt(world, xx, y, zz, RAD[j] + (j <= CHE ? 0.048 : 0.012));
          if (j === LEG[0][3] || j === LEG[1][3]) {
            const fY = carpet(r, world, j, xx, zz);
            clear &&= Math.abs(fY - y) < 0.034;
            const hip = LEG[j === LEG[0][3] ? 0 : 1][0] * 3;
            if (j === ft && P[1] - r.floor < 0.42) {
              const d = Math.hypot(P[hip] - xx, P[hip + 2] - zz);
              clear &&= d >= 0.30;
            }
            clear &&= Math.hypot(P[hip] - xx, P[hip + 2] - zz) < 0.57;
            clear &&= freeAt(world, (P[k] + xx) / 2, Math.max(P[k + 1], y) + 0.095, (P[k + 2] + zz) / 2, RAD[j]);
            travel += Math.hypot(xx - P[k], y - P[k + 1], zz - P[k + 2]) * (j === ft ? 1 : 0.35);
          }
        }
        if (!clear) continue;
        const score = travel * 1.8 + Math.hypot(x - bx, z - bz) * 0.30 + Math.abs(turn) * 0.08 + rrange(r, 0, 0.20);
        if (score >= best) continue;
        best = score; a.primary = side; r.ax = x; r.az = z; r.ayaw = yaw;
      }
    }
    if (a.primary < 0) return false;
    r.supportFoot = a.primary;
    const c = Math.cos(r.ayaw), s = Math.sin(r.ayaw);
    for (let j = 0; j < N; j++) {
      const o = j * 3;
      a.stand[o] = r.ax + S[o] * c + S[o + 2] * s;
      a.stand[o + 1] = r.floor + S[o + 1];
      a.stand[o + 2] = r.az - S[o] * s + S[o + 2] * c;
    }
    for (let side = 0; side < 2; side++) {
      const j = LEG[side][3], o = j * 3, X = a.stand;
      const y = carpet(r, world, j, X[o], X[o + 2]);
      const held = Math.hypot(X[o] - P[o], y - P[o + 1], X[o + 2] - P[o + 2]) < 0.024;
      setSupport(a.contacts[side], j, X[o], y, X[o + 2], held);
    }
    return true;
  }

  function useSupport(r, world, c, side, hand, seek, height = 0) {
    if (c.j < 0) return;
    const a = r.seat, P = r.P, T = r.T, o = c.j * 3, rad = RAD[c.j];
    if (c.sliding) {
      c.y = clamp(T[ARM[side][0] * 3 + 1] - 0.29, r.floor + 0.30, r.floor + 0.99);
      const q = world.wall ? world.wall(c.x, c.y, c.z, rad + 0.033) : world.push(c.x, c.y, c.z, rad + 0.033);
      if (Math.hypot(q[0] - c.x, q[1] - c.z) < 0.004 || !freeAt(world, c.x, c.y, c.z, rad)) {
        c.j = -1; c.held = false; a.wall = false; return;
      }
    } else if (!Number.isFinite(carpet(r, world, c.j, c.x, c.z)) ||
               Math.abs(r.g[0] + rad - c.y) > 0.03) {
      if (a.mode === 'rise' || c.held && a.mode === 'lower') { loseSeat(r); return; }
      c.j = -1; c.held = false; return;
    }
    if (seek <= 0 && !c.held) return;
    const t = c.held ? 1 : seek;
    const x = lerp(T[o], c.x, t), y = lerp(T[o + 1], c.y, t) + height, z = lerp(T[o + 2], c.z, t);
    const reachable = bendTo(r, T, side, hand, x, y, z);
    const gap = Math.hypot(P[o] - c.x, P[o + 2] - c.z);
    const vertical = Math.abs(P[o + 1] - c.y);
    // A requested landing is only a guess. When a swinging sole actually settles on
    // nearby clear carpet, load that spot instead of dragging it to the planned mark.
    if (!hand && a.mode === 'rise' && !c.held && seek > 0.98 && height < 0.01 && gap < 0.24) {
      const y0 = carpet(r, world, c.j, P[o], P[o + 2]);
      if (Math.abs(P[o + 1] - y0) < 0.022) {
        c.x = P[o]; c.y = y0; c.z = P[o + 2]; c.held = true;
      }
    }
    if (!c.held && reachable && t > 0.86 && height < 0.015 && gap < 0.037 &&
        vertical < (c.sliding ? 0.13 : 0.05)) c.held = true;
  }

  function seatTargets(r, dt, world) {
    const a = r.seat, P = r.P, T = r.T, c = Math.cos(r.ayaw), s = Math.sin(r.ayaw);
    a.clock += dt * a.speed;
    const t = Math.max(0, a.clock - a.wait);
    if (a.mode === 'lower' || a.mode === 'rest') {
      const rest = a.mode === 'rest', u = rest ? 1 : smooth(t / 1.60);
      const rock = Math.sin(PI * u) * (a.wall ? 0.047 : 0.105);
      for (let k = 0; k < N * 3; k += 3) {
        const lean = k < 39 ? rock : 0;
        T[k] = lerp(a.from[k], a.goal[k], u) + s * lean;
        T[k + 1] = lerp(a.from[k + 1], a.goal[k + 1], u);
        T[k + 2] = lerp(a.from[k + 2], a.goal[k + 2], u) + c * lean;
        if (rest && k >= NEC * 3 && k <= HEA * 3) {
          const sway = 0.016 * Math.sin(a.clock * 0.83) * (k === HEA * 3 ? 1 : 0.4);
          T[k] += c * sway; T[k + 2] -= s * sway;
        }
      }
      // Rest where the solver put him. Re-solving a bent knee from a stationary
      // ankle every tick can flip its bend plane as the hips settle on the carpet.
      if (rest) return;
      // Move the feet out one at a time: retaining a stance-width pair under the hips
      // all the way down would force impossible flexion.
      for (let side = 0; side < 2 && a.mode; side++) {
        const anchor = a.contacts[side], next = a.contacts[side + 3];
        const leave = SGN[side] === a.side ? 0.39 : 0.57;
        if (u > leave) { anchor.j = -1; anchor.held = false; }
        const seek = smooth((u - leave) / 0.29);
        useSupport(r, world, anchor, side, false, 1);
        if (a.mode) useSupport(r, world, next, side, false, seek, next.held ? 0 : 0.09 * Math.sin(PI * seek));
      }
      if (a.mode && a.hand >= 0) {
        const sh = ARM[a.hand][0] * 3, contact = a.contacts[2];
        if (!a.wall && contact.j >= 0) {
          const dip = smooth((u - 0.55) / 0.38) * clamp(T[sh + 1] - r.floor - 0.595, 0, 0.10);
          for (let j = 1; j <= 12; j++) T[j * 3 + 1] -= dip * (j === WAI ? 0.4 : 1);
        }
        useSupport(r, world, contact, a.hand, true, a.wall ? smooth(t / 0.35) : smooth((u - 0.55) / 0.38));
      }
      if (!rest && a.mode && t > 1.75 && P[1] - r.floor < 0.285) {
        a.goal.set(P);
        a.mode = 'rest'; r.state = 'sit'; r.t = 0;
      } else if (!rest && t > 2.6) loseSeat(r);
      return;
    }

    const p = a.contacts[a.primary], other = a.contacts[1 - a.primary], hand = a.contacts[2];
    // Stages advance on acquisition. Tuck the foot while the hips stay down, rock the
    // chest over the ball and only then extend onto the feet.
    const gathering = a.phase === 0, loading = a.phase === 1;
    const u = smooth(t / (gathering ? 0.76 : loading ? 0.74 : 1.08));
    const stand = a.stand, from = a.from;
    const h = r.floor + (gathering ? Math.max(from[1] - r.floor, 0.31) : Math.max(0.49, from[1] - r.floor));
    const cx = loading ? (p.x + other.x) / 2 : stand[0];
    const cz = loading ? (p.z + other.z) / 2 : stand[2];
    const dx = cx - from[0], dz = cz - from[2];
    const shift = gathering ? 0.04 : 0.84, bias = loading ? 0.035 * a.side : 0;
    const lean = gathering ? 0.115 : 0.13;
    for (let j = 0; j < N; j++) {
      const o = j * 3, trunk = j <= 12;
      const upper = j === PEL ? 0 : j === WAI ? 0.56 : 1;
      const dxJ = trunk ? stand[o] - stand[0] : from[o] - from[0];
      const dzJ = trunk ? stand[o + 2] - stand[2] : from[o + 2] - from[2];
      const dyJ = trunk ? (stand[o + 1] - stand[1]) * (gathering ? 0.74 : 0.84) : from[o + 1] - from[1];
      const x = a.phase === 2 ? stand[o] : from[0] + dx * shift + dxJ + c * bias + (trunk ? s * lean * upper : 0);
      const y = a.phase === 2 ? stand[o + 1] : h + dyJ;
      const z = a.phase === 2 ? stand[o + 2] : from[2] + dz * shift + dzJ - s * bias + (trunk ? c * lean * upper : 0);
      T[o] = lerp(from[o], x, u); T[o + 1] = lerp(from[o + 1], y, u); T[o + 2] = lerp(from[o + 2], z, u);
    }
    // Mitt-first and foot-first paths make different transfers, not just different tempos.
    const pSeek = gathering ? smooth((t - (a.lead ? 0.24 : 0.02)) / 0.63) : 1;
    const oSeek = gathering ? 0 : loading ? smooth((t - 0.05) / 0.63) : 1;
    useSupport(r, world, p, a.primary, false, pSeek, p.held ? 0 : 0.085 * Math.sin(PI * pSeek));
    if (!a.mode) return;
    useSupport(r, world, other, 1 - a.primary, false, oSeek, other.held ? 0 : 0.085 * Math.sin(PI * oSeek));
    if (!a.mode) return;
    if (!gathering) a.contacts[3].held = false;
    else if (a.contacts[3].held) {
      const rear = a.contacts[3], i = rear.j * 3;
      if (!Number.isFinite(carpet(r, world, rear.j, rear.x, rear.z))) { loseSeat(r); return; }
      T[i] = rear.x; T[i + 1] = rear.y; T[i + 2] = rear.z;
    }
    // The already planted feet agree with the final standing goal; let canonical knee
    // poles take over near extension, where the bend plane is poorly conditioned.
    if (a.phase === 2 && u > 0.75) {
      const b = smooth((u - 0.75) / 0.25);
      for (const leg of LEG) for (let j = 1; j < 4; j++) {
        const o = leg[j] * 3;
        for (let k = o; k < o + 3; k++) T[k] = lerp(T[k], stand[k], b);
      }
    }
    if (a.hand >= 0 && hand.j >= 0) {
      if (!gathering && (!loading || t > 0.36)) { hand.j = -1; hand.held = false; }
      else {
        const hs = smooth((t - (gathering && !a.lead ? 0.20 : 0)) / 0.48);
        const sh = ARM[a.hand][0] * 3;
        const dip = hs * clamp(T[sh + 1] - r.floor - 0.60, 0, 0.11);
        for (let j = NEC; j <= HEA; j++) T[j * 3 + 1] -= dip * 0.6;
        useSupport(r, world, hand, a.hand, true, hs);
      }
    }
  }

  function seatProgress(r) {
    const a = r.seat;
    if (a.mode !== 'rise') return;
    const t = a.clock - a.wait, P = r.P, Q = r.Q;
    const p = a.contacts[a.primary], other = a.contacts[1 - a.primary], ch = CHE * 3;
    const x = lerp(P[0], P[ch], 0.44) + (P[0] - Q[0]) * 11;
    const z = lerp(P[2], P[ch + 2], 0.44) + (P[2] - Q[2]) * 11;
    const balanced = p.held && other.held && Math.hypot(x - (p.x + other.x) / 2, z - (p.z + other.z) / 2) < 0.19;
    const hand = a.contacts[2];
    if ((a.phase === 0 && p.held && t > (hand.j >= 0 && !hand.held ? 1.08 : 0.78)) ||
        (a.phase === 1 && balanced && t > 0.76 && P[1] - r.floor > 0.34)) {
      if (a.phase === 1) {
        // Centre the finish over the feet he actually found. Keep both soles fixed;
        // the walking controller inherits their real spacing and heading.
        const S = a.stand, p0 = p.j * 3, p1 = other.j * 3;
        const dx = (p.x + other.x - S[p0] - S[p1]) / 2;
        const dz = (p.z + other.z - S[p0 + 2] - S[p1 + 2]) / 2;
        for (let i = 0; i < S.length; i += 3) { S[i] += dx; S[i + 2] += dz; }
        r.ax += dx; r.az += dz;
        for (let side = 0; side < 2; side++) {
          const foot = a.contacts[side];
          bendTo(r, S, side, false, foot.x, foot.y, foot.z);
        }
      }
      a.phase++; a.clock = 0; a.wait = 0; a.from.set(P);
      return;
    }
    if (a.phase === 2 && t > 0.94 && balanced) {
      // A tucked arm against a wall need not match the nominal stand. The walker
      // inherits that arm; the handoff depends on loaded feet and an upright trunk.
      const upright = P[1] > a.stand[1] - 0.045 && P[ch + 1] > a.stand[ch + 1] - 0.045;
      const speed = Math.hypot(P[0] - Q[0], P[1] - Q[1], P[2] - Q[2]) / H;
      a.ready = upright && speed < 0.22 ? a.ready + H : 0;
      if (a.ready > 0.10) { r.state = 'up'; a.mode = ''; return; }
    }
    // No support, no snap to a standing walker. Preserve both Verlet frames.
    if (t > (a.phase === 2 ? 2.9 : 1.85)) loseSeat(r);
  }

  function holdSupports(r) {
    const P = r.P, Q = r.Q;
    for (const c of r.seat.contacts) {
      if (!c.held) continue;
      const o = c.j * 3;
      const dx = c.x - P[o], dz = c.z - P[o + 2], dy = c.y - P[o + 1];
      // Static friction only while at the contact. Break away instead of stretching a
      // chain to the anchor; a wall grip resists sideways slip but can move down the face.
      if (Math.hypot(dx, dz) > 0.077 || (!c.sliding && Math.abs(dy) > 0.057)) {
        c.held = false;
        continue;
      }
      P[o] += clamp(dx * 0.83, -0.015, 0.015); P[o + 2] += clamp(dz * 0.83, -0.015, 0.015);
      Q[o] = P[o] - (P[o] - Q[o]) * 0.14; Q[o + 2] = P[o + 2] - (P[o + 2] - Q[o + 2]) * 0.14;
      if (!c.sliding && dy < 0) P[o + 1] += Math.max(dy * 0.44, -0.009);
    }
  }

  /* ---------- forward kinematics for the moving soft target pose ---------- */
  function hang(r, child, parent, rj) {
    const rest = r.rest, T = r.T, R = r.kr, q = rj * 9;
    const ox = rest[child * 3] - rest[parent * 3], oy = rest[child * 3 + 1] - rest[parent * 3 + 1], oz = rest[child * 3 + 2] - rest[parent * 3 + 2];
    T[child * 3] = T[parent * 3] + R[q] * ox + R[q + 1] * oy + R[q + 2] * oz;
    T[child * 3 + 1] = T[parent * 3 + 1] + R[q + 3] * ox + R[q + 4] * oy + R[q + 5] * oz;
    T[child * 3 + 2] = T[parent * 3 + 2] + R[q + 6] * ox + R[q + 7] * oy + R[q + 8] * oz;
  }
  function turn(r, dst, src, yaw, pitch, roll) { euler(r.m, 18, yaw, pitch, roll); mul(r.kr, src * 9, r.m, 18, r.kr, dst * 9); }

  function fk(r, kp, addDrift = true, settle = true) {
    const T = r.T, m = r.m;
    // Fade procedural drift down during the final standing handover so Stride takes over cleanly.
    let dScale = addDrift ? 1 : 0;
    if (r.state === 'rise' && r.ki === r.nk - 1) {
      dScale *= 1 - smooth(r.kt / Math.max(0.1, r.dur[r.ki]));
    } else if (r.state === 'sit') {
      dScale *= 0.85;
    }
    const d0 = r.drift[0] * dScale, d1 = r.drift[1] * dScale, d2 = r.drift[2] * dScale;
    const d3 = r.drift[3] * dScale, d4 = r.drift[4] * dScale;
    const breath = addDrift ? Math.sin(r.t * 1.45) * 0.025 * dScale : 0;

    const cy = Math.cos(r.ayaw), sy = Math.sin(r.ayaw);
    const pitch = kp[2] + d1 * 0.08 + breath;
    const roll = kp[22] + d2 * 0.09;
    // Root: Ry(yaw) · Rx(pitch) · Rz(roll) · Ry(spin).
    euler(m, 0, r.ayaw, pitch, roll);
    euler(m, 9, kp[3], 0, 0);
    mul(m, 0, m, 9, r.kr, PEL * 9);

    const lx = kp[21] + d0 * 0.055;
    const lz = kp[1] + d1 * 0.035;
    T[0] = r.ax + lx * cy + lz * sy;
    T[1] = r.floor + kp[0];
    T[2] = r.az - lx * sy + lz * cy;

    hang(r, WAI, PEL, PEL); turn(r, WAI, PEL, d2 * 0.07, kp[4] + breath, d0 * 0.06);
    hang(r, CHE, WAI, WAI); turn(r, CHE, WAI, -d2 * 0.05, kp[5] + breath * 1.2, d2 * 0.05);
    hang(r, NEC, CHE, CHE); turn(r, NEC, CHE, (kp[23] + d4 * 0.24) * 0.5, kp[6] + d3 * 0.16, (kp[24] + d4 * 0.18) * 0.5);
    hang(r, HEA, NEC, NEC);

    for (let s = 0; s < 2; s++) {
      const A = ARM[s], o = 7 + s * 3;
      const aSw = d0 * (s ? -0.10 : 0.10) + d2 * 0.07;
      hang(r, A[0], CHE, CHE); turn(r, A[0], CHE, 0, -(kp[o] + aSw), SGN[s] * Math.max(0.05, kp[o + 1] + d1 * 0.05));
      hang(r, A[1], A[0], A[0]); turn(r, A[1], A[0], 0, -Math.max(0.05, kp[o + 2] + d3 * 0.08 * SGN[s]), 0);
      hang(r, A[2], A[1], A[1]); hang(r, A[3], A[2], A[1]);

      const Lg = LEG[s], g = 13 + s * 4;
      hang(r, Lg[0], PEL, PEL); turn(r, Lg[0], PEL, 0, -kp[g], SGN[s] * Math.max(0.04, kp[g + 1]));
      hang(r, Lg[1], Lg[0], Lg[0]); turn(r, Lg[1], Lg[0], 0, Math.max(0.02, kp[g + 2]), 0);
      hang(r, Lg[2], Lg[1], Lg[1]); turn(r, Lg[2], Lg[1], 0, kp[g + 3], 0);
      hang(r, Lg[3], Lg[2], Lg[2]);
    }
    if (!settle) return;

    // Settle the target pose onto the floor so random pose spread never lifts him into thin air.
    let lift = Infinity;
    for (let j = 0; j < N; j++) lift = Math.min(lift, T[j * 3 + 1] - RAD[j] - r.floor);
    if (lift > 0) for (let j = 0; j < N; j++) T[j * 3 + 1] -= lift;

    // The last stretch blends into the walker's own standing pose (r.stand) for clean handover.
    if (r.stand && r.state === 'rise' && r.ki === r.nk - 1) {
      const t = smooth(r.kt / Math.max(0.1, r.dur[r.ki])), S = r.stand;
      for (let j = 0; j < N; j++) {
        const sx = S[j * 3], sz = S[j * 3 + 2];
        const x = r.ax + sx * cy + sz * sy, y = r.floor + S[j * 3 + 1], z = r.az - sx * sy + sz * cy;
        T[j * 3] += (x - T[j * 3]) * t; T[j * 3 + 1] += (y - T[j * 3 + 1]) * t; T[j * 3 + 2] += (z - T[j * 3 + 2]) * t;
      }
    }
  }

  // Open floor ahead of (x, z) along heading a at knee/chest height: how far (up to 1.8 m) a
  // crawling body fits without being pushed by a wall or stepping over a drop.
  function crawlRoom(world, x, floor, z, a) {
    const s = Math.sin(a), c = Math.cos(a), g = [0, 0];
    for (let d = 0.45; d <= 1.80; d += 0.45) {
      const px = x + s * d, pz = z + c * d;
      const q = world.push(px, floor + 0.45, pz, 0.46);
      if (Math.hypot(q[0] - px, q[1] - pz) > 0.08) return d - 0.45;
      world.ground(px, floor + 0.45, pz, g);
      if (g[0] < floor - 0.4) return d - 0.45;
    }
    return 1.80;
  }

  function buildPlan(r, planKeys, spin, useSpin) {
    r.nk = Math.min(MAXK, planKeys.length);
    for (let k = 0; k < r.nk; k++) {
      const [name, baseDur, dz, dy, knd] = planKeys[k];
      const o = k * NP;
      if (name === 'sit') makeSitPose(r, r.M, o, r.mir);
      else copyKey(r.M, o, name, r.mir, r, name === 'stand' ? 0 : 1.0);
      if (name === 'back' || name === 'side') r.M[o + 3] = Math.abs(r.M[o + 3]) * (spin < 0 ? -1 : 1);
      // Randomize individual crawl strides so crawling never looks like a repeating loop.
      if (knd === 1) {
        r.M[o + 0] += (rand(r) - 0.5) * 0.06;
        r.M[o + 2] += (rand(r) - 0.5) * 0.14;
        r.M[o + 22] += (rand(r) - 0.5) * 0.18;
        r.M[o + 23] += (rand(r) - 0.5) * 0.40;
      }
      const slow = knd === 1 ? 0.72 + 0.34 * r.pace : name === 'stand' ? 0.78 + 0.22 * r.pace : r.pace;
      r.dur[k] = baseDur * slow * (0.82 + 0.36 * rand(r));
      r.stepZ[k] = dz; r.stepY[k] = dy; r.kind[k] = knd;
    }
    r.ki = 0; r.kt = 0; r.crawling = false;
    for (let i = 0; i < NP; i++) r.kp[i] = r.M[i];
    if (useSpin) r.kp[3] = spin;
  }

  // How he lies decides the way up, with multiple procedural paths (roll to fours + random
  // crooked crawl, or push up into a slumped sit then heave up, or squat-heave), random side
  // mirroring, and wasted pauses/sags.
  function plan(r, world) {
    const P = r.P, F = r.frames, m = r.m;
    trunkFrame(r, P, PEL, m, 0);
    const ux = P[CHE * 3] - P[0], uy = P[CHE * 3 + 1] - P[1], uz = P[CHE * 3 + 2] - P[2];
    const ul = Math.hypot(ux, uy, uz) || 1;
    const fx = m[0] * F[2] + m[1] * F[5] + m[2] * F[8];
    const fy = m[3] * F[2] + m[4] * F[5] + m[5] * F[8];
    const fz = m[6] * F[2] + m[7] * F[5] + m[8] * F[8];
    let way, spin = 0;
    if (uy / ul > 0.55) {
      way = 'upright';
      r.ayaw = Math.atan2(fx, fz);
    } else {
      r.ayaw = Math.atan2(ux, uz);
      const rx = Math.cos(r.ayaw), rz = -Math.sin(r.ayaw);
      spin = Math.atan2(fx * rx + fz * rz, -fy);
      way = Math.abs(spin) < PI / 4 ? 'prone' : Math.abs(spin) > 3 * PI / 4 ? 'back' : 'side';
    }
    r.way = way;
    r.mir = rand(r) < 0.5 ? 1 : -1;
    resetDrift(r);

    r.ax = P[0]; r.az = P[2];
    world.ground(r.ax, P[1] + 0.3, r.az, r.g);
    r.floor = r.g[0];
    // Stand clear of any wall he landed flush against.
    const cq = world.push(r.ax, r.floor + 1.0, r.az, 0.38);
    if (cq[0] !== r.ax || cq[1] !== r.az) {
      world.ground(cq[0], P[1] + 0.3, cq[1], r.g);
      if (Math.abs(r.g[0] - r.floor) < 0.3) { r.ax = cq[0]; r.az = cq[1]; r.floor = r.g[0]; }
    }

    const planKeys = [];
    let nCrawl = 0, falter = 0, crawlYaw = 0;

    if (way === 'upright') {
      planKeys.push(['squat', 0.80, 0, (rand(r) - 0.5) * 0.25, 0]);
      if (r.wasted && rand(r) < 0.35) { falter = 1; planKeys.push(['sitHeave', 0.65, 0, 0, 0]); }
      planKeys.push(['stand', 0.85, 0, 0, 0]);
    } else {
      // Sometimes from back/side he pushes up into a seated slump first, then heaves up!
      const viaSit = (way === 'back' || way === 'side') && rand(r) < 0.36;
      if (viaSit) {
        if (way === 'back') planKeys.push(['back', 0.45, 0, 0, 0]);
        planKeys.push(['side', 0.72, 0, (rand(r) - 0.5) * 0.25, 0]);
        planKeys.push(['sit', 0.90, 0, (rand(r) - 0.5) * 0.30, 0]);
        planKeys.push(['sitLean', 0.82, 0, (rand(r) - 0.5) * 0.25, 0]);
        if (rand(r) < 0.5) {
          planKeys.push(['sitHeave', 0.80, 0.06, 0, 0]);
        } else {
          planKeys.push(['lunge', 0.80, 0.05, 0, 0]);
        }
        planKeys.push(['rise', 0.72, 0, 0, 0]);
        planKeys.push(['stand', 0.85, 0, 0, 0]);
      } else {
        const wantCrawl = rand(r) < 0.34 + 0.30 * r.drunk;
        if (wantCrawl) {
          let bestRoom = crawlRoom(world, r.ax, r.floor, r.az, r.ayaw), bestOff = 0;
          if (bestRoom < 0.90) {
            for (const off of [0.6, -0.6, 1.2, -1.2, 1.8, -1.8]) {
              const rm = crawlRoom(world, r.ax, r.floor, r.az, r.ayaw + off);
              if (rm > bestRoom + 0.1) { bestRoom = rm; bestOff = off; }
            }
          }
          if (bestRoom >= 0.45) {
            const maxN = bestRoom >= 1.35 ? 4 : bestRoom >= 0.9 ? 3 : 2;
            nCrawl = Math.min(maxN, 2 + Math.floor(rand(r) * 3));
            crawlYaw = bestOff;
          }
        }
        if (r.wasted && nCrawl <= 2 && rand(r) < 0.48) falter = 1;

        if (way === 'back') planKeys.push(['back', 0.48, 0, 0, 0], ['side', 0.78, 0, 0, 0], ['prone', 0.68, 0, 0, 0]);
        else if (way === 'side') planKeys.push(['side', 0.48, 0, 0, 0], ['prone', 0.62, 0, 0, 0]);
        else planKeys.push(['prone', 0.55, 0, 0, 0]);

        planKeys.push(['fours', 0.88, 0, (rand(r) - 0.5) * 0.20, 0]);
        if (nCrawl > 0) {
          let side = rand(r) < 0.5 ? 0 : 1;
          for (let c = 0; c < nCrawl; c++) {
            const turnStep = (c === 0 ? crawlYaw * 0.6 : c === 1 ? crawlYaw * 0.4 : 0) + (rand(r) - 0.5) * 0.34;
            planKeys.push([side ? 'crawlL' : 'crawlR', 0.68 + 0.28 * rand(r), 0.28 + 0.14 * rand(r), turnStep, 1]);
            // Occasional uneven mid-crawl sag onto elbows before crawling on.
            if (r.wasted && c === 1 && nCrawl >= 3 && rand(r) < 0.35 && !falter) {
              falter = 1;
              planKeys.push(['sag', 0.72 + 0.25 * rand(r), 0.04, (rand(r) - 0.5) * 0.15, 0]);
            }
            side = 1 - side;
          }
          planKeys.push(['fours', 0.58, 0, 0, 0]);
        }
        if (falter && nCrawl <= 2) {
          planKeys.push(['sag', 0.78 + 0.28 * rand(r), 0, 0, 0]);
          planKeys.push(['fours', 0.80, 0, 0, 0]);
        }
        if (rand(r) < 0.35) {
          // Heave straight into a wobbly squat from fours instead of kneeling.
          planKeys.push(['squat', 0.85, 0.04, (rand(r) - 0.5) * 0.22, 0]);
          planKeys.push(['rise', 0.70, 0, 0, 0]);
        } else {
          planKeys.push(['kneel', 0.78, 0, (rand(r) - 0.5) * 0.18, 0]);
          planKeys.push(['lunge', 0.72, 0, 0, 0]);
          planKeys.push(['rise', 0.70, 0, 0, 0]);
        }
        planKeys.push(['stand', 0.85, 0, 0, 0]);
      }
    }
    r.crawled = nCrawl; r.faltered = falter;
    buildPlan(r, planKeys, spin, way !== 'upright');
  }

  function keyPose(r, dt, world) {
    const prevKi = r.ki;
    r.kt += dt;
    while (r.ki < r.nk - 1 && r.kt >= r.dur[r.ki]) { r.kt -= r.dur[r.ki]; r.ki++; }
    if (r.ki !== prevKi && (r.kind[prevKi] === 1 || r.kind[r.ki] === 1)) r.crawlStep = 1;
    const k = r.ki, dur = r.dur[k];
    const u = clamp(r.kt / Math.max(0.05, dur), 0, 1);
    r.crawling = r.state === 'rise' && r.kind[k] === 1;
    if (r.stepZ[k] > 0 || r.stepY[k] !== 0) {
      const ds = 6 * u * (1 - u) * (dt / Math.max(0.05, dur));
      r.ayaw += r.stepY[k] * ds;
      if (r.stepZ[k] > 0) {
        const sy = Math.sin(r.ayaw), cy = Math.cos(r.ayaw);
        const nx = r.ax + sy * r.stepZ[k] * ds, nz = r.az + cy * r.stepZ[k] * ds;
        const q = world.push(nx, r.floor + 0.45, nz, 0.46);
        const blocked = Math.hypot(q[0] - nx, q[1] - nz);
        r.ax = q[0]; r.az = q[1];
        if (blocked > 0.01) {
          const cross = sy * (q[1] - nz) - cy * (q[0] - nx);
          r.ayaw += (cross >= 0 ? 1 : -1) * Math.min(0.04, blocked * 1.5);
        }
        world.ground(r.ax, r.P[1] + 0.35, r.az, r.g);
        if (r.g[0] > r.floor - 0.35 && r.g[0] < r.floor + 0.35) r.floor = r.g[0];
      }
    }
    const a = k === 0 ? null : (k - 1) * NP, b = k * NP;
    const t = smooth(u);
    for (let i = 0; i < NP; i++) r.kp[i] = lerp(a === null ? r.kp0[i] : r.M[a + i], r.M[b + i], t);
  }

  /* ---------- one 120 Hz substep ---------- */
  function sub(r, world) {
    const P = r.P, Q = r.Q, st = r.state;
    const seat = r.seat;
    if (seat.mode) seat.prev.set(P);
    const isLimp = st === 'fall' || st === 'lie';
    const damp = st === 'fall' ? (r.near ? 0.990 : 0.999) : st === 'lie' ? 0.982 : 0.988;

    // Gentle ramping trip push over tripDur (losing footing rather than an instant teleport kick).
    let tripScale = 0;
    if (st === 'fall' && r.tripDur > 0 && r.tripT < r.tripDur) {
      r.tripT += H;
      const u = clamp(r.tripT / r.tripDur, 0, 1);
      tripScale = (6 * u * (1 - u)) / r.tripDur; // integrates to 1.0 over tripDur
    }

    for (let j = 0; j < N; j++) {
      const o = j * 3;
      for (let k = 0; k < 3; k++) {
        const v = (P[o + k] - Q[o + k]) * damp;
        Q[o + k] = P[o + k]; P[o + k] += v;
      }
      if (tripScale > 0) {
        const ly = clamp((P[o + 1] - r.floor) / r.tripTop, 0, 1);
        const imp = tripScale * ly * H * H;
        P[o] += r.tripVx * imp;
        P[o + 2] += r.tripVz * imp;
      }
      P[o + 1] -= G * H * H;
    }

    // Active-ragdoll PD muscle drive: spring-damper acceleration toward the moving soft target
    // pose, with per-part stiffness, fading muscle gain, wandering effort and occasional dips.
    if (st === 'fall' && r.tone > 0.005) {
      // Fading residual balance/brace during the first fraction of a second of a trip or drop.
      // Track the moving pelvis so fading tone never yanks his legs backward against his fall.
      const fade = r.tone * (1 - smooth(r.t / r.fadeOut));
      if (fade > 0.005) {
        r.ax = P[0]; r.az = P[2];
        fk(r, r.kp, false);
        drive(r, 7.0 * fade, 0.78, 0.28 * fade, 0);
      }
    } else if (r.seat.mode) {
      const a = r.seat, t = a.clock - a.wait;
      const end = a.mode === 'rise' && a.phase === 2 ? smooth(t / 1.08) : 0;
      const speed = a.mode === 'rise' ? lerp(22 * a.speed, 41, end) : a.mode === 'rest' ? 13 : 19;
      drive(r, speed, 0.90, lerp(0.59, 1, end), end);
    } else if (st === 'rise') {
      let baseW, zeta = 0.78, gComp, endBlend = 0;
      const wake = smooth(r.t / r.rampIn);
      const effort = (0.86 + 0.18 * r.drift[5]) * (r.slipT > 0 ? 0.34 : 1.0);
      if (r.ki === r.nk - 1) {
        endBlend = smooth(r.kt / Math.max(0.1, r.dur[r.ki]));
        const tail = clamp((r.kt - r.dur[r.ki]) / 0.8, 0, 1);
        baseW = lerp(14.5 * effort, 36.0 + 14.0 * tail, endBlend);
        zeta = lerp(0.78, 0.96, endBlend);
        gComp = lerp(0.76, 1.0, endBlend);
      } else {
        baseW = (r.crawling ? 13.5 : 14.8) * wake * effort;
        gComp = 0.70 * wake * (r.slipT > 0 ? 0.35 : 1.0);
      }
      drive(r, baseW, zeta, gComp, endBlend);
      // In the final standing settle tail, gently guide any hand/foot past collinear wrist/ankle locks.
      if (st === 'rise' && r.ki === r.nk - 1 && r.kt > r.dur[r.ki]) {
        const s = 1 - Math.exp(-H * 5);
        for (let i = 0; i < N * 3; i++) { const d = (r.T[i] - P[i]) * s; P[i] += d; Q[i] += d; }
      }
    }

    // Solve bones, passive plush elasticity (while limp), full-volume self-collision, and world
    // collisions; end with a world clamp so floors and walls are never crossed.
    r.near = 0;
    for (let it = 0; it < 3; it++) {
      solve(r);
      if (isLimp) softVolume(r);
      apartSelf(r);
      if (r.seat.mode) holdSupports(r);
      collide(r, world);
      solve(r);
      apartSelf(r);
    }
    if (r.seat.mode) holdSupports(r);
    collide(r, world);
    if (seat.mode) {
      // Constraint projection can change bend planes in a single tick. Follow the
      // corrected pose at muscle speed, as one body rather than stretching one limb.
      let d2 = 0;
      const prev = seat.prev, step = (seat.mode === 'rest' ? 0.45 : 2.6) * H;
      for (let i = 0; i < P.length; i += 3) {
        const x = P[i] - prev[i], y = P[i + 1] - prev[i + 1], z = P[i + 2] - prev[i + 2];
        d2 = Math.max(d2, x * x + y * y + z * z);
      }
      const k = d2 > step * step ? step / Math.sqrt(d2) : 1;
      for (let i = 0; i < P.length; i++) {
        const velocity = clamp((P[i] - Q[i]) * k, -1.65 * H, 1.65 * H);
        P[i] = lerp(prev[i], P[i], k); Q[i] = P[i] - velocity;
      }
    }
  }

  // Semi-implicit active-ragdoll PD muscle forces applied into Verlet positions.
  function drive(r, baseW, zeta, gComp, endBlend) {
    const P = r.P, Q = r.Q, T = r.T, lag = r.jLag;
    for (let j = 0; j < N; j++) {
      const o = j * 3;
      // Blend per-part softness toward uniform stiffness only at the very end of standing up.
      const partW = lerp(STIFF[j] * (1 + lag[j] * 0.45), 1.0, endBlend);
      const w = Math.max(1.5, baseW * partW);
      const kp = w * w;
      const kd = 2 * zeta * w;
      // Only trunk/upper body get gravity feed-forward; lower limbs & feet weight naturally.
      const gPart = j <= 12 ? gComp : gComp * (0.45 + 0.55 * endBlend);
      const dFade = Math.exp(-kd * H);
      for (let k = 0; k < 3; k++) {
        const v = (P[o + k] - Q[o + k]) / H;
        const a = kp * (T[o + k] - P[o + k]) + (k === 1 ? G * gPart : 0);
        const vn = (v + a * H) * dFade;
        // Clamp per-substep muscle speed so joints never snap violently.
        const vc = clamp(vn, -4.5, 4.5);
        Q[o + k] = P[o + k];
        P[o + k] += vc * H;
      }
    }
  }

  function touching(r) { return r.near === 1; }

  // Strictly momentum-conserving internal plush elasticity (equal & opposite pairwise pushes).
  function softVolume(r) {
    const P = r.P, E = r.soft;
    for (let i = 0; i < E.length; i += 4) {
      const a = E[i] * 3, b = E[i + 1] * 3, lo = E[i + 2], k = E[i + 3];
      const dx = P[b] - P[a], dy = P[b + 1] - P[a + 1], dz = P[b + 2] - P[a + 2];
      const d = Math.hypot(dx, dy, dz);
      if (d >= lo || d < 1e-9) continue;
      const f = (lo - d) / d * 0.5 * k;
      P[a] -= dx * f; P[a + 1] -= dy * f; P[a + 2] -= dz * f;
      P[b] += dx * f; P[b + 1] += dy * f; P[b + 2] += dz * f;
    }
  }

  function solve(r) {
    const P = r.P, C = r.cons, m = r.m;
    for (let c = 0; c < C.length; c += 4) {
      const a = C[c] * 3, b = C[c + 1] * 3, lo = C[c + 2], hi = C[c + 3];
      const dx = P[b] - P[a], dy = P[b + 1] - P[a + 1], dz = P[b + 2] - P[a + 2];
      const d = Math.hypot(dx, dy, dz);
      if (d < 1e-9 || (d >= lo && d <= hi)) continue;
      const k = ((d < lo ? lo : hi) - d) / d * 0.5;
      P[a] -= dx * k; P[a + 1] -= dy * k; P[a + 2] -= dz * k;
      P[b] += dx * k; P[b + 1] += dy * k; P[b + 2] += dz * k;
    }
    trunkFrame(r, P, PEL, m, 0);
    trunkFrame(r, P, CHE, m, 9);
    for (let s = 0; s < 2; s++) {
      // A thigh can turn freely in a fall. The seated bend-plane projection is
      // too stiff without those planned supports and can kick a free shin across.
      if (r.seat.mode) kneeHinge(P, LEG[s][0], LEG[s][1], LEG[s][2], m[0], m[3], m[6], SGN[s]);
      else hinge(P, LEG[s][0], LEG[s][1], LEG[s][2], m[2], m[5], m[8], 1);
      hinge(P, ARM[s][0], ARM[s][1], ARM[s][2], m[11], m[14], m[17], -1);
    }
  }

  // For seated contacts: the thigh direction and pelvis-right (projected perpendicular
  // to the thigh) define the bend plane while still allowing external hip turnout.
  function kneeHinge(P, a, j, b, rx, ry, rz, sgn) {
    const ia = a * 3, ij = j * 3, ib = b * 3;
    let ux = P[ij] - P[ia], uy = P[ij + 1] - P[ia + 1], uz = P[ij + 2] - P[ia + 2];
    const ul = Math.hypot(ux, uy, uz);
    if (ul < 1e-6) return;
    ux /= ul; uy /= ul; uz /= ul;
    const dp = rx * ux + ry * uy + rz * uz;
    let ax = rx - dp * ux, ay = ry - dp * uy, az = rz - dp * uz;
    const al = Math.hypot(ax, ay, az);
    if (al < 0.1) return;
    ax /= al; ay /= al; az /= al;
    const bdx = uy * az - uz * ay, bdy = uz * ax - ux * az, bdz = ux * ay - uy * ax;
    const sx = P[ib] - P[ij], sy = P[ib + 1] - P[ij + 1], sz = P[ib + 2] - P[ij + 2];
    const flex = -(sx * bdx + sy * bdy + sz * bdz);
    if (flex < 0) {
      const e = -flex;
      P[ij] += bdx * e * 0.55; P[ij + 1] += bdy * e * 0.55; P[ij + 2] += bdz * e * 0.55;
      P[ib] -= bdx * e * 0.30; P[ib + 1] -= bdy * e * 0.30; P[ib + 2] -= bdz * e * 0.30;
      P[ia] -= bdx * e * 0.15; P[ia + 1] -= bdy * e * 0.15; P[ia + 2] -= bdz * e * 0.15;
    }
    const inw = -(sx * ax + sy * ay + sz * az) * sgn;
    const fPos = flex > 0 ? flex : 0;
    const maxInw = fPos * 0.48 + 0.015;
    const minInw = -(fPos * 0.18 + 0.015);
    let latErr = 0;
    if (inw > maxInw) latErr = inw - maxInw;
    else if (inw < minInw) latErr = inw - minInw;
    if (latErr !== 0) {
      const dx = ax * sgn * latErr, dy = ay * sgn * latErr, dz = az * sgn * latErr;
      P[ib] += dx * 0.50; P[ib + 1] += dy * 0.50; P[ib + 2] += dz * 0.50;
      P[ij] -= dx * 0.35; P[ij + 1] -= dy * 0.35; P[ij + 2] -= dz * 0.35;
      P[ia] += dx * 0.15; P[ia + 1] += dy * 0.15; P[ia + 2] += dz * 0.15;
    }
  }

  function hinge(P, a, j, b, fx, fy, fz, side) {
    const mx = (P[a * 3] + P[b * 3]) / 2, my = (P[a * 3 + 1] + P[b * 3 + 1]) / 2, mz = (P[a * 3 + 2] + P[b * 3 + 2]) / 2;
    const d = ((P[j * 3] - mx) * fx + (P[j * 3 + 1] - my) * fy + (P[j * 3 + 2] - mz) * fz) * side;
    if (d >= 0) return;
    const e = -d * side;
    P[j * 3] += fx * e * 0.5; P[j * 3 + 1] += fy * e * 0.5; P[j * 3 + 2] += fz * e * 0.5;
    P[a * 3] -= fx * e * 0.25; P[a * 3 + 1] -= fy * e * 0.25; P[a * 3 + 2] -= fz * e * 0.25;
    P[b * 3] -= fx * e * 0.25; P[b * 3 + 1] -= fy * e * 0.25; P[b * 3 + 2] -= fz * e * 0.25;
  }

  const CL = new Float64Array(3);
  function segClosest(P, a, b, sa0, c, e, tc0, out) {
    a *= 3; b *= 3; c *= 3; e *= 3;
    const ax = P[a] + (P[b] - P[a]) * sa0, ay = P[a + 1] + (P[b + 1] - P[a + 1]) * sa0, az = P[a + 2] + (P[b + 2] - P[a + 2]) * sa0;
    const cx = P[c] + (P[e] - P[c]) * tc0, cy = P[c + 1] + (P[e + 1] - P[c + 1]) * tc0, cz = P[c + 2] + (P[e + 2] - P[c + 2]) * tc0;
    const ux = P[b] - ax, uy = P[b + 1] - ay, uz = P[b + 2] - az;
    const vx = P[e] - cx, vy = P[e + 1] - cy, vz = P[e + 2] - cz;
    const wx = ax - cx, wy = ay - cy, wz = az - cz;
    const A = ux * ux + uy * uy + uz * uz, B = ux * vx + uy * vy + uz * vz, Cc = vx * vx + vy * vy + vz * vz;
    const D = ux * wx + uy * wy + uz * wz, E = vx * wx + vy * wy + vz * wz;
    let sp, tp;
    if (A <= 1e-12 && Cc <= 1e-12) { sp = 0; tp = 0; }
    else if (A <= 1e-12) { sp = 0; tp = clamp(E / Cc, 0, 1); }
    else if (Cc <= 1e-12) { tp = 0; sp = clamp(-D / A, 0, 1); }
    else {
      const den = A * Cc - B * B;
      sp = den > 1e-12 ? clamp((B * E - Cc * D) / den, 0, 1) : 0;
      tp = (B * sp + E) / Cc;
      if (tp < 0) { tp = 0; sp = clamp(-D / A, 0, 1); }
      else if (tp > 1) { tp = 1; sp = clamp((B - D) / A, 0, 1); }
    }
    out[0] = sa0 + (1 - sa0) * sp; out[1] = tc0 + (1 - tc0) * tp;
    out[2] = Math.hypot(wx + ux * sp - vx * tp, wy + uy * sp - vy * tp, wz + uz * sp - vz * tp);
  }

  function apartSelf(r) {
    const P = r.P, S = r.self;
    for (let i = 0; i < S.length; i += 7) {
      const ia = S[i], ib = S[i + 1], sa0 = S[i + 2], ic = S[i + 3], ie = S[i + 4], tc0 = S[i + 5], lo = S[i + 6];
      segClosest(P, ia, ib, sa0, ic, ie, tc0, CL);
      const s = CL[0], t = CL[1], d = CL[2];
      if (d >= lo || d < 1e-9) continue;
      const a = ia * 3, b = ib * 3, c = ic * 3, e = ie * 3;
      const nx = (P[a] + (P[b] - P[a]) * s - P[c] - (P[e] - P[c]) * t) / d;
      const ny = (P[a + 1] + (P[b + 1] - P[a + 1]) * s - P[c + 1] - (P[e + 1] - P[c + 1]) * t) / d;
      const nz = (P[a + 2] + (P[b + 2] - P[a + 2]) * s - P[c + 2] - (P[e + 2] - P[c + 2]) * t) / d;
      const wa = ia === ib ? 1 : (1 - s), wb = ia === ib ? 0 : s;
      const wc = ic === ie ? 1 : (1 - t), we = ic === ie ? 0 : t;
      const k = (lo - d) / (wa * wa + wb * wb + wc * wc + we * we);
      const ka = k * wa, kb = k * wb, kc = k * wc, ke = k * we;
      P[a] += nx * ka; P[a + 1] += ny * ka; P[a + 2] += nz * ka;
      if (wb > 0) { P[b] += nx * kb; P[b + 1] += ny * kb; P[b + 2] += nz * kb; }
      P[c] -= nx * kc; P[c + 1] -= ny * kc; P[c + 2] -= nz * kc;
      if (we > 0) { P[e] -= nx * ke; P[e + 1] -= ny * ke; P[e + 2] -= nz * ke; }
    }
    if (!r.seat.mode) apartCrown(r);
  }

  // The head ball misses any crown shape above it, such as a tall head of hair.
  // Use a head-local proxy so a mitt rolling over it has a contact to slide around.
  function apartCrown(r) {
    const P = r.P, m = r.m, h = HEA * 3;
    if (r.crown === undefined) {
      const shape = r.recipe.shapes?.find(([a, p, b, q]) => a === 'head' && b === a && (p[1] + q[1]) * 0.5 > RAD[HEA]);
      r.crown = null;
      if (shape) {
        const [, p, , q, ra, rb] = shape, F = r.frames;
        const x = (p[0] + q[0]) * 0.5, y = (p[1] + q[1]) * 0.5, z = (p[2] + q[2]) * 0.5;
        const radius = Math.max(ra, rb) + Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) * 0.5;
        r.crown = [F[27] * x + F[30] * y + F[33] * z, F[28] * x + F[31] * y + F[34] * z, F[29] * x + F[32] * y + F[35] * z, radius];
      }
    }
    if (!r.crown) return;
    const [x, y, z, radius] = r.crown;
    trunkFrame(r, P, NEC, m, 0);
    const cx = P[h] + m[0] * x + m[1] * y + m[2] * z;
    const cy = P[h + 1] + m[3] * x + m[4] * y + m[5] * z;
    const cz = P[h + 2] + m[6] * x + m[7] * y + m[8] * z;
    for (const arm of ARM) {
      const a = arm[2] * 3, b = arm[3] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const t = clamp(((cx - P[a]) * ux + (cy - P[a + 1]) * uy + (cz - P[a + 2]) * uz) / (ux * ux + uy * uy + uz * uz || 1), 0, 1);
      const dx = P[a] + t * ux - cx, dy = P[a + 1] + t * uy - cy, dz = P[a + 2] + t * uz - cz;
      const d = Math.hypot(dx, dy, dz), clear = radius + RAD[arm[2]];
      if (d >= clear || d < 1e-9) continue;
      const u = 1 - t, k = (clear - d) / (d * (1 + u * u + t * t));
      P[h] -= dx * k; P[h + 1] -= dy * k; P[h + 2] -= dz * k;
      P[a] += dx * k * u; P[a + 1] += dy * k * u; P[a + 2] += dz * k * u;
      P[b] += dx * k * t; P[b + 1] += dy * k * t; P[b + 2] += dz * k * t;
    }
  }

  function collide(r, world) {
    const P = r.P, Q = r.Q, g = r.g;
    for (let j = 0; j < N; j++) {
      const o = j * 3, rad = RAD[j];
      const q = world.push(P[o], P[o + 1], P[o + 2], rad);
      if (q[0] !== P[o] || q[1] !== P[o + 2]) {
        Q[o] += (q[0] - P[o]) * 0.55; Q[o + 2] += (q[1] - P[o + 2]) * 0.55;
        P[o] = q[0]; P[o + 2] = q[1];
      }
      world.ground(P[o], P[o + 1] - rad, P[o + 2], g);
      if (j === PEL) r.gy = g[0];
      if (P[o + 1] - rad < g[0]) {
        const vy = P[o + 1] - Q[o + 1];
        const spd = -vy / H;
        if (spd > r.impact) r.impact = spd;
        P[o + 1] = g[0] + rad;
        // Soft plush cushion bounce on hard impacts so he feels stuffed rather than flat clay.
        const bounce = spd > 1.8 && r.state === 'fall' ? Math.min(0.012, (spd - 1.8) * 0.0025) : 0;
        Q[o + 1] = P[o + 1] - bounce;
        Q[o] = P[o] - (P[o] - Q[o]) * 0.84; Q[o + 2] = P[o + 2] - (P[o + 2] - Q[o + 2]) * 0.84;
        r.contact[j] = 1;
      } else r.contact[j] = 0;
      if (P[o + 1] - rad - g[0] < 0.035) r.near = 1;
      if (P[o + 1] + rad > g[1]) { P[o + 1] = g[1] - rad; if (Q[o + 1] < P[o + 1]) Q[o + 1] = P[o + 1]; }
    }
    for (let i = 0; i < MID.length; i += 2) {
      const a = MID[i] * 3, b = MID[i + 1] * 3, rad = Math.min(RAD[MID[i]], RAD[MID[i + 1]]);
      const x = (P[a] + P[b]) / 2, y = (P[a + 1] + P[b + 1]) / 2, z = (P[a + 2] + P[b + 2]) / 2;
      const q = world.push(x, y, z, rad);
      if (q[0] !== x || q[1] !== z) {
        const dx = q[0] - x, dz = q[1] - z;
        P[a] += dx; P[b] += dx; P[a + 2] += dz; P[b + 2] += dz;
        Q[a] += dx * 0.5; Q[b] += dx * 0.5; Q[a + 2] += dz * 0.5; Q[b + 2] += dz * 0.5;
      }
      world.ground(x, y - rad, z, g);
      const lift = g[0] + rad - y;
      if (lift > 0) {
        P[a + 1] += lift; P[b + 1] += lift;
        Q[a + 1] = Math.max(Q[a + 1], P[a + 1] - 0.001); Q[b + 1] = Math.max(Q[b + 1], P[b + 1] - 0.001);
      }
    }
  }

  function output(r) {
    const P = r.P, pos = r.pose.pos, R = r.pose.rot, F = r.frames, m = r.m;
    r.x = P[0]; r.z = P[2]; r.y = r.gy;
    r.vx = (P[0] - r.Q[0]) / H; r.vz = (P[2] - r.Q[2]) / H;
    for (let i = 0; i < N; i++) { pos[i * 3] = P[i * 3] - r.x; pos[i * 3 + 1] = P[i * 3 + 1] - r.y; pos[i * 3 + 2] = P[i * 3 + 2] - r.z; }
    const parts = [PEL, WAI, CHE, NEC];
    for (let p = 0; p < 4; p++) {
      const j = parts[p];
      trunkFrame(r, P, j, m, 0);
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
        R[j * 9 + a * 3 + b] = m[a * 3] * F[p * 9 + b * 3] + m[a * 3 + 1] * F[p * 9 + b * 3 + 1] + m[a * 3 + 2] * F[p * 9 + b * 3 + 2];
      }
    }
    R.copyWithin(HEA * 9, NEC * 9, NEC * 9 + 9);
    for (let s = 0; s < 2; s++) {
      bone(r, ARM[s][0], ARM[s][1], CHE); bone(r, ARM[s][1], ARM[s][2], ARM[s][0]);
      bone(r, ARM[s][2], ARM[s][3], ARM[s][1]); R.copyWithin(ARM[s][3] * 9, ARM[s][2] * 9, ARM[s][2] * 9 + 9);
      bone(r, LEG[s][0], LEG[s][1], PEL); bone(r, LEG[s][1], LEG[s][2], LEG[s][0]);
      bone(r, LEG[s][2], LEG[s][3], LEG[s][1]); R.copyWithin(LEG[s][3] * 9, LEG[s][2] * 9, LEG[s][2] * 9 + 9);
    }
  }
  function bone(r, j0, j1, parent) {
    const rest = r.rest, P = r.P, R = r.pose.rot, m = r.m, q = parent * 9;
    const ox = rest[j1 * 3] - rest[j0 * 3], oy = rest[j1 * 3 + 1] - rest[j0 * 3 + 1], oz = rest[j1 * 3 + 2] - rest[j0 * 3 + 2];
    let ux = R[q] * ox + R[q + 1] * oy + R[q + 2] * oz, uy = R[q + 3] * ox + R[q + 4] * oy + R[q + 5] * oz, uz = R[q + 6] * ox + R[q + 7] * oy + R[q + 8] * oz;
    const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
    let vx = P[j1 * 3] - P[j0 * 3], vy = P[j1 * 3 + 1] - P[j0 * 3 + 1], vz = P[j1 * 3 + 2] - P[j0 * 3 + 2];
    const vl = Math.hypot(vx, vy, vz) || 1; vx /= vl; vy /= vl; vz /= vl;
    minRot(m, 18, ux, uy, uz, vx, vy, vz);
    mul(m, 18, R, q, R, j0 * 9);
  }

  function step(r, dt, world) {
    if (r.state === 'up') return;
    r.impact = 0; r.crawlStep = 0;
    const n = Math.max(1, Math.round(dt / H));
    for (let i = 0; i < n; i++) {
      r.t += H;
      if (r.seat.mode) seatTargets(r, H, world);
      else {
        stepDrift(r, H);
        if (r.state === 'rise') { keyPose(r, H, world); fk(r, r.kp, true); }
      }
      sub(r, world);
      if (r.seat.mode) seatProgress(r);
      if (r.state === 'up') break;
      if (r.state === 'fall') {
        r.tFall += H;
        let v = 0, down = false;
        for (let j = 0; j < N * 3; j++) v = Math.max(v, Math.abs(r.P[j] - r.Q[j]));
        for (let j = 0; j < N; j++) if (r.contact[j]) down = true;
        r.still = v / H < 0.25 && down && r.t > r.fadeOut ? r.still + H : 0;
        if (r.still > 0.5) { r.state = 'lie'; r.t = 0; }
      } else if ((r.air = touching(r) ? 0 : r.air + H) > 0.1) {
        if (r.seat.mode) loseSeat(r);
        else {
          r.state = 'fall'; r.still = 0; r.tFall = 0; r.air = 0; r.crawling = false; r.tone = 0.25; r.fadeOut = 0.25; r.t = 0;
        }
      } else if (r.state === 'lie') {
        if (r.t > r.wait) {
          plan(r, world);
          r.kp0.set(r.kp);
          r.state = 'rise'; r.t = 0;
        }
      } else if (!r.seat.mode && r.state === 'rise' && r.ki === r.nk - 1 && r.kt >= r.dur[r.ki]) {
        let e2 = 0;
        for (let j = 0; j < N; j++) {
          const o = j * 3, dx = r.T[o] - r.P[o], dy = r.T[o + 1] - r.P[o + 1], dz = r.T[o + 2] - r.P[o + 2];
          e2 = Math.max(e2, dx * dx + dy * dy + dz * dz);
        }
        if (e2 < 0.020 * 0.020 || r.kt > r.dur[r.ki] + 2.2) { r.state = 'up'; r.crawling = false; break; }
      }
    }
    output(r);
  }

  const Ragdoll = { NAMES, KEY, create, start, sit, standFromSit, step };
  if (typeof window !== 'undefined') window.Ragdoll = Ragdoll;
  if (typeof module !== 'undefined') module.exports = Ragdoll;
})();
