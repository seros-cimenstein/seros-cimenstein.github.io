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
})(typeof globalThis !== 'undefined' ? globalThis : this, function ({ BAND, rng }, D, S, { FLOOR }, Structures, Joins) {
  const { rect, width, depth, grow, middle, frame } = D;
  function entry(plan, r, baseY) {
    const { kind, params, y0, y1, ports } = plan;
    return { kind, rect: r, baseY, y0: y0 + baseY, y1: y1 + baseY, params,
      ports: ports.map(a => ({ ...a, x: r.x0 + a.x, z: r.z0 + a.z, y: baseY + a.y })) };
  }

  // Extend the upper landing (or the room beneath the plaza) along the
  // outer wall. The flight is separate from the walk through the building.
  function terrace(r, a, draw) {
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
    return { deck, flight, apron, shell, axis: (sign === (a.y < 0) ? '' : '-') + axis };
  }
  function buildTerrace(p, a) {
    const { deck, flight, apron, shell, axis } = a.access, rise = Math.abs(a.y);
    const top = Math.max(0, a.y) + 2600;
    const room = p.zone(deck), steps = p.zone(flight, room + 1, FLOOR.STAIR);
    p.taken.push(grow(shell, 2), apron); p.mask.push([shell, 0]);
    p.close(shell);
    // A foot still on the second tread can already be under the fold.
    // Give the approach a full landing before it reaches a low ceiling.
    if (p.info.section.spaces.some(s => s.ceiling === 'dropped' && D.overlap(s.rect, apron))) {
      p.air(apron, 500, 2600);
    }
    p.air(deck, a.y, a.y + Math.min(2600, a.height), room);
    p.ops.push(b => b.stairs(flight, { axis,
      floor: Math.min(a.y, 0), rise, going: 1, ceiling: top, zone: steps }));
    p.storey(Math.sign(a.y));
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
    const item = plan && entry(plan, r, 0);
    if (item) {
      const { outlook } = plan;
      item.outlook = { ...outlook, x: left + outlook.x, z: top + outlook.z };
      const draw = rng(seed, 'structure.aprons', cell.x, cell.z);
      for (const a of item.ports) {
        a.apron = draw(7, 13);
        if (!a.y) a.reach = draw(44, 88);
        else if (a.role !== 'view') {
          a.access = terrace(r, a, draw);
          a.walk = true;
        }
      }
    }
    return { plan, r, item };
  }

  // Plan a shallow horizontal window band towards an *actual* ground-floor
  // port. It can line up through several walls; a gallery, a thick enough
  // jamb or a turn in the collar can still hide it. This is sight, not a
  // walkable route through the district or through the structure itself.
  function vistas(seed, region, Regions) {
    region.vistas = [];
    region.precincts = [];
    if (!Structures) return;
    // Vista bands cross and overlap. They share one trim line even
    // where two differently sized ports illuminate the same partition.
    const sill = rng(seed, 'region.vistas', region.rx, region.rz)(116, 124) * 10;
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
        if (a.y || a.role !== 'approach' || a.height <= 1240) continue;
        const { box } = frame(r.x0 + a.x, r.z0 + a.z, a.side);
        const half = Math.min(12, Math.floor(a.width / 2) + 2);
        // An oblique glance across an adjoining floor should catch the
        // landmark too. Splay in square steps, not a diagonal sawtooth.
        const shaft = site.kind === 'shaft', reach = shaft ? 248 : 368;
        const stride = shaft ? reach : 40;
        for (let v = 0; v < reach; v += stride) {
          const w = half + (shaft ? 6 : 20 * (v / stride + 1));
          const band = box(-w, v, w, Math.min(v + stride, reach));
          if (!D.overlap(region.bounds, band)) continue;
          region.vistas.push({ rect: band, axis: a.side[1], sill,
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
    p.wings.push((b, band) => {
      // The ordinary plate straddles zero. Its lower half also needs
      // the upper shaft mouths when resolving jambs on the shared seam.
      const lo = Math.floor((band * bandHeight - 8000) / pitch);
      const hi = Math.floor((band === -1 ? 1 : band + 1) * bandHeight / pitch);
      for (let i = lo; i <= hi; i++) {
        if (Math.abs(i) < 5 || i % stride) continue;
        const draw = p.stream('shaft.wing.' + i);
        const { box, w, d, half } = doors[draw(0, doors.length - 1)];
        const length = draw(Math.max(34, Math.floor(d / 2)), d);
        const left = draw(10, w), right = draw(11, w);
        const y = pitch * i, h = [2100, 2600, 4200, 6700][draw(0, 3)];
        b.carve(box(-half, -2, half, 0), y, y + Math.min(h, clear), wing);
        // When the wing reaches the next storey, carry the shaft ceiling
        // past the metre-deep landing. Otherwise aligning the two roofs
        // can lift just the outer half of the shaft's 0.5 m wall.
        const apron = h > pitch ? 6 : 0;
        if (apron) b.carve(box(-left, 0, right, apron), y, y + clear, wing);
        b.carve(box(-left, apron, right, length), y, y + h, wing);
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
    const { plan, r, item } = reserve(seed, site, cell), { x0: left, z0: top } = r;
    p.close(r); p.mask.push([r, 0]); p.taken.push(grow(r, 3));
    if (!plan) { info.structures.push({ kind, rect: r, missing: true, ports: [], baseY: 0 }); return; }
    info.structures.push(item);
    const rooms = Structures.fittings(p, item);
    if (plan.params.decks) {
      p.storey(plan.y0 / plan.params.pitch);
      p.storey(plan.y0 / plan.params.pitch + plan.floors - 1);
    }
    p.ops.push((b, band) => Structures.build(b, left, top, 0, plan, band, rooms));
    for (const a of item.ports) {
      const { box } = frame(a.x, a.z, a.side);
      const half = Math.floor(a.width / 2);
      const apron = box(-half, 0, a.width - half, a.apron);
      p.taken.push(apron);
      // Keep the view through the opening as well as the threshold. An
      // isolated entrance behind a row of fins isn't a useful landmark.
      if (!a.y) p.taken.push(box(-half - 2, 0, a.width - half + 2, a.reach));
      if (a.role === 'view') {
        // The high window really looks into the adjacent hall.
        p.air(apron, p.info.datum, a.y + a.height + 600, p.zone(apron));
      } else if (a.access) buildTerrace(p, a);
      else if (kind === 'enclosures' || kind === 'lowPlaza') {
        // Under the same low lid before reaching either jamb. The hall
        // already carries this height beyond the wall on its own side.
        const bay = box(-half - 6, 0, half + 6, a.apron);
        p.close(bay); p.air(bay, 0, a.height);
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
    if (p.info.structures.some(s => s.kind !== 'shaft') || p.info.section.calm ||
      (Joins && !Joins.chance(p, draw, 'gallery'))) return;
    const { seed, info, cell } = p;
    const rise = 3500, base = draw(0, 3) ? 0 : -rise, high = base + rise;
    const kinds = Joins ? Joins.selectGallery(p, draw) : ['stair'];
    const ascent = kinds[0];
    // A chute into the basement is not a way out of it. Lift the whole
    // far end of the carpet into the next ordinary floor, even where a
    // one-way route arrives alongside the main flight.
    const release = base < 0 ? p.stream('gallery.release')(24, 31) : 0;
    const plans = kinds.map((kind, i) => Joins && Joins.plan(kind, seed,
      { x: cell.x, z: cell.z, salt: info.rerolls * 2 + i }, { rise: i ? -rise : rise, maxW: 24, maxD: 88 }));
    const form = p.stream('gallery.section'), swap = form(0, 1);
    const map = r => swap ? rect(r.z0, r.x0, r.z1, r.x1) : r;
    const shape = form(0, 3), edge = form(0, 1);
    if (Joins && kinds.length === 1 && ascent === 'stair' && Joins.chance(p, form, 'ramp')) {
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
    // Keep enough of one flank for at least one bay and its shifted
    // copies. A long slit is allowed to take the rest of the landing.
    const sideRun = d - front - release;
    const lateral = form(0, 2) === 0 && sideRun >= 43;
    // Pull a lateral slot out to the perimeter walk. A slit kept close
    // against the flight is invisible from either side of a wide apron.
    const cut = lateral ? rect(left - form(Math.max(10, across - 10), across - 4), top - 6,
      left - 2, top + form(9, Math.min(plans[0].d, sideRun - 34))) :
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
      info.loft.zone = aboveCut;
      info.loft.cut = map(rect(ox - 6, r.z0 + 12, right, top));
    }
    for (let i = 0; i < plans.length; i++) {
      const plan = plans[i], z = i ? draw(top, r.z1 - release - plan.d - 8) : top;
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
        // The stair opens onto the common carpet, not the loft above
        // it. Close the loft's back wall even if a tall hall abuts it.
        if (third) b.solid(rect(r.x0, r.z1 - 2, r.x1, r.z1), high + loftRise, loftRoof);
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
    // Plan a single set of bays, then translate the partition drawing up
    // the stack. Only the opening width changes. The bearing piers and
    // column lines have no storey transform; all floors share them.
    const floors = [[base, base + 2600], [high, roof]];
    if (third) floors.push([high + loftRise, loftRoof]);
    const drift = wing(1, 3) * 2;
    const stack = info.stack = { floors: floors.map(([y]) => y), cores: [], columns: [], bays: [] };
    function rooms(side) {
      const rear = side === '-z', east = side === '-x';
      const start = !east && lateral ? cut.z1 + 6 : top;
      const limit = east && notch ? notch.z0 - 6 : r.z1 - release;
      const { box } = rear ? frame(r.x0 + 28, r.z1, side) :
        frame(east ? r.x1 : r.x0, start, side);
      const length = rear ? w - 56 : limit - start;
      const free = rear ? r.z1 - lastFlight : east ? outer : across;
      const cap = Math.min(13, Math.floor((free - 6) / 2));
      if (cap < 5) return;
      const offset = drift * (floors.length - 1);
      let end = 2 * wing(0, Math.max(0, Math.min(3, Math.floor((length - offset - 16) / 2))));
      while (end + offset + 16 <= length) {
        const span = 2 * wing(8, Math.min(14, Math.floor((length - end - offset) / 2)));
        const deep = 2 * wing(Math.min(8, cap), cap);
        const mouth = end + 2 * wing(2, span / 2 - 5);
        const copies = [];
        for (const [i, [y, ceiling]] of floors.entries()) {
          const a = end + i * drift, b = a + span, u = mouth + i * drift;
          const room = box(a, 0, b, deep), opening = box(u, deep - 2, u + 4 + 2 * i, deep);
          // The first bay beside a lateral well makes a corridor on the
          // upper walk. The far side is a drop, not a second jamb. Carry
          // the roof out a bay's depth and a metre around the corner:
          // a shorter recess can put the lip on the facing wall end or
          // the side aisle instead. Use only unreserved carpet.
          if (side === '+x' && lateral && high === 0 && y === high &&
            cut.x0 - r.x0 <= 8 && room.z0 - cut.z1 <= 16) {
            const apron = rect(r.x0 - deep, cut.z1, r.x0, room.z0 + 4);
            if (p.fits(map(apron), 0)) {
              air(apron, 500, ceiling, p.common);
              ops.push(b => b.solid(apron, ceiling));
            }
          }
          const inner = box(a + 2, 2, b - 2, deep - 2);
          const zone = p.zone(inner);
          ops.push(b => b.solid(room, y, ceiling));
          air(inner, y, ceiling, zone);
          air(opening, y, ceiling, zone);
          copies.push({ room: map(room), opening: map(opening) });
        }
        stack.bays.push(copies);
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
      stack.cores.push(map(pier));
    }
    const notch = shape >= 2 && !third && !release ?
      rect(r.x1 - form(Math.floor(outer / 2), outer - 4), r.z1 - form(Math.floor(d / 4), d - front), r.x1, r.z1) : null;
    if (notch) {
      close(notch);
      // When the gallery rises above this bay, keep a slab below
      // the upper floor. Coincident ceiling and floor edges pinch shut.
      const head = form(25, 42) * 100;
      air(notch, 0, base ? head : Math.min(head, high - 300), base ? above : below);
    }
    rooms('+x');
    if (!third) rooms('-x');
    if (!notch && !release) rooms('-z');
    // The channel beside the flights repeats even through a third storey.
    // Leave a full metre either side of each post, and the aprons clear.
    if (gap >= 12) {
      const size = wing(1, Math.min(3, Math.floor((gap - 8) / 2))) * 2;
      const x = r.x0 + across + 4 + plans[0].w + Math.floor((gap - size) / 2);
      const pitch = wing(8, 17) * 2;
      for (let z = top + 6; z + size <= top + length - 6; z += pitch) {
        const post = rect(x, z, x + size, z + size);
        if (notch && D.overlap(grow(post, 4), notch)) continue;
        close(post); stack.columns.push(map(post));
      }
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
    const rim = lateral ? rect(cut.x0 - 5, cut.z0, cut.x0 - 1, cut.z1) :
      rect(cut.x0, cut.z0 - 5, cut.x1, cut.z0 - 1);
    info.overlook = { rect: map(cut), rim: map(rim), below: base, above: high, belowZone: below, aboveZone: above, gallery: placed, lateral };
    if (base) (p.sunken ??= []).push({ rect: placed, room: map(rect(cut.x0, r.z0, cut.x1, top)),
      axis: swap ? 'z' : 'x', low: base, front: true });
    if (notch) info.overlook.notch = map(notch);
  }
  // Fold a walk across the plate down into a lower room or up over a
  // transverse one. Both flights start on open carpet. From either crest
  // one can see back down the steps to the last few metres of the approach.
  // These are sections of the common floor, not two more enclosed rooms.
  function returns(p) {
    const { info, cell } = p, base = info.datum;
    const draw = p.stream('section.return'), edge = p.stream('section.return.web');
    // A broad office wing should usually have another folded edge in
    // sight within a bay or two. Quiet plates retain their long flat runs.
    const count = Math.max(2, Math.round(D.area(cell.core) / (info.section.calm ? 48000 : 16000)));
    const centres = info.overlook ? [middle(info.overlook.rect)] : [];
    info.returns = [];
    // Long sight strips can consume every broad landing. Try compact
    // sunken returns before leaving a wing entirely flat, or most of
    // a normal-height field with no change in section.
    const attempts = count * 3;
    // The collar and the great site already have dedicated approaches
    // covering the centre of the plate; do not count that area twice.
    const plain = !p.home && info.index !== p.region.site.district &&
      info.typology === 'openField' && info.section.band === 'ordinary';
    const minimum = plain ? Math.ceil(count / 2) : 1;
    for (let i = 0; i < attempts + 4 && info.returns.length < count; i++) {
      const narrow = i >= attempts;
      if (narrow && (info.section.calm || info.returns.length >= minimum)) break;
      const axis = draw(0, 1) ? 'x' : 'z', up = !narrow && draw(0, 2) === 0;
      const w = 2 * draw(5, narrow ? 6 : i < count ? 15 : 8);
      const rise = draw(29, 38) * 100;
      // A 30 cm shoe sweep can touch two of these quarter-metre treads.
      // Their combined rise must still be within the body's step limit.
      const steps = () => 2 * Math.ceil(rise / (2 * draw(122, 149)));
      const a = steps(), b = steps(), landing = draw(8, 18) * 2;
      const end = a + landing + b;
      // In the less crowded wings a thick spine can run beside the
      // flight. It stops the high end reading as a detached stair prop.
      const web = !narrow && edge(0, 3) ? edge(3, 7) * 2 : 0;
      const width = w + web;
      let r, best = -1;
      // Spread the cuts throughout the shared plate. Never use a sight
      // reservation as spare floor, not even for a sunken flight.
      for (let j = 0; j < 4; j++) {
        const q = p.place(draw, axis === 'x' ? end : width, axis === 'x' ? width : end, 6, narrow ? 180 : 14);
        if (!q) continue;
        const c = middle(q);
        let nearest = Infinity;
        for (const m of centres) nearest = Math.min(nearest, (m.x - c.x) ** 2 + (m.z - c.z) ** 2);
        if (nearest > best) { r = q; best = nearest; }
      }
      if (!r) continue;
      centres.push(middle(r));
      const side = edge(0, 1) ? 1 : -1;
      const { box, at } = frame(axis === 'x' || side > 0 ? r.x0 : r.x1,
        axis === 'z' || side > 0 ? r.z0 : r.z1, '+' + axis, side);
      if (web) p.wall(box(w, 0, width, end));
      const room = box(0, a, w, a + landing);
      const first = box(0, 0, w, a), last = box(0, a + landing, w, end);
      const low = up ? base : base - rise, high = low + rise;
      const roof = high + draw(22, 36) * 100;
      const upper = up ? p.zone(room) : p.common;
      const lower = up ? p.common : p.zone(room);
      p.taken.push(r); p.close(r);
      if (up) {
        // An adjacent wing's ceiling can meet a riser at exactly the
        // same height. Continue the stairwell roof a metre past each
        // exposed flank; no zero-thickness edge between air columns.
        for (const lip of web ? [-4] : [-4, w]) {
          const side = box(lip, 0, lip + 4, end);
          p.taken.push(side);
          p.air(side, base + 500, roof);
        }
        p.mask.push([first, 0], [last, 0]);
        p.air(room, high, roof, upper);
        p.air(room, low, high - draw(7, 11) * 50, lower);
        // A projecting throat cuts off the long view down a lane. Open
        // the side of its raised landings back onto the lower walk, as
        // in an open field. Keep tall and compressed roof lines intact.
        const lane = info.typology === 'lanes' && p.look.edgeJoin === 'throat';
        if (web && (info.typology === 'openField' || lane) && info.section.band === 'ordinary' && !info.section.calm) {
          const rim = p.fixed(`folded.rim.${room.x0}.${room.z0}`);
          const along = axis === 'x' ? 'z' : 'x';
          const start = a + 2 * rim(1, 2), stop = a + landing - 2 * rim(1, 2);
          const side = box(-2 * rim(2, 3), start, 0, stop);
          p.air(side, base + 500, roof);
          Joins.record(p, 'overlook', side, along, base, roof - base, lower, upper, { view: true });
          Joins.record(p, 'overlook', box(0, start, 1, stop), along, high, rim(87, 104) * 10,
            upper, upper, { rail: true });
        }
      } else {
        p.mask.push([r, 0]);
        p.air(room, low, roof, lower);
        // Carry each high landing round the flank of the first few
        // treads. A sunken carpet beside a flight otherwise invites
        // a sideways step onto a riser at the body's step limit.
        for (const [lo, hi, count] of [[0, 6, a], [end - 6, end, b]]) {
          for (const lip of web ? [-2] : [-2, w]) {
            const side = box(lip, lo, lip + 2, hi);
            for (const s of info.section.spaces) {
              if (s.floor !== 'sunk' || !D.contains(s.rect, side)) continue;
              const tread = Math.round((350 - s.rise) * count / rise);
              if (Math.round(tread * rise / count) + s.rise === 350) {
                p.ops.push(b => b.solid(side, base + s.rise, base));
              }
            }
          }
        }
        // On a broad split landing without a spine, let a return wall
        // hide the opposite flight until halfway across the landing.
        if (info.typology === 'splitLevel' && !web && w >= 20 && landing >= 22) {
          const mid = a + landing / 2;
          const screen = box(0, mid - 1, w / 2, mid + 1);
          p.ops.push(b => b.solid(screen, low, roof));
        }
      }
      const entry = box(0, -6, w, 0), exit = box(0, end, w, end + 6);
      for (const patch of [entry, exit]) {
        p.taken.push(patch); p.close(patch);
        p.air(patch, base, roof);
      }
      // Keep a side-on soffit from folding over the first riser. The
      // adjoining landing widens to meet the wall beside the stair.
      if (up && web) for (const [lo, hi] of [[-6, 0], [end, end + 6]]) {
        const landing = box(0, lo, width, hi);
        if (info.section.spaces.some(s => s.ceiling === 'dropped' && D.overlap(s.rect, landing))) {
          p.air(landing, base + 500, roof);
        }
      }
      for (const [flight, forward, begin, stop] of [[first, up, 0, a], [last, !up, a + landing, end]]) {
        const stair = p.zone(flight, undefined, FLOOR.STAIR);
        const dir = forward ? axis : '-' + axis;
        p.ops.push(b => b.stairs(flight, { axis: dir, floor: low, rise, going: 1, ceiling: roof, zone: stair }));
        Joins.record(p, 'stair', flight, axis, low, roof - low, lower, upper, {
          approach: { ...at(w / 2, forward ? begin - 3 : stop + 3), y: low },
          landing: { ...at(w / 2, forward ? stop + 3 : begin - 3), y: high },
          treads: up || (web && side < 0) ?
            { rect: flight, axis: dir, low, high, going: 1, both: up && (!web || side > 0) } : undefined
        });
      }
      p.storey(up ? 1 : -1);
      info.returns.push({ rect: r, axis, first, last, room, low, high, upper, lower,
        approach: up ? entry : room, overlook: up ? room : exit });
    }
  }
  function overlook(p, hall, axis, level, lower, web) {
    // A walk between stairwells passes under ordinary offices. Where the
    // carpet above is clear, leave a guarded opening onto the through run.
    const draw = p.fixed(`lower.rim.${hall.x0}.${hall.z0}`);
    const u = axis === 'x' ? 'z' : 'x', high = p.info.datum;
    const span = draw(12, 22), wide = Math.min(draw(7, 11), hall[u + '1'] - hall[u + '0'] - 4);
    const first = hall[axis + '0'] + draw(20, 34), left = draw(0, 1);
    // Where there is no room for a broad well, a slot flush with a
    // bearing face can still show the full height of the room beneath.
    for (const inset of [2, 0]) {
      const width = inset ? wide : draw(5, 6), length = inset ? span : draw(9, 14);
      const end = hall[axis + '1'] - length - 20;
      for (let v = first; v <= end; v += 6) for (const side of [left, 1 - left]) {
        if (cut(v, side, inset, width, length)) return;
      }
    }
    function cut(v, side, inset, width, length) {
      const across = side ? hall[u + '1'] - width - inset : hall[u + '0'] + inset;
      const hole = { [axis + '0']: v, [axis + '1']: v + length,
        [u + '0']: across, [u + '1']: across + width };
      const rim = grow(hole, 2);
      rim.x0 = D.even(rim.x0); rim.x1 = -D.even(-rim.x1);
      rim.z0 = D.even(rim.z0); rim.z1 = -D.even(-rim.z1);
      // A low railing can share a sight reservation, not a stair, a
      // landing or a cheek. Leave walking space on every side of it.
      const clear = grow(rim, 3);
      if ((web && D.overlap(web, rim)) || !p.clear(clear) || p.walls.some(w => D.overlap(w, clear)) ||
        p.region.lanes.some(l => l.feeder && D.overlap(l.rect, rim))) return false;
      p.taken.push(rim);
      p.close(rim); p.air(rim);
      p.upper.push(b => b.carve(hole, level, high + 2600, lower));
      Joins.record(p, 'overlook', hole, axis, level, high + 2600 - level, p.common, lower, { view: true });
      const height = draw(89, 106) * 10;
      for (const dir of ['x', 'z']) for (const edge of [hole[dir + '0'] - 1, hole[dir + '1']]) {
        const strip = { ...hole, [dir + '0']: edge, [dir + '1']: edge + 1 };
        Joins.record(p, 'overlook', strip, dir, high, height, p.common, p.common, { rail: true });
      }
      return true;
    }
  }

  // Some stair feet which look like separate, blind returns share a
  // floor. Join their sides, not the flights. A short, narrow arm hides
  // the length of the other room until the last step round the corner.
  // Make these cuts after the bearing walls; never punch through another
  // opening, a deep foundation, or either end of a shaft.
  function passages(p) {
    const { info } = p, draw = p.stream('section.lower.links');
    const bays = [...(p.sunken || []), ...info.returns.filter(a => a.low < info.datum)];
    const blocked = bays.map(a => a.rect);
    for (const s of info.structures) {
      blocked.push(s.rect);
      for (const port of s.ports) if (port.access) blocked.push(port.access.deck, port.access.flight);
    }
    // The footing of a stepped or excavated hall can otherwise roof
    // over the entire lower street, leaving no room for an overlook.
    if (info.lesser) blocked.push(info.lesser.rect);
    for (const o of info.section.oddities) if (o.kind === 'carpetPit') blocked.push(o.rect);
    // The arm can continue below the bearing web at a stair's side.
    const usable = (r, end) => {
      const margin = grow(r, 2);
      return p.inside(margin) && !blocked.some(b => b !== end && D.overlap(margin, b));
    };
    function connect(a, b, hall, axis, first, last, level, cuts, origin = hall) {
      const u = axis === 'x' ? 'z' : 'x';
      const wide = hall[u + '1'] - hall[u + '0'];
      const id = p.zone(hall), ceiling = level + 2600;
      // Break the long open diagonal from one stair to the next.
      // Keep a clear view down the opening side as you round the return.
      const pier = p.fixed(`lower.pier.${origin.x0}.${origin.z0}`);
      const centre = middle(hall)[axis] + pier(-14, 14);
      const depth = Math.floor(wide / 2) + pier(0, 1);
      const cross = first[u + '0'] < hall[u + '0'] ? hall[u + '1'] - depth : hall[u + '0'];
      // Even the narrow lanes occasionally reveal a wider bay beyond
      // the return. Interrupt the long diagonal on the far side only.
      const web = { [axis + '0']: centre, [axis + '1']: centre + pier(2, 5),
        [u + '0']: cross, [u + '1']: cross + depth };
      const long = hall[axis + '1'] - hall[axis + '0'] >= 176;
      const compressed = long && { ...hall, [axis + '0']: centre - pier(30, 42), [axis + '1']: centre + pier(42, 55) };
      const clearance = pier(19, 23) * 100;
      const carpet = long && p.zone(compressed, undefined, FLOOR.FELT, clearance);
      cuts.push([hall, level]);
      for (const [r] of cuts) blocked.push(r);
      p.upper.push(builder => {
        // Carry the return into the stair foot. Both paths must pass
        // the side opening before climbing out. Keep a generous landing.
        for (const [q, arm] of [[a, first], [b, last]]) {
          if (!q.first) continue;
          const dir = q.axis === 'z' ? 'x' : 'z';
          const back = arm[dir + '0'] >= q.room[dir + '1'];
          const wall = { ...q.room }, mid = middle(wall)[q.axis];
          wall[q.axis + '0'] = mid - 2;
          wall[q.axis + '1'] = mid + 2;
          wall[dir + (back ? '1' : '0')] += back ? -6 : 6;
          builder.solid(wall);
        }
        for (const [r, floor] of cuts) builder.carve(r, floor, ceiling, id);
        if (long) {
          builder.solid(compressed, level, ceiling);
          builder.carve(compressed, level, level + clearance, carpet);
        }
        builder.solid(web, level, ceiling);
      });
      if (long) {
        overlook(p, { ...hall, [axis + '1']: centre }, axis, level, id, web);
        overlook(p, { ...hall, [axis + '0']: centre }, axis, level, id, web);
      } else overlook(p, hall, axis, level, id, web);
      a.linked = b.linked = true;
    }
    for (const a of bays) {
      if (a.linked) continue;
      const axis = a.axis, u = axis === 'x' ? 'z' : 'x';
      const along = (x, z, w, d) => axis === 'x' ? rect(x, z, x + w, z + d) : rect(z, x, z + d, x + w);
      const x = middle(a.room)[axis];
      const wide = draw(14, 24), throat = draw(0, 3) ? 2 : 3;
      for (const b of bays) {
        if (a === b || b.linked) continue;
        const parallel = axis === b.axis;
        const target = middle(b.room), reverse = x > target[axis];
        if (!parallel && reverse && b.front) continue;
        const face = b.room[axis + (reverse ? '1' : '0')];
        const end = parallel ? target[axis] : face + (reverse ? 1 : -1) * 16;
        const length = Math.abs(x - end);
        if (length < 148 || length > 312) continue;
        const start = Math.min(x, end) - throat;
        const near = Math.max(a.rect[u + '0'], b.rect[u + '0']);
        const far = Math.min(a.rect[u + '1'], b.rect[u + '1']);
        const offsets = parallel ? [Math.floor((near + far - wide) / 2)] : [target[u] - Math.floor(wide / 2)];
        // Try the gap between the two stairwells first. Failing that,
        // try the two outside flanks, keeping a full wall at the turn.
        if (parallel) for (let d = draw(28, 34); d < 84; d += 8) {
          offsets.push(Math.max(a.room[u + '1'], b.room[u + '1']) + d,
            Math.min(a.room[u + '0'], b.room[u + '0']) - d - wide);
        }
        for (const z of offsets) {
          const hall = along(start, z, length + 2 * throat, wide);
          function arm(q, centre) {
            const front = z < q.room[u + '0'];
            if (q.front && !front) return;
            const face = q.room[u + (front ? '0' : '1')];
            const gap = front ? face - z - wide : z - face;
            if (gap < 26 || gap > 92) return;
            return along(centre - throat, front ? z + wide : face, 2 * throat, gap);
          }
          const first = arm(a, x), last = parallel ? arm(b, end) :
            along(reverse ? face : end + throat, target[u] - throat, 16 - throat, 2 * throat);
          if (!first || !last || !usable(hall) || !usable(first, a.rect) || !usable(last, b.rect)) continue;
          const level = info.datum - draw(34, 36) * 100;
          const cuts = [];
          let interior = hall;
          for (const [q, box] of [[a, first], [b, last]]) {
            const steps = Math.max(1, Math.ceil(Math.abs(level - q.low) / 240));
            const dir = q.axis === 'z' ? 'x' : 'z';
            const back = box[dir + '0'] < hall[dir + '0'], d = box[dir + '1'] - box[dir + '0'];
            const v = box[dir + '0'];
            const slice = (lo, hi) => ({ ...box, [dir + '0']: v + (back ? lo : d - hi),
              [dir + '1']: v + (back ? hi : d - lo) });
            // Offset the two openings in plan. From the little vestibule
            // neither the staircase behind nor the hall ahead gives the
            // depth away. Let the hall widen past the first wall end.
            const sign = (q === a) !== reverse ? 1 : -1;
            const offset = 2 * throat + 3;
            const shift = r => ({ ...r, [axis + '0']: r[axis + '0'] + sign * offset,
              [axis + '1']: r[axis + '1'] + sign * offset });
            const blind = dir === u && d >= 26 && steps <= 4 &&
              usable(shift(slice(8, d)), q.rect);
            const run = blind ? 8 : d;
            for (let k = 0; k < steps; k++) {
              const floor = q.low + Math.round((level - q.low) * (k + 1) / steps);
              cuts.push([slice(Math.floor(run * k / steps), Math.floor(run * (k + 1) / steps)), floor]);
            }
            if (blind) {
              const corner = slice(8, 13);
              corner[axis + (sign > 0 ? '1' : '0')] += sign * offset;
              cuts.push([corner, level], [shift(slice(13, d)), level]);
              const edge = axis + (sign > 0 ? '0' : '1');
              const jamb = { ...interior, [edge]: hall[edge] + sign * offset };
              // Short blind legs (under three lane widths) leak a
              // diagonal past the far cheek. Carry that wall another
              // half metre, keeping the full width of the first bend.
              const width = d - 13 < 6 * throat ? 5 : 7;
              const neck = back ? jamb[u + '0'] : jamb[u + '1'] - width;
              cuts.push([along(sign > 0 ? jamb[edge] : jamb[edge] - 12, neck, 12, width), level]);
              interior = { ...jamb, [edge]: jamb[edge] + sign * 12 };
            }
          }
          connect(a, b, interior, axis, first, last, level, cuts, hall);
          break;
        }
        if (a.linked) break;
      }
    }
    if (info.typology === 'lanes') return;
    // Two stairs facing one another can share a transverse wing instead.
    // Turn off each landing, then turn again past the end of the wall.
    // A short return cannot borrow space from an existing stairwell.
    for (const a of bays) {
      if (a.linked || a.front) continue;
      const u = a.axis, axis = u === 'x' ? 'z' : 'x';
      const { box } = frame(0, 0, '+' + axis);
      const x = middle(a.room)[u], near = a.room[axis + '1'];
      for (const b of bays) {
        if (a === b || b.linked || b.axis !== u) continue;
        const y = middle(b.room)[u], far = b.room[axis + '0'];
        if (far - near < 164 || far - near > 312 || Math.abs(y - x) > 112) continue;
        const wide = draw(14, 22), run = draw(9, 15), throat = draw(4, 6);
        const start = near + run, end = far - run, delta = draw(20, 31);
        const lo = Math.min(x, y), hi = Math.max(x, y);
        for (const z of [Math.floor((x + y - wide) / 2), hi + delta, lo - delta - wide]) {
          const hall = box(z, start, z + wide, end);
          if (!usable(hall)) continue;
          const turn = (c, at) => {
            const gap = c < z ? z - c : c - z - wide;
            if (gap < 18 || gap > 72) return;
            return c < z ? box(c - 2, at, z, at + throat) : box(z + wide, at, c + 2, at + throat);
          };
          const first = turn(x, start), last = turn(y, end - throat);
          if (!first || !last || !usable(first) || !usable(last) ||
            !usable(box(x - 2, near, x + 2, start), a.rect) ||
            !usable(box(y - 2, end, y + 2, far), b.rect)) continue;
          const level = info.datum - draw(34, 36) * 100, cuts = [];
          for (const [q, c, v, sign] of [[a, x, near, 1], [b, y, far, -1]]) {
            const n = Math.max(1, Math.ceil(Math.abs(level - q.low) / 240));
            for (let i = 1; i <= n; i++) {
              const from = v + sign * Math.floor(run * (i - 1) / n);
              const to = v + sign * Math.floor(run * i / n);
              cuts.push([box(c - 2, from, c + 2, to), q.low + Math.round((level - q.low) * i / n)]);
            }
            cuts.push([q === a ? first : last, level]);
          }
          connect(a, b, hall, axis, first, last, level, cuts);
          break;
        }
        if (a.linked) break;
      }
    }
  }
  return { reserve, structure, gallery, returns, passages, vistas };
});
