#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const Figure = require('../../shared/figure');
const Stride = require('../../shared/stride');
const Ragdoll = require('../../shared/ragdoll');
const DT = 1 / 30;
const recipe = Figure.SLEEPER;

function geometry(side = Infinity, back = -Infinity) {
  return {
    floor: 0,
    ground(x, y, z, out) { out[0] = this.floor; out[1] = 2.6; },
    push(x, y, z, r) { return [Math.min(x, side - r), Math.max(z, back + r)]; },
  };
}

function cycle(seed, world, { cycles = 2, instant = false, interrupt = false, x = 0, z = 0 } = {}) {
  const w = Stride.create(recipe, seed, 0.85);
  Stride.reset(w, x, z, 0);
  const r = Ragdoll.create(recipe, seed, w.pose.pos.slice());
  const track = [], actions = [], body = {};
  let bone = 0, jump = 0, slide = 0, jitter = 0, through = 0;
  let prev = null, held = null, prevV = null, dropped = false, ready = 0;
  function sample() {
    const P = r.P, C = r.cons;
    track.push(r.state, r.seat.phase, r.seat.contacts.map(c => c.held).join(','), ...P);
    assert.ok(P.every(Number.isFinite));
    assert.ok(Figure.place(recipe, r.x, r.y, r.z, 0, body, r.pose).prims.length > 0);
    if (r.seat.mode) {
      for (let i = 0; i < 80; i += 4) {
        const a = C[i] * 3, b = C[i + 1] * 3;
        bone = Math.max(bone, Math.abs(Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]) - C[i + 2]));
      }
      for (let i = 0; i < P.length; i += 3) {
        const [x, z] = world.push(P[i], P[i + 1], P[i + 2], 0);
        through = Math.max(through, Math.hypot(x - P[i], z - P[i + 2]));
        if (prev && !dropped) jump = Math.max(jump, Math.hypot(P[i] - prev[i], P[i + 1] - prev[i + 1], P[i + 2] - prev[i + 2]));
      }
      for (const c of r.seat.contacts) {
        const old = held?.get(c);
        if (prev && c.held && old && c.x === old.x && c.z === old.z) {
          const i = c.j * 3;
          slide = Math.max(slide, Math.hypot(P[i] - prev[i], P[i + 2] - prev[i + 2]));
        }
      }
      if (r.state === 'sit' && r.t > 0.7 && prev) {
        const v = P.slice().map((x, i) => (x - prev[i]) / DT);
        if (prevV) jitter = Math.max(jitter, ...v.map((x, i) => Math.abs(x - prevV[i])));
        prevV = v;
      } else prevV = null;
    }
    prev = P.slice(); held = new Map(r.seat.contacts.filter(c => c.held).map(c => [c, { x: c.x, z: c.z }]));
  }
  for (let n = 0; n < cycles; n++) {
    Ragdoll.sit(r, w, world.floor, world, instant && n === 0);
    const action = { seatHand: r.seat.hand, wall: r.seat.wall, sawWallHold: false, sawHand: false };
    for (let i = 0; r.state === 'sitDown' && i < 180; i++) {
      if (r.seat.wall && r.seat.contacts[2].held) action.sawWallHold = true;
      Ragdoll.step(r, DT, world); sample();
    }
    assert.equal(r.state, 'sit', `seed ${seed}: did not get down`);
    for (let i = 0; i < 60; i++) { Ragdoll.step(r, DT, world); sample(); }
    const P = r.P.slice(), Q = r.Q.slice();
    Ragdoll.standFromSit(r, world);
    assert.deepEqual(r.P, P, 'rise overwrote pose');
    assert.deepEqual(r.Q, Q, 'rise overwrote momentum');
    action.hand = r.seat.hand; action.foot = r.seat.primary; action.lead = r.seat.lead;
    action.x = r.ax; action.z = r.az;
    action.phases = new Set(); action.order = [];
    for (let i = 0; r.state !== 'up' && i < 30 * 25; i++) {
      if (r.seat.mode === 'rise') {
        action.phases.add(r.seat.phase);
        r.seat.contacts.forEach(c => { if (c.held && !action.order.includes(c.j)) action.order.push(c.j); });
        if (r.seat.contacts[2].held) action.sawHand = true;
        if (interrupt && r.seat.phase === 1 && !dropped) { world.floor = -0.8; dropped = true; }
      }
      Ragdoll.step(r, DT, world); sample();
      if (r.state === 'fall') action.fell = true;
    }
    action.state = r.state; action.floor = r.floor; actions.push(action);
    if (r.state !== 'up') break;
    if (r.supportFoot >= 0) {
      const i = r.seat.contacts[r.supportFoot].j * 3;
      assert.ok(Math.hypot(r.P[i] - r.seat.contacts[r.supportFoot].x, r.P[i + 2] - r.seat.contacts[r.supportFoot].z) < 0.025);
      ready++;
    }
    Stride.resume(w, r, { speed: 0, run: 0, goal: r.ayaw });
    prev = null;
  }
  return { actions, track, bone, jump, slide, jitter, through, dropped, ready };
}

const feet = new Set(), orders = new Set();
let count = 0, braced = false;
for (const [name, make] of [
  ['open', () => geometry()], ['wall', () => geometry(0.35)], ['corner', () => geometry(0.35, -0.30)],
]) {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const r = cycle(seed, make());
    const tag = `${name}, seed ${seed}`;
    assert.equal(r.ready, 2, `${tag}: did not transfer weight to standing feet twice`);
    assert.ok(r.jump < 0.10 && r.bone < 0.05 && r.slide < 0.02 && r.through < 0.005,
      `${tag}: jump ${r.jump}, bone error ${r.bone}, planted slide ${r.slide}, wall penetration ${r.through}`);
    assert.ok(r.jitter < 0.8, `${tag}: seated velocity changed ${r.jitter} m/s in one frame`);
    for (const a of r.actions) {
      assert.equal(a.state, 'up', tag); assert.ok(!a.fell, `${tag}: fell with intact supports`);
      assert.deepEqual([...a.phases], [0, 1, 2], tag);
      if (name === 'open') assert.ok(!a.wall && !a.sawWallHold, 'braced against empty air');
      braced ||= a.sawWallHold;
      feet.add(a.foot); orders.add(a.order.join(',')); count++;
    }
    if (seed === 1) assert.deepEqual(r.track, cycle(seed, make()).track, `${tag}: replay diverged`);
  }
}
assert.ok(braced && feet.size === 2 && orders.size > 1, 'contacts or order did not vary');
const interrupted = cycle(2, geometry(), { cycles: 1, interrupt: true });
assert.ok(interrupted.dropped && interrupted.actions[0].fell, 'kept standing after support disappeared');
assert.equal(interrupted.actions[0].floor, -0.8);
assert.equal(interrupted.actions[0].state, 'up', 'did not recover on the lower floor');
console.log(`SUPPORT ok: ${count} sit–rise cycles, 3 deterministic replays and a mid-rise floor drop`);
