'use strict';

// World-space geometry and visibility queries over the window and cache, with raycaster intersection tests.
(function (root) {
  function install(S) {
    const { CEIL, CS, SEG_STRIDE, depthOf, chunk, WW, wSolid, wLamp, wVar, wTint, wCe,
      wFl, wFlGx, wFlGz, wCeGx, wCeGz, wSegN, wSeg, wSegLean, wBounded, wProp, wMood, windowState,
      hasWindowTint, hasWindowSegs, hasWindowLean,
      DIM_LAMP, segOut, segHit, leanHit } = S;
    const { STAIR, STAIR_RISE } = S.Arch.level0;
    const tread = (P) => STAIR_RISE * Math.floor(P / STAIR_RISE + 1e-6);

    function isSolid(x, z) {
      const lx = x - windowState.wox, lz = z - windowState.woz;
      if (lx >= 0 && lz >= 0 && lx < WW && lz < WW) return wSolid[lz * WW + lx] === 1;
      const cx = Math.floor(x / CS), cz = Math.floor(z / CS);
      return chunk(cx, cz).solid[(z - cz * CS) * CS + (x - cx * CS)] === 1;
    }

    // Height of a sloped floor or ceiling at a world point, by interpolating the cell's plane; a
    // stair cell's plane is taken in whole risers, as the renderer draws it.
    function floorAt(x, z) {
      const ix = Math.floor(x), iz = Math.floor(z), lx = ix - windowState.wox, lz = iz - windowState.woz;
      if (lx >= 0 && lz >= 0 && lx < WW && lz < WW) {
        const k = lz * WW + lx, P = wFl[k] + wFlGx[k] * (x - ix) + wFlGz[k] * (z - iz);
        return wVar[k] === STAIR ? tread(P) : P;
      }
      const cx = Math.floor(ix / CS), cz = Math.floor(iz / CS), ch = chunk(cx, cz);
      const k = (iz - cz * CS) * CS + ix - cx * CS, P = ch.fl[k] + ch.flGx[k] * (x - ix) + ch.flGz[k] * (z - iz);
      return ch.vari[k] === STAIR ? tread(P) : P;
    }

    function lampFieldAt(x, z) {
      const cx = Math.floor(x / CS), cz = Math.floor(z / CS);
      const depth = depthOf(cx, cz);
      const lx = x - windowState.wox, lz = z - windowState.woz, ix = Math.floor(lx), iz = Math.floor(lz);
      const cell = ix >= 0 && iz >= 0 && ix < WW && iz < WW ? iz * WW + ix : -1;
      let nearestSq = 144, litWeight = 0, deadWeight = 0, bestLx = 0, bestLz = 0, hasLit = false;
      if (windowState.wcx !== 1e9) {
        const z0 = Math.max(0, Math.ceil(lz - 8.5)), z1 = Math.min(WW - 1, Math.floor(lz + 7.5));
        const x0 = Math.max(0, Math.ceil(lx - 8.5)), x1 = Math.min(WW - 1, Math.floor(lx + 7.5));
        for (let j = z0; j <= z1; j++) {
          const dz = j + 0.5 - lz;
          for (let i = x0; i <= x1; i++) {
            const lamp = wLamp[j * WW + i];
            if (!lamp) continue;
            const dx = i + 0.5 - lx, dsq = dx * dx + dz * dz;
            if (dsq > 64) continue;
            if (lamp === 1 || lamp === 4) {
              litWeight += 1 / (1 + dsq / 9);
              if (dsq < nearestSq) { nearestSq = dsq; bestLx = i; bestLz = j; hasLit = true; }
            } else if (lamp === 2) deadWeight += 1 / (1 + dsq / 4);
            else if (lamp === 3) {
              litWeight += DIM_LAMP / (1 + dsq / 9);
              if (dsq < nearestSq) { nearestSq = dsq; bestLx = i; bestLz = j; hasLit = true; }
            }
          }
        }
      }
      const fixtureHash = hasLit ? ((Math.imul((windowState.wox + bestLx) | 0, 73856093) ^ Math.imul((windowState.woz + bestLz) | 0, 19349663)) >>> 0) : 0;
      return { nearLitDist: Math.sqrt(nearestSq), litWeight, deadWeight,
        mood: cell < 0 ? 1 : wMood[cell], depth, ceilH: cell < 0 ? CEIL : wCe[cell],
        vari: cell < 0 ? 0 : wVar[cell], tint: cell < 0 || !hasWindowTint() ? 0 : wTint[cell],
        fixtureHash };
    }

    function ceilAt(x, z) {
      const ix = Math.floor(x), iz = Math.floor(z), lx = ix - windowState.wox, lz = iz - windowState.woz;
      if (lx >= 0 && lz >= 0 && lx < WW && lz < WW) {
        const k = lz * WW + lx;
        return wCe[k] + wCeGx[k] * (x - ix) + wCeGz[k] * (z - iz);
      }
      const cx = Math.floor(ix / CS), cz = Math.floor(iz / CS), ch = chunk(cx, cz);
      const k = (iz - cz * CS) * CS + ix - cx * CS;
      return ch.ce[k] + ch.ceGx[k] * (x - ix) + ch.ceGz[k] * (z - iz);
    }

    // Largest floor gradient (m/m) at a point, and whether the cell has any tilted plane.
    function floorSlope(x, z) {
      const ix = Math.floor(x), iz = Math.floor(z), lx = ix - windowState.wox, lz = iz - windowState.woz;
      if (lx >= 0 && lz >= 0 && lx < WW && lz < WW) {
        const k = lz * WW + lx; return Math.hypot(wFlGx[k], wFlGz[k]);
      }
      const cx = Math.floor(ix / CS), cz = Math.floor(iz / CS), ch = chunk(cx, cz);
      const k = (iz - cz * CS) * CS + ix - cx * CS;
      return Math.hypot(ch.flGx[k], ch.flGz[k]);
    }
    function tiltedAt(x, z) {
      const ix = Math.floor(x), iz = Math.floor(z), lx = ix - windowState.wox, lz = iz - windowState.woz;
      if (lx >= 0 && lz >= 0 && lx < WW && lz < WW) {
        const k = lz * WW + lx; return !!(wFlGx[k] || wFlGz[k] || wCeGx[k] || wCeGz[k]);
      }
      const cx = Math.floor(ix / CS), cz = Math.floor(iz / CS), ch = chunk(cx, cz);
      const k = (iz - cz * CS) * CS + ix - cx * CS;
      return !!(ch.flGx[k] || ch.flGz[k] || ch.ceGx[k] || ch.ceGz[k]);
    }

    // Tests for a segment crossing; full-height walls in the starting cell are skipped.
    function segBlocks(ax, ay, az, bx, by, bz) {
      const dx = bx - ax, dy = by - ay, dz = bz - az;
      let mx = Math.floor(ax), mz = Math.floor(az);
      const tx = Math.floor(bx), tz = Math.floor(bz);
      const sx = dx > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
      const ddx = dx !== 0 ? Math.abs(1 / dx) : Infinity, ddz = dz !== 0 ? Math.abs(1 / dz) : Infinity;
      let nx = dx !== 0 ? (dx > 0 ? mx + 1 - ax : ax - mx) * ddx : Infinity;
      let nz = dz !== 0 ? (dz > 0 ? mz + 1 - az : az - mz) * ddz : Infinity;
      const { wox, woz } = windowState, wHasLean = hasWindowLean();
      const ex = ax - wox, ez = az - woz;
      let enter = 0;
      for (;;) {
        const leave = Math.min(1, nx, nz), lx = mx - wox, lz = mz - woz;
        if (lx >= 0 && lz >= 0 && lx < WW && lz < WW) {
          if (enter > 0 && segHit(lx, lz, ex, ez, dx, dz, enter, leave)) return true;
          if ((wHasLean || wBounded[lz * WW + lx]) && leanHit(lx, lz, ex, ay, ez, dx, dy, dz, enter, leave)) return true;
        }
        if (leave >= 1 || mx === tx && mz === tz) break;
        enter = leave;
        if (nx < nz) { mx += sx; nx += ddx; } else { mz += sz; nz += ddz; }
      }
      return false;
    }

    function visible3(ax, ay, az, bx, by, bz) {
      const dx = bx - ax, dy = by - ay, dz = bz - az;
      let mx = Math.floor(ax), mz = Math.floor(az), enter = 0;
      const sx = dx > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
      const tx = dx ? Math.abs(1 / dx) : Infinity, tz = dz ? Math.abs(1 / dz) : Infinity;
      let nx = dx ? (dx > 0 ? mx + 1 - ax : ax - mx) * tx : Infinity;
      let nz = dz ? (dz > 0 ? mz + 1 - az : az - mz) * tz : Infinity;
      // Thin walls are tested in window-local coordinates (the same parameter as the DDA).
      const lx0 = ax - windowState.wox, lz0 = az - windowState.woz;
      for (let n = 0; n < 256; n++) {
        const leave = Math.min(1, nx, nz);
        // Sample the ceiling plane at both ends of the crossing (a sloped ceiling may pinch
        // below the sight line inside a cell whose centre is still high).
        const c0 = ceilAt(ax + dx * enter, az + dz * enter);
        const c1 = ceilAt(ax + dx * leave, az + dz * leave);
        if (isSolid(mx, mz) || Math.max(ay + dy * enter, ay + dy * leave) >= Math.min(c0, c1)) return false;
        // A thin contour wall inside this cell blocks a sight line that crosses it below its
        // own ceiling (walls are floor..ceiling; the ceiling is the cell's bay height).
        if (hasWindowSegs()) {
          const wmx = mx - windowState.wox, wmz = mz - windowState.woz;
          if (wmx >= 0 && wmz >= 0 && wmx < WW && wmz < WW) {
            if (wSegN[wmz * WW + wmx] && segHit(wmx, wmz, lx0, lz0, dx, dz, enter, leave) &&
              ay + dy * segOut[0] <= Math.min(c0, c1) + 1e-6) return false;
            if ((hasWindowLean() || wBounded[wmz * WW + wmx]) && leanHit(wmx, wmz, lx0, ay, lz0, dx, dy, dz, enter, leave)) return false;
          }
        }
        if (leave === 1) return true;
        enter = leave;
        if (nx < nz) { mx += sx; nx += tx; } else { mz += sz; nz += tz; }
      }
      return false;
    }

    // Push a circle (radius r) out of any thin wall surface in the 3 x 3 cells around (x, z).
    // A leaning wall is a family of plan lines, one per height: the body is tested at ankle,
    // chest/eye and head height and pushed out of each, so its full swept height is respected
    // (you cannot pass a wall that leans over your head, nor squeeze past one at ankle level).
    // Returns [x, z, overlap]; world.js keeps the old position when a move cannot be resolved.
    function segPush(x, z, r) {
      const base = floorAt(x, z);
      // Window-local coordinates: the wall arrays are indexed by cells of the 5 x 5 window,
      // not by world cell coordinates.
      let wx = x - windowState.wox, wz = z - windowState.woz;
      const cx = Math.floor(wx), cz = Math.floor(wz);
      for (let pass = 0; pass < 3; pass++) {
        let moved = false;
        for (let j = cz - 1; j <= cz + 1; j++) for (let i = cx - 1; i <= cx + 1; i++) {
          if (i < 0 || j < 0 || i >= WW || j >= WW) continue;
          const k = j * WW + i, n = wSegN[k];
          for (let q = 0; q < n; q++) {
            const o = k * SEG_STRIDE + q * 4;
            const l = wSegLean[o];
            const x0b = i + wSeg[o], z0b = j + wSeg[o + 1], x1b = i + wSeg[o + 2], z1b = j + wSeg[o + 3];
            const kx = l !== -1 ? wSegLean[o + 2] : 0, kz = l !== -1 ? wSegLean[o + 3] : 0;
            const y0 = l, y1 = wSegLean[o + 1];
            // A vertical face needs one plan test if it touches the body's height span.
            // Only a sheared face must be sampled across that overlap.
            const lo = l === -1 ? base : Math.max(y0, base + 0.05);
            const hi = l === -1 ? base : Math.min(y1, base + 1.75);
            if (l !== -1 && hi <= lo) continue;
            const steps = kx || kz ? Math.max(1, Math.min(8, Math.ceil((hi - lo) / 0.25))) : 0;
            for (let s = 0; s <= steps; s++) {
              const shift = steps ? lo + (hi - lo) * s / steps - y0 : 0;
              const x0 = x0b + kx * shift, z0 = z0b + kz * shift, x1 = x1b + kx * shift, z1 = z1b + kz * shift;
              const ex = x1 - x0, ez = z1 - z0, len2 = ex * ex + ez * ez;
              if (!len2) continue;
              let t = ((wx - x0) * ex + (wz - z0) * ez) / len2;
              t = t < 0 ? 0 : t > 1 ? 1 : t;
              const px = x0 + ex * t, pz = z0 + ez * t;
              const dx = wx - px, dz = wz - pz, d = Math.hypot(dx, dz);
              if (d >= r || d < 1e-9) continue;
              const push = r - d;
              wx += dx / d * push; wz += dz / d * push; moved = true;
            }
          }
        }
        if (!moved) break;
      }
      // Still inside a wall after the pushes: hand the caller a veto (no tunnelling).
      let overlap = false;
      for (let j = Math.floor(wz) - 1; j <= Math.floor(wz) + 1 && !overlap; j++) for (let i = Math.floor(wx) - 1; i <= Math.floor(wx) + 1 && !overlap; i++) {
        if (i < 0 || j < 0 || i >= WW || j >= WW) continue;
        const k = j * WW + i, n = wSegN[k];
        for (let q = 0; q < n; q++) {
          const o = k * SEG_STRIDE + q * 4, l = wSegLean[o];
          const kx = l !== -1 ? wSegLean[o + 2] : 0, kz = l !== -1 ? wSegLean[o + 3] : 0;
          const y0 = l, y1 = wSegLean[o + 1];
          const lo = l === -1 ? base : Math.max(y0, base + 0.05);
          const hi = l === -1 ? base : Math.min(y1, base + 1.75);
          if (l !== -1 && hi <= lo) continue;
          const steps = kx || kz ? Math.max(1, Math.min(8, Math.ceil((hi - lo) / 0.25))) : 0;
          for (let s = 0; s <= steps; s++) {
            const shift = steps ? lo + (hi - lo) * s / steps - y0 : 0;
            const x0 = i + wSeg[o] + kx * shift, z0 = j + wSeg[o + 1] + kz * shift;
            const x1 = i + wSeg[o + 2] + kx * shift, z1 = j + wSeg[o + 3] + kz * shift;
            const ex = x1 - x0, ez = z1 - z0, len2 = ex * ex + ez * ez;
            if (!len2) continue;
            let t = ((wx - x0) * ex + (wz - z0) * ez) / len2;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            if (Math.hypot(wx - (x0 + ex * t), wz - (z0 + ez * t)) < r - 0.02) { overlap = 1; break; }
          }
        }
      }
      return [wx + windowState.wox, wz + windowState.woz, overlap];
    }

    // Grid DDA between two points: true if no wall cell lies strictly between their cells.
    function visible(ax, az, bx, bz) {
      const dx = bx - ax, dz = bz - az;
      let mx = Math.floor(ax), mz = Math.floor(az);
      const tx = Math.floor(bx), tz = Math.floor(bz);
      const sx = dx > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
      const ddx = dx !== 0 ? Math.abs(1 / dx) : Infinity, ddz = dz !== 0 ? Math.abs(1 / dz) : Infinity;
      let nx = dx !== 0 ? (dx > 0 ? mx + 1 - ax : ax - mx) * ddx : Infinity;
      let nz = dz !== 0 ? (dz > 0 ? mz + 1 - az : az - mz) * ddz : Infinity;
      for (let n = Math.abs(tx - mx) + Math.abs(tz - mz); n > 0; n--) {
        if (nx < nz) { mx += sx; nx += ddx; } else { mz += sz; nz += ddz; }
        if (mx === tx && mz === tz) return true;
        if (isSolid(mx, mz)) return false;
      }
      return true;
    }

    // Pushes a body circle (world x, z, radius r, standing y0..y1) out of the fittings near it:
    // a ladder's rails and legs, a handrail. Returns [x, z].
    function propPush(x, z, r, y0, y1) {
      let wx = x - windowState.wox, wz = z - windowState.woz;
      const cx = Math.floor(wx), cz = Math.floor(wz);
      for (let pass = 0; pass < 2; pass++) {
        let moved = false;
        for (let j = cz - 1; j <= cz + 1; j++) for (let i = cx - 1; i <= cx + 1; i++) {
          if (i < 0 || j < 0 || i >= WW || j >= WW) continue;
          const list = wProp[j * WW + i];
          if (list === null) continue;
          const ox = i - i % CS, oz = j - j % CS;
          for (const b of list) {
            const x0 = ox + b.x0, x1 = ox + b.x1, z0 = oz + b.z0, z1 = oz + b.z1;
            const px = wx < x0 ? x0 : wx > x1 ? x1 : wx, pz = wz < z0 ? z0 : wz > z1 ? z1 : wz;
            const bot = b.y0 + b.gx * (px - x0) + b.gz * (pz - z0);
            if (bot > y1 || bot + b.h < y0) continue;
            const dx = wx - px, dz = wz - pz, d2 = dx * dx + dz * dz;
            if (d2 >= r * r) continue;
            if (d2 > 1e-12) { const d = Math.sqrt(d2); wx += dx / d * (r - d); wz += dz / d * (r - d); }
            else {
              const l = wx - x0, rr = x1 - wx, t = wz - z0, bb = z1 - wz, m = Math.min(l, rr, t, bb);
              if (m === l) wx = x0 - r; else if (m === rr) wx = x1 + r; else if (m === t) wz = z0 - r; else wz = z1 + r;
            }
            moved = true;
          }
        }
        if (!moved) break;
      }
      return [wx + windowState.wox, wz + windowState.woz];
    }

    const hasSeg = (x, z) => { const i = Math.floor(x) - windowState.wox, j = Math.floor(z) - windowState.woz;
        if (i >= 0 && j >= 0 && i < WW && j < WW) return wSegN[j * WW + i] !== 0;
        const cx = Math.floor(x / CS), cz = Math.floor(z / CS);
        return chunk(cx, cz).segN[(z - cz * CS) * CS + x - cx * CS] !== 0; };

    Object.assign(S, { isSolid, floorAt, lampFieldAt, ceilAt, floorSlope, tiltedAt, segBlocks,
      segPush, propPush, visible, visible3, hasSeg });
  }
  (root.Level0Parts || (root.Level0Parts = {}))['06-queries'] = install;
})(window);
