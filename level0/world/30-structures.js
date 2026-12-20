/* Two-step reservations. Only build writes spans, into an initially solid
   footprint. Public ports are already turned; params use the unturned plan
   (-z entry, +z far wall). Lengths are q, elevations and headrooms mm.
   The shaft runs in BOTH directions; band is an absolute world band. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./01-base.js') : root.WorldBase,
    node ? require('./05-kinds.js') : root.WorldKinds);
  root.WorldStructures = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Base, { FLOOR, PART }) {
  const sides = ['-z', '+x', '+z', '-x'];
  const mid = n => Math.floor(n / 2);
  const box = (x0, z0, x1, z1) => ({ x0, z0, x1, z1 });
  const area = r => (r.x1 - r.x0) * (r.z1 - r.z0);
  const overlaps = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
  const grow = (r, n) => box(r.x0 - n, r.z0 - n, r.x1 + n, r.z1 + n);

  function frame(w, d, turn, ox = 0, oz = 0) {
    const point = (x, z) => {
      if (turn === 1) return [ox + d - z, oz + x];
      if (turn === 2) return [ox + w - x, oz + d - z];
      if (turn === 3) return [ox + z, oz + w - x];
      return [ox + x, oz + z];
    };
    return {
      rect({ x0, z0, x1, z1 }) {
        const [x, z] = point(x0, z0), [u, v] = point(x1, z1);
        return box(Math.min(x, u), Math.min(z, v), Math.max(x, u), Math.max(z, v));
      },
      port({ x, z, side, ...opening }) {
        [x, z] = point(x, z);
        return { x, z, side: sides[(sides.indexOf(side) + turn) % 4], ...opening };
      }
    };
  }

  function plan(kind, seed, { x, z, salt }, limits = {}) {
    const draw = Base.rng(seed, 'structure/' + kind, x, z, salt);
    const pick = (min, max) => {
      if (min > max) throw new RangeError('not enough space for ' + kind);
      return draw(min, max);
    };
    const turn = kind === 'shaft' ? 0 : draw(0, 3);
    const { minW = 0, minD = 0, maxW = 480, maxD = 480 } = limits;
    const [minX, minZ, maxX, maxZ] = turn % 2 ? [minD, minW, maxD, maxW] : [minW, minD, maxW, maxD];
    const p = { turn, room: -1 - (Base.hash(seed, 'structure-room/' + kind, x, z, salt) & 0x3fffffff) };
    const ports = [];
    function port(side, x, z, width, y, height, role = 'approach') {
      ports.push({ x, z, y, side, width, height, role, walk: role !== 'view' && role !== 'return' });
    }
    let w, d, floors = 2, y0 = 0, y1;
    if (kind === 'stairHall') {
      p.rise = draw(3000, 7000);
      p.clear = draw(2300, 2700);
      y1 = draw(Math.max(6000, p.rise + p.clear), 10000);
      // One side of the flight is an ordinary office, entered at the crest.
      // Its floor, the sills and all trim keep this level above the treads.
      p.wall = draw(2, 5); p.left = !!draw(0, 1);
      p.width = pick(48, Math.min(96, maxX - 16 - p.wall));
      w = pick(Math.max(minX, p.width + p.wall + 16), Math.min(maxX, Math.max(minX, p.width + p.wall + 36)));
      p.x = p.left ? w - 2 - p.width : 2;
      const options = [1, 2, 3].filter(g => Math.ceil(p.rise / (g === 1 ? 150 : 210)) * g <= maxZ - 42);
      p.going = options[pick(0, options.length - 1)];
      p.steps = Math.min(Math.floor((maxZ - 42) / p.going), Math.ceil(p.rise / draw(125, p.going === 1 ? 150 : 210)));
      p.run = p.steps * p.going;
      p.foot = pick(24, Math.min(38, maxZ - p.run - 18));
      d = pick(Math.max(minZ, p.foot + p.run + 18), Math.min(maxZ, Math.max(minZ, p.foot + p.run + 40)));
      const end = p.foot + p.run;
      p.posts = [];
      const pitch = draw(20, 36), span = draw(2, 3), stagger = draw(0, 1);
      let row = 0;
      for (let z = p.foot + draw(3, Math.min(9, mid(p.run))); z + span < end; z += pitch) {
        const offset = draw(6, 10) + stagger * (row++ % 2) * mid(pitch);
        for (let x = p.x + offset; x + span <= p.x + p.width - 5; x += pitch) {
          p.posts.push(box(x, z, x + span, z + span));
        }
      }
      const front = p.x + mid(p.width);
      port('-z', front + draw(-8, 8), 0, draw(4, 10) * 2, 0, y1);
      // Reserve four metres beyond the high portal for its outside landing.
      const shift = Math.min(4, mid(p.width) - 23);
      port('+z', front + draw(-shift, shift), d, draw(4, 9) * 2, p.rise, y1 - p.rise, 'top');
      const side = p.left ? '-x' : '+x', edge = p.left ? 0 : w;
      port(p.left ? '+x' : '-x', w - edge, mid(p.foot) + 2, draw(3, 6) * 2, 0, y1);
      if (draw(0, 1)) port(side, edge, mid(p.foot) + 2, draw(3, 6) * 2, 0, Math.min(2600, p.rise - 500));
      // A stranded high doorway, then windows looking into the same office.
      p.door = draw(5, 10); p.windows = [];
      p.sill = draw(800, 1100); p.window = draw(900, 1100);
      for (let a = draw(16, 19); a + 7 < end - 2;) {
        const b = Math.min(a + draw(8, 18), end - 2);
        p.windows.push([a, b]); a = b + draw(3, 8);
      }
      const [a, b] = p.windows[0];
      port(side, edge, a + mid(b - a), Math.floor((b - a) / 2) * 2, p.rise + p.sill, p.window, 'view');
    } else if (kind === 'lowPlaza') {
      w = pick(Math.max(240, minX), Math.min(480, maxX));
      d = pick(Math.max(240, minZ), Math.min(480, maxZ));
      y0 = -3500; y1 = draw(1800, 2300);
      // Grow broad, shallow soffits *across* the remaining free space.
      // Their negative space forms a connected network of standing lanes,
      // not a corridor dictated by the entrances. Each long axis can turn
      // independently. Leave a clear shoulder around the entire field.
      p.limit = draw(60, 100); p.far = d - 2 - draw(12, 30);
      const field = box(draw(12, 22), draw(14, 27), w - draw(12, 22), p.far);
      const bias = draw(1, 9), length = draw(120, 360), bands = [];
      p.rows = [];
      for (let trial = 0; trial < 180; trial++) {
        // Work in coordinates along/across a band. Project previous bands
        // onto this strip and grow to the nearest free ends.
        const vertical = draw(1, 10) <= bias;
        const local = r => vertical ? box(r.z0, r.x0, r.z1, r.x1) : r;
        const plot = local(field), gap = draw(10, 23);
        const depth = draw(trial < 12 ? 46 : 22, p.limit);
        const z = draw(plot.z0, plot.z1 - depth), min = Math.max(40, depth);
        let spans = [[plot.x0, plot.x1]];
        for (const r of bands) {
          const block = local(grow(r, gap));
          if (block.z0 >= z + depth || block.z1 <= z) continue;
          const next = [];
          for (const [a, b] of spans) {
            if (block.x0 - a >= min) next.push([a, Math.min(b, block.x0)]);
            if (b - block.x1 >= min) next.push([Math.max(a, block.x1), b]);
          }
          spans = next;
          if (!spans.length) break;
        }
        if (!spans.length) continue;
        const [a, b] = spans[draw(0, spans.length - 1)];
        const run = Math.min(b - a, draw(Math.max(min, mid(length)), length));
        const x = draw(a, b - run), band = bands.length;
        // Guarantee a perceptible change even on a two-band floor.
        let clear = draw(1200, 1650);
        if (band === 1 && Math.abs(clear - p.rows[0].clear) < 100) {
          clear += clear < 1425 ? 200 : -200;
        }
        bands.push(local(box(x, z, x + run, z + depth)));
        function patch(x0, z0, x1, z1) {
          p.rows.push({ ...local(box(x0, z0, x1, z1)), clear, band });
        }
        // A solid elbow or a sideways step, never a one-column notch.
        if (run < 56 || depth < 32 || (band && !draw(0, 2))) {
          patch(x, z, x + run, z + depth);
        } else {
          const cut = x + draw(28, run - 28), offset = draw(8, mid(depth) - 5);
          const shape = draw(0, 3);
          // Even a dogleg shares at least 10 q across the bend.
          patch(x, z + (shape === 2 ? offset : 0), cut, z + depth - (shape === 0 ? offset : 0));
          patch(cut, z + (shape <= 1 ? offset : 0), x + run, z + depth - (shape === 3 ? offset : 0));
        }
      }

      // Any bay can be the return. A narrower passage leads to its room
      // from whichever end is closer, instead of stretching the room itself
      // across the plaza. Reserve outside stair space beside the upper port.
      const candidates = p.rows.filter(r => r.x1 - r.x0 >= 22 && r.z1 - r.z0 >= 22
        && r.x1 >= 40 && r.x0 <= w - 40 && r.z1 >= 40 && r.z0 <= d - 40);
      const bay = candidates[draw(0, candidates.length - 1)];
      const u = draw(Math.max(30, bay.x0 + 10), Math.min(w - 30, bay.x1 - 10));
      const v = draw(Math.max(30, bay.z0 + 10), Math.min(d - 30, bay.z1 - 10));
      const reach = draw(13, 25), feed = draw(3, 7), back = v > mid(d);
      p.under = box(u - reach, v - draw(12, 25), u + reach, v + draw(12, 25));
      p.feed = box(u - feed, back ? p.under.z1 : 2, u + feed, back ? d - 2 : p.under.z0);
      p.hole = box(u - 2, v - 2, u + draw(1, 4), v + draw(2, 5));
      p.holeClear = bay.clear;
      const opposite = u < mid(w) ? draw(u + 64, w - 24) : draw(24, u - 64);
      const centre = back ? draw(24, w - 24) : opposite, half = draw(6, 13);
      p.lane = box(centre - half, 2, centre + half, field.z0);
      port('-z', centre, 0, draw(3, half) * 2, 0, y1);
      port('+z', back ? opposite : draw(24, w - 24), d, draw(3, 12) * 2, 0, y1);
      for (const side of ['-x', '+x']) if (draw(0, 1)) {
        port(side, side === '-x' ? 0 : w, draw(20, d - 20), draw(3, 7) * 2, 0, y1);
      }
      port(back ? '+z' : '-z', u, back ? d : 0, feed * 2, y0, 2600, 'return');

      // The grid is continuous across the soffits. Lose a run of supports,
      // then double a different run, sometimes into a small thicket.
      p.posts = []; p.screens = [];
      const pitch = p.pitch = draw(24, 48), size = draw(2, 4);
      const reserve = grow(p.hole, 8), first = draw(10, pitch);
      const count = Math.floor((d - 10 - size - first) / pitch) + 1;
      const missing = draw(0, count - 1), double = (missing + draw(1, count - 1)) % count;
      const start = draw(10, pitch), cut = draw(12, mid(w)), end = cut + draw(48, mid(w));
      const offset = draw(9, mid(pitch)), extra = draw(1, 3);
      // Short screens and long returns belong to individual low bays, not
      // the column rows. Leave clear carpet all round each one and at least
      // a body width between it and any post or other screen.
      for (const r of p.rows) {
        const screens = draw(p.screens.length ? 0 : 1, 1 + Math.floor(area(r) / 1800));
        for (let i = 0; i < screens; i++) {
          const longX = r.x1 - r.x0 > r.z1 - r.z0;
          const alongX = draw(0, 3) ? longX : !longX;
          const space = alongX ? r.x1 - r.x0 : r.z1 - r.z0;
          if (space < 24) continue;
          const len = draw(14, Math.min(72, space - 10)), thick = draw(2, 4);
          const dx = alongX ? len : thick, dz = alongX ? thick : len;
          const x = draw(r.x0 + 5, r.x1 - dx - 5), z = draw(r.z0 + 5, r.z1 - dz - 5);
          const rect = box(x, z, x + dx, z + dz), pad = grow(rect, 4);
          if (overlaps(rect, reserve) || p.screens.some(s => overlaps(pad, s.rect))) continue;
          p.screens.push({ rect, height: draw(Math.max(380, r.clear - 1100), 550) });
        }
      }

      function post(x, z) {
        const r = box(x, z, x + size, z + size), pad = grow(r, 4);
        if (overlaps(r, reserve) || overlaps(r, p.lane) || p.screens.some(s => overlaps(pad, s.rect))) return;
        p.posts.push(r);
      }
      for (let i = 0; i < count; i++) {
        const z = first + i * pitch;
        for (let x = start; x + size <= w - 10; x += pitch) {
          if (i !== missing || x < cut || x > end) post(x, z);
          if (i === double && x >= cut - pitch && x <= end + pitch) {
            const t = i === count - 1 ? z - offset : z + offset;
            post(x, t);
            if (extra > 1 && x + offset + size <= w - 10) {
              post(x + offset, t);
              if (extra === 3) post(x + offset, z);
            }
          }
        }
      }
    } else if (kind === 'shaft') {
      w = pick(Math.max(48, minX), Math.min(maxX, Math.max(112, minX)));
      d = pick(Math.max(56, minZ), Math.min(maxZ, Math.max(112, minZ)));
      y0 = -Infinity; y1 = floors = Infinity;
      p.pitch = draw(3150, 4450); p.clear = p.pitch - draw(650, 1000);
      p.pier = draw(5, 8); p.depth = draw(5, 8); p.width = draw(5, 8);
      const rim = 2 + p.pier + p.depth + 5;
      const a = draw(8, 15), b = w - draw(8, 15), c = pick(rim, Math.min(rim + 6, d - rim - 10));
      const e = d - pick(rim, Math.min(rim + 6, d - c - 10));
      const cut = c + draw(4, e - c - 4), shoulder = draw(3, mid(b - a) - 2);
      p.voids = [box(a, c, b, cut), box(a, cut, b, e)];
      const narrow = p.voids[draw(0, 1)];
      if (draw(0, 1)) narrow.x0 += shoulder; else narrow.x1 -= shoulder;
      const half = draw(3, 6), x = pick(5, mid(w) - half - p.width - 3);
      p.wells = [x, w - x - p.width];
      if (draw(0, 1)) p.wells.reverse();
      port('-z', mid(w), 0, half * 2, 0, p.clear);
      // Broad side entries look across the well. Keep them off the ladder
      // wells even at the shortest pitch between the front and rear decks.
      for (const side of ['-x', '+x']) {
        const pos = draw(c + 4, e - 4);
        const reach = draw(4, Math.min(13, pos - rim + 3, d - pos - rim + 3));
        port(side, side === '-x' ? 0 : w, pos, reach * 2, 0, p.clear);
      }
    } else throw new RangeError('unknown structure ' + kind);
    const f = frame(w, d, turn);
    return { kind, w: turn % 2 ? d : w, d: turn % 2 ? w : d, floors, y0, y1, ports: ports.map(f.port), params: p };
  }

  function build(b, ox, oz, baseY, plan, band = 0) {
    const { kind, params: p, y1 } = plan, { turn } = p;
    const w = turn % 2 ? plan.d : plan.w, d = turn % 2 ? plan.w : plan.d;
    const { rect } = frame(w, d, turn, ox, oz);
    const air = (r, y, roof, id) => b.carve(rect(r), baseY + y, baseY + roof, id);
    const mass = (r, y, roof) => b.solid(rect(r), baseY + y, baseY + roof);
    const zone = (n, datum, volume, floor = FLOOR.CARPET, circuit = n) => b.zone({
      datum: baseY + datum, room: p.room - n, volume: Math.round(volume / 16000), floor, circuit
    });
    // Two columns of wall at the boundary, opened exactly at the ports.
    function entrances(id) {
      for (const a of plan.ports) {
        const x = ox + a.x, z = oz + a.z, r = mid(a.width), y = baseY + a.y;
        const mouth = a.side.endsWith('x') ? box(x, z - r, x + 2, z + r) : box(x - r, z, x + r, z + 2);
        if (a.side === '+x') { mouth.x0 -= 2; mouth.x1 -= 2; }
        if (a.side === '+z') { mouth.z0 -= 2; mouth.z1 -= 2; }
        b.carve(mouth, y, y + a.height, a.role === 'view' || a.role === 'return' ? other : id);
      }
    }
    // Four thin guard boxes resting on the slab around a rectangular cut.
    function guard(r, y, height, join = 0) {
      const { x0, z0, x1, z1 } = rect(r), y0 = baseY + y;
      const rail = (x0, z0, x1, z1) => b.part(PART.RAIL, { x0, z0, x1, z1, y0, y1: y0 + height });
      rail(x0 * 250 - 100, z0 * 250, x0 * 250, z1 * 250);
      rail(x1 * 250, z0 * 250, x1 * 250 + 100, z1 * 250);
      if (join !== -1) rail(x0 * 250, z0 * 250 - 100, x1 * 250, z0 * 250);
      if (join !== 1) rail(x0 * 250, z1 * 250, x1 * 250, z1 * 250 + 100);
    }
    let other;
    if (kind === 'stairHall') {
      const x = p.x, right = x + p.width, end = p.foot + p.run;
      const vol = p.width * (d - 4) * (y1 - p.rise / 2);
      const hall = zone(0, p.rise, vol), stair = zone(0, p.rise, vol, FLOOR.STAIR);
      air(box(x, 2, right, p.foot), 0, y1, hall);
      b.stairs(rect(box(x, p.foot, right, end)), {
        axis: ['z', '-x', '-z', 'x'][turn], floor: baseY, rise: p.rise, going: p.going,
        ceiling: baseY + y1, zone: stair
      });
      air(box(x, end, right, d - 2), p.rise, y1, hall);
      for (const post of p.posts) mass(post, 0, y1);
      const wall = p.left ? x - p.wall : right;
      const office = box(p.left ? 2 : wall + p.wall, 2, p.left ? wall : w - 2, d - 2);
      other = zone(1, p.rise, area(office) * p.clear);
      air(office, p.rise, p.rise + p.clear, other);
      const face = (a, b) => box(wall, a, wall + p.wall, b);
      air(face(end + 2, d - 5), p.rise, p.rise + p.clear, other);
      air(face(p.door, p.door + 4), p.rise, p.rise + p.clear, other);
      for (const [a, b] of p.windows) air(face(a, b), p.rise + p.sill, p.rise + p.sill + p.window, other);
      const side = plan.ports.find(a => a.role === 'view').side;
      const pass = plan.ports.find(a => a.role === 'approach' && a.side === side);
      if (pass) {
        const z = mid(p.foot) + 2, half = mid(pass.width);
        air(box(p.left ? 2 : right, z - half, p.left ? x : w - 2, z + half), 0, pass.height, hall);
      }
      entrances(hall);
    } else if (kind === 'lowPlaza') {
      const floor = box(2, 2, w - 2, d - 2);
      const vol = p.rows.reduce((v, r) => v - area(r) * (y1 - r.clear), area(floor) * y1);
      const main = zone(0, 0, vol), far = zone(0, 0, vol, FLOOR.CARPET, 2);
      air(floor, 0, y1, main);
      for (const r of p.rows) mass(r, r.clear, y1);
      air(box(2, p.far, w - 2, d - 2), 0, y1, far);
      for (const r of p.posts) mass(r, 0, y1);
      for (const s of p.screens) mass(s.rect, 0, s.height);
      other = zone(1, plan.y0, (area(p.under) + area(p.feed)) * 2600);
      air(p.feed, plan.y0, plan.y0 + 2600, other);
      air(p.under, plan.y0, plan.y0 + 2600, other);
      air(p.hole, plan.y0, p.holeClear, other);
      guard(p.hole, 0, 750);
      entrances(main);
    } else if (kind === 'shaft') {
      const room = zone(0, 0, w * d * p.clear);
      const h = Base.BAND * 250, start = Math.floor((band * h - baseY) / p.pitch) - 1;
      const stop = Math.floor(((band + 1) * h - baseY) / p.pitch) + 1;
      const [a, c] = p.voids;
      // Alternate wells. On the lower storey the pier is solid all the way
      // to the lip; the next storey has a walkable landing over that pier.
      // Build a storey of overlap so both sides of every cut see whole spans.
      for (let i = start; i <= stop; i++) {
        const y = i * p.pitch, far = i & 1, x = p.wells[far], t = 2 + p.pier;
        const z = far ? d - t : t;
        air(box(2, 2, w - 2, d - 2), y, y + p.clear, room);
        mass(box(x, far ? z : 2, x + p.width, far ? d - 2 : z), y, y + p.clear);
        air(box(x, far ? z - p.depth : z, x + p.width, far ? z : z + p.depth), y, y + p.pitch + p.clear, room);
        const lip = (oz + z) * 250, centre = (ox + x + mid(p.width)) * 250;
        b.part(PART.LADDER, { x0: centre - 250, x1: centre + 250, y0: baseY + y, y1: baseY + y + p.pitch,
          z0: lip - (far ? 125 : 0), z1: lip + (far ? 0 : 125) });
        guard(a, y, 1050, 1); guard(c, y, 1050, -1);
        const left = a.x0 !== c.x0, edge = left ? 'x0' : 'x1';
        const wideTop = a.x1 - a.x0 > c.x1 - c.x0;
        const corner = (oz + a.z1) * 250 - (wideTop ? 0 : 100);
        b.part(PART.RAIL, { x0: (ox + Math.min(a[edge], c[edge])) * 250 + (left ? 0 : 100),
          x1: (ox + Math.max(a[edge], c[edge])) * 250 - (left ? 100 : 0),
          z0: corner, z1: corner + 100, y0: baseY + y, y1: baseY + y + 1050 });
      }
      for (const r of p.voids) air(r, -Infinity, Infinity, room);
      if (start <= 0 && stop >= 0) entrances(room);
    } else throw new RangeError('unknown structure ' + kind);
  }

  return { plan, build };
});
