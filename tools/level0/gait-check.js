#!/usr/bin/env node
'use strict';

// The roam body (gait.js) checked frame by frame at 30 fps, without a browser.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const file = path.join(__dirname, '../../shared/gait.js');
const win = {}, mod = {};
vm.compileFunction(fs.readFileSync(file, 'utf8'), ['window', 'module'], { filename: file })(win, mod);
const Gait = win.Gait;

const DT = 1 / 30, ASPECT = 16 / 9, DEG = Math.PI / 180;
const OUT = ['dy', 'side', 'yaw', 'roll', 'nod'];

let passes = 0;
function check(name, ok, detail) {
  if (ok) passes++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
}

// Runs frames through one gait. speed(t) is the forward speed in m/s at time t; each frame
// records the outputs, whether a footfall landed, and the distance walked so far.
function run(g, seconds, { speed = () => 0, lat = () => 0, fast = false, motion = true, impact = () => 0, dt = DT, t0 = 0 } = {}) {
  const i = { dt, moved: 0, fwd: 0, lat: 0, run: fast, impact: 0, motion, aspect: ASPECT };
  const rows = [];
  let dist = 0;
  const n = Math.round(seconds / dt);
  for (let k = 0; k < n; k++) {
    const t = t0 + k * dt, v = speed(t), l = lat(t);
    i.fwd = v; i.lat = l; i.moved = Math.hypot(v, l) * dt; i.impact = impact(t, k);
    dist += i.moved;
    const o = Gait.step(g, i);
    rows.push({ t, dist, step: o.step, dy: o.dy, side: o.side, yaw: o.yaw, roll: o.roll, nod: o.nod, zoom: o.zoom, settled: Gait.settled(g) });
  }
  return rows;
}

const p2p = (rows, k) => Math.max(...rows.map(r => r[k])) - Math.min(...rows.map(r => r[k]));
const zero = r => OUT.every(k => r[k] === 0) && r.zoom === 1;
const falls = rows => rows.filter(r => r.step !== 0);
const spacing = rows => { const f = falls(rows); return f.slice(1).map((r, i) => r.dist - f[i].dist); };

// 1. Footfall spacing.
const walk = run(Gait.create(), 6, { speed: () => 1.6 });
const runRows = run(Gait.create(), 6, { speed: () => 3.2, fast: true });
const walkGap = spacing(walk.filter(r => r.t >= 1)), runGap = spacing(runRows.filter(r => r.t >= 1));
check('footfall spacing: walk 0.72 m, run 0.95 m',
  walkGap.every(d => Math.abs(d - 0.72) <= 0.06) && runGap.every(d => Math.abs(d - 0.95) <= 0.11),
  `walk ${Math.min(...walkGap).toFixed(3)}-${Math.max(...walkGap).toFixed(3)}, run ${Math.min(...runGap).toFixed(3)}-${Math.max(...runGap).toFixed(3)}`);

// 2. The dip lands on the footfall.
let onFoot = true;
for (const rows of [walk, runRows]) {
  rows.forEach((r, i) => {
    if (!r.step || r.t < 1 || i < 4 || i + 4 >= rows.length) return;
    const lo = Math.min(rows[i - 1].dy, r.dy);
    for (let j = i - 4; j <= i + 4; j++) if (rows[j].dy < lo - 1e-12) onFoot = false;
  });
}
check('every footfall is the lowest point of the bob', onFoot);

// 3. Running is a different gait, not a faster clock.
const wS = walk.filter(r => r.t >= 2), rS = runRows.filter(r => r.t >= 2);
const cad = rows => falls(rows).length / (rows.length * DT);
const dyR = p2p(rS, 'dy') / p2p(wS, 'dy'), cadR = cad(rS) / cad(wS), rollR = p2p(rS, 'roll') / p2p(wS, 'roll');
check('run vs walk: height, cadence and roll', dyR >= 1.5 && cadR >= 1.4 && rollR >= 1.5,
  `dy x${dyR.toFixed(2)}, cadence x${cadR.toFixed(2)}, roll x${rollR.toFixed(2)}; walk dy ${(p2p(wS, 'dy') * 100).toFixed(1)} cm`);

// 4. Standing still takes no steps and rests level.
const still = run(Gait.create(), 2);
const g4 = Gait.create();
const w4 = run(g4, 3, { speed: () => 1.6 });
const s4 = run(g4, 2, { t0: 3 });
const settle4 = s4.findIndex(r => r.settled && zero(r));
check('no movement, no steps; a walk settles when it stops',
  falls(still).length === 0 && still.every(zero) && falls(s4).length === 0 && settle4 >= 0 && settle4 * DT <= 0.8 && s4.slice(settle4).every(zero),
  `settled in ${(settle4 * DT).toFixed(2)} s after ${falls(w4).length} steps`);

// 5. Stopping nods the view forward, then rests exactly level.
const g5 = Gait.create();
run(g5, 3, { speed: () => 1.6 });
let v5 = 1.6;
const s5 = run(g5, 2, { speed: () => { const v = v5; v5 *= 1 - DT * 10; return v < 1e-6 ? 0 : v; } });
const dipAt = s5.findIndex(r => r.nod < -0.15);
const nodMax = Math.max(...s5.map(r => Math.abs(r.nod)));
const settle5 = s5.findIndex((r, i) => r.settled && s5.slice(i).every(zero));
check('stopping nods forward and settles level',
  dipAt >= 0 && dipAt * DT <= 0.3 && nodMax <= 1 && settle5 >= 0 && settle5 * DT <= 1.0 && s5[s5.length - 1].zoom === 1,
  `dip at ${(dipAt * DT).toFixed(2)} s, peak ${nodMax.toFixed(2)} deg, settled at ${(settle5 * DT).toFixed(2)} s`);

// 6. A landing dips, recovers and does not bounce.
const s6 = run(Gait.create(), 1.5, { impact: (t, k) => k === 0 ? 3.1 : 0 });
const low = Math.min(...s6.map(r => r.dy)), over = Math.max(...s6.map(r => r.dy));
const late = s6.filter(r => r.t >= 0.7);
check('landing at 3.1 m/s dips and recovers', low >= -0.07 && low <= -0.025 && over <= 0.01 && late.every(r => Math.abs(r.dy) < 1e-3),
  `low ${(low * 100).toFixed(1)} cm, overshoot ${(over * 100).toFixed(2)} cm`);

// 7. Reduced motion: no camera motion, the same footsteps.
const seq = t => t < 3 ? 1.6 : t < 6 ? 3.2 : 0;
const on7 = run(Gait.create(), 8, { speed: seq, fast: true });
const off7 = run(Gait.create(), 8, { speed: seq, fast: true, motion: false });
check('motion off: level camera, same footfalls', off7.every(zero) && falls(off7).length === falls(on7).length && falls(on7).length > 0,
  `${falls(off7).length} footfalls`);

// 8. The overscan zoom always covers the rolled frame.
const strafe = run(Gait.create(), 4, { lat: () => 2.2 });
let covered = true;
for (const r of [...walk, ...runRows, ...strafe]) {
  const a = Math.abs(r.roll) * DEG;
  if (r.zoom < Math.cos(a) + Math.sin(a) * ASPECT - 1e-12) covered = false;
}
check('zoom covers the roll on every frame', covered);

// 9. Extreme frame times stay finite; dt 0 is identity.
let finite = true;
for (const dt of [0.1, 0.001, 0]) {
  const g = Gait.create();
  const rows = run(g, dt ? 2 : 0, { speed: () => 3.2, fast: true, dt: dt || DT });
  const o = Gait.step(g, { dt, moved: dt * 3.2, fwd: 3.2, lat: 0, run: true, impact: 5, motion: true, aspect: ASPECT });
  rows.push({ ...o });
  if (!rows.every(r => OUT.every(k => Number.isFinite(r[k])) && Number.isFinite(r.zoom))) finite = false;
  if (dt === 0 && !(OUT.every(k => o[k] === 0) && o.zoom === 1 && o.step === 0)) finite = false;
}
check('finite at dt 0.1, 0.001 and 0; identity at dt 0', finite);

console.log(`PASS ${passes}/9`);
if (passes !== 9) process.exitCode = 1;
