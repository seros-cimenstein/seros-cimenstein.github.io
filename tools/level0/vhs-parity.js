#!/usr/bin/env node
/* Same card, same tape settings and same top-left coordinates. The DOM
   counter is not part of feel/vhs.js. Black bars are applied by CSS there
   and by the GL pass here, so start the CPU card with those columns black. */
'use strict';

const { withPreview } = require('./gl-smoke.js');

function compare(w,h,settings) {
  canvas.width = w; canvas.height = h;
  const x0 = Math.max(0,Math.round((w-4*h/3)/2)), x1 = w-x0;
  const tape = { x0,x1,seed:20261121,frame:17,osd:false,...settings };
  const old = new ImageData(w,h), card = new Uint32Array(old.data.buffer);
  for (let y=0; y<h; y++) for (let x=0; x<w; x++) {
    const u = (x-x0)/(x1-x0), v = y/h;
    let c = 0;
    if (x >= x0 && x < x1) {
      // Bright lenses (including one clipped to the corner), high-chroma
      // bars, fine diagonal stripes and a dark-to-light grey wedge.
      if (v < .25) c = (u < .13 || u > .37 && u < .58) && v < .165 ? 0xfaffff : 0x518bd2;
      else if (v < .55) c = [0x3020f0,0x44d12a,0xee1818,0xffff00,0x22ffff][Math.floor(u*5)];
      else if (v < .72) c = (x+y)%5 < 2 ? 0xfff8ed : 0x292724;
      else c = Math.round(255*u)*0x010101;
    }
    card[y*w+x] = 0xff000000|c;
  }
  const cpu = card.slice(), bytes = new Uint8Array(cpu.buffer), gpu = new Uint8Array(bytes.length);
  VHS.apply({ w,h,px:cpu }, tape);
  Level0GL.frame({ old,vhs:true,tape });
  const gl = canvas.getContext('webgl2');
  gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,gpu);
  if (gl.getError()) throw Error('GL VHS readback failed');
  let sum = 0, max = 0, worst, bars = 0;
  for (let y=0; y<h; y++) for (let x=0; x<w; x++) for (let c=0; c<3; c++) {
    const i = 4*(y*w+x)+c, j = 4*((h-y-1)*w+x)+c;
    const d = Math.abs(bytes[i]-gpu[j]);
    if ((x < x0 || x >= x1) && gpu[j]) bars++;
    if (d > max) { max = d; worst = {x,y,c,cpu:bytes[i],gl:gpu[j]}; }
    sum += d;
  }
  return { max, mean:sum/(3*(x1-x0)*h), worst, bars };
}

async function main() {
  await withPreview(async page => {
    await page.evaluate(`loadScript('../feel/vhs.js')`);
    const cases = [
      ['still',520,325,{ still:true }],
      ['turn',387,215,{ wear:.35,gain:1.1,yawRate:94,kf:.57 }],
      ['tracking',693,433,{ wear:.78,gain:.82,yawRate:-231,roll:5,rollAge:2 }],
      ['portrait',228,494,{ wear:.48,gain:1.13,yawRate:-80 }],
    ];
    let failed = false;
    for (const [name,w,h,tape] of cases) {
      const a = await page.evaluate(`(${compare})(${w},${h},${JSON.stringify(tape)})`);
      console.log(`${name} ${w}x${h}: max ${a.max}, mean ${a.mean.toFixed(5)} /255, ${a.bars} non-black bar channels`);
      // One fixed-point rounding difference can jump two entries after
      // the nonlinear grade; even a one-code-value bias must fail the mean.
      if (a.max > 2 || a.mean > .02 || a.bars) { console.error(a.worst); failed = true; }
    }
    if (failed) throw Error('VHS parity failed');
    console.log('VHS parity ok: every RGB channel within 2/255, mean absolute error <= 0.02/255, bars black');
  });
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
