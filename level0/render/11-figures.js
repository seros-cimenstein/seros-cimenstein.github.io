'use strict';

/* People: solid bodies the renderer traces itself, lit by the same bake as the carpet and the
   walls, never a sprite or a cut-out. A body is up to PRIM_MAX round cones (shared/figure.js)
   blended with a smooth union. After the world is drawn, each body's box is projected to the
   screen and only the pixels inside it trace a ray: the cones the ray passes near are picked
   first, then the ray marches their distance field until it meets the body or the depth the
   world wrote for that pixel, so pillars and doorways hide a body like anything else. The
   carpet under a body darkens around the feet and under the trunk (figureFloor, called by the
   floor shading).

   Materials paint in the body's and head's frames (see paint()). */
(function (root) {
  function install(S) {
    const { WW, CENTER_LI, wLayers, windowState, sampleMap, TONE, TINT_LUT, FOG_RES, FOG_N, FOG_LUT } = S;
    const FIG_MAX = 4, PRIM_MAX = 64, PS = 20, STRIDE = 9;
    const SKIN = 0, HEAD = 1, HAIR = 2, SHIRT = 3, TROUSERS = 4, SHOE = 5, SLEEVE = 6, TEE = 7, SCARF = 8;
    const FUR = 9, FUR_HEAD = 10, APPLE = 11;
    const MATS = 12;
    const K = 0.022;            // smooth union width for Seref, metres
    const K_PUSH = 0.018;       // smooth union width for Pushistov's organic anatomy
    const FUR_MAX = 0.023;      // max fur shell thickness over the inner core, metres
    const FIG = { n: 0 };       // bodies shown; the floor shading skips all of this at 0

    // Precomputed 32x32x32 tileable 3D value noise table for fast per-pixel fur & blood.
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

    const figs = [];
    for (let i = 0; i < FIG_MAX; i++) {
      figs.push({ on: false, n: 0, P: new Float64Array(PRIM_MAX * PS), frame: new Float64Array(12),
        box: new Float64Array(6), pal: new Float64Array(MATS * 3), glasses: false,
        kind: 'seref', k: K, apple: new Float64Array(15) });
    }

    // Shape slots: 0-2 a, 3-5 b, 6 r1, 7 r2, 8 material, 9-11 b - a, 12 |b - a|², 13 r1 - r2,
    // 14 l² - (r1 - r2)², 15 1/l², 16-18 bounding sphere centre, 19 its radius.
    function figureSet(id, body) {
      const F = figs[id];
      if (!F) return;
      const isPush = body.kind === 'pushistov';
      const kUnion = isPush ? K_PUSH : K;
      const pad = isPush ? kUnion + FUR_MAX : kUnion;
      const srcN = Math.min(PRIM_MAX, body.n), src = body.prims, P = F.P, box = F.box;
      box[0] = box[1] = box[2] = Infinity; box[3] = box[4] = box[5] = -Infinity;
      F.apple[14] = 0;
      let dst = 0;
      for (let i = 0; i < srcN; i++) {
        const s = i * STRIDE;
        if (isPush && src[s + 8] === APPLE) {
          // Store apple separately so it stays crisp and un-blended with the skull fur.
          const ap = F.apple;
          const ax = src[s], ay = src[s + 1], az = src[s + 2];
          let ux = src[s + 3] - ax, uy = src[s + 4] - ay, uz = src[s + 5] - az;
          const ul = Math.hypot(ux, uy, uz) || 1;
          ux /= ul; uy /= ul; uz /= ul;
          // Build orthonormal basis (right, up, forward) around apple up axis.
          const fx = body.frame[9], fz = body.frame[11];
          let rx = uy * fz - uz * 0, ry = uz * fx - ux * fz, rz = ux * 0 - uy * fx;
          const rl = Math.hypot(rx, ry, rz) || 1;
          rx /= rl; ry /= rl; rz /= rl;
          const afx = ry * uz - rz * uy, afy = rz * ux - rx * uz, afz = rx * uy - ry * ux;
          const R = src[s + 6];
          ap[0] = ax; ap[1] = ay; ap[2] = az;
          ap[3] = ux; ap[4] = uy; ap[5] = uz;
          ap[6] = rx; ap[7] = ry; ap[8] = rz;
          ap[9] = afx; ap[10] = afy; ap[11] = afz;
          ap[12] = R; ap[13] = R + 0.020; ap[14] = 1;
          const eb = R + 0.020;
          box[0] = Math.min(box[0], ax - eb); box[1] = Math.min(box[1], ay - eb); box[2] = Math.min(box[2], az - eb);
          box[3] = Math.max(box[3], ax + eb); box[4] = Math.max(box[4], ay + eb); box[5] = Math.max(box[5], az + eb);
          continue;
        }
        const k = dst * PS;
        dst++;
        for (let j = 0; j < 9; j++) P[k + j] = src[s + j];
        const bx = P[k + 3] - P[k], by = P[k + 4] - P[k + 1], bz = P[k + 5] - P[k + 2];
        const l2 = Math.max(1e-10, bx * bx + by * by + bz * bz), rr = P[k + 6] - P[k + 7];
        P[k + 9] = bx; P[k + 10] = by; P[k + 11] = bz; P[k + 12] = l2; P[k + 13] = rr;
        P[k + 14] = l2 - rr * rr; P[k + 15] = 1 / l2;
        P[k + 16] = P[k] + bx / 2; P[k + 17] = P[k + 1] + by / 2; P[k + 18] = P[k + 2] + bz / 2;
        const r = Math.max(P[k + 6], P[k + 7]);
        P[k + 19] = Math.sqrt(l2) / 2 + r + pad;
        const br = isPush ? r + FUR_MAX : r;
        for (let a = 0; a < 3; a++) {
          box[a] = Math.min(box[a], P[k + a] - br, P[k + 3 + a] - br);
          box[3 + a] = Math.max(box[3 + a], P[k + a] + br, P[k + 3 + a] + br);
        }
      }
      F.n = dst;
      F.kind = isPush ? 'pushistov' : 'seref';
      F.k = kUnion;
      F.frame.set(body.frame);
      for (let m = 0; m < MATS; m++) {
        const c = body.palette[m] || body.palette[0] || body.palette[FUR] || [0.85, 0.86, 0.88];
        F.pal[m * 3] = c[0]; F.pal[m * 3 + 1] = c[1]; F.pal[m * 3 + 2] = c[2];
      }
      F.glasses = !!body.glasses;
      if (!F.on) { F.on = true; FIG.n++; }
    }
    function figureClear(id) {
      const F = figs[id];
      if (F && F.on) { F.on = false; FIG.n--; }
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
      return (Math.sqrt(x2 * a2 * il2) + yy * rr) * il2 - P[k + 6];
    }

    // The shapes one ray passes near, and the body's distance over just those.
    const pick = new Int32Array(PRIM_MAX);
    // Per-frame screen bounds of each shape, and per 8-pixel tile column the shapes over it.
    const rect = new Float64Array(PRIM_MAX * 4);
    let tileN = new Int32Array(0), tileL = new Int32Array(0);
    let picked = 0, near = 0;
    function field(P, x, y, z) {
      let d = 1e9, best = 1e9;
      for (let i = 0; i < picked; i++) {
        const k = pick[i], di = cone(P, k, x, y, z);
        if (di < best) { best = di; near = k; }
        const h = K - Math.abs(d - di);
        d = (d < di ? d : di) - (h > 0 ? h * h * 0.25 / K : 0);
      }
      return d;
    }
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

    let applePart = 0;
    function appleSDF(ap, x, y, z) {
      const qx = x - ap[0], qy = y - ap[1], qz = z - ap[2];
      const lx = qx * ap[6] + qy * ap[7] + qz * ap[8];
      const ly = qx * ap[3] + qy * ap[4] + qz * ap[5];
      const lz = qx * ap[9] + qy * ap[10] + qz * ap[11];
      const R = ap[12];
      const r2d = Math.hypot(lx, lz);
      let taper = 1 - 0.14 * (-ly / R);
      if (taper < 0.84) taper = 0.84; else if (taper > 1.06) taper = 1.06;
      const ay = ly * 1.12;
      let dimple = 0;
      if (ly > 0) dimple = 0.011 * Math.exp(-(r2d * r2d) / 0.00014);
      else dimple = -0.0035 * Math.exp(-(r2d * r2d) / 0.00010);
      const lobe = 0.0014 * Math.cos(5 * Math.atan2(lz, lx)) * Math.min(1, r2d / (R * 0.55));
      const tx = lx / taper, tz = lz / taper;
      const dBody = (Math.sqrt(tx * tx + (ay + dimple) * (ay + dimple) + tz * tz) - R - lobe) * 0.85;
      // Short woody stem rising out of the top dimple.
      const sy0 = R * 0.58;
      const pax = lx, pay = ly - sy0, paz = lz;
      const bax = 0.004, bay = R * 0.48, baz = -0.003;
      const bb = bax * bax + bay * bay + baz * baz;
      let h = (pax * bax + pay * bay + paz * baz) / bb;
      if (h < 0) h = 0; else if (h > 1) h = 1;
      const dx = pax - bax * h, dy = pay - bay * h, dz = paz - baz * h;
      const dStem = Math.sqrt(dx * dx + dy * dy + dz * dz) - 0.0022;
      if (dStem < dBody) { applePart = 1; return dStem; }
      applePart = 0;
      return dBody;
    }

    // Cheap value noise for cloth folds and hair strands.
    const hash = (x, y, z) => {
      let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1274126177);
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    };
    function noise(x, y, z) {
      const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
      const fx = x - ix, fy = y - iy, fz = z - iz;
      const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
      const a = hash(ix, iy, iz), b = hash(ix + 1, iy, iz), c = hash(ix, iy + 1, iz), d = hash(ix + 1, iy + 1, iz);
      const e = hash(ix, iy, iz + 1), f = hash(ix + 1, iy, iz + 1), g = hash(ix, iy + 1, iz + 1), h = hash(ix + 1, iy + 1, iz + 1);
      const l0 = a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
      const l1 = e + (f - e) * ux + (g - e) * uy + (e - f - g + h) * ux * uy;
      return l0 + (l1 - l0) * uz;
    }

    // Colour of the body at a hit, before light: writes col.
    const col = new Float64Array(3);
    function paint(F, mat, k, x, y, z, nx, ny, nz, foot) {
      const pal = F.pal, fr = F.frame;
      let r = pal[mat * 3], g = pal[mat * 3 + 1], b = pal[mat * 3 + 2];
      // Body frame: across (bx), up from the feet (by), forward (bz).
      const fx = fr[3], fz = fr[5];
      const ox = x - fr[0], oz = z - fr[2];
      const bx = ox * fz - oz * fx, by = y - fr[1], bz = ox * fx + oz * fz;
      // Where along its shape the hit lies, 0 at a, 1 at b.
      const P = F.P;
      const along = Math.max(0, Math.min(1, ((x - P[k]) * P[k + 9] + (y - P[k + 1]) * P[k + 10] + (z - P[k + 2]) * P[k + 11]) * P[k + 15]));
      const mix = (cr, cg, cb, a) => { r += (cr - r) * a; g += (cg - g) * a; b += (cb - b) * a; };
      const line = (dist, w) => { const a = 1 - Math.abs(dist) / Math.max(w, foot * 0.75); return a > 0 ? Math.min(1, a * Math.min(1, w / (foot * 0.75))) : 0; };
      const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
      const ss = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

      if (mat === HEAD) {
        // Head frame: across right (hx), up from head centre (hy), forward (hz).
        const hfx = fr[9], hfz = fr[11];
        const hox = x - fr[6], hoz = z - fr[8];
        const hx = hox * hfz - hoz * hfx, hy = y - fr[7], hz = hox * hfx + hoz * hfz;
        const hny = ny, hnz = nx * hfx + nz * hfz;
        const ax = Math.abs(hx);
        const skinN = noise(hx * 70, hy * 70, hz * 70) - 0.5;
        mix(r * 0.94, g * 0.93, b * 0.92, clamp01(skinN * 0.30 + 0.10));

        // Guard against any cranium skin peeking through the hair on the crown or back.
        const backHair = ss(-0.015, -0.032, hz) * ss(-0.055, -0.025, hy);
        const topHair = ss(0.044, 0.056, hy);
        if (backHair > 0 || topHair > 0) {
          const hm = Math.max(backHair, topHair);
          const cw = noise(hx * 40, hy * 40, hz * 40);
          mix(0.052 + 0.04 * cw, 0.042 + 0.03 * cw, 0.038 + 0.025 * cw, hm);
        }

        // Lean cheekbone warmth, sculpted lower-cheek hollow, ear hollows and sharper jaw shadow.
        const cheek = Math.exp(-((ax - 0.031) * (ax - 0.031) / 0.00045 + (hy + 0.012) * (hy + 0.012) / 0.00035)) * ss(0.02, 0.052, hz);
        mix(0.60, 0.39, 0.32, cheek * 0.22);
        const hollow = Math.exp(-((ax - 0.036) * (ax - 0.036) / 0.00036 + (hy + 0.038) * (hy + 0.038) / 0.00048)) * ss(0.005, 0.042, hz);
        mix(0.39, 0.27, 0.22, hollow * 0.36);
        const earHollow = ss(0.058, 0.070, ax) * ss(-0.030, 0.002, hy) * (1 - ss(0.002, 0.014, hy)) * ss(-0.028, 0.004, hz);
        mix(0.38, 0.27, 0.22, earHollow * 0.42);
        const jawShade = ss(-0.054, -0.084, hy) * ss(0.18, -0.35, hny);
        mix(0.31, 0.21, 0.17, jawShade * 0.56);

        // Sideburns tucked cleanly in front of the ears and choppy wavy bangs across the forehead.
        const sideburn = ss(0.050, 0.060, ax) * ss(-0.016, 0.008, hy) * ss(-0.018, 0.006, hz) * (1 - ss(0.014, 0.028, hz));
        mix(0.068, 0.056, 0.052, sideburn * (0.72 + 0.24 * noise(hx * 90, hy * 90, hz * 90)));
        const fringeEdge = 0.038 + 0.004 * Math.sin(hx * 95 + 0.6) + 0.003 * Math.cos(hx * 165) + 0.004 * (noise(hx * 65, hy * 65, hz * 65) - 0.5);
        const browShadow = ss(fringeEdge - 0.013, fringeEdge + 0.005, hy) * ss(0.022, 0.050, hz);
        mix(0.29, 0.20, 0.17, browShadow * 0.38);
        const hairline = ss(fringeEdge - 0.002, fringeEdge + 0.006, hy) * ss(0.010, 0.040, hz);
        mix(0.058, 0.048, 0.044, hairline * 0.94);

        if (hz > 0.028) {
          const front = ss(0.028, 0.048, hz);
          // Deeper-set Caucasian orbital sockets tucked under the brow ridge beside the nose bridge.
          const orb = Math.exp(-((ax - 0.025) * (ax - 0.025) / 0.00040 + (hy - 0.010) * (hy - 0.010) / 0.00023)) * front;
          const innerOrb = Math.exp(-((ax - 0.013) * (ax - 0.013) / 0.00011 + (hy - 0.012) * (hy - 0.012) / 0.00015)) * front;
          mix(0.25, 0.17, 0.145, clamp01(orb * 0.62 + innerOrb * 0.48));

          // Subtle brow-bone ridge light right above the deeper eye sockets.
          const browBone = Math.exp(-((ax - 0.024) * (ax - 0.024) / 0.00045 + (hy - 0.026) * (hy - 0.026) / 0.00004)) * front;
          mix(0.65, 0.49, 0.41, browBone * 0.26);

          // Calm, straighter natural dark eyebrows sitting low over the deep-set eyes.
          const browY = 0.0218 + 0.0020 * Math.sin(clamp01((ax - 0.008) / 0.038) * 2.5);
          const browIn = ss(0.007, 0.013, ax) * (1 - ss(0.042, 0.050, ax));
          const browW = 0.0052 - 0.0014 * ss(0.032, 0.048, ax);
          const browM = browIn * front * (1 - ss(browW * 0.35, browW, Math.abs(hy - browY)));
          const browTex = 0.72 + 0.28 * noise(hx * 150, hy * 110, hz * 80);
          mix(0.080, 0.064, 0.055, browM * browTex * 0.86);

          // Deeper-set open almond eyes with clear upper-eyelid crease.
          const ex = (ax - 0.0265) / 0.0138;
          const ey = (hy - 0.0055) / 0.0054;
          const eyeD = ex * ex + ey * ey;
          if (eyeD < 1.55) {
            const eyeOpen = (1 - ss(0.55, 1.0, eyeD)) * front;
            mix(0.45, 0.41, 0.37, eyeOpen * 0.72);
            const id = (ax - 0.0262) * (ax - 0.0262) + (hy - 0.0054) * (hy - 0.0054);
            const iris = (1 - ss(0.000028, 0.000048, id)) * eyeOpen;
            mix(0.11, 0.075, 0.055, iris * 0.90);
            const pupil = (1 - ss(0.000007, 0.000015, id)) * eyeOpen;
            mix(0.035, 0.028, 0.026, pupil * 0.92);
            const upperLid = line(hy - (0.0102 - 0.0030 * ex * ex), 0.0020) * (1 - ss(0.70, 1.12, Math.abs(ex))) * front;
            mix(0.09, 0.068, 0.058, upperLid * 0.82);
            const crease = line(hy - (0.0142 - 0.0026 * ex * ex), 0.0019) * (1 - ss(0.58, 1.05, Math.abs(ex))) * front;
            mix(0.28, 0.19, 0.16, crease * 0.54);
            const lowerLid = line(hy - (0.0002 + 0.0014 * ex * ex), 0.0015) * (1 - ss(0.55, 0.98, Math.abs(ex))) * front;
            mix(0.32, 0.22, 0.18, lowerLid * 0.42);
          }

          // Prominent straight nose bridge: crisp centre ridge highlight, shaded lateral planes,
          // and gentle underside bounce so the tip reads cleanly without a dark smudge.
          const bridgeHi = Math.exp(-(hx * hx / 0.000022 + (hy + 0.004) * (hy + 0.004) / 0.00052)) * ss(0.052, 0.070, hz);
          mix(0.66, 0.50, 0.42, bridgeHi * 0.34);
          const noseSide = Math.exp(-((ax - 0.0102) * (ax - 0.0102) / 0.000026 + (hy + 0.007) * (hy + 0.007) / 0.00046)) * front;
          mix(0.38, 0.26, 0.21, noseSide * 0.36);
          const underBounce = Math.exp(-(hx * hx / 0.00018 + (hy + 0.029) * (hy + 0.029) / 0.000055)) * ss(0.056, 0.074, hz) * ss(-0.15, -0.65, hny);
          mix(0.70, 0.52, 0.43, underBounce * 0.45);

          // Relaxed natural mouth positioned on the longer lower face, above a defined chin pad.
          const mx = ax / 0.0242;
          if (mx < 1.25 && hy > -0.088 && hy < -0.040) {
            const bow = 0.0014 * Math.cos(Math.min(1, mx) * 3.14159);
            const lipCenter = -0.0545 + 0.0015 * mx * mx;
            const upperH = 0.0046 * (1 - 0.58 * mx * mx) + bow * 0.5;
            const lowerH = 0.0066 * (1 - 0.48 * mx * mx);
            const lipMask = (1 - ss(0.78, 1.05, mx)) * front;
            if (hy > lipCenter && hy < lipCenter + upperH) {
              const a = (1 - ss(upperH * 0.45, upperH, hy - lipCenter)) * lipMask;
              mix(0.38, 0.21, 0.19, a * 0.74);
            } else if (hy <= lipCenter && hy > lipCenter - lowerH) {
              const a = (1 - ss(lowerH * 0.45, lowerH, lipCenter - hy)) * lipMask;
              mix(0.46, 0.27, 0.24, a * 0.64);
            }
            const part = line(hy - lipCenter, 0.0015) * (1 - ss(0.72, 1.02, mx)) * front;
            mix(0.22, 0.12, 0.11, part * 0.58);
            const chinHollow = Math.exp(-(hx * hx / 0.00024 + (hy + 0.064) * (hy + 0.064) / 0.000028)) * front;
            mix(0.37, 0.25, 0.21, chinHollow * 0.34);
            const chinPad = Math.exp(-(hx * hx / 0.00028 + (hy + 0.078) * (hy + 0.078) / 0.00008)) * front;
            mix(0.64, 0.48, 0.40, chinPad * 0.22);
          }
        }

        // Semi-rimless rectangular glasses fitted to the slimmer face: dark upper half-rim,
        // subtle smoked lens shade, faint rimless lower edge, bright silver hinges and temples.
        if (F.glasses) {
          const cx = 0.030, cy = 0.0055, hw = 0.0215, hh = 0.0125, cr = 0.0038;
          const dx = Math.abs(ax - cx) - (hw - cr), dy = Math.abs(hy - cy) - (hh - cr);
          const qx = dx > 0 ? dx : 0, qy = dy > 0 ? dy : 0;
          const dLens = Math.sqrt(qx * qx + qy * qy) + Math.min(Math.max(dx, dy), 0) - cr;
          if (hz > 0.036 && hnz > 0.20) {
            const gFront = ss(0.036, 0.050, hz);
            if (dLens < 0) {
              mix(0.20, 0.22, 0.26, 0.22 * gFront);
              const glint = ss(0.004, 0.015, hy - cy + (ax - cx) * 0.45) * ss(-0.006, 0.0, dLens);
              mix(0.68, 0.72, 0.76, glint * 0.20 * gFront);
            }
            if (hy > cy + 0.0005) {
              const topRim = line(dLens, 0.0021) * gFront;
              mix(0.075, 0.080, 0.090, topRim * 0.94);
            } else {
              const botRim = line(dLens, 0.0012) * gFront;
              mix(0.50, 0.53, 0.58, botRim * 0.26);
            }
            if (ax < 0.011) {
              const bridge = line(hy - (cy + 0.009), 0.0020) * gFront;
              mix(0.09, 0.095, 0.105, bridge * 0.92);
            }
          }
          // Bright metallic endpieces at the outer corners and slim temples running back to the ears.
          if (ax > 0.046 && hz > 0.016 && hz < 0.064) {
            const hinge = line(hy - (cy + 0.0095), 0.0029) * ss(0.046, 0.051, ax) * (1 - ss(0.061, 0.066, ax));
            mix(0.66, 0.68, 0.72, hinge * 0.92);
          }
          if (ax > 0.044 && hz <= 0.048 && hz >= -0.020) {
            const ty = (cy + 0.0095) - (0.048 - hz) * 0.085;
            const temple = line(hy - ty, 0.0021) * ss(0.044, 0.052, ax);
            mix(0.42, 0.44, 0.48, temple * 0.90);
          }
        }
      } else if (mat === HAIR) {
        // Thick wavy dark brown-black hair with curl clumps and warm chestnut top sheen.
        const hfx = fr[9], hfz = fr[11];
        const hox = x - fr[6], hoz = z - fr[8];
        const hx = hox * hfz - hoz * hfx, hy = y - fr[7], hz = hox * hfx + hoz * hfz;
        const clump = noise(hx * 28, hy * 26, hz * 28);
        const strand = noise(hx * 78, hy * 44, hz * 78);
        const wave = 0.55 * clump + 0.45 * strand;
        mix(0.028, 0.024, 0.024, (1 - wave) * 0.65);
        const sheen = ss(0.44, 0.84, wave) * (0.30 + 0.70 * clamp01(ny));
        mix(0.15, 0.115, 0.092, sheen * 0.65);
      } else if (mat === SCARF) {
        // Dark charcoal folded neck gaiter with wrapped creases and soft knit grain.
        const fold = Math.sin(by * 170 + bx * 24 + noise(bx * 22, by * 22, bz * 22) * 3.8);
        const knit = noise(bx * 120, by * 120, bz * 120) - 0.5;
        if (fold > 0) mix(0.20, 0.21, 0.23, fold * 0.45);
        else mix(0.048, 0.050, 0.058, -fold * 0.55);
        mix(r * 0.9, g * 0.9, b * 0.9, clamp01(knit * 0.3 + 0.1));
      } else if (mat === SHIRT) {
        // Open olive-brown utility overshirt: twill weave, drape folds, placket, buttons, pockets.
        const drape = noise(bx * 18, by * 6.5, bz * 18) - 0.5;
        const twill = noise(bx * 62 + by * 28, by * 62, bz * 62) - 0.5;
        const shade = 1 + drape * 0.24 + twill * 0.08;
        r *= shade; g *= shade; b *= shade;
        const ax = Math.abs(bx);
        // Front placket seam, open inner edge darkening, horn buttons and chest pocket flaps.
        if (bz > 0.035 && by > 0.81 && by < 1.44) {
          const placketEdge = ss(0.086, 0.066, ax);
          mix(r * 0.72, g * 0.70, b * 0.66, placketEdge * 0.42);
          const pSeam = line(ax - 0.092, 0.0018);
          mix(r * 0.62, g * 0.60, b * 0.56, pSeam * 0.50);
          // Horn buttons spaced down his right front placket.
          if (bx > 0.066 && bx < 0.094 && by > 0.86 && by < 1.38) {
            const gy = ((by - 0.90) % 0.105 + 0.105) % 0.105 - 0.0525;
            const bd = Math.sqrt((bx - 0.080) * (bx - 0.080) + gy * gy);
            if (bd < 0.0068) mix(0.09, 0.075, 0.055, (1 - ss(0.0040, 0.0068, bd)) * 0.85);
          }
          // Left and right utility chest pockets with stitched flaps.
          if (ax > 0.098 && ax < 0.170 && by > 1.195 && by < 1.335) {
            const pBox = Math.max(Math.abs(ax - 0.134) - 0.032, Math.abs(by - 1.262) - 0.064);
            const pLine = line(pBox, 0.0017);
            mix(r * 0.65, g * 0.62, b * 0.58, pLine * 0.52);
            const flap = line(by - 1.300, 0.0020) * (1 - ss(0.030, 0.034, Math.abs(ax - 0.134)));
            mix(r * 0.55, g * 0.52, b * 0.48, flap * 0.65);
            const flapShade = ss(1.288, 1.298, by) * (1 - ss(1.299, 1.304, by)) * (1 - ss(0.030, 0.034, Math.abs(ax - 0.134)));
            mix(r * 0.70, g * 0.67, b * 0.62, flapShade * 0.50);
          }
        }
        // Collar fold shadow and edge stitching framing the dark neck gaiter.
        if (by > 1.425 && ax < 0.118) {
          const collarEdge = line((by - 1.435) - (ax - 0.068) * 0.85, 0.0022) * ss(0.030, 0.055, bz) * ss(0.062, 0.072, ax);
          mix(r * 0.52, g * 0.50, b * 0.46, collarEdge * 0.65);
        }
        // Back yoke horizontal seam and subtle centre back pleat.
        if (bz < -0.045) {
          const yoke = line(by - 1.365, 0.0020);
          mix(r * 0.68, g * 0.65, b * 0.60, yoke * 0.48);
          const pleat = Math.exp(-bx * bx / 0.00055) * ss(0.86, 1.0, by) * (1 - ss(1.33, 1.37, by));
          mix(r * 0.80, g * 0.78, b * 0.74, pleat * 0.36);
        }
        // Bottom hem stitching and gentle edge shadow.
        if (by < 0.855) {
          const hem = line(by - 0.830, 0.0018);
          mix(r * 0.65, g * 0.62, b * 0.58, hem * 0.52);
          mix(r * 0.72, g * 0.70, b * 0.66, ss(0.832, 0.808, by) * 0.42);
        }
      } else if (mat === SLEEVE) {
        // Matching olive-brown sleeves with subtle inner-elbow folds and buttoned wrist cuffs.
        const drape = noise(bx * 22, by * 10, bz * 22) - 0.5;
        const twill = noise(bx * 62 + by * 28, by * 62, bz * 62) - 0.5;
        let shade = 1 + drape * 0.24 + twill * 0.08;
        const innerBend = ss(-0.02, 0.02, bz);
        const elbow = Math.exp(-((by - 1.11) * (by - 1.11)) / 0.0030) * Math.sin(by * 95 + drape * 5) * innerBend;
        shade *= 1 + elbow * 0.06;
        r *= shade; g *= shade; b *= shade;
        // Buttoned wrist cuff at the bottom of the forearm.
        if (by < 0.920) {
          const cuffSeam = line(by - 0.902, 0.0020);
          mix(r * 0.60, g * 0.57, b * 0.54, cuffSeam * 0.65);
          if (by < 0.902) {
            mix(r * 0.92, g * 0.92, b * 0.90, 0.30);
            const cuffEdge = ss(0.862, 0.840, by);
            mix(r * 0.68, g * 0.65, b * 0.60, cuffEdge * 0.42);
            const btnD = Math.sqrt((by - 0.876) * (by - 0.876) + (bz - 0.008) * (bz - 0.008));
            if (btnD < 0.0062 && Math.abs(bx) > 0.24) mix(0.09, 0.075, 0.055, (1 - ss(0.0038, 0.0062, btnD)) * 0.85);
          }
        }
      } else if (mat === TEE) {
        // Dark forest-green graphic tee visible through the open overshirt front.
        const fold = noise(bx * 24, by * 10, bz * 24) - 0.5;
        const shade = 1 + fold * 0.18;
        r *= shade; g *= shade; b *= shade;
        const ax = Math.abs(bx);
        // Crisp cast shadow from the overlapping open overshirt panels on either side.
        const panelShade = ss(0.056, 0.068, ax);
        mix(0.032, 0.042, 0.036, panelShade * 0.78);
        // Retro varsity chest print: chunky ochre-orange block lettering above cream sub-text.
        if (bz > 0.050 && ax < 0.050) {
          const printFade = 1 - ss(0.044, 0.050, ax);
          // Four blocky varsity letter glyphs spanning y = 1.235..1.315, ordered left to right.
          if (by > 1.234 && by < 1.316) {
            const u = (0.046 - bx) / 0.023;
            const ci = Math.floor(u);
            const lx = u - ci, ly = (by - 1.236) / 0.078;
            let ink = 0;
            if (ci >= 0 && ci < 4 && lx > 0.10 && lx < 0.90 && ly > 0.02 && ly < 0.98) {
              const barL = lx < 0.34, barR = lx > 0.66, barT = ly > 0.74, barB = ly < 0.24, barM = ly > 0.42 && ly < 0.60;
              if (ci === 0) ink = (barL || barT || barB || (barR && ly < 0.56) || (barM && lx > 0.48)) ? 1 : 0;
              else if (ci === 1) ink = (barL || barR || barT || barB) ? 1 : 0;
              else if (ci === 2) ink = (barL || barR || barT || barM) ? 1 : 0;
              else ink = (barL || barB) ? 1 : 0;
            }
            if (ink > 0) {
              const wear = 0.80 + 0.20 * noise(bx * 110, by * 110, bz * 110);
              mix(0.48, 0.22, 0.075, ink * wear * printFade * 0.88);
            }
          }
          // Cream-white varsity sub-text row directly below the orange lettering.
          if (by > 1.200 && by < 1.224 && ax < 0.046) {
            const su = (0.045 - bx) / 0.009;
            const slx = su - Math.floor(su);
            const sly = (by - 1.202) / 0.020;
            const glyph = (slx > 0.16 && slx < 0.82 && sly > 0.08 && sly < 0.92 && Math.floor(su) !== 5) ? 1 : 0;
            const hole = (slx > 0.38 && slx < 0.60 && sly > 0.32 && sly < 0.68) ? 1 : 0;
            if (glyph && !hole) mix(0.60, 0.58, 0.52, printFade * 0.78);
          }
        }
        // Clean horizontal tee hem and dark charcoal waistband peeking below the tee.
        if (by < 0.935) {
          const hem = line(by - 0.922, 0.0020);
          mix(0.04, 0.05, 0.045, hem * 0.72);
          if (by < 0.918) mix(0.062, 0.065, 0.074, ss(0.918, 0.908, by) * 0.98);
        }
      } else if (mat === TROUSERS) {
        // Dark charcoal-black relaxed utility trousers with waistband, side seams and gentle drape.
        const fold = noise(bx * 18, by * 7.5, bz * 18) - 0.5;
        const weave = noise(bx * 75, by * 75, bz * 75) - 0.5;
        const shade = 1 + fold * 0.24 + weave * 0.09;
        r *= shade; g *= shade; b *= shade;
        const ax = Math.abs(bx);
        // Waistband and matte black belt with a muted metal buckle at front centre.
        if (by > 0.865) {
          mix(0.044, 0.045, 0.050, ss(0.865, 0.880, by) * 0.75);
          if (bz > 0.04 && ax < 0.022 && by > 0.875 && by < 0.912) {
            const bBox = Math.max(ax - 0.017, Math.abs(by - 0.894) - 0.013);
            const buckle = line(bBox, 0.0024);
            mix(0.30, 0.31, 0.33, buckle * 0.82);
          }
        }
        // Subtle front fly seam, outer leg seam and relaxed cargo pocket flap.
        if (bz > 0.03 && by > 0.76 && by < 0.87) {
          mix(r * 0.55, g * 0.55, b * 0.58, line(bx, 0.0018) * 0.60);
        }
        if (ax > 0.155 && Math.abs(bz) < 0.035 && by > 0.12 && by < 0.82) {
          mix(r * 0.65, g * 0.65, b * 0.68, line(bz + 0.005, 0.0018) * 0.48);
          if (by > 0.54 && by < 0.70) {
            const cBox = Math.max(Math.abs(bz + 0.002) - 0.040, Math.abs(by - 0.62) - 0.072);
            mix(r * 0.55, g * 0.55, b * 0.58, line(cBox, 0.0020) * 0.60);
          }
        }
        if (by < 0.115) mix(r * 0.65, g * 0.65, b * 0.68, ss(0.115, 0.085, by) * 0.45);
      } else if (mat === SHOE) {
        // Merrell Vapor Glove barefoot shoes: snug black breathable mesh upper over a thin,
        // zero-drop bright orange Vibram outsole wrapping slightly up the toe, arch and heel.
        const footZ = bz - (bx > 0 ? 0.086 : 0.070);
        const footX = Math.abs(bx) - (bx > 0 ? 0.124 : 0.122);
        const mesh = (noise(bx * 180, by * 180, bz * 180) - 0.5) * 0.20 + (Math.sin(bx * 420) * Math.sin(bz * 420)) * 0.05;
        r *= 1 + mesh; g *= 1 + mesh; b *= 1 + mesh;

        // Thin bright orange Vibram outsole with curved wrap-up at toe bumper, arch and heel.
        const toeWrap = ss(0.056, 0.094, footZ) * 0.010;
        const heelWrap = ss(-0.076, -0.112, footZ) * 0.005;
        const archWave = Math.exp(-((footZ + 0.005) * (footZ + 0.005)) / 0.0014) * 0.0038;
        const soleH = 0.0115 + toeWrap + heelWrap + archWave;
        if (by < soleH + 0.003) {
          const soleMask = 1 - ss(soleH - 0.0022, soleH + 0.0008, by);
          const lug = 0.92 + 0.08 * Math.sin(footZ * 260 + bx * 180);
          mix(1.0 * lug, 0.36 * lug, 0.02 * lug, soleMask * 0.97);
          const seam = line(by - soleH, 0.0014);
          mix(0.032, 0.032, 0.036, seam * 0.72);
          if (by < 0.003) mix(0.55, 0.18, 0.02, (1 - ss(0.001, 0.003, by)) * 0.42);
        } else {
          // Subtle dark TPU side stability ribs and low-profile snug laces across the slim instep.
          const rib1 = line(by - (0.021 + (footZ + 0.02) * 0.26), 0.0018) * ss(-0.055, -0.030, footZ) * (1 - ss(0.010, 0.035, footZ));
          const rib2 = line(by - (0.027 + (footZ + 0.05) * 0.26), 0.0017) * ss(-0.075, -0.050, footZ) * (1 - ss(-0.015, 0.008, footZ));
          mix(0.130, 0.135, 0.148, clamp01(rib1 + rib2) * 0.55);
          if (ny > 0.35 && footZ > -0.052 && footZ < 0.030 && Math.abs(footX) < 0.020) {
            const lace = line((((footZ + 0.052) % 0.014) + 0.014) % 0.014 - 0.007, 0.0020) * (1 - ss(0.014, 0.020, Math.abs(footX)));
            mix(0.17, 0.175, 0.19, lace * 0.65);
          }
        }
      } else if (mat === SKIN) {
        // Hands and fingers: warm skin tone with subtle palm shade and knuckle creases.
        const skinN = noise(bx * 80, by * 80, bz * 80) - 0.5;
        r *= 1 + skinN * 0.08; g *= 1 + skinN * 0.08; b *= 1 + skinN * 0.08;
        const inner = clamp01(-(nx * fz - nz * fx) * (bx > 0 ? 1 : -1));
        mix(r * 0.80, g * 0.76, b * 0.74, inner * 0.35);
        if (by < 0.76) {
          const finger = line(((bz - 0.038) % 0.014) - 0.007, 0.0014);
          mix(r * 0.72, g * 0.68, b * 0.65, finger * 0.35);
        }
      }
      col[0] = r; col[1] = g; col[2] = b;
    }

    // Blood saturation field [0..1] for Pushistov: soaked crown around the apple, asymmetric
    // clumpy face/temple/nape drips, and gravity streaks onto neck and upper chest.
    const ss01 = (a, b, v) => { const t = (v - a) / (b - a); return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t); };
    function wrapAngDiff(a, b) {
      let d = a - b;
      while (d > Math.PI) d -= 6.283185307;
      while (d < -Math.PI) d += 6.283185307;
      return d;
    }
    function bloodAt(fr, hx, hy, hz, bx, by, bz) {
      if (by < 1.24) return 0;
      const nLow = fnoise(hx * 24 + 2.1, hy * 20 + 1.4, hz * 24 + 4.7) - 0.5;
      const nMid = fnoise(hx * 65 + 5.2, hy * 26 + 3.1, hz * 65 + 0.9) - 0.5;
      const nFine = fnoise(hx * 190, hy * 58, hz * 190);
      const ang = Math.atan2(hx, hz);
      const wAng = ang + 0.34 * nLow + 0.16 * nMid;

      // Ragged heavy crown soak around the lodged apple, asymmetric over forehead & sides.
      const crownEdge = 0.036 + 0.022 * Math.sin(wAng * 2.0 + 1.3) + 0.018 * Math.cos(wAng * 3.0 - 0.2) + 0.052 * nLow + 0.026 * nMid;
      let b = ss01(crownEdge - 0.020, crownEdge + 0.016, hy);
      // Dark clotted wound pool near top of head.
      const topSoak = ss01(0.056, 0.098, hy);
      if (topSoak > 0) b = Math.min(1, b + topSoak * 0.55);

      // Asymmetric soaked patches & drips (matching 2012-closeup.png: messy upper forehead/temple clot,
      // cleaner lower white face/chin, and drips running onto neck/chest).
      if (hy > -0.115 && hy < 0.085) {
        const drip = (a0, w, yBot, str) => {
          const da = wrapAngDiff(wAng, a0) / w;
          const aMask = Math.exp(-da * da * 2.3);
          const yMask = ss01(yBot - 0.018, yBot + 0.024, hy + nLow * 0.028);
          return str * aMask * yMask;
        };
        let dMax = drip(-0.26, 0.32, -0.012, 0.95);      // off-center forehead/brow blood patch
        dMax = Math.max(dMax, drip(-0.88, 0.52, -0.055, 0.96)); // left temple/cheek soak
        dMax = Math.max(dMax, drip(0.92, 0.42, -0.048, 0.92));  // right temple/cheek soak
        dMax = Math.max(dMax, drip(0.38, 0.18, -0.030, 0.84));  // smaller right-brow streak
        dMax = Math.max(dMax, drip(-2.35, 0.54, -0.068, 0.90)); // back-left nape soak
        dMax = Math.max(dMax, drip(2.45, 0.50, -0.058, 0.86));  // back-right nape soak
        dMax *= 0.65 + 0.62 * nFine;
        if (dMax > b) b = dMax;
      }

      // Organic neck & upper chest drips (deep crimson trails on throat/chest fur).
      if (by < 1.545 && by > 1.275) {
        const bxw = bx + nLow * 0.016 + nMid * 0.008;
        if (bz > 0.002) {
          const streak = (cx0, cw, yEnd, str) => {
            const dx = (bxw - cx0) / cw;
            const s = Math.exp(-dx * dx * 2.7) * ss01(yEnd - 0.014, yEnd + 0.022, by) * (1 - ss01(1.505, 1.545, by));
            return str * s;
          };
          let cDrip = streak(-0.024, 0.010, 1.345, 0.88);
          cDrip = Math.max(cDrip, streak(0.016, 0.009, 1.295, 0.84));
          cDrip = Math.max(cDrip, streak(0.046, 0.010, 1.390, 0.76));
          const d1 = Math.hypot((bx - 0.026) * 1.1, (by - 1.355) * 0.85);
          if (d1 < 0.012) cDrip = Math.max(cDrip, (1 - ss01(0.004, 0.012, d1)) * 0.80);
          cDrip *= 0.55 + 0.70 * nFine;
          if (cDrip > b) b = cDrip;
        } else if (bz < -0.012 && by > 1.39) {
          const nDrip = Math.max(
            Math.exp(-Math.pow((bxw + 0.028) / 0.014, 2) * 2.4),
            Math.exp(-Math.pow((bxw - 0.024) / 0.013, 2) * 2.4) * 0.85
          ) * ss01(1.395, 1.445, by) * (1 - ss01(1.515, 1.555, by)) * (0.58 + 0.65 * nFine);
          if (nDrip > b) b = nDrip;
        }
      }
      return b < 0 ? 0 : b > 1 ? 1 : b;
    }

    // Trace one pixel for Pushistov: solid anatomical core + 3D volumetric fur shell + lodged apple.
    function tracePushistov(F, T, p, px, py, ex, ey, ez, dx, dy, dz, t0, t1, f, invF, wox, woz, L, vx, vy) {
      const out = T.px, depth = T.depth;
      const P = F.P, fr = F.frame, ap = F.apple, hasApp = ap[14] > 0;
      const fx = fr[3], fz = fr[5], hfx = fr[9], hfz = fr[11];
      let appNear = false;
      if (hasApp) {
        const ocx = ap[0] - ex, ocy = ap[1] - ey, ocz = ap[2] - ez;
        const tc = ocx * dx + ocy * dy + ocz * dz, R = ap[13];
        const d2 = ocx * ocx + ocy * ocy + ocz * ocz - tc * tc;
        if (d2 <= R * R) {
          const sr = Math.sqrt(R * R - d2);
          if (tc + sr >= t0 && tc - sr <= t1) appNear = true;
        }
      }
      if (picked === 0 && !appNear) return;

      let tStart = t1;
      for (let i = 0; i < picked; i++) {
        const k = pick[i];
        const ocx = P[k + 16] - ex, ocy = P[k + 17] - ey, ocz = P[k + 18] - ez;
        const tc = ocx * dx + ocy * dy + ocz * dz, R = P[k + 19];
        const sr = Math.sqrt(Math.max(0, R * R - (ocx * ocx + ocy * ocy + ocz * ocz - tc * tc)));
        if (tc - sr < tStart) tStart = tc - sr;
      }
      if (appNear) {
        const ocx = ap[0] - ex, ocy = ap[1] - ey, ocz = ap[2] - ez;
        const tc = ocx * dx + ocy * dy + ocz * dz, R = ap[13];
        const sr = Math.sqrt(Math.max(0, R * R - (ocx * ocx + ocy * ocy + ocz * ocz - tc * tc)));
        if (tc - sr < tStart) tStart = tc - sr;
      }

      let t = Math.max(t0, tStart, 0.02);
      const tol = 0.3 * invF;
      let hitKind = 0; // 1 = fur envelope, 2 = apple
      let minQ = Infinity, minT = 0, dEnvHit = 0;
      for (let s = 0; s < 42; s++) {
        const pxw = ex + dx * t, pyw = ey + dy * t, pzw = ez + dz * t;
        const dBody = picked > 0 ? fieldK(P, pxw, pyw, pzw, K_PUSH) - FUR_MAX : 1e9;
        const dApp = appNear ? appleSDF(ap, pxw, pyw, pzw) : 1e9;
        const d = dBody < dApp ? dBody : dApp;
        if (d < 0.0004 + t * tol) {
          hitKind = dApp < dBody ? 2 : 1;
          dEnvHit = d;
          break;
        }
        const q = d / t;
        if (q < minQ) { minQ = q; minT = t; }
        t += d;
        if (t > t1) break;
      }

      let appleAlpha = 1;
      if (hitKind === 0) {
        appleAlpha = 1 - minQ * f / 0.7;
        if (appleAlpha <= 0.02) return;
        t = minT;
        const pxw = ex + dx * t, pyw = ey + dy * t, pzw = ez + dz * t;
        const dBody = picked > 0 ? fieldK(P, pxw, pyw, pzw, K_PUSH) - FUR_MAX : 1e9;
        const dApp = appNear ? appleSDF(ap, pxw, pyw, pzw) : 1e9;
        if (dApp <= dBody) {
          hitKind = 2;
          dEnvHit = dApp;
        } else {
          // Grazing the outermost fur tips within 1 pixel: trace shell from minT.
          hitKind = 1;
          dEnvHit = dBody;
        }
      }

      // Accumulate volumetric fur if we entered the fur shell first, or shade apple directly.
      let accR = 0, accG = 0, accB = 0, accA = 0;
      let finalT = t, hitApple = (hitKind === 2);

      if (hitKind === 1) {
        const hx0 = ex + dx * t, hy0 = ey + dy * t, hz0 = ez + dz * t;
        const dBody0 = dEnvHit + FUR_MAX;
        const e = 0.0014 + t * 0.0007;
        let nx = fieldK(P, hx0 + e, hy0, hz0, K_PUSH) - dBody0;
        let ny = fieldK(P, hx0, hy0 + e, hz0, K_PUSH) - dBody0;
        let nz = fieldK(P, hx0, hy0, hz0 + e, K_PUSH) - dBody0;
        const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;

        // Macro crease AO once at entry.
        const o1 = fieldK(P, hx0 + nx * 0.042, hy0 + ny * 0.042, hz0 + nz * 0.042, K_PUSH);
        let ao = 1 - 7.5 * Math.max(0, 0.042 - o1);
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

        const facing = Math.max(0, -(nx * dx + ny * dy + nz * dz));
        const foot = t * invF;
        const mip = Math.max(0, Math.min(1, 1 - foot * 75));
        const bodyR = F.pal[FUR * 3], bodyG = F.pal[FUR * 3 + 1], bodyB = F.pal[FUR * 3 + 2];

        // Body-local tangent normal for directional hair droop.
        const lnx = nx * fz - nz * fx, lnz = nx * fx + nz * fz;
        const grazing = facing < 0.36;
        const steps = foot > 0.008 ? 3 : (grazing ? 7 : 4);
        const pathEst = grazing ? 0.068 : Math.max(0.014, Math.min(0.068, dBody0 / Math.max(0.35, facing)));
        const ds = pathEst / steps;

        // Evaluate blood saturation once near mid-shell per pixel (varies negligibly across 2 cm fur depth).
        const by0 = hy0 - fr[1];
        let blood = 0;
        let onHead = 0, onMitt = 0;
        {
          const bm = Math.min(pathEst * 0.45, Math.max(0, t1 - t));
          const mx = hx0 + dx * bm, my = hy0 + dy * bm, mz = hz0 + dz * bm;
          const mby = my - fr[1];
          const mox = mx - fr[0], moz = mz - fr[2];
          const mbx = mox * fz - moz * fx, mbz = mox * fx + moz * fz;
          onHead = mby > 1.54 ? ss01(1.54, 1.60, mby) : 0;
          onMitt = mby < 0.90 && Math.abs(mbx) > 0.18 ? 1 : 0;
          if (mby > 1.24) {
            const hox = mx - fr[6], hoz = mz - fr[8];
            const hx = hox * hfz - hoz * hfx, hy = my - fr[7], hz = hox * hfx + hoz * hfz;
            blood = bloodAt(fr, hx, hy, hz, mbx, mby, mbz);
          }
        }
        const furLen = (0.0215 - 0.0055 * onHead + 0.0015 * onMitt) * (1 - 0.24 * blood);
        const stepOpacity = grazing ? 0.70 : 0.74;

        let ts = t;
        let dCur = dBody0;

        for (let si = 0; si < steps; si++) {
          const tm = ts + ds * 0.5;
          if (tm > t1) break;
          const x = ex + dx * tm, y = ey + dy * tm, z = ez + dz * tm;
          if (appNear && by0 > 1.64) {
            const dA = appleSDF(ap, x, y, z);
            if (dA <= 0.0006) {
              hitApple = true;
              finalT = tm;
              break;
            }
          }
          if (grazing) {
            dCur = fieldK(P, x, y, z, K_PUSH);
            if (si > 0 && dCur > FUR_MAX + 0.002) break;
          } else {
            dCur = dBody0 - (si + 0.5) * ds * facing;
          }

          // Body frame for 3D fur strand lookup.
          const ox = x - fr[0], oz = z - fr[2];
          const bx = ox * fz - oz * fx, by = y - fr[1], bz = ox * fx + oz * fz;

          if (dCur <= 0) {
            // Reached solid undercoat: fill remaining opacity with shaded cool-white root coat.
            const rem = 1 - accA;
            let cr = bodyR * 0.62, cg = bodyG * 0.63, cb = bodyB * 0.66;
            if (blood > 0) {
              const b1 = ss01(0, 0.40, blood), b2 = ss01(0.45, 0.92, blood);
              const br = 0.62 * (1 - b1) + 0.42 * b1 + (0.12 - 0.42) * b2;
              const bg = 0.08 * (1 - b1) + 0.020 * b1 + (0.008 - 0.020) * b2;
              const bb = 0.07 * (1 - b1) + 0.016 * b1 + (0.008 - 0.016) * b2;
              cr += (br - cr) * blood; cg += (bg - cg) * blood; cb += (bb - cb) * blood;
            }
            const lRoot = baseLit * 0.72;
            accR += rem * cr * lRoot; accG += rem * cg * lRoot; accB += rem * cb * lRoot;
            accA = 1;
            finalT = tm;
            break;
          }

          if (dCur < furLen) {
            const u = dCur / furLen;
            // Fine dense fur fibers stretched along hair shaft and drooping softly with gravity.
            const wx = bx - lnx * 0.008 * u * u;
            const wy = by + 0.013 * u * u;
            const wz = bz - lnz * 0.008 * u * u;
            const nFine = fnoise(wx * 340, wy * 115, wz * 340);
            const nMid = fnoise(wx * 145 + 3.1, wy * 68 + 1.7, wz * 145 + 5.3);
            const strand = (0.5 + (nFine - 0.5) * mip) * 0.62 + nMid * 0.38;

            // Directional micro-shadow across fine tufts (rich plush texture without dark blotches).
            const nLit = fnoise(wx * 145 + 3.1 + ldx * 0.35, wy * 68 + 1.92, wz * 145 + 5.3 + ldz * 0.35);
            const tuftShade = Math.max(0.72, Math.min(1.12, 0.91 + 0.52 * (nMid - nLit)));

            // Distinct wispy hair tips at outer shell, dense plush body below u=0.55.
            const tipBand = 0.10 + Math.min(0.22, foot * 26);
            const tCenter = u * (0.86 - 0.10 * blood);
            let rho = ss01(tCenter - tipBand, tCenter + tipBand, strand);
            if (u < 0.22) rho = Math.max(rho, 1 - u / 0.22);
            if (foot > 0.007) rho = Math.min(1, rho + (1 - rho) * Math.min(0.65, (foot - 0.007) * 65));

            const stepA = rho * stepOpacity * (1 - accA);
            if (stepA > 0.002) {
              let cr = bodyR, cg = bodyG, cb = bodyB;
              if (blood > 0) {
                const b1 = ss01(0, 0.40, blood), b2 = ss01(0.45, 0.92, blood);
                const br = 0.70 * (1 - b1) + 0.50 * b1 + (0.14 - 0.50) * b2;
                const bg = 0.12 * (1 - b1) + 0.024 * b1 + (0.009 - 0.024) * b2;
                const bb = 0.10 * (1 - b1) + 0.018 * b1 + (0.009 - 0.018) * b2;
                cr += (br - cr) * blood; cg += (bg - cg) * blood; cb += (bb - cb) * blood;
              }
              const depthAO = 0.60 + 0.42 * u;
              const rim = (1 - blood * 0.80) * 0.09 * Math.pow(1 - facing, 1.8) * u * wl;
              const lStep = baseLit * depthAO * tuftShade + rim;
              accR += stepA * cr * lStep;
              accG += stepA * cg * lStep;
              accB += stepA * cb * lStep;
              accA += stepA;
              if (accA > 0.985) { accA = 1; finalT = tm; break; }
            }
          }
          ts += ds;
        }
      }

      // If we hit the solid apple (either directly or behind outer wispy fur tips), shade it and composite behind accA.
      if (hitApple && accA < 0.99) {
        const hx = ex + dx * finalT, hy = ey + dy * finalT, hz = ez + dz * finalT;
        const d0 = appleSDF(ap, hx, hy, hz);
        const part = applePart;
        const e = 0.0007 + finalT * 0.0004;
        let nx = appleSDF(ap, hx + e, hy, hz) - d0;
        let ny = appleSDF(ap, hx, hy + e, hz) - d0;
        let nz = appleSDF(ap, hx, hy, hz + e) - d0;
        const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;
        applePart = part;

        const qx = hx - ap[0], qy = hy - ap[1], qz = hz - ap[2];
        const lxx = qx * ap[6] + qy * ap[7] + qz * ap[8];
        const lyy = qx * ap[3] + qy * ap[4] + qz * ap[5];
        const lzz = qx * ap[9] + qy * ap[10] + qz * ap[11];

        let ar, ag, ab;
        if (part === 1) {
          // Woody stem.
          ar = 0.18; ag = 0.11; ab = 0.055;
        } else {
          // Mottled warm red-crimson & golden-amber apple skin with subtle vertical stripes.
          const mottle = fnoise(lxx * 42 + 1.3, lyy * 32, lzz * 42 + 2.7);
          const stripe = fnoise(Math.atan2(lzz, lxx) * 5.0, lyy * 18, 0.5);
          const blush = ss01(-0.024, 0.024, lyy * 0.65 + lxx * 0.35 + (mottle - 0.5) * 0.036);
          const gold = (1 - blush) * 0.55 + (1 - stripe) * 0.22;
          ar = 0.84 + (0.94 - 0.84) * gold;
          ag = 0.24 + (0.62 - 0.24) * gold;
          ab = 0.18 + (0.28 - 0.18) * gold;
          // Darken base rim where apple embeds into the bloody skull fur.
          const rimBlood = ss01(-0.010, -0.026, lyy);
          ar += (0.20 - ar) * rimBlood * 0.75;
          ag += (0.015 - ag) * rimBlood * 0.75;
          ab += (0.012 - ab) * rimBlood * 0.75;
          // Subtle dimple shadow at stem pit.
          const pit = Math.exp(-(lxx * lxx + lzz * lzz) / 0.00012) * ss01(0.012, 0.028, lyy);
          ar *= 1 - 0.45 * pit; ag *= 1 - 0.45 * pit; ab *= 1 - 0.45 * pit;
        }

        const lx = hx - wox, lz = hz - woz;
        const fl = sampleMap(L.floor, lx, lz), wl = sampleMap(L.light, lx, lz);
        const gx = sampleMap(L.floor, lx + 0.35, lz) - sampleMap(L.floor, lx - 0.35, lz);
        const gz = sampleMap(L.floor, lx, lz + 0.35) - sampleMap(L.floor, lx, lz - 0.35);
        const gl = Math.sqrt(gx * gx + gz * gz);
        const side = wl * (gl > 1e-6 ? 0.74 + 0.3 * Math.min(1, gl * 3) * (nx * gx + nz * gz) / gl : 0.74);
        const top = 0.1 + 0.95 * fl, under = 0.3 * fl;
        const lit = ny >= 0 ? side + (top - side) * ny : side + (under - side) * -ny;

        // Waxy specular highlight on apple skin.
        let spec = 0;
        if (part === 0) {
          const hx1 = -dx + (gl > 1e-6 ? gx / gl * 0.35 : 0), hy1 = -dy + 0.85, hz1 = -dz + (gl > 1e-6 ? gz / gl * 0.35 : 0);
          const hl = Math.hypot(hx1, hy1, hz1) || 1;
          const ndh = Math.max(0, (nx * hx1 + ny * hy1 + nz * hz1) / hl);
          spec = Math.pow(ndh, 28) * 0.34 * fl;
        }

        const rem = (1 - accA) * appleAlpha;
        accR += rem * (ar * lit + spec);
        accG += rem * (ag * lit + spec * 0.92);
        accB += rem * (ab * lit + spec * 0.82);
        accA += rem;
      }

      if (accA <= 0.02) return;
      const alpha = accA > 1 ? 1 : accA;
      const hx = ex + dx * finalT, hz = ez + dz * finalT;
      const lx = hx - wox, lz = hz - woz;
      const ix = Math.min(WW - 1, Math.max(0, Math.floor(lx))), iz = Math.min(WW - 1, Math.max(0, Math.floor(lz)));
      const tn = TINT_LUT[L.tint[iz * WW + ix]] || TINT_LUT[0];
      let r = accR / alpha * tn[0], g = accG / alpha * tn[1], b = accB / alpha * tn[2];
      let fo = (finalT * FOG_RES) | 0; if (fo >= FOG_N) fo = FOG_N - 1;
      const fog = FOG_LUT[fo], vig = vx[px] * vy[py];
      r = tn[3] + (r - tn[3]) * fog; g = tn[4] + (g - tn[4]) * fog; b = tn[5] + (b - tn[5]) * fog;
      const n = (((px * 73 + py * 151) ^ (px * py)) & 7) * 0.004 - 0.014;
      let ri = ((r * vig + n) * 256) | 0, gi = ((g * vig + n) * 256) | 0, bi = ((b * vig + n) * 256) | 0;
      ri = ri < 0 ? 0 : ri > 1023 ? 1023 : ri; gi = gi < 0 ? 0 : gi > 1023 ? 1023 : gi; bi = bi < 0 ? 0 : bi > 1023 ? 1023 : bi;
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

    // Draw every shown body into rows y0..y1 of the target, behind whatever the world drew
    // nearer (T.depth, metres along the ray).
    function drawFigures(T, eye, M, y0, y1, kf, lens) {
      const W = T.w, H = T.h, out = T.px, depth = T.depth, vx = T.vx, vy = T.vy;
      if (tileN.length < (W >> 3) + 1) { tileN = new Int32Array((W >> 3) + 1); tileL = new Int32Array(tileN.length * PRIM_MAX); }
      const f = W * kf, cx = W / 2, cy = H / 2 + lens * H, invF = 1 / f;
      const ex = eye[0], ey = eye[1], ez = eye[2], wox = windowState.wox, woz = windowState.woz;
      const m0 = M[0], m1 = M[1], m2 = M[2], m3 = M[3], m4 = M[4], m5 = M[5], m6 = M[6], m7 = M[7], m8 = M[8];
      const L = wLayers[CENTER_LI];
      for (let fi = 0; fi < FIG_MAX; fi++) {
        const F = figs[fi];
        if (!F.on) continue;
        const box = F.box, P = F.P;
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
        if (qx0 >= qx1 || qy0 >= qy1) continue;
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
            const isPush = F.kind === 'pushistov';
            if (cnt === 0 && !(isPush && F.apple[14] > 0)) continue;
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
            const reachPad = isPush ? K_PUSH + FUR_MAX : K;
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
            if (isPush) {
              tracePushistov(F, T, p, px, py, ex, ey, ez, dx, dy, dz, t0, t1, f, invF, wox, woz, L, vx, vy);
              continue;
            }
            if (picked === 0) continue;
            // March; a ray that only grazes the body keeps its closest pass, which paints the
            // silhouette's edge pixel with the coverage the pass implies (the world is soft, a
            // hard stair-stepped outline would read as pasted on).
            let t = Math.max(t0, tStart, 0.02), hit = false, minQ = Infinity, minT = 0, dHit = 0;
            const tol = 0.3 * invF;
            for (let s = 0; s < 48; s++) {
              const d = field(P, ex + dx * t, ey + dy * t, ez + dz * t);
              if (d < 0.0003 + t * tol) { hit = true; dHit = d; break; }
              const q = d / t;
              if (q < minQ) { minQ = q; minT = t; }
              t += d;
              if (t > t1) break;
            }
            let alpha = 1;
            if (!hit) {
              alpha = 1 - minQ * f / 0.7;
              if (alpha <= 0.02) continue;
              t = minT;
              dHit = field(P, ex + dx * t, ey + dy * t, ez + dz * t);
            }
            // The last field call set near: the shape whose material shows here.
            const hx = ex + dx * t, hy = ey + dy * t, hz = ez + dz * t;
            const k = near, mat = P[k + 8];
            // Normal from forward differences of the field, then one sample out for creases.
            const e = 0.0012 + t * 0.0006;
            let nx = field(P, hx + e, hy, hz) - dHit, ny = field(P, hx, hy + e, hz) - dHit, nz = field(P, hx, hy, hz + e) - dHit;
            const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
            nx /= nl; ny /= nl; nz /= nl;
            const o1 = field(P, hx + nx * 0.035, hy + ny * 0.035, hz + nz * 0.035);
            let ao = 1 - 9 * Math.max(0, 0.035 - o1);
            if (ao < 0.35) ao = 0.35;
            const dist = t;
            paint(F, mat, k, hx, hy, hz, nx, ny, nz, dist * invF);
            // Light from the bake: the floor's light on what faces up, the walls' light on what
            // faces out, a little under what faces down; brighter on the side towards the lamps.
            const lx = hx - wox, lz = hz - woz;
            const fl = sampleMap(L.floor, lx, lz), wl = sampleMap(L.light, lx, lz);
            const gx = sampleMap(L.floor, lx + 0.35, lz) - sampleMap(L.floor, lx - 0.35, lz);
            const gz = sampleMap(L.floor, lx, lz + 0.35) - sampleMap(L.floor, lx, lz - 0.35);
            const gl = Math.sqrt(gx * gx + gz * gz);
            const side = wl * (gl > 1e-6 ? 0.74 + 0.3 * Math.min(1, gl * 3) * (nx * gx + nz * gz) / gl : 0.74);
            const top = 0.1 + 0.95 * fl, under = 0.3 * fl;
            let lit = ny >= 0 ? side + (top - side) * ny : side + (under - side) * -ny;
            // Lower down the body the lamps are further: a little darker towards the feet.
            const foot = hy - F.frame[1];
            lit *= ao * (0.8 + 0.2 * Math.min(1, foot / 1.2));
            // Skin and hair keep a soft rim where the surface turns away.
            const facing = -(nx * dx + ny * dy + nz * dz);
            let r = col[0], g = col[1], b = col[2];
            if (mat === SKIN || mat === HEAD) { const sss = 0.02 * (1 - facing); r += sss; g += sss * 0.45; b += sss * 0.3; }
            const ix = Math.min(WW - 1, Math.max(0, Math.floor(lx))), iz = Math.min(WW - 1, Math.max(0, Math.floor(lz)));
            const tn = TINT_LUT[L.tint[iz * WW + ix]] || TINT_LUT[0];
            r *= lit * tn[0]; g *= lit * tn[1]; b *= lit * tn[2];
            let fo = (dist * FOG_RES) | 0; if (fo >= FOG_N) fo = FOG_N - 1;
            const fog = FOG_LUT[fo], vig = vx[px] * vy[py];
            r = tn[3] + (r - tn[3]) * fog; g = tn[4] + (g - tn[4]) * fog; b = tn[5] + (b - tn[5]) * fog;
            const n = (((px * 73 + py * 151) ^ (px * py)) & 7) * 0.004 - 0.014;
            let ri = ((r * vig + n) * 256) | 0, gi = ((g * vig + n) * 256) | 0, bi = ((b * vig + n) * 256) | 0;
            ri = ri < 0 ? 0 : ri > 1023 ? 1023 : ri; gi = gi < 0 ? 0 : gi > 1023 ? 1023 : gi; bi = bi < 0 ? 0 : bi > 1023 ? 1023 : bi;
            if (alpha < 1) {
              const o = out[p], u = 1 - alpha;
              out[p] = 0xff000000 | (((TONE[bi] * alpha + ((o >>> 16) & 255) * u) | 0) << 16)
                | (((TONE[gi] * alpha + ((o >>> 8) & 255) * u) | 0) << 8) | ((TONE[ri] * alpha + (o & 255) * u) | 0);
              continue;
            }
            out[p] = 0xff000000 | (TONE[bi] << 16) | (TONE[gi] << 8) | TONE[ri];
            depth[p] = dist;
          }
        }
      }
    }

    // The carpet under a body: a tight shade round each shoe, a soft one under the trunk.
    // hx, hz are window metres, as the floor shading has them.
    function figureFloor(hx, hz) {
      const x = hx + windowState.wox, z = hz + windowState.woz;
      let lit = 1;
      for (let fi = 0; fi < FIG_MAX; fi++) {
        const F = figs[fi];
        if (!F.on) continue;
        const box = F.box;
        if (x < box[0] - 0.5 || x > box[3] + 0.5 || z < box[2] - 0.5 || z > box[5] + 0.5) continue;
        const P = F.P, y = F.frame[1] + 0.015;
        let d = 1e9;
        for (let i = 0; i < F.n; i++) {
          const k = i * PS;
          if (P[k + 8] !== SHOE && Math.min(P[k + 1], P[k + 4]) > 0.45 + F.frame[1]) continue;
          const di = cone(P, k, x, y, z);
          if (di < d) d = di;
        }
        const c = Math.max(0, 1 - d / 0.09);
        const ox = x - F.frame[0], oz = z - F.frame[2];
        const trunk = Math.exp(-(ox * ox + oz * oz) / 0.06);
        lit *= 1 - 0.6 * c * c - 0.22 * trunk;
      }
      return lit;
    }

    Object.assign(S, { FIG, figureSet, figureClear, drawFigures, figureFloor });
  }
  (root.Level0Parts || (root.Level0Parts = {}))['11-figures'] = install;
})(window);
