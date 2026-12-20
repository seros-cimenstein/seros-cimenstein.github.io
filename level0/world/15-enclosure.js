/* Broad bearing spines interrupted by an offset walk through the mass.
   Find the long free runs first, then let shorter ribs turn off them. A
   person going either way sees the near cheek of the opening until nearly
   abreast of it. The deeper lane beyond is part of the reservation. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./10-district.js') : root.WorldDistrict,
    node ? require('./16-passages.js') : root.WorldPassages);
  root.WorldEnclosure = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (D, Passages) {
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
    const target = Math.round(units * 4);
    for (let i = 0, n = 0; n < target && i < target * 80; i++) {
      const side = D.sides[draw(0, 3)], axis = side[1], u = axis === 'x' ? 'z' : 'x';
      const thick = 2 * draw(20, 26), len = draw(42, 54) * 2;
      const lo = b[axis + '0'] + 130, hi = b[axis + '1'] - 130 - thick;
      if (lo > hi) continue;
      const v = lo + 2 * draw(0, (hi - lo) / 2);
      const a = b[u + '0'] + 2 * draw(4, (b[u + '1'] - b[u + '0'] - len) / 2 - 4);
      const r = { [axis + '0']: v, [axis + '1']: v + thick, [u + '0']: a, [u + '1']: a + len };
      if (!p.fits(r, 5)) continue;
      const t = Passages.through(p, draw, side, r, len, thick, 'spine');
      if (!t) continue;
      for (const sign of [-1, 1]) {
        const key = u + (sign === 1 ? '1' : '0'), limit = draw(3, 17);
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
    const draw = p.stream('district.spines'), grain = draw(0, 1);
    const units = area(p.cell.bounds) / 200000 * p.load;
    const wide = p.info.typology === 'openField';
    if (p.info.crowding >= 50) partitions(p, draw, units, recesses);
    const count = Math.round((wide ? 2 : 3) * units);
    for (let i = 0; i < count; i++) {
      const horizontal = i % 3 === 0 ? grain : draw(0, 1);
      const side = (draw(0, 1) ? '+' : '-') + (horizontal ? 'z' : 'x');
      const thick = draw(20, 24) * 2;
      const a = run(p, draw, horizontal, thick, 80, draw(87, 146) * 2);
      if (!a) continue;
      through(p, draw, side, a.r, a.length, thick, recesses);
    }
  }
  function infill(p, recesses) {
    const draw = p.stream('district.infill'), grain = draw(0, 1);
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
      } else p.wall(r);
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
