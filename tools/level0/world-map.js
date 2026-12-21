#!/usr/bin/env node
/* node tools/level0/world-map.js [--seed 42] [--seeds 10] [--out DIR]
   First 320 metres of the shared curiosity walk. Check the map's actual
   quarter-metre masks, and every segment BEFORE pencil jitter (1 µm
   tolerance). A separate, explicit tile replacement exercises lost support. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { homedir } = require('node:os');
const { deflateSync, crc32 } = require('node:zlib');
const Gen = require('../../level0/world/20-generate.js');
const World = require('../../level0/world/04-world.js');
const WorldBase = require('../../level0/world/01-base.js');
const WorldSpans = require('../../level0/world/03-spans.js');
const { column, metres, BAND, TILE, rng } = WorldBase;
const { walk } = require('./world-walker.js');
const floorOf = y => Math.round(y / 3.5) || 0;
const bandOf = y => Math.floor(y / metres(BAND));
const EPS = 1e-6, FAR = 64;

function game(world) {
  const window = { WorldBase, WorldSpans, World, WorldTiles: { world: () => world } };
  const math = Object.create(Math), draw = rng(world.seed, 'map.trail', 0, 0);
  math.random = () => draw(0, 99999) / 100000;
  for (const name of ['13-trail', '14-sketch']) {
    const file = require.resolve(`../../level0/app/${name}.js`);
    new Function('window', 'Math', 'localStorage', fs.readFileSync(file, 'utf8'))(window, math, { getItem: () => null });
  }
  const S = { st: { inWorld2: true }, syncSketch() {}, syncSettings() {} };
  window.WorldParts['13-trail'](S)();
  S.plan = window.WorldParts['14-sketch'].spanPlan(world);
  return S;
}

// The panel must contain independent samples of the whole view, including
// the centre line, both extremes, and the cell next to the first blocker.
function sight(world, plan, r, s) {
  const band = bandOf(r.ey), hit = {}, sample = {};
  let count = 0, sh;
  function seen(x, z) {
    const qx = column(x), qz = column(z), tx = Math.floor(qx / TILE), tz = Math.floor(qz / TILE);
    const support = world.support(x, r.ey, z, 0, sample);
    assert(support, 'a sight sample crossed a blocker');
    const floor = WorldSpans.floor(support.tile, support.index, metres(qx + .5), metres(qz + .5));
    if (floorOf(floor) !== s) return; // air over another floor
    if (!sh || sh.tx !== tx || sh.tz !== tz) sh = plan.pages.get(`${tx},${tz},${band},${s}`);
    const k = (qz - tz * TILE) * TILE + qx - tx * TILE;
    if (!sh?.mask[k]) throw Error(`unmapped sight at ${x},${z}, floor ${s} from ${r.x},${r.z}`);
    count++;
  }
  seen(r.x, r.z);
  for (let i = -7; i <= 7; i++) {
    const a = r.yaw * Math.PI / 180 + i * Math.PI / 28, dx = Math.sin(a), dz = Math.cos(a);
    const d = world.ray(r.x, r.ey, r.z, dx, 0, dz, FAR, hit).distance;
    for (let t = .03125; t < d - EPS; t += .125) seen(r.x + dx * t, r.z + dz * t);
    if (d > EPS) seen(r.x + dx * (d - EPS), r.z + dz * (d - EPS));
  }
  return count;
}

// Reconstruct the source column from the stroke alone. Check both ends of
// the clipped segment, not just a point somewhere along the same wall.
function checkLine(world, sh, kind, x0, z0, x1, z1, dx, dz) {
  const x = (x0 + x1) / 2, z = (z0 + z1) / 2;
  const qx = column(x - dx * .125), qz = column(z - dz * .125);
  assert.equal(sh.mask[(qz - sh.tz * TILE) * TILE + qx - sh.tx * TILE], 1);
  assert(Math.abs((dx ? x0 : z0) - metres(dx ? qx + (dx > 0) : qz + (dz > 0))) <= EPS);
  if (kind === 'drop') {
    const src = world.spans(qx, qz, sh.band).find(p => floorOf(p.floor) === sh.s);
    const dst = world.support(x, src.floor + .01, z, 0, {}, qx + dx, qz + dz);
    assert(dst && src.floor - dst.floor > .35 - EPS);
    return;
  }
  let found = false;
  world.faces(qx, qz, dx, dz, sh.band, (tile, i, u, v) => {
    const floor = WorldSpans.floor(tile, i, metres(qx + .5), metres(qz + .5));
    if (floorOf(floor) !== sh.s) return;
    const start = dx ? qz : qx;
    if (Math.abs((dx ? z0 : x0) - metres(start + u)) <= EPS &&
        Math.abs((dx ? z1 : x1) - metres(start + v)) <= EPS) found = true;
  });
  assert(found, `${kind} not on a face: ${x0},${z0} to ${x1},${z1}`);
}

// Explicit fixture, after the generated walk. Evict a tile, restore it,
// then replace the column under a real trail point with solid mass. Neither
// a missing tile nor a revision alone is grounds for eating a point.
function replacement(S, world) {
  const p = S.trail.at(-1), x = column(p.x), z = column(p.z);
  const tx = Math.floor(x / TILE), tz = Math.floor(z / TILE);
  const k = (z - tz * TILE) * TILE + x - tx * TILE;
  // A shallow dip can put the eye and the floor in different tile bands.
  // Replace every copy of the column intersecting this walker's span.
  const pages = [...S.plan.pages.values()].filter(sh => sh.tx === tx && sh.tz === tz && sh.s === p.s && sh.mask[k]);
  assert(pages.length, 'last point was not mapped');
  const copies = new Map();
  for (const b of new Set([bandOf(p.y), p.band, ...pages.map(sh => sh.band)])) {
    const t = world.tile(tx, tz, b);
    copies.set(b, { ...t, revision: t.revision + 1, columns: t.columns.slice() });
  }
  S.st.noclip = true;
  S.st.roam = { x: p.x, z: p.z };
  const tick = () => { for (let n = 0; n <= S.trail.length / 6; n++) S.syncTrail(); };
  const tile = world.tile;
  const empty = WorldSpans.build().pack();
  let evicted = true;
  world.tile = (a, b, c) => a === tx && b === tz && copies.has(c) ? evicted ? empty : copies.get(c) : tile(a, b, c);
  world.support = World.queries(world.tile).support;
  tick(); assert.equal(S.eaten.length, 0);
  evicted = false;
  tick(); assert.equal(S.eaten.length, 0);
  for (const copy of copies.values()) {
    copy.columns[k] = 0;
    copy.revision++;
  }
  tick();
  assert(S.eaten.includes(p), 'new mass left a trail point in a wall');
  for (const a of S.eaten) {
    const sup = world.support(a.x, a.y, a.z, .1);
    assert(!sup || Math.abs(sup.floor - a.y) > .1, 'ate a supported point');
  }
  for (const sh of pages) {
    let reset = false;
    S.plan.ink(sh, false, clear => { reset = clear; }, (a, b) => assert(a !== x || b !== z), () => {});
    assert(reset && sh.mask[k], 'revision must update ink but retain discovery');
    S.plan.ink(sh, false, () => assert.fail('unchanged tile redrawn'), () => {}, () => {});
  }
  return S.eaten.length;
}

function run(seed, out) {
  const world = Gen.create(seed, { maxTiles: 160, maxDistricts: 24 });
  const S = game(world), { plan } = S, floors = new Set(), trail = [];
  let last, samples = 0, walls = 0;
  const route = [...walk(world, { distance: 320 })];
  for (const [i, p] of route.entries()) {
    const next = route[i + 1] || p, eyeH = p.crouched ? 1 : 1.6;
    const r = S.st.roam = { x: p.x, z: p.z, ey: p.feet + eyeH, eyeH, pitch: 0,
      yaw: Math.atan2(next.x - p.x, next.z - p.z) * 180 / Math.PI,
      air: p.mode === 'drop', climb: p.mode === 'ladder' };
    S.syncTrail();
    const a = S.trail.at(-1);
    if (a && a !== last) {
      const support = world.support(a.x, a.y, a.z, .1);
      assert(support && Math.abs(support.floor - a.y) < EPS && floorOf(a.y) === a.s);
      trail.push(last = a);
    }
    if (!r.air && !r.climb) floors.add(floorOf(p.feet));
    plan.reveal(r, Math.PI / 4, FAR);
    samples += sight(world, plan, r, floorOf(p.feet));
  }
  assert.deepEqual(new Set(trail.map(p => p.s)), floors, 'walked floor lacks a trail');
  assert(trail.length > 2 && !S.eaten.length);
  const cells = [], lines = [];
  for (const sh of plan.pages.values()) {
    const painted = new Set();
    plan.ink(sh, false, () => {}, (x, z) => {
      cells.push([sh.s, x, z]);
      painted.add((z - sh.tz * TILE) * TILE + x - sh.tx * TILE);
    }, (kind, x0, z0, x1, z1, dx, dz) => {
      checkLine(world, sh, kind, x0, z0, x1, z1, dx, dz);
      if (kind === 'wall') walls++;
      lines.push([sh.s, kind, x0, z0, x1, z1]);
    });
    for (let i = 0; i < sh.mask.length; i++) if (sh.mask[i]) {
      const x = sh.tx * TILE + i % TILE, z = sh.tz * TILE + Math.floor(i / TILE);
      const floor = world.spans(x, z, sh.band).some(p => floorOf(p.floor) === sh.s);
      assert.equal(painted.has(i), floor, `wrong wash at ${x},${z} floor ${sh.s}`);
    }
  }
  assert(walls && cells.length && samples);
  sheet(out, seed, [...floors].sort((a, b) => a - b), cells, lines, trail);
  const eaten = replacement(S, world);
  console.log(`seed ${seed}: floors ${[...floors]}, ${trail.length} points, ${samples} sight samples, ${cells.length} cells, ${walls} walls, ${eaten} eaten in replacement fixture`);
}

// North-up contact sheet, one panel per walked floor, lowest first. Raster
// the exact wash and stroke stream; the live canvas adds the pencil wobble.
function sheet(out, seed, floors, cells, lines, trail) {
  const W = 960, H = 580, height = H * floors.length;
  const data = Buffer.alloc((3 * W + 1) * height);
  const pixel = (x, z, colour) => {
    if (x < 0 || x >= W || z < 0 || z >= height) return;
    data.writeUIntBE(colour, (3 * W + 1) * z + 3 * x + 1, 3);
  };
  for (const [i, s] of floors.entries()) {
    const seen = cells.filter(c => c[0] === s), top = i * H;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [, x, z] of seen) {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    }
    const scale = Math.min(12, 4 * (W - 52) / (x1 - x0 + 1), 4 * (H - 52) / (z1 - z0 + 1));
    const X = x => Math.round(W / 2 + (x - (x0 + x1) / 8) * scale);
    const Z = z => Math.round(top + H / 2 + (z - (z0 + z1) / 8) * scale);
    for (let z = top; z < top + H; z++) for (let x = 0; x < W; x++) {
      const grid = Math.round(scale * 2);
      pixel(x, z, z === top ? 0x534c43 : x % grid && z % grid ? 0xefe7d0 : 0xe1dccb);
    }
    // Small signed floor number in the margin; no font or canvas needed.
    const digits = ['75557','26227','71747','71717','55711','74717','74757','71111','75757','75717','02720','00700'];
    const label = (s < 0 ? '-' : '+') + Math.abs(s);
    for (const [j, ch] of [...label].entries()) {
      const rows = digits['0123456789+-'.indexOf(ch)];
      for (let y = 0; y < 15; y++) for (let x = 0; x < 9; x++) {
        if (rows[Math.floor(y / 3)] & (4 >> Math.floor(x / 3))) pixel(10 + j * 12 + x, top + 10 + y, 0x3b3934);
      }
    }
    for (const [, x, z] of seen) for (let a = X(x / 4); a < X((x + 1) / 4); a++) {
      for (let b = Z(z / 4); b < Z((z + 1) / 4); b++) pixel(a, b, 0xfbf5e2);
    }
    for (const [level, kind, x, z, u, v] of lines) if (level === s) {
      const heavy = kind === 'wall' ? 1 : 0;
      for (let a = X(x); a <= X(u) + heavy; a++) for (let b = Z(z); b <= Z(v) + heavy; b++) {
        pixel(a, b, heavy ? 0x3b3934 : 0x857d6b);
      }
    }
    for (const p of trail) if (p.s === s) {
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) pixel(X(p.x) + a, Z(p.z) + b, 0x9a5f23);
    }
  }
  const chunk = (name, bytes) => {
    const b = Buffer.alloc(bytes.length + 12);
    b.writeUInt32BE(bytes.length); b.write(name, 4); b.set(bytes, 8);
    b.writeUInt32BE(crc32(b.subarray(4, -4)), b.length - 4);
    return b;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(W); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  fs.writeFileSync(path.join(out, `map-${seed}.png`), Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header), chunk('IDAT', deflateSync(data)), chunk('IEND', Buffer.alloc(0))]));
}

const { values } = parseArgs({ options: { seed: { type: 'string', default: '42' }, seeds: { type: 'string', default: '10' },
  out: { type: 'string', default: path.join(homedir(), '.cache/level0/world-map') } } });
const start = Number(values.seed), count = Number(values.seeds);
assert(Number.isSafeInteger(start) && Number.isSafeInteger(count) && count > 0);
fs.mkdirSync(values.out, { recursive: true });
for (let i = 0; i < count; i++) run(start + i, values.out);
console.log(`world-map ok: ${count} seeds, 320 m each, face tolerance ${EPS} m, sheets in ${values.out}`);
