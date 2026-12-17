#!/usr/bin/env node
/* node tools/level0/map-check.js [--quick] [--json FILE]
 * The deep maze as an open floor, after the 2002 photo (docs/TASTE.md).
 * M1: the floor is open (largest room). M3: a building's wings agree on their grammar.
 * M4: spine runs, the building's clear main route across its modules.
 * M6: how crowded the floor is changes from place to place (partition length per module).
 * M7-M8: dead fixtures, baked contrast. M9: pockets. M10: sightlines run on past the walls.
 * Retired: M2 strip walls, M5 varied floors, M11-M12 finger runs and branches (the corridor plan).
 * Pool layout samples across seeds, except the per-seed runs (M4) and the eight focused chunks
 * for M8/M10, which both come from the first seed.
 */
'use strict';

const fs = require('node:fs');
const { requireArch } = require('../lib/engine.js');
const Arch = requireArch();
const { SEED, CS, DIRS, scene, settle, deep, largestRoom, spineRuns } = require('./map-sheet.js');
const SEEDS = [SEED, 42, 1];
const wing = (ch) => ch?.plan.macro?.role === 'wing';
const open = (ch) => ch?.plan.skeleton === 'open-floor';
const share = (n, d) => d ? n / d : 0;
// Sightline stations: a 3 x 3 lattice over the module, each probed along the four axes.
const STATIONS = [3.5, 8.5, 12.5].flatMap((z) => [3.5, 8.5, 12.5].map((x) => [x, z]));

function percentile(sorted, q) {
  if (!sorted.length) return null;
  const i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}
const median = (values) => percentile(values.sort((a, b) => a - b), 0.5);

function sample(seed, chunks) {
  const byId = new Map(chunks.map((ch) => [ch.id, ch]));
  const rooms = [], partitions = [];
  let wingPairs = 0, sameGrammar = 0, fixtures = 0, dead = 0, pockets = 0;
  for (const { cx, cz, depth, plan } of chunks) {
    rooms.push((largestRoom(plan)?.cells ?? 0) / (CS * CS));
    if (plan.skeleton === 'open-floor') {
      let length = 0;
      for (const seg of plan.planSegs) if (!seg.seam) length += seg.len;
      partitions.push(length);
    }
    if (plan.macro?.role === 'wing') {
      const cluster = Arch.clusterOf(cx, cz, seed).id;
      for (const [dx, dz] of [[1, 0], [0, 1]]) {
        const next = byId.get((cx + dx) + ',' + (cz + dz));
        if (wing(next) && Arch.clusterOf(next.cx, next.cz, seed).id === cluster) {
          wingPairs++;
          if (plan.skeleton === next.plan.skeleton) sameGrammar++;
        }
      }
    }
    if (depth >= 4) {
      // Lamp codes: 1 lit, 2 dead, 3 dim, 4 the second tube of a lit pair.
      for (const code of plan.lamp) if (code === 1 || code === 2 || code === 3) {
        fixtures++;
        if (code === 2) dead++;
      }
    }
    pockets += plan.pockets;
  }
  const runs = spineRuns(chunks, seed);
  const longest = runs.reduce((n, run) => Math.max(n, run.length), 0);
  return { seed, chunks: chunks.length, rooms, partitions, wingPairs, sameGrammar, runs: runs.length,
    longest, fixtures, dead, pockets };
}

function focused(s, chunks) {
  const { L } = s;
  // Open floors first so the same eight bakes also cover M10.
  const samples = chunks.filter(open).concat(chunks.filter((ch) => !open(ch))).slice(0, 8);
  const contrast = [], sightlines = [];
  for (const ch of samples) {
    const { cx, cz, x, z } = ch;
    settle(L, x + 8, z + 8);
    const { segN } = L.chunkInfo(cx, cz), light = [];
    for (let i = 0; i < CS * CS; i++) if (segN[i] === 0) {
      light.push(L.lightAt(x + i % CS + 0.5, z + (i / CS | 0) + 0.5));
    }
    light.sort((a, b) => a - b);
    const p90 = percentile(light, 0.9);
    if (p90 !== null) contrast.push(p90 > 0 ? percentile(light, 0.1) / p90 : 1);
    if (!open(ch)) continue;
    for (const [sx, sz] of STATIONS) {
      if (segN[Math.floor(sz) * CS + Math.floor(sx)]) continue;
      let longest = 0;
      // Offset from integer cell lines, where traceVolume can skip walls on axis rays.
      for (const [dx, dz] of DIRS) longest = Math.max(longest, L.probeRay(x + sx + 0.013, 1.6, z + sz + 0.017, dx, 0, dz).t);
      sightlines.push(longest);
    }
  }
  return { chunks: samples.map((ch) => ch.id), contrast, sightlines };
}

function main(args) {
  let seeds = SEEDS, json;
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flag === '--help') { console.log('Usage: node tools/level0/map-check.js [--quick] [--json FILE]'); return; }
    if (flag === '--quick') seeds = [SEED];
    else if (flag === '--json') {
      json = args[++i];
      if (!json || json.startsWith('--')) throw new Error('--json requires a file');
    } else throw new Error('unknown option ' + flag);
  }
  let focus;
  const samples = seeds.map((seed, i) => {
    const s = scene(seed), chunks = s.chunks.filter(deep);
    if (i === 0) focus = focused(s, chunks);
    return sample(seed, chunks);
  });
  const sum = (key) => samples.reduce((total, s) => total + s[key], 0);
  const display = (n) => n === null ? 'n/a' : Number.isInteger(n) ? String(n) : n.toFixed(4);
  const metrics = [];
  function check(id, name, value, test, threshold, formatted = display(value)) {
    const ok = value !== null && test(value);
    metrics.push({ id, name, value, threshold, ok });
    console.log(`${ok ? 'ok' : 'FAIL'} ${id} ${name} (${formatted} vs ${threshold})`);
  }
  check('M1', 'median largest room fraction', median(samples.flatMap((s) => s.rooms)), (v) => v >= 0.50, '>= 0.50');
  check('M3', 'same-cluster wing grammar agreement', share(sum('sameGrammar'), sum('wingPairs')), (v) => v >= 0.55, '>= 0.55');
  const longest = Math.max(...samples.map((s) => s.longest));
  const runCounts = Object.fromEntries(samples.map((s) => [s.seed, s.runs]));
  check('M4', 'spine runs', { perSeed: runCounts, longest },
    (v) => Object.values(v.perSeed).every((n) => n >= 3) && v.longest >= 3, '>= 3 per seed; longest >= 3',
    `${samples.map((s) => `${s.seed}: ${s.runs}`).join(', ')}; longest ${longest}`);
  const lengths = samples.flatMap((s) => s.partitions).sort((a, b) => a - b);
  const sparse = percentile(lengths, 0.1), dense = percentile(lengths, 0.9);
  check('M6', 'partition length p90/p10 per open module', sparse ? dense / sparse : null, (v) => v >= 3, '>= 3',
    `${display(sparse ? dense / sparse : null)}; p10 ${sparse?.toFixed(1)} m, p90 ${dense?.toFixed(1)} m`);
  check('M7', 'dead fixtures', share(sum('dead'), sum('fixtures')), (v) => v >= 0.08 && v <= 0.35, '[0.08, 0.35]');
  check('M8', 'median baked p10/p90', median(focus.contrast.slice()), (v) => v <= 0.30, '<= 0.30');
  check('M9', 'pockets', sum('pockets'), (v) => v === 0, '= 0');
  check('M10', 'median longest open-floor sightline (m)', median(focus.sightlines.slice()), (v) => v >= 16, '>= 16');
  const passed = metrics.filter((m) => m.ok).length;
  if (json) fs.writeFileSync(json, JSON.stringify({ seeds, metrics, samples, focused: focus }, null, 2) + '\n');
  console.log(passed === metrics.length ? `MAP ok: ${passed}/${metrics.length}` : 'MAP FAIL');
  if (passed !== metrics.length) process.exitCode = 1;
}

main(process.argv.slice(2));
