#!/usr/bin/env node
/* node tools/level0/world-light.js — generated regions and actual worker
   round-trips, plus a labelled controlled wall/opening experiment. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launch } = require('./headless.js');
const { png, FONT } = require('./map-sheet.js');
const { scenes } = require('./world-mesh-check.js');
const Gen = require('../../level0/world/20-generate.js');
const World = require('../../level0/world/04-world.js');
const S = require('../../level0/world/03-spans.js');
const Mesh = require('../../level0/world/50-mesh.js');
const L = require('../../level0/world/17-lights.js');
const Bake = require('../../level0/world/55-bake.js');
const Tiles = require('../../level0/world/61-tiles.js');
const { values } = require('node:util').parseArgs({ options: { out: { type: 'string' }, tiles: { type: 'boolean' } } });
const out = path.resolve(values.out || path.join(os.homedir(), '.cache/level0/phase3/WorldLight'));
const measurements = [], cases = [];
const kinds = ['target', 'edge', 'line', 'split', 'renovation', 'blackout'];
const at = (i, j) => (i + j * 66) * 4;
const centre = (kind, r) => ({ kind, x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2,
  tx: Math.floor((r.x0 + r.x1) / 256), tz: Math.floor((r.z0 + r.z1) / 256), rect: r });

// Synthetic control: one air volume, live grid at left, dead grid at right.
// The sole change is opening four metres through a 50 cm partition.
function partition(open) {
  const bounds = { x0: 0, z0: 0, x1: 128, z1: 128 }, edge = { ...bounds, index: 0 };
  const w = World.create(42, {
    planRegion: () => ({ rx: 0, rz: 0, edges: [edge], strips: [{ end: 128, cells: [edge] }] }),
    planDistrict: () => {
      const b = S.build(bounds), zone = b.zone({ tileX: 1000, tileZ: 1000 });
      b.carve(bounds, 0, 2600, zone);
      b.solid({ x0: 64, x1: 66, z0: 0, z1: 128 });
      if (open) b.carve({ x0: 64, x1: 66, z0: 56, z1: 72 }, 0, 2600, zone);
      return b.pack();
    }
  });
  const wing = { pitch: 3, cycle: Array(8).fill(1), row: 0, axis: 'z' };
  w.lighting = () => ({ structures: [], runs: [], wings: [
    { ...wing, rect: { ...bounds, x1: 64 }, kind: 'working', id: 'live' },
    { ...wing, rect: { ...bounds, x0: 64 }, kind: 'blackout', id: 'dead' }
  ] });
  return w;
}
function wallCheck() {
  const closed = partition(false), open = partition(true);
  const a = Bake.bake(closed, 0, 0).levels[0].map, b = Bake.bake(open, 0, 0).levels[0].map;
  let peak = 0, spill = 0;
  for (let j = 1; j <= 64; j++) {
    const z = (j - 1) * 2 + 1;
    assert(closed.spans(63, z).length && closed.spans(66, z).length);
    assert(!closed.spans(64, z).length && !closed.spans(65, z).length);
    for (let i = 34; i <= 64; i++) peak = Math.max(peak, a[at(i, j)]);
    assert(a[at(32, j)] > 8, 'no incident light on test wall');
    if (j >= 30 && j <= 35) spill = Math.max(spill, b[at(35, j)]);
  }
  assert(peak <= 2 && spill > 20, `leak ${peak}, spill ${spill}`);
  console.log(`ok controlled 0.50 m wall: 64 two-sided columns, sealed peak ${peak}/255, through opening ${spill}/255`);
}

// Independent generated counterpart. Leave one real socket live. A strip
// of solid mass extending 7.5 m to either side of the crossing cannot be
// bypassed within the 8 m beam + 5 m bounce + .5 m filtering footprint.
function generatedWall(world, tiles) {
  for (const { t, band } of tiles.values()) {
    if (band) continue;
    for (const l of L.tile(world, t)) {
      if (!l.intensity || l.y > 4000) continue;
      const x = Math.floor(l.x / 250) - t.x0, z = Math.floor(l.z / 250) - t.z0;
      for (const acrossX of [true, false]) for (const sign of [-1, 1]) {
        const a = acrossX ? x : z, u = (acrossX ? z : x) | 1;
        if (u < 30 || u > 97 || a < 24 || a > 103) continue;
        const air = (v, offset) => t.columns[acrossX ? (u + offset) * 128 + v : v * 128 + u + offset];
        let d = 1;
        while (d < 12 && air(a + sign * d, 0)) d++;
        if (d === 12) continue;
        const face = a + sign * d;
        if (air(face + sign, 0)) continue;
        let j = -30;
        while (j <= 30 && !air(face, j) && !air(face + sign, j)) j++;
        if (j <= 30) continue;
        while (d < 22 && !air(a + sign * d, 0)) d++;
        if (d === 22) continue;
        const near = face - sign * (face % 2 ? 2 : 1), far = a + sign * d + ((a + d) % 2 ? 0 : sign);
        if (!air(near, 0) || !air(far, 0)) continue;
        const light = Bake.bake(world, t.tx, t.tz, 0, 0, { has: id => id !== l.id });
        const keys = L.levels(t);
        function read(v) {
          const i = t.offsets[air(v, 0)], map = light.levels[keys.indexOf(L.level(t, i))].map;
          const h = (v + 1) / 2, k = (u + 1) / 2;
          return map[acrossX ? at(h, k) : at(k, h)];
        }
        if (read(near) < 10) continue;
        assert(read(far) <= 2, `generated leak from ${l.id}`);
        console.log(`ok ${world.seed} generated wall: lamp ${l.id} mm isolated, front/back ${read(near)}/${read(far)} of 255`);
        return;
      }
    }
  }
  assert.fail('no two-sided generated wall with sufficient solid run');
}
function regions(world) {
  let districts = 0, count = 0, black = 0, dark, dense, denseScore = -1, blackScore = 0;
  const used = new Set(), states = new Set(), structures = {};
  for (const rx of [0, 1]) {
    const region = world.region(rx, 0), info = Gen.describe(world, rx, 0);
    for (const d of info.districts) {
      const v = world.district(region, d.index), lamps = L.district(world, region, d.index, 0);
      const groups = new Map(), choices = new Set();
      for (const l of lamps) {
        const { start, end } = S.range(v, Math.floor(l.x / 250), Math.floor(l.z / 250));
        let i = start;
        while (i < end && Math.round(S.ceiling(v, i, l.x / 1000, l.z / 1000) * 1000) !== l.y) i++;
        assert(i < end);
        const z = S.zone(v, v.zone[i]);
        assert.notEqual(z.circuit, -1);
        assert.equal(l.w, Math.round(z.tileX * 1000)); assert.equal(l.h, Math.round(z.tileZ * 1000));
        assert(Number.isInteger((l.x - l.w / 2 - Math.round(z.offsetX * 1000)) / l.w));
        assert(Number.isInteger((l.z - l.h / 2 - Math.round(z.offsetZ * 1000)) / l.h));
        if (groups.has(l.group)) assert.equal(l.state, groups.get(l.group), 'split circuit state');
        groups.set(l.group, l.state); states.add(l.state);
        if (kinds.includes(l.kind)) { choices.add(l.kind); used.add(l.kind); }
        if (l.kind === 'blackout') { assert.equal(l.intensity, 0); black++; }
      }
      assert(choices.size >= 2, `only one lighting choice in region ${rx}, district ${d.index}`);
      for (const s of d.structures) {
        structures[s.kind] = centre(s.kind, s.rect);
        if (s.kind === 'stairHall') {
          assert.equal(lamps.filter(l => l.kind === 'foot').length, 1);
          assert(lamps.filter(l => l.kind === 'crest' && l.state === 1).length >= 3);
        }
        if (s.kind === 'lowPlaza') assert(lamps.some(l => l.group === `${s.params.room}:${s.y1}:edge` && l.intensity));
        if (s.kind === 'shaft') for (const band of [-1, 0, 1]) {
          assert(L.district(world, region, d.index, band).some(l => l.kind === 'shaft' && l.intensity &&
            l.y > band * 28000 && l.y <= (band + 1) * 28000));
        }
      }
      for (const w of d.lighting.wings) {
        const { x0, x1, z0, z1 } = w.rect;
        const inWing = lamps.filter(l => l.x >= x0 * 250 && l.x < x1 * 250 && l.z >= z0 * 250 && l.z < z1 * 250);
        const off = inWing.filter(l => l.kind === 'blackout').length;
        if (off > blackScore && !inWing.some(l => l.intensity)) { blackScore = off; dark = centre('blackout', w.rect); }
        const score = d.crowding + Math.min(40, inWing.filter(l => l.intensity && l.kind === 'working').length);
        if (score > denseScore && !d.structures.some(s => ['stairHall', 'lowPlaza', 'shaft'].includes(s.kind))) {
          denseScore = score; dense = centre('dense', w.rect);
        }
      }
      count += lamps.length; districts++;
    }
  }
  assert(black > 0 && dark && dense); assert.equal(used.size, kinds.length); assert.equal(states.size, 4);
  console.log(`ok ${world.seed}: ${districts} districts, ${count} whole-cell fixtures, six choices (>=2 per district), four states, ${black} blackout sockets`);
  return [structures.stairHall, structures.lowPlaza, dense, dark];
}

function border(a, b, horizontal) {
  let bytes = 0;
  for (const src of a.levels) {
    const dst = b.levels.find(l => l.y0 === src.y0);
    if (!dst) continue;
    for (let i = 0; i < 66; i++) for (let j = 0; j < 2; j++) {
      const u = horizontal ? at(64 + j, i) : at(i, 64 + j), v = horizontal ? at(j, i) : at(i, j);
      for (const name of ['map', 'ceil']) for (let c = 0; c < 4; c++) {
        assert.equal(src[name][u + c], dst[name][v + c], `${name} border ${horizontal ? 'x' : 'z'} floor ${src.y0} ${i},${j} channel ${c}`);
        bytes++;
      }
    }
  }
  return bytes;
}
async function digest(light) {
  const header = JSON.stringify([light.ids, light.levels.map(l => [l.y0, l.y1])]);
  const body = [new TextEncoder().encode(header), light.lamps, ...light.levels.flatMap(l => [l.map, l.ceil])];
  const hash = await crypto.subtle.digest('SHA-256', await new Blob(body).arrayBuffer());
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}

// Draw the generated ground/approach floor, coloured by its actual bake.
// Sample the quarter-metre air mask separately so a wall isn't mistaken
// for a dark room, and show the actual illuminated and dead sockets.
function picture(world, scene, get) {
  const span = Math.max(scene.rect.x1 - scene.rect.x0, scene.rect.z1 - scene.rect.z0);
  const size = Math.ceil((span + 40) / 8) * 8, scale = Math.max(2, Math.floor(960 / size));
  const x0 = Math.floor(scene.x - size / 2), z0 = Math.floor(scene.z - size / 2);
  const W = size * scale, top = 72, H = W + top, data = Buffer.alloc(W * H * 4);
  function box(x, z, w, h, colour) {
    for (let j = Math.max(0, z); j < Math.min(H, z + h); j++) for (let i = Math.max(0, x); i < Math.min(W, x + w); i++) {
      data.writeUInt32BE(colour * 256 + 255, (i + j * W) * 4);
    }
  }
  function label(x, z, text, colour, n = 2) {
    for (const c of text.toUpperCase()) {
      if (FONT[c]) for (let j = 0; j < 7; j++) for (let i = 0; i < 5; i++) {
        if (parseInt(FONT[c][j], 32) & (16 >> i)) box(x + i * n, z + j * n, n, n, colour);
      }
      x += 6 * n;
    }
  }
  box(0, 0, W, H, 0x090b0f);
  label(20, 12, `${scene.kind}   SEED ${world.seed}   ${size / 4} M`, 0xf8efd1, 3);
  label(20, 45, 'WHITE LIVE   BLUE DEAD   AMBER FLOOR LIGHT', 0xb2bfc6);
  const lamps = new Map();
  for (let tx = Math.floor(x0 / 128); tx * 128 < x0 + size; tx++) for (let tz = Math.floor(z0 / 128); tz * 128 < z0 + size; tz++) {
    const { t, light } = get(tx, tz), keys = L.levels(t);
    for (const l of L.tile(world, t)) lamps.set(l.id, l);
    for (let z = Math.max(z0, t.z0); z < Math.min(z0 + size, t.z1); z++) for (let x = Math.max(x0, t.x0); x < Math.min(x0 + size, t.x1); x++) {
      const k = t.columns[(z - t.z0) * 128 + x - t.x0], i = t.offsets[k];
      if (i === t.offsets[k + 1]) continue;
      const map = light.levels[keys.indexOf(L.level(t, i))].map;
      const u = at(1 + ((x - t.x0) >> 1), 1 + ((z - t.z0) >> 1));
      const e = Math.min(1, map[u] / 150), q = Math.sqrt(e);
      const colour = Math.round(21 + 215 * q) * 65536 + Math.round(24 + 175 * q) * 256 + Math.round(28 + 55 * q);
      box((x - x0) * scale, top + (z - z0) * scale, scale, scale, colour);
    }
  }
  for (const l of lamps.values()) {
    const x = Math.round(((l.x - l.w / 2) / 250 - x0) * scale), z = top + Math.round(((l.z - l.h / 2) / 250 - z0) * scale);
    const w = Math.round(l.w / 250 * scale), h = Math.round(l.h / 250 * scale);
    if (z < top || z + h >= H || x < 0 || x + w >= W) continue;
    box(x, z, w, h, l.state ? 0x67512a : 0x5c7995);
    box(x + 1, z + 1, w - 2, h - 2, l.state ? 0xfffdf3 : 0x172432);
  }
  fs.mkdirSync(out, { recursive: true });
  const file = path.join(out, scene.kind + '.png');
  fs.writeFileSync(file, png(W, H, data));
  console.log(`  ${file}   centre ${scene.x / 4},${scene.z / 4} m`);
}

async function measure(seed) {
  const survey = Gen.create(seed), shots = regions(survey);
  const world = Gen.create(seed, { maxTiles: 24, maxRegions: 4 }), tiles = new Map();
  let seamBytes = 0, ambient = 0, dark = 0, floor = 0, pulses = 0;
  function get(x, z, band = 0) {
    const key = [x, z, band].join();
    if (tiles.has(key)) return tiles.get(key);
    // Same order as the real worker: deliver geometry before requesting
    // near light, with the transferred span table gone from the cache.
    Mesh.build(world, x, z, band);
    const t = world.tile(x, z, band); world.releaseTile(x, z, band);
    const start = performance.now(), light = Bake.bake(world, x, z, band), ms = performance.now() - start;
    const n = light.levels.length, bytes = Tiles.lightBytes(light);
    if (n) measurements.push({ key: `${seed}:${key}`, levels: n, ms: ms / n, bytes });
    if (n && process.argv.includes('--tiles')) console.log(`  ${seed}:${key} ${n} levels, ${light.ids.length} lamps, ${bytes} B, ${(ms / n).toFixed(2)} ms/level`);
    const keys = L.levels(t);
    for (const l of light.levels) {
      assert(l.map instanceof Uint8Array && l.ceil instanceof Uint8Array);
      assert.equal(l.map.length, 66 * 66 * 4); assert.equal(l.ceil.length, l.map.length);
    }
    for (let j = 1; j <= 64; j++) for (let i = 1; i <= 64; i++) {
      const k = t.columns[(j * 2 - 1) * 128 + i * 2 - 1], u = at(i, j);
      for (let a = t.offsets[k]; a < t.offsets[k + 1]; a++) {
        const level = light.levels[keys.indexOf(L.level(t, a))];
        if (t.zones[t.zone[a] * 13 + 5] === -1) {
          assert(level.map[u] <= 2 && !level.map[u + 3] && !level.ceil[u], 'way-out illumination changed'); ambient++;
        } else if (Number.isFinite(S.floor(t, a, 0, 0))) {
          floor++; if (level.map[u] < 10) dark++; if (level.map[u + 3]) pulses++;
        }
      }
    }
    const item = { x, z, band, t, light };
    tiles.set(key, item); return item;
  }
  const locations = scenes(survey).concat(shots.slice(2));
  for (const s of locations) {
    for (const dz of [0, 1]) for (const dx of [0, 1]) get(s.tx + dx, s.tz + dz);
    if (s.kind === 'shaft') for (const b of [-1, 1]) {
      get(s.tx, s.tz, b); get(s.tx + 1, s.tz, b);
    }
  }
  if (seed === 42) for (const shot of shots) picture(world, shot, get);
  for (const { x, z, band, light } of tiles.values()) {
    for (const [dx, dz] of [[1, 0], [0, 1]]) {
      const neighbour = tiles.get([x + dx, z + dz, band].join());
      if (neighbour) seamBytes += border(light, neighbour.light, !!dx);
    }
  }
  assert(seamBytes && ambient && pulses && dark / floor > .05 && dark / floor < .85);
  generatedWall(world, tiles);
  const jobs = [];
  for (const s of locations) {
    const { x, z, band, light } = get(s.tx, s.tz);
    assert.equal(await digest(Bake.bake(world, x, z, band)), await digest(light), 'reordered Node bake');
    jobs.push({ args: [x, z, band], hash: await digest(light) });
  }
  const target = get(locations[1].tx, locations[1].tz);
  const neighbour = get(target.x + 1, target.z);
  for (const { x, z, band, light } of [neighbour, get(locations[3].tx, locations[3].tz, 1)]) {
    jobs.push({ args: [x, z, band], hash: await digest(light) });
  }
  const { ids, lamps } = target.light;
  const row = ids.reduce((best, _, i) => lamps[i * 8 + 5] && (best < 0 || lamps[i * 8] > lamps[best * 8]) ? i : best, -1);
  assert(row >= 0);
  const id = ids[row];
  const killed = await Promise.all([target, neighbour].map(({ x, z }) => digest(Bake.bake(world, x, z, 0, 0, new Set([id])))));
  assert.notEqual(killed[0], jobs[1].hash);
  assert.notEqual(killed[1], jobs[6].hash);
  cases.push({ seed, jobs, id, killed });
  console.log(`ok ${seed}: ${seamBytes} shared border bytes, ${ambient} ambient-only probes, ${pulses} unsteady, dark floor ${dark}/${floor} (${(dark * 100 / floor).toFixed(1)}%)`);
}

async function browser(cases) {
  const t = WorldTiles, results = [];
  for (const { seed, jobs, id } of cases) {
    t.init(seed);
    const errors = [], end = t.onError(e => errors.push(e.message));
    const keys = [], hashes = [];
    function update(key, action) {
      return new Promise((resolve, reject) => {
        const off = t.onError(e => reject(Error(e.message)));
        const done = t.onLight(data => {
          if (data.key !== key) return;
          off(); done();
          if (data.light !== t.light(key)) return reject(Error('store returned another light'));
          resolve(data);
        });
        action();
      });
    }
    try {
      for (const job of jobs) {
        const key = t.request(...job.args); keys.push(key);
        const data = await update(key, () => { t.requestLight(key); t.requestLight(key); });
        hashes.push(await digest(data.light));
      }
      const bytes = t.bytes(), gpu = t.gpuBytes();
      const updates = [1, 6].map(i => update(keys[i], () => {}));
      t.killLamp(id);
      const data = await Promise.all(updates);
      if (data.some(d => !d.dirty || d.dirty.w >= 66 || d.dirty.h >= 66) || t.killLamp(id)) throw Error('patch or kill not idempotent');
      if (bytes !== t.bytes() || gpu !== t.gpuBytes()) throw Error('patch grew cache');
      const killed = await Promise.all(data.map(d => digest(d.light))), key = keys[1];
      t.release(key);
      if (t.bytes() >= bytes || t.gpuBytes() >= gpu || t.light(key)) throw Error('release retained light');
      const again = await update(key, () => t.requestLight(t.request(...jobs[1].args)));
      if (killed[0] !== await digest(again.light)) throw Error('evicted lamp relit');
      results.push({ hashes, killed, errors });
    } finally { end(); t.dispose(); }
    if (t.bytes() || t.gpuBytes()) throw Error('dispose retained bytes');
  }
  return results;
}
async function main() {
  wallCheck();
  for (const seed of [42, 43, 44]) await measure(seed);
  const page = await launch({ timeout: 120000 });
  try {
    const scripts = ['01-base', '02-regions', '03-spans', '04-world', '61-tiles'];
    await page.open({ html: '<script src="/shared/arch.js"></script>' + scripts.map(s => `<script src="/level0/world/${s}.js"></script>`).join('') });
    const result = await page.evaluate(`(async () => {${digest};return (${browser})(${JSON.stringify(cases)})})()`);
    assert.deepEqual(result, cases.map(c => ({ hashes: c.jobs.map(j => j.hash), killed: c.killed, errors: [] })));
    assert.deepEqual(page.errors, []);
    console.log('ok Node vs Chromium worker: 24 identical bakes, 6 bounded cross-tile kill patches = full rebakes, eviction/reload and byte accounting');
  } finally { await page.close(); }
  const q = (name, p) => measurements.map(m => m[name]).sort((a, b) => a - b)[Math.ceil(p * measurements.length) - 1];
  const p95 = q('ms', .95), max = q('ms', 1), slow = measurements.find(m => m.ms === max);
  console.log(`${measurements.length} nonempty tiles, ${measurements.reduce((n, m) => n + m.levels, 0)} levels; light bytes/tile median ${q('bytes', .5)}, p95 ${q('bytes', .95)}, max ${q('bytes', 1)}`);
  console.log(`Node ms/level median ${q('ms', .5).toFixed(2)}, p95 ${p95.toFixed(2)}, max ${max.toFixed(2)} (${slow.key}); phone estimate x4 p95 ${(p95 * 4).toFixed(2)}, max ${(max * 4).toFixed(2)} ms`);
  assert(p95 * 4 <= 200, 'phone estimate exceeds 200 ms/level at p95');
  console.log('ok world-light');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
