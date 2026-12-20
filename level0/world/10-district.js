/* Horizontal planning helpers. Rectangles are absolute, half-open q. Keep
   a short list of builder operations, not a second copy of every column: a
   shaft can replay the ordinary plan into any band without re-rolling it. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./01-base.js') : root.WorldBase,
    node ? require('./03-spans.js') : root.WorldSpans);
  root.WorldDistrict = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Base, S) {
  const rect = (x0, z0, x1, z1) => ({ x0, z0, x1, z1 });
  const width = r => r.x1 - r.x0, depth = r => r.z1 - r.z0;
  const area = r => width(r) * depth(r);
  const grow = (r, d) => rect(r.x0 - d, r.z0 - d, r.x1 + d, r.z1 + d);
  const overlap = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
  const contains = (a, b) => a.x0 <= b.x0 && a.x1 >= b.x1 && a.z0 <= b.z0 && a.z1 >= b.z1;
  const middle = r => ({ x: Math.floor((r.x0 + r.x1) / 2), z: Math.floor((r.z0 + r.z1) / 2) });
  const even = n => 2 * Math.floor(n / 2);

  // u along a face, v perpendicular to it. +v points in the given direction.
  function frame(x, z, side, sign = 1) {
    const dx = side.endsWith('x'), normal = side[0] === '+' ? 1 : -1;
    const at = (u, v) => dx ? { x: x + normal * v, z: z + sign * u } : { x: x + sign * u, z: z + normal * v };
    function box(u0, v0, u1, v1) {
      const a = at(u0, v0), b = at(u1, v1);
      return rect(Math.min(a.x, b.x), Math.min(a.z, b.z), Math.max(a.x, b.x), Math.max(a.z, b.z));
    }
    return { at, box };
  }
  const opposite = side => (side[0] === '+' ? '-' : '+') + side[1];
  const sides = ['-x', '+x', '-z', '+z'];

  // A continuous field shared by all regions, not a colour per cell.
  // Project onto a seeded direction and fold between successive sparse
  // and dense wings one to two districts apart. Small local variation
  // keeps two neighbours on the same contour from being exact copies.
  function density(seed, x, z, precincts) {
    const draw = Base.rng(seed, 'crowding.gradient', 0, 0);
    const major = draw(6, 10), minor = draw(2, 6) * (draw(0, 1) ? -1 : 1);
    const run = draw(740, 920) * major;
    const q = (draw(0, 1) ? major * x + minor * z : major * z + minor * x) + draw(0, 2 * run);
    const t = q - Math.floor(q / (2 * run)) * 2 * run;
    // Broaden the two extremes, not the transition between them. A wing
    // can stay almost empty on both sides of a district boundary.
    const slope = Math.abs(t - run);
    let value = Math.round(135 * slope / run) - 17;
    for (const r of precincts) {
      const dx = Math.max(r.x0 - x, x - r.x1, 0), dz = Math.max(r.z0 - z, z - r.z1, 0);
      const distance = Math.max(dx, dz) + Math.floor(Math.min(dx, dz) / 2);
      value = Math.max(value, 82 - Math.round(distance * 82 / 440));
    }
    value += Base.rng(seed, 'crowding.local', x, z)(-7, 7);
    return Math.max(0, Math.min(100, value));
  }

  const kinds = ['openField', 'lanes', 'splitLevel', 'spine', 'comb', 'pillarGrid'];
  function start(seed, region, cell, rerolls) {
    const { x, z, index, bounds, strips, gates } = cell;
    // Boundary contracts are reserved at region time. Re-rolling the
    // interior must not move their setbacks, bearings or port aprons.
    const fixed = layer => Base.rng(seed, layer, x, z);
    const stream = layer => Base.rng(seed, layer, x, z, rerolls);
    const draw = stream('district.form'), first = Base.rng(seed, 'district.kind', x, z)(0, 99);
    const home = region.home && overlap(bounds, region.home.bounds) ? region.home : null;
    // A major structure already occupies this district's largest clear
    // rectangle. Do not promise a second long hall in its approach skirt.
    const great = index === region.site.district;
    const initial = home || first < 54 ? 0 : first < 64 ? 1 : first < 73 ? 2 :
      great ? 1 : first < 83 ? 3 : first < 92 ? 4 : 5;
    const typology = kinds[(initial + rerolls) % (great || home ? 3 : kinds.length)];
    const crowding = density(seed, x, z, region.precincts);
    // The avenues were laid out as one building. Their ordinary wings
    // share a level; the sunken and raised wings cut across that datum.
    const datum = region.lanes.some(l => overlap(l.rect, bounds)) ? 0 : draw(-3, 3) * 50;
    const load = crowding < 50 ? (5 + crowding / 2) / 100 : (85 + 2.5 * (crowding - 50)) / 100;
    const calm = !home && typology === 'openField' && cell.band === 'ordinary' && draw(0, 3) === 0;
    const section = { band: cell.band, calm, target: calm ? 0 : draw(38, 48) + Math.floor(crowding / 9),
      spaces: [], oddities: [] };
    const graph = { nodes: [], links: [] };
    const info = { index, bounds, strips, tabs: cell.tabs, merged: cell.merged, typology, crowding, datum,
      storeys: { min: 0, max: 0 }, section, gates, graph, structures: [], joins: [], waysBack: [],
      openings: [], series: [], grammars: [], rerolls };
    const zones = [], ops = [], taken = [], mask = [], walls = [], upper = [], crossings = [];
    const setback = fixed('district.setback')(1, 3) * 2;
    const pads = strips.map(s => grow(s, -setback));
    pads.push(rect(Math.max(pads[0].x0, pads[1].x0), pads[0].z1,
      Math.min(pads[0].x1, pads[1].x1), pads[1].z0));
    const tileX = (region.wideTiles ? draw(11, 12) : draw(9, 10)) * 100, tileZ = draw(10, 13) * 100;
    const offsetX = draw(0, tileX - 1), offsetZ = draw(0, tileZ - 1);
    function zone(r, room, floor = 0, clear = 2600, gridQ = 0) {
      const id = zones.length;
      const grid = gridQ ? { tileX: gridQ * 250, tileZ: gridQ * 250, offsetX: 0, offsetZ: 0 } :
        { tileX, tileZ, offsetX, offsetZ };
      zones.push({ datum, ...grid, circuit: id, room: room ?? id + 1,
        volume: Math.round(area(r) * clear / 16000), floor });
      return id;
    }
    const common = zone(bounds);
    function air(r, floor = datum, ceiling = datum + 2600, id = common) {
      ops.push(b => b.carve(r, floor, ceiling, id));
    }
    function close(r) { ops.push(b => b.solid(r)); }
    function wall(r) { walls.push(r); mask.push([r, 0]); }
    function floor(r, id = common, y = datum) { air(r, y, y + 2600, id); mask.push([r, 1]); }
    const insets = cell.tabs.filter(t => t.inset).map(t => grow(t, setback));
    const [north, south, join] = pads;
    const insetStart = Math.min(...insets.map(a => a.z0));
    function inside(r) {
      if (r.z0 < north.z0 || r.z1 > south.z1 || (home && overlap(r, home.bounds))) return false;
      // The connecting strip is exactly the intersection of the two
      // horizontal ranges. A patch touching it must fit both pads.
      const both = join.z0 < r.z1 && join.z1 > r.z0;
      if ((both || north.z0 < r.z1 && north.z1 > r.z0) && (r.x0 < north.x0 || r.x1 > north.x1)) return false;
      if ((both || south.z0 < r.z1 && south.z1 > r.z0) && (r.x0 < south.x0 || r.x1 > south.x1)) return false;
      if (r.z1 > insetStart) for (const inset of insets) if (overlap(inset, r)) return false;
      return true;
    }
    // Late infill probes thousands of small patches. After the last
    // temporary reservation is removed the list is append-only, so each
    // footprint can be put into its 8 m bins once. Overlap stays exact.
    const pitch = 32, cols = Math.ceil(width(bounds) / pitch);
    let bins, indexed = 0;
    function indexReservations() { bins = []; }
    function bin(r, insert) {
      const x0 = Math.floor((r.x0 - bounds.x0) / pitch), z0 = Math.floor((r.z0 - bounds.z0) / pitch);
      const x1 = (r.x1 - bounds.x0) / pitch, z1 = (r.z1 - bounds.z0) / pitch;
      for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) {
        const k = z * cols + x;
        if (insert) (bins[k] ??= []).push(r);
        else if (bins[k]) for (const a of bins[k]) if (overlap(a, r)) return true;
      }
      return false;
    }
    function free(r) {
      if (bins) {
        while (indexed < taken.length) bin(taken[indexed++], true);
        return !bin(r, false);
      }
      for (let i = 0; i < taken.length; i++) if (overlap(taken[i], r)) return false;
      return true;
    }
    // Two rooms may borrow the same stretch of carpet for their long
    // views. A sight line is never permission to cut through a mass.
    const open = new Set(region.lanes.map(a => a.rect));
    const clear = r => inside(r) && !taken.some(a => overlap(a, r) && !open.has(a));
    function fits(r, space = 6) {
      const test = grow(r, space);
      return inside(test) && free(test);
    }
    function place(draw, w, d, space = 6, tries = 20) {
      const minX = bounds.x0 + setback + space, maxX = bounds.x1 - setback - space - w;
      const minZ = bounds.z0 + setback + space, maxZ = bounds.z1 - setback - space - d;
      if (minX > maxX || minZ > maxZ) return null;
      for (let i = 0; i < tries; i++) {
        const left = even(draw(minX, maxX)), top = even(draw(minZ, maxZ));
        const r = rect(left, top, left + w, top + d);
        if (fits(r, space)) return r;
      }
      return null;
    }
    // Give the long view an actual choice of direction. Leave a broad
    // crossing part-way along the sight strip before placing the field
    // of cores and posts. A branch cannot borrow space from a gallery.
    function branch(t, sight) {
      const c = middle(t.reveal), axis = t.side[1];
      c[axis] = t.reveal[axis + (t.side[0] === '-' ? '0' : '1')];
      const { box } = frame(c.x, c.z, t.side);
      const draw = fixed('junction.' + c.x + '.' + c.z);
      const radius = draw(9, 15) * 2, dim = draw(5, 10) * 2;
      const start = draw(39, 51) * 2;
      for (let v = start; v >= 46; v -= 6) {
        for (const u of [0, -radius + 4, radius - 4]) {
          const crossing = box(u - radius, v, u + radius, v + dim);
          if (!inside(crossing) || taken.some(a => a !== sight && overlap(a, crossing))) continue;
          taken.push(crossing); open.add(crossing);
          t.junction = box(-4, v, 4, v + dim);
          return;
        }
      }
    }
    function node(role, r, level = 0, more = {}) {
      const id = graph.nodes.length, centre = middle(r);
      graph.nodes.push({ id, role, rect: r, level, ...centre, ...more });
      return id;
    }
    function link(from, to, kind = 'open', pos = graph.nodes[to]) {
      graph.links.push({ from, to, kind, x: pos.x, z: pos.z });
    }
    function storey(level) {
      info.storeys.min = Math.min(info.storeys.min, level);
      info.storeys.max = Math.max(info.storeys.max, level);
    }
    // Slits are the last cuts. Inspect the complete solid first: only
    // uncarved columns can be pierced. Leave a 0.5 m jamb on either side
    // of a short wall or post; never cut a stair, gallery or the home block.
    function windows(b, volume) {
      const protectedRects = info.structures.map(s => s.rect);
      if (info.overlook) protectedRects.push(info.overlook.gallery);
      if (info.lesser) protectedRects.push(info.lesser.rect);
      if (info.form) protectedRects.push(info.form.rect);
      for (const { route } of crossings) protectedRects.push(route.core);
      if (home) protectedRects.push(home.bounds, ...home.waysOut.map(g => g.turn.core));
      for (const { rect: r, axis, sill, head } of region.vistas) {
        if (!overlap(bounds, r)) continue;
        const u = axis === 'x' ? 'z' : 'x';
        const lo = Math.max(bounds[u + '0'], r[u + '0']);
        const hi = Math.min(bounds[u + '1'], r[u + '1']);
        const begin = Math.max(bounds[axis + '0'], r[axis + '0']);
        const end = Math.min(bounds[axis + '1'], r[axis + '1']);
        const step = axis === 'x' ? width(bounds) : 1;
        for (let v = begin; v < end; v++) {
          const i = (v - bounds[axis + '0']) * (axis === 'x' ? 1 : width(bounds));
          let start;
          for (let q = lo; q <= hi; q++) {
            if (q < hi && !volume.columns[i + (q - bounds[u + '0']) * step]) start ??= q;
            else if (start != null) {
              if (q - start >= 8) {
                const slit = { [axis + '0']: v, [axis + '1']: v + 1, [u + '0']: start + 2, [u + '1']: q - 2 };
                if (!protectedRects.some(a => overlap(slit, a))) b.carve(slit, sill, head, common);
              }
              start = null;
            }
          }
        }
      }
    }
    function build(band) {
      const b = S.build(bounds);
      for (const z of zones) b.zone(z);
      for (const op of ops) op(b, band);
      for (const r of walls) b.solid(r);
      if (home) b.solid(home.bounds);
      if (region.vistas.some(v => overlap(v.rect, bounds))) windows(b, b.pack());
      for (const op of upper) op(b, band);
      return b.pack();
    }
    return { seed, cell, region, info, stream, fixed, load, home, pads, setback, taken, ops, mask, walls, upper, reveals: [], crossings,
      zone, common, air, close, wall, floor, free, indexReservations, open, clear, inside, fits, place, branch, node, link, storey, build };
  }

  // Conservative plan check: treat every structure and join as solid, so
  // even without using them the ordinary floor and all gates must connect.
  // A 2x2 sample square is a metre wide. Flood its possible placements, not
  // just its centre, to reject a plan connected only by a crack.
  function connected({ info: { bounds, gates }, mask, home }) {
    const w = width(bounds) / 2 + 3, d = depth(bounds) / 2 + 3;
    const grid = new Uint8Array(w * d);
    function paint(r, value) {
      const x = Math.max(1, 1 + Math.floor((r.x0 - bounds.x0) / 2));
      const end = Math.min(w - 2, 1 + Math.ceil((r.x1 - bounds.x0) / 2));
      const last = Math.min(d - 2, 1 + Math.ceil((r.z1 - bounds.z0) / 2));
      for (let z = Math.max(1, 1 + Math.floor((r.z0 - bounds.z0) / 2)); z < last; z++) {
        grid.fill(value, z * w + x, z * w + end);
      }
    }
    for (const [r, value] of mask) paint(r, value);
    if (home) paint(home.bounds, 0);
    let count = 0, first;
    for (let i = w; i < grid.length - w - 1; i++) {
      grid[i] &= grid[i + 1] & grid[i + w] & grid[i + w + 1];
      if (grid[i]) { first = i; count++; }
    }
    if (!count || !gates.length) return false;
    const queue = new Uint32Array(count);
    let end = 0;
    function visit(i) { if (grid[i]) { grid[i] = 0; queue[end++] = i; } }
    visit(first);
    for (let k = 0; k < end; k++) {
      const i = queue[k];
      visit(i - 1); visit(i + 1); visit(i - w); visit(i + w);
    }
    return end === count;
  }
  return { rect, width, depth, area, grow, overlap, contains, middle, even, frame, opposite, sides, kinds, start, connected };
});
