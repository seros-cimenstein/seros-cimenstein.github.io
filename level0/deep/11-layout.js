/* level0/deep/11-layout.js — the deep level, layer 11: layout.
 * Owns the layout construction: the per-cell neighbour offsets (NB), finalizeLayout and
 * layoutHash.
 * Needs: 01-contract (CS, NC, SEAM_T, SIN); 04-walls (buildWalls); Arch (level0.depthAt).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const { depthAt } = S.Arch.level0;
    const { CS, NC, SEAM_T, SIN, buildWalls } = S;

    /* ---------- layout construction ---------- */
    // Field -> definite plan: the eigenmode's amplitude, the edge contract and the building's
    // walls, repaired so the plan is one walkable set.
    const NB = [[0, -1], [1, 0], [0, 1], [-1, 0]];

    function finalizeLayout(r, k, mustOpen) {
      const mode = r.modes[k];
      const freshSeam = () => ({
        W: r.edge.W.slice(), E: r.edge.E.slice(), N: r.edge.N.slice(), S: r.edge.S.slice(),
        ownW: depthAt(r.cx - 1, r.cz) >= 3, ownN: depthAt(r.cx, r.cz - 1) >= 3,
        ownE: depthAt(r.cx + 1, r.cz) >= 3, ownS: depthAt(r.cx, r.cz + 1) >= 3,
      });
      let seam = freshSeam();
      const solid = new Uint8Array(NC);          // no solid cells: thin walls only
      const amp = new Float32Array(NC);
      const ax = SIN[mode.A.m], az = SIN[mode.A.n], bx = SIN[mode.B.m], bz = SIN[mode.B.n];
      let peak = 0;
      for (let z = 0; z < CS; z++) for (let x = 0; x < CS; x++) {
        const c = z * CS + x;
        amp[c] = Math.abs(mode.ca * ax[x] * az[z] + mode.cb * bx[x] * bz[z]);
        if (amp[c] > peak) peak = amp[c];
      }
      if (peak > 0) for (let i = 0; i < NC; i++) amp[i] /= peak;
      const bodyPoint = mustOpen
        ? { x: (mustOpen.x === undefined ? mustOpen.lx + 0.5 : mustOpen.x - r.cx * CS),
          z: (mustOpen.z === undefined ? mustOpen.lz + 0.5 : mustOpen.z - r.cz * CS), r: 0.45 }
        : null;
      let G = buildWalls(r, k, seam, bodyPoint, amp);
      if (r.sys.generatorRevision >= 5 && r.biome) {
        r.wingRejection = G.rejection || (G.biome ? null : G.connector ? 'connector' : 'reserved relief');
        if (G.rejection) {
          // A rolled-back batch may still have counted guard hits. Recreate
          // the entire ordinary plan from the same read-only mode and field.
          seam = freshSeam();
          G = buildWalls(r, k, seam, bodyPoint, amp, false);
        }
      }
      const bodyCarve = !!bodyPoint && G.guardCut > 0;
      const layout = {
        // The cached mode may predate the latest body position. Replay its actual carve.
        builtWithCell: mustOpen || null,
        generatorRevision: r.sys.generatorRevision,
        historyRevision: G.biome ? r.historyRevision : 0, historyStage: G.biome ? r.historyStage : 0,
        region: r.id, k, mode: { m: mode.A.m, n: mode.A.n, E: mode.E }, solid, amp, ceil: G.ceil, ceilGx: G.ceilGx, ceilGz: G.ceilGz,
        fl: G.fl, flGx: G.flGx, flGz: G.flGz, open: G.open, relief: G.relief, wallT: SEAM_T,
        tint: G.tint, lamp: G.lamp, mood: G.mood, vari: G.vari, conn: G.conn, voidCells: G.voidCells, props: G.props, connector: G.connector,
        skeleton: r.skeleton, macro: r.macro, biome: G.biome, recallTier: G.recallTier, recallLoss: r.recallLoss,
        segs: G.segs, planSegs: G.planSegs,
        rooms: G.rooms, openCount: NC,
        wallFrac: 0, interiorWalls: G.wallCells,
        wallLen: G.wallLen, faceLen: G.faceLen, maxFaces: G.maxFaces,
        wallCells: G.wallCells, seam,
        wallRepairs: G.repairs, pockets: G.pockets,
        bodyCarve,
      };
      layout.hash = layoutHash(layout);
      return layout;
    }

    function layoutHash(L) {
      let h = 0x811c9dc5;
      const mix = (v) => { h ^= v & 255; h = Math.imul(h, 0x01000193) >>> 0; };
      const word = (n) => { mix(n); mix(n >> 8); mix(n >> 16); mix(n >> 24); };
      const plane = (v) => word(Math.round(v * 10000));
      const label = (s) => { for (let i = 0; i < s.length; i++) mix(s.charCodeAt(i)); mix(0); };
      const { solid, ceil, ceilGx, ceilGz, fl, flGx, flGz, open, tint, lamp, vari, conn } = L;
      for (let i = 0; i < NC; i++) {
        mix(solid[i]); plane(ceil[i]); plane(ceilGx[i]); plane(ceilGz[i]);
        plane(fl[i]); plane(flGx[i]); plane(flGz[i]);
        mix(open ? open[i] : 0);
        mix(tint[i]); mix(lamp[i]); mix(vari[i]); mix(conn[i]);
      }
      word(Math.round(L.mood * 1000));
      label(L.skeleton); label(L.recallTier); mix(L.recallLoss);
      word(L.segs.length);
      for (const s of L.segs) {
        plane(s.ax); plane(s.az); plane(s.bx); plane(s.bz);
        if (s.y0 !== undefined) { plane(s.y0); plane(s.y1); plane(s.kx || 0); plane(s.kz || 0); }
        mix(+!!s.seam); mix(s.cells.length);
        for (const c of s.cells) mix(c);
      }
      word(L.props.length);
      for (const b of L.props) {
        plane(b.x0); plane(b.z0); plane(b.x1); plane(b.z1); plane(b.y0); plane(b.h); plane(b.gx); plane(b.gz); mix(b.m);
      }
      if (L.generatorRevision >= 5 && L.biome) {
        label(L.biome.family);
        if (L.historyRevision) { word(L.historyRevision); mix(L.historyStage); }
        mix(L.biome.patches.length);
        for (const rect of L.biome.patches) for (const value of rect) plane(value);
        for (const t of L.biome.thresholds) {
          label(t.side); plane(t.lo); plane(t.hi); mix(t.patch);
        }
      }
      mix(L.k);
      mix(L.mode.m);
      mix(L.mode.n);
      mix(L.bodyCarve ? 1 : 0);
      return h >>> 0;
    }

    Object.assign(S, { NB, finalizeLayout, layoutHash });
    return function link() {};
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['11-layout'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
