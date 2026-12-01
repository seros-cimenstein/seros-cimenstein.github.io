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
        // Hairline: organic wavy fringe above the brows, softer at the temples, down to the nape.
        const temple = Math.max(0, Math.min(1, (ax - 0.032) / 0.035));
        let edge = 0.027 + 0.015 * temple * temple * (3 - 2 * temple) + (-0.076 - 0.027) * back;
        if (hz > 0.02) edge += Math.sin(hx * 78 + 0.7) * 0.006 + Math.sin(hx * 165 - 0.4) * 0.0035;
        if (ax > 0.068 && hz < 0.035 && hz > -0.035) edge = Math.min(edge, 0.016 + (0.045 - Math.min(0.045, hz + 0.01)) * 0.18);
        edge += (noise(hx * 110, hy * 50, hz * 110) - 0.5) * 0.016;
        const ear = ax > 0.078 && hy < 0.008 && hy > -0.042 && hz < 0.008 && hz > -0.03;
        if (hy > edge && !ear) {
          r = pal[HAIR * 3]; g = pal[HAIR * 3 + 1]; b = pal[HAIR * 3 + 2];
          const s = 0.72 + 0.56 * noise(hx * 240, hy * 65, hz * 240);
          r *= s; g *= s; b *= s;
        } else {
          // Subtle skin grain and natural tonal planes so the face does not read as a flat mask.
          const grain = 0.96 + 0.08 * noise(hx * 170, hy * 170, hz * 170);
          r *= grain; g *= grain; b *= grain;
          if (hz > 0.01) {
            // Soft cast shadow from the thick fringe onto the upper forehead.
            if (hy > edge - 0.024 && hy <= edge) {
              const sh = 1 - (edge - hy) / 0.024;
              const c = 1 - 0.24 * sh * sh;
              r *= c; g *= c; b *= c;
            }
            // Cheek warmth and gentle contour under the jaw and chin.
            const cheek = Math.exp(-((ax - 0.042) * (ax - 0.042) / 0.0007 + (hy + 0.034) * (hy + 0.034) / 0.0005));
            mix(r * 1.05, g * 0.94, b * 0.91, cheek * 0.4);
            if (hy < -0.09) {
              const jaw = Math.min(1, (-0.09 - hy) / 0.032);
              const c = 1 - 0.24 * jaw;
              r *= c; g *= c; b *= c;
            }
            const ey = -0.008, ex = ax - 0.033, ez = hy - ey;
            // Deeper natural orbital socket shadow under the brow ridge and alongside the nose bridge.
            const socket = Math.exp(-(ex * ex / 0.00062 + (ez - 0.005) * (ez - 0.005) / 0.00022));
            r *= 1 - 0.28 * socket; g *= 1 - 0.33 * socket; b *= 1 - 0.33 * socket;
            const noseSide = Math.exp(-((ax - 0.014) * (ax - 0.014) / 0.000075 + (hy + 0.014) * (hy + 0.014) / 0.00038));
            r *= 1 - 0.14 * noseSide; g *= 1 - 0.16 * noseSide; b *= 1 - 0.16 * noseSide;
            // Very subtle under-nose shade and faint nostrils.
            const underNose = Math.exp(-(ax * ax / 0.00018 + (hy + 0.039) * (hy + 0.039) / 0.00003));
            r *= 1 - 0.06 * underNose; g *= 1 - 0.07 * underNose; b *= 1 - 0.07 * underNose;
            const nostril = Math.exp(-((ax - 0.0068) * (ax - 0.0068) / 0.000007 + (hy + 0.035) * (hy + 0.035) / 0.000005));
            r *= 1 - 0.1 * nostril; g *= 1 - 0.12 * nostril; b *= 1 - 0.12 * nostril;
            // Calm, slightly hooded eyes: muted sclera, fuller dark brown iris, and strong upper lid.
            const eye = (ex / 0.0125) * (ex / 0.0125) + (ez / 0.0046) * (ez / 0.0046);
            if (eye < 1) {
              mix(0.45, 0.41, 0.38, (1 - eye) * 0.42);
              const iris = (ex / 0.0062) * (ex / 0.0062) + (ez / 0.0044) * (ez / 0.0044);
              if (iris < 1) mix(0.06, 0.042, 0.034, Math.min(1, (1 - iris) * 1.5) * 0.94);
            }
            if (Math.abs(ex) < 0.013) {
              const lash = line(ez - 0.0036 + 0.002 * (ex / 0.013) * (ex / 0.013), 0.0026);
              if (lash > 0) mix(0.075, 0.052, 0.042, lash * 0.9);
            }
            // Straight, dark brows sitting close above the glasses frames.
            const browY = 0.0175 + 0.0022 * Math.min(1, Math.max(0, (ax - 0.016) / 0.022)) - 0.003 * Math.max(0, (ax - 0.042) / 0.016);
            const brow = ax > 0.011 && ax < 0.056 ? line(ez - browY, 0.0052) : 0;
            if (brow > 0) mix(pal[HAIR * 3] * 1.25, pal[HAIR * 3 + 1] * 1.25, pal[HAIR * 3 + 2] * 1.25, brow * 0.92);
            // Relaxed closed lips with natural width, fuller upper/lower tone, and chin crease.
            if (ax < 0.027) {
              const mw = Math.pow(1 - (ax / 0.027) * (ax / 0.027), 0.65);
              const curve = -0.065 + 0.0018 * (ax / 0.027) * (ax / 0.027);
              if (hy > curve && hy < curve + 0.0082 * mw) mix(0.31, 0.18, 0.15, 0.62 * mw);
              if (hy < curve && hy > curve - 0.0088 * mw) mix(0.38, 0.23, 0.195, 0.56 * mw);
              const part = line(hy - curve, 0.0021);
              if (part > 0) mix(0.16, 0.09, 0.08, part * 0.88 * mw);
              const dip = Math.exp(-(ax * ax / 0.00026 + (hy + 0.078) * (hy + 0.078) / 0.000028));
              r *= 1 - 0.17 * dip; g *= 1 - 0.19 * dip; b *= 1 - 0.19 * dip;
            }
            if (F.glasses) {
              // Sleek, shallow semi-rimless dark rectangular frames: crisp top bar, fine lower wire.
              const lx = (ax - 0.034) / 0.0275, ly = (ez - 0.0005) / 0.0125;
              const e = Math.pow(Math.pow(Math.abs(lx), 3.8) + Math.pow(Math.abs(ly), 3.8), 1 / 3.8);
              const rimW = ly > 0.05 ? 0.0024 : 0.0014;
              let fa = line((e - 1) * 0.019, rimW) * (ly > 0.05 ? 0.96 : 0.42);
              if (ax < 0.009) fa = Math.max(fa, line(ez - 0.005, 0.002) * 0.92);
              if (e < 1 && hz > 0.045) {
                const sheen = Math.max(0, ny) * 0.09;
                r = r * 0.92 + sheen; g = g * 0.93 + sheen; b = b * 0.96 + sheen * 1.1;
              }
              if (fa > 0) mix(0.038, 0.034, 0.032, fa);
            }
          }
          if (F.glasses && hz < 0.078 && hz > -0.028 && ax > 0.058) {
            const arm = line(hy + 0.005 - 0.007 * Math.max(0, (0.04 - hz) / 0.07), 0.002);
            if (arm > 0) mix(0.04, 0.036, 0.034, arm);
          }
        }
      } else if (mat === HAIR) {
        const s = 0.72 + 0.56 * noise(x * 240, y * 65, z * 240);
        r *= s; g *= s; b *= s;
      } else if (mat === SHIRT || (mat === TROUSERS && by > 0.822)) {
        // The open overshirt: canvas weave and folds, the black graphic tee between its wide
        // front edges, chest pockets, back yoke, and its hem hanging down over the hips.
        if (mat === TROUSERS) { r = pal[SHIRT * 3]; g = pal[SHIRT * 3 + 1]; b = pal[SHIRT * 3 + 2]; }
        const fold = 0.85 + 0.28 * noise(bx * 16, by * 6, bz * 16) + 0.05 * noise(bx * 180, by * 180, bz * 180);
        r *= fold; g *= fold; b *= fold;
        const ax = Math.abs(bx);
        if (bz > 0.02 && by < 1.46) {
          const hw = 0.058 + Math.max(0, 1.46 - by) * 0.032;
          if (ax < hw && by <= 0.905) {
            const t = 0.88 + 0.22 * noise(bx * 30, by * 4, bz * 30);
            r = pal[TROUSERS * 3] * t; g = pal[TROUSERS * 3 + 1] * t; b = pal[TROUSERS * 3 + 2] * t;
          } else if (ax < hw) {
            const t = 0.86 + 0.28 * noise(bx * 40, by * 25, 3);
            r = pal[TEE * 3] * t; g = pal[TEE * 3 + 1] * t; b = pal[TEE * 3 + 2] * t;
            // The print: large mustard-ochre block lettering with a pale text row below it.
            if (by > 1.175 && by < 1.265 && ax < 0.054) {
              const g1 = noise(bx * 130, Math.floor(by * 52), 7);
              if (g1 > 0.4) mix(0.45, 0.27, 0.07, 0.88);
            } else if (by > 1.125 && by < 1.155 && ax < 0.05) {
              const g2 = noise(bx * 190, Math.floor(by * 80), 13);
              if (g2 > 0.45) mix(0.56, 0.54, 0.48, 0.72);
            }
          } else if (ax < hw + 0.024) {
            // The front placket: a crisp lip catching light, a seam, and shadow cast onto the tee.
            const lip = line(ax - hw - 0.005, 0.0045);
            const seam = line(ax - hw - 0.02, 0.002);
            const c = 1 - 0.35 * line(ax - hw, 0.0028) - 0.16 * seam + 0.1 * lip;
            r *= c; g *= c; b *= c;
            if (bx > 0 && by > 0.92 && by < 1.38) {
              const bSlot = Math.abs(((by - 0.96) % 0.12) - 0.06);
              const btn = line(Math.hypot(ax - hw - 0.012, bSlot - 0.06), 0.0042);
              if (btn > 0) mix(0.08, 0.065, 0.045, btn * 0.75);
            }
          }
          // Folded shirt collar edge resting on the upper chest outside the gaiter.
          if (by > 1.40 && by < 1.48 && ax > hw + 0.005 && ax < 0.125) {
            const colEdge = line(by - (1.425 + (ax - 0.095) * 0.35), 0.0038);
            if (colEdge > 0) { const c = 1 - 0.32 * colEdge; r *= c; g *= c; b *= c; }
          }
          if (ax > hw + 0.02 && ax < 0.175 && by > 1.16 && by < 1.33) {
            // Chest pockets: flap crease, vertical sides, bottom seam, and a button.
            const px = ax - 0.128;
            let d = by > 1.24 ? line(by - 1.285, 0.003) : 0;
            if (Math.abs(px) < 0.044) d = Math.max(d, line(by - 1.28, 0.0026), line(by - 1.175, 0.0022) * 0.7);
            if (by < 1.28 && by > 1.175) d = Math.max(d, line(Math.abs(px) - 0.044, 0.0024) * 0.72);
            if (d > 0) { const c = 1 - 0.34 * d; r *= c; g *= c; b *= c; }
            const btn = line(Math.hypot(px * 1.3, by - 1.27), 0.0042);
            if (btn > 0) mix(0.085, 0.07, 0.045, btn * 0.8);
          }
        } else if (bz < -0.02) {
          // Back shoulder yoke seam and collar bottom shadow.
          const yoke = line(by - 1.355, 0.003) * 0.75 + line(by - 1.448, 0.0045) * 0.85;
          if (yoke > 0) { const c = 1 - 0.24 * Math.min(1, yoke); r *= c; g *= c; b *= c; }
        }
        const hem = line(by - 0.832, 0.006);
        if (hem > 0) { const c = 1 - 0.32 * hem; r *= c; g *= c; b *= c; }
      } else if (mat === SLEEVE) {
        const fold = 0.85 + 0.28 * noise(bx * 16, by * 9, bz * 16);
        r *= fold; g *= fold; b *= fold;
        // The cuff at the wrist: a seam and a slightly darker band.
        if (by < 1.0) {
          const seam = line(along - 0.86, 0.004);
          const c = (along > 0.86 ? 0.9 : 1) - 0.3 * seam;
          r *= c; g *= c; b *= c;
        }
      } else if (mat === SCARF) {
        // Snug dark knit folds ringing the neck.
        const c = 0.72 + 0.45 * noise(bx * 26, by * 75, bz * 26);
        r *= c; g *= c; b *= c;
      } else if (mat === TROUSERS) {
        // Denim: a fine weave and folds, dark at the jacket's hem.
        const fold = 0.82 + 0.3 * noise(bx * 30, by * 4, bz * 30) + 0.08 * noise(bx * 300, by * 300, bz * 300);
        const c = fold * (1 - 0.38 * Math.max(0, 1 - (0.822 - by) / 0.032));
        r *= c; g *= c; b *= c;
      } else if (mat === SHOE) {
        if (by < 0.02) mix(0.62, 0.6, 0.56, 1);
        else if (by > 0.06) { const c = 0.9; r *= c; g *= c; b *= c; }
      } else if (mat === SKIN) {
        // Natural skin grain, wrist cuff shadow, and slightly darker palm and fingers.
        const grain = 0.94 + 0.1 * noise(bx * 160, by * 160, bz * 160);
        let c = grain;
        if (by > 0.81 && by < 0.86) c *= 1 - 0.24 * Math.min(1, (by - 0.81) / 0.035);
        if (along > 0.58 && by < 0.82) c *= 1 - 0.18 * (along - 0.58) / 0.42;
        r *= c; g *= c; b *= c;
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
