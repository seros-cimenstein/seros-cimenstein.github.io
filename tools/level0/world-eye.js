#!/usr/bin/env node
/* Standing (where possible) and crouching plan views every metre. Area is
   the horizontal projection of the eye-level sightline fan, not an estimate
   of lit pixels. Use the actual posture for elapsed-time statistics. */
'use strict';

const S = require('../../level0/world/03-spans.js');
const { metres } = require('../../level0/world/01-base.js');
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
    boxes.push({ key, x0, x1, z0, z1, y0: s.y0 / 1000 - p.feet - eye, y1: s.y1 / 1000 - p.feet - eye });
  }
  if (!boxes.length) return null;
  return (dx, dy, dz, length) => {
    for (const b of boxes) {
      if (first[b.key] != null) continue;
      let lo = 0, hi = length;
      function clip(v, a, c) {
        if (!v) return a < 0 && c > 0;
        lo = Math.max(lo, (v > 0 ? a : c) / v);
        hi = Math.min(hi, (v > 0 ? c : a) / v);
        return hi > lo;
      }
      if (clip(dx, b.x0, b.x1) && clip(dz, b.z0, b.z1) && clip(dy, b.y0, b.y1) && hi - lo >= 0.25) {
        // Seeing a shaft's entrance or its ladder is not seeing the well.
        // Require a real unbounded column on the unoccluded part of the ray.
        if (b.key === 'shaft') {
          let voidSeen = false;
          const point = {};
          for (let t = lo + 0.125; t <= hi; t += 0.25) {
            const s = world.support(p.x + dx * t, p.feet + eye + dy * t, p.z + dz * t, 0, point);
            if (s && s.floor === -Infinity && s.ceiling === Infinity) { voidSeen = true; break; }
          }
          if (!voidSeen) continue;
        }
        first[b.key] = p.seconds;
      }
    }
  };
}

function profile(world, p, eye, observe, active) {
  const view = Reveal.map(world, p, eye, active && !(p.distance % 2), observe);
  // A second floor needs evidence of a surface at least a standing body
  // away in height. A horizontal ray flying over a hole is not evidence.
  const hit = {};
  let otherFloor = false;
  for (let i = 0; i < Reveal.fan.length; i += 8) {
    const [dx, dz] = Reveal.fan[i];
    for (const dy of [-1, -0.3, -0.1, 0.3]) {
      world.ray(p.x, p.feet + eye, p.z, dx, dy, dz, Reveal.FAR, hit);
      const d = hit.distance / Math.sqrt(1 + dy * dy);
      if (observe) observe(dx, dy, dz, d);
      if (hit.tile && (hit.kind === 'floor' || dy > 0)) {
        const level = S.floor(hit.tile, hit.index, p.x + d * dx, p.z + d * dz);
        // An upper span can be visible over its sill without showing any
        // carpet. Extrapolate the plane back to reject a continuous ramp.
        if ((hit.kind === 'floor' ? p.floor - level : level - p.floor) >= 1.7 &&
          Math.abs(S.floor(hit.tile, hit.index, p.x, p.z) - p.floor) > 0.001) otherFloor = true;
      }
    }
  }
  return { ...view, overEye: p.ceiling - p.feet - eye, otherFloor, light: null,
    // Clearance bands use the same eye-to-floor correction for both postures.
    ceilingBand: p.clear < 2.4 - 1e-6 ? 'low' : p.clear <= 2.8 + 1e-6 ? 'ordinary' : p.clear < 5 ? 'high' : 'hall',
    areaBand: view.area < 150 ? 'pocket' : view.area < 500 ? 'room' : 'field',
    viewBand: view.longest < 15 ? 'short' : view.longest <= 40 ? 'middle' : 'long',
    offDatum: Math.abs(p.floor - p.datum) > 0.0005, finish: p.finish };
}

function sample(world, p, context, first, flatOnly = false) {
  const s = world.support(p.x, p.feet, p.z, 0);
  if (!s) throw new Error(`no air at ${p.distance} m`);
  const zone = S.zone(s.tile, s.zone), f = S.finish(s.tile, s.index);
  Object.assign(p, { floor: s.floor, ceiling: s.ceiling, clear: s.ceiling - s.floor, datum: zone.datum,
    finish: `${f.floor}/${f.wall}/${f.ceiling}`, rx: s.tile.rx, rz: s.tile.rz, district: zone.district });
  p.typology = context.district(p)?.typology;
  if (flatOnly) {
    if (!(p.distance % 2)) p.active = Reveal.map(world, p, p.crouched ? 1 : 1.6, true);
    return;
  }
  const observe = first.shaft != null && first.great != null ? null :
    sight(world, p, p.crouched ? 1 : 1.6, context.structures(p), first);
  p.standing = p.crouched ? null : profile(world, p, 1.6, observe, true);
  p.crouch = profile(world, p, 1, p.crouched ? observe : null, p.crouched);
  p.active = p.standing || p.crouch;
  p.usual = Math.abs(p.clear - 2.6) <= 0.0005 && p.active.viewBand === 'middle' && !p.active.offDatum &&
    s.gradeX === 0 && s.gradeZ === 0;
  if (first.shaft === p.seconds) p.shaft = true;
  if (first.great === p.seconds) p.great = true;
}

const fields = ['ceilingBand', 'areaBand', 'viewBand', 'offDatum', 'otherFloor', 'finish'];

function measure(path, first) {
  // At least two of the changing entries must hold their new values for
  // the full next 10 s. Other entries may flicker. Novelty is tested at
  // onset against ALL observations, including ones too short to count.
  const seen = new Map();
  const times = { short: 0, middle: 0, long: 0, otherFloor: 0 };
  let baseline = path[0].active, previous = 0, worst = 0, changes = 0, outside = 0;
  for (let i = 0; i < path.length; i++) {
    const p = path[i], a = p.active, key = fields.map((f) => a[f]).join(',');
    if (i) {
      const dt = p.seconds - path[i - 1].seconds;
      if (!p.usual) outside += dt;
      if (a.viewBand) times[a.viewBand] += dt;
      if (a.otherFloor) times.otherFloor += dt;
    }
    const novel = p.seconds - (seen.get(key) ?? -Infinity) > 300;
    seen.set(key, p.seconds);
    if (changes && p.seconds - previous < 10) continue;
    let changed = fields.filter((f) => a[f] !== baseline[f]);
    for (let j = i + 1; changed.length >= 2 && j < path.length; j++) {
      const q = path[j];
      changed = changed.filter((f) => q.active[f] === a[f]);
      if (q.seconds - p.seconds < 10 || changed.length < 2) continue;
      baseline = a;
      if (novel) {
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
  const ok = cadence >= 90 && cadence <= 200 && worst <= 360 && unusual >= 0.30 &&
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

module.exports = { sample, profile, measure, summary };
if (require.main === module) require('./world-walker.js').main('eye');
