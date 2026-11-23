/* level0/deep/02-finishes.js — the deep level, layer 2 of 13: finishes.
 * Owns the zone finishes (AREA_VARI, finishOf) and the strip ceilings that meet the
 * neighbour's section (clusterCeilings).
 * Needs: 01-contract (CS, CEIL, SIDES, NB_CHUNK); Arch (ZONE, clusterOf, sectionOf, zoneOf,
 * level0.depthAt, level0.isLandmark).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const { ZONE, clusterOf, sectionOf, zoneOf } = S.Arch;
    const { depthAt, isLandmark } = S.Arch.level0;
    const { CS, CEIL, SIDES, NB_CHUNK } = S;

    const AREA_VARI = {
      common: [0, 0], white: [5, 1], clinical: [6, 1], domestic: [7, 0],
      hotel: [8, 3], pool: [9, 2], service: [3, 0], dark: [0, 0],
    };

    function finishOf(area, h, depth) {
      const [vari, lampTint] = AREA_VARI[area], { mood, pitch, dead } = ZONE[area].light;
      const tint = depth >= 6 && lampTint === 0 ? 6 : lampTint;
      if (area === 'service') return { vari: vari + (h & 1), tint, mood, pitch, dead };
      if (area === 'dark') return { vari: (h & 3) === 0 ? 3 : 0,
        tint: depth >= 6 && (h & 7) === 1 ? 4 : depth >= 6 && (h & 7) === 2 ? 5 : 6, mood, pitch, dead };
      return { vari, tint, mood, pitch, dead };
    }

    // Strip ceilings meet the neighbour's: the seam row takes the lower of the two section
    // heights (a seam corner the lowest of its four chunks), the inner strip row this chunk's.
    // Classical (depth < 3) and landmark neighbours keep the bay ceiling.
    function clusterCeilings(ceil, r) {
      const { cx, cz, seed, profile } = r, base = profile.baseCeil;
      const baseAt = (x, z) => {
        if (x === cx && z === cz) return base;
        const depth = depthAt(x, z);
        if (depth < 3 || isLandmark(x, z)) return null;
        const next = clusterOf(x, z, seed);
        return sectionOf(next.h, zoneOf(next, depth, seed), depth).baseCeil;
      };
      for (let z = 1; z < 15; z++) ceil.fill(base, z * CS + 1, z * CS + 15);
      for (let s = 0; s < SIDES.length; s++) {
        const [dx, dz] = NB_CHUNK[s], nb = baseAt(cx + dx, cz + dz);
        const y = nb === null ? CEIL : Math.min(base, nb);
        for (let i = 1; i < CS - 1; i++) ceil[s === 0 ? i * CS : s === 1 ? i * CS + CS - 1 : s === 2 ? i : (CS - 1) * CS + i] = y;
      }
      for (const [x, z] of [[0, 0], [CS - 1, 0], [0, CS - 1], [CS - 1, CS - 1]]) {
        const ox = x ? 1 : -1, oz = z ? 1 : -1;
        const four = [base, baseAt(cx + ox, cz), baseAt(cx, cz + oz), baseAt(cx + ox, cz + oz)];
        ceil[z * CS + x] = four.includes(null) ? CEIL : Math.min(...four);
      }
    }

    Object.assign(S, { finishOf, clusterCeilings });
    return function link() {};
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['02-finishes'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
