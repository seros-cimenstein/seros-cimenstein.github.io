#!/usr/bin/env node
/* node tools/level0/world-looks.js [--seed 42 --seeds 10] [--out DIR]
   Time the same metre samples as world-eye. Count real occupied room IDs,
   not graph nodes, fixtures or drawings. Stills use the preview worker. */
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { BIOMES } = require('../../shared/arch.js');
const { rng } = require('../../level0/world/01-base.js');
const S = require('../../level0/world/03-spans.js');
const Looks = require('../../level0/world/06-looks.js');
const Lights = require('../../level0/world/17-lights.js');
const Gen = require('../../level0/world/20-generate.js');
const { walk } = require('./world-walker.js');
const { launch } = require('./headless.js');

// A room can have several zones and span many tiles. Visit the uncut
// stacks once on their owner's side of the mask, including stacked floors
// but not the CV collar or infinite exits into a void.
function rooms(world, region, totals) {
  const fades = new Set();
  for (const c of region.districts) {
    const t = world.district(region,c.index), seen = new Uint8Array(t.offsets.length);
    const ids = new Set(), finish = {};
    assert.equal(Looks.of(c).name,BIOMES[c.look].id);
    for (const e of region.edges) if (e.index === c.index) {
      for (let z = e.z0; z < e.z1; z++) {
        let k = (z-t.z0)*(t.x1-t.x0)+e.x0-t.x0;
        for (let x = e.x0; x < e.x1; x++, k++) {
          const stack = t.columns[k];
          if (seen[stack]) continue;
          seen[stack] = 1;
          for (let i = t.offsets[stack]; i < t.offsets[stack+1]; i++) {
            const zone = S.zone(t,t.zone[i]);
            if (zone.room === -1 || zone.circuit === -1) continue;
            const fin = S.finish(t,i,finish).wall;
            assert.equal(fin & 15,c.look);
            if (c.look) fades.add(fin >> 4);
            const mx = x/4+.125, mz = z/4+.125, floor = S.floor(t,i,mx,mz);
            if (Number.isFinite(floor) && S.ceiling(t,i,mx,mz)-floor >= 1.2) ids.add(zone.room);
          }
        }
      }
    }
    totals[c.look] += ids.size;
  }
  return fades;
}

const counts = () => BIOMES.map(() => 0);
const sum = a => a.reduce((n,v) => n+v,0);
const pct = (n,total) => (100*n/total).toFixed(2)+'%';
// Shortest route on the same graph as world-pacing, from any real
// way out, through gateways, to the junction inside a fitted wing.
function firstWing(world) {
  const { home, districts, site } = Gen.describe(world);
  const junction = districts.map(d => d.graph.nodes[0]);
  const distance = (a,b) => Math.hypot(a.x-b.x,a.z-b.z)/4;
  const cost = junction.map(() => Infinity);
  assert.equal(districts[site.district].look,0);
  for (const d of districts) {
    const a = d.bounds, b = home.bounds;
    if (a.x1 > b.x0 && a.x0 < b.x1 && a.z1 > b.z0 && a.z0 < b.z1) assert.equal(d.look,0);
  }
  for (const exit of home.waysOut) {
    const i = exit.district;
    assert.equal(districts[i].look,0);
    cost[i] = Math.min(cost[i],distance(exit,junction[i]));
  }
  const todo = new Set(districts.keys());
  while (todo.size) {
    const i = [...todo].reduce((a,b) => cost[a] <= cost[b] ? a : b);
    if (districts[i].look) return cost[i];
    todo.delete(i);
    for (const g of districts[i].gates) {
      const j = g.district;
      if (!g.rx && !g.rz && todo.has(j)) cost[j] = Math.min(cost[j],cost[i]+distance(junction[i],g)+distance(g,junction[j]));
    }
  }
  return Infinity;
}

// Start the default home walk and four more at real gateways out of
// home. Pick a gate before reading its look; same walker, same horizon.
function walkingTime(world,region,times) {
  const { rx, rz } = region;
  let start;
  if (rx || rz) {
    const gates = region.districts.flatMap(c => c.gates.filter(g => !g.rx && !g.rz));
    const g = gates[rng(world.seed,'checks.looks',rx,rz)(0,gates.length-1)];
    start = {x:g.x/4+rx*.3,z:g.z/4+rz*.3,feet:g.y/1000,hx:rx,hz:rz};
  }
  let last = 0;
  for (const p of walk(world,{start,describe:Gen.describe,seconds:1200})) {
    const s = world.support(p.x,p.feet,p.z,0);
    const id = S.finish(s.tile,s.index).wall & 15;
    times[id] += p.seconds-last;
    last = p.seconds;
  }
}

function survey(first, count) {
  const seconds = counts(), home = counts(), number = counts(), fades = new Set();
  console.log('20 min per walker: default collar start + one gateway into each neighbour; complete room census of these five regions.');
  for (let seed = first; seed < first+count; seed++) {
    const world = Gen.create(seed,{maxTiles:192,maxDistricts:24});
    const times = counts(), roomsHere = counts(), metres = firstWing(world);
    process.stdout.write(`seed ${seed}: `);
    if (Looks.weight) {
      assert(metres <= 960,`seed ${seed}: first wing at ${metres} m, over 10 minutes at 1.6 m/s`);
      process.stdout.write(`first wing ${metres.toFixed(1)} m (${(metres/1.6).toFixed(1)} s); `);
    }
    for (const [rx,rz] of [[0,0],[-1,0],[1,0],[0,-1],[0,1]]) {
      const region = world.region(rx,rz);
      walkingTime(world,region,times);
      if (!rx && !rz) {
        for (let i=0; i<BIOMES.length; i++) home[i] += times[i];
        process.stdout.write(`classic at home ${pct(times[0],sum(times))}, `);
      }
      for (const f of rooms(world,region,roomsHere)) fades.add(f);
    }
    for (let i=0; i<BIOMES.length; i++) { seconds[i] += times[i]; number[i] += roomsHere[i]; }
    console.log(`all walks ${pct(times[0],sum(times))}, ${roomsHere[0]}/${sum(roomsHere)} rooms`);
    world.clear();
  }
  const time = sum(seconds), total = sum(number);
  console.log(`Home alone: classic ${home[0].toFixed(1)}/${sum(home).toFixed(1)} s (${pct(home[0],sum(home))})`);
  console.log(`All starts: ${time.toFixed(1)} s, ${total} rooms:`);
  BIOMES.forEach(({id},i) => console.log(`${id}: ${seconds[i].toFixed(1)} s (${pct(seconds[i],time)}), ${number[i]} rooms (${pct(number[i],total)})`));
  if (!Looks.weight) return seconds[0] === time && number[0] === total;
  assert.equal(fades.size,16,'not all 16 edge depths reached the spans');
  if (count >= 10) {
    const unseen = BIOMES.filter((_,i) => !seconds[i]);
    assert(!unseen.length,`not walked: ${unseen.map(b => b.id).join(', ')}`);
  }
  return [seconds[0]/time,number[0]/total].every(n => n >= .75 && n <= .85);
}

// Look across a lit patch of the actual floor towards a partition. Require
// the same unblended finish at eye, underfoot and on the visible wall.
function camera(world, region, c) {
  const lamps = Lights.district(world,region,c.index,0).filter(l => l.intensity >= .4 && l.y >= 2200 && l.y <= 4000);
  const id = c.look, hit = {};
  let best, score = -Infinity;
  for (const l of lamps.slice(0,64)) {
    const x = l.x/1000, z = l.z/1000;
    const s = world.support(x,.5,z,0);
    if (!s || Math.abs(s.floor) > .4 || s.ceiling !== l.y/1000 || s.gradeX || s.gradeZ || S.finish(s.tile,s.index).wall !== id) continue;
    const eye = [x,s.floor+1.55,z];
    if (!world.circle(x,z,.3,(_,__,a,b) => world.headroom(a,s.floor,b) >= 1.7)) continue;
    const fan = [];
    for (let n=0; n<24; n++) {
      const a = n*Math.PI/12;
      world.ray(...eye,Math.sin(a),0,Math.cos(a),22,hit);
      fan.push(hit.kind === 'wall' && S.finish(hit.tile,hit.index).wall === id ? hit.distance : Infinity);
    }
    for (let n=0; n<24; n++) {
      const d = fan[n], a = fan[(n+22)%24], b = fan[(n+2)%24];
      if (d < 4 || d > 7 || Math.min(a,b) < 3 || Math.max(a,b) > 20) continue;
      const yaw = n*15, angle = yaw*Math.PI/180;
      // The floor must fill a broad foreground, not just a triangle
      // through a narrow slot between two close walls.
      if (![-2,0,2].every(step => {
        const t = angle+step*Math.PI/12;
        world.ray(...eye,Math.sin(t),-.5,Math.cos(t),5,hit);
        return hit.kind === 'floor' && S.finish(hit.tile,hit.index).wall === id;
      })) continue;
      const xw = x+d*Math.sin(angle), zw = z+d*Math.cos(angle);
      const bright = lamps.some(q => Math.hypot(q.x/1000-xw,q.z/1000-zw)<2.6);
      const rank = 3*l.intensity + 5*bright - Math.abs(d-4) - Math.abs(Math.max(a,b)-10)*.3;
      if (rank > score) { best = {eye,yaw,pitch:-9}; score = rank; }
    }
  }
  return best;
}

// Browser half. Do not recolour the scene, override any district, or
// substitute materials for missing looks. Wait for the full 64 m bake.
async function draw(pose,id) {
  Level0GL.clearStream();
  canvas.width = 960; canvas.height = 540;
  do {
    if (error) throw error;
    Level0GL.stream(pose.eye,64,pose);
    if (!Level0GL.stats().missing) break;
    await new Promise(requestAnimationFrame);
  } while (true);
  const s = WorldTiles.world().support(...pose.eye,0);
  if (!s || WorldSpans.finish(s.tile,s.index).wall !== id) {
    throw Error(`worker/world mismatch at ${pose.eye}; expected ${id}, got ${s && WorldSpans.finish(s.tile,s.index).wall}`);
  }
  Level0GL.frame({...pose,haze:64,time:0,sharp:true,vhs:false});
  const stats = Level0GL.stats();
  if (canvas.getContext('webgl2').getError() || !stats.lit || stats.lit !== stats.drawn) throw Error('incomplete frame '+JSON.stringify(stats));
  return stats.tris;
}

async function stills(seed,out) {
  const world = Gen.create(seed), shots = new Map();
  for (let r=0; r<=8 && shots.size<(Looks.weight ? BIOMES.length : 1); r++) {
    for (let z=-r; z<=r; z++) for (let x=-r; x<=r; x++) {
      if (Math.max(Math.abs(x),Math.abs(z)) !== r) continue;
      const region = world.region(x,z);
      for (const c of region.districts) if (!shots.has(c.look)) {
        const p = camera(world,region,c);
        if (p) shots.set(c.look,p);
      }
    }
  }
  world.clear();
  assert.equal(shots.size,Looks.weight ? BIOMES.length : 1,'could not find all finishes');
  const page = await launch({timeout:60000});
  try {
    await page.open('/level0/gl/preview.html?test&seed='+seed);
    await page.evaluate('window.ready');
    for (const [i,{id}] of BIOMES.entries()) if (shots.has(i)) {
      const pose = shots.get(i), file = path.join(out,id+'.png');
      const tris = await page.evaluate(`(${draw})(${JSON.stringify(pose)},${i})`);
      await page.screenshot(file,'#view');
      console.log(`${file}: seed ${seed}, ${JSON.stringify(pose)}, ${tris} triangles`);
    }
    assert.deepEqual(page.errors,[]);
  } finally { await page.close(); }
}

async function main() {
  const {values} = parseArgs({options:{seed:{type:'string',default:'42'},seeds:{type:'string',default:'10'},
    out:{type:'string'},stills:{type:'boolean'}}});
  const first = Number(values.seed), count = Number(values.seeds);
  assert(Number.isSafeInteger(first) && Number.isSafeInteger(count) && count > 0);
  if (values.stills) {
    assert(values.out,'--stills requires --out DIR');
    return stills(first,path.resolve(values.out));
  }
  const ok = survey(first,count);
  if (values.out) await stills(first,path.resolve(values.out));
  console.log(`world-looks ${ok ? 'ok' : 'FAIL'}: classic ${Looks.weight ? '75–85%' : '100%'} by walking time and by room count`);
  if (!ok) process.exitCode = 1;
}
main().catch(e => { console.error(e); process.exitCode = 1; });
