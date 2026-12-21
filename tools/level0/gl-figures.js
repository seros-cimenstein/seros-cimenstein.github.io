#!/usr/bin/env node
/* node tools/level0/gl-figures.js [--out DIR] [--world]
   A fixed span-table room and constant irradiance isolate the body pass.
   Both halves use the same floor (including the GL contact shadow) and
   world depth. Left: unmodified render/11-figures.js. Right: Level0GL.frame.
   The masks are pixels changed by the body alone, not its shadow or box. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { launch, OUT } = require('./headless.js');
const { sightline } = require('../../level0/gl/04-figures.js');
const Figure = require('../../shared/figure.js');
const World = require('../../level0/world/04-world.js');
const WorldSpans = require('../../level0/world/03-spans.js');

function room(World, Spans) {
  const b = Spans.build({ x0:0, z0:0, x1:128, z1:128 });
  b.carve({ x0:48, z0:8, x1:80, z1:116 },0,2600,b.zone());
  b.solid({ x0:48, z0:84, x1:80, z1:86 }); // full-height wall at 21 m
  b.solid({ x0:48, z0:40, x1:59, z1:42 }); // a short return
  const spans = b.pack(), empty = Spans.build().pack();
  const tile = (x,z,band) => !x && !z && !band ? spans : empty;
  return { tile, ...World.queries(tile) };
}

async function check(world) {
  const gl = canvas.getContext('webgl2'), api = Level0GL;
  const waitFrame = () => new Promise(requestAnimationFrame);
  function assert(ok, message) { if (!ok) throw Error(message); }
  function noErrors() {
    const error = gl.getError();
    assert(!error,'WebGL error: 0x'+error.toString(16));
  }
  function read(w,h) {
    const out = new Uint8Array(w*h*4);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,out);
    const top = new Uint32Array(w*h), rows = new Uint32Array(out.buffer);
    for (let y=0; y<h; ++y) top.set(rows.subarray(y*w,(y+1)*w),(h-y-1)*w);
    return top;
  }
  const mesh = WorldMesh.build(world,0,0), spans = world.tile(0,0,0);
  const map = new Uint8Array(66*66*4), ceil = new Uint8Array(map.length);
  for (let i=0; i<map.length; i+=4) {
    map.set([118,118,118,0],i); ceil.set([0,0,50,63],i);
  }
  const light = { levels:[{ y0:0,y1:2.6,map,ceil }], lamps:new Float32Array(0) };
  const tile = { key:'room', mesh, spans };
  window.WorldTiles = {
    world:() => world, values:() => [tile], spansFor:() => spans, light:() => light,
    onRelease:() => () => {}, onLight:() => () => {},
  };

  // Observe the boundary between opaque world and figures. Do not modify
  // the framebuffer, camera, GL state or figures passed through this hook.
  const install = Level0GLParts['04-figures'];
  const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  assert(timer,'Missing EXT_disjoint_timer_query_webgl2');
  let capture = false, query, base, view;
  Level0GLParts['04-figures'] = S => {
    install(S);
    const draw = S.drawFigures;
    S.drawFigures = (camera,w,h) => {
      if (capture) { view = camera; base = read(w,h); }
      if (query) gl.beginQuery(timer.TIME_ELAPSED_EXT,query);
      draw(camera,w,h);
      if (query) gl.endQuery(timer.TIME_ELAPSED_EXT);
    };
  };
  assert(api.attach(canvas),'No WebGL2');
  const figures = api.figures, eye = [16,1.08,4];
  const options = { eye, fov:74, haze:'today', vhs:false, time:0 };
  const irradiance = .86 * 236/255; // classic area meter × decoded 118/255 texel
  const cpu = { Arch, MAX_DIST:36, WW:1, CENTER_LI:0, windowState:{ wox:0, woz:0 },
    wLayers:[{ floor:irradiance,light:irradiance,tint:[2] }], sampleMap:value => value };
  Level0Parts['09-tone'](cpu); Level0Parts['11-figures'](cpu);
  const carpet = { ground(x,y,z,out) { out[0] = 0; out[1] = 2.6; }, push:(x,y,z) => [x,z] };
  function person(distance, yaw = 180, steps = 0, x = 16) {
    const r = Ragdoll.create(Figure.SLEEPER,318);
    Ragdoll.walk(r,0,0,0,0);
    for (let i=0; i<steps; ++i) Ragdoll.step(r,1/30,carpet,{ speed:1.1, goal:0 });
    return Figure.place(Figure.SLEEPER,x,r.y,eye[2]+distance,yaw,{},r.pose);
  }
  async function expect(id, wanted) {
    for (let i=0; i<90; ++i) {
      await waitFrame();
      if (figures.seen(id) === wanted) return;
    }
    throw Error(`seen(${id}): expected ${wanted}, got ${figures.seen(id)}`);
  }
  const w = canvas.width = 480, h = canvas.height = 384;
  const images = [];
  const vignette = (n,f) => Float32Array.from({ length:n },(_,i) => 1-f*((i+.5)*2/n-1)**2);
  for (const [name,distance,yaw,steps,pitch,roll] of [
    ['standing',2,180,0,-6,0], ['stride',2.55,87,73,-4,2], ['turn',3.25,323,129,-3,-3],
  ]) {
    const body = person(distance,yaw,steps), pose = { ...options,pitch,roll };
    figures.set([body]);
    api.frame({ ...pose, depth:true });
    const depth = Float32Array.from(read(w,h),p => ((p&0xffffff)/1000) || 64);
    capture = true; api.frame(pose); capture = false;
    const gpu = read(w,h);
    noErrors();
    await expect(1,true);
    const px = base.slice(), target = { px, depth, w, h, vx:vignette(w,.2), vy:vignette(h,.28) };
    cpu.figureSet(1,body);
    const R = view.R, rows = [R[0],R[3],R[6], R[1],R[4],R[7], R[2],R[5],R[8]];
    cpu.drawFigures(target,eye,rows,0,h,view.sx/2,view.shift);
    let old = 0, current = 0, both = 0;
    for (let i=0; i<gpu.length; ++i) {
      const a = px[i] !== base[i], b = gpu[i] !== base[i];
      old += a; current += b; both += a && b;
    }
    const iou = both/(old+current-both);
    assert(old>1000 && iou>.90,`${name}: ${old} CPU, ${current} GPU, ${both} shared, IoU ${iou}`);
    const strip = document.createElement('canvas'); strip.width = 2*w; strip.height = h+32;
    const ctx = strip.getContext('2d');
    ctx.fillStyle = '#191912'; ctx.fillRect(0,0,w*2,32);
    ctx.font = '15px monospace'; ctx.fillStyle = '#e4dfca';
    ctx.fillText(`CPU / ${name} / ${distance} m`,12,21);
    ctx.fillText(`WebGL2 / half resolution / IoU ${iou.toFixed(3)}`,w+12,21);
    for (const [x,p] of [[0,px],[w,gpu]]) ctx.putImageData(new ImageData(new Uint8ClampedArray(p.buffer),w,h),x,32);
    images.push({ name, iou, old, current, both, png:strip.toDataURL().split(',')[1] });
  }

  // Same id: retain the last answer until the next query completes.
  figures.set([]); api.frame(options);
  const empty = read(w,h);
  figures.set([{ id:7,body:person(3) }]);
  assert(figures.seen(7) === null,'New slot inherited visibility');
  capture = true; api.frame(options); capture = false;
  assert(base.some((p,i) => p !== empty[i]),'No contact shadow on the carpet');
  await expect(7,true);
  figures.set([{ id:7,body:person(19) }]);
  assert(figures.seen(7) === true,'Lost last known visibility');
  api.frame(options);
  assert(read(w,h).every((p,i) => p === empty[i]),'Pixels escaped through solid wall');
  await expect(7,false);
  figures.set([{ id:8,body:person(19) },{ id:7,body:person(3) }]);
  api.frame(options); await expect(7,true); await expect(8,false);
  // A return masks only the left side of the figure. Check the wall at
  // native pixel centres: half-size coverage must not bleed over its edge.
  figures.set([person(8,180,0,14.35)]);
  api.frame({ ...options, depth:true });
  const wall = read(w,h);
  capture = true; api.frame(options); capture = false;
  const partial = read(w,h);
  let exposed = 0;
  for (let i=0; i<partial.length; ++i) if (partial[i] !== base[i]) {
    assert((wall[i]&0xffffff) > 7000,'Upsample crossed the return');
    ++exposed;
  }
  assert(exposed>50 && exposed<1000,`Unexpected visible area at return: ${exposed}`);
  await expect(1,true);
  // The two figures project to the same pixels. The second cannot count
  // samples overwritten by the first, even when both are in open space.
  const twin = person(3);
  figures.set([{ id:11,body:twin },{ id:12,body:twin }]);
  api.frame(options); await expect(11,true); await expect(12,false);
  figures.set([twin]); api.frame({ ...options,yaw:180 });
  assert(figures.seen(1) === false,'Out-of-view body seen');
  noErrors();

  canvas.width = 384; canvas.height = 216;
  const cost = [];
  for (const [name,distance] of [['close',1.25],['mid',5],['far',14]]) {
    figures.set([]); figures.set([person(distance,145,73)]);
    const pose = { ...options, pitch:-Math.atan(.2/distance)*180/Math.PI };
    for (let i=0; i<3; ++i) api.frame(pose);
    await expect(1,true);
    const samples = [];
    for (let i=0; i<9; ++i) {
      query = gl.createQuery(); api.frame(pose);
      const q = query; query = null;
      for (let j=0; !gl.getQueryParameter(q,gl.QUERY_RESULT_AVAILABLE); ++j) {
        assert(j<90,'Timer query timeout'); await waitFrame();
      }
      assert(!gl.getParameter(timer.GPU_DISJOINT_EXT),'Disjoint timer');
      samples.push(gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6); gl.deleteQuery(q);
    }
    samples.sort((a,b) => a-b);
    assert(samples[4] > 0,'Timer returned zero');
    cost.push({ name,distance,ms:samples[4] });
  }
  figures.set([]); api.release(); noErrors();
  return { images,cost };
}

// Run the real driver on the worker's spans, not the isolated parity room.
// The game has one person recipe: show an ordinary encounter and a climb.
async function preview(base, top) {
  for (const file of ['shared/figure', 'shared/ragdoll', 'level0/feel/body-world',
    'level0/feel/body-world-spans', 'level0/app/16-people']) await loadScript('/' + file + '.js');
  const body = BodyWorld.spans(WorldTiles.world());
  Math.random = Arch.rng(seed);
  const S = {
    bench: true, DEG: Math.PI / 180, wrap: a => ((a + 180) % 360 + 360) % 360 - 180,
    st: { inWorld2: true, roam: {}, view: { w: 960, f: 640 } },
    cam: {}, bodyWorld: body, syncSketch() {}, requestFrame() {}, syncSettings() {},
  };
  WorldParts['16-people'](S)();
  canvas.width = 960; canvas.height = 540;
  const next = () => new Promise(requestAnimationFrame);
  window.shot = async stair => {
    S.clearPeople();
    Level0GL.clearStream();
    const yaw = stair ? base.yaw : poses.normal.yaw, a = yaw * S.DEG;
    const eye = stair ? [base.x - 3 * Math.sin(a), base.y + 1.55, base.z - 3 * Math.cos(a)] : poses.normal.eye;
    const camera = { eye, yaw, pitch: 0, fov: 68, haze: 64, time: 0, sharp: true, vhs: false };
    do {
      if (error) throw error;
      Level0GL.stream(eye, 64, camera);
      if (!Level0GL.stats().missing) break;
      await next();
    } while (true);
    const [x, ey, z] = eye;
    Object.assign(S.cam, camera);
    Object.assign(S.st.roam, { x, z, ey, eyeH: 1.55 });
    const at = stair ? [base.x, base.z, yaw] : [x + 4 * Math.sin(a), z + 4 * Math.cos(a), yaw + 170];
    let p = S.peopleTool({ at, manual: true, intent: stair ? 'approach' : 'cross', mood: 'lurch' });
    if (!('x' in p)) throw Error('No supported placement: ' + at);
    if (stair) Object.assign(S.st.roam, { x: top.x, z: top.z, ey: top.y + 1.55 });
    for (let i = 0; i < (stair ? 600 : 50); i++) {
      p = S.peopleTool({ tick: 1 });
      if (!('x' in p)) throw Error('Lost walker: ' + p.left);
      if (stair && p.feet > base.y + .35) break;
    }
    if (stair && p.feet <= base.y + .35) throw Error('No climb: ' + JSON.stringify(p));
    camera.yaw = Math.atan2(p.x - x, p.z - z) / S.DEG;
    camera.pitch = Math.atan2(p.feet + .94 - ey, Math.hypot(p.x - x,p.z - z)) / S.DEG;
    Level0GL.frame(camera);
    for (let i = 0; i < 90 && Level0GL.figures.seen(1) === null; i++) await next();
    const stats = Level0GL.stats();
    p = S.peopleTool();
    if (!p.seen || !stats.lit || stats.lit !== stats.drawn || canvas.getContext('webgl2').getError()) {
      throw Error('Missing person, unlit tiles or GL error: ' + JSON.stringify({ p, camera, stats }));
    }
    return { camera, p, field: body.lampFieldAt(x, z, ey) };
  };
}

async function main() {
  const { values } = require('node:util').parseArgs({ options: { out: { type:'string' }, world: { type:'boolean' } } });
  const dir = values.out || path.join(OUT,'phase3','GLPeople');
  fs.mkdirSync(dir,{ recursive:true });
  if (values.world) {
    const { base, top } = require('./world-people.js').stairs(require('../../level0/world/20-generate.js').create(42));
    return require('./gl-smoke.js').withPreview(async page => {
      await page.evaluate(`(${preview})(${JSON.stringify(base)},${JSON.stringify(top)})`);
      for (const name of ['person', 'sleeper']) {
        const pose = await page.evaluate(`shot(${name === 'sleeper'})`);
        const file = path.join(dir, name + '.png');
        await page.screenshot(file, '#view');
        console.log(`${file}: seed 42, ${JSON.stringify(pose)}`);
      }
    }, 42);
  }
  const world = room(World,WorldSpans);
  for (const z of [7,23]) {
    const body = Figure.place(Figure.SLEEPER,16,0,z,180,{});
    if (sightline(world,[16,1.08,4],body) !== (z===7)) throw Error('Node sightline at z='+z);
  }
  const page = await launch({ timeout:60000 });
  try {
    const files = ['shared/arch.js','shared/figure.js','shared/ragdoll.js',
      'level0/render/08-textures.js','level0/render/09-tone.js','level0/render/11-figures.js',
      ...['01-base','02-regions','03-spans','04-world','05-kinds','17-lights','50-mesh'].map(s => `level0/world/${s}.js`),
      ...require('../../level0/gl/parts.json').map(f => `level0/gl/${f}`)];
    await page.open({ html:'<canvas id="canvas"></canvas>'+files.map(f => `<script src="/${f}"></script>`).join('') });
    const { images,cost } = await page.evaluate(`(${check})((${room})(World,WorldSpans))`);
    if (page.errors.length) throw Error(page.errors.join('\n'));
    for (const { name, iou, old, current, both, png } of images) {
      const file = path.join(dir,name+'.png');
      fs.writeFileSync(file,Buffer.from(png,'base64'));
      console.log(`${name}: ${old} CPU, ${current} GL, ${both} shared pixels; IoU ${iou.toFixed(4)}; ${file}`);
    }
    console.log('Figure pass GPU time (SwiftShader, not a phone; 384x216, median of 9 EXT timer queries, excludes floor shader):');
    for (const { name,distance,ms } of cost) console.log(`  ${name} ${distance} m: ${ms.toFixed(3)} ms/figure`);
    console.log('GL figures ok: Node sightlines, masks, contact shadow, visible/hidden/visible, wall edge, overlapping slots, offscreen, release');
  } finally { await page.close(); }
}
main().catch(e => { console.error(e.stack); process.exitCode = 1; });
