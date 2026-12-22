#!/usr/bin/env node
/* Take short frontier walks throughout each district. A single free walk
   misses entire districts; the addresses only seed the starts, never the
   score. Compare all positive-length contacts, including the four seams. */
'use strict';
const { parseArgs } = require('node:util');
const Gen = require('../../level0/world/20-generate.js');
const Lights = require('../../level0/world/17-lights.js');
const Structures = require('../../level0/world/30-structures.js');
const S = require('../../level0/world/03-spans.js');
const { rng, column } = require('../../level0/world/01-base.js');
const { districtAt } = require('../../level0/world/02-regions.js');
const { walk } = require('./world-walker.js');
const Eye = require('./world-eye.js');

const pct = f => `${(100 * f).toFixed(1)}%`;
const id = (r, i) => r.rx || r.rz ? `${r.rx},${r.rz}/${i}` : `${i}`;
const area = e => (e.x1 - e.x0) * (e.z1 - e.z0) / 16;
function touches(a, b) {
  return (a.x1 === b.x0 || a.x0 === b.x1) && a.z1 > b.z0 && b.z1 > a.z0 ||
    (a.z1 === b.z0 || a.z0 === b.z1) && a.x1 > b.x0 && b.x1 > a.x0;
}

// One stride from a seeded walkable start in each of 25 strata. Skip
// only rejected starts and samples beyond the actual interlocking mask.
function* samples(world, r, d) {
  const { x0, z0, x1, z1 } = d.bounds;
  const draw = rng(world.seed, 'variety.start', x0, z0), n = 5;
  const inside = (x, z) => x >= x0 && z >= z0 && x < x1 && z < z1 && districtAt(r, x, z) === d.index;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    for (let k = 0; k < 48; k++) {
      const a = x0 + Math.floor((i + draw(0, 999) / 1000) * (x1 - x0) / n);
      const b = z0 + Math.floor((j + draw(0, 999) / 1000) * (z1 - z0) / n);
      if (!inside(a, b)) continue;
      const x = (a + 0.5) / 4, z = (b + 0.5) / 4;
      const s = world.support(x, d.datum / 1000 + 1, z, 0);
      if (!s || !Number.isFinite(s.floor) || s.ceiling - s.floor < 1.2) continue;
      const stride = walk(world, { start: { x, z, feet: s.floor }, distance: 3 });
      let first;
      try { first = stride.next().value; }
      catch (e) { if (e.message.startsWith('unwalkable start')) continue; throw e; }
      yield first;
      for (const p of stride) if (inside(column(p.x), column(p.z))) yield p;
      break;
    }
  }
}

// Light-plan proxy, not baked luminance. Count a circuit only if a fitted
// panel centre can actually be seen; the 8 m radius is the bake's throw.
function lighting(world, r, d) {
  const lamps = Lights.district(world, r, d.index, 0), groups = new Map(), hit = {};
  function lit(p, eye) {
    const y = p.feet + eye;
    let on = false;
    for (const l of lamps) {
      const dx = l.x / 1000 - p.x, dz = l.z / 1000 - p.z, dy = l.y / 1000 - y;
      if (dy <= 0 || dx * dx + dz * dz > 64) continue;
      const length = Math.hypot(dx, dy, dz);
      if (world.ray(p.x, y, p.z, dx, dy, dz, length, hit).distance < length - 0.001) continue;
      on ||= l.state !== 0;
      groups.set(l.group, Boolean(groups.get(l.group)) || l.state !== 0);
    }
    return +on;
  }
  return { lit, dead: () => [...groups.values()].filter(on => !on).length / (groups.size || 1) };
}

// Two independently traced rays, 60 cm apart at the destination and at
// least a metre inside the lesser structure, not just its bounding wall.
function sees(world, p, eye, lesser) {
  const { x0, x1, z0, z1 } = lesser.rect;
  const y = (p.feet + eye) * 1000;
  if (y < lesser.y0 || y >= lesser.y1) return false;
  // Include the near shoulder: the first quartile of a great hall can
  // be 30 m in, well behind an interior screen or a low soffit.
  function targets(lo, hi, here) {
    const m = Math.min(6, (hi - lo) / 2);
    return [Math.max(lo + m, Math.min(hi - m, here * 4)), ...[0.25, 0.5, 0.75].map(u => lo + u * (hi - lo))];
  }
  const xs = targets(x0, x1, p.x), zs = targets(z0, z1, p.z);
  for (const u of xs) for (const v of zs) {
    const x = u / 4, z = v / 4;
    const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz);
    if (d < 1 || d > 96) continue;
    if ([-0.3, 0, 0.3].every(w => {
      const a = dx - w * dz / d, b = dz + w * dx / d;
      const length = Math.hypot(a, b);
      for (const k of [1, 1 - 1 / length]) {
        const qx = 4 * (p.x + k * a), qz = 4 * (p.z + k * b);
        if (qx < x0 || qx >= x1 || qz < z0 || qz >= z1) return false;
      }
      return world.ray(p.x, p.feet + eye, p.z, a, 0, b, length).kind === 'none';
    })) return true;
  }
  return false;
}

function signature(world, r, d) {
  const light = lighting(world, r, d);
  const clear = { low: 0, ordinary: 0, high: 0, hall: 0 }, floor = { sunk: 0, level: 0, raised: 0 };
  let n = 0, log = 0, long = 0, section = 0, lit = 0, seen = false;
  for (const p of samples(world, r, d)) {
    const s = world.support(p.x, p.feet, p.z, 0);
    const eye = p.crouched ? 1 : 1.6;
    p.floor = s.floor; p.ceiling = s.ceiling; p.clear = s.ceiling - s.floor;
    p.datum = S.zone(s.tile, s.zone).datum;
    const view = Eye.profile(world, p, eye, null, false);
    log += Math.log(Math.max(1, view.area));
    long += +(view.viewBand === 'long');
    section += +(view.offDatum || Math.abs(p.clear - 2.6) > 0.0005);
    clear[view.ceilingBand]++;
    floor[!view.offDatum ? 'level' : p.floor < p.datum ? 'sunk' : 'raised']++;
    lit += light.lit(p, eye);
    if (d.lesser && !seen) seen = sees(world, p, eye, d.lesser);
    n++;
  }
  if (n < 20) throw Error(`only ${n} samples in ${id(r, d.index)}`);
  for (const bands of [clear, floor]) for (const k of Object.keys(bands)) bands[k] /= n;
  return { id: id(r, d.index), kind: d.typology, n, clear, floor, area: Math.exp(log / n), long: long / n,
    section: section / n, lit: lit / n, dead: light.dead(), seen };
}

// Ignore the typology label. A third more visible floor means ~16% more
// range in every direction. A 12-point share shift changes roughly three
// whole starts, rather than a lucky glimpse on a single 3 m stride.
function difference(a, b) {
  // Total variation = fraction of the walk that would have to change
  // bands to match. Sunk is not raised, and a crawl isn't a tall hall.
  const tv = k => Object.keys(a[k]).reduce((s, v) => s + Math.abs(a[k][v] - b[k][v]), 0) / 2;
  return Math.max(Math.abs(Math.log(a.area / b.area)) / Math.log(4 / 3), tv('clear') / 0.12, tv('floor') / 0.12,
    ...['long', 'section', 'lit', 'dead'].map(k => Math.abs(a[k] - b[k]) / 0.12));
}

// Draws are catalogue coverage, not evidence that anything was built.
// Separately compare the actual parameter tuples placed in each region.
function ranges(seed) {
  if (!Structures.RANGES) { console.log('PENDING: lesser ranges'); return true; }
  let ok = true;
  for (const [kind, fields] of Object.entries(Structures.RANGES)) {
    const draws = Array.from({ length: 200 }, (_, salt) =>
      Structures.dimensions(kind, seed, { x: 0, z: 0, salt }).params);
    let least = 1;
    for (const [key, [lo, hi]] of Object.entries(fields)) {
      const values = draws.map(p => p[key]), min = Math.min(...values), max = Math.max(...values);
      const share = (max - min) / (hi - lo);
      least = Math.min(least, share);
      if (!(min >= lo && max <= hi && share >= 0.6)) {
        console.log(`FAIL ${kind}.${key} ${min}..${max} of ${lo}..${hi}`);
        ok = false;
      }
    }
    console.log(`${kind}: 200 catalogue draws, minimum parameter range covered ${pct(least)}`);
  }
  return ok;
}

function region(seed, detail) {
  const world = Gen.create(seed, { maxDistricts: 36, maxTiles: 320 });
  const home = world.region(0, 0), { districts, lean } = Gen.describe(world);
  const signatures = new Map(), pairs = new Map(), shares = new Map();
  function sample(r, d) {
    const v = signature(world, r, d);
    signatures.set(v.id, v);
    if (detail) console.log(`  ${v.id} ${v.kind} n=${v.n} ${v.area.toFixed(1)} m2, long ${pct(v.long)}, section ${pct(v.section)}, lit ${pct(v.lit)}, dead ${pct(v.dead)}, low/ordinary/high/hall ${Object.values(v.clear).map(pct).join('/')}, sunk/level/raised ${Object.values(v.floor).map(pct).join('/')}`);
  }
  for (const d of districts) {
    sample(home, d);
    const share = shares.get(d.typology) || { count: 0, area: 0 };
    share.count++; share.area += home.edges.filter(e => e.index === d.index).reduce((sum, e) => sum + area(e), 0);
    shares.set(d.typology, share);
  }
  for (const [rx, rz] of [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1]]) {
    const r = world.region(rx, rz);
    const other = r === home ? districts : Gen.describe(world, rx, rz).districts;
    for (const a of home.edges) for (const b of r.edges) {
      if (r === home && a.index >= b.index || !touches(a, b)) continue;
      const l = id(home, a.index), h = id(r, b.index);
      if (!signatures.has(h)) sample(r, other[b.index]);
      pairs.set(`${l}:${h}`, [signatures.get(l), signatures.get(h)]);
    }
  }
  const alike = [...pairs].filter(([, [a, b]]) => difference(a, b) < 1);
  const onlyLabel = alike.filter(([, [a, b]]) => a.kind !== b.kind).length;
  const shapes = districts.filter(d => d.lesser).map(d => {
    const { kind, params } = d.lesser;
    return [kind, ...Object.keys(Structures.RANGES[kind]).map(k => params[k])].join('/');
  });
  const repeats = shapes.length - new Set(shapes).size;
  if (repeats) console.log(`FAIL seed ${seed}: ${repeats} duplicate lesser shapes`);
  const favoured = lean?.map(kind => {
    const hosts = districts.filter(d => d.lesser?.kind === kind);
    return `${kind} ${hosts.filter(d => signatures.get(id(home, d.index)).seen).length}/${hosts.length}`;
  });
  const n = [...signatures.values()].reduce((s, v) => s + v.n, 0);
  const homeEyes = districts.map(d => signatures.get(id(home, d.index)));
  const mean = k => homeEyes.reduce((s, a) => s + a[k], 0) / homeEyes.length;
  console.log(`${repeats ? 'FAIL' : 'ok'} seed ${seed}: ${n} eyes, alike ${alike.length}/${pairs.size}, label only ${onlyLabel}, lean seen/placed: ${favoured?.join(', ') || 'pending'}`);
  console.log(`  district means: ${mean('area').toFixed(1)} m2, long ${pct(mean('long'))}, section ${pct(mean('section'))}, lit ${pct(mean('lit'))}, dead ${pct(mean('dead'))}`);
  if (alike.length) console.log('  alike ' + alike.map(([key, [a, b]]) => `${key}${a.kind !== b.kind ? '*' : ''}`).join(' '));
  return { shares, pairs: pairs.size, alike: alike.length, onlyLabel, repeats };
}

function main() {
  const { values } = parseArgs({ options: { seed: { type: 'string', default: '42' }, seeds: { type: 'string', default: '10' }, detail: { type: 'boolean' } } });
  const first = Number(values.seed), count = Number(values.seeds), shares = new Map();
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(count) || count < 1) throw Error('expected integer seed and positive count');
  console.log('world-variety: region 0,0 + all edge neighbours; pairs a:b, rx,rz/id across seams, * differs only in label');
  console.log('Alike: geometric mean visible area ratio <4/3 and <12pp in each of >40m bundles, section, clearance and floor-band distributions, lit eyes and dead circuits. Gate: at most 2% alike.');
  let pairs = 0, alike = 0, labels = 0, total = 0, area = 0, repeats = 0;
  for (let i = 0; i < count; i++) {
    const row = region(first + i, values.detail);
    pairs += row.pairs; alike += row.alike; labels += row.onlyLabel;
    repeats += row.repeats;
    for (const [kind, v] of row.shares) {
      const s = shares.get(kind) || { count: 0, area: 0 };
      s.count += v.count; total += v.count; s.area += v.area; area += v.area;
      shares.set(kind, s);
    }
  }
  for (const [kind, s] of shares) console.log(`${kind}: ${s.count}/${total} (${pct(s.count / total)}), plan area ${pct(s.area / area)}`);
  const ok = ranges(first) && !repeats && alike <= pairs / 50 && pairs > 0;
  console.log(`world-variety ${ok ? 'ok' : 'FAIL'}: alike ${alike}/${pairs}, label only ${labels}/${pairs} (${pct(labels / pairs)})`);
  if (!ok) process.exitCode = 1;
}

module.exports = { samples, signature, difference, sees };
if (require.main === module) main();
