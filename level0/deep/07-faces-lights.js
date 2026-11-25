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
    function emitChord(list, ax, az, bx, bz, flags, flushEnds = false, dir = 0) {
      const vertical = ax === bx, c = vertical ? ax : az, q = Math.round(c * 2000) / 2000;
      const p = dir && Number.isInteger(q) && q > 0 && q < CS ? q + dir * 0.0005 : snap(c);
      const lo = Math.min(vertical ? az : ax, vertical ? bz : bx);
      const hi = Math.max(vertical ? az : ax, vertical ? bz : bx);
      let a = flushEnds ? lo : snap(lo);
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

    function makeFaces(slabs, seams) {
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
      for (const p of seams) slabFaces(p);
      for (const p of slabs) slabFaces(p);
      if (maxFaces > FACE_SLOTS) throw new Error('quantum: structural faces exceed the cell budget');
      return { segs, planSegs, segN, maxFaces, wallLen, faceLen, wallCells };
    }

    // Troffers on the finish's pitch, switched per circuit: a patch of floor is lit, dim or dead.
    // Recall loss kills the working lamps at low-amplitude sites.
    function planLights(o) {
      const { lamp, segN, ceil, fl, turn, r, finish, tier, rooms, amp } = o;
      const { cx, cz, seed, depth, macro, cluster, recallLoss } = r;
      const { pitch } = finish, shifted = tier === 'shifted-light';
      const eligible = (i) => !segN[i] && ceil[i] - fl[i] >= 1.95;
      const salt = 0x1a3, phase = shifted ? 2 : 1;
      const cellRoom = new Int16Array(NC).fill(-1);
      const spine = macro.role === 'spine' ? macro.spine : null;
      const vAt = (i) => turn ? i % CS : (i / CS) | 0;
      const inCorridor = (i) => spine && vAt(i) >= spine.lane && vAt(i) < spine.lane + spine.width;
      // Quiet clusters halve the thresholds but leave individual lamp failures alone.
      const scale = quietOf(cluster, depth, seed) ? 0.5 : 1;
      const band = pace(depth), dead = band.dead * scale, dim = band.dim * scale;
      // The lamps hang on circuits, squares two bays across on the building's world-aligned bay
      // grid, each lit, dim or dead, so an open floor goes dark in patches and a circuit that
      // runs on across a seam is the same on both sides of it. The core hall stays lit.
      const bay = Arch.level0.bayOf(cluster, seed), span = 2 * bay.pitch;
      const building = hash(cluster.gx, cluster.gz, 0x1a4, seed);
      const circuit = (x, z) => {
        const k = Math.floor((cx * CS + x - bay.offset) / span), j = Math.floor((cz * CS + z - bay.offset) / span);
        const p = macro.role === 'core' ? 100 : hash(k, j, 0x1a5 + (shifted ? 7 : 0), building) % 100;
        return p < dead ? 2 : p < dim ? 1 : 0;
      };
      const codeAt = (i) => {
        const state = circuit(i % CS + 0.5, (i / CS | 0) + 0.5);
        return state === 2 ? 2 : state === 1 ? 3 : 1;
      };
      for (let j = 0; j < rooms.length; j++) {
        const room = rooms[j];
        room.light = circuit(room.x, room.z);
        for (const i of room.ids) cellRoom[i] = j;
      }
      for (let z = phase; z < CS - 1; z += pitch) for (let x = phase; x < CS - 1; x += pitch) {
        const i = z * CS + x;
        if (!eligible(i) || inCorridor(i)) continue;
        const code = codeAt(i);
        if (code !== 1) { lamp[i] = code; continue; }
        if (hash(cx * CS + x, cz * CS + z, salt, seed) % 100 < finish.dead / 2) { lamp[i] = 2; continue; }
        lamp[i] = 1;
        const j = i + (turn ? CS : 1);
        if (pitch === 3 && eligible(j) && cellRoom[i] === cellRoom[j] && !inCorridor(j)) lamp[j] = 4;
      }
      if (spine) {
        const p = hash(cluster.gx, cluster.gz, 0x1a6 + (spine.alongX ? cx : cz), seed) % 100;
        const code = p < 25 ? 2 : p < 45 ? 3 : 1, v = spine.lane + (spine.width >> 1);
        for (let u = 1; u <= 13; u += 3) {
          const i = turn ? u * CS + v : v * CS + u;
          if (eligible(i)) lamp[i] = code;
        }
      }
      for (const room of rooms) {
        if (room.light === 2 || room.cells < 9) continue;
        let best = -1, bestD = Infinity;
        for (const i of room.ids) {
          if (inCorridor(i)) continue;
          const code = lamp[i];
          if (code === 1 || code === 3 || code === 4) { best = -1; break; }
          if (code || !eligible(i)) continue;
          const d = (i % CS + 0.5 - room.x) ** 2 + ((i / CS | 0) + 0.5 - room.z) ** 2;
          if (d < bestD) { best = i; bestD = d; }
        }
        if (best >= 0) lamp[best] = room.light === 1 ? 3 : 1;
      }
      if (recallLoss < 1) return;
      for (let i = 0; i < NC; i++) {
        if ((lamp[i] === 1 || lamp[i] === 3 || lamp[i] === 4) && amp[i] < 0.25) lamp[i] = 2;
      }
    }

    Object.assign(S, { makeFaces, planLights });
    return function link() {};
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['07-faces-lights'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
