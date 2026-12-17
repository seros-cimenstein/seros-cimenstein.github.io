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
    const { physCx, storeyOf, depthAt } = S.Arch.level0;
    const NO_FINISH = Object.freeze({ finF: new Uint8Array(NC), finW: 0, finC: 0 });
    const code = (index, axis) => index | (S.Arch.BIOMES[index].floorAxis && axis === 'z' ? 0x80 : 0);

    function finishPlanes(cx, cz, seed, territory) {
      if (depthAt(cx, cz) < 3) return NO_FINISH;
      const finW = territory && territory.level >= 2 ? territory.index : 0;
      const finC = territory && territory.level === 3 ? territory.index : 0;
      const finF = new Uint8Array(NC);
      if (territory && territory.edge === 'hard') {
        finF.fill(code(territory.index, territory.axis));
      } else {
        // Slow fringes can reach into rooms whose centres are still classic.
        const x = physCx(cx), thinning = 0.13 * Math.abs(storeyOf(cx));
        // A normally hard site can spill out on open floor. Sample the
        // same border as the room on the other side, at most once per side.
        let spills;
        for (let z0 = 0; z0 < CS; z0 += 4) for (let x0 = 0; x0 < CS; x0 += 4) {
          const w = winnerAt(x + (x0 + 2) / CS, cz + (z0 + 2) / CS, seed);
          if (!w || 1.55 * w.score <= thinning) continue;
          if (w.t.edge === 'hard' && territory?.site !== w.t.site.id) {
            if (!spills) {
              spills = new Set();
              for (const [dx, dz] of S.NB_CHUNK) {
                const t = S.centreSite(cx + dx, cz + dz, seed, thinning);
                if (t?.edge === 'hard' && S.openBorder(cx, cz, dx, dz, seed)) spills.add(t.site.id);
              }
            }
            if (!spills.has(w.t.site.id)) continue;
          }
          const f = code(w.t.index, w.t.alongX ? 'x' : 'z');
          for (let i = z0 * CS + x0, end = i + 4 * CS; i < end; i += CS) finF.fill(f, i, i + 4);
        }
      }
      return { finF, finW, finC };
    }

    Object.assign(S, { finishOf, finishPlanes, NO_FINISH });
    return function link() {};
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['02-finishes'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
