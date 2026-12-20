#!/usr/bin/env node
/* node tools/level0/world-solid.js [--seed 42 --seeds 10 --size 192 --x -112 --z 112]
 * Common sampling window for the structural checks: metres, centre x,z, three
 * 28 m bands. The fixture instead defaults to 64 m around its synthetic hall.
 * No Y raster: the complement of n spans is exactly n+1 solid intervals.
 */
'use strict';

const { parseArgs } = require('node:util');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { SNAP, TILE, BAND, snap, metres } = require('../../level0/world/01-base.js');
const S = require('../../level0/world/03-spans.js');
const World = require('../../level0/world/04-world.js');
const height = metres(BAND), bands = [-1, 0, 1], EPS = 1e-8;

function options(size = 192, selftest = false) {
  const number = { type: 'string' }, flag = { type: 'boolean' };
  const args = [];
  for (const arg of process.argv.slice(2)) {
    if (/^-[\d.]/.test(arg) && /^--(?:x|z|seed)$/.test(args.at(-1))) args[args.length - 1] += '=' + arg;
    else args.push(arg);
  }
  const { values: v } = parseArgs({ args, options: {
    seed: number, seeds: number, size: number, x: number, z: number,
    fixture: flag, help: { ...flag, short: 'h' }, ...(selftest ? { selftest: flag } : {}),
  } });
  if (v.help) {
    console.log(`node tools/level0/${path.basename(process.argv[1])} [--seed 42 --seeds 10] [--size ${size} --x -112 --z 112] [--fixture]${selftest ? ' [--selftest]' : ''}\nSquare in metres; --x and --z set its centre. Fixture defaults: --size 64 --x 64 --z 64.`);
    process.exit(0);
  }
  const seed = +(v.seed ?? 42), count = +(v.seeds ?? 10), width = +(v.size ?? (v.fixture ? 64 : size));
  const x = +(v.x ?? (v.fixture ? 64 : -112)), z = +(v.z ?? (v.fixture ? 64 : 112));
  if (![seed, count].every(Number.isSafeInteger) || count < 1 || !Number.isSafeInteger(seed + count)
    || ![width, x, z].every(m => Number.isSafeInteger(m / SNAP)) || width < 1) {
    throw Error('Expected integer seed, positive integer seeds and quarter-metre coordinates/size (size >= 1 m)');
  }
  const n = snap(width), x0 = snap(x) - Math.floor(n / 2), z0 = snap(z) - Math.floor(n / 2);
  const area = { x0, z0, x1: x0 + n, z1: z0 + n, n };
  if (v.selftest) return { selftest: true };
  const file = path.resolve(__dirname, '../../level0/world/20-generate.js');
  if (!v.fixture && !existsSync(file)) throw Error('Missing level0/world/20-generate.js; --fixture selects the synthetic hall only');
  const source = v.fixture ? { create: require('./world-sheet.js').fixture } : require(file);
  console.log(`${v.fixture ? 'SYNTHETIC fixture' : 'generated'}: ${width} m square at ${x},${z} m; bands ${bands}`);
  return { area, source, fixture: !!v.fixture, seeds: Array.from({ length: count }, (_, i) => seed + i) };
}

function summary(name, passed, total, start) {
  console.log(`${passed === total ? 'ok' : 'FAIL'} ${name}: ${passed}/${total} seeds in ${((performance.now() - start) / 1000).toFixed(2)} s`);
  if (passed !== total) process.exitCode = 1;
}

function run(check, size, test) {
  const start = performance.now(), opts = options(size, !!test);
  if (opts.selftest) return test();
  let passed = 0;
  for (const seed of opts.seeds) {
    try {
      const { ok, line } = check(opts.source.create(seed, { maxDistricts: 32 }), opts);
      console.log(`${ok ? 'ok' : 'FAIL'} seed ${seed}: ${line}`);
      if (ok) passed++;
    } catch (e) {
      console.error(`FAIL seed ${seed}: ${e.stack || e}`);
    }
  }
  summary(path.basename(process.argv[1], '.js'), passed, opts.seeds.length, start);
}

function fail(e) { console.error('FAIL', e.stack || e); process.exitCode = 1; }

// Compact row-major stacks for the flood fills. Keep a strip of tiles so
// interleaving bands does not evict a whole district on each column. Retain
// complete (not band-clipped) spans, and count each only once. The extrema
// of a linear gap occur at its corners, not necessarily its centre.
function grid(world, { x0, z0, n }) {
  const offsets = new Uint32Array(n * n + 1), errors = {}, slopes = new Map();
  let floor = new Float64Array(n * n), ceil = new Float64Array(n * n), length = 0;
  function error(kind, p) {
    const found = errors[kind] ??= { count: 0, firstQ: [x0 + p % n, z0 + Math.floor(p / n)] };
    found.count++;
  }
  const range = {}, strip = [], first = Math.floor(x0 / TILE), last = Math.floor((x0 + n - 1) / TILE);
  for (let z = z0, p = 0; z < z0 + n; z++) {
    if (z === z0 || !(z % TILE)) {
      for (let tx = first; tx <= last; tx++) strip[tx - first] = bands.map(b => world.tile(tx, Math.floor(z / TILE), b));
    }
    for (let x = x0; x < x0 + n; x++, p++) {
      const tiles = strip[Math.floor(x / TILE) - first], mx = metres(x + 0.5), mz = metres(z + 0.5);
      offsets[p] = length;
      let prev = -Infinity, px = 0, pz = 0;
      for (let k = 0; k < tiles.length; k++) {
        const t = tiles[k], low = bands[k] * height;
        S.range(t, x, z, range);
        for (let i = range.start; i < range.end; i++) {
          const f = S.floor(t, i, mx, mz), c = S.ceiling(t, i, mx, mz);
          const a = 6 * t.floor[i], b = 6 * t.ceiling[i], u = t.planes;
          const fx = u[a + 3] / (2000 * u[a + 5]), fz = u[a + 4] / (2000 * u[a + 5]);
          const cx = u[b + 3] / (2000 * u[b + 5]), cz = u[b + 4] / (2000 * u[b + 5]);
          if (!(c - f > Math.abs(cx - fx) + Math.abs(cz - fz))) error('inverted-span', p);
          if (f >= low + height || c <= low || (k && f < low)) continue;
          if (f - prev < Math.abs(fx - px) + Math.abs(fz - pz) - EPS) error('overlap', p);
          prev = c; px = cx; pz = cz;
          if (length === floor.length) {
            const grow = a => { const b = new Float64Array(2 * a.length); b.set(a); return b; };
            floor = grow(floor); ceil = grow(ceil);
          }
          if (fx || fz || cx || cz) slopes.set(length, { fx, fz, cx, cz });
          floor[length] = f; ceil[length++] = c;
        }
      }
    }
  }
  offsets[n * n] = length;
  return { n, offsets, floor, ceil, length, slopes, error, errors };
}

// Union by size with path halving. For solid connectivity set 0 is the
// building mass: everything continuing out of the sampled box. The boundary
// is unknown, not a cut made by the building.
function components(count) {
  const parents = new Int32Array(count).fill(-1);
  function root(i) {
    while (parents[i] >= 0) {
      const next = parents[i];
      if (parents[next] >= 0) parents[i] = parents[next];
      i = next;
    }
    return i;
  }
  function join(a, b) {
    a = root(a); b = root(b);
    if (a === b) return;
    if (parents[a] > parents[b]) [a, b] = [b, a];
    parents[a] += parents[b]; parents[b] = a;
  }
  return { root, join };
}

function inspect(g) {
  const { n, offsets: o, floor: f, ceil: c, slopes, error } = g;
  const mass = components(g.length + n * n + 2);
  // Solid before span j (or after the last) in column p is numbered p+j+1.
  // Only the internal intervals need a flood. Contact at a corner isn't a tie.
  function slab(p, j, step) {
    const q = p + step, a = c[j - 1], b = f[j];
    const dx = Math.abs(step) === 1 ? Math.sign(step) : 0, dz = dx ? 0 : Math.sign(step);
    const bottom = slopes.get(j - 1), top = slopes.get(j);
    const lo = bottom ? a + dx * bottom.cx + dz * bottom.cz : a;
    const hi = top ? b + dx * top.fx + dz * top.fz : b;
    const dl = bottom ? dx ? bottom.cz : bottom.cx : 0, dh = top ? dx ? top.fz : top.fx : 0;
    let l = -Infinity, ls = 0;
    for (let i = o[q]; i <= o[q + 1]; i++) {
      const slope = i < o[q + 1] && slopes.get(i);
      const h = i === o[q + 1] ? Infinity : f[i] - (slope ? dx * slope.fx + dz * slope.fz : 0);
      const hs = slope ? dx ? slope.fz : slope.fx : 0;
      // Linear gaps on the common edge must overlap over positive width.
      const d1 = h - lo, d2 = hi - l, s1 = hs - dl, s2 = dh - ls;
      if (d1 + Math.abs(s1) > EPS && d2 + Math.abs(s2) > EPS &&
        (s1 * s2 >= 0 || d1 * Math.abs(s2) + d2 * Math.abs(s1) > EPS)) {
        mass.join(p + j + 1, i === o[q] || i === o[q + 1] ? 0 : q + i + 1);
      }
      if (i === o[q + 1]) break;
      l = c[i] - (slope ? dx * slope.cx + dz * slope.cz : 0);
      ls = slope ? dx ? slope.cz : slope.cx : 0;
      // A visible slab end has air past both lips. It needs a 300 mm
      // structural edge and a tie back into the next column, not a dangling
      // one-column ribbon. This allows cantilevers, not paper fascias.
      if (h < lo && l > hi && c[j - 1] - f[j - 1] >= 1.2 - EPS && c[j] - f[j] >= 1.2 - EPS) {
        let tied = false;
        const r = p - step;
        for (let k = o[r]; k <= o[r + 1]; k++) {
          const base = k === o[r] ? -Infinity : c[k - 1], cap = k === o[r + 1] ? Infinity : f[k];
          if (Math.min(cap, b) - Math.max(base, a) >= 0.3 - EPS) tied = true;
        }
        if (!tied || hi - lo - Math.abs(dh - dl) < 0.3 - EPS) error('hanging-slab-edge', p);
      }
    }
  }

  // A partition occupies a single q if there is common passable air
  // immediately on both sides but solid intrudes into it here. Small
  // changes of level (one body step) are curbs, not walls. Listed parts
  // are separate boxes, never part of this solid complement.
  function thin(p, step) {
    const a = p - step, b = p + step;
    for (let i = o[a]; i < o[a + 1]; i++) for (let j = o[b]; j < o[b + 1]; j++) {
      const low = Math.max(f[i], f[j]), high = Math.min(c[i], c[j]);
      if (high - low < 1.2 - EPS) continue;
      let y = low;
      for (let k = o[p]; k < o[p + 1] && y < high; k++) {
        if (f[k] > y + 0.35 + EPS) break;
        y = Math.max(y, c[k]);
      }
      if (high - y > 0.35 + EPS) { error('thin-wall', p); return; }
    }
  }

  // Trace exposed tops of free-standing partition runs across three
  // consecutive sections. Floors on only one side are ledges/steps, not
  // wall caps. A straight cap may slope, but may not kink or jump.
  function cap(p, step, y) {
    for (let i = o[p]; i < o[p + 1]; i++) {
      const h = f[i];
      if (!Number.isFinite(h) || Math.abs(h - y) >= 1.2) continue;
      for (let j = o[p - step]; j < o[p - step + 1]; j++) {
        if (f[j] >= h - 0.35 || c[j] <= h) continue;
        for (let w = 1; w <= 4; w++) {
          const q = p + w * step;
          let same = false;
          for (let k = o[q]; k < o[q + 1]; k++) {
            if (f[k] < h - 0.35 && c[k] > h && w >= 2) return h;
            if (Math.abs(f[k] - h) < EPS) same = true;
          }
          if (!same) break;
        }
      }
    }
    return NaN;
  }
  function straight(p, step, along) {
    for (let i = o[p]; i < o[p + 1]; i++) {
      const y = f[i];
      if (cap(p, step, y) === y && Math.abs(cap(p - along, step, y) + cap(p + along, step, y) - 2 * y) > EPS) {
        error('uneven-wall-top', p);
      }
    }
  }

  for (let p = 0; p < n * n; p++) {
    const x = p % n, z = Math.floor(p / n), edge = !x || !z || x === n - 1 || z === n - 1;
    for (let j = o[p] + 1; j < o[p + 1]; j++) {
      if (edge) mass.join(p + j + 1, 0);
      else { slab(p, j, 1); slab(p, j, -1); slab(p, j, n); slab(p, j, -n); }
    }
    if (edge) continue;
    thin(p, 1); thin(p, n);
    if (x + 4 < n) straight(p, 1, n);
    if (z + 4 < n) straight(p, n, 1);
  }
  const floating = new Set();
  for (let p = 0; p < n * n; p++) for (let j = o[p] + 1; j < o[p + 1]; j++) {
    const root = mass.root(p + j + 1);
    if (root !== mass.root(0) && !floating.has(root)) { floating.add(root); error('floating-solid', p); }
  }
  return g.errors;
}

function selftest(measure) {
  const area = { x0: 200, z0: 200, x1: 248, z1: 248, n: 48 };
  const rect = (x0, z0, x1, z1) => ({ x0, z0, x1, z1 });
  const variants = {
    control: () => {},
    'thin-wall': b => b.solid(rect(220, 210, 221, 234)),
    'floating-solid': b => b.solid(rect(216, 216, 232, 232), 2600, 3500),
    'hanging-slab-edge': b => {
      b.solid(rect(210, 206, 226, 216), 2600, 3500);
      b.solid(rect(216, 216, 220, 224), 3250, 3500);
    },
    'uneven-wall-top': b => {
      b.solid(rect(216, 210, 218, 230), 0, 1000);
      b.solid(rect(216, 215, 218, 216), 1000, 1200);
    },
  };
  for (const [name, change] of Object.entries(variants)) {
    const b = S.build(area);
    b.carve(rect(206, 206, 242, 242), 0, 6200, b.zone());
    change(b);
    const volume = b.pack(), world = World.create(42, { planDistrict: () => volume });
    const g = grid(world, area), errors = inspect(g), actual = Object.keys(errors);
    const ok = name === 'control' ? !actual.length : !!errors[name];
    const extra = measure ? measure(g, name) : '';
    console.log(`${ok ? 'ok' : 'FAIL'} SYNTHETIC ${name}: ${actual.join(', ') || 'clean'}${extra}`);
    if (!ok) process.exitCode = 1;
  }
}

module.exports = { bands, options, run, fail, summary, grid, components, inspect, selftest };
if (require.main === module) {
  try {
    run((world, { area }) => {
      const g = grid(world, area), errors = inspect(g);
      return { ok: !Object.keys(errors).length && g.length > 0,
        line: `${g.length} spans; ${g.length ? JSON.stringify(errors) : 'empty sample'}` };
    }, 192, selftest);
  } catch (e) { fail(e); }
}
