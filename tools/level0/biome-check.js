#!/usr/bin/env node
// node tools/level0/biome-check.js — use the real first collapse and the roam body.
'use strict';
const assert = require('node:assert/strict');
const { ROOT, requireArch, requireQuantum, loadRenderer } = require('../lib/engine.js');
const Body = require('../../level0/feel/body.js');
const { checkReachability, index } = require('./reachability.js');
const Arch = requireArch(), Q = requireQuantum(), { CS } = Q;
const { STAND_EYE } = Body;
const current = Q.create({ seed: 20261109 }).serialize();
assert.equal(current.v, 11);
assert.equal(current.generatorRevision, 11);
for (const revision of [null, undefined, 2, 3, 4, 5, 6, 7, 8, 9, 10, '11', 12]) {
  assert.throws(() => Q.restore({ ...current, generatorRevision: revision }), /unsupported snapshot/);
}
for (const v of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, '11', 12]) assert.throws(() => Q.restore({ ...current, v }), /unsupported snapshot/);

function territories() {
  const { depthAt, STOREY_SPAN } = Arch.level0;
  const shares = [], sizes = [], families = {}, levels = new Set();
  let hard = 0, perimeter = 0, pink = 0, rerolls = 0;
  const stripeAxes = new Set();
  let fringes = 0, ordinary = 0;
  for (const seed of [20261109, 42, 7, 1, 2, 3, 99, 1234, 777, 31337, 2027, 555]) {
    const sys = Q.create({ seed }), control = Q.create({ seed, biomes: false });
    const sites = new Map(), siteFamilies = new Map();
    let deep = 0, covered = 0, halls = 0;
    for (let z = -13; z <= 13; z++) for (let x = -13; x <= 13; x++) {
      const r = sys.prepare(x, z, 0), upper = sys.prepare(x + STOREY_SPAN, z, 0), up = upper.biome;
      if (depthAt(x, z) < 3) {
        assert(!r?.biome && !up);
        continue;
      }
      deep++;
      const b = r.biome, label = `${seed}:${r.id}`;
      if (up) assert(b && up.id === b.id && up.strength <= b.strength, label);
      if (!b) {
        const other = control.prepare(x, z, 0);
        r.lastK = other.lastK = 0;
        const plan = sys.layout(r), baseline = control.layout(other);
        assert(!other.biome && !baseline.finW && !baseline.finC && !baseline.finF.some(Boolean), label);
        // A slow fringe can reach across a classic centre. In that case only the floor may differ.
        if (plan.finF.some(Boolean)) {
          assert.equal(Q.layoutHash({ ...plan, finF: baseline.finF }), baseline.hash, label);
          fringes++;
        } else {
          assert.equal(plan.hash, baseline.hash, label);
          ordinary++;
        }
        continue;
      }
      covered++;
      if (b.family === 'approach-hall') halls++;
      if (siteFamilies.has(b.site)) assert.equal(b.family, siteFamilies.get(b.site), label);
      else {
        siteFamilies.set(b.site, b.family);
        const [gx, gz] = b.site.split(',').map(Number);
        const rand = Arch.rng(Arch.hash(gx, gz, 0xb108, seed));
        rand(); // occupancy
        const rolledPink = rand() >= .94;
        if (rolledPink) pink++;
        if (b.family === 'pink-galleries') {
          assert(rolledPink, label);
          const { sx, sz } = Arch.siteAt(gx, gz, seed);
          let opening = false;
          for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) {
            const c = Arch.level0.connectorAt(Math.floor(sx) + dx, Math.floor(sz) + dz, seed);
            if (c?.level === 0 && c.stories > 1 && ['atrium','mezzanine'].includes(c.kind)) opening = true;
          }
          assert(opening, label);
        } else if (rolledPink) rerolls++;
      }
      levels.add(b.level);
      families[b.family] = (families[b.family] || 0) + 1;
      const [gx, gz] = b.site.split(',').map(Number);
      if (Math.abs(gx) <= 3 && Math.abs(gz) <= 3) sites.set(b.site, (sites.get(b.site) || 0) + 1);
      assert.equal(r.fin.finW, b.level >= 2 ? b.index : 0);
      assert.equal(r.fin.finC, b.level === 3 ? b.index : 0);
      if (b.family === 'green-concourse' && b.level === 3) {
        stripeAxes.add(b.axis);
        assert(r.fin.finF.some(f => f === (b.index | (b.axis === 'z' ? 128 : 0))), label);
      }
      for (const room of [r, upper]) {
        if (!room.biome) continue;
        for (const [side, dx, dz, bit, opposite] of [['W',-1,0,1,2],['E',1,0,2,1],['N',0,-1,4,8],['S',0,1,8,4]]) {
          const nb = sys.prepare(room.cx+dx,z+dz,0);
          if (nb?.biome?.site === b.site) continue;
          const cut = !!(room.biome.hard & bit);
          if (room === r) { perimeter++; if (cut) hard++; }
          if (nb?.biome) assert.equal(cut, !!(nb.biome.hard & opposite), label);
          const mask = new Uint8Array(CS);
          const deepSeam = Arch.level0.deepEdgeOpenings(room.cx+Math.max(dx,0),z+Math.max(dz,0),dx?'W':'N',seed,mask);
          assert.equal(cut, deepSeam && mask.reduce((n,v) => n+v,0) < CS/2, `${label} ${side}`);
          if (!cut) continue;
          assert.equal(room.biome.level, 3);
          for (let i = 0; i < CS; i++) {
            const k = dx ? i * CS + (dx > 0 ? CS-1 : 0) : i + (dz > 0 ? CS*(CS-1) : 0);
            assert.equal(room.fin.finF[k] & 127, b.index, label);
            assert.equal(nb.fin.finF[k - (dx + dz*CS)*(CS-1)] & 127, nb.biome?.index || 0, label);
          }
        }
      }
    }
    assert(halls <= covered / 2, `${seed}: ${halls} halls out of ${covered}`);
    sizes.push(...sites.values());
    const share = 100 * covered / deep;
    assert(share >= 12 && share <= 28, `${seed}: ${share}% territory`);
    shares.push(share);
  }
  const mean = shares.reduce((a,b) => a+b) / shares.length;
  sizes.sort((a,b) => a-b);
  const median = sizes[Math.floor(sizes.length / 2)];
  assert(mean >= 18 && mean <= 23 && median >= 9 && median <= 14, `${mean}%, median ${median}`);
  assert.deepEqual(levels, new Set([1,2,3]));
  assert(hard/perimeter >= .12 && hard/perimeter <= .30, `hard seams ${hard}/${perimeter}`);
  assert(rerolls > 0 && pink > rerolls);
  console.log(`EDGES ok: ${hard}/${perimeter} hard (${(100*hard/perimeter).toFixed(1)}%); ${rerolls}/${pink} pink sites re-rolled`);
  assert.deepEqual(stripeAxes, new Set(['x','z']));
  for (const row of Arch.BIOMES.slice(1)) assert(families[row.id], `missing ${row.id}`);
  // Only the original fitted families are eligible for the site-wide hall override.
  const eligible = Arch.BIOMES.filter(row => row.fitted).reduce((n,row) => n + families[row.id], 0);
  const hallShare = families['approach-hall'] / eligible;
  assert(hallShare >= .12 && hallShare <= .28,
    `approach-hall share ${hallShare} among chunks of sites rolled cleared-office or offset-bays (expected 12–28%)`);
  assert(ordinary && fringes);
  console.log(`TERRITORY ok: ${mean.toFixed(1)}% (${Math.min(...shares).toFixed(1)}-${Math.max(...shares).toFixed(1)}%), median ${median}, ${JSON.stringify(families)}, halls ${(100*hallShare).toFixed(1)}% of ${eligible} eligible, ${ordinary} unchanged, ${fringes} floor-only fringes`);
}
territories();

const counts = { 'cleared-office': 0, 'offset-bays': 0 };
const widths = [], rows = new Set();
let adjacent = 0, unchanged = 0;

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

function inspect(L, plan, points) {
  const { family } = plan.biome;
  const [a, b, c] = points;

  // A coordinate in a diagnostic path proves nothing: look through the
  // emitted faces at standing height. Offset axis rays off the cell lines.
  const across = ([x, z], dx, dz) => {
    const ray = sign => L.probeRay(x + 0.013, STAND_EYE, z + 0.017, dx * sign, 0, dz * sign).t;
    return ray(1) + ray(-1);
  };
  const dx = Math.sign(b[0] - a[0]), dz = Math.sign(b[1] - a[1]);
  if (family === 'cleared-office') {
    const sees = ([x, z]) => {
      const dist = Math.hypot(c[0] - x, c[1] - z);
      return L.probeRay(x, STAND_EYE, z, (c[0] - x) / dist, 0, (c[1] - z) / dist).t >= dist;
    };
    assert(!sees(a) && !sees([b[0] - .75 * dx, b[1] - .75 * dz]) && sees(b), `early or missing reveal at ${plan.region}`);
    const lane = across(a, dz, dx), bay = across(c, dx, dz);
    assert(lane > 1.5 && lane < 4 && bay > 6 && bay > lane * 1.5, `${plan.region}: lane ${lane}, bay ${bay}`);
    widths.push(lane);
  } else {
    // The paired walls leave a real off-axis opening, not a straight tunnel.
    // Each pair of gates has two waypoints between them to clear the jambs.
    const gates = points.slice(1, -1).filter((_, i) => i % 3 === 0);
    rows.add(gates.length);
    assert(gates.some(([x, z]) => x * dz + z * dx !== a[0] * dz + a[1] * dx));
    for (const gate of [gates[0], gates.at(-1)]) {
      const gap = across(gate, dz, dx);
      assert(gap >= 2 && gap <= 5.5, `missing frame in ${plan.region}: ${gap}`);
    }
  }
  counts[family]++;
}

for (const seed of [20261109, 42, 1, 7, 2, 3, 99]) {
  const win = { Arch };
  loadRenderer(ROOT, ['window', 'performance'], [win, performance]);
  const L = win.Level0;
  L.setSeed(seed, true);
  const sys = Q.create({ seed, edgeOf: L.edgeFor });
  const control = Q.create({ seed, edgeOf: L.edgeFor, biomes: false });
  const built = new Map();
  for (let z = -6; z <= 6; z++) for (let x = -6; x <= 6; x++) {
    const r = sys.prepare(x, z, 0);
    if (!r) continue;
    const prior = control.prepare(x, z, 0);
    assert.equal(sys.measure(r, 0), control.measure(prior, 0));
    const plan = sys.layout(r), baseline = control.layout(prior);
    if (!r.biome && !plan.finF.some(Boolean)) {
      assert.equal(plan.hash, baseline.hash, `changed ordinary ${r.id}`);
      unchanged++;
    }
    if (!r.biome) continue;
    for (const key of [`${x - 1},${z}`, `${x},${z - 1}`]) if (built.get(key) === r.biome.family) adjacent++;
    built.set(r.id, r.biome.family);
    if (!plan.biome) continue;
    assert(plan.wanted && r.biome.level === 3 && r.biome.core);
    assert.equal(baseline.biome, null);
    assert.notEqual(plan.hash, baseline.hash);
    assert.equal(r.macro.role, 'wing');
    assert.equal(r.skeleton, 'open-floor');
    assert.deepEqual(plan.seam, baseline.seam);
  }
  for (const s of [sys, control]) {
    const replay = Q.restore(JSON.parse(JSON.stringify(s.serialize())), { edgeOf: L.edgeFor });
    for (const id of built.keys()) assert.equal(replay.layout(id).hash, s.layout(id).hash, `${seed}:${id}`);
  }
}
assert(adjacent && unchanged);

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

// Fallback retains the territory's finishes and lamp bias but no fragment of the fitted plan.
function checkFallback(plan, plain, label) {
  const { finF, finW, finC, lamp } = plain;
  assert.equal(Q.layoutHash({ ...plan, finF, finW, finC, lamp }), plain.hash, label);
}
// 31337 still fits two different bay counts after open borders soften.
const seeds = [20261109, 603821, 42, 1, 381947, 917263, 71599, 371113, 311709, 846724, 912583, 7, 2, 3, 99, 31337];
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
    if (r?.biome?.level !== 3 || r.macro.role !== 'wing' || r.skeleton !== 'open-floor') continue;
    const ordinary = control.prepare(x,z,0);
    sys.measure(r,0);
    const first = r.lastK;
    for (let k = 0; k < r.K; k++) {
      r.lastK = ordinary.lastK = k;
      const p = sys.layout(r), w = p.biome;
      const label = `${seed}:${r.id}:${k}`;
      if (!p.wanted) continue;
      if (!w) {
        checkFallback(p, control.layout(ordinary), `partial fallback ${label}`);
        rejected++;
        continue;
      }
      accepted.set(w.family, (accepted.get(w.family) || 0) + 1);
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
      if (!w.upperRoute) inspect(L, p, points);
      const wall = p.planSegs.findLast(s => !s.seam && s.len > .5);
      const guard = guarded.prepare(x,z,0), plain = guardedControl.prepare(x,z,0);
      guard.lastK = plain.lastK = k;
      guard.bodyCell = plain.bodyCell = { x: x*CS+(wall.ax+wall.bx)/2, z: z*CS+(wall.az+wall.bz)/2 };
      const fallback = guarded.layout(guard);
      assert(!fallback.biome, label);
      assert.equal(guard.wingRejection, 'body guard', label);
      checkFallback(fallback, guardedControl.layout(plain), `guard fallback ${label}`);
      blocked++;
    }
    r.lastK = first;
  }
}
assert(Math.max(...widths) - Math.min(...widths) > 0.5 && rows.size > 1);
console.log(`BIOMES ok: ${JSON.stringify(counts)} walked both ways, ${adjacent} matching edges, ${unchanged} unchanged regions`);
assert(accepted.get('cleared-office') && accepted.get('offset-bays') && rejected && blocked);
assert(returns > 0);
console.log(`FITTED ok: ${JSON.stringify(Object.fromEntries(accepted))}, ${rejected} rejected, ${blocked} guarded, ${returns} returns`);
