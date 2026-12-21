#!/usr/bin/env node
/* node tools/level0/seam-check.js [--shots] [--golden]
   Geometry: seeds 42..51 plus a repeatable random sample. Frames: 42..44.
   --golden also compares the collar feed to the unchanged tour image hashes. */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash } = require('node:crypto');
const { ROOT, loadRenderer, requireArch } = require('../lib/engine.js');
const { launch } = require('./headless.js');
const { png } = require('./png.js');
const Seam = require('../../level0/world/70-seam.js');
const WorldGen = require('../../level0/world/20-generate.js');
const BodyWorld = require('../../level0/feel/body-router.js');
const Body = require('../../level0/feel/body.js');
const Arch = requireArch();
const { CS, STOREY_SPAN } = Arch.level0;
const shots = process.argv.includes('--shots');
const dir = path.join(require('node:os').homedir(), '.cache/level0/phase2/seam');
const width = 160, height = 120;
const contains = (r, x, z) => r.x0 <= x && x < r.x1 && r.z0 <= z && z < r.z1;
const metres = p => [p.x / 4, p.z / 4];
const fmt = p => metres(p).join(',');

// Install the actual app feeder, not an imitation of its reset logic.
function classic(sealed = false) {
  class ImageData {
    constructor(w, h) { this.width = w; this.height = h; this.data = new Uint8ClampedArray(w * h * 4); }
  }
  const win = { Arch, Level0Seam: Seam, addEventListener() {} };
  loadRenderer(ROOT, ['window', 'ImageData'], [win, ImageData]);
  const file = path.join(ROOT, 'level0/app/01-collar.js');
  const storage = { getItem() {}, setItem() {} };
  vm.compileFunction(fs.readFileSync(file, 'utf8'), ['window', 'document', 'localStorage', 'sessionStorage'],
    { filename: file })(win, { addEventListener() {}, querySelector() {} }, storage, storage);
  const app = { st: {}, L: win.Level0 };
  win.WorldParts['01-collar'](app);
  app.useCollar(false);
  for (const g of Seam.waysOut(app.L.seed())) assert(app.L.isSolid(...metres(g.switch), 0), 'unsealed without GL');
  return seed => { app.useCollar(!sealed, seed); return app.L; };
}

// The guard's lighting sees new neighbours. Its cells, openings and
// fixtures must still be the exact bytes generated with the ways sealed.
function protectedGeometry(L) {
  const baseline = require('./golden/v18-protected.json');
  const digest = createHash('sha256');
  for (const entries of [baseline.chunks, baseline.guard]) for (const [key, expected] of Object.entries(entries)) {
    const [cx, cz] = key.split(',').map(Number), ch = L.chunkInfo(cx, cz);
    for (const data of Object.values(ch)) if (ArrayBuffer.isView(data)) digest.update(data);
    for (const edge of ['W', 'E', 'N', 'S']) digest.update(L.edgeFor(cx, cz, edge));
    if (L.seed() === baseline.seed) {
      assert.equal(createHash('sha256').update(ch.solid).update(ch.lamp).update(ch.vari).digest('hex'), expected, key);
    }
  }
  return digest.digest('hex');
}

function checkRing(L, world, home) {
  const { bounds, guard, corridor, waysOut } = home;
  const cuts = new Map(waysOut.map(g => [g, 0]));
  assert(waysOut.length >= 2 && waysOut.length <= 4);
  for (const g of waysOut) assert(contains(g.middle, g.switch.x, g.switch.z));
  let doors = 0;
  for (let j = bounds.z0 / 64 - 1; j <= bounds.z1 / 64; j++) {
    for (let i = bounds.x0 / 64 - 1; i <= bounds.x1 / 64; i++) {
      for (const s of [-1, 0, 1]) {
        const cx = i + s * STOREY_SPAN;
        if (L.depthOf(cx, j) < 3) continue;
        const info = L.chunkInfo(cx, j);
        assert.equal(info.kind, 'collar', `fallback shell at ${cx},${j}`);
        if (s || L.depthOf(cx, j) > 3) {
          assert(info.solid.every(v => v === 1) && !info.lamp.some(Boolean), `open outer cell at ${cx},${j}`);
        }
      }
      if (L.depthOf(i, j) !== 3) continue;
      for (const [dx, dz, face] of [[1, 0, 'W'], [-1, 0, 'E'], [0, 1, 'N'], [0, -1, 'S']]) {
        if (L.depthOf(i + dx, j + dz) !== 2) continue;
        const edge = L.edgeFor(i + dx, j + dz, face);
        for (let k = 0; k < CS; k++) {
          const x = i * CS + (dx ? (dx < 0 ? 0 : CS - 1) : k), z = j * CS + (dz ? (dz < 0 ? 0 : CS - 1) : k);
          assert.equal(!L.isSolid(x, z, 0), !!edge[k], `guard mismatch ${x},${z}`);
          assert(!L.isSolid(x - dx, z - dz, 0), 'guard opens into a wall');
          doors += edge[k];
        }
      }
    }
  }
  assert(doors > 0);
  // Every open quarter-metre column, not just the path centre. Both adapters
  // agree outside the last metre of classic guard, which is old-only.
  const range = {};
  for (let z = bounds.z0; z < bounds.z1; z++) for (let x = bounds.x0; x < bounds.x1; x++) {
    if (contains(guard, x, z)) continue;
    const way = waysOut.find(g => contains(g.entry, x, z) || contains(g.middle, x, z) || contains(g.exit, x, z));
    const open = !!way || corridor.some(r => contains(r, x, z));
    const { tile, start, end } = world.range(x, z, 0, range);
    assert.equal(end - start, +open, `span hole or obstruction at ${x},${z}q`);
    const mx = (x + .5) / 4, mz = (z + .5) / 4;
    if (x < guard.x0 - 4 || z < guard.z0 - 4 || x >= guard.x1 + 4 || z >= guard.z1 + 4) {
      assert.equal(!L.isSolid(mx, mz, 0), open, `ray hole or obstruction at ${mx},${mz}`);
    }
    if (!open) continue;
    assert.equal(Seam.side(mx, 0, mz), Seam.side(mx, 1.6, mz));
    if (!way) { assert.equal(Seam.side(mx, 0, mz), 'old'); continue; }
    assert.equal(tile.zones[tile.zone[start] * 13 + 5], -1);
    const cx = Math.floor(mx / CS), cz = Math.floor(mz / CS);
    const info = L.chunkInfo(cx, cz);
    const id = (Math.floor(mz) - cz * CS) * CS + Math.floor(mx) - cx * CS;
    assert.equal(info.lamp[id], 0);
    assert.equal(world.headroom(mx, 0, mz), info.ce[id]);
    const sw = way.switch, pos = sw.axis === 'x' ? x : z;
    const expected = (pos + .5 - sw[sw.axis]) * sw.hand > 0 ? 'new' : 'old';
    assert.equal(Seam.side(mx, 0, mz), expected, `unexpected switch ${mx},${mz}`);
    if (pos === sw[sw.axis]) {
      assert(contains(way.middle, x, z), 'switch outside the middle leg');
      cuts.set(way, cuts.get(way) + 1);
    }
  }
  for (const n of cuts.values()) assert.equal(n, 8, 'switch must cross exactly the 2 m passage width');
  return doors;
}

function checkPassage(g, old, spans, router) {
  const sw = g.switch, [sx, sz] = metres(sw), across = sw.axis === 'x';
  const [ax, az] = metres(g.path[1]), [bx, bz] = metres(g.path[2]);
  const sign = g.side[0] === '+' ? 1 : -1;
  const at = (x, z, u, v) => across ? [x + u, z + v * sign] : [x + v * sign, z + u];
  const { BODY_R, STAND_H, STEP_UP, CHUTE_H } = Body;
  // Exercise both legal poses and a 20 cm penetration on either wall
  // up to one 20 Hz running frame either side of the plane.
  for (const u of [-.16, -.01, .01, .16]) for (const v of [-.9, -.68, 0, .68, .9]) {
    const [x, z] = at(sx, sz, u, v);
    const probe = w => {
      const p = w.supportAt(x, z, 0);
      return [p.floorY, p.ceilY, p.solid, p.slope, p.storey, w.surfaceKind(p),
        w.headroomOK(x, z, BODY_R, 0, STAND_H, CHUTE_H), w.ceilingOver(x, z, BODY_R, 0)];
    };
    assert.deepEqual(probe(spans), probe(old));
    assert.deepEqual(probe(router), probe(old));
    const push = w => [...w.pushOut(x, z, BODY_R, 0, STAND_H, STEP_UP)];
    const a = push(old), b = push(spans);
    assert(a.every((v, i) => Math.abs(v - b[i]) < 1e-7) && !a[2], `push-out jump ${a} vs ${b}`);
  }
  // Sample just inside the mouths, so neither answer can rely on the
  // deliberate caps at the far end of each renderer's representation.
  const offsets = [-.99, -.75, -.5, -.25, 0, .25, .5, .75, .99];
  for (const w of [old, spans]) {
    const sees = ([x, z], [a, b]) => w.sightline(x, 1.6, z, a, 1.6, b);
    assert(sees([ax, az], [bx, bz]), 'obstructed middle');
    assert(sees([ax, az], at(ax, az, 0, -6.99)) && sees([bx, bz], at(bx, bz, 0, 4.99)), 'blocked mouth');
    for (const u of offsets) for (const v of offsets) {
      const entry = at(ax, az, u, -6.99), exit = at(bx, bz, v, 4.99);
      const eye = at(sx, sz, 0, v);
      assert(!sees(entry, exit) && !sees(exit, entry), 'direct sightline through the Z');
      assert(!sees(entry, at(bx, bz, v, 1.01)) && !sees(exit, at(ax, az, u, -1.01)), 'visible beyond middle');
      assert(!sees(eye, entry) && !sees(eye, at(bx, bz, u, 4.99)), 'lit end visible at switch');
    }
  }
  const B = Body.using(router);
  const r = B.place({ yaw: 0 }, ...metres(g.path[0]), 0);
  let last = 'old', switches = 0;
  for (const target of [...g.path.slice(1), ...g.path.slice(0, -1).reverse()]) {
    const [x, z] = metres(target);
    for (let tick = 0; ; tick++) {
      const dx = x - r.x, dz = z - r.z, d = Math.hypot(dx, dz);
      if (d < .035) break;
      assert(tick < 900, `stuck at ${r.x},${r.z} approaching ${x},${z}`);
      B.step(r, { f: dz / Math.max(.32, d), s: dx / Math.max(.32, d) }, 1 / 30);
      assert(!r.air && !r.segOverlap && !r.crouch && Math.abs(r.ey - 1.6) < 1e-6, 'crossing jolted body');
      const side = Seam.side(r.x, 0, r.z);
      if (side !== last) { last = side; switches++; }
    }
  }
  assert.equal(switches, 2);
}

function focus(L, [x, z]) {
  L.focus(x, z);
  for (let i = 0; i < 1000 && (L.bakeStep(1e9) & 1); i++);
  assert(!(L.bakeStep(0) & 1), 'bake did not settle');
}
function draw(L, eye, yaw, w = width, h = height, kf = .5, pitch = 0, roll = 0, method = 'render') {
  const t = L.makeTarget(w, h);
  L.setRotation(yaw, pitch, roll);
  L[method](t, eye, L.R, 0, h, kf);
  return t.img.data;
}
function pictures(L, seed, ways) {
  const save = (name, [x, z], [a, b]) => {
    focus(L, [x, z]);
    const yaw = Math.atan2(a - x, b - z) * 180 / Math.PI;
    const data = draw(L, [x, 1.6, z], yaw, 640, 400, .525);
    fs.writeFileSync(path.join(dir, `${seed}-${name}.png`), png(640, 400, data));
  };
  save('corridor', [-22, -34.5], [10, -34.5]);
  ways.forEach((g, i) => {
    const [a, b, c] = g.path.map(metres);
    save(`${i + 1}-entry`, a, b);
    save(`${i + 1}-middle`, metres(g.switch), c);
    const end = c.map((p, j) => p + .78 * (metres(g)[j] - p));
    save(`${i + 1}-far`, end, c);
  });
  console.log(`shots ${seed}: corridor + ${ways.length} entries, middles, far ends in ${dir}`);
}

// Runs in the preview's test mode: the actual worker, cache, shader and
// presentation path. Both halves see exactly the same frame of tape noise.
async function compareFrames(frames, w, h, seed) {
  await window.ready;
  const view = document.getElementById('view'), gl = view.getContext('webgl2');
  view.width = w; view.height = h;
  const input = document.createElement('canvas');
  input.width = w; input.height = h;
  const ctx = input.getContext('2d');
  await new Promise((resolve, reject) => {
    const waiting = new Set();
    WorldTiles.onError(e => reject(Error(e.message)));
    WorldTiles.onTile(({ key }) => { if (waiting.delete(key) && !waiting.size) resolve(); });
    for (const g of Level0Seam.waysOut(seed)) for (const r of [g.entry, g.middle, g.exit]) {
      for (let x = Math.floor((r.x0 - 4) / 128); x * 128 < r.x1 + 4; x++) {
        for (let z = Math.floor((r.z0 - 4) / 128); z * 128 < r.z1 + 4; z++) waiting.add(WorldTiles.request(x, z, 0, 0));
      }
    }
  });
  const results = [];
  for (const { eye, yaw, data } of frames) {
    const rgba = Uint8ClampedArray.from(atob(data), ch => ch.charCodeAt(0));
    ctx.putImageData(new ImageData(rgba, w, h), 0, 0);
    for (const vhs of [false, true]) {
      function sample(old) {
        const tape = { seed, frame: 13, tapeMs: 1000 };
        if (!Level0GL.frame({ eye, yaw, fov: 90, old, oldWeight: old ? 1 : 0, vhs, tape, clear: [1, 0, 1] })) throw Error('no frame');
        const rgb = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, rgb);
        if (gl.getError() !== gl.NO_ERROR) throw Error('GL readback failed');
        if (!vhs) for (let i = 0; i < rgb.length; i += 4) {
          if (rgb[i] === 255 && !rgb[i+1] && rgb[i+2] === 255) throw Error(`clear marker visible at ${eye}, yaw ${yaw}`);
        }
        return rgb;
      }
      const a = sample(input), b = sample(null);
      if (!Level0GL.stats().drawn) throw Error('no mesh drawn');
      results.push({ vhs, ...measure(a, b, w, h) });
    }
  }
  return results;
}

function measure(a, b, w, h) {
  const luma = (p, i) => .2126 * p[i] + .7152 * p[i + 1] + .0722 * p[i + 2];
  let first = 0, second = 0, block = 0, worst;
  for (let y = 0; y < h; y += 8) for (let x = 0; x < w; x += 8) {
    let d = 0;
    for (let j = y; j < y + 8; j++) for (let i = x; i < x + 8; i++) {
      const k = 4 * (j * w + i), p = luma(a, k), q = luma(b, k);
      first += p; second += q; d += p - q;
    }
    if (Math.abs(d / 64) > block) {
      block = Math.abs(d / 64);
      worst = { x, yFromBottom: y, signedDelta: d / 64 };
    }
  }
  return { first: first / (w * h), second: second / (w * h), delta: Math.abs(first - second) / (w * h), block, worst };
}

async function brightness(page, seed, ways, L, ambient) {
  // An independent reference render with all emitters in the 5x5 window
  // and its bake apron switched off. Never alter the feed under test.
  const frames = [];
  for (const g of ways) {
    const [x, z] = metres(g.switch), eye = [x, 1.6, z];
    for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) {
      ambient.chunkInfo(Math.floor(x / CS) + i, Math.floor(z / CS) + j).lamp.fill(0);
    }
    focus(L, [x, z]); focus(ambient, [x, z]);
    for (let yaw = 0; yaw < 360; yaw += 45) {
      const frame = draw(L, eye, yaw), ref = draw(ambient, eye, yaw);
      const { first: mean, second: unlit } = measure(frame, ref, width, height);
      frames.push({ eye, yaw, mean, unlit, data: Buffer.from(frame).toString('base64') });
    }
  }
  const excess = Math.max(...frames.map(f => f.mean - f.unlit));
  const peak = Math.max(...frames.map(f => f.mean));
  console.log(`seed ${seed}: ${frames.length} switch views, max mean ${peak.toFixed(2)}/255, max over ambient ${excess.toFixed(2)}/255`);
  assert(excess <= 2, 'classic too bright at cut');
  if (!page) return;
  await page.open(`/level0/gl/preview.html?test&seed=${seed}`);
  const rows = await page.evaluate(`(async () => {${measure}\nreturn (${compareFrames})(${JSON.stringify(frames)}, ${width}, ${height}, ${seed});})()`);
  assert.deepEqual(page.errors, []);
  for (const vhs of [false, true]) {
    const set = rows.filter(r => r.vhs === vhs);
    const max = Math.max(...set.map(r => r.delta)), block = Math.max(...set.map(r => r.block));
    const spill = Math.max(...set.map((r, i) => r.second - frames[i].unlit));
    console.log(`  ${vhs ? 'VHS' : 'clean'}: max mean delta ${max.toFixed(2)}, max 8x8 delta ${block.toFixed(2)}` +
      (vhs ? '' : `, max GL over ambient ${spill.toFixed(2)}`) + ' /255');
    for (let i = 0; i < set.length; i++) {
      const { eye, yaw, mean, unlit } = frames[i], r = set[i];
      if (!vhs) assert(Math.abs(r.first - mean) < .01, 'clean GL copy changed the classic frame');
      assert(r.delta <= 3 && r.block <= 8 && (vhs || r.second <= unlit + 2),
        `switch ${eye} yaw ${yaw} vhs ${vhs}, unlit ${unlit}, readback ${JSON.stringify(r)}`);
    }
  }
}

function golden(feed) {
  const { poses, sizes } = require('./golden/v18.json').tour;
  let same = 0, total = 0;
  for (const p of poses) {
    const L = feed(p.seed);
    focus(L, [p.x, p.z]);
    const changed = [];
    for (const key of p.sizes) for (const [method, hash] of Object.entries(p.images[key])) {
      if (method === 'fastVsPixels') continue;
      const { w, h, kf } = sizes[key];
      const data = draw(L, [p.x, p.ey, p.z], p.yaw, w, h, kf, p.pitch, p.roll, method);
      total++;
      if (createHash('sha256').update(data).digest('hex') === hash) same++;
      else changed.push(`${key}/${method}`);
    }
    if (changed.length) console.log(`  ${p.id}: ${L.isSolid(p.x, p.z, 0) ? 'now solid' : 'open'}, changed ${changed.join(', ')}`);
  }
  console.log(`tour: ${same}/${total} identical images`);
  assert.equal(same, total);
}

async function main() {
  const feed = classic(), sealed = classic(true), dark = classic();
  if (shots) fs.mkdirSync(dir, { recursive: true });
  const random = Arch.rng(0x7e57);
  const seeds = [...Array.from({ length: 10 }, (_, i) => 42 + i), ...Array.from({ length: 4 }, () => Math.floor(random() * 2 ** 32))];
  for (const seed of [...seeds, 20261109, 296128405]) {
    assert.equal(protectedGeometry(feed(seed)), protectedGeometry(sealed(seed)), `protected geometry changed for ${seed}`);
  }
  console.log(`sealed = open collar: depth 0–2 geometry and all four edges identical (${seeds.length + 2} seeds)`);
  let crossings = 0;
  for (const seed of seeds) {
    const L = feed(seed), world = WorldGen.create(seed), home = Seam.collar(seed);
    const old = BodyWorld.raycaster(L, Arch.level0), spans = BodyWorld.spans(world), router = BodyWorld.router(old, spans);
    const doors = checkRing(L, world, home);
    for (const g of home.waysOut) { checkPassage(g, old, spans, router); crossings += 2; }
    console.log(`seed ${seed}: ${doors} open guard cells, ${home.waysOut.length} ways: ` +
      home.waysOut.map(g => `${g.side} ${fmt(g.path[0])} via ${fmt(g.switch)} to ${fmt(g)}`).join('; '));
  }
  console.log(`closure, cuts, sightlines, support, headroom, push-out and ${crossings} body crossings OK`);
  const page = fs.existsSync(path.join(ROOT, 'level0/gl/gl.js')) ? await launch({ timeout: 30000 }) : null;
  if (!page) console.log('GL: pending (renderer not installed)');
  try {
    for (const seed of [42, 43, 44]) {
      const L = feed(seed), ways = Seam.waysOut(seed);
      await brightness(page, seed, ways, L, dark(seed));
      if (shots) pictures(L, seed, ways);
    }
  } finally { if (page) await page.close(); }
  if (process.argv.includes('--golden')) golden(feed);
  console.log(page ? 'SEAM ok: ambient +2/255, mean delta <=3/255, every 8x8 block delta <=8/255' :
    'SEAM classic ok: ambient +2/255; GL parity pending');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
