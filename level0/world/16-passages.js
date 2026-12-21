/* Reserve two real views BEFORE making a turn. Local v runs through the
   bearing mass, u across it. The short rooms flare towards the floor at
   both mouths; the two inside cheeks screen one view from the other. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./10-district.js') : root.WorldDistrict,
    node ? require('./40-joins.js') : root.WorldJoins,
    node ? require('./05-kinds.js') : root.WorldKinds);
  root.WorldPassages = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (D, Joins, { FLOOR }) {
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
      const apron = Math.min(10, Math.floor((offset - 8) / 2));
      low = box(apron, front, offset - apron, back);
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
    const axis = t.side[1] === 'x' ? 'z' : 'x';
    if (!t.low) Joins.record(p, 'dogleg', t.squeeze, axis, 0, 2600, a, b);
    else {
      const h = p.fixed(`joins.low.${t.low.x0}.${t.low.z0}`)(12, 15) * 100;
      p.ops.push(b => b.solid(t.low, h, Infinity));
      Joins.record(p, 'lowSide', t.low, axis, 0, h, a, b);
    }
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
    for (const g of p.info.gates) {
      const { box } = frame(g.x, g.z, opposite(g.side));
      const half = g.width / 2;
      // A gate with a protected reveal keeps its two deep sight lines.
      // At a plain change of finish, shape the cheeks on this side only;
      // both districts must still agree on the full opening at the seam.
      if (p.look.id && (g.rx !== p.region.rx || g.rz !== p.region.rz || p.look.id !== p.region.districts[g.district].look)) {
        const kind = p.look.edgeJoin, start = p.setback + 6;
        const end = start + (kind === 'throat' || kind === 'narrowLane' ? 22 : 10);
        const width = Math.min(half, p.look.dials.corridorQ / 2);
        const pad = box(-half - 4, start - 4, half + 4, end + 4);
        if (p.inside(pad) && p.free(pad)) {
          p.taken.push(pad); p.close(pad); p.air(pad, 0, 2600);
          const opening = (a, b) => Joins.record(p, kind, box(a, start, b, end),
            g.side[1], 0, 2600, p.common, p.common);
          const pier = (a, b, u = start, v = end) => p.wall(box(a, u, b, v));
          if (kind === 'row') {
            pier(-2, 2);
            opening(-half, -2); opening(2, half);
          } else if (kind === 'dogleg') {
            pier(-half, 1, start, start + 2);
            pier(-1, half, end - 2, end);
            Joins.record(p, kind, box(-half, start + 2, half, end - 2),
              g.side[1] === 'x' ? 'z' : 'x', 0, 2600, p.common, p.common);
          } else {
            const w = kind === 'broad' || kind === 'wallEnd' ? half : width;
            pier(-half - 2, -w);
            if (kind !== 'wallEnd') pier(w, half + 2);
            opening(-w, w);
          }
        }
      }
      p.taken.push(box(-half, 0, half, p.setback + 5));
    }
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
    const finish = p.stream('joins.carpet');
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
          // Past the cheek, a differently worn run of carpet can carry on
          // where the wall itself stopped. No step or threshold strip.
          if (Joins.chance(p, finish, 'finish')) {
            const patch = { ...landing, [u + (1 - k)]: edge };
            const room = p.zone(patch, undefined, FLOOR.FELT), y = p.info.datum;
            p.close(patch); p.air(patch, y, y + 2600, room);
            Joins.record(p, 'finish', patch, u, y, 2600, p.common, room);
          }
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

  // A stair cut into the shoulder of a long run continues into a room
  // *under* the ordinary carpet. Sometimes a second, smaller opening
  // looks into that room before the stair comes into view. The two rims
  // belong to this district; do not borrow a landing over a plate seam.
  function underwalk(p, frame, axis, width, run, pitch, depth, tail, draw) {
    const { at, box } = frame, across = axis === 'x' ? 'z' : 'x';
    const high = p.info.datum, low = high - pitch, roof = high + 2600;
    const last = depth + run, bay = box(0, -tail, width, last + 4);
    // Fit the apron to the half-metre seams of the old ceiling wings.
    // Otherwise a low wing can leave a single q of soffit against a road.
    bay.x0 = D.even(bay.x0); bay.x1 = -D.even(-bay.x1);
    bay.z0 = D.even(bay.z0); bay.z1 = -D.even(-bay.z1);
    const chamber = box(0, -tail, width, depth);
    const hole = box(2, 0, width - 2, last), flight = box(2, depth, width - 2, last);
    const room = p.zone(chamber), steps = p.zone(flight, undefined, FLOOR.STAIR);
    (p.sunken ??= []).push({ rect: bay, room: chamber, axis, low });
    const centre = Math.floor(width / 2);
    const dir = at(0, 0)[axis] > at(0, 1)[axis] ? '-' + axis : axis;
    p.storey(-1);
    p.taken.push(bay); p.mask.push([hole, 0]);
    p.close(bay); p.air(bay, high, roof);
    p.air(chamber, low, high - draw(510, 740), room);
    p.close(hole); p.air(box(2, 0, width - 2, depth), low, roof, room);
    p.ops.push(b => b.stairs(flight, { axis: dir, floor: low, rise: pitch, going: 1, ceiling: roof, zone: steps }));
    Joins.record(p, 'stair', flight, axis, low, roof - low, room, p.common, {
      approach: { ...at(centre, depth - 3), y: low }, landing: { ...at(centre, last + 3), y: high },
      treads: { rect: flight, axis: dir, low, high, going: 1, both: true }
    });
    const height = draw(92, 107) * 10;
    const rail = (r, normal) => Joins.record(p, 'overlook', r, normal, high, height,
      p.common, p.common, { rail: true });
    function rim(first, end, stair) {
      const r = box(2, first, width - 2, stair ? depth : end);
      Joins.record(p, 'overlook', r, axis, low, roof - low, p.common, room, { view: true });
      rail(box(1, first, 2, end), across);
      rail(box(width - 2, first, width - 1, end), across);
      rail(box(2, first - 1, width - 2, first), axis);
      if (!stair) rail(box(2, end, width - 2, end + 1), axis);
    }
    rim(0, last, true);
    if (tail >= 19 && Joins.chance(p, draw, 'overlook')) {
      const first = -tail + 3, end = -draw(5, 8);
      const preview = box(2, first, width - 2, end);
      p.mask.push([preview, 0]); p.air(preview, low, roof, room);
      rim(first, end, false);
    }
  }
  // A long arrival should not have all its changes of level hidden behind
  // the outer wall. Sink one edge of the reserved strip, keeping a straight
  // central walk and the axial view from the blind corner. On a long run
  // the first opening can be well away from the stair into the same room.
  function arrivals(p, midblock = false) {
    const draw = p.stream(midblock ? 'joins.midblock' : 'joins.arrival');
    const lanes = p.region.lanes.filter(l => !l.port).map(l => l.rect);
    const routes = midblock ? [] : p.crossings.flatMap(({ route: t }) => t.sights);
    let left = 2;
    for (const r of [...routes, ...lanes]) {
      if (!overlap(r, p.info.bounds)) continue;
      const axis = D.width(r) > D.depth(r) ? 'x' : 'z', u = axis === 'x' ? 'z' : 'x';
      const lo = Math.max(r[axis + '0'], p.info.bounds[axis + '0']) + 12;
      const hi = Math.min(r[axis + '1'], p.info.bounds[axis + '1']) - 12;
      // A pair at one end of a long avenue leaves the next hundred
      // metres blind. Give its middle another landing, but only if the
      // nearest lower room is still more than a full sight strip away.
      if (midblock && hi - lo < 3 * reach) continue;
      const width = Math.min(draw(10, midblock ? 12 : 14), D.even((r[u + '1'] - r[u + '0'] - 4) / 2));
      if (width < 10 || hi - lo < 64) continue;
      const pitch = draw(30, 36) * 100, run = Math.ceil(pitch / 140), depth = draw(12, 18);
      const n = Math.min(hi - lo, run + depth + (midblock ? draw(21, 32) : draw(32, 60))), tail = n - run - depth - 4;
      const side = draw(0, 1), reverse = draw(0, 1);
      const margin = midblock ? reach / 2 : 0, slack = hi - lo - n - 2 * margin;
      const start = draw(0, slack);
      let built = false;
      for (let i = 0; i <= slack && !built; i += midblock ? 4 : 12) for (const k of [side, 1 - side]) {
        const v = lo + margin + (start + i) % (slack + 1);
        const origin = { [axis]: v + (reverse ? n - tail : tail), [u]: r[u + k] };
        const f = frame(origin.x, origin.z, (reverse ? '-' : '+') + axis, k ? -1 : 1);
        const test = D.grow(f.box(0, -tail, width, n - tail), 2);
        if (!p.clear(test) || midblock && p.sunken?.some(b => overlap(D.grow(b.rect, reach), test))) continue;
        underwalk(p, f, axis, width, run, pitch, depth, tail, draw);
        built = true;
        break;
      }
      if (built && !--left) break;
    }
  }
  function shoulders(p) {
    if (p.info.section.calm) return;
    const draw = p.stream('joins.underwalk');
    let left = draw(2, 4);
    for (const road of p.open) {
      if (!overlap(road, p.info.bounds)) continue;
      const axis = D.width(road) > D.depth(road) ? 'x' : 'z', u = axis === 'x' ? 'z' : 'x';
      const lo = Math.max(road[axis + '0'], p.info.bounds[axis + '0']);
      const hi = Math.min(road[axis + '1'], p.info.bounds[axis + '1']);
      if (hi - lo < 48 || !Joins.chance(p, draw, 'gallery')) continue;
      const width = draw(10, 16), pitch = draw(2820, 3530), run = Math.ceil(pitch / 138);
      const depth = draw(9, 17), tail = Math.min(draw(8, 32), hi - lo - run - depth - 4);
      if (tail < 4) continue;
      const n = run + depth + tail + 4, sign = draw(0, 1) ? '+' : '-';
      const start = draw(0, hi - lo - n), first = draw(0, 1);
      // Prefer the outside. Within a wide avenue the shoulder can also
      // sit flush with one edge; preserve the whole central walk.
      const margin = road[u + '1'] - road[u + '0'];
      let built = false;
      for (const offset of [4, 0, -Math.min(width, Math.floor((margin - 12) / 2))]) {
        if (built || offset < 0 && !p.region.lanes.some(l => l.rect === road)) continue;
        for (let i = 0; i <= hi - lo - n && !built; i += 6) for (const side of [first, 1 - first]) {
          const hand = side ? 1 : -1, v = lo + (start + i) % (hi - lo - n + 1);
          const origin = { [axis]: v + (sign === '+' ? tail : n - tail), [u]: road[u + side] + hand * offset };
          const f = frame(origin.x, origin.z, sign + axis, hand), r = f.box(0, -tail, width, n - tail);
          const test = D.grow(r, 3);
          if (!p.inside(test) || p.taken.some(a => a !== road && overlap(a, test))) continue;
          underwalk(p, f, axis, width, run, pitch, depth, tail, draw);
          built = true;
          break;
        }
      }
      if (built && !--left) break;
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
    // The central walk on a reserved home arm crosses other streets.
    // Cut their stairwells beside that path, never into it.
    if (p.region.home) for (const walk of p.region.home.walks) {
      if (overlap(p.info.bounds, walk)) p.taken.push(walk);
    }
    arrivals(p);
    shoulders(p);
    if (p.info.typology === 'openField' && !p.info.section.calm) arrivals(p, true);
  }
  function describe(p) {
    p.info.passages = p.crossings.map(({ route: t }) => ({
      approach: t.approach, squeeze: t.squeeze, reveal: t.reveal, turn: t.turn, side: t.side,
      form: t.form, street: t.kind === 'street', kind: t.kind, sights: t.sights
    }));
  }
  return { pairs, gates, streets, outlets, leads, approaches, through, build, describe };
});
