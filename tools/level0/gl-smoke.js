#!/usr/bin/env node
/* node tools/level0/gl-smoke.js [--shots]
   SwiftShader is a correctness check, never a phone timing result. */
'use strict';

const path = require('node:path');
const { launch, OUT } = require('./headless.js');

async function withPreview(run) {
  const page = await launch({ timeout: 60000 });
  try {
    await page.open('/level0/gl/preview.html?test');
    await page.evaluate('window.ready');
    await run(page);
    if (page.errors.length) throw Error(page.errors.join('\n'));
  } finally { await page.close(); }
}

// On the actual preview, wait for every full-detail tile within the test
// radius. Test the public streamer as well as the worker transfer path.
async function atPose(page, id, width, height, reach) {
  await page.evaluate(`(async () => {
    canvas.width = ${width}; canvas.height = ${height};
    choose(${JSON.stringify(id)});
    do {
      if (error) throw Error(error.message);
      Level0GL.stream(camera.eye, ${reach});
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
  for (const old of [card, bitmap]) {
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
  const pose = { ...camera, haze: 32, oldWeight: 0, vhs: false };
  function scene() {
    api.frame(pose); check();
    const p = pixel(canvas.width/2,canvas.height/2);
    if (!api.stats().drawn || p === '0,0,0,255' || p === '79,73,50,255') throw Error('No scene');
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
  for (let frame = 0; frame < 20; frame++) {
    await new Promise(requestAnimationFrame);
    api.frame({ ...pose, vhs: true, tape: { frame, seed: 42 } });
  }
  check();
  const result = { ...api.stats(), gpuMs: api.gpuMs(), ...size };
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
      const off = WorldTiles.onTile(t => { if (t.key === key) { off(); resolve(key); } });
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
    console.log(`GL smoke ok: context, shaders, canvas + bitmap, CPU tape card, loss/restore, late fade, release; ${s.drawn} tiles, ${s.tris} triangles, ${s.gpuBytes} GPU bytes`);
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
        const file = path.join(OUT, 'phase2', 'gl', `${name}-${tape ? 'vhs' : 'clean'}.png`);
        await page.screenshot(file, '#view');
        console.log(`${file}  ${stats.drawn} tiles, ${stats.tris} triangles, ${stats.gpuBytes} GPU bytes`);
      }
    }
  });
}

module.exports = { withPreview, atPose };
if (require.main === module) main().catch(e => { console.error(e.message); process.exitCode = 1; });
