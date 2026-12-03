#!/usr/bin/env node
/* Run from the repository root: node tools/level0/quantum-eviction.js */
'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { requireQuantum, requireArch } = require('../lib/engine.js');
const Q = requireQuantum();
const { STOREY_SPAN, STOREY_H } = requireArch().level0;

const SEED = 20261109;
const packed = (storey, cx) => cx + storey * STOREY_SPAN;
const idAt = (storey, cx, cz) => `${packed(storey, cx)},${cz}`;
const pose = (storey, cx, cz, lx = 8, lz = 8) => ({
  x: cx * Q.CS + lx, z: cz * Q.CS + lz, ey: storey * STOREY_H + 1.6, yaw: 0,
});
const core = pose(0, 0, 0);
const snapshot = (sys) => JSON.parse(JSON.stringify(sys.serialize()));

// Hash the actual planes, walls, props and finishes, not the selected mode or carve flag.
function geometry(sys, id) {
  const plan = sys.layout(id);
  assert.ok(plan, `${id} has no layout`);
  const hash = createHash('sha256');
  for (const key of ['solid', 'fl', 'flGx', 'flGz', 'ceil', 'ceilGx', 'ceilGz', 'open', 'lamp', 'tint', 'vari', 'conn']) {
    const a = plan[key];
    hash.update(Buffer.from(a.buffer, a.byteOffset, a.byteLength));
  }
  return hash.update(JSON.stringify([plan.segs, plan.props])).digest('hex');
}

function bounded(sys) {
  assert.ok(sys.regions.size <= sys.regionCap, `${sys.regions.size} live regions exceeds cap ${sys.regionCap}`);
}

function observe(sys, eye, t, id) {
  assert.ok(sys.view(eye, t).observed.includes(id), `view at ${t} missed ${id}`);
  assert.ok(sys.stats(id)?.measured, `view did not leave a live, measured region ${id}`);
  bounded(sys);
  return geometry(sys, id);
}

{
  const options = { seed: SEED, regionCap: 3, observeReach: 0, entangleEvery: 2 ** 32 };
  const sys = Q.create(options);
  assert.equal(sys.prepare(0, 0, 0), null, 'the CV core is excluded');
  assert.equal(sys.prepare(-2, 0, 0), null, 'the guard band is excluded');
  assert.equal(sys.planAt(core.x, core.z), null);
  assert.equal(sys.regions.size, 0, 'the exclusions allocate no live regions');

  const cx = 9, cz = 8;
  const floorId = (s) => idAt(s, cx, cz);
  // This point intersects a partition in the seed's uncarved first layout on floor -901.
  const eye = (s) => pose(s, cx, cz, 9.75, 5);
  const home = -901, other = -902, warm = -903, homeId = floorId(home), otherId = floorId(other);
  const left = observe(sys, eye(home), 0, homeId);
  const count = sys.stats(homeId).measureCount;
  const first = sys.layout(homeId);
  const uncarved = Q.create(options);
  uncarved.prepare(packed(home, cx), cz, 0);
  assert.equal(uncarved.measure(homeId, 0, null), first.k, 'control must pick the same eigenlayout');
  assert.ok(first.bodyCarve && !uncarved.layout(homeId).bodyCarve, 'fixture must exercise a real body carve');
  assert.notEqual(geometry(uncarved, homeId), left, 'a missing carve must alter the geometry digest');

  const otherHash = observe(sys, eye(other), 1000, otherId);
  assert.notEqual(otherHash, left, 'same horizontal position on a different storey has different geometry');
  assert.ok(sys.prearm(packed(warm, cx), cz, 1500), 'prediction produces a measured layout');
  bounded(sys);
  for (let s = -904; s >= -908; s--) observe(sys, eye(s), (-s - 902) * 1000, floorId(s));
  for (const id of [homeId, otherId, floorId(warm)]) {
    assert.ok(!sys.regions.has(id), `${id} was not evicted`);
  }

  const saved = snapshot(sys);
  for (const [label, world, keep] of [
    ['live world', sys, false], ['JSON roundtrip', Q.restore(saved), false], ['Plain rooms', Q.restore(saved), true],
  ]) {
    world.keep = keep;
    assert.ok(!world.regions.has(homeId) && !world.regions.has(otherId), `${label}: floors must start evicted`);
    assert.equal(observe(world, eye(other), 12000, otherId), otherHash, `${label}: other floor replay`);
    if (label === 'JSON roundtrip') {
      // The renderer can request geometry before the body enters; this must not draw a new layout.
      assert.ok(world.prearm(packed(home, cx), cz, 12500));
      assert.equal(geometry(world, homeId), left, 'prewarm after restore must reconstruct the carve');
    }
    assert.equal(observe(world, eye(home), 13000, homeId), left, `${label}: first return must restore the carved layout`);
    assert.equal(world.stats(homeId).measureCount, count, `${label}: replay must not remeasure the room`);
    world.view(core, 14000);
    assert.ok(world.regions.has(homeId), 'the next return must not be another eviction replay');
    const later = observe(world, eye(home), 19000, homeId);
    if (keep) {
      assert.equal(later, left, 'Plain rooms must stay the same on subsequent observations');
      assert.equal(world.stats(homeId).measureCount, count);
    } else {
      assert.equal(world.stats(homeId).measureCount, count + 1, 'normal play must resume measuring after the replay');
      assert.notEqual(later, left, 'normal play can change a thawed room on later observations');
    }
  }
}

{
  const sys = Q.create({ seed: SEED, observeReach: 0, regionCap: 4 });
  const s = -901, a = idAt(s, 10, 8), b = idAt(s, 11, 9);
  const aEye = pose(s, 10, 8), bEye = pose(s, 11, 9);
  assert.ok(sys.prearm(packed(s, 11), 9, 0));
  const aHash = observe(sys, aEye, 10, a), bHash = geometry(sys, b);
  const bMarginal = sys.stats(b).p;
  function intact(world) {
    assert.equal(world.entangled(a), b);
    assert.equal(world.entangled(b), a);
    assert.equal(world.pairs.size, 1);
  }
  intact(sys);
  assert.ok(sys.stats(a).frozen && !sys.stats(b).frozen, 'only A protects the pair');

  // These predictions fill the cache without moving the viewpoint off the protected half.
  for (const [i, floor] of [-903, -904, -905, -906, -908].entries()) {
    assert.ok(sys.prearm(packed(floor, 9), 8, 20 + i));
    bounded(sys);
    intact(sys);
  }
  sys.view(core, 100);
  for (const [i, floor] of [-914, -915].entries()) {
    assert.ok(sys.prearm(packed(floor, 9), 8, 110 + i));
    bounded(sys);
  }
  for (const world of [sys, Q.restore(snapshot(sys))]) {
    assert.ok(!world.regions.has(a) && !world.regions.has(b), 'eviction must leave neither half live');
    assert.equal(world.pairs.size, 0, 'eviction must remove the live pair entry');
    assert.equal(observe(world, bEye, 10000, b), bHash, 'first return restores B');
    intact(world);
    assert.deepEqual(world.stats(b).p, bMarginal, 'pair state is not reset to its prior');
    assert.equal(observe(world, aEye, 10100, a), aHash, 'first return restores A');
  }
}

// Ascend through zero, then revisit every address in reverse. Hash geometry, not just the mode.
{
  const sys = Q.create({ seed: SEED, observeReach: 0 });
  const hashes = [];
  let t = 0;
  const visit = (s) => observe(sys, pose(s, 9, 8), ++t, idAt(s, 9, 8));
  sys.keep = true;
  for (let s = -999; s <= 999; s++) hashes.push(visit(s));
  assert.ok(!sys.regions.has(idAt(-999, 9, 8)), 'ascent must evict the starting floor');
  assert.notEqual(hashes[98], hashes[1900], 'floors -901 and +901 must not alias');
  for (let s = 999; s >= -999; s--) assert.equal(visit(s), hashes[s + 999], `return to floor ${s}`);
  console.log('PASS: ascended -999 to +999 and matched all 1999 storeys on descent');
}

console.log('PASS: measured and prearmed region bounds, paired eviction, carved floor replay, JSON roundtrip, and core exclusion');
