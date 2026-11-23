#!/usr/bin/env node
/* Evidence stills for the procedural furniture. Node only, no dependencies.
 *
 *   node tools/level0/prop-shots.js [--out DIR]
 *
 * Renders the real renderer (render.js) against the real model (quantum.js), at deep
 * chunks that carry the requested template. Writes PNGs plus a manifest; no DOM, no
 * server. The camera is chosen from free cells with a wall-only sight line to the piece;
 * ceiling pieces are pitched up, floor pieces down, so the subject is in frame.
 *
 * Subjects: half-sunk chair, couch homothety, wall desk/cabinet, ceiling chair and floated
 * table, phone 390 x 844, and a furniture-free room for contrast.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { ROOT, loadRenderer, requireQuantum, requireArch } = require('../lib/engine.js');
const Q = requireQuantum();

const outArg = process.argv.indexOf('--out');
const OUT = outArg > 0 ? path.resolve(process.argv[outArg + 1]) : '/tmp/prop-shots';
fs.mkdirSync(OUT, { recursive: true });

class ImageData {
  constructor(w, h) { this.width = w; this.height = h; this.data = new Uint8ClampedArray(w * h * 4); }
}
function load() {
  const win = { Arch: requireArch() };
  loadRenderer(ROOT, ['window', 'ImageData', 'performance', 'Map'], [win, ImageData, performance, Map]);
  return win.Level0;
}
function png(w, h, rgba) {
  const crc = (b) => {
    let c = ~0;
    for (let i = 0; i < b.length; i++) { c ^= b[i]; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; }
    return (~c) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function frameSize(device) {
  const w = device === 'phone' ? 390 : 960, h = device === 'phone' ? 844 : 640;
  const f = 0.5 * Math.sqrt(w * h) / Math.tan(37 * Math.PI / 180);
  return { w, h, kf: f / w };
}
function mkSys(L, seed) {
  const sys = Q.create({ seed, edgeOf: (cx, cz, side) => L.edgeFor(cx, cz, side), far: 52 });
  L.setPlanSource((cx, cz) => sys.layout(cx + ',' + cz));
  return sys;
}
function find(L, seed, kind, depths) {
  const sys = mkSys(L, seed);
  let best = null, bestArea = -1;
  for (let cz = 2; cz <= 12; cz++) {
    for (let cx = 2; cx <= 12; cx++) {
      if (!depths.includes(L.depthOf(cx, cz))) continue;
      const r = sys.prepare(cx, cz, 0);
      if (!r) continue;
      sys.measure(r.id, 0, null);
      const plan = sys.layout(r.id);
      if (!plan) continue;
      const prop = plan.props && plan.props.find((p) => p.kind === kind);
      if (!prop) continue;
      // Prefer the largest room: a camera can stand back far enough to frame the piece.
      const cell = Math.min(15, Math.floor(prop.z)) * 16 + Math.min(15, Math.floor(prop.x));
      let area = 0;
      for (const room of plan.rooms || []) if (room.ids && room.ids.includes(cell)) area = Math.max(area, room.cells);
      if (area > bestArea) { bestArea = area; best = { sys, cx, cz, plan, prop, area }; }
    }
  }
  return best;
}
function findEmpty(L, seed, depth) {
  const sys = mkSys(L, seed);
  for (let cz = 2; cz <= 12; cz++) {
    for (let cx = 2; cx <= 12; cx++) {
      if (L.depthOf(cx, cz) !== depth) continue;
      const r = sys.prepare(cx, cz, 0);
      if (!r) continue;
      sys.measure(r.id, 0, null);
      const plan = sys.layout(r.id);
      if (!plan || (plan.props && plan.props.length)) continue;
      const room = (plan.rooms || []).find((rm) => rm.cells >= 20);
      if (room) return { sys, cx, cz, plan, room };
    }
  }
  return null;
}
// Wall-only clear line in chunk-local coordinates.
function wallClear(plan, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  for (let t = 0.04; t < 1; t += 0.04) {
    const x = ax + dx * t, z = az + dz * t;
    const ix = Math.floor(x), iz = Math.floor(z);
    if (ix < 0 || iz < 0 || ix >= 16 || iz >= 16) return false;
    if (plan.solid[iz * 16 + ix]) return false;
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
    if (Math.hypot(qx, qz) < 0.18) return false;
  }
  return true;
}
function wallDistPoint(plan, x, z) {
  let best = 99;
  for (const s of plan.segs) {
    const ex = s.bx - s.ax, ez = s.bz - s.az, l2 = ex * ex + ez * ez;
    let t = l2 > 1e-12 ? ((x - s.ax) * ex + (z - s.az) * ez) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = Math.hypot(x - (s.ax + ex * t), z - (s.az + ez * t));
    if (d < best) best = d;
  }
  return best;
}
// Choose a camera for one prop. Returns a pose and the distance used.
function shoot(L, seed, cx, cz, plan, prop, device) {
  const wp = { x: cx * 16 + prop.x, z: cz * 16 + prop.z };
  const ceil = L.ceilAt(wp.x, wp.z);
  // Measure the piece's footprint so the camera frames all of it.
  let span = 0.6, fx0 = 1e9, fx1 = -1e9, fz0 = 1e9, fz1 = -1e9;
  for (const b of prop.boxes) {
    const yy = Math.max(b.y0, Math.min(b.y1, 0.9));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const qx = b.lx - b.kx * yy + sx * b.hx, qz = b.lz - b.kz * yy + sz * b.hz;
      const ca = Math.cos(prop.yaw), sa = Math.sin(prop.yaw);
      const wx = wp.x + ca * qx - sa * qz, wz = wp.z + sa * qx + ca * qz;
      span = Math.max(span, Math.hypot(wx - wp.x, wz - wp.z) * 2);
      if (wx < fx0) fx0 = wx; if (wx > fx1) fx1 = wx;
      if (wz < fz0) fz0 = wz; if (wz > fz1) fz1 = wz;
    }
  }
  const wall = /^wall-/.test(prop.kind);
  const inward = [-Math.sin(prop.yaw), Math.cos(prop.yaw)];
  const across = [Math.sin(prop.yaw), -Math.cos(prop.yaw)];
  const aimX = wall ? wp.x + inward[0] * 0.45 : (fx0 + fx1) / 2;
  const aimZ = wall ? wp.z + inward[1] * 0.45 : (fz0 + fz1) / 2;
  const dists = [];
  const base = Math.max(2.1, Math.min(7.5, span * 1.5));
  for (const k of [1, 1.25, 0.85, 1.6, 2.0]) dists.push(base * k);
  const dirs = [];
  if (wall) dirs.push(inward);
  if (prop.kind === 'couch-chain') dirs.push(inward, across);
  for (let i = 0; i < 28; i++) {
    const a = i / 28 * Math.PI * 2;
    dirs.push([Math.sin(a), Math.cos(a)]);
  }
  let best = null, bestScore = -1;
  for (const d of dists) {
    for (const [ux, uz] of dirs) {
      const x = wp.x + ux * d, z = wp.z + uz * d;
      if (L.isSolid(x, z)) continue;
      // Stand in the open, and keep a 1.2 m band around the aim point wall-free: this is
      // what stops a foreground wall from covering half the subject.
      const camOpen = wallDistPoint(plan, x - cx * 16, z - cz * 16);
      if (camOpen < 1.5) continue;
      const adx = aimX - x, adz = aimZ - z, ad = Math.hypot(adx, adz) || 1;
      const px = -adz / ad, pz = adx / ad;
      const aLx = aimX - cx * 16, aLz = aimZ - cz * 16;
      const frontDot = -((adx / ad) * inward[0] + (adz / ad) * inward[1]);
      if (frontDot < 0.25) continue;   // shoot the furniture, not its back
      let clear = true;
      for (const off of [-0.6, 0, 0.6]) {
        if (!wallClear(plan, x - cx * 16, z - cz * 16, aLx + px * off, aLz + pz * off)) { clear = false; break; }
      }
      if (!clear) continue;
      const yaw = Math.atan2(aimX - x, aimZ - z) * 180 / Math.PI;
      const fxA = L.floorAt(aimX, aimZ);
      const targetY = prop.kind === 'ceiling-chair' ? ceil - 0.75
        : prop.kind === 'float-table' ? 1.55
          : prop.kind === 'sunk-chair' ? fxA + 0.35
            : fxA + 0.75;
      const ey = L.floorAt(x, z) + 1.6;
      const pitch = Math.atan2(targetY - ey, ad) * 180 / Math.PI;
      let score = Math.min(camOpen, 2.2) - Math.abs(d - base) * 0.05;
      const dot = ux * inward[0] + uz * inward[1];
      if (wall && dot > 0.8) score += 0.35;
      if (prop.kind === 'couch-chain' && Math.abs(dot) < 0.3) score += 0.35;
      if (score > bestScore) { bestScore = score; best = { x, z, yaw, pitch, ey, d }; }
    }
  }
  // Room scan: a camera well inside the same room, not merely a point on a circle around
  // the prop. This is what keeps a foreground wall out of half the frame.
  const propCell = Math.min(15, Math.floor(prop.z)) * 16 + Math.min(15, Math.floor(prop.x));
  const room = (plan.rooms || []).find((rm) => rm.ids && rm.ids.includes(propCell));
  if (room) {
    for (const cell of room.ids) {
      const lx = (cell % 16) + 0.5, lz = ((cell / 16) | 0) + 0.5;
      const x = cx * 16 + lx, z = cz * 16 + lz;
      const d = Math.hypot(aimX - x, aimZ - z);
      if (d < 1.8 || d > 7.5) continue;
      const camOpen = wallDistPoint(plan, lx, lz);
      if (camOpen < 1.6) continue;
      const adx = aimX - x, adz = aimZ - z, ad = Math.hypot(adx, adz) || 1;
      const px = -adz / ad, pz = adx / ad;
      const aLx = aimX - cx * 16, aLz = aimZ - cz * 16;
      const frontDot = -((adx / ad) * inward[0] + (adz / ad) * inward[1]);
      if (frontDot < 0.25) continue;
      let clear = true;
      for (const off of [-0.6, 0, 0.6]) if (!wallClear(plan, lx, lz, aLx + px * off, aLz + pz * off)) { clear = false; break; }
      if (!clear) continue;
      const yaw = Math.atan2(aimX - x, aimZ - z) * 180 / Math.PI;
      const fxA = L.floorAt(aimX, aimZ);
      const targetY = prop.kind === 'ceiling-chair' ? ceil - 0.75
        : prop.kind === 'float-table' ? 1.55
          : prop.kind === 'sunk-chair' ? fxA + 0.35
            : fxA + 0.75;
      const ey = L.floorAt(x, z) + 1.6;
      const pitch = Math.atan2(targetY - ey, ad) * 180 / Math.PI;
      const ux = (aimX - x) / ad, uz = (aimZ - z) / ad;
      const inwardDot = ux * inward[0] + uz * inward[1];
      let score = Math.min(camOpen, 2.4) + 0.2 - Math.abs(d - base) * 0.03;
      if (wall && inwardDot > 0.8) score += 0.35;
      if (prop.kind === 'couch-chain' && Math.abs(inwardDot) < 0.3) score += 0.35;
      if (score > bestScore) { bestScore = score; best = { x, z, yaw, pitch, ey, d }; }
    }
  }
  if (best) return best;
  // Last resort: the most open direction at a short distance.
  let fall = { x: wp.x, z: wp.z + 2.4, yaw: 180, pitch: 0, ey: 1.6, d: 2.4 }, fs = -1;
  for (const d of [2.0, 2.6, 3.2]) for (const [ux, uz] of dirs) {
    const x = wp.x + ux * d, z = wp.z + uz * d;
    if (L.isSolid(x, z)) continue;
    const o = wallDistPoint(plan, x - cx * 16, z - cz * 16);
    if (o > fs) { fs = o; fall = { x, z, yaw: Math.atan2(wp.x - x, wp.z - z) * 180 / Math.PI, pitch: 0, ey: L.floorAt(x, z) + 1.6, d }; }
  }
  return fall;
}
function render(L, pose, size) {
  L.focus(pose.x, pose.z);
  for (let i = 0; i < 4000 && (L.bakeStep(1e9) & 1); i++);
  if (L.bakeStep(0) & 1) throw new Error('bake did not settle');
  const T = L.makeTarget(size.w, size.h);
  L.setRotation(pose.yaw, pose.pitch, 0);
  const M = Float64Array.from(L.R);
  L.render(T, [pose.x, pose.ey, pose.z], M, 0, size.h, size.kf);
  return T.img.data;
}
function shot(L, spec, size, name, manifest) {
  L.setSeed(spec.seed, true);
  const f = find(L, spec.seed, spec.kind, [spec.depth, 3, 4, 5, 6, 7, 8]);
  if (!f) { console.log('missing ' + spec.kind + ' seed ' + spec.seed + ' depth ' + spec.depth); return; }
  // Wire a fresh renderer to the model instance that produced the found plan, and collapse
  // its 5 x 5 neighbourhood, so the captured bytes show exactly the sampled architecture.
  for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
    const rr = f.sys.prepare(f.cx + dx, f.cz + dz, 0);
    if (rr && rr.lastK < 0) f.sys.measure(rr.id, 0, null);
  }
  const L2 = load();
  L2.setSeed(spec.seed);
  L2.setPlanSource((a, b) => f.sys.layout(a + ',' + b));
  const plan = f.plan;
  const prop = f.prop;
  L2.focus(f.cx * 16 + 8, f.cz * 16 + 8);
  for (let i = 0; i < 4000 && (L2.bakeStep(1e9) & 1); i++);
  const pose = shoot(L2, spec.seed, f.cx, f.cz, plan, prop);
  const data = render(L2, pose, size);
  const file = path.join(OUT, name + '.png');
  fs.writeFileSync(file, png(size.w, size.h, data));
  manifest.push({ name, file, seed: spec.seed, depth: L2.depthOf(f.cx, f.cz), chunk: f.cx + ',' + f.cz,
    kind: prop.kind, boxes: prop.boxes.length, device: spec.device || 'desktop', size: [size.w, size.h],
    camera: { x: +pose.x.toFixed(2), z: +pose.z.toFixed(2), yaw: +pose.yaw.toFixed(1), pitch: +pose.pitch.toFixed(1) },
    propsInWindow: L2.windowProps().count });
  console.log('wrote ' + name + '  ' + prop.kind + '  ' + f.cx + ',' + f.cz + ' depth ' + L2.depthOf(f.cx, f.cz) +
    '  ' + size.w + 'x' + size.h + '  boxes ' + prop.boxes.length + '  window ' + L2.windowProps().count);
}

const L = load();
const manifest = [];
const desktop = frameSize('desktop'), phone = frameSize('phone');

shot(L, { seed: 20261109, kind: 'sunk-chair', depth: 5 }, desktop, 's1-seed20261109-d5-sunk-chair', manifest);
shot(L, { seed: 1, kind: 'couch-chain', depth: 4 }, desktop, 's2-seed1-d4-couch-chain', manifest);
shot(L, { seed: 42, kind: 'wall-desk', depth: 6 }, desktop, 's3-seed42-d6-wall-desk', manifest);
shot(L, { seed: 20261109, kind: 'echo-cabinet', depth: 4 }, desktop, 's4-seed20261109-d4-echo-cabinet', manifest);
shot(L, { seed: 1, kind: 'ceiling-chair', depth: 5 }, desktop, 's5-seed1-d5-ceiling-chair', manifest);
shot(L, { seed: 42, kind: 'float-table', depth: 5 }, desktop, 's6-seed42-d5-float-table', manifest);
shot(L, { seed: 20261109, kind: 'wall-sofa', depth: 6 }, desktop, 's7-seed20261109-d6-wall-sofa', manifest);
shot(L, { seed: 1, kind: 'sunk-chair', depth: 4, device: 'phone' }, phone, 's8-seed1-d4-sunk-chair-phone', manifest);
shot(L, { seed: 42, kind: 'stacked-chairs', depth: 4 }, desktop, 's9-seed42-d4-stacked-chairs', manifest);
// A furniture-free room for contrast.
{
  L.setSeed(20261109, true);
  const f = findEmpty(L, 20261109, 5);
  if (f) {
    const L2 = load();
    L2.setSeed(20261109);
    const sys = mkSys(L2, 20261109);
    const r = sys.prepare(f.cx, f.cz, 0); sys.measure(r.id, 0, null);
    const plan = sys.layout(r.id);
    const room = (plan.rooms || []).find((rm) => rm.cells >= 20);
    // Stand at the room's most open cell and look at its farthest cell: an empty room,
    // framed by its own walls, not by a wall one metre from the lens.
    let cam = null, camD = -1, far = null, farD = -1;
    for (const c of room.ids) {
      const lx = c % 16 + 0.5, lz = ((c / 16) | 0) + 0.5;
      let dmin = 99;
      for (const s of plan.segs) {
        const ex = s.bx - s.ax, ez = s.bz - s.az, l2 = ex * ex + ez * ez;
        let t = l2 > 1e-12 ? ((lx - s.ax) * ex + (lz - s.az) * ez) / l2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        dmin = Math.min(dmin, Math.hypot(lx - (s.ax + ex * t), lz - (s.az + ez * t)));
      }
      if (dmin > camD) { camD = dmin; cam = { lx, lz }; }
    }
    for (const c of room.ids) {
      const lx = c % 16 + 0.5, lz = ((c / 16) | 0) + 0.5;
      const d = Math.hypot(lx - cam.lx, lz - cam.lz);
      if (d > farD && wallClear(plan, cam.lx, cam.lz, lx, lz)) { farD = d; far = { lx, lz }; }
    }
    const wx = f.cx * 16 + cam.lx, wz = f.cz * 16 + cam.lz;
    const yaw = far ? Math.atan2(far.lx - cam.lx, far.lz - cam.lz) * 180 / Math.PI : 0;
    const pose = { x: wx, z: wz, yaw, pitch: 0, ey: L2.floorAt(wx, wz) + 1.6 };
    const size = desktop;
    const data = render(L2, pose, size);
    const file = path.join(OUT, 's0-seed20261109-d5-no-props.png');
    fs.writeFileSync(file, png(size.w, size.h, data));
    manifest.push({ name: 'no-props', file, seed: 20261109, depth: 5, chunk: f.cx + ',' + f.cz,
      kind: '(none)', boxes: 0, device: 'desktop', size: [size.w, size.h],
      camera: { x: +pose.x.toFixed(2), z: +pose.z.toFixed(2), yaw: +pose.yaw.toFixed(1), pitch: 0 },
      propsInWindow: L2.windowProps().count });
    console.log('wrote s0-no-props  room ' + f.cx + ',' + f.cz + ' window ' + L2.windowProps().count);
  }
}
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n');
console.log('manifest ' + path.join(OUT, 'manifest.json'));
