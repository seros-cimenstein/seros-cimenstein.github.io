'use strict';

// World-space 3D multi-storey geometry, support, collision and acoustic queries over the stacked
// render window and chunk cache. Single-storey callers omitting `feetY` keep exact compatibility.
(function (root) {
  function install(S) {
    const { CEIL, CS, SEG_STRIDE, depthOf, chunk, WW, STACK_N, CENTER_LI, wLayers, layerForStorey,
      wSolid, wLamp, wVar, wTint, wCe, wFl, wFlGx, wFlGz, wCeGx, wCeGz, wSegN, wSeg, wSegLean,
      wBounded, wProp, wMood, windowState, hasWindowTint, hasWindowSegs, hasWindowLean,
      DIM_LAMP, segOut, segHit, leanHit } = S;
    const { STOREY_SPAN, STOREY_H, OPEN_UP, OPEN_DN, STAIR, CHUTE, STAIR_RISE,
      storeyOf, physCx, storeyFromY } = S.Arch.level0;
    const tread = (P) => STAIR_RISE * Math.floor(P / STAIR_RISE + 1e-6);

    // The plan data behind window cell (i, j) on storey s, for physics: the window layer where it
    // holds that chunk (the centre storey always does), else the chunk cache. A stacked layer
    // only loads the chunks near openings it needs for drawing; the rest of it is cleared slots
    // (flat floor, 2.6 m ceiling, no walls, no fittings) that a body must never stand or bump on.
    const WC = WW / CS, slot = { src: null, k: 0 };
    function slotAt(s, i, j) {
      const L = layerForStorey(s), ci = Math.floor(i / CS), cj = Math.floor(j / CS);
      if (L && L.loaded && (s === windowState.ws || L.chunkLoaded[cj * WC + ci] === 1)) {
        slot.src = L; slot.k = j * WW + i;
      } else {
        slot.src = chunk(windowState.wcx - 2 + ci + s * STOREY_SPAN, windowState.wcz - 2 + cj);
        slot.k = (j - cj * CS) * CS + (i - ci * CS);
      }
      return slot;
    }

    function cellOnStorey(ix, iz, s) {
      const lx = ix - windowState.wox, lz = iz - windowState.woz;
      if (lx >= 0 && lz >= 0 && lx < WW && lz < WW) {
        const c = slotAt(s, lx, lz);
        return { src: c.src, k: c.k, yBase: s * STOREY_H };
      }
      const pcx = Math.floor(ix / CS), cz = Math.floor(iz / CS);
      const ch = chunk(pcx + s * STOREY_SPAN, cz);
      return { src: ch, k: (iz - cz * CS) * CS + (ix - pcx * CS), yBase: s * STOREY_H };
    }

    function isSolid(x, z, feetY) {
      const ix = Math.floor(x), iz = Math.floor(z);
      if (feetY !== undefined) {
        const s = storeyFromY(feetY);
        const c = cellOnStorey(ix, iz, s);
        return c.src.solid[c.k] === 1;
      }
      const lx = ix - windowState.wox, lz = iz - windowState.woz;
      if (lx >= 0 && lz >= 0 && lx < WW && lz < WW) return wSolid[lz * WW + lx] === 1;
      const cx = Math.floor(ix / CS), cz = Math.floor(iz / CS);
      return chunk(cx, cz).solid[(iz - cz * CS) * CS + (ix - cx * CS)] === 1;
    }

    // Caps don't encode which side is up. A vertical face starting at the cap's height
    // along its edge identifies an underside, including low soffits and floor-level slots.
    function isCapUnderside(ix, iz, s, y, x0, z0, x1, z1) {
      const edgeEps = 0.001; // Face endpoints on grid lines can be nudged by 0.5 mm.
      for (let j = iz - 1; j <= iz + 1; j++) for (let i = ix - 1; i <= ix + 1; i++) {
        const { src, k } = cellOnStorey(i, j, s);
        const bounded = src.bounded || src.boundedN;
        if (!bounded || !bounded[k]) continue;
        const seg = src.seg, lean = src.segLean, end = k * SEG_STRIDE + src.segN[k] * 4;
        for (let o = k * SEG_STRIDE; o < end; o += 4) {
          if (lean[o] !== y || lean[o + 1] <= y) continue;
          const ax = i - ix + seg[o], az = j - iz + seg[o + 1];
          const bx = i - ix + seg[o + 2], bz = j - iz + seg[o + 3];
          if (ax === bx && (Math.abs(ax - x0) < edgeEps || Math.abs(ax - x1) < edgeEps) &&
              Math.min(bz, z1) - Math.max(az, z0) > edgeEps) return true;
          if (az === bz && (Math.abs(az - z0) < edgeEps || Math.abs(az - z1) < edgeEps) &&
              Math.min(bx, x1) - Math.max(ax, x0) > edgeEps) return true;
        }
      }
      return false;
    }

    // 3D support resolution at continuous world (x, z, feetY): resolves stacked floors, stair
    // treads, open voids/drops, mezzanines (walking under AND on top), and tall multi-storey
    // ceilings. Returns { floorY, ceilY, slope, flGx, flGz, vari, storey, solid }. The topmost
    // floor at or under the body is its support even when it stands well above the feet: a
    // stair flank, a landing's slab edge or a chute floor is an obstacle, never a way through
    // to the storey below.
    function supportAt(x, z, feetY) {
      const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
      const sTop = storeyFromY(feetY + 0.35);
      let sawOpenDn = false;
      for (let s = sTop; s >= sTop - 12; s--) {
        const c = cellOnStorey(ix, iz, s);
        const { src, k, yBase } = c;
        if (src.solid[k] === 1) return { floorY: yBase, ceilY: yBase, slope: 0, flGx: 0, flGz: 0, vari: 0, storey: s, solid: true };
        const op = src.open ? src.open[k] : 0;
        if (op & OPEN_DN) { sawOpenDn = true; continue; }
        const P = src.fl[k] + src.flGx[k] * fx + src.flGz[k] * fz;
        const flLocal = src.vari[k] === STAIR ? tread(P) : P;
        const floorY = yBase + flLocal;
        // Walk upward through OPEN_UP cells to find the true physical ceiling height above.
        let ceilY = yBase + src.ce[k] + src.ceGx[k] * fx + src.ceGz[k] * fz;
        if (op & OPEN_UP) {
          let openTop = true;
          for (let su = s + 1; su <= s + 12; su++) {
            const cu = cellOnStorey(ix, iz, su);
            const uOp = cu.src.open ? cu.src.open[cu.k] : 0;
            ceilY = cu.yBase + cu.src.ce[cu.k] + cu.src.ceGx[cu.k] * fx + cu.src.ceGz[cu.k] * fz;
            if (!(uOp & OPEN_UP)) { openTop = false; break; }
          }
          if (openTop) ceilY = (s + 13) * STOREY_H;
        }
        let capY = floorY;
        const capLimit = Math.min(feetY + 0.05, yBase + 1.5);
        if (capLimit > floorY) {
          // Caps are clipped to their cells. Only the cells touched by this margin in
          // the surrounding 3×3 can supply one.
          const margin = 0.1;
          const iMin = Math.floor(x - margin), iMax = Math.floor(x + margin);
          const jMin = Math.floor(z - margin), jMax = Math.floor(z + margin);
          for (let j = jMin; j <= jMax; j++) for (let i = iMin; i <= iMax; i++) {
            const { src: cell, k: n } = i === ix && j === iz ? c : cellOnStorey(i, j, s);
            const bounded = cell.bounded || cell.boundedN;
            if (!bounded || !bounded[n]) continue;
            const seg = cell.seg, lean = cell.segLean, end = n * SEG_STRIDE + cell.segN[n] * 4;
            const dx = x - i, dz = z - j;
            for (let o = n * SEG_STRIDE; o < end; o += 4) {
              const y = lean[o], worldY = yBase + y;
              if (y === -1 || y !== lean[o + 1] || worldY <= capY || worldY > capLimit) continue;
              const x0 = seg[o], z0 = seg[o + 1], x1 = seg[o + 2], z1 = z0 + lean[o + 3];
              if (dx < x0 - margin || dx > x1 + margin || dz < z0 - margin || dz > z1 + margin) continue;
              if (!isCapUnderside(i, j, s, y, x0, z0, x1, z1)) capY = worldY;
            }
          }
        }
        const onCap = capY > floorY;
        const flGx = onCap ? 0 : src.flGx[k], flGz = onCap ? 0 : src.flGz[k];
        return {
          floorY: capY, ceilY,
          slope: onCap ? 0 : Math.hypot(flGx, flGz), flGx, flGz,
          vari: src.vari[k], storey: s, solid: false,
        };
      }
      if (sawOpenDn) {
        return {
          floorY: (sTop - 13) * STOREY_H,
          ceilY: (sTop + 13) * STOREY_H,
          slope: 0, flGx: 0, flGz: 0, vari: 0, storey: sTop - 13, solid: false,
        };
      }
      const c = cellOnStorey(ix, iz, sTop);
      return { floorY: c.yBase, ceilY: c.yBase + CEIL, slope: 0, flGx: 0, flGz: 0, vari: 0, storey: sTop, solid: false };
    }

    // Height of a floor at world (x, z), optionally resolved for a 3D feet height.
    function floorAt(x, z, feetY) {
      if (feetY !== undefined) return supportAt(x, z, feetY).floorY;
      const ix = Math.floor(x), iz = Math.floor(z), lx = ix - windowState.wox, lz = iz - windowState.woz;
      if (lx >= 0 && lz >= 0 && lx < WW && lz < WW) {
        const k = lz * WW + lx, P = wFl[k] + wFlGx[k] * (x - ix) + wFlGz[k] * (z - iz);
        return wLayers[CENTER_LI].yBase + (wVar[k] === STAIR ? tread(P) : P);
      }
      const cx = Math.floor(ix / CS), cz = Math.floor(iz / CS), ch = chunk(cx, cz);
      const k = (iz - cz * CS) * CS + ix - cx * CS, P = ch.fl[k] + ch.flGx[k] * (x - ix) + ch.flGz[k] * (z - iz);
      return ch.vari[k] === STAIR ? tread(P) : P;
    }

    function ceilAt(x, z, feetY) {
      if (feetY !== undefined) return supportAt(x, z, feetY).ceilY;
      const ix = Math.floor(x), iz = Math.floor(z), lx = ix - windowState.wox, lz = iz - windowState.woz;
      if (lx >= 0 && lz >= 0 && lx < WW && lz < WW) {
        const k = lz * WW + lx;
        return wLayers[CENTER_LI].yBase + wCe[k] + wCeGx[k] * (x - ix) + wCeGz[k] * (z - iz);
      }
      const cx = Math.floor(ix / CS), cz = Math.floor(iz / CS), ch = chunk(cx, cz);
      const k = (iz - cz * CS) * CS + ix - cx * CS;
      return ch.ce[k] + ch.ceGx[k] * (x - ix) + ch.ceGz[k] * (z - iz);
    }

    function floorSlope(x, z, feetY) {
      if (feetY !== undefined) return supportAt(x, z, feetY).slope;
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

    // Architectural light & acoustic field around (x, z, ey): computes direct room hum, true
    // multi-storey ceiling height, open-atrium volume fraction, and cross-floor sound bleed
    // (clear through real openings vs muffled through solid floor slabs).
    function lampFieldAt(x, z, ey) {
      const s = ey !== undefined ? storeyFromY(ey) : windowState.ws;
      const pcx = physCx(Math.floor(x / CS)), cz = Math.floor(z / CS);
      const depth = depthOf(pcx + s * STOREY_SPAN, cz);
      const L0 = layerForStorey(s) || wLayers[CENTER_LI];
      const lx = x - windowState.wox, lz = z - windowState.woz, ix = Math.floor(lx), iz = Math.floor(lz);
      const cell = ix >= 0 && iz >= 0 && ix < WW && iz < WW ? iz * WW + ix : -1;
      let nearestSq = 144, litWeight = 0, deadWeight = 0, bestLx = 0, bestLz = 0, hasLit = false;
      let openCells = 0, sampleCells = 0, crossOpen = 0, crossMuffled = 0;
      if (windowState.wcx !== 1e9 && L0.loaded) {
        const z0 = Math.max(0, Math.ceil(lz - 8.5)), z1 = Math.min(WW - 1, Math.floor(lz + 7.5));
        const x0 = Math.max(0, Math.ceil(lx - 8.5)), x1 = Math.min(WW - 1, Math.floor(lx + 7.5));
        for (let j = z0; j <= z1; j++) {
          const dz = j + 0.5 - lz;
          for (let i = x0; i <= x1; i++) {
            const dx = i + 0.5 - lx, dsq = dx * dx + dz * dz;
            if (dsq > 64) continue;
            const k = j * WW + i;
            if (dsq <= 36) {
              sampleCells++;
              if (L0.open[k]) openCells++;
            }
            const lamp = L0.lamp[k];
            if (lamp) {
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
        // Adjacent storey acoustic bleed: clear through OPEN_UP / OPEN_DN, muffled through solid slabs.
        for (const ds of [-1, 1]) {
          const La = layerForStorey(s + ds);
          if (!La || !La.loaded) continue;
          const openBit = ds > 0 ? OPEN_UP : OPEN_DN;
          for (let j = Math.max(0, iz - 6); j <= Math.min(WW - 1, iz + 6); j++) {
            const dz = j + 0.5 - lz;
            for (let i = Math.max(0, ix - 6); i <= Math.min(WW - 1, ix + 6); i++) {
              const lamp = La.lamp[j * WW + i];
              if (lamp !== 1 && lamp !== 3) continue;
              const dx = i + 0.5 - lx, dsq = dx * dx + dz * dz + STOREY_H * STOREY_H;
              if (dsq > 64) continue;
              const w = (lamp === 1 ? 1 : DIM_LAMP) / (1 + dsq / 12);
              const viaOpen = (L0.open[j * WW + i] & openBit) || (cell >= 0 && (L0.open[cell] & openBit));
              if (viaOpen) crossOpen += w;
              else crossMuffled += w;
            }
          }
        }
      }
      const sup = ey !== undefined ? supportAt(x, z, ey - 1.6) : null;
      const layer = layerForStorey(sup?.storey ?? s);
      const sample = (dx,dz) => {
        const f = layer?.loaded ? S.floorFinishAt(layer,lx+dx,lz+dz) : 0;
        return f ? (f-1)%3+1 : 0;
      };
      const finish = sample(0,0);
      const damping = [0,1,.6,.2];
      const finishMix = (2*damping[finish] + damping[sample(1,0)] + damping[sample(-1,0)]
        + damping[sample(0,1)] + damping[sample(0,-1)]) / 6;
      const ceilH = sup ? Math.max(1.8, sup.ceilY - sup.floorY) : (cell < 0 ? CEIL : L0.ce[cell]);
      const fixtureHash = hasLit ? ((Math.imul((windowState.wox + bestLx) | 0, 73856093) ^ Math.imul((windowState.woz + bestLz) | 0, 19349663)) >>> 0) : 0;
      return {
        nearLitDist: Math.sqrt(nearestSq), litWeight: litWeight + crossOpen * 0.65, deadWeight,
        mood: cell < 0 ? 1 : L0.mood[cell], depth, ceilH,
        openVolume: sampleCells ? openCells / sampleCells : 0,
        crossOpen, crossMuffled, finish, finishMix,
        vari: cell < 0 ? 0 : L0.vari[cell],
        tint: cell < 0 || !hasWindowTint() ? 0 : L0.tint[cell],
        fixtureHash,
      };
    }

    function loadedCell(x,z,s) {
      const i=Math.floor(x)-windowState.wox, j=Math.floor(z)-windowState.woz;
      if (i<0 || j<0 || i>=WW || j>=WW) return null;
      const layer=layerForStorey(s);
      if (!layer?.loaded || !layer.chunkLoaded[Math.floor(j/CS)*WC+Math.floor(i/CS)]) return null;
      return {layer,k:j*WW+i};
    }
    function loadedSupport(p) {
      if (!loadedCell(p.x,p.z,p.storey)) return false;
      const s = supportAt(p.x,p.z,p.y);
      return !s.solid && s.storey===p.storey && Math.abs(s.floorY-p.y)<=.05 && s.ceilY-p.y>=1.7;
    }
    // Use the renderer's stacked segment/slab traversal, never visible3's centre layer.
    // The additional loaded-air test prevents seeing through an unpopulated stack slot.
    function airLeg(a,b) {
      const dx=b.x-a.x, dy=b.y-a.y, dz=b.z-a.z, d=Math.hypot(dx,dy,dz);
      if (d<.001) return true;
      const n=Math.ceil(d*8);
      let previous;
      for (let i=0;i<=n;i++) {
        const t=i/n, x=a.x+dx*t, y=a.y+dy*t, z=a.z+dz*t, s=Math.floor(y/STOREY_H);
        const cell=loadedCell(x,z,s);
        if (!cell || cell.layer.solid[cell.k]===1) return false;
        if (i && previous!==s) {
          const u=(Math.max(previous,s)*STOREY_H-a.y)/dy;
          const low=loadedCell(a.x+dx*u,a.z+dz*u,Math.min(previous,s));
          const high=loadedCell(a.x+dx*u,a.z+dz*u,Math.max(previous,s));
          if (!(low && high && low.layer.open[low.k]&OPEN_UP && high.layer.open[high.k]&OPEN_DN)) return false;
        }
        previous=s;
      }
      return S.clearVolume(a.x,a.y,a.z,dx,dy,dz);
    }
    function acousticPath(a,b) {
      if (!loadedSupport(a) || !loadedSupport(b)) return null;
      const ear={x:a.x,y:a.y+1.5,z:a.z}, foot={x:b.x,y:b.y+.15,z:b.z};
      const length=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z);
      const distance=length(ear,foot);
      if (distance>24) return null;
      if (airLeg(ear,foot)) return {distance,panOrigin:foot,transmission:1,lowpass:1100};
      if (Math.abs(a.storey-b.storey)!==1) return null;
      const s=Math.min(a.storey,b.storey);
      let best=null;
      for (let z=Math.floor(a.z)-8;z<=Math.floor(a.z)+8;z++)
        for (let x=Math.floor(a.x)-8;x<=Math.floor(a.x)+8;x++) {
          const p={x:x+.5,z:z+.5,y:(s+1)*STOREY_H};
          if (Math.hypot(a.x-p.x,a.z-p.z)>8) continue;
          const lo=loadedCell(x,z,s), hi=loadedCell(x,z,s+1);
          if (!lo || !hi || !(lo.layer.open[lo.k]&OPEN_UP) || !(hi.layer.open[hi.k]&OPEN_DN)) continue;
          const d=length(ear,p)+length(p,foot);
          if (d>24 || (best && d>=best.distance)) continue;
          if (airLeg(ear,p) && airLeg(p,foot)) best={distance:d,panOrigin:p,transmission:.45,lowpass:420};
        }
      return best;
    }
    Object.assign(S,{loadedSupport,acousticPath,airLeg});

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
      const lx0 = ax - windowState.wox, lz0 = az - windowState.woz;
      for (let n = 0; n < 256; n++) {
        const leave = Math.min(1, nx, nz);
        const c0 = ceilAt(ax + dx * enter, az + dz * enter);
        const c1 = ceilAt(ax + dx * leave, az + dz * leave);
        if (isSolid(mx, mz) || Math.max(ay + dy * enter, ay + dy * leave) >= Math.min(c0, c1)) return false;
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

    // Push a circle (radius r, feet at `feetY`, h tall) out of walls/parapets/overlook-slots across
    // all loaded storey layers whose vertical span overlaps the body [feetY + 0.05 .. feetY + h].
    // A full-height wall whose top is within `step` of the feet is a riser the body steps up
    // (the floor beyond it decides), as where a stair's top tread meets the landing's slab edge.
    function segPush(x, z, r, feetY, h = 1.75, step = 0.05) {
      const base = feetY !== undefined ? feetY : floorAt(x, z);
      const bodyLo = base + 0.05, bodyHi = base + h, riserLo = base + Math.max(0.05, step);
      let wx = x - windowState.wox, wz = z - windowState.woz;
      // Every storey whose walls can reach the body's height span.
      const sLo = Math.ceil((bodyLo - STOREY_H - 0.5) / STOREY_H), sHi = Math.floor((bodyHi + 1.5) / STOREY_H);

      const pushStorey = (s, checkOnly) => {
        const yb = s * STOREY_H;
        const bcx = Math.floor(wx), bcz = Math.floor(wz);
        let moved = false;
        for (let j = bcz - 1; j <= bcz + 1; j++) for (let i = bcx - 1; i <= bcx + 1; i++) {
          if (i < 0 || j < 0 || i >= WW || j >= WW) continue;
          const c = slotAt(s, i, j), src = c.src, k = c.k, n = src.segN[k];
          if (!n || !src.seg) continue;
          const seg = src.seg, segLean = src.segLean, open = src.open, ce = src.ce, fl = src.fl;
          const cellTop = yb + ((open[k] & OPEN_UP) ? STOREY_H : ce[k]);
          const cellBot = yb + ((open[k] & OPEN_DN) ? 0 : fl[k]);
          for (let q = 0; q < n; q++) {
            const o = k * SEG_STRIDE + q * 4;
            const l = segLean[o];
            let lo, hi, kx = 0, kz = 0, y0w = 0;
            if (l === -1) {
              lo = Math.max(cellBot, riserLo);
              hi = Math.min(cellTop, bodyHi);
              if (hi <= lo + 1e-6) continue;
            } else {
              const y1l = segLean[o + 1];
              if (y1l - l <= 1e-6) continue; // horizontal cap — not a vertical push wall
              y0w = yb + l;
              const y1w = yb + y1l;
              lo = Math.max(y0w, bodyLo);
              hi = Math.min(y1w, bodyHi);
              if (hi <= lo + 1e-6) continue;
              kx = segLean[o + 2]; kz = segLean[o + 3];
            }
            const x0b = i + seg[o], z0b = j + seg[o + 1], x1b = i + seg[o + 2], z1b = j + seg[o + 3];
            const steps = kx || kz ? Math.max(1, Math.min(8, Math.ceil((hi - lo) / 0.25))) : 0;
            for (let s = 0; s <= steps; s++) {
              const shift = steps ? lo + (hi - lo) * s / steps - y0w : 0;
              const x0 = x0b + kx * shift, z0 = z0b + kz * shift, x1 = x1b + kx * shift, z1 = z1b + kz * shift;
              const ex = x1 - x0, ez = z1 - z0, len2 = ex * ex + ez * ez;
              if (!len2) continue;
              let t = ((wx - x0) * ex + (wz - z0) * ez) / len2;
              t = t < 0 ? 0 : t > 1 ? 1 : t;
              const px = x0 + ex * t, pz = z0 + ez * t;
              const dx = wx - px, dz = wz - pz, d = Math.hypot(dx, dz);
              if (checkOnly) {
                if (d < r - 0.02) return true;
              } else {
                if (d >= r || d < 1e-9) continue;
                const push = r - d;
                wx += dx / d * push; wz += dz / d * push; moved = true;
              }
            }
          }
        }
        return moved;
      };

      for (let pass = 0; pass < 3; pass++) {
        let moved = false;
        for (let s = sLo; s <= sHi; s++) if (pushStorey(s, false)) moved = true;
        if (!moved) break;
      }
      let overlap = 0;
      for (let s = sLo; s <= sHi && !overlap; s++) if (pushStorey(s, true)) overlap = 1;
      return [wx + windowState.wox, wz + windowState.woz, overlap];
    }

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

    // Pushes a body circle (world x, z, radius r, standing y0..y1 in world metres) out of fittings
    // (guardrails, ladder rails, wooden handrails) on every storey that reaches that height.
    function propPush(x, z, r, y0, y1) {
      let wx = x - windowState.wox, wz = z - windowState.woz;
      const cx = Math.floor(wx), cz = Math.floor(wz);
      const sLo = Math.ceil((y0 - STOREY_H - 1.5) / STOREY_H), sHi = Math.floor((y1 + 1.5) / STOREY_H);
      for (let pass = 0; pass < 2; pass++) {
        let moved = false;
        for (let s = sLo; s <= sHi; s++) {
          const yb = s * STOREY_H;
          for (let j = cz - 1; j <= cz + 1; j++) for (let i = cx - 1; i <= cx + 1; i++) {
            if (i < 0 || j < 0 || i >= WW || j >= WW) continue;
            const c = slotAt(s, i, j);
            const list = c.src.prop ? c.src.prop[c.k] : c.src.propCells ? c.src.propCells[c.k] : null;
            if (!list) continue;
            const ox = i - i % CS, oz = j - j % CS;
            for (const b of list) {
              const x0 = ox + b.x0, x1 = ox + b.x1, z0 = oz + b.z0, z1 = oz + b.z1;
              const px = wx < x0 ? x0 : wx > x1 ? x1 : wx, pz = wz < z0 ? z0 : wz > z1 ? z1 : wz;
              const bot = yb + b.y0 + b.gx * (px - x0) + b.gz * (pz - z0);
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
        }
        if (!moved) break;
      }
      return [wx + windowState.wox, wz + windowState.woz];
    }

    const hasSeg = (x, z) => {
      const i = Math.floor(x) - windowState.wox, j = Math.floor(z) - windowState.woz;
      if (i >= 0 && j >= 0 && i < WW && j < WW) return wSegN[j * WW + i] !== 0;
      const cx = Math.floor(x / CS), cz = Math.floor(z / CS);
      return chunk(cx, cz).segN[(z - cz * CS) * CS + x - cx * CS] !== 0;
    };

    // Fast check whether any bounded hanging slab (crouch-under wall / low soffit) overlaps
    // the body's upper span [feetY + 0.5 .. feetY + h] within radius r.
    function overheadBlocked(x, z, r, feetY, h) {
      const wx = x - windowState.wox, wz = z - windowState.woz;
      const bcx = Math.floor(wx), bcz = Math.floor(wz);
      const bodyLo = feetY + 0.5, bodyHi = feetY + h;
      const sLo = Math.floor(bodyLo / STOREY_H), sHi = Math.floor(bodyHi / STOREY_H);
      for (let s = sLo; s <= sHi; s++) {
        const yb = s * STOREY_H;
        for (let j = bcz - 1; j <= bcz + 1; j++) for (let i = bcx - 1; i <= bcx + 1; i++) {
          if (i < 0 || j < 0 || i >= WW || j >= WW) continue;
          const c = slotAt(s, i, j), src = c.src, k = c.k;
          // A loaded layer counts hanging segments in `bounded`; a bare chunk in `boundedN`, made only when it has any.
          const hung = src.bounded || src.boundedN;
          if (!hung || !hung[k] || !src.seg) continue;
          const n = src.segN[k], seg = src.seg, segLean = src.segLean;
          for (let q = 0; q < n; q++) {
            const o = k * SEG_STRIDE + q * 4;
            const y0l = segLean[o];
            if (y0l <= 0.1) continue; // only hanging slabs (y0 above floor)
            const y1l = segLean[o + 1];
            if (y1l - y0l <= 1e-6) continue;
            if (yb + y0l >= bodyHi || yb + y1l <= bodyLo) continue;
            const x0 = i + seg[o], z0 = j + seg[o + 1], x1 = i + seg[o + 2], z1 = j + seg[o + 3];
            const ex = x1 - x0, ez = z1 - z0, len2 = ex * ex + ez * ez;
            if (!len2) continue;
            let t = ((wx - x0) * ex + (wz - z0) * ez) / len2;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            const dx = wx - (x0 + ex * t), dz = wz - (z0 + ez * t);
            if (dx * dx + dz * dz < r * r) return true;
          }
        }
      }
      return false;
    }

    Object.assign(S, { isSolid, supportAt, floorAt, lampFieldAt, ceilAt, floorSlope, tiltedAt, segBlocks,
      segPush, overheadBlocked, propPush, visible, visible3, hasSeg });
  }
  (root.Level0Parts || (root.Level0Parts = {}))['06-queries'] = install;
})(window);
