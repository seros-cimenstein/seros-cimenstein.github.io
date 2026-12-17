#!/usr/bin/env node
// node tools/level0/biome-material-check.js — same geometry and light, with and without finishes.
'use strict';
const assert = require('node:assert/strict');
const { ROOT, requireArch, requireQuantum, loadRenderer } = require('../lib/engine.js');
const Q = requireQuantum(), { CS } = Q;
class ImageData { constructor(w, h) { this.data = new Uint8ClampedArray(w * h * 4); } }

function fixture(seed, generatorRevision = 4) {
  const win = { Arch: requireArch() };
  loadRenderer(ROOT, ['window', 'ImageData', 'performance'], [win, ImageData, performance]);
  const L = win.Level0;
  L.setSeed(seed, true);
  const sys = Q.create({ seed, generatorRevision, edgeOf: (x, z, side) => L.edgeFor(x, z, side) });
  const plans = new Map();
  L.setPlanSource((x, z) => plans.get(`${x},${z}`));
  function build(x, z) {
    const r = sys.prepare(x, z, 0);
    sys.measure(r, 0);
    const plan = sys.layout(r);
    return (enabled) => {
      if (enabled === null) plans.delete(r.id);
      else plans.set(r.id, enabled ? plan : { ...plan, biome: null });
      L.invalidate(x, z);
      L.refreshChunk(x, z);
    };
  }
  function draw(x, z, yaw = 0, pitch = -90) {
    const eye = [x, 1.6, z], t = L.makeTarget(192, 120);
    L.setRotation(yaw, pitch, 0);
    const fast = L.render(t, eye, L.R, 0, t.h, 0.5245);
    if (!pitch) {
      assert(fast);
      const other = L.makeTarget(t.w, t.h);
      L.renderPixels(other, eye, L.R, 0, t.h, 0.5245);
      assert.deepEqual(t.px, other.px, 'column and volume finishes disagree');
    }
    return t;
  }
  return { L, build, draw };
}

// Centre sample is a real surface, not a sky or seam. Measure relative
// brightness at adjacent pixels as well as hue: recolouring alone is not pile.
function sample(t) {
  const data = t.img.data;
  let r = 0, g = 0, b = 0, grain = 0;
  for (let y = 44; y < 76; y++) for (let x = 80; x < 112; x++) {
    const i = (y * t.w + x) * 4;
    r += data[i]; g += data[i + 1]; b += data[i + 2];
    grain += Math.abs(data[i] - data[i + 4]);
  }
  return [r / 1024, g / 1024, b / 1024, grain / r];
}

const { L, build, draw } = fixture(20261109);
for (const [cx, cz, x, z, yaw, floorZ, office] of [
  [-6, -2, 13, 12.375, 0, 12.375, true], [3, 5, 7.75, 2.75, 90, 4.5, false],
]) {
  const set = build(cx, cz), wx = cx * CS + x, wz = cz * CS;
  L.focus(wx, wz + z, 1.6);
  function views(enabled) {
    set(enabled);
    return [draw(wx, wz + z, yaw, 0), draw(wx, wz + floorZ), draw(wx, wz + z, yaw, 90), draw(wx + CS, wz + z)];
  }
  const plain = views(false), wing = views(true);
  for (let i = 0; i < wing.length; i++) assert.deepEqual(wing[i].depth, plain[i].depth);
  assert.deepEqual(wing[2].px, plain[2].px, 'ceiling changed');
  assert.deepEqual(wing[3].px, plain[3].px, 'leak into neighbour');
  const [r, g, b, grain] = sample(wing[1]), [a, c, d, relief] = sample(wing[0]);
  assert(office ? r > b && b > g + 8 : g > b && b > r + 16, 'missing plum or teal');
  assert(office ? d > 0.75 * a : a > 1.25 * c && c > d, 'missing ivory or peach');
  assert(grain > 0.07 && relief > 0.015, 'flat finish');
  L.focus(wx + CS, wz + z, 1.6);
  assert.deepEqual(draw(wx, wz + floorZ).px, wing[1].px, 'finish moved with window');
}

// Two actual office wings share a border. The formerly plain outer lane
// changes on BOTH sides, then returns after the adjacent plan is replaced.
L.focus(-88, -18, 1.6);
const next = build(-6, -1);
// Use the same refresh path on both sides of the comparison (focus can
// retain a previously baked chunk, whereas invalidate drops its light).
next(null);
const absent = draw(-88, -16);
// An unmeasured neighbour and a measured ordinary neighbour have different
// walls and lighting. Compare each removal against its own complete image.
next(false);
const before = draw(-88, -16);
next(true);
const joined = draw(-88, -16);
assert(sample(before)[1] > sample(before)[2] && sample(joined)[1] < sample(joined)[2]);
next(false);
function checkBorder(expected, label) {
  const pixels = draw(-88, -16).px;
  assert.equal(pixels.length, expected.px.length);
  const first = pixels.findIndex((v, i) => v !== expected.px[i]);
  assert.equal(first, -1, `${label}: first different pixel ${first}`);
}
checkBorder(before, 'ordinary replacement');
next(true);
checkBorder(joined, 'rejoined');
next(null);
checkBorder(absent, 'unloaded neighbour');

// Walk north from z=192. Both central patches (±0.26 m) lie INSIDE
// the wing, on opposite sides of the actual lane threshold at z=189.5.
const entry = fixture(603821), toggle = entry.build(10, 11);
entry.L.focus(163.5, 191, 1.6);
toggle(false);
const old = sample(entry.draw(163.5, 191));
toggle(true);
assert.deepEqual(sample(entry.draw(163.5, 191)), old, 'carpet begins in the open');
const lane = sample(entry.draw(163.5, 188.5));
assert(lane[2] > lane[1], 'carpet missing inside the lane');
console.log('BIOME MATERIALS ok: office, bays, column/volume, depth, ceiling, neighbour, shift, join and entry threshold');

// Isolate joint resolution using actual plans with synthetic asymmetric cuts.
// Probe the production lookup, not a reimplementation of the clipping rules.
{
  const win = { Arch: requireArch() };
  loadRenderer(ROOT, ['window', 'ImageData', 'performance'], [win, ImageData, performance], null,
    (src, file) => file.endsWith('/render.js') ? src.replace('for (const link of links)', 'window.parts = S; for (const link of links)') : src);
  const R = win.Level0, S = win.parts;
  R.setSeed(20261109, true);
  const sys = Q.create({ seed: 20261109, edgeOf: R.edgeFor });
  const plans = new Map();
  R.setPlanSource((x,z) => plans.get(`${x},${z}`));
  const at = (x,z) => {
    const [ox,oz] = R.windowOrigin();
    return S.floorFinishAt(S.layerForStorey(R.windowStorey()),x-ox,z-oz);
  };
  function install(x,z,side,lo,hi,family = 'cleared-office') {
    const r = sys.prepare(x,z,0);
    if (!r.measured) sys.measure(r,0);
    const plan = sys.layout(r), bits = new Uint8Array(CS).fill(1);
    if (side === 'S') bits[7] = 0;
    plans.set(r.id, { ...plan, seam: { ...plan.seam, [side]: bits },
      biome: { family, patches: [[2,2,14,14]], thresholds: [{side,lo,hi,patch:0}] } });
    R.invalidate(x,z);
    R.refreshChunk(x,z);
  }
  R.focus(-88,-18,1.6);
  install(-6,-2,'S',4,10);
  install(-6,-1,'N',6.5,11);
  function joint() {
    for (const z of [-16.5,-15.5]) {
      for (const [u,f] of [[6.49,0],[6.5,1],[7,0],[7.99,0],[8,1],[9.99,1],[10,0]]) {
        assert.equal(at(-96+u,z),f,`joint ${u},${z}`);
      }
    }
  }
  joint();
  const field = (x,z) => R.lampFieldAt(x,z,1.6);
  assert.equal(field(-88,-24).finishMix,1);
  assert.equal(field(-88,-24).finish,1);
  assert.equal(field(-88,-24).crossOpen,0);
  assert.equal(R.lampFieldAt(-88,-24,101).finish,0);
  assert.equal(field(-95,-24).finish,0);
  assert.equal(field(-95,-24).finishMix,1/6);
  assert.equal(field(-94,-24).finishMix,5/6);
  R.focus(-72,-18,1.6);
  joint();
  install(-6,-1,'N',6.5,11,'offset-bays');
  assert.equal(field(-88,-8).finish,2);
  assert(Math.abs(field(-88,-8).finishMix-.6)<1e-6);
  install(-6,-1,'N',6.5,11,'approach-hall');
  assert(Math.abs(field(-88,-8).finishMix-.2)<1e-6);
  for (const z of [-16.5,-15.5]) assert.equal(at(-87,z),0);
  install(-6,-1,'N',6.5,11);
  joint();
  plans.delete('-6,-1');
  R.invalidate(-6,-1);
  R.refreshChunk(-6,-1);
  assert.equal(at(-87,-16.5),0);
  assert.equal(at(-87,-18.5),1);
}
console.log('FITTED JOINTS ok: partial, split, mismatch, shift, rejoin and removal');
