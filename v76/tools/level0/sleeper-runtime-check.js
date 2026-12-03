#!/usr/bin/env node
'use strict';

// From the repository root: node tools/level0/sleeper-runtime-check.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Figure = require('../../shared/figure');
const Stride = require('../../shared/stride');
const driver = fs.readFileSync(require.resolve('../../level0/app/16-people.js'), 'utf8');

function game({ floor = () => 0, random = () => 0.04 } = {}) {
  const DT = 1 / 30;
  let walker, drawn = null, renders = 0, pushTo, pushes = 0;
  const window = {
    Figure,
    Stride: { ...Stride, create(...args) { return walker = Stride.create(...args); } },
    get Ragdoll() { assert.fail('the live Sleeper used the standalone ragdoll'); },
  };
  const S = {
    bench: true, DEG: Math.PI / 180, wrap: a => ((a + 180) % 360 + 360) % 360 - 180,
    st: { roam: { x: 0, z: -8, ey: 1.6, eyeH: 1.6 }, view: { w: 800, f: 500 } },
    cam: { eye: [0, 1.6, -8], yaw: 0 },
    syncSketch() {}, requestFrame() {}, syncSettings() {},
    L: {
      supportAt(x, z) { return { floorY: floor(x, z), ceilY: 3, solid: false }; },
      isSolid: () => false, segPush: (x, z) => [x, z], visible3: () => false,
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
        for (const foot of walker.feet) {
          if (foot.down) assert.notEqual(floor(foot.x, foot.z), -4, 'planted a foot over the pit');
        }
        drawn = figure;
        renders++;
      },
    },
  };
  vm.runInNewContext(driver, { window, Math: Object.assign(Object.create(Math), { random }), setInterval: () => 1, clearInterval() {} });
  window.WorldParts['16-people'](S)();
  return {
    S, step: (n = 1) => S.peopleTool({ tick: n, dt: DT }),
    place: (at, o = {}) => S.peopleTool({ at, manual: true, mood: 'amble', ...o }),
    shove(x, z) { pushTo = [x, z]; },
    get pushes() { return pushes; }, get renders() { return renders; },
    get standing() { return walker.standing; },
  };
}

// The ambient timer can still spawn an upright Sleeper (random = 0.04 used to spawn him seated).
{
  const { S } = game();
  S.peopleTool({ on: true });
  for (let t = 1; t < 50000 && !S.sleeperAt(); t += 250) S.stepPeople(t);
  assert.ok(S.sleeperAt(), 'ambient encounter did not spawn');
}

// Live driver, real Stride/Figure: he walks on a low rise and can stand without a sit/down path.
{
  const ramp = z => Math.max(0, Math.min(0.4, z * 0.18));
  const g = game({ floor: (x, z) => ramp(z) });
  const start = g.place([0, 0, 0]);
  const moved = g.step(110);
  // He veers as he walks, so count the ground covered, not just progress along z.
  assert.ok(Math.hypot(moved.x - start.x, moved.z - start.z) > 1.2 && moved.steps >= 4, 'lost ordinary supported locomotion');
  assert.equal(moved.feet, ramp(moved.z), 'root did not follow the ramp');
  const pause = g.place([0, 0, 0], { mood: 'pause' });
  assert.equal(pause.mood, 'pause');
  const standing = g.step(100);
  assert.ok(g.standing && Math.hypot(standing.x, standing.z) < 0.08, 'did not stand on both feet');
}

// The old bench options cannot summon a seated Sleeper, lower one or force a trip/get-up.
{
  const g = game();
  const a = g.place([0, 0, 0], { sit: true, trip: 1, mood: 'sit' });
  const b = g.S.peopleTool({ sit: 'down', stand: true, trip: 1, mood: 'sit' });
  assert.equal(b.mood, a.mood);
  assert.notEqual(b.mood, 'sit');
  assert.ok(!('down' in b) && g.standing, 'exposed or used a removed action');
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
console.log('SLEEPER runtime ok: ambient spawn, supported walk and stand, old controls ignored, trench and swept corrections blocked, floor-loss exit');
