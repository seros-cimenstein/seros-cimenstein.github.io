/* Layer 7. Plan wings and long runs on the district, not the tile. The
   ceiling lattice and the final uncut span table decide which sockets fit.
   Positions here are absolute millimetres (rectangles in the plan are q). */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./01-base.js') : root.WorldBase,
    node ? require('./02-regions.js') : root.WorldRegions,
    node ? require('./03-spans.js') : root.WorldSpans,
    node ? require('./45-parts.js') : root.WorldFittings);
  root.WorldLights = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Base, Regions, S, Parts) {
  const W = Base.TILE * 250, H = Base.BAND * 250;
  const dead = 0, on = 1, dim = 2, tinted = 3;
  const contains = (r, x, z) => x >= r.x0 && z >= r.z0 && x < r.x1 && z < r.z1;
  const mod = (x, n) => x - n * Math.floor(x / n);
  const state = n => n < 7 ? dead : n < 21 ? dim : n < 31 ? tinted : on;
  function plan(p) {
    const { bounds, typology, structures } = p.info;
    const draw = p.stream('light.wings');
    const renovation = draw(4, 17), pitch = draw(3, 4);
    const weights = { target: 9, edge: 13, line: typology === 'lanes' ? 23 : 9,
      split: 16, renovation, blackout: draw(3, 9), working: 44 };
    function choice(exclude) {
      const kinds = Object.keys(weights).filter(k => k !== exclude);
      let n = draw(1, kinds.reduce((s, k) => s + weights[k], 0));
      return kinds.find(k => (n -= weights[k]) <= 0);
    }
    const wings = [], runs = [];
    const prefix = `${p.cell.x}:${p.cell.z}`;
    function wing(rect, kind, axis) {
      const row = draw(0, 6), cycle = Array.from({ length: 8 }, () => state(draw(0, 99)));
      return { rect, kind, axis, row, cycle, pitch, reverse: !!draw(0, 1), id: `${prefix}:${wings.length}:${runs.length}` };
    }
    for (let z = bounds.z0; z < bounds.z1;) {
      const end = Math.min(bounds.z1, z + draw(100, 196));
      for (let x = bounds.x0; x < bounds.x1;) {
        const right = Math.min(bounds.x1, x + draw(104, 208));
        const kind = choice(wings.length === 1 ? wings[0].kind : null);
        wings.push(wing({ x0: x, z0: z, x1: right, z1: end }, kind, draw(0, 1) ? 'x' : 'z'));
        x = right;
      }
      z = end;
    }
    for (const { rect } of p.region.lanes) {
      if (rect.x0 >= bounds.x1 || rect.x1 <= bounds.x0 || rect.z0 >= bounds.z1 || rect.z1 <= bounds.z0) continue;
      runs.push(wing(rect, 'line', rect.x1 - rect.x0 > rect.z1 - rect.z0 ? 'x' : 'z'));
    }
    for (const reveal of p.reveals) if (reveal.sights) {
      const r = wing(reveal.sights[1], draw(0, 3) ? 'line' : 'target', reveal.side[1]);
      r.reverse = reveal.side[0] === '-'; runs.push(r);
    }
    return { wings, runs, structures };
  }

  function circuit(lighting, t, i, x, y, z, u, v, w, h) {
    const a = t.zones, j = t.zone[i] * 13, room = a[j + 7], branch = a[j + 5];
    const qx = x / 250, qz = z / 250;
    for (const s of lighting.structures) {
      const { rect: r, params: p } = s;
      if (!p || !contains(r, qx, qz)) continue;
      const group = `${p.room}:${y}`;
      if (s.kind === 'shaft') {
        const level = Math.round((y - p.clear) / p.pitch);
        // The two gallery runs change phase with the ladder landings.
        if (mod(u + level, 4) || mod(v, 4)) return;
        return [group, level % 5 === 2 ? dim : on, 'shaft'];
      }
      if (s.kind === 'stairHall') {
        if (room !== p.room) {
          if (!mod(u, 3) && !mod(v, 3)) return [group + ':office', on, 'office'];
          return;
        }
        const across = [x - r.x0 * 250, z - r.z0 * 250, r.x1 * 250 - x, r.z1 * 250 - z][p.turn];
        const along = [z - r.z0 * 250, r.x1 * 250 - x, r.z1 * 250 - z, x - r.x0 * 250][p.turn];
        if (along < p.foot * 250) {
          const dx = across - (p.x + p.width / 2) * 250, dz = along - p.foot * 125;
          const [du, dv] = [[dx, dz], [-dz, dx], [-dx, -dz], [dz, -dx]][p.turn];
          if (du >= -w / 2 && du < w / 2 && dv >= -h / 2 && dv < h / 2) return [group + ':foot', on, 'foot', 2];
        } else if (along >= (p.foot + p.run) * 250 && !mod(u, 2) && !mod(v, 2)) return [group + ':crest', on, 'crest'];
        else if (along < (p.foot + p.run) * 250 && !mod(u, 4) && !mod(v, 4)) return [group + ':flight', dim, 'flight'];
        return;
      }
      if (s.kind === 'lowPlaza') {
        const far = branch === 2, below = room !== p.room;
        if (mod(u, far ? 2 : below ? 3 : 4) || mod(v, far ? 2 : below ? 3 : 4)) return;
        if (far) return [group + ':edge', on, 'edge'];
        // A return can open all the way up to the plaza's ceiling.
        // Its live circuit is separate even at the same height and row.
        if (below) return [group + ':return:' + u, on, 'plaza'];
        return [group + ':' + u, mod(u / 4, 5) === 1 ? dead : dim, 'plaza'];
      }
    }
    const wing = lighting.runs.find(b => contains(b.rect, qx, qz)) || lighting.wings.find(b => contains(b.rect, qx, qz));
    if (!wing) return;
    const { rect: r, row, pitch, kind, reverse, cycle } = wing, alongX = wing.axis === 'x';
    const along = alongX ? u : v, across = alongX ? v : u;
    const start = alongX ? r.x0 : r.z0, end = alongX ? r.x1 : r.z1;
    const left = alongX ? r.z0 : r.x0, right = alongX ? r.z1 : r.x1;
    const pos = alongX ? qx : qz, side = alongX ? qz : qx;
    const far = reverse ? pos - start : end - pos;
    const transverse = (alongX ? z : x) - (left + right) * 125, cell = alongX ? h : w;
    const centre = transverse >= -cell / 2 && transverse < cell / 2;
    const line = Math.floor((across + row) / pitch), regular = !mod(across + row, pitch) && !mod(along, 3);
    const group = `${wing.id}:${branch}`;
    if (kind === 'line') {
      if (centre && !mod(along, 3)) return [group, on, kind, 1.15];
      if (Math.abs(transverse) < 5000) return;
    }
    if (kind === 'renovation') {
      const strip = mod(across + row, 12);
      if (strip < 2 && !mod(along + strip, 3)) return [group + ':strip', on, kind, 1.18];
      if (strip === 7 && !mod(along + row, 17)) return [group + ':orphan', tinted, kind];
      if (regular && strip > 3) return [group + ':old', dead, kind];
      return;
    }
    if (!regular) return;
    if (kind === 'blackout') return [group, dead, kind];
    if (kind === 'target') return [group + ':' + (far < 24), far < 24 ? on : dead, kind];
    if (kind === 'edge') {
      const edge = side - left < 20 || right - side < 20 || far < 16;
      return [group + ':' + edge, edge ? on : dead, kind];
    }
    if (kind === 'split') return [group + ':' + line, mod(line, 3) === 0 ? dead : on, kind];
    return [group + ':' + line, cycle[mod(line, cycle.length)], kind];
  }

  // Sconces share the bake and source coordinates with the ceiling lights,
  // but are not ceiling sockets: never split a ceiling or address a troffer
  // texture row for one. Put the source inside the diffuser, on the air side.
  const sconces = new WeakMap();
  function wall(t) {
    if (sconces.has(t)) return sconces.get(t);
    const rows = [];
    for (const b of Parts.list(t)) if (b.kind === 'wallLamp') {
      const x = (b.x0+b.x1)/2, y = (b.y0+b.y1)/2, z = (b.z0+b.z1)/2;
      rows.push({ x, y, z, id: `${x},${y},${z}`, kind: 'wallLamp', state: on, intensity: .52, unsteady: 0 });
    }
    sconces.set(t,rows);
    return rows;
  }
  const fixtures = new WeakMap();
  function district(world, region, index, band) {
    const t = world.district(region, index, band);
    if (fixtures.has(t)) return fixtures.get(t);
    const lighting = world.lighting(region, index), result = [], a = t.zones;
    const grids = new Map(), phase = [], finish = {};
    const suspended = Parts.list(t).filter(b => b.kind === 'exit' || b.kind === 'door' || b.kind === 'frame');
    for (let j = 0; j < a.length; j += 13) {
      if (a[j + 5] === -1) continue;
      const grid = [a[j + 1], a[j + 2], a[j + 3], a[j + 4]], key = grid.join();
      if (!grids.has(key)) grids.set(key, grid);
      phase[j / 13] = grids.get(key);
    }
    // Reject straddling a post, a soffit step or a district edge. A change
    // of floor (even a whole staircase) need not interrupt a ceiling run.
    function fits(x0, z0, x1, z1, ceiling, grid) {
      for (let qz = z0; qz < z1; qz++) for (let qx = x0; qx < x1; qx++) {
        if (Regions.districtAt(region, qx, qz) !== index) return false;
        const k = t.columns[(qz - t.z0) * (t.x1 - t.x0) + qx - t.x0];
        let j = t.offsets[k];
        while (j < t.offsets[k + 1] && t.ceiling[j] !== ceiling) j++;
        if (j === t.offsets[k + 1] || phase[t.zone[j]] !== grid || S.finish(t,j,finish).ceiling === 1) return false;
      }
      return true;
    }
    const relays = new Map();
    for (const grid of grids.values()) {
      const [w, h, ox, oz] = grid;
      const u0 = Math.ceil((t.x0 * 250 - ox) / w), v0 = Math.ceil((t.z0 * 250 - oz) / h);
      for (let v = v0; oz + (v + 1) * h <= t.z1 * 250; v++) for (let u = u0; ox + (u + 1) * w <= t.x1 * 250; u++) {
        const x0 = ox + u * w, z0 = oz + v * h, x = x0 + w / 2, z = z0 + h / 2;
        const k = t.columns[(Math.floor(z / 250) - t.z0) * (t.x1 - t.x0) + Math.floor(x / 250) - t.x0];
        for (let i = t.offsets[k]; i < t.offsets[k + 1]; i++) {
          if (phase[t.zone[i]] !== grid) continue;
          const c = t.ceiling[i] * 6, y = t.planes[c + 2];
          if (t.planes[c + 3] || t.planes[c + 4] || y === 0x7fffffff || y - S.floor(t, i, x / 1000, z / 1000) * 1000 < 1100) continue;
          const pick = circuit(lighting, t, i, x, y, z, u, v, w, h);
          if (!pick || !fits(Math.floor(x0 / 250), Math.floor(z0 / 250), Math.ceil((x0 + w) / 250), Math.ceil((z0 + h) / 250), t.ceiling[i], grid)) continue;
          if (suspended.some(b => b.y1 === y && b.x0 < x0+w && b.x1 > x0 && b.z0 < z0+h && b.z1 > z0)) continue;
          const [group, state, kind, power = 1] = pick;
          const intensity = state === dead ? 0 : state === dim ? .45 : power;
          const relay = `${Math.floor(x / W)},${Math.floor(z / W)},${Math.ceil(y / H) - 1}`;
          if (intensity && !relays.has(relay)) relays.set(relay, group);
          result.push({ x, y, z, w, h, group, state, intensity, kind, relay, id: `${x},${y},${z}` });
        }
      }
    }
    // A service relay can feed branches in both districts at a boundary.
    // Both sides of a clipped lens use its centre's relay, never the tile
    // currently being drawn. Only a single flicker channel is needed.
    for (const l of result) l.unsteady = +(l.intensity > 0 && relays.get(l.relay) === l.group);
    fixtures.set(t, result);
    return result;
  }

  // Clip the same district masks the span cutter uses. The baker needs the
  // uncut stacks in a halo, including lamps just across a height-band cut.
  function visit(world, x0, z0, x1, z1, band, fn) {
    for (let rz = Regions.regionIndex(z0); rz <= Regions.regionIndex(z1 - 1); rz++) {
      for (let rx = Regions.regionIndex(x0); rx <= Regions.regionIndex(x1 - 1); rx++) {
        const r = world.region(rx, rz), seen = new Set();
        for (const e of r.edges) {
          if (e.x0 >= x1 || e.z0 >= z1 || e.x1 <= x0 || e.z1 <= z0) continue;
          const t = world.district(r, e.index, band);
          // A tiny district cache can evict and reconstruct a volume
          // between two disjoint runs. Count its lamps once by plan ID.
          fn(t, e, seen.has(e.index) ? [] : district(world, r, e.index, band).concat(wall(t)));
          seen.add(e.index);
        }
      }
    }
  }

  function tile(world, t) {
    const rows = [];
    if (!world.lighting || !t.zones.length) return rows;
    const region = world.region(t.rx, t.rz);
    for (const d of t.districts) for (const l of district(world, region, d, t.band)) {
      if (l.y <= t.band * H || l.y > (t.band + 1) * H || l.x + l.w / 2 <= t.x0 * 250 ||
          l.z + l.h / 2 <= t.z0 * 250 || l.x - l.w / 2 >= t.x1 * 250 || l.z - l.h / 2 >= t.z1 * 250) continue;
      rows.push(l);
    }
    return rows;
  }

  // Stable storey addresses, even in a neighbour missing the lower span.
  // Slopes take the level of the plane anchor. Treads may cross a level;
  // the baker diffuses on the connected spans before packing the layers.
  function level(t, i) {
    const y = t.planes[t.floor[i] * 6 + 2];
    return y === -0x7fffffff ? 0 : Math.round(y / 3000) || 0;
  }
  function levels(t) {
    const keys = new Set();
    for (let i = 0; i < t.floor.length; i++) keys.add(level(t, i));
    return [...keys].sort((a, b) => a - b);
  }
  return { plan, district, visit, tile, levels, level, wall };
});
