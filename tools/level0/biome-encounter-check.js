#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const {requireArch,requireQuantum,loadRenderer,ROOT}=require('../lib/engine');
const Body=require('../../level0/feel/body'), Gait=require('../../shared/gait'), Figure=require('../../shared/figure');
const Arch=requireArch(),win={Arch,Figure};
class ImageData {constructor(w,h){this.data=new Uint8ClampedArray(w*h*4);}}
loadRenderer(ROOT,['window','ImageData','performance'],[win,ImageData,performance]);
const L=win.Level0;L.setSeed(20261109,true);
const q=requireQuantum().create({seed:L.seed(),edgeOf:L.edgeFor});
L.setPlanSource((x,z)=>q.layout(`${x},${z}`));
q.view({x:170,z:87,ey:1.6,yaw:0},0);L.focus(170,88,1.6);
const p=(x,z,y=0,storey=0)=>({x,z,y,storey});
const path=L.acousticPath(p(170,83.2),p(170,90.9,3.5,1));
assert(path && path.transmission<1 && path.lowpass===420 && path.panOrigin.z<90.9);
assert(!L.acousticPath(p(170,83.2),p(170,90.9,70,20)));
L.focus(6,5,1.6);assert.equal(L.acousticPath(p(6,5),p(1,5)).transmission,1);
assert(!L.acousticPath(p(6,5),p(11,5)));assert(!L.acousticPath(p(6,5),p(6,5,3.5,1)));
const src=fs.readFileSync(ROOT+'/level0/app/09-roam.js','utf8');
// Controller fixture injects decisions at the selection boundary only, never into footage.
new Function('window',src.replace('function install(S) {','win.crossings=crossings; function install(S) {')
  .replace('const encounterStats=','S.test={motion,contacts,future,listener:p=>{current=p;},arm:(name)=>{territory=name;candidate=true;},pending:p=>{landing={p,expires:active+90}}};const encounterStats='))(win);
const body=Body.world(L,Arch.level0), gait=Gait.create(32), r=body.place({yaw:90},2,5,0);
let running=false,accepted=false,scheduled=0,draws=0;
r.audio={running:()=>running,far:()=>{scheduled++;return accepted;}};
const st={roam:r,Q:q,echoes:true,plain:false,visible:true,view:{w:800,h:500,f:.52}};
const S={st,L:{...L,figureSet:(slot,f)=>{assert.equal(slot,2);draws++;L.figureSet(slot,f);}},cam:{eye:[2,1.6,5],yaw:90,pitch:0}};
win.crossings(S,body,Arch.level0);
// Translate the real hall fixture to packed storeys. Both ends of its route
// are relative to the lower slab; support must be queried on that slab.
for (const floor of [-5, 5]) {
  const cx=10+floor*Arch.level0.STOREY_SPAN, y=floor*Arch.level0.STOREY_H;
  const hall={cx:cx-1,cz:5,measured:true,biome:{family:'approach-hall'}};
  const regions=new Map([[`${cx-1},5`,hall],[`${cx},5`,{measured:true}],[`${cx+Arch.level0.STOREY_SPAN},5`,{measured:true}]]);
  const wing={...q.layout('9,5').biome,connector:[cx,5]};
  let target;
  const translated={st:{...st,Q:{regions,layout:()=>({biome:wing,hash:1})}},
    L:{...L,loadedSupport:p=>p.y===y || p.y===y+3.5,acousticPath:(_,p)=>{target=p;return null;}}};
  win.crossings(translated,{headroomOK:()=>true,resolveCircle:(x,z)=>[x,z]},Arch.level0);
  translated.test.listener(p(170,83.2,y,floor));
  running=true;
  assert(!translated.test.future());
  assert.equal(target?.y,y+3.5);
  assert.equal(target.storey,floor+1);
}
// Real emitted flight, synthetic eligibility. A future sound cannot unlock a visual.
L.focus(170,88,1.6);
S.test.listener({...p(170,83.2),revision:q.layout('10,5').hash,yaw:0});
running=accepted=true;
assert(S.test.future());assert(S.encounterStats().pending);assert(!S.encounterStats().heardReplay);
running=accepted=false;scheduled=0;
S.advanceEncounter(100);assert(!S.encounterStats().pending);
S.clearEncounters();L.focus(6,5,1.6);
function walk(seconds) {
  const dt=1/30;
  for(let n=0;n<seconds*30;n++) {
    if(r.x>=8)r.yaw=-90;if(r.x<=2)r.yaw=90;
    const x=r.x,z=r.z,res=body.step(r,{f:1,s:0,fast:false,jump:false,crouch:false},dt);
    const moved=Math.hypot(x-r.x,z-r.z);
    Gait.step(gait,{dt,moved,fwd:moved/dt,lat:0,run:false,impact:res.impact,motion:true,aspect:1,air:r.air,jump:false,crouch:0});
    S.recordCrossing(r,gait,res,dt,moved);
  }
}
const select=key=>{S.test.arm(key);S.considerEncounter(100,{});};
walk(95);assert.equal(S.encounterStats().samples,240);assert.equal(S.encounterStats().contacts,64);
assert(S.test.motion.at(0).t-S.test.motion.at(1).t>=.09999);
assert(S.test.contacts.at(0).side && S.test.contacts.at(0).phase>S.test.contacts.at(1).phase);
select('one');assert.equal(scheduled,0);running=true;select('one');assert(scheduled>0);
assert(!S.encounterStats().heardReplay);assert.equal(draws,0);
accepted=true;select('one');assert(S.encounterStats().heardReplay);assert.equal(S.encounterStats().past,1);
select('two');assert.equal(S.encounterStats().past,1);assert.equal(draws,0);
const segment=[S.test.motion.at(2),S.test.motion.at(1),S.test.motion.at(0)];
assert(S.traceSupported(segment));assert(!S.traceSupported([...segment.slice(0,2),{...segment[2],revision:42}]));
assert(!S.traceSupported([{...segment[0],y:2}]));
S.test.pending(S.test.contacts.at(0));walk(10);assert.equal(S.encounterStats().matches,1);
S.test.pending({...p(6,7),revision:0});walk(91);assert(!S.encounterStats().pending);assert.equal(S.encounterStats().matches,1);
// Isolate the visibility decision with a narrow synthetic window onto the real recorded gait.
// The renderer test below uses unmodified geometry and depth buffers.
S.cam.eye=[5,1.6,-15];S.cam.yaw=0;st.view.f=500;
S.L.airLeg=(_,b)=>b.x>4 && b.x<6;
const old=r.z;
r.z=-15;
S.test.motion.clear();S.test.contacts.clear();
for(let i=0;i<=30;i++) {
  const a={...p(2+i*.2,5),t:100+.125*i,revision:0,phase:i*.8,yaw:90,segment:1};
  S.test.motion.push(a);
  if(i%4===0)S.test.contacts.push({...a,side:i%8===0?1:-1});
}
S.test.listener({...p(5,-15),revision:0});
const originalSupport=S.L.loadedSupport;
S.L.loadedSupport=a=>a.z===-15 || originalSupport(a);
const oldResolve=body.resolveCircle,oldHead=body.headroomOK;
body.resolveCircle=(x,z,y)=>z===-15?[x,z]:oldResolve(x,z,y);
body.headroomOK=(x,z,y)=>z===-15 || oldHead(x,z,y);
select('one');assert(!S.encounterBusy());
select('two');assert(S.encounterBusy());S.advanceEncounter(1100);assert(draws>0);
S.advanceEncounter(6000);assert(!S.encounterBusy());assert(L.figureAvailable(2,12));
r.z=old;
S.clearEncounters();assert(!S.encounterStats().heardReplay);st.plain=true;walk(2);assert.equal(S.encounterStats().contacts,0);
const render=(x,z,name)=>{
  L.figureSet(2,Figure.place(Figure.TRACE,x,0,z,90,{},Figure.tracePose(1)));
  const target=L.makeTarget(640,400);
  L.setRotation(90,0,0);L.render(target,[2,1.6,5],L.R,0,400,.5245);
  const count=L.figureSeen(2);L.figureClear(2);
  if (process.env.OUT) fs.writeFileSync(process.env.OUT+'/'+name+'.png',require('./map-sheet').png(640,400,target.img.data));
  return count;
};
assert(render(8,5,'trace-visible')>0);assert.equal(render(14,5,'trace-hidden'),0);
console.log('ENCOUNTERS ok: real stairs, loaded sound, actual gait, muted/rejected/scheduled, caps, cooldown, revision, match, expiry, plain');
