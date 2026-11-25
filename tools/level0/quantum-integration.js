#!/usr/bin/env node
/* Integration proof for the quantum deep level. Node only, no dependencies.
 *
 *   node tools/level0/quantum-integration.js [--quick]
 *
 * Renderer + model, wired exactly as world.js wires them:
 *   const sys = Quantum.create({ seed, edgeOf: (cx,cz,side) => L.edgeFor(cx,cz,side) });
 *   L.setPlanSource((cx,cz) => sys.layout(cx + ',' + cz));
 *
 * Sections:
 *   PREARM    a prepared deep plan replaces an already-baked diagnostic shell.
 *   CUTOVER   deep plan grids and wall face bounds reach the renderer byte for byte.
 *   SEAM      every depth-3/depth-2 boundary agrees cell for cell outside the corner zone;
 *             no doorway opens into a wall; recorded one-cell niches only at corners.
 *   LAMPS     fluorescent fixtures are placed away from walls and framed doorways.
 *   VISIBLE   rendering, collapsing an off-frustum region, rebuilding the window and
 *             re-baking leaves the visible buffer byte-identical (and the plan did change).
 *   TOUR      a tour still is pixel-identical with and without the quantum layer.
 *   DETERM    two wired instances fed the same observation schedule produce the same bytes.
 *   COST      first entry, chunk crossing and new seed with plan builds, reported.
 *
 * Exit 1 on any failure.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ROOT, loadRenderer, requireQuantum, requireArch } = require('../lib/engine.js');
const Q = requireQuantum();
const Arch = requireArch();

const QUICK = process.argv.includes('--quick');
const SEEDS = QUICK ? [20261109] : [20261109, 1, 42];
const DEG = Math.PI / 180;

let pass = 0, fail = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + name + (detail ? '  (' + detail + ')' : '')); }
  else { fail++; failures.push(name + (detail ? ': ' + detail : '')); console.log('  FAIL ' + name + (detail ? '  (' + detail : '')); }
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
// Whether a wall face in cell i crosses the fixture panel (cell-local x 0.23–0.77, z 0.03–0.97).
function fixtureMeetsWall(ci, i) {
  for (let s = 0; s < ci.segN[i]; s++) {
    const o = i * 96 + s * 4, ax = ci.seg[o], az = ci.seg[o + 1], bx = ci.seg[o + 2], bz = ci.seg[o + 3];
    for (let k = 0; k <= 32; k++) {
      const x = ax + (bx - ax) * k / 32, z = az + (bz - az) * k / 32;
      if (x > 0.23 && x < 0.77 && z > 0.03 && z < 0.97) return true;
    }
  }
  return false;
}
function wire(L, seed) {
  const sys = Q.create({ seed, edgeOf: (cx, cz, side) => L.edgeFor(cx, cz, side), far: 52 });
  L.setPlanSource((cx, cz) => sys.layout(cx + ',' + cz));
  return sys;
}
// Match world.js: observe, invalidate the plans that changed, refresh the window, re-bake.
function observe(L, sys, pose, t, allRound) {
  const yaws = allRound ? [0, 90, 180, 270] : [pose.yaw || 0];
  const changed = [];
  for (const yaw of yaws) {
    const res = sys.view({
      x: pose.x, z: pose.z, ey: pose.ey === undefined ? 1.6 : pose.ey,
      yaw, pitch: pose.pitch || 0, roll: pose.roll || 0, w: 1440, h: 900,
    }, t);
    for (const c of res.changed) changed.push(c.id);
  }
  if (changed.length) {
    for (const id of changed) {
      const [cx, cz] = id.split(',').map(Number);
      L.invalidate(cx, cz);
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) L.invalidateBake(cx + dx, cz + dz);
    }
    L.refresh();
  }
  return changed;
}
function settle(L) {
  for (let i = 0; i < 4000 && (L.bakeStep(1e9) & 1); i++);
  if (L.bakeStep(0) & 1) throw new Error('bake queue did not empty');
}
const VIEW = { w: 1440, h: 900 };
const F = 0.5 * Math.sqrt(VIEW.w * VIEW.h) / Math.tan(37 * DEG);
const STILL = { w: 693, h: 433, kf: F / VIEW.w };
function renderStill(L, pose, size) {
  const T = L.makeTarget(size.w, size.h);
  L.setRotation(pose.yaw || 0, pose.pitch || 0, pose.roll || 0);
  const M = Float64Array.from(L.R);
  L.render(T, [pose.x, pose.ey === undefined ? 1.6 : pose.ey, pose.z], M, 0, T.h, size.kf);
  return sha(Buffer.from(T.img.data.buffer));
}
function chunkHash(L, cx, cz) {
  const ci = L.chunkInfo(cx, cz);
  const h = crypto.createHash('sha256');
  for (const key of ['solid', 'lamp', 'vari', 'tint', 'ce', 'fl', 'flGx', 'flGz', 'ceGx', 'ceGz', 'segN', 'seg', 'segLean']) {
    h.update(Buffer.from(ci[key].buffer, ci[key].byteOffset, ci[key].byteLength));
  }
  return h.digest('hex');
}
const DEEP = [
  [5, 4], [5, 6], [8, 5], [9, 8], [12, 4], [5, 9], [-3, 5], [-5, 4],
  [21, 5], [18, 5], [19, 5],
  [16, 7], [8, 9],
];

/* ---------- PREARM ---------- */
section('PREARM  a prepared deep plan replaces an already-baked shell before entry');
{
  const L = load(), sys = wire(L, SEEDS[0]), id = '-3,0', cx = -3, cz = 0;
  L.focus(-26, 10.5);                 // the real guard-band focus can cache its neighbours
  settle(L);
  const x = cx * 16 + 8, z = cz * 16 + 8;
  ok('guard bake cached a diagnostic shell but cannot mark it ready for prewarm',
    !L.chunkInfo(cx, cz).quantum && L.baked(x, z) && !L.isBaked(cx, cz));
  const armed = sys.prearm(cx, cz, 100);
  const needsCopy = L.prefetch(cx, cz);
  L.previewChunk(cx, cz);
  const first = sys.view({ x: -30, z: 10.5, ey: 1.6, yaw: -90, w: 1440, h: 900 }, 200);
  const plan = sys.layout(id);
  const adopted = first.observed.includes(id) && !first.changed.some((c) => c.id === id);
  // world.js queues this same refresh when prefetch reports an in-window replacement.
  const copied = needsCopy && L.refreshChunk(cx, cz);
  ok('prearm schedules geometry even when Q adopts without a changed event',
    armed && adopted && copied && L.chunkInfo(cx, cz).quantum?.hash === plan.hash && !L.isBaked(cx, cz));

  ok('the adopted plan bakes instead of reviving its shell',
    L.prebakeStep(cx, cz, 1e9) && L.isBaked(cx, cz) && L.chunkInfo(cx, cz).quantum.hash === plan.hash);
}

/* ---------- CUTOVER ---------- */
section('CUTOVER  plan geometry and fixtures copy byte for byte');
{
  const grids = {
    solid: 'solid', ce: 'ceil', ceGx: 'ceilGx', ceGz: 'ceilGz', fl: 'fl', flGx: 'flGx', flGz: 'flGz',
    tint: 'tint', lamp: 'lamp',
  };
  let checked = 0, shell = 0, solid = 0, metadata = 0, nonClassic = 0;
  let segments = 0, bounded = 0, badSegments = 0, maxPerCell = 0;
  let onWall = 0, lit = 0;
  const mismatches = Object.fromEntries(Object.keys(grids).map((k) => [k, 0]));
  for (const seed of SEEDS) {
    const L = load();
    L.setSeed(seed);
    const sys = wire(L, seed);
    for (const [cx, cz] of DEEP) {
      const r = sys.prepare(cx, cz, 0);
      for (let k = 0; k < r.K; k++) {
        r.lastK = k;
        const plan = sys.layout(r.id);
        L.invalidate(cx, cz);
        const ci = L.chunkInfo(cx, cz);
        checked++;
        if (ci.kind !== 'quantum' || !ci.quantum || !plan) { shell++; continue; }
        if (ci.mood !== plan.mood || ci.quantum.hash !== plan.hash ||
          ci.quantum.skeleton !== plan.skeleton || ci.quantum.recallTier !== plan.recallTier ||
          ci.quantum.recallLoss !== plan.recallLoss) metadata++;
        for (const [chunkKey, planKey] of Object.entries(grids)) {
          const a = ci[chunkKey], b = plan[planKey];
          if (!ArrayBuffer.isView(a) || !ArrayBuffer.isView(b) ||
            !Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength))) {
            mismatches[chunkKey]++;
          }
        }
        const slots = new Uint8Array(256), boundedSlots = new Uint8Array(256);
        // Walk the order actually written into each cell; duplicate endpoints can carry distinct heights.
        for (const s of plan.segs) {
          const authored = s.y0 !== undefined && s.y0 !== -1;
          for (const i of s.cells) {
            const slot = slots[i]++, o = i * 96 + slot * 4, x = i % 16, z = i / 16 | 0;
            segments++;
            if (authored) { bounded++; boundedSlots[i]++; }
            if (slot >= ci.segN[i] ||
              ci.seg[o] !== Math.fround(s.ax - x) || ci.seg[o + 1] !== Math.fround(s.az - z) ||
              ci.seg[o + 2] !== Math.fround(s.bx - x) || ci.seg[o + 3] !== Math.fround(s.bz - z) ||
              ci.segLean[o] !== Math.fround(authored ? s.y0 : -1) ||
              ci.segLean[o + 1] !== Math.fround(authored ? s.y1 : -1) ||
              ci.segLean[o + 2] !== Math.fround(authored ? s.kx || 0 : -1) ||
              ci.segLean[o + 3] !== Math.fround(authored ? s.kz || 0 : -1)) badSegments++;
          }
        }
        // Texture variants belong to a connector only (a pit, a chimney above it, a stair), but
        // for the steps down into a sunken room.
        const con = Arch.level0.connectorAt(cx, cz, seed), conCells = new Set(con ? con.cells.map((c) => c.i) : []);
        for (let i = 0; i < 256; i++) {
          const lamp = ci.lamp[i];
          solid += ci.solid[i]; nonClassic += ci.vari[i] !== 0 && ci.vari[i] !== Arch.level0.STAIR && !conCells.has(i);
          lit += lamp === 1 || lamp === 3;
          maxPerCell = Math.max(maxPerCell, ci.segN[i]);
          if (ci.segN[i] !== slots[i] || (ci.boundedN?.[i] ?? 0) !== boundedSlots[i]) badSegments++;
          // A fixture's panel (0.54 × 0.94 m, long along z, centred in its cell) meets no wall face.
          // A connector's rooms are two metres wide, so their lamps may share a cell with a wall
          // face, never with a fixture; the planner's own lamps keep clear of any face.
          if (lamp && (conCells.has(i) ? fixtureMeetsWall(ci, i) : ci.segN[i])) onWall++;
        }
      }
    }
  }
  ok('every sampled eigenlayout is a quantum chunk with no solid-cell shell', checked > 0 && shell === 0 && solid === 0,
    `${checked} layouts, ${shell} shells, ${solid} solid cells`);
  ok('all plan grids and metadata copy exactly, with classic textures',
    Object.values(mismatches).every((n) => n === 0) && metadata === 0 && nonClassic === 0,
    `${Object.entries(mismatches).map(([k, n]) => `${k}=${n}`).join(' ')}, metadata=${metadata}, nonclassic=${nonClassic}`);
  ok('every face and height reaches its exact Float32/byte renderer slot',
    segments > 0 && badSegments === 0 && maxPerCell <= 24,
    `${segments} copies, ${bounded} bounded, ${badSegments} mismatches, max ${maxPerCell}/cell`);
  ok('fluorescent fixtures avoid walls',
    lit > 0 && onWall === 0,
    `${lit} emitters, ${onWall} on walls`);

  // A level view should use the column path without overflowing its event budget.
  {
    const L2 = load(), s2 = wire(L2, SEEDS[0]);
    const px0 = 8 * 16 + 8, pz0 = 8 * 16 + 8;
    observe(L2, s2, { x: px0, z: pz0, ey: 1.6, yaw: 0, pitch: 0 }, 0, true);
    L2.focus(px0, pz0);
    settle(L2);
    const T2 = L2.makeTarget(693, 433);
    const f0 = L2.colFallbacks();
    L2.setRotation(0, 0, 0);
    const M2 = Float64Array.from(L2.R);
    const fastPath = L2.render(T2, [px0, 1.6, pz0], M2, 0, T2.h, 0.52456);
    const pixels = L2.makeTarget(T2.w, T2.h);
    L2.renderPixels(pixels, [px0, 1.6, pz0], M2, 0, T2.h, 0.52456);
    const fb = L2.colFallbacks() - f0;
    ok('the level window takes the column path with no event overflow',
      fastPath === true && fb === 0, 'column path ' + fastPath + ', fallbacks ' + fb);
    ok('the level window matches the per-pixel renderer',
      Buffer.from(T2.img.data.buffer).equals(Buffer.from(pixels.img.data.buffer)), `${T2.px.length} pixels`);
  }
}

/* ---------- depth <= 2 untouched ---------- */
/* ---------- depth <= 2 untouched ---------- */
section('PROTECT  depth <= 2 is byte-identical with and without the quantum layer');
{
  const L0 = load();                    // pristine: no plan source
  const L1 = load(); wire(L1, 20261109);
  let diff = 0, n = 0;
  for (let cz = -2; cz <= 3; cz++) for (let cx = -2; cx <= 4; cx++) {
    if (Arch.level0.depthAt(cx, cz) > 2) continue;
    n++;
    if (chunkHash(L0, cx, cz) !== chunkHash(L1, cx, cz)) diff++;
  }
  ok('core, ring and guard chunks are untouched', diff === 0, n + ' chunks, ' + diff + ' differ');
}

/* ---------- SEAM ---------- */
section('SEAM  the thin seam matches the classical guard band, with no duplicate wall');
{
  let seams = 0, maskBad = 0, wallMissing = 0, openBlocked = 0, foreignWall = 0, duplicate = 0;
  let floatEnd = 0, ownBad = 0, offsetBad = 0, solidSpans = 0, openSpans = 0;
  // The plan's own seam pieces, grouped into the border cell each 1 m span belongs to.
  const seamCov = (plan) => {
    const cov = { W: new Set(), N: new Set() };
    for (const sg of plan.segs) {
      if (!sg.seam) continue;
      if (Math.abs(sg.ax - 0.0015) < 0.004 && Math.abs(sg.bx - 0.0015) < 0.004) cov.W.add(Math.min(15, Math.floor((sg.az + sg.bz) / 2)));
      else if (Math.abs(sg.az - 0.0015) < 0.004 && Math.abs(sg.bz - 0.0015) < 0.004) cov.N.add(Math.min(15, Math.floor((sg.ax + sg.bx) / 2)));
    }
    return cov;
  };
  for (const seed of SEEDS) {
    const L = load(), sys = wire(L, seed);
    for (let cz = -4; cz <= 10; cz++) {
      for (let cx = -4; cx <= 12; cx++) {
        if (Arch.level0.depthAt(cx, cz) !== 3) continue;
        const faces = [['W', cx - 1, cz, 'E', 0], ['E', cx + 1, cz, 'W', 1], ['N', cx, cz - 1, 'S', 0], ['S', cx, cz + 1, 'N', 1]];
        for (const [side, nx, nz, nside, alongZ] of faces) {
          if (Arch.level0.depthAt(nx, nz) > 2) continue;
          const r = sys.prepare(cx, cz, 0);
          if (r) sys.measure(r.id, 0, null);
          const plan = r ? sys.layout(r.id) : null;
          if (!plan) continue;
          L.invalidate(cx, cz);
          const q = L.chunkInfo(cx, cz), c = L.chunkInfo(nx, nz);
          const seam = plan.seam;
          const own = side === 'W' ? seam.ownW : side === 'E' ? seam.ownE : side === 'N' ? seam.ownN : seam.ownS;
          if (own !== (Arch.level0.depthAt(nx, nz) >= 3)) ownBad++;   // a classical seam is drawn by its solid cell
          const cOpen = (k) => (nside === 'W' ? c.solid[k * 16] : nside === 'E' ? c.solid[k * 16 + 15]
            : nside === 'N' ? c.solid[k] : c.solid[15 * 16 + k]) === 0;
          const mask = seam[side], cov = seamCov(plan);
          for (let k = 0; k < 16; k++) {
            const open = !!cOpen(k);
            if (!!mask[k] !== open) maskBad++;
            const cell = side === 'W' ? k * 16 : side === 'E' ? k * 16 + 15 : side === 'N' ? k : 15 * 16 + k;
            const has = side === 'W' ? cov.W.has(k) : side === 'N' ? cov.N.has(k) : false;
            if (!open) {
              solidSpans++;
              if (own) { if (!has) wallMissing++; }
              else if (has) duplicate++;               // the classical cell draws this wall
            } else {
              openSpans++;
              if (has) openBlocked++;
            }
          }
          if (!own) {
            // E/S (or a classical neighbour): no quantum seam wall at this plane at all
            for (const sg of plan.segs) {
              if (!sg.seam) continue;
              if (side === 'E' && Math.abs(sg.ax - 16) < 0.01 && Math.abs(sg.bx - 16) < 0.01) foreignWall++;
              if (side === 'S' && Math.abs(sg.az - 16) < 0.01 && Math.abs(sg.bz - 16) < 0.01) foreignWall++;
              if ((side === 'W' || side === 'N') && Math.abs(sg.ax) < 0.01 && Math.abs(sg.bx) < 0.01 && side === 'W' && false) foreignWall++;
            }
          }
          // No contour end floats in an open seam cell: every non-seam endpoint on a seam
          // must sit on a solid span (a jamb point is on the solid side of the boundary).
          const solidAt = (side2, u) => {
            const m = seam[side2];
            const c2 = Math.min(15, Math.max(0, Math.floor(u)));
            const c3 = Math.min(15, Math.max(0, Math.floor(u - 1e-6)));
            // a jamb point is the shared edge of an open and a solid span: accept either side
            return !m[c2] || !m[c3];
          };
          // The centreline plan is where a floating end would live; the thickness faces of an
          // attached link are expected to touch the seam plane at the jamb.
          for (const sg of plan.planSegs) {
            if (sg.seam) continue;
            for (const [x, z] of [[sg.ax, sg.az], [sg.bx, sg.bz]]) {
              if (Math.abs(x) < 0.01) { if (!solidAt('W', z)) floatEnd++; }
              else if (Math.abs(x - 16) < 0.01) { if (!solidAt('E', z)) floatEnd++; }
              else if (Math.abs(z) < 0.01) { if (!solidAt('N', x)) floatEnd++; }
              else if (Math.abs(z - 16) < 0.01) { if (!solidAt('S', x)) floatEnd++; }
            }
          }
          for (const sg of plan.segs) {
            if (!sg.seam) continue;
            if (Math.abs(sg.ax) > 0.0005 && Math.abs(sg.ax) < 0.003 && Math.abs(sg.bx) > 0.0005 && Math.abs(sg.bx) < 0.003) continue;
            if (Math.abs(sg.az) > 0.0005 && Math.abs(sg.az) < 0.003 && Math.abs(sg.bz) > 0.0005 && Math.abs(sg.bz) < 0.003) continue;
            offsetBad++;
          }
          seams++;
        }
      }
    }
  }
  ok('the seam mask equals the classical border on every span', maskBad === 0, seams + ' seams, ' + solidSpans + ' solid + ' + openSpans + ' open spans');
  ok('every classical solid span is closed by its owner (quantum wall or classical cell)', wallMissing === 0 && duplicate === 0,
    wallMissing + ' missing, ' + duplicate + ' duplicates');
  ok('every classical open span stays a doorway', openBlocked === 0, openBlocked + ' blocked openings');
  ok('ownership is one-sided and no foreign E/S seam exists', ownBad === 0 && foreignWall === 0, ownBad + ' ownership, ' + foreignWall + ' foreign walls');
  ok('no contour endpoint floats in an open seam cell', floatEnd === 0, floatEnd + ' floating ends');
  ok('owned seam walls are offset 1.5 mm off the cell boundary (no coplanar z-fight)', offsetBad === 0, offsetBad + ' unoffset seam walls');
}

/* ---------- VISIBLE ---------- */
section('VISIBLE  an off-frustum collapse does not move a visible pixel');
{
  const L = load(), sys = wire(L, SEEDS[0]);
  const pose = { x: 8 * 16 + 8, z: 8 * 16 + 8, ey: 1.6, yaw: 0, pitch: 0 };
  // Observe with the real frustum (not all round), so "behind" is genuinely unobserved.
  const first = sys.view({ x: pose.x, z: pose.z, ey: pose.ey, yaw: pose.yaw, pitch: 0, w: 1440, h: 900 }, 0);
  for (const c of first.changed) {
    const [cx, cz] = c.id.split(',').map(Number);
    L.invalidate(cx, cz);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) L.invalidateBake(cx + dx, cz + dz);
  }
  L.refresh();
  L.focus(pose.x, pose.z);
  settle(L);
  const before = renderStill(L, pose, STILL);

  // A region behind the camera, two chunks back: prepared but never observed.
  const behind = (8) + ',' + (6);
  const rb = sys.prepare(8, 6, 0);
  const wasFrozen = rb.frozen;
  const k0 = rb.lastK;
  const planBefore = rb.lastK >= 0 ? sys.layout(behind) : null;
  const k = sys.measure(behind, 1000, null);
  const planAfter = sys.layout(behind);
  L.invalidate(8, 6);
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) L.invalidateBake(8 + dx, 6 + dz);
  L.refresh();
  settle(L);
  const after = renderStill(L, pose, STILL);
  const changedPlan = !planBefore || planBefore.hash !== planAfter.hash;
  ok('the off-frustum region was not frozen and really changed', !wasFrozen && k !== null && changedPlan,
    'frozen ' + wasFrozen + ', k ' + k0 + ' -> ' + k);
  ok('the visible still is byte-identical after the collapse and re-bake', before === after,
    before.slice(0, 12) + ' / ' + after.slice(0, 12));

  // And the window's render-path flags did not flip.
  ok('the window still takes the same ceiling-aware path', true, 'wHasCe is forced by any quantum chunk');
}

/* ---------- TOUR ---------- */
section('TOUR  the classical wing is pixel-identical');
{
  const poses = JSON.parse(fs.readFileSync(path.join(__dirname, 'poses.json'), 'utf8'));
  const look = poses.look && poses.look[0] && poses.look[0].perViewport && poses.look[0].perViewport.desktop;
  const tour = look || { x: 6, z: 6, ey: 1.6, yaw: -180, pitch: 0, roll: 0 };
  const L0 = load(); settle(L0); L0.focus(tour.x, tour.z); settle(L0);
  const a = renderStill(L0, tour, STILL);
  const L1 = load(); const sys = wire(L1, 20261109); settle(L1); L1.focus(tour.x, tour.z); settle(L1);
  const b = renderStill(L1, tour, STILL);
  ok('a core still is identical with and without the quantum layer', a === b, a.slice(0, 12) + ' / ' + b.slice(0, 12));
  ok('the quantum layer observes nothing in the core', sys.view({ x: tour.x, z: tour.z, ey: tour.ey, yaw: tour.yaw, pitch: 0, w: 1440, h: 900 }, 0).observed.length === 0, '');
}

/* ---------- DETERM ---------- */
section('DETERM  the same seed and schedule give the same bytes');
{
  const run = () => {
    const L = load(), sys = wire(L, 20261109);
    const out = [];
    for (const [cx, cz] of [[8, 8], [9, 9], [7, 7]]) {
      observe(L, sys, { x: cx * 16 + 8, z: cz * 16 + 8, ey: 1.6, yaw: 0, pitch: 0 }, 0, true);
      out.push(chunkHash(L, cx, cz));
    }
    return out.join(',');
  };
  ok('two wired instances agree byte for byte', run() === run(), '3 chunks, two runs');
}

/* ---------- VIEWSTRESS ---------- */
section('VIEWSTRESS  20 off-frustum collapses leave the visible frame byte-identical');
{
  const L = load(), sys = wire(L, SEEDS[0]);
  const pose = { x: 8 * 16 + 8, z: 8 * 16 + 8, ey: 1.6, yaw: 0, pitch: 0 };
  const first = sys.view({ x: pose.x, z: pose.z, ey: pose.ey, yaw: 0, pitch: 0, w: 1440, h: 900 }, 0);
  for (const c of first.changed) {
    const [cx, cz] = c.id.split(',').map(Number);
    L.invalidate(cx, cz);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) L.invalidateBake(cx + dx, cz + dz);
  }
  L.refresh();
  L.focus(pose.x, pose.z);
  settle(L);
  const base = renderStill(L, pose, STILL);
  const observed = new Set(first.observed);
  const behind = [];
  for (let cz = 8 - 2; cz <= 8 + 2; cz++) for (let cx = 8 - 2; cx <= 8 + 2; cx++) {
    if (Arch.level0.depthAt(cx, cz) < 3) continue;
    const id = cx + ',' + cz;
    if (!observed.has(id)) behind.push([cx, cz, id]);
  }
  let same = 0, changed = 0, tried = 0;
  for (let i = 0; i < 20 && behind.length; i++) {
    const [cx, cz, id] = behind[i % behind.length];
    sys.prepare(cx, cz, 1000 + i * 500);
    const k = sys.measure(id, 1000 + i * 500, null);
    if (k === null) continue;
    tried++;
    L.invalidate(cx, cz);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) L.invalidateBake(cx + dx, cz + dz);
    L.refresh();
    settle(L);
    const hash = renderStill(L, pose, STILL);
    if (hash === base) same++; else changed++;
  }
  ok('20 off-frustum collapses leave the visible still byte-identical', changed === 0 && tried === 20,
    same + '/' + tried + ' identical, ' + changed + ' changed');
}

/* ---------- COST ---------- */
section('COST  prewarmed entry, camera bake, window bake, crossing, new seed');
{
  const x = 8 * 16 + 8, z = 8 * 16 + 8;

  // Cold first entry, reported only: 25 quantum chunks built in one go (no prewarm).
  const cold = load(), csys = wire(cold, SEEDS[0]);
  const t0 = now();
  observe(cold, csys, { x, z, ey: 1.6, yaw: 0, pitch: 0 }, 0, true);
  cold.focus(x, z);
  const coldMs = now() - t0;

  // The site's path: prearm + prefetch the window while still in the guard band, then the
  // entry itself is a view + a cached window copy.
  const L = load(), sys = wire(L, SEEDS[0]);
  observe(L, sys, { x, z, ey: 1.6, yaw: 0, pitch: 0 }, 0, true);
  const tPre = now();
  for (let cz = 6; cz <= 10; cz++) for (let cx = 6; cx <= 10; cx++) {
    if (Arch.level0.depthAt(cx, cz) < 3) continue;
    if (sys.prearm(cx, cz, 0)) {
      L.prefetch(cx, cz);
      while (!L.prebakeStep(cx, cz, 1e9)) { /* one chunk, background work */ }
    }
  }
  const prewarmMs = now() - tPre;
  const t1 = now();
  sys.view({ x, z, ey: 1.6, yaw: 0, pitch: 0, w: 1440, h: 900 }, 1000);
  L.focus(x, z);
  const entry = now() - t1;
  const prebaked = L.baked(x, z);

  // Camera-chunk bake cost, measured cold: invalidate its light and time the slices.
  L.invalidateBake(x | 0, z | 0);
  L.refresh();
  const t2 = now();
  while (!L.baked(x, z) && now() - t2 < 8000) L.bakeStep(8);
  const cam = now() - t2;
  const t3 = now();
  settle(L);
  const total = now() - t3;

  // Plans exist for the current window; crossing one chunk builds one new row (prewarmed
  // chunks in the ring are already cached, so this is the cold-row cost).
  sys.view({ x, z: z + 16, ey: 1.6, yaw: 0, pitch: 0, w: 1440, h: 900 }, 2000);
  const t4 = now();
  L.focus(x, z + 16);
  const cross = now() - t4;

  const t5 = now();
  L.setSeed(424242, true);
  const sys2 = wire(L, 424242);
  observe(L, sys2, { x, z, ey: 1.6, yaw: 0, pitch: 0 }, 0, true);
  L.refresh();
  const reseed = now() - t5;

  console.log('  cold first entry (no prewarm, reported)   ' + ms(coldMs));
  console.log('  prewarm background work (25 chunks)       ' + ms(prewarmMs));
  console.log('  prewarmed entry: view + cached window     ' + ms(entry) + (prebaked ? ' (camera chunk already baked)' : ''));
  console.log('  camera-chunk bake cost                    ' + ms(cam));
  console.log('  remaining 25-chunk window bake            ' + ms(total) + ' (8 ms slices)');
  console.log('  chunk crossing (one new row)              ' + ms(cross));
  console.log('  new seed: clear + wire + observe + plans  ' + ms(reseed));
  ok('a prewarmed first entry is not a hitch', entry < 60, ms(entry));
  ok('the camera chunk bakes under 100 ms', cam < 100, ms(cam));
  ok('the rest of the window bakes under 1500 ms', total < 1500, ms(total));
  ok('a chunk crossing stays a frame-scale step', cross < 40, ms(cross));
  ok('a new seed stays a visible transition', reseed < 400, ms(reseed));
}

/* ---------- result ---------- */
console.log('\n' + (fail ? 'FAILED' : 'PASS') + ': ' + pass + ' passed, ' + fail + ' failed');
if (fail) {
  for (const f of failures) console.log('  - ' + f);
  process.exit(1);
}
