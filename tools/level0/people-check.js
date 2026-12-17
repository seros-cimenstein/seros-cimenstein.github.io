#!/usr/bin/env node
'use strict';

// People's walk and run (shared/stride.js) checked at 30 fps, without a browser: the same
// seed walks the same, feet stay put while planted, the legs reach them, a sober walker
// walks straight, a drunk one drifts and stumbles but never falls, a run leaves the ground,
// and nobody walks through a wall. Every recipe is posed through Figure.place as well.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load(rel, key) {
  const file = path.join(__dirname, '../../shared', rel);
  const win = {}, mod = {};
  vm.compileFunction(fs.readFileSync(file, 'utf8'), ['window', 'module'], { filename: file })(win, mod);
  return win[key];
}
const Figure = load('figure.js', 'Figure');
const Stride = load('stride.js', 'Stride');
const Ragdoll = load('ragdoll.js', 'Ragdoll');

const DT = 1 / 30;
const N = Stride.NAMES, FT = [N.indexOf('ftR'), N.indexOf('ftL')], AN = [N.indexOf('anR'), N.indexOf('anL')];
const KN = [N.indexOf('knR'), N.indexOf('knL')], HIP = [N.indexOf('hipR'), N.indexOf('hipL')];

let passes = 0, fails = 0;
function check(name, ok, detail) {
  if (ok) passes++; else fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
}
const fmt = (v, d = 3) => (+v).toFixed(d);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// Body-local point j of the pose, in world x/z.
function world(w, j, out) {
  const P = w.pose.pos, c = Math.cos(w.yaw), s = Math.sin(w.yaw), lx = P[j * 3], lz = P[j * 3 + 2];
  out[0] = w.x + lx * c + lz * s; out[1] = P[j * 3 + 1]; out[2] = w.z - lx * s + lz * c;
  return out;
}

// Walks one walker for `seconds`, recording what the checks need.
function walk({ recipe = Figure.SLEEPER, seed = 1, T = 0.85, speed = 1.1, run = 0, seconds = 60, goal = 0, solid = null, push = null } = {}) {
  const w = Stride.create(recipe, seed, T);
  Stride.reset(w, 0, 0, 0);
  const inp = { speed, run, goal, solid, push };
  const r = { w, slide: 0, reach: 0, fell: 0, flight: 0, double: 0, frames: 0, turns: [], track: [], wall: 0, bone: 0, arm: 0 };
  const out = {}, armShapes = recipe.shapes.map((s, i) => (/^(sh|el|wr|ha)[RL]$/.test(s[0]) ? i : -1)).filter((i) => i >= 0);
  const prev = [[0, 0, 0], [0, 0, 0]], cur = [0, 0, 0], ank = [0, 0, 0];
  const wasDown = [false, false], sup = [[NaN, NaN], [NaN, NaN]];
  const n = Math.round(seconds / DT);
  for (let k = 0; k < n; k++) {
    Stride.step(w, DT, inp);
    r.frames++;
    if (w.footfall) r.turns.push(w.turn);
    r.track.push(w.x, w.z, w.yaw);
    for (let s = 0; s < 2; s++) {
      const f = w.feet[s];
      world(w, FT[s], cur);
      // A ball that stayed planted across the frame: down both times, same support point.
      if (f.down && wasDown[s] && f.x === sup[s][0] && f.z === sup[s][1]) r.slide = Math.max(r.slide, Math.hypot(cur[0] - prev[s][0], cur[2] - prev[s][2]));
      wasDown[s] = f.down; sup[s][0] = f.x; sup[s][1] = f.z;
      prev[s][0] = cur[0]; prev[s][1] = cur[1]; prev[s][2] = cur[2];
      // The ankle the foot wants, against the ankle the leg reached.
      const P = w.pose.pos, R = w.pose.rot, rest = w.rest, a = AN[s], b = FT[s], q = b * 9;
      const ox = rest[a * 3] - rest[b * 3], oy = rest[a * 3 + 1] - rest[b * 3 + 1], oz = rest[a * 3 + 2] - rest[b * 3 + 2];
      ank[0] = P[b * 3] + R[q] * ox + R[q + 1] * oy + R[q + 2] * oz;
      ank[1] = P[b * 3 + 1] + R[q + 3] * ox + R[q + 4] * oy + R[q + 5] * oz;
      ank[2] = P[b * 3 + 2] + R[q + 6] * ox + R[q + 7] * oy + R[q + 8] * oz;
      if (f.down) r.reach = Math.max(r.reach, Math.hypot(ank[0] - P[a * 3], ank[1] - P[a * 3 + 1], ank[2] - P[a * 3 + 2]));
      // Bone lengths held by the IK.
      const d1 = Math.hypot(P[KN[s] * 3] - P[HIP[s] * 3], P[KN[s] * 3 + 1] - P[HIP[s] * 3 + 1], P[KN[s] * 3 + 2] - P[HIP[s] * 3 + 2]);
      const d2 = Math.hypot(P[a * 3] - P[KN[s] * 3], P[a * 3 + 1] - P[KN[s] * 3 + 1], P[a * 3 + 2] - P[KN[s] * 3 + 2]);
      r.bone = Math.max(r.bone, Math.abs(d1 - w.L1[s]), Math.abs(d2 - w.L2[s]));
    }
    const a = w.feet[0].down, b = w.feet[1].down;
    if (!a && !b) r.flight++;
    if (a && b) r.double++;
    const fs0 = w.feet[w.stance];
    if (fs0.down) r.fell = Math.max(r.fell, Math.hypot(w.x - w.sx, w.z - w.sz));
    if (solid) for (let s = 0; s < 2; s++) if (solid(w.feet[s].x, w.feet[s].z) || solid(w.x, w.z)) r.wall++;
    // Arms: every arm shape's ends, grown by their radius and the fur, stay out of the walls.
    if (solid) {
      Figure.place(recipe, w.x, 0, w.z, w.yawDeg, out, w.pose);
      const P = out.prims;
      let hit = false;
      for (const i of armShapes) {
        for (let e = 0; e < 2 && !hit; e++) {
          const k = i * Figure.STRIDE, x = P[k + e * 3], z = P[k + e * 3 + 2], rad = P[k + 6 + e] + 0.023;
          hit = solid(x + rad, z) || solid(x - rad, z) || solid(x, z + rad) || solid(x, z - rad) ||
            solid(x + rad * 0.7, z + rad * 0.7) || solid(x - rad * 0.7, z + rad * 0.7) || solid(x + rad * 0.7, z - rad * 0.7) || solid(x - rad * 0.7, z - rad * 0.7);
        }
        if (hit) break;
      }
      if (hit) r.arm++;
    }
  }
  r.dist = Math.hypot(w.x, w.z);
  r.speed = r.dist / seconds;
  return r;
}
const sd = (a) => { const m = a.reduce((s, v) => s + v, 0) / a.length; return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length); };

// Same seed, same walk; another seed, another walk.
{
  const a = walk({ seed: 7, seconds: 20 }), b = walk({ seed: 7, seconds: 20 }), c = walk({ seed: 8, seconds: 20 });
  const same = a.track.every((v, i) => v === b.track[i]);
  let diff = 0;
  for (let i = 0; i < a.track.length; i++) diff = Math.max(diff, Math.abs(a.track[i] - c.track[i]));
  check('same seed walks the same', same);
  check('another seed walks differently', diff > 0.3, `max apart ${fmt(diff, 2)}`);
}

// Score the short support, the next catch, and the following two landings separately.
// A label alone isn't enough: measure the escaping capture point and the actual arm response.
{
  const traces = (seed) => {
    const w = Stride.create(Figure.SLEEPER, seed, 0.85), inp = { speed: 1.1, run: 0, goal: 0 };
    Stride.reset(w, 0, 0, 0);
    const events = [], widths = [];
    let e, acceleration = 0;
    for (let i = 0; i < 26 * 60; i++) {
      const was = w.balance, vx = w.vx, vz = w.vz;
      Stride.step(w, 1 / 60, inp);
      acceleration = Math.max(acceleration, 60 * Math.hypot(w.vx - vx, w.vz - vz));
      const f = w.feet[w.stance], o = w.feet[1 - w.stance];
      const ex = w.x + w.vx / w.omega - f.x, ez = w.z + w.vz / w.omega - f.z;
      const error = ex * w.tripX + ez * w.tripZ;
      const width = Math.abs((f.x - o.x) * Math.cos(w.yaw) - (f.z - o.z) * Math.sin(w.yaw));
      if (was === 'settle' && w.footfall && e) {
        e.landed++;
        if (e.landed === 2) {
          e.restArm = w.flail[e.arm]; e.restLean = w.lurch; events.push(e); e = null;
        }
      }
      if (w.footfall && was === 'steady' && !w.stumbleNow) widths.push(width);
      if (w.stumbleNow) e = { arm: w.tripArm, t: w.t, early: w.flail[w.tripArm], late: 0, lift: 0, landed: 0 };
      if (!e) continue;
      if (w.balance === 'trip') e.lift = Math.max(e.lift, o.h);
      if (was === 'trip' && w.balance === 'catch') e.escape = error;
      if (w.balance === 'catch') e.late = Math.max(e.late, w.flail[e.arm] - w.flail[1 - e.arm]);
      if (w.catchNow) Object.assign(e, { caught: error, width, fell: w.fallNow });
    }
    return { events, widths, acceleration };
  };
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  const runs = [1, 2, 7, 8].map(traces);
  const events = runs.flatMap(r => r.events).filter(e => !e.fell);
  const catchWidth = mean(events.map(e => e.width)), walkWidth = mean(runs.flatMap(r => r.widths));
  check('stumble replay keeps the same discrete supports; different seeds choose both sides',
    JSON.stringify(runs[2]) === JSON.stringify(traces(7)) && new Set(events.map(e => e.arm)).size === 2);
  check('catch comes out wider than ordinary walking', catchWidth > walkWidth + 0.035,
    `${fmt(catchWidth, 2)} m vs ${fmt(walkWidth, 2)} m`);
  const accel = Math.max(...runs.map(r => r.acceleration));
  check('no horizontal speed snap in open-carpet recoveries', accel < 8, `${fmt(accel, 2)} m/s²`);
}

for (const [who, recipe] of [['Sleeper', Figure.SLEEPER], ['Şeref', Figure.SEREF]]) {
  for (const [label, T] of [['sober', 0.15], ['drunk', 0.85]]) {
    const stats = { slide: 0, reach: 0, bone: 0, fell: 0, turns: [], steps: 0, stumbles: 0, speed: 0, dbl: 0 };
    for (let seed = 1; seed <= 4; seed++) {
      const r = walk({ recipe, seed, T, speed: 1.1, seconds: 60 });
      stats.slide = Math.max(stats.slide, r.slide); stats.reach = Math.max(stats.reach, r.reach);
      stats.bone = Math.max(stats.bone, r.bone); stats.fell = Math.max(stats.fell, r.fell);
      stats.turns.push(...r.turns.slice(4)); stats.steps += r.w.steps; stats.stumbles += r.w.stumbles;
      stats.speed += r.speed / 4; stats.dbl += r.double / r.frames / 4;
    }
    const tag = `${who} ${label} walk`;
    const turnSd = sd(stats.turns), rate = stats.stumbles / stats.steps;
    check(`${tag}: planted balls stay put`, stats.slide <= 0.01, `slide ${fmt(stats.slide * 100, 2)} cm`);
    check(`${tag}: legs reach the planted ankles`, stats.reach <= 0.02, `${fmt(stats.reach * 100, 2)} cm`);
    check(`${tag}: bones keep their length`, stats.bone <= 0.002, `${fmt(stats.bone * 1000, 2)} mm`);
    check(`${tag}: never falls`, stats.fell < 0.6, `COM ${fmt(stats.fell, 2)} m off the foot`);
    check(`${tag}: both feet down a while each step`, stats.dbl > 0.05, `${fmt(stats.dbl * 100, 1)}% of frames`);
    if (label === 'sober') {
      check(`${tag}: walks straight`, turnSd < 0.04, `heading σ ${fmt(turnSd)} rad/step`);
      check(`${tag}: never stumbles`, stats.stumbles === 0, `${stats.stumbles} in ${stats.steps} steps`);
      check(`${tag}: holds his speed`, Math.abs(stats.speed - 1.1) < 0.25, `${fmt(stats.speed, 2)} m/s`);
    } else {
      check(`${tag}: drifts step to step`, turnSd >= 0.08 && turnSd <= 0.35, `heading σ ${fmt(turnSd)} rad/step`);
      check(`${tag}: stumbles now and then`, rate >= 0.06 && rate <= 0.2, `${stats.stumbles}/${stats.steps} = ${fmt(rate)}`);
      check(`${tag}: gets somewhere`, stats.speed > 0.5, `${fmt(stats.speed, 2)} m/s from the start`);
    }
  }
}

// Running leaves the ground; a drunk run staggers but stays up.
for (const T of [0.15, 0.85]) {
  const r = walk({ T, speed: 3.2, run: 1, seconds: 30, seed: 3 });
  check(`run at T ${T}: flight phase`, r.flight / r.frames > 0.08, `${fmt(r.flight / r.frames * 100, 1)}% of frames airborne`);
  check(`run at T ${T}: never falls`, r.fell < 0.8, `COM ${fmt(r.fell, 2)} m off the foot`);
  check(`run at T ${T}: legs reach the planted ankles`, r.reach <= 0.02, `${fmt(r.reach * 100, 2)} cm`);
}

// Walls two ways: solid() point samples alone, and push() (a circle pushed out of the walls,
// as Level 0 gives for its wall slabs) alongside solid().
const modes = (solid, push) => [['solid', solid, null], ['push', solid, push]];

// A 1.6 m corridor along +z: neither the body, a foot nor an arm enters the walls.
{
  const solid = (x) => Math.abs(x) > 0.8;
  const push = (x, z, r) => [clamp(x, -0.8 + r, 0.8 - r), z];
  for (const [mode, sol, pu] of modes(solid, push)) {
    let wall = 0, arm = 0, far = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const r = walk({ seed, T: 0.85, speed: 1.1, seconds: 40, solid: sol, push: pu });
      wall += r.wall; arm += r.arm; far = Math.max(far, r.w.z);
    }
    check(`drunk in a corridor (${mode}): stays out of the walls`, wall === 0, `${wall} frames in a wall`);
    check(`drunk in a corridor (${mode}): arms stay out of the walls`, arm === 0, `${arm} frames with an arm in a wall`);
    check(`drunk in a corridor (${mode}): gets down it`, far > 15, `furthest ${fmt(far, 1)} m`);
  }
}

// A 3 m room, walked into its walls over and over (goal straight at one, then the next):
// swinging and flailing arms never go into a wall ahead, beside or in a corner.
{
  const solid = (x, z) => Math.abs(x) > 1.5 || Math.abs(z) > 1.5;
  const push = (x, z, r) => [clamp(x, -1.5 + r, 1.5 - r), clamp(z, -1.5 + r, 1.5 - r)];
  for (const [mode, sol, pu] of modes(solid, push)) {
    let arm = 0, frames = 0;
    for (let seed = 1; seed <= 6; seed++) {
      for (const goal of [0, 0.8, 2.4, -1.9]) {
        const r = walk({ seed, T: 0.85, speed: 1.1, seconds: 12, solid: sol, goal, push: pu });
        arm += r.arm; frames += r.frames;
      }
    }
    check(`drunk in a small room (${mode}): arms stay out of the walls`, arm === 0, `${arm} of ${frames} frames with an arm in a wall`);
  }
}

// Figure.place takes the pose: every shape point finite, the head frame follows the head.
{
  const r = walk({ seconds: 5 }), out = {};
  Figure.place(Figure.SLEEPER, r.w.x, 0, r.w.z, r.w.yawDeg, out, r.w.pose);
  const ok = Array.from(out.prims.subarray(0, out.n * Figure.STRIDE)).every(Number.isFinite) && Array.from(out.xf.subarray(0, out.n * Figure.XF)).every(Number.isFinite);
  const head = world(r.w, Stride.NAMES.indexOf('head'), [0, 0, 0]);
  const off = Math.hypot(out.frame[6] - head[0], out.frame[7] - head[1], out.frame[8] - head[2]);
  check('posed place: finite shapes and frames', ok);
  check('posed place: head frame on the posed head', off < 1e-9, `${off.toExponential(1)} m`);
  const rest = {};
  Figure.place(Figure.SLEEPER, 0, 0, 0, 0, rest);
  const w0 = Stride.create(Figure.SLEEPER, 1, 0.15); Stride.reset(w0, 0, 0, 0);
  const posed = Figure.place(Figure.SLEEPER, 0, 0, 0, 0, {}, w0.pose);
  let dev = 0;
  for (let i = 0; i < rest.n; i++) for (const o of [0, 1, 2, 3, 4, 5]) dev = Math.max(dev, Math.abs(rest.prims[i * 9 + o] - posed.prims[i * 9 + o]));
  // Soft knees and elbows move points a few cm; a mis-wired joint would move them decimetres.
  check('standing pose stays close to the rest stand', dev < 0.10, `max ${fmt(dev * 100, 1)} cm`);
}

// Limbs out of each other: every drawn shape of a leg, an arm, the trunk and head, against
// every shape of another part (legs against each other and the trunk, arms against the trunk,
// legs, head and the other arm, head against the trunk and limbs), sunk no deeper than they
// sit standing, plus a tolerance for plush on plush.
const LIMB = (() => {
  const R = Figure.SLEEPER, S = Figure.STRIDE;
  const part = (n) => (/^(hip|kn|an|ft)R$/.test(n) ? 'legR' : /^(hip|kn|an|ft)L$/.test(n) ? 'legL'
    : /^(sh|el|wr|ha)R$/.test(n) ? 'armR' : /^(sh|el|wr|ha)L$/.test(n) ? 'armL'
    : /^(head|neck)$/.test(n) ? 'head' : 'trunk');
  const g = R.shapes.map((s) => (part(s[0]) === 'trunk' ? part(s[2]) : part(s[0])));
  const pairs = [];
  for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
    if (g[i] === g[j]) continue;
    const legs = (g[i] === 'legR' && g[j] === 'legL') || (g[i] === 'legL' && g[j] === 'legR') ? 1 : 0;
    pairs.push(i, j, legs);
  }
  // How far shapes i and j sink into each other (radii less the distance; sampled along i).
  function sink(P, i, j) {
    const a = i * S, b = j * S;
    const dx = P[b + 3] - P[b], dy = P[b + 4] - P[b + 1], dz = P[b + 5] - P[b + 2], L = dx * dx + dy * dy + dz * dz || 1;
    let best = -1;
    for (let k = 0; k <= 10; k++) {
      const u = k / 10, px = P[a] + (P[a + 3] - P[a]) * u, py = P[a + 1] + (P[a + 4] - P[a + 1]) * u, pz = P[a + 2] + (P[a + 5] - P[a + 2]) * u;
      const v = clamp(((px - P[b]) * dx + (py - P[b + 1]) * dy + (pz - P[b + 2]) * dz) / L, 0, 1);
      const d = Math.hypot(px - P[b] - dx * v, py - P[b + 1] - dy * v, pz - P[b + 2] - dz * v);
      best = Math.max(best, P[a + 6] + (P[a + 7] - P[a + 6]) * u + P[b + 6] + (P[b + 7] - P[b + 6]) * v - d);
    }
    return best;
  }
  const w0 = Stride.create(R, 1, 0.85);
  Stride.reset(w0, 0, 0, 0);
  const out = {};
  Figure.place(R, 0, 0, 0, 0, out, w0.pose);
  const base = [];
  for (let p = 0; p < pairs.length; p += 3) base.push(Math.max(0, sink(out.prims, pairs[p], pairs[p + 1])));
  // Deepest sink beyond standing: legs against each other, any pair, optionally arms against legs.
  return (prims, worst) => {
    for (let p = 0, q = 0; p < pairs.length; p += 3, q++) {
      const e = sink(prims, pairs[p], pairs[p + 1]) - base[q];
      if (pairs[p + 2] && e > worst[0]) worst[0] = e;
      if (e > worst[1]) worst[1] = e;
      if (worst.length > 2 && e > worst[2]) {
        const a = g[pairs[p]], b = g[pairs[p + 1]];
        if ((a.startsWith('arm') && b.startsWith('leg')) || (a.startsWith('leg') && b.startsWith('arm'))) worst[2] = e;
      }
    }
  };
})();
{
  for (const run of [0, 1]) {
    const worst = [0, 0], out = {};
    for (let seed = 1; seed <= 4; seed++) {
      const w = Stride.create(Figure.SLEEPER, seed, 0.85);
      Stride.reset(w, 0, 0, 0);
      const inp = { speed: 1.0, run, goal: 0 };
      for (let k = 0; k < 900; k++) {
        inp.goal = 1.5 * Math.sin(k / 200 + seed);   // weaving, so turns cross his feet too
        Stride.step(w, DT, inp);
        LIMB(Figure.place(Figure.SLEEPER, w.x, 0, w.z, w.yawDeg, out, w.pose).prims, worst);
      }
    }
    const tag = run ? 'drunk run' : 'drunk walk';
    check(`${tag}: legs never pass through each other (≤ 3 cm past standing)`, worst[0] < 0.03, `${fmt(worst[0] * 100, 1)} cm`);
    check(`${tag}: no limb sinks into another (≤ 3 cm past standing)`, worst[1] < 0.03, `${fmt(worst[1] * 100, 1)} cm`);
  }
}

// The live Sleeper uses the active body, not the Stride cases above. Exercise each
// mood for 15 seconds, including a right angle, a reversal and an external shove.
{
  const carpet = {
    ground(x, y, z, out) { out[0] = 0; out[1] = 2.6; },
    push(x, y, z) { return [x, z]; },
  };
  // Reconstruct the mass centre from the solved pose, not the controller's
  // delayed estimate. A planted heel/toe has zero inverse mass in the
  // constraint solver but still contributes 1.5/1 kg to body momentum.
  const directions = Array.from({ length: 32 }, (_, i) => [Math.cos(i * Math.PI / 16), Math.sin(i * Math.PI / 16)]);
  let frames = 0, over = 0, high = 0, reversals = 0, longest = 0, wide = 0, unload = 0;
  function support(r, history) {
    const { P, im, wk: k } = r;
    let x = 0, z = 0, mass = 0;
    for (let j = 0; j < im.length; j++) {
      const m = im[j] ? 1 / im[j] : AN.includes(j) ? 1.5 : 1;
      x += m * P[j * 3]; z += m * P[j * 3 + 2]; mass += m;
    }
    x /= mass; z /= mass;
    // Support function of the planted sole hull: heel, ball and toe cap.
    const feet = [];
    for (const sd of [0, 1]) if (k.down[sd]) {
      const a = 3 * AN[sd], dx = P[a + 3] - P[a], dz = P[a + 5] - P[a + 2], len = Math.hypot(dx, dz);
      for (const [u, w] of [[-0.015, 0.048], [len - 0.01, 0.048], [len + 0.052, 0.031]]) {
        feet.push([P[a] + u * dx / len, P[a + 2] + u * dz / len, w]);
      }
    }
    function gap(c, s, px, pz) {
      let edge = -Infinity;
      for (const [a, b, width] of feet) edge = Math.max(edge, a * c + b * s + width);
      return px * c + pz * s - edge;
    }
    frames++;
    let outside = 0, head = 0;
    for (const [c, s] of directions) {
      outside = Math.max(outside, gap(c, s, x, z));
      head = Math.max(head, gap(c, s, P[12], P[14]));
    }
    if (outside > 0.2) over++;
    if (outside > 0.2 && head > 0.4) high++;
    const c = Math.cos(k.yaw), s = -Math.sin(k.yaw);
    const dist = Math.max(gap(c, s, x, z), gap(-c, -s, x, z));
    if (dist > 0.1) wide++;
    history.run = dist > 0.1 ? history.run + 1 : 0;
    longest = Math.max(longest, history.run);
    const single = feet.length === 3;
    if (single && !history.single) unload = Math.max(unload, dist);
    if (!single || history.st !== k.st) history.points.length = 0;
    history.st = k.st; history.single = single;
    const points = history.points;
    points.push({ x, z });
    if (points.length > 7) points.shift();
    // Two successive 100 ms velocity samples, on the same world axis.
    if (single && points.length === 7 && dist > 0.06) {
      const sign = gap(c, s, x, z) > 0 ? 1 : -1;
      const pos = p => (p.x * c + p.z * s) * sign;
      if (pos(points[3]) - pos(points[0]) > 0.01 && pos(points[6]) - pos(points[3]) < -0.01 &&
        points.every(p => gap(c * sign, s * sign, p.x, p.z) > 0.06)) reversals++;
    }
  }
  const worst = [0, 0, 0], out = {}, speeds = [0.2, 0.4, 0.7, 1.3];
  let upright = true, slide = 0, drop = 0, raised = 0, contacts = 0, saves = 0, error = 0;
  for (const seed of [318, 1579, 9326]) {
    const r = Ragdoll.create(Figure.SLEEPER, seed);
    Ragdoll.walk(r, 0, 0, 0, 0);
    const k = r.wk, P = r.P, prev = P.slice();
    const history = { points: [], run: 0 };
    for (const [index, speed] of speeds.entries()) {
      const goal = [0, Math.PI / 2, -Math.PI / 2, 0][index];
      let x, z, shove = -1, saved = false;
      for (let i = 0; i < 450; i++) {
        if (i === 120) { x = r.x; z = r.z; }
        const stance = k.st;
        prev.set(P);
        if (index === 1 && i > 210 && shove < 0 && k.swing && k.u < 0.15) {
          // Change free-joint velocity, not controller flags or random draws.
          for (let j = 0; j < r.im.length; j++) if (r.im[j]) r.Q[j * 3 + 2] -= 1 / 120;
          shove = i;
        }
        Ragdoll.step(r, DT, carpet, { speed, goal });
        if (shove >= 0 && i - shove < 12 && k.catchNow) saved = true;
        upright &&= P[1] > 0.6 && P[13] > 1 && P.every(Number.isFinite) && k.down[k.st];
        const a = AN[stance] * 3;
        slide = Math.max(slide, Math.hypot(P[a] - prev[a], P[a + 2] - prev[a + 2]));
        if (k.footfall) {
          const ankle = AN[k.st] * 3 + 1;
          contacts++;
          if (P[ankle + 3] > 0.052 && Math.abs(P[ankle] - 0.11) < 1e-6) raised++;
          drop = Math.max(drop, prev[ankle] - P[ankle]);
        }
        support(r, history);
        if (speed <= 0.4) LIMB(Figure.place(Figure.SLEEPER, r.x, r.y, r.z, 0, out, r.pose).prims, worst);
      }
      if (saved) saves++;
      const progress = ((r.x - x) * Math.sin(goal) + (r.z - z) * Math.cos(goal)) / 11;
      check(`active ${seed}: follows ${speed} m/s after turning`, Math.abs(progress - speed) < Math.max(0.1, 0.3 * speed), fmt(progress));
      error = Math.max(error, Math.acos(Math.cos(k.yaw - goal)));
    }
  }
  check('active: catch lateral momentum with another foot before reversing',
    !reversals && longest < 15 && wide < 0.08 * frames && unload < 0.24,
    `${reversals} airborne reversals, ${wide}/${frames} outside 10 cm, longest ${fmt(longest * DT)} s, unload ${fmt(unload)} m`);
  check('active: limit unsupported COM and head travel through turns',
    over < 0.08 * frames && high < 0.02 * frames,
    `${over}/${frames} COM over 20 cm beyond the sole hull, ${high} with head over 40 cm`);
  check('active: stays upright and turns around', upright && error < 0.5, `max heading error ${fmt(error)} rad`);
  check('active: responds to unexpected momentum with a recovery step', saves === 3, `${saves}/3`);
  check('active: planted heels stay put', slide < 1e-6, `${fmt(slide * 100)} cm`);
  check('active: lands heel first without dropping', contacts > 200 && raised === contacts && drop < 0.012,
    `${raised}/${contacts}, max drop ${fmt(drop * 100)} cm`);
  check('active: slow legs stay clear through turns', worst[0] < 0.03, `${fmt(worst[0] * 100)} cm past standing`);
  check('active: swinging hands and arms clear the legs', worst[2] < 0.03, `${fmt(worst[2] * 100)} cm past standing`);

  // Mirror a free-body impulse across the same stance. A useful reach
  // moves the opposite hand away from the chest while limiting trunk drift;
  // an arm pointing out after the body has tipped doesn't earn a recovery.
  let offset = 0, residual = 0, opposed = 0, pushes = 0;
  for (const speed of [0, 0.2, 0.4, 0.6]) for (const seed of [173, 854, 2603]) {
    const start = Ragdoll.create(Figure.SLEEPER, seed);
    Ragdoll.walk(start, 0, 0, 0, 0);
    const input = { speed, goal: 0 }, dt = 1 / 120;
    for (let i = 0; i < 42; i++) Ragdoll.step(start, dt, carpet, input);
    for (const sign of [-1, 1]) {
      const r = structuredClone(start), P = r.P, hand = sign > 0 ? 36 : 24;
      for (let j = 0; j < r.im.length; j++) if (r.im[j]) r.Q[j * 3] -= sign * 0.9 * dt;
      let peak = 0, reach = 0;
      for (let i = 0; i < 120; i++) {
        Ragdoll.step(r, dt, carpet, input);
        peak = Math.max(peak, sign * (P[6] - P[0]));
        if (i < 90) reach = Math.max(reach, sign * (P[6] - P[hand]));
        if (i >= 60) residual += Math.abs(P[6] - P[0]) / 60;
      }
      pushes++;
      offset += peak;
      if (reach > 0.45) opposed++;
    }
  }
  check('active: opposite arm counters a shove and the chest comes back over the hips',
    opposed >= pushes * 0.65 && offset / pushes < 0.145 && residual / pushes < 0.085,
    `${opposed}/${pushes} reaches, mean peak ${fmt(offset / pushes)} m, last half-second ${fmt(residual / pushes)} m`);

  // Same pose, ground, noise and intent. Change only free-joint velocity.
  // A small nudge should rarely need a high hand. A second shove in the
  // opposite direction can reverse the reach before either arm settles.
  {
    let nudges = 0, saves = 0, swaps = 0, trials = 0;
    for (const speed of [0.2, 0.4]) for (let seed = 812; seed < 818; seed++) {
      const start = Ragdoll.create(Figure.SLEEPER, seed), input = { speed, goal: 0 };
      Ragdoll.walk(start, 0, 0, 0, 0);
      for (let i = 0; i < 75 + seed % 8; i++) Ragdoll.step(start, 1 / 120, carpet, input);
      trials++;
      for (const mode of ['light', 'hard', 'reverse']) {
        const r = structuredClone(start), P = r.P;
        function shove(v) {
          for (let j = 0; j < r.im.length; j++) if (r.im[j]) r.Q[3 * j] -= v / 120;
        }
        shove(mode === 'light' ? 0.18 : 0.95);
        let high = false;
        for (let i = 0; i < 30; i++) {
          if (mode === 'reverse' && i === 12) shove(-1.42);
          Ragdoll.step(r, DT, carpet, input);
          const left = P[37] - P[28], right = P[25] - P[16];
          if (left > -0.32 && left > right + 0.18) high = true;
          if (!high) continue;
          if (mode === 'light') { nudges++; break; }
          if (mode === 'hard') { saves++; break; }
          if (Math.max(left, right) < -0.45) break;
          if (i > 12 && right > -0.32 && right > left + 0.12) { swaps++; break; }
        }
      }
    }
    check('active: measured balance loss controls the reach across changes in support',
      nudges <= trials / 3 && saves >= trials * 0.75 && swaps >= trials / 3,
      `${nudges} light, ${saves} hard, ${swaps} continuous reversals in ${trials} matching starts`);
  }

  // Find reversals by measured travel and a loaded ankle behind both the
  // hip and the other foot. A retreat may need several steps; only count
  // one loss until the last heel lands. No fixed pose, time or seed.
  {
    let steps = 0, losses = 0, saved = 0, flaps = 0, braced = 0, yielded = 0, split = 0;
    const starts = new Set();
    let bends = 0, leads = 0;
    for (const speed of [0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5]) for (const seed of [122, 344, 522, 720110, 1871, 1977, 318, 1579, 9326]) {
      const r = Ragdoll.create(Figure.SLEEPER, seed), P = r.P, frames = [], heels = [];
      Ragdoll.walk(r, 0, 0, 0, 0);
      let tilted = false;
      for (let i = 0; i < 960; i++) {
        Ragdoll.step(r, DT, carpet, { speed, goal: 0 });
        const k = r.wk, ankle = 45 + 12 * k.st;
        const fore = (a, b) => (P[a] - P[b]) * Math.sin(k.yaw) + (P[a + 2] - P[b + 2]) * Math.cos(k.yaw);
        // The trunk should sometimes tip while the hip is still over
        // (or inside) the supporting leg, not always follow a leg tilt.
        const side = (a, b) => (P[a] - P[b]) * Math.cos(k.yaw) - (P[a + 2] - P[b + 2]) * Math.sin(k.yaw);
        const roll = side(6, 0);
        if (!tilted && Math.abs(roll) > 0.09) {
          bends++;
          if (Math.sign(roll) * side(0, ankle) < 0.08) leads++;
        }
        tilted = Math.abs(roll) > 0.09;
        if (k.footfall) {
          steps++;
          if (k.down[k.st] && fore(ankle, 45 + 12 * (1 - k.st)) < -0.08 && fore(ankle, 0) < -0.04) heels.push(i);
        }
        let dot = 0, a = 0, b = 0;
        for (let n = ankle - 3; n < ankle; n++) {
          const u = P[n] - P[n - 3], v = P[n + 3] - P[n];
          dot += u * v; a += u * u; b += v * v;
        }
        frames.push({ z: P[2], v: i < 3 ? 0 : (P[2] - frames[i - 3].z) / (3 * DT), chest: fore(6, 0),
          knee: Math.acos(clamp(dot / Math.sqrt(a * b), -1, 1)), lift: [P[25] - P[16], P[37] - P[28]],
          reach: Math.min(fore(24, 15), fore(36, 27)) });
      }
      for (let h = 0; h < heels.length; h++) {
        const first = heels[h];
        while (h + 1 < heels.length && heels[h + 1] - heels[h] <= 30) h++;
        const last = heels[h];
        if (last >= 900) continue;
        const span = frames.slice(Math.max(0, first - 24), last + 13);
        const hip = span.findIndex(f => f.v < -0.1);
        const chest = span.findIndex((f, i) => i >= hip && f.chest <= 0);
        if (hip < 0 || !span.some(f => f.v < -0.25) || !span.some(f => f.chest < -0.05)) continue;
        losses++; starts.add(seed);
        const knee = Math.min(...span.slice(hip, chest + 1).map(f => f.knee));
        // 150 ms spans 4.5 frames. Interpolate the earlier velocity.
        const brake = Math.max(...span.slice(5, chest + 1).map((f, i) => (span[i].v + span[i + 1].v) / 2 - f.v));
        if ((chest - hip) * DT > 0.1 && knee > 0.17 && brake < 0.9) yielded++;
        const peak = [0, 1].map(s => span.reduce((best, f, i) =>
          i >= hip && f.lift[s] > span[best].lift[s] ? i : best, hip));
        const lag = Math.abs(peak[0] - peak[1]) * DT;
        if (Math.min(span[peak[0]].lift[0], span[peak[1]].lift[1]) > -0.4 && Math.min(...peak) > chest && lag > 0.06 && lag < 0.3 &&
          Math.abs(span[peak[0]].lift[0] - span[peak[1]].lift[1]) > 0.07) split++;
        const raised = f => f.reach > 0.32 && Math.min(...f.lift) > -0.42;
        let released = false;
        const hands = span.some(raised);
        for (const f of frames.slice(last, last + 60)) {
          if (Math.max(...f.lift) < -0.46) released = true;
          if (hands && released && raised(f)) flaps++;
          if (released && f.z > frames[last].z + 0.05 && f.chest > 0.01 && f.v > 0.05) {
            saved++;
            if (hands) braced++;
            break;
          }
        }
      }
    }
    check('active: the waist can lead a sideways loss before the hip clears its support',
      bends > 0 && leads > 2 * bends / 3, `${leads}/${bends} lateral bends started over or inside the planted leg`);
    check('active: unforced heelward losses, backsteps, hands out and forward again',
      starts.size >= 3 && losses < steps * 0.1 && saved >= 0.8 * losses && braced >= 3 && !flaps,
      `${losses}/${steps} steps across ${starts.size} seeds, ${saved} recovered, ${braced} two-hand saves, ${flaps} repeat lifts`);
    check('active: braking knees yield, chest and hands follow the hips independently',
      yielded === losses && split >= 2, `${yielded}/${losses} soft reversals, ${split} offset lifts`);
  }

  // For each clear lift, find when the upper arm, forearm and mitt point
  // highest. Absolute joint height alone would count shoulder roll as swing.
  const foreLag = [], mittLag = [], bendUp = [], bendPeak = [], bendDown = [];
  const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
  function measureLift(samples) {
    for (let i = 7; i < samples.length - 7; i++) {
      if (samples[i].upper < -0.2) continue;
      const peak = key => {
        let best = i - 7;
        for (let j = i - 6; j <= i + 7; j++) if (samples[j][key] > samples[best][key]) best = j;
        return best;
      };
      if (peak('upper') !== i) continue;
      // Compare adjacent links within the same lift. At 30 Hz a frame
      // of follow-through can vanish in a difference of unpaired medians.
      const elbow = peak('fore');
      foreLag.push((elbow - i) * DT);
      mittLag.push((peak('mitt') - elbow) * DT);
      bendUp.push(samples[i - 4].bend);
      bendPeak.push(samples[i].bend);
      bendDown.push(samples[i + 4].bend);
    }
  }

  // Fall direction is not scheduled per pace. Check each arm's share
  // across the walks, and still require independent reaches at each pace.
  const soloTotal = [0, 0];
  let totalFrames = 0;
  let stretch = 0, wrist = 0, bendRate = 0, signedBend = Infinity;
  // Live creep and amble, without shoves or scripted turns. Measure real
  // hand height relative to each shoulder, not the controller's intentions.
  for (const speed of [0.2, 0.4]) {
    const times = [], widths = [], solo = [0, 0], transfers = [], rises = [];
    let quiet = 0, frames = 0, longest = 0, sustained = 0, catches = 0;
    for (const seed of [68, 1054, 4681]) {
      const r = Ragdoll.create(Figure.SLEEPER, seed), P = r.P;
      Ragdoll.walk(r, 0, 0, 0, 0);
      const k = r.wk, held = [0, 0], contact = [-1, -1];
      const sweeps = [[], []];
      let last = 0, down = 0, low = Infinity;
      for (let i = 0; i < 600; i++) {
        Ragdoll.step(r, DT, carpet, { speed, goal: 0 });
        frames++;
        // Measure the solved pelvis across real support changes. A held
        // double stance followed by a flat foot exchange is not a step.
        if (last && k.down[0] && k.down[1]) {
          down++;
          low = Math.min(low, P[1]);
        } else if (down && !(k.down[0] && k.down[1])) {
          transfers.push(down * DT);
          down = 0;
        }
        if (k.footfall) {
          low = P[1];
        } else if (last && i - last <= 5) {
          low = Math.min(low, P[1]);
        } else if (Number.isFinite(low) && k.swing && k.u >= 0.7) {
          rises.push(P[1] - low);
          low = Infinity;
        }
        if (k.footfall) {
          if (last) times.push((i - last) * DT);
          last = i;
          widths.push(Math.abs((P[45] - P[57]) * Math.cos(k.yaw) - (P[47] - P[59]) * Math.sin(k.yaw)));
          if (k.caught) catches++;
        }
        const hands = [P[25] - P[16], P[37] - P[28]];
        if (hands[0] < -0.45 && hands[1] < -0.45) quiet++;
        for (let s = 0; s < 2; s++) {
          const sh = 15 + 12 * s, el = sh + 3, wr = el + 3;
          const dir = j => [0, 1, 2].map(axis => P[j + 3 + axis] - P[j + axis]);
          const u = dir(sh), f = dir(el), m = dir(wr);
          const ul = Math.hypot(...u), fl = Math.hypot(...f);
          const cos = (u[0] * f[0] + u[1] * f[1] + u[2] * f[2]) / (ul * fl);
          const ml = Math.hypot(...m), bend = Math.acos(clamp(cos, -1, 1));
          stretch = Math.max(stretch, Math.abs(ul - r.reach[el / 3]), Math.abs(fl - r.reach[wr / 3]), Math.abs(ml - r.reach[wr / 3 + 1]));
          wrist = Math.max(wrist, Math.acos(clamp((f[0] * m[0] + f[1] * m[1] + f[2] * m[2]) / (fl * ml), -1, 1)));
          if (i) bendRate = Math.max(bendRate, Math.abs(bend - sweeps[s][i - 1].bend) / DT);
          // Project out the upper arm. A forward-pointing arm bends up,
          // so assess the sign here only when its forward axis is clear.
          const forward = v => v[0] * Math.sin(k.yaw) + v[2] * Math.cos(k.yaw);
          const ahead = forward(u) / ul;
          if (Math.abs(ahead) < 0.8) signedBend = Math.min(signedBend, forward(f) / fl - cos * ahead);
          sweeps[s].push({ upper: u[1] / ul, fore: f[1] / fl, mitt: m[1] / ml, bend });
          // Require a sustained reach through a real support change,
          // followed by an actual release within a second of that plant.
          if (hands[s] <= -0.32) {
            if (held[s] * DT >= 0.5 && contact[s] >= 0 && (i - contact[s]) * DT < 1) sustained++;
            held[s] = 0; contact[s] = -1;
            continue;
          }
          if (hands[1 - s] < -0.45) solo[s]++;
          longest = Math.max(longest, ++held[s] * DT);
          if (k.footfall && held[s] > 1 && contact[s] < 0) contact[s] = i;
        }
      }
      sweeps.forEach(measureLift);
    }
    check(`active ${speed}: catches break up a variable shuffle`,
      sd(times) > 0.06 && sd(widths) > 0.055 && catches >= 3 && catches < 0.35 * widths.length,
      `${catches}/${widths.length} catches, timing σ ${fmt(sd(times))} s, width σ ${fmt(sd(widths))} m`);
    const share = median(transfers), rise = median(rises);
    check(`active ${speed}: passes over the loaded knee without parking on both feet`,
      transfers.length >= 60 && share <= 0.167 && rise > 0.008,
      `${transfers.length} transfers, median double support ${fmt(share)} s, pelvis rise ${fmt(rise)} m`);
    totalFrames += frames;
    for (let s = 0; s < 2; s++) soloTotal[s] += solo[s];
    check(`active ${speed}: independent arms, sustained reach then rest`,
      Math.min(...solo) > 0 && solo[0] + solo[1] > frames * 0.05 && quiet > frames * 0.45 && sustained > 0 && longest < 2,
      `solo frames ${solo.join('/')}, quiet ${quiet}/${frames}, sustained ${sustained}, longest ${fmt(longest)} s`);
  }

  check('active: both arms act independently across slow walks',
    Math.min(...soloTotal) > totalFrames * 0.025, `${soloTotal.join('/')} solo frames in ${totalFrames}`);
  check('active: slow reaches keep arm lengths, elbows forward and cuffs under control',
    stretch < 0.005 && signedBend > 0 && bendRate < 4 && wrist < 0.5,
    `stretch ${fmt(stretch * 1000)} mm, min signed flex ${fmt(signedBend)}, elbow ${fmt(bendRate)} rad/s, wrist ${fmt(wrist)} rad`);
  const fore = median(foreLag), mitt = median(mittLag);
  check('active: forearm follows the upper arm, mitt follows the forearm',
    foreLag.length >= 10 && fore > 0 && mitt > 0 && fore + mitt < 0.2,
    `${foreLag.length} lifts, median lag behind each parent ${fmt(fore)} / ${fmt(mitt)} s`);
  const up = median(bendUp), peak = median(bendPeak), down = median(bendDown);
  check('active: elbow opens near the peak and yields again',
    peak < 0.45 && Math.min(up, down) > peak + 0.05,
    `median bend ${fmt(up)} / ${fmt(peak)} / ${fmt(down)} rad`);

  // At the first catch the two drawn halves of the torso used to fold
  // against each other, then whip upright. Check the actual capsule axes.
  const centre = (a, b) => Figure.STRIDE * Figure.SLEEPER.shapes.findIndex(s => s[0] === a && s[2] === b && s[1][0] === 0);
  const upper = centre('chest', 'waist'), lower = centre('waist', 'pelvis');
  for (const seed of [45, 193, 722]) {
    const body = Ragdoll.create(Figure.SLEEPER, seed);
    Ragdoll.walk(body, 0, 0, 0, Math.PI / 2);
    let bend = 0, change = 0, pitch = 0, low = Infinity, high = -Infinity;
    for (let i = 0; i < 384; i++) {
      const goal = i < 120 ? Math.PI / 2 : i < 216 ? Math.PI : 0;
      Ragdoll.step(body, 1 / 60, carpet, { speed: 0.7, goal });
      const P = Figure.place(Figure.SLEEPER, body.x, body.y, body.z, 0, out, body.pose).prims;
      const axis = o => [0, 1, 2].map(j => P[o + j] - P[o + j + 3]);
      const u = axis(upper), l = axis(lower), yaw = body.wk.yaw;
      const cos = (u[0] * l[0] + u[1] * l[1] + u[2] * l[2]) / (Math.hypot(...u) * Math.hypot(...l));
      bend = Math.max(bend, Math.acos(clamp(cos, -1, 1)));
      const next = Math.atan2(u[0] * Math.sin(yaw) + u[2] * Math.cos(yaw), u[1]);
      if (i) change = Math.max(change, Math.abs(next - pitch));
      pitch = next;
      low = Math.min(low, pitch); high = Math.max(high, pitch);
    }
    check(`active ${seed}: back rocks without folding or snapping`, bend < 0.45 && change < 0.05 && high - low > 0.2,
      `bend ${fmt(bend)} rad, peak ${fmt(change * 60)} rad/s, range ${fmt(high - low)} rad`);
  }

  // The skull has its own inertia. Measure the actual head frame Figure
  // renders, including a turn through +/- pi at the ambient update rate.
  {
    const r = Ragdoll.create(Figure.SLEEPER, 61013), out = {};
    const start = Math.PI - 0.15, input = { speed: 0.4, goal: start + 1.3 };
    Ragdoll.walk(r, 0, 0, 0, start);
    const batch = structuredClone(r);
    let offset = 0, extension = 0, lag = 0, change = 0, repeat = 0, last = start;
    for (let i = 0; i < 360; i++) {
      Ragdoll.step(r, 1 / 120, carpet, input);
      const P = r.P, frame = Figure.place(Figure.SLEEPER, r.x, r.y, r.z, 0, out, r.pose).frame;
      const head = Math.atan2(frame[9], frame[11]);
      const shoulders = Math.atan2(P[29] - P[17], P[15] - P[27]);
      const diff = a => Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
      lag = Math.max(lag, diff(head - shoulders));
      change = Math.max(change, diff(head - last)); last = head;
      offset = Math.max(offset, Math.hypot(frame[6] - P[12], frame[7] - P[13], frame[8] - P[14]));
      const neck = Math.hypot(frame[6] - P[9], frame[7] - P[10], frame[8] - P[11]);
      extension = Math.max(extension, Math.abs(neck - Math.hypot(P[12] - P[9], P[13] - P[10], P[14] - P[11])));
      if (i % 30 === 29) {
        Ragdoll.step(batch, 0.25, carpet, input);
        for (let j = 36; j < 45; j++) repeat = Math.max(repeat, Math.abs(r.pose.rot[j] - batch.pose.rot[j]));
      }
    }
    Ragdoll.walk(r, 0, 0, 0, 0);
    const reset = Figure.place(Figure.SLEEPER, 0, 0, 0, 0, out, r.pose).frame;
    check('active: neck lags the shoulders while keeping the skull attached',
      lag > 0.1 && lag < 0.7 && change < 0.04 && offset < 0.02 && extension < 1e-6,
      `lag ${fmt(lag)} rad, peak ${fmt(change * 120)} rad/s, offset ${fmt(offset * 1000)} mm`);
    check('active: neck integrates through 250 ms ticks and resets on walk',
      repeat < 1e-6 && Math.abs(reset[11] - 1) < 1e-6, `rotation error ${repeat}`);
  }

  // Equal and opposite impulses at the cuffs leave total forward
  // momentum unchanged. The two shoulders should not play back a pair
  // of synchronized reaches regardless of what happened to each arm.
  {
    let responded = 0;
    for (const seed of [73, 74, 75, 76]) {
      const start = Ragdoll.create(Figure.SLEEPER, seed), input = { speed: 0, goal: 0 };
      Ragdoll.walk(start, 0, 0, 0, 0);
      for (let i = 0; i < 30; i++) Ragdoll.step(start, DT, carpet, input);
      for (let j = 0; j < start.im.length; j++) if (start.im[j]) start.Q[j * 3 + 2] += 1 / 120;
      for (let i = 0; i < 12; i++) Ragdoll.step(start, 1 / 120, carpet, input);
      const pair = [-1, 1].map(sign => {
        const r = structuredClone(start), P = r.P;
        for (const j of [7, 8]) {
          r.Q[j * 3 + 2] += sign / 120;
          r.Q[(j + 4) * 3 + 2] -= sign / 120;
        }
        for (let i = 0; i < 36; i++) Ragdoll.step(r, 1 / 120, carpet, input);
        return (P[25] - P[16]) - (P[37] - P[28]);
      });
      if (pair[0] - pair[1] > 0.04) responded++;
    }
    check('active: a rear catch changes with the momentum of each arm', responded === 4, `${responded}/4 mirrored pairs`);
  }

  // A shove over the heels at rest must work independently of the
  // randomized walking mistakes. A push the other way must not mimic it.
  for (const sign of [-1, 1]) {
    let saves = 0;
    for (const seed of [73, 74, 75, 76]) {
      const r = Ragdoll.create(Figure.SLEEPER, seed), P = r.P;
      Ragdoll.walk(r, 0, 0, 0, 0);
      const still = { speed: 0, goal: 0 };
      for (let i = 0; i < 30; i++) Ragdoll.step(r, DT, carpet, still);
      for (let j = 0; j < r.im.length; j++) if (r.im[j]) r.Q[j * 3 + 2] -= sign / 120;
      const z = P[2];
      let tipped = false, braced = false, caught = false;
      for (let i = 0; i < 45; i++) {
        Ragdoll.step(r, DT, carpet, still);
        if (P[2] < z - 0.1 && P[8] < P[2] - 0.06) tipped = true;
        if (Math.min(P[26] - P[17], P[38] - P[29]) > 0.4) braced = true;
        if (r.wk.footfall && P[47 + 12 * r.wk.st] < P[2] - 0.06) caught = true;
      }
      if (tipped && braced && caught) saves++;
    }
    check(`active: ${sign < 0 ? 'backward' : 'forward'} shove from rest`, saves === (sign < 0 ? 4 : 0), `${saves}/4 heel catches`);
  }

  // A flailing hand can reach past the root collision cylinder.
  const hall = { ...carpet, push(x, y, z, radius) { return [clamp(x, radius - 0.8, 0.8 - radius), z]; } };
  const r = Ragdoll.create(Figure.SLEEPER, 76);
  Ragdoll.walk(r, 0, 0, 0, 0);
  let reach = 0;
  for (let i = 0; i < 360; i++) {
    Ragdoll.step(r, DT, hall, { speed: 0.75, goal: 0 });
    for (let j = 4; j <= 12; j++) reach = Math.max(reach, Math.abs(r.P[j * 3]) + 0.08);
  }
  check('active: head and arms clear a 1.6 m hall', reach <= 0.8 && r.z > 4, `${fmt(reach)} m from centre`);
}

// Falling: he walks off a ledge into a pit (3.2 m, and a 0.9 m step down), falls limp, lands,
// lies, and gets up the way he landed, then walks on. No joint goes under the floor, bones
// keep their length, and the walker takes over where the get-up left him.
{
  const EDGE = 1.5;
  for (const LOW of [-3.2, -0.9]) {
    // Under the ledge's top (y below −0.4) the floor is the pit's, as L.supportAt finds it.
    const floorAt = (z, y) => (z < EDGE && y > -0.4 ? 0 : LOW);
    const ragWorld = {
      ground(x, y, z, out) { out[0] = floorAt(z, y); out[1] = 2.6; },   // the hole is open up to the top room's ceiling
      push(x, y, z, r) { return [x, y < -0.05 && z < EDGE + r && z > EDGE - 0.5 ? EDGE + r : z]; },
    };
    const sw = Stride.create(Figure.SLEEPER, 1, 0.85);
    Stride.reset(sw, 0, 0, 0);
    const stand = sw.pose.pos.slice(), ways = new Set();
    let worstT = 0, under = 0, bone = 0, notUp = 0, walked = Infinity;
    const limb = [0, 0], body = {};
    for (let seed = 1; seed <= 12; seed++) {
      const w = Stride.create(Figure.SLEEPER, seed, 0.85);
      Stride.reset(w, 0, 0, 0);
      const inp = { speed: 1.0, run: 0, goal: 0, solid: null };
      // Steered at the pit from a different angle each seed, as he meets edges in the maze, and
      // well over it (a drunk step at the very edge may tip him back onto the ledge, which is
      // fine in the maze but not what this checks).
      const aimX = ((seed % 5) - 2) * 1.5;
      for (let t = 0; w.z < EDGE + 0.2 && t < 20; t += DT) { inp.goal = Math.atan2(aimX - w.x, 5 - w.z); Stride.step(w, DT, inp); }
      const r = Ragdoll.create(Figure.SLEEPER, seed, stand), C = r.cons, g = new Float64Array(2);
      Ragdoll.start(r, w, 0);
      let t = 0;
      for (; r.state !== 'up' && t < 25; t += DT) {
        Ragdoll.step(r, DT, ragWorld);
        LIMB(Figure.place(Figure.SLEEPER, r.x, r.y, r.z, 0, body, r.pose).prims, limb);
        for (let j = 0; j < 21; j++) {
          ragWorld.ground(r.P[j * 3], r.P[j * 3 + 1] - 0.2, r.P[j * 3 + 2], g);
          under = Math.min(under, r.P[j * 3 + 1] - g[0]);
        }
        for (let c = 0; c < 20 * 4; c += 4) {
          const a = C[c] * 3, b = C[c + 1] * 3;
          bone = Math.max(bone, Math.abs(Math.hypot(r.P[b] - r.P[a], r.P[b + 1] - r.P[a + 1], r.P[b + 2] - r.P[a + 2]) - C[c + 2]));
        }
      }
      if (r.state !== 'up' || Math.abs(r.floor - LOW) > 0.01) { notUp++; continue; }
      worstT = Math.max(worstT, t);
      ways.add(r.way);
      // The walker takes over where the get-up ended.
      Stride.reset(w, r.ax, r.az, r.ayaw);
      // And walks on from there (drunk, so counted in steps, not metres).
      const s0 = w.steps;
      inp.goal = r.ayaw;
      for (let k = 0; k < 120; k++) Stride.step(w, DT, inp);
      walked = Math.min(walked, w.steps - s0);
    }
    const tag = `fall ${-LOW} m`;
    check(`${tag}: all 12 land and get up within 25 s`, notUp === 0, `${notUp} not up, slowest ${fmt(worstT, 1)} s`);
    check(`${tag}: no joint under the floor`, under > -0.005, `${fmt(under * 100, 1)} cm`);
    check(`${tag}: bones keep their length (≤ 5 cm, landing frames)`, bone < 0.05, `${fmt(bone * 100, 1)} cm`);
    check(`${tag}: limbs never pass through each other or the body (≤ 5 cm past standing)`, limb[1] < 0.05, `legs ${fmt(limb[0] * 100, 1)} cm, any ${fmt(limb[1] * 100, 1)} cm`);
    check(`${tag}: he walks on after (≥ 5 steps in 4 s)`, walked >= 5, `fewest ${walked}`);
    if (LOW === -3.2) check(`${tag}: lands more than one way`, ways.size >= 2, [...ways].join(', '));
  }
}

// The floor goes from under him while he lies, and again while he gets up (the building
// moves when nobody looks): limp again each time, and up on the floor he ends on.
{
  let low = -0.9;
  const world2 = {
    ground(x, y, z, out) { out[0] = z < 1.5 && y > -0.4 ? 0 : y > low - 0.5 ? low : -3.2; out[1] = 2.6; },
    push(x, y, z, r) { return [x, z]; },
  };
  const sw = Stride.create(Figure.SLEEPER, 1, 0.85);
  Stride.reset(sw, 0, 0, 0);
  let refell = 0, ok = 0;
  for (let seed = 1; seed <= 6; seed++) {
    low = -0.9;
    const w = Stride.create(Figure.SLEEPER, seed, 0.85);
    Stride.reset(w, 0, 0, 0);
    const inp = { speed: 1.0, run: 0, goal: 0, solid: null };
    for (let t = 0; w.z < 1.7 && t < 20; t += DT) { inp.goal = Math.atan2(-w.x, 5 - w.z); Stride.step(w, DT, inp); }
    const r = Ragdoll.create(Figure.SLEEPER, seed, sw.pose.pos.slice());
    Ragdoll.start(r, w, 0);
    let was = 'fall', drops = 0;
    for (let t = 0; r.state !== 'up' && t < 45; t += DT) {
      Ragdoll.step(r, DT, world2);
      if (r.state === 'fall' && was !== 'fall') refell++;
      // First drop while he lies, the second halfway up.
      if (drops === 0 && r.state === 'lie') { low = -2.0; drops = 1; }
      else if (drops === 1 && r.state === 'rise' && r.ki >= 2) { low = -3.2; drops = 2; }
      was = r.state;
    }
    if (r.state === 'up' && Math.abs(r.floor + 3.2) < 0.01 && drops === 2) ok++;
  }
  check('floor drops under him lying and rising: falls again, up on the floor below', ok === 6 && refell === 12, `${ok} of 6 up on the floor below, ${refell} of 12 falls again`);
}

// Tripped on his own floor, out in the open and beside a wall (the plane x = 0.6): down, up
// and on, no joint through the floor or the wall, limbs out of each other, and more than one
// way down.
{
  const WALL = 0.6;
  const sw = Stride.create(Figure.SLEEPER, 1, 0.85);
  Stride.reset(sw, 0, 0, 0);
  const stand = sw.pose.pos.slice();
  for (const walled of [false, true]) {
    const ragWorld = {
      ground(x, y, z, out) { out[0] = 0; out[1] = 2.6; },
      push(x, y, z, r) { return [walled ? Math.min(x, WALL - r) : x, z]; },
    };
    const push = (x, z, r) => [Math.min(x, WALL - r), z];
    const ways = new Set(), limb = [0, 0], body = {};
    let notUp = 0, fastT = Infinity, worstT = 0, under = 0, through = -1, walked = Infinity;
    let crawled = 0, maxCrawlDist = 0, wasted = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const w = Stride.create(Figure.SLEEPER, seed, 0.95);
      Stride.reset(w, 0, 0, 0);
      // Beside the wall he drifts over against it first.
      const inp = { speed: 0.9, run: 0, goal: walled ? 0.5 : 0, solid: null, push: walled ? push : null };
      for (let t = 0; t < 3; t += DT) Stride.step(w, DT, inp);
      const r = Ragdoll.create(Figure.SLEEPER, seed, stand);
      Ragdoll.start(r, w, 0, 1);
      let t = 0, wasC = false, cx0 = 0, cz0 = 0;
      for (; r.state !== 'up' && t < 25; t += DT) {
        Ragdoll.step(r, DT, ragWorld);
        if (r.crawling && !wasC) { wasC = true; cx0 = r.x; cz0 = r.z; }
        if (wasC && !r.crawling) { maxCrawlDist = Math.max(maxCrawlDist, Math.hypot(r.x - cx0, r.z - cz0)); wasC = false; }
        LIMB(Figure.place(Figure.SLEEPER, r.x, r.y, r.z, 0, body, r.pose).prims, limb);
        for (let j = 0; j < 21; j++) {
          under = Math.min(under, r.P[j * 3 + 1]);
          if (walled) through = Math.max(through, r.P[j * 3] - WALL);
        }
      }
      if (r.state !== 'up') { notUp++; continue; }
      fastT = Math.min(fastT, t); worstT = Math.max(worstT, t);
      ways.add(r.way);
      if (r.crawled > 0) crawled++;
      if (r.wasted) wasted++;
      Stride.reset(w, r.ax, r.az, r.ayaw);
      const s0 = w.steps;
      inp.goal = Math.PI;
      for (let k = 0; k < 120; k++) Stride.step(w, DT, inp);
      walked = Math.min(walked, w.steps - s0);
    }
    const tag = walled ? 'tripped beside a wall' : 'tripped in the open';
    check(`${tag}: all 12 go down and get up within 25 s`, notUp === 0, `${notUp} not up, ${fmt(fastT, 1)} to ${fmt(worstT, 1)} s`);
    check(`${tag}: rise pace varies (wasted slow vs brisk, spread ≥ 5 s)`, wasted >= 2 && wasted <= 10 && worstT - fastT >= 5, `${wasted}/12 wasted, ${fmt(fastT, 1)} to ${fmt(worstT, 1)} s`);
    check(`${tag}: sometimes crawls a bit before standing`, crawled >= 2 && maxCrawlDist >= 0.6, `${crawled}/12 crawled, furthest ${fmt(maxCrawlDist, 2)} m`);
    check(`${tag}: no joint under the floor`, under > -0.005, `${fmt(under * 100, 1)} cm`);
    if (walled) check(`${tag}: no joint through the wall`, through <= 0.005, `${fmt(through * 100, 1)} cm past its face`);
    check(`${tag}: limbs never pass through each other or the body (≤ 5 cm past standing)`, limb[1] < 0.05, `legs ${fmt(limb[0] * 100, 1)} cm, any ${fmt(limb[1] * 100, 1)} cm`);
    check(`${tag}: goes down more than one way`, ways.size >= 2, [...ways].join(', '));
    check(`${tag}: he walks on after (≥ 5 steps in 4 s)`, walked >= 5, `fewest ${walked}`);
  }
}

// Sitting on his ass (open and with his back near a wall): instant settled sits and live
// active-ragdoll sit-downs both stay alive with gentle fidgeting, keep limbs out of each other
// and walls/floor, differ from seed to seed, fall if the floor drops, and stand back up cleanly.
{
  const sw = Stride.create(Figure.SLEEPER, 1, 0.85);
  Stride.reset(sw, 0, 0, 0);
  const stand = sw.pose.pos.slice();
  const WALLZ = -0.38;
  for (const walled of [false, true]) {
    const ragWorld = {
      ground(x, y, z, out) { out[0] = 0; out[1] = 2.6; },
      push(x, y, z, r) { return [x, walled ? Math.max(z, WALLZ + r) : z]; },
    };
    const limb = [0, 0], body = {};
    let notSit = 0, notUp = 0, fastT = Infinity, worstT = 0, under = 0, through = -1, walked = Infinity;
    let maxPelY = 0, minCheY = 9, fidgetMax = 0;
    const handPos = [];
    for (let seed = 1; seed <= 12; seed++) {
      const w = Stride.create(Figure.SLEEPER, seed, 0.88);
      Stride.reset(w, 0, 0, 0);
      const r = Ragdoll.create(Figure.SLEEPER, seed, stand);
      Ragdoll.sit(r, w, 0, ragWorld, seed % 2 === 1);
      let snap = null;
      for (let t = 0; t < 6; t += DT) {
        Ragdoll.step(r, DT, ragWorld);
        LIMB(Figure.place(Figure.SLEEPER, r.x, r.y, r.z, 0, body, r.pose).prims, limb);
        for (let j = 0; j < 21; j++) {
          under = Math.min(under, r.P[j * 3 + 1]);
          if (walled) through = Math.max(through, WALLZ - r.P[j * 3 + 2]);
        }
        if (r.state === 'sit' && !snap && t > 2.5) snap = r.P.slice();
      }
      if (r.state !== 'sit') { notSit++; continue; }
      maxPelY = Math.max(maxPelY, r.P[1]);
      minCheY = Math.min(minCheY, r.P[2 * 3 + 1]);
      if (snap) {
        let dMax = 0;
        for (let j = 0; j < 21; j++) dMax = Math.max(dMax, Math.hypot(r.P[j * 3] - snap[j * 3], r.P[j * 3 + 1] - snap[j * 3 + 1], r.P[j * 3 + 2] - snap[j * 3 + 2]));
        fidgetMax = Math.max(fidgetMax, dMax);
      }
      handPos.push([r.P[8 * 3] - r.P[0], r.P[8 * 3 + 2] - r.P[2]]);
      Ragdoll.standFromSit(r, ragWorld);
      let rt = 0;
      for (; r.state !== 'up' && rt < 25; rt += DT) {
        Ragdoll.step(r, DT, ragWorld);
        LIMB(Figure.place(Figure.SLEEPER, r.x, r.y, r.z, 0, body, r.pose).prims, limb);
        for (let j = 0; j < 21; j++) {
          under = Math.min(under, r.P[j * 3 + 1]);
          if (walled) through = Math.max(through, WALLZ - r.P[j * 3 + 2]);
        }
      }
      if (r.state !== 'up') { notUp++; continue; }
      fastT = Math.min(fastT, rt); worstT = Math.max(worstT, rt);
      Stride.resume(w, r, { speed: 0.08, run: 0, goal: r.ayaw, solid: null });
      const s0 = w.steps;
      for (let k = 0; k < 120; k++) Stride.step(w, DT, { speed: 0.9, run: 0, goal: r.ayaw, solid: null });
      walked = Math.min(walked, w.steps - s0);
    }
    let spread = 0;
    for (let i = 0; i < handPos.length; i++) for (let j = i + 1; j < handPos.length; j++) {
      spread = Math.max(spread, Math.hypot(handPos[i][0] - handPos[j][0], handPos[i][1] - handPos[j][1]));
    }
    const tag = walled ? 'sitting against a wall' : 'sitting in the open';
    check(`${tag}: all 12 sit on the floor with torso upright`, notSit === 0 && maxPelY < 0.25 && minCheY > 0.45, `${notSit} not seated, pel ≤ ${fmt(maxPelY, 2)} m, chest ≥ ${fmt(minCheY, 2)} m`);
    check(`${tag}: posture varies across seeds and fidgets gently`, spread > 0.25 && fidgetMax > 0.01, `hand spread ${fmt(spread, 2)} m, fidget ${fmt(fidgetMax * 100, 1)} cm`);
    check(`${tag}: all 12 stand back up cleanly within 25 s`, notUp === 0, `${notUp} not up, ${fmt(fastT, 1)} to ${fmt(worstT, 1)} s`);
    check(`${tag}: no joint under the floor`, under > -0.005, `${fmt(under * 100, 1)} cm`);
    if (walled) check(`${tag}: no joint through the wall`, through <= 0.005, `${fmt(through * 100, 1)} cm past its face`);
    check(`${tag}: limbs never pass through each other or the body (≤ 5 cm past standing)`, limb[1] < 0.05, `legs ${fmt(limb[0] * 100, 1)} cm, any ${fmt(limb[1] * 100, 1)} cm`);
    check(`${tag}: he walks on after (≥ 5 steps in 4 s)`, walked >= 5, `fewest ${walked}`);
  }
}

console.log(fails ? `PEOPLE FAIL: ${fails} of ${passes + fails} checks` : `PEOPLE ok: ${passes} checks`);
process.exit(fails ? 1 : 0);
