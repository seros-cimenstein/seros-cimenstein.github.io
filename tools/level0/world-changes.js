#!/usr/bin/env node
/* node tools/level0/world-changes.js [--seed 42 --seeds 10] [--out DIR]
   Use the normal curiosity walker. Its real metre marks and walking times
   also drive the same scheduler, district proof and commit as the worker. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { walk } = require('./world-walker.js');
const Solid = require('./world-solid.js');
const Gen = require('../../level0/world/20-generate.js');
const S = require('../../level0/world/03-spans.js');
const Lights = require('../../level0/world/17-lights.js');
const Bake = require('../../level0/world/55-bake.js');
const Changes = require('../../level0/world/58-changes.js');
const { values } = parseArgs({ options: {
  seed:{type:'string',default:'42'}, seeds:{type:'string',default:'10'}, out:{type:'string'}
} });
const first = Number(values.seed), count = Number(values.seeds);
assert(Number.isSafeInteger(first) && first >= 0 && Number.isSafeInteger(count) && count > 0 && first+count <= 2**32);
const shots = new Map(), totals = {gap:0,wall:0,dark:0}, intervals = [];
if (values.out) fs.mkdirSync(values.out,{recursive:true});

function verify(world, c, camera, feet) {
  const [x,y,z] = camera.eye, b = Changes.bounds(c);
  // Independent geometric check including the corners of every rebuilt
  // light apron tile, not just the centre of the proposed room.
  const a = camera.yaw*Math.PI/180;
  for (const id of Changes.affected(c)) {
    const [i,j] = id.split(',').map(Number);
    for (const u of [i*32,i*32+32]) for (const v of [j*32,j*32+32]) {
      assert((u-x)*Math.sin(a)+(v-z)*Math.cos(a)<0, 'replacement visible');
    }
  }
  assert(Math.hypot(Math.max(0,b.x0/4-x,x-b.x1/4),Math.max(0,b.z0/4-z,z-b.z1/4))>12,'too close');
  assert(!Changes.unseen(c,{...camera,yaw:camera.yaw+180}),'accepted after turning around');
  assert(!Changes.unseen(c,{...camera,eye:[c.x0/4,y,c.z0/4]}),'accepted near walker');
  assert(Changes.unseen(c,camera));
  const r = world.region(c.rx,c.rz), t = world.district(r,c.district), next = world.preview(c);
  const before = Lights.district(world,r,c.district,0);
  const preview = next.district(r,c.district);
  assert(Changes.connected(preview,r,c),'no bypass around patch');
  assert.deepEqual(Lights.district(next,r,c.district,0),before,'cut fixture or changed relay');
  assert.deepEqual(preview.parts,t.parts);
  if (c.kind==='dark') {
    assert(c.ids.length && c.ids.every(id=>before.some(l=>l.id===id && l.intensity>0)));
    assert.deepEqual(preview.columns,t.columns);
  } else {
    assert.equal(Math.min(c.x1-c.x0,c.z1-c.z0)/4,.5,'wall thickness');
    const distance=Math.hypot(c.dx,c.dz)/4;
    if (c.kind==='wall') assert(distance>=1 && distance<=2);
    else assert.equal(distance,0);
    for (let j=c.z0;j<c.z1;j++) for (let i=c.x0;i<c.x1;i++) {
      const old = S.range(t,i,j), now = S.range(preview,i+c.dx,j+c.dz);
      if (c.kind==='gap') {
        assert.equal(old.end-old.start,1,'not an open gap');
        assert(S.ceiling(t,old.start,i/4,j/4)-S.floor(t,old.start,i/4,j/4)>=1.7);
      } else assert.equal(old.end-old.start,0,'not a full wall');
      assert.equal(now.end-now.start,0,'partial closing or header');
    }
  }
  const prior = world.overrides.slice();
  // world-solid owns the plan itself. An edit may not add to its errors.
  const area = {x0:Math.floor((b.x0+b.x1)/2)-64,z0:Math.floor((b.z0+b.z1)/2)-64,n:128};
  const errors = Solid.inspect(Solid.grid(world,area));
  world.commit(c);
  assert.deepEqual(Solid.inspect(Solid.grid(world,area)),errors, 'world-solid at edit');
  const pose = {x,z,y:feet,yaw:camera.yaw,pitch:0,storey:Math.round(feet/3.5)||0};
  const data = Changes.encode(world.seed,pose,world.overrides), restored = Changes.decode(data);
  assert.throws(()=>Changes.decode(data.replace('"format":2','"format":1')));
  assert.throws(()=>Changes.decode(data.replace('"seed":','"seed":1')));
  assert.deepEqual(restored,{seed:world.seed,pose,overrides:world.overrides});
  const replay = Gen.create(restored.seed,{overrides:restored.overrides});
  assert.equal(world.revisionAt(10000,-10000),0,'global revision bump');
  for (const id of Changes.affected(c)) {
    const tile=id.split(',').map(Number);
    const actual=world.tile(...tile);
    assert(actual.revision>0);
    assert.deepEqual(actual,next.tile(...tile),'staged/committed spans');
    assert.deepEqual(actual,replay.tile(...tile),'restored spans');
  }
  if (c.kind==='dark') {
    const seen = new Set();
    for (const id of c.ids) {
      const [u,,v] = id.split(',').map(Number), tx=Math.floor(u/32000),tz=Math.floor(v/32000);
      if (seen.has(`${tx},${tz}`)) continue;
      seen.add(`${tx},${tz}`);
      const baked = Bake.bake(replay,tx,tz);
      assert(baked.ids.includes(id));
      for (let i=0;i<baked.ids.length;i++) if (c.ids.includes(baked.ids[i])) {
        assert.equal(baked.lamps[i*8+5],0); assert.equal(baked.lamps[i*8+6],0);
      }
    }
  }
  if (!shots.has(c.kind)) shots.set(c.kind,{seed:world.seed,prior,c});
  return data;
}

function run(seed) {
  const world = Gen.create(seed), schedule = Changes.schedule(seed);
  let last, start = 0, saved;
  const trace = [];
  const times = [];
  for (const p of walk(world,{distance:1800})) {
    const prev = last;
    last=p;
    if (!prev) continue;
    const camera = {eye:[p.x,p.feet+(p.crouched?1:1.6),p.z], yaw:Math.atan2(p.x-prev.x,p.z-prev.z)*180/Math.PI, pitch:0};
    if (!times.length && values.out) trace.push([p.seconds-prev.seconds,p,camera]);
    const request = schedule.walk(p.seconds-prev.seconds,p,camera);
    if (!request) continue;
    const c = Changes.propose(world,request.samples,request.kind,camera);
    if (!c) continue;
    const seconds = p.seconds-start;
    saved = verify(world,c,camera,p.feet);
    if (!times.length && shots.get(c.kind).c === c) shots.get(c.kind).trace = trace;
    times.push(`${c.kind} ${seconds.toFixed(1)}s`);
    totals[c.kind]++; intervals.push(seconds);
    start=p.seconds;
    schedule.reset();
    if (times.length===3) break;
  }
  console.log(`seed ${seed}: ${times.join(', ')}; ${last.distance} m`);
  assert.equal(times.length,3,`too few changes on seed ${seed}`);
  if (values.out) fs.writeFileSync(path.join(values.out,`${seed}.json`),saved);
}

// A second look after walking back. Select the nearest clear eye-height
// view of the actual changed strip, or a lit housing in the changed room.
function portrait({seed,prior,c}) {
  const w = Gen.create(seed,{overrides:prior});
  const dark = c.kind==='dark', horizontal = c.z1-c.z0===2;
  let [x,,z] = dark ? c.ids[0].split(',').map(n=>n/1000) : [(c.x0+c.x1)/8,0,(c.z0+c.z1)/8];
  if (horizontal && c.dx) x=(c.dx>0?c.x0+2:c.x1-2)/4;
  if (!horizontal && c.dz) z=(c.dz>0?c.z0+2:c.z1-2)/4;
  const axis=horizontal ? Math.PI/2 : 0;
  for (const radius of [4,3,2,1.5,1,.75]) for (const angle of [0,.3,-.3,.6,-.6,1,-1]) for (const sign of [-1,1]) {
    const a=axis+angle, dx=sign*Math.cos(a), dz=sign*Math.sin(a), u=x+radius*dx,v=z+radius*dz;
    const sup=w.support(u,.4,v,0);
    if (!sup || sup.ceiling-sup.floor<1.8 || sup.floor<-.5) continue;
    const h=sup.floor+1.55;
    if (w.ray(u,h,v,-dx,0,-dz,radius).distance<radius-.5 || w.preview(c).headroom(u,h,v)<.2) continue;
    return {eye:[u,h,v],yaw:Math.atan2(-dx,-dz)*180/Math.PI,pitch:dark?6:0,fov:82};
  }
  throw Error(`no clear shot: ${JSON.stringify(c)}`);
}
// Replay the first timed event through the real page store and worker.
// Force a turn during the build and verify the old light and mesh survive;
// replay looking away to check the complete revision publishes together.
async function transaction(seed,trace,c) {
  const t=WorldTiles, tx=Math.floor(c.x0/128), tz=Math.floor(c.z0/128);
  for (const turn of [true,false]) {
    t.init(seed);
    const key=t.request(tx,tz);
    t.requestLight(key);
    const tick=async()=>{ if (error) throw Error(error.message); await new Promise(requestAnimationFrame); };
    while (!t.light(key)) await tick();
    const old=t.get(key);
    for (const [dt,p,camera] of trace) {
      t.advance(dt,p,camera);
      if (turn && camera===trace.at(-1)[2]) camera.yaw+=180;
      while (t.changing()) {
        if (t.get(key)!==old) throw Error('Replaced a tile before publication');
        await tick();
        t.advance(0,p,camera);
      }
      if (turn && camera===trace.at(-1)[2]) camera.yaw-=180;
    }
    if (turn) {
      if (t.get(key)!==old || t.revisionAt(tx,tz) || t.overrides().length) throw Error('Published after turning back');
    } else {
      const tile=t.get(t.request(tx,tz));
      if (t.has(key) || !tile?.light || tile.mesh.rev!==1 || tile.spans.revision!==1 ||
          t.world().tile(tx,tz)!==tile.spans || t.world().light(tx,tz)!==tile.light ||
          JSON.stringify(t.overrides())!==JSON.stringify([c])) throw Error('Missing atomic worker swap');
    }
  }
}
async function pictures() {
  const { withPreview } = require('./gl-smoke.js');
  for (const [kind,shot] of shots) {
    const camera=portrait(shot);
    console.log(kind, JSON.stringify({...shot,camera,trace:undefined}));
    await withPreview(async page => {
      if (shot.trace) {
        await page.evaluate(`(${transaction})(${shot.seed},${JSON.stringify(shot.trace)},${JSON.stringify(shot.c)})`);
        console.log('ok worker: turn-back cancellation, atomic resident mesh, light and span swap');
      }
      for (const after of [false,true]) {
        const list=after ? [...shot.prior,shot.c] : shot.prior;
        await page.evaluate(`(async () => {
          Level0GL.clearStream(); WorldTiles.init(seed,0,{overrides:${JSON.stringify(list)}});
          canvas.width=960; canvas.height=540;
          const pose=${JSON.stringify(camera)};
          do {
            if (error) throw Error(error.message);
            Level0GL.stream(pose.eye,24,pose);
            if (!Level0GL.stats().missing) break;
            await new Promise(requestAnimationFrame);
          } while (true);
          Level0GL.frame({...pose,haze:24,time:.1,vhs:false,sharp:true});
          if (canvas.getContext('webgl2').getError()) throw Error('GL error');
        })()`);
        await page.screenshot(path.join(values.out,`${kind}-${after?'after':'before'}.png`),'#view');
      }
    },shot.seed);
  }
}
async function main() {
  for (let i=0;i<count;i++) run(first+i);
  const mean=intervals.reduce((a,b)=>a+b,0)/intervals.length;
  console.log(`${JSON.stringify(totals)}, mean ${mean.toFixed(1)}s, range ${Math.min(...intervals).toFixed(1)}–${Math.max(...intervals).toFixed(1)}s`);
  assert(intervals.every(n=>n>=240 && n<=360),'outside 4–6 minutes');
  if (count>=10) assert.equal(shots.size,3,'missing change kind');
  if (values.out) await pictures();
  console.log(`ok world-changes: ${count} seeds, ${intervals.length} changes, unseen, walkable, byte-identical restored spans`);
}
main().catch(e=>{ console.error(e); process.exitCode=1; });
