'use strict';

// Builds preview and final light maps from chunks, intersections and lamp levels.
// Copies completed bakes into the window.
(function (root) {
  function install(S) {
    const { CEIL, CS, SEG_STRIDE, LR, CL, CENTER_LI, wLayers, store, key, chunk, windowState, inWindow, copyLight,
      DIM_LAMP, DEEP_DIM_LAMP, boundedTime } = S;
    const { STOREY_SPAN, STOREY_H, OPEN_UP, OPEN_DN, storeyOf, physCx, storeyFromY } = S.Arch.level0;

    /* ---------- Lighting ---------- */
    const h2 = CEIL * CEIL;
    const DEEP_BLACK = 0.011;
    // A generated record's fixtures and heights are immutable. Replacing a plan
    // drops its record, so neighbouring bakes cannot read stale lamps.
    let bakeEmitters;
    function chunkEmitters(ch) {
      const cache = bakeEmitters || (bakeEmitters = new WeakMap());
      const cached = cache.get(ch);
      if (cached) return cached;
      const out = [], ox = ch.cx * CS, oz = ch.cz * CS;
      const power = S.Arch.BIOMES[ch.finC].light.power;
      for (let k = 0; k < CS * CS; k++) {
        const v = ch.lamp[k];
        if (v !== 1 && v !== 3) continue;
        out.push(ox + k % CS + 0.5, oz + (k / CS | 0) + 0.5,
          ch.ce[k] + ch.ceGx[k] * 0.5 + ch.ceGz[k] * 0.5, power * (v === 1 ? 1 : DEEP_DIM_LAMP));
      }
      cache.set(ch, out);
      return out;
    }

    function bakeLampsNear(cx, cz, reach, neighbours) {
      const out = [], x0 = cx * CS - reach, z0 = cz * CS - reach, x1 = (cx + 1) * CS + reach, z1 = (cz + 1) * CS + reach;
      for (const ch of neighbours) {
        const lamps = chunkEmitters(ch);
        const fixture = S.FIXTURE[ch.finC];
        for (let l = 0; l < lamps.length; l += 4) {
          const x = lamps[l], z = lamps[l + 1];
          if (x < x0 || x > x1 || z < z0 || z > z1) continue;
          if (fixture) (out.beams ||= [])[out.length >> 2] = fixture;
          out.push(x, z, lamps[l + 2], lamps[l + 3]);
        }
      }
      return out;
    }

    // Lamps around a chunk (its own and its neighbours'), as flat [x, z, height, weight, ...].
    // Only lamps within `reach` metres of the chunk's own square are kept.
    function lampsNear(cx, cz, reach) {
      const out = [], x0 = cx * CS - reach, z0 = cz * CS - reach, x1 = (cx + 1) * CS + reach, z1 = (cz + 1) * CS + reach;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const ch = chunk(cx + dx, cz + dz);
        for (let k = 0; k < CS * CS; k++) {
          const v = ch.lamp[k];
          if (v !== 1 && v !== 3) continue;
          const x = ch.cx * CS + (k % CS) + 0.5, z = ch.cz * CS + Math.floor(k / CS) + 0.5;
          if (x >= x0 && x <= x1 && z >= z0 && z <= z1) {
            out.push(x, z, ch.ce[k] + ch.ceGx[k] * 0.5 + ch.ceGz[k] * 0.5, v === 1 ? 1 : DIM_LAMP);
          }
        }
      }
      return out;
    }

    // Cheap first light for a chunk that has not been baked yet: lamp falloff without
    // occlusion or bounce. It leaks through walls a little and is replaced by the bake.
    // `stride` sets the sample spacing in texels: 2 = every 0.5 m (camera chunk), 4 = every
    // 1 m. Samples sit on a lattice that includes the chunk's edges, and every texel is
    // interpolated between its four samples, so the preview has no blocks and meets its
    // neighbours' previews without a seam. A deep chunk uses the bake's own lamps, falloff
    // and exposure, so the bake that replaces it adds shadow and bounce, not a new level.
    function provisional(ch, stride) {
      const S = stride || 1, N = CL / S + 1, quantum = ch.kind === 'quantum';
      ch.light = new Float32Array(CL * CL);
      ch.floor = new Float32Array(CL * CL);
      const secondary = storeyOf(ch.cx) !== windowState.ws;
      const lamps = quantum ? bakeLampsNear(ch.cx, ch.cz, 8, (() => {
        const n = [];
        for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
          const nb = secondary && (dx || dz) ? store.get(key(ch.cx + dx, ch.cz + dz)) : chunk(ch.cx + dx, ch.cz + dz);
          if (nb) n.push(nb);
        }
        return n;
      })()) : lampsNear(ch.cx, ch.cz, 6);
      const reach2 = quantum ? 64 : 36, samples = new Float32Array(N * N);
      for (let v = 0; v < N; v++) for (let u = 0; u < N; u++) {
        const lx = u * S / LR, lz = v * S / LR;
        const x = ch.cx * CS + lx, z = ch.cz * CS + lz;
        const ix = Math.min(CS - 1, lx | 0), iz = Math.min(CS - 1, lz | 0);
        const fk = iz * CS + ix;
        const flr = ch.fl[fk] + ch.flGx[fk] * (lx - ix) + ch.flGz[fk] * (lz - iz);
        let e = 0;
        for (let l = 0; l < lamps.length; l += 4) {
          const dx = lamps[l] - x, dz = lamps[l + 1] - z, d2 = dx * dx + dz * dz;
          if (d2 >= reach2) continue;
          const height = lamps[l + 2] - flr;
          if (quantum) {
            if (height > 0.035) e += lampFalloff(lamps, l, d2, dz, height);
          } else if (height === CEIL) {
            const q = 1 + d2 / h2;
            e += lamps[l + 3] / (q * Math.sqrt(q));
          } else {
            const q = 1 + d2 / (height * height);
            e += lamps[l + 3] * ((h2 / (height * height)) / (q * Math.sqrt(q)));
          }
        }
        // The deep bake's exposure with its bounce term taken as the direct light itself.
        samples[v * N + u] = quantum ? deepExposure(0.84 * e, ch.mood) : (0.16 + 0.62 * e) * ch.mood;
      }
      for (let j = 0; j < CL; j++) {
        const fv = (j + 0.5) / S, v0 = Math.min(N - 2, fv | 0), tv = fv - v0;
        for (let i = 0; i < CL; i++) {
          const fu = (i + 0.5) / S, u0 = Math.min(N - 2, fu | 0), tu = fu - u0, s = v0 * N + u0;
          const top = samples[s] + (samples[s + 1] - samples[s]) * tu;
          const bottom = samples[s + N] + (samples[s + N + 1] - samples[s + N]) * tu;
          const value = top + (bottom - top) * tv;
          ch.light[j * CL + i] = value;
          ch.floor[j * CL + i] = value * 0.92;
        }
      }
    }

    // The real bake for one chunk, as a generator so it can run in short slices. It lights
    // the chunk plus a margin (lamps up to 8 m away, wall occlusion, a diffusion pass
    // for bounce light, contact shadow) and keeps the chunk's own samples.
    const PAD = 4;
    // Lamp centres and light texels are on fixed grids. All rays with the same horizontal
    // displacement visit the same relative cells at the same times, regardless of height.
    let bakeRayPaths = null;
    function bakeRayPath(paths, id, dx, dz, gw) {
      const ax = 0.5 - dx, az = 0.5 - dz;
      let mx = Math.floor(ax), mz = Math.floor(az);
      const sx = dx > 0 ? 1 : -1, sz = dz > 0 ? gw : -gw;
      const ddx = Math.abs(1 / dx), ddz = Math.abs(1 / dz);
      let nx = (dx > 0 ? mx + 1 - ax : ax - mx) * ddx;
      let nz = (dz > 0 ? mz + 1 - az : az - mz) * ddz;
      const n = Math.abs(mx) + Math.abs(mz), base = id * 16;
      let offset = 0;
      for (let q = base; q < base + n; q++) {
        paths.edge[q] = Math.min(nx, nz);
        if (nx < nz) { offset += sx; nx += ddx; } else { offset += sz; nz += ddz; }
        paths.cell[q + 1] = offset;
      }
      paths.edge[base + n] = 1;
      return (paths.len[id] = n + 1);
    }

    const BAKE_FACE = 15;
    // Pack only occupied slots and precompute the fixed part of boundedTime. A face can
    // otherwise have its plane and basis rebuilt for thousands of sample-to-lamp rays.
    function bakeFaces(grid, segGrid, segData, lean, offsets, gw, gx0, gz0) {
      let n = 0;
      const start = new Int32Array(segGrid.length + 1), cells = new Uint8Array(segGrid.length);
      for (let c = 0; c < segGrid.length; c++) {
        cells[c] = (grid[c] === 1 ? 1 : 0) | (segGrid[c] ? 2 : 0);
        n += segGrid[c] * BAKE_FACE;
        start[c + 1] = n;
      }
      const data = new Float64Array(n);
      for (let c = 0; c < segGrid.length; c++) {
        if (!segGrid[c]) continue;
        const mx = gx0 + c % gw, mz = gz0 + Math.floor(c / gw);
        for (let o = offsets ? offsets[c] : c * SEG_STRIDE, p = start[c]; p < start[c + 1]; o += 4, p += BAKE_FACE) {
          const ax = mx + segData[o], az = mz + segData[o + 1];
          const dx = mx + segData[o + 2] - ax, dz = mz + segData[o + 3] - az;
          const y0 = lean[o], h = lean[o + 1] - y0;
          data[p] = ax; data[p + 1] = az; data[p + 2] = dx; data[p + 3] = dz; data[p + 4] = y0;
          if (y0 === -1) continue;
          const vy = h > 1e-6 ? h : 0, vx = vy ? lean[o + 2] * h : lean[o + 2], vz = vy ? lean[o + 3] * h : lean[o + 3];
          const dd = dx * dx + dz * dz, dv = dx * vx + dz * vz, vv = vx * vx + vy * vy + vz * vz;
          data[p + 5] = vx; data[p + 6] = vy; data[p + 7] = vz;
          data[p + 8] = -dz * vy; data[p + 9] = dz * vx - dx * vz; data[p + 10] = dx * vy;
          data[p + 11] = dd; data[p + 12] = dv; data[p + 13] = vv; data[p + 14] = dd * vv - dv * dv;
        }
      }
      return { start, data, cells };
    }

    // Floor probes under a solid low wall aren't air samples. Keep their floor shadow,
    // but don't project it up a shaft wall where a real partition stops below the opening.
    function bakeMarkPartitionFootprints(open, faces, slabs, bounded, first, width, pitch) {
      const { start, data } = faces, { gw, open: openings, floor, flGx, flGz } = slabs;
      for (let z = 0; z < width; z++) for (let x = 0; x < width; x++) {
        const c = first + z * gw + x;
        if (!bounded[c] || !(openings[c] & OPEN_UP) || flGx[c] || flGz[c]) continue;
        for (let p = start[c], end = start[c + 1]; p < end; p += BAKE_FACE) {
          const y = data[p + 4];
          if (!data[p + 9] || data[p + 6] || y <= floor[c] + 0.015) continue;
          // A clipped horizontal face may be a soffit, not the top of a wall on the floor.
          let seated = false;
          for (let q = start[c]; q < end; q += BAKE_FACE) {
            const h = data[q + 6], base = data[q + 4];
            if (h > 0 && base <= floor[c] + 0.015 && base + h === y) { seated = true; break; }
          }
          if (!seated) continue;
          // The generator clips rectangular caps to their owner cell, with D along x and V along z.
          const ax = data[p], az = data[p + 1], bx = ax + data[p + 2], bz = az + data[p + 7];
          const mx = slabs.gx0 + c % gw, mz = slabs.gz0 + (c / gw | 0);
          for (let j = 0; j < LR; j++) {
            const sz = mz + (j + 0.5) / LR;
            if (!(sz > az && sz < bz)) continue;
            for (let i = 0; i < LR; i++) {
              const sx = mx + (i + 0.5) / LR, k = (z * LR + j) * pitch + x * LR + i;
              if (open[k] && sx > ax && sx < bx) open[k] = 2;
            }
          }
        }
      }
    }

    function bakeWallLight(light, open, k, pitch) {
      let sum = 0, n = 0;
      for (let z = -pitch; z <= pitch; z += pitch) for (let x = -1; x <= 1; x++) {
        const kk = k + z + x;
        if (open[kk] === 1) { sum += light[kk]; n++; }
      }
      return n ? sum / n : light[k];
    }

    function bakeSegBlocks(faces, c, ax, az, dx, dz, ay, dy, lo, hi, boundedOnly) {
      const { start, data } = faces;
      for (let p = start[c], end = start[c + 1]; p < end; p += BAKE_FACE) {
        const x0 = data[p], z0 = data[p + 1], ex = data[p + 2], ez = data[p + 3], y0 = data[p + 4];
        if (y0 !== -1) {
          const nx = data[p + 8], ny = data[p + 9], nz = data[p + 10];
          const den = dx * nx + dy * ny + dz * nz;
          if (Math.abs(den) < 1e-9) continue;
          const t = ((x0 - ax) * nx + (y0 - ay) * ny + (z0 - az) * nz) / den;
          const det = data[p + 14];
          if (!(t > 1e-9 && t >= lo && t <= hi) || det < 1e-9) continue;
          const px = ax + dx * t - x0, py = ay + dy * t - y0, pz = az + dz * t - z0;
          const r1 = ex * px + ez * pz, r2 = data[p + 5] * px + data[p + 6] * py + data[p + 7] * pz;
          const dv = data[p + 12];
          const u = (r1 * data[p + 13] - r2 * dv) / det, v = (data[p + 11] * r2 - dv * r1) / det;
          if (!(u < 0 || u > 1 || v < 0 || v > 1)) return true;
        } else if (!boundedOnly) {
          const den = dx * ez - dz * ex;
          if (Math.abs(den) < 1e-9) continue;
          const t = ((x0 - ax) * ez - (z0 - az) * ex) / den;
          if (!(t > lo && t < hi)) continue;
          const u = ((x0 - ax) * dz - (z0 - az) * dx) / den;
          if (u >= 0 && u <= 1) return true;
        }
      }
      return false;
    }

    function bakeSlopeOutside(y, sx, sz, k, ay, dy, x, z, dx, dz, lo, hi, gw, gx0, gz0, sign) {
      const d = y - ay + sx * (x - gx0 - k % gw) + sz * (z - gz0 - (k / gw | 0));
      const slope = sx * dx + sz * dz - dy;
      return sign * (d + slope * (sign * slope > 0 ? hi : lo)) > 1e-5;
    }

    function bakeThinSee(paths, faces, slabs, c, ax, az, ay, dx, dz, dy) {
      // Within 8 m, dx and dz are odd multiples of 1/8 m (from -7.875 to 7.875).
      // Even the longest of those paths crosses fewer than 16 cell boundaries.
      const { gw, gx0, gz0, floor, flGx, flGz, ceil, ceGx, ceGz, open } = slabs;
      const id = (dx * 4 + 31.5) + (dz * 4 + 31.5) * 64, base = id * 16;
      const end = base + (paths.len[id] || bakeRayPath(paths, id, dx, dz, gw));
      const edge = paths.edge, cell = paths.cell, cells = faces.cells;
      // Test each air span, not just its walls. Open ceilings (OPEN_UP) let rays rise into the
      // storeys above; solid slabs stop them.
      for (let q = base, lo = 0, low = ay; q < end; q++) {
        const k = c + cell[q], hi = edge[q], flags = cells[k], high = ay + dy * hi;
        if (flags & 1) return false;
        const op = open ? open[k] : 0;
        if (!(op & OPEN_DN)) {
          if (flGx[k] || flGz[k] ?
            bakeSlopeOutside(floor[k], flGx[k], flGz[k], k, ay, dy, ax, az, dx, dz, lo, hi, gw, gx0, gz0, 1) :
            floor[k] > low + 1e-5) return false;
        }
        if (!(op & OPEN_UP)) {
          if (ceGx[k] || ceGz[k] ?
            bakeSlopeOutside(ceil[k], ceGx[k], ceGz[k], k, ay, dy, ax, az, dx, dz, lo, hi, gw, gx0, gz0, -1) :
            ceil[k] < high - 1e-5) return false;
        }
        if ((flags & 2) && bakeSegBlocks(faces, k, ax, az, dx, dz, ay, dy, lo, hi, false)) return false;
        lo = hi; low = high;
      }
      return true;
    }

    const PORTAL_REACH = 5, PORTAL_REACH2 = PORTAL_REACH * PORTAL_REACH;
    // Select only opposite-storey chunks reachable from an aperture near the bake.
    // Use the same stencil for cached and cold chunks so window residency cannot change the light.
    function bakePortalChunks(open, mask, ox, oz, pad, picks) {
      const min = CS - pad, max = 2 * CS + pad;
      for (let k = 0; k < open.length && picks !== 0x1ff; k++) {
        if (!(open[k] & mask)) continue;
        const x = ox + k % CS, z = oz + (k / CS | 0);
        const bx = Math.max(min - x - 1, 0, x - max), bz = Math.max(min - z - 1, 0, z - max);
        if (bx * bx + bz * bz >= 64) continue;
        const x0 = Math.max(0, Math.floor((x - PORTAL_REACH) / CS)), x1 = Math.min(2, Math.floor((x + 1 + PORTAL_REACH) / CS));
        const z0 = Math.max(0, Math.floor((z - PORTAL_REACH) / CS)), z1 = Math.min(2, Math.floor((z + 1 + PORTAL_REACH) / CS));
        for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) {
          const bit = 1 << (j * 3 + i);
          if (picks & bit) continue;
          const dx = Math.max(i * CS - x - 1, 0, x - (i + 1) * CS);
          const dz = Math.max(j * CS - z - 1, 0, z - (j + 1) * CS);
          if (dx * dx + dz * dz <= PORTAL_REACH2) picks |= bit;
        }
      }
      return picks;
    }

    let crossTiles;
    function bakeCrossTile(ch) {
      const cache = crossTiles || (crossTiles = new WeakMap());
      let tile = cache.get(ch);
      if (!tile) {
        const gx0 = ch.cx * CS, gz0 = ch.cz * CS;
        tile = { gw: CS, gx0, gz0, open: ch.open, floor: ch.fl, flGx: ch.flGx, flGz: ch.flGz,
          ceil: ch.ce, ceGx: ch.ceGx, ceGz: ch.ceGz,
          faces: bakeFaces(ch.solid, ch.segN, ch.seg, ch.segLean, null, CS, gx0, gz0) };
        cache.set(ch, tile);
      }
      return tile;
    }

    function* bakeCrossLayer(ch, storeys, picks, pad) {
      const tiles = [], lamps = [], shiftX = storeys * STOREY_SPAN * CS, y = storeys * STOREY_H;
      const x0 = ch.cx * CS - pad - 8, z0 = ch.cz * CS - pad - 8;
      const x1 = (ch.cx + 1) * CS + pad + 8, z1 = (ch.cz + 1) * CS + pad + 8;
      let next = 0;
      for (let n = 0; n < 9; n++) {
        if (!(picks & (1 << n))) continue;
        const cx = ch.cx + storeys * STOREY_SPAN + n % 3 - 1, cz = ch.cz + (n / 3 | 0) - 1;
        const nb = store.get(key(cx, cz)) || chunk(cx, cz);
        const tile = tiles[n] = bakeCrossTile(nb);
        if (storeys === 1 && nb.hasOpen) {
          next = bakePortalChunks(nb.open, OPEN_UP, (n % 3) * CS, (n / 3 | 0) * CS, pad, next);
        }
        const fixtures = chunkEmitters(nb);
        for (let l = 0; l < fixtures.length; l += 4) {
          const lx = fixtures[l], x = lx - shiftX, z = fixtures[l + 1];
          if (x < x0 || x > x1 || z < z0 || z > z1) continue;
          const by = fixtures[l + 2], w = fixtures[l + 3];
          if (storeys > 0) {
            lamps.push(x, z, y + by, w);
          } else {
            // The diffuser faces down. Model one upward bounce from the carpet directly
            // beneath it, not direct light from the back of the fixture.
            const k = (Math.floor(z) - tile.gz0) * CS + Math.floor(lx) - tile.gx0;
            const fl = nb.fl[k] + 0.5 * (nb.flGx[k] + nb.flGz[k]), h = by - fl;
            if (nb.solid[k] || (nb.open[k] & OPEN_DN) || h <= 0.035 ||
                bakeSegBlocks(tile.faces, k, lx, z, 0, 0, fl + 0.015, h - 0.035, 0, 1, false)) continue;
            const f = nb.finF[k] & 127;
            let bounce = 0.42;
            if (f) {
              const sum = mean => mean[0] + mean[1] + mean[2];
              bounce *= sum(S.FLOORS[f].mean) / sum(S.CARPET.mean);
            }
            lamps.push(x, z, y + fl + 0.015, w * bounce * trofferFalloff(0, h));
          }
        }
        yield;
      }
      return { tiles, lamps, shiftX, y, next, via: null, bins: null };
    }

    function bakeCrossSpan(faces, slabs, k, ax, az, ay, dx, dz, dy, lo, hi) {
      const flags = faces.cells[k];
      if (flags & 1) return false;
      const { gw, gx0, gz0, floor, flGx, flGz, ceil, ceGx, ceGz, open } = slabs, op = open[k];
      if (!(op & OPEN_DN) &&
          bakeSlopeOutside(floor[k], flGx[k], flGz[k], k, ay, dy, ax, az, dx, dz, lo, hi, gw, gx0, gz0, 1)) return false;
      if (!(op & OPEN_UP) &&
          bakeSlopeOutside(ceil[k], ceGx[k], ceGz[k], k, ay, dy, ax, az, dx, dz, lo, hi, gw, gx0, gz0, -1)) return false;
      return !(flags & 2) || !bakeSegBlocks(faces, k, ax, az, dx, dz, ay, dy, lo, hi, false);
    }

    function bakeCrossOpen(layer, x, z) {
      const tile = layer.tiles[(z / CS | 0) * 3 + (x / CS | 0)];
      return tile ? tile.open[(z % CS) * CS + x % CS] : 0;
    }

    function bakeRemoteSpan(layer, k, gw, ax, az, ay, dx, dz, dy, lo, hi) {
      const x = k % gw, z = k / gw | 0, tile = layer.tiles[(z / CS | 0) * 3 + (x / CS | 0)];
      return tile && bakeCrossSpan(tile.faces, tile, (z % CS) * CS + x % CS,
        ax + layer.shiftX, az, ay - layer.y, dx, dz, dy, lo, hi);
    }

    // Both sides of a storey boundary must be open. Clip the horizontal DDA path to
    // each storey's air spans, so slopes, slab rims and walls on either side cast shadows.
    function bakeCrossSee(paths, faces, slabs, c, ax, az, ay, dx, dz, dy, d2, layer) {
      const { gw, gx0, gz0, open } = slabs;
      const up = layer.y > 0, via = layer.via, near = via || layer;
      const t1 = ((up ? STOREY_H : 0) - ay) / dy, t2 = via ? (2 * STOREY_H - ay) / dy : 1;
      if (!(t1 > 0 && t1 < t2 && t2 <= 1) || d2 * (t2 - t1) ** 2 > PORTAL_REACH2 ||
          (via && d2 * (1 - t2) ** 2 > PORTAL_REACH2)) return false;
      const x1 = Math.floor(ax + dx * t1) - gx0, z1 = Math.floor(az + dz * t1) - gz0;
      if (!(open[z1 * gw + x1] & (up ? OPEN_UP : OPEN_DN)) ||
          !(bakeCrossOpen(near, x1, z1) & (up ? OPEN_DN : OPEN_UP))) return false;
      if (via) {
        const x2 = Math.floor(ax + dx * t2) - gx0, z2 = Math.floor(az + dz * t2) - gz0;
        if (!(bakeCrossOpen(via, x2, z2) & OPEN_UP) || !(bakeCrossOpen(layer, x2, z2) & OPEN_DN)) return false;
      }
      const id = (dx * 4 + 31.5) + (dz * 4 + 31.5) * 64, base = id * 16;
      const end = base + (paths.len[id] || bakeRayPath(paths, id, dx, dz, gw));
      for (let q = base, lo = 0; q < end; q++) {
        const k = c + paths.cell[q], hi = paths.edge[q];
        if (hi <= lo) continue;
        if (lo < t1 && !bakeCrossSpan(faces, slabs, k, ax, az, ay, dx, dz, dy, lo, Math.min(hi, t1))) return false;
        if (hi > t1 && lo < t2 && !bakeRemoteSpan(near, k, gw, ax, az, ay, dx, dz, dy, Math.max(lo, t1), Math.min(hi, t2))) return false;
        if (hi > t2 && !bakeRemoteSpan(layer, k, gw, ax, az, ay, dx, dz, dy, Math.max(lo, t2), hi)) return false;
        lo = hi;
      }
      return true;
    }

    function bakeCrossLight(layers, paths, faces, slabs, c, bin, x, z, flr, ay) {
      let e = 0;
      for (const layer of layers) {
        const { lamps, bins, y } = layer, up = y > 0, reach2 = up ? 64 : PORTAL_REACH2;
        for (let p = bins.start[bin], end = bins.start[bin + 1]; p < end; p++) {
          const l = bins.ids[p], dx = lamps[l] - x, dz = lamps[l + 1] - z, d2 = dx * dx + dz * dz;
          if (d2 >= reach2) continue;
          const by = lamps[l + 2], height = up ? by - flr : flr - by;
          if (height <= 0.035 ||
              !bakeCrossSee(paths, faces, slabs, c, x, z, ay, dx, dz, by - ay - (up ? 0.02 : 0), d2, layer)) continue;
          const tail = up ? 1 : Math.min(1, (PORTAL_REACH2 - d2) / 9);
          e += lamps[l + 3] * trofferFalloff(d2, height) * tail;
        }
      }
      return e;
    }

    // Recessed lamps concentrate their output beneath the lens. Strips
    // spread it along their long (z) axis. Keep the ordinary bake unchanged.
    function lampFalloff(lamps, l, d2, dz, height) {
      const light = lamps[l + 3] * trofferFalloff(d2, height);
      const beam = lamps.beams && lamps.beams[l >> 2];
      if (!beam) return light;
      const q = 1 + 6 * (beam === 2 ? d2 - 0.65 * dz * dz : d2) / (height * height);
      return light * (0.25 + 2.15 / (q * q));
    }

    function trofferFalloff(d2, height) {
      // Finite footprint, with a cosine for the diffuser and another at the floor.
      // Fade the outer two metres rather than painting an 8 m ring at the bake's cutoff.
      const height2 = height * height, q = d2 + height2 + 1.25;
      const tail = Math.min(1, (64 - d2) / 28);
      return 1.08 * h2 * height2 / (q * q) * tail * tail * (3 - 2 * tail);
    }

    function softExposure(light) {
      const over = light - 0.79;
      return over > 0 ? 0.79 + over / (1 + 0.9 * over) : light;
    }

    function deepExposure(raw, mood) {
      // Preserve the old 0.043 fill in working light, but let occluded samples go dark.
      const t = Math.min(1, raw * 3.5), fill = DEEP_BLACK + 0.032 * t * t * (3 - 2 * t);
      return softExposure((fill + raw) * mood);
    }
    // Each bit marks a half-metre band that is unsafe to duplicate across its two
    // fine scanlines. Full-span vertical faces are constant across the band; tips,
    // diagonals and sheared faces need the original two samples.
    function bakeCutFlags(segGrid, segData, lean, offsets) {
      const flags = new Uint8Array(segGrid.length);
      for (let c = 0; c < segGrid.length; c++) {
        for (let s = 0, o = offsets[c]; s < segGrid[c]; s++, o += 4) {
          const x = segData[o], z = segData[o + 1], X = segData[o + 2], Z = segData[o + 3];
          if ((x !== X && z !== Z) || (lean[o] !== -1 && (lean[o + 1] - lean[o] <= 1e-6 || lean[o + 2] || lean[o + 3]))) {
            flags[c] = 15;
            break;
          }
          if (x === X && z === Z) continue;
          const blocksX = x === X, a = blocksX ? z : x, b = blocksX ? Z : X;
          const lo = Math.min(a, b), hi = Math.max(a, b);
          for (let band = 0; band < 2; band++) {
            const l = 0.125 + band * 0.5, h = l + 0.25;
            if (!(hi < l || lo > h || lo < l && hi > h)) flags[c] |= 1 << (band + (blocksX ? 0 : 2));
          }
        }
      }
      return flags;
    }

    function bakeDiffuse(a, b, links, width) {
      for (let k = 0; k < links.length; k++) {
        const mask = links[k];
        if (!mask) continue;
        if (mask === 0x6f) {
          b[k] = (a[k] * 2 + a[k - 1] + a[k + 1] + a[k - width] + a[k + width]) / 6;
          continue;
        }
        let s = a[k] * 2;
        if (mask & 1) s += a[k - 1];
        if (mask & 2) s += a[k + 1];
        if (mask & 4) s += a[k - width];
        if (mask & 8) s += a[k + width];
        b[k] = s / (mask >> 4);
      }
    }

    // Each cell's sixteen samples use the same solid neighbours and wall-slot list.
    // Solid-wall distance depends only on the stencil and the subcell position.
    let bakeSolidDistances;
    function bakeContactCells(grid, segGrid, gw, first, width) {
      const solid = new Uint16Array(width * width), start = new Int32Array(width * width + 1), slots = [];
      for (let j = 0, b = 0; j < width; j++) for (let i = 0; i < width; i++, b++) {
        const c = first + j * gw + i;
        if (grid[c] !== 1) {
          let mask = 0, bit = 1;
          for (let oz = -1; oz <= 1; oz++) for (let ox = -1; ox <= 1; ox++, bit <<= 1) {
            const k = c + oz * gw + ox;
            if (grid[k] === 1) mask |= bit;
            if (segGrid[k]) slots.push(k, ox, oz);
          }
          solid[b] = mask;
        }
        start[b + 1] = slots.length;
      }
      return { solid, start, slots };
    }

    function bakeSolidNear(mask, i, j) {
      if (!mask) return 1;
      const distances = bakeSolidDistances || (bakeSolidDistances = new Float64Array(512 * LR * LR));
      const id = (mask * LR + j) * LR + i;
      let near = distances[id];
      if (near) return near;
      near = 1;
      const x = (i + 0.5) / LR, z = (j + 0.5) / LR;
      for (let oz = -1; oz <= 1; oz++) for (let ox = -1; ox <= 1; ox++, mask >>= 1) {
        if (!(mask & 1)) continue;
        const qx = Math.max(ox - x, 0, x - (ox + 1)), qz = Math.max(oz - z, 0, z - (oz + 1));
        near = Math.min(near, Math.hypot(qx, qz));
      }
      return (distances[id] = near);
    }

    // A source cell shares its lamp candidates across its sixteen fine texels.
    function bakeLampBins(lamps, grid, gw, first, width, x0, z0) {
      const start = new Int32Array(width * width + 1), ids = [];
      for (let j = 0, c = 0; j < width; j++) for (let i = 0; i < width; i++, c++) {
        if (grid[first + j * gw + i] !== 1) {
          const x = x0 + i, z = z0 + j;
          for (let l = 0; l < lamps.length; l += 4) {
            const bx = lamps[l], bz = lamps[l + 1];
            const dx = Math.max(x - bx, 0, bx - (x + 1)), dz = Math.max(z - bz, 0, bz - (z + 1));
            if (dx * dx + dz * dz <= 64) ids.push(l);
          }
        }
        start[c + 1] = ids.length;
      }
      return { start, ids };
    }

    function* bakeChunk(ch) {
      // A 2 m margin is enough for the deep plans and keeps camera-chunk bakes bounded.
      // The core, ring and guard band keep the v18 4 m margin (their light maps are golden).
      const quantum = ch.kind === 'quantum', PAD = quantum ? 2 : 4;
      const PW = CS + 2 * PAD, PL = PW * LR, x0 = ch.cx * CS - PAD, z0 = ch.cz * CS - PAD;
      // Local solid grid covering the 3 × 3 chunk neighbourhood, for fast occlusion tests.
      const GW = 3 * CS, gx0 = (ch.cx - 1) * CS, gz0 = (ch.cz - 1) * CS;
      const grid = new Uint8Array(GW * GW), moodGrid = new Float32Array(GW * GW), floorGrid = new Float32Array(GW * GW);
      const flGxGrid = new Float32Array(GW * GW), flGzGrid = new Float32Array(GW * GW);
      // Thin walls are sparse. Copy only live slots for quantum bakes (the tour
      // keeps its dense v18 snapshot). Both layouts retain cell and face order.
      const neighbours = quantum ? [] : null;
      let slots = 0;
      if (quantum) {
        for (let dz = 0; dz < 3; dz++) for (let dx = 0; dx < 3; dx++) {
          const n = chunk(ch.cx - 1 + dx, ch.cz - 1 + dz);
          neighbours.push(n);
          for (let c = 0; c < n.segN.length; c++) slots += n.segN[c];
        }
      }
      const offsets = slots ? new Int32Array(GW * GW) : null;
      const segGrid = new Uint8Array(GW * GW), segData = new Float32Array(offsets ? slots * 4 : GW * GW * SEG_STRIDE);
      const segLeanData = offsets ? new Float32Array(slots * 4) : new Float32Array(GW * GW * SEG_STRIDE).fill(-1);
      let segCursor = 0;
      let boundedGrid = null;
      for (let dz = 0; dz < 3; dz++) for (let dx = 0; dx < 3; dx++) {
        const n = neighbours ? neighbours[dz * 3 + dx] : chunk(ch.cx - 1 + dx, ch.cz - 1 + dz);
        for (let z = 0; z < CS; z++) {
          const o = (dz * CS + z) * GW + dx * CS;
          grid.set(n.solid.subarray(z * CS, z * CS + CS), o);
          moodGrid.fill(n.mood, o, o + CS);
          floorGrid.set(n.fl.subarray(z * CS, z * CS + CS), o);
          flGxGrid.set(n.flGx.subarray(z * CS, z * CS + CS), o);
          flGzGrid.set(n.flGz.subarray(z * CS, z * CS + CS), o);
          segGrid.set(n.segN.subarray(z * CS, z * CS + CS), o);
          if (n.boundedN) {
            if (!boundedGrid) boundedGrid = new Uint8Array(GW * GW);
            boundedGrid.set(n.boundedN.subarray(z * CS, (z + 1) * CS), o);
          }
          if (offsets) {
            for (let x = 0; x < CS; x++) {
              const count = segGrid[o + x] * 4;
              if (!count) continue;
              offsets[o + x] = segCursor;
              const src = (z * CS + x) * SEG_STRIDE;
              for (let s = 0; s < count; s++, segCursor++) {
                segData[segCursor] = n.seg[src + s];
                segLeanData[segCursor] = n.segLean[src + s];
              }
            }
          } else {
            segData.set(n.seg.subarray(z * CS * SEG_STRIDE, z * CS * SEG_STRIDE + CS * SEG_STRIDE), o * SEG_STRIDE);
            segLeanData.set(n.segLean.subarray(z * CS * SEG_STRIDE, z * CS * SEG_STRIDE + CS * SEG_STRIDE), o * SEG_STRIDE);
          }
        }
      }
      // Gather opening masks (OPEN_UP / OPEN_DN) across the 3x3 neighbourhood so cross-floor
      // fluorescent light spills naturally through real openings and never leaks through solid slabs.
      let openGrid = null, anyOpenUp = false, anyOpenDn = false;
      if (quantum) {
        for (let n = 0; n < 9; n++) {
          const nb = neighbours[n];
          if (!nb.hasOpen) continue;
          openGrid ||= new Uint8Array(GW * GW);
          const ox = (n % 3) * CS, oz = ((n / 3) | 0) * CS;
          for (let z = 0; z < CS; z++) for (let x = 0; x < CS; x++) {
            const v = nb.open[z * CS + x];
            if (v) {
              openGrid[(oz + z) * GW + ox + x] = v;
              if (v & OPEN_UP) anyOpenUp = true;
              if (v & OPEN_DN) anyOpenDn = true;
            }
          }
        }
      }
      const gSolid = (x, z) => { const lx = x - gx0, lz = z - gz0; return lx < 0 || lz < 0 || lx >= GW || lz >= GW || grid[lz * GW + lx] === 1; };
      // Skip the per-cell face test when the bake window has no thin walls.
      let gAnySeg = false;
      for (let i = 0; i < segGrid.length; i++) if (segGrid[i]) { gAnySeg = true; break; }
      const thinWalls = quantum && gAnySeg;
      let faces, paths, slabs;
      let crossLayers = null;
      if (thinWalls) {
        faces = bakeFaces(grid, segGrid, segData, segLeanData, offsets, GW, gx0, gz0);
        paths = bakeRayPaths || (bakeRayPaths = {
          len: new Uint8Array(64 * 64), edge: new Float64Array(64 * 64 * 16), cell: new Int16Array(64 * 64 * 16),
        });
        const ceil = new Float64Array(GW * GW), ceGx = new Float32Array(GW * GW), ceGz = new Float32Array(GW * GW);
        for (let n = 0; n < neighbours.length; n++) {
          const nb = neighbours[n], base = (n / 3 | 0) * CS * GW + (n % 3) * CS;
          for (let z = 0; z < CS; z++) {
            const o = z * CS, t = base + z * GW;
            ceil.set(nb.ce.subarray(o, o + CS), t);
            ceGx.set(nb.ceGx.subarray(o, o + CS), t);
            ceGz.set(nb.ceGz.subarray(o, o + CS), t);
          }
        }
        slabs = { gw: GW, gx0, gz0, floor: floorGrid, flGx: flGxGrid, flGz: flGzGrid,
          ceil, ceGx, ceGz, open: openGrid };
        if (anyOpenUp || anyOpenDn) {
          let up = 0, dn = 0;
          for (let n = 0; n < neighbours.length; n++) {
            const nb = neighbours[n];
            if (!nb.hasOpen) continue;
            const x = (n % 3) * CS, z = (n / 3 | 0) * CS;
            if (anyOpenUp) up = bakePortalChunks(nb.open, OPEN_UP, x, z, PAD, up);
            if (anyOpenDn) dn = bakePortalChunks(nb.open, OPEN_DN, x, z, PAD, dn);
          }
          const layers = [];
          if (up) {
            const upper = yield* bakeCrossLayer(ch, 1, up, PAD);
            if (upper.lamps.length) layers.push(upper);
            if (upper.next) {
              const far = yield* bakeCrossLayer(ch, 2, upper.next, PAD);
              far.via = upper;
              if (far.lamps.length) layers.push(far);
            }
          }
          if (dn) {
            const lower = yield* bakeCrossLayer(ch, -1, dn, PAD);
            if (lower.lamps.length) layers.push(lower);
          }
          if (layers.length) crossLayers = layers;
        }
      }
      const gMood = (x, z) => { const lx = x - gx0, lz = z - gz0; return lx >= 0 && lz >= 0 && lx < GW && lz < GW ? moodGrid[lz * GW + lx] : 1; };
      // The floor plane at a continuous point (a ramp sample, not the cell's low corner).
      const gFloorAt = (x, z) => {
        const ix = Math.floor(x), iz = Math.floor(z), lx = ix - gx0, lz = iz - gz0;
        if (lx < 0 || lz < 0 || lx >= GW || lz >= GW) return 0;
        const k = lz * GW + lx;
        return floorGrid[k] + flGxGrid[k] * (x - ix) + flGzGrid[k] * (z - iz);
      };
      // Bounded walls and caps use the same exact face intersection as canvas and DOM.
      const gSegBlocks = (mx, mz, ax, az, dx, dz, ay, dy, lo, hi, boundedOnly) => {
        const i = (mz - gz0) * GW + (mx - gx0), n = segGrid[i];
        if (thinWalls) return bakeSegBlocks(faces, i, ax, az, dx, dz, ay, dy, lo, hi, boundedOnly);
        for (let k = 0; k < n; k++) {
          const o = i * SEG_STRIDE + k * 4;
          const l = segLeanData[o];
          const x0 = mx + segData[o], z0 = mz + segData[o + 1], x1 = mx + segData[o + 2], z1 = mz + segData[o + 3];
          const ex = x1 - x0, ez = z1 - z0;
          if (l !== -1) {
            if (boundedTime(x0, l, z0, ex, ez, segLeanData[o + 1] - l, segLeanData[o + 2], segLeanData[o + 3],
              ax, ay, az, dx, dy, dz, lo, hi) !== Infinity) return true;
          } else if (!boundedOnly) {
            const den = dx * ez - dz * ex;
            if (Math.abs(den) < 1e-9) continue;
            const t = ((x0 - ax) * ez - (z0 - az) * ex) / den, u = ((x0 - ax) * dz - (z0 - az) * dx) / den;
            if (t > lo && t < hi && u >= 0 && u <= 1) return true;
          }
        }
        return false;
      };
      const see = (ax, az, ay, bx, bz, by) => {
        const dx = bx - ax, dy = by - ay, dz = bz - az;
        let mx = Math.floor(ax), mz = Math.floor(az);
        const tx = Math.floor(bx), tz = Math.floor(bz);
        const sx = dx > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
        const ddx = dx !== 0 ? Math.abs(1 / dx) : Infinity, ddz = dz !== 0 ? Math.abs(1 / dz) : Infinity;
        let nx = dx !== 0 ? (dx > 0 ? mx + 1 - ax : ax - mx) * ddx : Infinity;
        let nz = dz !== 0 ? (dz > 0 ? mz + 1 - az : az - mz) * ddz : Infinity;
        if (boundedGrid && boundedGrid[(mz - gz0) * GW + mx - gx0] &&
          gSegBlocks(mx, mz, ax, az, dx, dz, ay, dy, 0, Math.min(1, nx, nz), true)) return false;
        for (let n = Math.abs(tx - mx) + Math.abs(tz - mz); n > 0; n--) {
          // Each cell's span along the ray, so a face is tested only where the renderer would
          // test it (a swept quad is indexed one cell past the piece it was clipped from).
          const edge = Math.min(nx, nz);
          if (nx < nz) { mx += sx; nx += ddx; } else { mz += sz; nz += ddz; }
          if (mx === tx && mz === tz) return !(boundedGrid && boundedGrid[(mz - gz0) * GW + mx - gx0] &&
            gSegBlocks(mx, mz, ax, az, dx, dz, ay, dy, edge, 1, true));
          const lx = mx - gx0, lz = mz - gz0;
          if (lx < 0 || lz < 0 || lx >= GW || lz >= GW || grid[lz * GW + lx] === 1) return false;
          if (gAnySeg && gSegBlocks(mx, mz, ax, az, dx, dz, ay, dy, edge, Math.min(nx, nz), false)) return false;
        }
        return true;
      };
      const lamps = thinWalls ? bakeLampsNear(ch.cx, ch.cz, PAD + 8, neighbours) : lampsNear(ch.cx, ch.cz, PAD + 8);
      const firstCell = (z0 - gz0) * GW + x0 - gx0;
      // Conservative cell bins preserve lamp order and include the core's exact 8 m edge.
      const lampBins = bakeLampBins(lamps, grid, GW, firstCell, PW, x0, z0);
      if (crossLayers) for (const layer of crossLayers) {
        layer.bins = bakeLampBins(layer.lamps, grid, GW, firstCell, PW, x0, z0);
      }
      const contact = thinWalls ? bakeContactCells(grid, segGrid, GW, firstCell, PW) : null;
      const open = new Uint8Array(PL * PL), direct = new Float32Array(PL * PL), occl = new Float32Array(PL * PL), amb = new Float32Array(PL * PL);
      const focused = lamps.beams ? new Float32Array(PL * PL) : null;
      if (thinWalls) yield;
      for (let j = 0; j < PL; j++) {
        for (let i = 0; i < PL; i++) {
          const x = x0 + (i + 0.5) / LR, z = z0 + (j + 0.5) / LR, k = j * PL + i;
          const cxl = Math.floor(x), czl = Math.floor(z);
          if (gSolid(cxl, czl)) continue;
          open[k] = 1;
          amb[k] = gMood(cxl, czl);
          const flr = gFloorAt(x, z);
          const bin = (czl - z0) * PW + cxl - x0;
          let e = 0;
          if (thinWalls) {
            const ay = flr + 0.015;
            const c = (czl - gz0) * GW + cxl - gx0;
            for (let p = lampBins.start[bin], end = lampBins.start[bin + 1]; p < end; p++) {
              const l = lampBins.ids[p];
              const bx = lamps[l], bz = lamps[l + 1], by = lamps[l + 2];
              const dx = bx - x, dz = bz - z, d2 = dx * dx + dz * dz;
              if (d2 >= 64) continue;
              const height = by - flr;
              if (height <= 0.035 || !bakeThinSee(paths, faces, slabs, c, x, z, ay, dx, dz, height - 0.035)) continue;
              const intensity = lampFalloff(lamps, l, d2, dz, height);
              if (focused && lamps.beams[l >> 2]) focused[k] += intensity;
              e += intensity;
            }
            if (crossLayers) e += bakeCrossLight(crossLayers, paths, faces, slabs, c, bin, x, z, flr, ay);
          } else
          for (let p = lampBins.start[bin], end = lampBins.start[bin + 1]; p < end; p++) {
            const l = lampBins.ids[p];
            const dx = lamps[l] - x, dz = lamps[l + 1] - z, d2 = dx * dx + dz * dz;
            if (d2 > 64 || !see(x, z, flr, lamps[l], lamps[l + 1], lamps[l + 2])) continue;
            const height = lamps[l + 2] - flr;
            if (height === CEIL) {
              const q = 1 + d2 / h2;
              e += lamps[l + 3] / (q * Math.sqrt(q));
            } else {
              const q = 1 + d2 / (height * height);
              e += lamps[l + 3] * ((h2 / (height * height)) / (q * Math.sqrt(q)));
            }
          }
          direct[k] = e;
          let near = 1;
          if (thinWalls) {
            near = bakeSolidNear(contact.solid[bin], i % LR, j % LR);
            let nearSq = near * near;
            for (let p = contact.start[bin], end = contact.start[bin + 1]; p < end; p += 3) {
              const c = contact.slots[p], mx = cxl + contact.slots[p + 1], mz = czl + contact.slots[p + 2];
              for (let s = 0; s < segGrid[c]; s++) {
                const o = offsets[c] + s * 4, y = segLeanData[o];
                if (y !== -1 && (y > flr + 0.1 || segLeanData[o + 1] < flr + 0.5)) continue;
                const ax = segData[o], az = segData[o + 1];
                const dx = segData[o + 2] - ax, dz = segData[o + 3] - az;
                const qx = x - mx - ax, qz = z - mz - az, lenSq = dx * dx + dz * dz;
                const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, (qx * dx + qz * dz) / lenSq));
                const ex = qx - t * dx, ez = qz - t * dz;
                nearSq = Math.min(nearSq, ex * ex + ez * ez);
              }
            }
            if (nearSq < near * near) near = Math.sqrt(nearSq);
          } else
          for (let oz = -1; oz <= 1; oz++) for (let ox = -1; ox <= 1; ox++) {
            if (!gSolid(cxl + ox, czl + oz)) continue;
            const qx = Math.max(cxl + ox - x, 0, x - (cxl + ox + 1)), qz = Math.max(czl + oz - z, 0, z - (czl + oz + 1));
            near = Math.min(near, Math.hypot(qx, qz));
          }
          occl[k] = thinWalls ? 0.82 + 0.18 * Math.min(1, near / 0.53) : 0.62 + 0.38 * Math.min(1, near / 0.7);
        }
        if (thinWalls && (j & 3) === 1) yield;
        if ((j & 3) === 3) yield;
      }
      // Store each thin-wall crossing once: bit 1 blocks +x and bit 2 blocks +z.
      let cut = null, links = null;
      if (thinWalls) {
        cut = new Uint8Array(PL * PL);
        const flags = bakeCutFlags(segGrid, segData, segLeanData, offsets), step = 1 / LR;
        const blocked = (x, z, east, mx, mz, crosses, span = 1) => {
          const y = gFloorAt(x, z) + 1, dx = east ? step : 0, dz = east ? 0 : step;
          return gSegBlocks(mx, mz, x, z, dx, dz, y, 0, 0, span, false) ||
            crosses && gSegBlocks(mx + (east ? 1 : 0), mz + (east ? 0 : 1), x, z, dx, dz, y, 0, 0, span, false);
        };
        // Trace at 2 texels/m, through the middle of each pair of fine scanlines.
        // Split only coarse hits to place the barrier on the actual fine edge.
        // A wall tip, shear or floor ramp can differ between scanlines: test those exactly.
        const lift = (i, j, east, c) => {
          const advance = east ? 1 : PL, across = east ? PL : 1, along = east ? i : j, band = east ? j : i;
          const bit = east ? 1 : 2, side = east ? 1 : GW, flag = 1 << (((band & 2) >> 1) + (east ? 0 : 2));
          const span = Math.min(2, PL - 1 - along), seam = span === 2 && along % LR === LR - 2;
          const next = seam ? c + side : c;
          if (!segGrid[c] && !segGrid[next]) return;
          const refine = ((flags[c] | flags[next]) & flag) || flGzGrid[c] || flGxGrid[c];
          const tx = east ? 0 : step, tz = east ? step : 0;
          const sx = x0 + (i + 0.5) / LR, sz = z0 + (j + 0.5) / LR;
          const mx = x0 + (i / LR | 0), mz = z0 + (j / LR | 0);
          if (!refine && !blocked(sx + tx * 0.5, sz + tz * 0.5, east, mx, mz, seam, span)) return;
          for (let s = 0; s < span; s++) {
            const k = j * PL + i + s * advance, other = k + across;
            const first = open[k] && open[k + advance], second = open[other] && open[other + advance];
            if (!first && !second) continue;
            const crosses = seam && s === 1;
            if (!segGrid[c] && !crosses) continue;
            const x = sx + (east ? s * step : 0), z = sz + (east ? 0 : s * step);
            if (refine) {
              if (first && blocked(x, z, east, mx, mz, crosses)) cut[k] |= bit;
              if (second && blocked(x + tx, z + tz, east, mx, mz, crosses)) cut[other] |= bit;
            } else if (span === 1 || blocked(x + tx * 0.5, z + tz * 0.5, east, mx, mz, crosses)) {
              if (first) cut[k] |= bit;
              if (second) cut[other] |= bit;
            }
          }
        };
        for (let j = 0; j < PL; j += 2) {
          for (let i = 0; i < PL; i += 2) {
            const c = (z0 - gz0 + (j / LR | 0)) * GW + x0 - gx0 + (i / LR | 0);
            lift(i, j, true, c);
            lift(i, j, false, c);
          }
          if ((j & 2) === 2) yield;
        }
        // Cache allowed cardinal links and the diffusion divisor for all 40 passes.
        links = new Uint8Array(PL * PL);
        for (let j = 0; j < PL; j++) for (let i = 0; i < PL; i++) {
          const k = j * PL + i;
          if (!open[k]) continue;
          let mask = 0, n = 2;
          if (i > 0 && open[k - 1] && !(cut[k - 1] & 1)) { mask |= 1; n++; }
          if (i < PL - 1 && open[k + 1] && !(cut[k] & 1)) { mask |= 2; n++; }
          if (j > 0 && open[k - PL] && !(cut[k - PL] & 2)) { mask |= 4; n++; }
          if (j < PL - 1 && open[k + PL] && !(cut[k] & 2)) { mask |= 8; n++; }
          links[k] = mask | n << 4;
        }
      }
      let a = Float32Array.from(direct), b = new Float32Array(PL * PL);
      for (let it = 0; it < 40; it++) {
        if (cut) {
          bakeDiffuse(a, b, links, PL);
        } else
        for (let j = 0; j < PL; j++) for (let i = 0; i < PL; i++) {
          const k = j * PL + i;
          if (!open[k]) continue;
          let s = a[k] * 2, n = 2;
          if (i > 0 && open[k - 1]) { s += a[k - 1]; n++; }
          if (i < PL - 1 && open[k + 1]) { s += a[k + 1]; n++; }
          if (j > 0 && open[k - PL]) { s += a[k - PL]; n++; }
          if (j < PL - 1 && open[k + PL]) { s += a[k + PL]; n++; }
          b[k] = s / n;
        }
        const t = a; a = b; b = t;
        if ((it & 7) === 7) yield;
      }
      // Blend the ambient floor between chunks. If every open sample has mood 1, keep
      // the v18 light calculation unchanged.
      let anyAmb = false;
      for (let k = 0; k < amb.length; k++) if (open[k] && amb[k] !== 1) { anyAmb = true; break; }
      if (anyAmb) {
        const tmp = new Float32Array(PL * PL);
        for (let pass = 0; pass < 2; pass++) {
          if (cut) {
            for (let j = 0; j < PL; j++) for (let i = 0; i < PL; i++) {
              const k = j * PL + i;
              if (!open[k]) { tmp[k] = amb[k]; continue; }
              const mask = links[k], west = mask & 1, east = mask & 2, north = mask & 4, south = mask & 8;
              let s = 0, n = 0;
              for (let oz = -1; oz <= 1; oz++) for (let ox = -1; ox <= 1; ox++) {
                const ii = i + ox, jj = j + oz;
                if (ii < 0 || jj < 0 || ii >= PL || jj >= PL) continue;
                const kk = jj * PL + ii;
                if (!open[kk]) continue;
                const h = ox < 0 ? west : ox > 0 ? east : true, v = oz < 0 ? north : oz > 0 ? south : true;
                if (!ox || !oz) {
                  if (!h || !v) continue;
                } else {
                  // A diagonal may round a wall tip, but may not cross a blocked corner.
                  const viaX = h && (links[k + ox] & (oz < 0 ? 4 : 8));
                  const viaZ = v && (links[k + oz * PL] & (ox < 0 ? 1 : 2));
                  if (!viaX && !viaZ) continue;
                }
                s += amb[kk]; n++;
              }
              tmp[k] = s / n;
            }
          } else
          for (let j = 0; j < PL; j++) for (let i = 0; i < PL; i++) {
            const k = j * PL + i;
            if (!open[k]) { tmp[k] = amb[k]; continue; }
            let s = 0, n = 0;
            for (let oz = -1; oz <= 1; oz++) for (let ox = -1; ox <= 1; ox++) {
              const ii = i + ox, jj = j + oz;
              if (ii < 0 || jj < 0 || ii >= PL || jj >= PL) continue;
              const kk = jj * PL + ii;
              if (!open[kk]) continue;
              s += amb[kk]; n++;
            }
            tmp[k] = n ? s / n : amb[k];
          }
          amb.set(tmp);
        }
      }
      const light = new Float32Array(PL * PL);
      for (let k = 0; k < light.length; k++) {
        // Wall-aware bounce softens the direct field without filling in the shadow
        // from an occluding partition or a run of fixtures that are off.
        const m = amb[k];
        light[k] = thinWalls ? deepExposure(0.23 * direct[k] + 0.61 * a[k], m)
          : quantum ? 0.62 * direct[k] * (m >= 0.3 ? m : 1) + (0.035 + 0.30 * a[k]) * m
          : m === 1 ? 0.09 + 0.56 * direct[k] + 0.36 * a[k]
          : 0.56 * direct[k] * (m >= 0.3 ? m : 1) + (0.09 + 0.36 * a[k]) * m;
      }
      // Copy open neighbours into wall samples so bilinear lookups near walls stay lit.
      for (let j = 0; j < PL; j++) for (let i = 0; i < PL; i++) {
        const k = j * PL + i;
        if (open[k]) continue;
        let s = 0, n = 0, o = 0;
        for (let oz = -1; oz <= 1; oz++) for (let ox = -1; ox <= 1; ox++) {
          const ii = i + ox, jj = j + oz;
          if (ii < 0 || jj < 0 || ii >= PL || jj >= PL) continue;
          const kk = jj * PL + ii;
          if (open[kk]) { s += light[kk]; o += occl[kk]; n++; }
        }
        if (thinWalls && !n) light[k] = DEEP_BLACK;
        else light[k] = n ? s / n : 0.06;
        occl[k] = n ? o / n : 0.6;
      }
      const L1 = new Float32Array(CL * CL), F1 = new Float32Array(CL * CL), off = PAD * LR;
      // Pale floor and wall tile return more light into unlit bays than
      // carpet. Retain the contact shadow and roll off in working light.
      const fill = S.Arch.BIOMES[ch.finC].light.fill || 0;
      for (let j = 0; j < CL; j++) for (let i = 0; i < CL; i++) {
        const k = (j + off) * PL + i + off;
        const diffuse = fill ? fill / (1 + 4 * light[k]) : 0;
        L1[j * CL + i] = light[k] + diffuse;
        // Keep bounced wall light, but don't diffuse the footprint of a
        // recessed lens across the entire floor between fixtures.
        let value = light[k];
        if (focused && focused[k]) {
          const beam = deepExposure(0.64 * direct[k] + 0.15 * a[k], amb[k]);
          value += (beam - value) * focused[k] / Math.max(0.025, direct[k]);
        }
        F1[j * CL + i] = (value + diffuse) * occl[k];
      }
      if (thinWalls && anyOpenUp && boundedGrid) {
        bakeMarkPartitionFootprints(open, faces, slabs, boundedGrid, firstCell, PW, PL);
        for (let j = 0; j < CL; j++) for (let i = 0; i < CL; i++) {
          const k = (j + off) * PL + i + off;
          if (open[k] === 2) L1[j * CL + i] = bakeWallLight(light, open, k, PL);
        }
      }
      ch.light = L1; ch.floor = F1; ch.baked = true;
    }

    // Bake queue: camera's chunk first, then core, then active storey 5x5 ahead-first, then
    // loaded adjacent storeys in the vertical stack (so multi-storey atria and balconies get
    // their own bake instead of staying on provisional light).
    let queue = [], job = null, jobChunk = null;
    function planBakes() {
      const want = [];
      const add = (cx, cz) => { const ch = chunk(cx, cz); if (!ch.baked && !want.includes(ch)) want.push(ch); };
      const sx0 = windowState.ws * STOREY_SPAN;
      add(windowState.wcx + sx0, windowState.wcz);
      if (windowState.ws === 0) {
        for (let cz = 0; cz < 2; cz++) for (let cx = 0; cx < 3; cx++) if (inWindow(cx, cz)) add(cx, cz);
      }
      const fx = windowState.wdx, fz = windowState.wdz, ring = [];
      for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
        if (!dx && !dz) continue;
        const behind = dx * fx + dz * fz < 0 ? 2 : 0;
        ring.push([Math.max(Math.abs(dx), Math.abs(dz)) + behind + (dx * dx + dz * dz) / 100, dx, dz]);
      }
      ring.sort((a, b) => a[0] - b[0]);
      for (const [, dx, dz] of ring) add(windowState.wcx + dx + sx0, windowState.wcz + dz);
      // Enqueue loaded adjacent-storey opening chunks and immediate cardinal gallery rooms
      // (+-2 storeys bake only inside the inner 3x3; distant outer chunks stay on smooth provisional light).
      for (const li of [CENTER_LI + 1, CENTER_LI - 1, CENTER_LI + 2, CENTER_LI - 2]) {
        const L = wLayers[li];
        if (!L || !L.loaded) continue;
        const farLayer = Math.abs(li - CENTER_LI) > 1;
        const sx = L.storey * STOREY_SPAN;
        if (L.chunkLoaded[12]) add(windowState.wcx + sx, windowState.wcz);
        for (const [, dx, dz] of ring) {
          if (farLayer && (Math.abs(dx) > 1 || Math.abs(dz) > 1)) continue;
          const idx = (dz + 2) * 5 + (dx + 2);
          if (!L.chunkLoaded[idx]) continue;
          const ch = chunk(windowState.wcx + dx + sx, windowState.wcz + dz);
          if (ch.hasOpen || (!farLayer && Math.abs(dx) + Math.abs(dz) === 1 && L.chunkLoaded[12])) add(ch.cx, ch.cz);
        }
      }
      queue = want;
      if (jobChunk && !queue.includes(jobChunk)) { job = null; jobChunk = null; }
    }
    // Runs bake work for up to `ms` milliseconds. Returns a bit set: 1 = more work left,
    // 2 = a chunk finished and the window's light changed.
    function bakeStep(ms) {
      const t0 = performance.now();
      let changed = 0;
      while (performance.now() - t0 < ms) {
        if (!job) {
          while (queue.length && queue[0].baked) queue.shift();
          if (!queue.length) break;
          jobChunk = queue.shift();
          if (jobChunk.kind === 'quantum' && jobChunk === preChunk) {
            // Promote the existing prewarm bake instead of starting a second ray pass.
            job = preJob;
            preJob = null; preChunk = null;
          } else job = bakeChunk(jobChunk);
        }
        if (job.next().done) {
          if (store.get(key(jobChunk.cx, jobChunk.cz)) === jobChunk) {
            copyLight(jobChunk);
            changed = 2;
          }
          job = null; jobChunk = null;
        }
      }
      return changed | (job || queue.some((c) => !c.baked) ? 1 : 0);
    }
    const baked = (x, z, ey) => {
      const rawCx = Math.floor(x / CS), s = ey !== undefined ? storeyFromY(ey) : storeyOf(rawCx);
      return chunk(physCx(rawCx) + s * STOREY_SPAN, Math.floor(z / CS)).baked;
    };

    // Prewarm bake: run one chunk's bake in short slices, outside the window queue. Used while
    // the player is still in the guard band, so the first deep still finds its chunk already
    // lit. Returns true when the chunk finished.
    let preJob = null, preChunk = null;
    function prebakeStep(cx, cz, ms) {
      const ch = chunk(cx, cz);
      if (ch.baked) {
        if (preChunk === ch) { preJob = null; preChunk = null; }
        return true;
      }
      if (ch.kind === 'quantum' && ch === jobChunk) return false;
      if (preChunk !== ch) { preChunk = ch; preJob = bakeChunk(ch); }
      const t0 = performance.now();
      let done = false;
      while (performance.now() - t0 < ms) {
        if (preJob.next().done) { done = true; break; }
      }
      if (done) { preJob = null; preChunk = null; }
      return done;
    }

    const getPreChunk = () => preChunk;
    function resetBakes() { queue = []; job = null; jobChunk = null; }

    Object.assign(S, { provisional, planBakes, bakeStep, baked, prebakeStep, getPreChunk, resetBakes });
  }
  (root.Level0Parts || (root.Level0Parts = {}))['07-lighting'] = install;
})(window);
