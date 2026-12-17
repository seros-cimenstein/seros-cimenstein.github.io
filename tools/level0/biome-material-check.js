#!/usr/bin/env node
// node tools/level0/biome-material-check.js — same geometry and light, with and without finishes.
'use strict';
const assert = require('node:assert/strict');
const { ROOT, requireArch, requireQuantum, loadRenderer } = require('../lib/engine.js');
const Q = requireQuantum(), { CS } = Q;
class ImageData { constructor(w, h) { this.data = new Uint8ClampedArray(w * h * 4); } }

const Arch = requireArch();
const Body = require('../../level0/feel/body.js');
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
      assert.deepEqual(t.depth, other.depth, 'column and volume depth disagree');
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
  const keys = [6,7,10,11];
  [wTint[0],wTint[1],wTint[WW],wTint[WW+1]] = keys;
  windowFlags();
  const blend = tintAt(.75,1.25);
  for (let i = 0; i < 6; i++) {
    const expected = (3*lut[6][i] + lut[7][i] + 9*lut[10][i] + 3*lut[11][i]) / 16;
    assert(Math.abs(blend[i] - expected) < 1e-6, `tint channel ${i}`);
  }
  wTint[0] = 0;
  windowFlags();
  assert.equal(tintAt(.75,.75), lut[0]);
  assert.equal(tintAt(.75,1.25), lut[10]);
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
      if (plan.lamp[k] || ![k, k+1, k-1, k+CS, k-CS].every(n => (plan.finF[n] & 127) === index)) continue;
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
// Looking straight up converts pixel offsets to metres without foreshortening.
function fixtureShape({ parts, draw }, x, z, strip) {
  const { wLamp, WW, windowState: { wox, woz } } = parts;
  const cell = Math.floor(z-woz)*WW + Math.floor(x-wox);
  const ceiling = code => { wLamp[cell] = code; return draw(x,z,0,90); };
  const lit = ceiling(1), dim = ceiling(3), dead = ceiling(2), bare = ceiling(0);
  const scale = (parts.CEIL - 1.6) / (lit.w * .5245);
  let lens = 0, rim = 0, halo = 0;
  for (let i = 0; i < lit.px.length; i++) {
    const ax = Math.abs(i % lit.w + .5 - lit.w/2) * scale;
    const az = Math.abs((i / lit.w | 0) + .5 - lit.h/2) * scale;
    const r2 = ax*ax + az*az;
    if (strip ? ax >= .06 || az >= .47 : r2 >= .0121) {
      // A dead housing ends at the rim. A lit lamp also spills softly on the ceiling.
      assert.equal(dead.px[i], bare.px[i], `outside fixture ${ax},${az}`);
      const spill = lit.img.data[4*i] - bare.img.data[4*i];
      if (ax > .18 && ax < .22 && az < .08 && spill > 2) halo++;
      if (ax > .2) assert(spill < 60, `lens escaped fixture ${ax},${az}`);
    } else if (strip ? ax > .035 || az > .445 : r2 > .0085) {
      assert.equal(lit.px[i], dead.px[i]);
      if (bare.px[i] !== lit.px[i]) rim++;
    } else if (strip || r2 < .006) {
      assert(lit.img.data[4*i] > dim.img.data[4*i] && dim.img.data[4*i] > dead.img.data[4*i]);
      lens++;
    }
  }
  assert(lens > (strip ? 500 : 180) && rim > (strip ? 400 : 80) && halo > 80,
    `fixture ${lens} lens, ${rim} rim, ${halo} halo`);
}

function check(index, level) {
  const row = Arch.BIOMES[index], label = `${row.id} level ${level}`;
  let scene = primary, view = findView(scene,index,level);
  for (const seed of [42,7,1,2,3,99,1234,777]) {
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
  // Check non-tile ceilings directly. Also substitute a different texture for the tile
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
    if (row.gloss) {
      // Below a metre from the wall the upright view may contain no floor.
      const gloss = parts.GLOSS[index], polished = draw(x,z,yaw,0,.3);
      parts.GLOSS[index] = 0;
      const matte = draw(x,z,yaw,0,.3);
      parts.GLOSS[index] = gloss;
      assert.deepEqual(matte.depth, polished.depth, `mirror changed depth: ${label}`);
      assert.notDeepEqual(matte.px, polished.px, `missing reflection: ${label}`);
    }
    if (row.id === 'red-runner') {
      assert(r > 4*g && r > 4*b && a < r/2 && sr > 2*a && sr > sg && sg > sb && cr > cg && cg > cb, colors);
    } else if (row.id === 'blue-passage') {
      assert(g > 2*c && d > c && c > a && sb > sg && sg > sr && cb > cr, colors);
    } else if (row.id === 'white-box') {
      assert(r > g && g > b && a > 2*r && Math.abs(a-c) < 3 && sr > r && Math.abs(sr-sg) < 3 && cg > cb, colors);
    } else if (row.id === 'service') {
      const [tr,tg,tb] = sample(draw(x,z,yaw,0,.9));
      assert(g > b && a > c && c > d && tr > a && tg > tb && sr < tr && sg > sb && cg > cb, colors);
    } else if (row.id === 'school') {
      const [wr,wg,wb] = sample(draw(x,z,yaw,0,2.1), 4);
      assert(b > g && g > r && a > 1.5*c && a/c > wr/wg && wb > wr && sb > sr && cb > cr && cb < wb,
        `${colors}; render ${wr},${wg},${wb}`);
    } else if (row.id === 'pool') {
      const [tr,tg,tb] = sample(draw(x,z,yaw,0,.8),4);
      assert(b > g && g > r && c > a && tb > tg && tg > tr && tr < a && sb > sg && sg > sr && cb > cr, colors);
    } else if (row.id === 'pink-galleries') {
      assert(r > b && b > g && a > d && d > c && sr > sb && sb > sg && cr > cg && cr < sr, colors);
    } else if (row.id === 'green-concourse') {
      assert(g > b && b > r && c > a && d > a && sg > sr && sg < c && cg < sg, colors);
      // Look down at the stripe boundary. Changing only the axis should turn the bright half a quarter turn.
      const stripe = axis => {
        install(cx,cz,{ ...plan, finF: plan.finF.map(f => (f & 127) | axis) });
        const t = draw(x,z), green = (i,j) => t.img.data[4 * ((60+j)*t.w + 96+i) + 1];
        return [green(-10,-10), green(10,10)];
      };
      const alongX = stripe(0), alongZ = stripe(128);
      assert(alongX[0] < alongZ[0] && alongX[1] > alongZ[1], 'stripe did not turn');
      install(cx,cz,plan);
    }
    if (row.fixture !== 'troffer') fixtureShape(scene,x,z,row.fixture === 'strip');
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

// The first two atria thin from a full member to a partial one; the
// third crosses the storey line in the other direction. Sample every level,
// not just the three that can be seen at once from the ground.
for (const [seed,x,z,id] of [[777,0,10,'pink-galleries'], [3,-6,-4,'pink-galleries'],
  [1,11,-5,'blue-passage'], [1234,-7,-3,'pink-galleries']]) {
  const { connectorAt, STOREY_SPAN } = Arch.level0;
  const sys = Q.create({ seed }), base = connectorAt(x,z,seed);
  assert(['atrium','mezzanine'].includes(base.kind));
  const index = Arch.BIOMES.findIndex(b => b.id === id);
  for (let i = 0; i < base.stories; i++) {
    const cx = x + (base.lower+i)*STOREY_SPAN, r = sys.prepare(cx,z,0);
    sys.measure(r,0);
    const plan = sys.layout(r);
    assert.equal(plan.finW,index,`wall at ${seed}:${r.id}`);
    assert.equal(plan.finC,index,`roof at ${seed}:${r.id}`);
    assert(plan.tint.every(v => v === index+2), `lamp at ${seed}:${r.id}`);
    for (const { i } of connectorAt(cx,z,seed).cells) {
      assert.equal(plan.finF[i] & 127,index,`landing at ${seed}:${r.id}:${i}`);
    }
  }
}

// Standalone flights and the overlook have landings outside the open halls.
for (const [x,z,kind] of [[-3,13,'stairs'],[-7,2,'overlook']]) {
  const c = Arch.level0.connectorAt(x,z,1), r = Q.create({ seed: 1 }).prepare(x,z,0);
  assert.equal(c.kind,kind);
  assert(r.fin.finC && c.cells.some(cell => cell.vari === Arch.level0.STAIR));
  for (const { i } of c.cells) if (c.role[i] === 4) assert.equal(r.fin.finF[i] & 127,r.fin.finC);
}

// The basin is one water plane across two depths and the submerged stair
// treads. The body stands on the mosaic below it, not on the optical plane.
{
  const { L, sys, install, draw, parts } = fixture(42);
  const { WATER, WATER_Y, STAIR } = Arch.level0;
  const world = Body.world(L, Arch.level0);
  const depths = new Set();
  for (const cx of [-1,0]) {
    const cz = -4, region = sys.prepare(cx,cz,0);
    sys.measure(region,0);
    const plan = sys.layout(region);
    assert.equal(Arch.BIOMES[plan.finC].id, 'pool');
    L.focus(cx*CS+8,cz*CS+8,1.6);
    install(cx,cz,plan);
    let treads = 0;
    for (let k = 0; k < CS*CS; k++) {
      if (plan.vari[k] !== WATER && plan.vari[k] !== STAIR) continue;
      const x = cx*CS + (k % CS) + .5, z = cz*CS + (k >> 4) + .5;
      const sup = L.supportAt(x,z,0);
      if (sup.floorY >= WATER_Y) continue;
      assert.equal(sup.vari, WATER);
      const hit = L.probeRay(x,1.6,z,0,-1,0);
      if (hit.hit !== 1) continue; // interior pier
      assert(Math.abs(1.6 - hit.t - WATER_Y) < 1e-6, `uneven surface at ${x},${z}`);
      if (plan.vari[k] === STAIR) treads++;
      else {
        assert(!plan.flGx[k] && !plan.flGz[k]);
        depths.add(Math.round(1000*plan.fl[k]));
      }
    }
    assert(treads);
  }
  assert.deepEqual(depths, new Set([-525,-700]));
  // One metre from the pier at x=11.68. A ray at -47 degrees
  // refracts into its submerged face; at -49 it clears the pier and
  // hits the bed (without refraction it would still hit the wall).
  const pier = pitch => sample(draw(10.68,-53.5,90,pitch,.655),1);
  const dry = pier(-39), line = pier(-43.7), wet = pier(-47), bed = pier(-49);
  assert(line[2] > dry[2] && wet[2] < dry[2], 'missing waterline or submerged band');
  assert(wet[2]/wet[0] > 1.5*dry[2]/dry[0], 'missing blue absorption under water');
  assert(bed[2] > 1.3*wet[2], 'submerged pier does not end at the refracted depth');
  const r = world.place({yaw:90},3.5,-55.5,0);
  const walk = f => world.step(r,{f,s:0},1/60);
  let eased = false;
  for (let i = 0; i < 180; i++) {
    walk(1);
    if (r.eyeH > 1.19 && r.eyeH < 1.59) eased = true;
  }
  assert(eased && r.x > 6 && Math.abs(r.eyeH - 1.18) < 1e-6);
  assert(Math.abs(r.vx - Body.WALK*.7) < .001 && Math.abs(r.ey-r.eyeH+.525) < .001);
  assert.equal(L.lampFieldAt(r.x,r.z,r.ey).vari,WATER);
  const { wLamp, WW, windowState: { wox, woz } } = parts;
  const lamp = Math.floor(r.z-woz)*WW + Math.floor(r.x-wox) + 4;
  // Switching only the fixture directly changes its reflection below
  // the horizon, not the baked light, the water level or the depth buffer.
  wLamp[lamp] = 1;
  draw(r.x,r.z,90,0,r.ey); // both paths at water level
  const lit = draw(r.x,r.z,90,-25,r.ey);
  wLamp[lamp] = 2;
  const dead = draw(r.x,r.z,90,-25,r.ey);
  assert.notDeepEqual(lit.px.subarray(lit.px.length/2),dead.px.subarray(dead.px.length/2));
  assert.deepEqual(lit.depth,dead.depth);
  for (let i = 0; i < 200; i++) walk(-1);
  assert(r.x < 4 && r.eyeH === Body.STAND_EYE && Math.abs(r.ey-r.eyeH) < .01 && !r.air);
}

// Four risers are exactly at the support query's lower tolerance. A round
// trip through eye height on a high storey must not select the level below.
{
  const { L, sys, install } = fixture(2);
  const { STOREY_SPAN, STOREY_H, WATER } = Arch.level0;
  const world = Body.world(L, Arch.level0);
  for (const [s, cz, x, localZ] of [[-2,10,4.5,2.5],[2,7,3.5,8.5]]) {
    const cx = s*STOREY_SPAN, z = cz*CS+localZ, y = s*STOREY_H;
    const region = sys.prepare(cx,cz,0);
    sys.measure(region,0);
    L.focus(x,z,y+1.6);
    install(cx,cz,sys.layout(region));
    const r = world.place({yaw:0},x,z,y);
    for (let i = 0; i < 30; i++) world.step(r,{f:0,s:0},1/60);
    assert(!r.air && Math.abs(r.ey-r.eyeH-y+.7) < 1e-6);
    assert.equal(L.supportAt(x,z,r.ey-r.eyeH).vari,WATER);
  }
}

// A hanging screen isn't a continuation of the panels on its two piers.
{
  const { L, sys, install, draw } = fixture(2);
  const r = sys.prepare(-5,6,0);
  sys.measure(r,0);
  const plan = sys.layout(r);
  const x = -71.5, z = 101.5;
  L.focus(x,z,1.9);
  const screen = finW => {
    install(-5,6,{ ...plan, finW });
    assert(L.probeRay(x,1.9,z,0,0,1).bottom > 1.2);
    return sample(draw(x,z,0,0,1.9));
  };
  const steel = screen(9);
  assert.deepEqual(steel,screen(8));
  assert.deepEqual(steel,screen(0), 'a floor-only fringe still needs a structural screen');
  assert(steel[0] < 20 && steel[2] < 20, 'screen is as bright as a wall');
}

// A stair side arrives as a floor transition (hit 5). Use the same measured
// mezzanine with three finishes, including the side of the second tread.
{
  const { L, sys, install, draw } = fixture(7);
  const region = sys.prepare(5,10,0);
  sys.measure(region,0);
  const plan = sys.layout(region);
  L.focus(90,167,1.6);
  const side = (x, h) => {
    assert.equal(L.probeRay(x,h,167.5,0,0,-1).hit, 5);
    return sample(draw(x,167.5,180,0,h),1);
  };
  install(5,10,{ ...plan, finW: 0 });
  const foot = side(86.75,.045), wall = side(90.5,1);
  install(5,10,{ ...plan, finW: 7 });
  assert.notDeepEqual(side(86.75,.045), foot);
  assert.notDeepEqual(side(90.5,1), wall);
  install(5,10,{ ...plan, finW: 8 });
  const [br,bg] = side(90.5,1.85), [wr,wg] = side(90.5,1.95);
  assert(br/bg > 1.5 * wr/wg, 'school stair dado does not end at 1.9 m');
}

// Relief stays two cells inside the chunk. Put a single sunken tread
// at a real hard opening to test face ownership independently of the
// generator's stair stamp, with both a classic and a different-family deck.
{
  const { L, sys, install, draw } = fixture(42);
  function plan(cx,cz) {
    const r = sys.prepare(cx,cz,0);
    sys.measure(r,0);
    return sys.layout(r);
  }
  for (const [cx,cz,side,k,dx,dz,yaw,deck] of [
    [2,-3,'E',6*CS+15,1,0,90,0],      // pool into classic
    [8,-3,'N',9,0,-1,180,4],           // approach hall into red runner
  ]) {
    const low = plan(cx,cz), high = plan(cx+dx,cz+dz);
    assert(sys.prepare(cx,cz,0).biome.hard & (side === 'E' ? 2 : 4));
    // Both generated pits cross a floor joint within the flight.
    assert(low.vari.includes(Arch.level0.STAIR));
    for (let i = 0; i < CS*CS; i++) {
      if (low.vari[i] === Arch.level0.STAIR) assert.equal(low.finF[i] & 127,low.finC);
    }
    const j = k - (dx + dz*CS)*(CS-1);
    assert(low.seam[side][dx ? k >> 4 : k % CS]);
    assert.equal(high.finF[j] & 127,deck);
    const x = cx*CS + k%CS + .5, z = cz*CS + (k >> 4) + .5;
    L.focus(x,z,1.6);
    install(cx+dx,cz+dz,high);
    const fl = low.fl.slice(), vari = low.vari.slice();
    fl[k] = -Arch.level0.STAIR_RISE;
    vari[k] = Arch.level0.STAIR;
    const face = finish => {
      const finF = low.finF.slice();
      finF[k] = finish;
      install(cx,cz,{ ...low, fl, vari, finF });
      assert.equal(L.probeRay(x,-.09,z,dx,0,dz).hit,5);
      return sample(draw(x,z,yaw,0,-.09),1);
    };
    const own = face(low.finF[k]), carpet = face(0);
    assert.notDeepEqual(own,carpet,'riser ignored the sunken floor');
    if (!deck) assert(own[2] > own[0] && carpet[0] > carpet[2],'pool riser is not mosaic');
  }
}

// The solid tour guard uses a one-cell jamb, not a thin seam cap.
{
  const { L, sys, install, draw } = fixture(42);
  const r = sys.prepare(2,-3,0);
  sys.measure(r,0);
  const plan = sys.layout(r);
  L.focus(40,-40,1.6);
  // The real pool-4 stairs cross a 4 m floor joint before the classic
  // deck. The top riser is at z=-35 and the tread just below it is tiled.
  assert.equal(Arch.BIOMES[plan.finC].id,'pool');
  assert.equal(plan.finF[13*CS+4],0,'mosaic leaked onto the deck');
  install(2,-3,plan);
  assert.equal(L.probeRay(36.5,-.09,-35.5,0,0,1).hit,5);
  const riser = sample(draw(36.5,-35.5,0,0,-.09),1);
  assert(riser[2] > riser[0],'classic carpet on the top basin riser');
  const side = finW => {
    install(2,-3,{ ...plan, finW });
    assert.equal(L.probeRay(35.5,1.6,-31.25,-1,0,0).t,.5);
    return [sample(draw(35.5,-31.25,270,0,.6)),sample(draw(35.5,-30.7,270,0,.6))];
  };
  const [classic,behind] = side(0), [tile,far] = side(plan.finW);
  assert(tile[2] > tile[0] && classic[0] > classic[2], 'pool mosaic stops short of jamb');
  assert.deepEqual(behind,far,'jamb wraps past the turn');
}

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
// Look straight into the cap inside the classic owner of the west seam.
const tip = f => {
  install(west.cx,west.cz,{ ...w, finW:f });
  const z = east.cz*CS + 1.5;
  assert(Math.abs(L.probeRay(x+.15,1.6,z,0,0,-1).t - .5005) < .001);
  return sample(draw(x+.15,z,180,0));
};
assert.notDeepEqual(tip(0),tip(9), 'classic patch on steel wall end');
console.log('BIOME MATERIALS ok: floor, stripes, facing walls, dado, skirting, ceiling, downlights, strips, tint, acoustics, gloss, atria, waterline, refraction, wading, risers, column/volume, depth, neighbour, shift');
