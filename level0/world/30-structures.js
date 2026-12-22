/* Two-step reservations. Only build writes spans, into an initially solid
   footprint. Public ports are already turned; params use the unturned plan
   (-z entry, +z far wall). Lengths are q, elevations and headrooms mm.
   The shaft runs in BOTH directions; band is an absolute world band. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./01-base.js') : root.WorldBase,
    node ? require('./05-kinds.js') : root.WorldKinds,
    node ? require('./03-spans.js') : root.WorldSpans,
    () => node ? require('./40-joins.js') : root.WorldJoins);
  root.WorldStructures = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Base, { FLOOR, PART }, S, joins) {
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
      point,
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

  // Long rooms end in a return above the approach. The high port opens
  // onto the district's returning flight; underneath is still clear carpet.
  function balcony(p, w, d, roof, draw, port) {
    const left = draw(4, mid(w) - 14), right = draw(mid(w) + 14, w - 4);
    const z = d - draw(14, 24), y = draw(3150, Math.min(4700, roof - 2100));
    p.balcony = { ...box(left, z, right, d - 2), y, slab: draw(510, 730) };
    p.guards = [
      { ...box(left, z, right, z + 1), y },
      { ...box(left, z + 1, left + 1, d - 2), y },
      { ...box(right - 1, z + 1, right, d - 2), y }
    ];
    port('+z', draw(left + 10, right - 10), d, draw(4, 7) * 2, y, roof - y, 'top');
  }
  // A common order of floors, but opposite cuts. The court keeps its
  // upper fronts, the chasm cuts right through to reveal the passages.
  function stack(p, w, d, low, deckCount, court, draw, port) {
    const { pitch, clear } = p, rim = p.rim = draw(23, Math.min(34, mid(w) - 22));
    p.void = box(rim, rim, w - rim, d - rim);
    p.decks = deckCount; p.windows = []; p.guards = []; p.bridges = []; p.returns = [];
    p.flights = [];
    // Two flights ascending in opposite directions, on either side of
    // the well. Each has a parallel bypass on every floor.
    for (const front of [true, false]) {
      const n = Math.ceil(pitch / draw(119, 145));
      const a = draw(10, mid(w) - n - 4), z = draw(8, 11);
      const strip = front ? box(a, 2, a + n, z) : box(w - a - n, d - z, w - a, d - 2);
      p.flights.push({ ...strip, front });
      const x = draw(mid(w) + 9, w - rim - 2);
      port(front ? '-z' : '+z', front ? x : w - x, front ? 0 : d, draw(5, 9) * 2, 0, clear);
    }
    const side = draw(0, 1);
    port(side ? '+x' : '-x', side ? w : 0, draw(rim + 8, d - rim - 8), draw(4, 7) * 2, 0, clear);
    if (!court) port(side ? '-x' : '+x', side ? 0 : w, draw(rim + 8, d - rim - 8), draw(4, 8) * 2, 0, clear);
    const bay = draw(15, 26), sill = draw(780, 1080), count = draw(2, Math.min(5, deckCount - 1));
    const start = draw(0, 1);
    for (let i = 1; i < deckCount; i++) {
      const y = low + i * pitch;
      if (court) {
        for (const left of [true, false]) {
          const x = left ? rim - 2 : w - rim;
          // Every window has a bay behind it. Partitions project into
          // the room and stop short of its outer circulation strip.
          for (let z = rim + draw(3, 7); z + 8 < d - rim;) {
            const end = Math.min(z + bay - draw(3, 7), d - rim - 2);
            p.windows.push({ ...box(x, z, x + 2, end), y0: y + sill, y1: y + sill + draw(860, 1110) });
            z += bay;
            if (z + 8 < d - rim && draw(0, 2)) {
              const reach = draw(6, rim - 12);
              const r = left ? box(x - reach, z - 2, x, z) : box(x + 2, z - 2, x + 2 + reach, z);
              p.returns.push({ ...r, y });
            }
          }
        }
      } else {
        // Choose separate levels without replacement. The walks do not
        // stack one above the other, so the next one down stays visible.
        const bridge = Math.floor(i * count / (deckCount - 1)) > Math.floor((i - 1) * count / (deckCount - 1));
        const width = draw(7, 15);
        let z;
        if (bridge) {
          const upper = (p.bridges.length + start) % 2;
          z = upper ? draw(mid(d), d - rim - width - 6) : draw(rim + 6, mid(d) - width);
          p.bridges.push({ ...box(rim, z, w - rim, z + width), y, slab: pitch - clear });
          for (const lip of [z, z + width - 1]) p.guards.push({ ...box(rim, lip, w - rim, lip + 1), y });
        }
        for (const lip of [rim - 1, w - rim]) {
          p.guards.push({ ...box(lip, rim, lip + 1, bridge ? z : d - rim), y });
          if (bridge) p.guards.push({ ...box(lip, z + width, lip + 1, d - rim), y });
        }
        for (const lip of [rim - 1, d - rim]) p.guards.push({ ...box(rim, lip, w - rim, lip + 1), y });
      }
    }
    // A full-height service core reaches out of a blind end wall.
    // Keep both window banks, the perimeter walk and every crossing.
    const front = draw(0, 1), inner = w - 2 * rim;
    const reach = Math.min(...p.bridges.map(q => front ? q.z0 - rim : d - rim - q.z1), mid(d) - rim);
    const span = draw(mid(inner / 2), mid(inner)), x = draw(rim + 6, w - rim - span - 6);
    const deep = draw(Math.min(9, reach - 2), reach - 2);
    p.core = front ? box(x, rim, x + span, rim + deep) : box(x, d - rim - deep, x + span, d - rim);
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
    if (kind === 'mainChamber') {
      w = pick(Math.max(minX, 240), Math.min(maxX, 440));
      d = pick(Math.max(minZ, 240), Math.min(maxZ, 440));
      y1 = draw(5700, 9100);
      balcony(p, w, d, y1, draw, port);
      p.pitch = draw(26, 43);
      p.stem = draw(1, 3); p.arm = p.stem + draw(2, 5);
      function centres(n) {
        const off = draw(13, 23), line = [];
        for (let a = off; a <= n - 13; a += p.pitch) line.push(a);
        return line;
      }
      p.xs = centres(w); p.zs = centres(p.balcony.z0);
      function lane(line) {
        const i = draw(1, line.length - 1);
        return mid(line[i] + line[i - 1]);
      }
      port('-z', lane(p.xs), 0, 2 * draw(6, 12), 0, y1);
      for (const side of ['-x', '+x']) port(side, side === '-x' ? 0 : w, lane(p.zs), 2 * draw(5, 10), 0, y1);
      // Several bays share a single worn carpet step. Keep the perimeter
      // walks, post bases' datum and suspended grid on the old level.
      const margin = () => draw(p.pitch, p.pitch * 2);
      p.rise = { ...box(margin(), draw(9, 21), w - margin(), p.balcony.z0 - draw(6, 16)),
        height: draw(9, 15) * 10 };
      // Subtract a whole corner of the grid, stopping in the aisles.
      // The front opening and the side entrance still have a clear bay.
      const left = ports.find(a => a.side === '-z').x > mid(w);
      const side = ports.find(a => a.side === (left ? '-x' : '+x'));
      const count = draw(1, Math.max(1, mid(p.xs.length) - 1));
      const stop = Math.min(side.z - mid(side.width) - 4, p.zs[draw(0, mid(p.zs.length) - 1)] + mid(p.pitch));
      const edge = left ? p.xs[count] - mid(p.pitch) : p.xs[p.xs.length - count] - mid(p.pitch);
      p.core = left ? box(2, 2, edge, stop) : box(edge, 2, w - 2, stop);
    } else if (kind === 'enclosures') {
      w = pick(Math.max(minX, 72), Math.min(maxX, 120));
      d = pick(Math.max(minZ, 200), Math.min(maxZ, 360));
      y1 = draw(6100, 9600);
      balcony(p, w, d, y1, draw, port);
      const cx = mid(w) + draw(-5, 5);
      const [left, right] = p.walk = [cx - draw(6, 10), cx + draw(6, 10)];
      p.cells = [];
      for (const west of [true, false]) {
        for (let z = draw(20, 32); z + 18 < p.balcony.z0 - 16;) {
          const end = Math.min(z + draw(20, 53), p.balcony.z0 - 16);
          const near = west ? left - draw(0, 4) : right + draw(0, 4);
          const far = west ? draw(5, near - 12) : draw(near + 12, w - 5);
          const door = draw(z + 4, end - 10);
          p.cells.push({ ...box(Math.min(near, far), z, Math.max(near, far), end),
            west, door, opening: draw(5, Math.min(12, end - door - 3)), height: draw(2100, 3650) });
          z = end + draw(4, 16);
        }
      }
      p.entry = draw(7, 12);
      port('-z', cx, 0, 2 * draw(4, 6), 0, 1200);
      port('-x', 0, 11, 12, 0, 1200);
      port('+x', w, p.balcony.z0 - 8, 12, 0, 1200);
    } else if (kind === 'court' || kind === 'chasm') {
      const court = kind === 'court';
      w = pick(Math.max(minX, 120), Math.min(maxX, court ? 226 : 174));
      d = pick(Math.max(minZ, 150), Math.min(maxZ, court ? 266 : 340));
      if (court) {
        y1 = draw(13000, 18000);
        floors = Math.min(5, Math.floor((y1 + 500) / 3300));
        p.pitch = Math.floor(y1 / floors);
      } else {
        floors = draw(2, 12) + 1;
        p.pitch = draw(3200, 3850);
        const below = draw(Math.max(1, floors - 7), Math.min(floors - 1, 7));
        y0 = -p.pitch * below;
        y1 = y0 + floors * p.pitch;
      }
      p.clear = p.pitch - draw(550, 790);
      stack(p, w, d, y0, floors, court, draw, port);
    } else if (kind === 'stairHall') {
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
      // A standing lane ends at a real overlook rather than a pinhole
      // buried under a crouch-only band. Leave a solid rim over the
      // lower room on all sides, and keep the standing route to the lip.
      p.hole = box(u - draw(4, 8), v - draw(4, 9), u + draw(4, 8), v + draw(4, 9));
      p.holeClear = y1;
      p.rows = p.rows.filter(r => !overlaps(r, grow(p.hole, 5)));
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
      // The low room's approach also runs beneath the standing lanes.
      // Break its roof between posts, on the far side of the next bay.
      // Each opening has a real lower return via the original feed.
      p.walks = []; p.cuts = []; p.stairs = [];
      const avoid = [grow(p.hole, 6), ...p.rows, ...p.screens.map(s => s.rect)];
      for (const horizontal of [false, true]) for (const side of [0, 1]) {
        const depth = horizontal ? d : w, length = horizontal ? w : d;
        const edge = draw(16, 22), a = side ? depth - edge : 2;
        const strip = (x, z, u, v) => horizontal ? box(z, x, v, u) : box(x, z, u, v);
        p.walks.push(strip(a, 2, a + edge - 2, length - 2));
        // Fold long basement walks back up into the standing lanes.
        // Check both directions, so an orthogonal pair of walks can
        // meet at an upper or lower landing rather than a long circuit.
        if (!horizontal || length >= 280) {
          const x = side ? depth - 10 : 2, n = draw(25, 29);
          for (let z = draw(22, 33); z + 2 * n + 18 < length - 23; z += 12) {
            const end = z + 2 * n + 18;
            const shell = strip(x, z, x + 8, end);
            const pad = grow(shell, 4);
            if (avoid.some(r => overlaps(r, pad)) || ports.some(a => horizontal ?
              a.side.endsWith('z') && a.x + a.width / 2 >= pad.x0 && a.x - a.width / 2 <= pad.x1 :
              a.side.endsWith('x') && a.z + a.width / 2 >= pad.z0 && a.z - a.width / 2 <= pad.z1)) continue;
            const fill = strip(a, z, a + edge - 2, end);
            if (overlaps(fill, p.under) || overlaps(fill, p.feed)) continue;
            p.posts = p.posts.filter(r => !overlaps(r, pad));
            const start = side ? x + 2 : x;
            p.stairs.push({ fill, shell, horizontal, first: strip(start, z, start + 6, z + n),
              last: strip(start, end - n, start + 6, end) });
            avoid.push(pad);
            break;
          }
        }
        for (let z = draw(22, 36); z < length - 36;) {
          const width = draw(7, Math.min(edge - 8, 12)), end = Math.min(length - 22, z + draw(16, 32));
          const x = side ? depth - 6 - width : 6;
          const cut = strip(x, z, x + width, end);
          if (avoid.some(r => overlaps(r, grow(cut, 2)))) { z += 4; continue; }
          p.posts = p.posts.filter(r => !overlaps(r, grow(cut, 4)));
          p.cuts.push(cut);
          z = end + draw(56, 92);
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
    // A sequence returns to a place you can actually stand, not the
    // bounding-box centre (often air above a pit).
    const f = frame(w, d, turn), top = ports.find(a => a.role === 'top');
    let outlook;
    if (top) outlook = [top.x, top.z, 1];
    else if (kind === 'lowPlaza') outlook = [p.hole.x0 - 3, mid(p.hole.z0 + p.hole.z1), 0];
    else if (kind === 'shaft') outlook = [mid(w), p.voids[0].z0 - 3, 1];
    else if (kind === 'court') {
      const q = p.windows[0];
      outlook = [q.x0 - 3, mid(q.z0 + q.z1), 1];
    } else {
      const q = p.bridges.at(-1);
      outlook = [mid(q.x0 + q.x1), mid(q.z0 + q.z1), q.y / p.pitch];
    }
    const [vx, vz] = f.point(outlook[0], outlook[1]);
    return { kind, w: turn % 2 ? d : w, d: turn % 2 ? w : d, floors, y0, y1,
      ports: ports.map(f.port), params: p, outlook: { x: vx, z: vz, level: outlook[2] } };
  }

  // Register paned openings and guard strips in the same district list
  // as ordinary galleries. Rotate the actual lip, not just its centre.
  function fittings(district, item) {
    const { params: p, rect: r } = item;
    if (!p.guards) return;
    const w = r.x1 - r.x0, d = r.z1 - r.z0;
    const local = frame(p.turn % 2 ? d : w, p.turn % 2 ? w : d, p.turn, r.x0, r.z0);
    const ids = [];
    for (let i = 0; i < (p.decks || 2); i++) {
      const y = p.decks ? item.y0 + i * p.pitch : i * p.balcony.y;
      const room = p.decks ? r : i ? local.rect(p.balcony) : r;
      ids.push(district.zone(room, p.room - i, FLOOR.CARPET, p.clear || item.y1 - y, 0, y));
    }
    function record(q, id, y, height, flags) {
      const a = local.rect(q), axis = a.x1 - a.x0 < a.z1 - a.z0 ? 'x' : 'z';
      joins().record(district, flags.rail ? 'overlook' : 'window', a, axis, y, height, id, id, flags);
    }
    for (const q of p.guards) {
      const id = p.decks ? ids[(q.y - item.y0) / p.pitch] : ids[1];
      record(q, id, q.y, 1000, { rail: true });
    }
    for (const q of p.windows || []) {
      const i = Math.floor(q.y0 / p.pitch);
      record(q, ids[i], q.y0, q.y1 - q.y0, { glass: true, view: true, sill: q.y0 - i * p.pitch });
    }
    return ids;
  }

  function build(b, ox, oz, baseY, plan, band = 0, rooms) {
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
    if (kind === 'mainChamber' || kind === 'enclosures') {
      const deck = p.balcony, hall = rooms?.[0] ?? zone(0, 0, w * d * y1);
      const landing = rooms?.[1] ?? zone(1, deck.y, area(deck) * (y1 - deck.y));
      air(box(2, 2, w - 2, d - 2), 0, y1, hall);
      mass(deck, deck.y - deck.slab, deck.y);
      air(deck, deck.y, y1, landing);
      if (kind === 'mainChamber') {
        const { arm, stem, rise } = p;
        mass(rise, 0, rise.height);
        b.finish(rect(rise), { floor: FLOOR.FELT }, hall);
        mass(p.core, 0, y1);
        for (const x of p.xs) for (const z of p.zs) {
          mass(box(x - stem, z - arm, x + stem, z + arm), 0, y1);
          mass(box(x - arm, z - stem, x + arm, z + stem), 0, y1);
        }
      } else {
        for (const { x0, z0, x1, z1, west, door, opening, height } of p.cells) {
          const face = west ? x1 - 2 : x0, back = west ? x0 : x1 - 2;
          mass(box(x0, z0, x1, z0 + 2), 0, height);
          mass(box(x0, z1 - 2, x1, z1), 0, height);
          mass(box(back, z0, back + 2, z1), 0, height);
          mass(box(face, z0, face + 2, door), 0, height);
          mass(box(face, door + opening, face + 2, z1), 0, height);
        }
        // The approach ceiling drops over a stretch of carpet, not a
        // lintel hung in a full-height wall.
        mass(box(2, 2, w - 2, p.entry), 1200, y1);
        mass(box(2, p.entry, p.entry, 18), 1200, y1);
        mass(box(w - p.entry, deck.z0 - 16, w - 2, deck.z0), 1200, y1);
      }
      entrances(hall);
    } else if (kind === 'court' || kind === 'chasm') {
      const court = kind === 'court', { pitch, clear, decks, rim } = p;
      const floor = box(2, 2, w - 2, d - 2), well = p.void;
      const levels = [];
      for (let i = 0; i < decks; i++) {
        const y = plan.y0 + i * pitch;
        const id = rooms?.[i] ?? zone(i, y, (area(floor) - area(well)) * clear);
        levels.push(id);
        air(floor, y, i === decks - 1 ? y1 : y + clear, id);
      }
      air(well, plan.y0, y1, levels[0]);
      mass(p.core, plan.y0, y1);
      if (court) {
        // On the ground floor the room continues underneath the upper
        // rooms. A solid spandrel closes all four upper walls.
        for (const x of [rim - 2, w - rim]) mass(box(x, rim, x + 2, d - rim), clear, y1);
        for (const z of [rim - 2, d - rim]) mass(box(rim - 2, z, w - rim + 2, z + 2), clear, y1);
        for (const q of p.windows) air(q, q.y0, q.y1, levels[Math.floor(q.y0 / pitch)]);
        for (const q of p.returns) mass(q, q.y, q.y + pitch);
      } else {
        for (const q of p.bridges) {
          mass(q, q.y - q.slab, q.y);
          air(q, q.y, q.y + clear, levels[(q.y - plan.y0) / pitch]);
        }
      }
      // Overlapping flights use the tread below as their soffit datum.
      // A horizontal ceiling here would cut the next flight in half.
      for (const flight of p.flights) {
        const n = flight.x1 - flight.x0;
        mass(box(flight.x0, flight.z0 - 2, flight.x1, flight.z1 + 2), plan.y0, y1);
        for (let i = 0; i < decks - 1; i++) {
          const low = plan.y0 + i * pitch, stair = zone(i, low, area(flight) * clear, FLOOR.STAIR);
          for (let j = 0; j < n; j++) {
            const x = flight.front ? flight.x0 + j : flight.x1 - j - 1;
            const y = low + Math.round(pitch * (j + 1) / n);
            air(box(x, flight.z0, x + 1, flight.z1), y, y + clear, stair);
          }
        }
      }
      entrances(levels[-plan.y0 / pitch]);
    } else if (kind === 'stairHall') {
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
      for (const walk of p.walks) air(walk, plan.y0, plan.y0 + 2600, other);
      for (const cut of p.cuts) {
        air(cut, plan.y0, y1, other);
        guard(cut, 0, 850);
      }
      for (const { fill, shell, first, last, horizontal } of p.stairs) {
        mass(fill, plan.y0, 0);
        const steps = zone(2, 0, area(shell) * y1, FLOOR.STAIR);
        const forward = turn + (horizontal ? 3 : 0);
        for (const [flight, rotation] of [[first, forward], [last, forward + 2]]) {
          mass(horizontal ? box(flight.x0, shell.z0, flight.x1, shell.z1) :
            box(shell.x0, flight.z0, shell.x1, flight.z1), 0, y1);
          b.stairs(rect(flight), {
            axis: ['z', '-x', '-z', 'x'][rotation % 4], floor: baseY + plan.y0,
            rise: -plan.y0, going: 1, ceiling: baseY + y1, zone: steps
          });
        }
      }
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

  // Lesser footprints are drawn before finding a site. The same numbers
  // drive the cut, the portals, the return paths and the variation check.
  // Distances in q; pitches, headroom, slot and rises in mm.
  const RANGES = {
    atrium: { w: [60, 104], d: [66, 119], pitch: [3100, 4070], rim: [11, 17], decks: [2, 3], slot: [350, 790] },
    terraces: { w: [38, 86], steps: [3, 8], tread: [4, 9], riser: [100, 186], path: [6, 14], crown: [7, 22] },
    pitField: { cols: [2, 6], rows: [3, 8], pitW: [5, 15], pitD: [5, 17], aisle: [5, 10], pitch: [2920, 4480] },
    squeezeHall: { w: [16, 43], d: [120, 200], roof: [2450, 3900], lift: [280, 680], throat: [8, 16] },
    restlessFloor: { w: [50, 87], d: [67, 102], pitch: [2860, 3950], pitW: [6, 14], pitD: [7, 15], lift: [190, 360] },
    stairToNowhere: { w: [26, 55], steps: [8, 22], tread: [2, 3], riser: [125, 196], crown: [6, 15] },
    bridge: { w: [33, 72], span: [15, 53], rise: [2530, 4110], path: [6, 15] },
    walkableWall: { w: [10, 22], d: [43, 106], shift: [2, 5], roof: [2050, 3420] },
    cvEcho: { east: [10, 43], south: [9, 32], north: [3, 16] },
    blackoutHall: { w: [34, 66], d: [82, 151], roof: [2850, 5270], lobby: [18, 31], slot: [6, 12] }
  };
  const LESSER = Object.keys(RANGES);
  function dimensions(kind, seed, { x, z, salt }) {
    const draw = Base.rng(seed, 'lesser.form.' + kind, x, z, salt);
    const turn = draw(0, 3), a = { turn };
    for (const [name, [lo, hi]] of Object.entries(RANGES[kind])) a[name] = draw(lo, hi);
    let { w, d } = a;
    if (kind === 'terraces' || kind === 'stairToNowhere') d = 24 + a.crown + a.steps * a.tread * (kind === 'terraces' ? 2 : 1);
    if (kind === 'pitField') {
      w = 28 + a.cols * (a.pitW + a.aisle);
      d = Math.max(56, 20 + a.rows * (a.pitD + a.aisle));
    }
    if (kind === 'bridge') d = 24 + a.span + 2 * Math.ceil(a.rise / 138);
    if (kind === 'cvEcho') { w = 40 + a.east; d = a.north + 32 + a.south; }
    return { w: w + w % 2, d: d + d % 2, turn, params: a };
  }

  // The local plan has its entrance at -z. Rotate the actual flight,
  // openings, plane gradients and rail strips together with the footprint.
  function lesser(p) {
    const J = joins(), { info, cell, seed } = p, { datum } = info;
    const draw = p.stream('lesser.site');
    let kind = cell.lesser, shape, r;
    if (!kind) return;
    for (let i = 0; i < 12 && !r; i++) {
      // A long hall doesn't fit every plate. Try different proportions and
      // orientations first; spend a leftover bay on a smaller regional kin.
      if (i === 6 || i === 0 && p.look.id && kind === 'cvEcho') {
        const kin = p.look.id ? p.region.lean.filter(k => k !== 'cvEcho') : p.region.lean;
        kind = kin[draw(0, kin.length - 1)];
      }
      if (i === 9) kind = 'walkableWall';
      shape = dimensions(kind, seed, { x: cell.x, z: cell.z, salt: info.rerolls * 12 + i });
      const { w, d, turn } = shape;
      r = p.place(draw, turn % 2 ? d : w, turn % 2 ? w : d, 8, 60);
      if (r && kind === 'cvEcho' && p.region.home && overlaps(r, grow(p.region.home.bounds, 216))) r = null;
    }
    if (!r) return;
    p.taken.push(grow(r, 3)); p.mask.push([r, 0]); p.close(r);
    const { w, d, turn, params: a } = shape;
    const { rect, port } = frame(w, d, turn, r.x0, r.z0);
    const dir = ['z', '-x', '-z', 'x'][turn], axis = dir.at(-1), u = axis === 'x' ? 'z' : 'x';
    const opposite = dir[0] === '-' ? axis : '-' + axis;
    const ports = [], main = p.zone(r), drawForm = p.stream('lesser.detail.' + kind);
    const item = info.lesser = { kind, rect: r, params: a, baseY: datum, y0: datum, y1: datum, ports };
    const local = (x, z, y) => {
      const c = rect(box(x, z, x, z));
      return { x: c.x0, z: c.z0, y: datum + y };
    };
    function slope(z, h, rise, run) {
      const c = local(0, z, h), delta = dir[0] === '-' ? -rise : rise;
      return S.plane(c.x, c.z, c.y, axis === 'x' ? delta : 0, axis === 'z' ? delta : 0, run);
    }
    const height = h => Array.isArray(h) ? h : h + datum;
    const air = (q, y, h, room = main) => p.air(rect(q), height(y), height(h), room);
    const mass = (q, y = -Infinity, h = Infinity) => p.ops.push(b => b.solid(rect(q), height(y), height(h)));
    const open = (name, q, normal, y, h, from, to, flags) =>
      J.record(p, name, rect(q), normal, y + datum, h, from, to, flags);
    function mouth(side, c, half, h, room = main, length = 2) {
      const x = side === '-x' ? 0 : side === '+x' ? w : c;
      const z = side === '-z' ? 0 : side === '+z' ? d : c;
      const q = side === '-x' ? box(0, c - half, length, c + half) :
        side === '+x' ? box(w - length, c - half, w, c + half) :
        side === '-z' ? box(c - half, 0, c + half, length) : box(c - half, d - length, c + half, d);
      const a = port({ x, z, side, y: datum, width: 2 * half, height: h, role: 'approach', walk: true });
      ports.push(a);
      air(q, 0, h, room);
      open('broad', q, a.side[1], 0, h, p.common, room);
    }
    function stairs(q, low, high, roof, going, back, from, to, name = 'stair') {
      const tread = rect(q), axisDir = back ? opposite : dir;
      const start = back ? q.z1 + 3 : q.z0 - 3, stop = back ? q.z0 - 3 : q.z1 + 3;
      const c = mid(q.x0 + q.x1), zone = p.zone(tread, undefined, FLOOR.STAIR);
      p.ops.push(b => b.stairs(tread, { axis: axisDir, floor: datum + low,
        rise: high - low, going, ceiling: datum + roof, zone }));
      return open(name, q, axis, low, roof - low, from, to, {
        approach: local(c, start, low), landing: local(c, stop, high),
        treads: { rect: tread, axis: axisDir, low: datum + low, high: datum + high, going, both: high - low > 1200 }
      });
    }
    const chance = name => J.chance(p, drawForm, name);
    function rail(q, y, room, name, normal = u) {
      open(name, q, normal, y, drawForm(90, 108) * 10, room, room, { rail: true });
    }
    const cx = mid(w), cz = mid(d);
    let roof = a.roof || drawForm(24, 39) * 100;
    if (kind === 'blackoutHall') {
      // Two exterior approaches to the lit vestibule but only a single
      // opening between it and the unlit hall. No borrowed light at rear.
      const end = a.lobby + 2, west = drawForm(0, 1);
      const span = drawForm(24, Math.min(36, w - 4));
      const x = west ? 2 : w - 2 - span;
      const lobby = a.bright = box(x, 2, x + span, end);
      // The light stops at the opening, not the ceiling grid. From
      // the dark side there must be no band of wall above the gap.
      const bright = p.zone(rect(lobby), undefined, FLOOR.CARPET, roof);
      const door = x + drawForm(4, span - a.slot - 4);
      const gap = box(door, end, door + a.slot, end + 2);
      air(lobby, 0, roof, bright);
      air(gap, 0, roof);
      open('broad', gap, axis, 0, roof, bright, main);
      air(box(2, end + 2, w - 2, d - 2), 0, roof);
      mouth('-z', x + mid(span), drawForm(4, 7), roof, bright);
      mouth(west ? '-x' : '+x', mid(end) + 2, drawForm(3, 6), roof, bright);
      const step = drawForm(18, 28);
      for (let z = end + step; z + 10 < d; z += step) {
        const u = drawForm(0, 1) ? 2 : w - drawForm(7, 13);
        mass(box(u, z, u === 2 ? drawForm(7, 13) : w - 2, z + drawForm(2, 5)));
      }
    } else if (kind === 'cvEcho') {
      // render/01-chunks.js:36–43, inclusive metre cells. Room 0 is
      // [2,10)², the west doorway [4,6), A and C both start at 6.
      // Keep the original room and mouths; vary how far A and C survive.
      roof = 2600;
      const z = a.north;
      air(box(8, z, 40, z + 32), 0, roof);
      mouth('-x', z + 12, 4, roof, main, 8);
      mouth('+x', z + 24, 8, roof, main, w - 40);
      mouth('+z', 32, 8, roof, main, d - z - 32);
    } else if (kind === 'atrium') {
      const { pitch, rim, decks, slot } = a, cut = box(rim, rim, w - rim, d - rim);
      const hall = box(2, 2, w - 2, d - 2), run = Math.ceil(pitch / 140);
      const clear = pitch - drawForm(510, 820), front = drawForm(11, 18);
      const floors = [main];
      roof = (decks - 1) * pitch + drawForm(2350, 3700);
      for (let i = 0; i < decks; i++) {
        if (i) floors.push(p.zone(r));
        p.storey(i);
        air(hall, i * pitch, i + 1 === decks ? roof : i * pitch + clear, floors[i]);
      }
      air(cut, 0, roof);
      for (let i = 1; i < decks; i++) {
        const y = pitch * i, h = i + 1 === decks ? roof : y + clear;
        const flight = i === 1 ? box(2, front, rim - 2, front + run) :
          box(w - rim + 2, d - front - run, w - 2, d - front);
        // The opening must clear the full ascent, not just the top step.
        mass(flight, y - pitch, h);
        stairs(flight, y - pitch, y, h, 1, i === 2, floors[i - 1], floors[i]);
        const screen = box(rim, rim - 2, w - rim, rim);
        mass(screen, y, h);
        const sky = i === 1 && chance('skywalk');
        const span = drawForm(6, 10), x = drawForm(rim + 11, w - rim - span - 3);
        const slit = box(rim + drawForm(2, 4), rim - 2, sky ? x - 2 : w - rim - drawForm(2, 6), rim);
        air(slit, y, y + slot, floors[i]);
        open('overlook', slit, axis, y, slot, floors[i], main, { view: true });
        const gallery = box(rim, d - rim, w - rim, d - 2);
        const unrailed = !sky && !chance('overlook');
        open('gallery', gallery, axis, y, h - y, floors[i], main, { unrailed });
        for (const x of [rim - 1, w - rim]) rail(box(x, rim, x + 1, d - rim), y, floors[i], 'gallery');
        if (!unrailed) {
          const back = (l, r) => rail(box(l, d - rim, r, d - rim + 1), y, floors[i], 'overlook', axis);
          if (sky) { back(rim, x); back(x + span, w - rim); }
          else back(rim, w - rim);
        }
        if (sky) {
          // A bridge crossing the well needs a proper landing, not a
          // walkway running straight into the low overlook slot.
          const walk = box(x, rim, x + span, d - rim);
          mass(walk, y - pitch + clear, y);
          air(walk, y, roof, floors[i]);
          const end = box(x, rim - 2, x + span, rim);
          air(end, y, h, floors[i]);
          for (const edge of [x, x + span - 1]) rail(box(edge, rim, edge + 1, d - rim), y, floors[i], 'skywalk');
          open('skywalk', walk, axis, y, roof - y, floors[i], floors[i]);
        }
      }
      mouth('-z', cx, drawForm(4, mid(w - 2 * rim)), clear);
      mouth('+z', cx + drawForm(-5, 5), drawForm(4, 10), clear);
      // Let a long flank meet the ordinary floor. Seen obliquely, the
      // underside of the balcony first reads as the ordinary ceiling.
      if (chance('gallery')) mouth('+x', cz, drawForm(7, cz - 5), clear);
    } else if (kind === 'pitField' || kind === 'restlessFloor') {
      const { pitch, pitW, pitD } = a, run = Math.ceil(pitch / 138), lower = p.zone(r);
      p.storey(-1); item.y0 -= pitch;
      const field = box(2, 2, w - 2, d - 2);
      (p.sunken ??= []).push({ rect: r, room: rect(field), axis: u, low: datum - pitch });
      air(field, 0, roof);
      air(field, -pitch, -drawForm(500, 760), lower);
      // A continuous lower carpet collects every deep hole. Keep an
      // unobstructed aisle to a common stair on *both* levels.
      // Bring the foot of each pit flight in from the blind corner.
      // Face the room below and climb towards the entrance, not vice versa.
      const end = d - 10 - run;
      const start = drawForm(kind === 'pitField' ? Math.max(10, end - 16) : 10, end);
      const wing = kind === 'pitField' ? 17 : 11;
      const flight = box(2, start, wing, start + run);
      mass(flight);
      stairs(flight, -pitch, 0, roof, 1, false, lower, main);
      function pit(q, deep) {
        if (!deep) { air(q, -drawForm(130, 260), roof); return; }
        air(q, -pitch, roof, lower);
        const c = mid(q.x0 + q.x1);
        J.descent(p, kind === 'pitField' ? 'pitField' : 'drop', rect(q), axis, main, lower,
          local(c, q.z0 - 3, 0), local(c, mid(q.z0 + q.z1), -pitch), roof);
      }
      let second;
      if (kind === 'pitField') {
        // The far aisle must not end under a whole field of holes, with
        // the only visible way up facing away across the room. Bring it
        // back to the other entrance on the unused opposite margin.
        second = d - start - run;
        const oppositeWing = 6 + a.aisle;
        const returnFlight = box(w - oppositeWing, second, w - 2, second + run);
        mass(returnFlight);
        stairs(returnFlight, -pitch, 0, roof, 1, true, lower, main);
        const { cols, rows, aisle } = a, first = drawForm(0, cols - 1), last = drawForm(0, rows - 1);
        const railed = chance('bridge') ? drawForm(1, cols - 1) : 0;
        // On a long field, the solid strips between holes continue down
        // as supporting walls. Alternate the free end, leaving a broad
        // edge aisle that leads directly to each of the two flights.
        const supports = p.stream('pit.bearing');
        // Even a short field can have a broad uninterrupted diagonal
        // below it. Carry one web down between its holes as well.
        for (let j = Math.min(rows - 2, supports(1, 2)); j < rows - 1; j += supports(2, 3)) {
          const z = 10 + j * (pitD + aisle) + pitD;
          const inset = Math.min(supports(5, 10), mid(w - wing - oppositeWing - 2));
          const left = z >= d / 2 || z + 6 > start;
          const right = z < d / 2 || z < second + run + 4;
          mass(box(left ? wing + inset : 2, z, right ? w - oppositeWing - inset : w - 2, z + 2), -pitch, -500);
          // Return the bearing into one of the solid aisles. Leave the
          // next row and both stair approaches open beyond the wall end.
          if (cols > 2) {
            const x = 20 + supports(1, cols - 2) * (pitW + aisle) + pitW;
            const length = supports(4, pitD + aisle - 3);
            mass(box(x, z - length, x + 2, z), -pitch, -500);
          }
        }
        for (let i = 0; i < cols; i++) {
          const x = 20 + i * (pitW + aisle);
          for (let j = 0; j < rows; j++) {
            const z = 10 + j * (pitD + aisle);
            pit(box(x, z, x + pitW, z + pitD), (i === first && j === last) || chance('pitField'));
          }
          if (i === railed && railed) {
            const end = 10 + rows * (pitD + aisle) - aisle;
            for (const edge of [x - aisle, x - 1]) rail(box(edge, 10, edge + 1, end), 0, main, 'bridge');
          }
        }
      } else {
        const side = drawForm(18, w - 10 - pitW), z = d - 10 - pitD;
        pit(box(side, z, side + pitW, z + pitD), true);
        const spread = mid(z - 19), width = drawForm(8, w - 31);
        const rug = box(18, 10, 18 + width, 10 + 2 * spread);
        mass(rug, -400, roof);
        air({ ...rug, z1: 10 + spread }, slope(10, 0, a.lift, spread), roof);
        air({ ...rug, z0: 10 + spread }, slope(10 + spread, a.lift, -a.lift, spread), roof);
        open('carpetRise', rug, axis, 0, roof, main, main);
        for (let j = 9; j + 5 < z - 4; j += 9) pit(box(w - 10, j, w - 4, j + drawForm(4, 7)), false);
      }
      mouth('-z', cx, drawForm(4, 7), roof);
      mouth('+z', cx, drawForm(4, 7), roof);
      if (chance('gallery')) {
        const centre = second ? mid(second) : cz;
        mouth('+x', centre, drawForm(3, centre - 2), roof);
      }
    } else if (kind === 'squeezeHall') {
      // The carpet climbs and the ceiling descends independently. Keep
      // level ground at both portals, and 1200 mm at the narrowest point.
      const stop = d - 18 - a.throat, run = stop - 7, head = 1200 + a.lift;
      air(box(2, 2, w - 2, 7), 0, roof);
      air(box(2, 7, w - 2, stop), slope(7, 0, a.lift, run), slope(7, roof, head - roof, run));
      const throat = box(2, stop, w - 2, stop + a.throat);
      air(throat, a.lift, head);
      open('squeeze', throat, axis, a.lift, 1200, main, main);
      air(box(2, d - 18, w - 2, d - 6), slope(d - 18, a.lift, -a.lift, 12), roof);
      air(box(2, d - 6, w - 2, d - 2), 0, roof);
      mouth('-z', cx, drawForm(3, cx - 2), roof);
      mouth('+z', cx, drawForm(2, cx - 3), roof);
    } else if (kind === 'walkableWall') {
      const opening = box(2, 2, w - 2, d - 2);
      air(opening, 0, roof);
      const shift = Math.min(a.shift, w - 8);
      mass(box(2, cz - 8, 2 + shift, cz - 4));
      mass(box(w - 2 - shift, cz + 4, w - 2, cz + 8));
      mouth('-z', cx, drawForm(2, cx - 2), roof);
      mouth('+z', cx, drawForm(2, cx - 2), roof);
      const sill = drawForm(800, 1100), window = box(0, 6, 2, cz - 10);
      air(window, sill, sill + 780);
      open('window', window, u, sill, 780, main, p.common, { glass: true, view: true, sill });
      open('dogleg', box(2, cz - 4, w - 2, cz + 4), axis, 0, roof, p.common, main);
    } else {
      const bridge = kind === 'bridge', hall = kind === 'terraces';
      const rise = a.rise || a.riser * a.steps, going = a.tread || 1;
      const run = bridge ? Math.ceil(rise / 138) : a.steps * going;
      const left = hall ? a.path + 2 : drawForm(7, bridge ? w - a.path - 7 : cx);
      const right = hall ? w - 2 : bridge ? left + a.path : drawForm(left + 6, w - 4);
      const stop = 12 + run, end = stop + (a.span || a.crown), top = p.zone(r);
      roof = rise + drawForm(2200, 4300);
      air(box(2, 2, w - 2, d - 2), 0, roof);
      const deck = box(left, stop, right, end);
      const landing = bridge ? 'bridge' : 'landing';
      const access = hall ? 'splitSteps' : 'stair';
      stairs(box(left, 12, right, stop), 0, rise, roof, going, false, main, top, access);
      if (hall || bridge) stairs(box(left, end, right, end + run), 0, rise, roof, going, true, main, top, access);
      mass(deck, bridge ? rise - drawForm(490, 710) : 0, rise);
      air(deck, rise, roof, top);
      open(landing, deck, axis, rise, roof - rise, main, top);
      if (bridge || rise > 1200) {
        rail(box(left, stop, left + 1, end), rise, top, landing);
        if (!hall) rail(box(right - 1, stop, right, end), rise, top, landing);
        if (!bridge && !hall) rail(box(left + 1, end - 1, right - 1, end), rise, top, landing, axis);
      }
      // Turn under the ordinary ceiling before the stair hall rises.
      // Both entire ends, not just a slot the width of the opening.
      const head = Math.min(roof, 2600);
      if (head < roof) {
        mass(box(2, 2, w - 2, 10), head, roof);
        mass(box(2, d - 10, w - 2, d - 2), head, roof);
      }
      mouth('-z', cx, drawForm(3, cx - 3), head);
      mouth('+z', cx, drawForm(3, cx - 3), head);
      if (bridge) mouth('+x', mid(stop + end), drawForm(5, mid(end - stop) + 6), roof);
    }
    item.y1 += roof;
  }

  return { plan, build, fittings, lesser, dimensions, RANGES, LESSER };
});
