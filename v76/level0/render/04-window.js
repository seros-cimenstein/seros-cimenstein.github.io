'use strict';

// Owns the 5 x 5 multi-storey render window stack (up to 5 stacked storeys centred on the
// camera's storey ws: ws-2 .. ws+2). Secondary storeys activate lazily only when the active
// window contains vertical openings (OPEN_UP / OPEN_DN), so flat and tour windows stay single-layer.
(function (root) {
  function install(S) {
    const { CEIL, CS, SEG_STRIDE, LR, CL, store, key, chunk, preStats, lightStats } = S;
    const { STOREY_SPAN, STOREY_H, OPEN_UP, OPEN_DN, storeyOf, physCx, storeyFromY } = S.Arch.level0;
    let windowFlags, provisional, planBakes;

    /* ---------- Render window: 5 x 5 chunks per storey layer, in flat arrays ---------- */
    const WC = 5, WW = WC * CS, WL = WW * LR;
    const STACK_N = 5, CENTER_LI = 2;

    function allocLayer(primary) {
      return {
        storey: 0,
        yBase: 0,
        loaded: primary,
        everLoaded: primary,
        chunkLoaded: new Uint8Array(WC * WC).fill(primary ? 1 : 0),
        hasSlope: false,
        hasSeg: false,
        hasLean: false,
        hasProp: false,
        hasOpen: false,
        solid: new Uint8Array(WW * WW),
        lamp: new Uint8Array(WW * WW),
        vari: new Uint8Array(WW * WW),
        tint: new Uint8Array(WW * WW),
        ce: new Float64Array(WW * WW).fill(CEIL),
        fl: new Float64Array(WW * WW),
        flGx: new Float32Array(WW * WW),
        flGz: new Float32Array(WW * WW),
        ceGx: new Float32Array(WW * WW),
        ceGz: new Float32Array(WW * WW),
        open: new Uint8Array(WW * WW),
        segN: new Uint8Array(WW * WW),
        seg: primary ? new Float32Array(WW * WW * SEG_STRIDE) : null,
        segLean: primary ? new Float32Array(WW * WW * SEG_STRIDE).fill(-1) : null,
        bounded: new Uint8Array(WW * WW),
        mood: new Float32Array(WW * WW).fill(1),
        prop: new Array(WW * WW).fill(null),
        light: new Float32Array(WL * WL),
        crumb: new Int16Array(WW * WW).fill(-1),
        crumbU: new Float32Array(WW * WW),
        crumbV: new Float32Array(WW * WW),
        crumbA: new Float32Array(WW * WW),
        crumbB: new Float32Array(WW * WW),
        floor: new Float32Array(WL * WL),
      };
    }

    function ensureSegBuffers(L) {
      if (!L.seg) {
        L.seg = new Float32Array(WW * WW * SEG_STRIDE);
        L.segLean = new Float32Array(WW * WW * SEG_STRIDE);
      }
    }

    const wLayers = [
      allocLayer(false),
      allocLayer(false),
      allocLayer(true),
      allocLayer(false),
      allocLayer(false),
    ];
    for (let i = 0; i < STACK_N; i++) ensureSegBuffers(wLayers[i]);
    const primary = wLayers[CENTER_LI];
    const wSolid = primary.solid, wLamp = primary.lamp, wVar = primary.vari, wTint = primary.tint;
    const wCe = primary.ce, wFl = primary.fl, wFlGx = primary.flGx, wFlGz = primary.flGz;
    const wCeGx = primary.ceGx, wCeGz = primary.ceGz, wOpen = primary.open;
    const wSegN = primary.segN, wSeg = primary.seg, wSegLean = primary.segLean;
    const wBounded = primary.bounded, wMood = primary.mood, wProp = primary.prop;
    const wLight = primary.light, wFloor = primary.floor;

    // Window centre physical chunk (wcx, wcz), active storey ws, and origin cell.
    // wdx/wdz: sign of the last horizontal window move, so bakes start ahead of the walk.
    const windowState = { wcx: 1e9, wcz: 1e9, ws: 0, wox: -1e9, woz: -1e9, wVersion: 0, wdx: 0, wdz: 0, hasStack: false };
    let pendingCentre = null;

    function layerForStorey(s) {
      const li = s - windowState.ws + CENTER_LI;
      return li >= 0 && li < STACK_N ? wLayers[li] : null;
    }

    function inWindow(cx, cz) {
      const s = storeyOf(cx), pcx = physCx(cx);
      const L = layerForStorey(s);
      if (!L || !L.loaded) return false;
      const dx = pcx - windowState.wcx, dz = cz - windowState.wcz;
      if (Math.abs(dx) > 2 || Math.abs(dz) > 2) return false;
      return s === windowState.ws || L.chunkLoaded[(dz + 2) * WC + (dx + 2)] === 1;
    }

    function clearChunkInLayer(cxOff, czOff, L) {
      const bx = cxOff * CS, bz = czOff * CS;
      for (let z = 0; z < CS; z++) {
        const o = (bz + z) * WW + bx;
        L.solid.fill(0, o, o + CS);
        L.lamp.fill(0, o, o + CS);
        L.vari.fill(0, o, o + CS);
        L.tint.fill(0, o, o + CS);
        L.ce.fill(CEIL, o, o + CS);
        L.fl.fill(0, o, o + CS);
        L.flGx.fill(0, o, o + CS);
        L.flGz.fill(0, o, o + CS);
        L.ceGx.fill(0, o, o + CS);
        L.ceGz.fill(0, o, o + CS);
        L.open.fill(0, o, o + CS);
        L.segN.fill(0, o, o + CS);
        L.bounded.fill(0, o, o + CS);
        L.mood.fill(1, o, o + CS);
        for (let x = 0; x < CS; x++) L.prop[o + x] = null;
      }
      const lbx = cxOff * CL, lbz = czOff * CL;
      for (let j = 0; j < CL; j++) {
        const o = (lbz + j) * WL + lbx;
        L.light.fill(0.28, o, o + CL);
        L.floor.fill(0.25, o, o + CL);
      }
    }

    function copyChunkToLayer(ch, L) {
      ensureSegBuffers(L);
      winStats.copies++;
      windowState.wVersion++;
      if (ch.kind === 'quantum') { if (ch.pre) preStats.hit++; else preStats.miss++; }
      ch.pre = 0;
      let anyGrad = false;
      for (let i = 0; i < CS * CS; i++) if (ch.flGx[i] || ch.flGz[i] || ch.ceGx[i] || ch.ceGz[i]) { anyGrad = true; break; }
      const bx = (physCx(ch.cx) - windowState.wcx + 2) * CS, bz = (ch.cz - windowState.wcz + 2) * CS;
      for (let z = 0; z < CS; z++) {
        const o = (bz + z) * WW + bx, s = z * CS;
        L.solid.set(ch.solid.subarray(s, s + CS), o);
        L.lamp.set(ch.lamp.subarray(s, s + CS), o);
        L.vari.set(ch.vari.subarray(s, s + CS), o);
        L.tint.set(ch.tint.subarray(s, s + CS), o);
        L.ce.set(ch.ce.subarray(s, s + CS), o);
        L.fl.set(ch.fl.subarray(s, s + CS), o);
        L.open.set(ch.open.subarray(s, s + CS), o);
        if (anyGrad) {
          L.flGx.set(ch.flGx.subarray(s, s + CS), o); L.flGz.set(ch.flGz.subarray(s, s + CS), o);
          L.ceGx.set(ch.ceGx.subarray(s, s + CS), o); L.ceGz.set(ch.ceGz.subarray(s, s + CS), o);
        } else {
          L.flGx.fill(0, o, o + CS); L.flGz.fill(0, o, o + CS);
          L.ceGx.fill(0, o, o + CS); L.ceGz.fill(0, o, o + CS);
        }
        L.segN.set(ch.segN.subarray(s, s + CS), o);
        L.mood.fill(ch.mood, o, o + CS);
        for (let x = 0; x < CS; x++) {
          L.bounded[o + x] = ch.boundedN ? ch.boundedN[s + x] : 0;
          L.prop[o + x] = ch.propCells ? ch.propCells[s + x] : null;
          const n = ch.segN[s + x];
          if (n) {
            const so = (s + x) * SEG_STRIDE, wo = (o + x) * SEG_STRIDE, m4 = n * 4;
            const cSeg = ch.seg, cLean = ch.segLean, lSeg = L.seg, lLean = L.segLean;
            for (let q = 0; q < m4; q++) { lSeg[wo + q] = cSeg[so + q]; lLean[wo + q] = cLean[so + q]; }
          }
        }
      }
      copyLightToLayer(ch, L);
    }

    function copyLightToLayer(ch, L) {
      if (!ch.light) {
        const cheb = Math.max(Math.abs(physCx(ch.cx) - windowState.wcx), Math.abs(ch.cz - windowState.wcz));
        winStats.previews++;
        provisional(ch, cheb === 0 && storeyOf(ch.cx) === windowState.ws ? 2 : 4);
        lightStats[cheb === 0 ? 0 : cheb === 1 ? 1 : 2]++;
      }
      windowState.wVersion++;
      winStats.lightCopies++;
      const bx = (physCx(ch.cx) - windowState.wcx + 2) * CL, bz = (ch.cz - windowState.wcz + 2) * CL;
      for (let j = 0; j < CL; j++) {
        const o = (bz + j) * WL + bx, s = j * CL;
        L.light.set(ch.light.subarray(s, s + CL), o);
        L.floor.set(ch.floor.subarray(s, s + CL), o);
      }
    }

    function copyLight(ch) {
      const s = storeyOf(ch.cx), L = layerForStorey(s);
      if (!L || !L.loaded) return;
      const dx = physCx(ch.cx) - windowState.wcx, dz = ch.cz - windowState.wcz;
      if (Math.abs(dx) > 2 || Math.abs(dz) > 2) return;
      if (s !== windowState.ws && !L.chunkLoaded[(dz + 2) * WC + (dx + 2)]) return;
      copyLightToLayer(ch, L);
    }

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

    function shiftLayer(L, dx, dz) {
      const grids = [
        L.solid, L.lamp, L.vari, L.tint, L.ce, L.fl, L.flGx, L.flGz,
        L.ceGx, L.ceGz, L.open, L.segN, L.bounded, L.mood, L.prop,
      ];
      for (const a of grids) shiftBlock(a, WW, dx, dz, 1);
      if ((dx || dz) && L.seg) {
        const x0 = Math.max(0, dx), x1 = Math.min(WW, WW + dx);
        const z0 = Math.max(0, dz), z1 = Math.min(WW, WW + dz);
        const xs = dx > 0 ? 1 : -1, zs = dz > 0 ? 1 : -1;
        for (let sz = dz > 0 ? z0 : z1 - 1; dz > 0 ? sz < z1 : sz >= z0; sz += zs) {
          const dzz = sz - dz;
          for (let sx = dx > 0 ? x0 : x1 - 1; dx > 0 ? sx < x1 : sx >= x0; sx += xs) {
            const d = dzz * WW + (sx - dx), src = sz * WW + sx;
            const n4 = L.segN[d] * 4;
            if (!n4) continue;
            L.seg.copyWithin(d * SEG_STRIDE, src * SEG_STRIDE, src * SEG_STRIDE + n4);
            L.segLean.copyWithin(d * SEG_STRIDE, src * SEG_STRIDE, src * SEG_STRIDE + n4);
          }
        }
      }
      shiftBlock(L.light, WL, dx * LR, dz * LR, 1);
      shiftBlock(L.floor, WL, dx * LR, dz * LR, 1);
    }

    function scanLayerFlags(L) {
      let hasSlope = false, hasSeg = false, hasLean = false, hasProp = false, hasOpen = false;
      for (let i = 0; i < WW * WW; i++) {
        if (L.flGx[i] || L.flGz[i] || L.ceGx[i] || L.ceGz[i]) hasSlope = true;
        if (L.prop[i] !== null) hasProp = true;
        if (L.open[i]) hasOpen = true;
        if (L.segN[i]) {
          hasSeg = true;
          if (!L.bounded[i] && L.segLean) {
            const o = i * SEG_STRIDE;
            for (let q = 0; q < L.segN[i] * 4; q += 4) if (L.segLean[o + q] !== -1) { hasLean = true; break; }
          }
        }
      }
      L.hasSlope = hasSlope; L.hasSeg = hasSeg; L.hasLean = hasLean; L.hasProp = hasProp; L.hasOpen = hasOpen;
    }

    function chunkHasOpenMask(L, cxOff, czOff, mask) {
      const bx = cxOff * CS, bz = czOff * CS;
      for (let z = 0; z < CS; z++) {
        const o = (bz + z) * WW + bx;
        for (let x = 0; x < CS; x++) if (L.open[o + x] & mask) return true;
      }
      return false;
    }

    function chunkHasSharedOpenMask(La, Lb, cxOff, czOff, mask) {
      const bx = cxOff * CS, bz = czOff * CS;
      for (let z = 0; z < CS; z++) {
        const o = (bz + z) * WW + bx;
        for (let x = 0; x < CS; x++) if ((La.open[o + x] & mask) && (Lb.open[o + x] & mask)) return true;
      }
      return false;
    }

    function loadLayerFull(L, s, cx, cz) {
      L.storey = s;
      L.yBase = s * STOREY_H;
      L.loaded = true;
      L.chunkLoaded.fill(1);
      const sx = s * STOREY_SPAN;
      for (let zz = -2; zz <= 2; zz++) for (let xx = -2; xx <= 2; xx++) {
        copyChunkToLayer(chunk(cx + xx + sx, cz + zz), L);
      }
      scanLayerFlags(L);
    }

    function shiftChunkMask(mask, dx, dz) {
      const next = new Uint8Array(WC * WC);
      for (let z = 0; z < WC; z++) for (let x = 0; x < WC; x++) {
        const sx = x + dx, sz = z + dz;
        if (sx >= 0 && sx < WC && sz >= 0 && sz < WC) next[z * WC + x] = mask[sz * WC + sx];
      }
      mask.set(next);
    }

    function syncSecondaryLayer(L, s, need, cx, cz, ox, oz, canShift) {
      let any = false;
      for (let i = 0; i < WC * WC; i++) if (need[i]) { any = true; break; }
      if (!any) {
        L.loaded = false;
        L.storey = s;
        L.yBase = s * STOREY_H;
        L.chunkLoaded.fill(0);
        return false;
      }
      const same = L.loaded && L.storey === s;
      const dx = cx - ox, dz = cz - oz;
      let keepShifted = 0;
      if (canShift && same && (dx || dz)) {
        for (let z = 0; z < WC; z++) for (let x = 0; x < WC; x++) {
          const sx = x + dx, sz = z + dz;
          if (sx >= 0 && sx < WC && sz >= 0 && sz < WC && L.chunkLoaded[sz * WC + sx] && need[z * WC + x]) keepShifted++;
        }
      }
      if (canShift && same && (!(dx || dz) || keepShifted >= 4)) {
        if (dx || dz) {
          shiftLayer(L, dx * CS, dz * CS);
          shiftChunkMask(L.chunkLoaded, dx, dz);
        }
      } else {
        // A new storey, a jump too far to shift, a sparse secondary layer (cheaper to copy the
        // few needed chunks than shift 5 MB of flat buffers), or refresh() after plans changed.
        const had = L.everLoaded;
        const wasSame = same && L.loaded;
        L.storey = s;
        L.yBase = s * STOREY_H;
        if (had) {
          for (let z = 0; z < WC; z++) for (let x = 0; x < WC; x++) {
            const idx = z * WC + x;
            if (!need[idx] && (!wasSame || L.chunkLoaded[idx])) clearChunkInLayer(x, z, L);
          }
        }
        L.chunkLoaded.fill(0);
      }
      L.loaded = true;
      L.everLoaded = true;
      const sx = s * STOREY_SPAN;
      for (let zz = -2; zz <= 2; zz++) for (let xx = -2; xx <= 2; xx++) {
        const idx = (zz + 2) * WC + (xx + 2);
        if (need[idx] && !L.chunkLoaded[idx]) {
          copyChunkToLayer(chunk(cx + xx + sx, cz + zz), L);
          L.chunkLoaded[idx] = 1;
        } else if (!need[idx] && L.chunkLoaded[idx]) {
          clearChunkInLayer(xx + 2, zz + 2, L);
          L.chunkLoaded[idx] = 0;
        }
      }
      scanLayerFlags(L);
      return true;
    }

    function buildNeedMask(srcA, srcB, mask) {
      const need = new Uint8Array(WC * WC);
      for (let zz = -2; zz <= 2; zz++) for (let xx = -2; xx <= 2; xx++) {
        const cxOff = xx + 2, czOff = zz + 2;
        const open = srcB ? chunkHasSharedOpenMask(srcA, srcB, cxOff, czOff, mask) : chunkHasOpenMask(srcA, cxOff, czOff, mask);
        if (!open) continue;
        // Openings in the camera's 3x3 pull in their 3x3 upper/lower neighbourhood on +-1 storeys
        // so rays see past balcony rims into surrounding rooms; +-2 storeys and outer-ring openings
        // pull only their own chunk.
        const r = !srcB && Math.max(Math.abs(xx), Math.abs(zz)) <= 1 ? 1 : 0;
        for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
          const nx = cxOff + dx, nz = czOff + dz;
          if (nx >= 0 && nx < WC && nz >= 0 && nz < WC) need[nz * WC + nx] = 1;
        }
      }
      return need;
    }

    // Activate adjacent storey layers lazily and sparsely around real vertical openings.
    function syncStackLayers(cx, cz, ox, oz, canShift) {
      const ws = windowState.ws;
      const c2 = wLayers[CENTER_LI];
      scanLayerFlags(c2);
      const up1 = syncSecondaryLayer(wLayers[3], ws + 1, buildNeedMask(c2, null, OPEN_UP), cx, cz, ox, oz, canShift);
      const dn1 = syncSecondaryLayer(wLayers[1], ws - 1, buildNeedMask(c2, null, OPEN_DN), cx, cz, ox, oz, canShift);
      const empty = new Uint8Array(WC * WC);
      syncSecondaryLayer(wLayers[4], ws + 2, up1 ? buildNeedMask(c2, wLayers[3], OPEN_UP) : empty, cx, cz, ox, oz, canShift);
      syncSecondaryLayer(wLayers[0], ws - 2, dn1 ? buildNeedMask(c2, wLayers[1], OPEN_DN) : empty, cx, cz, ox, oz, canShift);
      windowState.hasStack = wLayers[1].loaded || wLayers[3].loaded;
    }

    const winStats = { full: 0, shift: 0, copies: 0, lightCopies: 0, previews: 0, gen: 0 };

    function focus(x, z, ey) {
      const rawCx = Math.floor(x / CS), cz = Math.floor(z / CS);
      const packedS = storeyOf(rawCx), cx = physCx(rawCx);
      const s = ey !== undefined ? storeyFromY(ey) : packedS;
      if (cx === windowState.wcx && cz === windowState.wcz && s === windowState.ws) return false;
      const ox = windowState.wcx, oz = windowState.wcz, os = windowState.ws, hadWindow = ox !== 1e9;
      const dx = cx - ox, dz = cz - oz, sameStorey = hadWindow && s === os;
      windowState.wcx = cx; windowState.wcz = cz; windowState.ws = s;
      windowState.wox = (cx - 2) * CS; windowState.woz = (cz - 2) * CS;
      windowState.wdx = sameStorey ? Math.sign(dx) : 0; windowState.wdz = sameStorey ? Math.sign(dz) : 0;
      const canShift = sameStorey && Math.abs(dx) <= 3 && Math.abs(dz) <= 3;
      const c2 = wLayers[CENTER_LI];
      c2.storey = s; c2.yBase = s * STOREY_H; c2.loaded = true;
      if (canShift) {
        winStats.shift++;
        shiftLayer(c2, dx * CS, dz * CS);
        const sx = s * STOREY_SPAN;
        for (let zz = -2; zz <= 2; zz++) for (let xx = -2; xx <= 2; xx++) {
          const nx = cx + xx, nz = cz + zz;
          if (nx >= ox - 2 && nx <= ox + 2 && nz >= oz - 2 && nz <= oz + 2) continue;
          copyChunkToLayer(chunk(nx + sx, nz), c2);
        }
      } else {
        winStats.full++;
        loadLayerFull(c2, s, cx, cz);
      }
      syncStackLayers(cx, cz, ox, oz, canShift);
      windowFlags();
      windowState.wVersion++;
      planBakes();
      return true;
    }

    let planVersion = 0;
    function invalidate(cx, cz) {
      planVersion++;
      return store.delete(key(cx, cz));
    }

    function invalidateBake(cx, cz) {
      const ch = store.get(key(cx, cz));
      if (!ch) return;
      ch.light = null;
      ch.floor = null;
      ch.baked = false;
    }

    function refreshChunk(cx, cz) {
      const s = storeyOf(cx), pcx = physCx(cx);
      const L = layerForStorey(s);
      if (!L || !L.loaded) return false;
      const dx = pcx - windowState.wcx, dz = cz - windowState.wcz;
      if (Math.abs(dx) > 2 || Math.abs(dz) > 2) return false;
      if (s !== windowState.ws && !L.chunkLoaded[(dz + 2) * WC + (dx + 2)]) return false;
      copyChunkToLayer(chunk(cx, cz), L);
      scanLayerFlags(L);
      if (s === windowState.ws) syncStackLayers(windowState.wcx, windowState.wcz, windowState.wcx, windowState.wcz, true);
      windowFlags();
      windowState.wVersion++;
      planBakes();
      return true;
    }

    function refresh() {
      if (windowState.wcx === 1e9) {
        if (!pendingCentre) return false;
        windowState.wcx = pendingCentre[0];
        windowState.wcz = pendingCentre[1];
        windowState.ws = pendingCentre[2] || 0;
        pendingCentre = null;
        windowState.wox = (windowState.wcx - 2) * CS;
        windowState.woz = (windowState.wcz - 2) * CS;
      }
      loadLayerFull(wLayers[CENTER_LI], windowState.ws, windowState.wcx, windowState.wcz);
      syncStackLayers(windowState.wcx, windowState.wcz, windowState.wcx, windowState.wcz, false);
      windowFlags();
      windowState.wVersion++;
      planBakes();
      return true;
    }

    const bumpPlanVersion = () => { planVersion++; };
    const getPlanVersion = () => planVersion;

    function resetWindow(quiet) {
      const cx = windowState.wcx, cz = windowState.wcz, s = windowState.ws;
      if (cx === 1e9) { pendingCentre = null; return; }
      pendingCentre = [cx, cz, s];
      windowState.wcx = windowState.wcz = 1e9;
      if (!quiet) { pendingCentre = null; focus(cx * CS + 1, cz * CS + 1, s * STOREY_H + 1.6); }
    }

    /* ---------- Breadcrumbs dropped on the carpet ---------- */
    // Kept by world cell and storey, one little heap a cell, and copied into each layer's crumb
    // arrays (a heap shape 0..CRUMB_SHAPES-1 or -1 for none, the heap's centre in the cell, and
    // its turn and size as a scaled cos/sin) only when the crumbs, the window or its storey
    // change. Every drop rolls a fresh shape, turn, size and offset, so no two trails repeat.
    // The raycaster draws them into the floor, so walls hide them and the room's light and haze
    // fall on them.
    const CRUMB_SHAPES = 512;
    const CRUMB_EDGE = 0.22;        // a heap's centre stays this far inside its cell's middle
    const crumbHeaps = new Map();   // 'x,z,s' -> { x, z, s, k, u, v, a, b }
    let crumbsShown = true, crumbVer = 0, crumbKey = '';
    const crumbCell = (x, z, s) => Math.floor(x) + ',' + Math.floor(z) + ',' + s;
    // Returns false when the cell already has a heap.
    function crumbMark(x, z, y) {
      const s = storeyFromY(y), key = crumbCell(x, z, s);
      if (crumbHeaps.has(key)) return false;
      const ix = Math.floor(x), iz = Math.floor(z);
      const clampC = (a) => Math.max(-CRUMB_EDGE, Math.min(CRUMB_EDGE, a));
      const k = Math.floor(Math.random() * CRUMB_SHAPES);
      // A turn, a size from 0.75x to 1.3x, and up to 18 cm off the walked line.
      const turn = Math.random() * 2 * Math.PI, inv = 1 / (0.75 + Math.random() * 0.55);
      const off = Math.random() * 0.18, oa = Math.random() * 2 * Math.PI;
      crumbHeaps.set(key, { x: ix, z: iz, s, k, u: clampC(x - ix - 0.5 + Math.cos(oa) * off),
        v: clampC(z - iz - 0.5 + Math.sin(oa) * off), a: Math.cos(turn) * inv, b: Math.sin(turn) * inv });
      crumbVer++;
      return true;
    }
    function crumbErase(x, z, y) { if (crumbHeaps.delete(crumbCell(x, z, storeyFromY(y)))) crumbVer++; }
    function crumbClear() { if (crumbHeaps.size) { crumbHeaps.clear(); crumbVer++; } }
    function showCrumbs(on) { if (crumbsShown !== !!on) { crumbsShown = !!on; crumbVer++; } }
    function syncCrumbs() {
      const key = crumbVer + ',' + windowState.wVersion + ',' + windowState.ws + ',' + windowState.wox + ',' + windowState.woz;
      if (key === crumbKey) return;
      crumbKey = key;
      for (const L of wLayers) L.crumb.fill(-1);
      if (!crumbsShown) return;
      for (const m of crumbHeaps.values()) {
        const L = layerForStorey(m.s);
        const lx = m.x - windowState.wox, lz = m.z - windowState.woz;
        if (!L || lx < 0 || lz < 0 || lx >= WW || lz >= WW) continue;
        const c = lz * WW + lx;
        L.crumb[c] = m.k; L.crumbU[c] = m.u; L.crumbV[c] = m.v; L.crumbA[c] = m.a; L.crumbB[c] = m.b;
      }
    }

    Object.assign(S, { WW, WL, STACK_N, CENTER_LI, wLayers, layerForStorey,
      wSolid, wLamp, wVar, wTint, wCe, wFl, wFlGx, wFlGz, wCeGx, wCeGz, wOpen,
      wSegN, wSeg, wSegLean, wBounded, wProp, wMood, wLight, wFloor, windowState, inWindow, copyLight,
      winStats, focus, invalidate, invalidateBake, refreshChunk, refresh, bumpPlanVersion,
      getPlanVersion, resetWindow, CRUMB_SHAPES, crumbMark, crumbErase, crumbClear, showCrumbs, syncCrumbs });
    return function link() { ({ windowFlags, provisional, planBakes } = S); };
  }
  (root.Level0Parts || (root.Level0Parts = {}))['04-window'] = install;
})(window);
