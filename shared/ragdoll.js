/* The Sleeper's walk: a 21-joint Verlet body balanced at 120 Hz (docs/PEOPLE.md).
   Ragdoll.create(recipe, seed) builds the body; walk(r, x, z, floorY, heading, T)
   plants his feet. step(r, dt, world, { speed, goal }) advances him and updates r.pose.
   world.ground(x, y, z, out) writes floor and ceiling; world.push(x, y, z, rad)
   returns [x, z] pushed out of walls. Optional floorSpan and footSpan return the
   supported fraction of a proposed body or foot move. */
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

  // Each joint's collision ball (plush core + fur shell).
  const RAD = [0.138, 0.138, 0.148, 0.075, 0.114,
    0.084, 0.070, 0.060, 0.064, 0.084, 0.070, 0.060, 0.064,
    0.094, 0.080, 0.064, 0.050, 0.094, 0.080, 0.064, 0.050];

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

  /* ---------- rotations, row-major ---------- */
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

  function create(recipe, seed) {
    const rest = new Float64Array(N * 3);
    NAMES.forEach((n, i) => { const j = recipe.joints[n]; rest[i * 3] = j[0]; rest[i * 3 + 1] = j[1]; rest[i * 3 + 2] = j[2]; });
    const reach = new Float64Array(N);
    for (let j = 1; j < N; j++) {
      const p = PARENT[j] * 3, q = j * 3;
      reach[j] = Math.hypot(rest[q] - rest[p], rest[q + 1] - rest[p + 1], rest[q + 2] - rest[p + 2]);
    }
    const d = (a, b) => Math.hypot(rest[a * 3] - rest[b * 3], rest[a * 3 + 1] - rest[b * 3 + 1], rest[a * 3 + 2] - rest[b * 3 + 2]);

    // Hard distance constraints [a, b, lo, hi]: exact bones & trunk tetrahedra, anatomical ranges.
    const C = [];
    const fix = (a, b) => C.push(a, b, d(a, b), d(a, b));
    const range = (a, b, lo, hi) => C.push(a, b, d(a, b) * lo, d(a, b) * hi);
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

    // Full-volume capsule pairs from different body parts.
    const S = [];
    for (let i = 0; i < SEG.length; i += 5) for (let k = i + 5; k < SEG.length; k += 5) {
      const a = SEG[i], b = SEG[i + 1], ra = SEG[i + 2], pa = SEG[i + 3], sa0 = SEG[i + 4];
      const c = SEG[k], e = SEG[k + 1], rc = SEG[k + 2], pc = SEG[k + 3], tc0 = SEG[k + 4];
      if (pa === pc) continue;
      if ((sa0 === 0 && (a === c || a === e)) || b === c || b === e || (tc0 === 0 && (c === a || c === b))) continue;
      if ((pa === 5 && (a === NEC || c === NEC)) || (pc === 5 && (a === NEC || c === NEC))) continue;
      segClosest(rest, a, b, sa0, c, e, tc0, CL);
      S.push(a, b, sa0, c, e, tc0, Math.min(CL[2], ra + rc));
    }

    let rs = ((seed >>> 0) ^ 0x9e3779b9) >>> 0;
    rs = Math.imul(rs ^ (rs >>> 16), 0x85ebca6b) >>> 0;
    rs = Math.imul(rs ^ (rs >>> 13), 0xc2b2ae35) >>> 0;
    rs = (rs ^ (rs >>> 16)) >>> 0;

    const frames = new Float64Array(4 * 9);
    const r = {
      rest, reach, cons: new Float64Array(C), self: new Float64Array(S),
      rs: rs || 0x6d2b79f5,
      P: new Float64Array(N * 3), Q: new Float64Array(N * 3), T: new Float64Array(N * 3),
      m: new Float64Array(27), frames, im: new Float64Array(N),
      x: 0, y: 0, z: 0, gy: 0,
      pose: { names: NAMES, pos: new Float64Array(N * 3), rot: new Float64Array(N * 9) },
    };
    trunkFrame(rest, PEL, frames, 0);
    trunkFrame(rest, WAI, frames, 9);
    trunkFrame(rest, CHE, frames, 18);
    trunkFrame(rest, NEC, frames, 27);
    // The seeded walk starts at draw 34. Keep this offset fixed for reproducible poses.
    for (let i = 0; i < 33; i++) rand(r);
    return r;
  }

  // An orthonormal frame [right | up | forward] (columns) for trunk part j from points X.
  function trunkFrame(X, j, out, o) {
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
    trunkFrame(P, PEL, m, 0);
    trunkFrame(P, CHE, m, 9);
    for (let s = 0; s < 2; s++) {
      hinge(P, LEG[s][0], LEG[s][1], LEG[s][2], m[2], m[5], m[8]);
      armLimits(r, s, m);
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

  function hinge(P, a, j, b, fx, fy, fz) {
    const mx = (P[a * 3] + P[b * 3]) / 2, my = (P[a * 3 + 1] + P[b * 3 + 1]) / 2, mz = (P[a * 3 + 2] + P[b * 3 + 2]) / 2;
    const d = (P[j * 3] - mx) * fx + (P[j * 3 + 1] - my) * fy + (P[j * 3 + 2] - mz) * fz;
    if (d >= 0) return;
    const e = -d;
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
    for (let i = 0; i < N; i++) { pos[i * 3] = P[i * 3] - r.x; pos[i * 3 + 1] = P[i * 3 + 1] - r.y; pos[i * 3 + 2] = P[i * 3 + 2] - r.z; }
    for (let p = 0; p < 4; p++) {
      const j = TRUNK[p];
      trunkFrame(P, j, m, 0);
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
        R[j * 9 + a * 3 + b] = m[a * 3] * F[p * 9 + b * 3] + m[a * 3 + 1] * F[p * 9 + b * 3 + 1] + m[a * 3 + 2] * F[p * 9 + b * 3 + 2];
      }
    }
    skullPose(r);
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

  /* ---------- walking: balance controller ----------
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
        steps: 0, footfall: false, catchNow: false, sway: 0,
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
    k.steps = 0; k.hi = 0; k.sway = 0;
    k.reach.fill(0); k.forward.fill(0); k.contact.fill(0); k.brace.fill(0);
    k.open = 0; k.rear = 0; k.lead = 0; k.replant = false;
    k.list = 0; k.yield = 0; k.sense.fill(0); k.bias.fill(0); k.overrun = 0; k.heel = 0;
    k.remainder = 0; k.rock = 0; k.caught = false; k.turn = 0;
    k.temperature = T; k.blocked = false; k.obstructed = false; k.weight = 0.5;
    for (let i = 0; i < HIST * 4; i += 4) { k.hist[i] = x; k.hist[i + 1] = z; k.hist[i + 2] = 0; k.hist[i + 3] = 0; }
    for (let i = 0; i < 12; i++) k.noise[i] = 0;
    r.state = 'walk'; r.gy = floorY;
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
            k.cut = true; k.catchNow = true;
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

  function step(r, dt, world, inp) {
    const k = r.wk;
    k.remainder += dt;
    const n = Math.floor(k.remainder / H);
    k.remainder -= n * H;
    k.footfall = false; k.catchNow = false;
    for (let i = 0; i < n; i++) {
      if (k.hi % 12 === 0) k.blocked = false;
      walkSub(r, world, inp); neckStep(r);
    }
    world.ground(r.P[0], r.P[1], r.P[2], k.g);
    r.gy = k.g[0];
    output(r);
    for (let sd = 0; sd < 2; sd++) { const a = LEG[sd][2] * 3; r.walkFeet[sd].x = r.P[a]; r.walkFeet[sd].z = r.P[a + 2]; }
  }

  const Ragdoll = { NAMES, create, walk, step };
  if (typeof window !== 'undefined') window.Ragdoll = Ragdoll;
  if (typeof module !== 'undefined') module.exports = Ragdoll;
})();
