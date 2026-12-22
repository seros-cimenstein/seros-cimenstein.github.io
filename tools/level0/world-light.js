#!/usr/bin/env node
/* node tools/level0/world-light.js — generated regions and actual worker
   round-trips, plus a labelled controlled wall/opening experiment. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launch } = require('./headless.js');
const { png, FONT } = require('./png.js');
const { scenes } = require('./world-mesh-check.js');
const Gen = require('../../level0/world/20-generate.js');
const World = require('../../level0/world/04-world.js');
const S = require('../../level0/world/03-spans.js');
const Mesh = require('../../level0/world/50-mesh.js');
const L = require('../../level0/world/17-lights.js');
const Bake = require('../../level0/world/55-bake.js');
const Tiles = require('../../level0/world/61-tiles.js');
const Looks = require('../../level0/world/06-looks.js');
const { values } = require('node:util').parseArgs({ options: {
  out: { type: 'string' }, tiles: { type: 'boolean' }, seeds: { type: 'string', default: '10' }
} });
const out = path.resolve(values.out || path.join(os.homedir(), '.cache/level0/phase5/Light'));
const measurements = [], cases = [], choices = new Map();
const kinds = ['target', 'edge', 'line', 'split', 'renovation', 'blackout'];
const at = (i, j) => (i + j * 66) * 4;
const centre = (kind, r) => ({ kind, x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2,
  tx: Math.floor((r.x0 + r.x1) / 256), tz: Math.floor((r.z0 + r.z1) / 256), rect: r });

// Synthetic controls: a one-metre ceiling lattice in a single district.
function control(carve) {
  const bounds = { x0: 0, z0: 0, x1: 128, z1: 128 }, edge = { ...bounds, index: 0 };
  const w = World.create(42, {
    planRegion: () => ({ rx: 0, rz: 0, edges: [edge], strips: [{ end: 128, cells: [edge] }] }),
    planDistrict: () => {
      const b = S.build(bounds), zone = b.zone({ tileX: 1000, tileZ: 1000 });
      carve(b, bounds, zone);
      return b.pack();
    }
  });
  const wing = { pitch: 3, step: 3, cycle: Array(8).fill(1), row: 0, axis: 'z' };
  w.lighting = () => ({ structures: [], runs: [], fixture: 'troffer', power: 1, wings: [
    { ...wing, rect: { ...bounds, x1: 64 }, kind: 'working', id: 'live' },
    { ...wing, rect: { ...bounds, x0: 64 }, kind: 'blackout', id: 'dead' }
  ] });
  return w;
}
function partition(open) {
  return control((b, bounds, zone) => {
    b.carve(bounds, 0, 2600, zone);
    b.solid({ x0: 64, x1: 66, z0: 0, z1: 128 });
    if (open) b.carve({ x0: 64, x1: 66, z0: 56, z1: 72 }, 0, 2600, zone);
  });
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
  assert(peak <= 1 && spill > 20, `leak ${peak}, spill ${spill}`);
  console.log(`ok controlled 0.50 m wall: 64 two-sided columns, sealed peak ${peak}/255, through opening ${spill}/255`);
}

// Isolate a real upper socket over solid slab, half a metre from the
// lip. Compare equidistant receivers on either side. Then reverse the
// experiment: only reflected light can reach ABOVE the lower lamp.
function slabCheck() {
  function slab(open) {
    return control((b, bounds, zone) => {
      b.carve(bounds, 0, 2600, zone);
      b.carve(bounds, 3500, 6100, zone);
      if (open) b.carve({ x0: 64, x1: 96, z0: 48, z1: 80 }, 0, 6100, zone);
    });
  }
  function isolate(world, y) {
    const id = `15500,${y},15500`;
    const light = Bake.bake(world, 0, 0, 0, 0, { has: key => key !== id });
    assert(light.ids.includes(id));
    return light.levels;
  }
  const closed = slab(false), open = slab(true);
  const sealed = isolate(closed, 6100)[0].map, lower = isolate(open, 6100)[0].map;
  const peak = map => Math.max(...map.filter((_, i) => !(i % 4)));
  const spill = lower[at(42, 31)], shadow = lower[at(21, 31)];
  // Read the upper carpet itself, not a padding texel over the hole.
  const up = isolate(open, 2600)[1].map[at(32, 31)], blocked = peak(isolate(closed, 2600)[1].map);
  // Bounced light may come round through the opening, never through the slab.
  assert(peak(sealed) <= 1 && shadow <= spill * .1 && spill > 5 && blocked <= 1 && up > 1,
    `sealed ${peak(sealed)}, slab ${shadow}, opening ${spill}, return ${up}/${blocked}`);
  console.log(`ok controlled 0.90 m slab: sealed peak ${peak(sealed)}, shadow ${shadow}, opening ${spill}, upward bounce ${up} vs sealed ${blocked} of 255`);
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
  let renovation, stripScore = 0, atrium = false, court = false, hall = false;
  const used = new Set(), states = new Set(), fixtures = new Set(), structures = {};
  let backups = 0, sconces = 0;
  for (let rx = 0; rx < 6 || rx < 16 && !(hall && renovation); rx++) {
    const region = world.region(rx, 0), info = Gen.describe(world, rx, 0);
    for (const d of info.districts) {
      // Keep the full two-region survey plus all great structures and a
      // lit vestibule even when these lie outside the first two regions.
      if (rx >= 2 && d.index !== region.site.district &&
          (hall || d.lesser?.kind !== 'blackoutHall') && (world.seed !== 42 || atrium || d.lesser?.kind !== 'atrium')) continue;
      const look = Looks.of(region.districts[d.index]);
      for (const w of d.lighting.wings) assert.equal(w.step * look.tileQ, look.lightPitchQ);
      const v = world.district(region, d.index), lamps = L.district(world, region, d.index, 0);
      const groups = new Map(), choices = new Set();
      for (const l of lamps) {
        assert.equal(l.fixture, look.fixture);
        fixtures.add(l.fixture);
        assert(Number.isFinite(l.intensity) && !!l.intensity === !!l.state);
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
      assert(choices.size, `no lighting choice in region ${rx}, district ${d.index}`);
      if (!atrium && d.lesser?.kind === 'atrium' && world.seed === 42) atrium = crossFloor(world, d.lesser, lamps);
      if (d.lesser?.kind === 'blackoutHall') {
        const rows = lamps.filter(l => l.kind === 'blackoutHall');
        assert(rows.some(l => l.intensity && l.group.endsWith(':vestibule')));
        assert(rows.some(l => l.group.endsWith(':hall')) && rows.every(l => !l.intensity || l.group.endsWith(':vestibule')));
        hall = true;
      }
      for (const s of d.structures) {
        structures[s.kind] = centre(s.kind, s.rect);
        const rows = lamps.filter(l => l.kind === s.kind);
        if (s.kind === 'mainChamber') {
          const bays = new Map();
          for (const l of rows) if (l.intensity) bays.set(l.group, (bays.get(l.group) || 0) + 1);
          assert(bays.size >= 3 && Math.max(...bays.values()) >= 12, 'missing Main Chamber runs');
        }
        if (s.kind === 'court') {
          const lit = new Set(rows.filter(l => l.group.includes(':bay:') && l.intensity).map(l => l.group));
          assert(lit.size && lit.size < s.params.windows.length / 2, 'missing lit or dark windows');
          if (world.seed === 42) court = crossFloor(world, s, lamps);
        }
        if (s.kind === 'enclosures') assert(rows.some(l => l.state === 2) && rows.every(l => l.state === 0 || l.state === 2));
        if (s.kind === 'chasm') {
          const rims = rows.filter(l => l.group.includes(':rim:'));
          assert(rims.some(l => l.intensity) && rims.some(l => !l.intensity));
        }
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
        const emergency = inWing.filter(l => l.kind === 'emergency');
        assert(emergency.length <= 1, 'multiple battery feeds in one wing');
        for (const l of emergency) {
          assert(w.kind === 'blackout' && w.landing && !l.unsteady && l.state === 2);
          assert(Math.hypot(l.x - w.landing.x * 250, l.z - w.landing.z * 250) < 8000);
          backups++;
        }
        if (w.kind === 'renovation') {
          const rows = inWing.filter(l => l.kind === w.kind);
          const strip = rows.filter(l => l.group.endsWith(':strip') && l.intensity > look.power).length;
          if (strip > stripScore && rows.some(l => l.group.endsWith(':orphan') && l.state === 3) &&
              rows.some(l => l.group.endsWith(':old') && !l.intensity)) {
            stripScore = strip; renovation = centre(w.kind, w.rect);
          }
        }
        const off = inWing.filter(l => l.kind === 'blackout').length;
        if (off > blackScore && !inWing.some(l => l.intensity)) { blackScore = off; dark = centre('blackout', w.rect); }
        const score = d.crowding + Math.min(40, inWing.filter(l => l.intensity && l.kind === 'working').length);
        if (score > denseScore && !d.structures.some(s => ['stairHall', 'lowPlaza', 'shaft'].includes(s.kind))) {
          denseScore = score; dense = centre('dense', w.rect);
        }
      }
      if (d.lesser?.kind === 'squeezeHall') {
        const r = d.lesser.rect;
        for (const l of L.wall(v)) {
          if (l.x < r.x0 * 250 || l.x >= r.x1 * 250 || l.z < r.z0 * 250 || l.z >= r.z1 * 250) continue;
          assert(l.intensity && !l.unsteady);
          assert.notEqual(L.wingAt(d.lighting, l.x / 250, l.z / 250).kind, 'blackout');
          sconces++;
        }
      }
      count += lamps.length; districts++;
    }
  }
  assert(black > 0 && dark && dense && hall && renovation);
  if (world.seed === 42) assert(atrium && court, 'missing generated upper-to-lower spill or slab shadow');
  assert.equal(used.size, kinds.length); assert.equal(states.size, 4);
  console.log(`ok ${world.seed}: ${districts} districts, ${count} whole-cell fixtures (${[...fixtures].join(', ')}), six choices, four states, ${black} blackout sockets, ${stripScore} strip lamps with orphan and old housings`);
  console.log(`  ${backups} steady stair backups, ${sconces} squeeze-hall sconces`);
  return [structures.stairHall, structures.lowPlaza, dense, dark, renovation];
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
  label(20, 45, scene.sources ? 'UPPER SOCKETS ONLY   AMBER LOWER FLOOR' : 'WHITE LIVE   BLUE DEAD   AMBER FLOOR LIGHT', 0xb2bfc6);
  const lamps = new Map();
  for (let tx = Math.floor(x0 / 128); tx * 128 < x0 + size; tx++) for (let tz = Math.floor(z0 / 128); tz * 128 < z0 + size; tz++) {
    const { t, light } = get(tx, tz), keys = L.levels(t);
    for (const l of L.tile(world, t)) if (!scene.sources || scene.sources.has(l.id)) lamps.set(l.id, l);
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

// Select ceiling sockets belonging to real upper rooms, not panels
// suspended directly over the hole. Use the kill path for the before
// and after views; the architecture and the receiver layer never move.
function crossFloor(world, site, lamps) {
  const { rect, baseY, kind } = site;
  const sources = new Set();
  for (const l of lamps) {
    const x = Math.floor(l.x / 250), z = Math.floor(l.z / 250);
    if (!l.intensity || x < rect.x0 || x >= rect.x1 || z < rect.z0 || z >= rect.z1) continue;
    if (kind === 'court' && !l.group.includes(':bay:')) continue;
    const span = world.spans(x, z).find(s => Math.round(s.ceiling * 1000) === l.y);
    if (span && span.floor * 1000 >= baseY + 2500) sources.add(l.id);
  }
  if (!sources.size) return false;
  const tiles = new Map();
  function get(x, z) {
    const key = [x, z].join();
    if (!tiles.has(key)) {
      const t = world.tile(x, z);
      const light = Bake.bake(world, x, z, 0, 0, { has: id => !sources.has(id) });
      tiles.set(key, { t, light, keys: L.levels(t) });
    }
    return tiles.get(key);
  }
  const live = lamps.filter(l => sources.has(l.id));
  let spill = 0, shadow = Infinity, point, dark;
  for (let z = rect.z0 | 1; z < rect.z1; z += 2) for (let x = rect.x0 | 1; x < rect.x1; x += 2) {
    const { t, light, keys } = get(Math.floor(x / 128), Math.floor(z / 128));
    const { start, end } = S.range(t, x, z);
    if (start === end || Math.abs(S.floor(t, start, x / 4, z / 4) * 1000 - baseY) > 1) continue;
    const u = at((x - t.x0 + 1) / 2, (z - t.z0 + 1) / 2);
    const value = light.levels[keys.indexOf(L.level(t, start))].map[u];
    const roof = S.ceiling(t, start, x / 4, z / 4) * 1000 - baseY;
    if (roof > 4500 && value > spill) { spill = value; point = [x / 4, z / 4]; }
    if (end > start + 1 && roof < 4000 && value < shadow &&
        live.some(l => Math.hypot(l.x - x * 250, l.z - z * 250) < 2500)) {
      shadow = value; dark = [x / 4, z / 4];
    }
  }
  if (spill < 5 || shadow > Math.max(1, spill * .1)) return false;
  for (const on of [false, true]) {
    const shot = centre(`${kind}-${on ? 'after' : 'before'}`, rect);
    shot.sources = on ? sources : new Set();
    picture(world, shot, on ? get : (x, z) => ({
      t: world.tile(x, z), light: Bake.bake(world, x, z, 0, 0, { has: () => true })
    }));
  }
  console.log(`ok ${world.seed} ${kind}: ${sources.size} isolated upper sockets, opening ${spill}/255 at ${point}, slab ${shadow}/255 at ${dark} m`);
  return true;
}

// Classify the measured floor, not just empty sockets. A lamp beside a
// dead row can still illuminate it, including across a wing boundary.
function floorMix(survey, { t, light }) {
  const r = survey.region(t.rx, t.rz), plans = [], keys = L.levels(t);
  for (const d of t.districts) plans[d] = survey.lighting(r, d);
  for (let j = 1; j <= 64; j++) for (let i = 1; i <= 64; i++) {
    const x = 2 * i - 1, z = 2 * j - 1, k = t.columns[z * 128 + x];
    for (let a = t.offsets[k]; a < t.offsets[k + 1]; a++) {
      const zone = t.zone[a] * 13;
      if (t.zones[zone + 5] === -1 || !Number.isFinite(S.floor(t, a, 0, 0))) continue;
      const plan = plans[t.zones[zone + 11]], qx = x + t.x0, qz = z + t.z0;
      const site = plan.structures.find(({ rect: s }) => qx >= s.x0 && qx < s.x1 && qz >= s.z0 && qz < s.z1);
      const kind = (site || L.wingAt(plan, qx, qz)).kind;
      if (!choices.has(kind)) choices.set(kind, { floor: 0, dark: 0, black: 0 });
      const mix = choices.get(kind), value = light.levels[keys.indexOf(L.level(t, a))].map[at(i, j)];
      mix.floor++; if (value < 10) mix.dark++; if (value <= 1) mix.black++;
    }
  }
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
  const plaza = locations.findIndex(s => s.kind === 'lowPlaza');
  const shaft = locations.find(s => s.kind === 'shaft');
  for (const s of locations) {
    for (const dz of [0, 1]) for (const dx of [0, 1]) get(s.tx + dx, s.tz + dz);
    if (s.kind === 'shaft') for (const b of [-1, 1]) {
      get(s.tx, s.tz, b); get(s.tx + 1, s.tz, b);
    }
  }
  if (seed === 42) for (const shot of shots) picture(world, shot, get);
  for (const item of tiles.values()) {
    const { x, z, band, light } = item;
    if (!band) floorMix(survey, item);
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
  const target = get(locations[plaza].tx, locations[plaza].tz);
  const neighbour = get(target.x + 1, target.z);
  const pair = [plaza, jobs.length];
  for (const { x, z, band, light } of [neighbour, get(shaft.tx, shaft.tz, 1)]) {
    jobs.push({ args: [x, z, band], hash: await digest(light) });
  }
  // Pick the live source closest to the seam from either side. A dead
  // row can put the rightmost live socket of the left tile 7+ m away.
  const sides = [target, neighbour];
  const seam = neighbour.x * 32000;
  const source = sides.flatMap(({ t }) => L.tile(world, t)).filter(l => l.intensity)
    .sort((a, b) => Math.abs(a.x - seam) - Math.abs(b.x - seam))[0];
  assert(source, 'no live socket at plaza crossing');
  const id = source.id;
  const killed = await Promise.all(sides.map(({ x, z, light }) => {
    const off = Bake.bake(world, x, z, 0, 0, new Set([id]));
    assert(off.levels.some(({ map }, i) => map.some((v, k) => k % 4 !== 3 && v !== light.levels[i].map[k])),
      `lamp ${id} did not change floor irradiance at ${x},${z}`);
    return digest(off);
  }));
  pair.forEach((i, j) => assert.notEqual(killed[j], jobs[i].hash));
  cases.push({ seed, jobs, pair, id, killed });
  console.log(`ok ${seed}: ${seamBytes} shared border bytes, ${ambient} ambient-only probes, ${pulses} unsteady, dark floor ${dark}/${floor} (${(dark * 100 / floor).toFixed(1)}%)`);
}

async function browser(cases) {
  const t = WorldTiles, results = [];
  for (const { seed, jobs, pair, id } of cases) {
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
        // Two landmarks can share a tile. A cache hit deliberately
        // emits no event; request a fresh worker bake for both checks.
        let key = t.request(...job.args);
        if (t.light(key)) { t.release(key); key = t.request(...job.args); }
        keys.push(key);
        const data = await update(key, () => { t.requestLight(key); t.requestLight(key); });
        hashes.push(await digest(data.light));
      }
      const bytes = t.bytes(), gpu = t.gpuBytes();
      const updates = pair.map(i => update(keys[i], () => {}));
      t.killLamp(id);
      const data = await Promise.all(updates);
      if (data.some(d => !d.dirty || d.dirty.w >= 66 || d.dirty.h >= 66) || t.killLamp(id)) throw Error('patch or kill not idempotent');
      if (bytes !== t.bytes() || gpu !== t.gpuBytes()) throw Error('patch grew cache');
      const killed = await Promise.all(data.map(d => digest(d.light))), key = keys[pair[0]];
      t.release(key);
      if (t.bytes() >= bytes || t.gpuBytes() >= gpu || t.light(key)) throw Error('release retained light');
      const again = await update(key, () => t.requestLight(t.request(...jobs[pair[0]].args)));
      if (killed[0] !== await digest(again.light)) throw Error('evicted lamp relit');
      results.push({ hashes, killed, errors });
    } finally { end(); t.dispose(); }
    if (t.bytes() || t.gpuBytes()) throw Error('dispose retained bytes');
  }
  return results;
}
async function main() {
  wallCheck();
  slabCheck();
  const seeds = Number(values.seeds);
  assert(Number.isInteger(seeds) && seeds > 0);
  for (let seed = 42; seed < 42 + seeds; seed++) await measure(seed);
  for (const [name, { floor, dark, black }] of choices) {
    console.log(`  ${name}: dark ${dark}/${floor} (${(100 * dark / floor).toFixed(1)}%), near-black ${(100 * black / floor).toFixed(1)}%`);
  }
  const share = kind => choices.get(kind).dark / choices.get(kind).floor;
  assert(share('blackout') > .75 && share('blackoutHall') > .5);
  assert(share('target') > share('working') && share('target') < share('blackout'));
  const page = await launch({ timeout: 120000 });
  try {
    const scripts = ['01-base', '02-regions', '03-spans', '04-world', '61-tiles'];
    await page.open({ html: '<script src="/shared/arch.js"></script>' + scripts.map(s => `<script src="/level0/world/${s}.js"></script>`).join('') });
    for (const c of cases) {
      const result = await page.evaluate(`(async () => {${digest};return (${browser})(${JSON.stringify([c])})})()`);
      assert.deepEqual(result, [{ hashes: c.jobs.map(j => j.hash), killed: c.killed, errors: [] }], `worker mismatch: ${c.seed}`);
    }
    assert.deepEqual(page.errors, []);
    const n = cases.reduce((sum, c) => sum + c.jobs.length, 0);
    console.log(`ok Node vs Chromium worker: ${n} identical bakes, ${2 * seeds} bounded cross-tile kill patches = full rebakes, eviction/reload and byte accounting`);
  } finally { await page.close(); }
  const q = (name, p) => measurements.map(m => m[name]).sort((a, b) => a - b)[Math.ceil(p * measurements.length) - 1];
  const p95 = q('ms', .95), max = q('ms', 1), slow = measurements.find(m => m.ms === max);
  console.log(`${measurements.length} nonempty tiles, ${measurements.reduce((n, m) => n + m.levels, 0)} levels; light bytes/tile median ${q('bytes', .5)}, p95 ${q('bytes', .95)}, max ${q('bytes', 1)}`);
  console.log(`Node ms/level median ${q('ms', .5).toFixed(2)}, p95 ${p95.toFixed(2)}, max ${max.toFixed(2)} (${slow.key}); phone estimate x4 p95 ${(p95 * 4).toFixed(2)}, max ${(max * 4).toFixed(2)} ms`);
  assert(p95 * 4 <= 200, 'phone estimate exceeds 200 ms/level at p95');
  console.log('ok world-light');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
