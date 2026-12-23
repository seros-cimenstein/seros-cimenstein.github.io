#!/usr/bin/env node
/* node tools/level0/roam-world2.js [--out DIR]
   A real round trip through the page: no teleports, simulated clock or
   private physics loop. Look with the bench hook, walk with W and Shift. */
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { homedir } = require('node:os');
const { launch } = require('./headless.js');
const { parseArgs } = require('node:util');
const { values } = parseArgs({ options: { out: { type: 'string' } } });
const dir = path.resolve(values.out || path.join(homedir(), '.cache/level0/phase2/roam'));

// The Room 0 route is fixed up to the north edge of the classic ring.
// Use world-walk's collar centre lines and way.path from there, then a
// standing, reversible stretch of the same walk that world-eye follows.
function excursion(seed) {
  const Gen = require('../../level0/world/20-generate.js');
  const { walk } = require('./world-walker.js');
  const world = Gen.create(seed), { home } = Gen.describe(world);
  const body = require('../../level0/feel/body-world-spans.js').spans(world);
  const { BODY_R, STAND_H, STEP_UP } = require('../../level0/feel/body.js');
  const [north,south,west,east] = home.corridor;
  const x = r => (r.x0+r.x1)/8, z = r => (r.z0+r.z1)/8;
  const entry = [-4.5,z(north)];
  const routes = home.waysOut.map((way,index) => {
    const mouth = way.path[0], rim = way.side === '-x' ? west : way.side === '+x' ? east :
      Math.abs(mouth.x/4-x(west)) < Math.abs(mouth.x/4-x(east)) ? west : east;
    const ring = [entry];
    if (way.side !== '-z') ring.push([x(rim),z(north)]);
    if (way.side === '+z') ring.push([x(rim),z(south)]);
    ring.push([mouth.x/4,mouth.z/4]);
    const length = ring.reduce((n,[a,b],i) => i ? n+Math.hypot(a-ring[i-1][0],b-ring[i-1][1]) : 0,0);
    return { way,index,ring,length };
  });
  // Omit redundant steering targets only along a clear, level corridor.
  // Include the approach tolerance in the swept radius in both directions.
  function clear(a,b) {
    const n = Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)*8);
    for (let i=0; i<=n; i++) {
      const x = a.x+(b.x-a.x)*i/n, z = a.z+(b.z-a.z)*i/n;
      const s = body.supportAt(x,z,a.feet);
      const [px,pz,overlap] = body.pushOut(x,z,BODY_R+.14,a.feet,STAND_H,STEP_UP);
      if (s.solid || s.floorY !== a.feet || overlap || px !== x || pz !== z) return false;
    }
    return true;
  }
  // The walker may brush a corner. Follow the same steps, halved, a little
  // further off the wall, where the approach tolerance still fits.
  function ease(p) {
    const [x,z] = body.pushOut(p.x,p.z,BODY_R+.15,p.feet,STAND_H,STEP_UP);
    return { ...p,x,z };
  }
  for (const {way,index,ring} of routes.sort((a,b) => a.length-b.length)) {
    const end = way.path.at(-1), sign = way.side[0] === '+' ? 1 : -1;
    const start = { x:end.x/4, z:end.z/4, feet:way.y/1000, hx:0, hz:0 };
    start['h'+way.side[1]] = sign;
    const path = [];
    for (const p of walk(world,{start,distance:100})) {
      if (p.mode !== 'walk' || p.crouched) break;
      const from = path.at(-1);
      if (from && from.feet === p.feet) path.push(ease({ ...p, x:(from.x+p.x)/2, z:(from.z+p.z)/2 }));
      path.push(ease(p));
      if (Math.hypot(p.x-way.x/4,p.z-way.z/4) < 35) continue;
      const trail = [];
      for (let i=0; i<path.length-1;) {
        let j = Math.min(i+32,path.length-1);
        while (j>i && !clear(path[i],path[j])) j--;
        if (j === i) break;
        trail.push([path[j].x,path[j].z]);
        i = j;
      }
      const last = path.at(-1);
      if (trail.at(-1)?.[0] === last.x && trail.at(-1)[1] === last.z) return { index,ring,trail };
      break;
    }
  }
  throw Error('No reversible standing walk 35 m beyond the collar');
}

async function start({ index,ring,trail }) {
  const raf = () => new Promise(requestAnimationFrame);
  async function settle() {
    const start = performance.now();
    while (!window.__l0?.settled()) {
      if (performance.now() - start > 15000) throw Error('Page did not settle');
      await raf();
    }
  }
  await settle();
  __l0.setSeed(42);
  await settle();
  const gl = document.querySelector('#scene-gl').getContext('webgl2');
  const way = Level0Seam.waysOut(42)[index], cut = way.switch;
  const metres = p => [p.x / 4, p.z / 4];
  const [, bend, turn, exit] = way.path.map(metres);
  const near = metres(cut), far = metres(cut);
  const axis = cut.axis === 'x' ? 0 : 1;
  near[axis] -= .48 * cut.hand; far[axis] += .48 * cut.hand;
  // Seed 42: Room 0's west door, through the guard to the lit ring.
  const home = [6, 5];
  const approach = [home, [-.5, 4.5], [-.5, 1.5], [-1.5, 1.5], [-1.5, -7.5],
    [-3.5, -7.5], [-3.5, -27.5], [-4.5, -27.5], ...ring, bend];
  const wing = [turn, exit, ...trail];
  // Keep the same 16 s per-target limit on the long straight ring legs.
  const route = [[...approach, near], [far], wing, [...wing.slice(0, -1).reverse(), ...approach.reverse()]]
    .map(points => points.flatMap(([x,z],i) => {
      const [a,b] = points[i-1] || [x,z];
      const n = Math.max(1,Math.ceil(Math.hypot(x-a,z-b)/16));
      return Array.from({length:n},(_,k) => [a+(x-a)*(k+1)/n,b+(z-b)*(k+1)/n]);
    }));
  const old = BodyWorld.raycaster(Level0, Arch.level0), spans = BodyWorld.spans(WorldTiles.world());
  const times = [], flips = [], problems = [];
  let previous, lastFrame, walking, streamReady, streamed, frames = 0, dist = 0, tape;
  const inBox = (r, b) => r.x * 4 >= b.x0 && r.x * 4 < b.x1 && r.z * 4 >= b.z0 && r.z * 4 < b.z1;
  const stream = Level0GL.stream, frame = Level0GL.frame;
  Level0GL.stream = (...args) => {
    // It starts on the ring, 12 m before the entry leg.
    if (!streamed && !inBox(__l0.roam(), { x0: way.entry.x0 - 48, z0: way.entry.z0 - 48, x1: way.entry.x1 + 48, z1: way.entry.z1 + 48 })) {
      problems.push('Stream started away from the way out');
    }
    streamed = true;
    return streamReady = stream(...args);
  };
  Level0GL.frame = options => {
    const ok = frame(options), now = performance.now(), r = __l0.roam();
    const check = (pass, msg) => { if (!pass) problems.push(`${msg} at ${r.x},${r.z}`); };
    const side = Level0Seam.side(r.x, r.feet, r.z), classic = side === 'old';
    check(ok && options.oldWeight === +classic && !!options.old === classic, 'Wrong renderer');
    check(!options.vhs || options.tape.osd === false, 'Double OSD');
    tape = options.vhs;
    if (!classic) check(Level0.windowChunk()[0] === 1e9 && Level0GL.stats().drawn > 0, 'Window or tiles');
    const w = classic ? old : spans, s = w.supportAt(r.x, r.z, r.feet);
    check(!s.solid && !__l0.solid(r.x, r.z) && s.ceilY >= r.ey, 'Body inside solid');
    const [x, z, overlap] = w.pushOut(r.x, r.z, Body.BODY_R, r.feet, Body.STAND_H, Body.STEP_UP);
    check(!overlap && Math.hypot(x - r.x, z - r.z) < 1e-5, 'Overlapping wall');
    if (previous) {
      const step = Math.hypot(previous.x - r.x, previous.z - r.z);
      check(step <= .321, `Discontinuous position: ${step} m from ${previous.x},${previous.z}`);
      dist += step;
      if (side !== previous.side) {
        const signed = p => (p[cut.axis] - cut[cut.axis] / 4) * cut.hand;
        check(inBox(r, way.middle) && inBox(previous, way.middle) && signed(r) * signed(previous) <= 0,
          'Switched off plane');
        check(classic || streamReady, 'Switched before ready');
        flips.push(side);
      }
    }
    previous = { ...r, side };
    if (walking && lastFrame) times.push(now - lastFrame);
    lastFrame = walking ? now : 0;
    frames++;
    return ok;
  };
  document.querySelector('[data-roam]').click();
  await settle();
  if (!tape || !previous || Math.hypot(previous.x - home[0], previous.z - home[1]) > 3) throw Error('Not in Room 0 on tape');
  const key = (code, down, fast) => document.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup',
    { code, shiftKey: fast, bubbles: true, cancelable: true }));
  window.walk = async i => {
    let hurry;
    walking = true;
    // One bounded browser call per group; a circuit can now be >400 m.
    for (const [x, z] of route[i].splice(0, 5)) {
      const start = performance.now();
      for (;;) {
        const r = __l0.roam(), dx = x - r.x, dz = z - r.z, distance = Math.hypot(dx, dz);
        if (problems.length) throw Error(problems[0]);
        if (distance < .14) break;
        if (performance.now() - start > 16000) throw Error(`Stuck at ${r.x},${r.z} aiming for ${x},${z}`);
        __l0.look(Math.atan2(dx, dz) * 180 / Math.PI, 0);
        if (hurry !== (distance > .7)) key('KeyW', true, hurry = distance > .7);
        await raf();
      }
    }
    key('KeyW', false);
    walking = false;
    await settle();
    if (route[i].length) return null;
    if (i === 2) {
      if (Math.hypot(previous.x - way.x / 4, previous.z - way.z / 4) < 30) throw Error('Short walk beyond collar');
      key('KeyV', true); key('KeyV', false);
      await settle();
      if (tape) throw Error('V did not switch to clean');
      document.getElementById('roam-vhs').click();
    }
    if (previous.side !== (i === 0 || i === 3 ? 'old' : 'new')) throw Error('Shot on wrong side');
    __l0.look(i < 2 ? Math.atan2(turn[0] - bend[0], turn[1] - bend[1]) * 180 / Math.PI : i === 2 ? -113 : 180, 0);
    await settle();
    if (!tape || gl.getError() !== gl.NO_ERROR) throw Error('VHS or GL error');
    if (problems.length) throw Error(problems[0]);
    return [previous.x, previous.z];
  };
  window.results = () => {
    if (problems.length) throw Error(problems[0]);
    if (!streamed || previous.side !== 'old' || Math.hypot(previous.x - home[0], previous.z - home[1]) > .4 || WorldTiles.bytes()) {
      throw Error('Did not return to the classic rooms with the stream released');
    }
    times.sort((a, b) => a - b);
    return { frames, dist, flips, p95: times[Math.ceil(times.length * .95) - 1] };
  };
}

async function main() {
  const page = await launch({ timeout: 100000 });
  try {
    await page.open('/index.html?bench');
    const route = excursion(42);
    console.log('ring and trail:', JSON.stringify(route));
    await page.evaluate(`(${start})(${JSON.stringify(route)})`);
    for (const [i, name] of ['before', 'after', '30m', 'home'].entries()) {
      let pos;
      do { pos = await page.evaluate(`walk(${i})`); } while (!pos);
      await page.screenshot(path.join(dir, name + '.png'), '#scene-gl');
      console.log(`${name}: ${pos.map(v => v.toFixed(2)).join(', ')} m`);
    }
    const { frames, dist, flips, p95 } = await page.evaluate('results()');
    assert.deepEqual(flips, ['new', 'old']);
    assert(dist >= 180, `Round trip too short: ${dist} m`);
    assert.deepEqual(page.errors, []);
    console.log(`ok roam-world2: ${dist.toFixed(1)} m, ${frames} frames, two switches, PNGs in ${dir}`);
    console.log(`Moving frame p95: ${p95.toFixed(2)} ms (SwiftShader, not a phone)`);
  } catch (error) {
    if (page.errors.length) console.error(page.errors.join('\n'));
    throw error;
  } finally { await page.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
