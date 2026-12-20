/* The crossing is the room, not an extra room beside the crossing. At a
   district boundary the only opening on the back of the mass is the shared
   gate. On a long line the mass straddles the entire clear strip. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./10-district.js') : root.WorldDistrict);
  root.WorldPassages = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (D) {
  const { frame, overlap, opposite } = D;

  function turn(p, draw, at, box, side, left, right, inlet, start, depth, external) {
    const form = draw(0, 4);
    const gap = 2 * (form === 1 ? draw(5, 7) : draw(3, 4));
    const outlet = form === 1 ? 6 : 4, rear = depth - draw(4, 6) * 2, front = rear - gap;
    const u = left + inlet / 2 + 4, exit = right - outlet - (external ? 4 : 10);
    const core = box(left, start, right, depth);
    const approach = box(u - inlet / 2, start, u + inlet / 2, front);
    const squeeze = box(u - inlet / 2, front, exit + outlet + 2, rear);
    const reveal = box(exit, rear, exit + outlet, depth);
    function open(r) { p.floor(r, p.zone(r), 0); }
    p.close(core); p.mask.push([core, 0]); p.taken.push(core);
    open(approach); open(squeeze); open(reveal);
    // The vestibule spreads back from a blinder, or the return cuts a
    // pocket into one side. Keep a solid cheek beyond both openings.
    if (form === 0 && front - start >= 10) open(box(u + inlet / 2, start + 2, exit - 4, front - 4));
    if (form === 2) open(box(u - inlet / 2, front - 4, u + inlet / 2 + 4, front));
    if (form === 3 && front - start >= 12) open(box(u + inlet / 2, start + 4, exit - 6, front));
    if (form === 4 && front - start >= 12) {
      const low = box(u - inlet / 2, start + 2, u + inlet / 2, front - 4);
      const h = draw(13, 15) * 100;
      p.ops.push(b => b.solid(low, h, Infinity));
    }
    // Use the otherwise solid back of some returns for a short blind
    // recess. It opens only onto the next floor, never into the through way.
    if (external && form !== 0 && form !== 3 && front - start >= 16) {
      const d = draw(6, Math.min(12, Math.floor((right - u - inlet / 2 - 6) / 2))) * 2;
      const low = start + 2, high = Math.min(front - 2, start + 24);
      const room = box(right - d, low, right - 2, high);
      const id = p.zone(room);
      const v = low + draw(1, (high - low) / 2 - 3) * 2;
      p.floor(room, id); p.floor(box(right - 2, v, right, v + 4), id);
    }
    const route = { approach, squeeze, reveal, turn: at(exit, (front + rear) / 2), side,
      far: box(exit, depth + 118, exit + outlet, depth + 122), hint: false, form };
    if (external) route.gate = external;
    p.crossings.push({ route, sight: box(exit, depth, exit + outlet, depth + 122) });
    return route;
  }

  function gates(p) {
    const draw = p.stream('threshold.room');
    const arrivals = p.info.gates.map(g => frame(g.x, g.z, opposite(g.side))
      .box(-g.width / 2, 0, g.width / 2, p.setback + 5));
    for (const [i, g] of p.info.gates.entries()) {
      if (!g.throat) continue;
      const side = opposite(g.side), first = draw(0, 1) ? 1 : -1;
      for (const hand of [first, -first]) {
        const { at, box } = frame(g.x, g.z, side, hand);
        const left = -g.width / 2 - 4, right = 2 * draw(15, 23) + g.width / 2;
        const depth = p.setback + 2 * draw(18, 24);
        const test = box(left - 4, p.setback, right + 4, depth + 5);
        if (!p.inside(test) || !p.free(test) || arrivals.some((r, j) => i !== j && overlap(test, r))) continue;
        turn(p, draw, at, box, side, left, right, g.width, p.setback, depth, g);
        break;
      }
    }
    p.taken.push(...arrivals);
  }

  // A station inside a district can take the wide chamber. A station
  // crossing two owners has to stay within the shared strip. In that case
  // mirror a pair of returns, with the only gap on opposite sides.
  function streets(p) {
    for (const road of p.region.lanes) for (const bend of road.bends) {
      const { x, z, side, hand, depth, half } = bend;
      const { at, box } = frame(x, z, side, hand);
      const core = box(-half, 0, half, depth);
      if (!overlap(core, p.info.bounds)) continue;
      const wide = Math.max(half + 6, 20), outer = half + 4;
      const test = box(-wide - 4, -12, outer + 4, depth + 12);
      if (p.inside(test) && !p.taken.some(a => a !== road.rect && overlap(a, test))) {
        const draw = p.stream('street.bend.' + x + '.' + z);
        const t = turn(p, draw, at, box, side, -wide, outer, 6, 0, depth);
        // The opening faces the walkable strip, not a dead shoulder.
        const landing = box(-wide + 2, -8, half, 0);
        p.taken.push(landing); p.close(landing); p.floor(landing, p.zone(landing), 0);
        p.wall(box(-wide, -10, -wide + 2, 0));
        p.wall(box(half, -10, outer, 0));
        // Wrap each mouth into its lane. Offsetting the two sides leaves
        // different views into the floor at either end, not a parallel
        // service strip beside a bend that lets one walk straight past it.
        for (const sign of [-1, 1]) {
          const a = sign < 0 ? -wide + 2 : half;
          const w = draw(1, 3) * 2;
          const target = draw(22, 43) * 2;
          let end = 10;
          for (let k = 12; k <= target; k += 2) {
            const test = box(a - 4, -k - 4, a + w + 4, -10);
            if (!p.inside(test) || p.taken.some(r => r !== road.rect && overlap(r, test))) break;
            end = k;
          }
          const wing = box(a - 2, -end, a + w, -8);
          p.wall(wing); p.taken.push(wing);
        }
        t.street = true;
      } else {
        p.wall(box(-half + 6, 0, half, 6));
        p.wall(box(-half, depth - 8, half - 6, depth));
        if (p.inside(D.grow(core, 6))) {
          p.wall(box(-half, -4, -half + 2, depth));
          p.wall(box(half - 2, 0, half, depth + 4));
        }
      }
    }
  }

  // Return from the blind side of a landing towards the next bend.
  // Leave a route out at the crossing, not a gap parallel to the bend.
  // The two cheeks broaden and thin independently. They end at a gate
  // or a real port, and dissolve as the walk reaches the landmark.
  function approaches(p) {
    if (!p.region.home) return;
    const draw = p.stream('avenue.returns');
    for (const road of p.region.lanes) {
      const { rect: r, axis, feeder, bends } = road;
      if (!overlap(r, p.info.bounds)) continue;
      const other = axis === 'x' ? 'z' : 'x';
      const side = road.side || (p.region.site[axis] < 0 ? '-' : '+') + axis;
      const sign = side[0] === '-' ? -1 : 1;
      const start = r[axis + (sign < 0 ? '1' : '0')];
      const half = (r[other + '1'] - r[other + '0']) / 2;
      const centre = r[other + '0'] + half;
      const a = { [axis]: start, [other]: centre };
      let length = r[axis + '1'] - r[axis + '0'];
      if (!feeder) length = Math.min(length, (p.region.site[axis] - start) * sign - 104);
      length = D.even(length);
      for (const hand of [-1, 1]) {
        const { box } = frame(a.x, a.z, side, hand);
        const first = p.walls.length;
        for (let v = 0; v < length;) {
          const d = 2 * draw(1, half >= 10 ? 3 : 2), end = Math.min(v + draw(38, 61) * 2, length);
          let lo;
          for (let u = v; u <= end; u += 2) {
            const test = box(half - d, u, half, u + 2);
            if (u + 2 <= end && p.inside(test) && !p.taken.some(a => a !== r && overlap(a, test))
              && !bends.some(t => {
                const s = (t[axis] - start) * sign;
                return u >= s - 10 && u < s + t.depth + 8;
              })) lo ??= u;
            else if (lo != null) {
              if (u - lo >= 8) p.wall(box(half - d, lo, half, u));
              lo = null;
            }
          }
          v = end;
        }
        // A strip squeezed against the district edge can lose its last
        // access. Shorten from the far end until a metre-wide route stays.
        while (p.walls.length > first && !D.connected(p)) {
          p.walls.pop(); p.mask.pop();
        }
      }
    }
  }

  function reserve(p) {
    for (const { route, sight } of p.crossings) {
      if (route.street || p.inside(sight) && p.free(sight)) {
        p.reveals.push(route); p.taken.push(sight);
      }
    }
    p.info.passages = p.crossings.map(({ route }) => ({ approach: route.approach, squeeze: route.squeeze,
      reveal: route.reveal, turn: route.turn, side: route.side, form: route.form, street: !!route.street }));
  }
  return { gates, streets, approaches, reserve };
});
