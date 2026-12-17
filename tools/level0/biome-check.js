#!/usr/bin/env node
// node tools/level0/biome-check.js — use the real first collapse and the roam body.
'use strict';
const assert = require('node:assert/strict');
const { ROOT, requireArch, requireQuantum, loadRenderer } = require('../lib/engine.js');
const Body = require('../../level0/feel/body.js');
const { checkReachability, index } = require('./reachability.js');
const Arch = requireArch(), Q = requireQuantum(), { CS } = Q;
const { STAND_EYE } = Body;
// Fixed witnesses exercise the historical generator even after the default
// changes. A new save upgrades the container, not its building rules.
const current = Q.create({ seed: 20261109 }).serialize();
assert.equal(current.v, 5);
assert.equal(current.generatorRevision, 5);
for (const revision of [null, undefined, 2, '3', 6]) {
  assert.throws(() => Q.restore({ ...current, generatorRevision: revision }), /unsupported snapshot/);
}
for (const v of [1, 2, 6]) assert.throws(() => Q.restore({ ...current, v }), /unsupported snapshot/);
for (const [v, biomes, expected] of [[3, true, 3], [4, false, 3], [4, true, 4]]) {
  const old = { ...current, v, opts: { ...current.opts, biomes } };
  delete old.generatorRevision;
  const upgraded = Q.restore(old).serialize();
  assert.equal(upgraded.v, 5);
  assert.equal(upgraded.generatorRevision, expected);
  assert.equal(Q.restore(upgraded).generatorRevision, expected);
}
const counts = { 'cleared-office': 0, 'offset-bays': 0 };
const widths = [], rows = new Set();
let modes = 0, adjacent = 0, unchanged = 0;

function walk(world, points, id) {
  const p = world.place({}, ...points[0], 0);
  for (const [x, z] of points.slice(1)) {
    const distance = () => Math.hypot(x - p.x, z - p.z);
    const limit = 60 * (distance() / Body.WALK + 1);
    for (let i = 0; i < limit && distance() > 0.1; i++) {
      p.yaw = Math.atan2(x - p.x, z - p.z) * 180 / Math.PI;
      world.step(p, { f: 1, s: 0 }, 1 / 60);
      assert(!p.air && !p.climb && Math.abs(p.ey - STAND_EYE) < 1e-5, id);
    }
    assert(distance() <= 0.1, `could not walk to ${x},${z} in ${id}`);
  }
}

function inspect(L, world, plan, cx, cz) {
  const { family, path } = plan.biome;
  const points = path.map(([x, z]) => [cx * CS + x, cz * CS + z]);
  const [a, b, c] = points;
  L.invalidate(cx, cz);
  L.focus(...a, STAND_EYE);
  L.refresh();
  assert.equal(L.chunkInfo(cx, cz).quantum.hash, plan.hash);
  walk(world, points, plan.region);
  walk(world, points.slice().reverse(), plan.region);

  // A coordinate in a diagnostic path proves nothing: look through the
  // emitted faces at standing height. Offset axis rays off the cell lines.
  const across = ([x, z], dx, dz) => {
    const ray = sign => L.probeRay(x + 0.013, STAND_EYE, z + 0.017, dx * sign, 0, dz * sign).t;
    return ray(1) + ray(-1);
  };
  const dx = Math.sign(b[0] - a[0]), dz = Math.sign(b[1] - a[1]);
  if (family === 'cleared-office') {
    const sees = ([x, z]) => L.visible3(x, STAND_EYE, z, c[0], STAND_EYE, c[1]);
    assert(!sees(a) && sees(b), `missing blind turn at ${plan.region}`);
    const lane = across(a, dz, dx), bay = across(c, dx, dz);
    assert(lane > 1.5 && lane < 4 && bay > 6 && bay > lane * 1.5, `${plan.region}: lane ${lane}, bay ${bay}`);
    widths.push(lane);
  } else {
    // The paired walls leave a real off-axis opening, not a straight tunnel.
    const gates = points.slice(1, -1);
    rows.add(gates.length);
    assert(gates.some(([x, z]) => x * dz + z * dx !== a[0] * dz + a[1] * dx));
    for (const gate of [gates[0], gates.at(-1)]) {
      const gap = across(gate, dz, dx);
      assert(gap >= 2 && gap <= 5.5, `missing frame in ${plan.region}: ${gap}`);
    }
  }
  counts[family]++;
}

for (const seed of [20261109, 42, 1]) {
  const win = { Arch };
  loadRenderer(ROOT, ['window', 'performance'], [win, performance]);
  const L = win.Level0, world = Body.world(L, Arch.level0);
  L.setSeed(seed, true);
  const sys = Q.create({ seed, generatorRevision: 4, edgeOf: (x, z, side) => L.edgeFor(x, z, side) });
  L.setPlanSource((x, z) => sys.layout(`${x},${z}`));
  const old = JSON.parse(JSON.stringify(sys.serialize()));
  old.v = 3;
  delete old.opts.biomes;
  const legacy = Q.restore(old, { edgeOf: sys.edgeOf });
  const guarded = Q.create({ seed, generatorRevision: 4, edgeOf: sys.edgeOf });
  const ordinary = Q.restore(old, { edgeOf: sys.edgeOf });
  const built = new Map();
  for (let z = -6; z <= 6; z++) for (let x = -6; x <= 6; x++) {
    const r = sys.prepare(x, z, 0);
    if (!r) continue;
    const prior = legacy.prepare(x, z, 0);
    assert.equal(sys.measure(r, 0), legacy.measure(prior, 0));
    const plan = sys.layout(r), baseline = legacy.layout(prior);
    if (!plan.biome) {
      assert.equal(plan.hash, baseline.hash, `changed ordinary ${r.id}`);
      unchanged++;
      continue;
    }
    assert.equal(baseline.biome, null);
    assert.notEqual(plan.hash, baseline.hash);
    assert.equal(r.macro.role, 'wing');
    assert.equal(r.skeleton, 'open-floor');
    assert.deepEqual(plan.seam, baseline.seam);
    assert.deepEqual(sys.prepare(x + Arch.level0.STOREY_SPAN, z, 0).biome, r.biome);
    for (const key of [`${x - 1},${z}`, `${x},${z - 1}`]) if (built.get(key) === r.biome.family) adjacent++;
    built.set(r.id, r.biome.family);
    inspect(L, world, plan, x, z);

    // Occupy the last wall with a player. Earlier parts must roll back as a
    // group; this is now an ordinary floor, not a candidate for a survey walk.
    const wall = plan.planSegs.findLast(s => !s.seam && s.len > 0.5);
    const blocked = guarded.prepare(x, z, 0);
    blocked.lastK = r.lastK;
    blocked.bodyCell = { x: x * CS + (wall.ax + wall.bx) / 2, z: z * CS + (wall.az + wall.bz) / 2 };
    const fallback = guarded.layout(blocked);
    assert(fallback.bodyCarve && !fallback.biome, r.id);
    const control = ordinary.prepare(x, z, 0);
    control.lastK = blocked.lastK;
    control.bodyCell = blocked.bodyCell;
    assert.deepEqual(fallback.segs, ordinary.layout(control).segs, `partial assembly in ${r.id}`);

    const first = r.lastK;
    for (let k = 0; k < r.K; k++) {
      r.lastK = k;
      const p = sys.layout(r), reach = checkReachability(p);
      assert.equal(p.biome.family, r.biome.family);
      assert(!p.connector && !p.wallRepairs && !p.pockets && !reach.traps && !reach.noStart && !reach.returnBad);
      for (const [u, v] of p.biome.path) assert(reach.seen[index(u, v)], `${r.id} unreachable ${u},${v}`);
      modes++;
    }
    r.lastK = first;
  }
  for (const s of [sys, legacy]) {
    const replay = Q.restore(JSON.parse(JSON.stringify(s.serialize())));
    for (const id of built.keys()) assert.equal(replay.layout(id).hash, s.layout(id).hash);
  }
}
assert(adjacent && unchanged && Math.max(...widths) - Math.min(...widths) > 0.5 && rows.size > 1);
console.log(`BIOMES ok: ${JSON.stringify(counts)} walked both ways, ${adjacent} matching edges, ${modes} mode floods, ${unchanged} unchanged regions`);

const { returnSupport } = require('./map-sheet.js');
let returns = 0;
function checkHall(L, sys, world, wing, x, z, k, label) {
  const [cx,cz] = wing.connector;
  for (const px of [cx,cx+Arch.level0.STOREY_SPAN]) {
    const r = sys.prepare(px,cz,0);
    r.lastK = k;
    L.invalidate(px,cz);
  }
  L.invalidate(x,z);
  const route = [...wing.path,...wing.upperRoute].map(([u,v,y=0]) => [x*CS+u,z*CS+v,y]);
  L.focus(route[0][0],route[0][1],STAND_EYE);
  L.refresh();
  const p = world.place({},...route[0]);
  function traverse(points) {
    for (const [u,v,y] of points) {
      let n = 0;
      while (Math.hypot(u-p.x,v-p.z) > .07) {
        assert(++n < 700, `stuck ${label} at ${p.x},${p.z} toward ${u},${v}`);
        L.focus(p.x,p.z,p.ey);
        p.yaw = Math.atan2(u-p.x,v-p.z)*180/Math.PI;
        world.step(p,{ f: Math.min(1,3*Math.hypot(u-p.x,v-p.z)), s:0 },1/60);
        returnSupport(L,p);
      }
      assert(Math.abs(p.ey-p.eyeH-y)<.1,`landing ${label}`);
    }
  }
  traverse(route);
  L.focus(p.x,p.z,p.ey);
  const [tx,tz] = route.at(-2);
  const vec = [tx-p.x,.12-p.ey,tz-p.z], d = Math.hypot(...vec);
  const hit = L.probeRay(p.x,p.ey,p.z,...vec.map(v=>v/d));
  assert(hit.t >= d-.02, `blocked return view ${label}: ${hit.t} < ${d}`);
  traverse(route.slice().reverse());
  returns++;
}

const seeds = [20261109, 603821, 42, 381947, 917263, 71599, 371113, 311709, 846724, 912583];
const accepted = new Map();
let rejected = 0, blocked = 0;
for (const seed of seeds) {
  const win = { Arch };
  loadRenderer(ROOT, ['window', 'performance'], [win, performance]);
  const L = win.Level0, world = Body.world(L, Arch.level0);
  L.setSeed(seed, true);
  const edgeOf = (x,z,side) => L.edgeFor(x,z,side);
  const sys = Q.create({ seed, edgeOf }), control = Q.create({ seed, edgeOf, biomes: false });
  const guarded = Q.create({ seed, edgeOf }), guardedControl = Q.create({ seed, edgeOf, biomes: false });
  L.setPlanSource((x,z) => sys.layout(`${x},${z}`));
  for (let x = -8; x <= 8; x++) for (let z = -8; z <= 8; z++) {
    const r = sys.prepare(x,z,0);
    if (!r?.biome) continue;
    const ordinary = control.prepare(x,z,0);
    sys.measure(r,0);
    const first = r.lastK;
    for (let k = 0; k < r.K; k++) {
      r.lastK = ordinary.lastK = k;
      const p = sys.layout(r), w = p.biome;
      const label = `${seed}:${r.id}:${k}`;
      if (!w) {
        assert.equal(p.hash, control.layout(ordinary).hash, `partial fallback ${label}`);
        rejected++;
        continue;
      }
      accepted.set(w.family, (accepted.get(w.family) || 0) + 1);
      assert(w.patches.length && w.patches.length <= 4 && Object.isFrozen(w.patches), label);
      for (const [i, rect] of w.patches.entries()) {
        const [a,b,c,d] = rect;
        assert(Object.isFrozen(rect) && a >= 0 && b >= 0 && c <= CS && d <= CS && c > a && d > b, label);
        for (const [e,f,g,h] of w.patches.slice(i+1)) {
          assert(c <= e || d <= f || a >= g || b >= h, `overlap ${label}`);
        }
      }
      for (const t of w.thresholds) {
        const q = w.patches[t.patch], axis = ['W','E'].includes(t.side) ? 1 : 0;
        assert(q && t.hi > t.lo && t.lo >= q[axis] && t.hi <= q[axis+2], label);
      }
      const reach = checkReachability(p);
      assert(!reach.noStart && !reach.traps && !reach.returnBad && !p.wallRepairs && !p.pockets, label);
      for (const pt of w.path) assert(reach.seen[index(...pt)], label);
      if (w.upperRoute) checkHall(L,sys,world,w,x,z,k,label);
      if (k !== first) continue;
      const points = w.path.map(([u,v]) => [x*CS+u,z*CS+v]);
      L.invalidate(x,z);
      L.focus(...points[0],STAND_EYE);
      L.refresh();
      assert.equal(L.chunkInfo(x,z).quantum.hash,p.hash,label);
      walk(world,points,label);
      walk(world,points.slice().reverse(),label);
      if (w.family === 'cleared-office') {
        const [start, turn, far] = points;
        const seen = d => {
          const x = turn[0] + Math.sign(start[0]-turn[0])*d;
          const z = turn[1] + Math.sign(start[1]-turn[1])*d;
          const dist = Math.hypot(far[0]-x,far[1]-z);
          return L.probeRay(x,STAND_EYE,z,(far[0]-x)/dist,0,(far[1]-z)/dist).t >= dist;
        };
        assert(!seen(.75) && seen(0), `early or missing reveal ${label}`);
      }
      const wall = p.planSegs.findLast(s => !s.seam && s.len > .5);
      const guard = guarded.prepare(x,z,0), plain = guardedControl.prepare(x,z,0);
      guard.lastK = plain.lastK = k;
      guard.bodyCell = plain.bodyCell = { x: x*CS+(wall.ax+wall.bx)/2, z: z*CS+(wall.az+wall.bz)/2 };
      const fallback = guarded.layout(guard);
      assert(!fallback.biome, label);
      assert.equal(fallback.hash, guardedControl.layout(plain).hash, `guard fallback ${label}`);
      blocked++;
    }
    r.lastK = first;
  }
}
assert(accepted.get('cleared-office') && accepted.get('offset-bays') && rejected && blocked);
assert(returns > 0);
console.log('FITTED', Object.fromEntries(accepted), { rejected, blocked, returns, seeds });
