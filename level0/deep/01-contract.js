/* level0/deep/01-contract.js — the deep level, layer 1: the contract.
 * Owns the shared constants (VERSION, CS, NC, CEIL, WALL_T, SEAM_T, FACE_SLOTS, DEG,
 * MODE_MAX, DEFAULTS), unit hashing, the chunk-edge contract (edgeOpenings), the Dirichlet-box
 * modes (basisFor), the grammar tables and grammarOf, the recall order and snap.
 * Needs: Arch (hash, rng, level0.deepEdgeOpenings).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const VERSION = 5;
    const CS = 16;                    // chunk size in cells (metres)
    const NC = CS * CS;
    const CEIL = 2.6;                 // bay ceiling base (render.js's CEIL)
    const WALL_T = 0.45;              // partitions read as chunky, solid walls, not cardboard
    // An owned chunk seam is thinner: where four modules meet, the 1 m corner opening between two
    // seam posts must stay wide enough for the 0.30 m body on the reachability raster.
    const SEAM_T = 0.30;
    const FACE_SLOTS = 24;            // render.js SEG_SLOTS
    const DEG = Math.PI / 180;
    const MODE_MAX = 5;
    const DEFAULTS = {
      seed: 20261109,
      K: 6,
      depth: 3,
      biomes: true,         // v3 snapshots retain the original open-floor generator
      omega0: 0.08,        // rad/s at E = 1: the slowest oscillation is ~40-75 s
      coupling: 1.2,       // off-diagonal H, as a fraction of omega0 (times temperature)
      // Heat dial, dimensionless, T = 1 is the old (cold) model exactly:
      //   H_kl  = omega0 * coupling * g_kl * T          (k < l)
      //   tau_r = tau * U(0.8, 1.2) / T                 (shorter coherence)
      //   rho0  = (1 - gamma) |psi><psi| + gamma I / K,  gamma = 1 - 1/T
      // so a hotter region mixes its layouts faster, forgets sooner and starts more mixed.
      temperature: 3.0,
      tau: 75,             // pure-dephasing time, seconds (seeded +-20 %)
      dt: 2.0,             // dephasing/evolution step, seconds (TV 8.8e-5 vs 0.25 s after 60 s)
      maxEvolve: 600,      // past this the missing time cannot be resolved by the clock
      far: 36,             // the renderer's MAX_DIST
      near: 0.05,
      playerRadius: 0.3,
      playerHold: 2.5,     // a region this close to the body is always observed and frozen
      observeReach: 3,     // candidate chunks: the 5 x 5 render window plus one ring (7 x 7)
      entangleEvery: 4,    // one in N 2 x 2 chunk blocks is an entangled pair
      regionCap: 256,      // full region plans; cold measured rooms retain only replay notes
    };

    /* ---------- the shared language: hashing, site plan and seam contract (arch.js) ---------- */
    const { hash, rng } = S.Arch;
    const { deepEdgeOpenings } = S.Arch.level0;
    const unit = (s) => (hash(s, 0x9e3779b1, 0x85ebca6b, 0x27d4eb2d) >>> 0) / 4294967296;

    /* ---------- the classical contract: chunk edges ---------- */
    // Byte-identical to render.js edgeOpenings(): 1 = open, 0 = wall. Every edge has a gap,
    // and both chunks sharing one derive the same bytes (cross-checked in the test).
    function edgeOpenings(cx, cz, side, seed) {
      const m = new Uint8Array(CS);
      if (deepEdgeOpenings(cx, cz, side, seed, m)) return m;
      const r = rng(hash(cx, cz, side === 'W' ? 1 : 2, seed));
      const airy = r() < 0.33;
      let k = 1, wall = r() < 0.5;
      while (k < CS) {
        const run = wall
          ? (airy ? 1 + Math.floor(r() * 2) : 2 + Math.floor(r() * 5))
          : (airy ? 3 + Math.floor(r() * 5) : 1 + Math.floor(r() * 4));
        for (let j = k; j < k + run && j < CS; j++) m[j] = wall ? 0 : 1;
        k += run;
        wall = !wall;
      }
      if (!m.some((v) => v)) m[2 + Math.floor(r() * (CS - 4))] = 1;
      return m;
    }

    /* ---------- 2D Dirichlet-box modes ---------- */
    // phi_mn = sin(m*pi*(x+0.5)/16) sin(n*pi*(z+0.5)/16), E = m^2 + n^2 (exact box spectrum).
    const SIN = (() => {
      const t = [];
      for (let m = 0; m <= MODE_MAX; m++) {
        const row = new Float64Array(CS);
        for (let x = 0; x < CS; x++) row[x] = Math.sin(m * Math.PI * (x + 0.5) / CS);
        t.push(row);
      }
      return t;
    })();

    // Preserve the spectrum: exclude the ground mode, which has no interior nodal line.
    const MODE_LIST = (() => {
      const a = [];
      for (let m = 1; m <= MODE_MAX; m++) for (let n = 1; n <= MODE_MAX; n++) {
        if (m === 1 && n === 1) continue;
        a.push({ m, n, E: m * m + n * n });
      }
      a.sort((p, q) => p.E - q.E || p.m - q.m || p.n - q.n);
      return a;
    })();

    // The K lowest modes, grouped by degenerate energy; each group is rotated by a seeded
    // angle to produce equal-energy superpositions for the Survey's amplitude field.
    function basisFor(cx, cz, seed, K) {
      const out = [];
      const head = MODE_LIST.slice(0, K);
      for (let i = 0; i < head.length;) {
        let j = i;
        while (j < head.length && head[j].E === head[i].E) j++;
        const g = head.slice(i, j);
        if (g.length === 1) {
          out.push({ A: g[0], B: g[0], ca: 1, cb: 0, E: g[0].E });
        } else {
          // A seeded angle inside the degenerate subspace, kept off the 0/90 band: a rotation
          // within ~15 deg of the axes reproduces a pure mode and its rectilinear nodal line.
          const a = (15 + 60 * unit(hash(cx, cz, 0x51a7 + i, seed))) * DEG;
          out.push({ A: g[0], B: g[1], ca: Math.cos(a), cb: Math.sin(a), E: g[0].E });
          out.push({ A: g[0], B: g[1], ca: -Math.sin(a), cb: Math.cos(a), E: g[0].E });
          for (let q = 2; q < g.length; q++) out.push({ A: g[q], B: g[q], ca: 1, cb: 0, E: g[q].E });
        }
        i = j;
      }
      return out.slice(0, K);
    }

    const GRAMMARS = ['open-floor', 'pillar-nave', 'nested-chambers', 'baffle-pinch', 'twin-lanes', 'column-thicket'];
    // Six eigenlayouts, two per tier: a plain copy, one whose walls moved, one whose lights moved.
    const RECALL_TIERS = ['clear', 'clear', 'shifted-plan', 'shifted-plan', 'shifted-light', 'shifted-light'];
    const SIDES = ['W', 'E', 'N', 'S'];
    const NB_CHUNK = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    const snap = (v) => {
      const q = Math.round(v * 2000) / 2000;
      return Number.isInteger(q) ? q + (q === CS ? -0.0005 : 0.0005) : q;
    };

    // Which grammar a module builds (05-skeleton). Keyed by cluster so an entire 48 m building
    // reads as one continuous space across open intra-cluster seams instead of a 16 m tile grid:
    //   wing   every wing in a building shares its cluster's lean (60 % open-floor, 12 % column
    //          thicket, 10 % pillar nave, 8 % baffle pinch, 6 % twin lanes, 4 % nested chambers);
    //   spine  consistent along the whole building spine (76 % open-floor, 14 % twin lanes,
    //          10 % baffles);
    //   core   a grand open-floor or pillared hall belonging to its building.
    // Stacked storeys share clusterOf(physCx, cz), so vertical bays inherit the same building.
    function grammarOf(r) {
      const { seed, cluster, macro } = r;
      const lp = hash(cluster.gx, cluster.gz, 0x6a06, seed) % 100;
      const lean = lp < 60 ? 'open-floor' : lp < 72 ? 'column-thicket' : lp < 82 ? 'pillar-nave'
        : lp < 90 ? 'baffle-pinch' : lp < 96 ? 'twin-lanes' : 'nested-chambers';
      if (macro.role === 'wing') return lean;
      if (macro.role === 'spine') {
        const p = hash(cluster.gx, cluster.gz, 0x6a05, seed) % 100;
        return p < 76 ? 'open-floor' : p < 90 ? 'twin-lanes' : 'baffle-pinch';
      }
      const p = hash(cluster.gx, cluster.gz, 0x6a03, seed) % 100;
      return lean === 'open-floor'
        ? (p < 65 ? 'open-floor' : 'pillar-nave')
        : (p < 55 ? lean : 'open-floor');
    }

    // Physical footprint first, vertical thinning second. A higher floor
    // can lose a fringe, but cannot inherit a different competing building.
    function territoryOf(cx, cz, seed, cluster, macro) {
      const { physCx, storeyOf, depthAt, connectorAt } = S.Arch.level0;
      const x = physCx(cx);
      if (depthAt(x, cz) < 3) return null;
      let winner = null;
      const sites = new Set();
      function consider(site, spine) {
        if (sites.has(site.id)) return;
        sites.add(site.id);
        const rand = rng(hash(site.gx,site.gz,0xb107,seed));
        if (rand() >= .48) return;
        const family = rand() < .7 ? 'cleared-office' : 'offset-bays';
        const dx = x + .5 - site.sx, dz = cz + .5 - site.sz;
        const u = (spine.alongX ? dx : dz) + rand() - .5;
        const v = (spine.alongX ? dz : dx) + (rand() < .5 ? -1 : 1);
        const length = 1.9 + 1.2*rand(), width = 1.1 + .8*rand();
        let distance = Math.hypot(u/length,v/width);
        for (const sign of [-1,1]) {
          const along = sign*u/length;
          const offset = (rand() - .5)*2.5;
          distance = Math.min(distance, Math.hypot((along-.58)/.7,
            (v - offset*along)/(width * Math.max(.25,.85-.48*along))));
        }
        const score = 1 - distance - (site === cluster ? 0 : .27);
        if (score <= 0 || (winner && (score < winner.score || score === winner.score && site.id >= winner.id))) return;
        winner = { id: site.id, family, score, axis: spine.alongX ? 'x' : 'z' };
      }
      consider(cluster, macro.spine);
      for (const [dx,dz] of NB_CHUNK) {
        const site = S.Arch.clusterOf(x+dx,cz+dz,seed);
        if (!sites.has(site.id)) consider(site,S.Arch.spineOf(site,seed));
      }
      if (!winner) return null;
      const t = Math.min(1,1.55*winner.score - .13*Math.abs(storeyOf(cx)));
      if (t <= 0) return null;
      const { id, axis } = winner;
      let family = winner.family;
      // A tall approach belongs to the footprint of an actual ground-floor
      // hall, even on floors where its route cannot be built.
      for (const [dx,dz] of NB_CHUNK) {
        const c = connectorAt(x+dx,cz+dz,seed);
        if (c?.level === 0 && (c.kind === 'atrium' || c.kind === 'mezzanine') && c.stories > 1) {
          family = 'approach-hall';
          break;
        }
      }
      return { id: id + ':' + family, family, strength: t*t*(3-2*t), core: t >= .7, axis };
    }

    // A pocket grows from one side of the building spine, not one roll per room.
    // The jittered cluster clips its edge. Physical coordinates keep the same
    // pocket on every floor; local relief still takes precedence over it.
    function biomeOf(cx, cz, seed, cluster, macro, skeleton) {
      if (macro.role !== 'wing' || skeleton !== 'open-floor') return null;
      const pcx = S.Arch.level0.physCx(cx);
      if (S.Arch.level0.depthAt(pcx, cz) < 3) return null;
      const site = rng(hash(cluster.gx, cluster.gz, 0xb107, seed));
      if (site() >= 0.48) return null;
      const family = site() < 0.7 ? 'cleared-office' : 'offset-bays';
      const dx = pcx + 0.5 - cluster.sx, dz = cz + 0.5 - cluster.sz;
      const along = macro.spine.alongX ? dx : dz, across = macro.spine.alongX ? dz : dx;
      const u = (along + site() - 0.5) / (1.6 + 1.6 * site());
      const v = (across + (site() < 0.5 ? -1 : 1)) / (1.5 + 1.7 * site());
      const edge = 1 - Math.hypot(u, v) + 0.3 * (unit(hash(pcx, cz, 0xb108, seed)) - 0.5);
      if (edge <= 0) return null;
      const t = Math.min(1, edge * 1.5);
      return { family, strength: t * t * (3 - 2 * t) };
    }

    function recallOrder(cx, cz, seed) {
      const perm = RECALL_TIERS.slice(), rand = rng(hash(cx, cz, 0x6a01, seed));
      for (let i = perm.length - 1; i > 0; i--) {
        const j = (rand() * (i + 1)) | 0, t = perm[i];
        perm[i] = perm[j]; perm[j] = t;
      }
      return perm;
    }

    Object.assign(S, { VERSION, CS, NC, CEIL, WALL_T, SEAM_T, FACE_SLOTS, DEG, DEFAULTS, unit,
      edgeOpenings, SIN, basisFor, GRAMMARS, SIDES, NB_CHUNK, snap, grammarOf, biomeOf, territoryOf,
      recallOrder });
    return function link() {};
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['01-contract'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
