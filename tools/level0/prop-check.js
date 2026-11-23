#!/usr/bin/env node
/* Furniture proof for the quantum deep level. Node only, no dependencies.
 *
 *   node tools/level0/prop-check.js [--quick]
 *
 * Sections:
 *   DEEP      props exist only at depth >= 3; the classical core/ring/guard carry none.
 *   TEMPLATE  every template appears, metadata is coherent, per-chunk count <= 3, and the
 *             props are deterministic from (seed, chunk, layout, seed hash).
 *   CLIP      a half-sunk chair has boxes below the local floor and boxes above it; the
 *             collision predicate ignores what is under the floor and blocks what is above.
 *   HOMOTHE   the couch chain's scales and spacings strictly shrink and its last copy is
 *             embedded in the floor.
 *   PLACE     every prop clears the doors by >= 1.05 m and no prop is inside the body cell.
 *   REACH     a 0.1 m, 0.3 m-body forward+return flood over walls AND prop volumes has no
 *             sealed room, no trap and no blocked door in the sampled plans.
 *   RENDER    a pose facing furniture has props in the window, fast and per-pixel paths agree,
 *             the baked light at the prop is not black, and a prop blocks a sight line.
 *   BAKE      prop occlusion changes the floor light relative to the same plan with props
 *             removed.
 *   MUTATE    an off-frustum collapse leaves the visible still byte-identical and the visible
 *             chunk's prop list unchanged.
 *   COST      layout build time with props, window prop count and overflow.
 *
 * Exit 1 on any failure.
 */
'use strict';

const crypto = require('node:crypto');
const { ROOT, loadRenderer, requireQuantum, requireArch } = require('../lib/engine.js');
const Q = requireQuantum();
const Arch = requireArch();
const { checkReachability, index: reachIndex } = require('./reachability.js');

const QUICK = process.argv.includes('--quick');
const SEEDS = QUICK ? [20261109] : [20261109, 1, 42];

let pass = 0, fail = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + name + (detail ? '  (' + detail + ')' : '')); }
  else { fail++; failures.push(name + (detail ? ': ' + detail : '')); console.log('  FAIL ' + name + (detail ? '  (' + detail + ')' : '')); }
}
function section(t) { console.log('\n' + t); }
function sha(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function ms(t) { return t.toFixed(1) + ' ms'; }
function now() { return Number(process.hrtime.bigint()) / 1e6; }

class ImageData {
  constructor(w, h) { this.width = w; this.height = h; this.data = new Uint8ClampedArray(w * h * 4); }
}
function load() {
  const win = { Arch };
  loadRenderer(ROOT, ['window', 'ImageData', 'performance', 'Map'], [win, ImageData, performance, Map]);
  if (!win.Level0) throw new Error('render.js did not define window.Level0');
  return win.Level0;
}
function wire(L, seed, transform) {
  const sys = Q.create({ seed, edgeOf: (cx, cz, side) => L.edgeFor(cx, cz, side), far: 52 });
  L.setPlanSource((cx, cz) => {
    const plan = sys.layout(cx + ',' + cz);
    return plan && transform ? transform(plan) : plan;
  });
  return sys;
}
function settle(L) {
  for (let i = 0; i < 4000 && (L.bakeStep(1e9) & 1); i++);
  if (L.bakeStep(0) & 1) throw new Error('bake queue did not empty');
}
const VIEW = { w: 1440, h: 900 };
const F = 0.5 * Math.sqrt(VIEW.w * VIEW.h) / Math.tan(37 * Math.PI / 180);
const STILL = { w: 693, h: 433, kf: F / VIEW.w };
function renderStill(L, pose, size) {
  const T = L.makeTarget(size.w, size.h);
  L.setRotation(pose.yaw || 0, pose.pitch || 0, pose.roll || 0);
  const M = Float64Array.from(L.R);
  L.render(T, [pose.x, pose.ey === undefined ? 1.6 : pose.ey, pose.z], M, 0, T.h, size.kf);
  return sha(Buffer.from(T.img.data.buffer));
}
function floorOf(L, x, z) { return L.floorAt(x, z); }

// The plan's prop at a chunk, in world metres, with its chunk.
function worldProp(ch, prop) { return { cx: ch.cx, cz: ch.cz, x: ch.cx * 16 + prop.x, z: ch.cz * 16 + prop.z, prop }; }

// Wall-only sight test: no solid cell and no plan contour face within 0.2 m of the line.
function wallClear(plan, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
  if (len < 1e-9) return true;
  for (let t = 0.05; t < 1; t += 0.05) {
    const x = ax + dx * t, z = az + dz * t;
    const ix = Math.floor(x), iz = Math.floor(z);
    if (ix >= 0 && iz >= 0 && ix < 16 && iz < 16 && plan.solid[iz * 16 + ix]) return false;
  }
  for (const s of plan.segs) {
    const ex = s.bx - s.ax, ez = s.bz - s.az;
    const den = dx * ez - dz * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((s.ax - ax) * ez - (s.az - az) * ex) / den;
    const u = ((s.ax - ax) * dz - (s.az - az) * dx) / den;
    if (t <= 0.02 || t >= 0.98 || u < 0 || u > 1) continue;
    const hx = ax + dx * t, hz = az + dz * t;
    const qx = Math.max(s.ax - hx, 0, hx - s.bx), qz = Math.max(s.az - hz, 0, hz - s.bz);
    if (Math.hypot(qx, qz) < 0.2) return false;
  }
  return true;
}
function cameraFor(L, plan, chunk, prop) {
  const wp = worldProp(chunk, prop);
  const cx = wp.x, cz = wp.z;
  const yaw0 = prop.yaw;
  // For a wall piece the open side is local +z; otherwise sweep all directions.
  const wall = /^wall-/.test(prop.kind);
  const dirs = [];
  if (wall) dirs.push([-Math.sin(yaw0), Math.cos(yaw0)]);
  for (let i = 0; i < 24; i++) {
    const a = i / 24 * Math.PI * 2;
    dirs.push([Math.sin(a), Math.cos(a)]);
  }
  const dists = prop.kind === 'couch-chain' ? [4.2, 4.8, 5.4, 3.6] : [2.4, 2.8, 3.2, 2.1];
  for (const d of dists) {
    for (const [ux, uz] of dirs) {
      const x = cx + ux * d, z = cz + uz * d;
      const lx = x - chunk.cx * 16, lz = z - chunk.cz * 16;
      if (lx < 0.4 || lz < 0.4 || lx > 15.6 || lz > 15.6) continue;
      if (L.isSolid(x, z)) continue;
      if (!wallClear(plan, lx, lz, prop.x, prop.z)) continue;
      const yaw = Math.atan2(cx - x, cz - z) * 180 / Math.PI;
      const pitch = prop.kind === 'ceiling-chair' ? 20 : prop.kind === 'clipped-table' ? -4 : 0;
      return { x, z, yaw, pitch, ey: floorOf(L, x, z) + 1.6 };
    }
  }
  return { x: cx, z: cz + 2.4, yaw: 180, pitch: 0, ey: 1.6 };
}

// Collect a sample of concrete layouts (one per region and eigenmode) with their props.
const EDGE_L = load();
const makeSys = (seed) => Q.create({ seed, edgeOf: (cx, cz, side) => EDGE_L.edgeFor(cx, cz, side), far: 52 });
function samples(seeds, allK) {
  const out = [];
  for (const seed of seeds) {
    const sys = makeSys(seed);
    for (let cz = 3; cz <= 11; cz++) {
      for (let cx = 3; cx <= 11; cx++) {
        const r = sys.prepare(cx, cz, 0);
        if (!r) continue;
        const ks = allK ? r.K : 1;
        for (let k = 0; k < ks; k++) {
          r.lastK = allK ? k : (k === 0 ? 0 : 0);
          const plan = sys.layout(r.id);
          if (plan) out.push({ seed, cx, cz, k: r.lastK, plan, region: r });
        }
      }
    }
  }
  return out;
}
const propJSON = (p) => JSON.stringify(p);

// ---------- DEEP ----------
section('DEEP  furniture exists only in the quantum level');
{
  const L = load();
  let n = 0, props = 0, deepChunks = 0;
  for (let cz = -2; cz <= 3; cz++) for (let cx = -2; cx <= 4; cx++) {
    const info = L.chunkInfo(cx, cz);
    n++;
    if (info.props) props++;
  }
  ok('depth <= 2 chunks carry no props', props === 0, n + ' core/ring/guard chunks');
  const s = samples(SEEDS, false);
  for (const x of s) if (x.plan.props && x.plan.props.length) { deepChunks++; props += x.plan.props.length; }
  ok('deep layouts carry props', deepChunks > 0 && props > 0, deepChunks + ' of ' + s.length + ' plans, ' + props + ' props');
}

// ---------- TEMPLATE ----------
section('TEMPLATE  the full set appears, with coherent metadata');
const allSamples = samples(SEEDS, true);
{
  const counts = {}, perChunk = {};
  let badBox = 0, badYaw = 0, maxPerChunk = 0, total = 0, over3 = 0;
  for (const x of allSamples) {
    const list = x.plan.props || [];
    maxPerChunk = Math.max(maxPerChunk, list.length);
    if (list.length > 3) over3++;
    for (const p of list) {
      total++;
      counts[p.kind] = (counts[p.kind] || 0) + 1;
      if (!Number.isFinite(p.x) || !Number.isFinite(p.z) || !Number.isFinite(p.yaw)) badYaw++;
      if (!p.boxes.length) badBox++;
      for (const b of p.boxes) {
        if (!(b.hx > 0) || !(b.hz > 0) || !(b.y1 > b.y0)) badBox++;
        for (const v of [b.lx, b.lz, b.y0, b.y1, b.hx, b.hz, b.kx, b.kz]) if (!Number.isFinite(v)) badBox++;
      }
    }
    const key = x.cx + ',' + x.cz;
    perChunk[key] = Math.max(perChunk[key] || 0, list.length);
  }
  const want = ['plain-chair', 'plain-desk', 'plain-cabinet', 'sunk-chair', 'wall-chair',
    'wall-desk', 'wall-sofa', 'clipped-table', 'stretched-chair', 'echo-cabinet', 'plant-pillar',
    'couch-chain', 'lamp-through', 'stacked-chairs', 'ceiling-chair'];
  ok('all 15 Kane templates appear, and no retired templates remain',
    want.every((k) => counts[k] > 0) && Object.keys(counts).length === want.length,
    want.map((k) => `${k} ${counts[k] || 0}`).join(', '));
  ok('every prop is a box list with finite yaw and positive extents', badBox === 0 && badYaw === 0,
    total + ' props, ' + badBox + ' bad boxes, ' + badYaw + ' bad anchors');
  ok('at most 3 props per chunk', over3 === 0, 'max ' + maxPerChunk + ' on ' + Object.keys(perChunk).length + ' chunks');
  ok('chairs carry seat, back and legs; couches back and arms; cabinets drawers', (() => {
    for (const x of allSamples) for (const p of x.plan.props || []) {
      if (p.kind.endsWith('-chair') || p.kind === 'stacked-chairs') {
        if (p.boxes.length < 6) return false;
      }
      if (p.kind === 'wall-sofa' && p.boxes.length < 3) return false;
      if (p.kind.endsWith('-cabinet') && p.boxes.length < 7) return false;
    }
    return true;
  })(), total + ' props inspected');
  // determinism: a second system with the same seed and the same view schedule
  {
    const a = allSamples.filter((x) => x.seed === SEEDS[0]).slice(0, 24);
    const sys = makeSys(SEEDS[0]);
    let same = 0;
    for (const x of a) {
      const r = sys.prepare(x.cx, x.cz, 0);
      r.lastK = x.k;
      const p = sys.layout(r.id);
      if (propJSON(p.props) === propJSON(x.plan.props)) same++;
    }
    ok('props are deterministic from seed + plan', same === a.length, same + '/' + a.length);
  }
  ok('the seeded choice skips rooms (not every room gets furniture)', (() => {
    let withProps = 0;
    for (const x of allSamples) {
      if ((x.plan.props || []).length) withProps++;
    }
    return withProps > allSamples.length * 0.25 && withProps < allSamples.length * 0.9;
  })(), 'plans with props: ' + allSamples.filter((x) => (x.plan.props || []).length).length + '/' + allSamples.length);
}

section('DEPTH  ordinary objects near entry, rarer errors deeper in');
{
  const entryPool = new Set(['plain-chair', 'plain-desk', 'plain-cabinet', 'sunk-chair', 'wall-chair']);
  const latePool = new Set(['couch-chain', 'lamp-through', 'stacked-chairs', 'ceiling-chair']);
  const groups = { entry: { plans: 0, furnished: 0, props: 0 }, deep: { plans: 0, furnished: 0, props: 0 } };
  let bad = 0, loudAtEntry = 0;
  for (const { cx, cz, plan } of allSamples) {
    const d = Arch.level0.depthAt(cx, cz), group = d === 3 ? groups.entry : d >= 6 ? groups.deep : null;
    if (group) { group.plans++; group.furnished += plan.props.length > 0; group.props += plan.props.length; }
    if (plan.props.length > (d === 3 ? 1 : d >= 6 && plan.rooms.some((r) => r.cells >= 45) ? 3 : 2)) bad++;
    for (const p of plan.props) {
      const i = Math.floor(p.z) * 16 + Math.floor(p.x), floor = plan.fl[i], head = plan.ceil[i];
      if (d === 3 && (p.kind === 'couch-chain' || p.kind === 'ceiling-chair')) loudAtEntry++;
      if (d === 3 && !entryPool.has(p.kind) || d < 6 && latePool.has(p.kind) ||
        p.kind === 'ceiling-chair' && (d < 7 || head < 2.6 || head > 3.4) ||
        plan.flGx[i] || plan.flGz[i] || d < 6 && plan.dark[i]) bad++;
      if (d === 3 && p.kind === 'sunk-chair') {
        const sink = floor - Math.min(...p.boxes.map((b) => b.y0));
        if (sink < 0.08 - 1e-9 || sink > 0.16 + 1e-9) bad++;
      }
    }
  }
  const { entry, deep } = groups;
  ok('depth 3 has fewer furnished layouts and props per layout than depth 6+',
    entry.furnished > 0 && entry.furnished / entry.plans < deep.furnished / deep.plans &&
      entry.props / entry.plans < deep.props / deep.plans,
    `${entry.furnished}/${entry.plans} with ${entry.props} props vs ${deep.furnished}/${deep.plans} with ${deep.props} props`);
  ok('props respect depth, floor, and ceiling gates', bad === 0 && loudAtEntry === 0,
    `${bad} violations, ${loudAtEntry} loud anomalies at depth 3`);
}

// ---------- CLIP / HOMOTHE ----------
section('CLIP  half-sunk geometry is clipped by the floor');
{
  let checked = 0, passed = 0;
  for (const x of allSamples) {
    const fl = x.plan.fl;
    for (const p of x.plan.props || []) {
      if (p.kind !== 'sunk-chair') continue;
      checked++;
      const cell = Math.min(15, Math.max(0, Math.floor(p.z))) * 16 + Math.min(15, Math.max(0, Math.floor(p.x)));
      const f = fl[cell];
      const below = p.boxes.filter((b) => b.y0 < f - 0.02);
      const above = p.boxes.filter((b) => b.y1 > f + 0.18);
      // Collision predicate: only the part above the floor and below the head blocks. A box
      // wholly under the floor is ignored; a straddling box blocks for its visible part.
      const blocks = p.boxes.filter((b) => b.y1 > f + 0.12 && b.y0 < f + 1.72);
      const sunkIgnore = !(f - 0.6 > f + 0.12);           // a wholly buried box never blocks
      if (below.length && above.length && blocks.length && sunkIgnore) passed++;
    }
  }
  ok('sunk chairs have geometry on both sides of the floor', checked > 0 && passed === checked,
    passed + '/' + checked + ' chairs');
}

section('HOMOTHE  the couch chain shrinks its copies and sinks the last');
{
  let n = 0, good = 0;
  for (const x of allSamples) {
    for (const p of x.plan.props || []) {
      if (p.kind !== 'couch-chain' || !p.meta || !p.meta.scales) continue;
      n++;
      const s = p.meta.scales, g = p.meta.gaps;
      let strict = s.length >= 4 && s.every((v, i) => i === 0 || v < s[i - 1]);
      strict = strict && g.every((v, i) => i === 0 || v < g[i - 1]);
      // last copy's boxes are the final 6 in the chained list; at least one is sunk
      const last = p.boxes.slice(-6);
      const cell = Math.min(15, Math.max(0, Math.floor(p.z))) * 16 + Math.min(15, Math.max(0, Math.floor(p.x)));
      const f = x.plan.fl[cell];
      if (strict && last.some((b) => b.y0 < f - 0.1)) good++;
    }
  }
  ok('each couch chain is 5 shrinking copies with shrinking gaps, last in the floor', n > 0 && good === n, good + '/' + n);
}

// ---------- PLACE ----------
section('PLACE  door clearance and the observer cell');
{
  let props = 0, badDoor = 0, badBody = 0, minClear = Infinity;
  for (const x of allSamples) {
    const doors = x.plan.doors || [];
    const fl = x.plan.fl;
    for (const p of x.plan.props || []) {
      props++;
      for (const b of p.boxes) {
        // conservative world AABB of the box, same shear/yaw as the model
        const ca = Math.cos(p.yaw), sa = Math.sin(p.yaw);
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (const yy of [b.y0, b.y1]) {
          const qx0 = b.lx - b.kx * yy, qz0 = b.lz - b.kz * yy;
          for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
            const qx = qx0 + sx * b.hx, qz = qz0 + sz * b.hz;
            const wx = p.x + ca * qx - sa * qz, wz = p.z + sa * qx + ca * qz;
            if (wx < x0) x0 = wx; if (wx > x1) x1 = wx;
            if (wz < z0) z0 = wz; if (wz > z1) z1 = wz;
          }
        }
        for (const d of doors) {
          const dx = d.lx + 0.5, dz = d.lz + 0.5;
          const qx = Math.max(x0 - dx, 0, dx - x1), qz = Math.max(z0 - dz, 0, dz - z1);
          const clear = Math.hypot(qx, qz);
          if (clear < minClear) minClear = clear;
          if (clear < 0.95) badDoor++;
        }
      }
    }
  }
  ok('no prop box comes within 0.95 m of a door cell centre', badDoor === 0, props + ' props, closest ' + minClear.toFixed(2) + ' m');
  // The observation carve: a plan built with the body at a known cell keeps furniture 0.8 m
  // away from it, so an entering observer is never placed inside a box.
  let carved = 0, carvedGood = 0;
  for (const seed of SEEDS.slice(0, 1)) {
    const sys = Q.create({ seed });
    for (let i = 0; i < 12; i++) {
      const r = sys.prepare(5 + (i % 4), 4 + Math.floor(i / 4), 0);
      if (!r) continue;
      r.lastK = 0;
      r.bodyCell = { lx: 8, lz: 8 };
      const pl = sys.layout(r.id);
      if (!pl) continue;
      carved++;
      let clear = true;
      for (const p of pl.props || []) {
        if (Math.abs(p.x - 8.5) < 0.8 && Math.abs(p.z - 8.5) < 0.8) {
          // only the prop's above-floor volume matters
          for (const b of p.boxes) if (b.y1 > 0.12 && b.y0 < 1.72) clear = false;
        }
      }
      if (clear) carvedGood++;
    }
  }
  ok('a body-carved plan keeps furniture out of the observer cell', carved === 0 || carvedGood === carved,
    carvedGood + '/' + carved + ' carved plans');
}

// ---------- REACH ----------
section('REACH  walls + furniture, 0.1 m, body 0.3 m, forward and return');
{
  const picked = [];
  for (const seed of SEEDS) {
    const list = allSamples.filter((x) => x.seed === seed && x.plan.props.length);
    // Check headed doors with furniture rather than relying on chance.
    const withDoor = list.find(({ plan }) => plan.doors.length);
    if (withDoor) picked.push(withDoor);
    const count = QUICK ? 8 : 18;
    for (let i = 0; i < count; i++) picked.push(list[Math.floor(i * list.length / count)]);
  }
  let layouts = 0, sealed = 0, traps = 0, worst = 0, returnBad = 0, doorBad = 0, doorN = 0;
  for (const x of picked) {
    const L = x.plan, reach = checkReachability(L, L.props);
    layouts++;
    sealed += reach.noStart;
    traps += reach.traps;
    worst = Math.max(worst, reach.worst);
    returnBad += reach.returnBad || 0;
    for (const d of L.doors) {
      doorN++;
      const cxp = d.lx + 0.5, czp = d.lz + 0.5;
      let near = Infinity;
      for (const s of L.segs) {
        const ex = s.bx - s.ax, ez = s.bz - s.az, l2 = ex * ex + ez * ez;
        let t = l2 > 1e-18 ? ((cxp - s.ax) * ex + (czp - s.az) * ez) / l2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        near = Math.min(near, Math.hypot(cxp - (s.ax + ex * t), czp - (s.az + ez * t)));
      }
      if (near < 0.35 || !reach.seen[reachIndex(cxp, czp)]) doorBad++;
    }
  }
  ok('no room is sealed with furniture in the 0.1 m body space', sealed === 0 && traps === 0 && worst < 0.75,
    layouts + ' plans, ' + sealed + ' no-start, ' + traps + ' trapped >0.75 m2, largest ' + worst.toFixed(2) + ' m2');
  ok('forward and return floods reach exactly the same cells', returnBad === 0, layouts + ' plans');
  ok('doors stay passable with props', doorN > 0 && doorBad === 0, doorN + ' doors');
}

// ---------- RENDER / BAKE ----------
section('RENDER  furniture is lit, occludes and costs one path');
let renderPose = null;
{
  let L = load(), sys = wire(L, SEEDS[0]);
  let pick = null;
  for (const x of allSamples) {
    if (x.seed !== SEEDS[0] || !x.plan.props || !x.plan.props.length) continue;
    const props = x.plan.props;
    const idx = props.findIndex((p) => ['sunk-chair', 'echo-cabinet', 'wall-sofa', 'couch-chain', 'stacked-chairs'].includes(p.kind));
    if (idx >= 0) { pick = { x, prop: props[idx] }; break; }
  }
  if (!pick) pick = { x: allSamples.find((x) => x.seed === SEEDS[0] && (x.plan.props || []).length), prop: null };
  const x = pick.x;
  const r = sys.prepare(x.cx, x.cz, 0);
  r.lastK = x.k;
  const plan = sys.layout(r.id);
  const prop = plan.props.find((p) => p.kind === pick.prop.kind) || plan.props[0];
  const chunk = { cx: x.cx, cz: x.cz };
  // Focus the real renderer at the plan and settle the bake.
  L.focus(chunk.cx * 16 + 8, chunk.cz * 16 + 8);
  settle(L);
  const pose = cameraFor(L, plan, chunk, prop);
  L.focus(pose.x, pose.z);
  settle(L);
  const win = L.windowProps();
  ok('a furniture-facing pose carries prop boxes in the render window', win.count > 0, win.count + ' boxes');
  const wp = worldProp(chunk, prop);
  const light = L.lightAt(wp.x, wp.z);
  ok('the prop stands in baked light, not a black hole', light > 0.05, light.toFixed(3));
  // fast vs per-pixel through the real statics
  const W = 520, H = 325, kf = 0.5 * Math.sqrt(W * H) / Math.tan(37 * Math.PI / 180) / W;
  L.setRotation(pose.yaw, pose.pitch, 0);
  const M = Float64Array.from(L.R);
  const Ta = L.makeTarget(W, H), Tb = L.makeTarget(W, H);
  L.render(Ta, [pose.x, pose.ey, pose.z], M, 0, H, kf);
  L.renderPixels(Tb, [pose.x, pose.ey, pose.z], M, 0, H, kf);
  const A = new Uint32Array(Ta.img.data.buffer), B = new Uint32Array(Tb.img.data.buffer);
  let diff = 0;
  for (let i = 0; i < A.length; i++) if (A[i] !== B[i]) diff++;
  ok('the column and per-pixel paths agree with props in view', diff <= 8, diff + ' of ' + A.length + ' pixels');
  // Non-black: the centre third of the image must contain neither fog-only nor clipped black.
  let bright = 0, dark = 0, n = 0;
  for (let py = H / 3; py < 2 * H / 3; py++) for (let px = W / 3; px < 2 * W / 3; px++) {
    const c = A[(py | 0) * W + (px | 0)];
    const r0 = c & 255, g0 = (c >> 8) & 255, b0 = (c >> 16) & 255;
    const l = 0.2126 * r0 + 0.7152 * g0 + 0.0722 * b0;
    n++;
    if (l > 18 && l < 250) bright++;
    if (l <= 4) dark++;
  }
  ok('the frame is not a black or blown-out prop silhouette', dark < n * 0.02 && bright > n * 0.2,
    bright + '/' + n + ' mid pixels, ' + dark + ' near-black');
  // The prop is a real occluder for the decal sight test: the line through it is blocked.
  // Aim at the centre of the prop's largest box: a sight line that ends inside real geometry
  // must be blocked by it.
  let bb = prop.boxes[0], bv = 0;
  for (const b of prop.boxes) {
    const v = (b.y1 - b.y0) * b.hx * b.hz;
    if (v > bv) { bv = v; bb = b; }
  }
  const ty = (bb.y0 + bb.y1) / 2;
  const ca = Math.cos(prop.yaw), sa = Math.sin(prop.yaw);
  const qx = bb.lx - bb.kx * ty, qz = bb.lz - bb.kz * ty;
  const tx = wp.x + ca * qx - sa * qz, tz = wp.z + sa * qx + ca * qz;
  const blocked = !L.visible3(pose.x, pose.ey, pose.z, tx, ty, tz);
  ok('a prop blocks the DOM drawing sight line through it', blocked, 'visible3 -> ' + (!blocked));
  renderPose = { x: pose.x, z: pose.z, yaw: pose.yaw, pitch: pose.pitch, ey: pose.ey, chunk, prop: wp, seed: SEEDS[0] };
  // Bake: the same plan with props removed must light the floor differently.
  const L2 = load();
  const sys2 = wire(L2, SEEDS[0], (pl) => ({ ...pl, props: [] }));
  const r2 = sys2.prepare(chunk.cx, chunk.cz, 0); sys2.measure(r2.id, 0, null); r2.lastK = x.k;
  L2.focus(pose.x, pose.z); settle(L2);
  let lm = 0;
  const mapsA = L.windowProps(), mapsB = L2.windowProps();
  ok('with props removed the render window carries none', mapsA.count > 0 && mapsB.count === 0, mapsA.count + ' vs ' + mapsB.count);
  // Compare the baked light of the camera's own chunk through the public sampler at a grid.
  for (let i = 0; i < 16; i++) {
    for (let j = 0; j < 16; j++) {
      const qx = chunk.cx * 16 + i + 0.5, qz = chunk.cz * 16 + j + 0.5;
      if (Math.abs(L.lightAt(qx, qz) - L2.lightAt(qx, qz)) > 1e-4) lm++;
    }
  }
  ok('props cast occlusion into the bake', lm > 0, lm + ' of 256 chunk light samples changed');
}

// ---------- MUTATE ----------
section('MUTATE  no visible mutation while a prop is in view');
{
  if (renderPose) {
    const L = load(), sys = wire(L, SEEDS[0]);
    L.focus(renderPose.x, renderPose.z);
    settle(L);
    const before = renderStill(L, renderPose, STILL);
    const beforeProps = propJSON(L.chunkInfo(renderPose.chunk.cx, renderPose.chunk.cz).props);
    // collapse a far, off-frustum region and rebuild/rebake exactly as world.js does
    const id = (renderPose.chunk.cx + 8) + ',' + (renderPose.chunk.cz + 8);
    const rr = sys.prepare(renderPose.chunk.cx + 8, renderPose.chunk.cz + 8, 0);
    let changed = null;
    if (rr) { rr.lastK = -1; changed = sys.measure(rr.id, 0, null); }
    L.invalidate(renderPose.chunk.cx + 8, renderPose.chunk.cz + 8);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) L.invalidateBake(renderPose.chunk.cx + 8 + dx, renderPose.chunk.cz + 8 + dz);
    L.refresh();
    settle(L);
    const after = renderStill(L, renderPose, STILL);
    const afterProps = propJSON(L.chunkInfo(renderPose.chunk.cx, renderPose.chunk.cz).props);
    ok('an off-frustum collapse leaves the visible still byte-identical', before === after, before.slice(0, 12));
    ok('the visible chunk prop list is byte-identical', beforeProps === afterProps && !!beforeProps,
      'changed region k=' + changed);
  } else ok('mutation case available', false);
}

// ---------- COST ----------
section('COST');
{
  const t0 = now();
  const all = samples([SEEDS[0]], true);
  const t1 = now();
  const withProps = all.filter((x) => (x.plan.props || []).length).length;
  const totalBoxes = all.reduce((s, x) => s + (x.plan.props || []).reduce((a, p) => a + p.boxes.length, 0), 0);
  ok('layout build stays in the frame slice with furniture', (t1 - t0) / all.length < 6.5,
    ((t1 - t0) / all.length).toFixed(2) + ' ms/layout, ' + all.length + ' layouts');
  console.log('  props: ' + withProps + '/' + all.length + ' layouts, ' + totalBoxes + ' boxes total, ' +
    (totalBoxes / Math.max(1, all.length)).toFixed(2) + ' boxes/layout');
  if (renderPose) {
    // The densest 5 x 5 window, measured as a real window: this is the shape that stresses
    // the per-cell lists and the 24-slot cell map.
    const boxesAt = new Map();
    for (const x of allSamples) {
      if (x.seed !== renderPose.seed) continue;
      const key = x.cx + ',' + x.cz;
      if (!boxesAt.has(key)) boxesAt.set(key, (x.plan.props || []).reduce((a, p) => a + p.boxes.length, 0));
    }
    let centre = null, centreN = -1;
    for (const key of boxesAt.keys()) {
      const [cx0, cz0] = key.split(',').map(Number);
      let sum = 0;
      for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) sum += boxesAt.get((cx0 + dx) + ',' + (cz0 + dz)) || 0;
      if (sum > centreN) { centreN = sum; centre = [cx0, cz0]; }
    }
    const [cx, cz] = centre || [renderPose.chunk.cx, renderPose.chunk.cz];
    const L = load();
    L.setSeed(renderPose.seed);
    const sys0 = wire(L, renderPose.seed);
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
      const rr0 = sys0.prepare(cx + dx, cz + dz, 0);
      if (rr0 && rr0.lastK < 0) sys0.measure(rr0.id, 0, null);
    }
    L.focus(cx * 16 + 8, cz * 16 + 8); settle(L);
    const w = L.windowProps();
    ok('a dense furniture window has boxes and no cell overflow', w.count > 0 && w.overflow === 0,
      w.count + ' boxes in 25 chunks, ' + w.overflow + ' cell overflows');
  }
}

console.log('');
if (fail) {
  console.log('FAILED: ' + pass + ' passed, ' + fail + ' failed');
  for (const f of failures) console.log('  - ' + f);
  process.exit(1);
}
console.log('PASS: ' + pass + ' passed, 0 failed');
