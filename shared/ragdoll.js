/* People falling and getting up (docs/PEOPLE.md, phase 6): pure and DOM-free; nothing
   allocated per step. A walker who steps off an edge goes limp: his 21 joints become points
   with mass (Verlet at 120 Hz), held at their bone lengths, a stiff trunk, and joint ranges
   (knees and elbows bend one way only), and fall under gravity onto whatever floor is under
   them, sliding off walls and ceilings. His limbs, trunk and head are capsules that never
   pass through one another. Once he lies still he stays down a moment, then gets
   up the way his body lies: face down he pushes up onto hands and knees, kneels, puts one
   foot forward and stands; on his back or side he rolls onto his front first; sitting or
   crouched he squats and stands. Getting up is the same points pulled toward a moving
   target pose, so floors and walls still stop them, and every rise is timed and shaped a
   little differently.

   Ragdoll.create(recipe, seed) → r. Ragdoll.start(r, w, floorY, trip) takes a Stride walker's
   pose and momentum; trip > 0 trips him where he stands (the feet stop, the body goes on
   over them, about trip m/s more at the head). Ragdoll.step(r, dt, world) moves it;
   world.ground(x, y, z, out) writes the floor under (x, z) below height y into out[0] and the
   ceiling into out[1]; world.push(x, y, z, rad) returns [x, z], a ball at that height pushed
   out of the walls.
   r.state: 'fall', 'lie' (stunned), 'rise', then 'up' (r.ax, r.az, r.ayaw, r.floor: where and
   which way he stands; Stride.reset(w, r.ax, r.az, r.ayaw) takes over); back to 'fall' if the
   floor goes from under him while he lies or gets up. r.way: how he gets
   up, from how he lay ('prone', 'back', 'side' or 'upright'). r.impact: the
   hardest landing speed of the last step (m/s). Figure.place(recipe, r.x, r.y, r.z, 0, out,
   r.pose) draws him. */
(function () {
  'use strict';

  const PI = Math.PI, G = 9.81, H = 1 / 120;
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
  // Each joint's ball: how far its flesh and plush reach (fur included).
  const RAD = [0.13, 0.13, 0.14, 0.07, 0.11, 0.08, 0.065, 0.055, 0.06, 0.08, 0.065, 0.055, 0.06,
    0.09, 0.075, 0.06, 0.05, 0.09, 0.075, 0.06, 0.05];
  // Bones whose middles also meet the floor (long ones: trunk, thighs, shins, arms).
  const MID = [PEL, CHE, 13, 14, 14, 15, 17, 18, 18, 19, 5, 6, 6, 7, 9, 10, 10, 11];
  // His own body as capsules [a, b, radius, part] (plush core, no fur), kept out of each other
  // part against part: trunk (spine, shoulder yoke, both flanks), head, each arm, each leg.
  const SEG = [
    PEL, WAI, 0.13, 0, WAI, CHE, 0.14, 0, CHE, NEC, 0.10, 0, NEC, HEA, 0.08, 0, 5, 9, 0.11, 0, 5, 13, 0.08, 0, 9, 17, 0.08, 0,
    HEA, HEA, 0.075, 5, // small enough that the head still bows past the shoulder yoke
    5, 6, 0.055, 1, 6, 7, 0.046, 1, 7, 8, 0.056, 1,
    9, 10, 0.055, 2, 10, 11, 0.046, 2, 11, 12, 0.056, 2,
    13, 14, 0.078, 3, 14, 15, 0.06, 3, 15, 16, 0.055, 3,
    17, 18, 0.078, 4, 18, 19, 0.06, 4, 19, 20, 0.055, 4,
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

  /* ---------- poses to get up through ----------
     y, z: pelvis height over the floor and forward of where he lay; pitch: the trunk tipped
     forward (π/2 lying); spin: turned about its own length (0 face down, ±π on the back);
     spine: waist and chest bend; neck; per arm: forward swing, out to the side, elbow bend;
     per leg: hip flex (thigh forward), out to the side, knee bend, ankle (toes pointed > 0). */
  const NP = 21;
  const KEY = {
    //       y     z      pitch spin  waist chest neck  armR: phi abd bend   armL           legR: flex abd knee ankle   legL
    stand:  [0.828, -0.01, 0.00, 0, 0.00, 0.00, 0.00, 0.05, 0.07, 0.22, 0.05, 0.07, 0.22, 0.00, 0.03, 0.02, 0.00, 0.00, 0.03, 0.02, 0.00],
    prone:  [0.15, 0.00, 1.50, 0, 0.00, 0.00, -0.30, 0.00, 0.35, 0.20, 0.00, 0.35, 0.20, 0.00, 0.08, 0.15, 1.20, 0.00, 0.08, 0.15, 1.20],
    fours:  [0.48, -0.20, 1.35, 0, 0.00, 0.00, -0.35, 1.35, 0.10, 0.15, 1.35, 0.10, 0.15, 1.35, 0.06, 1.50, 1.30, 1.35, 0.06, 1.50, 1.30],
    kneel:  [0.48, -0.20, 0.15, 0, 0.00, 0.00, 0.00, 0.30, 0.12, 0.50, 0.30, 0.12, 0.50, 0.15, 0.05, 1.50, 1.30, 0.15, 0.05, 1.50, 1.30],
    lunge:  [0.50, -0.15, 0.30, 0, 0.05, 0.00, -0.10, 0.70, 0.10, 0.90, 0.30, 0.12, 0.50, 1.80, 0.08, 1.50, 0.00, 0.30, 0.05, 1.50, 1.30],
    rise:   [0.72, -0.05, 0.35, 0, 0.05, 0.00, -0.10, 0.45, 0.10, 0.70, 0.30, 0.10, 0.50, 0.75, 0.06, 0.80, -0.05, -0.15, 0.05, 0.55, 0.60],
    back:   [0.15, 0.00, 1.50, PI, 0.00, 0.00, 0.25, -0.10, 0.30, 0.30, -0.10, 0.30, 0.30, 0.10, 0.08, 0.20, 0.30, 0.10, 0.08, 0.20, 0.30],
    side:   [0.20, 0.00, 1.50, PI / 2, 0.20, 0.20, 0.20, 0.60, 0.10, 1.00, 0.60, 0.10, 1.00, 0.60, 0.05, 0.90, 0.30, 0.60, 0.05, 0.90, 0.30],
    squat:  [0.45, 0.00, 0.55, 0, 0.10, 0.10, -0.20, 0.70, 0.15, 0.40, 0.70, 0.15, 0.40, 1.95, 0.15, 2.20, -0.80, 1.95, 0.15, 2.20, -0.80],
  };
  // Seconds to reach each pose from the one before.
  const SEQ = {
    prone: [['prone', 0.6], ['fours', 0.9], ['kneel', 0.8], ['lunge', 0.7], ['rise', 0.7], ['stand', 0.8]],
    back: [['back', 0.5], ['side', 0.8], ['prone', 0.7], ['fours', 0.9], ['kneel', 0.8], ['lunge', 0.7], ['rise', 0.7], ['stand', 0.8]],
    side: [['side', 0.5], ['prone', 0.6], ['fours', 0.9], ['kneel', 0.8], ['lunge', 0.7], ['rise', 0.7], ['stand', 0.8]],
    upright: [['squat', 0.8], ['stand', 0.9]],
  };
  const MAXK = 8;

  function create(recipe, seed, stand) {
    const rest = new Float64Array(N * 3);
    NAMES.forEach((n, i) => { const j = recipe.joints[n]; rest[i * 3] = j[0]; rest[i * 3 + 1] = j[1]; rest[i * 3 + 2] = j[2]; });
    const d = (a, b) => Math.hypot(rest[a * 3] - rest[b * 3], rest[a * 3 + 1] - rest[b * 3 + 1], rest[a * 3 + 2] - rest[b * 3 + 2]);
    // Distance limits [a, b, lo, hi]: bones and the stiff trunk exact, the rest a range.
    const C = [];
    const fix = (a, b) => C.push(a, b, d(a, b), d(a, b));
    const range = (a, b, lo, hi) => C.push(a, b, d(a, b) * lo, d(a, b) * hi);
    for (let j = 1; j < N; j++) fix(PARENT[j], j);
    for (const set of [[PEL, 13, 17, WAI], [CHE, 5, 9, NEC]]) {
      for (let i = 0; i < set.length; i++) for (let k = i + 1; k < set.length; k++) if (PARENT[set[k]] !== set[i]) fix(set[i], set[k]);
    }
    range(PEL, CHE, 0.86, 1.0);            // the spine bends forward, hardly back
    range(13, 5, 0.84, 1.04); range(17, 9, 0.84, 1.04); range(13, 9, 0.9, 1.04); range(17, 5, 0.9, 1.04);
    range(CHE, HEA, 0.92, 1.02); range(5, HEA, 0.9, 1.08); range(9, HEA, 0.9, 1.08); // the head lolls, never into the chest or a shoulder
    range(PEL, HEA, 0.8, 1.0);
    for (let s = 0; s < 2; s++) {
      const [sh, el, wr, ha] = ARM[s], [hip, kn, an, ft] = LEG[s];
      range(sh, wr, 0.3, 1.0); range(el, ha, 0.92, 1.04);
      range(hip, an, 0.35, 1.0); range(kn, ft, 0.85, 1.06);
      range(ARM[s][0], kn, 0.32, 1.12);     // a thigh folds up only so far, and back hardly at all
      range(LEG[1 - s][0], kn, 0.85, 1.35); // and spreads only so far
      range(CHE, el, 0.6, 1.6);
    }
    // Capsule pairs from different parts that share no joint, each kept at least its radii
    // apart, or as near as they sit standing if that is nearer (a shoulder on the chest).
    const S = [];
    for (let i = 0; i < SEG.length; i += 4) for (let k = i + 4; k < SEG.length; k += 4) {
      const a = SEG[i], b = SEG[i + 1], c = SEG[k], e = SEG[k + 1];
      if (SEG[i + 3] === SEG[k + 3] || a === c || a === e || b === c || b === e) continue;
      segClosest(rest, a, b, c, e, CL);
      S.push(a, b, c, e, Math.min(CL[2], SEG[i + 2] + SEG[k + 2]));
    }
    // The rest frame of each trunk part: its right and up, for turning particles into rotations.
    const frames = new Float64Array(4 * 9);
    const r = {
      recipe, rest, cons: new Float64Array(C), self: new Float64Array(S), rs: (seed >>> 0) || 0x6d2b79f5, stand: stand || null,
      P: new Float64Array(N * 3), Q: new Float64Array(N * 3), T: new Float64Array(N * 3),
      M: new Float64Array(MAXK * NP), dur: new Float64Array(MAXK), nk: 0, kt: 0, ki: 0,
      kp: new Float64Array(NP), kp0: new Float64Array(NP), kr: new Float64Array(N * 9), m: new Float64Array(27),
      g: new Float64Array(2), frames, contact: new Uint8Array(N),
      state: 'up', t: 0, still: 0, wait: 0, impact: 0, tFall: 0,
      x: 0, y: 0, z: 0, gy: 0, ax: 0, az: 0, ayaw: 0, floor: 0, way: '', air: 0, near: 0,
      pose: { names: NAMES, pos: new Float64Array(N * 3), rot: new Float64Array(N * 9) },
    };
    trunkFrame(r, rest, PEL, frames, 0);
    trunkFrame(r, rest, WAI, frames, 9);
    trunkFrame(r, rest, CHE, frames, 18);
    trunkFrame(r, rest, NEC, frames, 27);
    return r;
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
    // forward = right × up
    const fx = ry * uz - rz * uy, fy = rz * ux - rx * uz, fz = rx * uy - ry * ux;
    out[o] = rx; out[o + 1] = ux; out[o + 2] = fx;
    out[o + 3] = ry; out[o + 4] = uy; out[o + 5] = fy;
    out[o + 6] = rz; out[o + 7] = uz; out[o + 8] = fz;
  }

  // Takes over a walker: its joints in the world, moving as its body was. Tripped, the feet
  // stop and the body tips on over them: mostly the way he was going, now and then off to
  // one side or back, never at the same angle or speed twice.
  function start(r, w, floorY, trip = 0) {
    const P = w.pose.pos, c = Math.cos(w.yaw), s = Math.sin(w.yaw);
    let tx = 0, tz = 0, top = 0;
    if (trip > 0) {
      let dx = w.vx, dz = w.vz;
      const sp = Math.hypot(dx, dz);
      if (sp < 0.2) { dx = s; dz = c; } else { dx /= sp; dz /= sp; }
      const u = rand(r), a = (u < 0.55 ? 0 : u < 0.85 ? (rand(r) < 0.5 ? 0.5 : -0.5) * PI : PI) + (rand(r) - 0.5) * 0.8;
      const ca = Math.cos(a), sa = Math.sin(a), v = trip * (1 + rand(r));
      tx = (dx * ca + dz * sa) * v; tz = (dz * ca - dx * sa) * v;
      top = P[HEA * 3 + 1];
    }
    for (let j = 0; j < N; j++) {
      const lx = P[j * 3], ly = P[j * 3 + 1], lz = P[j * 3 + 2];
      const x = w.x + lx * c + lz * s, z = w.z - lx * s + lz * c, y = floorY + ly;
      const k = top ? clamp(ly / top, 0, 1) : 1;
      r.P[j * 3] = x; r.P[j * 3 + 1] = y; r.P[j * 3 + 2] = z;
      r.Q[j * 3] = x - (w.vx + tx) * k * H; r.Q[j * 3 + 1] = y; r.Q[j * 3 + 2] = z - (w.vz + tz) * k * H;
    }
    r.state = 'fall'; r.t = 0; r.still = 0; r.tFall = 0; r.impact = 0; r.gy = floorY; r.air = 0;
    r.wait = 1 + 1.5 * rand(r);
    r.contact.fill(0);
    output(r);
  }

  /* ---------- the target pose: keys blended, then laid out from the anchor ---------- */
  function hang(r, child, parent, rj) {
    const rest = r.rest, T = r.T, R = r.kr, q = rj * 9;
    const ox = rest[child * 3] - rest[parent * 3], oy = rest[child * 3 + 1] - rest[parent * 3 + 1], oz = rest[child * 3 + 2] - rest[parent * 3 + 2];
    T[child * 3] = T[parent * 3] + R[q] * ox + R[q + 1] * oy + R[q + 2] * oz;
    T[child * 3 + 1] = T[parent * 3 + 1] + R[q + 3] * ox + R[q + 4] * oy + R[q + 5] * oz;
    T[child * 3 + 2] = T[parent * 3 + 2] + R[q + 6] * ox + R[q + 7] * oy + R[q + 8] * oz;
  }
  function turn(r, dst, src, yaw, pitch, roll) { euler(r.m, 18, yaw, pitch, roll); mul(r.kr, src * 9, r.m, 18, r.kr, dst * 9); }
  function fk(r, kp) {
    const T = r.T, m = r.m;
    const cy = Math.cos(r.ayaw), sy = Math.sin(r.ayaw);
    // Root: Ry(yaw) · Rx(pitch) · Ry(spin).
    euler(m, 0, r.ayaw, kp[2], 0); euler(m, 9, kp[3], 0, 0); mul(m, 0, m, 9, r.kr, PEL * 9);
    T[0] = r.ax + kp[1] * sy; T[1] = r.floor + kp[0]; T[2] = r.az + kp[1] * cy;
    hang(r, WAI, PEL, PEL); turn(r, WAI, PEL, 0, kp[4], 0);
    hang(r, CHE, WAI, WAI); turn(r, CHE, WAI, 0, kp[5], 0);
    hang(r, NEC, CHE, CHE); turn(r, NEC, CHE, 0, kp[6], 0);
    hang(r, HEA, NEC, NEC);
    for (let s = 0; s < 2; s++) {
      const A = ARM[s], o = 7 + s * 3;
      hang(r, A[0], CHE, CHE); turn(r, A[0], CHE, 0, -kp[o], SGN[s] * kp[o + 1]);
      hang(r, A[1], A[0], A[0]); turn(r, A[1], A[0], 0, -kp[o + 2], 0);
      hang(r, A[2], A[1], A[1]); hang(r, A[3], A[2], A[1]);
      const Lg = LEG[s], g = 13 + s * 4;
      hang(r, Lg[0], PEL, PEL); turn(r, Lg[0], PEL, 0, -kp[g], SGN[s] * kp[g + 1]);
      hang(r, Lg[1], Lg[0], Lg[0]); turn(r, Lg[1], Lg[0], 0, kp[g + 2], 0);
      hang(r, Lg[2], Lg[1], Lg[1]); turn(r, Lg[2], Lg[1], 0, kp[g + 3], 0);
      hang(r, Lg[3], Lg[2], Lg[2]);
    }
    // However this rise's spread of the keys came out, the pose rests on the floor: never held
    // up clear of it (a body that touches nothing has lost its floor and goes limp).
    let lift = Infinity;
    for (let j = 0; j < N; j++) lift = Math.min(lift, T[j * 3 + 1] - RAD[j] - r.floor);
    if (lift > 0) for (let j = 0; j < N; j++) T[j * 3 + 1] -= lift;
    // The last stretch ends on the walker's own standing pose (r.stand), so he walks off
    // from exactly where getting up left him.
    if (r.stand && r.ki === r.nk - 1) {
      const t = smooth(r.kt / r.dur[r.ki]), S = r.stand;
      for (let j = 0; j < N; j++) {
        const lx = S[j * 3], lz = S[j * 3 + 2];
        const x = r.ax + lx * cy + lz * sy, y = r.floor + S[j * 3 + 1], z = r.az - lx * sy + lz * cy;
        T[j * 3] += (x - T[j * 3]) * t; T[j * 3 + 1] += (y - T[j * 3 + 1]) * t; T[j * 3 + 2] += (z - T[j * 3 + 2]) * t;
      }
    }
  }

  // How he lies decides the way up, and where he will stand: at his pelvis, facing his head.
  function plan(r, world) {
    const P = r.P, F = r.frames, m = r.m;
    trunkFrame(r, P, PEL, m, 0);
    const ux = P[CHE * 3] - P[0], uy = P[CHE * 3 + 1] - P[1], uz = P[CHE * 3 + 2] - P[2];
    const ul = Math.hypot(ux, uy, uz) || 1;
    // Pelvis forward, rest frame undone: column 2 of m · F_restᵀ.
    const fx = m[0] * F[2] + m[1] * F[5] + m[2] * F[8];
    const fy = m[3] * F[2] + m[4] * F[5] + m[5] * F[8];
    const fz = m[6] * F[2] + m[7] * F[5] + m[8] * F[8];
    let seq, spin = 0;
    if (uy / ul > 0.55) {
      seq = SEQ.upright;
      r.ayaw = Math.atan2(fx, fz);
    } else {
      r.ayaw = Math.atan2(ux, uz);
      const rx = Math.cos(r.ayaw), rz = -Math.sin(r.ayaw);
      spin = Math.atan2(fx * rx + fz * rz, -fy);
      seq = Math.abs(spin) < PI / 4 ? SEQ.prone : Math.abs(spin) > 3 * PI / 4 ? SEQ.back : SEQ.side;
    }
    r.way = seq === SEQ.upright ? 'upright' : seq === SEQ.prone ? 'prone' : seq === SEQ.back ? 'back' : 'side';
    r.ax = P[0]; r.az = P[2];
    world.ground(r.ax, P[1] + 0.3, r.az, r.g);
    r.floor = r.g[0];
    // Each pose and its timing a little his own this time.
    r.nk = seq.length;
    for (let k = 0; k < seq.length; k++) {
      const src = KEY[seq[k][0]], o = k * NP;
      for (let i = 0; i < NP; i++) r.M[o + i] = src[i];
      if (seq[k][0] !== 'stand') for (let i = 4; i < NP; i++) r.M[o + i] *= 0.9 + 0.2 * rand(r);
      if (seq[k][0] === 'back' || seq[k][0] === 'side') r.M[o + 3] *= spin < 0 ? -1 : 1;
      r.dur[k] = seq[k][1] * (0.8 + 0.5 * rand(r));
    }
    r.ki = 0; r.kt = 0;
    // The first pose starts from how he lies now: key "−1" is his present spin and lean.
    for (let i = 0; i < NP; i++) r.kp[i] = r.M[i];
    if (seq !== SEQ.upright) r.kp[3] = spin;
  }

  function keyPose(r, dt) {
    r.kt += dt;
    while (r.ki < r.nk - 1 && r.kt >= r.dur[r.ki]) { r.kt -= r.dur[r.ki]; r.ki++; }
    const a = r.ki === 0 ? null : (r.ki - 1) * NP, b = r.ki * NP;
    const t = smooth(r.kt / r.dur[r.ki]);
    for (let i = 0; i < NP; i++) r.kp[i] = lerp(a === null ? r.kp0[i] : r.M[a + i], r.M[b + i], t);
  }

  /* ---------- one 120 Hz substep ---------- */
  function sub(r, world) {
    const P = r.P, Q = r.Q, rising = r.state === 'rise';
    const damp = r.state === 'fall' ? 0.999 : 0.98;
    for (let j = 0; j < N; j++) {
      const o = j * 3;
      for (let k = 0; k < 3; k++) {
        const v = (P[o + k] - Q[o + k]) * damp;
        Q[o + k] = P[o + k]; P[o + k] += v;
      }
      P[o + 1] -= G * H * H;
    }
    if (rising) {
      // Muscles: each joint drawn toward the target (taking hold over the first 0.4 s), and
      // the limp sway held off (half its speed gone each substep), so the weight hangs no
      // lower than about a centimetre.
      const k = (1 - Math.exp(-H * 16)) * smooth(r.t / 0.4), T = r.T;
      for (let i = 0; i < N * 3; i++) { const d = (T[i] - P[i]) * k; P[i] += d; Q[i] += d + (P[i] - Q[i] - d) * 0.5; }
    }
    // Bones and floors take turns, so a joint snapped out of the floor drags its bones along.
    r.near = 0;
    for (let it = 0; it < 4; it++) { solve(r); solve(r); apartSelf(r); collide(r, world); }
  }
  // Any joint on (or within 3 cm of) a floor this substep: muscles hold a rising body just
  // clear of the carpet.
  function touching(r) { return r.near === 1; }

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
    // Hinges: a knee stays in front of the hip–ankle line, an elbow behind the shoulder–wrist line.
    trunkFrame(r, P, PEL, m, 0);
    trunkFrame(r, P, CHE, m, 9);
    for (let s = 0; s < 2; s++) {
      hinge(P, LEG[s][0], LEG[s][1], LEG[s][2], m[2], m[5], m[8], 1);
      hinge(P, ARM[s][0], ARM[s][1], ARM[s][2], m[11], m[14], m[17], -1);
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

  // Closest points of segments a–b and c–e in P: out = [s, t, distance], s along a–b, t along c–e.
  const CL = new Float64Array(3);
  function segClosest(P, a, b, c, e, out) {
    a *= 3; b *= 3; c *= 3; e *= 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[e] - P[c], vy = P[e + 1] - P[c + 1], vz = P[e + 2] - P[c + 2];
    const wx = P[a] - P[c], wy = P[a + 1] - P[c + 1], wz = P[a + 2] - P[c + 2];
    const A = ux * ux + uy * uy + uz * uz, B = ux * vx + uy * vy + uz * vz, Cc = vx * vx + vy * vy + vz * vz;
    const D = ux * wx + uy * wy + uz * wz, E = vx * wx + vy * wy + vz * wz, den = A * Cc - B * B;
    let s = den > 1e-12 ? clamp((B * E - Cc * D) / den, 0, 1) : 0;
    let t = Cc > 1e-12 ? (B * s + E) / Cc : 0;
    if (t < 0) { t = 0; s = A > 1e-12 ? clamp(-D / A, 0, 1) : 0; } else if (t > 1) { t = 1; s = A > 1e-12 ? clamp((B - D) / A, 0, 1) : 0; }
    out[0] = s; out[1] = t;
    out[2] = Math.hypot(wx + ux * s - vx * t, wy + uy * s - vy * t, wz + uz * s - vz * t);
  }
  // His limbs out of each other: each capsule pair too near is pushed apart along the line
  // between its closest points, the push shared over the four joints by how near each end is.
  function apartSelf(r) {
    const P = r.P, S = r.self;
    for (let i = 0; i < S.length; i += 5) {
      const a = S[i] * 3, b = S[i + 1] * 3, c = S[i + 2] * 3, e = S[i + 3] * 3;
      segClosest(P, S[i], S[i + 1], S[i + 2], S[i + 3], CL);
      const s = CL[0], t = CL[1], d = CL[2], lo = S[i + 4];
      if (d >= lo || d < 1e-9) continue;
      const nx = (P[a] + (P[b] - P[a]) * s - P[c] - (P[e] - P[c]) * t) / d;
      const ny = (P[a + 1] + (P[b + 1] - P[a + 1]) * s - P[c + 1] - (P[e + 1] - P[c + 1]) * t) / d;
      const nz = (P[a + 2] + (P[b + 2] - P[a + 2]) * s - P[c + 2] - (P[e + 2] - P[c + 2]) * t) / d;
      const k = (lo - d) / ((1 - s) * (1 - s) + s * s + (1 - t) * (1 - t) + t * t);
      const ka = k * (1 - s), kb = k * s, kc = k * (1 - t), ke = k * t;
      P[a] += nx * ka; P[a + 1] += ny * ka; P[a + 2] += nz * ka;
      P[b] += nx * kb; P[b + 1] += ny * kb; P[b + 2] += nz * kb;
      P[c] -= nx * kc; P[c + 1] -= ny * kc; P[c + 2] -= nz * kc;
      P[e] -= nx * ke; P[e + 1] -= ny * ke; P[e + 2] -= nz * ke;
    }
  }

  // Floors, ceilings and walls: each ball, and the middles of the long bones, kept out.
  function collide(r, world) {
    const P = r.P, Q = r.Q, g = r.g;
    for (let j = 0; j < N; j++) {
      const o = j * 3, rad = RAD[j];
      const q = world.push(P[o], P[o + 1], P[o + 2], rad);
      if (q[0] !== P[o] || q[1] !== P[o + 2]) {
        Q[o] += (q[0] - P[o]) * 0.5; Q[o + 2] += (q[1] - P[o + 2]) * 0.5;
        P[o] = q[0]; P[o + 2] = q[1];
      }
      world.ground(P[o], P[o + 1] - rad, P[o + 2], g);
      if (j === PEL) r.gy = g[0];
      if (P[o + 1] - rad < g[0]) {
        const vy = P[o + 1] - Q[o + 1];
        if (-vy / H > r.impact) r.impact = -vy / H;
        P[o + 1] = g[0] + rad; Q[o + 1] = P[o + 1];
        // Carpet friction: most of the slide goes.
        Q[o] = P[o] - (P[o] - Q[o]) * 0.85; Q[o + 2] = P[o + 2] - (P[o + 2] - Q[o + 2]) * 0.85;
        r.contact[j] = 1;
      } else r.contact[j] = 0;
      if (P[o + 1] - rad - g[0] < 0.03) r.near = 1;
      if (P[o + 1] + rad > g[1]) { P[o + 1] = g[1] - rad; if (Q[o + 1] < P[o + 1]) Q[o + 1] = P[o + 1]; }
    }
    for (let i = 0; i < MID.length; i += 2) {
      const a = MID[i] * 3, b = MID[i + 1] * 3, rad = Math.min(RAD[MID[i]], RAD[MID[i + 1]]);
      const x = (P[a] + P[b]) / 2, y = (P[a + 1] + P[b + 1]) / 2, z = (P[a + 2] + P[b + 2]) / 2;
      world.ground(x, y - rad, z, g);
      const lift = g[0] + rad - y;
      if (lift > 0) { P[a + 1] += lift; P[b + 1] += lift; Q[a + 1] = Math.max(Q[a + 1], P[a + 1] - 0.001); Q[b + 1] = Math.max(Q[b + 1], P[b + 1] - 0.001); }
    }
  }

  // Particles to the pose Figure.place draws: positions about a root, rotations per joint.
  function output(r) {
    const P = r.P, pos = r.pose.pos, R = r.pose.rot, F = r.frames, m = r.m;
    r.x = P[0]; r.z = P[2]; r.y = r.gy;
    for (let i = 0; i < N; i++) { pos[i * 3] = P[i * 3] - r.x; pos[i * 3 + 1] = P[i * 3 + 1] - r.y; pos[i * 3 + 2] = P[i * 3 + 2] - r.z; }
    // Trunk: each part's frame now times its frame at rest, transposed.
    const parts = [PEL, WAI, CHE, NEC];
    for (let p = 0; p < 4; p++) {
      const j = parts[p];
      trunkFrame(r, P, j, m, 0);
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
        R[j * 9 + a * 3 + b] = m[a * 3] * F[p * 9 + b * 3] + m[a * 3 + 1] * F[p * 9 + b * 3 + 1] + m[a * 3 + 2] * F[p * 9 + b * 3 + 2];
      }
    }
    R.copyWithin(HEA * 9, NEC * 9, NEC * 9 + 9);
    // Limbs: the parent's rotation, then the least turn onto the bone as it lies.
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
    r.impact = 0;
    const n = Math.max(1, Math.round(dt / H));
    for (let i = 0; i < n; i++) {
      r.t += H;
      if (r.state === 'rise') { keyPose(r, H); fk(r, r.kp); }
      sub(r, world);
      if (r.state === 'fall') {
        r.tFall += H;
        let v = 0, down = false;
        for (let j = 0; j < N * 3; j++) v = Math.max(v, Math.abs(r.P[j] - r.Q[j]));
        for (let j = 0; j < N; j++) if (r.contact[j]) down = true;
        r.still = v / H < 0.25 && down ? r.still + H : 0;
        if (r.still > 0.5) { r.state = 'lie'; r.t = 0; }
      } else if ((r.air = touching(r) ? 0 : r.air + H) > 0.1) {
        // Lying or getting up, and the floor went from under him (the building moves when
        // nobody looks): limp again.
        r.state = 'fall'; r.still = 0; r.tFall = 0; r.air = 0;
      } else if (r.state === 'lie') {
        if (r.t > r.wait) {
          plan(r, world);
          r.kp0.set(r.kp);
          r.state = 'rise'; r.t = 0;
        }
      } else if (r.state === 'rise' && r.ki === r.nk - 1 && r.kt >= r.dur[r.ki]) {
        let e = 0;
        for (let j = 0; j < N * 3; j++) e = Math.max(e, Math.abs(r.T[j] - r.P[j]));
        if (e < 0.04 || r.kt > r.dur[r.ki] + 1.5) { r.state = 'up'; break; }
      }
    }
    output(r);
  }

  const Ragdoll = { NAMES, KEY, create, start, step };
  if (typeof window !== 'undefined') window.Ragdoll = Ragdoll;
  if (typeof module !== 'undefined') module.exports = Ragdoll;
})();
