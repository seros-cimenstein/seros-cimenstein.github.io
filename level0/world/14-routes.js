/* Region-scale circulation. One or two avenues skirt the great structure.
   Every home way starts in a small turning chamber then feeds a main line
   or one of its side streets. Reserve these before district infill. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./01-base.js') : root.WorldBase,
    node ? require('./02-regions.js') : root.WorldRegions,
    node ? require('./10-district.js') : root.WorldDistrict);
  root.WorldRoutes = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function ({ rng, REGION }, Regions, D) {
  const { rect, grow, overlap, frame, even } = D;
  const pointBox = (x, z) => rect(x, z, x, z);
  function line(a, b, half) {
    return grow(rect(Math.min(a.x, b.x), Math.min(a.z, b.z), Math.max(a.x, b.x), Math.max(a.z, b.z)), half);
  }

  // Keep a shaft in each 224 m catchment. Prefer an approach on the way to
  // the landmark over one looking into the back of an unrelated district.
  function anchorShafts(seed, r) {
    const chosen = [];
    for (const old of r.shafts) {
      const x0 = r.bounds.x0 + (old.x >= r.rx * REGION ? REGION / 2 : 0);
      const z0 = r.bounds.z0 + (old.z >= r.rz * REGION ? REGION / 2 : 0);
      const draw = rng(seed, 'shaft.frontage', x0, z0);
      let best, cost = Infinity;
      function trySite(x, z) {
        const district = Regions.districtAt(r, x, z), c = r.districts[district].core;
        if (district === r.site.district || Math.min(x - c.x0, c.x1 - x, z - c.z0, c.z1 - z) < 66) return;
        if (chosen.some(p => p.district === district || (p.x - x) ** 2 + (p.z - z) ** 2 < 480 * 480)) return;
        const pad = grow(pointBox(x, z), 50);
        if (r.home && (overlap(grow(pad, 20), r.home.bounds) || r.home.waysOut.some(g => overlap(g.turn.core, pad)))) return;
        let nearest = 1000;
        for (const a of r.lanes) {
          if (overlap(a.rect, pad)) return;
          const dx = Math.max(a.rect.x0 - x, x - a.rect.x1, 0), dz = Math.max(a.rect.z0 - z, z - a.rect.z1, 0);
          // There are side openings and a forward opening on the -z face.
          if (x < a.rect.x1 && x > a.rect.x0 && z < a.rect.z0) continue;
          nearest = Math.min(nearest, Math.max(dx, dz) + (a.feeder ? 8 : 0));
        }
        const score = nearest + draw(0, 13);
        if (score < cost) { best = { x, z, district, kind: 'shaft' }; cost = score; }
      }
      trySite(old.x, old.z);
      for (let i = 0; i < 110; i++) trySite(x0 + 2 * draw(74, 374), z0 + 2 * draw(74, 374));
      // A joined plate may leave only a narrow strip between two
      // avenues. Search that strip before thinning the shaft tier.
      // Never put the original anchor back through a reserved walk.
      if (!best) {
        for (let z = z0 + 112; z <= z0 + 784; z += 8) {
          for (let x = x0 + 112; x <= x0 + 784; x += 8) trySite(x, z);
        }
      }
      if (best) chosen.push(best);
    }
    r.shafts = chosen;
  }

  // Route from the real last bend of each collar exit, including the
  // climb to a high port. The avenues themselves cross district seams;
  // the gate graph alone can miss several hundred metres of shortcuts.
  function homePaths(r, ports) {
    const { waysOut, bounds } = r.home;
    const blocked = [bounds, r.great, ...waysOut.map(g => g.turn.core),
      ...ports.filter(a => a.access).map(a => a.access.shell)];
    const feeds = r.lanes.filter(a => a.feeder);
    const dist = (a, b) => Math.abs(b.x - a.x) + Math.abs(b.z - a.z);
    function path(g, start, destination) {
      const { side, access } = destination;
      const foot = access ? D.middle(access.apron) : destination;
      const tail = access ? [foot, D.middle(access.deck), destination] : [foot];
      const end = frame(foot.x, foot.z, side).at(0, 18);
      const axis = g.side[1];
      const head = [{ x: g.x, z: g.z }, { x: g.x, z: g.z, [axis]: g.turn.turn[axis] },
        { ...start, [axis]: g.turn.turn[axis] }, start];
      const from = frame(start.x, start.z, g.side).at(0, 24);
      const target = rng(r.seed, 'home.distance', g.x, g.z)(675, 966);
      let choice;
      function consider(bends) {
        const points = [from, ...bends, end];
        const full = [...head, ...points, ...tail];
        let cost = 0;
        for (let i = 1; i < full.length; i++) {
          const a = full[i - 1], b = full[i];
          if (!dist(a, b)) return;
          if (i > 1) {
            const c = full[i - 2];
            if ((a.x - c.x) * (b.x - a.x) < 0 || (a.z - c.z) * (b.z - a.z) < 0) return;
          }
          cost += dist(a, b);
        }
        const score = Math.abs(cost - target) + 8 * Math.max(600 - cost, cost - 1200, 0);
        if (choice && score >= choice.score) return;
        const roads = [];
        for (let i = 1; i < points.length; i++) {
          const a = points[i - 1], b = points[i], rect = line(a, b, 6);
          if (!D.contains(r.bounds, rect) || blocked.some(q => overlap(rect, q))) return;
          roads.push({ rect, axis: a.x === b.x ? 'z' : 'x', port: destination, bends: [] });
        }
        if (access) roads.push({ rect: line(end, foot, 4), axis: side[1], port: destination, bends: [] });
        choice = { score, destination, roads, cost, course: full.map(({ x, z }) => ({ x, z })) };
      }
      for (const u of ['x', 'z']) {
        const v = u === 'x' ? 'z' : 'x';
        consider([{ ...from, [u]: end[u] }]);
        // Across the street, around either end of a block, or back
        // along its outer frontage. No reversal to pad the walk.
        const candidates = [r.great[u + '0'] - 24, r.great[u + '1'] + 24,
          bounds[u + '0'] - 76, bounds[u + '1'] + 76, r.axes.find(a => a.a[u] === a.b[u]).a[u]];
        for (let step = 32; step <= 288; step += 32) candidates.push(from[u] - step, from[u] + step);
        for (const x of candidates) {
          const corner = { ...from, [u]: x };
          consider([corner, { ...end, [u]: x }]);
          for (const z of [r.great[v + '0'] - 24, r.great[v + '1'] + 24]) {
            consider([corner, { [u]: x, [v]: z }, { ...end, [v]: z }]);
          }
        }
      }
      return choice;
    }
    const options = waysOut.map((g, i) => ports.map(a => path(g, feeds[i].start, a)).filter(Boolean));
    let solution, score = Infinity;
    function assign(chosen, total) {
      if (total >= score) return;
      if (chosen.length === waysOut.length) { solution = chosen; score = total; return; }
      for (const item of options[chosen.length]) {
        if (chosen.some(s => s.destination.side === item.destination.side && s.destination.y === item.destination.y)) continue;
        assign([...chosen, item], total + item.score);
      }
    }
    assign([], 0);
    if (!solution) throw Error('no distinct home approaches');
    r.home.walks = [];
    for (const [i, { roads, cost, course, destination }] of solution.entries()) {
      Object.assign(waysOut[i], { cost, course, destination });
      for (let j = 4; j < course.length; j++) r.home.walks.push(line(course[j - 1], course[j], 2));
      r.lanes.push(...roads);
    }
  }

  function plan(seed, r, great, ports) {
    r.great = great;
    const draw = rng(seed, 'region.avenues', r.rx, r.rz);
    const sx = r.site.x < r.rx * REGION ? -1 : 1, sz = r.site.z < r.rz * REGION ? -1 : 1;
    function side(axis, sign) {
      const near = great[axis + (sign < 0 ? '1' : '0')] - sign * draw(28, 38);
      if (r.home && sign * (near - r.home.bounds[axis + (sign < 0 ? '0' : '1')]) < 176) {
        const far = great[axis + (sign < 0 ? '0' : '1')] + sign * 18;
        const margin = r.home.bounds[axis + (sign < 0 ? '0' : '1')] + sign * 176;
        return even(sign * Math.max(far * sign, margin * sign));
      }
      return even(near);
    }
    const x = side('x', sx), z = side('z', sz);
    const axes = r.axes, count = r.home ? 2 : axes.length;
    r.axes = []; r.lanes = [];
    for (let i = 0; i < count; i++) {
      const alongX = i ? axes[0].a.x === axes[0].b.x : axes[0].a.x !== axes[0].b.x;
      const axis = alongX ? 'x' : 'z', sign = alongX ? sx : sz;
      const farEnd = r.bounds[axis + (sign < 0 ? '0' : '1')] - sign * draw(20, 50) * 2;
      const length = Math.min(1600, Math.max(r.home ? 1270 : 600, Math.abs(farEnd - r.site[axis]) + draw(410, 1360)));
      const start = sign < 0 ? farEnd : farEnd - length;
      const a = { x, z, [axis]: start }, b = { x, z, [axis]: start + length };
      r.axes.push({ a, b });
      // A long line parallel to a projecting wing must either miss it
      // or share a walkable width with it. A shallow graze otherwise
      // leaves a separate 25 or 50 cm strip on the other side of a cut.
      const half = draw(7, 10) * 2, transverse = alongX ? 'z' : 'x';
      let best = Infinity, road;
      for (const radius of [half, half - 2, half + 2, half + 4]) {
        if (radius < 8) continue;
        const test = line(a, b, radius);
        const clipped = r.edges.filter(c => overlap(c, test) &&
          Math.min(c[transverse + '1'], test[transverse + '1']) -
          Math.max(c[transverse + '0'], test[transverse + '0']) < 4).length;
        if (clipped < best) { best = clipped; road = test; }
        if (!best) break;
      }
      r.lanes.push({ rect: road, axis });
    }
    if (r.home) for (const way of r.home.waysOut) {
      const axis = way.side[1], hand = axis === 'x' ? sz : sx;
      const { box, at } = frame(way.x, way.z, way.side, hand);
      const half = way.width / 2, a = draw(7, 11) * 2, b = a + draw(3, 4) * 2;
      const edge = draw(11, 16) * 2, endWidth = r.site.kind === 'stairHall' ? 3 : 2;
      const aperture = draw(endWidth, endWidth + 1) * 2, end = b + draw(4, 6) * 2;
      const u = even(edge + aperture / 2), start = at(u, end);
      const stop = { ...start, [axis]: axis === 'x' ? x : z };
      const core = box(-half - 6, 0, edge + aperture + 6, end);
      // A blind overrun beyond a long narrow slot makes the last bend
      // read as a dead end. In that case turn flush with the far jamb.
      const pocket = end - b > 2 * aperture ? 0 : 4;
      way.turn = { core, approach: box(-half, 0, half, a - 6), neck: box(-4, a - 6, 4, a),
        squeeze: box(-half, a, edge + aperture + pocket, b), reveal: box(edge, b, edge + aperture, end),
        turn: at(edge, (a + b) / 2), side: way.side, far: grow(pointBox(stop.x, stop.z), 3) };
      const lane = line(start, stop, 2 * draw(6, 8));
      lane[axis + (way.side[0] === '-' ? '1' : '0')] = start[axis];
      r.lanes.push({ rect: lane, axis, feeder: true, start, stop, hand, side: way.side });
    }
    // An avenue has an end, not an equally promising way back out of the
    // region. End it just past the furthest transverse approach.
    if (r.home) for (const avenue of r.lanes.filter(l => !l.feeder)) {
      const { axis, rect: road } = avenue, sign = axis === 'x' ? sx : sz;
      const approaches = r.lanes.filter(l => l.feeder && l.axis !== axis);
      const end = approaches.reduce((a, b) => (a.stop[axis] - b.stop[axis]) * sign < 0 ? a : b);
      end.terminal = true;
      const k = axis + (sign < 0 ? '1' : '0');
      const a = r.axes.find(l => l.a[axis] !== l.b[axis]);
      const from = sign < 0 ? a.b : a.a, to = sign < 0 ? a.a : a.b;
      const length = Math.max(600, sign * (to[axis] - end.stop[axis]) + 14);
      road[k] = from[axis] = to[axis] - sign * length;
    }
    // An avenue passes by the hall. Turn out of it onto a real, wide,
    // straight approach, ending at the opening, not at a blank facade.
    // A feeder with the right heading can turn into this arm earlier.
    const arms = [];
    for (const port of ports) {
      if (port.y) continue;
      const axis = port.side[1], outward = port.side[0] === '+' ? 1 : -1;
      const { box, at } = frame(port.x, port.z, port.side);
      const half = Math.max(port.width / 2 + 2, 2 * draw(5, 8));
      const end = 2 * draw(55, 102);
      const arm = box(-half, 0, half, end);
      const clipped = { x0: Math.max(arm.x0, r.bounds.x0), z0: Math.max(arm.z0, r.bounds.z0),
        x1: Math.min(arm.x1, r.bounds.x1), z1: Math.min(arm.z1, r.bounds.z1) };
      arms.push({ rect: clipped, axis, port });
      for (const l of r.lanes) if (l.feeder && l.side === D.opposite(port.side)) {
        const distance = outward * (l.start[axis] - port[axis]);
        if (distance < 176) continue;
        const turn = at(0, Math.min(distance - 156, end - half));
        const corner = { ...l.start, [axis]: turn[axis] };
        const link = line(turn, corner, draw(4, 7) * 2);
        if (overlap(link, great) || overlap(link, r.home.bounds)) continue;
        arms.push({ rect: link, axis: axis === 'x' ? 'z' : 'x', port });
      }
    }
    r.lanes.push(...arms);
    if (r.home) homePaths(r, ports);
    if (r.home && axes.length === 1) {
      // The other arm is a local street serving the perpendicular
      // approaches. Stop it short of the intersection where possible;
      // the surveyed turns to the hall have their own reservations.
      const { rect, axis } = r.lanes[1], sign = axis === 'x' ? sx : sz;
      const key = axis + (sign > 0 ? '1' : '0'), start = rect[axis + (sign < 0 ? '1' : '0')];
      const feeds = r.lanes.filter(l => l.feeder && l.axis !== axis);
      const run = Math.max(...feeds.map(l => sign * (l.stop[axis] - start))) + draw(50, 138);
      rect[key] = start + sign * Math.max(156, Math.min(580, run));
      r.axes.pop();
    }
    anchorShafts(seed, r);
    // Stations are regional, like the lines themselves. A wing belonging
    // to the next district must not cut a hole back through the partition.
    // Slide each turn to avoid the real gate mouths and structure landings.
    const keep = [grow(great, 16), ...r.shafts.map(s => grow(pointBox(s.x, s.z), 50))];
    // Apertures on internal seams have not been chosen yet. The street
    // gets first use of the floor, then gates slide to the unclaimed bays.
    for (const c of r.districts) for (const g of c.gates) {
      if (g.rx === r.rx && g.rz === r.rz) continue;
      const { box } = frame(g.x, g.z, D.opposite(g.side));
      keep.push(box(-g.width / 2 - 4, 0, g.width / 2 + 4, 12));
    }
    for (const lane of r.lanes) {
      const { axis, rect: road, feeder } = lane, other = axis === 'x' ? 'z' : 'x';
      if (lane.port) { lane.bends = []; continue; }
      const sign = feeder ? (lane.side[0] === '-' ? -1 : 1) : axis === 'x' ? sx : sz;
      const side = (sign < 0 ? '-' : '+') + axis;
      const half = (road[other + '1'] - road[other + '0']) / 2;
      const start = { [axis]: road[axis + (sign < 0 ? '1' : '0')], [other]: road[other + '0'] + half };
      const length = road[axis + '1'] - road[axis + '0'];
      const bends = rng(seed, 'avenue.turns.' + axis, start.x, start.z);
      const long = feeder ? -1 : bends(2, Math.max(2, Math.floor(length / 200)));
      const taken = [...keep, ...r.lanes.filter(a => a !== lane && !a.port).map(a => grow(a.rect, 8))];
      lane.bends = [];
      for (let u = 0, i = 1; length - u > (feeder ? 214 : 264); i++) {
        const depth = bends(16, 20) * 2;
        const stride = i === long ? bends(106, 142) * 2 : bends(64, 86) * 2;
        const at = Math.min(u + stride, length - depth - 60);
        const hand = bends(0, 1) ? 1 : -1;
        const approach = frame(start.x, start.z, side, hand);
        let chosen;
        for (let n = 0; n <= 100 && !chosen; n += 4) for (const shift of [n, -n]) {
          const v = at + shift;
          if (v < u + (feeder && !u ? 154 : 96) || v + depth + 52 > length) continue;
          const test = approach.box(-half, v - 4, half, v + depth + 6);
          if (taken.some(a => overlap(test, a))) continue;
          chosen = { ...approach.at(0, v), hand, side, depth, half };
          lane.bends.push(chosen);
          u = v + depth;
          break;
        }
        if (!chosen) u = at;
      }
    }
  }

  function carve(p) {
    for (const { rect: r, axis, feeder, port } of p.region.lanes) {
      if (!overlap(r, p.info.bounds)) continue;
      // A tile on the far side of a jog must get the same continuous floor.
      // District ownership is applied once, by the cutter, after the carve.
      // The ports can be centred on odd quarters. Join an approach
      // skimming the plate to its edge instead of leaving a 25 cm skin.
      const floor = { ...r };
      if (port) for (const pad of p.pads) if (overlap(grow(r, 2), pad)) {
        for (const k of ['x', 'z']) {
          if (r[k + '0'] === pad[k + '1'] + 1) floor[k + '0'] = pad[k + '1'];
          if (r[k + '1'] === pad[k + '0'] - 1) floor[k + '1'] = pad[k + '0'];
        }
      }
      p.close(floor); p.air(floor, 0, 2600);
      p.taken.push(r);
      // Carry the low ceiling of each home turn all the way out to the
      // avenue. The change in section belongs at that crossing.
      if (port || feeder) continue;
      const start = r[axis + '0'], end = r[axis + '1'];
      // A broad run keeps its section through district seams. The street
      // sets the rhythm; a clipped end does not restart it one room on.
      // One bay to a block: the plain run on either side is what makes
      // the change of height worth walking into.
      const draw = rng(p.seed, 'avenue.section.' + axis, r.x0, r.z0);
      for (let u = start + 2 * draw(20, 110); u < end - 20;) {
        const v = Math.min(end, u + draw(45, 76) * 2);
        const bay = { ...r, [axis + '0']: u, [axis + '1']: v };
        const y = draw(0, 3) ? 0 : draw(9, 14) * (draw(0, 2) ? -10 : 10);
        const roof = [draw(19, 23), draw(32, 49), draw(60, 82)][draw(0, 2)] * 100;
        // Leave the ordinary floor where a bay merely clips the corner
        // of the next plate. A full room needs a usable landing there.
        if (p.pads.some(pad => Math.min(pad.x1, bay.x1) - Math.max(pad.x0, bay.x0) >= 8 &&
          Math.min(pad.z1, bay.z1) - Math.max(pad.z0, bay.z0) >= 8)) {
          const lift = y - p.info.datum;
          p.close(bay);
          p.air(bay, y, y + roof, p.zone(bay, undefined, 0, roof));
          p.info.section.spaces.push({ rect: bay, floor: lift ? 'terraced' : 'flat',
            ceiling: 'flat', height: roof, rise: lift, axis });
        }
        u = v + draw(110, 190) * 2;
      }
    }
    for (const g of p.info.gates) {
      const { box } = frame(g.x, g.z, D.opposite(g.side));
      const mouth = box(-g.width / 2, 0, g.width / 2, p.setback);
      if (p.region.lanes.some(l => overlap(l.rect, mouth))) {
        p.close(mouth); p.air(mouth, 0, 2600);
      }
    }
  }

  function exits(p) {
    if (!p.home) return;
    for (const gate of p.home.waysOut) {
      if (gate.district !== p.info.index) continue;
      const t = gate.turn;
      if (!p.inside(t.core)) return false;
      p.close(t.core); p.mask.push([t.core, 0]); p.taken.push(t.core);
      for (const r of [t.approach, t.neck, t.squeeze, t.reveal]) p.floor(r, p.zone(r), 0);
      p.reveals.push({ ...t, gate, hint: false });
    }
    return true;
  }
  // The side of an avenue is not a pair of rails. Recessed outer walls,
  // interrupted fins and offset ends break the oblique sightlines, then a
  // deep return on the outside of a T makes the turn read from a distance.
  function edges(p) {
    const draw = p.stream('avenue.edges');
    function mass(r, gap = 4) {
      if (!p.inside(grow(r, 4)) || !p.free(grow(r, gap))) return false;
      p.taken.push(r); p.wall(r);
      return true;
    }
    // A shared edge may straddle two district masks. Keep the usable
    // parts on both sides, clipping out the real gates and shaft aprons.
    function pieces(piece, start, stop, gap = 4) {
      if (mass(piece(start, stop), gap)) return;
      let a = null;
      for (let u = start; u <= stop; u += 2) {
        const segment = piece(u, u + 2);
        if (u < stop && p.inside(grow(segment, 4)) && p.free(grow(segment, gap))) a ??= u;
        else if (a != null) { if (u - a >= 8) mass(piece(a, u), gap); a = null; }
      }
    }
    for (const l of p.region.lanes) if (l.feeder) {
      const { box } = frame(l.stop.x, l.stop.z, l.side, l.hand);
      const avenue = p.region.lanes.find(a => !a.feeder && a.axis !== l.axis);
      const far = (avenue.rect[l.axis + '1'] - avenue.rect[l.axis + '0']) / 2;
      pieces((a, b) => box(a, far + 4, b, far + 12), -52, 64);
      if (l.terminal) {
        for (let i = 0; i < 5; i++) if (mass(box(-22 - 2 * i, -36, -18 - 2 * i, far))) break;
      }
    }
    for (const { rect: r, axis, feeder, port } of p.region.lanes) {
      if (port || !overlap(grow(r, 26), p.info.bounds)) continue;
      const other = axis === 'x' ? 'z' : 'x';
      for (let k = 0; k < 2; k++) {
        const offset = r[other + k], end = Math.min(r[axis + '1'], p.info.bounds[axis + '1'] - 6);
        let start = Math.max(r[axis + '0'], p.info.bounds[axis + '0'] + 6);
        while (start + 12 < end) {
          const stop = Math.min(end, start + draw(24, 74) * 2);
          const extra = (feeder ? draw(2, 3) : draw(2, 9)) * 2, thick = draw(1, 7) * 2;
          const low = k ? offset + extra : offset - extra - thick;
          const piece = (a, b) => ({ [axis + '0']: a, [axis + '1']: b, [other + '0']: low, [other + '1']: low + thick });
          pieces(piece, start, stop);
          start = stop + 2 * draw(4, feeder ? 7 : 22);
        }
      }
    }
  }
  return { plan, carve, exits, edges };
});
