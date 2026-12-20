/* Fit the catalogue's two-step plans into a shared floor. A structure owns
   its outer wall, a join doesn't: surround joins with a two-column casing.
   All coordinates exposed in describe are absolute except catalogue params. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  function optional(file) {
    try { require.resolve(file); } catch (e) { if (e.code === 'MODULE_NOT_FOUND') return null; throw e; }
    return require(file);
  }
  const api = factory(node ? require('./01-base.js') : root.WorldBase,
    node ? require('./10-district.js') : root.WorldDistrict,
    node ? require('./03-spans.js') : root.WorldSpans,
    node ? require('./05-kinds.js') : root.WorldKinds,
    node ? optional('./30-structures.js') : root.WorldStructures,
    node ? optional('./40-joins.js') : root.WorldJoins);
  root.WorldLevels = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function ({ BAND }, D, S, { FLOOR }, Structures, Joins) {
  const { rect, width, depth, grow, middle, frame } = D;
  function entry(plan, r, baseY) {
    const { kind, params, y0, y1, ports } = plan;
    return { kind, rect: r, baseY, y0: y0 + baseY, y1: y1 + baseY, params,
      ports: ports.map(a => ({ ...a, x: r.x0 + a.x, z: r.z0 + a.z, y: baseY + a.y })) };
  }

  // Extend the upper landing (or the room beneath the plaza) along the
  // outer wall. The flight is separate from the walk through the building.
  function terrace(p, r, a, draw) {
    const x = a.side.endsWith('x'), axis = x ? 'z' : 'x';
    const length = x ? depth(r) : width(r), pos = a[axis] - r[axis + '0'];
    const rise = Math.abs(a.y), run = Math.ceil(rise / draw(120, 150));
    const half = a.width / 2, landing = Math.max(half, 5) + 2;
    const towardEnd = length - pos > pos;
    const sign = (a.y < 0 && Math.min(pos, length - pos) > run + landing + 6) ? !towardEnd : towardEnd;
    const { box } = frame(a.x, a.z, a.side, sign ? 1 : -1);
    const w = draw(4, 6) * 2;
    const deck = box(-landing, 0, landing, w), flight = box(landing, 0, landing + run, w);
    const shell = box(-landing - 2, 0, landing + run, w + 2);
    const apron = box(landing + run, 0, landing + run + 6, w);
    const top = Math.max(0, a.y) + 2600;
    const room = p.zone(deck), steps = p.zone(flight, room + 1, FLOOR.STAIR);
    p.taken.push(grow(shell, 2), apron); p.mask.push([shell, 0]);
    p.close(shell);
    p.air(deck, a.y, a.y + Math.min(2600, a.height), room);
    p.ops.push(b => b.stairs(flight, { axis: (sign === (a.y < 0) ? '' : '-') + axis,
      floor: Math.min(a.y, 0), rise, going: 1, ceiling: top, zone: steps }));
    p.storey(Math.sign(a.y));
    return { deck, flight, apron };
  }

  function reserve(seed, site, cell) {
    const { kind, x, z } = site, shaft = kind === 'shaft';
    const { core } = cell;
    const maxW = shaft ? 88 : width(core) - 88, maxD = shaft ? 88 : depth(core) - 88;
    let plan;
    if (Structures) for (let salt = 0; salt <= 6; salt++) {
      plan = Structures.plan(kind, seed, { x, z, salt }, { minW: 0, minD: 0, maxW, maxD, storeys: 2 });
      if (!site.front || plan.ports.some(a => !a.y && a.side === site.front)) break;
    }
    const w = plan ? plan.w : maxW, d = plan ? plan.d : maxD;
    const left = Math.max(core.x0 + 44, Math.min(x - Math.floor(w / 2), core.x1 - 44 - w));
    const top = Math.max(core.z0 + 44, Math.min(z - Math.floor(d / 2), core.z1 - 44 - d));
    const r = rect(left, top, left + w, top + d);
    return { plan, r };
  }

  // Plan a shallow horizontal window band towards an *actual* ground-floor
  // port. It can line up through several walls; a gallery, a thick enough
  // jamb or a turn in the collar can still hide it. This is sight, not a
  // walkable route through the district or through the structure itself.
  function vistas(seed, region, Regions) {
    region.vistas = [];
    region.precincts = [];
    if (!Structures) return;
    const sites = [region.site, ...region.shafts].map(site => ({ site, cell: region.districts[site.district] }));
    for (let z = -1; z <= 1; z++) for (let x = -1; x <= 1; x++) {
      if (!x && !z) continue;
      const candidate = Regions.landmark(seed, region.rx + x, region.rz + z);
      if (D.overlap(region.bounds, grow(candidate.cell.bounds, 700))) sites.push(candidate);
    }
    for (const { site, cell } of sites) {
      const { plan, r } = reserve(seed, site, cell);
      if (site.kind !== 'shaft') region.precincts.push(r);
      for (const a of plan.ports) {
        if (a.y || a.role !== 'approach') continue;
        const { box } = frame(r.x0 + a.x, r.z0 + a.z, a.side);
        const half = Math.min(12, Math.floor(a.width / 2) + 2);
        // An oblique glance across an adjoining floor should catch the
        // landmark too. Splay in square steps, not a diagonal sawtooth.
        const shaft = site.kind === 'shaft', reach = shaft ? 224 : 368;
        const stride = shaft ? reach : 48;
        for (let v = 0; v < reach; v += stride) {
          const w = half + (shaft ? 4 : 16 * (v / stride + 1));
          const band = box(-w, v, w, Math.min(v + stride, reach));
          if (!D.overlap(region.bounds, band)) continue;
          region.vistas.push({ rect: band, axis: a.side[1], sill: 1120 + half * 10,
            head: Math.min(2020, a.height), clear: box(-half, v, half, Math.min(v + stride, reach)) });
        }
      }
    }
  }

  // The well is endless, the repeated landing isn't. Beyond the ordinary
  // storeys the wall opens onto a single-storey wing every few flights.
  // Reuse the shaft's real mouth positions so the two ladder wells, their
  // piers and the rail round the void can never be cut by the extension.
  function landings(p, item) {
    const { pitch, clear } = item.params, bandHeight = BAND * 250;
    const doors = [];
    for (const port of item.ports) {
      const { box } = frame(port.x, port.z, port.side);
      for (let d = 210; d >= 40; d -= 10) {
        const w = Math.min(44, Math.floor(d / 3));
        const field = box(-w, 0, w, d);
        if (!p.inside(grow(field, 4))) continue;
        doors.push({ box, w, d, half: port.width / 2 });
        break;
      }
    }
    if (!doors.length) return;
    const wing = p.zone(item.rect), stride = p.stream('shaft.wings')(3, 4);
    p.upper.push((b, band) => {
      const lo = Math.floor((band * bandHeight - 8000) / pitch);
      const hi = Math.floor((band + 1) * bandHeight / pitch);
      for (let i = lo; i <= hi; i++) {
        if (Math.abs(i) < 5 || i % stride) continue;
        const draw = p.stream('shaft.wing.' + i);
        const { box, w, d, half } = doors[draw(0, doors.length - 1)];
        const length = draw(Math.max(34, Math.floor(d / 2)), d);
        const left = draw(10, w), right = draw(11, w);
        const y = pitch * i, h = [2100, 2600, 4200, 6700][draw(0, 3)];
        b.carve(box(-half, -2, half, 0), y, y + Math.min(h, clear), wing);
        b.carve(box(-left, 0, right, length), y, y + h, wing);
        const step = draw(8, 16), wall = draw(2, 6);
        b.solid(box(-left, step, -4, step + wall), y, y + h);
        if (length > 60) {
          const v = draw(30, length - 16);
          b.solid(box(draw(-3, 6), v, right, v + draw(2, 8)), y, y + h);
        }
      }
    });
  }

  function structure(p) {
    const { info, cell, region, seed } = p;
    const site = [region.site, ...region.shafts].find(s => s.district === info.index);
    if (!site) return;
    const { kind } = site, shaft = kind === 'shaft';
    const { plan, r } = reserve(seed, site, cell), { x0: left, z0: top } = r;
    p.close(r); p.mask.push([r, 0]); p.taken.push(grow(r, 3));
    if (!plan) { info.structures.push({ kind, rect: r, missing: true, ports: [], baseY: 0 }); return; }
    const item = entry(plan, r, 0), draw = p.fixed('structure.aprons');
    info.structures.push(item);
    p.ops.push((b, band) => Structures.build(b, left, top, 0, plan, band));
    for (const a of item.ports) {
      const { box } = frame(a.x, a.z, a.side);
      const half = Math.floor(a.width / 2);
      const apron = box(-half, 0, a.width - half, draw(7, 13));
      p.taken.push(apron);
      // Keep the view through the opening as well as the threshold. An
      // isolated entrance behind a row of fins isn't a useful landmark.
      if (!a.y) p.taken.push(box(-half - 2, 0, a.width - half + 2, draw(44, 88)));
      if (a.role === 'view') {
        // The high window really looks into the adjacent hall.
        p.air(apron, p.info.datum, a.y + a.height + 600, p.zone(apron));
      } else if (a.y) {
        a.access = terrace(p, r, a, draw);
      }
    }
    if (shaft) { p.storey(-1); p.storey(1); landings(p, item); }
  }

  // The catalogue's long direction is local z. Turn the whole section,
  // including signed slopes, ladder faces and actual landing coordinates,
  // as one piece. Never turn only the footprint or only the drawing.
  function transverse(b) {
    const swap = ({ x0, z0, x1, z1 }) => rect(z0, x0, z1, x1);
    const plane = a => Array.isArray(a) ? S.plane(a[1], a[0], a[2], a[4], a[3], a[5]) : a;
    return {
      zone: b.zone,
      part(kind, box) { b.part(kind, { ...box, ...swap(box) }); },
      solid(r, lo, hi) { b.solid(swap(r), plane(lo), plane(hi)); },
      carve(r, lo, hi, id) { b.carve(swap(r), plane(lo), plane(hi), id); },
      stairs(r, a) { b.stairs(swap(r), { ...a, axis: a.axis.replace('z', 'x') }); }
    };
  }
  function ramp(b, r, base, plan) {
    const { run, rest, room } = plan.params;
    const y = base + plan.y1, rise = plan.ports[1].y, id = b.zone({ datum: base, room });
    const bay = (a, d, floor) => b.carve(rect(r.x0, a, r.x1, a + d), floor, y, id);
    const start = r.z0 + 8, next = start + run + rest;
    bay(r.z0, 8, base);
    bay(start, run, S.plane(r.x0, start, base, 0, rise / 2, run));
    bay(start + run, rest, base + rise / 2);
    bay(next, run, S.plane(r.x0, next, base + rise / 2, 0, rise / 2, run));
    bay(next + run, 8, base + rise);
  }
  // Side-by-side, but not identical: the two flights can differ in length,
  // width, direction and means. Both levels have a continuous way around
  // both casings; a cut in the slab looks down onto the foot of the ascent.
  function gallery(p) {
    const draw = p.stream('district.gallery');
    if (p.info.structures.some(s => s.kind !== 'shaft') || p.info.section.calm || draw(1, 100) > 82) return;
    const { seed, info, cell } = p;
    const rise = 3500, base = draw(0, 3) ? 0 : -rise, high = base + rise;
    const ascent = draw(0, 3) ? 'stair' : 'ladder';
    const kinds = [ascent];
    if (draw(0, 4) < 3) kinds.push(draw(0, 1) ? 'drop' : 'chute');
    // A basement without a one-way link can become a trap: both ways
    // through the upper landing look like the back of a wall from below.
    // Lift the whole far end of the carpet into the next ordinary floor.
    const release = base < 0 && kinds.length === 1 ? p.stream('gallery.release')(24, 31) : 0;
    const plans = kinds.map((kind, i) => Joins && Joins.plan(kind, seed,
      { x: cell.x, z: cell.z, salt: info.rerolls * 2 + i }, { rise: i ? -rise : rise, maxW: 24, maxD: 88 }));
    const form = p.stream('gallery.section'), swap = form(0, 1);
    const map = r => swap ? rect(r.z0, r.x0, r.z1, r.x1) : r;
    const shape = form(0, 3), edge = form(0, 1);
    if (Joins && kinds.length === 1 && ascent === 'stair' && !form(0, 2)) {
      const a = plans[0], run = form(17, 27), rest = form(6, 13);
      a.kind = 'ramp'; a.d = 2 * run + rest + 16; a.ports[1].z = a.d;
      a.params = { room: a.params.room, run, rest };
    }
    const loftRise = 4100; // room above the tall end of the lower flight
    const third = draw(0, 3) === 0 && Joins && Joins.plan('stair', seed,
      { x: cell.x, z: cell.z, salt: -info.rerolls - 1 }, { rise: loftRise, maxW: 18, maxD: 76 });
    const across = shape === 0 || edge ? form(17, 29) : form(32, 65);
    let outer = shape === 0 ? form(16, 26) : shape === 2 ? form(52, 84) : form(23, 61);
    const gap = shape === 0 ? form(8, 16) : form(12, 41);
    let front = form(24, 63);
    const width = plans.reduce((s, a) => s + (a ? a.w : 24) + 4, across + gap) + (third ? third.w + 10 : 0);
    const length = Math.max(third ? third.d : 0, ...plans.map(a => a ? a.d : 88));
    const back = Math.max(release + 10, shape === 0 ? form(54, 106) : form(18, 49));
    // Limit the stacked floor to 1,400 m². Trim the empty margins first;
    // never shorten an actual flight, landing or its walkable clearance.
    const limit = 1400 * 16;
    outer = Math.max(16, Math.min(outer, Math.floor(limit / (length + front + back)) - width));
    const w = width + outer;
    const d = Math.min(Math.floor(limit / w), length + front + back);
    front = Math.min(front, d - length - Math.max(12, release + 10));
    if (front < 24) return;
    const placed = p.place(draw, swap ? d : w, swap ? w : d, 10, 180);
    if (!placed) return;
    const r = map(placed), ops = [];
    const close = box => ops.push(b => b.solid(box));
    const air = (...args) => ops.push(b => b.carve(...args));
    function route(plan, box, base) {
      const item = entry(plan, box, base);
      if (swap) {
        item.rect = map(box);
        for (const a of item.ports) {
          [a.x, a.z] = [a.z, a.x];
          a.side = a.side.replace('z', 'x');
        }
      }
      ops.push(b => plan.kind === 'ramp' ? ramp(b, box, base, plan) : Joins.build(b, box.x0, box.z0, base, plan));
      return item;
    }
    p.taken.push(placed); p.mask.push([placed, 0]); p.close(placed);
    if (!Joins) {
      for (const kind of kinds) info.joins.push({ kind, rect: placed, missing: true, ports: [], baseY: base });
      return;
    }
    p.storey(base ? -1 : 1);
    const below = p.zone(r), above = p.zone(r);
    air(r, base, base + 2600, below);
    const roof = high + draw(23, third ? 29 : 49) * 100;
    air(r, high, roof, above);
    let left = r.x0 + across + 2;
    const top = r.z0 + front;
    const lateral = form(0, 2) === 0;
    const cut = lateral ? rect(left - form(10, across - 6), top - 6,
      left - 2, top + form(9, plans[0].d)) :
      rect(left - draw(6, across - 9), r.z0 + form(6, 13), left + plans[0].w + draw(4, gap), top);
    air(cut, base, high + 2600, below);
    const loftRoof = third ? high + loftRise + draw(24, 42) * 100 : 0;
    if (third) {
      const y = high + loftRise, aboveCut = p.zone(r);
      p.storey(high / rise + 1);
      air(r, y, loftRoof, aboveCut);
      const right = r.x1 - 10, ox = right - third.w;
      const t = rect(ox, top, right, top + third.d);
      close(rect(ox - 2, top, right + 2, t.z1));
      air(rect(ox - 2, top, right + 2, t.z1), base, base + 2600, below);
      air(rect(ox - 6, r.z0 + 12, right, top), high, y + 2600, above);
      info.loft = route(third, t, high);
    }
    for (let i = 0; i < plans.length; i++) {
      const plan = plans[i], z = i ? draw(top, r.z1 - plan.d - 8) : top;
      const box = rect(left, z, left + plan.w, z + plan.d);
      const y = i ? high : base;
      const open = plan.kind === 'ramp' || plan.kind === 'stair' && form(0, 1);
      const casing = open ? box : rect(left - 2, z, left + plan.w + 2, z + plan.d);
      close(casing);
      if (third) air(casing, high + loftRise, high + loftRise + 2600, above);
      const item = route(plan, box, y);
      if (open) item.open = true;
      info.joins.push(item);
      if (!item.ports[1].walk) info.waysBack.push({ from: item.ports[1], to: item.ports[0], via: 0 });
      left += plan.w + gap + 4;
    }
    if (release) {
      const start = r.z1 - release, flight = rect(r.x0 + 2, start, r.x1 - 2, r.z1);
      const apron = rect(r.x0, start, r.x1, r.z1);
      const stairs = p.zone(flight, undefined, FLOOR.STAIR, roof);
      ops.push(b => {
        b.solid(apron, base, roof);
        b.stairs(flight, { axis: 'z', floor: base, rise, going: 1, ceiling: roof, zone: stairs });
      });
      const box = map(flight), axis = swap ? 'x' : 'z';
      const ports = [0, 1].map(i => ({ ...middle(box), [axis]: box[axis + i],
        y: i ? 0 : base, width: w - 4, height: i ? roof : roof - base,
        side: (i ? '+' : '-') + axis, role: i ? 'top' : 'approach', walk: true }));
      info.joins.push({ kind: 'stair', rect: box, baseY: base, y0: base, y1: roof,
        params: { going: 1, run: release }, open: true, ports });
    }
    if (third) info.joins.push(info.loft);
    // At the flanks of the gallery are small closed bays with offset
    // floor-to-ceiling mouths. Their outer wall is also a parapet-free
    // stop to the walk upstairs. Keep both flights and the overlook clear.
    const wing = p.stream('gallery.wing');
    const lastFlight = Math.max(...info.joins.map(j => map(j.rect).z1));
    function rooms(y, ceiling, side) {
      const rear = side === '-z', right = side === '-x';
      const start = !right && lateral ? cut.z1 + 4 : top;
      const limit = right && notch ? notch.z0 : r.z1 - release;
      const { box } = rear ? frame(r.x0 + 28, r.z1, side) :
        frame(right ? r.x1 : r.x0, start, side);
      const length = rear ? w - 56 : limit - start;
      const free = rear ? r.z1 - lastFlight : right ? outer : across;
      const cap = Math.min(13, Math.floor((free - 6) / 2));
      if (cap < 6) return;
      let end = 2 * wing(0, 5);
      while (end + 16 <= length) {
        const span = 2 * wing(8, Math.min(12, Math.floor((length - end) / 2)));
        const deep = 2 * wing(Math.min(8, cap), cap);
        const room = box(end, 0, end + span, deep);
        const mouth = end + 2 * wing(1, span / 2 - 3);
        const inner = box(end + 2, 2, end + span - 2, deep - 2);
        const zone = p.zone(inner);
        ops.push(b => b.solid(room, y, ceiling));
        air(inner, y, ceiling, zone);
        air(box(mouth, deep - 2, mouth + 4, deep), y, ceiling, zone);
        end += span + (wing(0, 2) ? 0 : 2 * wing(4, 13));
      }
    }
    // The structure continues down through all the floors beside the
    // overlook. Split the broad end into unlike bays, not a bare box.
    const right = third ? r.x1 - third.w - 22 : r.x1;
    for (const [a, b] of [[r.x0, cut.x0 - 6], [Math.max(cut.x1, left - gap - 4) + 6, right]]) {
      if (b - a < 12) continue;
      const length = Math.min(46, b - a), long = Math.min(48, front - 8);
      const pier = rect(a, r.z0, a + length, r.z0 + long);
      close(pier);
    }
    const notch = shape >= 2 && !third && !release ?
      rect(r.x1 - form(Math.floor(outer / 2), outer - 4), r.z1 - form(Math.floor(d / 4), d - front), r.x1, r.z1) : null;
    if (notch) {
      close(notch);
      air(notch, 0, form(25, 42) * 100, base ? above : below);
    }
    rooms(high, roof, '+x');
    if (!third) rooms(high, roof, '-x');
    if (!notch && !release) rooms(high, roof, '-z');
    rooms(base, base + 2600, '-x');
    if (wing(0, 3)) rooms(base, base + 2600, '+x');
    if (!notch && !release && wing(0, 1)) rooms(base, base + 2600, '-z');
    if (third) {
      rooms(high + loftRise, loftRoof, '+x');
      rooms(high + loftRise, loftRoof, '-z');
    }
    // A last compressed part of the floor before it opens back onto
    // the ordinary, single-level plate. Leave the last flight untouched.
    const exit = rect(r.x0, Math.max(lastFlight + 4, r.z1 - wing(8, 19)), notch ? notch.x0 : r.x1, r.z1);
    const head = wing(18, 22) * 100;
    if (exit.z1 - exit.z0 >= 6) ops.push(b => b.solid(exit, head, base ? roof : 2600));
    p.ops.push(b => {
      const local = swap ? transverse(b) : b;
      for (const op of ops) op(local);
    });
    info.overlook = { rect: map(cut), below: base, above: high, gallery: placed, lateral };
    if (notch) info.overlook.notch = map(notch);
  }
  return { reserve, structure, gallery, vistas };
});
