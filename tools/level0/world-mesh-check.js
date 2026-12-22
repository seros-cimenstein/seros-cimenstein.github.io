#!/usr/bin/env node
/* node tools/level0/world-mesh-check.js [--worker | --fixture | --seed N --seeds N]
   Samples generated neighbourhoods, not pre-made rooms. Each neighbourhood
   is checked as a single oriented triangle soup across both tiles and bands. */
'use strict';
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { SNAP, TILE, BAND } = require('../../level0/world/01-base.js');
const S = require('../../level0/world/03-spans.js');
const World = require('../../level0/world/04-world.js');
const Gen = require('../../level0/world/20-generate.js');
const Mesh = require('../../level0/world/50-mesh.js');
const Looks = require('../../level0/world/06-looks.js');
const Lights = require('../../level0/world/17-lights.js');
const { KIND } = require('../../level0/world/45-parts.js');
const W = TILE * SNAP, H = BAND * SNAP;
const sub = (a, b) => a.map((v, j) => v - b[j]);
const dot = (a, b) => a.reduce((v, k, i) => v + k * b[i], 0);
const cross = ([a, b, c], [d, e, f]) => [b * f - c * e, c * d - a * f, a * e - b * d];

function scenes(world, allShafts = false) {
  const home = Gen.describe(world), first = home.home.waysOut[0];
  const result = [{ kind: 'home', x: first.x, z: first.z }];
  const districts = [...home.districts,...Gen.describe(world,1,0).districts];
  const shafts = districts.flatMap(d => d.structures);
  // One wing in five has a lesser room, so the dark hall can be far out.
  for (let rx=2; rx<6 || rx<16 && !districts.some(d => d.lesser?.kind === 'blackoutHall'); rx++) districts.push(...Gen.describe(world,rx,0).districts);
  const structures = districts.flatMap(d => d.structures);
  const lesser = districts.map(d => d.lesser).filter(Boolean);
  for (const kind of ['lowPlaza','stairHall','shaft','mainChamber','court','chasm','enclosures','blackoutHall']) {
    const source = kind === 'shaft' ? shafts : kind === 'blackoutHall' ? lesser : structures;
    const matches = source.filter(s => s.kind === kind);
    assert(matches.length, `no ${kind} for seed ${world.seed}`);
    // Include shafts straddling tile edges: sub-column ladder and rail
    // corners must split the opposite mesh, even on an adjacent landing.
    for (const { rect: r } of matches) {
      result.push({ kind, x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2 });
      if (kind !== 'shaft' || !allShafts) break;
    }
  }
  const prisms = districts.flatMap(d => d.prisms);
  for (const kind of ['slant','cut']) {
    const choices = prisms.filter(p => p.kind === kind);
    const crossing = choices.find(({pts}) => pts.some(([x,z]) => Math.floor(x/TILE) !== Math.floor(pts[0][0]/TILE) ||
      Math.floor(z/TILE) !== Math.floor(pts[0][1]/TILE)));
    assert(choices.length, `no ${kind} for seed ${world.seed}`);
    const { pts } = crossing || choices[0];
    const centre = axis => pts.reduce((sum,p) => sum+p[axis],0)/pts.length;
    result.push({kind,x:centre(0),z:centre(1)});
  }
  return result.map(({ kind, x, z }) => ({ kind, tx: Math.floor(x / TILE), tz: Math.floor(z / TILE), x, z }));
}

function digest(mesh) {
  const hash = createHash('sha256');
  for (const key of Object.keys(mesh)) {
    const v = mesh[key];
    hash.update(ArrayBuffer.isView(v) ? v : JSON.stringify(v));
  }
  return hash.digest('hex');
}

// Solid at the face centre, including the exact clipping boxes. Never use
// the mesher's surfaces or normals to choose which span should be open.
function inside({ pts }, x, z) {
  return pts.every(([a,b],i) => {
    const [c,d] = pts[(i+1)%pts.length];
    return (c-a)*(z-b) >= (d-b)*(x-a);
  });
}

function air(world, x, y, z, prisms = []) {
  // A cut cell agrees with its centre for collision, but the two 10 µm
  // probes must straddle the *exact* polygon, not a raster stair step.
  for (const p of prisms) {
    if (y*1000 < p.y0 || y*1000 >= p.y1) continue;
    const u = x/SNAP, v = z/SNAP;
    if (inside(p,u,v)) return false;
    if (inside(p,Math.floor(u)+.5,Math.floor(v)+.5)) return true;
  }
  const { tile: t, start, end } = world.range(Math.floor(x / SNAP), Math.floor(z / SNAP), Math.floor(y / H));
  for (let j = start; j < end; j++) {
    if (y < S.floor(t, j, x, z) || y >= S.ceiling(t, j, x, z)) continue;
    const p = t.parts;
    for (let i = 0; i < p.length; i += 7) {
      if (x * 1000 >= p[i + 1] && x * 1000 < p[i + 4] && y * 1000 >= p[i + 2] && y * 1000 < p[i + 5]
          && z * 1000 >= p[i + 3] && z * 1000 < p[i + 6]) return false;
    }
    return true;
  }
  return false;
}

// Count runs of solid between two passable columns, across tile seams too.
// At eye level a step or a gap below the ceiling isn't a partition.
function walls(world, x0, z0, n, counts) {
  const data = new Uint8Array(n * n);
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
    const px = (x0 + x + 0.5) * SNAP, pz = (z0 + z + 0.5) * SNAP;
    const p = world.support(px, 1.15, pz, 0);
    data[z * n + x] = p ? p.ceiling - p.floor >= 1.2 ? 2 : 1 : 0;
  }
  for (const step of [1, n]) for (let i = 0; i < n; i++) {
    let prev = -1;
    for (let j = 0; j < n; j++) {
      const k = data[i * (step === 1 ? n : 1) + j * step];
      if (!k) continue;
      if (k === 2 && prev >= 0 && prev < j - 1) {
        const length = j - prev - 1;
        if (length === 1 && !counts[1]) {
          const x = x0 + (step === 1 ? prev+1 : i), z = z0 + (step === 1 ? i : prev+1);
          console.error(`seed ${world.seed} first 0.25 m wall: q ${x},${z} along ${step === 1 ? 'x' : 'z'}`);
        }
        counts[Math.min(length, 9)]++;
      }
      prev = k === 2 ? j : -1;
    }
  }
}

function inspect(world, scene, lod, totals) {
  const x0 = Math.round(scene.x / TILE) - 1, z0 = Math.round(scene.z / TILE) - 1;
  const top = scene.kind === 'shaft' ? 2 : 1;
  const bottom = scene.kind === 'chasm' ? -2 : -1;
  const lo = [x0 * W, bottom * H, z0 * W], hi = [lo[0] + 2 * W, top * H, lo[2] + 2 * W];
  let oblique = 0;
  const edges = new Map(), hashes = [], errors = {}, material = new Set();
  function error(kind, detail) {
    const e = errors[kind] ??= { count: 0, first: detail };
    e.count++;
  }
  function edge(a, b, ka, kb, c) {
    const key = ka < kb ? ka + '/' + kb : kb + '/' + ka;
    let e = edges.get(key);
    if (!e) { e = { a, b, n: 0, balance: 0, rays: 0 }; edges.set(key, e); }
    if (a[0] === b[0] && a[2] === b[2]) {
      e.rays |= c[0] > a[0] ? 1 : c[0] < a[0] ? 2 : c[2] > a[2] ? 4 : 8;
    }
    e.n++; e.balance += ka < kb ? 1 : -1;
  }
  for (let band = bottom; band < top; band++) for (let tx = x0; tx < x0 + 2; tx++) for (let tz = z0; tz < z0 + 2; tz++) {
    const args = [tx, tz, band, 0, lod];
    const m = Mesh.build(world, ...args), tile = world.tile(tx, tz, band);
    const r = world.region(tile.rx,tile.rz);
    const prisms = Array.from(tile.districts).flatMap(d => world.district(r,d,band).prisms)
      .filter(p => p.y0 < (band+1)*H*1000 && p.y1 > band*H*1000 &&
        p.pts.some(([x]) => x >= tile.x0) && p.pts.some(([x]) => x <= tile.x1) &&
        p.pts.some(([,z]) => z >= tile.z0) && p.pts.some(([,z]) => z <= tile.z1));
    hashes.push([args, digest(m)]);
    totals.tiles++; totals.tris += m.counts.tris;
    assert.deepEqual(m.origin, [tx * W, band * H, tz * W]);
    assert(m.pos instanceof Float32Array && m.nrm instanceof Int8Array && m.mat instanceof Uint8Array &&
      m.fin instanceof Uint8Array && m.zone instanceof Uint16Array && m.lamp instanceof Uint16Array && m.idx instanceof Uint16Array);
    assert.equal(m.fin.length, m.mat.length);
    const fixtures = Lights.tile(world, tile), layers = Lights.levels(tile);
    const housing = new Float64Array(fixtures.length), lens = new Float64Array(fixtures.length);
    assert.equal(m.lamp.length, m.mat.length);
    assert.equal(m.pos.length, m.counts.verts * 3); assert.equal(m.idx.length, m.counts.tris * 3);
    assert.equal(m.mat.length, m.zone.length); assert.equal(m.nrm.length, m.mat.length * 4);
    const points = [], keys = [];
    for (let i = 0; i < m.mat.length; i++) {
      const a = m.origin.map((v, j) => v + m.pos[i * 3 + j]);
      points.push(a); keys.push(a.map(v => Math.round(v * 1e5)).join(','));
      const level = m.nrm[4 * i + 3];
      assert(m.zone[i] < tile.zones.length / 13 && m.mat[i] <= 22 && level >= 0 && level < layers.length);
      assert.equal(m.lamp[i] > 0, m.mat[i] === 10 || m.mat[i] === 11);
      if (m.lamp[i]) {
        const l = fixtures[m.lamp[i] - 1];
        assert(l && Math.abs(a[1] - l.y / 1000) < .00001);
        assert(Math.abs(a[0] - l.x / 1000) <= l.w / 2000 + .00001 && Math.abs(a[2] - l.z / 1000) <= l.h / 2000 + .00001);
        assert(m.mat[i] === 11 || l.state !== 0);
      }
      material.add(m.mat[i]);
    }
    for (let i = 0; i < m.idx.length; i += 3) {
      const u = m.idx[i], v = m.idx[i + 1], w = m.idx[i + 2];
      const a = points[u], b = points[v], c = points[w];
      assert(m.fin[u] === m.fin[v] && m.fin[u] === m.fin[w]);
      assert(m.lamp[u] === m.lamp[v] && m.lamp[u] === m.lamp[w]);
      assert(m.nrm[u * 4 + 3] === m.nrm[v * 4 + 3] && m.nrm[u * 4 + 3] === m.nrm[w * 4 + 3]);
      edge(a, b, keys[u], keys[v], c); edge(b, c, keys[v], keys[w], a); edge(c, a, keys[w], keys[u], b);
      const normal = cross(sub(b, a), sub(c, a)), area = Math.hypot(...normal);
      if (m.lamp[u]) {
        const row = m.lamp[u] - 1;
        housing[row] += area / 2;
        if (m.mat[u] === 10) lens[row] += area / 2;
      }
      const centre = a.map((p, j) => (p + b[j] + c[j]) / 3);
      if (!m.nrm[4*u+1] && m.nrm[4*u] && m.nrm[4*u+2]) oblique++;
      if (area < 1e-10) error('degenerate', [a, b, c]);
      if (dot(normal, m.nrm.subarray(u * 4, u * 4 + 3)) < 125 * area) error('winding', [a, b, c]);
      if (!lod) {
        const offset = d => centre.map((p, j) => p + d * normal[j] / area);
        if (!air(world, ...offset(0.00001), prisms)) error('hidden', [centre, m.mat[u], normal]);
        if (air(world, ...offset(-0.00001), prisms)) error('floating', [centre, m.mat[u], normal]);
      }
    }
    for (let i = 0; i < fixtures.length; i++) {
      const l = fixtures[i], x = l.x / 1000 - m.origin[0], z = l.z / 1000 - m.origin[2];
      const size = (u, half) => Math.max(0, Math.min(W, u + half) - Math.max(0, u - half));
      const surface = inset => size(x, l.w / 2000 - inset) * size(z, l.h / 2000 - inset);
      assert(Math.abs(housing[i] - surface(0)) < .00001, `housing area ${l.id}`);
      assert(Math.abs(lens[i] - (l.state ? surface(.05) : 0)) < .00001, `lens area ${l.id}`);
    }
  }
  if (['slant','cut','fixture'].includes(scene.kind)) assert(oblique, `no oblique faces at ${scene.kind}`);
  if (lod) assert(!material.has(4) && !material.has(5));
  else {
    if (scene.kind === 'stairHall') assert(material.has(4) && material.has(5));
    if (scene.kind === 'shaft') assert(material.has(7) && material.has(9));
    walls(world, x0 * TILE, z0 * TILE, 2 * TILE, totals.thickness);
  }
  const open = [];
  for (const { a, b, n, balance, rays } of edges.values()) {
    if (n === 2 && balance === 0) continue;
    // Some guard boxes and diagonal partitions touch only along a vertical
    // line. These are *two* coincident edges, not one welded edge: require
    // both opposite-winding pairs, all four rays, and independently verify
    // that the source has two diagonally opposed, disconnected air sectors.
    if (n === 4 && !balance && rays === 15) {
      const y = (a[1] + b[1]) / 2;
      const open = (x, z) => air(world, a[0] + x * 1e-4, y, a[2] + z * 1e-4);
      if (open(1, 1) === open(-1, -1) && open(1, -1) === open(-1, 1) && open(1, 1) !== open(1, -1)) {
        totals.contacts++;
        continue;
      }
    }
    if (n === 1 && a.some((v, i) => (v === lo[i] || v === hi[i]) && b[i] === v)) continue;
    if (n === 1) open.push([a, b]);
    else error('incidence', [n, balance, a, b]);
  }
  for (const [a, b] of open) {
    const d = sub(b, a), l = dot(d, d);
    const t = open.some(([p]) => {
      const u = sub(p, a), s = dot(u, d) / l;
      return s > 1e-6 && s < 1 - 1e-6 && Math.hypot(...cross(u, d)) < 1e-5 * Math.sqrt(l);
    });
    error(t ? 'T-junction' : 'unpaired', [a, b]);
  }
  if (Object.keys(errors).length) throw Error(`${world.seed} ${scene.kind} LOD${lod}: ${JSON.stringify(errors)}`);
  for (const [args, hash] of hashes.reverse()) assert.equal(digest(Mesh.build(world, ...args)), hash);
}

async function workerCheck() {
  const { launch } = require('./headless.js');
  const seed = 42, rev = 7, world = Gen.create(seed), jobs = [[1, -6, 0, rev, 0], [1, -6, 0, rev, 1]];
  const wing = world.region(0,0).districts.find(d => d.look);
  assert.equal(!!wing, !!Looks.weight);
  if (wing) {
    const painted = [Math.floor(wing.x/TILE),Math.floor(wing.z/TILE),0,rev,0];
    assert(Mesh.build(world,...painted).fin.some(v => (v & 15) === wing.look), 'worker sample needs a non-classic finish');
    jobs.push(painted);
  }
  const page = await launch({ timeout: 60000 });
  try {
    const scripts = ['01-base', '02-regions', '03-spans', '04-world', '61-tiles'];
    await page.open({ html: '<script src="/shared/arch.js"></script>' +
      scripts.map(name => `<script src="/level0/world/${name}.js"></script>`).join('') });
    const result = await page.evaluate(`(async () => {
      const jobs = ${JSON.stringify(jobs)};
      const worker = new Worker('/level0/world/60-worker.js');
      const received = [];
      function tile([tx,tz,band,rev,lod]) {
        const key = [tx,tz,band,rev,lod].join(',');
        worker.postMessage({op:'tile',key,tx,tz,band,rev,lod}); return key;
      }
      async function digest(object) {
        const arrays = Object.values(object).map(v => ArrayBuffer.isView(v) ? v : new TextEncoder().encode(JSON.stringify(v)));
        const hash = await crypto.subtle.digest('SHA-256', await new Blob(arrays).arrayBuffer());
        return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,'0')).join('');
      }
      try {
        await new Promise((resolve,reject) => {
          worker.onerror = e => reject(Error(e.message));
          worker.onmessage = ({data}) => {
            if (data.op === 'error') reject(Error(data.message));
            if (data.op === 'ready') {
              tile(jobs[0]); const key = tile([2,-6,0,7,0]);
              worker.postMessage({op:'cancel',key});
              for (const job of jobs.slice(1)) tile(job);
            } else if (data.op === 'tile') {
              received.push(data); if (received.length === jobs.length) resolve();
            }
          };
          worker.postMessage({op:'init',seed:${seed},revision:${rev}});
        });
        return await Promise.all(received.map(async ({key,mesh,spans}) => {
          const buffers = [...Object.values(mesh), ...Object.values(spans)].filter(ArrayBuffer.isView).map(a => a.buffer);
          if (!(mesh.fin instanceof Uint8Array) || mesh.fin.length !== mesh.mat.length) throw Error('Invalid finish attribute');
          return [key, await digest(mesh), await digest(spans), buffers.length];
        }));
      } finally { worker.terminate(); }
    })()`);
    assert.deepEqual(page.errors, []);
    assert.deepEqual(result, jobs.map(args => [args.join(','), digest(Mesh.build(world, ...args)), digest(world.tile(...args)), 18]));
    console.log('ok Chromium worker: Node-identical meshes including fin + packed spans, 18 buffers per tile, FIFO and queued cancel');
    const store = await page.evaluate(`(async () => {
      const T = WorldTiles, dropped = [], received = [];
      const off = T.onRelease(k => dropped.push(k));
      T.init(42, 6);
      const stale = T.request(1, -6, 0);
      T.init(42, 7, {js: 140000});
      T.warm(1, 0);
      async function load(x) {
        return new Promise((resolve, reject) => {
          const end = T.onError(e => reject(Error(e.message)));
          const done = T.onTile(t => {
            received.push(t.key);
            if (t.key !== k) return reject(Error('Unexpected tile: ' + t.key));
            done(); end(); resolve(t);
          });
          const k = T.request(x, 0, 1);
          if (T.request(x, 0, 1) !== k) reject(Error('Request not deduplicated'));
        });
      }
      try {
        const a = await load(0), b = await load(1);
        T.pin(a.key);
        const c = await load(2);
        const result = [!T.has(stale), T.has(a.key), !T.has(b.key), T.has(c.key),
          T.get(c.key) === c, T.spansFor(c.key) === c.spans,
          T.world().tile(2, 0, 1) === c.spans, T.bytes() <= 140000, dropped[0] === b.key];
        T.release(c.key); T.dispose();
        return result.concat(T.bytes() === 0, T.gpuBytes() === 0, received.length === 3, dropped.length === 3);
      } finally { off(); T.dispose(); }
    })()`);
    assert.deepEqual(store, Array(13).fill(true));
    assert.deepEqual(page.errors, []);
    console.log('ok WorldTiles: revision reset, warm, pin/LRU, shared body spans, release and byte accounting');
  } finally { await page.close(); }
}
function totalsForSeed() {
  return { tiles: 0, tris: 0, contacts: 0, thickness: Array(10).fill(0) };
}

// A slant crossing both tile axes, a cut against two solid walls, a second
// storey through the same columns and a slow finish edge in a single zone.
function fixture() {
  const bounds = {x0:-32,z0:-32,x1:32,z1:32};
  const b = S.build(bounds), zone = b.zone({wall:4});
  b.carve(bounds,-150,2450,zone);
  b.carve(bounds,3500,6100,zone);
  b.finish({...bounds,x0:0},{wall:0xb6});
  // A post on the storey above subdivides the ceiling along the slant.
  // At the far wall a sconce splits a post crossing the y=0 seam.
  b.part(KIND.RAIL,{x0:3410,x1:3452,z0:760,z1:810,y0:3500,y1:4455});
  b.part(KIND.RAIL,{x0:4500,x1:4542,z0:7866,z1:7916,y0:-150,y1:805});
  b.part(KIND.WALLLAMP,{x0:4345,x1:4655,z0:7895,z1:8000,y0:1810,y1:2050});
  const prisms = [
    {kind:'slant',pts:[[-20,-5],[18,2],[18,4],[-20,-3]],y0:-150,y1:2450},
    {kind:'cut',pts:[[-32,-32],[-23,-32],[-32,-26]],y0:-150,y1:2450}
  ];
  for (const p of prisms) for (let x=-32;x<32;x++) for (let z=-32;z<32;z++) {
    if (inside(p,x+.5,z+.5)) b.solid({x0:x,z0:z,x1:x+1,z1:z+1},p.y0,p.y1);
  }
  const volume = {...b.pack(),prisms};
  const world = World.create(1,{
    planRegion: () => ({rx:0,rz:0,strips:[{cells:[{index:0}]}]}),
    planDistrict: () => volume
  });
  const totals = totalsForSeed();
  for (const lod of [0,1]) inspect(world,{x:0,z:0,kind:'fixture'},lod,totals);
  assert.deepEqual([...new Set(Mesh.build(world,0,0).fin)],[0xb6]);
  assert.deepEqual([...new Set(Mesh.build(world,-1,0).fin)],[4]);
  console.log('ok prism fixture: oblique walls across tiles and bands, closed room corner, two storeys, both finishes and LODs');
}

function main() {
  const {values} = require('node:util').parseArgs({options:{
    seed:{type:'string',default:'42'},seeds:{type:'string',default:'3'},fixture:{type:'boolean'}
  }});
  fixture();
  if (values.fixture) return;
  const first = Number(values.seed), count = Number(values.seeds);
  assert(Number.isInteger(first) && Number.isInteger(count) && count > 0);
  let failures = 0;
  for (let seed=first; seed<first+count; seed++) {
    const world = Gen.create(seed), totals = totalsForSeed();
    try {
      for (const scene of scenes(world, true)) for (const lod of [0, 1]) inspect(world, scene, lod, totals);
      assert.equal(totals.thickness[1], 0); assert(totals.thickness[2] > 0);
    } catch (e) {
      failures++;
      console.error(`FAIL seed ${seed}:`, e);
      continue;
    }
    console.log(`ok seed ${seed}: home, six greats, shafts, blackout hall, slant, cut; ${totals.tiles} tiles, ${totals.tris} tris, both LODs closed, deterministic; 0 T-junctions, unpaired edges, hidden faces, degenerates or reversed normals`);
    console.log(`  ${totals.contacts} verified diagonal contacts; wall minimum 0.50 m; runs 0.25 through 2 m by 0.25, then >2 m: ${totals.thickness.slice(1).join(' ')}`);
  }
  if (failures) throw Error(`world-mesh-check failed on ${failures}/${count} seeds`);
}
if (require.main === module) {
  if (process.argv.includes('--worker')) workerCheck().catch(e => { console.error(e); process.exitCode = 1; });
  else main();
}
module.exports = { scenes };
