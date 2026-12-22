#!/usr/bin/env node
/* Standing (where possible) and crouching plan views every metre. Area is
   the horizontal projection of the eye-level sightline fan, not an estimate
   of lit pixels. Use the actual posture for elapsed-time statistics.
   A sighting needs two azimuth neighbours at the same pitch each reaching
   1 m into the same volume, or one reaching a void or its rim floor more
   than 2 m inside. For a shaft look for the unbounded well, not merely
   its approach. Depth is horizontal, measured from the box entry.
   Light is the sum of the nominal outputs of visible steady lamps within
   the bake's 8 m horizontal throw: dark 0, dim (0,1), lit [1,4), bright >=4
   standard panels. No flicker relay, district labels or indirect light. A
   new light band must hold 10 s to distinguish two otherwise identical
   profiles, even when two other fields sustain the change. Finish
   includes the look ID, not the 16 steps of a blend around its edge. */
'use strict';

const S = require('../../level0/world/03-spans.js');
const { metres, column, BAND } = require('../../level0/world/01-base.js');
const Lights = require('../../level0/world/17-lights.js');
const Reveal = require('./world-reveal.js');

// Look for air reached *inside* a structure, not the bounding wall facing us.
// Parameter is horizontal distance. Pitched rays may enter through an opening.
function sight(world, p, eye, structures, first) {
  const boxes = [];
  for (const s of structures) {
    const key = s.kind === 'shaft' ? 'shaft' : 'great';
    if (first[key] != null) continue;
    const b = s.rect, x0 = metres(b.x0) - p.x, x1 = metres(b.x1) - p.x;
    const z0 = metres(b.z0) - p.z, z1 = metres(b.z1) - p.z;
    if (Math.hypot(Math.max(x0, -x1, 0), Math.max(z0, -z1, 0)) >= Reveal.FAR) continue;
    boxes.push({ key, x0, x1, z0, z1, base: s.baseY / 1000,
      y0: s.y0 / 1000 - p.feet - eye, y1: s.y1 / 1000 - p.feet - eye });
  }
  if (!boxes.length) return null;
  const sweeps = new Map(), point = {};
  // The adaptive fan casts midpoint rays after the endpoints. Sort by angle
  // before testing adjacency, including the wrap, and keep misses in order.
  function observe(dx, dy, dz, length, kind) {
    if (!sweeps.has(dy)) sweeps.set(dy, []);
    sweeps.get(dy).push({ dx, dy, dz, length, kind, angle: Math.atan2(dz, dx) });
  }
  function penetration(b, { dx, dy, dz, length, kind }) {
    let lo = 0, hi = length;
    function clip(v, a, c) {
      if (!v) return a < 0 && c > 0;
      lo = Math.max(lo, (v > 0 ? a : c) / v);
      hi = Math.min(hi, (v > 0 ? c : a) / v);
      return hi > lo;
    }
    if (!clip(dx, b.x0, b.x1) || !clip(dz, b.z0, b.z1) || !clip(dy, b.y0, b.y1) || hi - lo < 1) return 0;
    const shaft = b.key === 'shaft';
    function voidAt(t, x = 0, z = 0, lift = 0) {
      const s = world.support(p.x + dx * t + x, p.feet + eye + dy * t + lift, p.z + dz * t + z, 0, point);
      return s && (shaft ? s.floor === -Infinity && s.ceiling === Infinity : s.floor < b.base - 1.7);
    }
    let inVolume = !shaft;
    for (let t = lo + (shaft ? 0 : 2); t < hi; t += 0.25) {
      if (!voidAt(t + Math.min(0.125, (hi - t) / 2))) continue;
      if (t >= lo + 2) return 2;
      inVolume = true;
    }
    if (kind === 'floor' && hi === length && hi - lo > 2) {
      // A rim is a floor immediately beside the opening, not a distant
      // carpet hit anywhere in the structure's bounding rectangle.
      for (const sign of [-0.25, 0.25]) {
        if (voidAt(hi, sign, 0, 0.01) || voidAt(hi, 0, sign, 0.01)) return 2;
      }
    }
    return inVolume ? 1 : 0;
  }
  observe.finish = () => {
    for (const rays of sweeps.values()) {
      rays.sort((a, b) => a.angle - b.angle);
      for (const b of boxes) {
        if (first[b.key] != null) continue;
        let previous = 0, start = 0;
        for (let i = 0; i < rays.length; i++) {
          const depth = penetration(b, rays[i]);
          const wraps = i > 0 && i === rays.length - 1 && start;
          if (depth === 2 || depth && (previous || wraps)) {
            first[b.key] = p.seconds;
            break;
          }
          if (!i) start = depth;
          previous = depth;
        }
      }
    }
  };
  return observe;
}

function visiblePower(world, p, eye, lamps) {
  let sum = 0;
  const height = p.feet + eye, hit = {};
  for (const l of lamps) {
    if (!l.state || l.unsteady) continue;
    const dx = l.x / 1000 - p.x, dz = l.z / 1000 - p.z, dy = l.y / 1000 - height;
    if (dx * dx + dz * dz > 64 || dy <= 0 && l.kind !== 'wallLamp') continue;
    const length = Math.hypot(dx, dy, dz);
    if (length && world.ray(p.x, height, p.z, dx, dy, dz, length, hit).distance < length - 0.001) continue;
    sum += l.intensity;
  }
  return sum;
}

function lightBand(world, p, eye) {
  if (!world.lighting) return null; // synthetic geometry without a light plan
  const x = column(p.x), z = column(p.z), band = Math.floor((p.feet + eye) / metres(BAND));
  let power = 0;
  Lights.visit(world, x - 32, z - 32, x + 33, z + 33, band, (t, e, lamps) => {
    power += visiblePower(world, p, eye, lamps);
  });
  return power === 0 ? 'dark' : power < 1 ? 'dim' : power < 4 ? 'lit' : 'bright';
}

function profile(world, p, eye, observe, active) {
  const view = Reveal.map(world, p, eye, active, observe);
  // A second floor needs evidence of a surface at least a standing body
  // away in height. A horizontal ray flying over a hole is not evidence.
  const hit = {};
  let otherFloor = false;
  for (let i = 0; i < Reveal.fan.length; i += 8) {
    const [dx, dz] = Reveal.fan[i];
    for (const dy of [-1, -0.3, -0.1, 0.3]) {
      world.ray(p.x, p.feet + eye, p.z, dx, dy, dz, Reveal.FAR, hit);
      const d = hit.distance / Math.sqrt(1 + dy * dy);
      if (observe) observe(dx, dy, dz, d, hit.kind);
      if (hit.tile && (hit.kind === 'floor' || dy > 0)) {
        const level = S.floor(hit.tile, hit.index, p.x + d * dx, p.z + d * dz);
        // An upper span can be visible over its sill without showing any
        // carpet. Extrapolate the plane back to reject a continuous ramp.
        if ((hit.kind === 'floor' ? p.floor - level : level - p.floor) >= 1.7 &&
          Math.abs(S.floor(hit.tile, hit.index, p.x, p.z) - p.floor) > 0.001) otherFloor = true;
      }
    }
  }
  return { ...view, overEye: p.ceiling - p.feet - eye, otherFloor, light: lightBand(world, p, eye),
    // Clearance bands use the same eye-to-floor correction for both postures.
    ceilingBand: p.clear < 2.4 - 1e-6 ? 'low' : p.clear <= 2.8 + 1e-6 ? 'ordinary' : p.clear < 5 ? 'high' : 'hall',
    areaBand: view.area < 150 ? 'pocket' : view.area < 500 ? 'room' : 'field',
    viewBand: view.longest < 15 ? 'short' : view.longest <= 40 ? 'middle' : 'long',
    offDatum: Math.abs(p.floor - p.datum) > 0.0005, finish: p.finish };
}

// WorldLooks encodes the blend depth in the high nibble of mesh.fin.
const finish = f => `${f.floor}/${f.wall & 15}/${f.ceiling}`;

function sample(world, p, context, first, flatOnly = false) {
  const s = world.support(p.x, p.feet, p.z, 0);
  if (!s) throw new Error(`no air at ${p.distance} m`);
  const zone = S.zone(s.tile, s.zone), f = S.finish(s.tile, s.index);
  Object.assign(p, { floor: s.floor, ceiling: s.ceiling, clear: s.ceiling - s.floor, datum: zone.datum,
    finish: finish(f), rx: s.tile.rx, rz: s.tile.rz, district: zone.district });
  p.typology = context.district(p)?.typology;
  if (flatOnly) {
    p.active = Reveal.map(world, p, p.crouched ? 1 : 1.6, true);
    return;
  }
  const observe = first.shaft != null && first.great != null ? null :
    sight(world, p, p.crouched ? 1 : 1.6, context.structures(p), first);
  p.standing = p.crouched ? null : profile(world, p, 1.6, observe, true);
  p.crouch = profile(world, p, 1, p.crouched ? observe : null, p.crouched);
  p.active = p.standing || p.crouch;
  if (observe) observe.finish();
  p.usual = Math.abs(p.clear - 2.6) <= 0.0005 && p.active.viewBand === 'middle' && !p.active.offDatum &&
    s.gradeX === 0 && s.gradeZ === 0;
  if (first.shaft === p.seconds) p.shaft = true;
  if (first.great === p.seconds) p.great = true;
}

const space = ['ceilingBand', 'areaBand', 'viewBand', 'offDatum', 'otherFloor', 'finish'];
const fields = [...space, 'light'];

function measure(path, first) {
  // At least two of the changing entries must hold their new values for
  // the full next 10 s. Other entries may flicker. Novelty is tested at
  // onset against ALL observations, including ones too short to count.
  const seen = new Map(), seenSpace = new Map();
  const times = { short: 0, middle: 0, long: 0, otherFloor: 0 };
  let baseline = path[0].active, previous = 0, worst = 0, changes = 0, outside = 0;
  for (let i = 0; i < path.length; i++) {
    const p = path[i], a = p.active, room = space.map(f => a[f]).join(','), key = room + ',' + a.light;
    if (i) {
      const dt = p.seconds - path[i - 1].seconds;
      if (!p.usual) outside += dt;
      if (a.viewBand) times[a.viewBand] += dt;
      if (a.otherFloor) times.otherFloor += dt;
    }
    const novel = p.seconds - (seen.get(key) ?? -Infinity) > 300;
    const newSpace = p.seconds - (seenSpace.get(room) ?? -Infinity) > 300;
    seen.set(key, p.seconds);
    seenSpace.set(room, p.seconds);
    if (changes && p.seconds - previous < 10) continue;
    let changed = fields.filter((f) => a[f] !== baseline[f]), steadyLight = true;
    for (let j = i + 1; changed.length >= 2 && j < path.length; j++) {
      const q = path[j];
      changed = changed.filter((f) => q.active[f] === a[f]);
      if (q.active.light !== a.light) steadyLight = false;
      if (q.seconds - p.seconds < 10 || changed.length < 2) continue;
      baseline = a;
      if (novel && (newSpace || steadyLight)) {
        p.change = changed;
        changes++;
        worst = Math.max(worst, p.seconds - previous);
        previous = p.seconds;
      }
      break;
    }
  }
  const { seconds, distance, crouchSeconds } = path.at(-1);
  return { seconds, changes, outside, worst: Math.max(worst, seconds - previous),
    distance, crouchSeconds, ...times, ...first };
}

function summary(rows, gateShaft = true) {
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  const count = sum('changes'), seconds = sum('seconds'), cadence = seconds / count;
  const worst = Math.max(...rows.map((r) => r.worst)), unusual = sum('outside') / seconds;
  const shafts = rows.filter((r) => r.shaft != null && r.shaft <= 900).length;
  // Calm is the target: minutes between changes, and another storey in
  // sight seldom enough to be worth stopping for. The longest wait is
  // printed but not judged, the walker can circle one wing for minutes.
  const ok = cadence >= 150 && cadence <= 360 && sum('otherFloor') / seconds <= 0.15 &&
    (!gateShaft || shafts / rows.length >= 0.8);
  const when = (t) => t == null ? 'unseen' : t.toFixed(1) + ' s';
  const pct = (k) => (100 * sum(k) / seconds).toFixed(1) + '%';
  return { ok, text: `${count} changes (${count ? cadence.toFixed(1) + ' s/change' : 'no cadence'}), ` +
    `max gap ${worst.toFixed(1)} s, outside ${(100 * unusual).toFixed(1)}%, ` +
    (rows.length === 1 ? `shaft ${when(rows[0].shaft)}, great ${when(rows[0].great)}, ` : '') +
    `shaft by 15 min ${shafts}/${rows.length}, ${sum('distance')} m, ` +
    `views <15/15-40/>40 m ${pct('short')}/${pct('middle')}/${pct('long')}, ` +
    `another floor ${pct('otherFloor')}, crouched ${pct('crouchSeconds')}` };
}

function instrumentTests() {
  // Analytic aperture: 20 cm cannot be represented on the 25 cm grid.
  // A 12 m radius room continues into a straight 60 m lane along +X,
  // across the angular seam. Compare a slit with a real opening.
  const p = { x: 0, z: 0, feet: 0, floor: 0, seconds: 1, clear: 2.6, ceiling: 2.6 };
  const lane = (width) => profile({
    ray(x, y, z, dx, dy, dz, far, hit) {
      const reach = dx > 0 ? Math.min(60 / dx, width / (2 * Math.abs(dz))) : 0;
      hit.distance = Math.min(far, Math.max(12, reach));
      hit.nx = hit.nz = 0;
    }
  }, p, 1.6, null, false);
  const slit = lane(0.2), wide = lane(2);
  const lamp = { x: 0, y: 2600, z: 1000, state: 1, intensity: 1 };
  const fixtures = [lamp, { ...lamp, state: 0 }, { ...lamp, unsteady: 1 }, { ...lamp, z: 9000 }, { ...lamp, x: -1000 }];
  const power = visiblePower({ ray: (x, y, z, dx, dy, dz, limit) => ({ distance: dx < 0 ? 0.5 : limit }) },
    p, 1.6, fixtures);
  function changes(secondsLit, finish) {
    const path = Array.from({ length: 36 }, (_, seconds) => {
      const on = seconds >= 12 && seconds < 12 + secondsLit;
      return { seconds, active: { light: on ? 'lit' : 'dark', finish: on && finish ? '0/2/0' : '0/0/0' } };
    });
    return measure(path, {}).changes;
  }
  // Return to the starting view. A momentary bright band on the way
  // back must not make this previously seen space novel.
  function returns(brightSamples) {
    const path = Array.from({ length: 70 }, (_, seconds) => {
      const away = seconds >= 20 && seconds < 42;
      const light = seconds >= 42 && seconds < 42 + brightSamples ? 'bright' : 'lit';
      return { seconds, active: { offDatum: away, otherFloor: away, light } };
    });
    return measure(path, {}).changes;
  }
  function seen(lengths, shaft = false) {
    const first = {};
    const geometry = { support: () => shaft ? { floor: -Infinity, ceiling: Infinity } : { floor: 0, ceiling: 6 } };
    const observe = sight(geometry, p, 1.6, [{
      kind: shaft ? 'shaft' : 'stairHall', rect: { x0: 40, z0: -4, x1: 80, z1: 4 }, baseY: 0, y0: 0, y1: 6000
    }], first);
    // The middle ray arrives last, as in adaptive midpoint refinement.
    for (const i of [0, 2, 1, 3]) {
      const a = i === 3 ? Math.PI : (i - 1) * 0.01;
      observe(Math.cos(a), 0, Math.sin(a), lengths[i] ?? 8, 'wall');
    }
    observe.finish();
    return first[shaft ? 'shaft' : 'great'] != null;
  }
  return [
    [slit.rayLongest >= 60 && slit.viewBand === 'short' && wide.viewBand === 'long',
      `0.2 m slit: ${slit.rayLongest.toFixed(1)} m ray, ${slit.longest.toFixed(1)} m bundle; 2 m gap: ${wide.longest.toFixed(1)} m bundle`],
    [power === 1, 'one steady panel, excluding dead, unsteady, distant and occluded lamps'],
    [returns(1) === 1 && returns(10) === 1 && returns(11) === 2,
      'return to a known profile: a flash or 9 s of brightness is not novel; 10 s is'],
    [finish({ floor: 4, wall: 138, ceiling: 0 }) === '4/10/0' &&
      finish({ floor: 4, wall: 9, ceiling: 0 }) === '4/9/0',
      'finish keeps the look and floor, ignores blend depth'],
    [!changes(20, false) && !changes(10, true) && changes(11, true) === 1,
      'light alone never counts; light plus finish held for 9 s fails, 10 s passes'],
    [!seen([8, 10.3, 8]) && !seen([10.3, 10.3, 10.3]) && !seen([11.5, 8, 11.5]) && seen([8, 11.5, 11.5]),
      '0.3 m nick and non-neighbours rejected; adjacent 1.5 m penetrations seen'],
    [!seen([8, 10.3, 8], true) && !seen([8, 12, 8], true) && seen([8, 12.1, 8], true),
      'shaft: one ray needs more than 2 m into the well']
  ];
}

module.exports = { sample, profile, measure, summary, instrumentTests };
if (require.main === module) require('./world-walker.js').main('eye');
