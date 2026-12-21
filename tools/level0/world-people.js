#!/usr/bin/env node
/* node tools/level0/world-people.js [--seed 42 --seeds 10]
   Exercise the live encounter driver over the same spans as the player. In
   Node, body rays stand in for the asynchronous GPU visibility query. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { parseArgs } = require('node:util');
const Arch = require('../../shared/arch.js');
const Figure = require('../../shared/figure.js');
const Ragdoll = require('../../shared/ragdoll.js');
const Body = require('../../level0/feel/body-world-spans.js');
const { sightline } = require('../../level0/gl/04-figures.js');
const Gen = require('../../level0/world/20-generate.js');
const Spans = require('../../level0/world/03-spans.js');
const World = require('../../level0/world/04-world.js');
const Lights = require('../../level0/world/17-lights.js');
const { landmark } = require('../../level0/world/02-regions.js');
const driver = new vm.Script(fs.readFileSync(require.resolve('../../level0/app/16-people.js'), 'utf8'));

function game(world, start) {
  const body = Body.spans(world);
  let person, walker, generation = 1, lost = false;
  const S = {
    bench: true, DEG: Math.PI / 180, wrap: a => ((a + 180) % 360 + 360) % 360 - 180,
    st: { inWorld2: true, roam: {}, view: { w: 800, f: 500 } },
    cam: {}, bodyWorld: body, syncSketch() {}, requestFrame() {}, syncSettings() {},
  };
  function watch({ x, y, z }, yaw) {
    S.st.roam = { x, z, ey: y + 1.6, eyeH: 1.6 };
    Object.assign(S.cam, { eye: [x, y + 1.6, z], yaw });
  }
  watch(start, start.yaw);
  const window = {
    Figure, Ragdoll: { ...Ragdoll, create(...args) { return walker = Ragdoll.create(...args); } },
    Level0GL: { lost: () => lost, generation: () => generation, figures: {
      set(records) {
        assert(!lost && records.length <= 1);
        person = records[0]?.body;
        if (person) {
          assert.equal(records[0].id, 1);
          assert(person.n > 0 && person.n <= 64);
        }
      },
      seen(id) {
        assert(!lost && id === 1);
        if (!person) return null;
        const yaw = S.cam.yaw * S.DEG, dx = person.frame[0] - S.cam.eye[0], dz = person.frame[2] - S.cam.eye[2];
        const forward = dx * Math.sin(yaw) + dz * Math.cos(yaw);
        return Math.abs(dx * Math.cos(yaw) - dz * Math.sin(yaw)) < .8 * forward && sightline(world, S.cam.eye, person);
      },
    } },
  };
  const random = Arch.rng(world.seed);
  driver.runInNewContext({ window, Math: Object.assign(Object.create(Math), { random }), setInterval: () => 1, clearInterval() {} });
  window.WorldParts['16-people'](S)();
  function check() {
    const a = S.sleeperAt();
    if (!a || !person) assert.fail(`lost walker: ${S.peopleTool().left}`);
    assert.equal(a.x, person.frame[0]); assert.equal(a.z, person.frame[2]);
    const s = body.supportAt(a.x, a.z, a.y);
    assert(!s.solid && Math.abs(s.floorY - a.y) < 1e-6 && s.ceilY - a.y >= 1.75, `bad support ${JSON.stringify(a)}`);
    const q = body.pushOut(a.x, a.z, .25, a.y, 1.75, .35, 'person');
    assert(!q[2] && Math.hypot(q[0] - a.x, q[1] - a.z) < 1e-6, `body in solid ${JSON.stringify(a)}`);
    for (const [i, f] of walker.walkFeet.entries()) if (walker.wk.down[i]) {
      const foot = body.supportAt(f.x, f.z, a.y + .3);
      assert(!foot.solid && Math.abs(foot.floorY - a.y) <= .5, `bad plant ${JSON.stringify(f)} near ${JSON.stringify(a)}`);
    }
    return a;
  }
  function restore() {
    const previous = person;
    lost = true; person = undefined; S.syncFigures();
    generation++; lost = false; S.syncFigures();
    assert.equal(person, previous, 'stationary figure not restored');
    S.clearPeople(); assert.equal(person, undefined, 'stale figure after leaving');
  }
  return { S, watch, check, restore, get person() { return person; } };
}

function stairs(world) {
  // Every row deals out one of each great structure in six regions.
  let rx = 0;
  while (rx < 6 && landmark(world.seed, rx, 0).site.kind !== 'stairHall') rx++;
  assert(rx < 6);
  const region = Gen.describe(world, rx, 0);
  const district = region.districts[region.site.district];
  const hall = district.structures.find(s => s.kind === 'stairHall');
  const { params: p, rect: r } = hall;
  // Walk up the widest uninterrupted strip between the rows of posts.
  let lane, best = -1;
  for (let x = p.x; x < p.x + p.width; ++x) {
    const gap = Math.min(x - p.x, p.x + p.width - x, ...p.posts.map(a => Math.max(a.x0 - x, x - a.x1)));
    if (gap > best) { best = gap; lane = x; }
  }
  function at(z, y) {
    const [u, v] = [[r.x0 + lane, r.z0 + z], [r.x1 - z, r.z0 + lane],
      [r.x1 - lane, r.z1 - z], [r.x0 + z, r.z1 - lane]][p.turn];
    return { x: u / 4, z: v / 4, y: (hall.baseY + y) / 1000, yaw: -90 * p.turn };
  }
  // Exercise both directions: descend the short (25 cm) treads at a
  // slower pace, and climb the deeper treads at a run. The viewer stands
  // well clear of the last riser, outside the personal-space radius.
  const down = p.going === 1;
  const base = at(p.foot - (down ? 14 : 4), 0), top = at(p.foot + p.run + (down ? 4 : 12), p.rise);
  return { region, district, hall, base, top, down };
}

function encounter(world, route) {
  const { base, top } = route;
  const g = game(world, base), { S } = g;
  // Ordinary spawn: no forced position, no summon, no depth bypass.
  S.peopleTool({ on: true });
  let t = 1;
  for (; t < 120000 && !S.sleeperAt(); t += 250) S.stepPeople(t);
  const a = g.check(), distance = Math.hypot(a.x - base.x, a.z - base.z);
  assert(distance >= 8 && distance <= 19, `ambient spawn at ${distance} m`);
  assert(!S.peopleTool().seen, 'spawned in view');
  // A natural pause can last 5.6 seconds before he starts to move.
  for (let i = 0; i <= 40; i++, t += 250) { S.stepPeople(t); g.check(); }
  assert(S.peopleTool().steps > 0, 'idle encounter stalled');
  g.restore();

  // Call him from the opposite landing. Only the existing intent and mood
  // controls steer him, never a position write.
  const { down } = route, from = down ? top : base, to = down ? base : top;
  const yaw = base.yaw + (down ? 180 : 0), mood = down ? 'lurch' : 'run';
  g.watch(from, yaw);
  S.peopleTool({ at: [from.x, from.z, yaw], manual: true, intent: 'approach', mood });
  g.check();
  g.watch(to, yaw + 180);
  const levels = new Set();
  let walk;
  for (let frame = 0; frame < 30 * 120; frame++) {
    // On short treads keep calling him after each stumble. On the
    // broader steps allow the normal changes between run bursts.
    const cue = down ? { intent: walk?.intent === 'approach' ? undefined : 'approach',
      mood: walk?.mood === mood ? undefined : mood } : frame % 90 === 0 ? { intent: 'approach', mood } : {};
    walk = S.peopleTool({ tick: 1, ...cue });
    const a = g.check();
    if (a.y !== from.y) levels.add(a.y);
    if (a.y === to.y) break;
  }
  assert.equal(walk.feet, to.y, `seed ${world.seed} stopped at ${walk.feet} m; target ${to.y} m`);
  assert.equal(levels.size, route.hall.params.steps, 'skipped a tread');
  g.restore();
  return { distance, steps: walk.steps, rise: top.y - base.y, treads: levels.size };
}

// Controlled section: two floors, a slab with an open end, and one lamp
// upstairs. Both listeners have the same source, only the paths differ.
function section() {
  const b = Spans.build({ x0: 0, z0: 0, x1: 128, z1: 128 });
  const slab = { x0: 64, z0: 0, x1: 128, z1: 128 };
  b.carve(slab, 0, 2600, b.zone({ volume: 120 }));
  b.carve(slab, 3500, 6100, b.zone({ volume: 120 }));
  b.carve({ ...slab, x0: 0, x1: 64 }, 0, 6100, b.zone({ volume: 3000 }));
  for (const [wall] of Arch.BIOMES.entries()) {
    b.carve({ x0: 0, x1: 64, z0: wall * 4, z1: wall * 4 + 4 }, 0, 6100, b.zone({ wall }));
  }
  const room = b.pack(), empty = Spans.build().pack();
  const world = World.queries((x,z,y) => x || z || y ? empty : room);
  const lamp = { lamps: Float32Array.of(17, 6.1, 18, .9, .9, 1, 1, 0) };
  world.light = (x,z,y) => x || z || y ? null : lamp;
  const body = Body.spans(world);
  const under = body.lampFieldAt(17,18), open = body.lampFieldAt(13,18);
  assert(under.crossMuffled > 0 && !under.crossOpen && !under.litWeight);
  assert(open.crossOpen > 0 && !open.crossMuffled && open.litWeight > 0);
  assert(open.openVolume > under.openVolume && open.ceilH > under.ceilH);
  for (const [i, { sound }] of Arch.BIOMES.entries()) {
    const f = body.lampFieldAt(8, i + .5);
    assert.deepEqual([f.finish, f.area, f.stepHz, f.finishMix], [i, sound.area, sound.stepHz, sound.damping]);
  }
}

function acoustics(world, { base, district, region }) {
  const body = Body.spans(world);
  function field(x, z, y) {
    const f = body.lampFieldAt(x, z, y);
    assert(f.depth >= 3 && f.openVolume >= 0 && f.openVolume <= 1 && f.nearLitDist >= 0 && f.nearLitDist <= 12);
    assert(Object.values(f).every(v => typeof v === 'string' || Number.isFinite(v)));
    assert.equal(f.area, Arch.BIOMES[f.finish].sound.area);
    return f;
  }
  const hall = field(base.x, base.z, base.y + 1.6);
  const gate = district.gates.find(g => g.height >= 1800 && g.height < 3500 && world.support(g.x / 4, g.y / 1000 + 1.6, g.z / 4, 0));
  assert(gate && hall.ceilH >= 6 && hall.openVolume > 0);
  const passage = field(gate.x / 4, gate.z / 4, gate.y / 1000 + 1.6);
  assert(hall.ceilH > passage.ceilH, 'same delay in stair hall and approach');
  const r = world.region(region.rx, region.rz);
  let dark, lit;
  for (const d of region.districts) {
    for (const l of Lights.district(world, r, d.index, 0)) {
      if (l.y < 2200 || l.y > 3400 || (l.kind === 'blackout' ? dark : lit || l.intensity < .7)) continue;
      const x = l.x / 1000, z = l.z / 1000;
      const s = world.support(x, 1.6, z, 0);
      if (!s || s.ceiling !== l.y / 1000 || s.floor > .3 || s.floor < -.3) continue;
      const f = field(x, z, 1.6);
      if (l.kind === 'blackout' && f.litWeight < .1 && f.deadWeight > 0) dark = f;
      else if (l.intensity && f.fixtureHash && f.litWeight >= .5) lit = f;
      if (dark && lit) return { dark, lit, hall, passage };
    }
  }
  assert.fail(`seed ${world.seed}: missing ${dark ? 'live' : 'blackout'} field`);
}

function run(seed) {
  const world = Gen.create(seed), route = stairs(world);
  const r = encounter(world, route);
  const { dark, lit, hall, passage } = acoustics(world, route);
  console.log(`seed ${seed}: spawn ${r.distance.toFixed(2)} m; ${r.steps} strides, ${r.treads} treads, ${route.down ? 'descended' : 'climbed'} ${r.rise} m; ` +
    `dark/lit ${dark.litWeight.toFixed(2)}/${lit.litWeight.toFixed(2)}; hall/passage ${hall.ceilH}/${passage.ceilH} m`);
}

if (require.main === module) {
  const { values } = parseArgs({ options: { seed: { type: 'string', default: '42' }, seeds: { type: 'string', default: '10' } } });
  const first = Number(values.seed), count = Number(values.seeds);
  assert(Number.isSafeInteger(first) && Number.isSafeInteger(count) && count > 0);
  section();
  const failures = [];
  for (let i = 0; i < count; i++) {
    try { run(first + i); }
    catch (e) { console.error(`seed ${first + i}: ${e.stack}`); failures.push(first + i); }
  }
  assert(!failures.length, `failed seeds: ${failures.join(', ')}`);
  console.log(`WORLD people ok: ${count} seeds`);
}
module.exports = { encounter, stairs };
