#!/usr/bin/env node
/* Any exposed magenta clear pixel in a closed room is a hole. No AA,
   video, haze, crop, edge allowance or downsampling in this check. */
'use strict';

const { withSeeds, atPose } = require('./gl-smoke.js');

function count(pose, offsets) {
  const g = canvas.getContext('webgl2'), { width:w, height:h } = canvas;
  const pixels = new Uint8Array(w*h*4), examples = [];
  let cracks = 0;
  for (const offset of offsets) {
    Level0GL.frame({ ...pose, yaw:pose.yaw+offset, vhs:false, haze:false, clear:[1,0,1] });
    g.readPixels(0,0,w,h,g.RGBA,g.UNSIGNED_BYTE,pixels);
    if (g.getError()) throw Error('Marker read-back failed');
    for (let i=0; i<pixels.length; i+=4) {
      if (pixels[i] !== 255 || pixels[i+1] !== 0 || pixels[i+2] !== 255) continue;
      cracks++;
      if (examples.length < 5) examples.push([offset, i/4%w, Math.floor(i/4/w)]);
    }
  }
  return { pixels:w*h*offsets.length, cracks, examples };
}

async function main() {
  await withSeeds(async page => {
    let errors = 0;
    function report(name, a) {
      console.log(`${name}: ${a.cracks}/${a.pixels} marker pixels`);
      errors += a.cracks;
      if (a.cracks) console.error(JSON.stringify(a.examples));
    }
    // Horizontal survey rays miss long views down shallow drops. Stream
    // the full thin-haze range for each turn, including the band below.
    // Keep the longer haze-off reach behind the stair (195 m on seed 43).
    // The marker pass itself always draws without haze.
    async function sweep(name, offsets) {
      const reach = name === 'stair' ? 256 : 'thin';
      for (const offset of offsets) {
        const result = await page.evaluate(`(async () => {
          const pose = { ...camera, yaw:camera.yaw+${offset} };
          do {
            if (error) throw Error(error.message);
            Level0GL.stream(pose.eye,${JSON.stringify(reach)},pose);
            if (!Level0GL.stats().missing) return (${count})(pose, [0]);
            await new Promise(requestAnimationFrame);
          } while (true);
        })()`);
        report(name+' '+offset,result);
      }
    }
    for (const name of ['stair','dense','sparse']) {
      await atPose(page,name,640,360,64);
      const panels = await page.evaluate(`Array.from(WorldTiles.values()).reduce((count,item) => {
        if (!item.mesh.mat.includes(10)) return count;
        return count + (WorldTiles.light(item.key)?.ids.length || 0);
      },0)`);
      if (!panels) throw Error(name+': no baked live fixtures');
      await sweep(name,[0,37,137,-40]);
    }
    // At each diagonal, sweep the floor and ceiling joints as well as
    // the silhouette. Keep the camera facing the selected wall.
    for (const name of ['slant','cut']) {
      await atPose(page,name,640,360,64);
      await sweep(name,[-7,0,7]);
    }
    // Exactly diagonal turns can put a vertex on clip w=0. Check the Zs
    // as soon as the stream permits a switch, not once all far tiles arrive.
    const switches = await page.evaluate(`(async () => {
      canvas.width = 160; canvas.height = 120;
      const results = [];
      for (const way of Level0Seam.waysOut(seed)) {
        Level0GL.clearStream();
        const eye = [way.switch.x/4, 1.6, way.switch.z/4];
        while (!Level0GL.stream(eye)) {
          if (error) throw Error(error.message);
          await new Promise(requestAnimationFrame);
        }
        results.push((${count})({ eye, yaw:45 }, [0,90,180,270]));
      }
      return results;
    })()`);
    switches.forEach((a,i) => report(`switch ${i+1}`, a));
    if (errors) throw Error(`GL cracks: ${errors} uncovered pixels`);
    console.log('GL cracks ok: 0 marker pixels, haze off, lamps on');
  });
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
