#!/usr/bin/env node
/* Linear ray length in millimetres, not the nonlinear depth buffer. Compare
   every pixel to 32 m (both references saturate beyond that). Tolerance: 3 mm.
   SwiftShader snaps vertices to a 1/16 pixel grid. At a silhouette or a
   floor/wall edge, a ray within half a subpixel in either axis must hit a
   different face whose plane at the centre agrees to the SAME 3 mm. Allow
   at most 0.5% edge ties per pose; no unexplained differences or crops. */
'use strict';

const { withPreview, atPose } = require('./gl-smoke.js');

function compare() {
  const g = canvas.getContext('webgl2'), { width: w, height: h } = canvas;
  const pixels = new Uint8Array(w*h*4);
  const fov = 87, limit = 32;
  Level0GL.frame({ ...camera, fov, depth: true, haze: false, vhs: false });
  g.readPixels(0,0,w,h,g.RGBA,g.UNSIGNED_BYTE,pixels);
  if (g.getError()) throw Error('Depth pass failed');
  const world = WorldTiles.world(), { eye: [x,y,z], yaw, pitch } = camera;
  const a = yaw*Math.PI/180, b = pitch*Math.PI/180;
  const f = w*.5 / Math.tan(fov*Math.PI/360);
  const hit = {}, boxes = [];
  world.partsIn({ x0:x-limit, x1:x+limit, y0:y-limit, y1:y+limit, z0:z-limit, z1:z+limit }, (t,i) => {
    boxes.push(WorldSpans.part(t,i));
  });
  function direction(u,v) {
    const right = (u+.5-w/2)/f, up = (v+.5-h/2)/f;
    const forward = Math.cos(b) - up*Math.sin(b);
    const dx = Math.sin(a)*forward + right*Math.cos(a);
    const dy = Math.sin(b) + up*Math.cos(b);
    const dz = Math.cos(a)*forward - right*Math.sin(a);
    const len = Math.hypot(dx,dy,dz);
    return [dx/len, dy/len, dz/len];
  }
  function reference([dx,dy,dz], centre) {
    let dist = world.ray(x,y,z,dx,dy,dz,limit,hit).distance, part = -1;
    if (hit.kind === 'solid') return limit;
    // Parts are finite boxes beside the span table. Intersect independently
    // of the mesh, including the near side of a rail or ladder.
    if (boxes.length) {
      for (const p of boxes) {
        const x0 = (p.x0-x)/dx, x1 = (p.x1-x)/dx, y0 = (p.y0-y)/dy, y1 = (p.y1-y)/dy;
        const z0 = (p.z0-z)/dz, z1 = (p.z1-z)/dz;
        const near = Math.max(Math.min(x0,x1),Math.min(y0,y1),Math.min(z0,z1));
        const far = Math.min(Math.max(x0,x1),Math.max(y0,y1),Math.max(z0,z1));
        if (near > 0 && near < far && near < dist) {
          dist = near;
          part = near === x0 || near === x1 ? 0 : near === y0 || near === y1 ? 1 : 2;
        }
      }
    }
    if (!centre || dist === limit) return dist;
    // Intersect this neighbouring face's plane with the original centre
    // ray, not a permissive depth range between the two objects.
    const [cx,cy,cz] = centre;
    let onPlane;
    if (part >= 0) onPlane = dist * [dx,dy,dz][part] / centre[part];
    else if (hit.kind === 'wall') onPlane = dist * (hit.nx ? dx/cx : dz/cz);
    else {
      const plane = WorldSpans[hit.kind], { tile, index } = hit;
      const base = plane(tile,index,x,z);
      onPlane = (base-y) / (cy - (plane(tile,index,x+cx,z+cz)-base));
    }
    return Math.min(limit,onPlane);
  }
  // At a grade/step corner the middle face can be narrower than the
  // allowed half-subpixel. Probe inside that same interval as well.
  const offsets = [0,-1,1,-.5,.5,-.75,.75,-.25,.25];
  let edges = 0, bad = 0, hits = 0;
  const examples = [];
  for (let v=0, i=0; v<h; v++) for (let u=0; u<w; u++, i+=4) {
    const mm = pixels[i] + pixels[i+1]*256 + pixels[i+2]*65536;
    const actual = mm ? Math.min(limit,mm/1000) : limit;
    const centre = direction(u,v);
    const expected = reference(centre);
    if (expected < limit) hits++;
    if (Math.abs(actual-expected) <= .003) continue;
    let edge = false;
    for (const du of offsets) for (const dv of offsets) {
      if ((!du && !dv) || edge) continue;
      const other = reference(direction(u+du/32, v+dv/32), centre);
      edge = Math.abs(other-actual) <= .003 && Math.abs(other-expected) > .001;
    }
    if (edge) edges++;
    else {
      bad++;
      if (examples.length < 5) examples.push({ u,v,expected,actual });
    }
  }
  return { pixels:w*h, hits, edges, bad, examples };
}

async function main() {
  await withPreview(async page => {
    let failures = 0;
    for (const name of await page.evaluate('Object.keys(poses)')) {
      await atPose(page, name, 192, 108, 32);
      const eye = await page.evaluate(`(() => {
        const [x,y,z] = camera.eye;
        return WorldTiles.world().support(x,y,z,0) ? null : camera.eye;
      })()`);
      if (eye) {
        console.error(`${name}: camera in solid at ${eye.join(',')}; no reference hits`);
        failures++; continue;
      }
      const a = await page.evaluate(`(${compare})()`);
      console.log(`${name}: ${a.hits}/${a.pixels} hits at <32 m, ${a.edges+a.bad} mismatches >3 mm (${a.edges} silhouette, ${a.bad} unexplained)`);
      if (a.bad || a.edges > a.pixels*.005 || !a.hits) {
        console.error(JSON.stringify(a.examples)); failures++;
      }
    }
    if (failures) throw Error(`GL parity failed at ${failures} poses`);
    console.log('GL parity ok: 3 mm tolerance, at most 0.5% verified edge differences');
  });
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
