'use strict';

/* People: solid bodies the renderer traces itself, lit by the same bake as the carpet and the
   walls, never a sprite or a cut-out. A body is up to PRIM_MAX round cones (shared/figure.js)
   blended with a smooth union. After the world is drawn, each body's box is projected to the
   screen and only the pixels inside it trace a ray: the cones the ray passes near are picked
   first, then the ray marches their distance field until it meets the body or the depth the
   world wrote for that pixel, so pillars and doorways hide a body like anything else. The
   carpet under a body darkens around the feet and under the trunk (figureFloor, called by the
   floor shading). */
(function (root) {
  function install(S) {
    const { WW, CENTER_LI, wLayers, windowState, sampleMap, TONE, TINT_LUT, FOG_RES, FOG_N, FOG_LUT } = S;
    const SLOT = 1, PRIM_MAX = 64, PS = 32, STRIDE = 9, XF = 12;
    const FUR_HEAD = 10;
    const K_FUR = 0.024;        // smooth union width for the Sleeper's plush body
    const FUR_MAX = 0.029;      // max fur shell thickness over the inner core, metres
    const FIG = { n: 0 };       // bodies shown; the floor shading skips all of this at 0

    // Precomputed 32x32x32 tileable 3D value noise table for fast per-pixel fur and wear.
    const N3 = 32, N3M = 31;
    const noiseLut = new Float32Array(N3 * N3 * N3);
    {
      let s = 0x9e3779b9;
      for (let i = 0; i < noiseLut.length; i++) {
        s = Math.imul(s ^ (s >>> 15), 0x85ebca6b);
        s = Math.imul(s ^ (s >>> 13), 0xc2b2ae35);
        noiseLut[i] = ((s ^ (s >>> 16)) >>> 0) / 4294967296;
      }
    }
    function fnoise(x, y, z) {
      const fx0 = Math.floor(x), fy0 = Math.floor(y), fz0 = Math.floor(z);
      const tx = x - fx0, ty = y - fy0, tz = z - fz0;
      const ux = tx * tx * (3 - 2 * tx), uy = ty * ty * (3 - 2 * ty), uz = tz * tz * (3 - 2 * tz);
      const ix = fx0 & N3M, iy = fy0 & N3M, iz = fz0 & N3M;
      const ix1 = (ix + 1) & N3M, iy1 = (iy + 1) & N3M, iz1 = (iz + 1) & N3M;
      const y0 = iy << 5, y1 = iy1 << 5, z0 = iz << 10, z1 = iz1 << 10;
      const a = noiseLut[z0 + y0 + ix], b = noiseLut[z0 + y0 + ix1];
      const c = noiseLut[z0 + y1 + ix], d = noiseLut[z0 + y1 + ix1];
      const e = noiseLut[z1 + y0 + ix], f = noiseLut[z1 + y0 + ix1];
      const g = noiseLut[z1 + y1 + ix], h = noiseLut[z1 + y1 + ix1];
      const l0 = a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
      const l1 = e + (f - e) * ux + (g - e) * uy + (e - f - g + h) * ux * uy;
      return l0 + (l1 - l0) * uz;
    }

    const sleeper = {
      n: 0, P: new Float64Array(PRIM_MAX * PS), frame: new Float64Array(12),
      box: new Float64Array(6), palette: null, px: 0, drawn: false,
    };

    // Shape slots: 0-2 a, 3-5 b, 6 r1, 7 r2, 8 material, 9-11 b - a, 12 |b - a|², 13 r1 - r2,
    // 14 l² - (r1 - r2)², 15 1/l², 16-18 bounding sphere centre, 19 its radius,
    // 20-22 a at rest in body space, 23-31 the world rotation of a's joint (row-major).
    function figureSet(id, body) {
      if (id !== SLOT) return;
      const F = sleeper, pad = K_FUR + FUR_MAX;
      const srcN = Math.min(PRIM_MAX, body.n), src = body.prims, P = F.P, box = F.box;
      box[0] = box[1] = box[2] = Infinity; box[3] = box[4] = box[5] = -Infinity;
      for (let i = 0; i < srcN; i++) {
        const s = i * STRIDE, k = i * PS;
        for (let j = 0; j < 9; j++) P[k + j] = src[s + j];
        const bx = P[k + 3] - P[k], by = P[k + 4] - P[k + 1], bz = P[k + 5] - P[k + 2];
        const l2 = Math.max(1e-10, bx * bx + by * by + bz * bz), rr = P[k + 6] - P[k + 7];
        P[k + 9] = bx; P[k + 10] = by; P[k + 11] = bz; P[k + 12] = l2; P[k + 13] = rr;
        P[k + 14] = l2 - rr * rr; P[k + 15] = 1 / l2;
        P[k + 16] = P[k] + bx / 2; P[k + 17] = P[k + 1] + by / 2; P[k + 18] = P[k + 2] + bz / 2;
        const r = Math.max(P[k + 6], P[k + 7]);
        P[k + 19] = Math.sqrt(l2) / 2 + r + pad;
        const br = r + FUR_MAX;
        for (let a = 0; a < 3; a++) {
          box[a] = Math.min(box[a], P[k + a] - br, P[k + 3 + a] - br);
          box[3 + a] = Math.max(box[3 + a], P[k + a] + br, P[k + 3 + a] + br);
        }
        const q = i * XF;
        for (let j = 0; j < XF; j++) P[k + 20 + j] = body.xf[q + j];
      }
      F.n = srcN;
      F.frame.set(body.frame);
      F.palette = body.palette;
      FIG.n = 1;
    }
    function figureClear(id) {
      if (id === SLOT) FIG.n = 0;
    }
    // Pixels of body id drawn since the last call (walls hide the rest), or -1 when no frame
    // was drawn since; counting starts again.
    function figureSeen(id) {
      if (id !== SLOT) return -1;
      const F = sleeper;
      const n = F.drawn ? F.px : -1;
      F.px = 0; F.drawn = false;
      return n;
    }

    // Round cone distance (Inigo Quilez's exact form) for shape k at a point.
    function cone(P, k, x, y, z) {
      const pax = x - P[k], pay = y - P[k + 1], paz = z - P[k + 2];
      const bx = P[k + 9], by = P[k + 10], bz = P[k + 11], l2 = P[k + 12], rr = P[k + 13], a2 = P[k + 14], il2 = P[k + 15];
      const yy = pax * bx + pay * by + paz * bz, zz = yy - l2;
      const qx = pax * l2 - bx * yy, qy = pay * l2 - by * yy, qz = paz * l2 - bz * yy;
      const x2 = qx * qx + qy * qy + qz * qz, y2 = yy * yy * l2, z2 = zz * zz * l2;
      const kk = (rr > 0 ? 1 : rr < 0 ? -1 : 0) * rr * rr * x2;
      if ((zz > 0 ? 1 : zz < 0 ? -1 : 0) * a2 * z2 > kk) return Math.sqrt(x2 + z2) * il2 - P[k + 7];
      if ((yy > 0 ? 1 : yy < 0 ? -1 : 0) * a2 * y2 < kk) return Math.sqrt(x2 + y2) * il2 - P[k + 6];
      if (a2 <= 0) return rr >= 0 ? Math.sqrt(x2 + y2) * il2 - P[k + 6] : Math.sqrt(x2 + z2) * il2 - P[k + 7];
      return (Math.sqrt(x2 * a2 * il2) + yy * rr) * il2 - P[k + 6];
    }

    // The shapes one ray passes near, and the body's distance over just those.
    const pick = new Int32Array(PRIM_MAX);
    // Per-frame screen bounds of each shape, and per 8-pixel tile column the shapes over it.
    const rect = new Float64Array(PRIM_MAX * 4);
    let tileN = new Int32Array(0), tileL = new Int32Array(0);
    let picked = 0, near = 0;
    function fieldK(P, x, y, z, kUnion) {
      let d = 1e9, best = 1e9;
      for (let i = 0; i < picked; i++) {
        const k = pick[i], di = cone(P, k, x, y, z);
        if (di < best) { best = di; near = k; }
        const h = kUnion - Math.abs(d - di);
        d = (d < di ? d : di) - (h > 0 ? h * h * 0.25 / kUnion : 0);
      }
      return d;
    }

    // Wear on the Sleeper's fur, in body coordinates: damp from the carpet soaked up from the
    // feet in a ragged tide line (0..1).
    const ss01 = (a, b, v) => { const t = (v - a) / (b - a); return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t); };
    // A world point on shape k back to the body at rest (a_rest + Rᵀ (p − a)), into restX/Y/Z,
    // so the fur and its wear ride on the limbs instead of crawling as they move.
    let restX = 0, restY = 0, restZ = 0;
    function toRest(P, k, x, y, z) {
      const rx = x - P[k], ry = y - P[k + 1], rz = z - P[k + 2];
      restX = P[k + 20] + P[k + 23] * rx + P[k + 26] * ry + P[k + 29] * rz;
      restY = P[k + 21] + P[k + 24] * rx + P[k + 27] * ry + P[k + 30] * rz;
      restZ = P[k + 22] + P[k + 25] * rx + P[k + 28] * ry + P[k + 31] * rz;
    }
    function wearAt(bx, by, bz) {
      if (by >= 0.46) return 0;
      const nLow = fnoise(bx * 14 + 2.1, by * 9 + 1.4, bz * 14 + 4.7) - 0.5;
      const tide = 0.30 + 0.09 * nLow;
      return 1 - ss01(tide - 0.16, tide + 0.02, by);
    }
    // Trace one pixel for the Sleeper: solid plush core inside a volumetric fur shell.
    function traceFur(F, T, p, px, py, ex, ey, ez, dx, dy, dz, t0, t1, tStart, f, invF, wox, woz, L, vx, vy) {
      const out = T.px, depth = T.depth;
      const P = F.P, fr = F.frame;
      let t = Math.max(t0, tStart, 0.02);
      const tol = 0.3 * invF;
      let accR = 0, accG = 0, accB = 0, accA = 0, finalT = t;

      // Peel past a grazing edge to keep the body behind an arm or chin solid. Where limbs
      // overlap a ray can graze several shells in a row; six peels let it reach the body behind
      // instead of leaving a see-through pinhole.
      for (let pass = 0; pass < 6 && picked > 0 && accA < 0.985 && t < t1; pass++) {
        let hit = false, minQ = Infinity, minT = 0, dEnvHit = 0;
        const maxSteps = pass === 0 ? 42 : 24;
        for (let s = 0; s < maxSteps; s++) {
          const d = fieldK(P, ex + dx * t, ey + dy * t, ez + dz * t, K_FUR) - FUR_MAX;
          if (d < 0.0004 + t * tol) { hit = true; dEnvHit = d; break; }
          const q = d / t;
          if (q < minQ) { minQ = q; minT = t; }
          t += d;
          if (t > t1) break;
        }
        if (!hit) {
          // Grazing the outermost fur tips within a pixel: trace the shell from the closest pass.
          if (pass > 0 || 1 - minQ * f / 0.7 <= 0.02) break;
          t = minT;
          dEnvHit = fieldK(P, ex + dx * t, ey + dy * t, ez + dz * t, K_FUR) - FUR_MAX;
        }
        // The shape the ray met: the fur below is looked up in its bone's rest frame.
        const kN = near;
        if (accA <= 0) finalT = t;

        const hx0 = ex + dx * t, hy0 = ey + dy * t, hz0 = ez + dz * t;
        const dBody0 = dEnvHit + FUR_MAX;
        const e = 0.0014 + t * 0.0007;
        let nx = fieldK(P, hx0 + e, hy0, hz0, K_FUR) - dBody0;
        let ny = fieldK(P, hx0, hy0 + e, hz0, K_FUR) - dBody0;
        let nz = fieldK(P, hx0, hy0, hz0 + e, K_FUR) - dBody0;
        const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;

        // This hit is on the fur envelope, not the core. Measure how
        // much less the distance grew than on an unobstructed surface.
        const o1 = fieldK(P, hx0 + nx * 0.042, hy0 + ny * 0.042, hz0 + nz * 0.042, K_FUR);
        let ao = 1 - 7.5 * Math.max(0, dBody0 + 0.042 - o1);
        if (ao < 0.34) ao = 0.34;

        // Room bake lighting once at entry (varies smoothly over metres).
        const lx = hx0 - wox, lz = hz0 - woz;
        const fl = sampleMap(L.floor, lx, lz), wl = sampleMap(L.light, lx, lz);
        const gx = sampleMap(L.floor, lx + 0.35, lz) - sampleMap(L.floor, lx - 0.35, lz);
        const gz = sampleMap(L.floor, lx, lz + 0.35) - sampleMap(L.floor, lx, lz - 0.35);
        const gl = Math.sqrt(gx * gx + gz * gz);
        const ldx = gl > 1e-6 ? gx / gl : 0, ldz = gl > 1e-6 ? gz / gl : 0;
        const side = wl * (gl > 1e-6 ? 0.74 + 0.3 * Math.min(1, gl * 3) * (nx * ldx + nz * ldz) : 0.74);
        const top = 0.1 + 0.95 * fl, under = 0.3 * fl;
        let baseLit = ny >= 0 ? side + (top - side) * ny : side + (under - side) * -ny;
        baseLit *= ao * (0.82 + 0.18 * Math.min(1, (hy0 - fr[1]) / 1.2));

        const facing = Math.max(0, Math.min(1, -(nx * dx + ny * dy + nz * dz)));
        const foot = t * invF;
        const mip = Math.max(0, Math.min(1, 1 - foot * 75));

        // Rest-frame normal across and forward, for the hair's droop.
        const lnx = P[kN + 23] * nx + P[kN + 26] * ny + P[kN + 29] * nz;
        const lnz = P[kN + 25] * nx + P[kN + 28] * ny + P[kN + 31] * nz;
        const grazing = !hit || facing < 0.36;
        const steps = grazing ? (foot > 0.008 ? 5 : 7) : (foot > 0.008 ? 3 : 4);
        const pathEst = grazing ? 0.080 : Math.max(0.016, Math.min(0.080, dBody0 / Math.max(0.35, facing)));
        const ds = pathEst / steps;

        // Wear once near mid-shell per pixel: it varies over centimetres, not across the fur depth.
        const onHead = P[kN + 8] === FUR_HEAD;
        let damp, onMitt;
        {
          const bm = Math.min(pathEst * 0.45, Math.max(0, t1 - t));
          toRest(P, kN, hx0 + dx * bm, hy0 + dy * bm, hz0 + dz * bm);
          onMitt = restY < 0.90 && Math.abs(restX) > 0.19 ? 1 : 0;
          damp = wearAt(restX, restY, restZ);
        }
        // Damp fur darkens to a dingy yellow-grey and clumps.
        const col = F.palette[P[kN + 8]], wetK = damp * 0.70;
        const colR = col[0] + (0.62 - col[0]) * wetK;
        const colG = col[1] + (0.57 - col[1]) * wetK;
        const colB = col[2] + (0.44 - col[2]) * wetK;
        const furLen = (0.0230 - 0.0050 * (onHead ? 1 : 0) + 0.0025 * onMitt) * (1 - 0.30 * damp);
        const stepOpacity = grazing ? 0.72 : 0.75;
        const lRoot = baseLit * 0.72 * 0.66;

        let ts = t, dCur = dBody0, exited = false;
        for (let si = 0; si < steps; si++) {
          const tm = ts + ds * 0.5;
          if (tm > t1) break;
          const x = ex + dx * tm, y = ey + dy * tm, z = ez + dz * tm;
          if (grazing) {
            dCur = fieldK(P, x, y, z, K_FUR);
            if (si > 0 && dCur > FUR_MAX + 0.002) { exited = true; break; }
          } else {
            dCur = dBody0 - (si + 0.5) * ds * facing;
          }

          if (dCur <= 0) {
            // Reached the undercoat: fill what is left with the shaded root colour.
            const rem = 1 - accA;
            accR += rem * colR * lRoot; accG += rem * colG * lRoot; accB += rem * colB * lRoot;
            accA = 1;
            finalT = tm;
            break;
          }

          if (dCur < furLen) {
            const u = dCur / furLen;
            // Body frame for the 3D strand lookup; strands droop softly with gravity.
            toRest(P, kN, x, y, z);
            const bx = restX, by = restY, bz = restZ;
            const wx = bx - lnx * 0.010 * u * u, wy = by + 0.015 * u * u, wz = bz - lnz * 0.010 * u * u;
            const nFine = fnoise(wx * 300, wy * 102, wz * 300);
            const nMid = fnoise(wx * 125 + 3.1, wy * 58 + 1.7, wz * 125 + 5.3);
            // The tufts stay at full strength at any distance: the clumped outline is his look.
            const strand = (0.5 + (nFine - 0.5) * mip) * 0.45 + nMid * 0.55;
            // Soft tuft shadow: plush, not grainy.
            const nLit = fnoise(wx * 125 + 3.1 + ldx * 0.35, wy * 58 + 1.92, wz * 125 + 5.3 + ldz * 0.35);
            const tuftShade = Math.max(0.82, Math.min(1.08, 0.95 + 0.34 * (nMid - nLit)));

            // Wispy tips at the outer shell, dense plush below.
            const tipBand = 0.10 + Math.min(0.22, foot * 26);
            const tCenter = u * (0.86 - 0.12 * damp);
            let rho = ss01(tCenter - tipBand, tCenter + tipBand, strand);
            if (u < 0.22) rho = Math.max(rho, 1 - u / 0.22);
            if (foot > 0.007) rho = Math.min(1, rho + (1 - rho) * Math.min(0.65, (foot - 0.007) * 65));

            const stepA = rho * stepOpacity * (1 - accA);
            if (stepA > 0.002) {
              const depthAO = 0.66 + 0.36 * u;
              const rim = (1 - damp * 0.6) * 0.10 * Math.pow(1 - facing, 1.8) * u * wl;
              const lStep = baseLit * depthAO * tuftShade + rim;
              accR += stepA * colR * lStep;
              accG += stepA * colG * lStep;
              accB += stepA * colB * lStep;
              accA += stepA;
              if (accA > 0.985) { accA = 1; finalT = tm; break; }
            }
          }
          ts += ds;
        }

        // Solid plush core backing: a direct hit through the fur shell always meets the opaque
        // undercoat at d = 0 (never letting walls/baseboards bleed through his body).
        if (accA < 0.999 && hit && ts <= t1) {
          const hitCore = !grazing || (!exited && fieldK(P, ex + dx * ts, ey + dy * ts, ez + dz * ts, K_FUR) <= 0.003);
          if (hitCore) {
            const rem = 1 - accA;
            accR += rem * colR * lRoot; accG += rem * colG * lRoot; accB += rem * colB * lRoot;
            accA = 1;
            finalT = Math.min(t1, ts);
            break;
          }
        }
        t = ts + 0.004;
      }
      if (accA <= 0.02) return;
      const alpha = accA > 1 ? 1 : accA;
      const hx = ex + dx * finalT, hz = ez + dz * finalT;
      const tlx = hx - wox, tlz = hz - woz;
      const ix = Math.min(WW - 1, Math.max(0, Math.floor(tlx))), iz = Math.min(WW - 1, Math.max(0, Math.floor(tlz)));
      const tn = TINT_LUT[L.tint[iz * WW + ix]] || TINT_LUT[0];
      let r = accR / alpha * tn[0], g = accG / alpha * tn[1], b = accB / alpha * tn[2];
      let fo = (finalT * FOG_RES) | 0; if (fo >= FOG_N) fo = FOG_N - 1;
      const fog = FOG_LUT[fo], vig = vx[px] * vy[py];
      r = tn[3] + (r - tn[3]) * fog; g = tn[4] + (g - tn[4]) * fog; b = tn[5] + (b - tn[5]) * fog;
      const n = (((px * 73 + py * 151) ^ (px * py)) & 7) * 0.004 - 0.014;
      let ri = ((r * vig + n) * 256) | 0, gi = ((g * vig + n) * 256) | 0, bi = ((b * vig + n) * 256) | 0;
      ri = ri < 0 ? 0 : ri > 1023 ? 1023 : ri; gi = gi < 0 ? 0 : gi > 1023 ? 1023 : gi; bi = bi < 0 ? 0 : bi > 1023 ? 1023 : bi;
      F.px++;
      if (alpha < 0.99) {
        const o = out[p], u = 1 - alpha;
        out[p] = 0xff000000 | (((TONE[bi] * alpha + ((o >>> 16) & 255) * u) | 0) << 16)
          | (((TONE[gi] * alpha + ((o >>> 8) & 255) * u) | 0) << 8) | ((TONE[ri] * alpha + (o & 255) * u) | 0);
        if (alpha > 0.7) depth[p] = finalT;
        return;
      }
      out[p] = 0xff000000 | (TONE[bi] << 16) | (TONE[gi] << 8) | TONE[ri];
      depth[p] = finalT;
    }

    // Draw the body into rows y0..y1 of the target, behind whatever the world drew
    // nearer (T.depth, metres along the ray).
    function drawFigures(T, eye, M, y0, y1, kf, lens) {
      const W = T.w, H = T.h, depth = T.depth, vx = T.vx, vy = T.vy;
      if (tileN.length < (W >> 3) + 1) { tileN = new Int32Array((W >> 3) + 1); tileL = new Int32Array(tileN.length * PRIM_MAX); }
      const f = W * kf, cx = W / 2, cy = H / 2 + lens * H, invF = 1 / f;
      const ex = eye[0], ey = eye[1], ez = eye[2], wox = windowState.wox, woz = windowState.woz;
      const m0 = M[0], m1 = M[1], m2 = M[2], m3 = M[3], m4 = M[4], m5 = M[5], m6 = M[6], m7 = M[7], m8 = M[8];
      const L = wLayers[CENTER_LI];
      if (FIG.n) {
        const F = sleeper, box = F.box, P = F.P;
        F.drawn = true;
        const reachPad = K_FUR + FUR_MAX;
        // Screen rectangle of the box: all of it when a corner is behind the eye.
        let sx0 = Infinity, sx1 = -Infinity, sy0 = Infinity, sy1 = -Infinity, whole = false;
        for (let c = 0; c < 8 && !whole; c++) {
          const wx = (c & 1 ? box[3] : box[0]) - ex, wy = (c & 2 ? box[4] : box[1]) - ey, wz = (c & 4 ? box[5] : box[2]) - ez;
          const cz = m6 * wx + m7 * wy + m8 * wz;
          if (cz < 0.05) { whole = true; break; }
          const px = f * (m0 * wx + m1 * wy + m2 * wz) / cz + cx, py = cy - f * (m3 * wx + m4 * wy + m5 * wz) / cz;
          if (px < sx0) sx0 = px; if (px > sx1) sx1 = px; if (py < sy0) sy0 = py; if (py > sy1) sy1 = py;
        }
        const qx0 = whole ? 0 : Math.max(0, Math.floor(sx0) - 1), qx1 = whole ? W : Math.min(W, Math.ceil(sx1) + 1);
        const qy0 = whole ? y0 : Math.max(y0, Math.floor(sy0) - 1), qy1 = whole ? y1 : Math.min(y1, Math.ceil(sy1) + 1);
        if (qx0 >= qx1 || qy0 >= qy1) return;
        // Each shape's bounding sphere on screen; every 8 × 8 tile keeps the shapes over it, so a
        // pixel only tests the few shapes near it.
        for (let i = 0; i < F.n; i++) {
          const k = i * PS, R = P[k + 19], o = i * 4;
          let rx0 = Infinity, rx1 = -Infinity, ry0 = Infinity, ry1 = -Infinity;
          for (let c = 0; c < 8; c++) {
            const wx = P[k + 16] + (c & 1 ? R : -R) - ex, wy = P[k + 17] + (c & 2 ? R : -R) - ey, wz = P[k + 18] + (c & 4 ? R : -R) - ez;
            const cz = m6 * wx + m7 * wy + m8 * wz;
            if (cz < 0.05) { rx0 = ry0 = -Infinity; rx1 = ry1 = Infinity; break; }
            const px = f * (m0 * wx + m1 * wy + m2 * wz) / cz + cx, py = cy - f * (m3 * wx + m4 * wy + m5 * wz) / cz;
            if (px < rx0) rx0 = px; if (px > rx1) rx1 = px; if (py < ry0) ry0 = py; if (py > ry1) ry1 = py;
          }
          rect[o] = rx0 - 1; rect[o + 1] = rx1 + 1; rect[o + 2] = ry0 - 1; rect[o + 3] = ry1 + 1;
        }
        let band = -1;
        for (let py = qy0; py < qy1; py++) {
          if (py >> 3 !== band) {
            band = py >> 3;
            const by0 = band * 8, by1 = by0 + 8;
            for (let c = qx0 >> 3; c <= (qx1 - 1) >> 3; c++) {
              const bx0 = c * 8, bx1 = bx0 + 8, base = c * PRIM_MAX;
              let cnt = 0;
              for (let i = 0; i < F.n; i++) {
                const o = i * 4;
                if (rect[o] > bx1 || rect[o + 1] < bx0 || rect[o + 2] > by1 || rect[o + 3] < by0) continue;
                tileL[base + cnt++] = i * PS;
              }
              tileN[c] = cnt;
            }
          }
          const sy = cy - (py + 0.5);
          const bxr = sy * m3 + f * m6, byr = sy * m4 + f * m7, bzr = sy * m5 + f * m8;
          for (let px = qx0; px < qx1; px++) {
            const tc0 = px >> 3, cnt = tileN[tc0], base = tc0 * PRIM_MAX;
            if (cnt === 0) continue;
            const sx = px + 0.5 - cx;
            let dx = bxr + sx * m0, dy = byr + sx * m1, dz = bzr + sx * m2;
            const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
            dx /= len; dy /= len; dz /= len;
            const p = py * W + px;
            // The box along the ray, cut at the world's depth.
            let t0 = 0, t1 = depth[p];
            for (let a = 0; a < 3 && t0 < t1; a++) {
              const o = a === 0 ? ex : a === 1 ? ey : ez, d = a === 0 ? dx : a === 1 ? dy : dz;
              if (Math.abs(d) < 1e-12) { if (o < box[a] || o > box[a + 3]) t1 = -1; continue; }
              let ta = (box[a] - o) / d, tb = (box[a + 3] - o) / d;
              if (ta > tb) { const s = ta; ta = tb; tb = s; }
              if (ta > t0) t0 = ta; if (tb < t1) t1 = tb;
            }
            if (t0 >= t1) continue;
            picked = 0;
            // Keep a shape only if the ray passes its axis within its radius (plus the blend and
            // an edge pixel); march from the nearest kept shape's bounding sphere.
            let tStart = t1;
            for (let i = 0; i < cnt; i++) {
              const k = tileL[base + i];
              const ocx = P[k + 16] - ex, ocy = P[k + 17] - ey, ocz = P[k + 18] - ez;
              const tc = ocx * dx + ocy * dy + ocz * dz, R = P[k + 19];
              const d2 = ocx * ocx + ocy * ocy + ocz * ocz - tc * tc;
              if (d2 > R * R) continue;
              const sr = Math.sqrt(R * R - d2);
              if (tc + sr < t0 || tc - sr > t1) continue;
              // Closest approach of the ray (o + t u) and the axis (a + s ba).
              const wx = ex - P[k], wy = ey - P[k + 1], wz = ez - P[k + 2];
              const bax = P[k + 9], bay = P[k + 10], baz = P[k + 11];
              const bb = dx * bax + dy * bay + dz * baz, dd = dx * wx + dy * wy + dz * wz, ee = bax * wx + bay * wy + baz * wz;
              const den = P[k + 12] - bb * bb;
              let s = den > 1e-12 ? (ee - bb * dd) / den : 0;
              s = s < 0 ? 0 : s > 1 ? 1 : s;
              let tr = s * bb - dd; if (tr < 0) tr = 0;
              const qx = wx + dx * tr - bax * s, qy = wy + dy * tr - bay * s, qz = wz + dz * tr - baz * s;
              const reach = (P[k + 6] > P[k + 7] ? P[k + 6] : P[k + 7]) + reachPad + tr / f;
              if (qx * qx + qy * qy + qz * qz > reach * reach) continue;
              pick[picked++] = k;
              if (tc - sr < tStart) tStart = tc - sr;
            }
            if (picked > 0) traceFur(F, T, p, px, py, ex, ey, ez, dx, dy, dz, t0, t1, tStart, f, invF, wox, woz, L, vx, vy);
          }
        }
      }
    }

    // The carpet under a body: a tight shade round each foot, a soft one under the trunk.
    // hx, hz are window metres, as the floor shading has them.
    function figureFloor(hx, hz) {
      const x = hx + windowState.wox, z = hz + windowState.woz;
      const F = sleeper, box = F.box;
      if (!FIG.n || x < box[0] - 0.5 || x > box[3] + 0.5 || z < box[2] - 0.5 || z > box[5] + 0.5) return 1;
      const P = F.P, y = F.frame[1] + 0.015;
      let d = 1e9;
      for (let i = 0; i < F.n; i++) {
        const k = i * PS;
        if (Math.min(P[k + 1], P[k + 4]) > 0.45 + F.frame[1]) continue;
        const di = cone(P, k, x, y, z);
        if (di < d) d = di;
      }
      const c = Math.max(0, 1 - d / 0.09);
      const ox = x - F.frame[0], oz = z - F.frame[2];
      const trunk = Math.exp(-(ox * ox + oz * oz) / 0.06);
      return 1 - 0.6 * c * c - 0.22 * trunk;
    }

    Object.assign(S, { FIG, figureSet, figureClear, figureSeen, drawFigures, figureFloor });
  }
  (root.Level0Parts || (root.Level0Parts = {}))['11-figures'] = install;
})(window);
