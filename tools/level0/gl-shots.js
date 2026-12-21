#!/usr/bin/env node
/* node tools/level0/gl-shots.js [--check | --write] [--out DIR]
   Fresh headless Chromium/SwiftShader. Hash the actual RGBA readback, not
   PNG compression, page chrome or the wall clock. --write never touches v18. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { parseArgs, isDeepStrictEqual } = require('node:util');
const { png } = require('./png.js');
const { withPreview } = require('./gl-smoke.js');

const file = path.join(__dirname, 'golden/gl-shots.json');
const width = 960, height = 540, seed = 42;
const poses = [
  { id: 'collar', eye: [68, 1.6, 66.5], yaw: 90, pitch: 0 },
  { id: 'way-out', eye: [61, 1.6, 75.5], yaw: 0, pitch: 0 },
  { id: 'stair', eye: [498.875, 1.55, 63.875], yaw: 95.36306942004671, pitch: 5.848942218736895 },
  { id: 'pink', eye: [-1033.574, 1.55, 259.681], yaw: 165, pitch: -9 },
];

// Browser half. Use the same collar source and upload as Roam, then the
// same full-detail worker bakes and fixed lighting as the look checks.
async function draw(pose, w, h) {
  const [x, y, z] = pose.eye;
  canvas.width = w; canvas.height = h;
  const gl = canvas.getContext('webgl2');
  const classic = Level0Seam.side(x, 0, z) === 'old';
  if (classic !== (pose.id === 'collar')) throw Error(`${pose.id}: wrong side of switch`);
  let old;
  if (classic) {
    await parts('../render/');
    const L = Level0;
    L.setSeed(seed, true);
    L.setPlanSource(Level0Seam.planSource(seed, L.edgeFor));
    L.focus(x, z, y);
    while (L.bakeStep(1e9) & 1) {}
    if (L.isSolid(x, z, 0)) throw Error('Blocked collar');
    const target = L.makeTarget(w, h);
    L.setRotation(pose.yaw, pose.pitch, 0);
    L.render(target, pose.eye, L.R, 0, h, .5);
    old = target.img;
  } else {
    Level0GL.clearStream();
    do {
      if (error) throw error;
      Level0GL.stream(pose.eye, 64, pose);
      if (!Level0GL.stats().missing) break;
      await new Promise(requestAnimationFrame);
    } while (true);
    const s = WorldTiles.world().support(x, y, z, 0);
    if (!s || s.ceiling <= y) throw Error(`${pose.id}: eye outside air`);
    if (pose.id === 'stair' && s.ceiling - s.floor < 5) throw Error('No stair hall');
    const finish = WorldSpans.finish(s.tile, s.index).wall & 15;
    if (pose.id === 'pink' && Arch.BIOMES[finish].id !== 'pink-galleries') throw Error('Not pink galleries');
  }
  Level0GL.frame({ ...pose, old, haze: 64, time: 0, sharp: true, vhs: false });
  const stats = Level0GL.stats();
  if (!classic && (!stats.lit || stats.lit !== stats.drawn)) throw Error(`Incomplete bake: ${JSON.stringify(stats)}`);
  const data = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
  if (gl.getError()) throw Error(`${pose.id}: GL error`);
  let rows = '';
  for (let i = h - 1; i >= 0; i--) rows += String.fromCharCode(...data.subarray(i * w * 4, (i + 1) * w * 4));
  return btoa(rows);
}

async function main() {
  const { values } = parseArgs({ options: { check: { type: 'boolean' }, write: { type: 'boolean' }, out: { type: 'string' } } });
  if (values.check && values.write) throw Error('Choose --write or --check');
  const expected = values.write ? null : JSON.parse(fs.readFileSync(file, 'utf8'));
  const actual = { seed, width, height, poses: [] };
  const row = width * 4, sheet = values.out && Buffer.alloc(row * height * 4);
  if (sheet) fs.mkdirSync(values.out, { recursive: true });
  await withPreview(async page => {
    for (const [i, pose] of poses.entries()) {
      const rgba = Buffer.from(await page.evaluate(`(${draw})(${JSON.stringify(pose)},${width},${height})`), 'base64');
      const sha256 = createHash('sha256').update(rgba).digest('hex');
      const image = { ...pose, sha256 };
      actual.poses.push(image);
      console.log(`${pose.id}: ${sha256}${expected && !isDeepStrictEqual(image, expected.poses[i]) ? ' CHANGED' : ''}`);
      if (sheet) {
        fs.writeFileSync(path.join(values.out, pose.id + '.png'), png(width, height, rgba));
        for (let y = 0; y < height; y++) rgba.copy(sheet, ((i >> 1) * height * 2 + y * 2 + i % 2) * row, y * row, (y + 1) * row);
      }
    }
  }, seed);
  if (sheet) fs.writeFileSync(path.join(values.out, 'sheet.png'), png(width * 2, height * 2, sheet));
  if (values.write) fs.writeFileSync(file, JSON.stringify(actual, null, 2) + '\n');
  else if (!isDeepStrictEqual(actual, expected)) throw Error(`Picture mismatch against ${file}`);
  console.log(`GL GOLD ok: ${poses.length} poses, ${values.write ? 'recorded' : 'identical'} (${path.relative(process.cwd(), file)})`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
