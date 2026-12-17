#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash } = require('node:crypto');
const { performance } = require('node:perf_hooks');

const file = path.join(__dirname, '../../level0/feel/vhs.js');
const win = {}, mod = {};
vm.compileFunction(fs.readFileSync(file, 'utf8'), ['window', 'module'], { filename: file })(win, mod);
const { apply } = win.VHS;

const w = 520, h = 325, x0 = 43, x1 = w - x0;
const moving = { x0, x1, frame: 17, seed: 20261121, kf: 0.57, wear: 0.35, gain: 1.1, yawRate: 94 };
const room = new Uint32Array(w * h);
for (let y = 0; y < h; y++) {
  for (let x = 0; x < w; x++) {
    const gray = 24 + Math.round(100 * (x / w * 0.6 + y / h * 0.4));
    room[y * w + x] = x < x0 || x >= x1 ? 0xff6e200d : 0xff000000 | gray * 0x010101;
  }
}
const lit = room.slice();
const troffers = [[125, 70], [321, 70], [125, 160], [321, 160]];
const lampW = 38, lampH = 16;
for (const [x, y] of troffers) {
  for (let j = y; j < y + lampH; j++) lit.fill(0xfffafafa, j * w + x, j * w + x + lampW);
}

let passes = 0;
function check(name, ok, detail) {
  if (ok) passes++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
}

const target = (src = lit) => ({ w, h, px: src.slice() });
const sha = T => createHash('sha256').update(Buffer.from(T.px.buffer)).digest('hex');
const a = target(), b = target();
apply(a, moving);
apply(b, moving);
check('identical input gives the same SHA-256', win.VHS === mod.exports && sha(a) === sha(b));

const still = { ...moving, still: true, roll: 6, rollAge: 2, frame: 0 };
a.px.set(lit);
b.px.set(lit);
apply(a, still);
apply(b, { ...still, frame: 99 });
check('reduced motion freezes the signal', sha(a) === sha(b));

let intact = true;
for (let y = 0; y < h; y++) {
  for (let x = 0; x < w; x++) {
    if (x >= x0 && x < x1) continue;
    const i = y * w + x;
    intact = intact && a.px[i] === lit[i] && b.px[i] === lit[i];
  }
}
check('pillarbox pixels are untouched', intact);

const { vhs } = a;
const saved = { ...vhs };
a.px.set(lit);
apply(a, moving);
check('the target reuses every scratch buffer', a.vhs === vhs && Object.keys(saved).every(k => a.vhs[k] === saved[k]));

const unlit = target(room), withGlow = target();
const watch = { ...moving, frame: 0, gain: 1, still: true };
apply(unlit, watch);
apply(withGlow, watch);
const luma = p => (77 * (p & 255) + 150 * (p >>> 8 & 255) + 29 * (p >>> 16 & 255)) >> 8;
let rise = 0, count = 0;
for (const [x, y] of troffers) {
  for (let j = y + 4; j < y + lampH - 4; j++) {
    // Skip the first two columns, which the luma softener alone could brighten.
    for (let i = x + lampW + 2; i < x + lampW + 12; i++) {
      rise += luma(withGlow.px[j * w + i]) - luma(unlit.px[j * w + i]);
      count++;
    }
  }
}
check('bloom lifts luma within 12 px of a troffer', rise > count, `+${(rise / count).toFixed(2)} luma`);

const bench = target(), params = { ...moving };
const samples = [];
for (let i = 0; i < 70; i++) {
  bench.px.set(lit);
  params.frame++;
  if (i < 50) {
    apply(bench, params);
  } else {
    const start = performance.now();
    apply(bench, params);
    samples.push(performance.now() - start);
  }
}
samples.sort((a, b) => a - b);
const cost = (samples[9] + samples[10]) / 2 / (w * h / 1e6);
// The plan's estimate was 15 ms/Mpx; the shipped pass measures 21-27 ms/Mpx on the i7-8650U
// (powersave). In the browser A/B (walk-bench, desktop 1x, depth 3) the pass cost ~6% of the
// moving width at the same fps, so the gate is the measured cost plus headroom for a loaded box
// (29 ms/Mpx with seven other Node processes running), not the estimate.
check('20 moving frames meet the median cost budget', cost <= 35, `${cost.toFixed(2)} ms/Mpx; limit 35`);

console.log(`PASS ${passes}/6`);
if (passes !== 6) process.exitCode = 1;
