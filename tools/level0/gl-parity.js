#!/usr/bin/env node
/* Linear ray length in millimetres, not the nonlinear depth buffer. Compare
   every pixel to 32 m (both references saturate beyond that). Tolerance: 3 mm.
   SwiftShader snaps vertices to a 1/16 pixel grid. At a silhouette or a
   floor/wall edge, a ray within half a subpixel in either axis must hit a
   different face whose plane at the centre agrees to the SAME 3 mm. Allow
   at most 0.5% edge ties per pose; no unexplained differences or crops. */
'use strict';

const { withSeeds, atPose } = require('./gl-smoke.js');

// Keep all 192 x 108 reference rays at their exact pixel centres. On a
// four-bit raster, aligned pillar edges can snap independently and reveal
// a face hidden behind the nearer pillar. Rasterise more precisely instead
// of accepting that face. Seven is the largest odd scale within the desktop
// 1.2 MP frame budget; odd means no filtering or half-pixel camera shift.
const scale = 7;

// A grazing ray can run metres past a raster stair before touching an
// exact wall. Bound the *surface* error in both directions instead. Distance
// to a fixed segment is convex: its maximum along any straight run is at
// an endpoint. Subdivide runs to let the nearest segment change.
function gap(segments, boundary) {
  function distance([x,z],[[a,b],[c,d]]) {
    const u = c-a, v = d-b, t = Math.max(0, Math.min(1, ((x-a)*u+(z-b)*v)/(u*u+v*v)));
    return Math.hypot(x-a-t*u,z-b-t*v);
  }
  let bound = 0;
  for (const [[a,b],[c,d]] of segments) {
    const n = Math.ceil(Math.hypot(c-a,d-b)*8);
    let p = [a,b];
    for (let i=1; i<=n; i++) {
      const q = [a+(c-a)*i/n,b+(d-b)*i/n];
      let best = Infinity;
      for (const s of boundary) best = Math.min(best,Math.max(distance(p,s),distance(q,s)));
      bound = Math.max(bound,best);
      p = q;
    }
  }
  return bound/4;
}

// Start with the worker's collision table. Reopen only a prism's own
// occupied columns in a private copy, preserving the other storeys. The
// independent analytic face hit below replaces the raster hit, and still
// has to pass the original per-pixel 3 mm gate.
function referenceWorld(world, prisms) {
  const changed = new Map();
  for (const {cells,y0,y1} of prisms) for (const [x,z] of cells) {
    for (let band=Math.floor(y0/28000); band*28000<y1; band++) {
      const src = world.tile(Math.floor(x/128), Math.floor(z/128), band);
      if (!src.columns.length) continue; // Beyond the loaded test sphere.
      if (!changed.has(src)) {
        const copy = {...src, columns:src.columns.slice()};
        for (const key of ['planes','offsets','floor','ceiling','zone']) copy[key] = Array.from(src[key]);
        changed.set(src,copy);
      }
      const t = changed.get(src), k = (z-t.z0)*128+x-t.x0;
      const start = t.offsets[t.columns[k]], end = t.offsets[t.columns[k]+1];
      t.columns[k] = t.offsets.length-1;
      for (let i=start; i<end; i++) {
        if (WorldSpans.floor(t,i,x/4,z/4)<y1/1000 && WorldSpans.ceiling(t,i,x/4,z/4)>y0/1000) {
          throw Error(`Prism raster missing at ${x},${z}`);
        }
        t.floor.push(t.floor[i]); t.ceiling.push(t.ceiling[i]); t.zone.push(t.zone[i]);
      }
      t.floor.push(t.planes.length/6); t.ceiling.push(t.planes.length/6+1);
      t.planes.push(0,0,y0,0,0,1,0,0,y1,0,0,1);
      t.zone.push(0); t.offsets.push(t.floor.length);
    }
  }
  return World.queries((x,z,b) => {
    const src = world.tile(x,z,b);
    return changed.get(src) || src;
  });
}

function footprint(p) {
  const edges = p.pts.map((a,i) => [a,p.pts[(i+1)%p.pts.length]]);
  const xs = p.pts.map(q => q[0]), zs = p.pts.map(q => q[1]), cells = [], boundary = [];
  const contains = (x,z) => edges.every(([[a,b],[c,d]]) => (c-a)*(z+.5-b) >= (d-b)*(x+.5-a));
  for (let z=Math.min(...zs); z<Math.max(...zs); z++) for (let x=Math.min(...xs); x<Math.max(...xs); x++) {
    if (!contains(x,z)) continue;
    cells.push([x,z]);
    for (const side of [0,1]) {
      if (!contains(x+2*side-1,z)) boundary.push([[x+side,z],[x+side,z+1]]);
      if (!contains(x,z+2*side-1)) boundary.push([[x,z+side],[x+1,z+side]]);
    }
  }
  const bound = Math.max(gap(edges,boundary),gap(boundary,edges));
  if (bound > .25) throw Error(`Prism surface gap ${bound} m at ${p.pts}`);
  return { ...p, cells, edges, bound };
}

function compare(prisms, referenceWorld, scale) {
  const g = canvas.getContext('webgl2'), { width: w, height: h } = canvas;
  const pixels = new Uint8Array(w*h*4);
  const mid = (scale-1)/2;
  const fov = 87, limit = 32;
  Level0GL.frame({ ...camera, fov, depth: true, haze: false, vhs: false });
  g.readPixels(0,0,w,h,g.RGBA,g.UNSIGNED_BYTE,pixels);
  if (g.getError()) throw Error('Depth pass failed');
  const world = WorldTiles.world(), { eye: [x,y,z], yaw, pitch } = camera;
  const a = yaw*Math.PI/180, b = pitch*Math.PI/180;
  const f = w*.5 / Math.tan(fov*Math.PI/360);
  const hit = {}, boxes = [];
  const exact = referenceWorld(world,prisms);
  let corrections = 0, diagonal = 0;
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
    let dist = exact.ray(x,y,z,dx,dy,dz,limit,hit).distance, part = -1;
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
    let oblique;
    for (const p of prisms) for (const [[ax,az],[bx,bz]] of p.edges) {
      const u = (bx-ax)/4, v = (bz-az)/4, den = v*dx-u*dz;
      if (den >= 0) continue; // CCW edge: the exterior lies to its right.
      const t = ((ax/4-x)*v-(az/4-z)*u)/den;
      if (t <= 0 || t >= dist || y+t*dy < p.y0/1000 || y+t*dy > p.y1/1000) continue;
      const along = (x+t*dx-ax/4)*u+(z+t*dz-az/4)*v;
      if (along < 0 || along > u*u+v*v) continue;
      dist = t;
      oblique = [u,v,den];
    }
    if (!centre) {
      if (oblique && oblique[0] && oblique[1]) diagonal++;
      if (prisms.length && Math.abs(world.ray(x,y,z,dx,dy,dz,limit).distance-dist) > .003 && (oblique || part < 0)) corrections++;
      return dist;
    }
    if (dist === limit) return dist;
    // Intersect this neighbouring face's plane with the original centre
    // ray, not a permissive depth range between the two objects.
    const [cx,cy,cz] = centre;
    let onPlane;
    if (oblique) onPlane = dist * oblique[2] / (oblique[1]*cx-oblique[0]*cz);
    else if (part >= 0) onPlane = dist * [dx,dy,dz][part] / centre[part];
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
  // A 26 mm vent underside at grazing incidence (seed 42 dense) spans
  // only 0.0016 px vertically. Probe both axes more finely *inside* the
  // same half-subpixel window. Require the same centre-plane depth.
  const probes = offsets.flatMap(u => offsets.map(v => [u/32,v/32]));
  for (let i=-31; i<=31; i++) if (i % 8) probes.push([i/1024,0],[0,i/1024]);
  let edges = 0, bad = 0, hits = 0;
  const examples = [];
  // Probe offsets remain in physical pixels: the angular tolerance
  // tightens with the raster. Read only the exact sample, never an average.
  for (let v=mid; v<h; v+=scale) for (let u=mid; u<w; u+=scale) {
    const i = 4*(v*w+u);
    const mm = pixels[i] + pixels[i+1]*256 + pixels[i+2]*65536;
    const actual = mm ? Math.min(limit,mm/1000) : limit;
    const centre = direction(u,v);
    const expected = reference(centre);
    if (expected < limit) hits++;
    if (Math.abs(actual-expected) <= .003) continue;
    const edge = probes.some(([du,dv]) => {
      if (!du && !dv) return false;
      const other = reference(direction(u+du, v+dv), centre);
      return Math.abs(other-actual) <= .003 && Math.abs(other-expected) > .001;
    });
    if (edge) edges++;
    else {
      bad++;
      if (examples.length < 5) examples.push({ u:(u-mid)/scale, v:(v-mid)/scale, expected, actual });
    }
  }
  return { pixels:w*h/(scale*scale), hits, edges, bad, examples, diagonal, corrections };
}

async function main() {
  await withSeeds(async page => {
    let failures = 0;
    const Gen = require('../../level0/world/20-generate.js');
    const survey = Gen.create(await page.evaluate('seed')), regions = new Map();
    for (const name of await page.evaluate('Object.keys(poses)')) {
      await atPose(page, name, 192*scale, 108*scale, 32);
      const eye = await page.evaluate(`(() => {
        const [x,y,z] = camera.eye;
        return WorldTiles.world().support(x,y,z,0) ? null : camera.eye;
      })()`);
      if (eye) {
        console.error(`${name}: camera in solid at ${eye.join(',')}; no reference hits`);
        failures++; continue;
      }
      const [x,,z] = await page.evaluate('camera.eye'), prisms = [];
      const { regionIndex } = require('../../level0/world/02-regions.js');
      for (let rx=regionIndex((x-32)*4); rx<=regionIndex((x+32)*4); rx++) {
        for (let rz=regionIndex((z-32)*4); rz<=regionIndex((z+32)*4); rz++) {
          const key = `${rx},${rz}`;
          if (!regions.has(key)) regions.set(key,Gen.describe(survey,rx,rz).districts.flatMap(d => d.prisms));
          for (const p of regions.get(key)) {
            if (p.pts.some(([a,b]) => Math.hypot(a/4-x,b/4-z) <= 48)) prisms.push(footprint(p));
          }
        }
      }
      const a = await page.evaluate(`(${compare})(${JSON.stringify(prisms)},${referenceWorld},${scale})`);
      console.log(`${name}: ${a.hits}/${a.pixels} hits at <32 m, ${a.edges+a.bad} mismatches >3 mm (${a.edges} silhouette, ${a.bad} unexplained)`);
      if (prisms.length) console.log(`  ${a.diagonal} oblique hits; ${a.corrections} raster differences; surface gap <= ${Math.ceil(1000*Math.max(...prisms.map(p => p.bound)))} mm`);
      if (['slant','cut'].includes(name) && (!a.diagonal || !a.corrections)) throw Error(`Missing prism coverage at ${name}`);
      if (a.bad || a.edges > a.pixels*.005 || !a.hits) {
        console.error(JSON.stringify(a.examples)); failures++;
      }
    }
    if (failures) throw Error(`GL parity failed at ${failures} poses`);
    console.log('GL parity ok: 3 mm tolerance, at most 0.5% verified edge differences');
  });
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
