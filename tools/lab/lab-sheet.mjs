#!/usr/bin/env node
// Plan sheet of the /?lab building: node tools/lab/lab-sheet.mjs --seed N [--out /tmp/lab-sheet]
// writes plan-<seed>.png, a 4 px/m top-down of the 9 x 9 cells around the spawn at epoch 0:
//   zone fill (neutral grey before the site plan has zones) over the cell's solid mass (dark grey),
//   datum as a diagonal hatch (+ warm, - cool),
//   spine and finger lanes in light tones (corridor rooms before the site plan has lanes),
//   mezzanine decks hatched, walls black with openings as gaps, the cell grid dotted blue,
//   building boundaries red (2 px), lamps (yellow on, orange dim, grey dead), magenta crosses
//   on rooms with anomalies, and each cell's depth.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { requireArch } = require('../lib/engine.js');
globalThis.Arch = requireArch();
const Arch = globalThis.Arch;
const { png, paint, FONT } = require('../level0/map-sheet.js');
const { createGen } = await import('../../lab/planner/gen.js');
const { layoutCell } = await import('../../lab/scene/layout.js');

const PX = 4, HALF = 4, TOP = 24;
const ZONE_RGB = {
  common: [168, 150, 92], white: [176, 178, 172], clinical: [120, 162, 150], domestic: [170, 128, 104],
  hotel: [140, 96, 92], pool: [96, 150, 182], service: [112, 110, 104], dark: [100, 96, 112],
};
const SOLID = [44, 44, 44];
const NEUTRAL = [92, 92, 88];
const PROGRAMS = new Set(['audience', 'roomInRoom']);

function args(argv) {
  const o = { seed: 19961123, out: '/tmp/lab-sheet' };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--help') { console.log('Usage: node tools/lab/lab-sheet.mjs --seed N [--out DIR]'); process.exit(0); }
    if (flag !== '--seed' && flag !== '--out') throw new Error('unknown option ' + flag);
    const v = argv[++i];
    if (!v || v.startsWith('--')) throw new Error(flag + ' requires a value');
    if (flag === '--out') o.out = v;
    else {
      o.seed = Number(v);
      if (!Number.isSafeInteger(o.seed) || o.seed <= 0 || o.seed > 0xffffffff) throw new Error('--seed requires a positive 32-bit integer');
    }
  }
  return o;
}

const { seed, out } = args(process.argv.slice(2));
const gen = createGen(seed);
const depthOf = gen.depthOf || ((i, j) => 3 + Math.floor(Math.max(Math.abs(i), Math.abs(j)) / 2));
const siteOf = (i, j) => (gen.siteOf ? gen.siteOf(i, j) : { cluster: Arch.clusterOf(i, j, seed) });
const toggles = new Map();
const toggle = (k) => { let t = toggles.get(k); if (!t) toggles.set(k, t = { key: k, on: false }); return t; };
const cells = [];
for (let j = -HALF; j <= HALF; j++) for (let i = -HALF; i <= HALF; i++) cells.push({ C: layoutCell(gen, i, j, 0, toggle), S: siteOf(i, j), depth: depthOf(i, j) });

const X0 = gen.cellRect(-HALF, 0).x0, Z0 = gen.cellRect(0, -HALF).z0;
const X1 = gen.cellRect(HALF, 0).x1, Z1 = gen.cellRect(0, HALF).z1;
const img = { width: Math.ceil((X1 - X0) * PX), height: Math.ceil((Z1 - Z0) * PX) + TOP };
img.data = new Uint8ClampedArray(img.width * img.height * 4);
const px = (x) => Math.round((x - X0) * PX), pz = (z) => Math.round((z - Z0) * PX) + TOP;
const get = (x, y) => { const k = (y * img.width + x) * 4; return [img.data[k], img.data[k + 1], img.data[k + 2]]; };
function blend(x, y, rgb, t) {
  if (x < 0 || y < TOP || x >= img.width || y >= img.height) return;
  const c = get(x, y);
  paint(img, x, y, c[0] + (rgb[0] - c[0]) * t, c[1] + (rgb[1] - c[1]) * t, c[2] + (rgb[2] - c[2]) * t);
}
function rect(r, fn) {
  for (let y = Math.max(TOP, pz(r.z0)); y < Math.min(img.height, pz(r.z1)); y++) for (let x = Math.max(0, px(r.x0)); x < Math.min(img.width, px(r.x1)); x++) fn(x, y);
}
function text(x, y, s, scale, rgb) {
  for (const c of s.toUpperCase()) {
    const g = FONT[c];
    if (g) for (let j = 0; j < 7; j++) {
      const row = parseInt(g[j], 32);
      for (let i = 0; i < 5; i++) if (row & (16 >> i)) {
        for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) paint(img, x + i * scale + dx, y + j * scale + dy, ...rgb);
      }
    }
    x += 6 * scale;
  }
}
const anomalies = (rm) => new Set([...(rm.odd ? rm.odd.split('+') : []), ...(rm.pal && rm.pal.odd ? [rm.pal.odd] : [])].filter((n) => n && !PROGRAMS.has(n))).size;

// Background and title.
for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) paint(img, x, y, 21, 21, 21);
const missing = [];
if (!gen.siteOf) missing.push('NO SITE PLAN');
else if (!cells.some(({ S }) => S.zone)) missing.push('NO ZONES');
text(6, 6, `LAB ${seed}  9X9 CELLS  4PX-M  EPOCH 0  ${missing.join('  ')}`, 2, [240, 240, 240]);

// Solid mass, zone fill, datum hatch, circulation tones.
for (const { C, S } of cells) {
  const base = (S.zone && ZONE_RGB[S.zone]) || NEUTRAL;
  rect(C.P.cell, (x, y) => paint(img, x, y, ...SOLID));
  for (const rm of C.rooms) {
    rect(rm, (x, y) => paint(img, x, y, ...base));
    const y0 = rm.y0 || 0;
    if (y0) rect(rm, (x, y) => { if (((x - y) % 7 + 7) % 7 < 2) blend(x, y, y0 > 0 ? [255, 140, 40] : [40, 110, 255], 0.7); });
    if (!S.lanes && rm.kind === 'corridor') rect(rm, (x, y) => blend(x, y, [255, 255, 255], 0.35));
  }
  if (S.lanes) {
    const r = C.P.cell, ax = S.spine.alongX;
    if ((S.role === 'spine' || S.role === 'core') && S.lanes.spine) {
      const b = S.lanes.spine;
      rect(ax ? { x0: r.x0, x1: r.x1, z0: b.a, z1: b.b } : { x0: b.a, x1: b.b, z0: r.z0, z1: r.z1 }, (x, y) => blend(x, y, [255, 255, 255], 0.45));
    }
    if (S.role === 'wing' && S.lanes.finger) {
      const b = S.lanes.finger;
      rect(ax ? { x0: b.a, x1: b.b, z0: r.z0, z1: r.z1 } : { x0: r.x0, x1: r.x1, z0: b.a, z1: b.b }, (x, y) => blend(x, y, [255, 255, 230], 0.3));
    }
  }
  for (const d of C.P.decks || []) rect(d, (x, y) => { if ((x + y) % 6 === 0) paint(img, x, y, 245, 245, 245); });
}

// Walls with openings as gaps.
for (const { C } of cells) for (const rm of C.rooms) for (const s of ['N', 'S', 'W', 'E']) {
  const along = s === 'N' || s === 'S';
  const lo = along ? rm.x0 : rm.z0, hi = along ? rm.x1 : rm.z1, at = s === 'N' ? rm.z0 : s === 'S' ? rm.z1 : s === 'W' ? rm.x0 : rm.x1;
  const ops = rm.open[s];
  for (let u = Math.round(lo * PX); u <= Math.round(hi * PX); u++) {
    const w = u / PX;
    if (ops.some((op) => w > op.a + 0.05 && w < op.b - 0.05)) continue;
    if (along) paint(img, px(w), Math.min(pz(at), img.height - 1), 0, 0, 0); else paint(img, Math.min(px(at), img.width - 1), pz(w), 0, 0, 0);
  }
}

// Cell grid (dotted blue) and building boundaries (red, 2 px).
const byKey = new Map(cells.map((c) => [c.C.key, c]));
for (const { C, S } of cells) {
  const r = C.P.cell;
  for (let x = px(r.x0); x < px(r.x1); x += 3) paint(img, x, pz(r.z0), 70, 130, 255);
  for (let y = pz(r.z0); y < pz(r.z1); y += 3) paint(img, px(r.x0), y, 70, 130, 255);
  const E = byKey.get((C.i + 1) + ',' + C.j), D = byKey.get(C.i + ',' + (C.j + 1));
  if (E && E.S.cluster.id !== S.cluster.id) for (let y = pz(r.z0); y <= pz(r.z1); y++) for (const dx of [-1, 0]) paint(img, px(r.x1) + dx, y, 230, 30, 30);
  if (D && D.S.cluster.id !== S.cluster.id) for (let x = px(r.x0); x <= px(r.x1); x++) for (const dy of [-1, 0]) paint(img, x, pz(r.z1) + dy, 230, 30, 30);
}

// Lamps, anomalies, depth captions.
for (const { C, depth } of cells) {
  for (const L of C.lamps) {
    const rgb = L.mode === 'off' ? [44, 44, 44] : L.mode === 'bad' ? [235, 125, 35] : [255, 228, 90];
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) paint(img, px(L.x) + dx, pz(L.z) + dy, ...rgb);
  }
  for (const rm of C.rooms) {
    if (!anomalies(rm)) continue;
    const cx = px((rm.x0 + rm.x1) / 2), cy = pz((rm.z0 + rm.z1) / 2);
    for (let k = -4; k <= 4; k++) for (const t of [0, 1]) { paint(img, cx + k, cy + k + t, 255, 0, 255); paint(img, cx + k, cy - k + t, 255, 0, 255); }
  }
  const r = C.P.cell;
  text(px(r.x0) + 4, pz(r.z0) + 4, 'D' + depth, 2, [255, 255, 255]);
}

fs.mkdirSync(out, { recursive: true });
const file = path.join(out, `plan-${seed}.png`);
fs.writeFileSync(file, png(img.width, img.height, img.data));
console.log(`wrote ${file} (${img.width}x${img.height})${missing.length ? '; ' + missing.join(', ').toLowerCase() + ': zone, lane and datum layers skipped' : ''}`);
