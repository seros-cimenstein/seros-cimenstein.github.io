'use strict';

// Tour and classical chunk generation own the seed; deep plans, storage and resets are linked.
(function (root) {
  function install(S) {
    const { Arch, CEIL, CS, SEG_STRIDE } = S;
    let generateQuantum, store, windowState, resetWindow, resetBakes;

    /* ---------- Hashing ---------- */
    function hash(a, b, c, d) {
      let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1) ^ Math.imul(d | 0, 0x85ebca6b);
      h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
      h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
      return (h ^ (h >>> 15)) >>> 0;
    }
    function rng(s) {
      let x = s | 0;
      return () => {
        x = (x + 0x6d2b79f5) | 0;
        let t = Math.imul(x ^ (x >>> 15), 1 | x);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }

    /* ---------- The core: the curated tour, fixed for every seed ---------- */
    // Chunks cx 0..2, cz 0..1 (48 × 32 cells). Route: Room 0, corridor A east, a connector
    // south, corridor B west, and corridor C back north into Room 0. Two openings lead out
    // into the procedural level: Room 0's west doorway and the alcove off corridor A.
    const CORE_W = 48, CORE_H = 32;
    const core = new Uint8Array(CORE_W * CORE_H).fill(1);
    const coreVar = new Uint8Array(CORE_W * CORE_H);
    function carve(x0, z0, x1, z1) {
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) core[z * CORE_W + x] = 0;
    }
    carve(2, 2, 9, 9);     // Room 0
    carve(10, 6, 45, 9);   // corridor A, 4 m wide
    carve(27, 0, 28, 5);   // alcove off corridor A, now open to the north
    carve(42, 10, 45, 21); // connector
    carve(6, 18, 45, 21);  // corridor B
    carve(31, 22, 35, 22); // shallow recess off corridor B
    carve(6, 10, 9, 17);   // corridor C, back into Room 0
    carve(0, 4, 1, 5);     // doorway out of Room 0's west wall
    // Architectural errors, as texture variants: 1 = carpet laid separately (shifted and a
    // shade darker), 2 = ceiling grid off by a fraction of a tile.
    for (let z = 10; z < 18; z++) for (let x = 6; x < 10; x++) coreVar[z * CORE_W + x] = 1;
    for (let z = 0; z < 10; z++) for (let x = 10; x < CORE_W; x++) coreVar[z * CORE_W + x] = 2;
    const CORE_DEAD = [31 + 7 * CORE_W, 13 + 19 * CORE_W];
    const isCore = (cx, cz) => cx >= 0 && cx < 3 && cz >= 0 && cz < 2;

    /* ---------- Procedural chunks ---------- */
    let SEED = 20261109;

    // Each chunk owns its west column and north row: walls with 2–4 openings derived from a
    // hash of that edge. A chunk can hash its neighbours' edges too, so the cells behind
    // their openings are kept open and connected; every chunk is internally connected, so
    // the whole level is.
    function edgeOpenings(cx, cz, side) {
      const m = new Uint8Array(CS);
      if (isCore(cx, cz)) {
        for (let k = 0; k < CS; k++) {
          const x = cx * CS + (side === 'W' ? 0 : k), z = cz * CS + (side === 'W' ? k : 0);
          m[k] = core[z * CORE_W + x] ? 0 : 1;
        }
        return m;
      }
      if (Arch.level0.deepEdgeOpenings(cx, cz, side, SEED, m)) return m;
      // The border is only partly walled: alternating wall runs (2–6 m) and gaps (1–4 m),
      // and about a third of edges are mostly open, so chunk edges do not read as a grid.
      const r = rng(hash(cx, cz, side === 'W' ? 1 : 2, SEED));
      const airy = r() < 0.33;
      let k = 1, wall = r() < 0.5;
      while (k < CS) {
        const run = wall ? (airy ? 1 + Math.floor(r() * 2) : 2 + Math.floor(r() * 5)) : (airy ? 3 + Math.floor(r() * 5) : 1 + Math.floor(r() * 4));
        for (let j = k; j < k + run && j < CS; j++) m[j] = wall ? 0 : 1;
        k += run;
        wall = !wall;
      }
      if (!m.some((v) => v)) m[2 + Math.floor(r() * (CS - 4))] = 1;
      return m;
    }

    function makeChunk(cx, cz, prepared) {
      const solid = new Uint8Array(CS * CS);
      const lamp = new Uint8Array(CS * CS);
      const vari = new Uint8Array(CS * CS);
      const tint = new Uint8Array(CS * CS);
      const uv = new Uint8Array(CS * CS);
      const ce = new Float64Array(CS * CS).fill(CEIL);
      const fl = new Float64Array(CS * CS);
      // Linear floor and ceiling planes per cell: height = base + gx*(x - cellX) + gz*(z - cellZ),
      // with (cellX, cellZ) the cell's integer low corner. Zero gradients are the flat world.
      const flGx = new Float32Array(CS * CS), flGz = new Float32Array(CS * CS);
      const ceGx = new Float32Array(CS * CS), ceGz = new Float32Array(CS * CS);
      const dark = new Uint8Array(CS * CS);
      // Up to four thin wall segments per cell: local endpoints (x0,z0,x1,z1) in cell units.
      // A segment may lean: segLean holds (y0, y1, kx, kz) per segment, where a point at height y
      // is the base chord shifted by (kx, kz) * (y - y0). y0 = -1 marks a vertical segment that
      // spans its cell's floor..ceiling (the v18 wall).
      const segN = new Uint8Array(CS * CS);
      const seg = new Float32Array(CS * CS * SEG_STRIDE);
      const segLean = new Float32Array(CS * CS * SEG_STRIDE).fill(-1);
      const ch = { cx, cz, solid, lamp, vari, tint, uv, ce, fl, flGx, flGz, ceGx, ceGz, dark, segN, seg, segLean, mood: 1, light: null, floor: null, baked: false, core: isCore(cx, cz), use: 0 };
      if (ch.core) {
        for (let z = 0; z < CS; z++) {
          for (let x = 0; x < CS; x++) {
            const wx = cx * CS + x, wz = cz * CS + z, i = wz * CORE_W + wx;
            solid[z * CS + x] = core[i];
            vari[z * CS + x] = coreVar[i];
            if (!core[i] && wx % 3 === 1 && wz % 3 === 1) lamp[z * CS + x] = CORE_DEAD.includes(i) ? 2 : 1;
          }
        }
        return ch;
      }
      generate(ch, prepared);
      return ch;
    }

    // Distance from the tour core rectangle (cx 0..2, cz 0..1) in chunks. Depth <= 2 is the
    // protected core, ring and ring-bake guard: those chunks keep the v18 grammar exactly.
    const depthOf = Arch.level0.depthAt;

    // Shared corridor bands for depth >= 3: every chunk in a row carves the same east-west
    // rows, every chunk in a column the same north-south columns. Two neighbours therefore
    // agree cell for cell, so a corridor that crosses a chunk edge is aligned on both sides and
    // can run into the fog instead of shifting at every seam.
    function generate(ch, prepared) {
      const { cx, cz, solid, lamp, vari } = ch;
      if (depthOf(cx, cz) >= 3) return generateQuantum(ch, prepared);
      const r = rng(hash(cx, cz, 7, SEED));
      const at = (x, z) => z * CS + x;
      const need = new Uint8Array(CS * CS);   // cells that must stay open
      const W = edgeOpenings(cx, cz, 'W'), N = edgeOpenings(cx, cz, 'N');
      const E = edgeOpenings(cx + 1, cz, 'W'), S = edgeOpenings(cx, cz + 1, 'N');
      for (let k = 0; k < CS; k++) {
        solid[at(0, k)] = W[k] ? 0 : 1;
        solid[at(k, 0)] = N[k] ? 0 : 1;
        if (W[k]) { need[at(0, k)] = 1; need[at(1, k)] = 1; }
        if (N[k]) { need[at(k, 0)] = 1; need[at(k, 1)] = 1; }
        if (E[k]) need[at(CS - 1, k)] = 1;
        if (S[k]) need[at(k, CS - 1)] = 1;
      }
      solid[0] = 1;
      const put = (x, z) => { if (x >= 1 && z >= 1 && x < CS && z < CS && !need[at(x, z)]) solid[at(x, z)] = 1; };
      const pick = r();
      const kind = pick < 0.34 ? 'partitions' : pick < 0.54 ? 'pillars' : pick < 0.74 ? 'rooms' : pick < 0.88 ? 'open' : 'maze';
      ch.kind = kind;
      if (kind === 'partitions' || kind === 'open') {
        const n = kind === 'open' ? 1 + Math.floor(r() * 2) : 4 + Math.floor(r() * 4);
        for (let i = 0; i < n; i++) {
          const horiz = r() < 0.5, len = 3 + Math.floor(r() * 8);
          const x0 = 2 + Math.floor(r() * 11), z0 = 2 + Math.floor(r() * 11);
          const gap = r() < 0.5 ? Math.floor(r() * len) : -1;
          for (let k = 0; k < len; k++) if (k !== gap) put(horiz ? x0 + k : x0, horiz ? z0 : z0 + k);
        }
        if (kind === 'open') for (let i = 0; i < 3; i++) put(3 + Math.floor(r() * 10), 3 + Math.floor(r() * 10));
      } else if (kind === 'pillars') {
        const sp = r() < 0.5 ? 3 : 4, ox = Math.floor(r() * sp), oz = Math.floor(r() * sp), big = r() < 0.3;
        for (let z = 2; z < CS - 1; z++) for (let x = 2; x < CS - 1; x++) {
          if ((x - ox) % sp === 0 && (z - oz) % sp === 0) { put(x, z); if (big) { put(x + 1, z); put(x, z + 1); put(x + 1, z + 1); } }
        }
      } else if (kind === 'rooms') {
        // Binary space partition of the interior into rooms, one doorway per dividing wall.
        const split = (x0, z0, x1, z1, depth) => {
          const w = x1 - x0, h = z1 - z0;
          if (depth > 3 || (w < 8 && h < 8)) return;
          const vertical = w > h ? true : h > w ? false : r() < 0.5;
          if (vertical) {
            const sx = x0 + 3 + Math.floor(r() * (w - 6));
            const door = z0 + Math.floor(r() * h), dw = 1 + (r() < 0.4 ? 1 : 0);
            for (let z = z0; z < z1; z++) if (z < door || z >= door + dw) put(sx, z);
            split(x0, z0, sx, z1, depth + 1); split(sx + 1, z0, x1, z1, depth + 1);
          } else {
            const sz = z0 + 3 + Math.floor(r() * (h - 6));
            const door = x0 + Math.floor(r() * w), dw = 1 + (r() < 0.4 ? 1 : 0);
            for (let x = x0; x < x1; x++) if (x < door || x >= door + dw) put(x, sz);
            split(x0, z0, x1, sz, depth + 1); split(x0, sz + 1, x1, z1, depth + 1);
          }
        };
        split(1, 1, CS, CS, 0);
      } else {
        // Narrow hallways: fill the interior, then carve a randomised depth-first maze on a
        // two-cell lattice.
        for (let z = 1; z < CS; z++) for (let x = 1; x < CS; x++) put(x, z);
        const seen = new Uint8Array(CS * CS);
        const stack = [[1 + 2 * Math.floor(r() * 7), 1 + 2 * Math.floor(r() * 7)]];
        while (stack.length) {
          const [x, z] = stack[stack.length - 1];
          seen[at(x, z)] = 1; solid[at(x, z)] = 0;
          const dirs = [[2, 0], [-2, 0], [0, 2], [0, -2]].filter(([dx, dz]) => {
            const nx = x + dx, nz = z + dz;
            return nx >= 1 && nz >= 1 && nx < CS && nz < CS && !seen[at(nx, nz)];
          });
          if (!dirs.length) { stack.pop(); continue; }
          const [dx, dz] = dirs[Math.floor(r() * dirs.length)];
          solid[at(x + dx / 2, z + dz / 2)] = 0;
          stack.push([x + dx, z + dz]);
        }
      }
      // Rare architectural errors.
      if (r() < 0.12) { const v = r() < 0.5 ? 1 : 2; vari.fill(v); }
      if (r() < 0.15) {
        // A doorway to nowhere: a one-cell niche cut into some wall.
        for (let tries = 0; tries < 20; tries++) {
          const x = 2 + Math.floor(r() * 12), z = 2 + Math.floor(r() * 12);
          if (solid[at(x, z)] && !solid[at(x - 1, z)] && solid[at(x + 1, z)] && solid[at(x, z - 1)] && solid[at(x, z + 1)]) { solid[at(x, z)] = 0; break; }
        }
      }
      for (let k = 0; k < CS * CS; k++) if (need[k]) solid[k] = 0;
      connect(solid, need, at);
      // Lamps: a 3 m grid (4 m in some chunks) whose offset is chosen to put the most lamps
      // over open floor, so narrow hallways stay lit; a few are dead or missing.
      const sp = r() < 0.75 ? 3 : 4;
      let lox = 0, loz = 0, best = -1;
      for (let oz = 0; oz < sp; oz++) for (let ox = 0; ox < sp; ox++) {
        let n = 0;
        for (let z = oz; z < CS; z += sp) for (let x = ox; x < CS; x += sp) if (!solid[at(x, z)]) n++;
        if (n > best) { best = n; lox = ox; loz = oz; }
      }
      for (let z = loz; z < CS; z += sp) for (let x = lox; x < CS; x += sp) {
        if (solid[at(x, z)]) continue;
        const h = hash(cx * CS + x, cz * CS + z, 11, SEED) / 4294967296;
        lamp[at(x, z)] = h < 0.04 ? 0 : h < 0.09 ? 2 : 1;
      }
    }

    /* ---------- Depth >= 3: office fragments, wrong by degrees ---------- */
    // Most deep chunks are built of office parts: two straight corridors, one east-west and one
    // north-south, on bands shared by every chunk in their row and column, so crossings line up
    // cell for cell; rooms or long parallel bands in the four quadrants; and real doors, i.e. a
    // one-cell opening in a wall that keeps a header above it (2.25 m), not a gap between slabs.
    //
    // Depth is qualitative. 3-4 is an ordinary office with a rare single error. 5-7 compounds
    // two errors in a chunk and makes the light unreliable (one far lamp for a long stretch,
    // irregular spacing, dim runs). 8 and deeper is a degraded copy: proportions go wrong
    // (one-cell corridors, a 14 m room under a 2.1 m ceiling, a 5 m ceiling over a 2 m
    // corridor, a different header on every door in a row, blind doors, a corridor capped by a
    // blank wall), rooms repeat, and most of the area is dim with islands of light.
    //
    // Independent salts keep the v18 layout streams untouched: 41 grammar, 43 lamps, 47 the
    // error choice, 61/62 the shared corridor bands. Draw order inside the generator is fixed
    // per chunk, so it is deterministic.
    const LINTEL = 2.25;   // door header: 0.65 m of wall above a 1.6 m eye
    const LOW = 1.95;      // the lowest ceiling the eye still fits under
    const TALL = 4.4;      // over-tall room base height

    // Area identity for a 3 x 3 chunk cluster: the section/material change is the level
    // transition, so a cluster shares one idiom instead of random per-chunk errors.
    function connect(solid, need, at) {
      const N = CS * CS;
      const reached = new Uint8Array(N), prev = new Int16Array(N);
      let start = -1;
      for (let k = 0; k < N; k++) if (need[k]) { start = k; break; }
      if (start < 0) for (let k = 0; k < N; k++) if (!solid[k]) { start = k; break; }
      if (start < 0) return;
      const flood = () => {
        const q = [start]; reached.fill(0); reached[start] = 1;
        for (let i = 0; i < q.length; i++) {
          const k = q[i], x = k % CS, z = (k - x) / CS;
          for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = x + dx, nz = z + dz;
            if (nx < 0 || nz < 0 || nx >= CS || nz >= CS) continue;
            const nk = at(nx, nz);
            if (!reached[nk] && !solid[nk]) { reached[nk] = 1; q.push(nk); }
          }
        }
      };
      for (let guard = 0; guard < 64; guard++) {
        flood();
        let missing = false;
        for (let k = 0; k < N; k++) if (!solid[k] && !reached[k]) { missing = true; break; }
        if (!missing) return;
        // Multi-source search from the reached set through interior walls.
        prev.fill(-1);
        const q = [];
        for (let k = 0; k < N; k++) if (reached[k]) { q.push(k); prev[k] = k; }
        let hit = -1;
        for (let i = 0; i < q.length && hit < 0; i++) {
          const k = q[i], x = k % CS, z = (k - x) / CS;
          for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = x + dx, nz = z + dz;
            if (nx < 1 || nz < 1 || nx >= CS || nz >= CS) continue;
            const nk = at(nx, nz);
            if (prev[nk] >= 0) continue;
            prev[nk] = k;
            if (!solid[nk]) { hit = nk; break; }
            q.push(nk);
          }
        }
        if (hit < 0) return;
        for (let k = prev[hit]; !reached[k]; k = prev[k]) solid[k] = 0;
      }
    }

    const seed = () => SEED;
    // A new seed regenerates every procedural chunk; the core stays as it is.
    // `quiet` skips the refocus: the caller will observe the new level and then refresh()
    // once, so the window is built from plans instead of built twice (shells, then plans).
    function setSeed(s, quiet) {
      SEED = s >>> 0;
      for (const [k, ch] of store) if (!ch.core) store.delete(k);
      for (const ch of store.values()) { if (!ch.baked) ch.light = null; }
      // Core chunks near the procedural border were lit by the old neighbours; relight them.
      for (const ch of store.values()) { ch.baked = false; ch.light = null; }
      resetBakes();
      resetWindow(quiet);
    }

    // A core lamp that has gone out (world.js: Room 0 on a return visit). Core chunks are
    // rebuilt and everything is relit, as after a new seed.
    function killLamp(wx, wz) {
      const i = wz * CORE_W + wx;
      if (CORE_DEAD.includes(i)) return;
      CORE_DEAD.push(i);
      for (const [k, ch] of store) if (ch.core) store.delete(k);
      if (windowState.wcx < 1e8) setSeed(SEED);
    }

    Object.assign(S, { CORE_W, CORE_H, hash, rng, edgeOpenings, makeChunk, depthOf, seed, setSeed,
      killLamp });
    return function link() { ({ generateQuantum, store, windowState, resetWindow, resetBakes } = S); };
  }
  (root.Level0Parts || (root.Level0Parts = {}))['01-chunks'] = install;
})(window);
