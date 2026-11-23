'use strict';

// Camera, rays and shading. Path flags and prop hits stay local to the render
// loops; origin and version are only read before tracing.
(function (root) {
  function install(S) {
    const { CEIL, MAX_DIST, SEG_STRIDE, PROP_CELL_SLOTS, PROP_CAND, MAT, MAT_NAMES, WW, wSolid, wLamp,
      wVar, wTint, wUv, wCe, wFl, wFlGx, wFlGz, wCeGx, wCeGz, wSegN, wSeg, wSegLean, wSegMat, wBounded,
      wMood, wLight, wFloor, windowState, wPropN, wPropIds, pOx, pOz, pCos, pSin, pLx, pLz, pHx, pHz,
      pY0, pY1, pKx, pKz, pMat, pSeed, pStamp, rebuildProps, WALL, CARPET, CEILING, STAIN_N, stain,
      sampleMap, TONE, FOG, LAMP_TINT, TINT_LUT, uvAt, FOG_RES, FOG_N, FOG_LUT, VAR_CARPET, VAR_CEIL } = S;

    const CEIL_EVENTS = 32;   // ceiling/floor span events per column (per-cell terraces/room steps)
    // Any open cell whose ceiling is not the default sends the window down the ceiling-aware
    // column path. Any floor that is not 0 m sends it to the per-pixel volume path (a floor
    // height makes the closed-form floor distance in the column path wrong, so those windows
    // never take the fast path). Any mood below 1 lets the ceiling shading read the multiplier.
    // All three are false for the protected window, which runs its unchanged code.
    let wHasCe = false;
    let wHasFl = false;
    let wHasSeg = false;
    let wHasLean = false;
    let wHasSlope = false;
    let wMoodAny = false;
    let wHasTint = false;
    let wHasUv = false;
    let wHasProps = false, propStampSeq = 0;
    let colFallbacks = 0;

    // Recompute the path flags from the whole window after a shift + partial copy. A stale
    // "true" would only cost a slower path; a stale "false" could miss a ceiling, so this is
    // a full scan rather than a conservative OR.
    function windowFlags() {
      wHasCe = false; wHasFl = false; wHasLean = false; wHasSeg = false; wHasSlope = false; wMoodAny = false;
      wHasTint = false; wHasUv = false;
      for (let i = 0; i < WW * WW; i++) {
        if (wCe[i] !== CEIL) wHasCe = true;
        if (wFl[i] !== 0) wHasFl = true;
        if (wFlGx[i] || wFlGz[i] || wCeGx[i] || wCeGz[i]) wHasSlope = true;
        if (wMood[i] !== 1) wMoodAny = true;
        if (wTint[i]) wHasTint = true;
        if (wUv[i]) wHasUv = true;
        if (wSegN[i]) {
          wHasSeg = true;
          const o = i * SEG_STRIDE;
          if (!wBounded[i]) for (let q = 0; q < wSegN[i] * 4; q += 4) if (wSegLean[o + q] !== -1) { wHasLean = true; break; }
        }
      }
    }
    function rebuildWindowProps() { wHasProps = rebuildProps(); }
    const hasWindowProps = () => wHasProps;
    const hasWindowSegs = () => wHasSeg;
    const hasWindowLean = () => wHasLean;
    const hasWindowTint = () => wHasTint;

    // Exact ray vs one sheared, yawed box in window-local coordinates, restricted to [lo, hi].
    // Returns the entry t (or the exit t when the origin is inside), Infinity on a miss.
    function propRayT(id, ax, ay, az, dx, dy, dz, lo, hi) {
      const ca = pCos[id], sa = pSin[id];
      const rx = ax - pOx[id], rz = az - pOz[id];
      const q0x = ca * rx + sa * rz, q0z = -sa * rx + ca * rz;
      const qdx = ca * dx + sa * dz, qdz = -sa * dx + ca * dz;
      const kx = pKx[id], kz = pKz[id];
      const x0 = q0x + kx * ay, xd = qdx + kx * dy;
      const z0 = q0z + kz * ay, zd = qdz + kz * dy;
      let tmin = -Infinity, tmax = Infinity;
      const ax0 = pLx[id] - pHx[id], ax1 = pLx[id] + pHx[id];
      if (Math.abs(xd) < 1e-12) { if (x0 < ax0 || x0 > ax1) return Infinity; }
      else {
        let a = (ax0 - x0) / xd, b = (ax1 - x0) / xd;
        if (a > b) { const t = a; a = b; b = t; }
        if (a > tmin) tmin = a; if (b < tmax) tmax = b;
        if (tmin > tmax) return Infinity;
      }
      const az0 = pLz[id] - pHz[id], az1 = pLz[id] + pHz[id];
      if (Math.abs(zd) < 1e-12) { if (z0 < az0 || z0 > az1) return Infinity; }
      else {
        let a = (az0 - z0) / zd, b = (az1 - z0) / zd;
        if (a > b) { const t = a; a = b; b = t; }
        if (a > tmin) tmin = a; if (b < tmax) tmax = b;
        if (tmin > tmax) return Infinity;
      }
      const y0 = pY0[id], y1 = pY1[id];
      if (Math.abs(dy) < 1e-12) { if (ay < y0 || ay > y1) return Infinity; }
      else {
        let a = (y0 - ay) / dy, b = (y1 - ay) / dy;
        if (a > b) { const t = a; a = b; b = t; }
        if (a > tmin) tmin = a; if (b < tmax) tmax = b;
        if (tmin > tmax) return Infinity;
      }
      const t = tmin >= lo ? tmin : tmax;
      if (t < lo || t > hi) return Infinity;
      if (tmax < lo || tmin > hi) return Infinity;
      return t;
    }

    // Add one cell's boxes to the column's candidate list, once each. The 2D slab is exact for
    // an unsheared box; a sheared box gets a conservative range and the pixel test uses the
    // exact 3D form.
    function addPropCell(T, px, ci, ex, ez, dx, dz, limit) {
      const n = wPropN[ci];
      if (!n) return;
      const base = px * PROP_CAND;
      let cnt = T.propN[px];
      if (cnt === 255) return;
      for (let q = 0; q < n; q++) {
        const id = wPropIds[ci * PROP_CELL_SLOTS + q];
        if (pStamp[id] === propStampSeq) continue;
        pStamp[id] = propStampSeq;
        const ca = pCos[id], sa = pSin[id];
        const rx = ex - pOx[id], rz = ez - pOz[id];
        const q0x = ca * rx + sa * rz, q0z = -sa * rx + ca * rz;
        const qdx = ca * dx + sa * dz, qdz = -sa * dx + ca * dz;
        const padx = Math.abs(pKx[id]) * Math.max(Math.abs(pY0[id]), Math.abs(pY1[id]));
        const padz = Math.abs(pKz[id]) * Math.max(Math.abs(pY0[id]), Math.abs(pY1[id]));
        const hx = pHx[id] + padx, hz = pHz[id] + padz;
        let t0 = -Infinity, t1 = Infinity;
        if (Math.abs(qdx) < 1e-12) {
          if (q0x < pLx[id] - hx || q0x > pLx[id] + hx) continue;
        } else {
          let a = (pLx[id] - hx - q0x) / qdx, b = (pLx[id] + hx - q0x) / qdx;
          if (a > b) { const t = a; a = b; b = t; }
          if (a > t0) t0 = a; if (b < t1) t1 = b;
          if (t0 > t1) continue;
        }
        if (Math.abs(qdz) < 1e-12) {
          if (q0z < pLz[id] - hz || q0z > pLz[id] + hz) continue;
        } else {
          let a = (pLz[id] - hz - q0z) / qdz, b = (pLz[id] + hz - q0z) / qdz;
          if (a > b) { const t = a; a = b; b = t; }
          if (a > t0) t0 = a; if (b < t1) t1 = b;
          if (t0 > t1) continue;
        }
        if (t1 < 0 || t0 > limit) continue;
        if (cnt >= PROP_CAND) { T.propN[px] = 255; return; }
        T.propIds[base + cnt] = id;
        T.propT0[base + cnt] = t0;
        T.propT1[base + cnt] = t1;
        cnt++;
      }
      T.propN[px] = cnt;
    }

    // Nearest furniture hit for one pixel, restricted to the architecture's hit distance.
    // propHitT / propHitId are scratch (no allocation per pixel).
    let propHitT = Infinity, propHitId = -1;
    function propPixelHit(T, px, ey, sy, limit, ex, ez, dx, dz) {
      const n = T.propN[px];
      if (!n) return false;
      const base = px * PROP_CAND;
      let best = limit, id = -1;
      for (let q = 0; q < n; q++) {
        const bid = T.propIds[base + q];
        const y0 = pY0[bid], y1 = pY1[bid], t0 = T.propT0[base + q], t1 = T.propT1[base + q];
        let ty0, ty1;
        if (sy > 1e-9) { ty0 = (y0 - ey) / sy; ty1 = (y1 - ey) / sy; }
        else if (sy < -1e-9) { ty0 = (y1 - ey) / sy; ty1 = (y0 - ey) / sy; }
        else { if (ey < y0 || ey > y1) continue; ty0 = -Infinity; ty1 = Infinity; }
        const tn = Math.max(t0, ty0), tf = Math.min(t1, ty1);
        if (tn > tf || tf < 0 || tn > best) continue;
        const hit = pKx[bid] || pKz[bid] ? propRayT(bid, ex, ey, ez, dx, sy, dz, 0, best) : tn >= 0 ? tn : tf;
        if (hit < best || hit === best && id >= 0 && bid < id) { best = hit; id = bid; }
      }
      if (id < 0) return false;
      propHitT = best; propHitId = id;
      return true;
    }

    // Per-pixel path: walk the cells of the ray and take the nearest exact box hit. Only the
    // pitched/volume fallback pays this; the column path stores candidates once per column.
    function propRayWindow(ex, ey, ez, dx, dy, dz, limit) {
      if (!wHasProps) return -1;
      let mx = Math.floor(ex), mz = Math.floor(ez), best = limit, id = -1;
      const stepX = dx > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
      const ax = Math.abs(dx), az = Math.abs(dz);
      const tx = ax > 1e-12 ? 1 / ax : Infinity, tz = az > 1e-12 ? 1 / az : Infinity;
      let nx = ax > 1e-12 ? (dx > 0 ? mx + 1 - ex : ex - mx) * tx : Infinity;
      let nz = az > 1e-12 ? (dz > 0 ? mz + 1 - ez : ez - mz) * tz : Infinity;
      for (let s = 0; s < 128; s++) {
        if (mx >= 0 && mz >= 0 && mx < WW && mz < WW) {
          const ci = mz * WW + mx, n = wPropN[ci];
          for (let q = 0; q < n; q++) {
            const bid = wPropIds[ci * PROP_CELL_SLOTS + q];
            const t = propRayT(bid, ex, ey, ez, dx, dy, dz, 0, best);
            if (t < best || t === best && id >= 0 && bid < id) { best = t; id = bid; }
          }
        }
        const edge = Math.min(nx, nz);
        if (edge > best || edge >= limit) break;
        if (nx < nz) { mx += stepX; nx += tx; } else { mz += stepZ; nz += tz; }
        if (mx >= 0 && mz >= 0 && mx < WW && mz < WW && wSolid[mz * WW + mx]) break;
      }
      propHitT = best;
      return id;
    }

    // Material colours and patterns: dark wood, two muted fabrics, metal, terracotta, leaf and
    // a lamp shade. The sampler is the same floor light the wall/floor shading uses, plus a
    // face term and a contact darkening at the floor, so a prop is never unlit or floating.
    const PROP_RGB = [
      [0.31, 0.19, 0.105], [0.45, 0.30, 0.16], [0.43, 0.29, 0.235], [0.235, 0.285, 0.265],
      [0.47, 0.49, 0.475], [0.56, 0.325, 0.15], [0.225, 0.365, 0.18], [0.80, 0.72, 0.52],
    ];
    function shadeProp(T, p, px, py, id, t, len, dy, ex, ey, ez, dx, dz, invF) {
      const hxw = ex + dx * t, hy = ey + dy * t, hzw = ez + dz * t;
      const ca = pCos[id], sa = pSin[id];
      const rx = hxw - pOx[id], rz = hzw - pOz[id];
      const lx = ca * rx + sa * rz, lz = -sa * rx + ca * rz;
      const qx = lx + pKx[id] * hy, qz = lz + pKz[id] * hy;
      const fx = pHx[id] - Math.abs(qx - pLx[id]);
      const fz = pHz[id] - Math.abs(qz - pLz[id]);
      const fy0 = hy - pY0[id], fy1 = pY1[id] - hy;
      let side; // 0 x face, 1 z face, 2 top, 3 bottom
      if (fy0 <= fx && fy0 <= fz && fy0 <= fy1) side = 3;
      else if (fy1 <= fx && fy1 <= fz) side = 2;
      else side = fx <= fz ? 0 : 1;
      const mat = pMat[id] | 0, base = PROP_RGB[mat] || PROP_RGB[0];
      const u = side === 0 ? qz : side === 1 ? qx : qx;
      const v = side >= 2 ? qz : hy;
      const seed = pSeed[id];
      let pat = 1;
      if (mat === 0 || mat === 1 || mat === 5) {
        // Sawn wood: a fine grain plus a seam every board.
        pat = 1 + 0.075 * Math.sin(u * 19 + v * 2.7 + seed * 0.07) + 0.035 * Math.sin(u * 57 - v * 4.1 + seed);
        // A board joint is a hairline, not a second panel: 1.2 % of a board width.
        const joint = u * 2.6 - Math.floor(u * 2.6);
        if (joint < 0.012) pat *= 0.9;
      } else if (mat === 2 || mat === 3) {
        const weave = ((Math.floor(u * 78) + Math.floor(v * 78)) & 1) ? 1.035 : 0.955;
        pat = weave * (0.97 + 0.04 * Math.sin(u * 13 + seed));
      } else if (mat === 4) {
        pat = 0.92 + 0.14 * Math.max(0, Math.cos((u + v) * 3.7));
      } else if (mat === 6) {
        pat = 0.90 + 0.18 * Math.sin(u * 22 + v * 7 + seed * 0.2);
      } else if (mat === 7) {
        pat = 0.97 + 0.06 * Math.sin(u * 31 + v * 5);
      }
      const hyc = Math.min(WW - 1, Math.max(0, Math.floor(hzw))), hxc = Math.min(WW - 1, Math.max(0, Math.floor(hxw)));
      const kk = hyc * WW + hxc;
      const flr = wFl[kk];
      // Props are lit by the wall light map (lamp pool plus bounce), not the floor's occluded
      // map: a prop's own contact shadow would otherwise cut a hard vertical line across its
      // own face at the bake's 0.25 m resolution. The floor still carries the real shadow, and
      // the face term plus the contact term below keep the piece grounded.
      let lit = 0.13 + 0.92 * sampleMap(wLight, hxw, hzw);
      if (side === 2) lit *= 1.10;
      else if (side === 3) lit *= 0.55;
      else if (side === 1) lit *= 0.90;
      else lit *= 0.82;
      if (mat === 7) lit *= 1.55;
      const above = hy - flr;
      if (above < 0.30) lit *= 0.70 + 0.30 * Math.max(0, above) / 0.30;
      const tn = wHasTint ? tintAt(hxw, hzw) : null;
      let r = base[0] * pat * lit * (tn ? tn[0] : LAMP_TINT[0]);
      let g = base[1] * pat * lit * (tn ? tn[1] : LAMP_TINT[1]);
      let b = base[2] * pat * lit * (tn ? tn[2] : LAMP_TINT[2]);
      if (mat === 4) { const spec = 0.055 * Math.max(0, Math.cos((u + v) * 5.1)); r += spec; g += spec; b += spec; }
      const dist = t * len;
      let fi = (dist * FOG_RES) | 0; if (fi >= FOG_N) fi = FOG_N - 1;
      const fog = FOG_LUT[fi], vig = T.vx[px] * T.vy[py];
      const fR = tn ? tn[3] : FOG[0], fG = tn ? tn[4] : FOG[1], fB = tn ? tn[5] : FOG[2];
      r = fR + (r - fR) * fog;
      g = fG + (g - fG) * fog;
      b = fB + (b - fB) * fog;
      const n = (((px * 73 + py * 151) ^ (px * py)) & 7) * 0.004 - 0.014;
      let ri = ((r * vig + n) * 256) | 0, gi = ((g * vig + n) * 256) | 0, bi = ((b * vig + n) * 256) | 0;
      ri = Math.max(0, Math.min(1023, ri)); gi = Math.max(0, Math.min(1023, gi)); bi = Math.max(0, Math.min(1023, bi));
      T.px[p] = 0xff000000 | (TONE[bi] << 16) | (TONE[gi] << 8) | TONE[ri];
    }

    function tintAt(x, z) {
      if (!wHasTint) return TINT_LUT[0];
      const ix = Math.min(WW - 1, Math.max(0, Math.floor(x)));
      const iz = Math.min(WW - 1, Math.max(0, Math.floor(z)));
      return TINT_LUT[wTint[iz * WW + ix]] || TINT_LUT[0];
    }

    /* ---------- Rotation matrix ---------- */
    const DEG = Math.PI / 180;
    const R = new Float64Array(9);
    function setRotation(yaw, pitch, roll) {
      const ca = Math.cos(yaw * DEG), sa = Math.sin(yaw * DEG);
      const cb = Math.cos(pitch * DEG), sb = Math.sin(pitch * DEG);
      const cg = Math.cos(roll * DEG), sg = Math.sin(roll * DEG);
      // A = Rx(pitch) · Ry(−yaw)
      const a0 = ca, a1 = 0, a2 = -sa;
      const a3 = -sb * sa, a4 = cb, a5 = -sb * ca;
      const a6 = cb * sa, a7 = sb, a8 = cb * ca;
      // R = Rz(roll) · A
      R[0] = cg * a0 - sg * a3; R[1] = cg * a1 - sg * a4; R[2] = cg * a2 - sg * a5;
      R[3] = sg * a0 + cg * a3; R[4] = sg * a1 + cg * a4; R[5] = sg * a2 + cg * a5;
      R[6] = a6; R[7] = a7; R[8] = a8;
    }

    /* ---------- Renderer ---------- */
    function makeTarget(w, h) {
      const img = new ImageData(w, h);
      const vx = new Float32Array(w), vy = new Float32Array(h);
      for (let x = 0; x < w; x++) { const u = (x + 0.5) / w * 2 - 1; vx[x] = 1 - 0.2 * u * u; }
      for (let y = 0; y < h; y++) { const v = (y + 0.5) / h * 2 - 1; vy[y] = 1 - 0.28 * v * v; }
      return {
        w, h, img, px: new Uint32Array(img.data.buffer), vx, vy,
        // Per-column wall data for the fast path, plus the pose it was computed for.
        colKey: new Float64Array(9).fill(NaN),
        colT: new Float64Array(w), colDx: new Float64Array(w), colDz: new Float64Array(w), colH2: new Float64Array(w),
        colLit: new Float32Array(w), colSn: new Float32Array(w), colU: new Int32Array(w), colSide: new Uint8Array(w),
        colThin: new Uint8Array(w),
        // Ceiling-change events, bounded by the 80-cell window walk. No frame allocations.
        ceCount: new Uint8Array(w), ceStart: new Float64Array(w),
        ceT: new Float64Array(w * CEIL_EVENTS), ceBefore: new Float64Array(w * CEIL_EVENTS), ceAfter: new Float64Array(w * CEIL_EVENTS),
        ceLit: new Float32Array(w * CEIL_EVENTS), ceSn: new Float32Array(w * CEIL_EVENTS), ceU: new Int32Array(w * CEIL_EVENTS), ceSide: new Uint8Array(w * CEIL_EVENTS),
        ceEnd: new Float64Array(w), colTop: new Float64Array(w), colBot: new Float64Array(w),
        colFlStart: new Float64Array(w), ceFlAfter: new Float64Array(w * CEIL_EVENTS),
        // Sloped-plane span data: each span's cell, gradients and boundary heights.
        colMx: new Int16Array(w), colMz: new Int16Array(w),
        colFlGx: new Float32Array(w), colFlGz: new Float32Array(w),
        colCeGx: new Float32Array(w), colCeGz: new Float32Array(w),
        ceMx: new Int16Array(w * CEIL_EVENTS), ceMz: new Int16Array(w * CEIL_EVENTS),
        ceFlGx: new Float32Array(w * CEIL_EVENTS), ceFlGz: new Float32Array(w * CEIL_EVENTS),
        ceCeGx: new Float32Array(w * CEIL_EVENTS), ceCeGz: new Float32Array(w * CEIL_EVENTS),
        ceNearF: new Float64Array(w * CEIL_EVENTS), ceFarF: new Float64Array(w * CEIL_EVENTS),
        ceNearC: new Float64Array(w * CEIL_EVENTS), ceFarC: new Float64Array(w * CEIL_EVENTS),
        // Furniture candidates for the column's pixels: the DDA collects each box once.
        propN: new Uint8Array(w), propIds: new Uint16Array(w * PROP_CAND),
        propT0: new Float64Array(w * PROP_CAND), propT1: new Float64Array(w * PROP_CAND),
      };
    }

    // One shading routine for both paths. Writes the final colour of pixel p.
    // hit: 0 none (fog), 1 floor, 2 ceiling, 3 wall. For walls, litW/snW/uIdx/side come
    // from the column (fast path) or are computed by the caller (per-pixel path).
    function wallVariation(x, z) {
      const i = Math.floor(x), j = Math.floor(z);
      return i >= 0 && j >= 0 && i < WW && j < WW ? wVar[j * WW + i] : 0;
    }
    const WALL_CONCRETE = [null, null, null,
      [0.56, 0.58, 0.56, 0.12, 0.22, 0.23, 0.22],
      [0.68, 0.67, 0.61, 0.10, 0.34, 0.33, 0.30]];
    let _wr = 0, _wg = 0, _wb = 0;
    // Deep finishes are materials, not palette swaps: chalky, aged and a little desaturated.
    function wallFinish(vv, yy, hx, hz, y, top, uIdx, foot, snW) {
      if (vv === 5) {
        if (yy < 0.09) { _wr = 0.64; _wg = 0.63; _wb = 0.59; }
        else { const s = 1 - 0.16 * snW; _wr = 0.78 * s; _wg = 0.77 * s; _wb = 0.71 * s; }
        return true;
      }
      if (vv === 6) {
        if (yy < 0.09) { _wr = 0.24; _wg = 0.28; _wb = 0.27; }
        else if (yy < 1.18) { _wr = 0.50; _wg = 0.56; _wb = 0.51; }
        else if (yy <= 1.25) { _wr = 0.66; _wg = 0.62; _wb = 0.45; }
        else { _wr = 0.78; _wg = 0.78; _wb = 0.73; }
        return true;
      }
      if (vv === 7) {
        if (yy < 0.11) { _wr = 0.80; _wg = 0.77; _wb = 0.70; }
        else { _wr = 0.74; _wg = 0.70; _wb = 0.61; }
        return true;
      }
      if (vv === 8) {
        if (yy < 1.05) {
          const stile = (uIdx & 15) < 2 ? 0.84 : 1;
          _wr = 0.27 * stile; _wg = 0.18 * stile; _wb = 0.11 * stile;
        } else if (yy <= 1.11) { _wr = 0.36; _wg = 0.25; _wb = 0.15; }
        else { _wr = 0.64; _wg = 0.49; _wb = 0.31; }
        return true;
      }
      if (vv === 9) {
        const gx = (hx + hz) * 4 - Math.floor((hx + hz) * 4);
        const gy = yy * 4 - Math.floor(yy * 4);
        const grout = (gx < 0.05 || gy < 0.05) ? 0.7 : 1;
        _wr = 0.64 * grout; _wg = 0.73 * grout; _wb = 0.74 * grout;
        return true;
      }
      if (vv === 10) {
        // Unpainted primer: the finish stopped here, its board joints taped and left.
        const s = (hx + hz) * 0.83, tape = s - Math.floor(s) < 0.045 ? 1.1 : 1;
        _wr = 0.62 * tape; _wg = 0.60 * tape; _wb = 0.54 * tape;
        return true;
      }
      if (vv === 11) {
        const ci = ((((top - y) * 64 | 0) & 31) * 32 + (uIdx & 31)) * 3;
        const ck = foot * 64 > 1 ? 1 / (foot * 64) : 1;
        _wr = CEILING.mean[0] + (CEILING.tex[ci] - CEILING.mean[0]) * ck;
        _wg = CEILING.mean[1] + (CEILING.tex[ci + 1] - CEILING.mean[1]) * ck;
        _wb = CEILING.mean[2] + (CEILING.tex[ci + 2] - CEILING.mean[2]) * ck;
        return true;
      }
      return false;
    }

    // bottom/top are the wall's floor and ceiling at the hit; the defaults are the v18
    // world, where the arithmetic below is unchanged.
    function shade(out, p, px, py, rowV, vxp, hit, t, len, dy, ex, ey, ez, dx, dz, invF, litW, snW, uIdx, side, bottom, top) {
      let r, g, b;
      const dist = t * len;
      if (hit === 0) {
        const tn = wHasTint ? tintAt(ex, ez) : null;
        r = tn ? tn[3] : FOG[0]; g = tn ? tn[4] : FOG[1]; b = tn ? tn[5] : FOG[2];
      } else {
        const foot = dist * invF; // metres covered by one pixel
        const hx = ex + dx * t, hz = ez + dz * t;
        const tn = wHasTint ? tintAt(hx, hz) : null;
        let tex = null, idx = 0, mean = null, detail = 0, lit;
        let wallY = 0, wallYy = 0;
        if (hit === 3) {
          const uUse = (wHasUv && (uvAt(hx, hz) & 1) !== 0) ? (uIdx >> 2) : uIdx;
          // The default 0..2.6 wall is the v18 arithmetic, unchanged, so flat windows keep
          // their cost; a floor or ceiling span uses the face-relative branch.
          if (bottom === 0 && top === CEIL) {
            let v = ey + dy * t; if (v < 0) v = 0; else if (v > CEIL) v = CEIL;
            wallY = v; wallYy = v;
            const vf = v / CEIL;
            let sh = (0.8 + 0.28 * vf) * (side === 0 ? 0.93 : 1);
            if (v < 0.35) sh *= 0.72 + 0.28 * (v / 0.35);
            lit = litW * sh * (1 - 0.22 * snW * (1 - vf));
            if (v < 0.09) { r = 0.42; g = 0.33; b = 0.18; }
            else {
              tex = WALL.tex; mean = WALL.mean;
              idx = ((((CEIL - v) * 128) | 0) & 63) * 64 + uUse;
              detail = foot * 128;
            }
          } else {
            let v = ey + dy * t; if (v < bottom) v = bottom; else if (v > top) v = top;
            wallY = v;
            const yy = v - bottom, vf = yy / (top - bottom);
            wallYy = yy;
            let sh = (0.8 + 0.28 * vf) * (side === 0 ? 0.93 : 1);
            if (yy < 0.35) sh *= 0.72 + 0.28 * (yy / 0.35);
            lit = litW * sh * (1 - 0.22 * snW * (1 - vf));
            if (yy < 0.09) { r = 0.42; g = 0.33; b = 0.18; }
            else {
              tex = WALL.tex; mean = WALL.mean;
              idx = ((((top - v) * 128) | 0) & 63) * 64 + uUse;
              detail = foot * 128;
            }
          }
        } else {
          const ix = Math.floor(hx), iz = Math.floor(hz);
          const cell = (iz >= 0 && ix >= 0 && iz < WW && ix < WW) ? iz * WW + ix : -1;
          const vv = cell >= 0 ? wVar[cell] : 0;
          if (hit === 1) {
            lit = sampleMap(wFloor, hx, hz);
            const sn = stain[((hz * 8 | 0) & 63) * STAIN_N + ((hx * 8 | 0) & 63)];
            lit *= 1 - 0.3 * sn;
            if (vv === 3 || vv === 4) {
              const grain = ((((hx * 90) | 0) * 17 ^ (((hz * 90) | 0) * 53)) & 7) * Math.min(0.009, 0.00011 / foot);
              const joint = vv === 4 && Math.min(hx - ix, hz - iz) < 0.018 ? 0.12 : 0;
              r = (vv === 3 ? 0.32 : 0.55) + grain - joint;
              g = (vv === 3 ? 0.34 : 0.54) + grain - joint;
              b = (vv === 3 ? 0.33 : 0.48) + grain - joint;
              lit = 0.16 + 0.86 * lit;
            } else if (vv === 5) {
              const grain = ((((hx * 90) | 0) * 17 ^ (((hz * 90) | 0) * 53)) & 7) * Math.min(0.009, 0.00011 / foot);
              r = 0.60 + grain; g = 0.59 + grain; b = 0.55 + grain;
              lit = 0.16 + 0.86 * lit;
            } else if (vv === 6) {
              const tx = hx * 2 - Math.floor(hx * 2), tz = hz * 2 - Math.floor(hz * 2);
              const seam = (tx < 0.025 || tz < 0.025) ? 0.08 : 0;
              const sheen = 0.02 * Math.sin(hx * 3.1 + hz * 2.7);
              r = 0.42 - seam + sheen; g = 0.46 - seam + sheen; b = 0.45 - seam + sheen;
              lit = 0.18 + 0.88 * lit;
            } else if (vv === 7) {
              const row = Math.floor(hz * 5.8), across = hz * 5.8 - row;
              const tile = hx * 0.78 + row * 0.37, end = tile - Math.floor(tile);
              const board = Math.floor(tile);
              let pat = 0.91 + ((row * 61 ^ board * 53) & 15) * 0.014;
              if (across < 0.038 || end < 0.011) pat *= 0.48 + 0.44 * Math.min(1, foot * 60);
              else pat *= 0.95 + 0.05 * Math.sin(across * 49 + Math.sin(hx * 14 + row) * 1.9);
              r = 0.45 * pat; g = 0.32 * pat; b = 0.20 * pat;
              lit = 0.16 + 0.86 * lit;
            } else if (vv === 8) {
              // Brown-burgundy hotel carpet: a worn diamond weave.
              const grain = ((((hx * 90) | 0) * 17 ^ (((hz * 90) | 0) * 53)) & 7) * Math.min(0.009, 0.00011 / foot);
              const dia = ((Math.floor((hx + hz) * 3) + Math.floor((hx - hz) * 3)) & 1) ? 0.92 : 1;
              r = 0.36 * dia + grain; g = 0.20 * dia + grain; b = 0.15 * dia + grain;
              lit = 0.16 + 0.86 * lit;
            } else if (vv === 9) {
              const gx = hx * 4 - Math.floor(hx * 4), gz = hz * 4 - Math.floor(hz * 4);
              const grout = (gx < 0.05 || gz < 0.05) ? 0.68 : 1;
              if (cell >= 0 && wFl[cell] < -0.15) {
                const caus = 1 + 0.05 * Math.sin(hx * 5 + hz * 3.7);
                r = 0.52 * grout * caus; g = 0.70 * grout * caus; b = 0.73 * grout * caus;
              } else {
                r = 0.62 * grout; g = 0.72 * grout; b = 0.73 * grout;
              }
              lit = 0.18 + 0.86 * lit;
            } else {
              tex = CARPET.tex; mean = CARPET.mean;
              if (vv === 1) { lit *= 0.9; idx = (((hz + VAR_CARPET[3]) * 64 | 0) & 31) * 32 + (((hx + VAR_CARPET[2]) * 64 | 0) & 31); }
              else idx = ((hz * 64 | 0) & 31) * 32 + ((hx * 64 | 0) & 31);
              detail = foot * 64 / Math.max(0.15, -dy / len);
            }
          } else {
            const lk = cell >= 0 && hit !== 6 ? wLamp[cell] : 0;
            const ox = hx - ix - 0.5, oz = hz - iz - 0.5;
            const ax = ox < 0 ? -ox : ox, az = oz < 0 ? -oz : oz;
            lit = 0.27 + 0.5 * sampleMap(wFloor, hx, hz);
            // Deep chunks and failed-light zones have a dimmer ceiling; depth <= 2 never does.
            if (wMoodAny) { const mm = wMood[cell]; if (mm > 0) lit *= mm; }
            if (lk && ax < 0.27 && az < 0.47) {
              if (ax > 0.24 || az > 0.44) { r = g = b = 0.55; lit = 0.5 + lit * 0.5; }
              else if (lk === 1 || lk === 4) {
                // Prismatic diffuser over two tubes.
                const e = 2.6 * (0.9 + 0.1 * Math.cos(ox * 23));
                r = (tn ? tn[0] : LAMP_TINT[0]) * e; g = (tn ? tn[1] : LAMP_TINT[1]) * e; b = (tn ? tn[2] : LAMP_TINT[2]) * e; lit = 1;
              } else if (lk === 3) {
                const e = 1.3 * (0.9 + 0.1 * Math.cos(ox * 23));
                r = (tn ? tn[0] : LAMP_TINT[0]) * e; g = (tn ? tn[1] : LAMP_TINT[1]) * e; b = (tn ? tn[2] : LAMP_TINT[2]) * e; lit = 1;
              } else { r = 0.44; g = 0.44; b = 0.4; }
            } else {
              if (lk === 1 || lk === 4) {
                // Soft halo around a lit panel.
                const qx = ax > 0.27 ? ax - 0.27 : 0, qz = az > 0.47 ? az - 0.47 : 0;
                lit += 0.55 * Math.exp(-(qx * qx + qz * qz) * 70);
              } else if (lk === 3) {
                const qx = ax > 0.27 ? ax - 0.27 : 0, qz = az > 0.47 ? az - 0.47 : 0;
                lit += 0.25 * Math.exp(-(qx * qx + qz * qz) * 70);
              }
              tex = CEILING.tex; mean = CEILING.mean;
              if (hit === 2 && wHasUv && cell >= 0 && (wUv[cell] & 2) !== 0) {
                idx = (((hz * 0.78 + 0.29) * 64 | 0) & 31) * 32 + (((hx * 0.88 + 0.37) * 64 | 0) & 31);
              } else if (vv === 2) {
                idx = (((hz + VAR_CEIL[5]) * 64 | 0) & 31) * 32 + (((hx + VAR_CEIL[4]) * 64 | 0) & 31);
              } else {
                idx = ((hz * 64 | 0) & 31) * 32 + ((hx * 64 | 0) & 31);
              }
              detail = foot * 64 / Math.max(0.15, dy / len);
              if (hit === 6) lit *= 0.78;   // a coping/ledge, not a lit ceiling tile
            }
          }
        }
        if (tex) {
          // Fade texture contrast once a texel is smaller than a pixel (cheap mip).
          const k = detail > 1 ? 1 / detail : 1;
          const i3 = idx * 3;
          r = mean[0] + (tex[i3] - mean[0]) * k;
          g = mean[1] + (tex[i3 + 1] - mean[1]) * k;
          b = mean[2] + (tex[i3 + 2] - mean[2]) * k;
          if (hit === 1 && tex === CARPET.tex && wallVariation(hx, hz) === 8) {
            const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            const u2 = hx * 2 - Math.floor(hx * 2), v2 = hz * 2 - Math.floor(hz * 2);
            const dia = Math.abs(u2 - 0.5) + Math.abs(v2 - 0.5) < 0.45 ? 0.92 : 1.02;
            r = (0.66 * luma + 0.18 * r) * dia;
            g = (0.43 * luma + 0.14 * g) * dia;
            b = (0.36 * luma + 0.12 * b) * dia;
          }
        }
        if (hit === 3 && (wHasCe || wHasFl || wHasSeg)) {
          const vv = wallVariation(hx, hz);
          const tint = WALL_CONCRETE[vv];
          if (tint) {
            if (!tex) { r = tint[4]; g = tint[5]; b = tint[6]; }
            else {
              const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
              r = tint[0] * luma + tint[3] * r;
              g = tint[1] * luma + tint[3] * g;
              b = tint[2] * luma + tint[3] * b;
            }
          } else if (vv >= 5 && wallFinish(vv, wallYy, hx, hz, wallY, top, uIdx, foot, snW)) {
            r = _wr; g = _wg; b = _wb;
          }
        }
        r *= lit * (tn ? tn[0] : LAMP_TINT[0]); g *= lit * (tn ? tn[1] : LAMP_TINT[1]); b *= lit * (tn ? tn[2] : LAMP_TINT[2]);
        let fi = (dist * FOG_RES) | 0; if (fi > FOG_N - 1) fi = FOG_N - 1;
        const fog = FOG_LUT[fi];
        const fR = tn ? tn[3] : FOG[0], fG = tn ? tn[4] : FOG[1], fB = tn ? tn[5] : FOG[2];
        r = fR + (r - fR) * fog;
        g = fG + (g - fG) * fog;
        b = fB + (b - fB) * fog;
      }
      const vig = vxp * rowV;
      // Static ordered grain to break banding; it never animates.
      const n = (((px * 73 + py * 151) ^ (px * py)) & 7) * 0.004 - 0.014;
      let ri = ((r * vig + n) * 256) | 0, gi = ((g * vig + n) * 256) | 0, bi = ((b * vig + n) * 256) | 0;
      if (ri > 1023) ri = 1023; else if (ri < 0) ri = 0;
      if (gi > 1023) gi = 1023; else if (gi < 0) gi = 0;
      if (bi > 1023) bi = 1023; else if (bi < 0) bi = 0;
      out[p] = 0xff000000 | (TONE[bi] << 16) | (TONE[gi] << 8) | TONE[ri];
    }

    // Wall data at a hit: light sampled just in front of the wall, stain, texture column.
    function wallAt(hx, hz, side, stepX, stepZ, res, i) {
      const lx = side === 0 ? hx - stepX * 0.3 : hx, lz = side === 0 ? hz : hz - stepZ * 0.3;
      res.colLit[i] = sampleMap(wLight, lx, lz);
      res.colSn[i] = stain[((hz * 8 | 0) & 63) * STAIN_N + ((hx * 8 | 0) & 63)];
      res.colU[i] = (((side === 0 ? hz : hx) * 128) | 0) & 63;
      res.colSide[i] = side;
    }

    // Renders rows y0..y1 of the target, so a sharp still can be split across tasks.
    // kf is the focal length as a fraction of the target width, shared with the HTML panels.
    // lens: principal-point offset as a fraction of target height; an off-centre lens, exact;
    // the column cache does not depend on it.
    // Returns true if the column-coherent fast path was used.
    function render(target, eye, M, y0, y1, kf, lens = 0) {
      const fast = Math.abs(M[1]) < 1e-12 && Math.abs(M[3]) < 1e-12 && Math.abs(M[5]) < 1e-12 && Math.abs(M[7]) < 1e-12;
      if (fast) renderColumns(target, eye, M, y0, y1, kf, lens); else renderPixels(target, eye, M, y0, y1, kf, lens);
      return fast;
    }

    // Fast path, exact when the camera's up is the world's up (pitch 0, roll 0): every
    // pixel of a screen column shares one horizontal ray direction, so a single DDA per
    // column finds the wall, and each pixel only decides wall, floor or ceiling in closed
    // form. The image is the same as the per-pixel path's.
    function renderFlatColumns(T, eye, M, y0, y1, kf, lens = 0) {
      const W = T.w, H = T.h, out = T.px, vx = T.vx, vy = T.vy;
      const f = W * kf, cx = W / 2, cy = H / 2 + lens * H, invF = 1 / f;
      const ex = eye[0] - windowState.wox, ey = eye[1], ez = eye[2] - windowState.woz;
      const K = T.colKey;
      if (K[0] !== ex || K[1] !== ey || K[2] !== ez || K[3] !== M[0] || K[4] !== M[2] || K[5] !== M[6] || K[6] !== M[8] || K[7] !== f || K[8] !== windowState.wVersion) {
        K[0] = ex; K[1] = ey; K[2] = ez; K[3] = M[0]; K[4] = M[2]; K[5] = M[6]; K[6] = M[8]; K[7] = f; K[8] = windowState.wVersion;
        const cellX = Math.floor(ex), cellZ = Math.floor(ez);
        for (let px = 0; px < W; px++) {
          const sx = px + 0.5 - cx;
          const dx = f * M[6] + sx * M[0], dz = f * M[8] + sx * M[2];
          const h2c = dx * dx + dz * dz;
          T.colDx[px] = dx; T.colDz[px] = dz; T.colH2[px] = h2c;
          const tLimit = MAX_DIST / Math.sqrt(h2c);
          let mx = cellX, mz = cellZ, t = Infinity, side = 0;
          const stepX = dx > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
          const adx = dx > 0 ? dx : -dx, adz = dz > 0 ? dz : -dz;
          const tdx = adx > 1e-12 ? 1 / adx : Infinity, tdz = adz > 1e-12 ? 1 / adz : Infinity;
          let tmx = adx > 1e-12 ? (dx > 0 ? mx + 1 - ex : ex - mx) * tdx : Infinity;
          let tmz = adz > 1e-12 ? (dz > 0 ? mz + 1 - ez : ez - mz) * tdz : Infinity;
          for (let s = 0; s < 80; s++) {
            if (tmx < tmz) {
              if (tmx >= tLimit) break;
              mx += stepX;
              if (mx < 0 || mx >= WW || wSolid[mz * WW + mx]) { t = tmx; side = 0; break; }
              tmx += tdx;
            } else {
              if (tmz >= tLimit) break;
              mz += stepZ;
              if (mz < 0 || mz >= WW || wSolid[mz * WW + mx]) { t = tmz; side = 1; break; }
              tmz += tdz;
            }
          }
          T.colT[px] = t;
          if (t !== Infinity) wallAt(ex + dx * t, ez + dz * t, side, stepX, stepZ, T, px);
        }
      }
      const colT = T.colT, colDx = T.colDx, colDz = T.colDz, colH2 = T.colH2;
      const colLit = T.colLit, colSn = T.colSn, colU = T.colU, colSide = T.colSide;
      let p = y0 * W;
      for (let py = y0; py < y1; py++) {
        const sy = cy - (py + 0.5);
        const sy2 = sy * sy, rowV = vy[py];
        const tFloor = sy < 0 ? -ey / sy : Infinity, tCeil = sy > 0 ? (CEIL - ey) / sy : Infinity;
        for (let px = 0; px < W; px++, p++) {
          const len = Math.sqrt(colH2[px] + sy2);
          const tw = colT[px];
          const lim = MAX_DIST / len;
          if (tw < lim) {
            const hy = ey + sy * tw;
            if (hy >= 0 && hy <= CEIL) {
              shade(out, p, px, py, rowV, vx[px], 3, tw, len, sy, ex, ey, ez, colDx[px], colDz[px], invF, colLit[px], colSn[px], colU[px], colSide[px], 0, CEIL);
              continue;
            }
          }
          if (tFloor < lim) shade(out, p, px, py, rowV, vx[px], 1, tFloor, len, sy, ex, ey, ez, colDx[px], colDz[px], invF, 0, 0, 0, 0, 0, CEIL);
          else if (tCeil < lim) shade(out, p, px, py, rowV, vx[px], 2, tCeil, len, sy, ex, ey, ez, colDx[px], colDz[px], invF, 0, 0, 0, 0, 0, CEIL);
          else shade(out, p, px, py, rowV, vx[px], 0, lim, len, sy, ex, ey, ez, 0, 0, invF, 0, 0, 0, 0, 0, CEIL);
        }
      }
    }

    // General path for any pitch and roll: one ray and one grid walk per pixel.
    const tmpW = { colLit: new Float32Array(1), colSn: new Float32Array(1), colU: new Int32Array(1), colSide: new Uint8Array(1) };
    function renderFlatPixels(T, eye, M, y0, y1, kf, lens = 0) {
      const W = T.w, H = T.h, out = T.px, vx = T.vx, vy = T.vy;
      const f = W * kf, cx = W / 2, cy = H / 2 + lens * H, invF = 1 / f;
      const ex = eye[0] - windowState.wox, ey = eye[1], ez = eye[2] - windowState.woz;
      const cellX = Math.floor(ex), cellZ = Math.floor(ez);
      const m0 = M[0], m1 = M[1], m2 = M[2], m3 = M[3], m4 = M[4], m5 = M[5], m6 = M[6], m7 = M[7], m8 = M[8];
      let p = y0 * W;
      for (let py = y0; py < y1; py++) {
        const sy = cy - (py + 0.5);
        const bx = sy * m3 + f * m6, by = sy * m4 + f * m7, bz = sy * m5 + f * m8;
        const rowV = vy[py];
        for (let px = 0; px < W; px++, p++) {
          const sx = px + 0.5 - cx;
          // d = Rᵀ · (sx, sy, f)
          const dx = bx + sx * m0, dy = by + sx * m1, dz = bz + sx * m2;
          const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
          let tLimit = MAX_DIST / len, plane = 0;
          if (dy < -1e-9) { const t = -ey / dy; if (t < tLimit) { tLimit = t; plane = 1; } }
          else if (dy > 1e-9) { const t = (CEIL - ey) / dy; if (t < tLimit) { tLimit = t; plane = 2; } }
          let mx = cellX, mz = cellZ, t = tLimit, hit = plane, side = 0;
          const stepX = dx > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
          const adx = dx > 0 ? dx : -dx, adz = dz > 0 ? dz : -dz;
          const tdx = adx > 1e-12 ? 1 / adx : Infinity, tdz = adz > 1e-12 ? 1 / adz : Infinity;
          let tmx = adx > 1e-12 ? (dx > 0 ? mx + 1 - ex : ex - mx) * tdx : Infinity;
          let tmz = adz > 1e-12 ? (dz > 0 ? mz + 1 - ez : ez - mz) * tdz : Infinity;
          for (let s = 0; s < 80; s++) {
            if (tmx < tmz) {
              if (tmx >= tLimit) break;
              mx += stepX;
              if (mx < 0 || mx >= WW || wSolid[mz * WW + mx]) { t = tmx; hit = 3; side = 0; break; }
              tmx += tdx;
            } else {
              if (tmz >= tLimit) break;
              mz += stepZ;
              if (mz < 0 || mz >= WW || wSolid[mz * WW + mx]) { t = tmz; hit = 3; side = 1; break; }
              tmz += tdz;
            }
          }
          if (hit === 3) {
            wallAt(ex + dx * t, ez + dz * t, side, stepX, stepZ, tmpW, 0);
            shade(out, p, px, py, rowV, vx[px], 3, t, len, dy, ex, ey, ez, dx, dz, invF, tmpW.colLit[0], tmpW.colSn[0], tmpW.colU[0], side, 0, CEIL);
          } else shade(out, p, px, py, rowV, vx[px], hit, t, len, dy, ex, ey, ez, dx, dz, invF, 0, 0, 0, 0, 0, CEIL);
        }
      }
    }

    // The default window takes the original loops without per-cell height checks.
    function renderColumns(T, eye, M, y0, y1, kf, lens = 0) {
      // A leaning wall's intersection distance changes with every pixel row, so the column
      // cache (one constant-t wall hit per column) cannot represent it: the bounded general
      // intersection in the volume tracer is the only correct path for such a window.
      if (wHasLean) return renderVolumePixels(T, eye, M, y0, y1, kf, lens);
      if (wHasProps) return renderSpanColumns(T, eye, M, y0, y1, kf, lens);
      if (!wHasCe && !wHasFl && !wHasSlope && !wHasSeg) return renderFlatColumns(T, eye, M, y0, y1, kf, lens);
      renderSpanColumns(T, eye, M, y0, y1, kf, lens);
    }
    function renderPixels(T, eye, M, y0, y1, kf, lens = 0) {
      if (!wHasCe && !wHasFl && !wHasSlope && !wHasSeg) return renderFlatPixels(T, eye, M, y0, y1, kf, lens);
      renderVolumePixels(T, eye, M, y0, y1, kf, lens);
    }

    // Vertical ceiling transitions use face-relative texture coordinates. Shallow
    // edges are ceiling tile; deeper drops are wallpaper, never a smeared baseboard.
    function shadeFace(out, p, px, py, rowV, vxp, hit, t, len, dy, ex, ey, ez, dx, dz, invF, litW, snW, uIdx, side, bottom, top) {
      const y = ey + dy * t, v = Math.max(0, Math.min(top - bottom, y - bottom));
      const span = top - bottom, vf = v / span, foot = t * len * invF, yy = y - bottom;
      const hx = ex + dx * t, hz = ez + dz * t;
      const uUse = (hit === 3 && wHasUv && (uvAt(hx, hz) & 1) !== 0) ? (uIdx >> 2) : uIdx;
      // A floor riser is carpet up to one step and a wallpapered pit wall above that.
      const edge = (hit === 4 || hit === 5) && span <= 0.35;
      const tex = edge ? (hit === 5 ? CARPET : CEILING) : WALL;
      const idx = ((((top - y) * 128) | 0) & (edge ? 31 : 63)) * tex.size + (uUse & tex.mask);
      const k = foot * 128 > 1 ? 1 / (foot * 128) : 1;
      let lit;
      if (hit === 5 && edge) {
        // Keep the carpeted face flat-lit: a dark nosing and a short shadow at its foot
        // describe two separate corners, rather than blending the whole rise like a bevel.
        const nosing = Math.min(0.018, span * 0.35);
        const lip = Math.max(0, Math.min(1, (nosing - (span - v)) / foot + 0.5)) * Math.min(1, nosing / foot);
        const contact = 1 - Math.min(1, v / 0.025);
        const carpet = 0.94 * (1 - 0.27 * 0.15 * lip) - 0.08 * contact;
        lit = litW * (side === 0 ? 0.93 : 1) * (1 - 0.12 * snW) * carpet;
      } else {
        lit = litW * (0.8 + 0.28 * vf) * (side === 0 ? 0.93 : 1) * (1 - 0.22 * snW * (1 - vf));
      }
      let r, g, b;
      if ((hit === 3 && bottom === 0 || hit === 5 && span > 0.35) && yy < 0.09) { r = 0.42; g = 0.33; b = 0.18; }
      else {
        const i = idx * 3;
        r = tex.mean[0] + (tex.tex[i] - tex.mean[0]) * k;
        g = tex.mean[1] + (tex.tex[i + 1] - tex.mean[1]) * k;
        b = tex.mean[2] + (tex.tex[i + 2] - tex.mean[2]) * k;
      }
      if ((hit === 3 || hit === 5) && (wHasCe || wHasFl || wHasSeg)) {
        const vv = wallVariation(hx, hz);
        const tint = WALL_CONCRETE[vv];
        if (tint) {
          if ((hit === 3 || !edge) && yy < 0.09) { r = tint[4]; g = tint[5]; b = tint[6]; }
          else {
            const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            r = tint[0] * luma + tint[3] * r;
            g = tint[1] * luma + tint[3] * g;
            b = tint[2] * luma + tint[3] * b;
          }
        } else if ((hit === 3 || !edge) && vv >= 5 && wallFinish(vv, yy, hx, hz, y, top, uIdx, foot, snW)) {
          r = _wr; g = _wg; b = _wb;
        }
      }
      if ((hit === 3 && bottom === 0 || hit === 5 && span > 0.35) && yy < 0.35) lit *= 0.72 + 0.28 * yy / 0.35;
      const tn = wHasTint ? tintAt(hx, hz) : null;
      const lR = tn ? tn[0] : LAMP_TINT[0], lG = tn ? tn[1] : LAMP_TINT[1], lB = tn ? tn[2] : LAMP_TINT[2];
      if (hit === 4) {
        // Subdue the full return toward the ceiling's tile tone, not a stripe on each cell.
        // The silhouette itself remains stepped.
        const blend = edge ? 0.25 : 0.30;
        const tile = (0.27 + 0.5 * sampleMap(wFloor, hx, hz)) * blend;
        const face = lit * (1 - blend);
        r = (r * face + CEILING.mean[0] * tile) * lR;
        g = (g * face + CEILING.mean[1] * tile) * lG;
        b = (b * face + CEILING.mean[2] * tile) * lB;
      } else {
        r *= lit * lR; g *= lit * lG; b *= lit * lB;
      }
      let fi = (t * len * FOG_RES) | 0; if (fi >= FOG_N) fi = FOG_N - 1;
      const fog = FOG_LUT[fi], vig = vxp * rowV;
      const fR = tn ? tn[3] : FOG[0], fG = tn ? tn[4] : FOG[1], fB = tn ? tn[5] : FOG[2];
      r = fR + (r - fR) * fog;
      g = fG + (g - fG) * fog;
      b = fB + (b - fB) * fog;
      const n = (((px * 73 + py * 151) ^ (px * py)) & 7) * 0.004 - 0.014;
      let ri = ((r * vig + n) * 256) | 0, gi = ((g * vig + n) * 256) | 0, bi = ((b * vig + n) * 256) | 0;
      ri = Math.max(0, Math.min(1023, ri)); gi = Math.max(0, Math.min(1023, gi)); bi = Math.max(0, Math.min(1023, bi));
      out[p] = 0xff000000 | (TONE[bi] << 16) | (TONE[gi] << 8) | TONE[ri];
    }

    // Facade patterns describe construction: stile/rail framing, shingles, sawn flooring
    // with staggered butt joints. The mesh itself supplies depth, edges and occlusion.
    const ARCH_RGB = [
      null, [0.53, 0.51, 0.47], [0.72, 0.7, 0.61], [0.38, 0.35, 0.31], [0.69, 0.44, 0.26],
      [0.91, 0.84, 0.69], [0.72, 0.66, 0.49], [0.57, 0.65, 0.63], [0.29, 0.25, 0.23],
      [0.28, 0.38, 0.35], [0.58, 0.44, 0.21], [0.24, 0.31, 0.30], [1.02, 0.86, 0.54], [0.52, 0.51, 0.46],
      [0.75, 0.65, 0.38],
      [0.43, 0.35, 0.27],
      [0.46, 0.23, 0.17], [0.64, 0.73, 0.74], [0.78, 0.78, 0.73], [0.72, 0.25, 0.20], [0.38, 0.74, 0.44],
    ];
    function shadeArchitecture(T, p, px, py, mat, hx, hy, hz, dist, invF, side, u, v) {
      const foot = dist * invF;
      const grain = ((((hx * 87) | 0) * 29 ^ (((hy * 103) | 0) * 13) ^ (((hz * 91) | 0) * 47)) & 7) - 3;
      let pat = 1 + grain * Math.min(0.014, 0.00016 / foot), spec = 0;
      switch (mat) {
        case MAT.planks: {
          const row = Math.floor(hz * 5.8), across = hz * 5.8 - row;
          const tile = hx * 0.78 + row * 0.37, end = tile - Math.floor(tile);
          const board = Math.floor(tile);
          pat *= 0.91 + ((row * 61 ^ board * 53) & 15) * 0.014;
          if (across < 0.038 || end < 0.011) pat *= 0.48 + 0.44 * Math.min(1, foot * 60);
          else pat *= 0.95 + 0.05 * Math.sin(across * 49 + Math.sin(hx * 14 + row) * 1.9);
          break;
        }
        case MAT.siding:
        case MAT.blueSiding: {
          const lap = hy * 6.2 - Math.floor(hy * 6.2);
          pat *= lap < 0.10 ? 0.64 : 0.97 + 0.08 * lap;
          break;
        }
        case MAT.roof: {
          const course = Math.floor(v * 9);
          const tile = u * 6.5 + (course & 1) * 0.5;
          if (tile - Math.floor(tile) < 0.08 || v * 9 - course < 0.12) pat *= 0.7;
          break;
        }
        case MAT.uprightDoor:
        case MAT.door:
          // The inverted one's glazed half is below the handle, sill and recessed panels.
          if (mat === MAT.uprightDoor) v = 1 - v;
          if (u < 0.065 || u > 0.935 || v < 0.035 || v > 0.965) spec = 0.63;
          else if (v < 0.49 && v > 0.1 && u > 0.19 && u < 0.81) {
            if (Math.abs(u - 0.5) < 0.024 || Math.abs(v - 0.29) < 0.013) spec = 0.46;
            else pat *= 0.47 + 0.26 * u;
          } else if (v > 0.55 && v < 0.91 && u > 0.19 && u < 0.81) pat *= 1.31;
          break;
        case MAT.glass:
          if (u < 0.06 || u > 0.94 || v < 0.05 || v > 0.95 || Math.abs(u - 0.5) < 0.031 || Math.abs(v - 0.5) < 0.022) spec = 0.64;
          else spec = 0.085 * (1 - u) + 0.19 * Math.max(0, 1 - 13 * Math.abs(u + v * 0.45 - 0.56));
          break;
        case MAT.gallery:
          if (u * 11 - Math.floor(u * 11) < 0.035) pat *= 0.68;
          if (v > 0.82) spec = 0.085;
          break;
        case MAT.skirting:
          if (v < 0.18 || v > 0.87) pat *= 0.76;
          break;
        case MAT.partition: {
          const seam = hz * 2 - Math.floor(hz * 2);
          pat *= hy < 0.085 ? 0.53 : seam < 0.017 ? 0.8 : 1;
          break;
        }
        case MAT.brick: {
          const row = Math.floor(hy / 0.075), wy = hy / 0.075 - row;
          const along = (side === 0 ? hz : hx) / 0.22 + (row & 1) * 0.5;
          const wx = along - Math.floor(along);
          pat *= 0.93 + ((row * 37 ^ Math.floor(along) * 59) & 7) * 0.02;
          if (wy < 0.14 || wx < 0.06) pat *= 0.62;
          break;
        }
        case MAT.poolTile: {
          const tx = (side === 0 ? hz : hx) * 4, ty = hy * 4;
          if (tx - Math.floor(tx) < 0.03 || ty - Math.floor(ty) < 0.03) pat *= 0.68;
          break;
        }
      }
      let base = ARCH_RGB[mat];
      if (mat === MAT.clinicWall) {
        base = hy < 1.18 ? [0.50, 0.56, 0.51] : hy <= 1.25 ? [0.66, 0.62, 0.45] : base;
      }
      let ambient = 0.29;
      if (wMoodAny) {
        const i = Math.floor(hx), j = Math.floor(hz);
        if (i >= 0 && j >= 0 && i < WW && j < WW) ambient *= wMood[j * WW + i];
      }
      const lit = mat === MAT.frost ? 1.17 : mat === MAT.redFrost ? 1.08 : mat === MAT.greenFrost ? 1.12
        : (ambient + 0.81 * sampleMap(wLight, hx, hz)) * (side === 0 ? 0.88 : 1) * (hy < 0 ? Math.max(0.6, 0.94 + 0.05 * hy) : 1);
      const fog = FOG_LUT[Math.min(FOG_N - 1, (dist * FOG_RES) | 0)];
      const tn = wHasTint ? tintAt(hx, hz) : null;
      const lR = tn ? tn[0] : LAMP_TINT[0], lG = tn ? tn[1] : LAMP_TINT[1], lB = tn ? tn[2] : LAMP_TINT[2];
      const fR = tn ? tn[3] : FOG[0], fG = tn ? tn[4] : FOG[1], fB = tn ? tn[5] : FOG[2];
      const r = fR + ((base[0] * pat + spec) * lit * lR - fR) * fog;
      const g = fG + ((base[1] * pat + spec) * lit * lG - fG) * fog;
      const b = fB + ((base[2] * pat + spec) * lit * lB - fB) * fog;
      const vig = T.vx[px] * T.vy[py];
      const n = (((px * 73 + py * 151) ^ (px * py)) & 7) * 0.004 - 0.014;
      const ri = Math.max(0, Math.min(1023, ((r * vig + n) * 256) | 0));
      const gi = Math.max(0, Math.min(1023, ((g * vig + n) * 256) | 0));
      const bi = Math.max(0, Math.min(1023, ((b * vig + n) * 256) | 0));
      T.px[p] = 0xff000000 | (TONE[bi] << 16) | (TONE[gi] << 8) | TONE[ri];
    }

    // [hit, t, face bottom, face top, side]. Shared scratch, never retained by callers.
    // hit: 0 fog, 1 floor, 2 ceiling, 3 wall, 4 the vertical soffit where the ceiling drops
    // (bottom = far ceiling, top = near ceiling), 5 the riser where the floor rises away from
    // the eye (bottom = near floor, top = far floor).
    const volumeHit = new Float64Array(11);  // also tangent, face type, material, and face UV
    function traceVolume(ex, ey, ez, dx, dy, dz, limit, out) {
      let mx = Math.floor(ex), mz = Math.floor(ez), enter = 0;
      let k = mz * WW + mx;
      let fl = wFl[k], ce = wCe[k];
      const stepX = dx > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
      const ax = Math.abs(dx), az = Math.abs(dz);
      const tx = ax > 1e-12 ? 1 / ax : Infinity, tz = az > 1e-12 ? 1 / az : Infinity;
      let nx = ax > 1e-12 ? (dx > 0 ? mx + 1 - ex : ex - mx) * tx : Infinity;
      let nz = az > 1e-12 ? (dz > 0 ? mz + 1 - ez : ez - mz) * tz : Infinity;
      let hit = 0, t = limit, side = 0, bottom = fl, top = ce;
      out[5] = 0; out[6] = 0; out[7] = 0; out[8] = 0;
      // SURFACE CONTRACT per cell interval [enter, leave]: the cell's floor plane, its ceiling
      // plane and its thin-wall segment are compared by distance and the nearest wins; the
      // boundary faces at `leave` come after all three; a solid cell entered at `leave` is a wall
      // whose visible span is the *near* cell's planes evaluated at the crossing point.
      for (let s = 0; s < 128; s++) {
        const leave = Math.min(nx, nz, limit), kk = mz * WW + mx;
        const fgx = wHasSlope ? wFlGx[kk] : 0, fgz = wHasSlope ? wFlGz[kk] : 0;
        const cgx = wHasSlope ? wCeGx[kk] : 0, cgz = wHasSlope ? wCeGz[kk] : 0;
        let fT = Infinity, cT = Infinity;
        if (fgx || fgz) fT = planeTime(fl, fgx, fgz, mx, mz, ex, ey, ez, dx, dy, dz);
        else if (dy < -1e-9) fT = (fl - ey) / dy;
        if (cgx || cgz) cT = planeTime(ce, cgx, cgz, mx, mz, ex, ey, ez, dx, dy, dz);
        else if (dy > 1e-9) cT = (ce - ey) / dy;
        if (!(fT >= enter && fT < leave && fT < limit)) fT = Infinity;
        if (!(cT >= enter && cT < leave && cT < limit)) cT = Infinity;
        let planeT = Infinity, planeKind = 0;
        if (fT < Infinity && fT <= cT) { planeT = fT; planeKind = 1; }
        else if (cT < Infinity) { planeT = cT; planeKind = 2; }
        let segT = Infinity, segKind = 0, segBot = 0, segTop2 = 0, segTx = 0, segTz = 0;
        const nSeg = wSegN[kk], nBounded = wBounded[kk];
        if (nSeg) {
          // An authored cell often contains only bounded faces. Do not walk that list once
          // for the full-height query and a second time for the bounded query.
          if (nSeg !== nBounded && segHit(mx, mz, ex, ez, dx, dz, enter, leave)) {
            const st = segOut[0], sy2 = ey + dy * st, hx = ex + dx * st, hz = ez + dz * st;
            const hf = planeH(fl, fgx, fgz, mx, mz, hx, hz), hc = planeH(ce, cgx, cgz, mx, mz, hx, hz);
            if (sy2 >= hf && sy2 <= hc) { segT = st; segKind = 1; segBot = hf; segTop2 = hc; segTx = segOut[1]; segTz = segOut[2]; }
          }
          if ((wHasLean || nBounded) && leanHit(mx, mz, ex, ey, ez, dx, dy, dz, enter, Math.min(leave, planeT)) && leanOut[0] < segT) {
            segT = leanOut[0];
            segKind = leanOut[2] - leanOut[1] > 1e-6 ? 2 : 3;   // 2 wall face, 3 horizontal cap
            segBot = leanOut[1]; segTop2 = leanOut[2]; segTx = leanOut[3]; segTz = leanOut[4];
          }
        }
        if (planeKind && planeT <= segT) { hit = planeKind; t = planeT; bottom = fl; top = ce; break; }
        if (segT !== Infinity) {
          hit = 3; t = segT; bottom = segBot; top = segTop2;
          side = Math.abs(segTz) > Math.abs(segTx) ? 0 : 1;
          out[5] = segTx; out[6] = segTz; out[7] = segKind;
          if (segKind >= 2 && nBounded) {
            out[8] = leanOut[5]; out[9] = leanOut[6]; out[10] = leanOut[7];
          }
          break;
        }
        if (leave >= limit) break;
        side = nx < nz ? 0 : 1;
        const bx = ex + dx * leave, bz = ez + dz * leave;
        const hNearF = planeH(fl, fgx, fgz, mx, mz, bx, bz), hNearC = planeH(ce, cgx, cgz, mx, mz, bx, bz);
        if (side === 0) { mx += stepX; nx += tx; } else { mz += stepZ; nz += tz; }
        if (mx < 0 || mz < 0 || mx >= WW || mz >= WW || wSolid[mz * WW + mx]) {
          hit = 3; t = leave; bottom = hNearF; top = hNearC; break;
        }
        k = mz * WW + mx;
        const nfl = wFl[k], nce = wCe[k];
        const ngx = wHasSlope ? wFlGx[k] : 0, ngz = wHasSlope ? wFlGz[k] : 0;
        const ncx = wHasSlope ? wCeGx[k] : 0, ncz = wHasSlope ? wCeGz[k] : 0;
        const hFarF = planeH(nfl, ngx, ngz, mx, mz, bx, bz), hFarC = planeH(nce, ncx, ncz, mx, mz, bx, bz);
        const yb = ey + dy * leave;
        if (hFarC < hNearC && yb >= hFarC && yb <= hNearC) { hit = 4; t = leave; bottom = hFarC; top = hNearC; break; }
        if (hFarF > hNearF && yb >= hNearF && yb <= hFarF) { hit = 5; t = leave; bottom = hNearF; top = hFarF; break; }
        fl = nfl; ce = nce; enter = leave;
      }
      out[0] = hit; out[1] = t; out[2] = bottom; out[3] = top; out[4] = side;
    }

    // One linear surface per cell: y = base + gx*(x - cellX) + gz*(z - cellZ). Both tracers solve
    // the same ray/plane equation here; with gx = gz = 0 it reduces exactly to the v18 closed form,
    // so zero gradients keep bit-identical output.
    function planeTime(b, gx, gz, cellX, cellZ, ex, ey, ez, dx, dy, dz) {
      const o = b - gx * cellX - gz * cellZ;
      const den = dy - gx * dx - gz * dz;
      return Math.abs(den) < 1e-12 ? Infinity : (o + gx * ex + gz * ez - ey) / den;
    }
    const planeH = (b, gx, gz, cx, cz, x, z) => b + gx * (x - cx) + gz * (z - cz);

    // Nearest thin-wall segment inside cell (mx, mz) along the ray, within [lo, hi].
    // Writes t, the unit tangent and the axis-ish side into the scratch; returns true on a hit.
    const segOut = new Float64Array(4);
    function segHit(mx, mz, ax, az, dx, dz, lo, hi) {
      const i = mz * WW + mx, n = wSegN[i];
      if (!n) return false;
      const ox = mx, oz = mz;
      let best = Infinity, bx = 0, bz = 0;
      for (let k = 0; k < n; k++) {
        const o = i * SEG_STRIDE + k * 4;
        // A face with height data (a leaning wall, a bounded parapet/sill, a horizontal cap) is
        // handled by leanHit with its own y bounds and v in [0,1]. Testing it here as a full-height
        // vertical chord would extrude it to the ceiling and hide everything above it.
        if (wSegLean[o] !== -1) continue;
        const x0 = ox + wSeg[o], z0 = oz + wSeg[o + 1], x1 = ox + wSeg[o + 2], z1 = oz + wSeg[o + 3];
        const ex = x1 - x0, ez = z1 - z0;
        const den = dx * ez - dz * ex;
        if (Math.abs(den) < 1e-9) continue;
        const t = ((x0 - ax) * ez - (z0 - az) * ex) / den;
        if (t <= lo || t >= hi || t >= best) continue;
        const u = ((x0 - ax) * dz - (z0 - az) * dx) / den;
        if (u < 0 || u > 1) continue;
        best = t; bx = ex; bz = ez;
      }
      if (best === Infinity) return false;
      const len = Math.hypot(bx, bz);
      segOut[0] = best; segOut[1] = bx / len; segOut[2] = bz / len;
      return true;
    }

    const boundedUV = new Float64Array(2);
    // Face B + u*D + v*V, D the horizontal chord and V the height/shear or cap offset.
    // Intersect the plane, then solve its two coordinates. The caller supplies its DDA interval.
    function boundedTime(x0, y0, z0, Dx, Dz, h, kx, kz, ex, ey, ez, dx, dy, dz, lo, hi, uv) {
      const Vy = h > 1e-6 ? h : 0, Vx = Vy ? kx * h : kx, Vz = Vy ? kz * h : kz;
      const Nx = -Dz * Vy, Ny = Dz * Vx - Dx * Vz, Nz = Dx * Vy;
      const den = dx * Nx + dy * Ny + dz * Nz;
      if (Math.abs(den) < 1e-9) return Infinity;
      const t = ((x0 - ex) * Nx + (y0 - ey) * Ny + (z0 - ez) * Nz) / den;
      if (!(t > 1e-9 && t >= lo && t <= hi)) return Infinity;
      const px = ex + dx * t - x0, py = ey + dy * t - y0, pz = ez + dz * t - z0;
      const dd = Dx * Dx + Dz * Dz, dv = Dx * Vx + Dz * Vz, vv = Vx * Vx + Vy * Vy + Vz * Vz;
      const det = dd * vv - dv * dv;
      if (det < 1e-9) return Infinity;
      const r1 = Dx * px + Dz * pz, r2 = Vx * px + Vy * py + Vz * pz;
      const u = (r1 * vv - r2 * dv) / det, v = (dd * r2 - dv * r1) / det;
      if (u < 0 || u > 1 || v < 0 || v > 1) return Infinity;
      if (uv) { uv[0] = u; uv[1] = v; }
      return t;
    }

    // Nearest leaning wall face inside cell (mx, mz) along the ray, within [lo, hi]. The face is
    // the parallelogram B + u*D + v*V: B=(x0, y0, z0), D = the base chord, V = (kx*h, h, kz*h).
    // Returns t in leanOut[0], the face's bottom/top in [1], [2] and the base chord's unit
    // tangent in [3], [4]. Vertical segments are handled by segHit and skipped here.
    const leanOut = new Float64Array(8);
    function leanHit(mx, mz, ex, ey, ez, dx, dy, dz, lo, hi) {
      const i = mz * WW + mx, n = wSegN[i];
      if (!n) return false;
      // The ray can only reach one short vertical interval while it is in this cell.
      // Most candidates here are on a different tier, or above the player's head.
      const ya = ey + dy * lo, yb = ey + dy * hi;
      const minY = Math.min(ya, yb) - 1e-9, maxY = Math.max(ya, yb) + 1e-9;
      let best = Infinity, bY0 = 0, bY1 = 0, bTx = 0, bTz = 0;
      let material = 0, bu = 0, bv = 0;
      for (let q = 0; q < n; q++) {
        const o = i * SEG_STRIDE + q * 4;
        const y0 = wSegLean[o];
        if (y0 === -1) continue;                                // full-height segment
        const y1 = wSegLean[o + 1];
        if (y0 > maxY || y1 < minY) continue;
        const kx = wSegLean[o + 2], kz = wSegLean[o + 3];
        const h = y1 - y0;
        const x0 = mx + wSeg[o], z0 = mz + wSeg[o + 1], x1 = mx + wSeg[o + 2], z1 = mz + wSeg[o + 3];
        const Dx = x1 - x0, Dz = z1 - z0;                       // D, horizontal
        const t = boundedTime(x0, y0, z0, Dx, Dz, h, kx, kz, ex, ey, ez, dx, dy, dz, lo, Math.min(hi, best), boundedUV);
        if (t >= best) continue;
        best = t; bY0 = y0; bY1 = y1; bTx = Dx; bTz = Dz;
        if (wBounded[i]) { material = wSegMat[o >> 2]; bu = boundedUV[0]; bv = boundedUV[1]; }
      }
      if (best === Infinity) return false;
      const len = Math.hypot(bTx, bTz) || 1;
      leanOut[0] = best; leanOut[1] = bY0; leanOut[2] = bY1; leanOut[3] = bTx / len; leanOut[4] = bTz / len;
      leanOut[5] = material; leanOut[6] = bu; leanOut[7] = bv;
      return true;
    }

    function renderVolumePixel(T, p, px, py, ex, ey, ez, dx, dy, dz, len, lim, invF) {
      traceVolume(ex, ey, ez, dx, dy, dz, lim, volumeHit);
      const hit = volumeHit[0], t = volumeHit[1], side = volumeHit[4], bottom = volumeHit[2], top = volumeHit[3];
      if (wHasProps) {
        const pid = propRayWindow(ex, ey, ez, dx, dy, dz, Math.min(t, lim));
        if (pid >= 0 && propHitT < t - 1e-4) {
          shadeProp(T, p, px, py, pid, propHitT, len, dy, ex, ey, ez, dx, dz, invF);
          return;
        }
      }
      if (hit >= 3) {
        const hx = ex + dx * t, hz = ez + dz * t, kind = volumeHit[7], material = volumeHit[8];
        if (material) {
          shadeArchitecture(T, p, px, py, material, hx, ey + dy * t, hz, t * len, invF, side, volumeHit[9], volumeHit[10]);
          return;
        }
        wallAt(hx, hz, side, dx > 0 ? 1 : -1, dz > 0 ? 1 : -1, tmpW, 0);
        const u = kind ? ((((hx * volumeHit[5] + hz * volumeHit[6]) * 128) | 0) & 63) : tmpW.colU[0];
        if (kind === 3) shade(T.px, p, px, py, T.vy[py], T.vx[px], 6, t, len, dy, ex, ey, ez, dx, dz, invF, tmpW.colLit[0], tmpW.colSn[0], u, side, 0, CEIL);
        else if (hit >= 4 || kind === 2 || bottom !== 0 || top !== CEIL) shadeFace(T.px, p, px, py, T.vy[py], T.vx[px], hit, t, len, dy, ex, ey, ez, dx, dz, invF, tmpW.colLit[0], tmpW.colSn[0], u, side, bottom, top);
        else shade(T.px, p, px, py, T.vy[py], T.vx[px], 3, t, len, dy, ex, ey, ez, dx, dz, invF, tmpW.colLit[0], tmpW.colSn[0], u, side, 0, CEIL);
      } else shade(T.px, p, px, py, T.vy[py], T.vx[px], hit, t, len, dy, ex, ey, ez, dx, dz, invF, 0, 0, 0, 0, 0, CEIL);
    }

    function renderVolumePixels(T, eye, M, y0, y1, kf, lens = 0) {
      const W = T.w, f = W * kf, cx = W / 2, cy = T.h / 2 + lens * T.h, invF = 1 / f;
      const ex = eye[0] - windowState.wox, ey = eye[1], ez = eye[2] - windowState.woz;
      let p = y0 * W;
      for (let py = y0; py < y1; py++) {
        const sy = cy - (py + 0.5), bx = sy * M[3] + f * M[6], by = sy * M[4] + f * M[7], bz = sy * M[5] + f * M[8];
        for (let px = 0; px < W; px++, p++) {
          const sx = px + 0.5 - cx, dx = bx + sx * M[0], dy = by + sx * M[1], dz = bz + sx * M[2];
          const len = Math.sqrt(dx * dx + dz * dz + dy * dy);
          renderVolumePixel(T, p, px, py, ex, ey, ez, dx, dy, dz, len, MAX_DIST / len, invF);
        }
      }
    }

    // Level-camera column path for a window with floors, ceilings and/or thin walls: one DDA
    // per column records a combined event list (ceiling and floor height at each crossing),
    // and each pixel walks its spans, testing that span's floor/ceiling planes and drawing the
    // soffit or riser at a boundary. A column with no event and a flat start runs the v18
    // closed form unchanged.
    function renderSpanColumns(T, eye, M, y0, y1, kf, lens = 0) {
      const W = T.w, H = T.h, out = T.px, vx = T.vx, vy = T.vy;
      const f = W * kf, cx = W / 2, cy = H / 2 + lens * H, invF = 1 / f;
      const ex = eye[0] - windowState.wox, ey = eye[1], ez = eye[2] - windowState.woz, K = T.colKey;
      if (K[0] !== ex || K[1] !== ey || K[2] !== ez || K[3] !== M[0] || K[4] !== M[2] || K[5] !== M[6] || K[6] !== M[8] || K[7] !== f || K[8] !== windowState.wVersion) {
        K[0] = ex; K[1] = ey; K[2] = ez; K[3] = M[0]; K[4] = M[2]; K[5] = M[6]; K[6] = M[8]; K[7] = f; K[8] = windowState.wVersion;
        for (let px = 0; px < W; px++) {
          const sx = px + 0.5 - cx, dx = f * M[6] + sx * M[0], dz = f * M[8] + sx * M[2];
          const h2c = dx * dx + dz * dz, limit = MAX_DIST / Math.sqrt(h2c);
          T.colDx[px] = dx; T.colDz[px] = dz; T.colH2[px] = h2c;
          let mx = Math.floor(ex), mz = Math.floor(ez), ce = wCe[mz * WW + mx], fl = wFl[mz * WW + mx], count = 0, t = Infinity, side = 0, top = CEIL, bot = 0, seg = 0;
          let pmx = mx, pmz = mz;
          let pfgx = 0, pfgz = 0, pcgx = 0, pcgz = 0;
          if (wHasSlope) {
            const k0 = mz * WW + mx;
            pfgx = wFlGx[k0]; pfgz = wFlGz[k0]; pcgx = wCeGx[k0]; pcgz = wCeGz[k0];
            T.colMx[px] = mx; T.colMz[px] = mz;
            T.colFlGx[px] = pfgx; T.colFlGz[px] = pfgz; T.colCeGx[px] = pcgx; T.colCeGz[px] = pcgz;
          }
          T.ceStart[px] = ce; T.colFlStart[px] = fl;
          T.propN[px] = 0;
          propStampSeq = propStampSeq >= 0xfffffffe ? 1 : propStampSeq + 1;
          if (wHasProps) addPropCell(T, px, mz * WW + mx, ex, ez, dx, dz, limit);
          const stepX = dx > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1, ax = Math.abs(dx), az = Math.abs(dz);
          const tx = ax > 1e-12 ? 1 / ax : Infinity, tz = az > 1e-12 ? 1 / az : Infinity;
          let nx = ax > 1e-12 ? (dx > 0 ? mx + 1 - ex : ex - mx) * tx : Infinity;
          let nz = az > 1e-12 ? (dz > 0 ? mz + 1 - ez : ez - mz) * tz : Infinity;
          // A wall or a thickness cap inside the camera's own cell is nearer than the first
          // boundary, and the DDA below only tests cells it enters. Test the start cell once
          // with the same interval and span contract as the loop (the per-pixel path always
          // tests its current cell; without this a camera 0.5 m from a wall end saw past it).
          if (wBounded[mz * WW + mx]) count = 255;
          else if (wHasSeg && wSegN[mz * WW + mx] && segHit(mx, mz, ex, ez, dx, dz, 0, Math.min(nx, nz, limit))) {
            t = segOut[0];
            const hx = ex + dx * t, hz = ez + dz * t;
            bot = planeH(fl, pfgx, pfgz, pmx, pmz, hx, hz);
            top = planeH(ce, pcgx, pcgz, pmx, pmz, hx, hz);
            side = Math.abs(segOut[2]) > Math.abs(segOut[1]) ? 0 : 1;
            seg = 1;
          }
          if (count !== 255 && t === Infinity) for (let s = 0; s < 80; s++) {
            const edge = Math.min(nx, nz);
            if (edge >= limit) break;
            side = nx < nz ? 0 : 1;
            if (side === 0) { mx += stepX; nx += tx; } else { mz += stepZ; nz += tz; }
            if (mx < 0 || mz < 0 || mx >= WW || mz >= WW || wSolid[mz * WW + mx]) {
              t = edge;
              if (wHasSlope) {
                const bx = ex + dx * edge, bz = ez + dz * edge;
                bot = planeH(fl, pfgx, pfgz, pmx, pmz, bx, bz);
                top = planeH(ce, pcgx, pcgz, pmx, pmz, bx, bz);
              } else { top = ce; bot = fl; }
              break;
            }
            const nk = mz * WW + mx;
            if (wHasProps) addPropCell(T, px, nk, ex, ez, dx, dz, limit);
            // Only columns that can reach a bounded face need the volume tracer. A window
            // merely containing the landmark doesn't change ordinary column walks.
            if (wBounded[nk]) { count = 255; break; }
            // The cell is entered at `edge`, so its ceiling/floor change belongs *at* this
            // boundary: record it before any segment inside the cell, otherwise the span walk
            // thinks the wall stands under the previous cell's ceiling.
            const next = wCe[nk], nfl = wFl[nk];
            const nfgx = wFlGx[nk], nfgz = wFlGz[nk], ncgx = wCeGx[nk], ncgz = wCeGz[nk];
            // A span's plane is its cell's plane. Two cells that carry the same plane (the
            // 2 m vault bay) meet at the boundary with the same height and slope: no event, no
            // seam, and the span walk stays one span across the bay. A ramp joining a flat
            // floor, or a new bay with an offset, is still a span boundary.
            let samePlane = false;
            if (wHasSlope) {
              samePlane = ncgx === pcgx && ncgz === pcgz && nfgx === pfgx && nfgz === pfgz &&
                ce - pcgx * pmx - pcgz * pmz === next - ncgx * mx - ncgz * mz &&
                fl - pfgx * pmx - pfgz * pmz === nfl - nfgx * mx - nfgz * mz;
            } else {
              samePlane = next === ce && nfl === fl;
            }
            if (!samePlane) {
              if (count === CEIL_EVENTS) { count = 255; colFallbacks++; break; } // exact per-pixel fallback, never drop a face
              const k = px * CEIL_EVENTS + count++;
              T.ceT[k] = edge; T.ceBefore[k] = ce; T.ceAfter[k] = next;
              T.ceFlAfter[k] = nfl;
              wallAt(ex + dx * edge, ez + dz * edge, side, stepX, stepZ, tmpW, 0);
              T.ceLit[k] = tmpW.colLit[0]; T.ceSn[k] = tmpW.colSn[0]; T.ceU[k] = tmpW.colU[0]; T.ceSide[k] = side;
              if (wHasSlope) {
                const bx = ex + dx * edge, bz = ez + dz * edge;
                T.ceMx[k] = mx; T.ceMz[k] = mz;
                T.ceFlGx[k] = nfgx; T.ceFlGz[k] = nfgz; T.ceCeGx[k] = ncgx; T.ceCeGz[k] = ncgz;
                T.ceNearF[k] = planeH(fl, pfgx, pfgz, pmx, pmz, bx, bz);
                T.ceFarF[k] = planeH(nfl, nfgx, nfgz, mx, mz, bx, bz);
                T.ceNearC[k] = planeH(ce, pcgx, pcgz, pmx, pmz, bx, bz);
                T.ceFarC[k] = planeH(next, ncgx, ncgz, mx, mz, bx, bz);
              }
              ce = next; fl = nfl;
            } else {
              ce = next; fl = nfl;
            }
            pmx = mx; pmz = mz;
            pfgx = wFlGx[nk]; pfgz = wFlGz[nk]; pcgx = wCeGx[nk]; pcgz = wCeGz[nk];
            // A thin wall inside this open cell: the column ray is the same 2D line for every
            // pixel, so this hit is column-coherent and exact. Its span is its own cell's.
            if (wHasSeg && wSegN[nk] && segHit(mx, mz, ex, ez, dx, dz, edge, Math.min(nx, nz, limit))) {
              t = segOut[0]; top = next; bot = nfl; seg = 1;
              if (wHasSlope) {
                const hx = ex + dx * t, hz = ez + dz * t, k3 = nk;
                bot = planeH(nfl, wFlGx[k3], wFlGz[k3], mx, mz, hx, hz);
                top = planeH(next, wCeGx[k3], wCeGz[k3], mx, mz, hx, hz);
              }
              side = Math.abs(segOut[2]) > Math.abs(segOut[1]) ? 0 : 1;
              break;
            }
            pmx = mx; pmz = mz;
            pfgx = wFlGx[nk]; pfgz = wFlGz[nk]; pcgx = wCeGx[nk]; pcgz = wCeGz[nk];
          }
          T.ceCount[px] = count; T.ceEnd[px] = ce; T.colT[px] = t; T.colTop[px] = top; T.colBot[px] = bot;
          T.colThin[px] = seg;
          if (t !== Infinity) {
            wallAt(ex + dx * t, ez + dz * t, side, stepX, stepZ, T, px);
            if (seg) T.colU[px] = ((((ex + dx * t) * segOut[1] + (ez + dz * t) * segOut[2]) * 128) | 0) & 63;
          }
        }
      }
      const colT = T.colT, colDx = T.colDx, colDz = T.colDz, colH2 = T.colH2;
      const colLit = T.colLit, colSn = T.colSn, colU = T.colU, colSide = T.colSide;
      let p = y0 * W;
      for (let py = y0; py < y1; py++) {
        const sy = cy - (py + 0.5), sy2 = sy * sy, rowV = vy[py];
        const tFloor = sy < 0 ? -ey / sy : Infinity, tCeil = sy > 0 ? (CEIL - ey) / sy : Infinity;
        for (let px = 0; px < W; px++, p++) {
          const len = Math.sqrt(colH2[px] + sy2), tw = colT[px], lim = MAX_DIST / len;
          const thin = T.colThin[px] !== 0;
          const count = T.ceCount[px], wtop = T.colTop[px], wbot = T.colBot[px];
          if (count === 255 || T.propN[px] === 255) {
            renderVolumePixel(T, p, px, py, ex, ey, ez, colDx[px], sy, colDz[px], len, lim, invF);
            continue;
          }
          if (!wHasSlope && count === 0 && T.ceStart[px] === CEIL && T.colFlStart[px] === 0) {
            // A solid wall wins unless the floor or ceiling plane is strictly nearer, by the same
            // distance comparison traceVolume makes; a height test (ey + sy * tw against the
            // ceiling) rounds differently where the ray meets the wall's top edge.
            const hy = ey + sy * tw;
            const wallFirst = tw < lim && (thin ? tw < tFloor && tw < tCeil && hy >= 0 && hy <= wtop
              : !(tFloor < tw) && !(tCeil < tw));
            if (wHasProps && T.propN[px]) {
              let archT = lim;
              if (wallFirst) archT = tw;
              else if (tFloor < lim) archT = tFloor;
              else if (tCeil < lim) archT = tCeil;
              if (propPixelHit(T, px, ey, sy, archT, ex, ez, colDx[px], colDz[px]) && propHitT < archT - 1e-4) {
                shadeProp(T, p, px, py, propHitId, propHitT, len, sy, ex, ey, ez, colDx[px], colDz[px], invF);
                continue;
              }
            }
            if (wallFirst) {
              if (wtop !== CEIL || wbot !== 0) shadeFace(out, p, px, py, rowV, vx[px], 3, tw, len, sy, ex, ey, ez, colDx[px], colDz[px], invF, colLit[px], colSn[px], colU[px], colSide[px], wbot, wtop);
              else shade(out, p, px, py, rowV, vx[px], 3, tw, len, sy, ex, ey, ez, colDx[px], colDz[px], invF, colLit[px], colSn[px], colU[px], colSide[px], 0, CEIL);
              continue;
            }
            if (tFloor < lim) shade(out, p, px, py, rowV, vx[px], 1, tFloor, len, sy, ex, ey, ez, colDx[px], colDz[px], invF, 0, 0, 0, 0, 0, CEIL);
            else if (tCeil < lim) shade(out, p, px, py, rowV, vx[px], 2, tCeil, len, sy, ex, ey, ez, colDx[px], colDz[px], invF, 0, 0, 0, 0, 0, CEIL);
            else shade(out, p, px, py, rowV, vx[px], 0, lim, len, sy, ex, ey, ez, 0, 0, invF, 0, 0, 0, 0, 0, CEIL);
            continue;
          }
          let hit = 0, t = lim, bottom = 0, top = wtop, side = colSide[px], lit = colLit[px], sn = colSn[px], u = colU[px];
          {
            // Walk the combined floor/ceiling events: each span has its own floor and ceiling
            // plane; a boundary face is a soffit (ceiling drops away) or a riser (floor rises
            // away). This is the same volume logic as traceVolume, kept column-coherent.
            let ce = T.ceStart[px], fl = T.colFlStart[px], enter = 0;
            if (wHasSlope) {
              // Sloped-plane spans: the plane of the span's own cell, one hit per column, then a
              // soffit/riser at the crossing using the two cells' heights at the boundary.
              let flgx = T.colFlGx[px], flgz = T.colFlGz[px], cegx = T.colCeGx[px], cegz = T.colCeGz[px], pmx = T.colMx[px], pmz = T.colMz[px];
              for (let j = 0; j <= count; j++) {
                const k = px * CEIL_EVENTS + j, evEnd = j === count ? Infinity : T.ceT[k];
                const wallHere = tw < evEnd, spanEnd = wallHere ? tw : evEnd;
                const dx = colDx[px], dz = colDz[px];
                const fT = flgx || flgz ? planeTime(fl, flgx, flgz, pmx, pmz, ex, ey, ez, dx, sy, dz) :
                  sy < 0 ? (fl - ey) / sy : Infinity;
                const cT = cegx || cegz ? planeTime(ce, cegx, cegz, pmx, pmz, ex, ey, ez, dx, sy, dz) :
                  sy > 0 ? (ce - ey) / sy : Infinity;
                const end = Math.min(spanEnd, lim);
                const floor = fT >= enter && fT < lim && (fT < end || thin && wallHere && fT === tw);
                const ceiling = cT >= enter && cT < lim && (cT < end || thin && wallHere && cT === tw);
                if (floor && (!ceiling || fT <= cT)) { hit = 1; t = fT; break; }
                if (ceiling) { hit = 2; t = cT; break; }
                if (wallHere) { hit = 3; t = tw; top = wtop; bottom = wbot; break; }
                const leave = evEnd;
                if (leave >= lim) break;
                const nce = T.ceAfter[k], nfl = T.ceFlAfter[k], y = ey + sy * leave;
                const nf = T.ceNearF[k], ff = T.ceFarF[k], nc = T.ceNearC[k], fc = T.ceFarC[k];
                if (fc < nc && y >= fc && y <= nc) {
                  hit = 4; t = leave; bottom = fc; top = nc; side = T.ceSide[k]; lit = T.ceLit[k]; sn = T.ceSn[k]; u = T.ceU[k]; break;
                }
                if (ff > nf && y >= nf && y <= ff) {
                  hit = 5; t = leave; bottom = nf; top = ff; side = T.ceSide[k]; lit = T.ceLit[k]; sn = T.ceSn[k]; u = T.ceU[k]; break;
                }
                ce = nce; fl = nfl; enter = leave;
                flgx = T.ceFlGx[k]; flgz = T.ceFlGz[k]; cegx = T.ceCeGx[k]; cegz = T.ceCeGz[k];
                pmx = T.ceMx[k]; pmz = T.ceMz[k];
              }
            } else
            for (let j = 0; j <= count; j++) {
              const k = px * CEIL_EVENTS + j, evEnd = j === count ? Infinity : T.ceT[k];
              // A wall (solid or thin) inside this span is nearer than the span's end: order the
              // span's plane against it, then the wall, then the boundary faces.
              const wallHere = tw < evEnd;
              const spanEnd = wallHere ? tw : evEnd;
              if (sy < 0) {
                const plane = (fl - ey) / sy;
                if (plane >= enter && plane < lim && (plane < spanEnd || thin && wallHere && plane === tw)) { hit = 1; t = plane; break; }
              } else if (sy > 0) {
                const plane = (ce - ey) / sy;
                if (plane >= enter && plane < lim && (plane < spanEnd || thin && wallHere && plane === tw)) { hit = 2; t = plane; break; }
              }
              if (wallHere) {
                hit = 3; t = tw; top = wtop; bottom = wbot;
                break;
              }
              const leave = evEnd;
              if (leave >= lim) break;
              const nce = T.ceAfter[k], nfl = T.ceFlAfter[k], y = ey + sy * leave;
              if (nce < ce && y >= nce && y <= ce) {
                hit = 4; t = leave; bottom = nce; top = ce; side = T.ceSide[k]; lit = T.ceLit[k]; sn = T.ceSn[k]; u = T.ceU[k]; break;
              }
              if (nfl > fl && y >= fl && y <= nfl) {
                hit = 5; t = leave; bottom = fl; top = nfl; side = T.ceSide[k]; lit = T.ceLit[k]; sn = T.ceSn[k]; u = T.ceU[k]; break;
              }
              ce = nce; fl = nfl; enter = leave;
            }
          }
          // This column stopped at the first thin face, but a ray outside its
          // height span can pass it. Continue just that ray with the volume walk.
          if (hit === 3) {
            const y = ey + sy * t;
            if (t >= lim || y < bottom || y > top) {
              renderVolumePixel(T, p, px, py, ex, ey, ez, colDx[px], sy, colDz[px], len, lim, invF);
              continue;
            }
          }
          if (wHasProps && T.propN[px] && propPixelHit(T, px, ey, sy, Math.min(t, lim), ex, ez, colDx[px], colDz[px]) && propHitT < t - 1e-4) {
            shadeProp(T, p, px, py, propHitId, propHitT, len, sy, ex, ey, ez, colDx[px], colDz[px], invF);
            continue;
          }
          if (hit >= 4 || (hit === 3 && (top !== CEIL || wbot !== 0))) shadeFace(out, p, px, py, rowV, vx[px], hit, t, len, sy, ex, ey, ez, colDx[px], colDz[px], invF, lit, sn, u, side, bottom, top);
          else shade(out, p, px, py, rowV, vx[px], hit, t, len, sy, ex, ey, ez, colDx[px], colDz[px], invF, lit, sn, u, side, 0, CEIL);
        }
      }
    }

      // One ray through the same volume trace the per-pixel renderer uses. Tools compare this
      // exit with an independent ray-march; the camera-transformed renderers only add shading.
    const probeRay = (ex, ey, ez, dx, dy, dz) => {
      const len = Math.hypot(dx, dy, dz);
      traceVolume(ex - windowState.wox, ey, ez - windowState.woz, dx, dy, dz, MAX_DIST / len, volumeHit);
      return { hit: volumeHit[0], t: volumeHit[1] * len, side: volumeHit[4], bottom: volumeHit[2], top: volumeHit[3],
        material: MAT_NAMES[volumeHit[8] - 1] || null };
    };
    const getColFallbacks = () => colFallbacks;
      // Test-only: one digest of the whole flat window (cells, segments, light) plus origin.
    const windowDigest = () => {
      let h = 2166136261;
      const mix = (v) => { h ^= v & 255; h = Math.imul(h, 16777619) >>> 0; };
      mix(windowState.wcx); mix(windowState.wcz);
      mix(wHasCe ? 1 : 0); mix(wHasFl ? 1 : 0); mix(wHasLean ? 1 : 0);
      mix(wHasSeg ? 1 : 0); mix(wHasSlope ? 1 : 0); mix(wMoodAny ? 1 : 0);
      mix(wHasTint ? 1 : 0); mix(wHasUv ? 1 : 0);
      for (const a of [wSolid, wLamp, wVar, wTint, wUv, wCe, wFl, wFlGx, wFlGz, wCeGx, wCeGz, wSegN, wMood, wLight, wFloor]) {
        const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
        for (let i = 0; i < u.length; i += 8) mix(u[i]);
      }
      // Segment slots are only meaningful where segN says so (copyChunk skips a chunk's
      // zeroed slot array); hash those entries exactly.
      for (let i = 0; i < WW * WW; i++) {
        for (let q = 0; q < wSegN[i]; q++) {
          const o = i * SEG_STRIDE + q * 4;
          mix(wSeg[o] * 64); mix(wSeg[o + 1] * 64); mix(wSeg[o + 2] * 64); mix(wSeg[o + 3] * 64);
          mix(wSegLean[o] === -1 ? 0 : 1);
          if (wBounded[i]) {
            mix(wSegMat[o >> 2]);
            for (let j = 0; j < 4; j++) {
              const v = Math.round(wSegLean[o + j] * 10000);
              mix(v); mix(v >> 8); mix(v >> 16);
            }
          }
        }
      }
      return h >>> 0;
    };
    const windowParts = () => {
      const sum = (a) => { let s = 0; const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); for (let i = 0; i < u.length; i += 4) s = (s + u[i] * 131) >>> 0; return s; };
      const { wcx, wcz } = windowState;
      const out = { wcx, wcz };
      const grids = { wSolid, wLamp, wVar, wTint, wUv, wCe, wFl, wFlGx, wFlGz, wCeGx, wCeGz, wSegN, wMood, wLight, wFloor };
      for (const k of Object.keys(grids)) out[k] = sum(grids[k]);
      out.flags = [wHasCe, wHasFl, wHasLean, wHasSeg, wHasSlope, wMoodAny, wHasTint, wHasUv].map((v) => (v ? 1 : 0)).join('');
      return out;
    };

    Object.assign(S, { windowFlags, rebuildWindowProps, hasWindowProps, hasWindowSegs, hasWindowLean,
      hasWindowTint, propRayT, DEG, R, setRotation, makeTarget, render, renderPixels, probeRay,
      getColFallbacks, windowDigest, windowParts, segOut, segHit, leanHit, boundedTime });
  }
  (root.Level0Parts || (root.Level0Parts = {}))['10-raycaster'] = install;
})(window);
