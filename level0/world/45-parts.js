/* Layer 8. Use the final, uncut district (including all the upper work).
   Plan anchors are q; the thickness of a fitting and its elevation are mm.
   The only data the tile cutter, body and worker need are the existing seven
   numbers per box. Keep join provenance on the district for inspection. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./01-base.js') : root.WorldBase,
    node ? require('./02-regions.js') : root.WorldRegions,
    node ? require('./03-spans.js') : root.WorldSpans);
  root.WorldFittings = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Base, Regions, S) {
  const KIND = Object.freeze({ ...S.Part, FRAME: 5, VENT: 6, OUTLET: 7, EXIT: 8, WALLLAMP: 9, HANDRAIL: 10 });
  const names = ['', 'door', 'glass', 'rail', 'ladder', 'frame', 'vent', 'outlet', 'exit', 'wallLamp', 'handrail'];
  const fitted = new WeakMap();
  function list(t) {
    if (fitted.has(t)) return fitted.get(t);
    const a = t.parts, boxes = [];
    for (let i = 0; i < a.length; i += 7) {
      boxes.push({ kind: names[a[i]], x0: a[i+1], y0: a[i+2], z0: a[i+3],
        x1: a[i+4], y1: a[i+5], z1: a[i+6], join: null });
    }
    return boxes;
  }
  const overlaps = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0 && a.y0 < b.y1 && a.y1 > b.y0;
  const across = axis => axis === 'x' ? 'z' : 'x';
  // u runs along the wall, v across it. Fold rotated plans back to X,Z once.
  function box(kind, axis, u0, u1, v0, v1, y0, y1, join, normal) {
    return axis === 'x'
      ? { kind, x0: v0, y0, z0: u0, x1: v1, y1, z1: u1, join, normal }
      : { kind, x0: u0, y0, z0: v0, x1: u1, y1, z1: v1, join, normal };
  }

  function fit(seed, region, info, t) {
    const boxes = list(t), original = boxes.length, stride = t.x1 - t.x0;
    // Keep the exact silhouettes on the uncut volume. Do not mount fittings
    // on the quarter-metre approximation used for collision and lighting.
    t.prisms = info.prisms;
    const keepClear = (info.prisms || []).map(({ pts, y0, y1 }) => {
      const x = pts.map(p => p[0]*250), z = pts.map(p => p[1]*250);
      return { x0: Math.min(...x)-1, x1: Math.max(...x)+1, z0: Math.min(...z)-1, z1: Math.max(...z)+1, y0, y1 };
    });
    const owns = (x,z) => x >= t.x0 && z >= t.z0 && x < t.x1 && z < t.z1 && Regions.districtAt(region,x,z) === info.index;
    const column = (x,z) => t.columns[(z-t.z0)*stride+x-t.x0];
    // A district can have hundreds of posts. Index only accepted boxes,
    // including the original shafts, and keep the exact 3D overlap test.
    const bins = [], width = Math.ceil(stride / 16);
    let indexed = 0;
    function visit(b, insert) {
      const left = Math.floor((b.x0 - t.x0 * 250) / 4000), top = Math.floor((b.z0 - t.z0 * 250) / 4000);
      const right = (b.x1 - t.x0 * 250) / 4000, bottom = (b.z1 - t.z0 * 250) / 4000;
      for (let z = top; z < bottom; z++) for (let x = left; x < right; x++) {
        const k = z * width + x;
        if (insert) (bins[k] ??= []).push(b);
        else if (bins[k]) for (const a of bins[k]) if (overlaps(a,b)) return true;
      }
      return false;
    }
    function conflicts(b) {
      while (indexed < boxes.length) visit(boxes[indexed++], true);
      return visit(b, false);
    }
    // Do not let later cuts, changes of plane or district masks leave part
    // of a fitting buried, unsupported or cropped at the ownership boundary.
    function fits(b, contact = '') {
      if (b.x0 >= b.x1 || b.z0 >= b.z1 || b.y0 >= b.y1 || conflicts(b)) return false;
      if (keepClear.some(r => overlaps(r,b))) return false;
      for (let z = Math.floor(b.z0/250); z*250 < b.z1; z++) for (let x = Math.floor(b.x0/250); x*250 < b.x1; x++) {
        if (!owns(x,z)) return false;
        const k = column(x,z);
        let i = t.offsets[k];
        for (; i < t.offsets[k+1]; i++) {
          const f = 6*t.floor[i], c = 6*t.ceiling[i], p = t.planes;
          if (p[f+3] || p[f+4] || p[c+3] || p[c+4]) {
            if (contact !== 'slope') continue;
            // Test the extreme corners of both planes across this column.
            const u = (x + (p[f+3] > 0)) / 4, v = (z + (p[f+4] > 0)) / 4;
            const a = (x + (p[c+3] < 0)) / 4, h = (z + (p[c+4] < 0)) / 4;
            if (S.floor(t,i,u,v)*1000 > b.y0 || S.ceiling(t,i,a,h)*1000 < b.y1) continue;
          } else if (p[f+2] > b.y0 || p[c+2] < b.y1) continue;
          if (contact.includes('f') && p[f+2] !== b.y0 || contact.includes('c') && p[c+2] !== b.y1) continue;
          break;
        }
        if (i === t.offsets[k+1]) return false;
      }
      return true;
    }
    function opening(j) {
      const { rect:r, axis:v, y, height:h } = j, u = across(v);
      const left = r[u+'0']*250, right = r[u+'1']*250, a = r[v+'0']*250, b = r[v+'1']*250;
      const mid = (a+b)/2, centre = (left+right)/2;
      const draw = Base.rng(seed, 'parts.opening', j.x, j.z, j.id);
      const put = (kind, x, end, z, back, lo=y, hi=y+h) => box(kind,v,x,end,z,back,lo,hi,j);
      if (j.rail) {
        // Posts support the rail rather than an invisible solid fence. The
        // upper bar alone is already too low to duck under, even crouched.
        // The exposed galleries carry long, continuous runs of rail.
        // Span a full bay between supports instead of a half bay there.
        const bay = info.structures.some(s => s.kind === 'chasm' && r.x0 >= s.rect.x0 &&
          r.x1 <= s.rect.x1 && r.z0 >= s.rect.z0 && r.z1 <= s.rect.z1) ? 3600 : 1800;
        const n = Math.ceil((right-left)/bay), top = y+h-54;
        const bars = [put('rail',left,right,mid-28,mid+28,top,y+h)];
        for (let i=0; i<=n; i++) {
          const x = left + Math.round((right-left-42)*i/n);
          bars.push(put('rail',x,x+42,mid-28,mid+28,y,top));
        }
        if (bars.every((q,i) => fits(q,i ? 'f' : ''))) boxes.push(...bars);
        return;
      }
      if (j.glass) {
        const pane = put('glass',left,right,mid-6,mid+6);
        if (fits(pane,'fc')) boxes.push(pane);
        return;
      }
      if (j.door) {
        // No lintel. Swing through 90 degrees against the reveal, or
        // through 180 against the room wall if the jamb is too shallow.
        const frames = [put('frame',left,left+42,a,b), put('frame',right-42,right,a,b)];
        if (!frames.every(q => fits(q,'fc'))) return;
        const length = Math.floor((right-left-84)/j.door), leaves = [];
        const first = draw(0,1);
        for (let i=0; i<2 && leaves.length<j.door; i++) {
          const end = (first+i)%2, x = end ? right-42 : left+42;
          const wall = end ? right : left;
          const choices = [put('door',end ? x-44 : x,end ? x : x+44,a,a+length),
            put('door',end ? wall-42 : x-length,end ? x+length : wall+42,a-44,a),
            put('door',end ? wall-42 : x-length,end ? x+length : wall+42,b,b+44)];
          const leaf = choices.find((q,k) => {
            if (!fits(q,'fc')) return false;
            if (!k) return a+length <= b;
            // The wide face must actually rest against solid wall, not
            // swing into a second opening or across a corner.
            const z = k === 1 ? a : b-250;
            for (let d=0; d<length-42; d+=250) {
              const p = end ? wall+d : wall-d-250;
              if (v === 'x' ? column(z/250,p/250) : column(p/250,z/250)) return false;
            }
            return true;
          });
          if (leaf) leaves.push(leaf);
        }
        if (leaves.length === j.door) boxes.push(...frames,...leaves);
      }
      if (h >= 2300 && !j.sill && (j.door || j.kind === 'broad') && !draw(0,j.door ? 2 : 8)) {
        const sign = put('exit',centre-260,centre+260,mid-38,mid+38,y+h-210,y+h);
        if (fits(sign,'c')) boxes.push(sign);
      }
    }
    function flight(j, right) {
      const { rect:r, axis, low, high, going } = j.treads, u = axis.at(-1), v = across(u);
      const count = (r[u+'1']-r[u+'0'])/going;
      if (count < 2 || r[v+'1']-r[v+'0'] < 5) return;
      const edge = right ? r[v+'1']*250-96 : r[v+'0']*250+96, run = 250*going;
      // Stepped handrail follows the going; a newel at every joint reaches
      // down to the actual tread. No collision wedges across a riser.
      const bars = [];
      for (let i=0; i<count; i+=2) {
        const end = Math.min(i+2,count), length = (end-i)*run;
        const x = axis[0] === '-' ? r[u+'1']*250-end*run : r[u+'0']*250+i*run;
        const floor = low+Math.round((high-low)*(i+1)/count), cap = low+Math.round((high-low)*end/count)+820;
        const post = axis[0] === '-' ? x+length-42 : x;
        bars.push(box('handrail',v,x,x+length,edge-25,edge+25,cap,cap+48,j),
          box('handrail',v,post,post+42,edge-25,edge+25,floor,cap,j));
      }
      if (bars.every((q,i) => fits(q,i%2 ? 'f' : ''))) boxes.push(...bars);
    }
    for (const j of info.openings || []) {
      if (j.treads) {
        flight(j, false);
        if (j.treads.both) flight(j, true);
      }
      if (j.door || j.rail || j.glass || j.kind === 'broad') opening(j);
    }

    // Intercept walls on a sparse comb of survey lines. This reads final
    // solids, never guessed rectangles, and never walks every span in a
    // large district. Keep the collar and the interiors of blackouts dark.
    const draw = Base.rng(seed,'parts.walls',t.x0,t.z0,info.index);
    const blackouts = info.lighting.wings.filter(w => w.kind === 'blackout').map(w => w.rect);
    // Split banks rely on a dead lane beside a live one. A continuous
    // run of independent sconces would bypass that circuit.
    const split = info.lighting.wings.filter(w => w.kind === 'split').map(w => w.rect);
    const composed = blackouts.slice();
    if (info.lesser?.kind === 'blackoutHall') composed.push(info.lesser.rect);
    for (const s of info.structures) {
      if (['enclosures','court','chasm','mainChamber'].includes(s.kind)) composed.push(s.rect);
    }
    // A sloping ceiling has no level cells for troffers. Carry the light
    // down the two solid side walls, following the falling clear height.
    if (info.lesser?.kind === 'squeezeHall') {
      const { rect: r, ports: [entry], baseY, params } = info.lesser;
      const u = entry.side[1], v = across(u), length = r[u+'1'] - r[u+'0'];
      const sign = entry.side[0] === '-' ? 1 : -1;
      for (let n = 1; n <= 3; n++) {
        const along = entry[u] + sign * Math.round(n * length / 5);
        const side = n % 2 ? 1 : -1, wall = side > 0 ? r[v+'0'] + 2 : r[v+'1'] - 2;
        const cell = wall - (side < 0);
        const x = u === 'x' ? along : cell, z = u === 'z' ? along : cell;
        if (composed.some(r => x >= r.x0 && x < r.x1 && z >= r.z0 && z < r.z1)) continue;
        const k = column(x,z);
        for (let i=t.offsets[k]; i<t.offsets[k+1]; i++) {
          const floor = S.floor(t,i,x/4,z/4)*1000, roof = S.ceiling(t,i,x/4,z/4)*1000;
          if (floor > baseY + params.lift || roof < baseY + 1200) continue;
          const hi = Math.floor(Math.min(floor + 2050, roof - 160));
          const q = box('wallLamp',v,along*250-155,along*250+155,
            wall*250-(side<0?105:0),wall*250+(side>0?105:0),hi-240,hi,null,(side>0?'+':'-')+v);
          if (fits(q,'slope')) boxes.push(q);
          break;
        }
      }
    }
    // The stack may also contain shifted copies of another storey. Only
    // spans in the mounting range affect this wall, never the presence of
    // a remote basement in one of the two overlapping band builds.
    const face = new Uint32Array(t.offsets.length);
    for (let k=1; k+1<t.offsets.length; k++) {
      for (let i=t.offsets[k]; i<t.offsets[k+1]; i++) {
        const f = t.floor[i]*6, c = t.ceiling[i]*6;
        if (t.planes[f+2] <= 2500 && t.planes[c+2] >= 0) { face[k] = i+1; break; }
      }
    }
    const { columns } = t, open = k => face[columns[k]];
    const crossAisles = info.typology === 'comb' || info.typology === 'lanes';
    for (const v of ['x','z']) {
      const u = across(v), dv = v === 'x' ? 1 : stride, du = v === 'x' ? stride : 1;
      const start = t[v+'0'], end = t[v+'1'];
      // A call per line lets V8 keep the compiled loop for the next one.
      function survey(line) {
        // One side of a metre-wide run can take a sconce where an
        // uncut grid panel won't fit. Check every third bay (9 m).
        const wide = Math.floor(line / 12) % 3 === 0;
        const row = (line-t[u+'0'])*du;
        let before, here = open(row), after = open(row+dv);
        for (let b=start+1, cell=row+dv; b<end-1; b++, cell+=dv) {
          before = here; here = after; after = open(cell+dv);
          if (!here || before && after) continue;
          // Shaft bands expose different numbers of wall edges. Never
          // advance the district's stream in response to a band-local cut.
          const roll = Base.hash(seed, 'parts.fitting', v === 'x' ? b : line, v === 'x' ? line : b, dv) % 144;
          const junction = !wide && roll >= 9;
          if (junction && !crossAisles) continue;
          const side = before ? -1 : 1;
          let a = line, k = cell;
          // In combs and parallel lanes a low cross-aisle or a large
          // ceiling grid can lose every socket at a T. Use spare survey
          // lines to centre a sconce on the wall facing a 1–3 m mouth.
          if (junction) {
            const i = open(cell)-1, zone = t.zone[i]*13, floor = t.planes[t.floor[i]*6+2];
            if (Math.abs(floor-t.zones[zone]) > 250 || b+side*8 < start || b+side*8 >= end) continue;
            if (t.planes[t.ceiling[i]*6+2]-floor > 2250 && t.zones[zone+(v==='x'?1:2)] < 1500) continue;
            // Across a 1–1.5 m aisle, the jambs are solid at 1.5 m,
            // but both sides must still be open just short of 1 m.
            const opposite = cell+side*6*dv;
            if (!open(opposite)) continue;
            let lo = line, hi = line+1;
            while (lo > t[u+'0'] && hi-lo <= 12 && open(opposite+(lo-line-1)*du)) lo--;
            while (hi < t[u+'1'] && hi-lo <= 12 && open(opposite+(hi-line)*du)) hi++;
            if (lo === t[u+'0'] || hi === t[u+'1'] || hi-lo < 4 || hi-lo > 12) continue;
            const aisle = cell+side*3*dv;
            if (!open(aisle+(lo-line-1)*du) || !open(aisle+(hi-line)*du)) continue;
            a = Math.floor((lo+hi)/2);
            k += (a-line)*du;
            if (!open(k) || open(k-side*dv) || t.zone[open(k)-1] !== t.zone[i]) continue;
          }
          const x = v === 'x' ? b : a, z = v === 'x' ? a : b, back = k-side*dv;
          const inside = r => x >= r.x0 && x < r.x1 && z >= r.z0 && z < r.z1;
          if (junction && (!info.lighting.wings.some(w => w.kind === 'working' && inside(w.rect)) ||
              info.lighting.runs.some(w => inside(w.rect)) || info.structures.some(s => inside(s.rect)) ||
              info.lesser && inside(info.lesser.rect))) continue;
          const dark = wide && blackouts.find(inside);
          let width = 0;
          if (wide || junction) {
            while (width < 9 && b+side*width >= start && b+side*width < end && open(k+side*width*dv)) width++;
            if (junction && width < 9) continue;
          }
          // A separate emergency fitting grazes the open perimeter of
          // failed wings, never the interior or the dedicated dark hall.
          const edge = dark && width === 9 && Math.min(x-dark.x0,dark.x1-x,z-dark.z0,dark.z1-z) < 8 &&
            !info.structures.some(s => inside(s.rect)) && !(info.lesser && inside(info.lesser.rect));
          const i = open(k)-1, zone = t.zone[i]*13, y = t.zones[zone];
          const narrow = width === 4 && side > 0 && t.zones[zone+(v==='x'?1:2)] >= 1000 && !split.some(inside);
          const lamp = roll === 0 || edge || narrow || junction;
          if (!lamp && roll >= 9 || lamp && !edge && composed.some(inside)) continue;
          if (!owns(x,z) || t.zones[zone+5] < 0 || Math.abs(y) > 250) continue;
          // The backing cell matters too: a shaft entrance carved only at
          // ground level is not a wall for an outlet in a replayed band.
          if (info.structures.some(s => s.kind === 'shaft' && x >= s.rect.x0-1 && x <= s.rect.x1 &&
              z >= s.rect.z0-1 && z <= s.rect.z1)) continue;
          if (open(back-du) || open(back+du) || open(back-2*du)) continue;
          if (![k-du,k+du,k-2*du].every(p => open(p) && t.zone[open(p)-1] === t.zone[i])) continue;
          const behind = b-side;
          if (![a-2,a-1,a,a+1].every(q => v === 'x' ? owns(behind,q) : owns(q,behind))) continue;
          const [kind,half,depth,lo,hi] = lamp ? ['wallLamp',155,105,1810,2050] :
            roll >= 3 ? ['outlet',46,12,280,400] : ['vent',325,26,1950,2240];
          // Clearance is measured from the carpet, not the trim datum.
          // Include the approach on both sides of a step: the body can
          // still be on the higher tread when its shoulder meets the lamp.
          let mount = y;
          if (edge || narrow || junction) {
            for (let along = -2; along <= 1; along++) for (let inward = 0; inward <= 1; inward++) {
              const key = k + along*du + inward*side*dv, p = open(key);
              if (!p) continue;
              const floor = t.floor[p-1]*6;
              const xq = t.x0 + key%stride + (t.planes[floor+3] > 0);
              const zq = t.z0 + Math.floor(key/stride) + (t.planes[floor+4] > 0);
              mount = Math.max(mount, Math.ceil(S.floor(t,p-1,xq/4,zq/4)*1000));
            }
            // The backing survey covers only the ground-storey wall.
            // Never lift a fitting into an unsurveyed upper opening.
            if (mount+hi > 2500) continue;
          }
          const wall = (b+(side<0))*250;
          const q = box(kind,v,a*250-half,a*250+half,wall-(side<0?depth:0),wall+(side>0?depth:0),
            mount+lo,mount+hi,null,(side>0?'+':'-')+v);
          if (fits(q)) boxes.push(q);
        }
      }
      for (let line=t[u+'0']+draw(3,14); line<t[u+'1']-3; line+=12) survey(line);
    }
    const packed = new Float64Array(boxes.length*7);
    packed.set(t.parts);
    for (let i=original; i<boxes.length; i++) {
      const b = boxes[i];
      packed.set([KIND[b.kind.toUpperCase()],b.x0,b.y0,b.z0,b.x1,b.y1,b.z1],7*i);
    }
    t.parts = packed;
    fitted.set(t,boxes);
    return t;
  }
  return { KIND, fit, list };
});
