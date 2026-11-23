'use strict';

// Owns the flat grids, camera origin and versions. Focus updates raycaster flags
// and furniture, then schedules bakes.
(function (root) {
  function install(S) {
    const { CEIL, CS, SEG_SLOTS, SEG_STRIDE, LR, CL, store, key, chunk, preStats, lightStats } = S;
    let windowFlags, rebuildWindowProps, provisional, planBakes;

    /* ---------- Render window: 5 × 5 chunks around the camera, in flat arrays ---------- */
    const WC = 5, WW = WC * CS, WL = WW * LR;
    const wSolid = new Uint8Array(WW * WW);
    const wLamp = new Uint8Array(WW * WW);
    const wVar = new Uint8Array(WW * WW);
    const wTint = new Uint8Array(WW * WW);
    const wUv = new Uint8Array(WW * WW);
    const wCe = new Float64Array(WW * WW).fill(CEIL);
    const wFl = new Float64Array(WW * WW);
    const wFlGx = new Float32Array(WW * WW), wFlGz = new Float32Array(WW * WW);
    const wCeGx = new Float32Array(WW * WW), wCeGz = new Float32Array(WW * WW);
    const wSegN = new Uint8Array(WW * WW);
    const wSeg = new Float32Array(WW * WW * SEG_STRIDE);
    const wSegLean = new Float32Array(WW * WW * SEG_STRIDE).fill(-1);
    const wSegMat = new Uint8Array(WW * WW * SEG_SLOTS);
    const wBounded = new Uint8Array(WW * WW);           // authored bounded faces in this cell
    const wMood = new Float32Array(WW * WW).fill(1);
    const wLight = new Float32Array(WL * WL);
    const wFloor = new Float32Array(WL * WL);
    // Window centre chunk and origin cell. Until the first focus() the origin is far away, so
    // isSolid() answers from the chunk store instead of an empty window.
    // Readers outside this layer use the live origin and version before tracing.
    const windowState = { wcx: 1e9, wcz: 1e9, wox: -1e9, woz: -1e9, wVersion: 0 };
    let pendingCentre = null;
    const inWindow = (cx, cz) => Math.abs(cx - windowState.wcx) <= 2 && Math.abs(cz - windowState.wcz) <= 2;

    function copyChunk(ch) {
      winStats.copies++;
      windowState.wVersion++;
      if (ch.kind === 'quantum') { if (ch.pre) preStats.hit++; else preStats.miss++; }
      ch.pre = 0;
      // Generated worlds have no thin-wall segments and no gradients; copying their (large)
      // zero arrays is most of a window rebuild. The window's segment arrays are gated per
      // cell by wSegN (so a skipped copy is never read), and a window with any gradient chunk
      // keeps the slope flag, so the no-gradient chunks get explicit zeros instead.
      let anyGrad = false;
      for (let i = 0; i < CS * CS; i++) if (ch.flGx[i] || ch.flGz[i] || ch.ceGx[i] || ch.ceGz[i]) anyGrad = true;
      const bx = (ch.cx - windowState.wcx + 2) * CS, bz = (ch.cz - windowState.wcz + 2) * CS;
      for (let z = 0; z < CS; z++) {
        const o = (bz + z) * WW + bx, s = z * CS;
        wSolid.set(ch.solid.subarray(s, s + CS), o);
        wLamp.set(ch.lamp.subarray(s, s + CS), o);
        wVar.set(ch.vari.subarray(s, s + CS), o);
        wTint.set(ch.tint.subarray(s, s + CS), o);
        wUv.set(ch.uv.subarray(s, s + CS), o);
        wCe.set(ch.ce.subarray(s, s + CS), o);
        wFl.set(ch.fl.subarray(s, s + CS), o);
        if (anyGrad) {
          wFlGx.set(ch.flGx.subarray(s, s + CS), o); wFlGz.set(ch.flGz.subarray(s, s + CS), o);
          wCeGx.set(ch.ceGx.subarray(s, s + CS), o); wCeGz.set(ch.ceGz.subarray(s, s + CS), o);
        } else {
          wFlGx.fill(0, o, o + CS); wFlGz.fill(0, o, o + CS);
          wCeGx.fill(0, o, o + CS); wCeGz.fill(0, o, o + CS);
        }
        wSegN.set(ch.segN.subarray(s, s + CS), o);
        // Per-cell ambient floor: the chunk's mood, darker still inside a failed zone.
        for (let x = 0; x < CS; x++) {
          const m = ch.dark[s + x] ? (ch.kind === 'quantum' ? 0.02 : 0.1) : ch.mood;
          wBounded[o + x] = ch.boundedN ? ch.boundedN[s + x] : 0;
          wMood[o + x] = m;
          const n = ch.segN[s + x];
          if (n) {
            // Sparse: copy only this cell's faces, not the whole 24-slot row. Empty cells are
            // gated out by wSegN, so their stale payload is never read and never zeroed.
            const so = (s + x) * SEG_STRIDE, wo = (o + x) * SEG_STRIDE, m4 = n * 4;
            wSeg.set(ch.seg.subarray(so, so + m4), wo);
            wSegLean.set(ch.segLean.subarray(so, so + m4), wo);
            if (ch.segMat && wBounded[o + x]) wSegMat.set(ch.segMat.subarray(so >> 2, (so + m4) >> 2), wo >> 2);
          }
        }
      }
      copyLight(ch);
    }
    function copyLight(ch) {
      if (!inWindow(ch.cx, ch.cz)) return;
      if (!ch.light) {
        // Never compute a full preview for the whole 5 x 5 window: the camera chunk gets a
        // 0.5 m-block map (32x32 samples), every other chunk a 1 m-block one (16x16), and the
        // bake replaces each as it lands. Only chunks with no light at all pay anything, so a
        // second focus over the same window is free.
        const cheb = Math.max(Math.abs(ch.cx - windowState.wcx), Math.abs(ch.cz - windowState.wcz));
        winStats.previews++;
        provisional(ch, cheb === 0 ? 2 : 4);
        lightStats[cheb === 0 ? 0 : cheb === 1 ? 1 : 2]++;
      }
      windowState.wVersion++;
      winStats.lightCopies++;
      const bx = (ch.cx - windowState.wcx + 2) * CL, bz = (ch.cz - windowState.wcz + 2) * CL;
      for (let j = 0; j < CL; j++) {
        const o = (bz + j) * WL + bx, s = j * CL;
        wLight.set(ch.light.subarray(s, s + CL), o);
        wFloor.set(ch.floor.subarray(s, s + CL), o);
      }
    }

    // Centres the window on the chunk containing (x, z). Returns true if it moved.
    // One-chunk moves are a true shift: the overlapping 64 x 64 cells stay where they are
    // (moved by the 16-cell offset), only the new row/column chunks are copied, then the path
    // flags are recomputed from the shifted window. A first focus (or a jump of more than one
    // chunk) is a full 25-chunk build, as before.
    const cellGrids = [
      [wSolid, 1], [wLamp, 1], [wVar, 1], [wTint, 1], [wUv, 1], [wCe, 1], [wFl, 1], [wFlGx, 1], [wFlGz, 1],
      [wCeGx, 1], [wCeGz, 1], [wSegN, 1], [wBounded, 1], [wMood, 1],
    ];
    function shiftBlock(a, W, dx, dz, stride) {
      if (!dx && !dz) return;
      const x0 = Math.max(0, dx), x1 = Math.min(W, W + dx);
      const z0 = Math.max(0, dz), z1 = Math.min(W, W + dz);
      if (x1 <= x0 || z1 <= z0) return;
      const n = (x1 - x0) * stride;
      const rows = z1 - z0;
      for (let r = 0; r < rows; r++) {
        const sz = dz > 0 ? z0 + r : z1 - 1 - r;
        const dzz = sz - dz;
        const src = (sz * W + x0) * stride;
        a.copyWithin((dzz * W + (x0 - dx)) * stride, src, src + n);
      }
    }
    function shiftWindow(dx, dz) {
      for (const [a, stride] of cellGrids) shiftBlock(a, WW, dx, dz, stride);
      // The segment payload moves cell by cell, only for the cells that carry faces (a full
      // 80 x 80 x 24-slot copyWithin copied 4.9 MB of mostly-empty slots on every chunk shift).
      // wSegN has already moved, so a destination's count is its source's; walking the sources
      // in the direction that cannot overwrite an unread one keeps the shift exact.
      if (dx || dz) {
        // shiftBlock maps a source cell (sx, sz) to (sx - dx, sz - dz); walk the sources in the
        // order that never overwrites one still to be read (ascending when the delta is
        // positive, descending when it is negative).
        const x0 = Math.max(0, dx), x1 = Math.min(WW, WW + dx);
        const z0 = Math.max(0, dz), z1 = Math.min(WW, WW + dz);
        const xs = dx > 0 ? 1 : -1, zs = dz > 0 ? 1 : -1;
        for (let sz = dz > 0 ? z0 : z1 - 1; dz > 0 ? sz < z1 : sz >= z0; sz += zs) {
          const dzz = sz - dz;
          for (let sx = dx > 0 ? x0 : x1 - 1; dx > 0 ? sx < x1 : sx >= x0; sx += xs) {
            const d = dzz * WW + (sx - dx), src = sz * WW + sx;
            const n4 = wSegN[d] * 4;
            if (!n4) continue;
            wSeg.copyWithin(d * SEG_STRIDE, src * SEG_STRIDE, src * SEG_STRIDE + n4);
            wSegLean.copyWithin(d * SEG_STRIDE, src * SEG_STRIDE, src * SEG_STRIDE + n4);
            if (wBounded[d]) wSegMat.copyWithin(d * SEG_SLOTS, src * SEG_SLOTS, src * SEG_SLOTS + n4 / 4);
          }
        }
      }
      shiftBlock(wLight, WL, dx * LR, dz * LR, 1);
      shiftBlock(wFloor, WL, dx * LR, dz * LR, 1);
    }
    // Diagnostic counters, exposed for the bench tools: how the window was built, not guessed.
    const winStats = { full: 0, shift: 0, copies: 0, lightCopies: 0, previews: 0, gen: 0 };
    function focus(x, z) {
      const cx = Math.floor(x / CS), cz = Math.floor(z / CS);
      if (cx === windowState.wcx && cz === windowState.wcz) return false;
      const ox = windowState.wcx, oz = windowState.wcz, hadWindow = ox !== 1e9;
      const dx = cx - ox, dz = cz - oz;
      windowState.wcx = cx; windowState.wcz = cz; windowState.wox = (cx - 2) * CS; windowState.woz = (cz - 2) * CS;
      // Any jump the store can serve as a translation is a true shift: the flat arrays move by
      // (dx, dz) chunks in one copyWithin pass and only the new strips are copied, so a 2-chunk
      // entry jump costs 2 x 5 chunks instead of a 25-chunk rebuild. Beyond the prewarmed ring
      // (3 chunks) it is a full build, as before.
      if (hadWindow && Math.abs(dx) <= 3 && Math.abs(dz) <= 3) {
        winStats.shift++;
        shiftWindow(dx * CS, dz * CS);
        for (let zz = -2; zz <= 2; zz++) {
          for (let xx = -2; xx <= 2; xx++) {
            const nx = cx + xx, nz = cz + zz;
            if (nx >= ox - 2 && nx <= ox + 2 && nz >= oz - 2 && nz <= oz + 2) continue;
            copyChunk(chunk(nx, nz));
          }
        }
      } else {
        winStats.full++;
        for (let zz = -2; zz <= 2; zz++) for (let xx = -2; xx <= 2; xx++) copyChunk(chunk(cx + xx, cz + zz));
      }
      windowFlags();
      rebuildWindowProps();
      windowState.wVersion++;
      planBakes();
      return true;
    }

    // Drop a cached chunk so the next chunk() call regenerates it from the new plan. The
    // window is rebuilt by refresh(); world.js calls both as one step before rendering.
    let planVersion = 0;
    function invalidate(cx, cz) {
      planVersion++;
      return store.delete(key(cx, cz));
    }

    // Throw away a chunk's baked light without touching its plan (a wall moved next door).
    // Only call this for chunks that are not visible this frame: a visible surface must not
    // change because of an off-screen collapse. The bake queue picks it up again.
    function invalidateBake(cx, cz) {
      const ch = store.get(key(cx, cz));
      if (!ch) return;
      ch.light = null;
      ch.floor = null;
      ch.baked = false;
    }

    // Re-copy one chunk that a collapse invalidated, without rebuilding the other 24 cells.
    // Returns false if the chunk is outside the window (it will be copied by the next focus).
    function refreshChunk(cx, cz) {
      if (!inWindow(cx, cz)) return false;
      copyChunk(chunk(cx, cz));
      windowFlags();
      rebuildWindowProps();
      windowState.wVersion++;
      planBakes();
      return true;
    }

    function refresh() {
      if (windowState.wcx === 1e9) {
        if (!pendingCentre) return false;
        windowState.wcx = pendingCentre[0];
        windowState.wcz = pendingCentre[1];
        pendingCentre = null;
        windowState.wox = (windowState.wcx - 2) * CS;
        windowState.woz = (windowState.wcz - 2) * CS;
      }
      for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) copyChunk(chunk(windowState.wcx + dx, windowState.wcz + dz));
      // The same content-only scan focus() and refreshChunk() use: a window's render path must
      // not depend on whether it was built by a focus or a refresh.
      windowFlags();
      rebuildWindowProps();
      windowState.wVersion++;
      planBakes();
      return true;
    }

    const bumpPlanVersion = () => { planVersion++; };
    const getPlanVersion = () => planVersion;

    function resetWindow(quiet) {
      const cx = windowState.wcx, cz = windowState.wcz;
      pendingCentre = [cx, cz];
      windowState.wcx = windowState.wcz = 1e9;
      if (!quiet) { pendingCentre = null; focus(cx * CS + 1, cz * CS + 1); }
    }

    Object.assign(S, { WW, WL, wSolid, wLamp, wVar, wTint, wUv, wCe, wFl, wFlGx, wFlGz, wCeGx, wCeGz,
      wSegN, wSeg, wSegLean, wSegMat, wBounded, wMood, wLight, wFloor, windowState, inWindow, copyLight,
      winStats, focus, invalidate, invalidateBake, refreshChunk, refresh, bumpPlanVersion,
      getPlanVersion, resetWindow });
    return function link() { ({ windowFlags, rebuildWindowProps, provisional, planBakes } = S); };
  }
  (root.Level0Parts || (root.Level0Parts = {}))['04-window'] = install;
})(window);
