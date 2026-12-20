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
    if (kind === 'stair') {
      w = pick(6, Math.min(24, maxW));
      Object.assign(p, flight(draw, h, maxD - 8));
      p.apron = draw(4, Math.min(14, maxD - p.run - 4));
      d = p.apron + p.run + draw(4, Math.min(16, maxD - p.apron - p.run));
      upper = draw(2350, 3400); lower = upper + h;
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
      return { x: Math.floor(w / 2), z, y: i ? rise : 0, side: i ? '+z' : '-z', width: w,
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
    const room = zone(FLOOR.CARPET), a = p.apron;
    if (kind === 'stair' || kind === 'ladder') {
      b.carve(rect(0, a), low, bottomRoof, room);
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
      b.carve(rect(start + p.run, d), high, topRoof, room);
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

  return { plan, build };
});
