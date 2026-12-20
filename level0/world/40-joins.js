/* Signed rise (mm) goes from the -z port at baseY to the +z port. Build
   locally from the approach: up a stair/ladder, down a drop/chute. Reverse
   z when necessary, never the direction in which a one-way join works.
   Plan lengths and origins are in q. Port centres are on the edge, and the
   width interval starts at centre - floor(width / 2). Start with solid. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./01-base.js') : root.WorldBase,
    node ? require('./03-spans.js') : root.WorldSpans,
    node ? require('./05-kinds.js') : root.WorldKinds);
  root.WorldJoins = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Base, S, { FLOOR, PART }) {
  // Columns: open field, lanes, split level, spine, comb, pillar grid.
  // Weights within an alternative set (fronts, previews, ascent/descent);
  // percentages where a feature is optional, e.g. a ramp or a skywalk.
  const types = ['openField', 'lanes', 'splitLevel', 'spine', 'comb', 'pillarGrid'];
  const rates = {
    wallEnd:       [32,  7, 14,  6, 22, 28],
    broad:         [38, 20, 29, 50, 28, 36],
    door:          [ 4, 11,  8, 14,  4,  3],
    pair:          [ 3,  6,  4,  6,  3,  2],
    row:           [10,  6,  8, 10, 19, 12],
    throat:        [ 6, 15, 13, 12, 10,  7],
    narrowLane:    [ 4, 22,  6,  8, 12,  5],
    dogleg:        [ 3, 19,  6, 10, 12,  5],
    lowSide:       [ 6, 14, 11,  6,  7,  6],
    finish:        [19, 11, 24, 17, 20, 22],
    hairline:      [ 4,  8,  3,  2,  6,  4],
    floorSlit:     [ 4,  6,  4,  2,  4,  4],
    window:        [ 9, 12, 11, 26,  9,  8],
    highSlit:      [ 5,  7,  7,  5,  5,  5],
    ladder:        [18, 26, 15, 22, 17, 14],
    hatch:         [12, 16,  8, 10, 14, 10],
    drop:          [29, 24, 34, 17, 26, 33],
    pitField:      [46, 33, 51, 32, 42, 55],
    chute:         [19, 36, 24, 29, 27, 16],
    stair:         [61, 33, 62, 38, 51, 64],
    enclosedStair: [12, 24, 16, 25, 17, 12],
    splitSteps:    [17, 15, 33, 10, 14, 21],
    landing:       [14, 14, 26, 16, 18, 26],
    ramp:          [34, 16, 53, 18, 25, 29],
    carpetRise:    [32, 15, 37, 18, 27, 29],
    squeeze:       [15, 28, 24, 12, 18, 15],
    bridge:        [56, 39, 68, 50, 57, 66],
    skywalk:       [55, 41, 66, 47, 43, 72],
    overlook:      [47, 30, 56, 40, 49, 61],
    gallery:       [92, 84, 96, 88, 90, 95]
  };
  function rate(p, kind) { return rates[kind][types.indexOf(p.info.typology)]; }
  function chance(p, draw, kind) { return draw(1, 100) <= rate(p, kind); }
  function choose(p, draw, kinds) {
    let ticket = draw(1, kinds.reduce((sum, k) => sum + rate(p, k), 0));
    return kinds.find(k => (ticket -= rate(p, k)) <= 0);
  }
  function selectGallery(p, draw) {
    const n = draw(1, 100);
    const down = n <= rate(p, 'drop') ? 'drop' : n <= rate(p, 'drop') + rate(p, 'chute') ? 'chute' : null;
    // Keep the way up a continuous straight traverse for a one-way circuit.
    if (down) return [choose(p, draw, ['stair', 'ladder']), down];
    return [choose(p, draw, ['stair', 'ladder', 'hatch', 'enclosedStair'])];
  }

  // Placement contract. Plan rectangles are half-open q, y is the absolute
  // bottom in mm and axis is the direction of travel, not the wall tangent.
  // from/to reference district zones. No decision depends on a tile edge.
  function record(p, kind, rect, axis, y, height, from, to, flags) {
    const { x0, z0, x1, z1 } = rect, u = axis === 'x' ? 'z' : 'x';
    const rows = p.info.openings;
    const row = { id: rows.length, kind, from, to, rect, x: Math.floor((x0 + x1) / 2),
      z: Math.floor((z0 + z1) / 2), axis, y, height, sill: 0,
      width: (rect[u + '1'] - rect[u + '0']) * 250, depth: (rect[axis + '1'] - rect[axis + '0']) * 250,
      door: 0, glass: false, rail: false, oneWay: false, wayBack: null, ...flags };
    rows.push(row);
    return row;
  }
  // A floor pair is reserved as one piece. Look up a *built* two-way
  // join between those same decks, not a promise of a stair in the region.
  // Its ports and the descent both have walkable aprons on those decks.
  function descent(p, kind, rect, axis, from, to, approach, landing, height) {
    const up = p.info.openings.find(a => a.from === to && a.to === from &&
      (a.kind === 'stair' || a.kind === 'ladder') && a.approach.y === landing.y &&
      a.landing.y === approach.y);
    if (!up) throw Error(`no district return from ${kind} at ${rect.x0},${rect.z0}`);
    return record(p, kind, rect, axis, approach.y, height, from, to,
      { approach, landing, oneWay: true, wayBack: up.id, unrailed: true });
  }

  // Translate the gallery's already oriented plans. The first route rises,
  // the second, if any, starts on the high deck. Only mark the actual cut
  // as a drop, never its two dry aprons or the tunnel leading out of it.
  function gallery(p) {
    const { joins, overlook, loft } = p.info;
    if (!overlook) return;
    const { belowZone, aboveZone, above, below } = overlook;
    for (const j of joins) {
      const { rect: r, kind, params: a, ports: [first, last] } = j;
      const axis = first.side[1], u = axis === 'x' ? 'z' : 'x';
      const width = r[u + '1'] - r[u + '0'];
      function segment(start, end, w = width) {
        const left = first[u] - Math.floor(w / 2);
        return { [u + '0']: left, [u + '1']: left + w,
          [axis + '0']: first[axis] + start, [axis + '1']: first[axis] + end };
      }
      if (kind === 'drop' || kind === 'chute') {
        const hole = segment(a.apron, a.apron + a.hole, a.width);
        const way = descent(p, kind, hole, axis, aboveZone, belowZone, first, last, first.height);
        const back = p.info.openings[way.wayBack];
        const via = joins.findIndex(v => v.ports[0] === back.approach);
        p.info.waysBack.find(v => v.from === last).via = via;
        continue;
      }
      const from = j === loft ? aboveZone : belowZone, to = j === loft ? j.zone : aboveZone;
      const aperture = kind === 'hatch' ? segment(a.apron - a.hole, a.apron, a.size) :
        kind === 'ladder' ? segment(a.apron, a.apron + a.tunnel, a.size) : r;
      const rise = a.sill || 0;
      const hatch = kind === 'hatch';
      const row = record(p, kind, aperture, axis, hatch ? last.y : first.y + rise,
        hatch ? last.height : first.height - rise, from, to, { sill: rise, approach: first, landing: last });
      if (hatch) {
        // Keep the ladder's far lip clear for mounting in either direction.
        const x = aperture[u + '0'], z = a.apron - a.hole;
        record(p, 'hatch', segment(z - 1, z, a.size), axis, last.y, 990, to, to, { rail: true });
        for (const edge of [x - 1, x + a.size]) {
          const strip = { ...aperture, [u + '0']: edge, [u + '1']: edge + 1 };
          record(p, 'hatch', strip, u, last.y, 990, to, to, { rail: true });
        }
      }
      if (kind === 'stair' || kind === 'enclosedStair') {
        const start = a.apron || 0;
        row.treads = { rect: segment(start, start + a.run), axis, low: first.y, high: last.y,
          going: a.going, both: !!j.open };
      }
      if (a.door) {
        const end = last[axis] - first[axis];
        a.zone = p.zone(r, a.room);
        record(p, 'door', segment(0, a.door, a.door), axis, first.y, first.height, from, a.zone, { door: 1 });
        record(p, 'door', segment(end - a.door, end, a.door), axis, last.y, last.height, a.zone, to, { door: 1 });
      }
    }
    const axis = joins[0].ports[0].side[1];
    record(p, 'overlook', overlook.rect, axis, below, above - below + 2600, belowZone, aboveZone);
    record(p, 'gallery', overlook.gallery, axis, above, joins[0].ports[1].height, belowZone, aboveZone);
    // Guard the real aperture, not the gallery's bounding rectangle. Where
    // a flight enters this cut, leave its mouth and solid jambs alone.
    const draw = p.stream('joins.gallery.guard'), across = axis === 'z' ? 'x' : 'z';
    function guard(cut, flight, zone, y, lateral) {
      const h = draw(90, 108) * 10;
      const rail = (a, b, c, d, normal) => {
        if (a >= b || c >= d) return;
        const strip = { [across + '0']: a, [across + '1']: b, [axis + '0']: c, [axis + '1']: d };
        record(p, 'gallery', strip, normal, y, h, zone, zone, { rail: true });
      };
      const a = cut[across + '0'], b = cut[across + '1'], c = cut[axis + '0'], d = cut[axis + '1'];
      rail(a - 1, a, c, d, across);
      rail(a, b, c - 1, c, axis);
      if (lateral) {
        if (flight.open) rail(b, b + 1, c, d, across);
        else rail(b, b + 1, c, flight.rect[axis + '0'], across);
        rail(a, b, d, d + 1, axis);
      } else {
        rail(b, b + 1, c, d, across);
        const jamb = flight.open ? 0 : 2;
        const left = flight.rect[across + '0'], right = flight.rect[across + '1'];
        rail(a, left - jamb, d, d + 1, axis);
        rail(right + jamb, b, d, d + 1, axis);
        if (flight.kind === 'hatch') rail(left, right, d, d + 1, axis);
      }
    }
    guard(overlook.rect, joins[0], aboveZone, above, overlook.lateral);
    if (loft?.cut) guard(loft.cut, loft, loft.zone, loft.ports[1].y, false);
  }
  // A landing at either end. Use shorter goings when the envelope is tight;
  // the steepest average flight is 0.6, the tallest single riser 225 mm.
  function flight(draw, height, space) {
    if (!height) return { going: 0, run: 0 };
    const choices = [1, 2, 3].filter(g => g * Math.ceil(height / Math.min(225, 150 * g)) <= space);
    if (!choices.length) throw new RangeError('not enough depth for stair');
    const going = choices[draw(0, choices.length - 1)];
    const n = Math.min(Math.floor(space / going), Math.ceil(height / draw(120, Math.min(225, 150 * going))));
    return { going, run: n * going };
  }

  function plan(kind, seed, { x, z, salt }, { rise, maxW = 24, maxD = 88 }) {
    if (!Number.isInteger(rise) || !rise) throw new RangeError('expected nonzero join rise in mm');
    const draw = Base.rng(seed, 'join/' + kind, x, z, salt);
    const pick = (min, max) => {
      if (max < min) throw new RangeError('not enough space for ' + kind);
      return draw(min, max);
    };
    const down = kind === 'drop' || kind === 'chute', h = Math.abs(rise);
    const y0 = Math.min(0, rise), high = Math.max(0, rise);
    const reverse = (rise < 0) !== down;
    const p = { reverse, room: -1 - (Base.hash(seed, 'join-room/' + kind, x, z, salt) & 0x3fffffff) };
    let w, d, lower, upper;
    if (kind === 'stair' || kind === 'enclosedStair') {
      const closed = kind === 'enclosedStair';
      w = pick(closed ? 10 : 6, Math.min(24, maxW));
      if (closed) p.door = draw(5, Math.min(7, w - 4));
      const minimum = closed ? p.door + 3 : 4;
      Object.assign(p, flight(draw, h, maxD - minimum * 2));
      p.apron = draw(minimum, Math.min(14, maxD - p.run - minimum));
      d = p.apron + p.run + draw(minimum, Math.min(16, maxD - p.apron - p.run));
      upper = draw(2350, 3400); lower = closed ? draw(2300, 2800) : upper + h;
    } else if (kind === 'hatch') {
      p.size = pick(5, Math.min(10, maxW - 4));
      w = pick(p.size + 4, Math.min(23, maxW));
      p.hole = pick(6, Math.min(12, maxD - 12));
      p.apron = p.hole + pick(6, Math.min(16, maxD - p.hole - 6));
      d = p.apron + pick(6, Math.min(18, maxD - p.apron));
      lower = pick(2000, Math.min(2800, h - 500));
      upper = draw(2250, 3200);
    } else if (kind === 'ladder') {
      // The opening has its own sill, independent of the storey pitch.
      // Beyond the square tunnel, a short flight meets the target level.
      p.size = pick(8, Math.min(10, maxW - 4));
      w = draw(p.size + 4, Math.min(24, maxW));
      p.sill = draw(2000, 2700);
      Object.assign(p, flight(draw, Math.abs(h - p.sill), maxD - 14));
      p.apron = draw(6, Math.min(20, maxD - p.run - 8));
      p.tunnel = draw(4, Math.min(14, maxD - p.run - p.apron - 4));
      d = p.apron + p.tunnel + p.run + draw(4, Math.min(12, maxD - p.apron - p.tunnel - p.run));
      lower = p.sill + p.size * 250;
      upper = Math.max(0, p.sill - h) + draw(2300, 2800);
    } else if (down) {
      upper = draw(2300, 3100);
      p.width = pick(5, Math.min(kind === 'drop' ? 12 : 8, maxW - 4));
      w = draw(p.width + 4, Math.min(24, maxW));
      if (kind === 'drop') {
        lower = pick(1800, Math.min(3300, h - 500));
        p.hole = pick(5, Math.min(16, maxD - 14));
        p.apron = pick(6, Math.min(20, maxD - p.hole - 8));
        p.rim = draw(4, Math.min(10, maxD - p.hole - p.apron - 4));
        d = p.apron + p.hole + p.rim + draw(4, Math.min(18, maxD - p.apron - p.hole - p.rim));
      } else {
        // A shallow initial fall into the slot, then a real incline. Keep
        // the grade above the body's slide threshold even on short drops.
        p.sill = pick(1700, Math.min(2500, h - 900));
        p.fall = draw(360, Math.min(700, h - p.sill - 540));
        const descent = h - p.sill - p.fall;
        p.run = pick(Math.max(6, Math.ceil(descent / 165)), Math.min(Math.floor(descent / 85), maxD - 12));
        p.hole = draw(3, Math.min(6, p.run - 2));
        p.apron = pick(6, Math.min(18, maxD - p.run - 6));
        d = p.apron + p.run + draw(6, Math.min(22, maxD - p.apron - p.run));
        lower = p.sill + draw(2050, 2400);
      }
    } else throw new RangeError('unknown join ' + kind);

    const ports = [0, d].map((z, i) => {
      const top = i ? rise > 0 : rise < 0;
      return { x: Math.floor(w / 2), z, y: i ? rise : 0, side: i ? '+z' : '-z', width: p.door || w,
        height: top ? upper : lower, role: top === down ? 'approach' : down ? 'low' : 'top', walk: !down || top };
    });
    return { kind, w, d, y0, y1: Math.max(high + upper, y0 + lower), ports, params: p };
  }

  function build(b, ox, oz, baseY, { kind, w, d, y0, ports, params: p }) {
    const low = baseY + y0, high = low + Math.abs(ports[1].y);
    const bottomRoof = low + ports.find(a => a.y === y0).height;
    const topRoof = high + ports.find(a => a.y !== y0).height;
    const Z = z => oz + (p.reverse ? d - z : z);
    const centre = ox + Math.floor(w / 2);
    function rect(a, b, width = w) {
      const x0 = centre - Math.floor(width / 2);
      return { x0, x1: x0 + width, z0: Z(p.reverse ? b : a), z1: Z(p.reverse ? a : b) };
    }
    const zone = floor => b.zone({ datum: baseY, room: p.room, floor });
    const room = p.zone ?? zone(FLOOR.CARPET), a = p.apron;
    if (kind === 'hatch') {
      // The landing continues back over the approach. Cut the overhead
      // slab only at the ladder, with an intact rim on the other sides.
      b.carve(rect(0, a), low, bottomRoof, room);
      b.carve(rect(0, d), high, topRoof, room);
      b.carve(rect(a - p.hole, a, p.size), low, topRoof, room);
      const edge = Z(a) * 250;
      b.part(PART.LADDER, { x0: (centre - 1) * 250, x1: (centre + 1) * 250, y0: low, y1: high,
        z0: edge - (p.reverse ? 0 : 125), z1: edge + (p.reverse ? 125 : 0) });
    } else if (kind === 'stair' || kind === 'ladder' || kind === 'enclosedStair') {
      const jamb = p.door || 0;
      if (jamb) {
        b.carve(rect(0, jamb, p.door), low, bottomRoof, room);
        b.carve(rect(d - jamb, d, p.door), high, topRoof, room);
      }
      b.carve(rect(jamb, a), low, bottomRoof, room);
      const start = a + (p.tunnel || 0), first = low + (p.sill || 0);
      if (kind === 'ladder') {
        const edge = Z(a) * 250;
        b.part(PART.LADDER, { x0: (centre - 1) * 250, x1: (centre + 1) * 250, y0: low, y1: first,
          z0: edge - (p.reverse ? 0 : 125), z1: edge + (p.reverse ? 125 : 0) });
        b.carve(rect(a, start, p.size), first, bottomRoof, room);
      }
      if (p.run) b.stairs(rect(start, start + p.run), {
        axis: p.reverse !== (first > high) ? '-z' : 'z', floor: Math.min(first, high),
        rise: Math.abs(first - high), going: p.going, ceiling: topRoof, zone: zone(FLOOR.STAIR)
      });
      b.carve(rect(start + p.run, d - jamb), high, topRoof, room);
    } else if (kind === 'drop') {
      b.carve(rect(0, a + p.hole + p.rim), high, topRoof, room);
      b.carve(rect(a - 2, d), low, bottomRoof, room);
      b.carve(rect(a, a + p.hole, p.width), low, topRoof, room);
    } else {
      b.carve(rect(0, a + p.hole), high, topRoof, room);
      const slide = zone(FLOOR.CHUTE), y = high - p.fall, end = a + p.run;
      const slope = (low + p.sill - y) * (p.reverse ? -1 : 1);
      const plane = h => S.plane(ox, Z(a), h, 0, slope, p.run);
      b.carve(rect(a, a + p.hole, p.width), plane(y), topRoof, slide);
      b.carve(rect(a + p.hole, end, p.width), plane(y), plane(y + bottomRoof - low - p.sill), slide);
      b.carve(rect(end, d), low, bottomRoof, room);
    }
  }

  return { plan, build, record, descent, rates, chance, choose, selectGallery, gallery };
});
