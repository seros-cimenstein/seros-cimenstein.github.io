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
   Ragdoll.walk(r, x, z, floorY, heading, T) starts active balance; pass { speed, goal }
     as step's fourth argument. Walking also accepts world.floorSpan and footSpan, returning
     the supported fraction of a proposed body or foot move.
   r.state: 'walk', 'fall', 'lie', 'sitDown', 'sit', 'rise', 'up'. */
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
  const TRUNK = [PEL, WAI, CHE, NEC], SUPPORT = [PEL, 13, 17];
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
      frames, contact: new Uint8Array(N), im: new Float64Array(N).fill(1),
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

  // Bone lengths, trunk tetrahedra and joint ranges, split by inverse mass (r.im). A walking
  // stance foot has none: the carpet holds it.
  function solve(r) {
    const P = r.P, C = r.cons, m = r.m, im = r.im;
    for (let c = 0; c < C.length; c += 4) {
      const ia = C[c], ib = C[c + 1], a = ia * 3, b = ib * 3, lo = C[c + 2], hi = C[c + 3];
      const dx = P[b] - P[a], dy = P[b + 1] - P[a + 1], dz = P[b + 2] - P[a + 2];
      const d = Math.hypot(dx, dy, dz), wa = im[ia], wb = im[ib];
      if (d < 1e-9 || (d >= lo && d <= hi) || wa + wb === 0) continue;
      const k = ((d < lo ? lo : hi) - d) / d / (wa + wb), ka = k * wa, kb = k * wb;
      P[a] -= dx * ka; P[a + 1] -= dy * ka; P[a + 2] -= dz * ka;
      P[b] += dx * kb; P[b + 1] += dy * kb; P[b + 2] += dz * kb;
    }
    trunkFrame(r, P, PEL, m, 0);
    trunkFrame(r, P, CHE, m, 9);
    for (let s = 0; s < 2; s++) {
      // A thigh can turn freely in a fall. The seated bend-plane projection is
      // too stiff without those planned supports and can kick a free shin across.
      if (r.seat.mode) kneeHinge(P, LEG[s][0], LEG[s][1], LEG[s][2], m[0], m[3], m[6], SGN[s]);
      else hinge(P, LEG[s][0], LEG[s][1], LEG[s][2], m[2], m[5], m[8], 1);
      if (r.state === 'walk') armLimits(r, s, m);
      else hinge(P, ARM[s][0], ARM[s][1], ARM[s][2], m[11], m[14], m[17], -1);
    }
  }

  // A midpoint hinge mistakes unequal link lengths for elbow bend. Bound
  // the difference of link directions instead. When reaching ahead the
  // elbow folds up, when hanging or reaching sideways it folds forward.
  function armLimits(r, s, m) {
    const [sh, el, wr] = ARM[s], P = r.P, im = r.im;
    const a = sh * 3, b = el * 3, c = wr * 3;
    const l = 1 / r.reach[el], h = 1 / r.reach[wr];
    const ux = (P[b] - P[a]) * l, uy = (P[b + 1] - P[a + 1]) * l, uz = (P[b + 2] - P[a + 2]) * l;
    const ahead = ux * m[11] + uy * m[14] + uz * m[17];
    const down = -(ux * m[10] + uy * m[13] + uz * m[16]);
    const f = Math.max(0, down) + 0.6 * (1 - ahead * ahead);
    let x = m[11] * f + m[10] * ahead, y = m[14] * f + m[13] * ahead, z = m[17] * f + m[16] * ahead;
    const n = Math.hypot(x, y, z) || 1;
    x /= n; y /= n; z /= n;
    const bx = (P[c] - P[b]) * h - ux, by = (P[c + 1] - P[b + 1]) * h - uy, bz = (P[c + 2] - P[b + 2]) * h - uz;
    const bend = bx * x + by * y + bz * z;
    const side = Math.sqrt(Math.max(0, bx * bx + by * by + bz * bz - bend * bend));
    const excess = side > 0.35 ? 1 - 0.35 / side : 0;
    const correction = clamp(bend, 0.065, 0.96) - bend + excess * bend;
    // A twisted trunk must not turn the elbow backwards. Project the
    // heading into the bend plane; fade out as the arm points forward.
    const fx = Math.sin(r.wk.yaw), fz = Math.cos(r.wk.yaw);
    const along = ux * fx + uz * fz;
    const px = fx - ux * along, py = -uy * along, pz = fz - uz * along;
    const guard = Math.max(0, 0.035 * (1 - along * along) - (px * bx + py * by + pz * bz));
    if (!correction && !excess && !guard) return;
    const wa = im[sh] * l, wb = -im[el] * (l + h), wc = im[wr] * h;
    const inv = 1 / (l * wa - (l + h) * wb + h * wc);
    for (let i = 0; i < 3; i++) {
      const d = ((i === 0 ? x : i === 1 ? y : z) * correction - (i === 0 ? bx : i === 1 ? by : bz) * excess +
        (i === 0 ? px : i === 1 ? py : pz) * guard) * inv;
      P[a + i] += d * wa; P[b + i] += d * wb; P[c + i] += d * wc;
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

  // A single head particle carries mass but cannot carry orientation.
  // Give the skull its own angular inertia, driven by the solved shoulders
  // and neck acceleration in world space. Integrate at the body rate even
  // when an ambient encounter updates only four times a second.
  function neckStep(r) {
    const k = r.wk, h = k.skull, P = r.P, Q = r.Q;
    const yaw = Math.atan2(P[29] - P[17], P[15] - P[27]);
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const dx = P[9] - P[6], dz = P[11] - P[8], dy = P[10] - P[7];
    const vx = (P[9] - Q[9]) / H, vz = (P[11] - Q[11]) / H;
    const ax = (vx - h.vx) / H, az = (vz - h.vz) / H;
    h.vx = vx; h.vz = vz;
    // The eyes tend to stay level as the shoulders roll. The jaw still
    // hangs forward, with less neck tone when he is unsteady.
    const nod = Math.atan2(dx * s + dz * c, dy);
    const tilt = Math.atan2(dz * s - dx * c, dy);
    const bow = lerp(0.20, 0.36, k.dr) + 0.64 * nod;
    const pitch = clamp(bow - 0.015 * (ax * s + az * c), -0.22, 0.92);
    const roll = clamp(0.48 * tilt + 0.022 * (ax * c - az * s), -0.52, 0.52);
    h.turn += H * (54 * wrapA(yaw - h.yaw) - 11 * h.turn);
    h.nod += H * (90 * (pitch - h.pitch) - 13 * h.nod);
    h.tip += H * (63 * (roll - h.roll) - 11 * h.tip);
    h.yaw = wrapA(h.yaw + H * h.turn);
    h.pitch += H * h.nod;
    h.roll += H * h.tip;
  }

  function skullPose(r) {
    const h = r.wk.skull, R = r.pose.rot, pos = r.pose.pos, o = HEA * 9;
    euler(R, o, h.yaw, h.pitch, h.roll);
    // Pivot the visible shell about the neck. Keep the collision proxy
    // within 2 cm, preserving the solved neck length even near a wall.
    const rise = r.rest[13] - r.rest[10], reach = r.rest[14] - r.rest[11];
    const x = pos[12] - pos[9], y = pos[13] - pos[10], z = pos[14] - pos[11];
    const dx = R[o + 1] * rise + R[o + 2] * reach - x;
    const dy = R[o + 4] * rise + R[o + 5] * reach - y;
    const dz = R[o + 7] * rise + R[o + 8] * reach - z;
    const t = Math.min(1, 0.019 / (Math.hypot(dx, dy, dz) || 1));
    const a = x + dx * t, b = y + dy * t, c = z + dz * t;
    const scale = Math.hypot(x, y, z) / (Math.hypot(a, b, c) || 1);
    pos[12] = pos[9] + a * scale; pos[13] = pos[10] + b * scale; pos[14] = pos[11] + c * scale;
  }

  function output(r) {
    const P = r.P, pos = r.pose.pos, R = r.pose.rot, F = r.frames, m = r.m;
    r.x = P[0]; r.z = P[2]; r.y = r.gy;
    r.vx = (P[0] - r.Q[0]) / H; r.vz = (P[2] - r.Q[2]) / H;
    for (let i = 0; i < N; i++) { pos[i * 3] = P[i * 3] - r.x; pos[i * 3 + 1] = P[i * 3 + 1] - r.y; pos[i * 3 + 2] = P[i * 3 + 2] - r.z; }
    for (let p = 0; p < 4; p++) {
      const j = TRUNK[p];
      trunkFrame(r, P, j, m, 0);
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
        R[j * 9 + a * 3 + b] = m[a * 3] * F[p * 9 + b * 3] + m[a * 3 + 1] * F[p * 9 + b * 3 + 1] + m[a * 3 + 2] * F[p * 9 + b * 3 + 2];
      }
    }
    if (r.state === 'walk') skullPose(r);
    else R.copyWithin(HEA * 9, NEC * 9, NEC * 9 + 9);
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

  /* ---------- walking: the same simulated body, kept up by a balance controller ----------
     Ragdoll.walk(r, x, z, floorY, heading, T) stands him up; Ragdoll.step(r, dt, world, inp),
     inp { speed, goal }, then walks him. There is no pose playback. The legs' push on
     the floor holds his centre of mass up and tips it like an inverted pendulum about the
     centre of pressure under his feet; each step lands where the capture point will be at
     touchdown, less the step's share of the walking speed (Pratt et al. 2006, Hof 2008).
     Muscles pull each joint toward a target set from its parent, with limited strength, and
     push the parent back as hard, so the trunk lags and overshoots, the arms swing and the head
     lolls by themselves, and the capsules keep the legs out of each other. Drink slows and
     blurs the feedback: he sees his own state late, his feet land off their mark and his trunk
     is weaker. Footfalls, step widths, timings, lifts and landings are drawn per step. */
  const MASS = new Float64Array([10, 8, 12, 2, 5, 2.5, 1.8, 1.2, 0.5, 2.5, 1.8, 1.2, 0.5, 4, 3.5, 1.5, 1, 4, 3.5, 1.5, 1]);
  let MTOT = 0;
  for (let j = 0; j < N; j++) MTOT += MASS[j];
  const MROOT = MASS[PEL] + MASS[13] + MASS[17];
  const HIST = 40;               // past centre-of-mass states kept, substeps
  const STEP_GAP = 0.18;         // a footfall keeps this far to its own side of the stance ankle
  const STEP_WIDE = 0.42;        // and no further than this
  const WALK_MAX = 1.5;          // m/s: faster than this a man this size has to run, not walk
  const CATCH_DOWN = 0.18;       // a cut-short swing still takes this long to come down
  const ACC_MAX = 90;            // no muscle accelerates a joint harder than this, m/s²
  const minJerk = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * u * (10 + u * (6 * u - 15)));
  const wrapA = (a) => { while (a > PI) a -= TAU; while (a < -PI) a += TAU; return a; };

  function walk(r, x, z, floorY, heading, T = 0.85) {
    const rest = r.rest, P = r.P, Q = r.Q;
    if (!r.wk) {
      r.wk = {
        st: 0, swing: false, u: 0, dur: 0.5, ds: 0, lt: 1, yaw: 0, floor: 0, tf: 0, dr: 0, nd: 1,
        anc: new Float64Array(12), from: new Float64Array(12), fyaw: new Float64Array(2), down: new Uint8Array(2),
        lift: new Float64Array(6), tgt: new Float64Array(2), lfloor: 0, cut: false,
        W: 0.2, ex: 0, ez: 0, clear: 0.07, peak: 0.33, land: -0.2, toe: 0.1, lp: 0.2, durK: 1, dsN: 0.1,
        hist: new Float64Array(HIST * 4), hi: 0, h0: 0, comOff: 0, L1: 0, L2: 0, foot: 0,
        sense: new Float64Array(6), bias: new Float64Array(6),
        noise: new Float64Array(12), R: new Float64Array(45), g: new Float64Array(2),
        steps: 0, catches: 0, footfall: false, catchNow: false, sway: 0,
        reach: new Float64Array(2), forward: new Float64Array(2), contact: new Float64Array(2), brace: new Float64Array(2),
      };
      r.acc = new Float64Array(N * 3);
      r.walkFeet = [{ x: 0, z: 0 }, { x: 0, z: 0 }];
    }
    const k = r.wk;
    k.dr = clamp((T - 0.15) / 0.7, 0, 1);
    k.nd = Math.max(1, Math.min(HIST - 1, Math.round(lerp(0.03, 0.06, k.dr) / H)));
    k.yaw = heading; k.floor = floorY; k.tf = floorY;
    k.skull = { yaw: heading, pitch: 0, roll: 0, turn: 0, nod: 0, tip: 0, vx: 0, vz: 0 };
    const c = Math.cos(heading), s = Math.sin(heading);
    let h0 = 0;
    for (let j = 0; j < N; j++) {
      const lx = rest[j * 3] - rest[0], ly = rest[j * 3 + 1], lz = rest[j * 3 + 2] - rest[2], o = j * 3;
      P[o] = x + lx * c + lz * s; P[o + 1] = floorY + ly; P[o + 2] = z - lx * s + lz * c;
      Q[o] = P[o]; Q[o + 1] = P[o + 1]; Q[o + 2] = P[o + 2];
      h0 += MASS[j] * ly;
    }
    k.h0 = h0 / MTOT - 0.025;
    k.comOff = h0 / MTOT - rest[13 * 3 + 1];
    k.L1 = r.reach[14]; k.L2 = r.reach[15];
    k.foot = r.reach[16];
    for (let j = 0; j < N; j++) r.im[j] = 1 / MASS[j];
    for (let sd = 0; sd < 2; sd++) { plant(r, sd, 0); k.down[sd] = 1; r.im[LEG[sd][2]] = 0; r.im[LEG[sd][3]] = 0; }
    k.st = 1; k.swing = false; k.u = 0; k.ds = 0.25; k.lt = 1;
    k.steps = 0; k.catches = 0; k.hi = 0; k.sway = 0;
    k.reach.fill(0); k.forward.fill(0); k.contact.fill(0); k.brace.fill(0);
    k.open = 0; k.rear = 0; k.lead = 0; k.replant = false;
    k.list = 0; k.yield = 0; k.sense.fill(0); k.bias.fill(0); k.overrun = 0; k.heel = 0;
    k.remainder = 0; k.rock = 0; k.caught = false; k.turn = 0;
    k.temperature = T; k.blocked = false; k.obstructed = false; k.weight = 0.5;
    for (let i = 0; i < HIST * 4; i += 4) { k.hist[i] = x; k.hist[i + 1] = z; k.hist[i + 2] = 0; k.hist[i + 3] = 0; }
    for (let i = 0; i < 12; i++) k.noise[i] = 0;
    r.seat.mode = ''; r.state = 'walk'; r.t = 0; r.gy = floorY; r.floor = floorY;
    drawStep(r);
    output(r);
    for (let sd = 0; sd < 2; sd++) { const a = LEG[sd][2] * 3; r.walkFeet[sd].x = P[a]; r.walkFeet[sd].z = P[a + 2]; }
  }

  // The heel stays where it landed; only the raised toe rolls down.
  // With roll, it eases there from where it touched (r.wk.from) instead of snapping.
  function plant(r, sd, roll) {
    const k = r.wk, P = r.P, an = LEG[sd][2] * 3, ft = LEG[sd][3] * 3, o = sd * 6;
    let dx = P[ft] - P[an], dz = P[ft + 2] - P[an + 2];
    const l = Math.hypot(dx, dz) || 1, rh = r.rest[an + 1] - r.rest[ft + 1];
    const run = Math.sqrt(Math.max(1e-6, k.foot * k.foot - rh * rh));
    dx /= l; dz /= l;
    k.anc[o + 3] = P[an] + dx * run; k.anc[o + 4] = k.tf + RAD[16]; k.anc[o + 5] = P[an + 2] + dz * run;
    k.anc[o] = P[an]; k.anc[o + 1] = k.anc[o + 4] + rh; k.anc[o + 2] = P[an + 2];
    for (let i = 0; i < 3; i++) { k.from[o + i] = P[an + i]; k.from[o + 3 + i] = P[ft + i]; }
    k.fyaw[sd] = Math.atan2(dx, dz);
    if (!roll) for (let i = 0; i < 6; i++) k.from[o + i] = k.anc[o + i];
  }

  // Per step: its timing, width, aim error, lift, landing and toe-out.
  function drawStep(r) {
    const k = r.wk, d = k.dr;
    const g = () => (rand(r) + rand(r) + rand(r) - 1.5) * 1.15;
    k.W = lerp(0.17, 0.27, d) * (0.8 + 0.4 * rand(r));
    k.ex = g() * lerp(0.012, 0.06, d); k.ez = g() * lerp(0.015, 0.07, d);
    k.clear = lerp(0.075, 0.05, d) * (0.7 + 0.6 * rand(r));
    k.peak = 0.26 + 0.14 * rand(r);
    k.land = lerp(-0.26, -0.13, d) * (0.6 + 0.8 * rand(r));
    k.toe = lerp(0.06, 0.2, d) * (0.6 + 0.8 * rand(r));
    k.durK = 1 + (rand(r) - 0.5) * lerp(0.12, 0.58, d);
    k.dsN = lerp(0.05, 0.1, d) * (0.7 + 0.6 * rand(r));
  }

  // Slow wandering values: 0 sway x, 1 sway z, 2 heading, 3 lean, 4 roll, 5 head; target in i + 6.
  function wander(r, k) {
    const n = k.noise;
    k.sway -= H;
    if (k.sway <= 0) {
      k.sway = 0.25 + 0.5 * rand(r);
      n[6 + ((rand(r) * 6) | 0)] = (rand(r) - 0.5) * 2;
    }
    for (let i = 0; i < 6; i++) n[i] += (n[i + 6] - n[i]) * H * 1.3;
  }

  // Muscle on joint j toward r.T[j], with the reaction on joint a.
  function pull(r, j, a, w, zeta, gff) {
    const P = r.P, Q = r.Q, T = r.T, A = r.acc, o = j * 3, p = a * 3;
    const kp = w * w, kd = 2 * zeta * w, ratio = r.im[a] > 0 ? MASS[j] / MASS[a] : 0;
    for (let i = 0; i < 3; i++) {
      const v = (P[o + i] - Q[o + i] - P[p + i] + Q[p + i]) / H;
      const acc = clamp(kp * (T[o + i] - P[o + i]) - kd * v + (i === 1 ? G * gff : 0), -ACC_MAX, ACC_MAX);
      A[o + i] += acc; A[p + i] -= acc * ratio;
    }
  }

  // R (row-major at o) applied to the rest offset from joint a to joint b, put at (x, y, z) + it.
  function aim(r, R, o, a, b, x, y, z) {
    const rest = r.rest, T = r.T;
    const ox = rest[b * 3] - rest[a * 3], oy = rest[b * 3 + 1] - rest[a * 3 + 1], oz = rest[b * 3 + 2] - rest[a * 3 + 2];
    T[b * 3] = x + R[o] * ox + R[o + 1] * oy + R[o + 2] * oz;
    T[b * 3 + 1] = y + R[o + 3] * ox + R[o + 4] * oy + R[o + 5] * oz;
    T[b * 3 + 2] = z + R[o + 6] * ox + R[o + 7] * oy + R[o + 8] * oz;
  }

  // Knee target of a two-bone leg from hip h to the ankle's target, bending toward (fx, fz).
  function kneeAt(r, kn, h, an, fx, fz) {
    const k = r.wk, P = r.P, T = r.T, L1 = k.L1, L2 = k.L2;
    const hx = P[h * 3], hy = P[h * 3 + 1], hz = P[h * 3 + 2];
    let dx = T[an * 3] - hx, dy = T[an * 3 + 1] - hy, dz = T[an * 3 + 2] - hz;
    let d = Math.hypot(dx, dy, dz) || 1e-6;
    dx /= d; dy /= d; dz /= d;
    d = Math.min(d, 0.995 * (L1 + L2));
    const along = (L1 * L1 - L2 * L2 + d * d) / (2 * d), up = Math.sqrt(Math.max(0, L1 * L1 - along * along));
    let bx = fx, by = 0, bz = fz;
    const dp = bx * dx + by * dy + bz * dz;
    bx -= dp * dx; by -= dp * dy; bz -= dp * dz;
    const bl = Math.hypot(bx, by, bz) || 1;
    T[kn * 3] = hx + dx * along + bx / bl * up;
    T[kn * 3 + 1] = hy + dy * along + by / bl * up;
    T[kn * 3 + 2] = hz + dz * along + bz / bl * up;
  }

  function pinFeet(r) {
    const k = r.wk, P = r.P, Q = r.Q;
    const e = smooth(k.lt / 0.09);
    for (let sd = 0; sd < 2; sd++) {
      if (!k.down[sd]) continue;
      const roll = sd === k.st ? e : 1;
      for (let q = 0; q < 2; q++) {
        const j = LEG[sd][2 + q] * 3, o = sd * 6 + q * 3;
        for (let i = 0; i < 3; i++) { P[j + i] = lerp(k.from[o + i], k.anc[o + i], roll); Q[j + i] = P[j + i]; }
      }
    }
  }

  // Only a forced depenetration moves the whole frame of reference. Translate
  // the history too: a wall correction is not an impulse from the ground.
  function displace(r, dx, dz) {
    const k = r.wk;
    for (let i = 0; i < N * 3; i += 3) {
      r.P[i] += dx; r.P[i + 2] += dz; r.Q[i] += dx; r.Q[i + 2] += dz;
    }
    for (let i = 0; i < 12; i += 3) {
      k.anc[i] += dx; k.anc[i + 2] += dz; k.from[i] += dx; k.from[i + 2] += dz;
      if (i < 6) { k.lift[i] += dx; k.lift[i + 2] += dz; }
    }
    k.tgt[0] += dx; k.tgt[1] += dz;
    for (let i = 0; i < HIST * 4; i += 4) { k.hist[i] += dx; k.hist[i + 1] += dz; }
  }

  // Query the building for a supported landing, not for every joint in every
  // constraint iteration. An obstructed foot stays on its side of the gap.
  function landing(r, world, tx, tz) {
    // Sweep only the change in the aim, then check the whole path once more
    // before committing the landing (the aim may have curved around a corner).
    const k = r.wk, final = k.u + H / k.dur >= 0.8;
    const x = final ? k.lift[0] : k.tgt[0], z = final ? k.lift[2] : k.tgt[1];
    let span = world.footSpan ? world.footSpan(x, z, tx, tz) : 1;
    if (span < 1) {
      // A diagonal stride can hit a wall almost immediately. Retain
      // the travel along it instead of pinning both feet behind the hips.
      // Sweep the revised aim too: a gap isn't a surface to slide along.
      k.blocked = true; k.obstructed = true;
      const q = world.push(tx, k.floor + 0.11, tz, 0.19 + 0.09);
      const dx = q[0] - tx, dz = q[1] - tz;
      if (Math.hypot(dx, dz) < 0.45 && dx * (tx - x) + dz * (tz - z) < 0) {
        tx += dx; tz += dz;
        span = world.footSpan(x, z, tx, tz);
      }
    }
    if (world.footSpan && k.heel > 0.05) {
      // The heel leads a backstep. A supported ankle can still leave
      // the back of the sole over a trench. Sweep that edge as well.
      const hx = 0.09 * Math.sin(k.yaw), hz = 0.09 * Math.cos(k.yaw);
      span = Math.min(span, world.footSpan(x - hx, z - hz, tx - hx, tz - hz));
    }
    tx = lerp(x, tx, span); tz = lerp(z, tz, span);
    world.ground(tx, k.floor + 0.3, tz, k.g);
    if (span < 1) k.blocked = true;
    if (Math.abs(k.g[0] - k.floor) <= 0.3) {
      k.tgt[0] = tx; k.tgt[1] = tz; k.tf = k.g[0];
    } else k.blocked = true;
  }

  // The torso cylinder alone misses an outstretched arm or a bowed head.
  // Only probe individual joints when something is within arm's reach.
  function wallContacts(r, world) {
    const P = r.P, Q = r.Q;
    const near = world.push(P[0], P[1], P[2], 0.88);
    if (Math.abs(near[0] - P[0]) + Math.abs(near[1] - P[2]) < 1e-6) return;
    // The knee and bowed swing path can brush a wall even when the straight
    // landing path is clear. Keep the toe with its ankle, never move a plant.
    const free = r.wk.swing ? LEG[1 - r.wk.st][2] : -1;
    for (let j = CHE; j < N; j++) {
      if (j > 12 && j !== LEG[0][1] && j !== LEG[1][1] && j !== free) continue;
      const o = j * 3, rad = j === free ? 0.19 : RAD[j] + 0.035;
      const q = world.push(P[o], P[o + 1], P[o + 2], rad);
      const dx = q[0] - P[o], dz = q[1] - P[o + 2];
      // Large corrections (player, re-formed building) belong to the whole
      // body, and must pass the swept floor check before moving any limb.
      if (Math.abs(dx) + Math.abs(dz) < 1e-6 || Math.hypot(dx, dz) > 0.15) continue;
      // Stop driving an arm into a solid surface. Let the load build
      // across contacts, then gradually free that side when it clears.
      if (j >= 5 && j <= 12) {
        const sd = j < 9 ? 0 : 1;
        r.wk.contact[sd] = Math.min(1, r.wk.contact[sd] + Math.hypot(dx, dz) / 0.04);
      }
      P[o] += dx; P[o + 2] += dz;
      Q[o] += 0.5 * dx; Q[o + 2] += 0.5 * dz;
      if (j === free) {
        P[o + 3] += dx; P[o + 5] += dz;
        Q[o + 3] += 0.5 * dx; Q[o + 5] += 0.5 * dz;
      }
    }
  }

  function supportPressure(k, so, oo, wx, wz) {
    // Choose a point on the planted shoe(s). Alternate between finding
    // the forefoot roll and the load split. Each iterate is a convex mix
    // of real contacts, even when their forward axes disagree in a turn.
    const ax = k.anc[so], az = k.anc[so + 2];
    const bx = k.anc[oo], bz = k.anc[oo + 2];
    const adx = k.anc[so + 3] - ax, adz = k.anc[so + 5] - az;
    const bdx = k.anc[oo + 3] - bx, bdz = k.anc[oo + 5] - bz;
    let px = ax, pz = az, weight = 0;
    for (let i = 0; i < (k.swing ? 1 : 3); i++) {
      const x = lerp(ax, bx, weight), z = lerp(az, bz, weight);
      const dx = lerp(adx, bdx, weight), dz = lerp(adz, bdz, weight);
      const roll = clamp(((wx - x) * dx + (wz - z) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      px = ax + roll * adx; pz = az + roll * adz;
      if (!k.swing) {
        const sx = bx + roll * bdx - px, sz = bz + roll * bdz - pz;
        weight = clamp(((wx - px) * sx + (wz - pz) * sz) / (sx * sx + sz * sz || 1), 0, 1);
        px += weight * sx; pz += weight * sz;
      }
    }
    k.weight = weight;
    const radius = Math.min(1, 0.048 / (Math.hypot(wx - px, wz - pz) || 1));
    px += (wx - px) * radius; pz += (wz - pz) * radius;
    k.px = px; k.pz = pz;
  }

  function walkSub(r, world, inp) {
    const P = r.P, Q = r.Q, T = r.T, A = r.acc, k = r.wk, im = r.im, R = k.R, d = k.dr;
    const ask = clamp(inp && Number.isFinite(inp.speed) ? inp.speed : 0.8, 0, WALK_MAX);
    const goal = inp && Number.isFinite(inp.goal) ? inp.goal : k.yaw;
    wander(r, k);
    // Correlated error persists across footfalls. Side and pace, attention
    // (slower), transfer of load and each arm have their own innovations.
    // Keep the actual momentum for the protective reflexes below.
    const sense = k.sense;
    for (let i = 0; i < sense.length; i++) {
      const rate = i === 2 ? 1.1 : 5;
      k.bias[i] += (rand(r) - 0.5) * Math.sqrt(24 * H * rate) - rate * H * k.bias[i];
      sense[i] += (k.bias[i] - sense[i]) * H * 12;
    }
    k.lt += H;

    // Centre of mass now, and as he perceives it, a moment late.
    let cx = 0, cy = 0, cz = 0, vx = 0, vy = 0, vz = 0;
    for (let j = 0; j < N; j++) {
      const o = j * 3, m = MASS[j];
      cx += m * P[o]; cy += m * P[o + 1]; cz += m * P[o + 2];
      vx += m * (P[o] - Q[o]); vy += m * (P[o + 1] - Q[o + 1]); vz += m * (P[o + 2] - Q[o + 2]);
    }
    cx /= MTOT; cy /= MTOT; cz /= MTOT; vx /= MTOT * H; vy /= MTOT * H; vz /= MTOT * H;
    const hs = k.hist;
    k.hi = (k.hi + 1) % HIST;
    hs[k.hi * 4] = cx; hs[k.hi * 4 + 1] = cz; hs[k.hi * 4 + 2] = vx; hs[k.hi * 4 + 3] = vz;
    const lag = Math.round(clamp(k.nd + d * (1 + 2.5 * sense[2]), 2, 14));
    const old = ((k.hi - lag + HIST) % HIST) * 4;
    const dvx = hs[old + 2], dvz = hs[old + 3];
    const dcx = hs[old] + dvx * lag * H, dcz = hs[old + 1] + dvz * lag * H;
    const hgt = Math.max(0.6, cy - k.floor), om = Math.sqrt(G / hgt);
    const capX = dcx + dvx / om, capZ = dcz + dvz / om;

    // Heading eases toward the goal, wandering with drink.
    const want = wrapA(goal + k.noise[2] * lerp(0.03, 0.42, d));
    const turnErr = wrapA(want - k.yaw);
    // Don't keep changing his mind at the antipode as he starts a reversal.
    const turn = Math.abs(turnErr) > 2.8 && Math.abs(k.turn) > 0.1 ? Math.sign(k.turn) * PI : turnErr;
    k.turn += clamp(4 * turn - k.turn, -6 * H, 6 * H);
    k.turn = clamp(k.turn, -1.45, 1.45);
    // Two planted feet resist yaw. Let the next landing turn the base
    // before the shoulders pull the hips off both shoes.
    const pivot = !k.swing && k.steps ? 1 - 0.8 * smooth(k.lt / 0.16) : 1;
    k.yaw = wrapA(k.yaw + k.turn * pivot * H);
    const fx = Math.sin(k.yaw), fz = Math.cos(k.yaw), rx = fz, rz = -fx;
    // He slows into a turn: going on fast while swinging round would throw him outward.
    const speed = k.blocked ? 0 : ask * clamp(Math.cos(turnErr), 0.08, 1);
    const unsteady = d * Math.min(1, speed * 2);

    // Mistrust the velocity estimate during a save: ankle pressure and
    // push-off are noisy, but the protective reflex can still brake.
    const error = d * smooth(speed / 0.2) * (1 - smooth((speed - 0.6) / 0.75)) *
      clamp(0.82 + 0.38 * sense[2], 0.3, 1.7) * (1 - 0.85 * Math.max(k.yield, k.heel));
    const sideError = error * clamp(0.28 * sense[0], -0.95, 0.95);
    const paceError = error * clamp((0.18 + 0.26 * speed) * sense[1], -0.9, 0.9);

    const side = vx * rx + vz * rz;
    const advancing = vx * fx + vz * fz;
    const along = dvx * fx + dvz * fz, across = dvx * rx + dvz * rz;
    // Once the heel rolls down choose the leg carrying the fall. If the
    // new foot missed and the mass is leaving the old foot on its far side,
    // the new leg needs to reach again, not swap blindly.
    if (!k.swing && k.steps && !k.replant && k.lt >= 0.07 && speed > 0.08) {
      const a = 6 * k.st, b = 6 - a, sign = SGN[k.st];
      const load = ((cx - k.anc[b]) * rx + (cz - k.anc[b + 2]) * rz) * sign;
      const edge = ((cx - k.anc[a]) * rx + (cz - k.anc[a + 2]) * rz) * sign;
      const escape = edge + sign * side / om;
      if (Math.abs(load) < 0.14 && (escape > 0.115 || (load < 0.065 && load + sign * side / om < -0.04)) &&
        Math.abs(k.anc[a + 1] - k.anc[b + 1]) < 0.01) {
        k.st = 1 - k.st; k.ds = 0.06; k.replant = true;
      }
    }
    const st = k.st, sw = 1 - st, so = st * 6, oo = sw * 6;
    const fcx = (k.anc[so] + k.anc[so + 3]) / 2, fcz = (k.anc[so + 2] + k.anc[so + 5]) / 2;
    const ocx = (k.anc[oo] + k.anc[oo + 3]) / 2, ocz = (k.anc[oo + 2] + k.anc[oo + 5]) / 2;
    const mx = (fcx + ocx) / 2, mz = (fcz + ocz) / 2;
    // Stance-relative distance and velocity, positive toward the free leg.
    const lateral = ((cx - fcx) * rx + (cz - fcz) * rz) * SGN[sw];
    const closing = side * SGN[sw];
    const capture = lateral + closing / om;
    const forward = (cx - fcx) * fx + (cz - fcz) * fz;
    // Plan in the frame of the loaded shoe. At the start of single support
    // the capture point must lie just inside that shoe; it then diverges
    // toward the other foot. For alternating steps of width w and period T,
    // that offset is w/(1 + exp(omega*T)).
    const sgn = SGN[sw];
    const moving = ask > 0.08 && !k.blocked;
    const period = clamp((0.57 - 0.22 * speed - 0.09 * Math.abs(k.turn)) * k.durK, 0.27, 0.65);
    const width = clamp(k.W + k.ex, STEP_GAP, STEP_WIDE);
    const remain = k.swing ? k.dur * (1 - k.u) : period;
    const offset = width / (1 + Math.exp(om * (period + k.dsN)));
    const advance = smooth((speed - 0.5) / 0.6);
    // As the landing commits, carry the pelvis over the actual landing
    // line, not an assumed symmetric stride. Leave a small margin so the
    // incoming heel arrests rather than chases the passing mass.
    const line = ((k.tgt[0] - fcx) * rx + (k.tgt[1] - fcz) * rz) * sgn;
    const projected = k.swing ? lerp(width, line, smooth(k.u / 0.5)) : width;
    const target = k.swing ? (projected - offset) * Math.exp(-om * remain) : offset;
    const miss = moving ? target - capture : ((mx - cx) * rx + (mz - cz) * rz - side / om) * sgn;
    // The trailing leg can drive through its toes. Match the passing
    // speed, including energy recovered when the bent knee extends.
    const trail = (cx - ocx) * fx + (cz - ocz) * fz;
    const push = smooth(((k.swing ? forward : Math.max(forward, trail)) + 0.06) / 0.18);
    const travel = speed - paceError;
    // A rising foothold also costs work against gravity. Estimate the
    // uphill component along the path from the two actual footholds.
    const rise = k.swing ? k.tf - k.floor : k.anc[so + 1] - k.anc[oo + 1];
    const strideX = k.swing ? k.tgt[0] - k.anc[so] : k.anc[so] - k.anc[oo];
    const strideZ = k.swing ? k.tgt[1] - k.anc[so + 2] : k.anc[so + 2] - k.anc[oo + 2];
    const grade = rise * (strideX * fx + strideZ * fz) / Math.max(0.04, strideX * strideX + strideZ * strideZ);
    const uphill = moving ? G * clamp(grade, 0, 0.25) : 0;
    const drive = 6 * (travel - along) + speed * push + uphill;
    const steer = sgn * (24 * miss - 3 * closing) - 3 * sideError + k.turn * speed;
    const wx = cx - (drive * fx + steer * rx) / (om * om);
    const wz = cz - (drive * fz + steer * rz) / (om * om);
    supportPressure(k, so, oo, wx, wz);
    const px = k.px, pz = k.pz, weight = k.weight;
    // Spend the remaining request on shear through the planted leg.
    // It can steer across its line of action, but loses the leverage
    // to pull directly back once the weight has travelled past the sole.
    const dxp = cx - px, dzp = cz - pz, distance = Math.hypot(dxp, dzp);
    const lever = 1 - smooth((distance - 0.04) / 0.12);
    const leg = om * om * (0.18 + 0.82 * lever);
    const hip = Math.min(om * om, 3.6 / (Math.hypot(px - wx, pz - wz) || 1));
    const hx = hip * (px - wx), hz = hip * (pz - wz);
    const normal = Math.min(0, hx * dxp + hz * dzp) / (distance * distance || 1);
    const axial = leg - (1 - lever) * normal;
    let sax = axial * dxp + hx, saz = axial * dzp + hz;
    // The rear foot has to stop the mass, not just reach the floor.
    // Keep the brace while the hips are still travelling through it.
    const behind = (lerp(fcx, ocx, weight) - capX) * fx + (lerp(fcz, ocz, weight) - capZ) * fz;
    const retreat = smooth((-along - 0.06) / 0.25);
    const heel = Math.max(smooth((behind - 0.04) / 0.13), k.heel) * retreat;
    k.heel += (heel - k.heel) * H * (heel > k.heel ? 10 : 4);
    // The hip takes the brake first. Let the rib cage catch up and the
    // loaded knee absorb the return instead of rebounding at heel strike.
    k.open += (k.heel - k.open) * H * (k.open < k.heel ? 9 : 5);
    const cushion = Math.max(k.open, smooth((behind - 0.01) / 0.2) * smooth((0.25 - along) / 0.3));
    k.overrun = Math.max(along - speed, k.overrun * (1 - 2 * H));
    // A foot change reverses the raw support offset immediately, but not his
    // momentum. Follow the part that carries him past the edge of that foot.
    const edge = (capX - px) * rx + (capZ - pz) * rz;
    const loss = Math.sign(edge) * smooth((Math.abs(edge) - 0.15) / 0.21) * smooth(Math.abs(across) / 0.47);
    k.list += (loss - k.list) * H * (Math.abs(loss) > Math.abs(k.list) ? 10 : 3);
    // Let the knees give under the catch rather than snapping straight at heel strike.
    k.yield += (Math.abs(k.list) - k.yield) * H * 6;
    // A mistaken sense of vertical loads the trunk before the legs
    // correct. Oppose the roll at the pelvis, not with a net shove.
    const drift = clamp(0.42 * across - sideError * smooth(Math.abs(sideError) / 0.55), -1, 1);
    const give = smooth((Math.abs(drift) - 0.23) / 0.65);
    // As high as a planted leg, nearly straight, can hold his hips.
    let hc = -1e9;
    for (let sd = 0; sd < 2; sd++) {
      if (!k.down[sd]) continue;
      const hp = LEG[sd][0] * 3, o = sd * 6, reach = 0.96 * (k.L1 + k.L2);
      const dx = P[hp] - k.anc[o], dz = P[hp + 2] - k.anc[o + 2], dh = Math.hypot(dx, dz);
      hc = Math.max(hc, k.anc[o + 1] + Math.sqrt(Math.max(0, reach * reach - dh * dh)) + k.comOff);
    }
    // A failed landing can leave both knees extending behind the body.
    // While the next foothold is obstructed, absorb outward velocity
    // through the nearest loaded leg rather than driving it straight.
    if (k.obstructed) {
      const other = !k.swing && Math.hypot(cx - ocx, cz - ocz) < Math.hypot(cx - fcx, cz - fcz);
      const dx = cx - (other ? ocx : fcx), dz = cz - (other ? ocz : fcz);
      const span = Math.hypot(dx, dz) || 1, extension = (vx * dx + vz * dz) / span;
      const tension = smooth((span - 0.24) / 0.14) * clamp(14 * extension + 24 * (span - 0.24), 0, 7);
      sax -= tension * dx / span; saz -= tension * dz / span;
    }
    // The loaded knee flexes as its heel accepts the moving body, then
    // extends under the passing hips. This is a length/velocity response,
    // not a bob clock: standing flat on two feet contributes no stroke.
    const motion = Math.hypot(advancing, side);
    const loading = moving ? 1 : smooth(motion / 0.2);
    const compression = k.swing ? 0 : loading * smooth((motion + Math.hypot(fcx - ocx, fcz - ocz)) / 0.65);
    hc = Math.min(hc, k.floor + k.h0 - 0.02 * speed - 0.065 * k.yield - 0.042 * give - 0.075 * cushion);
    const ay = Math.max(-G, 150 * (hc - 0.075 * compression - cy) - 20 * vy);
    A.fill(0);
    const lift = MTOT / MROOT;
    for (let i = 0; i < SUPPORT.length; i++) {
      const o = SUPPORT[i] * 3;
      A[o] = sax * lift; A[o + 1] = (G + ay) * lift; A[o + 2] = saz * lift;
    }

    // Time to the first unsupported edge, accounting for the direction
    // of travel. Lift the light foot as the capture point crosses the instep.
    const lead = (0.24 - Math.sign(advancing) * forward) / Math.max(0.08, Math.abs(advancing));
    const cross = (width - Math.sign(closing) * lateral) / Math.max(0.08, Math.abs(closing));
    const horizon = Math.min(lead, cross);
    if (!k.swing) {
      k.ds -= H;
      const off = Math.hypot(capX - mx, capZ - mz);
      const pivoting = Math.abs(wrapA(k.yaw - k.fyaw[st])) > 0.35 || Math.abs(wrapA(k.yaw - k.fyaw[sw])) > 0.35;
      // Use the passing mass, not a dwell timer: the leading foot must
      // be near enough now or at the end of the next push-off.
      const passing = lateral + closing * 0.16;
      const ready = Math.abs(passing - offset) < 0.095;
      const urgent = horizon < period || Math.abs(capture) > 0.22 || k.heel > 0.12;
      if (k.ds <= 0 && (ready || (urgent && lateral < 0.18) || !moving) && (moving || off > 0.19 || pivoting)) {
        k.obstructed = false;
        k.swing = true; k.u = 0; k.cut = false; k.down[sw] = 0;
        im[LEG[sw][2]] = 1 / MASS[LEG[sw][2]]; im[LEG[sw][3]] = 1 / MASS[LEG[sw][3]];
        for (let i = 0; i < 3; i++) { k.lift[i] = P[LEG[sw][2] * 3 + i]; k.lift[3 + i] = P[LEG[sw][3] * 3 + i]; }
        k.lfloor = k.lift[1] - r.rest[LEG[sw][2] * 3 + 1]; k.tf = k.lfloor;
        k.dur = clamp(Math.min(period, horizon), 0.255, 0.65);
        k.lp = 0.25;
        k.tgt[0] = k.lift[0]; k.tgt[1] = k.lift[2];
      }
    }
    if (k.swing) {
      k.u += H / k.dur;
      const rem = Math.max(0, (1 - k.u) * k.dur);
      const sa0 = LEG[st][2] * 3, sx = P[sa0], sz = P[sa0 + 2];
      if (k.u < 0.8) {
        // Predict the landing from the same push as the body. Put the
        // next sole past the moving weight, allowing for travel on the
        // following step, and keep the lateral capture margin inside it.
        const dt = Math.min(0.12, rem), t = dt * (rem - 0.5 * dt);
        const footX = cx + vx * rem + sax * t, footZ = cz + vz * rem + saz * t;
        const stride = speed * (period + k.dsN) / Math.expm1(om * (period + k.dsN));
        let fore = (footX - sx) * fx + (footZ - sz) * fz + advancing / om - stride * (1 - k.heel) - 0.08 + k.ez * unsteady;
        const shift = ((footX - sx) * rx + (footZ - sz) * rz) * sgn;
        // Read the approaching hip as well as the foot. Room under the
        // leading shoulder matters on a lurch, but a long step consumes
        // that reach in the direction of travel.
        const tilt = ((P[6] - P[0]) * rx + (P[8] - P[2]) * rz) * sgn;
        const spread = smooth((Math.abs(tilt) - 0.035) / 0.07) * (1 - advance);
        const entry = clamp(offset + closing * 0.16 + tilt + k.ex * d, 0, 0.14 - 0.07 * advance);
        const base = STEP_GAP + spread * (k.W - 0.04);
        const lat = sgn * clamp(shift + entry, base, STEP_WIDE - 0.18 * advance);
        const reach = 0.57, dl = Math.hypot(lat, fore);
        // Cut early without skipping a piece of the arc or dropping the foot.
        const struck = Math.abs(side - across) > 0.55;
        const late = horizon < rem * 0.75 || dl > reach || k.heel > 0.38;
        if (!k.cut && (struck || (late && k.u > 0.2)) && k.u < 0.65 && rem > CATCH_DOWN) {
          const left = Math.max(CATCH_DOWN, rem * 0.56, 0.28 - k.u * k.dur);
          if (left < rem) {
            k.cut = true; k.catches++; k.catchNow = true;
            k.dur = left / (1 - k.u);
          }
        }
        if (dl > reach) {
          // Sideways matters more: a foot that can't get out under a sideways fall loses him.
          fore = Math.sign(fore) * Math.sqrt(Math.max(0, reach * reach - lat * lat));
        }
        const tx = sx + rx * lat + fx * fore, tz = sz + rz * lat + fz * fore;
        const track = k.u < 0.1 ? 1 : H * 20;
        const x = lerp(k.tgt[0], tx, track), z = lerp(k.tgt[1], tz, track);
        landing(r, world, x, z);
      }
      // The swing: a minimum-jerk glide, bowed round the stance ankle, lifted with no
      // downward speed left at touchdown; the heel lands first, toes up.
      const u = clamp(k.u, 0, 1), s = minJerk(u);
      const an = LEG[sw][2], ft = LEG[sw][3];
      let ax = lerp(k.lift[0], k.tgt[0], s), az = lerp(k.lift[2], k.tgt[1], s);
      const lat = (ax - sx) * rx + (az - sz) * rz;
      if (lat * sgn < STEP_GAP) { const push = (STEP_GAP - lat * sgn) * sgn * Math.sin(PI * u); ax += rx * push; az += rz * push; }
      const m = 2 * k.peak / (1 - k.peak);
      const arc = Math.pow(u, m) * (1 - u) * (1 - u) / (Math.pow(k.peak, m) * (1 - k.peak) * (1 - k.peak));
      const base = lerp(k.lift[1] - k.lfloor, r.rest[an * 3 + 1], smooth(u / 0.5));
      const pitch = lerp(k.lp, k.land, smooth(u / 0.8));
      T[an * 3] = ax; T[an * 3 + 1] = lerp(k.lfloor, k.tf, s) + base + k.clear * arc; T[an * 3 + 2] = az;
      euler(R, 36, k.yaw + sgn * k.toe, pitch, 0);
      aim(r, R, 36, an, ft, T[an * 3], T[an * 3 + 1], T[an * 3 + 2]);
      kneeAt(r, LEG[sw][1], LEG[sw][0], an, fx + rx * sgn * 0.12, fz + rz * sgn * 0.12);
      pull(r, an, LEG[sw][1], 26, 0.9, 1);
      pull(r, ft, an, 26, 0.9, 1);
      pull(r, LEG[sw][1], LEG[sw][0], 18, 0.85, 1);
    }
    for (let sd = 0; sd < 2; sd++) {
      if (!k.down[sd]) continue;
      const an = LEG[sd][2] * 3;
      T[an] = P[an]; T[an + 1] = P[an + 1]; T[an + 2] = P[an + 2];
      kneeAt(r, LEG[sd][1], LEG[sd][0], LEG[sd][2], fx + rx * SGN[sd] * 0.12, fz + rz * SGN[sd] * 0.12);
      pull(r, LEG[sd][1], LEG[sd][0], 12, 0.9, 0);
    }

    // Posture: hips turned to his heading, the trunk leaning and rolling with drink, the head
    // bowed; arms hang loose and swing against the legs, out wider when he is off balance.
    const rock = clamp((cx - px) * fx + (cz - pz) * fz, -0.2, 0.2);
    // The centre of pressure can swap feet abruptly. Let the back follow the load.
    k.rock += (rock - k.rock) * 7 * H;
    const slump = lerp(0.04, 0.14, d) + 0.04 * speed + k.noise[3] * lerp(0.02, 0.13, d) + k.rock * d + 0.12 * k.yield;
    // A foot can rock back without losing support. Engage the upper
    // body only when retreating mass runs past the last planted heel.
    const heelSt = (cx - k.anc[so]) * fx + (cz - k.anc[so + 2]) * fz;
    const heelSw = (cx - k.anc[oo]) * fx + (cz - k.anc[oo + 2]) * fz;
    const margin = k.swing ? heelSt : Math.max(heelSt, heelSw);
    const escape = -margin - advancing / om;
    const hipRetreat = ((Q[0] - P[0]) * fx + (Q[2] - P[2]) * fz) / H;
    const lossBack = smooth((escape - 0.045) / 0.10) * smooth((-advancing - 0.14) / 0.24) *
      smooth((hipRetreat - 0.12) / 0.28);
    const chest = (P[6] - cx) * fx + (P[8] - cz) * fz;
    const backward = ((Q[6] - P[6]) * fx + (Q[8] - P[8]) * fz) / H;
    const overHeel = smooth((backward / om - margin - chest) / 0.18);
    const trunk = Math.max(lossBack, k.rear * overHeel * smooth((-advancing + 0.05) / 0.3));
    k.rear += H * (trunk - k.rear) * (trunk > k.rear ? 12 : 5);
    // Ignore brief estimates on the heels during an ordinary shuffle.
    const caught = smooth((k.rear - 0.14) / 0.25);
    const lean = slump - lerp(0.38 * k.open, k.rear * (0.23 + 0.19 * overHeel), caught);
    const roll = k.noise[4] * lerp(0.02, 0.16, d) - clamp(drift * 0.38 + k.list * 0.18 + k.turn * 0.08, -0.42, 0.42);
    // Counter-rotate with the actual stride, not a sign flip at heel strike.
    // The shoulders lead a change of direction before the hips come round.
    const right = LEG[0][2] * 3, left = LEG[1][2] * 3;
    const stride = (P[right] - P[left]) * fx + (P[right + 2] - P[left + 2]) * fz;
    const twist = 0.2 * clamp(stride, -0.35, 0.35) + k.turn * 0.045;
    euler(R, 0, k.yaw - twist * 0.5, 0, roll * 0.3);
    euler(R, 9, k.yaw, lean * 0.4, roll * 0.6);
    euler(R, 18, k.yaw + twist, lean, roll);
    // Preserve the existing 5 kg mass trajectory: even a small change to
    // this spring changes future footfalls. It is not the skull rotation.
    euler(R, 27, k.yaw + twist + k.noise[5] * lerp(0.05, 0.3, d), lean + lerp(0.3, 0.45, d) + 0.1 * k.noise[5], roll * 1.5);
    const pX = P[0], pY = P[1], pZ = P[2];
    aim(r, R, 0, PEL, 13, pX, pY, pZ); aim(r, R, 0, PEL, 17, pX, pY, pZ);
    aim(r, R, 9, PEL, WAI, pX, pY, pZ);
    aim(r, R, 18, WAI, CHE, T[3], T[4], T[5]);
    aim(r, R, 18, CHE, NEC, T[6], T[7], T[8]);
    aim(r, R, 18, CHE, 5, T[6], T[7], T[8]); aim(r, R, 18, CHE, 9, T[6], T[7], T[8]);
    aim(r, R, 27, NEC, HEA, T[9], T[10], T[11]);
    pull(r, 13, PEL, 24, 0.9, 0); pull(r, 17, PEL, 24, 0.9, 0);
    pull(r, WAI, PEL, 20, 1, 1);
    // Brace the spine when the chest has travelled too far over the hips.
    const brace = smooth((Math.hypot(P[6] - pX, P[8] - pZ) - 0.13) / 0.12);
    pull(r, CHE, WAI, lerp(17, 15, d) + 4 * brace, 0.9 + 0.1 * brace, 1);
    pull(r, NEC, CHE, 10, 0.7, 1);
    pull(r, 5, CHE, 16, 0.9, 1); pull(r, 9, CHE, 16, 0.9, 1);
    pull(r, HEA, NEC, lerp(8, 6, d), lerp(0.7, 0.6, d), 1);

    // Resist folding at one joint without resisting a lean of the whole back.
    // Spring each towards the line between its neighbours, splitting the
    // reaction between them by bone length so it can't propel the body.
    for (let j = WAI; j <= CHE; j++) {
      const t = r.reach[j] / (r.reach[j] + r.reach[j + 1]);
      for (let i = j * 3; i < j * 3 + 3; i++) {
        const e = lerp(P[i - 3], P[i + 3], t) - P[i];
        const v = (e - (lerp(Q[i - 3], Q[i + 3], t) - Q[i])) / H;
        const force = MASS[j] * clamp(1800 * e + 42 * v, -ACC_MAX, ACC_MAX);
        A[i] += force * im[j];
        A[i - 3] -= force * im[j - 1] * (1 - t);
        A[i + 3] -= force * im[j + 1] * t;
      }
    }
    const couple = 36 * drift;
    A[6] += couple * rx * im[CHE]; A[8] += couple * rz * im[CHE];
    A[0] -= couple * rx * im[PEL]; A[2] -= couple * rz * im[PEL];
    // Predict where the upper body is tipping relative to the hips. A
    // foot across the fall brakes the reaching arm before the roll reverses.
    const tilt = (P[6] - pX) * rx + (P[8] - pZ) * rz;
    const tiltRate = (tilt - (Q[6] - Q[0]) * rx - (Q[8] - Q[2]) * rz) / H;
    // A sudden sideways change reaches the arms before the slower
    // estimate used for step placement. Keep both signs symmetric.
    const impulse = side - across;
    const startle = smooth((Math.abs(impulse) - 0.55) / 0.3);
    const balance = 0.4 * k.list + 4.1 * tilt + 0.25 * tiltRate + 0.57 * across + 0.14 * side +
      0.9 * impulse * startle;
    // The arm on the free side has a head start. Keep that advantage
    // as weight transfers; switching sides at touchdown would make him flap.
    if (heel > k.heel && k.heel < 0.9) {
      const freeSide = SGN[sw] * (1 - 2 * k.weight);
      k.lead += (clamp(0.8 * freeSide - across, -1, 1) - k.lead) * H * 14;
    } else k.lead *= 1 - H;
    let armMoment = 0;
    for (let sd = 0; sd < 2; sd++) {
      const [sh, el, wr, ha] = ARM[sd], ank = LEG[sd][2] * 3;
      k.contact[sd] *= 1 - 5 * H;
      const need = smooth((-SGN[sd] * balance - 0.08) / 0.62) * (1 - k.contact[sd]);
      const rising = need > k.reach[sd];
      const supported = smooth((0.17 + SGN[sd] * edge) / 0.2);
      const release = 1.15 + 1.8 * supported + 1.45 * smooth(SGN[sd] * across / 0.4);
      k.reach[sd] += (need - k.reach[sd]) * H * (rising ? 10 + 12 * startle : release);
      if (rising) k.forward[sd] += (smooth((k.overrun - 0.01) / (0.08 + 0.16 * speed)) - k.forward[sd]) * H * 12;
      const shoulder = sh * 3;
      const falling = ((Q[shoulder] - P[shoulder]) * fx + (Q[shoulder + 2] - P[shoulder + 2]) * fz) / H;
      // Shoulder velocity and the cuff's momentum need not agree, even
      // on a straight step. A plant behind one side unloads that arm first.
      const local = (P[shoulder] - cx) * fx + (P[shoulder + 2] - cz) * fz;
      const wrist = wr * 3;
      const sweep = ((P[wrist] - Q[wrist]) * fx + (P[wrist + 2] - Q[wrist + 2]) * fz) / H;
      const load = sd === st ? 1 - weight : weight;
      const late = falling / om - local - margin;
      const ahead = (P[wrist] - P[shoulder]) * fx + (P[wrist + 2] - P[shoulder + 2]) * fz;
      const reach = smooth((late + 0.07 - 0.04 * sweep - 0.10 * ahead) / 0.22);
      const free = clamp(1 - 2 * load - 0.6 * SGN[sd] * across, -1, 1);
      const lead = lerp(SGN[sd] * k.lead, clamp(free - 0.35 * sweep, -1, 1), caught);
      const forward = lerp(k.heel, reach, caught);
      const off = k.reach[sd] * (1 - forward);
      const spread = (1 - off) * smooth((k.yield - 0.08) / 0.46) * (1 - k.contact[sd]);
      const demand = (forward + (1 - off) * 0.35 * smooth((falling - 0.18) / 0.75)) *
        (1 - k.contact[sd]) * (0.86 + 0.12 * lead + 0.08 * d * sense[4 + sd]);
      const attend = demand > k.brace[sd] ? 17 + 9 * lead : 10 + 4 * lead;
      const braking = smooth((sweep + 0.2) / 1.2);
      // The planted side is slower to lift and keeps the reach until
      // it has actually arrested the shoulder. The free one swings through.
      const response = demand > k.brace[sd] ? 6 + 22 * (1 - load) : 4 + 10 * braking * (1 - load);
      k.brace[sd] += (demand - k.brace[sd]) * H * lerp(attend, response, caught);
      const save = Math.min(1, k.brace[sd]);
      const tone = Math.max(off + 0.55 * spread, save);
      const fore = (P[ank] - pX) * fx + (P[ank + 2] - pZ) * fz;
      // Partly cancel trunk pitch so a relaxed arm hangs under the shoulder.
      const phi = lerp(clamp(-2.05 * fore + 0.5 * lean, -0.52, 0.52) * (1 - off), 1.19 + 0.04 * lead, save);
      const abd = -0.1 + (1.45 + 0.16 * k.forward[sd]) * off + 0.12 * k.noise[4] * SGN[sd] + 0.78 * spread + save * (0.13 - 0.09 * lead);
      euler(R, 36, -SGN[sd] * k.forward[sd] * off * 1.18, -phi, abd * SGN[sd]);
      mul(R, 18, R, 36, R, 9);
      aim(r, R, 9, sh, el, P[sh * 3], P[sh * 3 + 1], P[sh * 3 + 2]);
      // Drive each link from where its parent actually is, not where it
      // wants to be. The shoulder leads; the forearm and mitt trail it.
      euler(R, 36, 0, -0.30 - 0.12 * off, -0.2 * off * SGN[sd]);
      mul(R, 9, R, 36, R, 0);
      aim(r, R, 0, el, wr, P[el * 3], P[el * 3 + 1], P[el * 3 + 2]);
      // Reach long near shoulder height, then yield at the elbow again.
      // The short mitt has its own spring along the moving forearm.
      const stretch = smooth((P[el * 3 + 1] - P[sh * 3 + 1] + 0.25) / 0.22);
      const ratio = r.reach[wr] / r.reach[el], cuff = r.reach[ha] / r.reach[wr];
      for (let j = 0; j < 3; j++) {
        const a = wr * 3 + j, b = el * 3 + j;
        T[a] = lerp(T[a], P[b] + ratio * (P[b] - P[sh * 3 + j]), stretch);
        T[ha * 3 + j] = P[a] + (P[a] - P[b]) * cuff;
      }
      pull(r, el, sh, 7 + tone * 11, 0.75, 0.3 + 0.7 * tone);
      pull(r, wr, el, 7 + tone * 10, 0.72, 0.35 + 0.65 * tone);
      pull(r, ha, wr, 34, 0.8, 0.6 + 0.4 * tone);
      // pull returns linear force at the shoulder, but the force at a
      // distance also turns the arm. Return that roll moment to the trunk.
      for (let j = el; j <= ha; j++) {
        const o = j * 3, a = sh * 3;
        const side = (P[o] - P[a]) * rx + (P[o + 2] - P[a + 2]) * rz;
        armMoment += MASS[j] * (side * A[o + 1] - (P[o + 1] - P[a + 1]) * (A[o] * rx + A[o + 2] * rz));
      }
    }
    const reaction = armMoment / Math.max(0.25, P[7] - pY);
    A[6] += reaction * rx * im[CHE]; A[8] += reaction * rz * im[CHE];
    A[0] -= reaction * rx * im[PEL]; A[2] -= reaction * rz * im[PEL];

    // Move: Verlet with the muscles' and legs' accelerations, then bones, capsules, walls, floor.
    for (let j = 0; j < N; j++) {
      const o = j * 3;
      for (let i = 0; i < 3; i++) {
        const v = (P[o + i] - Q[o + i]) * 0.999;
        Q[o + i] = P[o + i]; P[o + i] += v + (A[o + i] - (i === 1 ? G : 0)) * H * H;
      }
    }
    pinFeet(r);
    const sink = Math.max(cushion, k.yield, give, 0.65 * smooth((0.3 - advancing) / 0.32));
    for (let it = 0; it < 3; it++) {
      solve(r);
      // Keep some flex in the braking knee. A fully straight linkage
      // cannot absorb the heel load; split correction with the free hip.
      if (sink > 0.01) {
        const j = LEG[st][1] * 3;
        const flex = (P[j] - 0.5 * (P[j - 3] + P[j + 3])) * fx +
          (P[j + 2] - 0.5 * (P[j - 1] + P[j + 5])) * fz;
        const bend = Math.max(0, 0.085 * Math.sqrt(sink) - flex) * 0.34;
        const hip = 0.5 * MASS[LEG[st][1]] / MASS[LEG[st][0]];
        P[j] += bend * fx; P[j + 2] += bend * fz;
        P[j - 3] -= bend * fx * hip; P[j - 1] -= bend * fz * hip;
      }
      if (it === 2) apartSelf(r);
      pinFeet(r);
      if (k.swing) {
        // A unilateral sole constraint on lift-off, tightening into a heel
        // contact as the ankle settles. Leave the knee and hip free to yield.
        const guide = smooth(k.u);
        const heel = 0.08 + guide * 0.16 + 0.76 * smooth((k.u - 0.9) * 10);
        const an = LEG[sw][2] * 3;
        for (let i = an; i < an + 6; i++) {
          const strength = i % 3 === 1 ? guide : heel;
          P[i] += (T[i] - P[i]) * strength;
        }
        const floor = lerp(k.lfloor, k.tf, minJerk(k.u));
        P[an + 1] = Math.max(floor + RAD[15], P[an + 1]);
        P[an + 4] = Math.max(floor + RAD[16], P[an + 4]);
      }
    }

    if (k.swing && k.u >= 1) {
      k.swing = false; k.down[sw] = 1; k.st = sw; k.lt = 0; k.floor = k.tf;
      plant(r, sw, 1);
      im[LEG[sw][2]] = 0; im[LEG[sw][3]] = 0;
      k.replant = false; k.steps++; k.footfall = true; k.caught = k.cut; k.weight = 1;
      drawStep(r);
      k.ds = k.dsN;
    }

    wallContacts(r, world);
    const q = world.push(P[0], P[1], P[2], 0.34);
    const dx = q[0] - P[0], dz = q[1] - P[2];
    if (world.floorSpan && world.floorSpan(pX, pZ, q[0], q[1]) < 1) {
      k.blocked = true;
      P[0] = Q[0] = pX; P[2] = Q[2] = pZ;
    } else if (Math.abs(dx) + Math.abs(dz) > 1e-6) {
      // The renderer converts to window space and back. Round-off is not a wall.
      k.blocked = true;
      displace(r, dx, dz);
    }
  }

  function walkStep(r, dt, world, inp) {
    const k = r.wk;
    k.remainder += dt;
    const n = Math.floor(k.remainder / H);
    k.remainder -= n * H;
    k.footfall = false; k.catchNow = false;
    for (let i = 0; i < n; i++) {
      if (k.hi % 12 === 0) k.blocked = false;
      r.t += H; walkSub(r, world, inp); neckStep(r);
    }
    world.ground(r.P[0], r.P[1], r.P[2], k.g);
    r.gy = k.g[0];
    output(r);
    for (let sd = 0; sd < 2; sd++) { const a = LEG[sd][2] * 3; r.walkFeet[sd].x = r.P[a]; r.walkFeet[sd].z = r.P[a + 2]; }
  }

  function step(r, dt, world, inp) {
    if (r.state === 'walk') { walkStep(r, dt, world, inp); return; }
    if (r.wk && r.im[0] !== 1) r.im.fill(1);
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

  const Ragdoll = { NAMES, KEY, create, start, sit, standFromSit, walk, step };
  if (typeof window !== 'undefined') window.Ragdoll = Ragdoll;
  if (typeof module !== 'undefined') module.exports = Ragdoll;
})();
