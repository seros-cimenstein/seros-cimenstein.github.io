/* level0/deep/07-faces-lights.js — the deep level, layer 7: faces and lights.
 * Owns the renderer faces clipped into metre cells (emitChord, makeFaces) and the lamp
 * plan (planLights).
 * Needs: 01-contract (CS, NC, FACE_SLOTS, snap); Arch (quietOf, pace, hash, level0.bayOf).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const Arch = S.Arch;
    const { quietOf, pace, hash } = Arch;
    const { CS, NC, FACE_SLOTS, snap } = S;

    // Draw an orthogonal chord clipped into metre cells. A same-point joint has exactly
    // the same quantisation on either side, while a face along a grid line is nudged: towards
    // its front (dir, -1 or 1) inside the chunk, so the cell it is seen from holds it and the
    // tracers meet it with that cell's floor and ceiling, not the one behind the wall.
    // A face's own ends meet the slab's faces across it, nudged the same way (the low one
    // back, the high one forward): a low end on a grid line starts 0.5 mm before the line, or
    // the corner keeps a 1 mm slit a grazing ray slips through.
    function emitChord(list, ax, az, bx, bz, flags, flushEnds = false, dir = 0) {
      const vertical = ax === bx, c = vertical ? ax : az, q = Math.round(c * 2000) / 2000;
      const p = dir && Number.isInteger(q) && q > 0 && q < CS ? q + dir * 0.0005 : snap(c);
      const lo = Math.min(vertical ? az : ax, vertical ? bz : bx);
      const hi = Math.max(vertical ? az : ax, vertical ? bz : bx);
      const qLo = Math.round(lo * 2000) / 2000;
      let a = flushEnds ? lo : dir && Number.isInteger(qLo) && qLo > 0 && qLo < CS ? qLo - 0.0005 : snap(lo);
      const end = flushEnds ? hi : snap(hi);
      while (a < end) {
        const b = Math.min(end, Math.floor(a) + 1), movingCell = Math.floor(a);
        const fixedCell = Math.floor(p), c = vertical ? movingCell * CS + fixedCell : fixedCell * CS + movingCell;
        list.push(Object.assign({
          ax: vertical ? p : a, az: vertical ? a : p, bx: vertical ? p : b, bz: vertical ? b : p,
          len: b - a, cell: c, cells: [c],
        }, flags));
        a = b;
      }
    }

    function makeFaces(slabs, seams, bounded) {
      const segs = [], planSegs = [], segN = new Uint8Array(NC);
      let maxFaces = 0, wallLen = 0, faceLen = 0, wallCells = 0;
      const face = (s) => {
        const n = ++segN[s.cell];
        if (n === 1) wallCells++;
        if (n > maxFaces) maxFaces = n;
        faceLen += s.len;
        segs.push(s);
      };
      const slabFaces = (p) => {
        const { side } = p;
        let { x0, z0, x1, z1 } = p;
        // A seam run stays flush on the chunk border, where it meets the neighbour's run. An end
        // inside the chunk (at an opening) steps in by the snap offset, so the cap lands exactly
        // on the long faces' ends and stays in the run's own span.
        if (side === 'W') { if (z0 > 0) z0 += 0.0005; if (z1 < CS) z1 -= 0.0005; }
        if (side === 'N') { if (x0 > 0) x0 += 0.0005; if (x1 < CS) x1 -= 0.0005; }
        const flags = { thick: true, link: !!side || Math.min(x0, z0, CS - x1, CS - z1) < 0.55 };
        const group = [];
        // A seam run's ends are always capped, on the chunk border too: the neighbour's run may
        // not continue there, and an open end shows the slab's hollow inside.
        if (z0 >= 0.0005 || side) emitChord(group, x0, z0, x1, z0, side === 'N' ? { ...flags, seam: true } : flags, !!side, -1);
        if (z1 < CS || side) emitChord(group, x0, z1, x1, z1, flags, !!side, 1);
        if (x0 >= 0.0005 || side) emitChord(group, x0, z0, x0, z1, side === 'W' ? { ...flags, seam: true } : flags, !!side, -1);
        if (x1 < CS || side) emitChord(group, x1, z0, x1, z1, flags, !!side, 1);
        for (const s of group) face(s);
        const from = planSegs.length;
        if (side === 'W') emitChord(planSegs, x0, z0, x0, z1, { seam: true }, true);
        else if (side === 'N') emitChord(planSegs, x0, z0, x1, z0, { seam: true }, true);
        else if (x1 - x0 >= z1 - z0) emitChord(planSegs, x0, (z0 + z1) / 2, x1, (z0 + z1) / 2, flags);
        else emitChord(planSegs, (x0 + x1) / 2, z0, (x0 + x1) / 2, z1, flags);
        for (let i = from; i < planSegs.length; i++) wallLen += planSegs[i].len;
      };
      // Bounded slabs: parapets, low walls, overlook sills and slot headers. Their horizontal caps
      // are clipped cell by cell, so the slab reads solid from above and below; buildWalls
      // counts them into the budget with countCaps().
      const boundedFaces = (p) => {
        const { x0, z0, x1, z1, y0, y1, cap } = p;
        const flags = { thick: true, y0, y1, kx: 0, kz: 0 };
        const group = [];
        if (z0 >= 0.0005) emitChord(group, x0, z0, x1, z0, flags, false, -1);
        if (z1 < CS) emitChord(group, x0, z1, x1, z1, flags, false, 1);
        if (x0 >= 0.0005) emitChord(group, x0, z0, x0, z1, flags, false, -1);
        if (x1 < CS) emitChord(group, x1, z0, x1, z1, flags, false, 1);
        for (const s of group) face(s);
        if (cap) {
          const caps = [];
          if (y1 < 2.59) caps.push(y1);
          if (y0 > 0.01) caps.push(y0);
          const sx0 = snap(x0), sx1 = snap(x1), sz0 = snap(z0), sz1 = snap(z1);
          for (const yc of caps) {
            for (let cz = Math.floor(sz0); cz < Math.ceil(sz1); cz++) {
              const aZ = Math.max(sz0, cz), bZ = Math.min(sz1, cz + 1);
              if (bZ - aZ < 1e-4) continue;
              for (let cx = Math.floor(sx0); cx < Math.ceil(sx1); cx++) {
                const aX = Math.max(sx0, cx), bX = Math.min(sx1, cx + 1);
                if (bX - aX < 1e-4) continue;
                const c = cz * CS + cx;
                face({ ax: aX, az: aZ, bx: bX, bz: aZ, y0: yc, y1: yc, kx: 0, kz: bZ - aZ, len: bX - aX, cell: c, cells: [c], cap: true });
              }
            }
          }
        }
      };
      for (const p of seams) slabFaces(p);
      for (const p of slabs) slabFaces(p);
      if (bounded) for (const p of bounded) boundedFaces(p);
      if (maxFaces > FACE_SLOTS) throw new Error('quantum: structural faces exceed the cell budget');
      return { segs, planSegs, segN, maxFaces, wallLen, faceLen, wallCells };
    }

    // Troffers on the finish's pitch, switched per circuit: a patch of floor is lit, dim or dead.
    // Recall loss kills the working lamps at low-amplitude sites.
    function planLights(o) {
      const { lamp, segN, ceil, fl, open, turn, r, finish, tier, rooms, amp } = o;
      const { cx, cz, seed, depth, macro, cluster, recallLoss } = r;
      const { pitch } = finish, shifted = tier === 'shifted-light' || (o.wing && r.historyStage === 2);
      const { OPEN_UP } = Arch.level0;
      const eligible = (i) => !segN[i] && !(open && (open[i] & OPEN_UP)) && ceil[i] - fl[i] >= 1.95;
      const salt = 0x1a3, phase = shifted ? 1 : 2;
      const { storeyOf, STOREY_SPAN } = Arch.level0;
      const storey = storeyOf(cx), worldX = (cx - storey * STOREY_SPAN) * CS, worldZ = cz * CS;
      const first = (origin, step = pitch) => ((phase - origin) % step + step) % step;
      const spine = macro.role === 'spine' ? macro.spine : null;
      const vAt = (i) => turn ? i % CS : (i / CS) | 0;
      const inCorridor = (i) => spine && vAt(i) >= spine.lane && vAt(i) < spine.lane + spine.width;
      // Quiet clusters halve the thresholds but leave individual lamp failures alone.
      const scale = quietOf(cluster, depth, seed) ? 0.5 : 1;
      const band = pace(depth);
      let dead = Math.min(38, (band.dead + (depth >= 4 ? 10 : 4)) * scale);
      let dim = Math.min(54, (band.dim + (depth >= 4 ? 8 : 6)) * scale);
      if (o.wing) {
        const { family, strength } = o.wing;
        const [a,b] = family === 'cleared-office' ? [5,8] : family === 'offset-bays' ? [2,10] : [-4,-4];
        const stage = r.historyStage;
        dead = Math.min(100, Math.max(0, dead + strength * (a + (stage === 2 ? -5 : stage === 3 ? 10 : 0))));
        dim = Math.min(100, Math.max(dead, dim + strength * (b + (stage === 2 ? -5 : stage === 3 ? 12 : 0))));
      }
      // Lamps hang on circuits two bays across on the building's world-aligned bay grid so dark
      // dead wings stay genuinely shadowed (never washed out by lamps 3 m away):
      //   0 normal (spaced directional light bands with shadow troughs between rows)
      //   1 dim (failing circuits)
      //   2 dead (dark gloom with unlit troffers)
      //   3 manic renovated strip (tight 2 m over-lit rows with occasional paired banks)
      const bay = Arch.level0.bayOf(cluster, seed), span = 2 * bay.pitch;
      const building = hash(cluster.gx, cluster.gz, 0x1a4, seed);
      const stripAlongX = (building & 1) === 0;
      const circuitSalt = 0x1a5 + (shifted ? 7 : 0) + storey * 131 + (recallLoss >= 1 ? recallLoss * 29 : 0);
      const circuit = (x, z) => {
        const k = Math.floor((worldX + x - bay.offset) / span), j = Math.floor((worldZ + z - bay.offset) / span);
        const p = hash(k, j, circuitSalt, building) % 100;
        if (p < dead) return 2;
        if (p < dim) return 1;
        if (depth >= 3 && p >= 82) return 3;
        return 0;
      };
      const codeAt = (i) => {
        const state = circuit(i % CS + 0.5, (i / CS | 0) + 0.5);
        return state === 2 ? 2 : state === 1 ? 3 : 1;
      };
      for (const room of rooms) room.light = circuit(room.x, room.z);
      // On normal/dim deep floors, space working rows 2*pitch (6 m) across the non-strip axis
      // (with erratic dropouts) so pools of light alternate with genuine shadow troughs — like
      // the 2002 photo — instead of flat warehouse floodlighting.
      const rowStepX = depth >= 3 && !stripAlongX ? pitch * 2 : pitch;
      const rowStepZ = depth >= 3 && stripAlongX ? pitch * 2 : pitch;
      const erratic = depth >= 3 && (hash(cx, cz, 0x1ad, seed) % 100) < 48;
      for (let z = first(worldZ, rowStepZ); z < CS; z += rowStepZ) for (let x = first(worldX, rowStepX); x < CS; x += rowStepX) {
        const i = z * CS + x;
        if (!eligible(i) || inCorridor(i)) continue;
        const code = codeAt(i);
        const lh = hash(cx * CS + x, cz * CS + z, salt, seed) % 100;
        if (erratic && code === 1 && lh < 30) {
          lamp[i] = lh < 14 ? 2 : 0; // dead troffer or unlit ceiling gap
          continue;
        }
        lamp[i] = code === 1 && lh < finish.dead ? 2 : code;
      }
      // A manic renovated circuit (state 3) packs tight 2 m rows (with occasional 1 m double-banks)
      // on ONE narrow band, slamming blazing fluorescent glare right beside dim/dead bays.
      if (depth >= 3) {
        const dxStep = stripAlongX ? 2 : pitch * 2, dzStep = stripAlongX ? pitch * 2 : 2;
        for (let z = first(worldZ, dzStep); z < CS; z += dzStep) for (let x = first(worldX, dxStep); x < CS; x += dxStep) {
          const i = z * CS + x;
          if (lamp[i] || !eligible(i) || inCorridor(i)) continue;
          if (circuit(x + 0.5, z + 0.5) === 3) {
            lamp[i] = 1;
            const ni = stripAlongX ? (x + 1 < CS ? i + 1 : -1) : (z + 1 < CS ? i + CS : -1);
            if (ni >= 0 && !lamp[ni] && eligible(ni) && !inCorridor(ni) &&
              hash(cx * CS + x, cz * CS + z, 0x1ae, seed) % 100 < 22) {
              lamp[ni] = 1;
            }
          }
        }
      }
      if (spine) {
        const v = spine.lane + (spine.width >> 1);
        for (let u = first(turn ? worldZ : worldX); u < CS; u += pitch) {
          const i = turn ? u * CS + v : v * CS + u;
          if (!eligible(i)) continue;
          const code = codeAt(i);
          lamp[i] = code === 2 && depth < 3 ? 3 : code;
        }
      }
      for (const room of rooms) {
        if (room.light === 2 || room.cells < 9) continue;
        let best = -1, bestD = Infinity;
        for (const i of room.ids) {
          if (inCorridor(i)) continue;
          const code = lamp[i];
          if (code === 1 || code === 3) { best = -1; break; }
          if (code || !eligible(i)) continue;
          const d = (i % CS + 0.5 - room.x) ** 2 + ((i / CS | 0) + 0.5 - room.z) ** 2;
          if (d < bestD) { best = i; bestD = d; }
        }
        if (best >= 0) lamp[best] = room.light === 1 ? 3 : 1;
      }
      // From depth 3 on, fixtures stop following the lattice in places:
      // a large dead room (>= 20 cells) keeps, one time in three, one lone dim fixture tucked
      // beside a wall; and ~35% of modules (every shifted-light layout) get an off-lattice fixture
      // jammed right beside a partition wall in a lit/renovated bay.
      if (depth >= 3) {
        for (const room of rooms) {
          if (room.light !== 2 || room.cells < 20) continue;
          if (hash(cx, cz, 0x1a9 + room.ids[0], seed) % 100 >= 34) continue;
          for (const i of room.ids) {
            if (!eligible(i) || inCorridor(i)) continue;
            const x = i % CS, z = (i / CS) | 0;
            const nearWall = (x > 0 && segN[i - 1]) || (x < CS - 1 && segN[i + 1]) || (z > 0 && segN[i - CS]) || (z < CS - 1 && segN[i + CS]);
            if (nearWall && lamp[i] === 2) { lamp[i] = 3; break; }
          }
        }
        if (shifted || (hash(cx, cz, 0x1ab, seed) % 100) < 35) {
          const start = hash(cx, cz, 0x1ac, seed) % NC;
          for (let step = 0; step < NC; step++) {
            const i = (start + step * 17) % NC;
            if (lamp[i] || !eligible(i) || inCorridor(i)) continue;
            const x = i % CS, z = (i / CS) | 0;
            if (x < 2 || x > CS - 3 || z < 2 || z > CS - 3) continue;
            const nearWall = segN[i - 1] || segN[i + 1] || segN[i - CS] || segN[i + CS];
            if (!nearWall) continue;
            const st = circuit(x + 0.5, z + 0.5);
            if (st === 0 || st === 3) { lamp[i] = shifted ? 1 : 3; break; }
          }
        }
      }
      if (recallLoss < 1) return;
      const cutoff = Math.min(0.75, 0.22 + 0.14 * recallLoss);
      for (let i = 0; i < NC; i++) {
        if ((lamp[i] === 1 || lamp[i] === 3) && amp[i] < cutoff) lamp[i] = 2;
      }
    }

    Object.assign(S, { makeFaces, planLights });
    return function link() {};
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['07-faces-lights'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
