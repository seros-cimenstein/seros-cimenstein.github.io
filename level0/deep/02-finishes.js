/* level0/deep/02-finishes.js — the deep level, layer 2: the finish.
 * Owns the depth tint and the territory's floor, wall and ceiling finish codes.
 * Needs: Arch (ZONE, BIOMES); 01-contract (CS, NC, winnerAt).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const { mood, pitch, dead } = S.Arch.ZONE.common.light;

    // The quantum palette stays warm at every depth; the deepest rooms get darker haze.
    function finishOf(depth) {
      return { tint: depth >= 6 ? 1 : 2, mood, pitch, dead };
    }

    const { CS, NC, winnerAt } = S;
    const { physCx, storeyOf, depthAt, connectorAt, STOREY_SPAN, STAIR } = S.Arch.level0;
    const NO_FINISH = Object.freeze({ finF: new Uint8Array(NC), finW: 0, finC: 0 });
    const code = (index, axis) => index | (S.Arch.BIOMES[index].floorAxis && axis === 'z' ? 0x80 : 0);

    function finishPlanes(cx, cz, seed, territory) {
      if (depthAt(cx, cz) < 3) return NO_FINISH;
      // The room nearest ground owns the entire open volume, even when the
      // footprint thins away upstairs (or downstairs). Keep each storey's
      // layout, perimeter contract and ordinary floor fringe independent.
      const c = territory || storeyOf(cx) ? connectorAt(cx, cz, seed) : null;
      const hall = c && (c.kind === 'atrium' || c.kind === 'mezzanine');
      let room = territory;
      if (hall) {
        const anchor = Math.max(c.lower, Math.min(0, c.lower + c.stories - 1));
        if (anchor !== c.storey) room = S.territoryOf(cx + (anchor - c.storey) * STOREY_SPAN, cz, seed);
      }
      const finW = room && room.level >= 2 ? room.index : 0;
      const finC = room && room.level === 3 ? room.index : 0;
      const finF = new Uint8Array(NC);
      const x = physCx(cx), thinning = 0.13 * Math.abs(storeyOf(cx));
      let hard = territory?.hard;
      // At a hard opening the last 4 m strip belongs to this room on both
      // sides of the seam. Other sides still follow the sampled fringe.
      for (let z0 = 0; z0 < CS; z0 += 4) for (let x0 = 0; x0 < CS; x0 += 4) {
        const w = winnerAt(x + (x0 + 2) / CS, cz + (z0 + 2) / CS, seed);
        const inside = w && 1.55 * w.score > thinning;
        if (!inside && !territory) continue;
        hard ??= S.hardSides(cx, cz, seed, thinning, undefined);
        const sides = (x0 === 0 ? 1 : x0 === CS - 4 ? 2 : 0) | (z0 === 0 ? 4 : z0 === CS - 4 ? 8 : 0);
        const f = hard & sides ? (territory ? code(territory.index, territory.axis) : 0)
          : inside ? code(w.t.index, w.t.alongX ? 'x' : 'z') : 0;
        for (let i = z0 * CS + x0, end = i + 4 * CS; i < end; i += CS) finF.fill(f, i, i + 4);
      }
      // Don't cut a 4 m carpet joint through the stairs or their landing.
      if (c && finC) {
        const floor = code(finC, room.axis);
        for (const { i } of c.cells) {
          // Outside an open hall, role 4 marks the flight and its landings.
          if (hall || ((c.kind === 'stairs' || c.kind === 'overlook') && c.role[i] === 4)) finF[i] = floor;
        }
      }
      return { finF, finW, finC };
    }

    // Single-storey stairs are placed later, with the relief. Keep the
    // room's finish through the last tread and any raised landing, but
    // leave the flat deck beyond it and the shared region plane alone.
    function stairFloor(r, relief) {
      const { finF, finC } = r.fin;
      if (!finC || relief.connector || !relief.vari.includes(STAIR)) return finF;
      const floor = code(finC, r.biome.axis), result = finF.slice();
      for (let i = 0; i < NC; i++) {
        if (relief.vari[i] === STAIR || relief.fl[i] > 0) result[i] = floor;
      }
      return result;
    }

    Object.assign(S, { finishOf, finishPlanes, stairFloor, NO_FINISH });
    return function link() {};
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['02-finishes'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
