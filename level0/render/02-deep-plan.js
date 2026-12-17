'use strict';

// Adapts quantum plans and diagnostic shells to chunks using classical seams and the store.
(function (root) {
  function install(S) {
    const { CEIL, CS, SEG_SLOTS, SEG_STRIDE, hash, seed, edgeOpenings, depthOf } = S;
    let chunk;

    /* ---------- Depth >= 3: the quantum plan is the only plan source ---------- */
    // render.js keeps the data contract (cells, heights, lamps, light). At depth >= 3 the
    // solids, doors and rooms come from quantum.js; the old deep grammar is not run there.
    // `planSource` is wired by world.js and by the dev tools. Without it a diagnostic shell is
    // generated from the seam contract: an empty lit volume, never a second deep grammar.
    let planSource = null;
    function setPlanSource(fn) { planSource = fn || null; }
    const getPlanSource = () => planSource;

    // Openness of chunk (cx,cz)'s own border on `side` (1 = open). Depth <= 2 is the real
    // generated classical border; depth >= 3 is the pure hash. The quantum model asks for the
    // facing side of a neighbour, so a depth-3 chunk copies the protected guard band exactly
    // and a doorway can never open into a wall.
    function edgeFor(cx, cz, side) {
      const out = new Uint8Array(CS);
      if (depthOf(cx, cz) <= 2) {
        const ch = chunk(cx, cz);
        for (let k = 0; k < CS; k++) {
          out[k] = (side === 'W' ? ch.solid[k * CS] : side === 'E' ? ch.solid[k * CS + CS - 1]
            : side === 'N' ? ch.solid[k] : ch.solid[(CS - 1) * CS + k]) ? 0 : 1;
        }
        return out;
      }
      if (side === 'W') return edgeOpenings(cx, cz, 'W');
      if (side === 'E') return edgeOpenings(cx + 1, cz, 'W');
      if (side === 'N') return edgeOpenings(cx, cz, 'N');
      return edgeOpenings(cx, cz + 1, 'N');
    }

    // A 4 m emitter grid, minus a seeded few dead ones, with a non-emitting diffuser
    // one cell along +x. No lamp is ever placed on a solid cell or under a lowered ceiling.
    function quantumLamps(ch) {
      const s = seed();
      const { lamp, solid, ce, segN } = ch;
      for (let z = 0; z < CS; z++) {
        for (let x = 0; x < CS; x++) {
          const i = z * CS + x;
          // 4 m emitter pitch: the bake pays for every lamp within 8 m of every sample, and
          // the 3 m grid lit the same open volume with ~60 % more emitters. A cell carrying a
          // thin wall is never an emitter (the lamp would hang on the wall).
          if (solid[i] || segN[i] || ce[i] < CEIL || x % 4 !== 1 || z % 4 !== 1) continue;
          if (hash(ch.cx * CS + x, ch.cz * CS + z, 0x1a3, s) % 23 === 0) continue;
          lamp[i] = 1;
          const j = i + 1;
          if (x < CS - 1 && !solid[j] && !segN[j] && !lamp[j] && ce[j] >= CEIL) lamp[j] = 4;
        }
      }
    }

    // A room you can stand in is never unlit: if no emitter is within 4 m of its antinode, the
    // nearest open cell becomes one.
    function ensureRoomLight(ch, rooms) {
      const { lamp, solid, ce, segN, dark } = ch;
      for (const room of rooms) {
        if (room.cells < 6) continue;
        if (room.ids) {
          let darkCells = 0;
          for (const id of room.ids) darkCells += dark[id] === 1;
          if (darkCells * 2 > room.ids.length) continue;
        }
        // A second-contour inner room is enclosed by the new loop; a lamp merely within 5 m
        // can sit behind that wall, so this room needs an emitter inside its own cells.
        if (room.second && room.ids) {
          let lit = false, best = -1, bestD = 1e9;
          for (const id of room.ids) {
            if (dark[id]) continue;
            if (lamp[id] === 1) { lit = true; break; }
            if (solid[id] || segN[id] || lamp[id] || ce[id] < CEIL) continue;
            const x = id % CS, z = (id / CS) | 0;
            const d = (x + 0.5 - room.x) ** 2 + (z + 0.5 - room.z) ** 2;
            if (d < bestD) { bestD = d; best = id; }
          }
          if (!lit && best >= 0) {
            lamp[best] = 1;
            const bx = best % CS, j = best + 1;
            if (bx < CS - 1 && !dark[j] && !solid[j] && !segN[j] && !lamp[j] && ce[j] >= CEIL) lamp[j] = 4;
          }
          continue;
        }
        const rx = Math.round(room.x), rz = Math.round(room.z);
        // A room of 6+ cells is lit if an emitter is within 5 m of its antinode.
        let lit = false;
        for (let dz = -5; dz <= 5 && !lit; dz++) {
          for (let dx = -5; dx <= 5 && !lit; dx++) {
            const x = rx + dx, z = rz + dz;
            if (x < 0 || z < 0 || x >= CS || z >= CS) continue;
            if (dx * dx + dz * dz > 25) continue;
            if (!dark[z * CS + x] && lamp[z * CS + x] === 1) lit = true;
          }
        }
        if (lit) continue;
        let best = -1, bestD = 1e9;
        for (let z = 0; z < CS; z++) {
          for (let x = 0; x < CS; x++) {
            const i = z * CS + x;
            if (dark[i] || solid[i] || segN[i] || lamp[i] || ce[i] < CEIL) continue;
            const d = (x + 0.5 - room.x) ** 2 + (z + 0.5 - room.z) ** 2;
            if (d < bestD) { bestD = d; best = i; }
          }
        }
        if (best < 0) continue;
        lamp[best] = 1;
        const bx = best % CS, j = best + 1;
        if (bx < CS - 1 && !dark[j] && !solid[j] && !segN[j] && !lamp[j] && ce[j] >= CEIL) lamp[j] = 4;
      }
    }

    function generateQuantum(ch, prepared) {
      const { cx, cz, solid, lamp, ce, fl, flGx, flGz, tint, open, segN, seg, segLean, ceGx, ceGz } = ch;
      ch.kind = 'quantum';
      solid.fill(1); lamp.fill(0); tint.fill(0);
      fl.fill(0); ce.fill(CEIL); open.fill(0); ch.hasOpen = false; segN.fill(0);
      segLean.fill(-1);
      ch.mood = 1; ch.vari.fill(0); ch.conn = null; ch.props = null; ch.propCells = null;
      const plan = prepared || (planSource ? planSource(cx, cz) : null);
      if (plan) {
        solid.set(plan.solid);
        // Heights are cell-local plane origins and gradients, copied verbatim from the plan.
        ce.set(plan.ceil);
        if (plan.ceilGx) { ceGx.set(plan.ceilGx); ceGz.set(plan.ceilGz); }
        if (plan.fl) {
          fl.set(plan.fl);
          if (plan.flGx) { flGx.set(plan.flGx); flGz.set(plan.flGz); }
        }
        if (plan.open) {
          open.set(plan.open);
          for (let i = 0; i < CS * CS; i++) if (open[i]) { ch.hasOpen = true; break; }
        }
        if (plan.tint) tint.set(plan.tint);
        // Texture variants (a stair's treads, a sunken room's steps) and the connector cells the
        // light bake keeps apart from the storey around them.
        if (plan.vari) ch.vari.set(plan.vari);
        if (plan.conn && plan.conn.some((v) => v)) ch.conn = plan.conn;
        // Fittings (a ladder, handrails): sheared boxes in chunk metres, listed in every cell
        // they overlap so the tracers meet them cell by cell.
        if (plan.props && plan.props.length) {
          ch.props = plan.props;
          ch.propCells = new Array(CS * CS).fill(null);
          for (const b of plan.props) {
            for (let z = Math.max(0, Math.floor(b.z0)); z <= Math.min(CS - 1, Math.floor(b.z1)); z++) {
              for (let x = Math.max(0, Math.floor(b.x0)); x <= Math.min(CS - 1, Math.floor(b.x1)); x++) {
                (ch.propCells[z * CS + x] ||= []).push(b);
              }
            }
          }
        }
        ch.mood = typeof plan.mood === 'number' ? plan.mood : 1;
        const segs = plan.segs || [];
        if (segs.some((s) => s.y0 !== undefined && s.y0 !== -1)) {
          ch.boundedN = new Uint8Array(CS * CS);
        }
        for (const sg of segs) {
          const bounded = sg.y0 !== undefined && sg.y0 !== -1;
          for (const c of sg.cells) {
            const n = segN[c];
            if (n >= SEG_SLOTS) continue;
            const o = c * SEG_STRIDE + n * 4;
            const ox = c % CS, oz = (c / CS) | 0;
            seg[o] = sg.ax - ox; seg[o + 1] = sg.az - oz;
            seg[o + 2] = sg.bx - ox; seg[o + 3] = sg.bz - oz;
            if (bounded) {
              segLean[o] = sg.y0; segLean[o + 1] = sg.y1;
              segLean[o + 2] = sg.kx || 0; segLean[o + 3] = sg.kz || 0;
              ch.boundedN[c]++;
            }
            segN[c] = n + 1;
          }
        }
        if (plan.lamp) lamp.set(plan.lamp);
        else {
          quantumLamps(ch);
          ensureRoomLight(ch, (plan.rooms || []).concat(plan.secondRooms || []));
        }
        const planBiome = plan.biome;
        ch.quantum = { k: plan.k, mode: plan.mode, rooms: (plan.rooms || []).length, hash: plan.hash, segs: segs.length,
          generatorRevision: plan.generatorRevision,
          historyStage: plan.historyStage || 0, historyRevision: plan.historyRevision || 0,
          biome: planBiome?.family || null, carpet: planBiome?.carpet || null,
          patches: planBiome?.patches || null, thresholds: planBiome?.thresholds || null,
          wallT: plan.wallT || 0, seam: plan.seam || null, skeleton: plan.skeleton || null,
          recallTier: plan.recallTier || null, recallLoss: plan.recallLoss || 0 };
        return;
      }
      // Diagnostic shell: the seam border and one open volume. Never displayed as the plan.
      const W = edgeFor(cx - 1, cz, 'E'), E = edgeFor(cx + 1, cz, 'W');
      const N = edgeFor(cx, cz - 1, 'S'), S = edgeFor(cx, cz + 1, 'N');
      solid.fill(1);
      for (let k = 0; k < CS; k++) {
        solid[k * CS] = W[k] ? 0 : 1;
        solid[k * CS + CS - 1] = E[k] ? 0 : 1;
        solid[k] = N[k] ? 0 : 1;
        solid[(CS - 1) * CS + k] = S[k] ? 0 : 1;
      }
      for (let z = 1; z < CS - 1; z++) for (let x = 1; x < CS - 1; x++) solid[z * CS + x] = 0;
      for (let k = 1; k < CS - 1; k++) {
        if (!solid[k * CS]) solid[k * CS + 1] = 0;
        if (!solid[k * CS + CS - 1]) solid[k * CS + CS - 2] = 0;
        if (!solid[k]) solid[CS + k] = 0;
        if (!solid[(CS - 1) * CS + k]) solid[(CS - 2) * CS + k] = 0;
      }
      quantumLamps(ch);
      ch.quantum = null;
    }

    Object.assign(S, { setPlanSource, getPlanSource, edgeFor, generateQuantum });
    return function link() { ({ chunk } = S); };
  }
  (root.Level0Parts || (root.Level0Parts = {}))['02-deep-plan'] = install;
})(window);
