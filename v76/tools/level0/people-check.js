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
  const captured = events.filter(e => e.escape > 0.14 && e.caught < e.escape * 0.55).length;
  const catchWidth = mean(events.map(e => e.width)), walkWidth = mean(runs.flatMap(r => r.widths));
  const late = Math.min(...events.map(e => e.late - e.early));
  const rest = Math.max(...events.map(e => Math.max(e.restArm, e.restLean)));
  check('stumble replay keeps the same discrete supports; different seeds choose both sides',
    JSON.stringify(runs[2]) === JSON.stringify(traces(7)) && new Set(events.map(e => e.arm)).size === 2);
  check('lateral capture point escapes the scuff and returns over the next foothold',
    events.length >= 12 && captured >= 0.9 * events.length, `${captured}/${events.length} recoveries`);
  check('catch comes out wider than ordinary walking', catchWidth > walkWidth + 0.035,
    `${fmt(catchWidth, 2)} m vs ${fmt(walkWidth, 2)} m`);
  check('low scuff, late opposite mitt, and quiet again after two landings',
    events.every(e => e.lift < 0.038) && late > 0.20 && rest < 0.11,
    `least late rise ${fmt(late, 2)} rad, residual ${fmt(rest, 2)} rad`);
  const accel = Math.max(...runs.map(r => r.acceleration));
  check('no horizontal speed snap in open-carpet recoveries', accel < 8, `${fmt(accel, 2)} m/s²`);
}

// Feed the handoff a non-neutral pose on a raised floor with asymmetric foot placement.
// Compare the actual placed geometry, not just its root or the nominal standing target.
{
  const floor = 1.3, inp = { speed: 0.08, run: 0, goal: 0.9 };
  const a = Stride.create(Figure.SLEEPER, 4, 0.85), w = Stride.create(Figure.SLEEPER, 4, 0.85), tmp = [0, 0, 0];
  Stride.reset(a, 3, -2, inp.goal);
  a.feet[0].x += 0.041; a.feet[1].z -= 0.061; a.feet[1].pitch = 0.12;
  Stride.pose(a, DT);
  const c = Math.cos(a.yaw), s = Math.sin(a.yaw);
  const rag = { x: a.x, z: a.z, y: floor - 0.02, floor, ayaw: a.yaw, vx: 0.16, vz: -0.09, supportFoot: 1,
    pose: { names: N, pos: new Float64Array(a.pose.pos.length), rot: new Float64Array(a.pose.rot.length) } };
  for (let j = 0; j < N.length; j++) {
    const i = j * 3, q = j * 9, R = a.pose.rot, M = rag.pose.rot;
    world(a, j, tmp);
    rag.pose.pos.set([tmp[0] - a.x, tmp[1] + floor - rag.y, tmp[2] - a.z], i);
    for (let k = q; k < q + 3; k++) {
      M[k] = c * R[k] + s * R[k + 6]; M[k + 3] = R[k + 3]; M[k + 6] = -s * R[k] + c * R[k + 6];
    }
  }
  const before = Figure.place(Figure.SLEEPER, rag.x, rag.y, rag.z, 0, {}, rag.pose).prims;
  Stride.resume(w, rag, inp);
  const after = Figure.place(Figure.SLEEPER, w.x, floor, w.z, w.yawDeg, {}, w.pose).prims;
  const d = Math.max(...before.map((v, i) => Math.abs(v - after[i])));
  check('resume starts on the live placed pose with incoming root momentum and support',
    d < 1e-5 && w.vx === rag.vx && w.vz === rag.vz && w.stance === 1, `max placed difference ${fmt(d * 1000, 3)} mm`);
  const balls = FT.map(j => world(w, j, [0, 0, 0]));
  let drift = 0, preSwing = true;
  for (let i = 0; i < 10; i++) {
    Stride.step(w, DT, inp);
    preSwing &&= w.feet.every(f => f.down);
    for (let k = 0; k < 2; k++) {
      world(w, FT[k], tmp);
      drift = Math.max(drift, Math.hypot(tmp[0] - balls[k][0], tmp[1] - balls[k][1], tmp[2] - balls[k][2]));
    }
  }
  check('resume holds both live contacts until ready, then moves on',
    preSwing && drift < 1e-6 && (() => {
      inp.speed = 1.1;
      for (let i = 0; i < 60; i++) Stride.step(w, DT, inp);
      return w.steps >= 2;
    })(), `foot drift ${fmt(drift * 1000, 3)} mm`);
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
  // Deepest sink beyond standing in a placed body: [legs against each other, any pair].
  return (prims, worst) => {
    for (let p = 0, q = 0; p < pairs.length; p += 3, q++) {
      const e = sink(prims, pairs[p], pairs[p + 1]) - base[q];
      if (pairs[p + 2] && e > worst[0]) worst[0] = e;
      if (e > worst[1]) worst[1] = e;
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
    let worstT = 0, under = 0, bone = 0, jump = 0, notUp = 0, walked = Infinity;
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
      // Handover: the walker's standing pose where the get-up ended.
      Stride.reset(w, r.ax, r.az, r.ayaw);
      const c = Math.cos(r.ayaw), s = Math.sin(r.ayaw), P = w.pose.pos;
      for (let j = 0; j < 21; j++) {
        const x = r.ax + P[j * 3] * c + P[j * 3 + 2] * s, z = r.az - P[j * 3] * s + P[j * 3 + 2] * c;
        jump = Math.max(jump, Math.hypot(x - r.P[j * 3], r.floor + P[j * 3 + 1] - r.P[j * 3 + 1], z - r.P[j * 3 + 2]));
      }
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
    check(`${tag}: the walker takes over without a jump (≤ 3 cm)`, jump < 0.03, `${fmt(jump * 100, 1)} cm`);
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

// How drunk he is drifts (Stride.drift): between its bounds, over most of them, smoothly, and
// differently for each seed.
{
  let lo = 1, hi = 0, rate = 0, apart = 0;
  const runs = [];
  for (let seed = 1; seed <= 8; seed++) {
    const w = Stride.create(Figure.SLEEPER, seed, 0.85);
    Stride.drift(w, 0.62, 1.0);
    Stride.reset(w, 0, 0, 0);
    const inp = { speed: 0.9, run: 0, goal: NaN, solid: null }, Ts = [];
    let was = w.T;
    for (let t = 0; t < 600; t += DT) {
      Stride.step(w, DT, inp);
      lo = Math.min(lo, w.T); hi = Math.max(hi, w.T);
      rate = Math.max(rate, Math.abs(w.T - was) / DT); was = w.T;
      Ts.push(w.T);
    }
    runs.push(Ts);
  }
  for (let i = 0; i < runs[0].length; i++) apart = Math.max(apart, Math.abs(runs[0][i] - runs[1][i]));
  check('drift: T stays between 0.62 and 1.0 and spans most of it', lo >= 0.62 && hi <= 1.0 && lo < 0.68 && hi > 0.94, `${fmt(lo)} to ${fmt(hi)} over 8 × 10 min`);
  check('drift: T never jumps (≤ 0.03 a second)', rate <= 0.03, `${fmt(rate, 4)} a second`);
  check('drift: another seed drifts differently', apart > 0.1, `max apart ${fmt(apart)}`);
}

// Very drunk, a stumble now and then takes him down: never sober, rarely at the low end,
// about once every 1 to 4 minutes at 0.85, more often at his drunkest.
{
  const rate = (T) => {
    let falls = 0, time = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const w = Stride.create(Figure.SLEEPER, seed, T);
      Stride.reset(w, 0, 0, 0);
      const inp = { speed: 0.9, run: 0, goal: NaN, solid: null };
      for (let t = 0; t < 300; t += DT) { Stride.step(w, DT, inp); falls += w.fallNow; time += DT; }
    }
    return falls / time * 60;
  };
  const r15 = rate(0.15), r62 = rate(0.62), r85 = rate(0.85), r100 = rate(1.0);
  check('falls on his own: never sober, rarely at T 0.62', r15 === 0 && r62 < 0.1, `${fmt(r15, 2)} and ${fmt(r62, 2)} a minute`);
  check('falls on his own: now and then at T 0.85 (every 1 to 4 min)', r85 >= 0.25 && r85 <= 1, `${fmt(r85, 2)} a minute`);
  check('falls on his own: more often at T 1.0', r100 > r85 * 1.5, `${fmt(r100, 2)} a minute`);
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
    let notUp = 0, fastT = Infinity, worstT = 0, under = 0, through = -1, walked = Infinity, jump = 0;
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
      const c = Math.cos(r.ayaw), s = Math.sin(r.ayaw), P = w.pose.pos;
      for (let j = 0; j < 21; j++) {
        const x = r.ax + P[j * 3] * c + P[j * 3 + 2] * s, z = r.az - P[j * 3] * s + P[j * 3 + 2] * c;
        jump = Math.max(jump, Math.hypot(x - r.P[j * 3], r.floor + P[j * 3 + 1] - r.P[j * 3 + 1], z - r.P[j * 3 + 2]));
      }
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
    check(`${tag}: the walker takes over without a jump (≤ 3 cm)`, jump < 0.03, `${fmt(jump * 100, 1)} cm`);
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
    let notSit = 0, notUp = 0, fastT = Infinity, worstT = 0, under = 0, through = -1, jump = 0, walked = Infinity;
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
      const c = Math.cos(r.ayaw), s = Math.sin(r.ayaw), P = w.pose.pos;
      for (let j = 0; j < 21; j++) {
        const x = w.x + P[j * 3] * c + P[j * 3 + 2] * s, z = w.z - P[j * 3] * s + P[j * 3 + 2] * c;
        jump = Math.max(jump, Math.hypot(x - r.P[j * 3], r.floor + P[j * 3 + 1] - r.P[j * 3 + 1], z - r.P[j * 3 + 2]));
      }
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
    check(`${tag}: the walker takes over without a jump (≤ 3 cm)`, jump < 0.03, `${fmt(jump * 100, 1)} cm`);
    check(`${tag}: he walks on after (≥ 5 steps in 4 s)`, walked >= 5, `fewest ${walked}`);
  }
}

// Slowing down to a pause in Stride: stays balanced and steps far less often than walking.
{
  const w = Stride.create(Figure.SLEEPER, 5, 0.85);
  Stride.reset(w, 0, 0, 0);
  let com = 0;
  for (let t = 0; t < 15; t += DT) {
    Stride.step(w, DT, { speed: 0.04, run: 0, goal: 0, solid: null });
    if (w.feet[w.stance].down) com = Math.max(com, Math.hypot(w.x - w.sx, w.z - w.sz));
  }
  const rate = w.steps / 15;
  check('fading pause: stays balanced and slows cadence (< 1.1 steps/s)', com < 0.6 && rate < 1.1, `${fmt(rate, 2)} steps/s, COM ${fmt(com, 2)} m`);
}

console.log(fails ? `PEOPLE FAIL: ${fails} of ${passes + fails} checks` : `PEOPLE ok: ${passes} checks`);
process.exit(fails ? 1 : 0);
