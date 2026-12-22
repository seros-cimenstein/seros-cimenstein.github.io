/* One small edit to an already walked room. Coordinates in the plan are
   quarter metres. Search and proof run on the worker, never in a frame. */
'use strict';
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./01-base.js') : root.WorldBase,
    node ? require('./02-regions.js') : root.WorldRegions,
    node ? require('./03-spans.js') : root.WorldSpans,
    node ? require('./17-lights.js') : root.WorldLights);
  root.WorldChanges = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (B, Regions, S, Lights) {
  const kinds = ['gap', 'wall', 'dark'];
  const offset = (t, x, z) => (z - t.z0) * (t.x1 - t.x0) + x - t.x0;
  const column = (t, x, z) => t.columns[offset(t, x, z)];
  const first = (t, k) => t.offsets[k];
  const room = (t, i) => t.zones[t.zone[i] * 13 + 7];
  const intersects = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
  function bounds(c, pad = 0) {
    return { x0: c.x0 + Math.min(0, c.dx) - pad, z0: c.z0 + Math.min(0, c.dz) - pad,
      x1: c.x1 + Math.max(0, c.dx) + pad, z1: c.z1 + Math.max(0, c.dz) + pad };
  }
  // Affected ground-floor spans can cross y=0. Include both layers of
  // light (8 m direct + 7.5 m bounced, halo and borders) and the mesher's apron.
  function affected(c) {
    const b = bounds(c, 72), keys = [];
    for (let z = Math.floor(b.z0 / B.TILE); z * B.TILE < b.z1; z++) {
      for (let x = Math.floor(b.x0 / B.TILE); x * B.TILE < b.x1; x++) {
        keys.push(`${x},${z},-1`, `${x},${z},0`);
      }
    }
    return keys;
  }
  // Stronger than frustum culling: all eight corners of EVERY replacement
  // tile must be behind the eye plane. Roll, lens shift, FOV, phone aspect
  // and zoom cannot expose it. Include the reflected view in glossy floors.
  function unseen(c, { eye: [x,y,z], yaw, pitch = 0 }) {
    const a = yaw * Math.PI / 180, fx = Math.sin(a), fz = Math.cos(a);
    const vertical = Math.tan(Math.abs(pitch) * Math.PI / 180) * (Math.abs(y) + 36);
    for (const id of affected(c)) {
      const [tx,tz] = id.split(',').map(Number), dx = tx * 32 + 16 - x, dz = tz * 32 + 16 - z;
      if (Math.hypot(Math.max(0, Math.abs(dx) - 16), Math.max(0, Math.abs(dz) - 16)) <= 12.5 ||
          dx * fx + dz * fz + 16 * (Math.abs(fx) + Math.abs(fz)) + vertical >= -1) return false;
    }
    return true;
  }

  // Only edit whole stacks on ordinary flat single-storey carpet. A wall
  // can move only through a single uninterrupted stack, so its backfill is
  // exactly the neighbouring floor, ceiling, finish and zone, not a guess.
  function apply(t, c) {
    if (c.kind === 'dark') return;
    const alongX = c.z1-c.z0 === 2;
    const fill = column(t,c.x0 - (alongX ? 0 : 1),c.z0 - (alongX ? 1 : 0));
    for (let z = c.z0; z < c.z1; z++) {
      const start = offset(t,c.x0,z), end = start + c.x1-c.x0;
      if (c.kind === 'wall') t.columns.fill(fill,start,end);
    }
    for (let z = c.z0; z < c.z1; z++) {
      const start = offset(t,c.x0+c.dx,z+c.dz);
      t.columns.fill(0,start,start+c.x1-c.x0);
    }
  }
  function flat(t, k) {
    const i = first(t,k), p = t.planes, f = t.floor[i] * 6, h = t.ceiling[i] * 6;
    return k && t.offsets[k + 1] === i + 1 && !p[f+3] && !p[f+4] && !p[h+3] && !p[h+4] &&
      p[f+2] >= -500 && p[f+2] <= 500 && p[h+2] - p[f+2] >= 1800 && p[h+2] <= 6000 &&
      room(t,i) > 0 && t.zones[t.zone[i] * 13 + 5] !== -1 && S.finish(t,i).floor === 0;
  }
  function clear(t, b, margin) {
    const mm = { x0: (b.x0-margin)*250, z0: (b.z0-margin)*250, x1: (b.x1+margin)*250, z1: (b.z1+margin)*250 };
    for (let i = 0; i < t.parts.length; i += 7) {
      const a = t.parts;
      if (a[i+1] < mm.x1 && a[i+4] > mm.x0 && a[i+3] < mm.z1 && a[i+6] > mm.z0) return false;
    }
    for (const prism of t.prisms || []) {
      const x = prism.pts.map(p => p[0]*250), z = prism.pts.map(p => p[1]*250);
      if (Math.min(...x) < mm.x1 && Math.max(...x) > mm.x0 && Math.min(...z) < mm.z1 && Math.max(...z) > mm.z0) return false;
    }
    return true;
  }
  // Flood the *post-edit* span graph, eroded by the player's 30 cm radius.
  // The whole accessible collar around the changed cells must remain in
  // one component. Then every path that used the patch has a local detour.
  function connected(t, r, c) {
    if (c.kind === 'dark') return true; // identical walk graph
    const b = bounds(c, 48), ring = bounds(c, 3), w = b.x1-b.x0;
    const cells = new Uint8Array(w*(b.z1-b.z0)), targets = [];
    const k = column(t, c.x0 - (c.x1-c.x0 === 2 ? 2 : 0), c.z0 - (c.z1-c.z0 === 2 ? 2 : 0));
    if (!flat(t,k)) return false;
    const i = first(t,k), f = t.floor[i];
    for (let z = Math.max(t.z0,b.z0); z < Math.min(t.z1,b.z1); z++) {
      for (let x = Math.max(t.x0,b.x0); x < Math.min(t.x1,b.x1); x++) {
        const stack = column(t,x,z);
        if (stack !== k && (!flat(t,stack) || t.floor[first(t,stack)] !== f)) continue;
        if (Regions.districtAt(r,x,z) !== c.district) continue;
        cells[(z-b.z0)*w+x-b.x0] = 1;
      }
    }
    // Fittings and non-square prisms are obstacles, never proof of a bypass.
    function block(x0,z0,x1,z1) {
      const lo = Math.max(0,Math.floor(x0)-b.x0), hi = Math.min(w,Math.ceil(x1)-b.x0);
      if (hi <= lo) return;
      for (let z = Math.max(b.z0,Math.floor(z0)); z < Math.min(b.z1,z1); z++) {
        cells.fill(0,(z-b.z0)*w+lo,(z-b.z0)*w+hi);
      }
    }
    const a = t.parts;
    for (let j=0;j<a.length;j+=7) block(a[j+1]/250,a[j+3]/250,a[j+4]/250,a[j+6]/250);
    for (const {pts} of t.prisms || []) {
      const x=pts.map(p=>p[0]), z=pts.map(p=>p[1]);
      block(Math.min(...x),Math.min(...z),Math.max(...x),Math.max(...z));
    }
    const edges = [-w,-1,1,w], around = [-w-1,-w,-w+1,-1,0,1,w-1,w,w+1];
    for (let z=b.z0+1;z<b.z1-1;z++) for (let x=b.x0+1;x<b.x1-1;x++) {
      const j=(z-b.z0)*w+x-b.x0;
      if (!cells[j] || !around.every(d => cells[j+d])) continue;
      cells[j]=2;
      if (x>=ring.x0 && x<ring.x1 && z>=ring.z0 && z<ring.z1) targets.push(j);
    }
    if (!targets.length) return false;
    const queue = [targets[0]];
    cells[queue[0]]=3;
    for (let j=0;j<queue.length;j++) for (const d of edges) {
      const n=queue[j]+d;
      if (cells[n] === 2) { cells[n]=3; queue.push(n); }
    }
    return targets.every(j => cells[j] === 3);
  }

  function geometry(world, r, d, t, c, lamps) {
    const wall = c.kind === 'wall', alongX = c.z1-c.z0 === 2, b = bounds(c,4);
    if (b.x0 < t.x0 || b.z0 < t.z0 || b.x1 > t.x1 || b.z1 > t.z1 || !clear(t,bounds(c),2)) return false;
    const k = column(t,c.x0 - (alongX ? 0 : 1),c.z0 - (alongX ? 1 : 0));
    if (!flat(t,k)) return false;
    c.room = room(t,first(t,k));
    for (let z=b.z0;z<b.z1;z++) for (let x=b.x0;x<b.x1;x++) {
      if (Regions.districtAt(r,x,z) !== d) return false;
      const inX = x>=c.x0 && x<c.x1, inZ = z>=c.z0 && z<c.z1;
      const a = column(t,x,z);
      if (wall) {
        if (a !== (inX && inZ ? 0 : k)) return false;
      } else if (alongX ? inX : inZ) {
        // The two jambs can be thick cores, not only thin partitions.
        // Both landings must be open across the entire walkable width.
        if (a !== k && (!flat(t,a) || t.floor[first(t,a)] !== t.floor[first(t,k)] ||
            t.ceiling[first(t,a)] !== t.ceiling[first(t,k)])) return false;
      } else if ((alongX ? inZ : inX) && a) return false;
    }
    const box = { x0:c.x0+c.dx, x1:c.x1+c.dx, z0:c.z0+c.dz, z1:c.z1+c.dz };
    if (lamps.some(l => (l.x-l.w/2)/250 < box.x1 && (l.x+l.w/2)/250 > box.x0 &&
      (l.z-l.h/2)/250 < box.z1 && (l.z+l.h/2)/250 > box.z0)) return false;
    const next = { ...t, columns: t.columns.slice() };
    apply(next,c);
    if (!connected(next,r,c)) return false;
    // Opening the old footprint must not create a socket or re-route a relay.
    if (wall && Lights.district({ ...world, district: () => next },r,d,0).length !== lamps.length) return false;
    return true;
  }

  function* strips(t, kind, x, z, draw) {
    const wall = kind === 'wall';
    for (const flip of [false,true]) {
      const stride = t.x1 - t.x0, u = flip ? stride : 1, v = flip ? 1 : stride;
      for (let j=Math.max(t.z0+4,z-64); j<Math.min(t.z1-4,z+64); j++) {
        for (let i=Math.max(t.x0+4,x-64); i<Math.min(t.x1-4,x+64); i++) {
          const a = t.columns, p = offset(t,i,j);
          if (!!a[p] === wall || !!a[p-u] !== wall || !!a[p+v] === wall || !a[p-v] || !a[p+2*v] || !!a[p-u+v] !== wall) continue;
          let n=1;
          while (n<=64 && (flip ? j+n<t.z1 : i+n<t.x1) && !!a[p+n*u] !== wall && !!a[p+n*u+v] !== wall) n++;
          if (n < (wall ? 5 : 4) || n > (wall ? 64 : 16) || !!a[p+n*u] !== wall || !!a[p+n*u+v] !== wall) continue;
          const step = draw(4,8)*(draw(0,1) ? 1 : -1);
          for (const shift of wall ? [step,-step] : [0]) {
            const rect = { kind,x0:i,z0:j,x1:i+(flip ? 2 : n),z1:j+(flip ? n : 2) };
            yield { ...rect,dx:flip ? shift : 0,dz:flip ? 0 : shift };
            if (wall) yield { ...rect,dx:flip ? 0 : shift,dz:flip ? shift : 0 };
          }
        }
      }
    }
  }

  function darkness(t, lamps, x, z, feet) {
    const k = column(t,x,z);
    let id;
    for (let i=first(t,k);i<t.offsets[k+1];i++) {
      const y = S.floor(t,i,x/4,z/4);
      if (Math.abs(y-feet)<.25 && y>=-.5 && y<5 && S.ceiling(t,i,x/4,z/4)<=6) id = room(t,i);
    }
    if (!id) return;
    if (id <= 1) return; // never black out the district's common floor
    const ids = [];
    let x0=x, z0=z, x1=x+1, z1=z+1;
    for (const l of lamps.concat(Lights.wall(t))) {
      const i = Math.floor(l.x/250), j = Math.floor(l.z/250), s = column(t,i,j);
      for (let q=first(t,s); q<t.offsets[s+1]; q++) {
        if (room(t,q) !== id || l.y <= S.floor(t,q,l.x/1000,l.z/1000)*1000 || l.y > S.ceiling(t,q,l.x/1000,l.z/1000)*1000) continue;
        if (l.kind === 'wallLamp' || l.y < 1000 || l.y > 6000) return;
        if (l.intensity) ids.push(l.id);
        x0=Math.min(x0,i); z0=Math.min(z0,j); x1=Math.max(x1,i+1); z1=Math.max(z1,j+1);
      }
    }
    if (ids.length && x1-x0<=128 && z1-z0<=128) return { kind:'dark',room:id,x0,z0,x1,z1,dx:0,dz:0,ids };
  }

  const rejected = new WeakMap();
  function propose(world, samples, kind, camera) {
    for (const p of samples) {
      const x = B.column(p.x), z = B.column(p.z), rx = Regions.regionIndex(x), rz = Regions.regionIndex(z);
      const r = world.region(rx,rz), d = Regions.districtAt(r,x,z), t = world.district(r,d,0);
      const draw = B.rng(world.seed,'change.wall',x,z);
      const lamps = Lights.district(world,r,d,0);
      if (!rejected.has(t)) rejected.set(t,new Set());
      const failed = rejected.get(t);
      for (const c of kind === 'dark' ? [darkness(t,lamps,x,z,p.feet)] : strips(t,kind,x,z,draw)) {
        if (!c) continue;
        const key = `${kind},${c.x0},${c.z0},${c.x1},${c.z1},${c.dx},${c.dz}`;
        if (failed.has(key)) continue;
        if (camera && !unseen(c,camera) || r.home && intersects(bounds(c,8),r.home.bounds)) continue;
        Object.assign(c,{rx,rz,district:d});
        if (world.overrides.some(o => intersects(bounds(o,12),bounds(c)) || c.ids?.some(id => o.ids?.includes(id)))) continue;
        if (kind === 'dark' || geometry(world,r,d,t,c,lamps)) return c;
        failed.add(key);
      }
    }
  }

  function schedule(seed, count = 0) {
    const history = [];
    let elapsed = 0, next = 0, attempt = 0;
    function reset() {
      elapsed = attempt = 0;
      next = B.rng(seed,'change.delay',count++,0)(242,295);
    }
    reset();
    return { reset, walk(dt, p, camera) {
      elapsed += dt;
      const last = history.at(-1);
      if (!last || Math.hypot(last.x-p.x,last.z-p.z) >= 1.5) {
        history.push({ x:p.x,z:p.z,feet:p.feet ?? p.ey-p.eyeH });
        if (history.length>300) history.shift();
      }
      if (elapsed < next) return;
      next=elapsed+2;
      const samples = history.filter(s => unseen({x0:s.x*4,z0:s.z*4,x1:s.x*4+1,z1:s.z*4+1,dx:0,dz:0},camera)).reverse();
      if (!samples.length) return;
      const kind = kinds[(B.hash(seed,'change.kind',count,0) + attempt++) % kinds.length];
      return { samples: samples.filter((_,i) => kind === 'dark' || i%8 === 0).slice(0,kind === 'dark' ? 124 : 23),kind,camera };
    } };
  }

  // Keep a plan revision and a checksum alongside the compact edits. Never
  // accept arbitrary stack indices or unbounded rectangles from storage.
  const revision = `${B.VERSION}:1`;
  function encode(seed, pose, overrides) {
    const value = {format:2,revision,seed,pose,overrides};
    return JSON.stringify({...value, check:B.hash(seed,JSON.stringify(value),0,0)});
  }
  function decode(text) {
    const {format,revision:v,seed,pose:p,overrides,check} = JSON.parse(text);
    if (format !== 2 || v !== revision || seed !== (seed>>>0) || ![p.x,p.z,p.y,p.yaw,p.pitch,p.storey].every(Number.isFinite) ||
        Math.abs(p.pitch)>60 || Math.abs(p.x)>1e6 || Math.abs(p.z)>1e6 || Math.abs(p.y)>1e5 ||
        !Array.isArray(overrides) || check !== B.hash(seed,JSON.stringify({format,revision,seed,pose:p,overrides}),0,0)) throw Error('Invalid checkpoint');
    for (const c of overrides) {
      if (!kinds.includes(c.kind) || ![c.rx,c.rz,c.district,c.room,c.x0,c.z0,c.x1,c.z1,c.dx,c.dz].every(Number.isSafeInteger) ||
          c.x1<=c.x0 || c.z1<=c.z0 || c.x1-c.x0>128 || c.z1-c.z0>128 || Math.abs(c.x0)>4e6 || Math.abs(c.z0)>4e6 ||
          c.rx!==Regions.regionIndex(c.x0) || c.rz!==Regions.regionIndex(c.z0) ||
          (c.kind==='dark' ? !Array.isArray(c.ids) || !c.ids.length || !c.ids.every(id=>/^-?\d+,\d+,-?\d+$/.test(id)) :
            c.x1-c.x0!==2 && c.z1-c.z0!==2) ||
          (c.kind==='wall' ? c.dx*c.dz!==0 || Math.abs(c.dx+c.dz)<4 || Math.abs(c.dx+c.dz)>8 : c.dx!==0 || c.dz!==0)) throw Error('Invalid room change');
    }
    return {seed,pose:p,overrides};
  }
  return { kinds, bounds, affected, unseen, apply, connected, propose, schedule, encode, decode };
});
