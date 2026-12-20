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

async function start() {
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
  const way = Level0Seam.waysOut(42)[0], cut = way.switch;
  const metres = p => [p.x / 4, p.z / 4];
  const [mouth, bend, turn, exit] = way.path.map(metres);
  const near = metres(cut), far = metres(cut);
  const axis = cut.axis === 'x' ? 0 : 1;
  near[axis] -= .48 * cut.hand; far[axis] += .48 * cut.hand;
  // Seed 42: Room 0's west door, through the guard, then along the lit
  // ring. Two more bends beyond the far mouth lead to the open floor.
  const home = [6, 5];
  const approach = [home, [-.5, 4.5], [-.5, 1.5], [-1.5, 1.5], [-1.5, -7.5],
    [-3.5, -7.5], [-3.5, -27.5], [-4.5, -27.5], [-4.5, -34.5], mouth, bend];
  const wing = [turn, exit, [-19.5, -54], [-27, -54], [-27, -59], [-28, -59], [-28, -81]];
  const route = [[...approach, near], [far], wing, [...wing.slice(0, -1).reverse(), ...approach.reverse()]];
  const old = BodyWorld.raycaster(Level0, Arch.level0), spans = BodyWorld.spans(WorldTiles.world());
  const times = [], flips = [], problems = [];
  let previous, lastFrame, walking, streamReady, streamed, frames = 0, dist = 0, tape;
  const inBox = (r, b) => r.x * 4 >= b.x0 && r.x * 4 < b.x1 && r.z * 4 >= b.z0 && r.z * 4 < b.z1;
  const stream = Level0GL.stream, frame = Level0GL.frame;
  Level0GL.stream = (...args) => {
    if (!streamed && !inBox(__l0.roam(), way.entry)) problems.push('Stream missed the entry leg');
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
      check(step <= .321, 'Discontinuous position');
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
    for (const [x, z] of route[i]) {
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
    await page.open('/index.html?world=2&bench');
    await page.evaluate(`(${start})()`);
    for (const [i, name] of ['before', 'after', '30m', 'home'].entries()) {
      const pos = await page.evaluate(`walk(${i})`);
      await page.screenshot(path.join(dir, name + '.png'), '#scene-gl');
      console.log(`${name}: ${pos.map(v => v.toFixed(2)).join(', ')} m`);
    }
    const { frames, dist, flips, p95 } = await page.evaluate('results()');
    assert.deepEqual(flips, ['new', 'old']);
    assert.deepEqual(page.errors, []);
    console.log(`ok roam-world2: ${dist.toFixed(1)} m, ${frames} frames, two switches, PNGs in ${dir}`);
    console.log(`Moving frame p95: ${p95.toFixed(2)} ms (SwiftShader, not a phone)`);
  } catch (error) {
    if (page.errors.length) console.error(page.errors.join('\n'));
    throw error;
  } finally { await page.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
