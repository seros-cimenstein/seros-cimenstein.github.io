/* level0/deep/01-contract.js — the deep level, layer 1: the contract.
 * Owns the shared constants (VERSION, CS, NC, CEIL, LINTEL, WALL_T, SEAM_T, FACE_SLOTS, DEG,
 * MODE_MAX, DEFAULTS), unit hashing, the chunk-edge contract (edgeOpenings), the Dirichlet-box
 * modes (basisFor), the grammar tables and grammarOf, the recall order and snap.
 * Needs: Arch (hash, rng, level0.deepEdgeOpenings).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const VERSION = 3;
    const CS = 16;                    // chunk size in cells (metres)
    const NC = CS * CS;
    const CEIL = 2.6;                 // bay ceiling base (render.js's CEIL)
    const LINTEL = 2.25;              // door header (render.js's LINTEL)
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
      omega0: 0.06,        // rad/s at E = 1: the slowest oscillation is ~50-100 s
      coupling: 1.2,       // off-diagonal H, as a fraction of omega0 (times temperature)
      // Heat dial, dimensionless, T = 1 is the old (cold) model exactly:
      //   H_kl  = omega0 * coupling * g_kl * T          (k < l)
      //   tau_r = tau * U(0.8, 1.2) / T                 (shorter coherence)
      //   rho0  = (1 - gamma) |psi><psi| + gamma I / K,  gamma = 1 - 1/T
      // so a hotter region mixes its layouts faster, forgets sooner and starts more mixed.
      temperature: 2.5,
      tau: 120,            // pure-dephasing time, seconds (seeded +-20 %)
      dt: 2.0,             // dephasing/evolution step, seconds (TV 8.8e-5 vs 0.25 s after 60 s)
      maxEvolve: 600,      // past this the missing time cannot be resolved by the clock
      far: 36,             // the renderer's MAX_DIST
      near: 0.05,
      playerRadius: 0.3,
      playerHold: 2.5,     // a region this close to the body is always observed and frozen
      observeReach: 3,     // candidate chunks: the 5 x 5 render window plus one ring (7 x 7)
      entangleEvery: 4,    // one in N 2 x 2 chunk blocks is an entangled pair
      regionCap: 4096,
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

    const GRAMMARS = ['slab-field', 'bsp-suite', 'axial-gallery', 'pillar-nave', 'spine-corridor'];
    const ROOM_GRAMMARS = [0, 1, 2];
    // Six eigenlayouts, two per tier: a plain copy, one whose walls moved, one whose lights moved.
    const RECALL_TIERS = ['clear', 'clear', 'shifted-plan', 'shifted-plan', 'shifted-light', 'shifted-light'];
    const ROOM_WEIGHTS = [3, 5, 4];
    const SIDES = ['W', 'E', 'N', 'S'];
    const NB_CHUNK = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    const snap = (v) => {
      const q = Math.round(v * 2000) / 2000;
      return Number.isInteger(q) ? q + (q === CS ? -0.0005 : 0.0005) : q;
    };

    // The spine row is corridor; the core is a pillared hall or a suite; one wing in five is a
    // pillared hall too, the rest take the building's room grammar.
    function grammarOf(r) {
      const { cx, cz, seed, cluster, macro } = r;
      if (macro.role === 'spine') return 'spine-corridor';
      if (macro.role === 'core') return hash(cluster.gx, cluster.gz, 0x6a03, seed) & 1 ? 'pillar-nave' : 'bsp-suite';
      if (hash(cx, cz, 0x6a04, seed) % 5 === 0) return 'pillar-nave';
      let pick = 12 * (hash(cluster.gx, cluster.gz, 0x6a02, seed) / 4294967296);
      for (const i of ROOM_GRAMMARS) if ((pick -= ROOM_WEIGHTS[i]) < 0) return GRAMMARS[i];
      return GRAMMARS[ROOM_GRAMMARS[ROOM_GRAMMARS.length - 1]];
    }

    function recallOrder(cx, cz, seed) {
      const perm = RECALL_TIERS.slice(), rand = rng(hash(cx, cz, 0x6a01, seed));
      for (let i = perm.length - 1; i > 0; i--) {
        const j = (rand() * (i + 1)) | 0, t = perm[i];
        perm[i] = perm[j]; perm[j] = t;
      }
      return perm;
    }

    Object.assign(S, { VERSION, CS, NC, CEIL, LINTEL, WALL_T, SEAM_T, FACE_SLOTS, DEG, DEFAULTS, unit,
      edgeOpenings, SIN, basisFor, GRAMMARS, ROOM_GRAMMARS, SIDES, NB_CHUNK, snap, grammarOf,
      recallOrder });
    return function link() {};
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['01-contract'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
