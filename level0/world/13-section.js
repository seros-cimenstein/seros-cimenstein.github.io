/* Section takes a separate stream from plan. A change of ceiling needn't
   coincide with a wall. All elevations are mm relative to the fixed datum. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./10-district.js') : root.WorldDistrict,
    node ? require('./03-spans.js') : root.WorldSpans,
    node ? require('./05-kinds.js') : root.WorldKinds);
  root.WorldSection = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (D, S, { FLOOR }) {
  const { area, width, depth, rect, frame, opposite, grow, even } = D;

  // An old wing keeps one dropped floor or raised ceiling across several
  // later subdivisions. Only its entrance slopes; the rest of the walk is
  // level but the datum is still wrong, including inside the next space.
  function plate(p, pads) {
    const { datum, section } = p.info;
    if (section.calm) return;
    const draw = p.stream('section.wing'), axis = draw(0, 1) ? 'x' : 'z';
    const bounds = p.cell.bounds;
    const length = bounds[axis + '1'] - bounds[axis + '0'];
    const run = even(length * section.target / 100);
    const begin = bounds[axis + '0'];
    const drop = draw(8, 15) * (draw(0, 3) ? -10 : 10);
    const roof = [draw(19, 23), draw(33, 46), draw(62, 83)][draw(0, 2)] * 100;
    function wing(start, stop, lift, ceiling) {
      // This is one wing, even at the narrow strip joining two pads.
      // Use one continuous ramp and circuit across the planning joins.
      const r = { ...bounds, [axis + '0']: start, [axis + '1']: stop };
      const id = p.zone(r, undefined, FLOOR.CARPET, ceiling);
      const slope = S.plane(r.x0, r.z0, datum, axis === 'x' ? lift : 0, axis === 'z' ? lift : 0, 16);
      for (const pad of pads) {
        const lo = Math.max(pad[axis + '0'], start), hi = Math.min(pad[axis + '1'], stop);
        if (hi <= lo) continue;
        const bay = { ...pad, [axis + '0']: lo, [axis + '1']: hi };
        p.close(bay);
        const ramp = lift ? Math.max(0, Math.min(start + 16, hi) - lo) : 0;
        if (ramp) p.air({ ...bay, [axis + '1']: lo + ramp }, slope, datum + ceiling, id);
        if (lo + ramp < hi) p.air({ ...bay, [axis + '0']: lo + ramp }, datum + lift, datum + ceiling, id);
        section.spaces.push({ rect: bay, axis, floor: lift < 0 ? 'sunk' : lift ? 'raisedWing' : 'flat', rise: lift,
          ceiling: 'flat', height: ceiling, run: ramp });
      }
    }
    // Leave a substantial ordinary floor between the two wings. Cross
    // one roof line on the old level, the other on a shallow carpet rise.
    if (run >= 160) {
      const cut = draw(40, run / 2 - 40) * 2;
      const gap = draw(36, (length - run) / 2) * 2;
      const start = begin + draw(0, (length - run - gap) / 2) * 2;
      wing(start, start + cut, drop, roof);
      const second = roof <= 2300 ? draw(56, 77) * 100 : draw(19, 23) * 100;
      wing(start + cut + gap, start + run + gap, draw(0, 3) ? -drop : 0, second);
    } else {
      const start = begin + draw(0, (length - run) / 2) * 2;
      wing(start, start + run, drop, roof);
    }
  }
  // The ceiling doesn't follow the floor. Broad shallow soffits cross
  // several rooms, then end in mid-floor. The low leg is only a few metres
  // deep: one can duck under it or keep standing by going round the end.
  function soffits(p) {
    if (p.info.section.calm) return;
    const draw = p.stream('ceiling.fold');
    const n = draw(1, 3), { bounds } = p.cell;
    for (let i = 0; i < n; i++) {
      const alongX = draw(0, 1);
      const short = draw(6, 12) * 2, long = draw(64, 169) * 2;
      const w = alongX ? long : short, d = alongX ? short : long;
      const start = even(draw(bounds.x0 - even(w / 4), bounds.x1 - even(3 * w / 4)));
      const top = even(draw(bounds.z0 - even(d / 4), bounds.z1 - even(3 * d / 4)));
      // Even over the deepest part of a sunken plate this is a duck.
      // A 1.70 m lip is ambiguous when the feet are still on the ramp.
      const h = draw(28, 30) * 50;
      for (const r of p.pads) {
        const box = rect(Math.max(start, r.x0), Math.max(top, r.z0),
          Math.min(start + w, r.x1), Math.min(top + d, r.z1));
        if (width(box) < 2 || depth(box) < 2) continue;
        p.ops.push(b => b.solid(box, p.info.datum + h, Infinity));
        p.info.section.spaces.push({ rect: box, floor: 'existing', ceiling: 'dropped', height: h });
      }
    }
  }
  // Reserve a strip on the side of the common floor. When a broad gate
  // aligns, step straight from the raised strip down into its throat.
  function split(p, draw) {
    const { gates } = p.info;
    for (const g of gates) {
      if (g.width < 10 || p.reveals.some(t => t.gate === g)) continue;
      const { box } = frame(g.x, g.z, opposite(g.side));
      const w = Math.max(g.width, draw(16, 32) * 2), start = p.setback + 6;
      const end = start + draw(42, 100) * 2;
      const r = box(-w / 2, start, w / 2, end);
      // A raised edge is a wall to a person leaving a side pocket. Keep
      // a metre beside it even when the flight starts at an existing gate.
      const test = box(-w / 2 - 4, start, w / 2 + 4, end + 4);
      if (p.fits(test, 0)) return { r, axis: g.side[1], gate: g };
    }
    const across = draw(0, 1);
    for (const [run, span] of [[104, 36], [88, 24], [80, 16]]) {
      for (const x of [across, !across]) {
        const r = p.place(draw, x ? run : span, x ? span : run, 5, 90);
        if (r) return { r, axis: x ? 'x' : 'z' };
      }
    }
  }

  function shape(p, r, axis, floor, ceiling, draw, exit) {
    const { datum, section } = p.info;
    const x = axis === 'x', n = x ? width(r) : depth(r);
    const sub = (a, b) => x ? rect(r.x0 + a, r.z0, r.x0 + b, r.z1) : rect(r.x0, r.z0 + a, r.x1, r.z0 + b);
    function slope(h, rise, run = n, offset = 0) {
      return S.plane(r.x0 + (x ? offset : 0), r.z0 + (x ? 0 : offset), datum + h, x ? rise : 0, x ? 0 : rise, run);
    }
    const raised = floor === 'raised';
    let h = raised ? draw(38, 61) * 100 : 2600;
    if (ceiling === 'high') h = [draw(30, 35), draw(40, 50), draw(60, 90)][draw(0, 2)] * 100;
    if (ceiling === 'low') h = draw(18, 23) * 100;
    if (ceiling === 'squeeze') h = draw(28, 30) * 50;
    // Two independently planned surfaces can meet at opposite offsets.
    // Keep their combined lip within the body's 300 mm down-step limit.
    const lift = draw(8, 15) * 10;
    // Don't lose standing clearance at the last raised tread. A standing
    // centre can otherwise put the body's edge inside the descending roof.
    const end = 1750 + (floor === 'stepped' || floor === 'raked' ? lift : 0);
    const roof = ceiling === 'converging' ? slope(3400, end - 3400) :
      ceiling === 'raked' ? slope(2000, draw(8, 25) * 100) : datum + h;
    const room = p.zone(r, undefined, FLOOR.CARPET, h);
    const item = { rect: r, axis, floor, ceiling, height: h };
    if (exit) item.exit = exit;
    section.spaces.push(item);
    p.close(r);
    if (raised || floor === 'stepped') {
      const rise = raised ? draw(9, 18) * 100 : lift;
      const steps = Math.ceil(rise / 150), run = steps * draw(2, 3);
      const stair = p.zone(r, room + 1, FLOOR.STAIR, h);
      const tread = (r, axis) => p.ops.push(b => b.stairs(r, { axis, floor: datum, rise,
        going: run / steps, ceiling: roof, zone: stair }));
      tread(sub(0, run), axis); tread(sub(n - run, n), '-' + axis);
      p.air(sub(run, n - run), datum + rise, roof, room);
      item.rise = rise; item.run = run;
    } else if (floor === 'mounded') {
      const mid = Math.floor(n / 2);
      p.air(sub(0, mid), slope(0, lift, mid), roof, room);
      p.air(sub(mid, n), slope(lift, -lift, n - mid, mid), roof, room);
    } else if (floor === 'terraced') {
      const cut = Math.floor(n / 3);
      p.air(sub(0, cut), datum - lift, roof, room);
      p.air(sub(cut, n - cut), datum, roof, room);
      p.air(sub(n - cut, n), datum + lift, roof, room);
    } else {
      const y = floor === 'raked' ? slope(-lift, 2 * lift) : floor === 'sunk' ? datum - lift : datum;
      p.air(r, y, roof, room);
    }
  }

  function apply(p) {
    const { section, typology } = p.info;
    if (section.calm) return true;
    const draw = p.stream('section.shape'), floors = p.stream('section.floor'), roofs = p.stream('section.ceiling');
    let remaining = Math.floor(p.pads.reduce((s, r) => s + area(r), 0) * section.target / 420);
    if (typology === 'splitLevel') {
      const strip = split(p, draw);
      if (!strip) return false;
      shape(p, strip.r, strip.axis, 'raised', 'flat', draw, strip.gate);
      p.taken.push(grow(strip.r, 3)); remaining -= area(strip.r);
    }
    const count = p.taken.length, runs = [];
    for (let i = 0; remaining > 600 && i < 36; i++) {
      const max = i < 4 ? 110 : i < 13 ? 74 : 39;
      const w = draw(12, max) * 2, d = draw(12, max) * 2;
      if (w * d > remaining + 2500) continue;
      const r = p.place(draw, w, d, 3, 24);
      if (!r) continue;
      let floor = ['sunk', 'raked', 'terraced', 'mounded', 'stepped', 'flat', 'flat'][floors(0, 6)];
      let ceiling = ['flat', 'flat', 'high', 'high', 'low', 'converging', 'raked'][roofs(0, 6)];
      if (ceiling === 'flat' && floor === 'flat') ceiling = 'high';
      if (ceiling === 'low' && Math.min(w, d) <= 64 && roofs(0, 1)) ceiling = 'squeeze';
      if (ceiling === 'converging' && floors(0, 1)) floor = 'raked';
      const axis = draw(0, 1) ? 'z' : 'x';
      shape(p, r, axis, floor, ceiling, draw);
      // A later core may cross a terrace but not consume an entire
      // tread or leave a hand-width landing between it and the wall.
      if (floor === 'stepped') {
        const u = axis === 'x' ? 'z' : 'x', centre = D.middle(r)[u];
        runs.push({ ...r, [u + '0']: centre - 3, [u + '1']: centre + 3 });
      }
      p.taken.push(r); remaining -= area(r);
    }
    // Bearing walls and columns are continuous through the section changes.
    // Keep the raised strip and a walk down the centre of each flight.
    p.taken.length = count;
    p.taken.push(...runs);
    return true;
  }
  return { plate, soffits, apply };
});
