/* level0/deep/11-layout.js — the deep level, layer 11 of 13: layout.
 * Owns the layout construction: the per-cell edge contract (NB, contractOpen/Solid), the
 * landmark layout, finalizeLayout and layoutHash.
 * Needs: 01-contract (CS, NC, CEIL, LINTEL, WALL_T, SIN); 03-props (box); 04-walls
 * (buildWalls); Arch (hash, level0.depthAt, level0.isLandmark).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const { hash } = S.Arch;
    const { depthAt, isLandmark } = S.Arch.level0;
    const { CS, NC, CEIL, LINTEL, WALL_T, SIN, box, buildWalls } = S;

    /* ---------- layout construction ---------- */
    // Field -> definite plan: walls on the |F| quantile, the edge contract, a two-cell throat
    // behind every opening, then a repair that leaves one 4-connected open set.
    const NB = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    // render.js writes each border cell in one pass (W, N, E, S for k = 0..15), so at a
    // corner the later write wins. Reproducing that keeps the seams identical.
    function contractOpen(r, lx, lz) {
      if (lx === 0 && lz === 0) return !!r.edge.N[0];
      if (lx === CS - 1 && lz === 0) return !!r.edge.N[CS - 1];
      if (lx === 0 && lz === CS - 1) return !!r.edge.W[CS - 1];
      if (lx === CS - 1 && lz === CS - 1) return !!r.edge.S[CS - 1];
      if (lx === 0) return !!r.edge.W[lz];
      if (lx === CS - 1) return !!r.edge.E[lz];
      if (lz === 0) return !!r.edge.N[lx];
      if (lz === CS - 1) return !!r.edge.S[lx];
      return true;
    }
    function contractSolid(r, lx, lz) { return !contractOpen(r, lx, lz); }

    // The west expedition has one authored landmark. Its full geometry, light fixtures and
    // materials are selected with the eigenlayout; its doorways and walk remain fixed.
    function landmarkLayout(r, k, seam) {
      const solid = new Uint8Array(NC), amp = new Float32Array(NC);
      const ceil = new Float64Array(NC).fill(CEIL), fl = new Float64Array(NC);
      const lamp = new Uint8Array(NC), vari = new Uint8Array(NC);
      const segs = [], counts = new Uint8Array(NC);
      const variant = (k + hash(r.cx, r.cz, 0x1da, r.seed) % 6) % 6;
      const cell = (x, z) => z * CS + x;
      const rows = (x0, z0, x1, z1, visit) => {
        for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) visit(cell(x, z));
      };
      const block = (x0, z0, x1, z1) => rows(x0, z0, x1, z1, (i) => { solid[i] = 1; });
      // Retain the four classical contracts: an open passage behind all borders leads to
      // the same east threshold. Full-height walls make the three interior reveals sequential.
      block(1, 1, 15, 2); block(1, 14, 15, 15); block(1, 2, 2, 14);
      block(14, 2, 15, 9); block(14, 11, 15, 14);
      block(9, 7, 10, 9); block(9, 11, 10, 14);
      block(2, 6, 3, 7); block(5, 6, 14, 7);
      block(variant & 1 ? 11 : 12, 11, variant & 1 ? 12 : 13, 12);
      rows(2, 2, 14, 6, (i) => { ceil[i] = 3.45; });
      rows(2, 7, 9, 14, (i) => { ceil[i] = 4.1; vari[i] = 3; });
      rows(2, 12, 9, 14, (i) => { fl[i] = 0.14; vari[i] = 4; });
      rows(10, 7, 14, 14, (i) => { ceil[i] = 3.2; });
      rows(10, 7, 12, 10, (i) => { fl[i] = -0.66; vari[i] = 4; });
      rows(12, 7, 13, 10, (i) => { fl[i] = -0.44; vari[i] = 4; });
      rows(13, 7, 14, 10, (i) => { fl[i] = -0.22; vari[i] = 4; });
      rows(5, 2, 12, 5, (i) => { fl[i] = -8.2; vari[i] = 4; });
      const doors = [[14, 9], [14, 10], [9, 9], [9, 10], [3, 6], [4, 6]].map(([lx, lz]) => {
        ceil[cell(lx, lz)] = LINTEL;
        return { lx, lz };
      });
      for (const [x, z] of [[15, 9], [13, 10], [11, 7], [10, 12], [8, 9], [7, 12], [3, 8], [2, 10],
        [3, 4], [6, 4], [9, 4], [12, 4], [13, 2]]) lamp[cell(x, z)] = 1;
      for (let i = 1; i < CS; i += 4) {
        lamp[cell(0, i)] = lamp[cell(i, 0)] = lamp[cell(i, 15)] = lamp[cell(15, i)] = 1;
      }

      // Index each parallelogram in every cell its horizontal footprint can touch. Keeping
      // the unsplit face means its material UVs do not restart at the metre grid.
      const face = (ax, az, bx, bz, y0, y1, ox, oz, material, seamFace = false) => {
        const x0 = Math.max(0, Math.floor(Math.min(ax, bx, ax + ox, bx + ox) - 1e-7));
        const z0 = Math.max(0, Math.floor(Math.min(az, bz, az + oz, bz + oz) - 1e-7));
        const x1 = Math.min(CS, Math.floor(Math.max(ax, bx, ax + ox, bx + ox) + 1e-7) + 1);
        const z1 = Math.min(CS, Math.floor(Math.max(az, bz, az + oz, bz + oz) + 1e-7) + 1);
        const cells = [];
        rows(x0, z0, x1, z1, (i) => { cells.push(i); counts[i]++; });
        const h = y1 - y0;
        segs.push({ ax, az, bx, bz, cells, cell: cells[0], len: Math.hypot(bx - ax, bz - az),
          y0, y1, kx: h ? ox / h : ox, kz: h ? oz / h : oz, material, seam: seamFace });
      };
      // Preserve the owned thin seam (no duplicate on the classical east border, or E/S).
      const se = 0.0015, t = se + WALL_T;
      for (const s of ['W', 'N']) {
        if (!(s === 'W' ? seam.ownW : seam.ownN)) continue;
        const wall = (a, b, c, d, own = false) => {
          if (s === 'W') face(a, b, c, d, -1, -1, 0, 0, null, own);
          else face(b, a, d, c, -1, -1, 0, 0, null, own);
        };
        for (let i = 0; i < CS; i++) {
          if (seam[s][i]) continue;
          wall(se, i, se, i + 1, true); wall(t, i, t, i + 1);
          if (i === 0 || seam[s][i - 1]) wall(se, i, t, i);
          if (i === CS - 1 || seam[s][i + 1]) wall(se, i + 1, t, i + 1);
        }
      }
      const vertical = (x0, z0, x1, z1, y0, y1, mat) => face(x0, z0, x1, z1, y0, y1, 0, 0, mat);
      const slab = (x0, z0, x1, z1, y, mat) => face(x0, z0, x1, z0, y, y, 0, z1 - z0, mat);
      const box = (x0, z0, x1, z1, y0, y1, mat, cap = mat, underside = cap) => {
        vertical(x0, z0, x1, z0, y0, y1, mat); vertical(x0, z1, x1, z1, y0, y1, mat);
        vertical(x0, z0, x0, z1, y0, y1, mat); vertical(x1, z0, x1, z1, y0, y1, mat);
        if (cap) slab(x0, z0, x1, z1, y1, cap);
        if (underside) slab(x0, z0, x1, z1, y0, underside);
      };

      // Landing: masonry at the lip is low enough to see over. The opening to its east
      // leads down through three 22 cm treads, so this bay really can be walked around.
      box(10, 9.89, 12.28, 10.08, -0.66, 0.91, 'concrete', 'coping', null);
      box(12.12, 8.62, 12.28, 9.88, -0.44, 0.91, 'concrete', 'coping', null);
      vertical(14.96, 9.02, 14.96, 10.98, 1.98, 2.24, 'fascia');
      vertical(14.97, 9.29, 14.97, 10.71, 2.07, 2.14, 'frost');

      // The court's screen intercepts the sightline from the landing. Its north end has
      // space to step around, so the face is revealed after a short dogleg.
      box(8.015, 8.76, 8.12, 11.54, 0, 4.1, 'partition', null, null);

      // Delivery Court: the suspended apartment has its own planked floor, skirting and
      // a stone threshold, below (not replacing) the continuous acoustic office ceiling.
      // The front door has its sill up, its glass panel down, and a gable pointing at the road.
      const edge = 8.12 + 0.08 * (variant % 3);
      box(4.7, 8.04, edge, 11.94, 3.47, 3.64, 'fascia', 'planks');
      box(4.71, 8.05, edge - 0.01, 8.14, 3.32, 3.46, 'skirting');
      box(4.71, 11.84, edge - 0.01, 11.93, 3.32, 3.46, 'skirting');
      box(4.71, 8.15, 4.79, 11.83, 3.32, 3.46, 'skirting');
      box(edge - 0.1, 8.14, edge - 0.015, 11.84, 3.32, 3.46, 'skirting');
      box(edge - 0.2, 9.55, edge + 0.11, 10.46, 3.37, 3.5, 'coping');
      const siding = variant < 3 ? 'siding' : 'blueSiding';
      box(4.72, 8.16, 5.19, 11.82, 1.4, 3.46, siding, null, null);
      for (let j = 0; j < 4; j++) {
        const inset = 0.405 * j;
        vertical(5.19, 8.16 + inset, 5.19, 11.82 - inset, 1.4 - 0.155 * (j + 1), 1.4 - 0.155 * j, siding);
      }
      face(4.58, 9.99, 5.32, 9.99, 0.74, 1.44, 0, -1.96, 'roof');
      face(4.58, 9.99, 5.32, 9.99, 0.74, 1.44, 0, 1.96, 'roof');
      vertical(5.25, 9.56, 5.25, 10.44, 1.49, 3.41, 'door');
      vertical(5.27, 9.68, 5.27, 9.73, 2.45, 2.52, 'brass');
      box(5.25, 9.5, 5.43, 10.5, 3.34, 3.46, 'coping');
      for (const z of [8.38, 10.77]) {
        vertical(5.25, z, 5.25, z + 0.82, 1.9, 2.98, 'glass');
        slab(5.17, z - 0.04, 5.33, z + 0.86, 3.015, 'skirting');
      }
      vertical(5.28, 10.59, 5.28, 10.72, 2.48, 2.66, 'frost');
      // The bracket and cone of the porch light project down from the suspended floor.
      const fx = 7.33, fz = variant & 1 ? 10.97 : 8.96;
      box(fx - 0.14, fz - 0.14, fx + 0.14, fz + 0.14, 3.4, 3.48, 'brass');
      box(fx - 0.04, fz - 0.04, fx + 0.04, fz + 0.04, 3.03, 3.4, 'brass');
      const a = 0.1, b = 0.18, g = b - a;
      face(fx - a, fz - a, fx + a, fz - a, 2.78, 3.11, 0, -g, 'brass');
      face(fx - a, fz + a, fx + a, fz + a, 2.78, 3.11, 0, g, 'brass');
      face(fx - a, fz - b, fx - a, fz + b, 2.78, 3.11, -g, 0, 'brass');
      face(fx + a, fz - b, fx + a, fz + b, 2.78, 3.11, g, 0, 'brass');
      slab(fx - a, fz - a, fx + a, fz + a, 2.78, 'frost');

      // A second, upright frontage at the raised curb makes the first one's reversal clear.
      box(2.03, 8.2, 2.2, 12.55, 0.14, 2.45, variant < 3 ? 'blueSiding' : 'siding');
      box(2.06, 8.08, 2.63, 12.68, 2.41, 2.53, 'roof');
      vertical(2.235, 9.78, 2.235, 10.75, 0.14, 2.15, 'uprightDoor');
      vertical(2.26, 10.55, 2.26, 10.6, 1.03, 1.1, 'brass');
      for (const z of [8.58, 11.3]) vertical(2.235, z, 2.235, z + 0.91, 0.98, 2.0, 'glass');

      // Return Gallery: three metres across and 8.2 m down, with two actual lower slabs
      // and parapets. They are seen from above, never connected to the walk.
      box(4.82, 2.02, 5.01, 4.96, -0.02, 0.86, 'concrete', 'coping', null);
      box(11.99, 2.02, 12.18, 4.96, -0.02, 0.86, 'concrete', 'coping', null);
      box(4.82, 4.95, 12.18, 5.07, -0.02, 0.86, 'concrete', 'coping', null);
      for (const x of [5.2, 8.2, 11.2]) box(x, 2.02, x + 0.22, 2.7, -8.2, -0.04, 'concrete', null, null);
      for (const y of [-2.45 - 0.13 * (variant % 3), -5.13 - 0.13 * (variant % 3)]) {
        vertical(5.02, 3.29, 11.96, 3.29, y - 0.22, y, 'fascia');
        slab(5.02, 2.02, 11.96, 3.29, y - 0.22, 'concrete');
        slab(5.02, 2.02, 11.96, 3.29, y, 'coping');
        vertical(5.02, 3.29, 11.96, 3.29, y, y + 0.82, 'gallery');
        slab(5.02, 3.15, 11.96, 3.29, y + 0.82, 'coping');
        for (const x of [5.45, 8.45, 10.9]) {
          slab(x, 2.05, x + 0.55, 2.38, y + 1.63, 'frost');
          vertical(x + 0.09, 2.13, x + 0.48, 2.13, y, y + 1.4, 'siding');
        }
      }

      const openCount = NC - solid.reduce((sum, s) => sum + s, 0);
      const mode = r.modes[k];
      const layout = {
        region: r.id, k, mode: { m: mode.A.m, n: mode.A.n, E: mode.E }, solid, amp, ceil, fl, lamp, vari,
        tint: new Uint8Array(NC), uv: new Uint8Array(NC), dark: new Uint8Array(NC),
        ceilGx: new Float32Array(NC), ceilGz: new Float32Array(NC),
        flGx: new Float32Array(NC), flGz: new Float32Array(NC), wallT: WALL_T, segs,
        planSegs: segs.filter((s) => s.seam), doors, rooms: [], secondRooms: [], carved: [],
        openCount, doorCount: doors.length, wallFrac: (NC - openCount) / NC, interiorWalls: NC - openCount,
        interiorTarget: 0, wallFracTarget: 0, wallLen: segs.reduce((sum, s) => sum + s.len, 0),
        faceLen: segs.reduce((sum, s) => sum + s.len, 0), maxFaces: Math.max(...counts), facesDropped: 0,
        wallCells: NC - openCount, seam, doorsDropped: 0, wallCuts: 0, wallRepairs: 0, pockets: 0, wideGaps: 0,
        bodyCarve: false, breached: [], components: 1,
        landmark: { id: 'west-landmark', variant, beats: ['Landing', 'Delivery Court', 'Return Gallery'] },
      };
      layout.hash = layoutHash(layout);
      return layout;
    }

    function finalizeLayout(r, k, mustOpen) {
      const mode = r.modes[k];
      const seam = {
        W: r.edge.W.slice(), E: r.edge.E.slice(), N: r.edge.N.slice(), S: r.edge.S.slice(),
        ownW: depthAt(r.cx - 1, r.cz) >= 3, ownN: depthAt(r.cx, r.cz - 1) >= 3,
        ownE: depthAt(r.cx + 1, r.cz) >= 3, ownS: depthAt(r.cx, r.cz + 1) >= 3,
      };
      if (isLandmark(r.cx, r.cz)) return landmarkLayout(r, k, seam);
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
      const G = buildWalls(r, k, seam, bodyPoint, amp);
      const bodyCarve = !!bodyPoint && G.guardCut > 0;
      const layout = {
        region: r.id, k, mode: { m: mode.A.m, n: mode.A.n, E: mode.E }, solid, amp, ceil: G.ceil, ceilGx: G.ceilGx, ceilGz: G.ceilGz,
        fl: G.fl, flGx: G.flGx, flGz: G.flGz, wallT: WALL_T,
        vari: G.vari, tint: G.tint, uv: G.uv, dark: G.dark, lamp: G.lamp, mood: G.mood, area: r.area,
        skeleton: r.skeleton, macro: r.macro, recallTier: G.recallTier, recallLoss: r.recallLoss, echo: r.echo,
        section: G.section, sectionProfile: r.profile, anomalies: G.anomalies, gallery: G.gallery,
        segs: G.segs, hasBounded: G.hasBounded, planSegs: G.planSegs, doors: G.doors, props: G.props,
        rooms: G.rooms, carved: [], openCount: NC,
        doorCount: G.doors.length, wallFrac: 0, interiorWalls: G.wallCells, interiorTarget: 0,
        wallFracTarget: 0, wallLen: G.wallLen, faceLen: G.faceLen, maxFaces: G.maxFaces, facesDropped: G.facesDropped,
        wallCells: G.wallCells, seam,
        wallCuts: G.cuts, wallRepairs: G.repairs, pockets: G.pockets, wideGaps: G.wideGaps,
        bodyCarve, breached: [], components: 1,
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
      const { solid, ceil, ceilGx, ceilGz, fl, flGx, flGz, vari, dark, lamp } = L;
      for (let i = 0; i < NC; i++) {
        mix(solid[i]); plane(ceil[i]); plane(ceilGx?.[i] ?? 0); plane(ceilGz?.[i] ?? 0);
        plane(fl?.[i] ?? 0); plane(flGx?.[i] ?? 0); plane(flGz?.[i] ?? 0);
        mix(vari?.[i] ?? 0); mix(dark?.[i] ?? 0); mix(lamp?.[i] ?? 0);
      }
      word(Math.round((L.mood ?? 1) * 1000));
      label(L.area || 'common'); label(L.skeleton || ''); label(L.section || '');
      if (L.skeleton) {
        for (let i = 0; i < NC; i++) { mix(L.tint[i]); mix(L.uv[i]); }
        label(L.recallTier); mix(L.recallLoss);
        label(L.echo?.kind || ''); label(L.echo?.area || '');
      }
      mix(L.landmark ? L.landmark.variant + 1 : 0);
      word(L.segs.length);
      for (const s of L.segs) {
        plane(s.ax); plane(s.az); plane(s.bx); plane(s.bz);
        plane(s.y0 ?? -1); plane(s.y1 ?? -1); plane(s.kx ?? 0); plane(s.kz ?? 0);
        label(s.material || '');
        mix(+!!s.seam); mix(s.cells.length);
        for (const c of s.cells) mix(c);
      }
      mix(L.props?.length ?? 0);
      for (const p of L.props || []) {
        label(p.kind); plane(p.x); plane(p.z); plane(p.yaw); mix(p.boxes.length);
        for (const b of p.boxes) {
          plane(b.lx); plane(b.lz); plane(b.y0); plane(b.y1);
          plane(b.hx); plane(b.hz); plane(b.kx); plane(b.kz); mix(b.mat);
        }
      }
      mix(L.k);
      mix(L.mode.m);
      mix(L.mode.n);
      mix(L.doors.length);
      for (const d of L.doors) { mix(d.lx); mix(d.lz); }
      mix(L.bodyCarve ? 1 : 0);
      return h >>> 0;
    }

    Object.assign(S, { NB, finalizeLayout, layoutHash });
    return function link() {};
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['11-layout'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
