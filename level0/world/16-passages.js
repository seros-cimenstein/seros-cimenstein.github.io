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
    const form = draw(0, 4), half = form === 4 ? 3 : 2;
    const near = form === 1 || form === 3 ? 4 : half;
    const far = form === 0 ? 4 : half;
    const gap = 2 * draw(3, 4);
    const front = 2 * draw(7, (depth - gap) / 2 - 7), back = front + gap;
    const a = draw(3, 4) * 2, b = draw(3, 4) * 2;
    const left = gate ? gate.width / 2 : draw(5, 9) * 2;
    const right = draw(5, 9) * 2;
    const inner = gate ? left : draw(3, 5) * 2, outer = draw(3, 5) * 2;
    const approach = box(-near, 0, near, front);
    const squeeze = box(-near, front, offset + far, back);
    const reveal = box(offset - far, back, offset + far, depth);
    const mouths = [box(-left, 0, inner, front - a), box(offset - outer, back + b, offset + right, depth)];
    // The last two metres hide the opposite floor. On the way in, let
    // the near cheek run on past the slot, so that a walk straight into
    // the room finds an opening, not the face of another solid block.
    let low;
    if (form === 0) { // vestibule projecting past the blinder
      mouths.push(box(-left, front - a, -6, front + gap + 4));
      mouths.push(box(-left, front - a, half, front - a + 2));
    } else if (form === 1) { // a lane which bends twice
      mouths.push(box(-left + 4, front - a, half, front - 4));
      mouths.push(box(offset - half, back + 4, offset + right - 4, back + b));
    } else if (form === 2) { // low side opening in a deep return
      low = box(10, front, offset - 10, back);
    } else if (form === 3) { // far corner of the pocket carries on
      mouths.push(box(offset + 6, front - 4, offset + right, back + b));
      mouths.push(box(offset - half, back + b - 2, offset + right, back + b));
    } // the fifth form keeps the two plain offsets in the thick mass
    const core = box(-left - 4, 0, offset + right + 4, depth);
    const span = draw(5, 7) * 2;
    const sights = [box(-span, -reach, span, 0), box(offset - span, depth, offset + span, depth + reach)];
    return { kind, core, approach, squeeze, reveal, mouths, sights, form, side, low,
      turn: at(offset - far, (front + back) / 2), hint: false,
      far: box(offset - 2, depth + reach - 6, offset + 2, depth + reach) };
  }

  function protect(p, sight) {
    p.taken.push(sight); p.open.add(sight);
    // A dropped ceiling already carved into the floor plate must not
    // obstruct a reserved view. Add headroom only in the free strip.
    p.air(sight, 550, 2100);
  }

  function build(p, t, mass = t.core) {
    p.close(mass); p.mask.push([mass, 0]); p.taken.push(mass);
    const a = p.zone(t.approach), b = p.zone(t.reveal);
    p.floor(t.approach, a, 0); p.floor(t.squeeze, p.zone(t.squeeze), 0); p.floor(t.reveal, b, 0);
    for (const [i, r] of t.mouths.entries()) p.floor(r, i ? b : a, 0);
    if (t.low) p.ops.push(b => b.solid(t.low, 1500, Infinity));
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
      cell.arrivals = cell.gates;
      cell.turns = [];
      cell.views = [];
      p.mouths = cell.gates.map(g => frame(g.x, g.z, opposite(g.side))
        .box(-g.width / 2 - 2, 0, g.width / 2 + 2, 12));
      return p;
    });
    const chosen = new Set(), fallback = [], linked = new Set();
    const internal = g => g.rx === region.rx && g.rz === region.rz;
    const key = g => g.x + ',' + g.z;
    const groups = plans.map((_, i) => i);
    function connect(i, j) {
      if (groups[i] === groups[j]) return false;
      const old = groups[j];
      for (let k = 0; k < groups.length; k++) if (groups[k] === old) groups[k] = groups[i];
      return true;
    }
    for (const p of plans) for (const g of p.info.gates) {
      const i = p.info.index, j = g.district;
      if (!internal(g) || j <= i) continue;
      const q = plans[j], draw = p.stream('gate.turn.' + key(g));
      if (Math.max(p.info.crowding, q.info.crowding) < 50) {
        chosen.add(key(g)); connect(i, j);
        continue;
      }
      // Each long separating mass should have just one way across. Keep
      // broad, straight gates as a last resort, not beside a hidden turn.
      const pair = i + ',' + j;
      if (linked.has(pair)) continue;
      fallback.push({ i, j, g });
      if (g.width < 16 || g.width > 40) continue;
      const first = draw(0, 1) ? p : q, sign = draw(0, 1) ? -1 : 1;
      owners: for (const host of [first, first === p ? q : p]) {
        const guest = host === p ? q : p;
        const gate = host === p ? g :
          q.info.gates.find(a => a.x === g.x && a.z === g.z && a.district === p.info.index);
        const side = opposite(gate.side), other = opposite(side);
        const half = Math.min(12, gate.width / 2);
        const reverse = frame(g.x, g.z, other).box(-half, 6, half, reach);
        if (!guest.clear(reverse)) continue;
        for (const hand of [sign, -sign]) {
          const depth = draw(20, 24) * 2;
          const t = turn(draw, g, side, hand, depth, draw(12, 19) * 2, 'gate', gate);
          const test = { ...D.grow(t.core, 4) };
          const axis = side[1];
          test[axis + (side[0] === '+' ? '0' : '1')] = g[axis] + (side[0] === '+' ? 6 : -6);
          if (!host.inside(test) || !host.free(test) || !host.clear(t.sights[1]) ||
            host.mouths.some((m, i) => host.info.gates[i] !== gate && overlap(test, m))) continue;
          t.sights[0] = frame(g.x, g.z, other).box(-half, 0, half, reach);
          host.cell.turns.push(t);
          host.taken.push(t.core, t.sights[1]);
          guest.cell.views.push(t.sights[0]); guest.taken.push(t.sights[0]);
          host.open.add(t.sights[1]); guest.open.add(t.sights[0]);
          chosen.add(key(g)); linked.add(pair); connect(i, j);
          break owners;
        }
      }
    }
    // Complete the connected graph without cutting short bypasses into
    // adjacent quarters. Both districts publish exactly the same gate.
    fallback.sort((a, b) => b.g.width - a.g.width);
    for (const { i, j, g } of fallback) if (connect(i, j)) chosen.add(key(g));
    for (const p of plans) p.cell.gates = p.cell.gates.filter(g => !internal(g) || chosen.has(key(g)));
  }

  function gates(p) {
    // A view following a street can finish on the other plate. The road
    // is already clear there; its later cheek walls must stop short too.
    for (const c of p.region.districts) if (c !== p.cell) {
      for (const t of c.streetTurns) for (const s of t.sights) {
        if (overlap(s, p.info.bounds)) { p.taken.push(s); p.open.add(s); }
      }
    }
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
      if (!D.contains(r, t.core) || !t.sights.every(p.clear)) continue;
      return t;
    }
    return null;
  }

  function streets(p) {
    // Widen the landing into the adjacent floor rather than trying to fit
    // two offset chambers AND both views within a 4 m street. The road
    // itself feeds the near corner and continues from the opposite one.
    if (p.cell.streetTurns) {
      for (const t of p.cell.streetTurns) build(p, { ...t });
      return;
    }
    p.cell.streetTurns = [];
    const { region } = p;
    const avoid = [D.grow(region.great, 8), ...region.shafts.map(s => D.grow(D.rect(s.x, s.z, s.x, s.z), 52))];
    if (region.home) avoid.push(region.home.bounds, ...region.home.waysOut.map(g => g.turn.core));
    const accepted = region.districts.flatMap(c => c.streetTurns || []);
    for (const road of region.lanes) for (const bend of road.bends) {
      const { x, z, side, hand, half } = bend;
      if (!overlap(road.rect, p.info.bounds) || bend.claimed) continue;
      const draw = p.fixed('street.' + x + '.' + z);
      if (!road.feeder && p.info.crowding < 35 && draw(0, 2)) continue;
      const offset = draw(6, 8) * 4;
      const f = frame(x, z, side, hand);
      for (let i = 0; i < 30; i++) {
        const shift = Math.ceil(i / 2) * (i % 2 ? -8 : 8);
        const u = [-offset / 2, -4, 4 - offset][i % 3];
        const depth = draw(20, 24) * 2;
        const t = turn(draw, f.at(u, shift), side, hand, depth, offset, 'street');
        const test = D.grow(t.core, 4);
        if (!p.inside(test) || p.taken.some(r => r !== road.rect && overlap(r, test)) ||
          accepted.some(a => a.sights.some(s => overlap(s, test)))) continue;
        // Where a sight crosses the district seam, both districts already
        // reserve the same continuous street. Keep its whole width free of
        // other turns, and do not borrow floor beyond the last real bay.
        const view = (centre, a, b) => f.box(Math.max(-half, centre - 10), a + shift,
          Math.min(half, centre + 10), b + shift);
        const views = [view(u, -reach, 0), view(u + offset, depth, depth + reach)];
        if (t.sights.some((s, j) => {
          if (p.clear(s)) return false;
          const v = views[j], c = D.middle(s);
          if (!D.contains(road.rect, v) || !D.contains(v, D.grow(D.rect(c.x, c.z, c.x, c.z), 2)) ||
            !D.contains(region.bounds, v) || avoid.some(a => overlap(a, v)) ||
            accepted.some(a => overlap(a.core, v))) return true;
          t.sights[j] = v;
          return false;
        })) continue;
        p.cell.streetTurns.push(t); accepted.push(t); bend.claimed = true;
        build(p, t);
        break;
      }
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

  // Carry the cheek into the arriving room. Its long edge leads right
  // into the opening rather than to a crack between two wall ends. The
  // short side ends earlier; the visitor can see into the next bay.
  function leads(p) {
    const draw = p.stream('passage.returns');
    function lead(sight, side, mouth) {
      const axis = side[1], u = axis === 'x' ? 'z' : 'x';
      const centre = D.middle(sight), half = (sight[u + '1'] - sight[u + '0']) / 2;
      centre[axis] = sight[axis + (side[0] === '+' ? '0' : '1')];
      const first = draw(0, 1) ? 1 : -1;
      for (const hand of [first, -first]) {
        const { box } = frame(centre.x, centre.z, side, hand);
        const edge = mouth[u + (hand > 0 ? '1' : '0')];
        const inner = Math.max(half, Math.abs(edge - centre[u]));
        const thick = 2 * draw(1, 3), deep = p.info.crowding >= 50;
        const start = deep ? 0 : 2 * draw(2, 5);
        const stop = start + 2 * (deep ? draw(14, 36) : draw(7, 20));
        for (let v = stop; v >= start + 12; v -= 6) {
          const outside = box(inner, Math.max(0, start - 4), inner + thick + 4, v + 4);
          if (!p.inside(outside) || !p.free(outside)) continue;
          const wall = box(inner, start, inner + thick, v);
          p.wall(wall); p.taken.push(wall);
          return;
        }
      }
    }
    for (const { route: t } of p.crossings) {
      if (t.kind !== 'gate') lead(t.sights[0], opposite(t.side), t.mouths[0]);
      lead(t.sights[1], t.side, t.mouths[1]);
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
