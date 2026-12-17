#!/usr/bin/env node
// node tools/level0/biome-material-check.js — same geometry and light, with and without finishes.
'use strict';
const assert = require('node:assert/strict');
const { ROOT, requireArch, requireQuantum, loadRenderer } = require('../lib/engine.js');
const Q = requireQuantum(), { CS } = Q;
class ImageData { constructor(w, h) { this.data = new Uint8ClampedArray(w * h * 4); } }

const Arch = requireArch();
function fixture(seed) {
  const win = { Arch };
  loadRenderer(ROOT, ['window', 'ImageData', 'performance'], [win, ImageData, performance],
    (src, file) => file.endsWith('/render.js') ? src.replace('for (const link of links)', 'window.parts = S; for (const link of links)') : src);
  const L = win.Level0;
  L.setSeed(seed, true);
  const sys = Q.create({ seed, edgeOf: L.edgeFor });
  const plans = new Map();
  L.setPlanSource((x, z) => plans.get(`${x},${z}`));
  function install(cx, cz, plan) {
    plans.set(`${cx},${cz}`, plan);
    L.invalidate(cx, cz);
    L.refreshChunk(cx, cz);
  }
  function draw(x, z, yaw = 0, pitch = -90, height = 1.6) {
    const eye = [x, height, z], t = L.makeTarget(192, 120);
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
  return { L, sys, install, draw, parts: win.parts };
}

// Centre sample is a real surface, not a sky or seam. Measure relative
// brightness at adjacent pixels as well as hue: recolouring alone is not pile.
function sample(t, halfHeight = 16) {
  const data = t.img.data;
  let r = 0, g = 0, b = 0, grain = 0;
  for (let y = 60 - halfHeight; y < 60 + halfHeight; y++) for (let x = 80; x < 112; x++) {
    const i = (y * t.w + x) * 4;
    r += data[i]; g += data[i + 1]; b += data[i + 2];
    // The ribs rotate between tiles. Measure contrast along both axes.
    grain += Math.max(Math.abs(data[i] - data[i + 4]), Math.abs(data[i] - data[i + t.w * 4]));
  }
  const n = 64 * halfHeight;
  return [r / n, g / n, b / n, grain / r];
}

const primary = fixture(20261109);
const { L, sys, install, draw, parts } = primary;
L.focus(6,6,1.6);
assert(!parts.wTint.some(Boolean));
for (let i = 0; i < parts.WW; i++) assert.equal(parts.tintAt(i,i), parts.TINT_LUT[0]);
// Four distinct tints at neighbouring cell centres, then a protected tour corner.
{
  const { wTint, WW, windowFlags, tintAt, TINT_LUT: lut } = parts;
  const keys = [6,7,8,9];
  [wTint[0],wTint[1],wTint[WW],wTint[WW+1]] = keys;
  windowFlags();
  const blend = tintAt(.75,1.25);
  for (let i = 0; i < 6; i++) {
    const expected = (3*lut[6][i] + lut[7][i] + 9*lut[8][i] + 3*lut[9][i]) / 16;
    assert(Math.abs(blend[i] - expected) < 1e-6, `tint channel ${i}`);
  }
  wTint[0] = 0;
  windowFlags();
  assert.equal(tintAt(.75,.75), lut[0]);
  assert.equal(tintAt(.75,1.25), lut[8]);
  wTint.fill(0);
  windowFlags();
}
const plain = p => ({ ...p, finF: new Uint8Array(CS * CS), finW: 0, finC: 0 });

// Find a real carpeted cell facing a wall, away from fixtures and changes of level.
function findView({ L, sys, install, parts }, index, level) {
  for (let cz = -13; cz <= 13; cz++) for (let cx = -13; cx <= 13; cx++) {
    const region = sys.prepare(cx, cz, 0);
    if (region?.biome?.index !== index || region.biome.level !== level) continue;
    sys.measure(region, 0);
    const plan = sys.layout(region);
    if (plan.connector || plan.relief.length || plan.open.some(Boolean)) continue;
    const x0 = cx * CS, z0 = cz * CS;
    L.focus(x0 + 8, z0 + 8, 1.6);
    install(cx, cz, plan);
    for (let j = 2; j < CS - 2; j++) for (let i = 2; i < CS - 2; i++) {
      const k = j * CS + i, x = x0 + i + .5, z = z0 + j + .5;
      if (plan.lamp[k] || ![k, k+1, k-1, k+CS, k-CS].every(n => plan.finF[n] === index)) continue;
      const [px,pz,blocked] = L.segPush(x,z,.6,0);
      if (blocked || x !== px || z !== pz || L.lightAt(x,z) < .4 || plan.ceil[k] !== parts.CEIL) continue;
      for (const [yaw, dx, dz] of [[0,0,1],[90,1,0],[180,0,-1],[270,-1,0]]) {
        const dist = L.probeRay(x, 1.6, z, dx, 0, dz).t;
        if (dist > .8 && dist < 2) return { cx, cz, plan, x, z, yaw };
      }
    }
  }
}

// Toggle just the fixture code, keeping the ceiling light map identical.
// Looking straight up converts pixel radius to metres without foreshortening.
function downlight({ parts, draw }, x, z) {
  const { wLamp, WW, windowState: { wox, woz } } = parts;
  const cell = Math.floor(z-woz)*WW + Math.floor(x-wox);
  const ceiling = code => { wLamp[cell] = code; return draw(x,z,0,90); };
  const lit = ceiling(1), dim = ceiling(3), dead = ceiling(2), bare = ceiling(0);
  const scale = (parts.CEIL - 1.6) / (lit.w * .5245);
  let lens = 0, rim = 0;
  for (let i = 0; i < lit.px.length; i++) {
    const r2 = ((i % lit.w + .5 - lit.w/2) ** 2 + ((i / lit.w | 0) + .5 - lit.h/2) ** 2) * scale ** 2;
    if (r2 >= .0121) assert.equal(lit.px[i], bare.px[i], `outside disc ${Math.sqrt(r2)}`);
    else if (r2 > .0085) {
      assert.equal(lit.px[i], dead.px[i]);
      if (bare.px[i] !== lit.px[i]) rim++;
    } else {
      assert(lit.img.data[4*i] > dim.img.data[4*i] && dim.img.data[4*i] > dead.img.data[4*i]);
      lens++;
    }
  }
  assert(lens > 250 && rim > 80, `downlight ${lens} lens, ${rim} rim`);
}

function check(index, level) {
  const row = Arch.BIOMES[index], label = `${row.id} level ${level}`;
  let scene = primary, view = findView(scene,index,level);
  for (const seed of [42,7,1]) {
    if (view) break;
    scene = fixture(seed);
    view = findView(scene,index,level);
  }
  assert(view, `no view for ${label}`);
  const { L, install, draw, parts } = scene;
  const { cx, cz, plan, x, z, yaw } = view;
  const views = p => {
    install(cx, cz, p);
    return [draw(x,z,yaw,0), draw(x,z), draw(x,z,0,90), draw(x+CS,z)];
  };
  const base = views(plain(plan)), wing = views(plan);
  for (let i = 0; i < wing.length; i++) assert.deepEqual(wing[i].depth, base[i].depth, label);
  assert.notDeepEqual(sample(wing[1]), sample(base[1]), `missing carpet: ${label}`);
  if (level === 1) assert.deepEqual(sample(wing[0]), sample(base[0]), `wall leak: ${label}`);
  else assert.notDeepEqual(sample(wing[0]), sample(base[0]), `missing wall: ${label}`);
  assert.deepEqual(wing[3].px, base[3].px, `neighbour leak: ${label}`);
  // Check plaster directly. Also substitute a different texture for the tile
  // families so their ceiling index cannot silently fall back to classic.
  const tile = parts.CEILS[index];
  if (row.ceiling === 'tile' || level < 3) assert.deepEqual(sample(wing[2]), sample(base[2]), label);
  else assert.notDeepEqual(sample(wing[2]), sample(base[2]), label);
  parts.CEILS[index] = parts.CARPET;
  const ceiling = sample(draw(x,z,0,90));
  parts.CEILS[index] = tile;
  if (level === 3) assert.notDeepEqual(ceiling, sample(base[2]), `missing ceiling plane: ${label}`);
  else assert.deepEqual(ceiling, sample(base[2]), `ceiling leak: ${label}`);
  const [r,g,b,grain] = sample(wing[1]), [a,c,d,relief] = sample(wing[0]);
  if (index === 1 || index === 2) {
    assert(index === 1 ? r > b && b > g + 8 : g > b && b > r + 16, `missing plum or teal: ${label}`);
    if (level === 3) {
      assert(index === 1 ? d > .75*a : a > 1.25*c && c > d, `missing ivory or peach: ${label}`);
      assert(grain > .07 && relief > .015, `flat finish: ${label}`);
    }
  }
  if (row.light.lamp && level === 3) {
    assert(plan.tint.every(v => v === 2 + index), label);
    assert.deepEqual(parts.TINT_LUT[2 + index], [...row.light.lamp, ...row.light.fog]);
    const [sr,sg,sb] = sample(draw(x,z,yaw,0,row.skirt.h/2), 1);
    const [cr,cg,cb] = sample(wing[2]);
    const colors = `${label}: floor ${r},${g},${b}; wall ${a},${c},${d}; skirt ${sr},${sg},${sb}; ceiling ${cr},${cg},${cb}`;
    if (row.id === 'red-runner') {
      assert(r > 4*g && r > 4*b && a < r/2 && sr > 2*a && sr > sg && sg > sb && cr > cg && cg > cb, colors);
    } else if (row.id === 'blue-passage') {
      assert(g > 2*c && d > c && c > a && sb > sg && sg > sr && cb > cr, colors);
    } else if (row.id === 'white-box') {
      assert(r > g && g > b && a > 2*r && Math.abs(a-c) < 3 && sr > r && Math.abs(sr-sg) < 3 && cg > cb, colors);
    } else if (row.id === 'service') {
      const [tr,tg,tb] = sample(draw(x,z,yaw,0,.9));
      assert(g > b && a > c && c > d && tr > a && tg > tb && sr < tr && sg > sb && cg > cb, colors);
    }
    if (row.fixture === 'downlight') downlight(scene,x,z);
  }
  const field = L.lampFieldAt(x,z,1.6);
  assert.equal(field.finish, index);
  assert(Math.abs(field.finishMix - row.sound.damping) < 1e-6);
  assert.equal(field.stepHz, row.sound.stepHz);
  assert.equal(field.area, Arch.BIOMES[plan.finC].sound.area);
  assert.equal(L.lampFieldAt(x,z,101).finish, 0);
  L.focus(x + CS,z,1.6);
  assert.deepEqual(draw(x,z).px, wing[1].px, `finish shifted: ${label}`);
}
for (let index = 1; index < Arch.BIOMES.length; index++) check(index, 3);
check(1, 1);

// A west seam belongs to the eastern chunk. Only the room facing each
// side may colour it, including when the western room has the only finish.
const east = sys.prepare(-6,-2,0), west = sys.prepare(-7,-2,0);
sys.measure(east,0); sys.measure(west,0);
const e = plain(sys.layout(east)), w = plain(sys.layout(west));
const i = e.seam.W.findIndex((bit,i) => !bit && i > 1 && i < 14);
assert(i >= 0 && e.seam.ownW);
const x = east.cx * CS, z = east.cz * CS + i + .5;
L.focus(x,z,1.6);
// Load both sides before comparing: otherwise the eastern preview initially
// bakes against the western diagnostic shell instead of its measured plan.
install(west.cx,west.cz,w);
function faces(a,b) {
  install(east.cx,east.cz,{ ...e, finW: a });
  install(west.cx,west.cz,{ ...w, finW: b });
  return [sample(draw(x+.9,z,270,0)), sample(draw(x-.6,z,90,0))];
}
const ordinary = faces(0,0), eastern = faces(1,0), western = faces(0,2);
assert.notDeepEqual(eastern[0], ordinary[0]); assert.deepEqual(eastern[1], ordinary[1]);
assert.deepEqual(western[0], ordinary[0]); assert.notDeepEqual(western[1], ordinary[1]);
console.log('BIOME MATERIALS ok: floor, facing walls, dado, skirting, ceiling, downlights, tint, acoustics, column/volume, depth, neighbour, shift');
