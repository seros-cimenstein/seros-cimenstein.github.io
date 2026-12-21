#!/usr/bin/env node
'use strict';

// From the repository root: node tools/level0/sleeper-runtime-check.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Figure = require('../../shared/figure');
const Ragdoll = require('../../shared/ragdoll');
const driver = fs.readFileSync(require.resolve('../../level0/app/16-people.js'), 'utf8');

function game({ floor = () => 0, random = () => 0.04 } = {}) {
  const DT = 1 / 30;
  let walker, drawn = null, renders = 0, pushTo, pushes = 0;
  const window = {
    Figure,
    Ragdoll: { ...Ragdoll, create(...args) { return walker = Ragdoll.create(...args); } },
  };
  const S = {
    bench: true, DEG: Math.PI / 180, wrap: a => ((a + 180) % 360 + 360) % 360 - 180,
    st: { roam: { x: 0, z: -8, ey: 1.6, eyeH: 1.6 }, view: { w: 800, f: 500 } },
    cam: { eye: [0, 1.6, -8], yaw: 0 },
    syncSketch() {}, requestFrame() {}, syncSettings() {},
    L: {
      supportAt(x, z) { return { floorY: floor(x, z), ceilY: 3, solid: false }; },
      // The live renderer round-trips through its local chunk window.
      isSolid: () => false, segPush: (x, z) => [x + 64 - 64, z + 64 - 64], visible3: () => false,
      propPush(x, z) {
        if (!pushTo) return [x, z];
        pushes++;
        return pushTo;
      },
      lampFieldAt: () => ({ depth: 3 }), figureSeen: () => drawn ? 30 : 0,
      figureClear(slot) { assert.equal(slot, 1); drawn = null; },
      figureSet(slot, figure) {
        assert.equal(slot, 1);
        assert.ok(figure.prims.length > 0);
        assert.notEqual(floor(walker.x, walker.z), -4, 'drew the Sleeper over the pit');
        assert.equal(walker.state, 'walk');
        for (const [side, foot] of walker.walkFeet.entries()) {
          if (walker.wk.down[side]) assert.notEqual(floor(foot.x, foot.z), -4, 'planted a foot over the pit');
        }
        drawn = figure;
        renders++;
      },
    },
  };
  S.bodyWorld = require('../../level0/feel/body-world.js').raycaster(S.L);
  vm.runInNewContext(driver, { window, Math: Object.assign(Object.create(Math), { random }), setInterval: () => 1, clearInterval() {} });
  window.WorldParts['16-people'](S)();
  return {
    S, step: (n = 1) => S.peopleTool({ tick: n, dt: DT }),
    place: (at, o = {}) => S.peopleTool({ at, manual: true, mood: 'amble', ...o }),
    shove(x, z) { pushTo = [x, z]; },
    get pushes() { return pushes; }, get renders() { return renders; },
  };
}

// The ambient timer spawns an upright Sleeper and keeps him moving.
{
  const { S } = game();
  S.peopleTool({ on: true });
  let t = 1;
  for (; t < 50000 && !S.sleeperAt(); t += 250) S.stepPeople(t);
  assert.ok(S.sleeperAt(), 'ambient encounter did not spawn');
  const start = S.peopleTool();
  // Spawn resets the clock: one baseline tick, then five seconds at the idle timer rate.
  for (let i = 0; i <= 20; i++, t += 250) S.stepPeople(t);
  const end = S.peopleTool();
  assert.equal(end.age - start.age, 5);
  assert.ok(end.steps > start.steps && Math.hypot(end.x - start.x, end.z - start.z) > 0.1, 'stalled at 250 ms updates');
}

// A heel-first landing can leave the ankle clear but put the toe through the wall.
{
  const { S } = game();
  S.L.segPush = (x, z, radius) => {
    const wall = 1.5 - radius;
    return [Math.max(-wall, Math.min(wall, x)), Math.max(-wall, Math.min(wall, z))];
  };
  const world = S.sleeperTerrain(() => 0, false);
  const w = Ragdoll.create(Figure.SLEEPER, 2), out = {};
  Ragdoll.walk(w, 0, 0, 0, 0);
  for (const goal of [0, 0.8, Math.PI / 2, 2.4, Math.PI, -1.9]) {
    for (let i = 0; i < 150; i++) {
      Ragdoll.step(w, 1 / 30, world, { speed: 1.1, goal });
      const { prims, n } = Figure.place(Figure.SLEEPER, w.x, w.y, w.z, 0, out, w.pose);
      for (let j = 0; j < n * Figure.STRIDE; j += Figure.STRIDE) {
        for (let end = 0; end < 2; end++) {
          const p = j + end * 3;
          const reach = Math.max(Math.abs(prims[p]), Math.abs(prims[p + 2])) + prims[j + 6 + end];
          if (!(reach <= 1.5)) assert.fail(`capsule crossed room wall by ${reach - 1.5} m`);
        }
      }
    }
  }
}

// Live driver, real Ragdoll/Figure: he walks on a low rise and takes a pause mood.
{
  const ramp = z => Math.max(0, Math.min(0.4, z * 0.18));
  const g = game({ floor: (x, z) => ramp(z) });
  const start = g.place([0, 0, 0]);
  const moved = g.step(200);
  // He veers as he walks, so count the ground covered, not just progress along z. An amble
  // is 0.30–0.50 m/s and eases up from a slower start, so 6.7 s covers about a metre.
  assert.ok(Math.hypot(moved.x - start.x, moved.z - start.z) > 0.8 && moved.steps >= 4, 'lost ordinary supported locomotion');
  assert.equal(moved.feet, ramp(moved.z), 'root did not follow the ramp');
  assert.equal(g.place([0, 0, 0], { mood: 'pause' }).mood, 'pause');
}

// Unknown moods fall back to a valid choice at spawn and leave a live walker alone.
{
  const g = game();
  const a = g.place([0, 0, 0], { mood: 'unknown' });
  const b = g.S.peopleTool({ mood: 'unknown' });
  assert.equal(b.mood, a.mood);
  assert.notEqual(b.mood, 'unknown');
}

// Walk toward a trench, remain on the near bank, and never plant in the void.
{
  const g = game({ floor: (x, z) => z >= 0.55 && z < 1.55 ? -4 : 0 });
  assert.ok('x' in g.place([0, -0.6, 0]));
  let maxZ = -0.6;
  for (let i = 0; i < 210; i++) {
    const p = g.step();
    assert.ok(p.z < 0.55 && p.feet === 0, 'left the near bank or disappeared at its edge');
    maxZ = Math.max(maxZ, p.z);
  }
  assert.ok(maxZ > -0.25, 'did not move toward the edge');
  assert.ok(!('x' in g.place([0, 1, 0])), 'accepted a spawn on the bottom of the trench');
}

// A backward impulse at rest: catch on the near bank, or tuck up
// against the wall. Check the actual heel and wall-facing body surface.
for (const trench of [true, false]) {
  const edge = trench ? -0.38 : -0.46;
  const g = game({ floor: (x, z) => trench && z < edge && z > edge - 0.17 ? -4 : 0 });
  if (!trench) g.S.L.segPush = (x, z, radius) => [x, Math.max(z, edge + radius)];
  const world = g.S.sleeperTerrain(() => 0, false), r = Ragdoll.create(Figure.SLEEPER, 86), body = {};
  Ragdoll.walk(r, 0, 0, 0, 0);
  let reached = false;
  for (let i = 0; i < 120; i++) {
    if (i === 30) for (let j = 0; j < r.im.length; j++) if (r.im[j]) r.Q[j * 3 + 2] += 1 / 120;
    Ragdoll.step(r, 1 / 30, world, { speed: 0, goal: 0 });
    assert.ok(r.P[1] > 0.6 && r.P[13] > 1 && r.wk.down[r.wk.st], 'lost support during backstep');
    if (r.wk.footfall && r.P[47 + 12 * r.wk.st] < -0.1) reached = true;
    const { n, prims } = Figure.place(Figure.SLEEPER, r.x, r.y, r.z, 0, body, r.pose);
    for (let j = 0; j < n; j++) {
      const joint = Figure.SLEEPER.shapes[j][0];
      if (trench && (!/^an[RL]$/.test(joint) || !r.wk.down[joint === 'anR' ? 0 : 1])) continue;
      const o = j * Figure.STRIDE;
      assert.ok(Math.min(prims[o + 2] - prims[o + 6], prims[o + 5] - prims[o + 7]) >= edge,
        trench ? 'heel overhung the trench' : 'body clipped the wall behind');
    }
  }
  assert.ok(reached, 'never tried to step back');
}

// A collider correction can be much larger than a normal stride. Its landing is supported,
// but the swept route cuts through the trench. The same correction on flat carpet must work.
{
  for (const trench of [false, true]) {
    const g = game({ floor: (x, z) => trench && z >= 0.2 && z < 1.2 ? -4 : 0 });
    g.place([0, 0, 0]);
    g.shove(0, 1.4);
    const p = g.step();
    assert.ok(g.pushes > 0 && p.feet === 0);
    assert.ok(trench ? p.z < 0.2 : p.z > 1.2, 'accepted an unsupported route or rejected a supported correction');
  }
}

// A diagonal correction that only clips the corner of an open cell still crosses unsupported floor.
{
  const g = game({ floor: (x, z) => Math.floor(x) === 0 && Math.floor(z) === 1 ? -4 : 0 });
  g.place([0.8, 0.805, 0], { mood: 'pause' });
  g.shove(1.2, 1.205);
  const p = g.step();
  assert.ok(g.pushes > 0 && p.z < 1, 'skipped the cutout between regular floor probes');
}

// If the floor reforms beneath him, remove him before drawing; no hovering over the lower floor.
{
  let drop = false;
  const g = game({ floor: () => drop ? -4 : 0 });
  g.place([0, 0, 0], { mood: 'pause' });
  const n = g.renders;
  drop = true;
  assert.equal(g.step().left, 'drop');
  assert.equal(g.renders, n);
  assert.equal(g.S.sleeperAt(), null);
}
// The same encounter driver in the generated building, with a real tile
// cache, upright rig and occlusion checks rather than the flat L mock.
{
  const { encounter, stairs } = require('./world-people.js');
  const world = require('../../level0/world/20-generate.js').create(42);
  const { treads, rise } = encounter(world, stairs(world));
  console.log(`SLEEPER spans ok: ambient spawn, restored slot, ${treads} treads, climbed ${rise} m`);
}
console.log('SLEEPER runtime ok: 250 ms encounter, room turns, supported walk, mood fallback, trench and swept corrections blocked, floor-loss exit');
