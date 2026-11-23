#!/usr/bin/env node
/* Surface-contract fixture: the column fast path and the per-pixel volume tracer must return
 * the same surface (class and distance) for one cell's ceiling/floor change with a thin wall in
 * the SAME cell. This is the consumer-visible bug where a wall behind a lowered ceiling was
 * drawn by one path and the ceiling by the other.
 *
 *   node tools/level0/surface-check.js [--root DIR]
 *
 * The fixture writes one chunk directly (border walls, one open interior, a 5 m ceiling on one
 * half and 2.6 m on the other, a 0.25 m-thick wall segment standing just inside the dropped
 * half, and a raised floor step on another band). Both renderers are run at four camera
 * attitudes through their public API; differing pixels above a small edge tolerance fail.
 */
'use strict';

const path = require('node:path');
const { ROOT, loadRenderer: compileRenderer, requireArch } = require('../lib/engine.js');

class ImageData {
  constructor(w, h) { this.width = w; this.height = h; this.data = new Uint8ClampedArray(w * h * 4); }
}

function loadRenderer(root) {
  const win = {};
  const arch = requireArch(root);
  if (arch) win.Arch = arch;
  compileRenderer(root, ['window', 'ImageData', 'performance'], [win, ImageData, performance]);
  const L = win.Level0;
  for (const m of ['chunkInfo', 'focus', 'makeTarget', 'render', 'renderPixels', 'setRotation', 'floorAt', 'ceilAt']) {
    if (!L || typeof L[m] !== 'function') throw new Error(`Missing Level0.${m}`);
  }
  return L;
}

const W = 300, H = 200, KF = 0.5245, CX = 40, CZ = 40, CS = 16;

function install(L) {
  const ch = L.chunkInfo(CX, CZ);
  for (const name of ['solid', 'lamp', 'vari', 'ce', 'fl', 'segN', 'seg']) {
    if (!ch[name]) throw new Error(`chunkInfo.${name} is missing`);
  }
  ch.ce.fill(2.6); ch.fl.fill(0); ch.dark.fill(0); ch.lamp.fill(0); ch.segN.fill(0); ch.seg.fill(0);
  // The fixture is a flat world: a generated chunk may carry a slope piece's planes, so clear
  // the gradients too (the renderer dispatches slope windows to the general plane path).
  ch.flGx.fill(0); ch.flGz.fill(0); ch.ceGx.fill(0); ch.ceGz.fill(0);
  for (let z = 0; z < CS; z++) for (let x = 0; x < CS; x++) ch.solid[z * CS + x] = x === 0 || z === 0 || x === CS - 1 || z === CS - 1 ? 1 : 0;
  // Ceiling drops from 5.0 m to 2.6 m at z = 8; the wall segment sits inside the low half.
  for (let z = 0; z < CS; z++) for (let x = 0; x < CS; x++) if (z < 8) ch.ce[z * CS + x] = 5.0;
  for (let x = 2; x < 14; x++) {
    const k = 9 * CS + x;
    ch.segN[k] = 1;
    const o = k * (ch.seg.length / (CS * CS));
    ch.seg[o] = 0; ch.seg[o + 1] = 0.5; ch.seg[o + 2] = 1; ch.seg[o + 3] = 0.5;
  }
  // A raised floor band behind the wall, so the riser/plane logic is exercised too.
  for (let z = 12; z < 15; z++) for (let x = 3; x < 13; x++) ch.fl[z * CS + x] = 1.0;
  L.focus(CX * CS + 8, CZ * CS + 7.5);
  return { eye: [CX * CS + 8, 1.6, CZ * CS + 7.5] };
}

function draw(L, eye, kind, yaw, pitch, roll, lens = 0) {
  const T = L.makeTarget(W, H);
  L.setRotation(yaw, pitch, roll);
  const M = Float64Array.from(L.R);
  if (kind === 'fast') L.render(T, eye, M, 0, T.h, KF, lens);
  else L.renderPixels(T, eye, M, 0, T.h, KF, lens);
  return T.img.data;
}

function main() {
  const args = process.argv.slice(2);
  let root = ROOT;
  if (args[0] === '--root' && args[1]) root = path.resolve(args[1]);
  else if (args.length) throw new Error('unknown argument ' + args[0]);
  const L = loadRenderer(root);
  const { eye } = install(L);
  const cases = [
    ['level', 0, 0, 0], ['yaw180', 180, 0, 0], ['pitched', 180, -20, 0], ['rolled', 30, 10, 12],
    // An off-centre lens (the roam nod): the column path must match the per-pixel tracer.
    ['lensUp', 0, 0, 0, 0.04], ['lensDown', 180, 0, 0, -0.04],
  ];
  let worst = 0;
  const rows = [];
  for (const [name, yaw, pitch, roll, lens] of cases) {
    const a = draw(L, eye, 'fast', yaw, pitch, roll, lens);
    const b = draw(L, eye, 'pixels', yaw, pitch, roll, lens);
    let n = 0;
    for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n++;
    rows.push({ name, diff: n, of: W * H });
    worst = Math.max(worst, n);
  }
  process.stdout.write(JSON.stringify({ ok: worst <= 20, worst, tolerance: 20, rows }, null, 1) + '\n');
  if (worst > 20) process.exitCode = 1;
}

try { main(); } catch (e) { process.stderr.write(String(e.stack || e) + '\n'); process.exit(2); }
