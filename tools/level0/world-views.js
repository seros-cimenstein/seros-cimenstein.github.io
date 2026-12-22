#!/usr/bin/env node
/* Every metre of the same 20-minute frontier walk as world-eye. Look both
   ways in section. A high ceiling, a ray flying over a hole, a single
   lucky ray or a look down the same sloping plane is not another floor. */
'use strict';
const { parseArgs } = require('node:util');
const Gen = require('../../level0/world/20-generate.js');
const S = require('../../level0/world/03-spans.js');
const { column } = require('../../level0/world/01-base.js');
const { regionIndex, districtAt } = require('../../level0/world/02-regions.js');
const { walk, ratio } = require('./world-walker.js');
const { fan, FAR } = require('./world-reveal.js');

const LIMIT = 180, DURATION = 1200, RISE = 2.5;
const pitches = [-0.12, 0.12, -0.32, 0.32, -0.65, 0.65, -1, 1, -1.6];
const median = xs => {
  const a = xs.slice().sort((a, b) => a - b);
  return (a[(a.length - 1) >> 1] + a[a.length >> 1]) / 2;
};

function detector(world) {
  const hit = {}, span = {};
  function probe(p, y, dx, dy, dz) {
    world.ray(p.x, y, p.z, dx, dy, dz, FAR, hit);
    if (!hit.tile || hit.kind === 'solid') return;
    const depth = hit.distance / Math.hypot(dx, dy, dz);
    if (depth < 1.25) return;
    const x = p.x + depth * dx, z = p.z + depth * dz;
    const floor = S.floor(hit.tile, hit.index, x, z), sign = Math.sign(dy);
    if (!Number.isFinite(floor) || sign * (floor - p.feet) < RISE ||
        Math.abs(S.floor(hit.tile, hit.index, p.x, p.z) - p.feet) < 0.001) return;
    // Look for a metre of air over that floor, not just a slab edge. The
    // ray must get below the old floor / above the new one. Check the
    // entire last metre at quarter-metre intervals, including the far lip.
    for (let d = depth - 1; d < depth; d += 0.25) {
      const h = y + d * dy;
      if (dy < 0 && h >= p.feet) return;
      const s = world.support(p.x + d * dx, h, p.z + d * dz, 0, span);
      if (!s || Math.abs(s.floor - floor) > 0.5 || s.ceiling - s.floor < 1.15) return;
    }
    return { x, z, floor, depth };
  }
  return function view(p) {
    if (p.mode !== 'walk') return;
    const y = p.feet + (p.crouched ? 1 : 1.6);
    for (const dy of pitches) for (const [dx, dz] of fan) {
      const centre = probe(p, y, dx, dy, dz);
      if (!centre) continue;
      // Check both edges and the intermediate rays at the same pitch.
      // Width is measured at the *nearest* of the qualifying endpoints.
      const angle = Math.asin(0.33 / centre.depth);
      let depth = centre.depth;
      for (const side of [-1, 1, -0.5, 0.5]) {
        const c = Math.cos(side * angle), s = Math.sin(side * angle);
        const edge = probe(p, y, c * dx - s * dz, dy, s * dx + c * dz);
        if (!edge || Math.abs(edge.floor - centre.floor) > 0.5) { depth = 0; break; }
        depth = Math.min(depth, edge.depth);
      }
      if (2 * depth * Math.sin(angle) >= 0.6) return centre;
    }
  };
}

// Local approach walks are separate from the free-walk clock. Start at
// the built ports, then demand distinct poses with two clear sightlines
// reaching a metre *inside* the footprint, not just its outside face.
function structureViews(world, districts) {
  const { sees } = require('./world-variety.js');
  const missed = [];
  let count = 0;
  for (const d of districts) for (const s of [...d.structures, d.lesser]) {
    if (!s || s.kind === 'shaft') continue;
    const need = d.lesser === s ? 2 : 3, places = [];
    count++;
    for (const port of s.ports.filter(a => a.walk)) {
      const start = { x: port.x / 4, z: port.z / 4, feet: port.y / 1000 };
      const stride = walk(world, { start, distance: 8 });
      try {
        for (const p of stride) {
          if (p.mode !== 'walk' || places.some(q => Math.hypot(p.x-q.x, p.z-q.z, p.feet-q.feet) < 3)) continue;
          if (sees(world, p, p.crouched ? 1 : 1.6, s)) places.push(p);
          if (places.length >= need) break;
        }
      } catch (e) { if (!e.message.startsWith('unwalkable start')) throw e; }
      if (places.length >= need) break;
    }
    if (places.length < need) missed.push(`${d.index}/${s.kind} ${places.length}/${need}`);
  }
  return { count, missed };
}

// Locate the worst interval for a generator repro. Keep missing graph
// links separate from links that existed but the walker never saw.
function diagnosis(world, path, start, duration) {
  const plans = new Map(), visited = new Map(), returned = new Set(), crossed = new Set();
  let first, last;
  for (const p of path) {
    const x = column(p.x), z = column(p.z), rx = regionIndex(x), rz = regionIndex(z);
    const r = `${rx},${rz}`, i = districtAt(world.region(rx, rz), x, z), id = rx || rz ? `${r}/${i}` : String(i);
    if (!plans.has(r)) plans.set(r, Gen.describe(world, rx, rz).districts);
    visited.set(id, plans.get(r)[i]);
    if (p.returnAbove) returned.add(id);
    if (p.seconds < start || p.seconds > start + duration + 1e-6) continue;
    first ??= p;
    last = p;
    crossed.add(id);
  }
  const coord = p => [p.x, p.z, p.feet].map(v => v.toFixed(2)).join(',');
  const multi = [...visited].filter(([, d]) => d.storeys.max > d.storeys.min);
  const list = rows => rows.map(([id]) => id).join(' ') || '-';
  return `gap x,z,feet m ${coord(first)} to ${coord(last)}; districts ${[...crossed].join(' ')}; ` +
    `walked multi-storey without observed return ${list(multi.filter(([id]) => !returned.has(id)))}; ` +
    `without graph return ${list(multi.filter(([, d]) => !d.graph.nodes.some(n => n.role === 'returnAbove')))}`;
}

function survey(seed) {
  const world = Gen.create(seed, { maxTiles: 192, maxDistricts: 24 });
  const { home, districts } = Gen.describe(world);
  const exits = home.waysOut.flatMap(g => [g, g.turn?.turn].filter(Boolean).map(a =>
    ({ x: a.x / 4, z: a.z / 4, feet: g.y / 1000 })));
  const samePlace = (a, b) => Math.abs(a.feet - b.feet) < 1.75 && Math.hypot(a.x - b.x, a.z - b.z) <= 6;
  const path = [], places = [], gaps = [], view = detector(world);
  let raw = 0, last = 0, visible = false, longestAt = 0, returns = 0;
  function gap(end) {
    const seconds = end - last;
    if (!gaps.length || seconds > Math.max(...gaps)) longestAt = last;
    gaps.push(seconds);
    last = end;
  }
  for (const p of walk(world, { describe: Gen.describe, seconds: DURATION })) {
    path.push(p);
    const target = view(p);
    if (!target) { visible = false; continue; }
    raw++;
    // Consecutive metres form one sighting. Returning to the same place
    // later does not restart the clock. Include both ends of the walk.
    if (!visible && !places.some(a => samePlace(a, p))) {
      places.push({ ...p, target, home: exits.some(a => samePlace(a, p)) });
      // Conservative return: look back at a floor patch actually walked,
      // not merely the same room number somewhere else in the district.
      if (p.feet - target.floor >= RISE && path.some(q => p.seconds - q.seconds <= LIMIT &&
          q.mode === 'walk' && Math.abs(q.feet - target.floor) < 0.35 &&
          Math.hypot(q.x - target.x, q.z - target.z) <= 2)) {
        p.returnAbove = true;
        returns++;
      }
      gap(p.seconds);
    }
    visible = true;
  }
  gap(DURATION);
  return { gaps, longestAt, raw, count: places.length, away: places.filter(p => !p.home).length,
    diagnosis: diagnosis(world, path, longestAt, Math.max(...gaps)),
    metres: path.at(-1).distance, ratio: ratio(path), returns, structures: structureViews(world, districts) };
}

function report(rows) {
  const gaps = rows.flatMap(r => r.gaps), worst = Math.max(...gaps), mid = median(gaps);
  const total = k => rows.reduce((sum, r) => sum + r[k], 0);
  const rate = n => n ? `${(rows.length * DURATION / n).toFixed(1)} s/view` : 'none';
  const pace = rows.length * DURATION / total('count'), ok = pace >= 60 && pace <= 240;
  const text = `${total('metres')} m, visible ${total('raw')} samples, ${total('count')} places (${rate(total('count'))}), ` +
    `away from exits ${total('away')} (${rate(total('away'))}), median ${mid.toFixed(1)} s, max ${worst.toFixed(1)} s`;
  return { ok, text };
}

function main() {
  const { values } = parseArgs({ options: { seed: { type: 'string', default: '42' }, seeds: { type: 'string', default: '10' } } });
  const first = Number(values.seed), count = Number(values.seeds), rows = [];
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(count) || count < 1) throw Error('expected integer seed and positive count');
  console.log('world-views: 20 min, 1.6 m/s (0.55 crouched), every metre, rise >=2.5 m, 0.6 m bundle 1 m in');
  console.log('One onset/place (6 m); home exclusion keeps full time. Start/end included; 60..240 s/view over all walks.');
  let ok = true;
  for (let n = 0; n < count; n++) {
    const seed = first + n;
    try {
      const row = survey(seed), stat = report([row]), { count: sites, missed } = row.structures;
      rows.push(row);
      console.log(`${missed.length ? 'FAIL' : 'ok'} seed ${seed} path/straight ${row.ratio.toFixed(2)}, ${stat.text} from ${row.longestAt.toFixed(1)} s`);
      console.log(`  ${row.diagnosis}`);
      console.log(`  returns above ${row.returns}; separate approach walks: ${sites - missed.length}/${sites} sites${missed.length ? '; missed ' + missed.join(', ') : ''}`);
      if (missed.length) ok = false;
    } catch (e) { console.error(`FAIL seed ${seed}: ${e.message}`); ok = false; }
  }
  if (rows.length) {
    const all = report(rows);
    console.log(`aggregate (${rows.length}/${count} walks): ${all.text}`);
    if (!all.ok) ok = false;
  }
  const returns = rows.filter(r => r.returns >= 2).length;
  console.log(`Two or more 2.5 m returns to a patch walked in the prior 180 s: ${returns}/${count} seeds.`);
  console.log(`world-views ${ok ? 'ok' : 'FAIL'}`);
  if (!ok) process.exitCode = 1;
}

module.exports = { detector };
if (require.main === module) main();
