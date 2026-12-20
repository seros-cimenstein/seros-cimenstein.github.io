/* Broad bearing spines interrupted by an offset walk through the mass.
   Find the long free runs first, then let shorter ribs turn off them. A
   person going either way sees the near cheek of the opening until nearly
   abreast of it. The deeper lane beyond is part of the reservation. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./10-district.js') : root.WorldDistrict);
  root.WorldEnclosure = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (D) {
  const { area, frame, opposite, grow, overlap } = D;

  function through(p, draw, side, r, length, thick, recesses) {
    const horizontal = side[1] === 'z', reverse = side[0] === '-';
    const x = !horizontal && reverse ? r.x1 : r.x0, z = horizontal && reverse ? r.z1 : r.z0;
    const { box, at } = frame(x, z, side, draw(0, 1) ? 1 : -1);
    // Mirroring the two mouths about the run centre also changes which
    // end of the spine has room for a bank of shallow side rooms.
    const flip = at(2, 0)[horizontal ? 'x' : 'z'] < (horizontal ? x : z);
    const offset = flip ? -length : 0;
    const strip = (a, b, c, d) => box(offset + a, b, offset + c, d);
    const gap = 2 * draw(3, 5), aperture = 2 * draw(2, 3), inlet = 2 * draw(3, 5);
    const run = 2 * draw(14, 24);
    const left = 2 * draw(3, (length - run - aperture - 6) / 2), right = left + run;
    const back = thick - draw(4, 6) * 2, front = back - gap;
    const approach = strip(left, 0, left + inlet, front);
    const squeeze = strip(left, front, right + aperture, back);
    const reveal = strip(right, back, right + aperture, thick);
    p.close(r); p.mask.push([r, 0]); p.taken.push(r);
    for (const room of [approach, squeeze, reveal]) p.floor(room, p.zone(room));
    let start = 0, stop = length;
    // The mass reaches out along the chamber on one side or the other.
    // Don't close the passage or a neighbouring gate with the return.
    for (const [u, direction] of [[0, 1], [length, -1]]) {
      const d = draw(2, 9) * 2, n = draw(14, 59) * 2, a = Math.min(u, u + direction * d);
      const wing = draw(0, 1) ? strip(a, -n, a + d, 0) : strip(a, thick, a + d, thick + n);
      const test = grow(wing, 5);
      if (Math.min(left - 2, length - right - aperture - 2) >= d && p.inside(test) &&
        !p.taken.some(b => b !== r && overlap(b, test))) {
        p.wall(wing); p.taken.push(wing);
        if (u) stop -= d; else start += d;
      }
    }
    if (left - start >= 18) recesses(p, draw, strip(start, 0, left - 2, thick), horizontal);
    if (stop - right - aperture >= 18) recesses(p, draw, strip(right + aperture + 2, 0, stop, thick), horizontal);
    function vista(positive, u, w) {
      const v = positive ? thick : 0, sign = positive ? 1 : -1;
      let reach = 0;
      for (let j = 8; j <= 200; j += 8) {
        const zone = strip(u, v, u + w, v + sign * j);
        if (!p.inside(zone) || !p.free(zone)) break;
        reach = j;
      }
      if (reach < 120) return false;
      p.taken.push(strip(u, v, u + w, v + sign * reach));
      const corner = positive ? right : left + inlet;
      p.reveals.push({ approach: positive ? approach : reveal, squeeze, reveal: positive ? reveal : approach,
        turn: at(offset + corner, (front + back) / 2), side: positive ? side : opposite(side),
        far: strip(u, v + sign * (reach - 6), u + w, v + sign * reach), hint: false });
      return true;
    }
    if (p.reveals.length < 5 && !vista(true, right, aperture)) vista(false, left, inlet);
  }

  // One or two actual divisions of the shared floor. Start and end
  // against the enclosing mass: a person can get to the far space only
  // through the return or by leaving the district. The thin wings jog
  // every few bays rather than drawing a ruler line across the plan.
  function bearing(p, recesses) {
    const draw = p.stream('district.bearing');
    const gates = p.info.gates.map(g => frame(g.x, g.z, opposite(g.side))
      .box(-g.width / 2 - 5, 0, g.width / 2 + 5, p.setback + 10));
    const count = draw(1, 2);
    for (let k = 0; k < count; k++) {
      for (let i = 0; i < 64; i++) {
        const horizontal = draw(0, 1), pad = p.pads[draw(0, 1)];
        const side = horizontal ? '+z' : '+x';
        const length = horizontal ? D.width(pad) : p.pads[1].z1 - p.pads[0].z0;
        const span = horizontal ? D.depth(pad) : D.width(pad);
        const thick = draw(16, 22) * 2;
        if (span < thick + 96 || length < 220) continue;
        const start = 2 * draw(24, (span - thick) / 2 - 24);
        const { box } = frame(horizontal ? pad.x0 : pad.x0 + start,
          horizontal ? pad.z0 + start : p.pads[0].z0, side);
        const test = box(0, -6, length, thick + 6);
        if (!p.inside(test) || !p.free(test) || gates.some(r => overlap(test, r))) continue;
        const n = draw(44, 78) * 2;
        const left = draw(10, (length - n) / 2 - 10) * 2, right = left + n;
        if (draw(0, 2)) {
          through(p, draw, draw(0, 1) ? side : opposite(side), box(left, 0, right, thick), n, thick, recesses);
        } else {
          // Keep a broad opening between two offset free ends.
          const gap = draw(10, 26) * 2;
          const a = left + 2 * draw(4, (n - gap) / 2 - 4);
          p.wall(box(left, 0, a, thick)); p.wall(box(a + gap, 0, right, thick));
        }
        for (const [first, end] of [[0, left], [right, length]]) {
          let v = draw(0, thick / 2 - 5) * 2;
          for (let a = first; a < end;) {
            const b = Math.min(end, a + 2 * draw(22, 68));
            const w = draw(1, 5) * 2;
            p.wall(box(a, v, b, v + w));
            if (b < end) {
              const next = draw(0, thick / 2 - 5) * 2;
              p.wall(box(b - 2, Math.min(v, next), b, Math.max(v, next) + 2));
              v = next;
            }
            a = b;
          }
        }
        p.taken.push(box(0, 0, length, thick));
        break;
      }
    }
  }

  // Where a core is especially long, put the walk *inside* it. At both
  // ends a deep narrow approach turns towards a much longer cross-passage.
  // An opening in the flank of the long room breaks the symmetry and
  // admits traffic coming the other way across the floor.
  function crosswalk(p, draw, r, alongX, length, thick, recesses) {
    const side = alongX ? '+z' : '+x';
    const { at, box } = frame(r.x0, r.z0, side);
    const w = draw(2, 3) * 2, gap = draw(4, 7) * 2;
    const stop = length - 6, centre = 2 * Math.floor((thick - gap) / 4);
    const offset = draw(2, 4) * 2;
    const a = box(offset, 0, offset + w, centre);
    const b = box(stop - w, centre + gap, stop, thick);
    const lane = box(offset, centre, stop, centre + gap);
    const door = draw(5, 10) * 2;
    const u = 2 * draw(19, (stop - door - 30) / 2);
    const opening = box(u, 0, u + door, centre);
    p.close(r); p.mask.push([r, 0]); p.taken.push(r);
    for (const room of [a, b, lane, opening]) p.floor(room, p.zone(room));
    recesses(p, draw, box(u + door + 2, 0, stop - 2, centre - 2), alongX, 0);
    recesses(p, draw, box(offset + 2, centre + gap + 2, stop - w - 2, thick), alongX, 1);
    const axis = alongX ? 'x' : 'z';
    p.reveals.push({ approach: a, squeeze: box(offset, centre - 6, offset + w, centre),
      reveal: lane, turn: at(offset + w, centre), side: '+' + axis, far: b, hint: false });
    p.reveals.push({ approach: b, squeeze: box(stop - w, centre + gap, stop, centre + gap + 6),
      reveal: lane, turn: at(stop - w, centre + gap), side: '-' + axis, far: a, hint: false });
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
  function threshold(p, recesses) {
    const draw = p.stream('district.thresholds');
    for (const g of p.info.gates) {
      if (draw(0, 4) === 0) continue;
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
        if (w >= 32 && u - edge >= 80) {
          through(p, draw, side, r, u - edge, w, recesses);
          break;
        }
        p.taken.push(r); p.wall(r);
        // A short return at the outer cheek breaks the view along the
        // seam without ever narrowing the actual opening at the seam.
        const cheek = box(edge, start, -half, start + deep);
        if (p.inside(cheek) && p.free(cheek)) { p.taken.push(cheek); p.wall(cheek); }
        break;
      }
    }
  }
  function divide(p, recesses) {
    const draw = p.stream('district.spines'), grain = draw(0, 1);
    const units = area(p.cell.bounds) / 200000;
    const wide = p.info.typology === 'openField';
    const count = Math.round((wide ? 7 : 10) * units);
    for (let i = 0; i < count; i++) {
      const horizontal = i % 3 === 0 ? grain : draw(0, 1);
      const side = (draw(0, 1) ? '+' : '-') + (horizontal ? 'z' : 'x');
      const thick = draw(16, 24) * 2;
      const a = run(p, draw, horizontal, thick, 80, draw(87, 146) * 2);
      if (!a) continue;
      if (a.length >= 152 && thick >= 40 && p.reveals.length < 3 && draw(0, 1)) {
        crosswalk(p, draw, a.r, horizontal, a.length, thick, recesses);
      } else through(p, draw, side, a.r, a.length, thick, recesses);
    }
    // A second order of mass fits between the bearing runs, before the
    // thin returns. Give the more compact pieces a private recess rather
    // than repeating the long banks along the spines.
    const blocks = Math.round((wide ? 17 : 21) * units);
    for (let i = 0; i < blocks; i++) {
      const thick = 2 * draw(10, 19), length = 2 * draw(16, 30);
      const alongX = draw(0, 1);
      const r = p.place(draw, alongX ? length : thick, alongX ? thick : length, 5, 42);
      if (!r) continue;
      p.taken.push(r);
      if (draw(0, 3)) {
        p.close(r); p.mask.push([r, 0]); recesses(p, draw, r, alongX);
      } else p.wall(r);
    }
    // Shorter unpierced supports in the spaces between the wings. A
    // sparse field keeps fewer of them; a dense one approaches a comb.
    for (let i = 0; i < (23 + p.info.crowding / 6) * units; i++) {
      const r = p.place(draw, draw(6, 14) * 2, draw(6, 14) * 2, 5, 32);
      if (!r) continue;
      p.taken.push(r);
      if (i % 3 && Math.min(D.width(r), D.depth(r)) >= 18) {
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
  return { bearing, divide, threshold };
});
