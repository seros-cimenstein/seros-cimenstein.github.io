/* level0/deep/07-faces-lights.js — the deep level, layer 7 of 13: faces and lights.
 * Owns the renderer faces clipped into metre cells (emitChord, makeFaces) and the lamp
 * plan (planLights).
 * Needs: 01-contract (CS, NC, FACE_SLOTS, SIDES, snap); 04-walls (widestGap); Arch (quietOf,
 * pace, ZONE, hash, level0.bayOf).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const Arch = S.Arch;
    const { quietOf, pace, ZONE, hash } = Arch;
    const { CS, NC, FACE_SLOTS, SIDES, snap, widestGap } = S;

    // Draw an orthogonal chord clipped into metre cells. A same-point joint has exactly
    // the same quantisation on either side, while a face along a grid line is nudged.
    function emitChord(list, ax, az, bx, bz, flags, flushEnds = false) {
      const vertical = ax === bx, p = snap(vertical ? ax : az);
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

    function makeFaces(slabs, seams, details) {
      const segs = [], planSegs = [], trim = [], segN = new Uint8Array(NC);
      let maxFaces = 0, facesDropped = 0, hasBounded = false, wallLen = 0, faceLen = 0, wallCells = 0;
      const face = (s) => {
        const n = ++segN[s.cell];
        if (n === 1) wallCells++;
        if (n > maxFaces) maxFaces = n;
        if (s.y0 !== undefined) hasBounded = true;
        faceLen += s.len;
        segs.push(s);
      };
      const capFaces = (p, y) => {
        const x0 = snap(p.x0), x1 = snap(p.x1), z1 = snap(p.z1);
        for (let z = snap(p.z0); z < z1;) {
          const ze = Math.min(z1, Math.floor(z) + 1);
          for (let x = x0; x < x1;) {
            const end = Math.min(x1, Math.floor(x) + 1), c = Math.floor(z) * CS + Math.floor(x);
            trim.push({ ax: x, az: z, bx: end, bz: z, y0: y, y1: y, kx: 0, kz: ze - z,
              material: p.cap, thick: true, cap: true, len: end - x, cell: c, cells: [c] });
            x = end;
          }
          z = ze;
        }
      };
      const slabFaces = (p) => {
        const { x0, z0, x1, z1, side, y0, y1, material } = p;
        const flags = { thick: true, link: !!side || Math.min(x0, z0, CS - x1, CS - z1) < 0.55 };
        if (y0 !== undefined) Object.assign(flags, { y0, y1, material, kx: 0, kz: 0 });
        const group = [];
        if (z0 >= 0.0005) emitChord(group, x0, z0, x1, z0, side === 'N' ? { ...flags, seam: true } : flags, !!side);
        if (z1 < CS) emitChord(group, x0, z1, x1, z1, flags, !!side);
        if (x0 >= 0.0005) emitChord(group, x0, z0, x0, z1, side === 'W' ? { ...flags, seam: true } : flags, !!side);
        if (x1 < CS) emitChord(group, x1, z0, x1, z1, flags, !!side);
        for (const s of group) face(s);
        if (p.cap) {
          capFaces(p, p.y1);
          if (p.underside) capFaces(p, p.y0);
        }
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
      for (const d of details) {
        const f = { y0: d.y0, y1: d.y1, kx: 0, kz: 0, material: d.material };
        emitChord(trim, d.x0, d.z0, d.x1, d.z1, f);
      }
      for (const s of trim) {
        if (segN[s.cell] < FACE_SLOTS) face(s);
        else facesDropped++;
      }
      return { segs, planSegs, segN, hasBounded, maxFaces, facesDropped, wallLen, faceLen, wallCells };
    }

    // Returns how many working lamps recall killed at low-amplitude sites (or all of Room 0).
    function planLights(o) {
      const { lamp, segN, header, dark, ceil, fl, area, turn, seam, r, finish, tier, room0, accents, rooms, amp } = o;
      const { cx, cz, seed, depth, macro, cluster, recallLoss } = r;
      const { pitch } = finish, shifted = tier === 'shifted-light';
      const eligible = (i) => !segN[i] && !header.has(i) && ceil[i] - fl[i] >= 1.95;
      const salt = 0x1a3, phase = shifted ? 2 : 1;
      const circuits = !room0 && area !== 'dark';
      const cellRoom = circuits ? new Int16Array(NC).fill(-1) : null;
      const spine = circuits && macro?.role === 'spine' ? macro.spine : null;
      const vAt = (i) => turn ? i % CS : (i / CS) | 0;
      const inCorridor = (i) => spine && vAt(i) >= spine.lane && vAt(i) < spine.lane + spine.width;
      const codeAt = (i) => {
        const state = rooms[cellRoom[i]]?.light;
        return state === 2 ? 2 : state === 1 ? 3 : 1;
      };
      if (circuits) {
        // Quiet clusters halve room thresholds but leave individual lamp failures alone.
        const scale = quietOf(cluster, depth, seed) ? 0.5 : 1;
        const band = pace(depth);
        const dead = (band.dead + ZONE[area].deadAdd) * scale;
        const dim = (band.dim + ZONE[area].dimAdd) * scale;
        // A room's condition belongs to its bay in the building (the bay along the module's bay
        // axis, and the nearest module line across it), so a room that runs on across a seam is lit
        // or dead on both sides of it.
        const L0 = Arch.level0, bay = macro && L0.bayOf(cluster, seed);
        const alongZ = macro && (macro.role === 'wing') === macro.spine.alongX;
        const building = macro && hash(cluster.gx, cluster.gz, alongZ ? 1 : 2, seed);
        for (let j = 0; j < rooms.length; j++) {
          const room = rooms[j], wx = cx * CS + room.x, wz = cz * CS + room.z;
          const k = macro && Math.floor(((alongZ ? wz : wx) - bay.offset) / bay.pitch);
          const p = macro?.role === 'core' ? 100 : macro
            ? hash(k, Math.round((alongZ ? wx : wz) / CS), 0x1a5 + (shifted ? 7 : 0), building) % 100
            : hash(cx * CS + (room.x | 0), cz * CS + (room.z | 0), 0x1a5 + (shifted ? 7 : 0), seed) % 100;
          room.light = p < dead ? 2 : p < dim ? 1 : 0;
          for (const i of room.ids) cellRoom[i] = j;
        }
      }
      // Bright finishes keep the fixture pitch along circulation, but leave two bays
      // unlit between rows so nearby troffers don't wash the whole room in spill.
      const rows = !room0 && (area === 'white' || area === 'pool' || area === 'clinical');
      const pitchX = rows && turn ? 3 * pitch : pitch, pitchZ = rows && !turn ? 3 * pitch : pitch;
      const startX = rows ? 1 + (phase + pitchX - (cx * CS + 1) % pitchX) % pitchX : phase;
      const startZ = rows ? 1 + (phase + pitchZ - (cz * CS + 1) % pitchZ) % pitchZ : phase;
      for (let z = startZ; z < CS - 1; z += pitchZ) for (let x = startX; x < CS - 1; x += pitchX) {
        const i = z * CS + x;
        if (!eligible(i)) continue;
        if (area === 'dark') { if (dark[i]) lamp[i] = 2; continue; }
        if (inCorridor(i)) continue;
        const code = room0 ? 1 : codeAt(i);
        if (code !== 1) { lamp[i] = code; continue; }
        const wx = cx * CS + x, wz = cz * CS + z;
        if (!room0 && hash(wx, wz, salt, seed) % 100 < finish.dead / 2) { lamp[i] = 2; continue; }
        lamp[i] = 1;
        const j = i + (turn ? CS : 1);
        if (pitch === 3 && eligible(j) && (room0 || cellRoom[i] === cellRoom[j] && !inCorridor(j))) lamp[j] = 4;
      }
      if (room0) {
        // A corner of the remembered chamber is always missing its working troffer.
        for (const i of [4 * CS + 4, 5 * CS + 5, 10 * CS + 10, 9 * CS + 9]) {
          if (!eligible(i)) continue;
          lamp[i] = 2;
          break;
        }
      }
      if (area !== 'dark') {
        for (const i of accents) if (eligible(i) && !inCorridor(i)) lamp[i] = room0 ? 1 : codeAt(i);
        if (spine) {
          const p = hash(cluster.gx, cluster.gz, 0x1a6 + (spine.alongX ? cx : cz), seed) % 100;
          const code = p < 25 ? 2 : p < 45 ? 3 : 1, v = spine.lane + (spine.width >> 1);
          for (let u = 1; u <= 13; u += 3) {
            const i = turn ? u * CS + v : v * CS + u;
            if (eligible(i)) lamp[i] = code;
          }
        }
        if (circuits) for (const room of rooms) {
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
      } else {
        const first = hash(cx, cz, salt, seed) & 3, n = 1 + (hash(cx, cz, salt + 1, seed) & 1);
        let count = 0;
        for (let s = 0; s < 4 && count < n; s++) {
          const side = SIDES[first ^ s], mask = seam[side], mid = widestGap(mask).centre;
          let best = -1, distance = CS;
          for (let i = 1; i < CS - 1; i++) {
            if (!mask[i] || Math.abs(i + 0.5 - mid) >= distance) continue;
            const c = side === 'W' ? i * CS + 1 : side === 'E' ? i * CS + 14 : side === 'N' ? CS + i : 14 * CS + i;
            if (!lamp[c] && !dark[c] && eligible(c)) { best = c; distance = Math.abs(i + 0.5 - mid); }
          }
          if (best >= 0) { lamp[best] = 1; count++; }
        }
      }
      if (recallLoss < 1) return 0;
      let killed = 0;
      for (let i = 0; i < NC; i++) {
        if ((lamp[i] === 1 || lamp[i] === 3 || lamp[i] === 4) && (room0 || amp[i] < 0.25)) {
          lamp[i] = 2; killed++;
        }
      }
      return killed;
    }

    Object.assign(S, { makeFaces, planLights });
    return function link() {};
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['07-faces-lights'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
