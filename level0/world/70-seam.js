/* The depth-three ring. Plan rectangles are half-open, in absolute quarter
   metres. Only side() and the classic cells are in metres. No active seed:
   routing a second world cannot move a switch in the first one. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('../../shared/arch.js') : root.Arch,
    node ? require('./01-base.js') : root.WorldBase,
    node ? require('./02-regions.js') : root.WorldRegions,
    node ? require('./10-district.js') : root.WorldDistrict,
    node ? require('./11-levels.js') : root.WorldLevels);
  root.Level0Seam = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Arch, { snap, metres, rng }, Regions, D, Levels) {
  const { CS, depthAt, storeyOf, storeyFromY } = Arch.level0;
  const { rect, grow, frame } = D;
  const height = 2600;

  // The first two reserved mouths in WorldRegions are 28..44 m either
  // side of centre. The optional pair are 13..21 m either side of the
  // district seam (x=5..20, z=1..16.5). Bring the first pair in from the
  // ends, the second from that central gap. The four cut planes on each
  // face can then stay put for every seed. Except for a passage they run
  // entirely through solid. Transverse coordinates here are metres.
  // Cross halfway between classic cell joints. A sliding body then meets
  // one flat face in both solvers, not the corner of the next 1 m cell.
  const cuts = { x: [-23.5, 10.5, 14.5, 71.5], z: [-31.5, 6.5, 11.5, 63.5] };
  function side(x, y = 0, z) {
    if (storeyFromY(y) !== 0) return 'new';
    const cx = Math.floor(x / CS), cz = Math.floor(z / CS);
    const depth = depthAt(cx, cz);
    if (depth !== 3) return depth < 3 ? 'old' : 'new';
    // Distance out from the classic guard. At a corner take the outer
    // face: this also keeps the entire inner walk on the classic side.
    const dx = depthAt(cx, 0) === 3 ? (cx < 0 ? (cx + 1) * CS - x : x - cx * CS) : 0;
    const dz = depthAt(0, cz) === 3 ? (cz < 0 ? (cz + 1) * CS - z : z - cz * CS) : 0;
    if (Math.max(dx, dz) < 9) return 'old';
    if (Math.max(dx, dz) >= 13) return 'new';
    const u = dx > dz ? z : x, line = dx > dz ? cuts.z : cuts.x;
    return u < line[0] || u >= line[3] || (u >= line[1] && u < line[2]) ? 'old' : 'new';
  }

  function passage(g, i, seed) {
    const axis = g.side[1] === 'x' ? 'z' : 'x', line = cuts[axis];
    const u = metres(g[axis]), low = u < line[1], outer = i < 2;
    const plane = line[outer ? (low ? 0 : 3) : (low ? 1 : 2)];
    const hand = u > plane ? 1 : -1;
    const draw = rng(seed, 'home.bends', g.x, g.z);
    // A 2 m opening on whole classic cells, never more than 0.5 m off
    // the centre of the (sometimes wider) external approach.
    const exit = Math.round(u);
    const entry = outer ? Math.trunc(plane) - hand * draw(3, axis === 'x' ? 6 : 4) :
      low ? Math.floor(line[2]) - 1 : Math.ceil(line[1]) + 1;
    const { box, at } = frame(g.x, g.z, g.side);
    const a = snap(entry - u), b = snap(exit - u);
    // v=0 at the mouth, negative on the way back into the collar. The
    // three boxes abut without overlap. A wall, not a dimmer, hides each
    // lit end from the switch. Route points run from corridor to approach.
    const middle = box(Math.min(a, b) - 4, -24, Math.max(a, b) + 4, -16);
    return { ...g, entry: box(a - 4, -48, a + 4, -24), middle, exit: box(b - 4, -16, b + 4, 0),
      switch: { ...at(snap(plane - u), -20), axis, hand },
      path: [at(a, -54), at(a, -20), at(b, -20), at(0, 4)] };
  }

  function collar(seed, region = Regions.region(seed, 0, 0),
    plan = Levels.reserve(seed, region.site, region.districts[region.site.district]).plan) {
    const { bounds, waysOut } = region.home;
    const count = plan ? plan.ports.filter(a => a.role !== 'view').length : waysOut.length;
    const guard = grow(bounds, -snap(CS)), inner = grow(guard, 4), rim = grow(guard, 16);
    // A continuous 3 m walk. The remaining metre against the classic
    // guard belongs to its actual doors, punched by edgeFor below. The
    // span world has no classic rooms, so it ends at that inner wall.
    const corridor = [rect(rim.x0, rim.z0, rim.x1, inner.z0), rect(rim.x0, inner.z1, rim.x1, rim.z1),
      rect(rim.x0, inner.z0, inner.x0, inner.z1), rect(inner.x1, inner.z0, rim.x1, inner.z1)];
    return { bounds, guard, corridor, waysOut: waysOut.slice(0, count).map((g, i) => passage(g, i, seed)) };
  }

  // The district has already filled its reserved home block with solid.
  // Carve last, across district boundaries. The cutter owns the clipping.
  function carve(b, home) {
    const hall = b.zone({ volume: 120, room: -1 });
    for (const r of home.corridor) b.carve(r, 0, height, hall);
    for (const way of home.waysOut) {
      const dark = b.zone({ volume: 80, room: -2, circuit: -1 });
      for (const r of [way.entry, way.middle, way.exit]) b.carve(r, 0, height, dark);
    }
  }

  function planSource(seed, edgeFor, open = true) {
    const home = collar(seed);
    // Leave one fixture pitch unlit at each threshold. A lamp in the
    // corridor directly over a mouth can otherwise throw a visible patch
    // onto the far wall around the first bend.
    const thresholds = open ? home.waysOut.map(g => grow(g.entry, 12)) : [];
    return function (cx, cz) {
      const solid = new Uint8Array(CS * CS).fill(1), lamp = new Uint8Array(CS * CS);
      const plan = { solid, lamp, ceil: new Float64Array(CS * CS).fill(height / 1000), mode: 'collar' };
      if (storeyOf(cx) || depthAt(cx, cz) !== 3) return plan;
      const x0 = cx * CS, z0 = cz * CS;
      function cut(r) {
        const left = Math.max(0, metres(r.x0) - x0), right = Math.min(CS, metres(r.x1) - x0);
        if (left >= right) return;
        for (let z = Math.max(0, metres(r.z0) - z0); z < Math.min(CS, metres(r.z1) - z0); z++) {
          solid.fill(0, z * CS + left, z * CS + right);
        }
      }
      for (const r of home.corridor) cut(r);
      // Only a cardinal neighbour can own a protected edge. Never hash
      // the east and south borders: connect() can have opened extra cells.
      for (const [dx, dz, face] of [[-1, 0, 'E'], [1, 0, 'W'], [0, -1, 'S'], [0, 1, 'N']]) {
        if (depthAt(cx + dx, cz + dz) !== 2) continue;
        const doors = edgeFor(cx + dx, cz + dz, face);
        for (let k = 0; k < CS; k++) {
          const x = dx ? (dx < 0 ? 0 : CS - 1) : k, z = dz ? (dz < 0 ? 0 : CS - 1) : k;
          solid[z * CS + x] = doors[k] ? 0 : 1;
        }
      }
      // Same 4 m emitter and diffuser rule as generateQuantum, *before*
      // opening the Zs so neither a lamp nor a diffuser can enter them.
      for (let z = 1; z < CS; z += 4) for (let x = 1; x < CS; x += 4) {
        const i = z * CS + x;
        if (solid[i] || Arch.hash(x0 + x, z0 + z, 0x1a3, seed) % 23 === 0) continue;
        const qx = snap(x0 + x + .5), qz = snap(z0 + z + .5);
        if (thresholds.some(r => qx >= r.x0 && qx < r.x1 && qz >= r.z0 && qz < r.z1)) continue;
        lamp[i] = 1;
        if (x + 1 < CS && !solid[i + 1]) lamp[i + 1] = 4;
      }
      if (open) for (const way of home.waysOut) {
        cut(way.entry); cut(way.middle); cut(way.exit);
      }
      return plan;
    };
  }
  return { collar, waysOut: seed => collar(seed).waysOut, side, carve, planSource };
});
