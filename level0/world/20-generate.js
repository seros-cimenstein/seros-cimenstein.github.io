/* WorldGen.create(seed, World options) -> a span-query world.
   describe(world, rx, rz) -> intent, not collision data. Rectangles, points,
   widths: absolute quarter metres. Elevations, clearances and datum: mm.
   Node levels and storey min/max: signed storeys. Catalogue params stay local. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./02-regions.js') : root.WorldRegions,
    node ? require('./04-world.js') : root.World,
    node ? require('./10-district.js') : root.WorldDistrict,
    node ? require('./11-levels.js') : root.WorldLevels,
    node ? require('./12-layout.js') : root.WorldLayout,
    node ? require('./13-section.js') : root.WorldSection,
    node ? require('./14-routes.js') : root.WorldRoutes,
    node ? require('./16-passages.js') : root.WorldPassages,
    node ? require('./70-seam.js') : root.Level0Seam,
    node ? require('./17-lights.js') : root.WorldLights,
    node ? require('./30-structures.js') : root.WorldStructures,
    node ? require('./45-parts.js') : root.WorldFittings);
  root.WorldGen = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Regions, World, D, Levels, Layout, Section, Routes, Passages, Seam, Lights, Structures, Parts) {
  const plans = new WeakMap();

  // Bind the route graph to actual reservations. Each approach is a short
  // chain into the shared floor, not four walls around every graph node.
  function sequence(p) {
    const { node, link, info, reveals } = p;
    const draw = p.stream('district.sequence');
    const find = () => p.place(draw, draw(8, 24), draw(8, 24), 0, 60) || p.place(draw, 6, 6, 0, 200);
    const centre = reveals.find(t => t.junction)?.junction || find();
    if (!centre) return false;
    const junction = node('junction', centre), forks = new Map([[centre, junction]]);
    const returnStair = !info.overlook && info.openings.find(j => j.kind === 'stair' && j.approach && j.landing &&
      j.landing.y - j.approach.y >= 2500 && (j.landing.y === info.datum || j.approach.y === info.datum));
    const extra = info.structures.length * 2 + (info.overlook || returnStair ? 2 : 0) + info.waysBack.length + (info.loft ? 1 : 0);
    for (const t of reveals) {
      const landing = t.junction || centre;
      if (info.graph.nodes.length + (forks.has(landing) ? 3 : 4) + extra > 19) break;
      const a = node('approach', t.approach), b = node('squeeze', t.squeeze);
      const c = node('reveal', t.reveal, 0, { ...t.turn, hint: t.hint, side: t.side });
      if (!forks.has(landing)) {
        const fork = node('junction', landing);
        forks.set(landing, fork);
        link(fork, junction); link(junction, fork);
      }
      link(a, b, 'turn'); link(b, c, 'turn'); link(c, forks.get(landing));
    }
    const far = node('farRoom', reveals.length ? reveals[0].far : centre);
    link(junction, far);
    if (reveals.length) link(far, 1);
    if (returnStair) {
      const { approach, landing } = returnStair, below = approach.y < info.datum;
      const patch = a => D.rect(a.x - 2, a.z - 2, a.x + 2, a.z + 2);
      const low = node('approach', patch(approach), below ? -1 : 0);
      const high = node('returnAbove', patch(landing), below ? 0 : 1, { looksInto: low });
      link(junction, below ? high : low);
      link(low, high, 'stair', approach); link(high, low, 'stair', landing);
    }
    if (info.overlook) {
      const { rect, below, above } = info.overlook;
      const low = node('approach', rect, below / 3500);
      const high = node('returnAbove', info.overlook.rim, above / 3500, { looksInto: low });
      if (info.loft) {
        const loft = node('returnAbove', info.loft.rect, above / 3500 + 1, { looksInto: high });
        link(high, loft, 'stair', info.loft.ports[0]); link(loft, high, 'stair', info.loft.ports[1]);
      }
      link(junction, below ? high : low);
      link(low, high, info.joins[0].kind, info.joins[0].ports[0]);
      if (info.waysBack.length) {
        const j = info.joins[1];
        const drop = node(j.kind, j.rect, above / 3500);
        link(high, drop); link(drop, low, j.kind, j.ports[0]);
      } else if (info.joins[1] && info.joins[1] !== info.loft) {
        link(high, low, info.joins[1].kind, info.joins[1].ports[1]);
      } else link(high, low, info.joins[0].kind, info.joins[0].ports[1]);
    }
    for (const s of info.structures) if (!s.missing) {
      const port = s.ports.find(a => a.role === 'approach');
      const a = node('approach', s.rect, 0, { x: port.x, z: port.z });
      link(junction, a);
      const b = node('returnAbove', s.rect, s.kind === 'lowPlaza' ? 0 : 1, { looksInto: a });
      link(a, b, s.kind, port); link(b, junction);
    }
    for (const role of ['approach', 'squeeze', 'junction', 'farRoom']) {
      if (info.graph.nodes.length >= 6) break;
      const r = find();
      if (!r) return false;
      const id = node(role, r); link(id - 1, id); link(id, junction);
    }
    return true;
  }

  function plan(seed, r, index) {
    let cache = plans.get(r);
    if (!cache) plans.set(r, cache = []);
    if (cache[index]) return cache[index];
    for (let rerolls = 0; rerolls < 12; rerolls++) {
      const p = D.start(seed, r, r.districts[index], rerolls);
      Layout.foundation(p, Section);
      Routes.carve(p);
      Levels.structure(p);
      if (Routes.exits(p) === false) continue;
      Passages.streets(p);
      Layout.bearing(p);
      Passages.gates(p);
      Passages.outlets(p);
      Routes.edges(p);
      // A view can go through the later mass (window slots), but never
      // through an occupied gallery. Its apron stays open in either case.
      const first = p.taken.length;
      for (const v of r.vistas) if (D.overlap(v.clear, p.info.bounds)) p.taken.push(v.clear);
      const count = p.taken.length - first;
      if (!Layout.form(p)) continue;
      Levels.gallery(p);
      Structures.lesser(p);
      p.taken.splice(first, count);
      Layout.divide(p);
      Passages.leads(p);
      Passages.describe(p);
      Levels.returns(p);
      if (!Section.apply(p)) continue;
      Layout.fill(p);
      Passages.approaches(p);
      if (!D.connected(p) || !sequence(p)) continue;
      Levels.passages(p);
      if (p.home) p.upper.push(b => Seam.carve(b, p.home));
      p.info.lighting = Lights.plan(p);
      return cache[index] = { info: p.info, build: p.build };
    }
    throw new Error(`no connected district for seed ${seed}, region ${r.rx},${r.rz}, cell ${index}`);
  }

  // Bind the exit count to the available sides/heights before any district
  // plans its approach. No second way out should target the very same port.
  function planRegion(seed, rx, rz) {
    const r = Regions.region(seed, rx, rz);
    Regions.lean(seed, r, Structures.LESSER);
    const { plan, r: great } = Levels.reserve(seed, r.site, r.districts[r.site.district]);
    if (r.home) r.home = Seam.collar(seed, r, plan);
    const ports = plan ? plan.ports.filter(a => !a.y && a.role === 'approach')
      .map(a => ({ ...a, x: great.x0 + a.x, z: great.z0 + a.z })) : [];
    Routes.plan(seed, r, great, ports);
    Levels.vistas(seed, r, Regions);
    Passages.pairs(seed, r, p => {
      Routes.carve(p);
      Levels.structure(p);
      Routes.exits(p);
      Passages.streets(p);
      Layout.bearing(p);
    });
    return r;
  }

  // Order the routes by walk through gates, not straight distance through
  // the reserved block. This is graph cost, not a measurement of body travel.
  function homeRoutes(r, districts) {
    const { waysOut } = r.home;
    const ports = districts[r.site.district].structures[0].ports.filter(a => a.role !== 'view');
    if (!ports.length) return r.home;
    function cost(a, b) {
      const dx = Math.abs(a.x - b.x), dz = Math.abs(a.z - b.z);
      return Math.max(dx, dz) + Math.floor(Math.min(dx, dz) / 2);
    }
    function routes(way) {
      const best = new Map(), pending = [{ point: way, cost: 0, gates: [] }];
      const paths = ports.map(destination => ({ destination, cost: Infinity }));
      while (pending.length) {
        pending.sort((a, b) => b.cost - a.cost);
        const step = pending.pop(), { point } = step;
        if (best.has(point)) continue;
        best.set(point, step.cost);
        if (point.district === r.site.district) {
          for (const path of paths) {
            const total = step.cost + cost(point, path.destination);
            if (total < path.cost) { path.cost = total; path.gates = step.gates; }
          }
          continue;
        }
        for (const g of districts[point.district].gates) {
          if (g.rx || g.rz || best.has(g)) continue;
          pending.push({ point: g, gates: [...step.gates, g], cost: step.cost + cost(point, g) + 36 });
        }
      }
      return paths;
    }
    const options = waysOut.map(routes);
    let solution, score = Infinity;
    function assign(chosen, total) {
      if (total >= score) return;
      if (chosen.length === waysOut.length) { solution = chosen; score = total; return; }
      for (const item of options[chosen.length]) {
        if (chosen.some(s => s.destination === item.destination)) continue;
        const delta = Math.abs(item.cost - 800);
        assign([...chosen, item], total + delta * delta);
      }
    }
    assign([], 0);
    if (!solution) throw new Error('home structure unreachable on gate graph');
    return { ...r.home, waysOut: waysOut.map((way, i) => ({ ...way, ...solution[i] })) };
  }

  function create(seed, options = {}) {
    // Only a shaft replays its layout by band. Reuse each other uncut
    // volume (and its grid of fitted lamps) across the height-band seam.
    const world = World.create(seed, { ...options, planRegion,
      districtBand: (r, index, band) => r.shafts.some(s => s.district === index) ? band : 0,
      planDistrict(seed, r, index, band) {
        const p = plan(seed, r, index);
        return Parts.fit(seed, r, p.info, p.build(band));
      } });
    world.lighting = (r, index) => plan(seed, r, index).info.lighting;
    return world;
  }

  function describe(world, rx = 0, rz = 0) {
    const r = world.region(rx, rz);
    const districts = r.districts.map(c => plan(world.seed, r, c.index).info);
    const { bounds, axes, site, shafts } = r;
    const home = r.home && homeRoutes(r, districts);
    return structuredClone({ rx, rz, bounds, site, axes, shafts, home, lean: r.lean, vistas: r.vistas, districts });
  }
  return { create, describe };
});
