#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const {requireQuantum, requireArch} = require('../lib/engine');
const Q = requireQuantum(), seed = 20261109;
if (process.env.OUT) {
  const fs=require('node:fs'), path=require('node:path'), root=path.join(process.env.OUT,'fixtures');
  if (fs.existsSync(root)) for (const name of fs.readdirSync(root).filter(n=>/^v[34]-.*\.json$/.test(n))) {
    const f=JSON.parse(fs.readFileSync(path.join(root,name)));
    const a=Q.restore(f.snapshot);
    assert.equal(a.layout(f.id).hash,f.expected,name);
    assert.equal(Q.restore(JSON.parse(JSON.stringify(a.serialize()))).layout(f.id).hash,f.expected,name);
  }
}
const here = {x:-1,z:-197.25,ey:1.6,yaw:20}, away = {...here,x:92,z:-189};
const ids = ['-1,-14','-1,-13'];
const state = q => ids.map(id=>{
  const r=q.regions.get(id), l=q.layout(id);
  return [r.historyStage,r.historyRevision,r.measureCount,l.hash,Array.from(l.lamp)];
});
const round = q => Q.restore(JSON.parse(JSON.stringify(q.serialize())));
function start(reverse=false,enabled=true,plain=false) {
  const q=Q.create({seed}); q.keep=plain; q.age=enabled;
  for (const id of reverse ? ids.slice().reverse() : ids) q.prepare(...id.split(',').map(Number),0);
  q.view(here,0);
  const before=state(q);
  for (const t of [10,2700,3400]) {q.view(here,t);assert.deepEqual(state(q),before);}
  q.view(away,3500); q.view(away,3900);
  assert.deepEqual(state(q),before);
  return q;
}
for (const q of [start(false,false),start(false,true,true)]) {
  const before=state(q);q.view(away,8000);assert.deepEqual(state(q),before);
}
const q=start(), before=state(q), key=q.regions.get(ids[1]).historyKey;
assert.deepEqual(q.serialize().history.pending,[key]);
const clone=round(q);clone.age=true;
for(const id of ids) assert.equal(clone.layout(id).hash,q.layout(id).hash);
for(const r of [q,clone,start(true)]) {
  const route=r.layout(ids[1]).biome.path;
  const changes=r.view(away,6100).changed.filter(c=>c.history);
  assert.deepEqual(changes.map(c=>c.id),ids);
  assert.deepEqual(r.layout(ids[1]).biome.path,route);
  assert.deepEqual(state(r).map(a=>a.slice(0,2)),[[1,1],[1,1]]);
  assert.notEqual(state(r)[1][3],before[1][3]);
  assert.deepEqual(state(r),state(q));assert.deepEqual(state(round(r)),state(r));
  assert(!r.view(away,12000).changed.some(c=>c.history));
}
const held=start();
// Camera-only looks do not count as fresh body visits. Keep a live pending opportunity.
for (const t of [6100,9000,15000]) {held.view({...here,visit:false},t);assert.deepEqual(state(held),before);}
const beside={...here,x:14,yaw:90};
for(const t of [16000,20000]) {held.view(beside,t);assert.deepEqual(state(held),before);}
const reject=start();reject.setConstraint(()=>false);reject.view(away,8000);assert.deepEqual(state(reject),before);
assert(!reject.serialize().history.pending.includes(key));
const waiting=start();
waiting.regions.get(ids[0]).prearmed=true;
waiting.view(away,9000);assert.deepEqual(state(waiting),before);
waiting.regions.get(ids[0]).prearmed=false;
assert(waiting.stageHistory(key,9200,new Set()));
assert(!waiting.stageHistory(key,9200,new Set([`${-1+requireArch().level0.STOREY_SPAN},-13`])));
waiting.keep=true;waiting.keep=false;waiting.view(away,12000);assert.deepEqual(state(waiting),before);
const ev=start();ev.opts.regionCap=2;
ev.view({...away,x:400},5000);
const saved=round(ev);for(const id of ids) assert.equal(saved.layout(id).hash,before[ids.indexOf(id)][3]);
assert(Array.from({length:200},(_,i)=>q.historyOf('territory@'+i)[3]).includes(1));
console.log('HISTORY ok: timed atomic pair, shuffled, restore, veto, hold, adjacency, storey, prearm, eviction, disabled, earlier state');
