/* Section takes a separate stream from plan. A change of ceiling needn't
   coincide with a wall. All elevations are mm relative to the fixed datum. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./10-district.js') : root.WorldDistrict,
    node ? require('./03-spans.js') : root.WorldSpans,
    node ? require('./05-kinds.js') : root.WorldKinds);
  root.WorldSection = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (D, S, { FLOOR, CEILING }) {
  const { area, width, depth, rect, frame, opposite, grow, even } = D;

  // An old wing keeps one dropped floor or raised ceiling across several
  // later subdivisions. Only its entrance slopes; the rest of the walk is
  // level but the datum is still wrong, including inside the next space.
  function plate(p, pads) {
    const { datum, section, event } = p.info;
    // A calm wing keeps its floor. Its one change of ceiling is a low lid
    // over part of it, or in front of something worth it, a tall one.
    if (section.calm && (section.band === 'ordinary' || event === 'plain' && section.band !== 'low')) return;
    const draw = p.stream('section.wing'), axis = draw(0, 1) ? 'x' : 'z';
    const bounds = p.cell.bounds;
    const length = bounds[axis + '1'] - bounds[axis + '0'];
    const run = even(length * section.target / 100);
    const begin = bounds[axis + '0'];
    const drop = draw(8, 15) * (draw(0, 3) ? -10 : 10);
    const roofs = { low: draw(19, 22), ordinary: 26, high: draw(33, 46), hall: draw(62, 83) };
    // The spine and its side rooms already keep a normal ceiling. In a
    // low-ceiling look carry the contrast across the larger wing too,
    // rather than losing it when the rooms consume the smaller one.
    const lowSpine = p.info.typology === 'spine' && section.band === 'ordinary' && p.look.dials.ceilingBand === 'low';
    const roof = roofs[lowSpine ? 'low' : section.band] * 100;
    // When like wings meet across a region seam, one floor rises towards
    // its roof and the other sinks away. Reverse the relation for the high
    // wings so even adjacent low and high wings vary in both surfaces.
    // The lowest compressed room still has 1.75 m standing clearance.
    const edge = p.region.bounds;
    const perimeter = bounds.x0 === edge.x0 || bounds.x1 === edge.x1 ||
      bounds.z0 === edge.z0 || bounds.z1 === edge.z1;
    const lift = Math.abs(drop) * (p.region.wideTiles ? 1 : -1);
    const primary = section.band === 'low' ? lift : perimeter && section.band === 'high' ? -lift : drop;
    function wing(start, stop, lift, ceiling, finish, inset = 0) {
      // This is one wing, even at the narrow strip joining two pads.
      // Use one continuous ramp and circuit across the planning joins.
      const r = { ...bounds, [axis + '0']: start, [axis + '1']: stop };
      const id = p.zone(r, undefined, finish, ceiling);
      const slope = S.plane(r.x0, r.z0, datum, axis === 'x' ? lift : 0, axis === 'z' ? lift : 0, 16);
      for (const pad of pads) {
        const lo = Math.max(pad[axis + '0'], start), hi = Math.min(pad[axis + '1'], stop);
        if (hi <= lo) continue;
        const bay = { ...pad, [axis + '0']: lo, [axis + '1']: hi };
        if (inset) {
          const u = axis === 'x' ? 'z' : 'x';
          bay[u + '0'] += inset; bay[u + '1'] -= inset;
          if (bay[u + '1'] - bay[u + '0'] < 12) continue;
        }
        p.close(bay);
        const ramp = lift ? Math.max(0, Math.min(start + 16, hi) - lo) : 0;
        if (ramp) p.air({ ...bay, [axis + '1']: lo + ramp }, slope, datum + ceiling, id);
        if (lo + ramp < hi) p.air({ ...bay, [axis + '0']: lo + ramp }, datum + lift, datum + ceiling, id);
        section.spaces.push({ rect: bay, axis, floor: lift < 0 ? 'sunk' : lift ? 'raisedWing' : 'flat', rise: lift,
          ceiling: 'flat', height: ceiling, run: ramp });
      }
    }
    if (section.calm) {
      const start = begin + draw(0, (length - run) / 2) * 2;
      wing(start, start + run, 0, roof, FLOOR.CARPET);
      return;
    }
    // Leave a substantial ordinary floor between the two wings. Cross
    // one roof line on the old level, the other on a shallow carpet rise.
    if (run >= 160) {
      const cut = Math.min(run - 64, even(run * draw(62, 77) / 100));
      const gap = draw(36, (length - run) / 2) * 2;
      const start = begin + draw(0, (length - run - gap) / 2) * 2;
      // A broad raised wing can run the full length of a district. Let
      // one bank of offices retain its old low roof and felt underfoot
      // rather than repeating a single high section through every room.
      if (!p.home && section.band === 'high' && cut >= 160 && p.info.typology === 'openField') {
        const bank = p.stream('section.bank');
        const edge = start + even(cut * bank(40, 60) / 100);
        wing(start, edge, primary, roof, FLOOR.CARPET);
        wing(edge, start + cut, 0, bank(20, 23) * 100, FLOOR.FELT);
      } else wing(start, start + cut, primary, roof, section.band === 'ordinary' ? FLOOR.FELT : FLOOR.CARPET);
      // The finer perimeter grid carries the low wing back to the edge
      // across a run of ordinary office instead of a recessed tall room.
      const paired = perimeter && !p.region.wideTiles && section.band === 'low';
      const secondary = roof <= 2300 && !paired ? draw(56, 77) : draw(19, 22);
      const bias = p.look.dials.ceilingBand;
      const second = (p.look.id && bias !== section.band ? roofs[bias] : secondary) * 100;
      // A tall return room starts inside the low floor. Keep a low apron
      // at its ends so a gate doesn't give the whole section away.
      const inset = second > 5000 ? even((run - cut) * 2 / 3) : 0;
      const end = paired ? begin + length : start + run + gap;
      wing(end - (run - cut), end, draw(0, 3) ? -drop : 0, second, FLOOR.FELT, inset);
      // On the long approach from a hall to a low wing, let the worn
      // carpet start before the step. The roof comes part way down over
      // that stretch but still sits above the ordinary ceiling line.
      if (p.info.typology === 'openField' && section.band === 'hall' && gap >= 120) {
        const seam = p.stream('section.seam'), stop = end - (run - cut);
        const span = 2 * seam(32, Math.min(55, Math.floor(gap / 3)));
        wing(stop - span, stop, 0, seam(31, 43) * 100, FLOOR.FELT);
      }
    } else {
      const start = begin + draw(0, (length - run) / 2) * 2;
      wing(start, start + run, primary, roof, section.band === 'ordinary' ? FLOOR.FELT : FLOOR.CARPET);
    }
  }
  // The ceiling doesn't follow the floor. Broad shallow soffits cross
  // several rooms, then end in mid-floor. The low leg is only a few metres
  // deep: one can duck under it or keep standing by going round the end.
  function soffits(p) {
    if (p.info.section.calm) return;
    const draw = p.stream('ceiling.fold');
    const n = draw(0, 2), { bounds } = p.cell;
    for (let i = 0; i < n; i++) {
      const alongX = draw(0, 1);
      const short = draw(6, 12) * 2, long = draw(64, 169) * 2;
      const w = alongX ? long : short, d = alongX ? short : long;
      const start = even(draw(bounds.x0 - even(w / 4), bounds.x1 - even(3 * w / 4)));
      const top = even(draw(bounds.z0 - even(d / 4), bounds.z1 - even(3 * d / 4)));
      // Even over the deepest part of a sunken plate this is a duck.
      // A 1.70 m lip is ambiguous when the feet are still on the ramp.
      const h = draw(28, 30) * 50;
      for (const r of p.pads) {
        const box = rect(Math.max(start, r.x0), Math.max(top, r.z0),
          Math.min(start + w, r.x1), Math.min(top + d, r.z1));
        // Never leave a narrow transom where a ceiling change would
        // meet a gate. Carved rooms and openings replace this plate.
        if (Math.min(width(box), depth(box)) < 10 || p.info.gates.some(g =>
          D.overlap(box, frame(g.x, g.z, opposite(g.side)).box(-g.width / 2, 0, g.width / 2, p.setback + 8)))) continue;
        p.ops.push(b => b.solid(box, p.info.datum + h, Infinity));
        p.info.section.spaces.push({ rect: box, floor: 'existing', ceiling: 'dropped', height: h });
        p.info.section.oddities.push({ kind: 'ceilingDrop', rect: box, height: h });
      }
    }
  }
  // Reserve a strip on the side of the common floor. When a broad gate
  // aligns, step straight from the raised strip down into its throat.
  function split(p, draw) {
    const { gates } = p.info;
    for (const g of gates) {
      if (g.width < 10 || p.reveals.some(t => t.gate === g)) continue;
      const { box } = frame(g.x, g.z, opposite(g.side));
      const w = Math.max(g.width, draw(16, 32) * 2), start = p.setback + 6;
      const end = start + draw(42, 100) * 2;
      const r = box(-w / 2, start, w / 2, end);
      // A raised edge is a wall to a person leaving a side pocket. Keep
      // a metre beside it even when the flight starts at an existing gate.
      const test = box(-w / 2 - 4, start, w / 2 + 4, end + 4);
      if (p.fits(test, 0)) return { r, axis: g.side[1], gate: g };
    }
    const across = draw(0, 1);
    for (const [run, span] of [[232, 54], [170, 46], [104, 36], [88, 24], [80, 16], [78, 12]]) {
      for (const x of [across, !across]) {
        const r = p.place(draw, x ? run : span, x ? span : run, 5, span === 12 ? 400 : 90);
        if (r) return { r, axis: x ? 'x' : 'z' };
      }
    }
  }

  // After the galleries and their stairs are in, a full landing will
  // rarely fit at a random point. Find a flight-width strip first, then
  // carry each side as far as its own wall, street or stair permits.
  function widen(p, r, axis, length, span) {
    const cross = axis === 'x' ? 'z' : 'x';
    for (const [u, limit] of [[axis, length], [cross, span]]) {
      let grew = true;
      while (grew && r[u + '1'] - r[u + '0'] < limit) {
        grew = false;
        for (const k of [0, 1]) {
          const edge = u + k, next = { ...r, [edge]: r[edge] + (k ? 2 : -2) };
          if (!p.fits(next, 4)) continue;
          r[edge] = next[edge];
          grew = true;
          if (r[u + '1'] - r[u + '0'] >= limit) break;
        }
      }
    }
  }

  function shape(p, r, axis, floor, ceiling, draw, exit) {
    const { datum, section } = p.info;
    const x = axis === 'x', n = x ? width(r) : depth(r);
    const sub = (a, b) => x ? rect(r.x0 + a, r.z0, r.x0 + b, r.z1) : rect(r.x0, r.z0 + a, r.x1, r.z0 + b);
    function slope(h, rise, run = n, offset = 0) {
      return S.plane(r.x0 + (x ? offset : 0), r.z0 + (x ? 0 : offset), datum + h, x ? rise : 0, x ? 0 : rise, run);
    }
    const raised = floor === 'raised';
    let h = raised ? draw(38, 61) * 100 : 2600;
    if (ceiling === 'high') h = [draw(30, 35), draw(40, 50), draw(60, 90)][draw(0, 2)] * 100;
    if (ceiling === 'low') h = draw(19, 23) * 100;
    if (ceiling === 'squeeze') h = draw(28, 30) * 50;
    // Two independently planned surfaces can meet at opposite offsets.
    // Keep their combined lip within the body's 300 mm down-step limit.
    const lift = draw(8, 15) * 10;
    // The leading edge crosses under this roof before the feet leave
    // the adjoining wing, which can be 150 mm above the datum.
    const end = 1750 + 150;
    const roof = ceiling === 'converging' ? slope(3400, end - 3400) :
      ceiling === 'raked' ? slope(2000, draw(8, 25) * 100) : datum + h;
    const room = p.zone(r, undefined, FLOOR.CARPET, h);
    const item = { rect: r, axis, floor, ceiling, height: h };
    if (exit) item.exit = exit;
    section.spaces.push(item);
    p.close(r);
    if (raised || floor === 'stepped') {
      const rise = raised ? draw(9, 18) * 100 : lift;
      const steps = Math.ceil(rise / 150), run = steps * draw(2, 3);
      const stair = p.zone(r, room + 1, FLOOR.STAIR, h);
      const tread = (r, axis) => p.ops.push(b => b.stairs(r, { axis, floor: datum, rise,
        going: run / steps, ceiling: roof, zone: stair }));
      tread(sub(0, run), axis); tread(sub(n - run, n), '-' + axis);
      p.air(sub(run, n - run), datum + rise, roof, room);
      item.rise = rise; item.run = run;
    } else if (floor === 'mounded') {
      const mid = Math.floor(n / 2);
      p.air(sub(0, mid), slope(0, lift, mid), roof, room);
      p.air(sub(mid, n), slope(lift, -lift, n - mid, mid), roof, room);
    } else if (floor === 'terraced') {
      const cut = Math.floor(n / 3);
      p.air(sub(0, cut), datum - lift, roof, room);
      p.air(sub(cut, n - cut), datum, roof, room);
      p.air(sub(n - cut, n), datum + lift, roof, room);
    } else {
      const y = floor === 'raked' ? slope(-lift, 2 * lift) : floor === 'sunk' ? datum - lift : datum;
      p.air(r, y, roof, room);
    }
  }

  // One rule per run. Keep the exact ratio until snapping each length,
  // and spend the *next* length on a negative cut in the backing wall.
  function series(p, draw) {
    const kind = ['stub', 'soffit', 'step', 'pit'][draw(0, 3)];
    const count = draw(3, 7), percent = draw(76, 88);
    const thickness = kind === 'stub' ? 2 : draw(2, 4) * 2;
    const pitch = thickness + draw(3, 7) * 2;
    const spans = [];
    let length = draw(24, 42);
    for (let i = 0; i <= count; i++) {
      spans.push(Math.round(length));
      length *= percent / 100;
    }
    const last = count * pitch + 4, back = spans[count] + 2;
    const w = last + Math.max(thickness, 4) + 4, d = even(back + spans[0] + 5);
    const alongX = draw(0, 1), r = p.place(draw, alongX ? w : d, alongX ? d : w, 6, 90);
    if (!r) return;
    const { box } = frame(r.x0, r.z0, alongX ? '+z' : '+x');
    p.taken.push(r); p.close(r); p.air(r);
    const height = (kind === 'stub' ? draw(36, 58) : kind === 'soffit' ? draw(40, 72) : draw(10, 23)) * 10;
    const elements = [], datum = p.info.datum;
    for (let i = 0; i < count; i++) {
      const u = 4 + i * pitch, part = box(u, back, u + thickness, back + spans[i]);
      elements.push(part);
      if (kind === 'pit') p.air(part, datum - height);
      else if (kind === 'soffit') p.ops.push(b => b.solid(part, datum + 2600 - height));
      else {
        p.ops.push(b => b.solid(part, -Infinity, datum + height));
        if (kind === 'stub') p.mask.push([part, 0]);
      }
    }
    p.wall(box(0, 0, last, back));
    p.wall(box(last, 0, w - 4, 2));
    p.wall(box(w - 4, 0, w, back));
    p.info.series.push({ kind, rect: r, elements, height, percent, pitch, recess: box(last, 2, w - 4, back) });
  }

  // Work inside a level apron. Even where it crosses a raised or sloping
  // wing the two lips of the apron are at most one step off the carpet.
  function oddity(p, kind, draw) {
    const alongX = draw(0, 1), axis = alongX ? 'x' : 'z', y = p.info.datum;
    function bay(w, d, height = 2600, grid = 0) {
      // Existing wing edges lie on even q. An odd outer cut can leave
      // just one quarter metre of hanging ceiling between two rooms.
      w += w % 2; d += d % 2;
      const r = p.place(draw, alongX ? w : d, alongX ? d : w, 5, 65);
      if (!r) return;
      p.taken.push(r); p.close(r);
      const id = grid ? p.zone(r, undefined, FLOOR.CARPET, height, grid) : p.common;
      p.air(r, y, y + height, id);
      const item = { kind, rect: r, axis };
      p.info.section.oddities.push(item);
      return { ...frame(r.x0, r.z0, alongX ? '+z' : '+x'), item, id };
    }
    if (kind === 'hangingWall' || kind === 'curb') {
      const w = draw(9, 36) * 2, d = draw(1, 2) * 2, a = bay(w + 8, d + 8);
      if (!a) return;
      const r = a.item.wall = a.box(4, 4, w + 4, d + 4);
      if (kind === 'hangingWall') {
        const clear = a.item.clear = draw(24, 30) * 50;
        p.ops.push(b => b.solid(r, y + clear));
      } else {
        const height = a.item.height = draw(7, 23) * 10;
        p.ops.push(b => b.solid(r, -Infinity, y + height));
      }
    } else if (kind === 'carpetPit') {
      const steps = draw(2, 5), tread = draw(3, 5), edge = steps * tread;
      const w = draw(6, 25) * 2 + 2 * edge, d = draw(4, 18) * 2 + 2 * edge;
      const a = bay(w, d);
      if (!a) return;
      const rise = draw(11, 18) * 10;
      a.item.depth = rise * steps;
      for (let i = 1; i <= steps; i++) p.air(grow(a.item.rect, -i * tread), y - i * rise);
    } else if (kind === 'ledge' || kind === 'stairsIntoCeiling') {
      const ledge = kind === 'ledge', rise = draw(23, 33) * 100;
      const steps = Math.ceil(rise / draw(135, 185)), going = draw(2, 3), run = steps * going;
      const depth = draw(4, 10) * 2, projection = ledge ? draw(6, 18) * 2 : 0;
      const height = ledge ? rise + draw(22, 39) * 100 : rise;
      const a = bay(run + projection + 8, depth + 8, height);
      if (!a) return;
      // The last riser of the blind stair closes flush against the ceiling;
      // a zero-height air span is not a tread.
      const flight = a.item.flight = a.box(4, 4, run + 4 - (ledge ? 0 : going), depth + 4);
      const stair = p.zone(flight, undefined, FLOOR.STAIR, height);
      a.item.rise = rise;
      p.mask.push([flight, 0]);
      p.ops.push(b => b.stairs(flight, { axis, going, floor: y, ceiling: y + height,
        rise: ledge ? rise : rise - Math.round(rise / steps), zone: stair }));
      if (ledge) {
        const slab = a.item.slab = a.box(run + 4, 4, run + 4 + projection, depth + 4);
        const thickness = a.item.thickness = draw(6, 10) * 50;
        p.ops.push(b => b.solid(slab, y + rise - thickness, y + rise));
      } else p.wall(a.box(run + 4 - going, 4, run + 4, depth + 4));
    } else if (kind === 'telescoping') {
      const count = draw(3, 6), pitch = draw(5, 10) * 2, narrow = draw(3, 6) * 2;
      const size = narrow + count * draw(2, 4) * 2;
      const a = bay((count - 1) * pitch + 10, size);
      if (!a) return;
      a.item.openings = [];
      for (let i = 0; i < count; i++) {
        const v = (size - narrow) / (2 * count) * (i + 1), u = 4 + i * pitch;
        p.wall(a.box(u, 0, u + 2, v));
        p.wall(a.box(u, size - v, u + 2, size));
        a.item.openings.push(a.box(u, v, u + 2, size - v));
      }
    } else if (kind === 'missingTiles') {
      // The missing panels and the surrounding intact ceiling share a
      // whole-tile origin. The raised backing receives no light sockets.
      const grid = draw(4, 5), w = draw(1, 5) * grid, d = draw(1, 3) * grid;
      const a = bay(w + 14, d + 14, 2600, grid);
      if (!a) return;
      const start = n => Math.ceil((n + 4) / grid) * grid;
      const x = start(a.item.rect.x0), z = start(a.item.rect.z0);
      const patch = a.item.patch = rect(x, z, x + (alongX ? w : d), z + (alongX ? d : w));
      const plenum = a.item.depth = draw(8, 14) * 50;
      p.air(patch, y, y + 2600 + plenum, a.id);
      p.ops.push(b => b.finish(patch, { ceiling: CEILING.PLENUM }));
    }
  }

  function apply(p) {
    const { section, typology } = p.info;
    const draw = p.stream('section.shape'), floors = p.stream('section.floor'), roofs = p.stream('section.ceiling');
    let remaining = section.calm ? 0 : Math.floor(p.pads.reduce((s, r) => s + area(r), 0) * section.target / 900);
    if (typology === 'splitLevel') {
      const strip = split(p, draw);
      if (!strip) return false;
      if (!strip.gate) widen(p, strip.r, strip.axis, 232, 54);
      shape(p, strip.r, strip.axis, 'raised', 'flat', draw, strip.gate);
      p.taken.push(grow(strip.r, 3)); remaining -= area(strip.r);
      // Carry the direction of the step into the other bays. The
      // stream of landings can be interrupted by a gallery or core.
      const long = strip.axis === 'x', bands = p.stream('section.split');
      const b = p.info.bounds;
      let left = bands(0, 1);
      for (let z = b.z0 + 2 * bands(0, 3); left && z < b.z1; z += 8) {
        for (let x = b.x0 + 2 * bands(0, 3); left && x < b.x1; x += 8) {
          const r = rect(x, z, x + (long ? 78 : 12), z + (long ? 12 : 78));
          if (!p.fits(r, 4)) continue;
          widen(p, r, strip.axis, bands(46, 92) * 2, bands(10, 19) * 2);
          shape(p, r, strip.axis, 'raised', 'flat', bands);
          p.taken.push(grow(r, 4)); remaining -= area(r);
          left--;
        }
      }
    }
    // One object which should not be there, alone on the carpet. Either
    // a single piece or a short series, never both.
    if (p.info.event === 'walls' || p.info.event === 'shift') {
      const details = p.stream('section.oddities');
      const choices = ['carpetPit', 'hangingWall', 'stairsIntoCeiling', 'ledge', 'curb', 'telescoping', 'missingTiles'];
      const kind = choices[details(0, choices.length - 1)], rule = p.stream('section.series');
      if (rule(0, 99) < 30) series(p, rule);
      else oddity(p, kind, p.stream('section.' + kind));
    }
    const count = p.taken.length, runs = [];
    for (let i = 0; remaining > 600 && i < 36; i++) {
      const max = i < 4 ? 110 : i < 13 ? 74 : 39;
      const w = draw(12, max) * 2, d = draw(12, max) * 2;
      if (w * d > remaining + 2500) continue;
      const r = p.place(draw, w, d, 3, 24);
      if (!r) continue;
      let floor = ['sunk', 'raked', 'terraced', 'mounded', 'stepped', 'flat', 'flat'][floors(0, 6)];
      let ceiling = ['flat', 'flat', 'high', 'high', 'low', 'converging', 'raked'][roofs(0, 6)];
      if (ceiling === 'flat' && floor === 'flat') ceiling = 'high';
      if (ceiling === 'low' && Math.min(w, d) <= 64 && roofs(0, 1)) ceiling = 'squeeze';
      if (ceiling === 'converging' && floors(0, 1)) floor = 'raked';
      const axis = draw(0, 1) ? 'z' : 'x';
      shape(p, r, axis, floor, ceiling, draw);
      // A later core may cross a terrace but not consume an entire
      // tread or leave a hand-width landing between it and the wall.
      if (floor === 'stepped') {
        const u = axis === 'x' ? 'z' : 'x', centre = D.middle(r)[u];
        runs.push({ ...r, [u + '0']: centre - 3, [u + '1']: centre + 3 });
      }
      p.taken.push(r); remaining -= area(r);
    }
    // Bearing walls and columns are continuous through the section changes.
    // Keep the raised strip and a walk down the centre of each flight.
    p.taken.length = count;
    p.taken.push(...runs);
    p.indexReservations();
    return true;
  }
  return { plate, soffits, apply };
});
