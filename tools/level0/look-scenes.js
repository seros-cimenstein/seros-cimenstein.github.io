#!/usr/bin/env node
/* Gate 3: actual seed-42 world, real worker bakes, fixed tape frame. Compare
   one ordinary room to a live ray-cast from a classic golden pose. No image
   fixtures, edited maps or changes to the goldens. */
'use strict';
const path = require('node:path');
const { OUT } = require('./headless.js');
const { withPreview, atPose } = require('./gl-smoke.js');
const reference = require('./golden/v20-deep.json').deep.poses.find(p => p.id === 'seed20261109-d3');
const dir = path.join(OUT, 'phase3', 'GLLook');
const width = 960, height = 540;

// Browser half. Same seed, observation order, and renderer as golden.js.
async function classic(pose,w,h) {
  await parts('../deep/');
  await parts('../render/');
  const L = Level0, {seed,x,z,ey,yaw,pitch,roll} = pose;
  L.setSeed(seed);
  const Q = Quantum.create({seed,edgeOf:(cx,cz,side)=>L.edgeFor(cx,cz,side),far:52});
  L.setPlanSource((cx,cz)=>Q.layout(cx+','+cz));
  for (const heading of [0,90,180,270]) Q.view({x,z,ey,yaw:heading,pitch:0,w:1440,h:900},0);
  L.focus(x,z,ey);
  while (L.bakeStep(1e9)&1) {}
  const target = L.makeTarget(w,h);
  L.setRotation(yaw,pitch,roll);
  L.render(target,[x,ey,z],L.R,0,h,.5);
  canvas.width = w; canvas.height = h;
  window.reference = { eye:[x,ey,z],yaw,pitch,roll,old:target.img };
}

// Classify by the world ray, never by a colour threshold. Take the same
// pixel of every 4x4 cell. Ceiling includes the fixtures in both pictures.
function measure({eye,yaw,pitch,old}) {
  const gl = canvas.getContext('webgl2'), {width:w,height:h} = canvas;
  const pixels = new Uint8Array(4*w*h);
  gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  const world = WorldTiles.world(), hit = {};
  const sums = { wall:[0,0,0,0], floor:[0,0,0,0], ceiling:[0,0,0,0] };
  const a = yaw*Math.PI/180, b = pitch*Math.PI/180;
  for (let y=2; y<h; y+=4) for (let x=2; x<w; x+=4) {
    const right = (2*x+1-w)/w, up = (h-2*y-1)/w;
    const forward = Math.cos(b) - up*Math.sin(b);
    const dx = Math.sin(a)*forward + right*Math.cos(a);
    const dy = Math.sin(b) + up*Math.cos(b);
    const dz = Math.cos(a)*forward - right*Math.sin(a);
    const kind = old ? [null,'floor','ceiling','wall'][Level0.probeRay(...eye,dx,dy,dz).hit]
      : world.ray(...eye,dx,dy,dz,160,hit).kind;
    const row = sums[kind], p = ((h-1-y)*w+x)*4;
    if (!row) continue;
    for (let c=0; c<3; c++) row[c] += pixels[p+c];
    row[3]++;
  }
  return sums;
}

function frame(id,mode,vhs,measure) {
  const source = id === 'classic' ? window.reference : camera;
  const [x,y,z] = source.eye;
  if (!source.old) {
    const world = WorldTiles.world(), support = world.support(x,y,z,0);
    if (!support || support.ceiling < y) throw Error(`${id}: eye outside air`);
    if (id === 'lane') {
      const a = source.yaw*Math.PI/180;
      const length = world.ray(x,y,z,Math.sin(a),0,Math.cos(a),160).distance;
      if (length < 100) throw Error(`Lane ends after ${length} m`);
    }
    if (id === 'gallery' && support.ceiling-support.floor < 5) throw Error('No two-storey opening');
  }
  const tape = { seed,frame:13,tapeMs:12000 };
  Level0GL.frame({ ...source, vhs, tape, time:0, haze:mode });
  const stats = Level0GL.stats();
  if (!source.old && (!stats.lit || stats.lit !== stats.drawn)) throw Error(`${id}: missing bake ${JSON.stringify(stats)}`);
  const sums = !vhs && (source.old || id === 'normal') ? measure(source) : null;
  if (canvas.getContext('webgl2').getError()) throw Error(`${id}: GL error`);
  return { sums, ...stats };
}

function report(samples) {
  console.log('Clean surface / mean Rec.601 luma / hue of mean RGB / samples');
  for (const [id,rows] of Object.entries(samples)) for (const [kind,[r,g,b,n]] of Object.entries(rows)) {
    if (!n) throw Error(`${id}: missing ${kind} samples`);
    const luma = (.299*r+.587*g+.114*b)/n, high = Math.max(r,g,b), gap = high-Math.min(r,g,b);
    const sector = high === r ? (g-b)/gap : high === g ? (b-r)/gap+2 : (r-g)/gap+4;
    const hue = gap ? (sector*60+360)%360 : 0;
    console.log(`${id} ${kind === 'floor' ? 'carpet' : kind}: ${luma.toFixed(1)}/255, ${hue.toFixed(1)} deg, ${n}`);
  }
}

async function main() {
  await withPreview(async page => {
    const samples = {};
    console.log(`Images: ${dir}`);
    await page.evaluate(`(${classic})(${JSON.stringify(reference)},${width},${height})`);
    for (const id of ['classic','normal','lane','stair','gallery','blackout']) {
      if (id !== 'classic') await atPose(page,id,width,height,160);
      for (const haze of id === 'lane' ? ['today','thin'] : ['thin']) for (const vhs of [false,true]) {
        const name = (id === 'lane' ? id+'-'+haze : id)+'-'+(vhs ? 'vhs' : 'clean')+'.png';
        const s = await page.evaluate(`(${frame})('${id}','${haze}',${vhs},${measure})`);
        if (s.sums) samples[id] = s.sums;
        await page.screenshot(path.join(dir,name),'#view');
        console.log(`${name}: ${s.lit} baked tiles, ${s.tris} triangles, ${s.gpuBytes} GPU bytes`);
      }
    }
    report(samples);
  });
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
