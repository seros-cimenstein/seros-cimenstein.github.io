#!/usr/bin/env node
/* node tools/level0/gl-smoke.js [--shots]
   SwiftShader is a correctness check, never a phone timing result. */
'use strict';

const path = require('node:path');
const { launch, OUT } = require('./headless.js');

async function withPreview(run, seed) {
  const page = await launch({ timeout: 60000 });
  try {
    await page.open('/level0/gl/preview.html?test' + (seed === undefined ? '' : `&seed=${seed}`));
    await page.evaluate('window.ready');
    await run(page);
    if (page.errors.length) throw Error(page.errors.join('\n'));
  } finally { await page.close(); }
}

// Start each seed in its own preview, including a fresh worker and GPU
// context. Finish the whole sweep so one failure doesn't hide the next.
async function withSeeds(run) {
  const { values } = require('node:util').parseArgs({ options: {
    seed: { type:'string', default:'42' }, seeds: { type:'string', default:'1' }
  } });
  const first = Number(values.seed), count = Number(values.seeds);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(count) || count < 1 ||
      !Number.isSafeInteger(first + count)) throw Error('Expected --seed N and --seeds COUNT');
  let failed = 0;
  for (let seed=first; seed<first+count; seed++) {
    console.log(`seed ${seed}`);
    try { await withPreview(run, seed); }
    catch (e) { failed++; console.error(`FAIL seed ${seed}: ${e.message}`); }
  }
  if (failed) throw Error(`Failed on ${failed}/${count} seeds`);
}

// On the actual preview, wait for every full-detail tile within the test
// radius. Test the public streamer as well as the worker transfer path.
async function atPose(page, id, width, height, reach) {
  await page.evaluate(`(async () => {
    canvas.width = ${width}; canvas.height = ${height};
    choose(${JSON.stringify(id)});
    do {
      if (error) throw Error(error.message);
      Level0GL.stream(camera.eye, ${reach}, camera);
      if (!Level0GL.stats().missing) return;
      await new Promise(requestAnimationFrame);
    } while (true);
  })()`);
}

async function smoke() {
  const gl = canvas.getContext('webgl2'), api = Level0GL;
  function check() {
    const err = gl.getError();
    if (err !== gl.NO_ERROR) throw Error('WebGL error: 0x'+err.toString(16));
  }
  function pixel(x,y) {
    const rgba = new Uint8Array(4);
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    return rgba.join(',');
  }
  const size = { width: canvas.width, height: canvas.height };
  const card = document.createElement('canvas');
  Object.assign(card, size);
  const ctx = card.getContext('2d');
  ctx.fillStyle = '#ef6810'; ctx.fillRect(0,0,card.width,card.height/2);
  ctx.fillStyle = '#245473'; ctx.fillRect(0,card.height/2,card.width,card.height/2);
  const bitmap = await createImageBitmap(card);
  await loadScript('../feel/vhs.js');
  const cpu = ctx.getImageData(0,0,card.width,card.height);
  const tape = { osd:false, seed:42, frame:13 };
  const x0 = Math.round((card.width-card.height*4/3)/2);
  VHS.apply({ w:card.width, h:card.height, px:new Uint32Array(cpu.data.buffer) },
    { ...tape, x0, x1:card.width-x0 });
  for (const old of [card, bitmap, ctx.getImageData(0,0,card.width,card.height)]) {
    api.frame({ old, oldWeight: 1, vhs: false });
    if (pixel(0,0) !== '36,84,115,255' || pixel(0,card.height-1) !== '239,104,16,255') throw Error('Old frame flipped or changed');
    api.frame({ old, oldWeight: 1, vhs: true, tape });
    if (pixel(0,0) !== '0,0,0,255' || pixel(card.width/2,card.height/4) === '36,84,115,255') throw Error('Old frame bypassed tape');
    // A dry card has no glare or chroma edges along a row. A different
    // noise table or hash will disagree well beyond fixed-point rounding.
    const pixels = new Uint8Array(cpu.data.length);
    gl.readPixels(0,0,card.width,card.height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    for (let y=0; y<card.height; y++) for (let x=x0; x<card.width-x0; x++) {
      const i = 4*(y*card.width+x), j = 4*((card.height-y-1)*card.width+x);
      for (let ch=0; ch<3; ch++) {
        if (Math.abs(pixels[j+ch]-cpu.data[i+ch]) > 2) throw Error(`Tape differs from CPU at ${x},${y}`);
      }
    }
    check();
  }
  bitmap.close();
  const automatic = { old:card, vhs:true, tape:{ ...tape,auto:true } };
  api.frame(automatic);
  const first = pixel(card.width/2,card.height/4);
  for (let i=0; i<5; i++) api.frame(automatic);
  if (pixel(card.width/2,card.height/4) === first) throw Error('Automatic tape gain frozen');
  check();
  const pose = { ...camera, haze: 32, oldWeight: 0, vhs: false, time: .13 };
  function scene() {
    api.frame(pose); check();
    const p = pixel(canvas.width/2,canvas.height/2);
    if (!api.stats().drawn || api.stats().lit !== api.stats().drawn || p === '0,0,0,255') throw Error('No fully baked scene');
    return p;
  }
  const before = scene();
  const ext = gl.getExtension('WEBGL_lose_context');
  if (!ext) throw Error('Missing WEBGL_lose_context');
  const event = name => new Promise(resolve => canvas.addEventListener(name, resolve, { once: true }));
  const lost = event('webglcontextlost');
  ext.loseContext(); await lost;
  if (!api.lost() || api.frame(pose)) throw Error('Lost context still drawing');
  const restored = event('webglcontextrestored');
  await new Promise(requestAnimationFrame);
  ext.restoreContext(); await restored;
  if (api.lost() || scene() !== before) throw Error('Restore changed the picture');
  // Find a real, live, unsteady panel above level carpet. Aim at the
  // glass and test the same geometry before/after the worker's patch.
  let panel;
  for (const { key, mesh: { origin:o } } of WorldTiles.values()) {
    const light = WorldTiles.light(key);
    if (!light) continue;
    for (let k=0; k<light.lamps.length; k+=8) {
      const a = light.lamps;
      if (!a[k+7] || !a[k+5]) continue;
      const x = o[0]+a[k], y = o[1]+a[k+1], z = o[2]+a[k+2];
      const under = WorldTiles.world().support(x,y-.1,z,0);
      if (!under || under.gradeX || under.gradeZ || under.ceiling-under.floor < 2 ||
          WorldSpans.finish(under.tile,under.index).floor !== WorldKinds.FLOOR.CARPET) continue;
      panel = { key, id:light.ids[k/8], eye:[x,under.floor+1.55,z] };
      break;
    }
    if (panel) break;
  }
  if (!panel) throw Error('No unsteady lamp for live test');
  const watch = (pitch,time,gloss) => {
    api.frame({ ...pose,eye:panel.eye,pitch,time,gloss });
    const a = new Uint8Array(4);
    gl.readPixels(canvas.width/2,canvas.height/2,1,1,gl.RGBA,gl.UNSIGNED_BYTE,a);
    check();
    return a[1];
  };
  const bright = watch(90,0,0), dim = watch(90,4.164,0);
  if (bright <= dim) throw Error(`Unsteady lamp frozen: ${bright}/${dim} at ${panel.id}`);
  const dry = watch(-45,0,0);
  if (api.stats().mirrors) throw Error('Mirror pass on matte carpet');
  for (const wet of [.7,-1]) {
    watch(-45,0,wet);
    if (api.stats().mirrors !== 1) throw Error('Missing mirror pass');
    const colours = new Uint8Array(4*canvas.width*canvas.height);
    gl.readPixels(0,0,canvas.width,canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,colours);
    watch(-45,0,0);
    const matte = new Uint8Array(colours.length);
    gl.readPixels(0,0,canvas.width,canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,matte);
    if (!colours.some((c,i)=>Math.abs(c-matte[i])>2)) throw Error('Mirror pass invisible');
  }
  await new Promise(resolve => {
    const off = WorldTiles.onLight(({ key }) => { if (key === panel.key) { off(); resolve(); } });
    WorldTiles.killLamp(panel.id);
  });
  const dead = watch(90,0,0), after = watch(-45,0,0);
  if (!(dead < bright && dead > 0 && after <= dry)) throw Error(`Dead lens ${dead}/${bright}, floor ${after}/${dry}`);
  for (let frame = 0; frame < 20; frame++) {
    await new Promise(requestAnimationFrame);
    api.frame({ ...pose, vhs: true, tape: { frame, seed: 42 } });
  }
  check();
  const result = { ...api.stats(), gpuMs: api.gpuMs(), ...size, bright, dim, dead, dry, after };
  if (!(result.gpuMs > 0) || !(result.gpuBytes > 0 && result.gpuBytes <= result.limit)) throw Error(JSON.stringify(result));
  api.resize(size.width,size.height,true);
  if (api.stats().budget !== 18 || canvas.width > size.width) throw Error('Touch sizing failed');
  api.clearStream();
  if (api.stats().uploaded) throw Error('VAOs left after tile release');
  // Force a late upgrade over real treads. A normal prefetch should NOT
  // exercise this path; a full tile replacing a visible coarse one should.
  function request(lod) {
    return new Promise(resolve => {
      const [x,,z] = camera.eye;
      const key = WorldTiles.request(Math.floor(x/32), Math.floor(z/32), 0, lod);
      const off = WorldTiles.onTile(t => {
        if (t.key !== key) return;
        off();
        if (lod) return resolve(key);
        const done = WorldTiles.onLight(e => { if (e.key === key) { done(); resolve(key); } });
        WorldTiles.requestLight(key);
      });
    });
  }
  const coarse = await request(1);
  api.frame(pose);
  const full = await request(0);
  api.frame(pose);
  if (api.stats().lateFades !== 1 || api.stats().drawn !== 2) throw Error('Visible upgrade did not fade');
  await new Promise(resolve => setTimeout(resolve, 1050));
  api.frame(pose);
  if (api.stats().drawn !== 1 || api.stats().lateFades !== 1) throw Error('Upgrade did not finish');
  WorldTiles.release(coarse); WorldTiles.release(full);
  api.release();
  if (api.stats().gpuBytes) throw Error('GPU objects left after release');
  check();
  if (!api.attach(canvas)) throw Error('Re-attach failed');
  return result;
}

async function main() {
  await withPreview(async page => {
    await atPose(page, 'stair', 384, 216, 32);
    const s = await page.evaluate(`(${smoke})()`);
    console.log(`Lens green: ${s.bright}, pulse ${s.dim}, killed ${s.dead}; carpet ${s.dry} to ${s.after}; gloss + water mirror ok`);
    console.log(`GL smoke ok: context, shaders, canvas + bitmap + ImageData, CPU tape card, loss/restore, late fade, release; ${s.lit} lit tiles, ${s.tris} triangles, ${s.gpuBytes} GPU bytes`);
    console.log(`SwiftShader ${s.width}x${s.height} tape: gpuMs=${s.gpuMs.toFixed(2)} (not a phone measurement)`);
    if (!process.argv.includes('--shots')) return;
    for (const name of await page.evaluate('Object.keys(poses)')) {
      await atPose(page, name, 960, 540, 64);
      for (const tape of [false,true]) {
        const stats = await page.evaluate(`(() => {
          Level0GL.frame({ ...camera, vhs:${tape}, tape:{ seed, frame:13, tapeMs:12000 } });
          if (canvas.getContext('webgl2').getError()) throw Error('WebGL error');
          return Level0GL.stats();
        })()`);
        const file = path.join(OUT, 'phase3', 'GLLook', `${name}-${tape ? 'vhs' : 'clean'}.png`);
        await page.screenshot(file, '#view');
        console.log(`${file}  ${stats.drawn} tiles, ${stats.tris} triangles, ${stats.gpuBytes} GPU bytes`);
      }
    }
  });
}

module.exports = { withPreview, withSeeds, atPose };
if (require.main === module) main().catch(e => { console.error(e.message); process.exitCode = 1; });
