'use strict';

/* People: solid bodies the renderer traces itself, lit by the same bake as the carpet and the
   walls, never a sprite or a cut-out. A body is up to PRIM_MAX round cones (shared/figure.js)
   blended with a smooth union. After the world is drawn, each body's box is projected to the
   screen and only the pixels inside it trace a ray: the cones the ray passes near are picked
   first, then the ray marches their distance field until it meets the body or the depth the
   world wrote for that pixel, so pillars and doorways hide a body like anything else. The
   carpet under a body darkens around the feet and under the trunk (figureFloor, called by the
   floor shading).

   Materials paint in the body's and head's frames: the hairline and fringe, the glasses, eyes,
   brows and mouth, the open jacket with the tee and its print between the edges, the chest
   pockets, the jacket skirt over the hips, cuffs, the gaiter's folds, the soles. */
(function (root) {
  function install(S) {
    const { WW, CENTER_LI, wLayers, windowState, sampleMap, TONE, TINT_LUT, FOG_RES, FOG_N, FOG_LUT } = S;
    const FIG_MAX = 4, PRIM_MAX = 48, PS = 20, STRIDE = 9;
    const SKIN = 0, HEAD = 1, HAIR = 2, SHIRT = 3, TROUSERS = 4, SHOE = 5, SLEEVE = 6, TEE = 7, SCARF = 8;
    const MATS = 9;
    const K = 0.022;            // smooth union width, metres
    const FIG = { n: 0 };       // bodies shown; the floor shading skips all of this at 0

    const figs = [];
    for (let i = 0; i < FIG_MAX; i++) {
      figs.push({ on: false, n: 0, P: new Float64Array(PRIM_MAX * PS), frame: new Float64Array(12),
        box: new Float64Array(6), pal: new Float64Array(MATS * 3), glasses: false });
    }

    // Shape slots: 0-2 a, 3-5 b, 6 r1, 7 r2, 8 material, 9-11 b - a, 12 |b - a|², 13 r1 - r2,
    // 14 l² - (r1 - r2)², 15 1/l², 16-18 bounding sphere centre, 19 its radius.
    function figureSet(id, body) {
      const F = figs[id];
      if (!F) return;
      const n = Math.min(PRIM_MAX, body.n), src = body.prims, P = F.P, box = F.box;
      box[0] = box[1] = box[2] = Infinity; box[3] = box[4] = box[5] = -Infinity;
      for (let i = 0; i < n; i++) {
        const s = i * STRIDE, k = i * PS;
        for (let j = 0; j < 9; j++) P[k + j] = src[s + j];
        const bx = P[k + 3] - P[k], by = P[k + 4] - P[k + 1], bz = P[k + 5] - P[k + 2];
        const l2 = Math.max(1e-10, bx * bx + by * by + bz * bz), rr = P[k + 6] - P[k + 7];
        P[k + 9] = bx; P[k + 10] = by; P[k + 11] = bz; P[k + 12] = l2; P[k + 13] = rr;
        P[k + 14] = l2 - rr * rr; P[k + 15] = 1 / l2;
        P[k + 16] = P[k] + bx / 2; P[k + 17] = P[k + 1] + by / 2; P[k + 18] = P[k + 2] + bz / 2;
        const r = Math.max(P[k + 6], P[k + 7]);
        P[k + 19] = Math.sqrt(l2) / 2 + r + K;
        for (let a = 0; a < 3; a++) {
          box[a] = Math.min(box[a], P[k + a] - r, P[k + 3 + a] - r);
          box[3 + a] = Math.max(box[3 + a], P[k + a] + r, P[k + 3 + a] + r);
        }
      }
      F.n = n;
      F.frame.set(body.frame);
      for (let m = 0; m < MATS; m++) {
        const c = body.palette[m] || body.palette[0];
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
      if (mat === HEAD) {
        // Head frame: across (hx), up from the skull centre (hy), forward (hz).
        const hfx = fr[9], hfz = fr[11], qx = x - fr[6], qz = z - fr[8];
        const hx = qx * hfz - qz * hfx, hy = y - fr[7], hz = qx * hfx + qz * hfz, ax = Math.abs(hx);
        const back = Math.max(0, Math.min(1, (0.035 - hz) / 0.085));
        // Hairline: an arch on the forehead, higher at the temples, down to the nape at the back.
        const temple = Math.max(0, Math.min(1, (ax - 0.02) / 0.035));
        let edge = 0.034 + 0.02 * temple * temple * (3 - 2 * temple) + (-0.072 - 0.034) * back;
        if (ax > 0.06 && hz < 0.045 && hz > -0.03) edge = Math.min(edge, 0.012 + (0.055 - Math.min(0.055, hz + 0.01)) * 0.25);
        edge += (noise(hx * 90, hy * 40, hz * 90) - 0.5) * 0.02;
        const ear = ax > 0.078 && hy < 0.012 && hy > -0.045 && hz < 0.012 && hz > -0.03;
        if (hy > edge && !ear) {
          r = pal[HAIR * 3]; g = pal[HAIR * 3 + 1]; b = pal[HAIR * 3 + 2];
          const s = 0.75 + 0.5 * noise(hx * 260, hy * 70, hz * 260);
          r *= s; g *= s; b *= s;
        } else if (hz > 0.02) {
          const ey = -0.009, ex = ax - 0.033, ez = hy - ey;
          // Eyes, brows, the shade under the brow and the mouth.
          const eye = (ex / 0.011) * (ex / 0.011) + (ez / 0.0058) * (ez / 0.0058);
          if (eye < 1) mix(0.2, 0.13, 0.1, (1 - eye) * 0.85);
          const brow = ax > 0.013 && ax < 0.057 ? line(ez - 0.023 - 0.004 * (1 - Math.abs(ex) / 0.024), 0.0042) : 0;
          if (brow > 0) mix(pal[HAIR * 3] * 1.4, pal[HAIR * 3 + 1] * 1.4, pal[HAIR * 3 + 2] * 1.4, brow * 0.8);
          const socket = Math.exp(-(ex * ex / 0.0005 + (ez - 0.006) * (ez - 0.006) / 0.00012));
          r *= 1 - 0.16 * socket; g *= 1 - 0.2 * socket; b *= 1 - 0.2 * socket;
          if (ax < 0.024) { const lip = line(hy + 0.067 - 0.003 * (ax / 0.024) * (ax / 0.024), 0.0032); if (lip > 0) mix(0.5, 0.3, 0.26, lip * 0.7); }
          if (F.glasses) {
            // Thin dark frames: two soft rectangles, the bridge, and arms back to the ears.
            const lx = ex / 0.026, ly = (ez - 0.002) / 0.019;
            const e = Math.pow(Math.pow(Math.abs(lx), 3.2) + Math.pow(Math.abs(ly), 3.2), 1 / 3.2);
            let fa = line((e - 1) * 0.022, 0.0026);
            if (ax < 0.009) fa = Math.max(fa, line(ez - 0.008, 0.0022));
            if (e < 1 && hz > 0.05) {
              // The lens: a faint cool sheen where it faces the lamps.
              const sheen = Math.max(0, ny) * 0.12;
              r = r * 0.93 + sheen; g = g * 0.94 + sheen; b = b * 0.96 + sheen * 1.1;
            }
            if (fa > 0) mix(0.045, 0.04, 0.038, fa);
          }
        }
        if (F.glasses && hz < 0.075 && hz > -0.035 && ax > 0.058) {
          const arm = line(hy + 0.006 - 0.008 * Math.max(0, (0.04 - hz) / 0.075), 0.0022);
          if (arm > 0) mix(0.045, 0.04, 0.038, arm);
        }
      } else if (mat === HAIR) {
        const s = 0.75 + 0.5 * noise(x * 260, y * 70, z * 260);
        r *= s; g *= s; b *= s;
      } else if (mat === SHIRT || (mat === TROUSERS && by > 0.862)) {
        // The open jacket: folds, the black tee between its front edges with the print on the
        // chest, the chest pockets, and its hem over the hips.
        if (mat === TROUSERS) { r = pal[SHIRT * 3]; g = pal[SHIRT * 3 + 1]; b = pal[SHIRT * 3 + 2]; }
        const fold = 0.86 + 0.28 * noise(bx * 16, by * 6, bz * 16);
        r *= fold; g *= fold; b *= fold;
        const ax = Math.abs(bx);
        if (bz > 0.02 && by < 1.47) {
          const hw = 0.03 + (1.47 - by) * 0.058;
          if (ax < hw && by <= 0.93) {
            const t = 0.9 + 0.2 * noise(bx * 30, by * 4, bz * 30);
            r = pal[TROUSERS * 3] * t; g = pal[TROUSERS * 3 + 1] * t; b = pal[TROUSERS * 3 + 2] * t;
          } else if (ax < hw) {
            const t = 0.85 + 0.3 * noise(bx * 40, by * 25, 3);
            r = pal[TEE * 3] * t; g = pal[TEE * 3 + 1] * t; b = pal[TEE * 3 + 2] * t;
            // The print: blocky mustard lettering in two rows across the chest.
            const row = by > 1.2 && by < 1.26 ? 1 : by > 1.165 && by < 1.185 ? 0.6 : 0;
            if (row && ax < 0.055 && noise(bx * 140, Math.floor(by * 60), 7) > 0.42) mix(0.4, 0.29, 0.08, row * 0.85);
          } else if (ax < hw + 0.02) {
            // The front edge: a lip catching the light, then the shade it throws on the tee.
            const lip = line(ax - hw - 0.004, 0.004);
            const c = 1 - 0.32 * line(ax - hw, 0.0025) + 0.1 * lip;
            r *= c; g *= c; b *= c;
          }
          if (ax > hw + 0.025 && ax < 0.16 && by > 1.2 && by < 1.34) {
            // Chest pockets: the flap's lower edge, its sides, and a button.
            const px = ax - 0.105;
            let d = by > 1.27 ? line(by - 1.305, 0.003) : 0;
            if (Math.abs(px) < 0.047) d = Math.max(d, line(by - 1.3, 0.0028));
            if (by < 1.3) d = Math.max(d, line(Math.abs(px) - 0.047, 0.0025) * 0.7);
            if (d > 0) { const c = 1 - 0.3 * d; r *= c; g *= c; b *= c; }
            const btn = line(Math.hypot(px * 1.4, by - 1.292), 0.004);
            if (btn > 0) mix(0.09, 0.075, 0.05, btn * 0.8);
          }
        }
        const hem = line(by - 0.872, 0.006);
        if (hem > 0) { const c = 1 - 0.3 * hem; r *= c; g *= c; b *= c; }
      } else if (mat === SLEEVE) {
        const fold = 0.86 + 0.28 * noise(bx * 16, by * 9, bz * 16);
        r *= fold; g *= fold; b *= fold;
        // The cuff at the wrist: a seam and a slightly darker band.
        if (by < 1.0) {
          const seam = line(along - 0.86, 0.004);
          const c = (along > 0.86 ? 0.9 : 1) - 0.3 * seam;
          r *= c; g *= c; b *= c;
        }
      } else if (mat === SCARF) {
        // Knit folds ringing the neck.
        const c = 0.75 + 0.5 * noise(bx * 30, by * 70, bz * 30);
        r *= c; g *= c; b *= c;
      } else if (mat === TROUSERS) {
        // Denim: a fine weave and folds, dark at the jacket's hem.
        const fold = 0.82 + 0.3 * noise(bx * 30, by * 4, bz * 30) + 0.08 * noise(bx * 300, by * 300, bz * 300);
        const c = fold * (1 - 0.35 * Math.max(0, 1 - (0.862 - by) / 0.03));
        r *= c; g *= c; b *= c;
      } else if (mat === SHOE) {
        if (by < 0.02) mix(0.62, 0.6, 0.56, 1);
        else if (by > 0.06) { const c = 0.9; r *= c; g *= c; b *= c; }
      } else if (mat === SKIN) {
        // Knuckles and fingers read as a little darker at the hand's end.
        if (along > 0.7 && by < 0.8) { const c = 1 - 0.12 * (along - 0.7) / 0.3; r *= c; g *= c; b *= c; }
      }
      col[0] = r; col[1] = g; col[2] = b;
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
              const reach = (P[k + 6] > P[k + 7] ? P[k + 6] : P[k + 7]) + K + tr / f;
              if (qx * qx + qy * qy + qz * qz > reach * reach) continue;
              pick[picked++] = k;
              if (tc - sr < tStart) tStart = tc - sr;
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
            if (mat === SKIN || mat === HEAD) { const sss = 0.05 * (1 - facing); r += sss; g += sss * 0.35; b += sss * 0.25; }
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
