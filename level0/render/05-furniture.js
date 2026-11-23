'use strict';

// Owns the box store and movement/visibility queries. The raycaster owns pixel
// tests, shading and hit scratch.
(function (root) {
  function install(S) {
    const { CS, WW, hash, seed, chunk, windowState } = S;
    let propRayT, hasWindowProps;

    // Furniture is its own primitive, not a wall slot: each box is a yawed, vertically sheared
    // prism with a material. A window carries at most PROP_BOX_MAX boxes; its cell map lists up
    // to 24 ids per cell so the column DDA can collect candidates without scanning the window.
    const PROP_CELL_SLOTS = 64;
    const PROP_BOX_MAX = 2048;
    const PROP_CAND = 32;

    // Window prop store: one record per box, plus a per-cell id list rebuilt on every focus
    // (props are a handful per chunk, so rebuilding is cheaper than shifting three arrays).
    const wPropN = new Uint8Array(WW * WW);
    const wPropIds = new Uint16Array(WW * WW * PROP_CELL_SLOTS);
    const pOx = new Float64Array(PROP_BOX_MAX), pOz = new Float64Array(PROP_BOX_MAX);
    const pCos = new Float64Array(PROP_BOX_MAX), pSin = new Float64Array(PROP_BOX_MAX);
    const pLx = new Float64Array(PROP_BOX_MAX), pLz = new Float64Array(PROP_BOX_MAX);
    const pHx = new Float64Array(PROP_BOX_MAX), pHz = new Float64Array(PROP_BOX_MAX);
    const pY0 = new Float64Array(PROP_BOX_MAX), pY1 = new Float64Array(PROP_BOX_MAX);
    const pKx = new Float64Array(PROP_BOX_MAX), pKz = new Float64Array(PROP_BOX_MAX);
    const pMat = new Uint8Array(PROP_BOX_MAX), pSeed = new Uint32Array(PROP_BOX_MAX);
    const pStamp = new Uint32Array(PROP_BOX_MAX);
    let wPropCount = 0, propCellOverflow = 0;

    /* ---------- Furniture: window store, ray tests and shading ---------- */
    // Rebuild the 25-chunk window's prop list in window-local metres. Called on focus, refresh
    // and a single-chunk recopy; a handful of boxes makes this a few microseconds, while a
    // shift-aware copy would need three arrays and a dedupe per cell.
    function rebuildProps() {
      wPropN.fill(0);
      wPropCount = 0;
      propCellOverflow = 0;
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          const ch = chunk(windowState.wcx + dx, windowState.wcz + dz);
          const props = ch.props;
          if (!props || !props.length) continue;
          const s = seed();
          const bx0 = ch.cx * CS;
          for (let pi = 0; pi < props.length; pi++) {
            const pr = props[pi];
            const ox = bx0 + pr.x - windowState.wox, oz = ch.cz * CS + pr.z - windowState.woz;
            const ca = Math.cos(pr.yaw), sa = Math.sin(pr.yaw);
            for (let bi = 0; bi < pr.boxes.length; bi++) {
              if (wPropCount >= PROP_BOX_MAX) break;
              const b = pr.boxes[bi], id = wPropCount++;
              pOx[id] = ox; pOz[id] = oz; pCos[id] = ca; pSin[id] = sa;
              pLx[id] = b.lx; pLz[id] = b.lz; pHx[id] = b.hx; pHz[id] = b.hz;
              pY0[id] = b.y0; pY1[id] = b.y1; pKx[id] = b.kx || 0; pKz[id] = b.kz || 0;
              pMat[id] = b.mat | 0;
              pSeed[id] = (hash(ch.cx * 31 + pi, ch.cz * 17 + bi, pr.boxes.length, s) >>> 0) & 1023;
              // A conservative AABB of the sheared, yawed prism; it is only used to list cells.
              let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
              for (const yy of [b.y0, b.y1]) {
                const qx0 = b.lx - b.kx * yy, qz0 = b.lz - b.kz * yy;
                for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
                  const qx = qx0 + sx * b.hx, qz = qz0 + sz * b.hz;
                  const wx = ox + ca * qx - sa * qz, wz = oz + sa * qx + ca * qz;
                  if (wx < x0) x0 = wx; if (wx > x1) x1 = wx;
                  if (wz < z0) z0 = wz; if (wz > z1) z1 = wz;
                }
              }
              const ix0 = Math.max(0, Math.floor(x0 - 1e-5)), ix1 = Math.min(WW - 1, Math.floor(x1 + 1e-5));
              const iz0 = Math.max(0, Math.floor(z0 - 1e-5)), iz1 = Math.min(WW - 1, Math.floor(z1 + 1e-5));
              for (let zz = iz0; zz <= iz1; zz++) {
                for (let xx = ix0; xx <= ix1; xx++) {
                  const ci = zz * WW + xx, n = wPropN[ci];
                  if (n >= PROP_CELL_SLOTS) { propCellOverflow++; continue; }
                  wPropIds[ci * PROP_CELL_SLOTS + n] = id;
                  wPropN[ci] = n + 1;
                }
              }
            }
          }
        }
      }
      return wPropCount > 0;
    }

    // Conservative prop occlusion for the DOM drawing visibility tests.
    function propBlocksRay(ax, ay, az, bx, by, bz) {
      if (!hasWindowProps()) return false;
      const dx = bx - ax, dy = by - ay, dz = bz - az;
      for (let i = 0; i < wPropCount; i++) {
        if (propRayT(i, ax, ay, az, dx, dy, dz, 0, 1) !== Infinity) return true;
      }
      return false;
    }

    // Push a body circle (window-local x/z) out of every prop whose visible volume overlaps
    // the body's height span. Only above-floor, below-head boxes count, so a chair buried in
    // the floor is not an invisible pillar and a table above head height is walkable.
    function propPushLocal(wx, wz, r, base) {
      if (!hasWindowProps()) return [wx, wz, 0];
      let moved = false, overlap = 0;
      for (let pass = 0; pass < 2; pass++) {
        moved = false;
        for (let i = 0; i < wPropCount; i++) {
          if (pY1[i] <= base + 0.12 || pY0[i] >= base + 1.72) continue;
          const ca = pCos[i], sa = pSin[i];
          const rx = wx - pOx[i], rz = wz - pOz[i];
          let qx = ca * rx + sa * rz, qz = -sa * rx + ca * rz;
          const yMid = Math.max(pY0[i], Math.min(pY1[i], base + 0.9));
          qx += pKx[i] * yMid; qz += pKz[i] * yMid;
          let dx = qx - pLx[i], dz = qz - pLz[i];
          const cx = Math.max(-pHx[i], Math.min(pHx[i], dx));
          const cz = Math.max(-pHz[i], Math.min(pHz[i], dz));
          let ox = dx - cx, oz = dz - cz, d2 = ox * ox + oz * oz;
          if (d2 >= r * r) continue;
          let pushX, pushZ, push;
          if (d2 > 1e-12) {
            const d = Math.sqrt(d2); push = r - d; pushX = ox / d; pushZ = oz / d;
          } else {
            const ex = pHx[i] - Math.abs(dx), ez = pHz[i] - Math.abs(dz);
            if (ex < ez) { push = ex + r; pushX = dx < 0 ? -1 : 1; pushZ = 0; }
            else { push = ez + r; pushX = 0; pushZ = dz < 0 ? -1 : 1; }
          }
          const wdx = ca * pushX - sa * pushZ, wdz = sa * pushX + ca * pushZ;
          wx += wdx * push; wz += wdz * push;
          moved = true;
        }
      }
      for (let i = 0; i < wPropCount && !overlap; i++) {
        if (pY1[i] <= base + 0.12 || pY0[i] >= base + 1.72) continue;
        const ca = pCos[i], sa = pSin[i];
        const rx = wx - pOx[i], rz = wz - pOz[i];
        let qx = ca * rx + sa * rz, qz = -sa * rx + ca * rz;
        const yMid = Math.max(pY0[i], Math.min(pY1[i], base + 0.9));
        qx += pKx[i] * yMid; qz += pKz[i] * yMid;
        const dx = Math.max(Math.abs(qx - pLx[i]) - pHx[i], 0);
        const dz = Math.max(Math.abs(qz - pLz[i]) - pHz[i], 0);
        if (dx * dx + dz * dz < (r - 0.02) * (r - 0.02)) overlap = 1;
      }
      return [wx, wz, overlap];
    }

      // Test-only furniture views: how many boxes this window carries, their material
      // histogram, and the baked floor light at a world point (for "never unlit" checks).
    const windowProps = () => {
      const mats = [0, 0, 0, 0, 0, 0, 0, 0];
      for (let i = 0; i < wPropCount; i++) mats[pMat[i]]++;
      return { count: wPropCount, overflow: propCellOverflow, has: hasWindowProps(), mats };
    };

    Object.assign(S, { PROP_CELL_SLOTS, PROP_CAND, wPropN, wPropIds, pOx, pOz, pCos, pSin, pLx, pLz, pHx,
      pHz, pY0, pY1, pKx, pKz, pMat, pSeed, pStamp, rebuildProps, propBlocksRay, propPushLocal,
      windowProps });
    return function link() { ({ propRayT, hasWindowProps } = S); };
  }
  (root.Level0Parts || (root.Level0Parts = {}))['05-furniture'] = install;
})(window);
