#!/usr/bin/env node
'use strict';

// From the repository root: node tools/level0/sleeper-gait-check.js [--bench]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { performance } = require('node:perf_hooks');
const Figure = require('../../shared/figure');
const Stride = require('../../shared/stride');
const driver = fs.readFileSync(require.resolve('../../level0/app/16-people.js'), 'utf8');
const partition = [0.64, 0.84, -0.18, 1.14];
const wall = [-0.45, -0.25, 2.14, 2.79];
const shaft = [-10, 1, 2, 4];
const startZ = 0.55;
const dt = 1 / 120;
const eps = 1e-7;
const gap = (w, yaw = w.yaw) => (w.feet[0].x - w.feet[1].x) * Math.cos(yaw) - (w.feet[0].z - w.feet[1].z) * Math.sin(yaw);
const inside = (x, z, [a, b, c, d]) => x >= a && x < b && z >= c && z < d;
const distance = (x, z, [a, b, c, d]) => Math.hypot(x - Math.max(a, Math.min(b, x)), z - Math.max(c, Math.min(d, z)));
const fixed = n => Number(n.toFixed(3));

function terrain(kind, counters = { floor: 0, walls: 0, cells: 0, props: 0 }) {
  const walls = kind === 'wall' ? [partition, wall] : [partition];
  const supported = (x, z) => kind !== 'shaft' || !inside(x, z, shaft);
  const window = {}, S = { st: {}, bench: true, L: {
    supportAt(x, z) { counters.floor++; return { floorY: supported(x, z) ? 0 : -4, ceilY: 3, solid: false }; },
    isSolid() { counters.cells++; return false; },
    propPush(x, z) { counters.props++; return [x, z]; },
    segPush(x, z, r) {
      counters.walls++;
      for (const [a, b, c, d] of walls) {
        const dx = x - Math.max(a, Math.min(b, x)), dz = z - Math.max(c, Math.min(d, z)), n = Math.hypot(dx, dz);
        if (n >= r) continue;
        if (n > eps) { x += dx * (r / n - 1); z += dz * (r / n - 1); }
        else {
          const ds = [x - a, b - x, z - c, d - z];
          const side = ds.indexOf(Math.min(...ds));
          if (side === 0) x = a - r;
          if (side === 1) x = b + r;
          if (side === 2) z = c - r;
          if (side === 3) z = d + r;
        }
      }
      return [x, z];
    },
  } };
  vm.runInNewContext(driver, { window });
  window.WorldParts['16-people'](S)();
  return { inp: S.sleeperTerrain(() => 0, false), supported, walls, counters };
}

// Seed 20 is a walk whose turn catch reaches the shaft and the wall; with the drunk draws
// back in the loaded walker, where a given seed's catch lands moves with the seed.
function begin(inp, loaded, seed = 20) {
  Object.assign(inp, { speed: 0.85, run: 0, goal: 0, allowFall: false });
  const w = Stride.create(Figure.SLEEPER, seed, 0.85, { loadBearing: loaded });
  Stride.reset(w, 0, startZ, 0, inp);
  return w;
}

const headingAt = t => Math.PI / 2 * Math.min(1, Math.max(0, (t - 2) / 0.75));
const chest = Stride.NAMES.indexOf('chest') * 3;
const chestZ = w => w.z - w.pose.pos[chest] * Math.sin(w.yaw) + w.pose.pos[chest + 2] * Math.cos(w.yaw);

function turn(kind) {
  const { inp, supported, walls, counters } = terrain(kind);
  const w = begin(inp, true), g = w.ground;
  let plantMotion = 0, peakForce = 0, peakTorque = 0, peakReach = 0, minGap = Infinity, minSpeed = 1;
  let event, braking, chestStart;
  for (let i = 0; i < 414; i++) {
    const last = w.feet.map(f => ({ ...f })), oldStance = w.stance, oldVx = w.vx, oldVz = w.vz;
    const oldShortened = g.shortened;
    inp.goal = headingAt(i * dt);
    if (i === 240) chestStart = chestZ(w);
    Stride.step(w, dt, inp);
    const s = w.feet[w.stance];
    assert.ok(!g.lost && !w.fallNow && s.down, `${kind}: lost the loaded foot at ${w.t}`);
    assert.ok(supported(w.x, w.z), `${kind}: body crossed the shaft`);
    assert.ok(walls.every(box => distance(w.x, w.z, box) >= w.side - eps), `${kind}: body crossed a wall`);
    const sep = gap(w);
    minGap = Math.min(minGap, sep);
    assert.ok(sep >= 0.15 - 2e-6, `${kind}: feet crossed at ${w.t} (${sep})`);
    for (const side of [0, 1]) {
      const f = w.feet[side], before = last[side];
      if (f.down && before.down) {
        const slip = Math.max(Math.hypot(f.x - before.x, f.z - before.z), Math.abs(f.ground - before.ground), Math.abs(f.yaw - before.yaw));
        plantMotion = Math.max(plantMotion, slip);
        assert.equal(slip, 0, `${kind}: stance shoe slid or swivelled`);
      }
      // Sweep even the airborne shoe, independently of the controller's endpoints.
      for (const u of [0.25, 0.5, 0.75, 1]) {
        const x = before.x + (f.x - before.x) * u, z = before.z + (f.z - before.z) * u;
        assert.ok(supported(x, z), `${kind}: crossed a gap with ${f.down ? 'a planted' : 'the swing'} shoe`);
        assert.ok(walls.every(box => distance(x, z, box) >= 0.13 - eps), `${kind}: shoe crossed a wall (${x}, ${z})`);
      }
    }
    const f = w.feet[1 - w.stance];
    if (!f.down) assert.equal(g.weight, 0, `${kind}: loaded a shoe above the floor`);
    const force = Math.hypot(g.ax, g.az);
    peakForce = Math.max(peakForce, force);
    peakTorque = Math.max(peakTorque, Math.abs(g.yawA));
    const dx = w.x + Math.cos(w.yaw) * (w.stance ? -1 : 1) * w.hipHalf - s.x;
    const dz = w.z - Math.sin(w.yaw) * (w.stance ? -1 : 1) * w.hipHalf - s.z;
    peakReach = Math.max(peakReach, Math.hypot(dx, dz) / g.reach);
    assert.ok(force <= 7.2 + eps && Math.abs(g.yawA) <= 7.5 + eps, `${kind}: unbounded feedback`);
    if (g.shortened > oldShortened && !braking) braking = { time: w.t, vx: w.vx, vz: w.vz, x: w.x, z: w.z };
    if (braking && w.t < 2.6) minSpeed = Math.min(minSpeed, g.brake);
    if (w.footfall && !event && w.t >= 2.15) {
      const side = g.contactSide;
      const drift = chestZ(w) - chestStart;
      assert.notEqual(side, oldStance, `${kind}: same foot claimed a new contact`);
      assert.ok(!last[side].down && w.feet[side].down && w.feet[side].h === 0);
      assert.ok(g.weight === 0 && w.stance === oldStance, `${kind}: transferred load on impact`);
      const out = w.vz * Math.sin(inp.goal) - w.vx * Math.cos(inp.goal);
      event = { side, stance: oldStance, t: w.t, vx: w.vx, vz: w.vz, out, yaw: w.yaw, goal: inp.goal,
        reach: Math.hypot(w.feet[side].x - w.x, w.feet[side].z - w.z), width: gap(w, inp.goal),
        fx: w.feet[side].x, fz: w.feet[side].z, x: w.x, z: w.z, drift, catch: !!w.catchNow };
    }
    if (event && !event.firstLoad && g.weight > 0 && w.stance === event.stance) event.firstLoad = w.t;
    if (event && !event.transfer && w.stance !== event.stance) {
      assert.ok(Math.hypot(w.vx - oldVx, w.vz - oldVz) <= 7.2 * dt + eps, `${kind}: impulse at load transfer`);
      event.transfer = w.t;
      event.after = w.vz * Math.sin(event.goal) - w.vx * Math.cos(event.goal);
    }
  }
  assert.ok(event && event.transfer && event.firstLoad, `${kind}: no completed catch cycle`);
  assert.ok(event.firstLoad - event.t >= 0.018 - eps && event.transfer > event.firstLoad, `${kind}: early load transfer`);
  assert.ok(peakReach <= 1.08, `${kind}: loaded leg tore out of reach (${peakReach})`);
  return { event, plantMotion, peakForce, peakTorque, peakReach, minGap, minSpeed, braking, shortened: g.shortened, probes: counters, steps: w.steps };
}

const open = turn('open'), edge = turn('shaft'), constrained = turn('wall');
for (const [name, result] of Object.entries({ open, edge, constrained })) {
  console.log(name, JSON.stringify(result, (_, item) => typeof item === 'number' ? fixed(item) : item));
}
assert.ok(open.event.catch && open.event.side === 1 && open.event.stance === 0 && open.event.out > 0.19, 'no readable outside catch');
assert.ok(open.event.drift > 0.22 && open.event.goal - open.event.yaw > 0.5, 'chest turned with the command rather than carrying on');
assert.ok(open.event.out - open.event.after > 0.15, 'contact did not arrest the outward momentum');
assert.ok(open.event.width > 0.35, 'catch did not widen the base');
assert.ok(edge.braking && edge.minSpeed < 0.9 && edge.event.fz < open.event.fz - 0.035, 'shaft did not lead to a supported shorter catch');
assert.ok(constrained.braking && constrained.minSpeed < 0.9 && constrained.event.fz < open.event.fz - 0.035,
  'wall did not lead to a clear shorter catch');

// Pause from momentum, not just from a reset. Running is a faster contact gait, never flight.
for (const speed of [0.43, 0.85, 1.4, 2.4]) {
  const { inp } = terrain('open');
  const w = begin(inp, true, 11);
  Stride.reset(w, -2, -3, 0, inp);
  inp.speed = speed; inp.run = speed > 2 ? 1 : speed > 1 ? 0.3 : 0;
  for (let i = 0; i < 360; i++) {
    Stride.step(w, dt, inp);
    assert.ok(w.feet[w.stance].down && !w.fallNow);
  }
  // A drunk run may scuff and catch itself once on the way, so allow it a little short.
  assert.ok(w.z + 3 > speed * 1.1 && w.steps >= 4, `lost ${speed} m/s gait`);
  inp.speed = 0.06; inp.run = 0;
  for (let i = 0; i < 215; i++) Stride.step(w, dt, inp);
  assert.ok(w.standing && w.feet.every(f => f.down) && Math.hypot(w.vx, w.vz) < 0.025, `didn't settle after ${speed} m/s gait`);
}

// Repeated fading turns at different temperatures, including a fast run.
// Inspect the posed ankle as well as the stored contact to detect hidden IK stretching.
for (const seed of [3, 7, 25, 37, 53, 70]) {
  const inp = { speed: 0, run: 0, goal: 0 }, w = Stride.create(Figure.SLEEPER, seed, 0.62 + seed * 0.38 / 70, { loadBearing: true });
  Stride.reset(w, 0, 0, 0, inp);
  for (let i = 0; i < 420; i++) {
    inp.speed = i < 210 ? 0.8 + 0.2 * Math.sin(i * 0.02) : i < 360 ? 2.35 : 0.075;
    inp.run = i >= 210 && i < 360 ? 0.9 : 0;
    inp.goal = Math.sin(i * 0.012) * 0.9 + Math.sin(i * 0.027) * 0.4;
    Stride.step(w, 1 / 30, inp);
    // He may scuff and catch himself, but never goes down.
    assert.ok(gap(w) >= 0.15 - 2e-6 && w.feet[w.stance].down && !w.fallNow);
    for (const side of [0, 1]) {
      if (!w.feet[side].down) continue;
      const ankle = Stride.NAMES.indexOf(side ? 'anL' : 'anR'), ball = ankle + 1;
      const offset = Figure.SLEEPER.joints[Stride.NAMES[ankle]].map((y, dir) => y - Figure.SLEEPER.joints[Stride.NAMES[ball]][dir]);
      const { pos, rot } = w.pose;
      const err = offset.map((_, dir) => {
        const r = ball * 9 + dir * 3;
        return pos[ball * 3 + dir] + rot[r] * offset[0] + rot[r + 1] * offset[1] + rot[r + 2] * offset[2] - pos[ankle * 3 + dir];
      });
      assert.ok(Math.hypot(...err) < 0.004, `seed ${seed}: ankle detached from planted shoe at ${i}`);
    }
  }
}

if (process.argv.includes('--bench')) {
  // Include the same terrain adapter and pose work in both variants. Counters report
  // aggregate callback work, not the cost of the real renderer or generated maze.
  const measure = (loaded, kind, frames) => {
    const { inp, counters } = terrain(kind);
    const w = begin(inp, loaded);
    for (const key of Object.keys(counters)) counters[key] = 0;
    const start = performance.now();
    for (let i = 0; i < frames; i++) {
      const k = i % 110;
      if (!k) Stride.reset(w, 0, startZ, 0, inp);
      inp.goal = headingAt(k / 30);
      Stride.step(w, 1 / 30, inp);
    }
    return { ms: (performance.now() - start) / frames, counts: Object.fromEntries(Object.entries(counters).map(([k, v]) => [k, v / frames])) };
  };
  for (const kind of ['open', 'shaft', 'wall']) {
    for (const loaded of [false, true]) measure(loaded, kind, 2200);
    const samples = [[], []];
    for (let i = 0; i < 5; i++) for (const loaded of (i % 2 ? [true, false] : [false, true])) samples[+loaded].push(measure(loaded, kind, 4400));
    for (const [i, label] of ['legacy', 'loaded'].entries()) {
      const mid = samples[i].sort((a, b) => a.ms - b.ms)[2];
      console.log(`${kind} ${label}: ${(mid.ms * 1000).toFixed(1)} µs/update; ${JSON.stringify(mid.counts, (_, item) => typeof item === 'number' ? fixed(item) : item)} terrain calls/update`);
    }
  }
}
console.log('SLEEPER physics gait ok: supported turns, actual contact before load, swept shaft and wall routes, shuffle through run and pauses');
