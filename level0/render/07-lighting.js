'use strict';

// Builds preview and final light maps from chunks, intersections and lamp levels.
// Copies completed bakes into the window.
(function (root) {
  function install(S) {
    const { CEIL, CS, SEG_STRIDE, LR, CL, store, key, chunk, windowState, inWindow, copyLight,
      DIM_LAMP, boundedTime } = S;

    /* ---------- Lighting ---------- */
    const h2 = CEIL * CEIL;
    // A generated record's fixtures and heights are immutable. Replacing a plan
    // drops its record, so neighbouring bakes cannot read stale lamps.
    let bakeEmitters;
    function chunkEmitters(ch) {
      const cache = bakeEmitters || (bakeEmitters = new WeakMap());
      const cached = cache.get(ch);
      if (cached) return cached;
      const out = [], ox = ch.cx * CS, oz = ch.cz * CS;
      for (let k = 0; k < CS * CS; k++) {
        const v = ch.lamp[k];
        if (v !== 1 && v !== 3) continue;
        out.push(ox + k % CS + 0.5, oz + (k / CS | 0) + 0.5,
          ch.ce[k] + ch.ceGx[k] * 0.5 + ch.ceGz[k] * 0.5, v === 1 ? 1 : DIM_LAMP);
      }
      cache.set(ch, out);
      return out;
    }

    function bakeLampsNear(cx, cz, reach, neighbours) {
      const out = [], x0 = cx * CS - reach, z0 = cz * CS - reach, x1 = (cx + 1) * CS + reach, z1 = (cz + 1) * CS + reach;
      for (const ch of neighbours) {
        const lamps = chunkEmitters(ch);
        for (let l = 0; l < lamps.length; l += 4) {
          const x = lamps[l], z = lamps[l + 1];
          if (x >= x0 && x <= x1 && z >= z0 && z <= z1) out.push(x, z, lamps[l + 2], lamps[l + 3]);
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
    // A preview light map for a chunk that is not baked yet. `stride` samples every stride-th
    // texel and fills the block: 1 = full 64x64 (8 ms on a loaded browser main thread, measured),
    // 4 = 16x16 (1 m blocks). The bake replaces it as soon as the scheduler reaches the chunk;
    // the preview is only ever a transient, exactly as the pre-v26 provisional map was.
    function provisional(ch, stride) {
      const S = stride || 1, half = (S / 2) | 0;
      ch.light = new Float32Array(CL * CL);
      ch.floor = new Float32Array(CL * CL);
      const lamps = lampsNear(ch.cx, ch.cz, 6);
      for (let j = 0; j < CL; j += S) for (let i = 0; i < CL; i += S) {
        const si = i + half, sj = j + half;
        const x = ch.cx * CS + (si + 0.5) / LR, z = ch.cz * CS + (sj + 0.5) / LR;
        const ix = Math.min(CS - 1, ((si + 0.5) / LR) | 0), iz = Math.min(CS - 1, ((sj + 0.5) / LR) | 0);
        const fk = iz * CS + ix;
        const flr = ch.fl[fk] + ch.flGx[fk] * ((si + 0.5) / LR - ix) + ch.flGz[fk] * ((sj + 0.5) / LR - iz);
        let e = 0;
        for (let l = 0; l < lamps.length; l += 4) {
          const dx = lamps[l] - x, dz = lamps[l + 1] - z, d2 = dx * dx + dz * dz;
          if (d2 > 36) continue;
          const height = lamps[l + 2] - flr;
          if (height === CEIL) {
            const q = 1 + d2 / h2;
            e += lamps[l + 3] / (q * Math.sqrt(q));
          } else {
            const q = 1 + d2 / (height * height);
            e += lamps[l + 3] * ((h2 / (height * height)) / (q * Math.sqrt(q)));
          }
        }
        const v = (0.16 + 0.62 * e) * (ch.dark[iz * CS + ix] ? 0.25 : ch.mood);
        for (let jj = 0; jj < S && j + jj < CL; jj++) {
          for (let ii = 0; ii < S && i + ii < CL; ii++) {
            ch.light[(j + jj) * CL + i + ii] = v;
            ch.floor[(j + jj) * CL + i + ii] = v * 0.92;
          }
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
    function bakeFaces(grid, segGrid, segData, lean, offsets, boundedGrid, gw, gx0, gz0) {
      let n = 0;
      const start = new Int32Array(segGrid.length + 1), cells = new Uint8Array(segGrid.length);
      for (let c = 0; c < segGrid.length; c++) {
        cells[c] = (grid[c] === 1 ? 1 : 0) | (segGrid[c] ? 2 : 0) | (boundedGrid && boundedGrid[c] ? 4 : 0);
        n += segGrid[c] * BAKE_FACE;
        start[c + 1] = n;
      }
      const data = new Float64Array(n);
      for (let c = 0; c < segGrid.length; c++) {
        if (!segGrid[c]) continue;
        const mx = gx0 + c % gw, mz = gz0 + Math.floor(c / gw);
        for (let o = offsets[c], p = start[c]; p < start[c + 1]; o += 4, p += BAKE_FACE) {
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

    function bakeThinSee(paths, faces, gw, c, ax, az, ay, dx, dz, dy) {
      // Within 8 m, dx and dz are odd multiples of 1/8 m (from -7.875 to 7.875).
      // Even the longest of those paths crosses fewer than 16 cell boundaries.
      const id = (dx * 4 + 31.5) + (dz * 4 + 31.5) * 64, base = id * 16;
      const end = base + (paths.len[id] || bakeRayPath(paths, id, dx, dz, gw)) - 1;
      const edge = paths.edge, cell = paths.cell, cells = faces.cells;
      if ((cells[c] & 4) && bakeSegBlocks(faces, c, ax, az, dx, dz, ay, dy, 0, edge[base], true)) return false;
      if (end === base) return true;
      for (let q = base + 1; q < end; q++) {
        const k = c + cell[q], flags = cells[k];
        if ((flags & 1) || (flags & 2) && bakeSegBlocks(faces, k, ax, az, dx, dz, ay, dy, edge[q - 1], edge[q], false)) return false;
      }
      const k = c + cell[end];
      return !((cells[k] & 4) && bakeSegBlocks(faces, k, ax, az, dx, dz, ay, dy, edge[end - 1], 1, true));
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

    // A source cell shares its lamp candidates across its sixteen fine texels. Props
    // farther than the lamp's radius cannot intersect any of those rays, either.
    function bakeLampBins(lamps, props, grid, gw, first, width, x0, z0) {
      const start = new Int32Array(width * width + 1), ids = [], blockers = [];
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
      for (let l = 0; l < lamps.length; l += 4) {
        const bx = lamps[l], bz = lamps[l + 1];
        let list = null;
        for (const p of props) {
          const dx = Math.max(p.x0 - bx, 0, bx - p.x1), dz = Math.max(p.z0 - bz, 0, bz - p.z1);
          if (dx * dx + dz * dz <= 64) (list || (list = [])).push(p);
        }
        blockers.push(list);
      }
      return { start, ids, blockers };
    }

    function* bakeChunk(ch) {
      // A 2 m margin is enough for the deep plans and keeps camera-chunk bakes bounded.
      // The core, ring and guard band keep the v18 4 m margin (their light maps are golden).
      const quantum = ch.kind === 'quantum', PAD = quantum ? 2 : 4;
      const PW = CS + 2 * PAD, PL = PW * LR, x0 = ch.cx * CS - PAD, z0 = ch.cz * CS - PAD;
      // Local solid grid covering the 3 × 3 chunk neighbourhood, for fast occlusion tests.
      const GW = 3 * CS, gx0 = (ch.cx - 1) * CS, gz0 = (ch.cz - 1) * CS;
      const grid = new Uint8Array(GW * GW), darkGrid = new Uint8Array(GW * GW), moodGrid = new Float32Array(GW * GW), floorGrid = new Float32Array(GW * GW);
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
      const bakeProps = [];
      for (let dz = 0; dz < 3; dz++) for (let dx = 0; dx < 3; dx++) {
        const n = neighbours ? neighbours[dz * 3 + dx] : chunk(ch.cx - 1 + dx, ch.cz - 1 + dz);
        if (n.props) {
          for (let pi = 0; pi < n.props.length; pi++) {
            const pr = n.props[pi], ca = Math.cos(pr.yaw), sa = Math.sin(pr.yaw);
            const ox = n.cx * CS + pr.x, oz = n.cz * CS + pr.z;
            for (let bi = 0; bi < pr.boxes.length; bi++) {
              const b = pr.boxes[bi];
              let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
              for (const yy of [b.y0, b.y1]) {
                const qx0 = b.lx - (b.kx || 0) * yy, qz0 = b.lz - (b.kz || 0) * yy;
                for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
                  const qx = qx0 + sx * b.hx, qz = qz0 + sz * b.hz;
                  const wx = ox + ca * qx - sa * qz, wz = oz + sa * qx + ca * qz;
                  if (wx < x0) x0 = wx; if (wx > x1) x1 = wx;
                  if (wz < z0) z0 = wz; if (wz > z1) z1 = wz;
                }
              }
              bakeProps.push({ ox, oz, ca, sa, lx: b.lx, lz: b.lz, hx: b.hx, hz: b.hz,
                y0: b.y0, y1: b.y1, kx: b.kx || 0, kz: b.kz || 0, x0, x1, z0, z1 });
            }
          }
        }
        for (let z = 0; z < CS; z++) {
          const o = (dz * CS + z) * GW + dx * CS;
          grid.set(n.solid.subarray(z * CS, z * CS + CS), o);
          darkGrid.set(n.dark.subarray(z * CS, z * CS + CS), o);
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
      const gSolid = (x, z) => { const lx = x - gx0, lz = z - gz0; return lx < 0 || lz < 0 || lx >= GW || lz >= GW || grid[lz * GW + lx] === 1; };
      // Skip the per-cell face test when the bake window has no thin walls.
      let gAnySeg = false;
      for (let i = 0; i < segGrid.length; i++) if (segGrid[i]) { gAnySeg = true; break; }
      const thinWalls = quantum && gAnySeg;
      let faces, paths;
      if (thinWalls) {
        faces = bakeFaces(grid, segGrid, segData, segLeanData, offsets, boundedGrid, GW, gx0, gz0);
        paths = bakeRayPaths || (bakeRayPaths = {
          len: new Uint8Array(64 * 64), edge: new Float64Array(64 * 64 * 16), cell: new Int16Array(64 * 64 * 16),
        });
      }
      const gDark = (x, z) => { const lx = x - gx0, lz = z - gz0; return lx >= 0 && lz >= 0 && lx < GW && lz < GW && darkGrid[lz * GW + lx] === 1; };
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
            gSegBlocks(mx, mz, ax, az, dx, dz, ay, dy, edge, 1, true)) && propSee(ax, az, ay, bx, bz, by);
          const lx = mx - gx0, lz = mz - gz0;
          if (lx < 0 || lz < 0 || lx >= GW || lz >= GW || grid[lz * GW + lx] === 1) return false;
          if (gAnySeg && gSegBlocks(mx, mz, ax, az, dx, dz, ay, dy, edge, Math.min(nx, nz), false)) return false;
        }
        return propSee(ax, az, ay, bx, bz, by);
      };
      // A prop hides a lamp from a light sample: the same 3D slab as the renderer, tested per
      // bake ray. Only the 3 x 3 chunks' props can be between a sample and its lamps.
      const allBakeProps = bakeProps;
      const propSee = (ax, az, ay, bx, bz, by, bakeProps = allBakeProps) => {
        let minX, maxX, minZ, maxZ;
        if (thinWalls) {
          minX = Math.min(ax, bx); maxX = Math.max(ax, bx);
          minZ = Math.min(az, bz); maxZ = Math.max(az, bz);
        }
        for (let pi = 0; pi < bakeProps.length; pi++) {
          const p = bakeProps[pi];
          if (thinWalls) {
            if (minX > p.x1 || maxX < p.x0 || minZ > p.z1 || maxZ < p.z0) continue;
          } else
          if (Math.min(ax, bx) > p.x1 || Math.max(ax, bx) < p.x0 || Math.min(az, bz) > p.z1 || Math.max(az, bz) < p.z0) continue;
          const rx = ax - p.ox, rz = az - p.oz;
          const q0x = p.ca * rx + p.sa * rz, q0z = -p.sa * rx + p.ca * rz;
          const wx = bx - ax, wz = bz - az;
          const qdx = p.ca * wx + p.sa * wz, qdz = -p.sa * wx + p.ca * wz;
          const ddy = by - ay;
          const x0 = q0x + p.kx * ay, xd = qdx + p.kx * ddy;
          const z0 = q0z + p.kz * ay, zd = qdz + p.kz * ddy;
          let tmin = 0, tmax = 1;
          const ax0 = p.lx - p.hx, ax1 = p.lx + p.hx;
          if (Math.abs(xd) < 1e-12) { if (x0 < ax0 || x0 > ax1) continue; }
          else {
            let a = (ax0 - x0) / xd, b = (ax1 - x0) / xd;
            if (a > b) { const t = a; a = b; b = t; }
            if (a > tmin) tmin = a; if (b < tmax) tmax = b;
            if (tmin > tmax) continue;
          }
          const az0 = p.lz - p.hz, az1 = p.lz + p.hz;
          if (Math.abs(zd) < 1e-12) { if (z0 < az0 || z0 > az1) continue; }
          else {
            let a = (az0 - z0) / zd, b = (az1 - z0) / zd;
            if (a > b) { const t = a; a = b; b = t; }
            if (a > tmin) tmin = a; if (b < tmax) tmax = b;
            if (tmin > tmax) continue;
          }
          if (Math.abs(ddy) < 1e-12) { if (ay < p.y0 || ay > p.y1) continue; }
          else {
            let a = (p.y0 - ay) / ddy, b = (p.y1 - ay) / ddy;
            if (a > b) { const t = a; a = b; b = t; }
            if (a > tmin) tmin = a; if (b < tmax) tmax = b;
            if (tmin > tmax) continue;
          }
          return false;
        }
        return true;
      };
      const lamps = thinWalls ? bakeLampsNear(ch.cx, ch.cz, PAD + 8, neighbours) : lampsNear(ch.cx, ch.cz, PAD + 8);
      const firstCell = (z0 - gz0) * GW + x0 - gx0;
      const lampBins = thinWalls ? bakeLampBins(lamps, bakeProps, grid, GW, firstCell, PW, x0, z0) : null;
      const contact = thinWalls ? bakeContactCells(grid, segGrid, GW, firstCell, PW) : null;
      const open = new Uint8Array(PL * PL), direct = new Float32Array(PL * PL), occl = new Float32Array(PL * PL), amb = new Float32Array(PL * PL);
      if (thinWalls) yield;
      for (let j = 0; j < PL; j++) {
        for (let i = 0; i < PL; i++) {
          const x = x0 + (i + 0.5) / LR, z = z0 + (j + 0.5) / LR, k = j * PL + i;
          const cxl = Math.floor(x), czl = Math.floor(z);
          if (gSolid(cxl, czl)) continue;
          open[k] = 1;
          // A failed-light zone keeps direct spill but loses its ambient and bounce base; a
          // deep chunk starts from a lower floor everywhere.
          amb[k] = gDark(cxl, czl) ? (quantum ? 0.02 : 0.1) : gMood(cxl, czl);
          const flr = gFloorAt(x, z);
          let e = 0;
          if (thinWalls) {
            const c = (czl - gz0) * GW + cxl - gx0, bin = (czl - z0) * PW + cxl - x0;
            for (let p = lampBins.start[bin], end = lampBins.start[bin + 1]; p < end; p++) {
              const l = lampBins.ids[p];
              const bx = lamps[l], bz = lamps[l + 1], by = lamps[l + 2];
              const dx = bx - x, dz = bz - z, d2 = dx * dx + dz * dz;
              if (d2 > 64) continue;
              const height = by - flr;
              if (!bakeThinSee(paths, faces, GW, c, x, z, flr, dx, dz, height)) continue;
              const props = lampBins.blockers[l >> 2];
              if (props && !propSee(x, z, flr, bx, bz, by, props)) continue;
              if (height === CEIL) {
                const q = 1 + d2 / h2;
                e += lamps[l + 3] / (q * Math.sqrt(q));
              } else {
                const q = 1 + d2 / (height * height);
                e += lamps[l + 3] * ((h2 / (height * height)) / (q * Math.sqrt(q)));
              }
            }
          } else
          for (let l = 0; l < lamps.length; l += 4) {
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
            const bin = (czl - z0) * PW + cxl - x0;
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
          occl[k] = 0.62 + 0.38 * Math.min(1, near / 0.7);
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
      // Soften the failed-light boundary: a hard step of the ambient floor across one cell edge
      // shows as a square on the carpet. Two 3x3 passes over open samples; if every sample is
      // 1 the array is unchanged and the v18 expression below still runs bit for bit.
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
        // Amb is 1 everywhere outside a deep chunk or a failed-light zone: keep the v18
        // expression exactly. A deep chunk dims its lamps' pool too, so depth reads as less
        // light per square metre; a failed zone keeps direct spill from its threshold.
        // A quantum chunk trades flat fill for contrast: less bounce floor, stronger pools,
        // and a failed zone that falls to near-black between its islands of light.
        const m = amb[k];
        light[k] = quantum ? 0.62 * direct[k] * (m >= 0.3 ? m : 1) + (0.035 + 0.30 * a[k]) * m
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
        light[k] = n ? s / n : 0.06;
        occl[k] = n ? o / n : 0.6;
      }
      const L1 = new Float32Array(CL * CL), F1 = new Float32Array(CL * CL), off = PAD * LR;
      for (let j = 0; j < CL; j++) for (let i = 0; i < CL; i++) {
        const k = (j + off) * PL + i + off;
        L1[j * CL + i] = light[k];
        F1[j * CL + i] = light[k] * occl[k];
      }
      ch.light = L1; ch.floor = F1; ch.baked = true;
    }

    // Bake queue: the camera's chunk, then the core, then the camera's neighbours. Chunks
    // further out keep provisional light until the camera comes closer.
    let queue = [], job = null, jobChunk = null;
    function planBakes() {
      const want = [];
      const add = (cx, cz) => { const ch = chunk(cx, cz); if (!ch.baked && !want.includes(ch)) want.push(ch); };
      add(windowState.wcx, windowState.wcz);
      for (let cz = 0; cz < 2; cz++) for (let cx = 0; cx < 3; cx++) if (inWindow(cx, cz)) add(cx, cz);
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) add(windowState.wcx + dx, windowState.wcz + dz);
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
    const baked = (x, z) => chunk(Math.floor(x / CS), Math.floor(z / CS)).baked;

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
