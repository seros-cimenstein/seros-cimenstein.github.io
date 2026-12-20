/* Reserve two real views BEFORE making a turn. Local v runs through the
   bearing mass, u across it. The short rooms flare towards the floor at
   both mouths; the two inside cheeks screen one view from the other. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./10-district.js') : root.WorldDistrict);
  root.WorldPassages = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (D) {
  const { frame, overlap, opposite } = D;

  const reach = 128; // beyond each mouth, not from the middle of the mass

  function turn(draw, origin, side, hand, depth, offset, kind, gate) {
    const { at, box } = frame(origin.x, origin.z, side, hand);
    const form = draw(0, 4), w = form % 2 ? 4 : 6, half = w / 2;
    const gap = 2 * draw(3, 4);
    const front = 2 * draw(7, (depth - gap) / 2 - 7), back = front + gap;
    const a = draw(3, 4) * 2, b = draw(3, 4) * 2;
    const left = gate ? gate.width / 2 : draw(6, 12) * 2;
    const right = draw(6, 12) * 2;
    const inner = gate ? left : draw(2, 4) * 2, outer = draw(2, 4) * 2;
    const approach = box(-half, 0, half, front);
    const squeeze = box(-half, front, offset + half, back);
    const reveal = box(offset - half, back, offset + half, depth);
    const mouths = [box(-left, 0, inner, front - a), box(offset - outer, back + b, offset + right, depth)];
    // Step one return back or take a second bite out of its cheek.
    // The view itself always stays behind the last square wall end.
    if (form === 0 || form === 3) mouths.push(box(-left + 4, front - a, half, front - a + 2));
    if (form === 2 || form === 3) mouths.push(box(offset - half, back + b - 2, offset + right - 4, back + b));
    if (form === 4) mouths.push(box(-left + 6, front - a, half, front - 4));
    const core = box(-left - 4, 0, offset + right + 4, depth);
    const span = draw(6, 9) * 2;
    const sights = [box(-span, -reach, span, 0), box(offset - span, depth, offset + span, depth + reach)];
    return { kind, core, approach, squeeze, reveal, mouths, sights, form, side,
      turn: at(offset - half, (front + back) / 2), hint: false,
      far: box(offset - 2, depth + reach - 6, offset + 2, depth + reach) };
  }

  function protect(p, sight) {
    p.taken.push(sight);
    // A dropped ceiling already carved into the floor plate must not
    // obstruct a reserved view. Add headroom only in the free strip.
    p.air(sight, 550, 2100);
  }

  function build(p, t, mass = t.core) {
    p.close(mass); p.mask.push([mass, 0]); p.taken.push(mass);
    const a = p.zone(t.approach), b = p.zone(t.reveal);
    p.floor(t.approach, a, 0); p.floor(t.squeeze, p.zone(t.squeeze), 0); p.floor(t.reveal, b, 0);
    for (const [i, r] of t.mouths.entries()) p.floor(r, i ? b : a, 0);
    const [near, far] = t.sights;
    if (t.kind !== 'gate') protect(p, near);
    protect(p, far);
    p.branch(t, far);
    p.reveals.push(t);
    p.crossings.push({ route: t });
  }

  // Name one owner per gate. The neighbour reserves the *other* view,
  // never another turn back-to-back. Test against both districts' real
  // pads, gate mouths, catalogue footprints, lanes and home reservations.
  // Cross-region gates remain plain; a gate never needs a neighbour build.
  function pairs(seed, region, prepare) {
    const plans = region.districts.map(cell => {
      const p = D.start(seed, region, cell, 0);
      prepare(p);
      cell.turns = [];
      cell.views = [];
      p.mouths = cell.gates.map(g => frame(g.x, g.z, opposite(g.side))
        .box(-g.width / 2 - 2, 0, g.width / 2 + 2, 12));
      return p;
    });
    for (const p of plans) for (const g of p.info.gates) {
      if (!g.throat || g.width < 16 || g.rx !== region.rx || g.rz !== region.rz || g.district <= p.info.index) continue;
      const q = plans[g.district], draw = p.stream('gate.turn.' + g.x + '.' + g.z);
      const first = draw(0, 1) ? p : q, sign = draw(0, 1) ? -1 : 1;
      owners: for (const host of [first, first === p ? q : p]) {
        const guest = host === p ? q : p;
        const gate = host === p ? g :
          q.info.gates.find(a => a.x === g.x && a.z === g.z && a.district === p.info.index);
        const side = opposite(gate.side), other = opposite(side);
        const half = Math.min(12, gate.width / 2);
        const reverse = frame(g.x, g.z, other).box(-half, 6, half, reach);
        if (!guest.inside(reverse) || !guest.free(reverse)) continue;
        for (const hand of [sign, -sign]) {
          const depth = draw(20, 24) * 2;
          const t = turn(draw, g, side, hand, depth, draw(12, 19) * 2, 'gate', gate);
          const test = { ...D.grow(t.core, 4) };
          const axis = side[1];
          test[axis + (side[0] === '+' ? '0' : '1')] = g[axis] + (side[0] === '+' ? 6 : -6);
          if (!host.inside(test) || !host.free(test) || !host.fits(t.sights[1], 2) ||
            host.mouths.some((m, i) => host.info.gates[i] !== gate && overlap(test, m))) continue;
          t.sights[0] = frame(g.x, g.z, other).box(-half, 0, half, reach);
          host.cell.turns.push(t);
          host.taken.push(t.core, t.sights[1]);
          guest.cell.views.push(t.sights[0]); guest.taken.push(t.sights[0]);
          break owners;
        }
      }
    }
  }

  function gates(p) {
    for (const r of p.cell.views) protect(p, r);
    for (const t of p.cell.turns) build(p, { ...t });
    for (const g of p.info.gates) p.taken.push(frame(g.x, g.z, opposite(g.side))
      .box(-g.width / 2, 0, g.width / 2, p.setback + 5));
  }

  // Slide along a thick piece of wall. A plain gap is preferable to a
  // dogleg towards a post or into another blind alley. The two reserves
  // include a wide central approach as well as the 32 m of clear floor.
  function through(p, draw, side, r, length, thick, kind) {
    const axis = side[1], along = axis === 'x' ? 'z' : 'x';
    const v = r[axis + (side[0] === '+' ? '0' : '1')];
    const start = r[along + '0'], hand = draw(0, 1) ? 1 : -1;
    const offset = 2 * draw(12, Math.min(20, length / 2 - 18));
    const steps = (length - offset - 32) / 2;
    const first = draw(0, steps);
    for (let i = 0; i <= steps; i += 2) {
      const u = start + 16 + (hand < 0 ? offset : 0) + 2 * ((first + i) % (steps + 1));
      const t = turn(draw, { [axis]: v, [along]: u }, side, hand, thick, offset, kind);
      if (!D.contains(r, t.core) || !t.sights.every(s => p.inside(s) && p.free(s))) continue;
      return t;
    }
    return null;
  }

  function streets(p) {
    for (const road of p.region.lanes) for (const bend of road.bends) {
      const { x, z, side, hand, depth, half } = bend;
      if (!overlap(road.rect, p.info.bounds)) continue;
      const draw = p.stream('street.' + x + '.' + z);
      const offset = 2 * Math.min(half - 4, 15);
      if (offset < 16 || p.info.crowding < 32) continue;
      const pos = frame(x, z, side, hand).at(-offset / 2, 0);
      const t = turn(draw, pos, side, hand, Math.max(40, depth), offset, 'street');
      const test = D.grow(t.core, 5);
      if (![test, ...t.sights].every(b => p.inside(b) && !p.taken.some(r => r !== road.rect && overlap(r, b)))) continue;
      build(p, t);
    }
  }

  // Find real openings across both layers of an avenue's edge *before*
  // either layer goes in. A gap in one wall with another wall behind it
  // reads as a dead end. Alternate shoulders along the passage, allowing
  // an exit into the broad plate on either side of a district boundary.
  function outlets(p) {
    const draw = p.stream('avenue.outlets');
    for (const { rect: r, axis } of p.region.lanes) {
      const u = axis === 'x' ? 'z' : 'x';
      if (!overlap(r, p.info.bounds)) continue;
      let hand = draw(0, 1);
      const stop = Math.min(r[axis + '1'], p.info.bounds[axis + '1']);
      const start = Math.max(r[axis + '0'], p.info.bounds[axis + '0']);
      for (let v = start + draw(16, 27) * 2; v + 12 < stop;) {
        const length = draw(4, 7) * 2;
        let opened = false;
        for (const k of [hand, 1 - hand]) {
          const edge = r[u + k], reach = draw(17, 29) * 2;
          const landing = { [axis + '0']: v, [axis + '1']: v + length,
            [u + '0']: edge - (k ? 6 : reach), [u + '1']: edge + (k ? reach : 6) };
          if (!p.inside(landing) || p.taken.some(a => a !== r && overlap(a, landing))) continue;
          p.taken.push(landing);
          opened = true; hand = 1 - k;
          break;
        }
        v += opened ? draw(35, 48) * 2 : 12;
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
      if (road.port || !overlap(r, p.info.bounds)) continue;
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
        const towards = (D.middle(p.region.great)[other] - centre) * hand > 0;
        const preview = D.grow(p.region.great, 384);
        const first = p.walls.length;
        for (let v = 0; v < length;) {
          const d = 2 * draw(1, half >= 10 ? 3 : 2), end = Math.min(v + draw(29, 43) * 2, length);
          let lo;
          for (let u = v; u <= end; u += 2) {
            const test = box(half - d, u, half, u + 2);
            if (u + 2 <= end && !(towards && overlap(preview, test)) &&
              p.inside(test) && !p.taken.some(a => a !== r && overlap(a, test))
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

  // A wall end in the shared room carries one side of the mouth into
  // the floor. It gives the approach a visible depth of its own, unlike
  // the numerous dead-end side pockets cut flush with a core. Never put
  // two rails around the walk or occupy either of the promised views.
  function leads(p) {
    const draw = p.stream('passage.returns');
    function lead(sight, side) {
      const axis = side[1], u = axis === 'x' ? 'z' : 'x';
      const centre = D.middle(sight), half = (sight[u + '1'] - sight[u + '0']) / 2;
      centre[axis] = sight[axis + (side[0] === '+' ? '0' : '1')];
      const first = draw(0, 1) ? 1 : -1;
      for (const hand of [first, -first]) {
        const { box } = frame(centre.x, centre.z, side, hand);
        const inner = half + draw(0, 2) * 2, thick = 2 * draw(1, 3);
        const start = 2 * draw(2, 5), stop = start + 2 * draw(7, 20);
        const wall = box(inner, start, inner + thick, stop);
        const outside = box(inner, start - 4, inner + thick + 4, stop + 4);
        if (!p.inside(outside) || !p.free(outside)) continue;
        p.wall(wall); p.taken.push(wall);
        break;
      }
    }
    for (const { route: t } of p.crossings) {
      if (t.kind !== 'gate') lead(t.sights[0], opposite(t.side));
      lead(t.sights[1], t.side);
    }
  }
  function describe(p) {
    p.info.passages = p.crossings.map(({ route: t }) => ({
      approach: t.approach, squeeze: t.squeeze, reveal: t.reveal, turn: t.turn, side: t.side,
      form: t.form, street: t.kind === 'street', kind: t.kind, sights: t.sights
    }));
  }
  return { pairs, gates, streets, outlets, leads, approaches, through, build, describe };
});
