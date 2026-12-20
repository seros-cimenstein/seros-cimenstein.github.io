#!/usr/bin/env node
/* node tools/level0/world-budget.js [--tiles]
   Per tile: 20,000 triangles, 24,000 vertices, 1 MiB (19 bytes/vertex,
   12 bytes/triangle, plus packed spans). Even 27 at the cap fit the page
   store's 48 MiB JS / 40 MiB GPU shares, with room for replacement tiles.
   That leaves 72 of 120 MiB JS for the worker and both worlds' other data,
   56 of 96 MiB GPU for render targets, textures and the classic picture.
   Timing gate: far-tile p95 x4 <= 300 ms. The multiplier is an estimate,
   not a phone measurement. Report cold region entry separately as well.
   Measure the worker's actual build path, not just triangulation. */
'use strict';
const assert = require('node:assert/strict');
const { scenes } = require('./world-mesh-check.js');
const Gen = require('../../level0/world/20-generate.js');
const Mesh = require('../../level0/world/50-mesh.js');
const Tiles = require('../../level0/world/61-tiles.js');
const MiB = 1024 ** 2, phone = 4, farMs = 300;
const bytes = object => Object.values(object).reduce((sum, a) => sum + (ArrayBuffer.isView(a) ? a.byteLength : 0), 0);
const samples = [[], []], resident = [[], []];
const fixed = n => n.toFixed(1);
function percentile(rows, key, p) {
  const nums = rows.map(r => r[key]).sort((a, b) => a - b);
  return nums[Math.ceil(p * nums.length) - 1];
}
function measure(seed, locations, lod) {
  // A fresh world: finding the scenes must not warm the timed districts.
  const world = Gen.create(seed, { maxTiles: 24, maxRegions: 4 });
  for (const { kind, tx, tz } of locations) {
    const set = { js: 0, gpu: 0 };
    for (const b of [0, -1, 1]) for (let z = tz - 1; z <= tz + 1; z++) for (let x = tx - 1; x <= tx + 1; x++) {
      const start = performance.now();
      const mesh = Mesh.build(world, x, z, b, 0, lod), spans = world.tile(x, z, b);
      world.releaseTile(x, z, b);
      const ms = performance.now() - start;
      const gpu = bytes(mesh), js = gpu + bytes(spans), { tris, verts } = mesh.counts;
      set.js += js; set.gpu += gpu;
      const key = `${seed} ${kind} ${x},${z},${b},0,${lod}`;
      samples[lod].push({ key, tris, verts, js, gpu, ms });
      if (process.argv.includes('--tiles')) console.log(`${key}: ${tris} tris ${verts} verts ${js} B JS ${gpu} B GPU ${fixed(ms)} ms`);
      assert(tris <= 20000 && verts <= 24000 && js <= MiB, `${key}: ${tris} tris ${verts} verts ${js} B`);
    }
    resident[lod].push(set);
    assert(set.js <= Tiles.limits.js && set.gpu <= Tiles.limits.gpu, `${seed} ${kind} resident: ${JSON.stringify(set)}`);
  }
}
for (const seed of [42, 43, 44]) {
  const locations = scenes(Gen.create(seed));
  for (const lod of [0, 1]) measure(seed, locations, lod);
}
for (const lod of [0, 1]) {
  const rows = samples[lod], sets = resident[lod];
  const peak = key => percentile(rows, key, 1);
  const median = percentile(rows, 'ms', 0.5), p95 = percentile(rows, 'ms', 0.95);
  const slowest = rows.find(r => r.ms === peak('ms'));
  console.log(`LOD${lod}: ${rows.length} tiles; max ${peak('tris')} tris ${peak('verts')} verts ${peak('js')} B JS ${peak('gpu')} B GPU`);
  console.log(`  peak 3x3 bands -1,0,1: ${fixed(percentile(sets, 'js', 1) / MiB)} MiB JS, ${fixed(percentile(sets, 'gpu', 1) / MiB)} MiB GPU`);
  console.log(`  Node median/p95 ${fixed(median)}/${fixed(p95)} ms; phone estimate x4 ${fixed(median * phone)}/${fixed(p95 * phone)} ms`);
  console.log(`  max incl. cold region: ${slowest.key} ${fixed(slowest.ms)} ms; x4 ${fixed(slowest.ms * phone)} ms`);
  if (lod) assert(p95 * phone <= farMs, `Far tile p95 above ${farMs} ms`);
}
// Identical first request after crossing a region border, with and without
// the worker's idle warm operation. Districts and tile cuts are always cold.
const entry = [[], []];
for (const seed of [42, 43, 44]) for (const warm of [0, 1]) {
  const world = Gen.create(seed, { maxTiles: 24, maxRegions: 4 });
  if (warm) world.region(1, 0);
  const start = performance.now();
  Mesh.build(world, 14, 0, 0, 0, 1);
  entry[warm].push({ ms: performance.now() - start });
}
console.log(`  first far tile, median: cold region ${fixed(percentile(entry[0], 'ms', 0.5))} ms; pre-warmed region ${fixed(percentile(entry[1], 'ms', 0.5))} ms`);
console.log('ok world-budget: 20k tris, 24k verts, 1 MiB/tile, 48/40 MiB JS/GPU, far p95 x4 <= 300 ms');
