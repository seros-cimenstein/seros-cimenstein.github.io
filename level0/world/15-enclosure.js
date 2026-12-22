/* Broad bearing spines interrupted by an offset walk through the mass.
   Find the long free runs first, then let shorter ribs turn off them. A
   person going either way sees the near cheek of the opening until nearly
   abreast of it. The deeper lane beyond is part of the reservation. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./10-district.js') : root.WorldDistrict,
    node ? require('./16-passages.js') : root.WorldPassages,
    node ? require('./40-joins.js') : root.WorldJoins,
    node ? require('./03-spans.js') : root.WorldSpans);
  root.WorldEnclosure = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (D, Passages, Joins, S) {
  const { area, frame, opposite, grow, overlap } = D;

  function through(p, draw, side, r, length, thick, recesses, bearing = false) {
    const horizontal = side[1] === 'z', axis = horizontal ? 'x' : 'z';
    const path = Passages.through(p, draw, side, r, length, thick, bearing ? 'bearing' : 'spine');
    const { box } = frame(r.x0, r.z0, '+' + side[1]);
    let start, end;
    if (path) {
      start = path.core[axis + '0'] - r[axis + '0'];
      end = path.core[axis + '1'] - r[axis + '0'];
      Passages.build(p, path, r);
    } else {
      if (bearing) return false;
      // Two free ends if either side is obstructed, never a squeeze
      // that turns towards a wall. Keep even the broad gap full height.
      const w = draw(9, 17) * 2;
      start = draw(5, (length - w) / 2 - 5) * 2;
      end = start + w;
      p.taken.push(r);
      for (const wing of [box(0, 0, start, thick), box(end, 0, length, thick)]) {
        p.close(wing); p.mask.push([wing, 0]);
      }
    }
    for (const [a, b] of [[0, start], [end, length]]) {
      if (b - a >= 20) recesses(p, draw, box(a, 0, b, thick), horizontal);
    }
    return true;
  }

  // Only a continuous piece of bearing mass divides the floor. A plate
  // edge (not the district's bounding rectangle) is solid on both ends.
  // Avoid every gate, projected wing, structure, and avenue. If the long
  // views cannot fit both ways, try another line, not a second crossing.
  function bearing(p, recesses) {
    const { crowding, gates } = p.info;
    if (crowding < 50) return;
    const draw = p.fixed('district.bearing');
    const arrivals = (p.cell.arrivals || gates).map(g => frame(g.x, g.z, opposite(g.side))
      .box(-g.width / 2 - 5, 0, g.width / 2 + 5, p.setback + 10));
    const count = crowding > 74 ? draw(2, 3) : draw(1, 2);
    for (let k = 0; k < count; k++) {
      for (let i = 0; i < 72; i++) {
        const horizontal = draw(0, 1), pad = p.pads[draw(0, 1)];
        const side = horizontal ? '+z' : '+x';
        const thickness = 2 * draw(20, 24);
        const a = p.pads[0], b = p.pads[1];
        const length = horizontal ? D.width(pad) : b.z1 - a.z0;
        const lo = horizontal ? a.z0 : Math.max(a.x0, b.x0);
        const hi = horizontal ? b.z1 : Math.min(a.x1, b.x1);
        if (hi - lo < thickness + 256 || length < 260) continue;
        const start = lo + 2 * draw(64, (hi - lo - thickness) / 2 - 64);
        if (horizontal && (start < pad.z0 || start + thickness > pad.z1)) continue;
        const { box } = frame(horizontal ? pad.x0 : start, horizontal ? start : a.z0, side);
        const test = box(0, -6, length, thickness + 6);
        if (!p.inside(test) || !p.free(test)) continue;
        // A street continuing past both faces in the next wing would
        // turn the two nearest gates into a parallel way round the end.
        // Change the bearing direction rather than closing the street.
        const around = box(-72, 0, length + 72, thickness);
        if (p.region.lanes.some(l => l.axis === side[1] && overlap(l.rect, around))) continue;
        if (!horizontal && p.cell.tabs.some(t => !t.inset && overlap(test, grow(t, p.setback + 2)))) continue;
        // The core can slim down at either end to meet the solid between
        // two existing gates. Do not reduce those gates to slits or leave
        // a shortcut behind the end of the bearing.
        const left = draw(7, 14) * 2, right = length - draw(7, 14) * 2;
        function end(a, b) {
          const start = draw(0, thickness / 2 - 1);
          for (let j = 0; j < thickness; j += 2) {
            const v = (start * 2 + j) % thickness;
            const fin = box(a, v, b, v + 2);
            if (!arrivals.some(r => overlap(r, fin))) return fin;
          }
        }
        const west = end(0, left), east = end(right, length);
        if (!west || !east) continue;
        if (!through(p, draw, draw(0, 1) ? side : opposite(side),
          box(left, 0, right, thickness), right - left, thickness, recesses, true)) continue;
        p.wall(west); p.wall(east);
        p.taken.push(box(0, 0, length, thickness));
        break;
      }
    }
  }

  // A spine can stop at the mass already there. Search from a free seed
  // in both directions, leaving the prescribed walk clearance at its ends.
  function run(p, draw, horizontal, thick, minLength, maxLength) {
    const r = p.place(draw, horizontal ? minLength : thick, horizontal ? thick : minLength, 5, 22);
    if (!r) return null;
    const axis = horizontal ? 'x' : 'z', first = draw(0, 1);
    let length = minLength;
    for (const i of [first, 1 - first]) {
      const key = axis + i, step = i ? 6 : -6;
      while (length + 6 < maxLength) {
        r[key] += step;
        if (!p.fits(r, 5)) { r[key] -= step; break; }
        length += 6;
      }
    }
    return { r, length };
  }

  // A pier shared with a wide threshold projects into the district,
  // turns once and stops. Not a perimeter wall: the other half of the
  // mouth is left clear, and there is a short way through the pier itself
  // when its longer face can take the offset passage.
  function threshold(p) {
    const draw = p.stream('district.thresholds');
    for (const g of p.info.gates) {
      if (draw(1, 100) > Math.min(88, 65 * p.load)) continue;
      const half = g.width / 2, sign = draw(0, 1) ? 1 : -1;
      const side = opposite(g.side);
      const { box } = frame(g.x, g.z, side, sign);
      const start = p.setback;
      const deep = draw(5, 10) * 2;
      const end = half - draw(1, 6) * 2;
      const edge = -half - draw(1, 4) * 2;
      for (let k = 0; k < 3; k++) {
        const w = k === 0 ? 2 * draw(16, 22) : k === 1 ? draw(2, 5) * 2 : 2;
        const u = end - 2 * k * draw(2, 5);
        if (u - edge < 14) continue;
        const r = box(edge, start + deep, u, start + deep + w);
        if (!p.fits(r, 4)) continue;
        p.taken.push(r); p.wall(r);
        // A short return at the outer cheek breaks the view along the
        // seam without ever narrowing the actual opening at the seam.
        const cheek = box(edge, start, -half, start + deep);
        if (p.inside(cheek) && p.free(cheek)) { p.taken.push(cheek); p.wall(cheek); }
        break;
      }
    }
  }
  // Plan the rooms' common opening first, where the long approach can
  // continue into it. Extend the partition from there towards the next
  // solid. The two ends seldom have the same amount of room to grow.
  function partitions(p, draw, units, recesses) {
    const b = p.cell.bounds;
    // A quiet wing gets shorter ones and keeps its open floor around them.
    // How many differs from wing to wing, so that some stay nearly empty.
    const quiet = p.info.crowding < 50;
    const target = Math.round(quiet ? area(b) / 200000 * draw(3, 7) : units * 4);
    for (let i = 0, n = 0; n < target && i < target * 80; i++) {
      const side = D.sides[draw(0, 3)], axis = side[1], u = axis === 'x' ? 'z' : 'x';
      const thick = 2 * draw(20, 26), len = 2 * (quiet ? draw(32, 42) : draw(42, 54));
      const lo = b[axis + '0'] + 130, hi = b[axis + '1'] - 130 - thick;
      if (lo > hi) continue;
      const v = lo + 2 * draw(0, (hi - lo) / 2);
      const a = b[u + '0'] + 2 * draw(4, (b[u + '1'] - b[u + '0'] - len) / 2 - 4);
      const r = axis === 'x' ? D.rect(v, a, v + thick, a + len) : D.rect(a, v, a + len, v + thick);
      if (!p.fits(r, 5)) continue;
      const t = Passages.through(p, draw, side, r, len, thick, 'spine');
      if (!t) continue;
      for (const sign of [-1, 1]) {
        const key = u + (sign === 1 ? '1' : '0'), limit = quiet ? draw(0, 10) : draw(3, 17);
        for (let j = 0; j < limit; j++) {
          r[key] += sign * 6;
          if (!p.fits(r, 5)) { r[key] -= sign * 6; break; }
        }
      }
      Passages.build(p, t, r);
      for (const [a, b] of [[r[u + '0'], t.core[u + '0']], [t.core[u + '1'], r[u + '1']]]) {
        if (b - a >= 20) recesses(p, draw, { ...r, [u + '0']: a, [u + '1']: b }, u === 'x');
      }
      n++;
    }
  }
  function divide(p, recesses) {
    Joins.gallery(p);
    const draw = p.stream('district.spines'), grain = draw(0, 1);
    const units = area(p.cell.bounds) / 200000 * p.load;
    const wide = p.info.typology === 'openField';
    partitions(p, draw, units, recesses);
    const count = Math.round((wide ? 2 : 3) * units);
    for (let i = 0; i < count; i++) {
      const horizontal = i % 3 === 0 ? grain : draw(0, 1);
      const side = (draw(0, 1) ? '+' : '-') + (horizontal ? 'z' : 'x');
      const thick = draw(20, 24) * 2;
      const a = run(p, draw, horizontal, thick, 80, draw(87, 146) * 2);
      if (!a) continue;
      through(p, draw, side, a.r, a.length, thick, recesses);
    }
    // Reserve some real shared faces before the late fill can exhaust
    // every bay. Leave the open middle for the freestanding partitions.
    const panel = p.stream('joins.blocks');
    const countFronts = Math.round(area(p.cell.bounds) / 200000 * (wide ? 1.6 : 2.8));
    for (let i = 0; i < countFronts; i++) {
      const alongX = panel(0, 1), length = panel(18, 29) * 2, thick = panel(12, 19) * 2;
      const r = p.place(panel, alongX ? length : thick, alongX ? thick : length, 6, 55);
      if (!r) continue;
      p.taken.push(r);
      frontage(p, panel, r, alongX, length, thick);
    }
  }
  // Reuse the existing mass budget. A deep support can give two rooms
  // a common face rather than two more blind recesses. The back room
  // remains one connected zone even when only a sliver is visible.
  function frontage(p, draw, r, alongX, length, depth) {
    const axis = alongX ? 'z' : 'x', { datum } = p.info;
    const reverse = draw(0, 1), side = (reverse ? '-' : '+') + axis;
    const { box, at } = frame(reverse && !alongX ? r.x1 : r.x0, reverse && alongX ? r.z1 : r.z0, side);
    const kinds = ['wallEnd', 'broad', 'door', 'pair', 'row', 'throat', 'narrowLane', 'dogleg', 'lowSide'];
    if (depth >= 26 && !p.info.section.calm) kinds.push('splitSteps', 'landing', 'carpetRise', 'squeeze');
    const kind = Joins.choose(p, draw, kinds);
    const leaf = kind === 'door' ? 1 : kind === 'pair' ? 2 : 0;
    const width = leaf ? leaf * draw(5, 6) : kind === 'narrowLane' ? draw(4, 6) :
      kind === 'broad' ? draw(10, Math.min(24, length - 8)) : draw(5, 9);
    const stepped = kind === 'splitSteps' || kind === 'landing';
    const rise = stepped || kind === 'carpetRise' ? draw(4, 9) * 100 : 0;
    const deep = kind === 'dogleg' || kind === 'throat' || kind === 'narrowLane' || rise || kind === 'squeeze';
    const start = deep ? 0 : draw(kind === 'lowSide' ? 4 : 3, 5);
    const wall = deep ? draw(10, depth - 8) : leaf ? draw(6, 8) : draw(2, 4);
    const end = start + wall, roof = draw(23, 31) * 100;
    const back = box(2, end, length - 2, depth - 2);
    const room = p.zone(back), lobby = box(2, 0, length - 2, start);
    const front = start ? p.zone(lobby) : p.common;
    function air(q, height = roof, sill = 0) { p.air(q, datum + sill, datum + sill + height, room); }
    function opening(name, q, height = roof, flags = {}) {
      air(q, height, flags.sill);
      Joins.record(p, name, q, axis, datum + (flags.sill || 0), height, front, room, flags);
    }
    p.close(r); p.mask.push([r, 0]);
    air(back, roof, rise);
    if (start) p.air(lobby, datum, datum + roof, front);
    if (kind === 'row') {
      const count = draw(2, Math.min(5, Math.floor((length - 6) / 7)));
      const pitch = Math.floor((length - 6) / count), gap = draw(2, Math.min(5, pitch - 5));
      for (let i = 0; i < count; i++) {
        const x = 3 + i * pitch;
        opening(kind, box(x, start, x + pitch - gap, end));
      }
      return;
    }
    const x = kind === 'wallEnd' ? 2 : draw(4, length - width - 4);
    if (rise || kind === 'squeeze') {
      const q = box(x, 0, x + width, end), h = datum + roof + rise;
      if (stepped) {
        // Keep the first riser inside the room. A descending shoulder
        // can otherwise hit a low wing ceiling while still two treads up.
        const run = kind === 'landing' ? 2 + Math.ceil(rise / 135) : end;
        const flight = box(x, 2, x + width, run), dir = (reverse ? '-' : '') + axis;
        p.air(box(x, 0, x + width, 2), datum, h, room);
        p.ops.push(b => b.stairs(flight, { axis: dir, floor: datum, rise, going: 1, ceiling: h, zone: room }));
        if (run < end) p.air(box(x, run, x + width, end), datum + rise, h, room);
      } else if (rise) {
        const a = at(x, 0), delta = reverse ? -rise : rise;
        p.air(q, S.plane(a.x, a.z, datum, axis === 'x' ? delta : 0, axis === 'z' ? delta : 0, end), h, room);
      } else {
        const low = draw(12, 15) * 100;
        air(box(x, 0, x + width, 4), roof);
        const passage = box(x, 4, x + width, end);
        air(passage, low);
        p.ops.push(b => b.solid(box(2, end, length - 2, end + 4), datum + low));
        Joins.record(p, kind, box(x, 4, x + width, end + 4), axis, datum, low, front, room);
        return;
      }
      Joins.record(p, kind, q, axis, datum, h - datum, front, room, { rise });
      // A long raised room with a single narrow stair reads as a blind
      // recess. Continue the carpet around the corner and step down out
      // of the farther end, leaving a level landing beside the first cut.
      const run = 2 + Math.ceil(rise / 135), right = x < (length - width) / 2;
      if (Math.max(x, length - x - width) >= run + 6) {
        const across = alongX ? 'x' : 'z';
        const exit = box(right ? length - run : 0, end, right ? length : run, depth - 2);
        const dir = (right ? '-' : '') + across;
        const flight = box(right ? length - run : 2, end, right ? length - 2 : run, depth - 2);
        p.close(exit);
        p.air(box(right ? length - 2 : 0, end, right ? length : 2, depth - 2), datum, h, room);
        p.ops.push(b => b.stairs(flight, { axis: dir, floor: datum, rise, going: 1, ceiling: h, zone: room }));
        Joins.record(p, 'splitSteps', exit, across, datum, h - datum, p.common, room, { rise });
      }
      return;
    }
    if (kind === 'dogleg') {
      const other = x < (length - width) / 2 ? length - width - 3 : 3;
      const cut = draw(2, wall - 6);
      air(box(x, 0, x + width, cut));
      opening(kind, box(Math.min(x, other), cut, Math.max(x, other) + width, cut + 4));
      air(box(other, cut + 4, other + width, end));
      return;
    }
    if (kind === 'throat') {
      // The cheeks run further into the approach than the wall itself.
      const projection = draw(4, end - 4);
      if (x > 6) air(box(0, 0, x - 2, projection));
      if (x + width < length - 6) air(box(x + width + 2, 0, length, projection));
    }
    const height = kind === 'lowSide' ? draw(12, 15) * 100 : roof;
    opening(kind, box(x, start, x + width, end), height, { door: leaf });
    if (kind === 'lowSide') {
      // The low ceiling belongs to both rooms, not to the thickness
      // of the wall. There is no high preview in this low bay.
      const apron = box(2, -4, length - 2, 0);
      if (p.info.section.spaces.some(s => s.floor === 'raisedWing' && overlap(s.rect, apron))) {
        p.air(apron, datum, datum + height);
      }
      p.ops.push(b => {
        b.solid(lobby, datum + height);
        b.solid(box(2, end, length - 2, end + 4), datum + height);
      });
    }
    if (deep || p.info.event !== 'walls' && draw(0, 2)) return;
    const preview = ['window', 'highSlit', 'floorSlit', 'hairline'].find(name => Joins.chance(p, draw, name));
    if (!preview) return;
    const [lo, hi] = x > (length - width) / 2 ? [4, x - 2] : [x + width + 2, length - 4];
    if (hi - lo < 4) return;
    const span = preview === 'hairline' ? 1 : draw(4, Math.min(hi - lo, 16));
    const offset = draw(lo, hi - span);
    const sill = preview === 'window' ? draw(780, 1110) : preview === 'highSlit' ? roof - draw(490, 810) : 0;
    const h = preview === 'window' ? draw(760, 1040) : preview === 'hairline' ? roof :
      preview === 'highSlit' ? draw(200, 400) : draw(250, 750);
    if (sill + h <= height) opening(preview, box(offset, start, offset + span, end), h, { sill, glass: preview === 'window', view: true });
  }
  function infill(p, recesses) {
    const draw = p.stream('district.infill'), grain = draw(0, 1);
    const join = p.stream('joins.frontages');
    const areaUnits = area(p.cell.bounds) / 200000, units = areaUnits * p.load;
    const wide = p.info.typology === 'openField';
    // A second order of mass fits between the bearing runs, before the
    // thin returns. Give the more compact pieces a private recess rather
    // than repeating the long banks along the spines.
    // The same building needs support in an empty wing. When there is
    // no continuous bearing, spend some of that mass on short, separated
    // pieces instead. They do not cast a full line across the open floor.
    const bearing = p.crossings.some(x => x.route.kind === 'bearing');
    const blocks = Math.round((wide ? 21 : 25) * units + (bearing ? 0 : 7 * areaUnits));
    const clearance = p.info.crowding >= 50 ? 4 : 7;
    for (let i = 0; i < blocks; i++) {
      const thick = 2 * draw(10, 19), length = 2 * draw(16, 30);
      const alongX = draw(0, 1);
      const r = p.place(draw, alongX ? length : thick, alongX ? thick : length, clearance, 52);
      if (!r) continue;
      p.taken.push(r);
      if (draw(0, 3) && draw(0, 99) >= p.info.crowding / 2) {
        p.close(r); p.mask.push([r, 0]); recesses(p, draw, r, alongX);
      } else if (join(1, 100) <= 38) frontage(p, join, r, alongX, length, thick);
      else p.wall(r);
    }
    // Shorter unpierced supports in the spaces between the wings. A
    // sparse field keeps fewer of them; a dense one approaches a comb.
    for (let i = 0; i < (23 + p.info.crowding / 4) * units; i++) {
      const r = p.place(draw, draw(6, 14) * 2, draw(6, 14) * 2, clearance, 60);
      if (!r) continue;
      p.taken.push(r);
      if (i % 4 === 1 && Math.min(D.width(r), D.depth(r)) >= 18) {
        p.close(r); p.mask.push([r, 0]);
        recesses(p, draw, r, D.width(r) >= D.depth(r));
      } else p.wall(r);
    }
    const n = Math.round((wide ? 8 : 15) * units);
    for (let i = 0; i < n; i++) {
      const horizontal = i < n / 2 ? !grain : draw(0, 1), thick = draw(0, 2) ? 2 : draw(3, 7) * 2;
      const a = run(p, draw, horizontal, thick, 54, draw(62, 146) * 2);
      if (!a) continue;
      p.taken.push(a.r); p.wall(a.r);
    }
  }
  return { bearing, divide, threshold, infill };
});
