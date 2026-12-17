'use strict';

// Camera, rays and shading. Path flags stay local to the render loops;
// origin and version are only read before tracing.
(function (root) {
  function install(S) {
    const { CEIL, MAX_DIST, SEG_STRIDE, WW, STACK_N, CENTER_LI, wLayers, wSolid, wLamp, wVar, wTint,
      wCe, wFl, wFlGx, wFlGz, wCeGx, wCeGz, wOpen, wSegN, wSeg, wSegLean, wBounded, wProp, wMood,
      wLight, wFloor, windowState, CARPET, CEILING, STAIN_N, stain, sampleMap, TONE, FOG,
      WALLS, FLOORS, DADOS, CEILS, CEIL_KIND, FIXTURE, SKIRT_H, SKIRT_RGB, DADO_H, GLOSS,
      LAMP_TINT, TINT_LUT, FOG_RES, FOG_N, FOG_LUT, VAR_CARPET, VAR_CEIL, CS,
      FIG, drawFigures, figureFloor } = S;
    const { STOREY_H, OPEN_UP, OPEN_DN, OPEN_PLENUM, STAIR, STAIR_RISE, WATER, WATER_Y } = S.Arch.level0;
    const pool = S.Arch.BIOMES.findIndex(row => row.id === 'pool');
    let activeLayer = wLayers[CENTER_LI];
    // View distance: rays stop here (the HUD's View distance setting, at most MAX_DIST).
    let maxDist = MAX_DIST;
    const setRayReach = (d) => { maxDist = Math.min(MAX_DIST, Math.max(8, d)); };
    // Distance along the ray of what each pixel shows, metres: people (11-figures.js) draw
    // after the world and hide behind whatever is nearer.
    let zb = null;

    const CEIL_EVENTS = 32;   // ceiling/floor span events per column (per-cell terraces/room steps)
    // A sloped plane meets its neighbour to within float32 rounding of its gradient: a step under
    // SEAM metres is the same surface, so a ray reaching it there hits that floor or ceiling
    // rather than a hairline face, and a ray rounded past both planes still hits one.
    const SEAM = 1e-5;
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
    let wHasProp = false;
    let colFallbacks = 0;

    // Recompute the path flags from the whole window after a shift + partial copy. A stale
    // "true" would only cost a slower path; a stale "false" could miss a ceiling, so this is
    // a full scan rather than a conservative OR.
    function windowFlags() {
      wHasCe = false; wHasFl = false; wHasLean = false; wHasSeg = false; wHasSlope = false; wMoodAny = false;
      wHasTint = false; wHasProp = false;
      for (const layer of wLayers) if (layer.loaded) cacheTintRows(layer);
      for (let i = 0; i < WW * WW; i++) {
        if (wCe[i] !== CEIL) wHasCe = true;
        if (wFl[i] !== 0) wHasFl = true;
        if (wFlGx[i] || wFlGz[i] || wCeGx[i] || wCeGz[i]) wHasSlope = true;
        if (wMood[i] !== 1) wMoodAny = true;
        if (wTint[i]) wHasTint = true;
        if (wProp[i] !== null) wHasProp = true;
        if (wSegN[i]) {
          wHasSeg = true;
          const o = i * SEG_STRIDE;
          if (!wBounded[i]) for (let q = 0; q < wSegN[i] * 4; q += 4) if (wSegLean[o + q] !== -1) { wHasLean = true; break; }
        }
      }
    }
    const hasWindowSegs = () => wHasSeg;
    const hasWindowLean = () => wHasLean;
    const hasWindowTint = () => wHasTint;

    // Cache the nearest palette row per layer. Only cells touching a mixed
    // square need the four-centre lookup. This also keeps the depth haze
    // seam stable when the last coloured lamp leaves the window.
    function cacheTintRows(layer) {
      const { tint, tintRows, finF, vari } = layer;
      layer.hasGloss = false;
      for (let i = 0; i < tint.length; i++) {
        tintRows[i] = TINT_LUT[tint[i]];
        if (GLOSS[finF[i] & 127] || vari[i] === WATER) layer.hasGloss = true;
      }
      for (let z = 0; z < WW - 1; z++) for (let x = 0; x < WW - 1; x++) {
        const k = z * WW + x;
        const a = tint[k], b = tint[k+1], c = tint[k+WW], d = tint[k+WW+1];
        if (!a || !b || !c || !d || (a === b && a === c && a === d)) continue;
        tintRows[k] = tintRows[k+1] = tintRows[k+WW] = tintRows[k+WW+1] = null;
      }
    }
    function tintAt(x, z) {
      if (!wHasTint && !windowState.hasStack) return TINT_LUT[0];
      const ix = Math.min(WW - 1, Math.max(0, x | 0)), iz = Math.min(WW - 1, Math.max(0, z | 0));
      return activeLayer.tintRows[iz * WW + ix] || blendTint(x, z);
    }

    // Shaders consume the whole row before the next lookup. Blend lamp and haze
    // together between cell centres, but never bleed a deep tint into the tour.
    const mixedTint = new Float32Array(6);
    function blendTint(x, z) {
      const gx = Math.min(WW - 1, Math.max(0, x - 0.5)), gz = Math.min(WW - 1, Math.max(0, z - 0.5));
      const ix = Math.min(WW - 2, gx | 0), iz = Math.min(WW - 2, gz | 0);
      const t = activeLayer.tint, k = iz * WW + ix;
      const a = t[k], b = t[k+1], c = t[k+WW], d = t[k+WW+1];
      if (a === b && a === c && a === d) return TINT_LUT[a];
      const fx = gx - ix, fz = gz - iz;
      if (!a || !b || !c || !d) return TINT_LUT[fz < 0.5 ? (fx < 0.5 ? a : b) : (fx < 0.5 ? c : d)];
      const A = TINT_LUT[a], B = TINT_LUT[b], C = TINT_LUT[c], D = TINT_LUT[d];
      for (let i = 0; i < 6; i++) {
        const near = A[i] + (B[i] - A[i]) * fx, far = C[i] + (D[i] - C[i]) * fx;
        mixedTint[i] = near + (far - near) * fz;
      }
      return mixedTint;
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
        w, h, img, px: new Uint32Array(img.data.buffer), vx, vy, depth: new Float32Array(w * h),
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
      };
    }

    // The room facing a shared wall supplies its finish, not the chunk that
    // owns the seam. Offset along the normal only, even for grazing rays.
    function wallFinish(x, z, side, dx, dz) {
      if (!wHasTint && !windowState.hasStack) return 0;
      const normal = side ? z : x;
      if (side === 0) x += dx > 0 ? -0.01 : 0.01;
      else z += dz > 0 ? -0.01 : 0.01;
      if (x < 0 || z < 0 || x >= WW || z >= WW) return 0;
      const k = (z | 0) * WW + (x | 0), f = activeLayer.finW[k];
      // North/west seam caps run 0.0015..0.3015 m inside the owner.
      // When its room is classic, wrap the other room's finish round the
      // exposed tip. The two long faces still dress independently.
      const along = side ? x : z;
      if (!f && Math.abs(normal - Math.round(normal)) < 0.001) {
        const stride = side ? 1 : WW, a = along % CS;
        if (along >= CS && a < 0.302) return activeLayer.finW[k - stride];
        // A legacy solid-cell jamb is a whole metre deep, on either side
        // of the seam. Wrap only its return, never the next wall behind it.
        if (a < 1 && along >= CS || a >= CS - 1 && along < WW - 1) {
          const inside = k + (side ? WW * Math.sign(dz) : Math.sign(dx));
          if (activeLayer.solid[inside]) return activeLayer.finW[k + (a < 1 ? -stride : stride)] || 0;
        }
      }
      return f;
    }

    // Grid finishes use continuous room coordinates, not the rounded wallpaper
    // column. The dado follows the foot but courses stay level across corners,
    // sloping ceilings and steps. Filter a wider footprint at grazing angles.
    const wallRGB = new Float64Array(3);
    function sampleJoints(wall, hx, y, hz, side, dx, dz, len, foot) {
      const facing = Math.max(0.1, Math.abs(side ? dz : dx) / len);
      const level = Math.min(6, Math.max(0, Math.log2(foot * 128 / Math.sqrt(facing)) + 0.5 | 0));
      const n = 64 >> level, m = n - 1, tex = wall.mips[level];
      const u = (side ? hx : hz) * (2*n) - 0.5, v = (CEIL - y) * (2*n) - 0.5;
      const x = Math.floor(u), z = Math.floor(v), fx = u-x, fz = v-z;
      const a = (z & m)*n, b = ((z+1) & m)*n, l = x & m, r = (x+1) & m;
      for (let c = 0; c < 3; c++) {
        const near = tex[3*(a+l)+c] * (1-fx) + tex[3*(a+r)+c] * fx;
        const far = tex[3*(b+l)+c] * (1-fx) + tex[3*(b+r)+c] * fx;
        wallRGB[c] = near + (far - near) * fz;
      }
    }

    // Trace the mirror before entering shade, with the primary hit already
    // in locals. Only primary floor hits dispatch here; the reflected hit
    // writes linear light without depth, grain, vignette or a second bounce.
    const mirror = { px: new Float64Array(3), vx: [1], vy: [1] };
    let reflecting = false;
    function shadeFloor(out, p, px, py, rowV, vxp, t, len, dy, ex, ey, ez, dx, dz, invF) {
      const layer = activeLayer, x = ex + dx*t, z = ez + dz*t, y = ey + dy*t;
      const k = (z | 0)*WW + (x | 0);
      const wet = layer.vari[k] === WATER || (layer.vari[k] === STAIR && layer.finC[k] === pool &&
        Math.abs(y - WATER_Y) < 1e-6);
      const gloss = wet ? 1 : GLOSS[layer.finF[k] & 127];
      let weight = 0;
      if (gloss && t*len < 14) {
        reflecting = true;
        // Break exact x/z corner ties consistently across window shifts.
        renderVolumePixel(mirror, 0, 0, 0, x + 1e-8, y + layer.yBase + 0.001, z, dx, -dy, dz, len,
          maxDist / len, invF, layer.storey - windowState.ws + CENTER_LI);
        reflecting = false;
        activeLayer = layer;
        const grazing = 1 - Math.abs(dy)/len;
        weight = (wet ? 0.03 + 0.94*grazing*grazing : gloss * (0.25 + 0.75*grazing**3)) *
          Math.min(1, (14 - t*len)/4);
      }
      shade(out, p, px, py, rowV, vxp, 1, t, len, dy, ex, ey, ez, dx, dz, invF, 0, 0, 0, 0, weight, wet);
    }

    // Snell's law preserves the horizontal components if the underwater
    // direction is scaled to n*len. Start just under the surface so the
    // short trace stops on the actual pier, rim, tread or bed, not water.
    const submerged = new Float64Array(11);
    function underwater(x, z, dx, dy, dz, len, foot) {
      const layer = activeLayer, down = Math.sqrt((1.33**2 - 1)*len*len + dy*dy);
      traceVolume(x, layer.yBase + WATER_Y - 1e-6, z, dx, -down, dz, 0.5/down,
        submerged, layer.storey - windowState.ws + CENTER_LI);
      activeLayer = layer;
      const t = submerged[1], depth = t*down, u = x + t*dx, v = z + t*dz;
      const path = 1.33*len*t;
      if (submerged[0] === 1) {
        const bed = FLOORS[pool];
        const chip = bed.tex[3 * (((v * 16 | 0) & 31) * 32 + ((u * 16 | 0) & 31))];
        const joint = bed.thread[((v * 64 | 0) & 127) * 128 + ((u * 64 | 0) & 127)];
        const detail = foot * 64 / Math.max(0.15, -dy/len);
        const tile = 1 + joint / Math.max(1, detail) + (chip / bed.mean[0] - 1) / Math.max(1, detail * 0.25);
        wallRGB[0] = 0.45*tile; wallRGB[1] = 0.70*tile; wallRGB[2] = 0.82*tile;
      } else {
        sampleJoints(DADOS[pool], u, WATER_Y - depth, v, submerged[4], dx, dz, 1.33*len, foot);
      }
      // Light has crossed the water twice: down to the tile and back
      // towards the eye. The red end of the spectrum disappears first.
      const travel = path + depth;
      wallRGB[0] *= 0.66 * Math.exp(-3.6*travel);
      wallRGB[1] *= 0.85 * Math.exp(-1.3*travel);
      wallRGB[2] *= 0.94 * Math.exp(-1.1*travel);
      return submerged[0] !== 1;
    }
    // One shading routine for both paths. Writes the final colour of pixel p.
    // hit: 0 none (fog), 1 floor, 2 ceiling, 3 wall. For walls, litW/snW/uIdx/side come
    // from the column (fast path) or are computed by the caller (per-pixel path).
    // Non-default wall spans already go to shadeFace. Use the two former
    // height slots for the mirror weight and water flag, keeping the hot
    // calls at the original arity, without an argument adapter per pixel.
    function shade(out, p, px, py, rowV, vxp, hit, t, len, dy, ex, ey, ez, dx, dz, invF, litW, snW, uIdx, side, weight, wet) {
      let r, g, b;
      const dist = t * len;
      if (hit === 0) {
        const tn = wHasTint ? tintAt(ex, ez) : null;
        r = tn ? tn[3] : FOG[0]; g = tn ? tn[4] : FOG[1]; b = tn ? tn[5] : FOG[2];
      } else {
        const foot = dist * invF; // metres covered by one pixel
        const hx = ex + dx * t, hz = ez + dz * t;
        let tn = wHasTint ? tintAt(hx, hz) : null;
        let tex = null, idx = 0, mean = null, detail = 0, lit;
        if (hit === 3) {
          let wall;
          // The facing room also supplies the wall's light. Haze can
          // blend through a doorway, but not through an opaque partition.
          if (tn === mixedTint) {
            tn = tintAt(hx - (side ? 0 : 0.5*Math.sign(dx)), hz - (side ? 0.5*Math.sign(dz) : 0));
          }
          let v = ey + dy * t; if (v < 0) v = 0; else if (v > CEIL) v = CEIL;
          const vf = v / CEIL;
          let sh = (0.8 + 0.28 * vf) * (side === 0 ? 0.93 : 1);
          if (v < 0.35) sh *= 0.72 + 0.28 * (v / 0.35);
          lit = litW * sh * (1 - 0.22 * snW * (1 - vf));
          const f = wallFinish(hx, hz, side, dx, dz);
          if (v < SKIRT_H[f]) { r = SKIRT_RGB[3*f]; g = SKIRT_RGB[3*f+1]; b = SKIRT_RGB[3*f+2]; }
          else {
            wall = v < DADO_H[f] ? DADOS[f] : WALLS[f];
            idx = ((((CEIL - v) * 128) | 0) & 63) * 64 + uIdx;
          }
          if (wall) {
            if (wall.mips) {
              sampleJoints(wall, hx, ey + dy * t, hz, side, dx, dz, len, foot);
              r = wallRGB[0]; g = wallRGB[1]; b = wallRGB[2];
            } else {
              tex = wall.tex; mean = wall.mean; detail = foot * 128;
            }
          }
          if (wHasProp || activeLayer.hasProp) lit *= propShadow(hx, ey + dy * t, hz, side, dx, dz);
        } else {
          const ix = Math.floor(hx), iz = Math.floor(hz);
          const cell = (iz >= 0 && ix >= 0 && iz < WW && ix < WW) ? iz * WW + ix : -1;
          const vv = cell >= 0 ? activeLayer.vari[cell] : 0;
          const deep = tn && tn !== TINT_LUT[0];
          if (hit === 1) {
            lit = sampleMap(activeLayer.floor, hx, hz);
            if (!deep) {
              const sn = stain[((hz * 8 | 0) & 63) * STAIN_N + ((hx * 8 | 0) & 63)];
              lit *= 1 - 0.3 * sn;
            }
            if (vv === STAIR && !wet) {
              // A dark line at each nosing and in the crevice at the back of each tread, so the
              // treads read looking down. The foot of a flight has no nosing: its lowest tread
              // runs on level with the floor below it.
              const gx = activeLayer.flGx[cell], gz = activeLayer.flGz[cell];
              const P = activeLayer.fl[cell] + gx * (hx - ix) + gz * (hz - iz);
              const frac = P / STAIR_RISE - Math.floor(P / STAIR_RISE + 1e-6);
              const lx = ix - Math.sign(gx), lz = iz - Math.sign(gz);
              const low = lx >= 0 && lz >= 0 && lx < WW && lz < WW ? lz * WW + lx : -1;
              const atFoot = low >= 0 && activeLayer.vari[low] !== STAIR &&
                Math.abs(activeLayer.fl[low] - (P - frac * STAIR_RISE)) < 0.01;
              if (frac < 0.16 && !atFoot) lit *= 0.74 + 0.26 * (frac / 0.16);
              else if (frac > 0.84) lit *= 0.80 + 0.20 * ((1 - frac) / 0.16);
            }
            if (FIG.n) lit *= figureFloor(hx, hz);
            const fc = cell >= 0 ? activeLayer.finF[cell] : 0, fi = fc & 127;
            detail = foot * 64 / Math.max(0.15, -dy / len);
            if (wet) {
              const wall = underwater(hx, hz, dx, dy, dz, len, foot);
              r = wallRGB[0]; g = wallRGB[1]; b = wallRGB[2];
              // Tile bounce through the water keeps the bed legible in
              // shadow; the submerged wall faces away from the strips.
              lit = wall ? 0.06 + 0.38*lit : 0.21 + 0.78*lit;
            } else if (fi) {
              const rug = FLOORS[fi], u = fc & 128 ? hz : hx, v = fc & 128 ? hx : hz;
              tex = rug.tex; mean = rug.mean;
              lit *= 1 + rug.thread[((v * 64 | 0) & 127) * 128 + ((u * 64 | 0) & 127)] / Math.max(1, detail);
              idx = ((v * 16 | 0) & 31) * 32 + ((u * 16 | 0) & 31);
              detail *= 0.25;
            } else {
              tex = CARPET.tex; mean = CARPET.mean;
              if (vv === 1) { lit *= 0.9; idx = (((hz + VAR_CARPET[1]) * 64 | 0) & 31) * 32 + (((hx + VAR_CARPET[0]) * 64 | 0) & 31); }
              else idx = ((hz * 64 | 0) & 31) * 32 + ((hx * 64 | 0) & 31);
            }
          } else if (hit === 6) {
            // Matte painted coping. Use the local room field, not the brightest nearby side
            // of the wall: that pulled bright atrium light across the whole overlook sill.
            const topCap = dy < 0;
            const cLit = (sampleMap(activeLayer.light, hx, hz) +
              sampleMap(activeLayer.light, hx + 0.35, hz) +
              sampleMap(activeLayer.light, hx - 0.35, hz) +
              sampleMap(activeLayer.light, hx, hz + 0.35) +
              sampleMap(activeLayer.light, hx, hz - 0.35)) * 0.2;
            lit = (topCap ? 1 : 0.72) * cLit;
            const cap = WALLS[cell >= 0 ? activeLayer.finW[cell] : 0].mean;
            if (!topCap && hangingScreen(cell, ey + dy*t)) {
              r = 0.025; g = 0.027; b = 0.030;
            } else {
              r = cap[0]; g = cap[1]; b = cap[2];
            }
          } else {
            const lk = cell >= 0 ? activeLayer.lamp[cell] : 0;
            const fc = cell >= 0 ? activeLayer.finC[cell] : 0, fixture = FIXTURE[fc];
            const halfWidth = fixture === 2 ? 0.06 : 0.27;
            const ox = hx - ix - 0.5, oz = hz - iz - 0.5;
            const ax = ox < 0 ? -ox : ox, az = oz < 0 ? -oz : oz;
            // Deep tiles pick up room bounce, not the carpet's contact shadow. Above a waist-high
            // parapet (bounded cell), sample the open room light around the parapet so it never
            // casts an upside-down shadow bar onto the ceiling 1.6 m above it.
            // Ordinary ceilings use the floor map below, never the bounce map.
            let cMap = deep ? sampleMap(activeLayer.light, hx, hz) : 0;
            if (deep && cell >= 0 && activeLayer.bounded[cell]) {
              cMap = Math.max(cMap,
                sampleMap(activeLayer.light, hx + 0.35, hz),
                sampleMap(activeLayer.light, hx - 0.35, hz),
                sampleMap(activeLayer.light, hx, hz + 0.35),
                sampleMap(activeLayer.light, hx, hz - 0.35));
            }
            lit = deep ? 0.24 + 0.67 * cMap : 0.27 + 0.5 * sampleMap(activeLayer.floor, hx, hz);
            // Plaster picks up diffuse room light, not a sharp projection of
            // the occlusion at floor level on the far side of a pillar.
            if (fixture === 1) lit = 0.20 + 0.30 * cMap;
            if (!deep && wMoodAny) { const mm = activeLayer.mood[cell]; if (mm > 0) lit *= mm; }
            if (deep && cell >= 0 && activeLayer.ce[cell] >= CEIL + 0.45 && !(activeLayer.open[cell] & OPEN_UP)) {
              // Missing acoustic ceiling tile exposing the dark overhead structural plenum.
              const jp = ((hx * 1.25) % 1 + 1) % 1;
              const joist = jp < 0.08 || jp > 0.92 ? 0.68 : 1;
              r = 0.085 * joist; g = 0.08 * joist; b = 0.068 * joist;
              lit = 0.14 + 0.42 * cMap;
            } else if (fixture === 1 && lk && ax * ax + az * az < 0.0121) {
              const glow = lk === 2 ? 0 : lk === 3 ? 0.31 : 0.95;
              const radius = Math.sqrt(ax*ax + az*az);
              const width = Math.min(0.045, foot / Math.max(0.15, dy / len));
              const lens = Math.max(0, Math.min(1, (0.082 - radius) / width + 0.5));
              const e = 0.07 + 0.32 * lit + lens * (0.07 + 0.35 * lit + glow);
              r = e; g = e * 1.048; b = e * 1.082; lit = 1;
            } else if (deep && fixture !== 1 && lk && ax < halfWidth && az < 0.47) {
              const edge = Math.min(halfWidth - ax, 0.47 - az);
              const facing = Math.max(0.15, dy / len);
              let e;
              if (edge < 0.025) {
                // Painted metal folded around the diffuser, with a dark inner rebate.
                const trim = Math.min(1, 0.01 * facing / foot);
                const rim = 0.09 + 0.73 * lit;
                e = rim - trim * (edge < 0.005 ? 0.09 + 0.36 * lit : edge > 0.019 ? 0.09 + 0.29 * lit : 0);
              } else {
                const detail = Math.min(1, facing / (foot * 70));
                const prism = 0.045 * detail * Math.cos(ox * 185) * Math.cos(oz * 220);
                const frosted = (0.09 + 0.64 * lit) * (1 - 1.3 * ax * ax - 0.36 * az * az + prism);
                const tubes = 1 - 18 * (ax - 0.105) ** 2 - 0.94 * az * az;
                const glow = lk === 2 ? 0 : lk === 3 ? 0.31 : 0.74;
                e = frosted + glow * (tubes + prism * 0.65);
              }
              r = e; g = e * 1.048; b = e * 1.082; lit = 1;
            } else if (fixture !== 1 && lk && ax < halfWidth && az < 0.47) {
              if (ax > (fixture === 2 ? 0.03 : 0.24) || az > 0.44) { r = g = b = 0.55; lit = 0.5 + lit * 0.5; }
              else if (lk === 1 || lk === 4) {
                // Prismatic diffuser over two tubes.
                const e = 2.6 * (0.9 + 0.1 * Math.cos(ox * 23));
                r = (tn ? tn[0] : LAMP_TINT[0]) * e; g = (tn ? tn[1] : LAMP_TINT[1]) * e; b = (tn ? tn[2] : LAMP_TINT[2]) * e; lit = 1;
              } else if (lk === 3) {
                const e = 1.3 * (0.9 + 0.1 * Math.cos(ox * 23));
                r = (tn ? tn[0] : LAMP_TINT[0]) * e; g = (tn ? tn[1] : LAMP_TINT[1]) * e; b = (tn ? tn[2] : LAMP_TINT[2]) * e; lit = 1;
              } else { r = 0.44; g = 0.44; b = 0.4; }
            } else {
              if (fixture && lk && lk !== 2) {
                const halo = lk === 3 ? 0.35 : 1;
                if (fixture === 1) lit += halo * 0.46 * Math.exp(-24 * (ax*ax + az*az));
                else lit += halo * 1.65 * Math.exp(-37 * ax*ax) * (1 - 4 * az*az);
              } else if (!deep && !fixture && (lk === 1 || lk === 4)) {
                // Soft halo around a lit panel.
                const qx = ax > 0.27 ? ax - 0.27 : 0, qz = az > 0.47 ? az - 0.47 : 0;
                lit += 0.55 * Math.exp(-(qx * qx + qz * qz) * 70);
              } else if (!deep && !fixture && lk === 3) {
                const qx = ax > 0.27 ? ax - 0.27 : 0, qz = az > 0.47 ? az - 0.47 : 0;
                lit += 0.25 * Math.exp(-(qx * qx + qz * qz) * 70);
              }
              const ceiling = CEILS[fc];
              tex = ceiling.tex; mean = ceiling.mean;
              // A metre of roof carries two joists and a pipe. Keep the
              // runs continuous across cells with displaced acoustic tiles.
              const scale = CEIL_KIND[fc] === 3 ? 32 : 64;
              if (vv === 2 && !CEIL_KIND[fc]) {
                idx = (((hz + VAR_CEIL[1]) * 64 | 0) & 31) * 32 + (((hx + VAR_CEIL[0]) * 64 | 0) & 31);
              } else {
                idx = ((hz * scale | 0) & 31) * 32 + ((hx * scale | 0) & 31);
              }
              detail = foot * scale / Math.max(0.15, dy / len);
              if (hit === 6) lit *= 0.78;   // a horizontal face without a light fixture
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
          if (tex === CEILING.tex && tn && tn !== TINT_LUT[0]) {
            // Cream acoustic tiles: warmer than the diffuser but paler than the wallpaper.
            g *= 1.055;
            b *= 1.12;
          }
        }
        r *= lit * (tn ? tn[0] : LAMP_TINT[0]); g *= lit * (tn ? tn[1] : LAMP_TINT[1]); b *= lit * (tn ? tn[2] : LAMP_TINT[2]);
        let fi = (dist * FOG_RES) | 0; if (fi > FOG_N - 1) fi = FOG_N - 1;
        const fog = FOG_LUT[fi];
        const fR = tn ? tn[3] : FOG[0], fG = tn ? tn[4] : FOG[1], fB = tn ? tn[5] : FOG[2];
        if (weight) {
          r += (mirror.px[0] - r) * weight;
          g += (mirror.px[1] - g) * weight;
          b += (mirror.px[2] - b) * weight;
        }
        r = fR + (r - fR) * fog;
        g = fG + (g - fG) * fog;
        b = fB + (b - fB) * fog;
      }
      if (reflecting) { out[0] = r; out[1] = g; out[2] = b; return; }
      const vig = vxp * rowV;
      // Static ordered grain to break banding; it never animates.
      const n = (((px * 73 + py * 151) ^ (px * py)) & 7) * 0.004 - 0.014;
      let ri = ((r * vig + n) * 256) | 0, gi = ((g * vig + n) * 256) | 0, bi = ((b * vig + n) * 256) | 0;
      if (ri > 1023) ri = 1023; else if (ri < 0) ri = 0;
      if (gi > 1023) gi = 1023; else if (gi < 0) gi = 0;
      if (bi > 1023) bi = 1023; else if (bi < 0) bi = 0;
      out[p] = 0xff000000 | (TONE[bi] << 16) | (TONE[gi] << 8) | TONE[ri];
      zb[p] = dist;
    }

    // Wall data at a hit: light sampled just in front of the wall, stain, texture column.
    function wallAt(hx, hz, side, stepX, stepZ, res, i) {
      const lx = side === 0 ? hx - stepX * 0.3 : hx, lz = side === 0 ? hz : hz - stepZ * 0.3;
      res.colLit[i] = sampleMap(activeLayer.light, lx, lz);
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
      if (!fast) { renderPixels(target, eye, M, y0, y1, kf, lens); return false; }
      zb = target.depth;
      renderColumns(target, eye, M, y0, y1, kf, lens);
      if (FIG.n) drawFigures(target, eye, M, y0, y1, kf, lens);
      return true;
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
          const tLimit = maxDist / Math.sqrt(h2c);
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
          const lim = maxDist / len;
          if (tw < lim) {
            const hy = ey + sy * tw;
            if (hy >= 0 && hy <= CEIL) {
              shade(out, p, px, py, rowV, vx[px], 3, tw, len, sy, ex, ey, ez, colDx[px], colDz[px], invF, colLit[px], colSn[px], colU[px], colSide[px], 0, false);
              continue;
            }
          }
          if (tFloor < lim && activeLayer.hasGloss) shadeFloor(out, p, px, py, rowV, vx[px], tFloor, len, sy, ex, ey, ez, colDx[px], colDz[px], invF);
          else if (tFloor < lim) shade(out, p, px, py, rowV, vx[px], 1, tFloor, len, sy, ex, ey, ez, colDx[px], colDz[px], invF, 0, 0, 0, 0, 0, false);
          else if (tCeil < lim) shade(out, p, px, py, rowV, vx[px], 2, tCeil, len, sy, ex, ey, ez, colDx[px], colDz[px], invF, 0, 0, 0, 0, 0, false);
          else shade(out, p, px, py, rowV, vx[px], 0, lim, len, sy, ex, ey, ez, 0, 0, invF, 0, 0, 0, 0, 0, false);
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
          let tLimit = maxDist / len, plane = 0;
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
            shade(out, p, px, py, rowV, vx[px], 3, t, len, dy, ex, ey, ez, dx, dz, invF, tmpW.colLit[0], tmpW.colSn[0], tmpW.colU[0], side, 0, false);
          } else if (hit === 1 && activeLayer.hasGloss) shadeFloor(out, p, px, py, rowV, vx[px], t, len, dy, ex, ey, ez, dx, dz, invF);
          else shade(out, p, px, py, rowV, vx[px], hit, t, len, dy, ex, ey, ez, dx, dz, invF, 0, 0, 0, 0, 0, false);
        }
      }
    }

    // The default window takes the original loops without per-cell height checks.
    function renderColumns(T, eye, M, y0, y1, kf, lens = 0) {
      activeLayer = wLayers[CENTER_LI];
      if (wHasLean) return renderVolumePixels(T, eye, M, y0, y1, kf, lens);
      if (!wHasCe && !wHasFl && !wHasSlope && !wHasSeg && !wHasProp && !windowState.hasStack) return renderFlatColumns(T, eye, M, y0, y1, kf, lens);
      renderSpanColumns(T, eye, M, y0, y1, kf, lens);
    }
    function renderPixels(T, eye, M, y0, y1, kf, lens = 0) {
      zb = T.depth;
      activeLayer = wLayers[CENTER_LI];
      if (!wHasCe && !wHasFl && !wHasSlope && !wHasSeg && !wHasProp && !windowState.hasStack) renderFlatPixels(T, eye, M, y0, y1, kf, lens);
      else renderVolumePixels(T, eye, M, y0, y1, kf, lens);
      if (FIG.n) drawFigures(T, eye, M, y0, y1, kf, lens);
    }

    // Vertical ceiling transitions use face-relative texture coordinates. Shallow
    // edges are ceiling tile; deeper drops are wallpaper, never a smeared baseboard.
    // Crouch screens have a distinct clearance. Don't blacken eye slots,
    // floor slots or full-height walls continuing over a stair opening.
    function hangingScreen(k, bottom) {
      if (bottom < 1.24 || bottom > 1.43 || k < 0) return false;
      const { finW, finF } = activeLayer;
      if (finW[k] || finF[k]) return true;
      const x = k % WW, z = k / WW | 0;
      return x > 0 && (finW[k-1] || finF[k-1]) || x+1 < WW && (finW[k+1] || finF[k+1]) ||
        z > 0 && (finW[k-WW] || finF[k-WW]) || z+1 < WW && (finW[k+WW] || finF[k+WW]);
    }

    // A wall in a stair cell has its foot (baseboard and contact shade) on the pitch line through
    // the nosings, skirt, rather than on each tread: one straight skirting board up the flight.
    // A bounded face that starts above the floor (boundedFoot), or a wall over an open-down cell,
    // passes skirt = -Infinity: no foot, and lit as the top of a wall, where the face under it
    // ends, so a wall running down through a storey line keeps one tone.
    function shadeFace(out, p, px, py, rowV, vxp, hit, t, len, dy, ex, ey, ez, dx, dz, invF, litW, snW, uIdx, side, bottom, top, skirt = NaN) {
      const y = ey + dy * t, v = Math.max(0, Math.min(top - bottom, y - bottom));
      const span = top - bottom, vf = skirt === -Infinity ? 1 : v / span, foot = t * len * invF, yy = y - (skirt === skirt ? skirt : bottom);
      const hx = ex + dx * t, hz = ez + dz * t;
      // Tall floor transitions are walls. At the foot of a flight the first
      // two steps are short too: distinguish their side from the riser by
      // the direction of the gradient across the face.
      const f = hit === 3 || hit === 5 ? wallFinish(hx, hz, side, dx, dz) : 0;
      let edge = (hit === 4 || hit === 5) && span <= 0.35;
      let riser = CARPET;
      if (edge && hit === 5 && (wHasTint || windowState.hasStack)) {
        // A visible rise faces the lower cell. Only the stair-side test
        // needs the higher cell; its floor may be a different finish.
        const ox = side ? 0 : Math.sign(dx)*0.01, oz = side ? Math.sign(dz)*0.01 : 0;
        const high = Math.floor(hz + oz)*WW + Math.floor(hx + ox);
        const low = Math.floor(hz - oz)*WW + Math.floor(hx - ox);
        if (f && activeLayer.vari[high] === STAIR && (side ? activeLayer.flGx[high] : activeLayer.flGz[high])) edge = false;
        riser = FLOORS[activeLayer.finF[low] & 127];
      }
      const tex = edge ? (hit === 5 ? riser : CEILING) : yy >= SKIRT_H[f] && yy < DADO_H[f] ? DADOS[f] : WALLS[f];
      const idx = ((((top - y) * 128) | 0) & tex.mask) * tex.size + (uIdx & tex.mask);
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
      // Every wall face stands on a floor, whatever its height: a storey up or a sunken room
      // down shades its foot exactly as the ground floor does.
      if (hit === 3 && skirt === -Infinity && hangingScreen((hz | 0)*WW + (hx | 0), bottom)) {
        r = 0.025; g = 0.027; b = 0.030;
      } else if ((hit === 3 || hit === 5 && !edge) && yy < SKIRT_H[f]) {
        r = SKIRT_RGB[3*f]; g = SKIRT_RGB[3*f+1]; b = SKIRT_RGB[3*f+2];
      } else if (tex.mips) {
        sampleJoints(tex, hx, y, hz, side, dx, dz, len, foot);
        r = wallRGB[0]; g = wallRGB[1]; b = wallRGB[2];
      } else {
        const i = idx * 3;
        r = tex.mean[0] + (tex.tex[i] - tex.mean[0]) * k;
        g = tex.mean[1] + (tex.tex[i + 1] - tex.mean[1]) * k;
        b = tex.mean[2] + (tex.tex[i + 2] - tex.mean[2]) * k;
      }
      if ((hit === 3 || hit === 5 && !edge) && yy < 0.35) lit *= 0.72 + 0.28 * Math.max(0, yy) / 0.35;
      if (f === pool && bottom < WATER_Y && y >= WATER_Y && y < WATER_Y + 0.065) {
        // Dark wet grout just above the water, with a thin glint at contact.
        const line = Math.max(0, Math.min(1, (WATER_Y + 0.014 - y) / foot + 0.5));
        lit = 0.42 * lit + 0.52 * line;
      }
      // A fitting in front of the face (the ladder off its wall) shades it.
      if ((wHasProp || activeLayer.hasProp) && (hit === 3 || hit === 5)) lit *= propShadow(hx, y, hz, side, dx, dz);
      const tn = wHasTint || windowState.hasStack ? tintAt(hx, hz) : null;
      const lR = tn ? tn[0] : LAMP_TINT[0], lG = tn ? tn[1] : LAMP_TINT[1], lB = tn ? tn[2] : LAMP_TINT[2];
      if (hit === 4) {
        if (bottom >= CEIL - 0.02 && top >= CEIL + 0.45) {
          // The cut tile exposes a folded grid edge and recessed joists,
          // not a failed lamp. Keep the cavity darker than the ceiling.
          const along = side ? hx : hz;
          const frame = v < 0.04 || span - v < 0.03;
          const joint = Math.abs(along * 2 - Math.round(along * 2)) < 0.045;
          const trim = activeLayer.finC[(hz | 0)*WW + (hx | 0)] ? frame ? 1.5 : joint ? 0.72 : 0.25 : 0;
          const pShade = (0.14 + 0.48 * litW + trim) * (side === 0 ? 0.88 : 1);
          r = 0.13 * pShade * lR; g = 0.12 * pShade * lG; b = 0.10 * pShade * lB;
        } else {
          // Subdue the full return toward the ceiling's tile tone, not a stripe on each cell.
          // The silhouette itself remains stepped.
          const blend = edge ? 0.25 : 0.30;
          const tile = (0.27 + 0.5 * sampleMap(activeLayer.floor, hx, hz)) * blend;
          const face = lit * (1 - blend);
          r = (r * face + CEILING.mean[0] * tile) * lR;
          g = (g * face + CEILING.mean[1] * tile) * lG;
          b = (b * face + CEILING.mean[2] * tile) * lB;
        }
      } else {
        r *= lit * lR; g *= lit * lG; b *= lit * lB;
      }
      let fi = (t * len * FOG_RES) | 0; if (fi >= FOG_N) fi = FOG_N - 1;
      const fog = FOG_LUT[fi], vig = vxp * rowV;
      const fR = tn ? tn[3] : FOG[0], fG = tn ? tn[4] : FOG[1], fB = tn ? tn[5] : FOG[2];
      r = fR + (r - fR) * fog;
      g = fG + (g - fG) * fog;
      b = fB + (b - fB) * fog;
      if (reflecting) { out[0] = r; out[1] = g; out[2] = b; return; }
      const n = (((px * 73 + py * 151) ^ (px * py)) & 7) * 0.004 - 0.014;
      let ri = ((r * vig + n) * 256) | 0, gi = ((g * vig + n) * 256) | 0, bi = ((b * vig + n) * 256) | 0;
      ri = Math.max(0, Math.min(1023, ri)); gi = Math.max(0, Math.min(1023, gi)); bi = Math.max(0, Math.min(1023, bi));
      out[p] = 0xff000000 | (TONE[bi] << 16) | (TONE[gi] << 8) | TONE[ri];
      zb[p] = t * len;
    }

    // Thick built floor-slab & ceiling-plenum cross-section (hit === 8) exposed wherever an upper
    // floor is cut open over a lower storey (atrium rim, mezzanine edge, stairwell, floor drop):
    // carpet lip (top 5 cm) -> solid structural slab fascia (29 cm) -> metal soffit trim (4 cm) ->
    // recessed acoustic ceiling plenum cavity with joist rhythm (48 cm) -> ceiling grid T-bar (4 cm).
    function shadeSlabSection(out, p, px, py, rowV, vxp, t, len, dy, ex, ey, ez, dx, dz, side, bottom, top, plenum, upperLi) {
      const y = ey + dy * t, span = Math.max(0.05, top - bottom);
      const h = Math.max(0, Math.min(span, y - bottom));
      const hx = ex + dx * t, hz = ez + dz * t;
      const stepX = dx > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
      const lx = side === 0 ? hx - stepX * 0.3 : hx, lz = side === 0 ? hz : hz - stepZ * 0.3;
      const loLit = sampleMap(activeLayer.light, lx, lz);
      const upLayer = upperLi >= 0 && upperLi < STACK_N && wLayers[upperLi].loaded ? wLayers[upperLi] : null;
      const upLit = upLayer ? sampleMap(upLayer.light, lx, lz) : loLit;
      const blendY = Math.max(0, Math.min(1, h / span));
      let lit = (loLit * (1 - blendY) + upLit * blendY) * (side === 0 ? 0.93 : 1);
      const along = side === 0 ? hz : hx;
      let r, g, b;
      if (h > span - 0.055) {
        // Upper carpet edge / nosing lip meeting the opening
        const f = (h - (span - 0.055)) / 0.055;
        r = 0.44 + 0.14 * f; g = 0.37 + 0.12 * f; b = 0.21 + 0.06 * f;
        lit *= 0.85 + 0.15 * f;
      } else if (h >= span - 0.34) {
        // Thick structural slab edge / painted architectural fascia (warm cream-yellow)
        const f = (h - (span - 0.34)) / 0.285;
        const seam = Math.abs((along * 0.5) - Math.round(along * 0.5)) < 0.015 ? 0.93 : 1;
        const lipShadow = f > 0.82 ? 0.78 + 0.22 * (1 - (f - 0.82) / 0.18) : 1;
        r = 0.82 * seam; g = 0.76 * seam; b = 0.56 * seam;
        lit *= (0.86 + 0.16 * f) * lipShadow;
      } else if (h >= span - 0.38) {
        // Recessed shadow-line soffit channel under the structural slab.
        r = 0.22; g = 0.20; b = 0.17;
        lit *= 0.72;
      } else if (h >= 0.045) {
        // Ceiling plenum cavity (shown where cut open) vs finished bulkhead
        if (plenum) {
          const f = (h - 0.045) / Math.max(0.05, span - 0.425);
          // Subtle structural joists / hanger bays every 1.2 m inside the dark recessed plenum
          const bay = ((along / 1.2) % 1 + 1) % 1;
          const joist = bay < 0.09 ? 1.35 : 1.0;
          const cavity = 0.52 + 0.35 * (1 - f);
          r = 0.24 * joist; g = 0.22 * joist; b = 0.19 * joist;
          lit = (0.14 + 0.58 * loLit) * cavity * (side === 0 ? 0.92 : 1);
        } else {
          r = 0.76; g = 0.72; b = 0.58;
          lit *= 0.85;
        }
      } else {
        // Acoustic drop-ceiling metal T-bar edge trim where lower ceiling tiles terminate
        r = 0.68; g = 0.67; b = 0.62;
        lit = 0.22 + 0.65 * loLit;
      }
      const tn = tintAt(hx, hz);
      r *= lit * (tn ? tn[0] : LAMP_TINT[0]);
      g *= lit * (tn ? tn[1] : LAMP_TINT[1]);
      b *= lit * (tn ? tn[2] : LAMP_TINT[2]);
      let fi = (t * len * FOG_RES) | 0; if (fi >= FOG_N) fi = FOG_N - 1;
      const fog = FOG_LUT[fi], vig = vxp * rowV;
      const fR = tn ? tn[3] : FOG[0], fG = tn ? tn[4] : FOG[1], fB = tn ? tn[5] : FOG[2];
      r = fR + (r - fR) * fog; g = fG + (g - fG) * fog; b = fB + (b - fB) * fog;
      if (reflecting) { out[0] = r; out[1] = g; out[2] = b; return; }
      const n = (((px * 73 + py * 151) ^ (px * py)) & 7) * 0.004 - 0.014;
      let ri = ((r * vig + n) * 256) | 0, gi = ((g * vig + n) * 256) | 0, bi = ((b * vig + n) * 256) | 0;
      ri = Math.max(0, Math.min(1023, ri)); gi = Math.max(0, Math.min(1023, gi)); bi = Math.max(0, Math.min(1023, bi));
      out[p] = 0xff000000 | (TONE[bi] << 16) | (TONE[gi] << 8) | TONE[ri];
      zb[p] = t * len;
    }

    // [hit, t, face bottom, face top, side, tangent x, tangent z, segment kind, skirting, layerIdx,
    // over a void (a wall face in an open-down cell, 1)].
    // hit: 0 fog, 1 floor, 2 ceiling, 3 wall, 4 ceiling soffit, 5 floor riser, 7 fitting, 8 slab section.
    const volumeHit = new Float64Array(11);
    function traceVolume(ex, ey, ez, dx, dy, dz, limit, out, eyeLi) {
      if (windowState.hasStack) return traceVolumeStack(ex, ey, ez, dx, dy, dz, limit, out, eyeLi);
      activeLayer = wLayers[CENTER_LI];
      const yOff = activeLayer.yBase;
      const eyL = ey - yOff;
      let mx = Math.floor(ex), mz = Math.floor(ez), enter = 0;
      let k = mz * WW + mx;
      let fl = wFl[k], ce = wCe[k];
      const stepX = dx > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
      const ax = Math.abs(dx), az = Math.abs(dz);
      const tx = ax > 1e-12 ? 1 / ax : Infinity, tz = az > 1e-12 ? 1 / az : Infinity;
      let nx = ax > 1e-12 ? (dx > 0 ? mx + 1 - ex : ex - mx) * tx : Infinity;
      let nz = az > 1e-12 ? (dz > 0 ? mz + 1 - ez : ez - mz) * tz : Infinity;
      let hit = 0, t = limit, side = 0, bottom = fl, top = ce;
      out[5] = 0; out[6] = 0; out[7] = 0; out[8] = NaN; out[9] = CENTER_LI; out[10] = 0;
      for (let s = 0; s < 128; s++) {
        const leave = Math.min(nx, nz, limit), kk = mz * WW + mx;
        const fgx = wHasSlope ? wFlGx[kk] : 0, fgz = wHasSlope ? wFlGz[kk] : 0;
        const cgx = wHasSlope ? wCeGx[kk] : 0, cgz = wHasSlope ? wCeGz[kk] : 0;
        const stair = wVar[kk] === STAIR;
        let fT = Infinity, cT = Infinity, riser = false;
        if (stair) {
          if (stairHit(fl, fgx, fgz, mx, mz, ex, eyL, ez, dx, dy, dz, enter, Math.min(leave, limit))) { fT = stairOut[1]; riser = stairOut[0] === 5; }
        } else if (fgx || fgz) fT = planeTime(fl, fgx, fgz, mx, mz, ex, eyL, ez, dx, dy, dz);
        else if (dy < -1e-9) fT = (fl - eyL) / dy;
        if (dy < -1e-9 && (wVar[kk] === WATER || stair && activeLayer.finC[kk] === pool)) {
          const waterT = (WATER_Y - eyL) / dy;
          if (waterT >= enter && waterT < fT) { fT = waterT; riser = false; }
        }
        if (cgx || cgz) cT = planeTime(ce, cgx, cgz, mx, mz, ex, eyL, ez, dx, dy, dz);
        else if (dy > 1e-9) cT = (ce - eyL) / dy;
        if (!(fT >= enter && fT < leave && fT < limit)) fT = Infinity;
        if (!(cT >= enter && cT < leave && cT < limit)) cT = Infinity;
        let planeT = Infinity, planeKind = 0;
        if (fT < Infinity && fT <= cT) { planeT = fT; planeKind = 1; }
        else if (cT < Infinity) { planeT = cT; planeKind = 2; }
        const propT = wProp[kk] !== null && propHit(wProp[kk], mx - mx % CS, mz - mz % CS, ex, eyL, ez, dx, dy, dz, enter, Math.min(leave, limit)) ? propOut[0] : Infinity;
        let segT = Infinity, segKind = 0, segBot = 0, segTop2 = 0, segTx = 0, segTz = 0, segSkirt = NaN;
        const nSeg = wSegN[kk], nBounded = wBounded[kk];
        if (nSeg) {
          if (nSeg !== nBounded && segHit(mx, mz, ex, ez, dx, dz, enter, leave)) {
            const st = segOut[0], sy2 = eyL + dy * st, hx = ex + dx * st, hz = ez + dz * st;
            const P = planeH(fl, fgx, fgz, mx, mz, hx, hz), hf = stair ? tread(P) : P, hc = planeH(ce, cgx, cgz, mx, mz, hx, hz);
            if (sy2 >= hf && sy2 <= hc) { segT = st; segKind = 1; segBot = hf; segTop2 = hc; segTx = segOut[1]; segTz = segOut[2]; segSkirt = stair ? P : NaN; }
          }
          if ((wHasLean || nBounded) && leanHit(mx, mz, ex, eyL, ez, dx, dy, dz, enter, Math.min(leave, planeT)) && leanOut[0] < segT) {
            segT = leanOut[0];
            segKind = leanOut[2] - leanOut[1] > 1e-6 ? 2 : 3;
            segBot = leanOut[1]; segTop2 = leanOut[2]; segTx = leanOut[3]; segTz = leanOut[4];
            segSkirt = boundedFoot(fl, fgx, fgz, stair, mx, mz, ex + dx * segT, ez + dz * segT, segBot);
          }
        }
        if (propT < planeT && propT < segT) { hit = 7; t = propT; break; }
        if (planeKind && planeT <= segT) {
          if (riser && planeKind === 1) { hit = 5; t = planeT; bottom = stairOut[2]; top = stairOut[3]; side = Math.abs(fgx) > Math.abs(fgz) ? 0 : 1; break; }
          hit = planeKind; t = planeT; bottom = fl; top = ce; break;
        }
        if (segT !== Infinity) {
          hit = 3; t = segT; bottom = segBot; top = segTop2;
          side = Math.abs(segTz) > Math.abs(segTx) ? 0 : 1;
          out[5] = segTx; out[6] = segTz; out[7] = segKind; out[8] = segSkirt;
          break;
        }
        if (leave >= limit) break;
        side = nx < nz ? 0 : 1;
        const bx = ex + dx * leave, bz = ez + dz * leave;
        const pNear = planeH(fl, fgx, fgz, mx, mz, bx, bz);
        const hNearF = stair ? treadBefore(pNear, fgx * dx + fgz * dz) : pNear, hNearC = planeH(ce, cgx, cgz, mx, mz, bx, bz);
        if (side === 0) { mx += stepX; nx += tx; } else { mz += stepZ; nz += tz; }
        if (mx < 0 || mz < 0 || mx >= WW || mz >= WW || wSolid[mz * WW + mx]) {
          hit = 3; t = leave; bottom = hNearF; top = hNearC; if (stair) out[8] = pNear; break;
        }
        k = mz * WW + mx;
        const nfl = wFl[k], nce = wCe[k];
        const ngx = wHasSlope ? wFlGx[k] : 0, ngz = wHasSlope ? wFlGz[k] : 0;
        const ncx = wHasSlope ? wCeGx[k] : 0, ncz = wHasSlope ? wCeGz[k] : 0;
        const pFar = planeH(nfl, ngx, ngz, mx, mz, bx, bz), hFarC = planeH(nce, ncx, ncz, mx, mz, bx, bz);
        const hFarF = wVar[k] === STAIR ? treadAfter(pFar, ngx * dx + ngz * dz) : pFar;
        const yb = eyL + dy * leave;
        if (yb >= hFarC) {
          if (yb <= hNearC && hNearC - hFarC >= SEAM) { hit = 4; t = leave; bottom = hFarC; top = hNearC; break; }
          // At a flat seam the accumulated DDA time can round a texel away
          // from the column path even when the height is exactly on the plane.
          t = !cgx && !cgz && yb === ce && dy > 1e-9 ? (ce - eyL) / dy : leave;
          hit = 2; bottom = fl; top = ce; break;
        }
        if (yb <= hFarF) {
          if (yb >= hNearF && hFarF - hNearF >= SEAM) { hit = 5; t = leave; bottom = hNearF; top = hFarF; break; }
          t = !stair && !fgx && !fgz && yb === fl && dy < -1e-9 ? (fl - eyL) / dy : leave;
          hit = 1; bottom = fl; top = ce; break;
        }
        fl = nfl; ce = nce; enter = leave;
      }
      out[0] = hit; out[1] = t; out[2] = bottom; out[3] = top; out[4] = side;
    }

    // Exact multi-storey 3D volume raycaster across stacked storey layers wLayers[0..4].
    // Rays pass vertically through OPEN_UP / OPEN_DN cutouts between stacked storeys, hit real
    // 0.90 m cut floor slabs + plenums (hit = 8) at opening boundaries, and extend structural
    // walls/columns continuously through open vertical spans with zero gaps.
    function traceVolumeStack(ex, ey, ez, dx, dy, dz, limit, out, curLi) {
      let mx = Math.floor(ex), mz = Math.floor(ez), enter = 0;
      const stepX = dx > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
      const ax = Math.abs(dx), az = Math.abs(dz);
      const tx = ax > 1e-12 ? 1 / ax : Infinity, tz = az > 1e-12 ? 1 / az : Infinity;
      let nx = ax > 1e-12 ? (dx > 0 ? mx + 1 - ex : ex - mx) * tx : Infinity;
      let nz = az > 1e-12 ? (dz > 0 ? mz + 1 - ez : ez - mz) * tz : Infinity;
      let hit = 0, t = limit, side = 0, bottom = 0, top = CEIL;
      out[5] = 0; out[6] = 0; out[7] = 0; out[8] = NaN; out[9] = CENTER_LI; out[10] = 0;

      for (let s = 0; s < 140; s++) {
        const leave = Math.min(nx, nz, limit), kk = mz * WW + mx;
        let tCur = enter;
        let subDone = false;

        // Vertical transitions inside cell (mx, mz) across stacked storeys
        for (let vs = 0; vs < STACK_N; vs++) {
          const L = wLayers[curLi];
          activeLayer = L;
          // A cleared slot on another storey is not a room to reflect.
          if (reflecting && !L.chunkLoaded[(mz / CS | 0) * (WW / CS) + (mx / CS | 0)]) {
            out[0] = 0; out[1] = limit; return;
          }
          const yb = L.yBase, eyL = ey - yb;
          const op = L.open[kk];
          const hasOpenUp = (op & OPEN_UP) !== 0;
          const hasOpenDn = (op & OPEN_DN) !== 0;
          const openUp = hasOpenUp && curLi < STACK_N - 1 && wLayers[curLi + 1].loaded;
          const openDn = hasOpenDn && curLi > 0 && wLayers[curLi - 1].loaded;

          // A ray that reaches the storey boundary exactly where it leaves a cell enters the next
          // one already on (or a rounding error past) that boundary: it passes through at once,
          // or it would run on inside the slab and show as a lone floor pixel at the next edge.
          let tUp = Infinity, tDn = Infinity;
          if (openUp && dy > 1e-9) {
            const tu = (yb + STOREY_H - ey) / dy;
            if (tu <= tCur + 1e-9) tUp = tCur;
            else if (tu < leave) tUp = tu;
          }
          if (openDn && dy < -1e-9) {
            const td = (yb - ey) / dy;
            if (td <= tCur + 1e-9) tDn = tCur;
            else if (td < leave) tDn = td;
          }
          const subLeave = Math.min(leave, tUp, tDn);

          const fl = L.fl[kk], ce = L.ce[kk];
          const fgx = L.hasSlope ? L.flGx[kk] : 0, fgz = L.hasSlope ? L.flGz[kk] : 0;
          const cgx = L.hasSlope ? L.ceGx[kk] : 0, cgz = L.hasSlope ? L.ceGz[kk] : 0;
          const stair = L.vari[kk] === STAIR;
          let fT = Infinity, cT = Infinity, riser = false, fAbyss = false, cAbyss = false;
          if (!openDn) {
            if (hasOpenDn) {
              // Shaft continues below the bottommost loaded stack layer: fade into deep shaft void.
              if (dy < -1e-9) { fT = (yb - ey) / dy; fAbyss = true; }
            } else if (stair) {
              if (stairHit(fl, fgx, fgz, mx, mz, ex, eyL, ez, dx, dy, dz, tCur, Math.min(subLeave, limit))) { fT = stairOut[1]; riser = stairOut[0] === 5; }
            } else if (fgx || fgz) fT = planeTime(fl, fgx, fgz, mx, mz, ex, eyL, ez, dx, dy, dz);
            else if (dy < -1e-9) fT = (fl - eyL) / dy;
            if (dy < -1e-9 && (L.vari[kk] === WATER || stair && L.finC[kk] === pool)) {
              const waterT = (WATER_Y - eyL) / dy;
              if (waterT >= tCur && waterT < fT) { fT = waterT; riser = false; }
            }
          }
          if (!openUp) {
            if (hasOpenUp) {
              // Shaft continues above the topmost loaded stack layer: fade into deep shaft void.
              if (dy > 1e-9) { cT = (yb + STOREY_H - ey) / dy; cAbyss = true; }
            } else if (cgx || cgz) cT = planeTime(ce, cgx, cgz, mx, mz, ex, eyL, ez, dx, dy, dz);
            else if (dy > 1e-9) cT = (ce - eyL) / dy;
          }
          if (!(fT >= tCur - 1e-9 && fT < subLeave && fT < limit)) { fT = Infinity; fAbyss = false; }
          if (!(cT >= tCur - 1e-9 && cT < subLeave && cT < limit)) { cT = Infinity; cAbyss = false; }
          let planeT = Infinity, planeKind = 0, planeAbyss = false;
          if (fT < Infinity && fT <= cT) { planeT = fT; planeKind = 1; planeAbyss = fAbyss; }
          else if (cT < Infinity) { planeT = cT; planeKind = 2; planeAbyss = cAbyss; }

          const propT = L.prop[kk] !== null && propHit(L.prop[kk], mx - mx % CS, mz - mz % CS, ex, eyL, ez, dx, dy, dz, tCur, Math.min(subLeave, limit)) ? propOut[0] : Infinity;
          let segT = Infinity, segKind = 0, segBot = 0, segTop2 = 0, segTx = 0, segTz = 0, segSkirt = NaN;
          const nSeg = L.segN[kk], nBounded = L.bounded[kk];
          if (nSeg) {
            if (nSeg !== nBounded && segHit(mx, mz, ex, ez, dx, dz, tCur, subLeave)) {
              const st = segOut[0], sy2 = eyL + dy * st, hx = ex + dx * st, hz = ez + dz * st;
              const P = planeH(fl, fgx, fgz, mx, mz, hx, hz);
              const hf = hasOpenDn ? 0 : (stair ? tread(P) : P);
              const hc = hasOpenUp ? STOREY_H : planeH(ce, cgx, cgz, mx, mz, hx, hz);
              if (sy2 >= hf - 1e-5 && sy2 <= hc + 1e-5) { segT = st; segKind = 1; segBot = hf; segTop2 = hc; segTx = segOut[1]; segTz = segOut[2]; segSkirt = hasOpenDn ? -Infinity : stair ? P : NaN; }
            }
            if ((L.hasLean || nBounded) && leanHit(mx, mz, ex, eyL, ez, dx, dy, dz, tCur, Math.min(subLeave, planeT)) && leanOut[0] < segT) {
              segT = leanOut[0];
              segKind = leanOut[2] - leanOut[1] > 1e-6 ? 2 : 3;
              segBot = leanOut[1]; segTop2 = leanOut[2]; segTx = leanOut[3]; segTz = leanOut[4];
              segSkirt = hasOpenDn ? -Infinity : boundedFoot(fl, fgx, fgz, stair, mx, mz, ex + dx * segT, ez + dz * segT, segBot);
            }
          }
          if (propT < planeT && propT < segT) { hit = 7; t = propT; out[9] = curLi; subDone = true; break; }
          if (planeKind && planeT <= segT) {
            if (planeAbyss) { hit = 9; t = planeT; bottom = fl; top = ce; out[9] = curLi; subDone = true; break; }
            if (riser && planeKind === 1) { hit = 5; t = planeT; bottom = stairOut[2]; top = stairOut[3]; side = Math.abs(fgx) > Math.abs(fgz) ? 0 : 1; out[9] = curLi; subDone = true; break; }
            hit = planeKind; t = planeT; bottom = fl; top = ce; out[9] = curLi; subDone = true; break;
          }
          if (segT !== Infinity) {
            hit = 3; t = segT; bottom = segBot; top = segTop2;
            side = Math.abs(segTz) > Math.abs(segTx) ? 0 : 1;
            out[5] = segTx; out[6] = segTz; out[7] = segKind; out[8] = segSkirt; out[9] = curLi; out[10] = openDn ? 1 : 0;
            subDone = true; break;
          }
          if (subLeave === tUp) { tCur = tUp; curLi++; continue; }
          if (subLeave === tDn) { tCur = tDn; curLi--; continue; }
          break;
        }
        if (subDone || leave >= limit) break;

        // Horizontal cell boundary crossing at t = leave
        const Lcur = wLayers[curLi];
        activeLayer = Lcur;
        const yb = Lcur.yBase, eyL = ey - yb;
        const bx = ex + dx * leave, bz = ez + dz * leave, yLocal = eyL + dy * leave;
        const prevX = mx, prevZ = mz;
        side = nx < nz ? 0 : 1;
        if (side === 0) { mx += stepX; nx += tx; } else { mz += stepZ; nz += tz; }
        const nkk = mz * WW + mx;
        const wall = mx < 0 || mz < 0 || mx >= WW || mz >= WW || Lcur.solid[nkk];
        let nOpenUp, hFarF, hFarC, ceiling;
        if (!wall) {
          const nOp = Lcur.open[nkk], nOpenDn = (nOp & OPEN_DN) !== 0;
          nOpenUp = (nOp & OPEN_UP) !== 0;
          const pFar = planeH(Lcur.fl[nkk], Lcur.flGx[nkk], Lcur.flGz[nkk], mx, mz, bx, bz);
          hFarF = nOpenDn ? 0 : (Lcur.vari[nkk] === STAIR ? treadAfter(pFar, Lcur.flGx[nkk] * dx + Lcur.flGz[nkk] * dz) : pFar);
          hFarC = nOpenUp ? STOREY_H : planeH(Lcur.ce[nkk], Lcur.ceGx[nkk], Lcur.ceGz[nkk], mx, mz, bx, bz);
          // An exact storey-boundary tie passes through an opening. Only a hit needs the near planes.
          ceiling = yLocal >= hFarC + (nOpenUp ? 1e-6 : 0);
          if (!ceiling && yLocal > hFarF - (nOpenDn ? 1e-6 : 0)) { enter = leave; continue; }
        }
        const prevOp = Lcur.open[kk];
        const prevOpenUp = (prevOp & OPEN_UP) !== 0;
        const prevOpenDn = (prevOp & OPEN_DN) !== 0;
        const pNear = planeH(Lcur.fl[kk], Lcur.flGx[kk], Lcur.flGz[kk], prevX, prevZ, bx, bz);
        const hNearF = prevOpenDn ? 0 : (Lcur.vari[kk] === STAIR ? treadBefore(pNear, Lcur.flGx[kk] * dx + Lcur.flGz[kk] * dz) : pNear);
        const hNearC = prevOpenUp ? STOREY_H : planeH(Lcur.ce[kk], Lcur.ceGx[kk], Lcur.ceGz[kk], prevX, prevZ, bx, bz);
        if (wall) {
          // A wall face over an open-down cell carries on into the storey below: it has no foot.
          hit = 3; t = leave; bottom = hNearF; top = hNearC; out[8] = prevOpenDn ? -Infinity : Lcur.vari[kk] === STAIR ? pNear : NaN; out[9] = curLi; out[10] = prevOpenDn ? 1 : 0; break;
        }
        if (ceiling) {
          if (prevOpenUp && !nOpenUp && yLocal <= STOREY_H + SEAM) {
            // Leaving an open shaft into a solid slab rim: the 0.90 m slab-and-plenum section.
            hit = 8; t = leave; bottom = hFarC; top = STOREY_H;
            out[7] = (prevOp & OPEN_PLENUM) ? 1 : 0; out[9] = curLi; break;
          }
          if (yLocal <= hNearC && hNearC - hFarC >= SEAM) { hit = 4; t = leave; bottom = hFarC; top = hNearC; out[9] = curLi; break; }
          hit = 2; t = leave; bottom = hNearF; top = hNearC; out[9] = curLi; break;
        }
        if (yLocal >= hNearF && hFarF - hNearF >= SEAM) { hit = 5; t = leave; bottom = hNearF; top = hFarF; out[9] = curLi; break; }
        hit = 1; t = leave; bottom = hNearF; top = hNearC; out[9] = curLi; break;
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

    // A stair cell's floor: its plane taken in whole risers. Where a ray crosses a cell line at
    // plane value P, the plane rising by Pd per unit t along the ray, the tread just past the line
    // and the one just before it. The height changes here; shadeFace uses the lower finish.
    const tread = (P) => STAIR_RISE * Math.floor(P / STAIR_RISE + 1e-6);
    const treadAfter = (P, Pd) => STAIR_RISE * (Pd < 0 ? Math.ceil(P / STAIR_RISE - 1e-6) - 1 : Math.floor(P / STAIR_RISE + 1e-6));
    const treadBefore = (P, Pd) => STAIR_RISE * (Pd > 0 ? Math.ceil(P / STAIR_RISE - 1e-6) - 1 : Math.floor(P / STAIR_RISE + 1e-6));

    // Where a bounded face (a low wall, a parapet, a slot's header) has its foot: on the floor in
    // front of it, wherever its slab starts (a pit's low wall starts 0.525 m down, under the
    // floor outside), or nowhere, -Infinity, when it starts above that floor, like the header
    // over a slot, which takes no baseboard.
    function boundedFoot(fl, fgx, fgz, stair, mx, mz, hx, hz, faceBottom) {
      const P = planeH(fl, fgx, fgz, mx, mz, hx, hz);
      return faceBottom > (stair ? tread(P) : P) + 0.02 ? -Infinity : P;
    }

    // The treads of a stair cell along the ray within [lo, hi): a tread's top is a floor hit, a
    // tread rising away from the eye shows its riser. Writes [kind (1 floor, 5 riser), t, the
    // riser's bottom, its top] into stairOut; returns false when the ray leaves the cell above.
    const stairOut = new Float64Array(4);
    function stairHit(b, gx, gz, cx, cz, ex, ey, ez, dx, dy, dz, lo, hi) {
      const R = STAIR_RISE, P0 = planeH(b, gx, gz, cx, cz, ex + dx * lo, ez + dz * lo), Pd = gx * dx + gz * dz;
      let n = Pd < 0 ? Math.ceil(P0 / R - 1e-6) - 1 : Math.floor(P0 / R + 1e-6);
      for (let i = 0; i < 64; i++) {
        const L = n * R;
        const tb = Pd > 1e-12 ? lo + ((n + 1) * R - P0) / Pd : Pd < -1e-12 ? lo + (L - P0) / Pd : Infinity;
        const end = tb < hi ? tb : hi;
        if (dy < 0) {
          const tf = (L - ey) / dy;
          if (tf < end) { stairOut[0] = 1; stairOut[1] = tf > lo ? tf : lo; return true; }
        }
        if (tb >= hi) return false;
        const n2 = Pd > 0 ? n + 1 : n - 1;
        if (n2 > n && ey + dy * tb <= n2 * R) { stairOut[0] = 5; stairOut[1] = tb; stairOut[2] = L; stairOut[3] = n2 * R; return true; }
        n = n2;
      }
      return false;
    }

    // The nearest fitting in a cell's list within [lo, hi]: a box x0..x1, z0..z1 (chunk metres;
    // ox, oz the chunk's origin in window cells) whose bottom is the plane y0 + gx (x - x0) +
    // gz (z - z0) and which stands h tall: a ladder's rails and rungs, a handrail on its pitch.
    // Writes t, the face (0 x, 1 z, 2 the sloped top or bottom), its normal's sign and the
    // material into propOut, and the box into propBox.
    const propOut = new Float64Array(4);
    let propBox = null;
    function propHit(list, ox, oz, ex, ey, ez, dx, dy, dz, lo, hi) {
      let best = hi, found = false;
      for (let i = 0; i < list.length; i++) {
        const b = list[i], x0 = ox + b.x0, x1 = ox + b.x1, z0 = oz + b.z0, z1 = oz + b.z1;
        let t0 = lo, t1 = best, face = -1, sgn = 0;
        if (dx > 1e-12 || dx < -1e-12) {
          const a = ((dx > 0 ? x0 : x1) - ex) / dx, c = ((dx > 0 ? x1 : x0) - ex) / dx;
          if (a >= t0) { t0 = a; face = 0; sgn = dx > 0 ? -1 : 1; }
          if (c < t1) t1 = c;
        } else if (ex < x0 || ex > x1) continue;
        if (dz > 1e-12 || dz < -1e-12) {
          const a = ((dz > 0 ? z0 : z1) - ez) / dz, c = ((dz > 0 ? z1 : z0) - ez) / dz;
          if (a >= t0) { t0 = a; face = 1; sgn = dz > 0 ? -1 : 1; }
          if (c < t1) t1 = c;
        } else if (ez < z0 || ez > z1) continue;
        // Height over the sloped bottom, linear along the ray: s0 + sd t, inside for 0..h.
        const s0 = ey - b.y0 - b.gx * (ex - x0) - b.gz * (ez - z0), sd = dy - b.gx * dx - b.gz * dz;
        if (sd > 1e-12 || sd < -1e-12) {
          const a = ((sd > 0 ? 0 : b.h) - s0) / sd, c = ((sd > 0 ? b.h : 0) - s0) / sd;
          if (a >= t0) { t0 = a; face = 2; sgn = sd > 0 ? -1 : 1; }
          if (c < t1) t1 = c;
        } else if (s0 < 0 || s0 > b.h) continue;
        if (face < 0 || t0 > t1 || t0 <= 1e-6 || t0 > best || found && t0 === best) continue;
        best = t0; found = true;
        propOut[0] = t0; propOut[1] = face; propOut[2] = sgn; propOut[3] = b.m; propBox = b;
      }
      return found;
    }

    // Is window point (x, y, z) inside a fitting?
    function inProp(x, y, z) {
      const ix = Math.floor(x), iz = Math.floor(z);
      if (ix < 0 || iz < 0 || ix >= WW || iz >= WW) return false;
      const list = activeLayer.prop[iz * WW + ix];
      if (list === null) return false;
      const ox = ix - ix % CS, oz = iz - iz % CS, lx = x - ox, lz = z - oz;
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        if (lx < b.x0 || lx > b.x1 || lz < b.z0 || lz > b.z1) continue;
        const s = y - b.y0 - b.gx * (lx - b.x0) - b.gz * (lz - b.z0);
        if (s >= 0 && s <= b.h) return true;
      }
      return false;
    }
    // A wall behind a fitting: four points stepped out of the face and up towards the lamps; each
    // one inside a fitting darkens the face, so the ladder's rails and rungs cast a soft shadow
    // just below themselves.
    function propShadow(hx, hy, hz, side, dx, dz) {
      const nx = side === 0 ? (dx > 0 ? -1 : 1) : 0, nz = side === 0 ? 0 : (dz > 0 ? -1 : 1);
      let occ = 0;
      for (let s = 0.05; s < 0.33; s += 0.07) if (inProp(hx + nx * s, hy + 0.55 * s, hz + nz * s)) occ++;
      return 1 - 0.13 * occ;
    }

    // A fitting's face: painted steel or varnished wood, lit by the wall light in front of a side,
    // the floor's light on a top, a little of it under a bottom.
    function shadeProp(out, p, px, py, rowV, vxp, t, len, ex, ey, ez, dx, dy, dz) {
      const b = propBox, face = propOut[1], sgn = propOut[2], wood = propOut[3] === 2;
      const hx = ex + dx * t, hy = ey + dy * t, hz = ez + dz * t;
      let nx = 0, ny = 0, nz = 0;
      if (face === 0) nx = sgn;
      else if (face === 1) nz = sgn;
      else { const k = sgn / Math.sqrt(b.gx * b.gx + 1 + b.gz * b.gz); nx = -b.gx * k; ny = k; nz = -b.gz * k; }
      let lit;
      if (ny > 0.5) lit = 0.15 + 1.05 * sampleMap(activeLayer.floor, hx, hz);
      else if (ny < -0.5) lit = 0.45 * sampleMap(activeLayer.floor, hx, hz);
      else {
        const front = sampleMap(activeLayer.light, hx + nx * 0.25, hz + nz * 0.25);
        const here = sampleMap(activeLayer.light, hx, hz);
        const back = sampleMap(activeLayer.light, hx - nx * 0.25, hz - nz * 0.25);
        lit = Math.max(front, here * 0.85, back * 0.65) * (nx ? 0.86 : 1);
      }
      let r, g, bl;
      if (wood) {
        const along = b.x1 - b.x0 > b.z1 - b.z0 ? hx : hz;
        const grain = 0.92 + 0.08 * Math.sin(hy * 61 + along * 7 + Math.sin(along * 23) * 1.7);
        r = 0.44 * grain; g = 0.27 * grain; bl = 0.13 * grain;
      } else { r = 0.5; g = 0.5; bl = 0.47; }
      const tn = wHasTint || windowState.hasStack ? tintAt(hx, hz) : null;
      r *= lit * (tn ? tn[0] : LAMP_TINT[0]); g *= lit * (tn ? tn[1] : LAMP_TINT[1]); bl *= lit * (tn ? tn[2] : LAMP_TINT[2]);
      let fi = (t * len * FOG_RES) | 0; if (fi >= FOG_N) fi = FOG_N - 1;
      const fog = FOG_LUT[fi], vig = vxp * rowV;
      const fR = tn ? tn[3] : FOG[0], fG = tn ? tn[4] : FOG[1], fB = tn ? tn[5] : FOG[2];
      r = fR + (r - fR) * fog; g = fG + (g - fG) * fog; bl = fB + (bl - fB) * fog;
      if (reflecting) { out[0] = r; out[1] = g; out[2] = bl; return; }
      const n = (((px * 73 + py * 151) ^ (px * py)) & 7) * 0.004 - 0.014;
      let ri = ((r * vig + n) * 256) | 0, gi = ((g * vig + n) * 256) | 0, bi = ((bl * vig + n) * 256) | 0;
      ri = Math.max(0, Math.min(1023, ri)); gi = Math.max(0, Math.min(1023, gi)); bi = Math.max(0, Math.min(1023, bi));
      out[p] = 0xff000000 | (TONE[bi] << 16) | (TONE[gi] << 8) | TONE[ri];
      zb[p] = t * len;
    }

    // Nearest thin-wall segment inside cell (mx, mz) along the ray, within [lo, hi].
    // Writes t, the unit tangent and the axis-ish side into the scratch; returns true on a hit.
    const segOut = new Float64Array(4);
    function segHit(mx, mz, ax, az, dx, dz, lo, hi) {
      const L = activeLayer, i = mz * WW + mx, n = L.segN[i];
      if (!n) return false;
      const ox = mx, oz = mz, seg = L.seg, segLean = L.segLean;
      let best = Infinity, bx = 0, bz = 0;
      for (let k = 0; k < n; k++) {
        const o = i * SEG_STRIDE + k * 4;
        if (segLean[o] !== -1) continue;
        const x0 = ox + seg[o], z0 = oz + seg[o + 1], x1 = ox + seg[o + 2], z1 = oz + seg[o + 3];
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

    // Face B + u*D + v*V, D the horizontal chord and V the height/shear or cap offset.
    // Intersect the plane, then solve its two coordinates. The caller supplies its DDA interval.
    function boundedTime(x0, y0, z0, Dx, Dz, h, kx, kz, ex, ey, ez, dx, dy, dz, lo, hi) {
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
      return t;
    }

    // Nearest leaning wall face inside cell (mx, mz) along the ray, within [lo, hi]. The face is
    // the parallelogram B + u*D + v*V: B=(x0, y0, z0), D = the base chord, V = (kx*h, h, kz*h).
    // Returns t in leanOut[0], the face's bottom/top in [1], [2] and the base chord's unit
    // tangent in [3], [4]. Vertical segments are handled by segHit and skipped here.
    const leanOut = new Float64Array(5);
    function leanHit(mx, mz, ex, ey, ez, dx, dy, dz, lo, hi) {
      const L = activeLayer, i = mz * WW + mx, n = L.segN[i];
      if (!n) return false;
      const seg = L.seg, segLean = L.segLean;
      const ya = ey + dy * lo, yb = ey + dy * hi;
      const minY = Math.min(ya, yb) - 1e-9, maxY = Math.max(ya, yb) + 1e-9;
      let best = Infinity, bY0 = 0, bY1 = 0, bTx = 0, bTz = 0;
      for (let q = 0; q < n; q++) {
        const o = i * SEG_STRIDE + q * 4;
        const y0 = segLean[o];
        if (y0 === -1) continue;
        const y1 = segLean[o + 1];
        if (y0 > maxY || y1 < minY) continue;
        const kx = segLean[o + 2], kz = segLean[o + 3];
        const h = y1 - y0;
        const x0 = mx + seg[o], z0 = mz + seg[o + 1], x1 = mx + seg[o + 2], z1 = mz + seg[o + 3];
        const Dx = x1 - x0, Dz = z1 - z0;
        const t = boundedTime(x0, y0, z0, Dx, Dz, h, kx, kz, ex, ey, ez, dx, dy, dz, lo, Math.min(hi, best));
        if (t >= best) continue;
        best = t; bY0 = y0; bY1 = y1; bTx = Dx; bTz = Dz;
      }
      if (best === Infinity) return false;
      const len = Math.hypot(bTx, bTz) || 1;
      leanOut[0] = best; leanOut[1] = bY0; leanOut[2] = bY1; leanOut[3] = bTx / len; leanOut[4] = bTz / len;
      return true;
    }

    // Every ray in a strip starts on the same storey, even in a sunken room.
    function eyeLayer(ex, ey, ez) {
      if (!windowState.hasStack) return CENTER_LI;
      const li = Math.floor(ey / STOREY_H) - windowState.ws + CENTER_LI;
      if (li === CENTER_LI || li < 0 || li >= STACK_N || !wLayers[li].loaded) return CENTER_LI;
      const mx = Math.floor(ex), mz = Math.floor(ez), L = wLayers[CENTER_LI], k = mz * WW + mx;
      if (L.loaded && ey < L.yBase && mx >= 0 && mz >= 0 && mx < WW && mz < WW && !(L.open[k] & OPEN_DN)) {
        const fl = L.yBase + planeH(L.fl[k], L.flGx[k], L.flGz[k], mx, mz, ex, ez);
        if (ey >= fl - 0.05) return CENTER_LI;
      }
      return li;
    }

    function renderVolumePixel(T, p, px, py, ex, ey, ez, dx, dy, dz, len, lim, invF, eyeLi) {
      traceVolume(ex, ey, ez, dx, dy, dz, lim, volumeHit, eyeLi);
      const hit = volumeHit[0], t = volumeHit[1], side = volumeHit[4], bottom = volumeHit[2], top = volumeHit[3];
      const li = volumeHit[9] | 0;
      activeLayer = wLayers[li];
      const eyL = ey - activeLayer.yBase;
      if (hit === 7) { shadeProp(T.px, p, px, py, T.vy[py], T.vx[px], t, len, ex, eyL, ez, dx, dy, dz); activeLayer = wLayers[CENTER_LI]; return; }
      if (hit === 8) { shadeSlabSection(T.px, p, px, py, T.vy[py], T.vx[px], t, len, dy, ex, eyL, ez, dx, dz, side, bottom, top, volumeHit[7], li + 1); activeLayer = wLayers[CENTER_LI]; return; }
      if (hit === 9) {
        // Deep continuing vertical shaft beyond the 5-storey render stack: fade cleanly into dark depth.
        if (reflecting) { T.px[0] = 0.014; T.px[1] = 0.013; T.px[2] = 0.009; return; }
        const vig = T.vx[px] * T.vy[py];
        const n = (((px * 73 + py * 151) ^ (px * py)) & 7) * 0.004 - 0.014;
        const ri = Math.max(0, Math.min(1023, ((0.014 * vig + n) * 256) | 0));
        const gi = Math.max(0, Math.min(1023, ((0.013 * vig + n) * 256) | 0));
        const bi = Math.max(0, Math.min(1023, ((0.009 * vig + n) * 256) | 0));
        T.px[p] = 0xff000000 | (TONE[bi] << 16) | (TONE[gi] << 8) | TONE[ri];
        activeLayer = wLayers[CENTER_LI];
        return;
      }
      if (hit >= 3) {
        const hx = ex + dx * t, hz = ez + dz * t, kind = volumeHit[7];
        wallAt(hx, hz, side, dx > 0 ? 1 : -1, dz > 0 ? 1 : -1, tmpW, 0);
        // A wall face over a void takes the lower storey's light at the storey line, where the
        // wall below it ends, and its own storey's light 1.5 m up: one wall, one tone.
        if (volumeHit[10] && li > 0 && wLayers[li - 1].loaded) {
          const own = tmpW.colLit[0];
          activeLayer = wLayers[li - 1];
          wallAt(hx, hz, side, dx > 0 ? 1 : -1, dz > 0 ? 1 : -1, tmpW, 0);
          activeLayer = wLayers[li];
          const w = Math.max(0, Math.min(1, (eyL + dy * t) / 1.5));
          tmpW.colLit[0] += (own - tmpW.colLit[0]) * w;
        }
        const u = kind ? ((((hx * volumeHit[5] + hz * volumeHit[6]) * 128) | 0) & 63) : tmpW.colU[0];
        if (kind === 3) shade(T.px, p, px, py, T.vy[py], T.vx[px], 6, t, len, dy, ex, eyL, ez, dx, dz, invF, tmpW.colLit[0], tmpW.colSn[0], u, side, 0, false);
        else if (hit >= 4 || kind === 2 || bottom !== 0 || top !== CEIL || volumeHit[8] === volumeHit[8]) shadeFace(T.px, p, px, py, T.vy[py], T.vx[px], hit, t, len, dy, ex, eyL, ez, dx, dz, invF, tmpW.colLit[0], tmpW.colSn[0], u, side, bottom, top, volumeHit[8]);
        else shade(T.px, p, px, py, T.vy[py], T.vx[px], 3, t, len, dy, ex, eyL, ez, dx, dz, invF, tmpW.colLit[0], tmpW.colSn[0], u, side, 0, false);
      } else if (hit === 1 && activeLayer.hasGloss && !reflecting) shadeFloor(T.px, p, px, py, T.vy[py], T.vx[px], t, len, dy, ex, eyL, ez, dx, dz, invF);
      else shade(T.px, p, px, py, T.vy[py], T.vx[px], hit, t, len, dy, ex, eyL, ez, dx, dz, invF, 0, 0, 0, 0, 0, false);
      activeLayer = wLayers[CENTER_LI];
    }

    function renderVolumePixels(T, eye, M, y0, y1, kf, lens = 0) {
      const W = T.w, f = W * kf, cx = W / 2, cy = T.h / 2 + lens * T.h, invF = 1 / f;
      const ex = eye[0] - windowState.wox, ey = eye[1], ez = eye[2] - windowState.woz;
      const eyeLi = eyeLayer(ex, ey, ez);
      let p = y0 * W;
      for (let py = y0; py < y1; py++) {
        const sy = cy - (py + 0.5), bx = sy * M[3] + f * M[6], by = sy * M[4] + f * M[7], bz = sy * M[5] + f * M[8];
        for (let px = 0; px < W; px++, p++) {
          const sx = px + 0.5 - cx, dx = bx + sx * M[0], dy = by + sx * M[1], dz = bz + sx * M[2];
          const len = Math.sqrt(dx * dx + dz * dz + dy * dy);
          renderVolumePixel(T, p, px, py, ex, ey, ez, dx, dy, dz, len, maxDist / len, invF, eyeLi);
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
      const ex = eye[0] - windowState.wox, eyWorld = eye[1], ey = eyWorld - wLayers[CENTER_LI].yBase, ez = eye[2] - windowState.woz, K = T.colKey;
      const eyeLi = eyeLayer(ex, eyWorld, ez);
      activeLayer = wLayers[CENTER_LI];
      if (K[0] !== ex || K[1] !== ey || K[2] !== ez || K[3] !== M[0] || K[4] !== M[2] || K[5] !== M[6] || K[6] !== M[8] || K[7] !== f || K[8] !== windowState.wVersion) {
        K[0] = ex; K[1] = ey; K[2] = ez; K[3] = M[0]; K[4] = M[2]; K[5] = M[6]; K[6] = M[8]; K[7] = f; K[8] = windowState.wVersion;
        for (let px = 0; px < W; px++) {
          const sx = px + 0.5 - cx, dx = f * M[6] + sx * M[0], dz = f * M[8] + sx * M[2];
          const h2c = dx * dx + dz * dz, limit = maxDist / Math.sqrt(h2c);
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
          const stepX = dx > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1, ax = Math.abs(dx), az = Math.abs(dz);
          const tx = ax > 1e-12 ? 1 / ax : Infinity, tz = az > 1e-12 ? 1 / az : Infinity;
          let nx = ax > 1e-12 ? (dx > 0 ? mx + 1 - ex : ex - mx) * tx : Infinity;
          let nz = az > 1e-12 ? (dz > 0 ? mz + 1 - ez : ez - mz) * tz : Infinity;
          // A wall or a thickness cap inside the camera's own cell is nearer than the first
          // boundary, and the DDA below only tests cells it enters. Test the start cell once
          // with the same interval and span contract as the loop (the per-pixel path always
          // tests its current cell; without this a camera 0.5 m from a wall end saw past it).
          // Bounded faces, fittings and stair treads are the volume tracer's alone.
          const k0 = mz * WW + mx;
          if (wBounded[k0] || wProp[k0] !== null || wVar[k0] === STAIR || wVar[k0] === WATER || wOpen[k0]) count = 255;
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
            // Only columns that can reach a bounded face need the volume tracer.
            // Other columns keep the ordinary span walk.
            if (wBounded[nk] || wProp[nk] !== null || wVar[nk] === STAIR || wVar[nk] === WATER || wOpen[nk]) { count = 255; break; }
            // The cell is entered at `edge`, so its ceiling/floor change belongs *at* this
            // boundary: record it before any segment inside the cell, otherwise the span walk
            // thinks the wall stands under the previous cell's ceiling.
            const next = wCe[nk], nfl = wFl[nk];
            const nfgx = wFlGx[nk], nfgz = wFlGz[nk], ncgx = wCeGx[nk], ncgz = wCeGz[nk];
            // Cells on the same plane meet with no span event. A new slope or height
            // offset is still a span boundary.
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
          const len = Math.sqrt(colH2[px] + sy2), tw = colT[px], lim = maxDist / len;
          const thin = T.colThin[px] !== 0;
          const count = T.ceCount[px], wtop = T.colTop[px], wbot = T.colBot[px];
          if (count === 255) {
            renderVolumePixel(T, p, px, py, ex, eyWorld, ez, colDx[px], sy, colDz[px], len, lim, invF, eyeLi);
            continue;
          }
          if (!wHasSlope && count === 0 && T.ceStart[px] === CEIL && T.colFlStart[px] === 0) {
            // A solid wall wins unless the floor or ceiling plane is strictly nearer, by the same
            // distance comparison traceVolume makes; a height test (ey + sy * tw against the
            // ceiling) rounds differently where the ray meets the wall's top edge.
            const hy = ey + sy * tw;
            const wallFirst = tw < lim && (thin ? tw < tFloor && tw < tCeil && hy >= 0 && hy <= wtop
              : !(tFloor < tw) && !(tCeil < tw));
            if (wallFirst) {
              if (wtop !== CEIL || wbot !== 0) shadeFace(out, p, px, py, rowV, vx[px], 3, tw, len, sy, ex, ey, ez, colDx[px], colDz[px], invF, colLit[px], colSn[px], colU[px], colSide[px], wbot, wtop);
              else shade(out, p, px, py, rowV, vx[px], 3, tw, len, sy, ex, ey, ez, colDx[px], colDz[px], invF, colLit[px], colSn[px], colU[px], colSide[px], 0, false);
              continue;
            }
            if (tFloor < lim && activeLayer.hasGloss) shadeFloor(out, p, px, py, rowV, vx[px], tFloor, len, sy, ex, ey, ez, colDx[px], colDz[px], invF);
            else if (tFloor < lim) shade(out, p, px, py, rowV, vx[px], 1, tFloor, len, sy, ex, ey, ez, colDx[px], colDz[px], invF, 0, 0, 0, 0, 0, false);
            else if (tCeil < lim) shade(out, p, px, py, rowV, vx[px], 2, tCeil, len, sy, ex, ey, ez, colDx[px], colDz[px], invF, 0, 0, 0, 0, 0, false);
            else shade(out, p, px, py, rowV, vx[px], 0, lim, len, sy, ex, ey, ez, 0, 0, invF, 0, 0, 0, 0, 0, false);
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
                // A ray at or past the far plane here has met a surface: a soffit or riser when
                // the step is real, else the plane itself (rounding can carry a ray hitting the
                // ceiling or floor right on the boundary past both spans' plane tests).
                if (y >= fc) {
                  if (y <= nc && nc - fc >= SEAM) { hit = 4; t = leave; bottom = fc; top = nc; side = T.ceSide[k]; lit = T.ceLit[k]; sn = T.ceSn[k]; u = T.ceU[k]; break; }
                  hit = 2; t = leave; break;
                }
                if (y <= ff) {
                  if (y >= nf && ff - nf >= SEAM) { hit = 5; t = leave; bottom = nf; top = ff; side = T.ceSide[k]; lit = T.ceLit[k]; sn = T.ceSn[k]; u = T.ceU[k]; break; }
                  hit = 1; t = leave; break;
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
              renderVolumePixel(T, p, px, py, ex, eyWorld, ez, colDx[px], sy, colDz[px], len, lim, invF, eyeLi);
              continue;
            }
          }
          if (hit >= 4 || (hit === 3 && (top !== CEIL || wbot !== 0))) shadeFace(out, p, px, py, rowV, vx[px], hit, t, len, sy, ex, ey, ez, colDx[px], colDz[px], invF, lit, sn, u, side, bottom, top);
          else if (hit === 1 && activeLayer.hasGloss) shadeFloor(out, p, px, py, rowV, vx[px], t, len, sy, ex, ey, ez, colDx[px], colDz[px], invF);
          else shade(out, p, px, py, rowV, vx[px], hit, t, len, sy, ex, ey, ez, colDx[px], colDz[px], invF, lit, sn, u, side, 0, false);
        }
      }
    }

      // One ray through the same volume trace the per-pixel renderer uses. Tools compare this
      // exit with an independent ray-march; the camera-transformed renderers only add shading.
    const probeRay = (ex, ey, ez, dx, dy, dz) => {
      const len = Math.hypot(dx, dy, dz);
      ex -= windowState.wox; ez -= windowState.woz;
      traceVolume(ex, ey, ez, dx, dy, dz, maxDist / len, volumeHit, eyeLayer(ex, ey, ez));
      return { hit: volumeHit[0], t: volumeHit[1] * len, side: volumeHit[4], bottom: volumeHit[2], top: volumeHit[3] };
    };
    const getColFallbacks = () => colFallbacks;
      // Test-only: one digest of the whole flat window (cells, segments, light) plus origin.
    const windowDigest = () => {
      let h = 2166136261;
      const mix = (v) => { h ^= v & 255; h = Math.imul(h, 16777619) >>> 0; };
      mix(windowState.wcx); mix(windowState.wcz);
      mix(wHasCe ? 1 : 0); mix(wHasFl ? 1 : 0); mix(wHasLean ? 1 : 0);
      mix(wHasSeg ? 1 : 0); mix(wHasSlope ? 1 : 0); mix(wMoodAny ? 1 : 0);
      mix(wHasTint ? 1 : 0);
      for (const a of [wSolid, wLamp, wVar, wTint, wCe, wFl, wFlGx, wFlGz, wCeGx, wCeGz, wSegN, wMood, wLight, wFloor]) {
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
      const grids = { wSolid, wLamp, wVar, wTint, wCe, wFl, wFlGx, wFlGz, wCeGx, wCeGz, wSegN, wMood, wLight, wFloor };
      for (const k of Object.keys(grids)) out[k] = sum(grids[k]);
      out.flags = [wHasCe, wHasFl, wHasLean, wHasSeg, wHasSlope, wMoodAny, wHasTint].map((v) => (v ? 1 : 0)).join('');
      return out;
    };

    Object.assign(S, { windowFlags, hasWindowSegs, hasWindowLean, hasWindowTint, tintAt,
      DEG, R, setRotation, makeTarget, render, renderPixels, probeRay,
      getColFallbacks, windowDigest, windowParts, segOut, segHit, leanHit, boundedTime, setRayReach });
  }
  (root.Level0Parts || (root.Level0Parts = {}))['10-raycaster'] = install;
})(window);
