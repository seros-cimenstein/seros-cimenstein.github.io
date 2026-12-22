#!/usr/bin/env node
/* node tools/level0/world-scale.js [--seed 42 --seeds 10 --size 192] [--fixture]
 * Rooms come only from the geometry, never graph labels or zone IDs. Flood
 * cardinally connected floors (<=35 cm step, grade <=0.6, >=1.2 m common
 * headroom), cutting mouths narrower than 1.5 m where the floor widens on
 * either side. Short door throats without even a 3x3-q body footprint go
 * to a neighbour. Clipped rooms are lower bounds: they can prove a large
 * room but never a small one. Unusable slivers do not count as tiny rooms.
 *
 * Wall runs and solid share are a horizontal section 1 m above the modal
 * floor, not a union over storeys or a volume fraction including the sky.
 */
'use strict';

const { SNAP } = require('../../level0/world/01-base.js');
const { grid, components, selftest, run, fail } = require('./world-solid.js');
const M2 = SNAP * SNAP, EPS = 1e-8;
const bins = [1.7, 2.4, 2.8, 4, 6, 10, 13, 18, Infinity];
const areas = ['<8', '8..<30', '30..<100', '100..1000', '>1000..5000', '>5000'];
const walls = ['<0.5', '0.5..1', '>1..<2', '2..12', '>12'];
const pct = n => Number.isFinite(n) ? (100 * n).toFixed(2) + '%' : 'n/a';

function rooms({ n, length, floor: f, ceil: c, offsets: o, slopes }) {
  const walk = new Uint8Array(length), heights = bins.map(() => 0), levels = new Map();
  const links = () => new Int32Array(length).fill(-1);
  const east = links(), west = links(), north = links(), south = links();
  let floor = 0, mode = 0, peak = 0;
  for (let i = 0; i < length; i++) {
    const h = c[i] - f[i], s = slopes.get(i);
    if (h < 1.2 - EPS || !Number.isFinite(f[i]) || (s && Math.hypot(s.fx, s.fz) > SNAP * 0.6 / 2 + EPS)) continue;
    walk[i] = 1; floor++;
    const mm = Math.round(f[i] * 1000), count = (levels.get(mm) || 0) + 1;
    levels.set(mm, count);
    if (count > peak) { peak = count; mode = mm / 1000; }
    let bin = 0;
    while (bin < bins.length - 1 && h >= bins[bin] - EPS) bin++;
    heights[bin]++;
  }
  function link(p, q, forward, reverse) {
    for (let i = o[p]; i < o[p + 1]; i++) if (walk[i]) {
      for (let j = o[q]; j < o[q + 1]; j++) if (walk[j] && Math.abs(f[i] - f[j]) <= 0.35 + EPS &&
        Math.min(c[i], c[j]) - Math.max(f[i], f[j]) >= 1.2 - EPS) {
        forward[i] = j; reverse[j] = i; break;
      }
    }
  }
  for (let p = 0; p < n * n; p++) {
    if (p % n) link(p - 1, p, east, west);
    if (p >= n) link(p - n, p, south, north);
  }
  const { root, join } = components(length), cuts = [];
  // Walk parallel edges as runs. A narrow corridor isn't a succession of
  // tiny rooms: split only at a change of width (a jamb).
  function flood(across, prev, next) {
    for (let i = 0; i < length; i++) {
      const j = across[i];
      if (j < 0 || (prev[i] >= 0 && prev[j] >= 0 && across[prev[i]] === prev[j])) continue;
      let width = 1, a = i, b = j;
      while (next[a] >= 0 && next[b] >= 0 && across[next[a]] === next[b]) {
        a = next[a]; b = next[b]; width++;
      }
      const mouth = width * SNAP < 1.5 && (prev[i] >= 0 || prev[j] >= 0 || next[a] >= 0 || next[b] >= 0);
      for (let k = i; width-- > 0; k = next[k]) {
        if (mouth) cuts.push(k, across[k]); else join(k, across[k]);
      }
    }
  }
  flood(east, north, south); flood(south, west, east);
  const body = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    if (north[i] < 0 || south[i] < 0 || east[i] < 0 || west[i] < 0) continue;
    const r = root(i);
    if (root(north[i]) !== r || root(south[i]) !== r) continue;
    let fits = true;
    for (const j of [north[i], i, south[i]]) {
      if (west[j] < 0 || east[j] < 0 || root(west[j]) !== r || root(east[j]) !== r) fits = false;
    }
    if (fits) body[r] = 1;
  }
  for (let k = 0; k < cuts.length; k += 2) {
    const a = root(cuts[k]), b = root(cuts[k + 1]);
    if (body[a] && body[b]) continue;
    join(a, b); body[root(a)] = body[a] | body[b];
  }
  const sizes = new Map(), clipped = new Set();
  for (let p = 0; p < n * n; p++) {
    for (let i = o[p]; i < o[p + 1]; i++) if (walk[i]) {
      const r = root(i);
      if (!body[r]) continue;
      if (p < n || p >= n * (n - 1) || !(p % n) || p % n === n - 1) clipped.add(r);
      sizes.set(r, (sizes.get(r) || 0) + 1);
    }
  }
  const counts = areas.map(() => 0), shares = areas.map(() => 0);
  let small = 0, large = 0, min = Infinity, max = 0, named = 0;
  for (const [r, cells] of sizes) {
    const m = cells * M2, bin = m < 8 ? 0 : m < 30 ? 1 : m < 100 ? 2 : m <= 1000 ? 3 : m <= 5000 ? 4 : 5;
    named += cells;
    if (!clipped.has(r)) {
      min = Math.min(min, m);
      if (m < 30) small += cells;
    }
    if (m > 1000) large += cells;
    max = Math.max(max, m);
    counts[bin]++; shares[bin] += m;
  }
  return { floor, mode, heights, counts, shares, min, max, small: small / floor, large: large / floor,
    clipped: clipped.size, unresolved: (floor - named) * M2 };
}

function section({ n, offsets: o, floor, ceil }, y) {
  let solid = 0;
  const mass = new Uint8Array(n * n), xRun = new Uint32Array(n * n), zRun = new Uint32Array(n * n);
  const hist = walls.map(() => 0);
  for (let p = 0; p < mass.length; p++) {
    let air = false;
    for (let i = o[p]; i < o[p + 1]; i++) if (floor[i] <= y && ceil[i] > y) air = true;
    if (!air) { solid++; mass[p] = 1; }
  }
  function runs(start, step, lengths) {
    for (let i = 0; i < n;) {
      if (!mass[start + step * i]) { i++; continue; }
      let j = i;
      while (i < n && mass[start + step * i]) i++;
      const count = i - j;
      while (j < i) { lengths[start + step * j] = count; j++; }
    }
  }
  for (let k = 0; k < n; k++) { runs(k * n, 1, xRun); runs(k, n, zRun); }
  // One measurement per 25 cm of face. Count only bounded runs, measured
  // across the short axis: a 10 m long thin partition isn't a 10 m core.
  function widths(start, step, lengths, cross) {
    for (let i = 0; i < n;) {
      const p = start + step * i, count = lengths[p];
      if (!count) { i++; continue; }
      if (i > 0 && i + count < n && count <= cross[p + step * Math.floor(count / 2)]) {
        const m = count * SNAP;
        hist[m < 0.5 ? 0 : m <= 1 ? 1 : m < 2 ? 2 : m <= 12 ? 3 : 4]++;
      }
      i += count;
    }
  }
  for (let k = 0; k < n; k++) { widths(k * n, 1, xRun, zRun); widths(k, n, zRun, xRun); }
  const total = hist.reduce((a, b) => a + b, 0);
  return { solid: solid / mass.length, hist, thin: hist[1] / total, thick: hist[3] / total };
}

function measure(g) {
  const r = rooms(g), y = r.mode + 1, w = section(g, y);
  const tests = {
    'min<8': r.min < 8, 'max>5000': r.max > 5000, 'small>=5%': r.small >= 0.05,
    'large>=15%': r.large >= 0.15, 'heights>=5': r.heights.filter(Boolean).length >= 5,
    'solid=22..45%': w.solid >= 0.22 && w.solid <= 0.45,
    // Require both partition and core ranges to be recurring, not one outlier.
    'wall orders each>=5%': w.thin >= 0.05 && w.thick >= 0.05,
  };
  const failed = Object.keys(tests).filter(k => !tests[k]);
  const line = `floor ${r.floor * M2} m²; min ${Number.isFinite(r.min) ? r.min : 'unknown'}, max ${r.max} m²; ` +
    `small ${pct(r.small)}, large ${pct(r.large)}; solid ${pct(w.solid)} at y=${y.toFixed(3)}; partitions ${pct(w.thin)}, cores ${pct(w.thick)}` +
    `\n  rooms m² [${areas}]: count [${r.counts}], floor m² [${r.shares}] (${r.clipped} clipped, ${r.unresolved} m² unresolved)` +
    `\n  headroom m [${bins.map(b => '<' + b)}]: floor m² [${r.heights.map(h => h * M2)}]` +
    `\n  thickness m [${walls}]: runs [${w.hist}]` + (failed.length ? `\n  FAIL ${failed.join(', ')}` : '');
  return { ok: !failed.length, line, r, w };
}

function test() {
  // Use exactly the solid checker controls, plus scale-specific cross-checks
  // on their measured walls and floors. None should pass as a varied world.
  selftest((g, name) => {
    const { ok, r, w } = measure(g);
    if (ok || (name === 'control' && (r.min !== 81 || r.max !== 81 || w.solid !== 7 / 16)) ||
      (name === 'thin-wall' && !w.hist[0]) || (['floating-solid', 'hanging-slab-edge'].includes(name) && r.floor * M2 <= 81)) {
      throw Error(`scale control failed: ${name}`);
    }
    return `; scale rejected, floor ${r.floor * M2} m², <0.5 m runs ${w.hist[0]}`;
  });
}

if (require.main === module) { try { run((world, { area }) => measure(grid(world, area)), 192, test); } catch (e) { fail(e); } }
