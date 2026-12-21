/* Mesh air, not solids. Rectangles of equal stacks own the floors and
   ceilings. Runs of unequal neighbours own only the difference of their air
   intervals. All calculations below are in metres relative to the tile. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./01-base.js') : root.WorldBase,
    node ? require('./02-regions.js') : root.WorldRegions,
    node ? require('./03-spans.js') : root.WorldSpans,
    node ? require('./05-kinds.js') : root.WorldKinds,
    node ? require('./17-lights.js') : root.WorldLights);
  root.WorldMesh = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function ({ TILE, SNAP, BAND }, Regions, S, { FLOOR, PART }, Lights) {
  const W = TILE * SNAP, H = BAND * SNAP, EPS = 1e-8;
  // Indexed by WorldFittings.KIND: leaf, pane, guard, wall ladder, jamb,
  // vent, outlet, exit, sconce, handrail. 21 felt, 22 exposed plenum.
  const fitting = [0, 12, 14, 20, 9, 13, 15, 16, 17, 18, 19];
  const flat = y => ({ y, dx: 0, dz: 0 });
  const height = (p, x, z) => p.y + x * p.dx + z * p.dz;
  const planeAt = (p, v) => height(p, v[0], v[2]);
  const ascending = (a, b) => a - b;
  // A direct plane sample and the same point obtained by clipping can
  // straddle a half unit by a few ulps. Break those ties the same way.
  const round = x => Math.round(x * 1e7 + .0001) / 1e7;
  const same = (a, b) => a.every((v, j) => Math.abs(v - b[j]) < EPS);

  // A halo supplies the opposite side of each seam, never an artificial
  // closing wall. A coarse boundary ramp also needs the next whole tread.
  function grid(world, tx, tz, band, rev, lod, origin) {
    // A post under a gallery rail can project its cuts to the edge of
    // the merge grid. Both neighbours must reserve the same maximum
    // footprint even when only one of them contains a tall stack.
    const [ox, oy, oz] = origin, pitch = lod ? 4 : 8;
    const margin = pitch / SNAP, stride = TILE + 2 * margin;
    const borders = [new Set(), new Set(), new Set(), new Set()];
    const table = world.tile(tx, tz, band, rev), layers = Lights.levels(table);
    const lamps = Lights.tile(world, table).map((l, i) => ({
      x0: (l.x - l.w / 2 - ox * 1000) / 1000, x1: (l.x + l.w / 2 - ox * 1000) / 1000,
      z0: (l.z - l.h / 2 - oz * 1000) / 1000, z1: (l.z + l.h / 2 - oz * 1000) / 1000,
      y: (l.y - oy * 1000) / 1000, id: i + 1, lens: l.state ? 10 : 11
    }));
    // Splitting a ceiling around a lamp may project the housing's x edges
    // all the way to a z seam. Reserve those cuts on both sides, even if
    // the other tile has no fragment of the lens itself.
    const marks = [], marked = new Set(), projections = [[[], []], [[], []]], prisms = [];
    const boxes = [], through = [], contacts = [[], []];
    // A greedy deck cut around a post can reach the next wall. The wall
    // across the height seam needs the same projected cut if the post
    // stops at the deck and isn't present in that band's tile.
    function project(rows, lo, hi, u) {
      if (u % SNAP === 0 || u <= 0 || u >= W) return;
      for (let i = Math.max(0, Math.floor(lo / pitch)); i * pitch < Math.min(W, hi); i++) {
        (rows[i] ??= new Set()).add(u);
      }
    }
    // A small fitting can split a wall that continues across the height
    // cut (e.g. an outlet above a sunken floor). Mark its footprint for
    // both bands, even where the box itself was omitted by the cutter.
    function markParts(a) {
      for (let k=0; k<a.length; k+=7) {
        if (lod && ![12,13,14,17,18].includes(fitting[a[k]])) continue;
        const xa = (a[k+1]-ox*1000)/1000, xb = (a[k+4]-ox*1000)/1000;
        const za = (a[k+3]-oz*1000)/1000, zb = (a[k+6]-oz*1000)/1000;
        if (xb <= -pitch || xa >= W+pitch || zb <= -pitch || za >= W+pitch) continue;
        boxes.push({ xa, xb, za, zb });
        for (const y of [0,H]) {
          if (a[k+2] < (oy+y)*1000 && a[k+5] > (oy+y)*1000) through.push({ xa, xb, za, zb, y });
          if (a[k+2] === (oy+y)*1000 || a[k+5] === (oy+y)*1000) {
            if ((y ? a[k+2] : a[k+5]) === (oy+y)*1000) contacts[y/H].push({ xa, xb, za, zb });
            const [xs, zs] = projections[y/H];
            project(xs, za, zb, xa); project(xs, za, zb, xb);
            project(zs, xa, xb, za); project(zs, xa, xb, zb);
          }
          // A change of row splits *all* wall levels, including risers
          // under the middle of a rail, not just the four box corners.
          for (const x of [xa,xb]) if (x >= 0 && x <= W) {
            for (const z of [za,zb]) if (z >= 0 && z <= W) marks.push([x,y,z]);
            for (let z = (Math.floor(za/SNAP)+1)*SNAP; z < zb; z += SNAP) {
              if (z > 0 && z < W) marks.push([x,y,z]);
            }
          }
          for (const z of [za,zb]) if (z >= 0 && z <= W) {
            for (let x = (Math.floor(xa/SNAP)+1)*SNAP; x < xb; x += SNAP) {
              if (x > 0 && x < W) marks.push([x,y,z]);
            }
          }
          // The seam lattice below projects any cut within a merge
          // pitch onto the border. A height seam here needs the same.
          for (const edge of [0,W]) {
            if (xa < edge+pitch && xb > edge-pitch) marks.push([edge,y,za], [edge,y,zb]);
            if (za < edge+pitch && zb > edge-pitch) marks.push([xa,y,edge], [xb,y,edge]);
          }
        }
      }
    }
    function reserve(r, d) {
      const volume = world.district(r,d,band);
      if (marked.has(volume)) return;
      marked.add(volume);
      markParts(volume.parts);
      for (const prism of volume.prisms || []) {
        if (prism.y0 >= (oy+H)*1000 || prism.y1 <= oy*1000) continue;
        if (prism.pts.every(([x]) => x < qx-1) || prism.pts.every(([x]) => x > qx+TILE+1) ||
            prism.pts.every(([,z]) => z < qz-1) || prism.pts.every(([,z]) => z > qz+TILE+1)) continue;
        prisms.push(prism);
      }
      if (!world.lighting) return;
      for (const l of Lights.district(world, r, d, band)) {
        const y = (l.y - oy * 1000) / 1000;
        if (y <= 0 || y > H) continue;
        const x0 = (l.x - l.w / 2 - ox * 1000) / 1000, x1 = (l.x + l.w / 2 - ox * 1000) / 1000;
        const z0 = (l.z - l.h / 2 - oz * 1000) / 1000, z1 = (l.z + l.h / 2 - oz * 1000) / 1000;
        for (const border of [0, W]) {
          if (z0 < border + pitch && z1 > border - pitch) for (const u of [x0, x1]) {
            if (u > 0 && u < W) marks.push([u, y, border]);
          }
          if (z0 === border || z1 === border) for (const u of [round(x0 + .05), round(x1 - .05)]) {
            if (u > 0 && u < W) marks.push([u, y, border]);
          }
          if (x0 === border || x1 === border) for (const u of [z0, z1]) {
            if (u > 0 && u < W) marks.push([border, y, u]);
          }
          // The outer 50 mm strip alone can land in the next tile.
          // Its straight side must include the two lens corners too.
          if (l.state && (round(x0 + .05) === border || round(x1 - .05) === border)) {
            for (const u of [round(z0 + .05), round(z1 - .05)]) if (u > 0 && u < W) marks.push([border, y, u]);
          }
        }
      }
    }
    const empty = [], cells = new Array(stride * stride).fill(empty), parts = [];
    const xs = new Set(), zs = new Set();
    let stairs = false;
    for (let q = -margin; q <= TILE + margin; q++) { xs.add(q * SNAP); zs.add(q * SNAP); }
    const qx = tx * TILE, qz = tz * TILE;
    function read(ax, az) {
      const x0 = ax < 0 ? -margin : ax * TILE, x1 = ax ? x0 + margin : TILE;
      const z0 = az < 0 ? -margin : az * TILE, z1 = az ? z0 + margin : TILE;
      // The halo needs only one merge pitch. Intersect it with the same
      // ownership runs as the cutter, including when a strip has several
      // owners. Cutting a whole neighbouring tile can need entirely
      // unrelated districts and evict volumes we're still reading.
      if ((ax || az) && world.region && world.district) {
        const r = world.region(Regions.regionIndex(qx + x0), Regions.regionIndex(qz + z0));
        if (r.edges) {
          for (const e of r.edges) {
            const l = Math.max(x0, e.x0 - qx), h = Math.min(x1, e.x1 - qx);
            const a = Math.max(z0, e.z0 - qz), b = Math.min(z1, e.z1 - qz);
            if (l >= h || a >= b) continue;
            if (!ax || !az) reserve(r, e.index);
            fill(world.district(r, e.index, band), l, a, h, b);
          }
          return;
        }
      }
      const t = world.tile(tx + ax, tz + az, band, rev);
      if (world.region && world.district && (!ax || !az) && t.zones.length) {
        const r = world.region(t.rx, t.rz);
        for (const d of t.districts) reserve(r, d);
      }
      fill(t, x0, z0, x1, z1);
    }
    function fill(t, x0, z0, x1, z1) {
      const stacks = [empty], planes = [];
      function plane(id) {
        if (planes[id]) return planes[id];
        const p = t.planes, i = id * 6, d = p[i + 5] * SNAP * 1000;
        return planes[id] = { y: S.height(t, id, ox, oz) - oy, dx: p[i + 3] / d, dz: p[i + 4] / d };
      }
      function stack(k) {
        if (stacks[k]) return stacks[k];
        const row = [];
        for (let i = t.offsets[k]; i < t.offsets[k + 1]; i++) {
          const f = plane(t.floor[i]), c = plane(t.ceiling[i]);
          if (!f.dx && !f.dz && f.y >= H || !c.dx && !c.dz && c.y <= 0) continue;
          const finish = S.finish(t, i), stair = finish.floor === FLOOR.STAIR;
          stairs ||= stair;
          const rise = f.y + oy - t.zones[t.zone[i] * 13] / 1000;
          // Jumpable screens and wall stubs are column solids, not fittings.
          const cap = !stair && !f.dx && !f.dz && rise > 0.35 && rise <= 0.6;
          const level = t === table ? layers.indexOf(Lights.level(t, i)) : 0;
          row.push({ f, c, zone: t.zone[i], fin: finish.wall, level, stair, cap, bottom: 0, top: 0,
            floorFace: {}, roofFace: {}, felt: finish.floor === FLOOR.FELT, plenum: finish.ceiling === 1 });
        }
        return stacks[k] = row;
      }
      for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) {
        if (qx + x >= t.x0 && qx + x < t.x1 && qz + z >= t.z0 && qz + z < t.z1) {
          const k = (qz + z - t.z0) * (t.x1 - t.x0) + qx + x - t.x0;
          cells[(z + margin) * stride + x + margin] = stack(t.columns[k]);
        }
      }
      for (let i = 0; i < t.parts.length / 7; i++) {
        const p = S.part(t, i);
        if (lod && ![12, 13, 14, 17, 18].includes(fitting[p.kind])) continue;
        if (p.y1 <= oy || p.y0 >= oy + H) continue;
        const xa = Math.max(x0 * SNAP, round(p.x0 - ox)), xb = Math.min(x1 * SNAP, round(p.x1 - ox));
        const za = Math.max(z0 * SNAP, round(p.z0 - oz)), zb = Math.min(z1 * SNAP, round(p.z1 - oz));
        if (xa >= xb || za >= zb) continue;
        xs.add(xa); xs.add(xb); zs.add(za); zs.add(zb);
        // A part can split a merged deck all the way to a seam without
        // touching it. Both sides see every box within one merge pitch.
        if (za < pitch) borders[0].add(xa).add(xb);
        if (zb > W - pitch) borders[1].add(xa).add(xb);
        if (xa < pitch) borders[2].add(za).add(zb);
        if (xb > W - pitch) borders[3].add(za).add(zb);
        parts.push({ x0: xa, x1: xb, z0: za, z1: zb, y0: p.y0 - oy, y1: p.y1 - oy, kind: p.kind });
      }
    }
    read(0, 0);
    for (const d of [-1, 1]) {
      const edge = margin + (d > 0 ? TILE - 1 : 0);
      for (let q = margin; q < TILE + margin; q++) {
        if (cells[q * stride + edge].length) { read(d, 0); break; }
      }
      for (let q = margin; q < TILE + margin; q++) {
        if (cells[edge * stride + q].length) { read(0, d); break; }
      }
    }
    // A diagonal column can only add vertices if this tile owns a corner
    // wall, or a ramp/part changes the height of the air at that corner.
    for (const dz of [-1, 1]) for (const dx of [-1, 1]) {
      const i = (margin + (dz > 0 ? TILE - 1 : 0)) * stride + margin + (dx > 0 ? TILE - 1 : 0);
      const row = cells[i];
      const matches = b => b.length === row.length && row.every((s, k) =>
        !s.stair && !s.f.dx && !s.f.dz && !s.c.dx && !s.c.dz &&
        s.f.y === b[k].f.y && s.c.y === b[k].c.y);
      if (row.length && (parts.length || !matches(cells[i + dx]) || !matches(cells[i + dz * stride]))) read(dx, dz);
    }
    // A sconce above a rail post can split its side where neither
    // coordinate is on the lattice. Reserve that crossing on *both*
    // sides of the band seam, even in the band without the sconce.
    for (const a of through) for (const b of boxes) {
      if (b.xb < a.xa || b.xa > a.xb || b.zb < a.za || b.za > a.zb) continue;
      for (const x of [a.xa,a.xb]) if (x >= b.xa && x <= b.xb) {
        for (const z of [b.za,b.zb]) if (z > a.za && z < a.zb) marks.push([x,a.y,z]);
      }
      for (const z of [a.za,a.zb]) if (z >= b.za && z <= b.zb) {
        for (const x of [b.xa,b.xb]) if (x > a.xa && x < a.xb) marks.push([x,a.y,z]);
      }
    }
    if (lod && stairs) ramps(cells, stride, margin);
    const sides = [];
    for (const prism of prisms) cutPrism(prism, origin, cells, stride, margin, sides);
    const x = [...xs].sort(ascending), z = [...zs].sort(ascending);
    // Repeating the 2 m subdivision on every storey splits every lamp,
    // balustrade and slab edge again. Merge larger coplanar runs there;
    // keep the short near-plane primitives in ordinary rooms.
    const stacked = table.offsets.some((end, i, a) => i && end - a[i-1] >= 4);
    // Solid shaft guards have a long exposed top edge that needs the
    // short pitch at grazing angles. A gallery has bars on posts instead.
    const bars = stacked && table.parts.some((kind, i, a) =>
      i % 7 === 0 && kind === PART.RAIL && a[i+5] - a[i+2] < SNAP * 1000);
    const merge = lod || bars ? pitch : 2;
    const grid = { x, z, cells, stride, pitch, merge, borders, lamps, marks, projections, sides, contacts };
    if (!parts.length) return grid;

    // Insert exact box edges locally in the column grid. Subtracting a part
    // from air (rather than adding six quads) also cuts its footprint out of
    // the floor and suppresses hidden backs against walls and adjacent boxes.
    const width = x.length - 1, data = new Array(width * (z.length - 1));
    for (let j = 0; j < z.length - 1; j++) for (let i = 0; i < width; i++) {
      data[j * width + i] = cells[(margin + Math.floor(z[j] / SNAP)) * stride + margin + Math.floor(x[i] / SNAP)];
    }
    for (const p of parts) {
      const memo = new Map(), lo = flat(p.y0), hi = flat(p.y1);
      const i0 = x.indexOf(p.x0), j0 = z.indexOf(p.z0);
      for (let j = j0; j < z.length - 1 && z[j] < p.z1; j++) for (let i = i0; i < width && x[i] < p.x1; i++) {
        const k = j * width + i, row = data[k];
        if (!memo.has(row)) {
          const cut = [];
          for (const s of row) {
            const f = height(s.f, x[i], z[j]), c = height(s.c, x[i], z[j]);
            if (c <= p.y0 + EPS || f >= p.y1 - EPS) cut.push(s);
            else {
              if (f < p.y0 - EPS) cut.push({ ...s, c: lo, top: p.kind, roofFace: {} });
              if (c > p.y1 + EPS) cut.push({ ...s, f: hi, bottom: p.kind, stair: false, floorFace: {} });
            }
          }
          // Full-height leaves and jambs leave no air interval to carry
          // a material. Keep their cut intervals on the row itself.
          cut.boxes = row.boxes ? row.boxes.concat(p) : [p];
          if (row.cut) {
            // A fitting on a different storey still splits this column.
            const solid = cut.filter(s => !s.edges);
            solid.boxes = cut.boxes;
            cut.cut = { edges: row.cut.edges, solid };
          }
          memo.set(row, cut);
        }
        data[k] = memo.get(row);
      }
    }
    return { ...grid, cells: data, stride: width };
  }

  // Only columns cut by an oblique edge differ from the span table. Trace
  // each such edge in q, splitting at grid crossings (including tile seams).
  // Restore the room interval even where the centre sample belongs to the
  // prism. Its other storeys, and every wholly solid column, stay unchanged.
  function cutPrism({ pts, y0, y1 }, [ox,oy,oz], cells, stride, margin, sides) {
    const low = y0/1000-oy, high = y1/1000-oy, cuts = new Map();
    function matching(row) {
      return row.find(s => !s.f.dx && !s.f.dz && !s.c.dx && !s.c.dz &&
        Math.abs(s.f.y-low) < EPS && Math.abs(s.c.y-high) < EPS);
    }
    for (let i=0; i<pts.length; i++) {
      const [ax,az] = pts[i], [bx,bz] = pts[(i+1)%pts.length];
      const dx = bx-ax, dz = bz-az;
      if (!dx || !dz) continue;
      const crosses = [0,1];
      for (const n of [Math.abs(dx),Math.abs(dz)]) for (let j=1; j<n; j++) crosses.push(j/n);
      crosses.sort(ascending);
      const x0 = ax*SNAP-ox, z0 = az*SNAP-oz;
      const edge = (x,z) => dx*(z-z0)-dz*(x-x0);
      const point = (t,y) => [x0+t*dx*SNAP,y,z0+t*dz*SNAP];
      for (let j=1; j<crosses.length; j++) {
        const a = crosses[j-1], b = crosses[j];
        if (a === b) continue;
        const [x,,z] = point((a+b)/2,0);
        const u = Math.floor(x/SNAP), v = Math.floor(z/SNAP);
        if (u < -1 || v < -1 || u > TILE || v > TILE) continue;
        const k = (v+margin)*stride+u+margin;
        let cut = cuts.get(k);
        if (!cut) cuts.set(k, cut = { edges: [], faces: [], u, v });
        cut.edges.push(edge);
        if (u < 0 || v < 0 || u >= TILE || v >= TILE) continue;
        const bottom = Math.max(0,low), top = Math.min(H,high);
        cut.faces.push({ poly: [point(a,bottom),point(a,top),point(b,top),point(b,bottom)], normal: [dz,0,-dx] });
      }
    }
    for (const [k,{edges,faces,u,v}] of cuts) {
      const row = cells[k], original = matching(row);
      // Choose a real adjacent span, not a synthetic zone. A restored
      // corner can touch open floor only on its diagonal.
      let source = original;
      for (let r=1; !source && r<=2; r++) {
        for (let j=v-r; j<=v+r && !source; j++) for (let i=u-r; i<=u+r && !source; i++) {
          if (faces.length && (i<0 || j<0 || i>=TILE || j>=TILE)) continue;
          source = matching(cells[(j+margin)*stride+i+margin]);
        }
      }
      if (!source) throw Error(`No flat room beside prism at ${ox+u*SNAP},${oz+v*SNAP}`);
      const s = { ...source, edges, floorFace: {}, roofFace: {} };
      const solid = row.filter(t => t !== original);
      const air = [...solid,s].sort((a,b) => a.f.y-b.f.y);
      air.cut = { edges, solid };
      cells[k] = air;
      for (const face of faces) sides.push({ ...face, s });
    }
  }

  // On a shared grid line backed entirely by prism, neither emit the stair
  // step nor hide the square end seen from outside. Partly covered sides
  // have a second cut cell opposite, with the same room interval.
  function touching(row,axis,coord,start,end) {
    const { edges, solid } = row.cut;
    const inside = u => edges.every(edge => (axis ? edge(u,coord) : edge(coord,u)) >= -EPS);
    return inside(start) && inside(end) ? solid : row;
  }

  // Replace a run of equal tread heights by the plane from the adjoining
  // lower tread to its uphill edge. Keep a lip exactly on a band cut there:
  // the other band may not contain the landing span at all.
  function ramps(cells, stride, margin) {
    const original = cells.slice(), variants = new Map();
    for (let i = 0; i < cells.length; i++) {
      const row = original[i], x = i % stride, z = Math.floor(i / stride);
      if (x < margin - 1 || z < margin - 1 || x > TILE + margin || z > TILE + margin) continue;
      for (let n = 0; n < row.length; n++) {
        const s = row[n];
        if (!s.stair || s.f.y <= EPS || s.f.y >= H - EPS) continue;
        let best = null;
        const level = k => original[k].some(t => t.stair && t.f.y === s.f.y);
        for (const d of [1, -1, stride, -stride]) {
          let down = 1, up = 0;
          while (down <= 4 && level(i - d * down)) down++;
          while (down + up <= 4 && level(i + d * (up + 1))) up++;
          const count = down + up;
          if (count > 4) continue;
          for (const prev of original[i - d * down]) {
            const rise = s.f.y - Math.max(0, prev.f.y);
            if (rise <= EPS || rise > 0.35 || prev.c.y <= s.f.y) continue;
            if (!best || (prev.stair && !best.stair)) best = { up, d, count, rise, stair: prev.stair };
          }
        }
        if (!best) continue;
        const { up, d, count, rise } = best;
        const slope = Math.sign(d) * rise / (count * SNAP), alongX = Math.abs(d) === 1;
        const end = (alongX ? x : z) - margin + Math.sign(d) * up + (d > 0);
        const f = { y: s.f.y - end * SNAP * slope, dx: alongX ? slope : 0, dz: alongX ? 0 : slope };
        const key = `${n},${round(f.y)},${f.dx},${f.dz}`;
        let byPlane = variants.get(cells[i]);
        if (!byPlane) variants.set(cells[i], byPlane = new Map());
        if (!byPlane.has(key)) {
          const next = cells[i].slice(); next[n] = { ...s, f, floorFace: {} };
          byPlane.set(key, next);
        }
        cells[i] = byPlane.get(key);
      }
    }
  }

  // Half-space clipping also handles a sloped plane crossing another plane
  // along a shared edge, or entering/leaving this band inside a rectangle.
  function clip(poly, p, sign, edge) {
    const out = [];
    let a = poly.at(-1);
    if (!a) return out;
    let u = (edge ? edge(a[0], a[2]) : a[1] - planeAt(p, a)) * sign;
    for (const b of poly) {
      const v = (edge ? edge(b[0], b[2]) : b[1] - planeAt(p, b)) * sign;
      if ((u < -EPS && v > EPS) || (v < -EPS && u > EPS)) {
        const t = u / (u - v);
        out.push(a.map((k, j) => k + (b[j] - k) * t));
      }
      if (v >= -EPS) out.push(b);
      a = b; u = v;
    }
    return out;
  }

  function surfaces(g, lod, add) {
    const { cells, stride, x, z } = g, low = flat(0), high = flat(H);
    // Bound the length of a primitive crossing the near plane. In particular
    // never run a 25 cm tile-seam segment back to a vertex 32 m away.
    const pitch = g.merge;
    const stopAt = u => (Math.floor(u / pitch) + 1) * pitch;
    const left = x.indexOf(0), right = x.indexOf(W), near = z.indexOf(0), far = z.indexOf(W);
    function deck(p, sign, s, material, x0, z0, x1, z1, lamp = 0, first = 0) {
      if (!Number.isFinite(p.y)) return;
      // A post can end exactly at the height cut where its bar starts.
      // Each band owns just one box. Subtract the opposite footprint
      // from the cap so the contact is not drawn twice inside the rail.
      if (sign < 0 && s.top && p.y === 0 || sign > 0 && s.bottom && p.y === H) {
        const contacts = g.contacts[p.y / H];
        for (let i = first; i < contacts.length; i++) {
          const { xa, xb, za, zb } = contacts[i];
          const a = Math.max(x0, xa), b = Math.min(x1, xb), c = Math.max(z0, za), d = Math.min(z1, zb);
          if (a >= b || c >= d) continue;
          if (x0 < a) deck(p, sign, s, material, x0, z0, a, z1, lamp, i + 1);
          if (x1 > b) deck(p, sign, s, material, b, z0, x1, z1, lamp, i + 1);
          if (z0 < c) deck(p, sign, s, material, a, z0, b, c, lamp, i + 1);
          if (z1 > d) deck(p, sign, s, material, a, d, b, z1, lamp, i + 1);
          return;
        }
      }
      const v = (a, b) => [a, height(p, a, b), b];
      let poly = [v(x0, z0), v(x0, z1), v(x1, z1), v(x1, z0)];
      // The cutter omits spans ending on the near side of the cut. A part
      // that starts exactly there, however, can expose its bottom into the
      // adjacent band. Its own tile is the only one that knows about it.
      if (sign < 0 && poly.every(a => a[1] <= EPS) && !s.top ||
          sign > 0 && poly.every(a => a[1] >= H - EPS) && !s.bottom) return;
      if (p.dx || p.dz) poly = clip(clip(poly, low, 1), high, -1);
      else if (p.y < -EPS || p.y > H + EPS) return;
      const normal = [-p.dx * sign, sign, -p.dz * sign];
      if (sign < 0) poly.reverse();
      if (!s.edges) { add(poly, normal, s, material, lamp); return; }
      // Convex subtraction. A corner can put two oblique sides in a cell.
      for (const edge of s.edges) {
        add(clip(poly,null,-1,edge), normal, s, material, lamp);
        poly = clip(poly,null,1,edge);
      }
    }
    // A rectangular subtraction, not a second coplanar quad. Clip the
    // housing, its four rails and the glass against each greedy deck. All
    // resulting edges enter the same seam/ear pass as walls and treads.
    function ceiling(s, mat, x0, z0, x1, z1, first = 0) {
      if (!s.top && !s.c.dx && !s.c.dz) for (let i = first; i < g.lamps.length; i++) {
        const l = g.lamps[i];
        if (Math.abs(l.y - s.c.y) > EPS) continue;
        const a = Math.max(x0, l.x0), b = Math.min(x1, l.x1), c = Math.max(z0, l.z0), d = Math.min(z1, l.z1);
        if (a >= b - EPS || c >= d - EPS) continue;
        if (x0 < a - EPS) ceiling(s, mat, x0, z0, a, z1, i + 1);
        if (x1 > b + EPS) ceiling(s, mat, b, z0, x1, z1, i + 1);
        if (z0 < c - EPS) ceiling(s, mat, a, z0, b, c, i + 1);
        if (z1 > d + EPS) ceiling(s, mat, a, d, b, z1, i + 1);
        // Dead glass and its rebate are both material 11. The shader
        // paints the rim from panel bounds, so there is no material seam
        // to tessellate. A redundant 50 mm strip can vanish at clip edges.
        if (l.lens === 11) {
          deck(s.c, -1, s, 11, a, c, b, d, l.id);
          return;
        }
        const u = Math.min(b, Math.max(a, round(l.x0 + .05))), v = Math.max(a, Math.min(b, round(l.x1 - .05)));
        const m = Math.min(d, Math.max(c, round(l.z0 + .05))), n = Math.max(c, Math.min(d, round(l.z1 - .05)));
        if (a < u) deck(s.c, -1, s, 11, a, c, u, d, l.id);
        if (v < b) deck(s.c, -1, s, 11, v, c, b, d, l.id);
        if (u < v) {
          if (c < m) deck(s.c, -1, s, 11, u, c, v, m, l.id);
          if (n < d) deck(s.c, -1, s, 11, u, n, v, d, l.id);
          if (m < n) deck(s.c, -1, s, l.lens, u, m, v, n, l.id);
        }
        return;
      }
      deck(s.c, -1, s, mat, x0, z0, x1, z1);
    }
    // Merge decks independently. A post interrupts its floor but not the
    // ceiling, or any of the other storeys sharing this column. The source
    // face token survives a box cut on the opposite end of an air span.
    const rects = [], runs = [];
    function run(face, s, i, end, j, roof) {
      const last = face.last;
      if (last && last.j === j && last.end === i && x[i] < stopAt(x[last.i])) last.end = end;
      else {
        face.last = { face, s, i, end, j, roof };
        runs.push(face.last);
      }
    }
    for (let j = near; j < far; j++) {
      runs.length = 0;
      for (let i = left; i < right;) {
        const row = cells[j * stride + i];
        let end = i + 1;
        const limit = stopAt(x[i]);
        while (end < right && x[end] < limit && row === cells[j * stride + end]) end++;
        for (let n = 0; n < row.length; n++) {
          const s = row[n];
          run(s.floorFace,s,i,end,j,0);
          run(s.roofFace,s,i,end,j,s.top ? fitting[s.top] : s.plenum ? 22 : n + 1 < row.length ? 8 : 2);
        }
        i = end;
      }
      for (const r of runs) {
        const slots = r.face.columns ??= new Map();
        let rect = slots.get(r.i);
        if (!rect || rect.stop !== j || rect.end !== r.end || z[j] >= stopAt(z[rect.j])) {
          rect = r; rects.push(rect); slots.set(r.i, rect);
        }
        rect.stop = j + 1;
      }
    }
    for (const { s, i, end, j, stop, roof } of rects) {
      if (roof) { ceiling(s, roof, x[i], z[j], x[end], z[stop]); continue; }
      const cap = s.cap && Math.min(x[end] - x[i], z[stop] - z[j]) <= 1;
      const mat = s.bottom ? s.bottom === PART.RAIL ? 7 : fitting[s.bottom] : cap ? 7 : !lod && s.stair ? 4 : s.felt ? 21 : 1;
      deck(s.f, 1, s, mat, x[i], z[j], x[end], z[stop]);
    }
    function wall(a, b, axis, sign, coord, start, end) {
      const point = (u, y) => axis ? [u, y, coord] : [coord, y, u];
      for (const s of a) for (let n = 0; n <= b.length; n++) {
        const under = b[n - 1], over = b[n];
        // Flat stacks dominate, especially at a shaft. Intersect the
        // intervals before allocating a polygon for each possible gap.
        let poly;
        if (!(s.f.dx || s.f.dz || s.c.dx || s.c.dz || under && (under.c.dx || under.c.dz) ||
            over && (over.f.dx || over.f.dz))) {
          const lo = Math.max(0, s.f.y, under ? under.c.y : 0);
          const hi = Math.min(H, s.c.y, over ? over.f.y : H);
          if (hi <= lo + EPS) continue;
          poly = [point(start, lo), point(start, hi), point(end, hi), point(end, lo)];
        } else {
          poly = [point(start, 0), point(start, H), point(end, H), point(end, 0)];
          poly = clip(clip(poly, s.f, 1), s.c, -1);
          if (under) poly = clip(poly, under.c, 1);
          if (over) poly = clip(poly, over.f, -1);
          if (poly.length < 3) continue;
        }
        let mat = 0;
        if (under && over) mat = 3;
        else if (!lod && over && (over.stair || s.stair) && poly.every(p => p[1] - planeAt(s.f, p) <= 0.35 + EPS)) mat = 5;
        else if (!b.length && end - start <= 1.5) mat = 6;
        if ((axis ? -sign : sign) < 0) poly.reverse();
        const normal = axis ? [0, 0, sign] : [sign, 0, 0];
        if (!b.boxes) { add(poly, normal, s, mat); continue; }
        // A gap can contain a fitting plus a riser or several touching
        // boxes. Paint only the actual box height, never the wall behind.
        let rest = [poly];
        for (const p of b.boxes) {
          const next = [], lo = flat(p.y0), hi = flat(p.y1);
          for (const face of rest) {
            if (face.every(a => a[1] <= p.y0 + EPS) || face.every(a => a[1] >= p.y1 - EPS)) {
              next.push(face); continue;
            }
            add(clip(clip(face,lo,1),hi,-1), normal, s, fitting[p.kind]);
            if (face.some(a => a[1] < p.y0 - EPS)) next.push(clip(face,lo,-1));
            if (face.some(a => a[1] > p.y1 + EPS)) next.push(clip(face,hi,1));
          }
          rest = next;
        }
        for (const face of rest) add(face, normal, s, mat);
      }
    }
    for (const { poly,normal,s } of g.sides) add(poly, normal, s, 0);
    // Compare runs on either side of each grid line. Skip identical stacks
    // (most of the grid), and never emit the neighbouring tile's side.
    for (const axis of [0, 1]) {
      const lines = axis ? z : x, along = axis ? x : z;
      const from = axis ? near : left, to = axis ? far : right;
      const first = axis ? left : near, last = axis ? right : far;
      const step = axis ? 1 : stride, across = axis ? stride : 1;
      for (let i = from; i <= to; i++) for (let j = first; j < last;) {
        const k = i * across + j * step, a = cells[k - across], b = cells[k];
        if (a === b) { j++; continue; }
        let end = j + 1;
        const limit = stopAt(along[j]);
        while (end < last && along[end] < limit && cells[i * across + end * step - across] === a &&
            cells[i * across + end * step] === b) end++;
        const left = a.cut ? touching(a,axis,lines[i],along[j],along[end]) : a;
        const right = b.cut ? touching(b,axis,lines[i],along[j],along[end]) : b;
        if (i > from) wall(left, right, axis, -1, lines[i], along[j], along[end]);
        if (i < to) wall(right, left, axis, 1, lines[i], along[j], along[end]);
        j = end;
      }
    }
  }

  // Clip the shortest ears first. A centre fan across a long narrow strip
  // puts many needle triangles through the eye plane, even at arm's length.
  // Reject ears that would leave only collinear points on the last edge.
  function triangles(loop, normal, base, idx, ceiling) {
    const axis = normal.map(Math.abs), skip = axis.indexOf(Math.max(...axis));
    const u = (skip + 1) % 3, v = (skip + 2) % 3, sign = Math.sign(normal[skip]);
    const remaining = [], n = loop.length;
    let area = 0;
    for (let j = 0; j < n; j++) {
      const a = loop[j], b = loop[(j + 1) % n];
      area += sign * (a[u] * b[v] - b[u] * a[v]);
      remaining.push(j);
    }
    while (remaining.length > 3) {
      const count = remaining.length;
      let pick = -1, shortest = Infinity, removed = 0;
      for (let i = 0; i < count; i++) {
        const a = loop[remaining[(i + count - 1) % count]], b = loop[remaining[i]], c = loop[remaining[(i + 1) % count]];
        const x = c[u] - a[u], y = c[v] - a[v], d = x * x + y * y;
        const ear = sign * ((b[u] - a[u]) * y - (b[v] - a[v]) * x);
        const min = 2e-7 * (Math.abs(x) + Math.abs(y));
        if (ear <= min || area - ear <= min) continue;
        // An off-grid panel can split the edge of a ceiling millimetres
        // from a corner. Prefer a well-shaped ear there: the shortest
        // diagonal alone can put a needle right along the viewport clip.
        const score = ceiling ? d / ear : d;
        if (score >= shortest) continue;
        pick = i; shortest = score; removed = ear;
      }
      if (pick < 0) throw Error('Cannot triangulate clipped span face');
      idx.push(base + remaining[(pick + count - 1) % count], base + remaining[pick], base + remaining[(pick + 1) % count]);
      remaining.splice(pick, 1);
      area -= removed;
    }
    idx.push(base + remaining[0], base + remaining[1], base + remaining[2]);
  }

  // Vertex rows on a common edge must match even where perpendicular walls,
  // different greedy rectangles or a third floor meet. Collect breakpoints
  // before indexing.
  function triangulate(g, lod) {
    const faces = [], lines = [new Map(), new Map(), new Map()];
    const wallPitch = 3;
    const pos = [], nrm = [], mat = [], fin = [], zone = [], lamp = [], idx = [];
    function register(axis, key, point) {
      let list = lines[axis].get(key);
      if (!list) lines[axis].set(key, list = []);
      list.push(point);
    }
    // No face crosses a merge-pitch boundary. Index collinear candidates
    // per pitch, not by the entire row of a many-storey tile.
    const lineKey = (fixed, u) => fixed + (2 * W) * Math.floor(u / g.pitch);
    // A fitting on another storey can subdivide a deck inside the cell.
    // Its cuts on the diagonal have neither x nor z in common with the
    // original endpoints. Index those vertices by the crossed q cell.
    const diagonals = g.sides.length ? new Map() : null;
    const cellKey = p => Math.floor(p[0]/SNAP) + TILE*Math.floor(p[2]/SNAP);
    function mark(v) {
      // Most corners are shared by four faces; index each breakpoint once.
      const key = v[0] * 1000000000 + v[2], column = lines[1].get(key);
      if (column) {
        for (const p of column) if (p[1] === v[1] && p[0] === v[0] && p[2] === v[2]) return;
        column.push(v);
      } else lines[1].set(key, [v]);
      register(0, lineKey(v[2], v[0]), v); register(2, lineKey(v[0], v[2]), v);
      if (diagonals && v[0] % SNAP && v[2] % SNAP) {
        const key = cellKey(v);
        if (!diagonals.has(key)) diagonals.set(key, []);
        diagonals.get(key).push(v);
      }
    }
    for (const p of g.marks) mark(p);
    const runs = new Map();
    surfaces(g, lod, (poly, normal, s, material, fixture = 0) => {
      if (poly.length < 3) return;
      const points = [];
      for (const p of poly) {
        const v = [round(p[0]), round(p[1]), round(p[2])];
        if (!points.length || !same(v, points.at(-1))) points.push(v);
      }
      if (points.length > 1 && same(points[0], points.at(-1))) points.pop();
      if (points.length < 3) return;
      // A post, stair or box in one storey splits the *whole* stack.
      // Rejoin matching vertical rectangles before marking corners.
      // Genuine intersections (including the foot of each post) still
      // register their vertices from the incident faces below.
      if (!lod && !normal[1] && (!normal[0] || !normal[2]) && points.length === 4) {
        const u = normal[0] ? 2 : 0, [a, b, c, d] = points;
        if (a[u] === b[u] && c[u] === d[u] && a[1] === d[1] && b[1] === c[1]) {
          const end = a[u] < c[u] ? 2 : 0, start = points[2-end][u];
          const key = [u, normal[2-u], a[2-u], a[1], b[1], s.zone, s.fin, s.level, material].join(',');
          const last = runs.get(key);
          if (last && start % g.merge && last[end][u] === start) {
            last[end][u] = last[end+1][u] = points[end][u];
            return;
          }
          runs.set(key, points);
        }
      }
      const len = Math.hypot(...normal);
      faces.push({ points, normal: normal.map(v => Math.round(v * 127 / len)),
        id: s.zone, finish: s.fin, level: s.level, material, fixture });
      // A merge boundary can split a 50 mm troffer rim into two needles.
      // Subdivide those strips before viewport clipping: at grazing angles
      // a clip-generated corner can otherwise snap across the whole strip.
      if (fixture && material === 11) for (let i=0; i<points.length; i++) {
        const a = points[i], b = points[(i+1)%points.length], c = points[(i+2)%points.length];
        const axis = a[0] === b[0] ? 2 : 0;
        if (Math.abs(b[2-axis]-c[2-axis]) >= .05-EPS || Math.abs(a[axis]-b[axis]) <= .5) continue;
        const lo = Math.min(a[axis],b[axis]), hi = Math.max(a[axis],b[axis]);
        for (let t=(Math.floor(lo/SNAP)+1)*SNAP; t<hi; t+=SNAP) {
          const v = a.slice(); v[axis] = t; mark(v);
        }
      }
    });
    for (const { points, normal } of faces) {
      for (const p of points) mark(p);
      // A tall post can project as a subpixel wedge when viewed along
      // its side. Split long vertical edges at room-height intervals.
      // Mark all incident faces, not just the one with the long edge.
      if (!lod && !normal[1]) for (let i = 0; i < points.length; i++) {
        const a = points[i], b = points[(i + 1) % points.length];
        if (a[0] !== b[0] || a[2] !== b[2] || Math.abs(a[1] - b[1]) <= 4) continue;
        for (let y = wallPitch; y < H; y += wallPitch) {
          if ((y - a[1]) * (y - b[1]) < 0) register(1, a[0] * 1000000000 + a[2], [a[0], y, a[2]]);
        }
      }
    }
    // At a vertical seam corner a third stack can terminate against a wall
    // without contributing any face owned by this tile.
    const { x, z, cells, stride } = g;
    function seam(i, j) {
      for (const d of [0, -1, -stride, -stride - 1]) for (const s of cells[i + j * stride + d]) {
        for (const p of [s.f, s.c]) {
          const y = round(height(p, x[i], z[j]));
          if (y > 0 && y < H) register(1, x[i] * 1000000000 + z[j], [x[i], y, z[j]]);
        }
      }
    }
    for (const border of [0, W]) {
      for (let i = x.indexOf(0); i <= x.indexOf(W); i++) seam(i, z.indexOf(border));
      for (let j = z.indexOf(0); j <= z.indexOf(W); j++) seam(x.indexOf(border), j);
    }
    // The datum floor is often exactly y=0. Its perimeter only needs the
    // shared band lattice where *air continues* across the cut. A floor or
    // wall sitting on solid mass has no counterpart in the band below.
    function crosses(px, y, pz) {
      const i = x.indexOf(px), j = z.indexOf(pz);
      if (i < 0 || j < 0) return true;
      for (const d of [0, -1, -stride, -stride - 1]) for (const s of cells[i + j * stride + d]) {
        const f = height(s.f, px, pz), c = height(s.c, px, pz);
        if ((f < y - EPS || f <= y + EPS && (s.bottom || s.f.dx || s.f.dz)) &&
            (c > y + EPS || c >= y - EPS && (s.top || s.c.dx || s.c.dz))) return true;
      }
      return false;
    }
    function split(a, b, out) {
      if (diagonals && a[0] !== b[0] && a[2] !== b[2]) {
        const dx = b[0]-a[0], dz = b[2]-a[2];
        const key = cellKey([(a[0]+b[0])/2,0,(a[2]+b[2])/2]);
        const cuts = (diagonals.get(key) || []).filter(([x,y,z]) =>
          y === a[1] && (x-a[0])*(x-b[0]) < 0 && (z-a[2])*(z-b[2]) < 0 &&
          Math.abs(dx*(z-a[2])-dz*(x-a[0])) < 2e-7*(Math.abs(dx)+Math.abs(dz)));
        out.push(a, ...cuts.sort((u,v) => (u[0]-v[0])*dx));
        return;
      }
      const axis = a[0] !== b[0] ? 0 : a[2] !== b[2] ? 2 : 1;
      const other = 2 - axis, from = a[axis], d = b[axis] - from;
      const key = axis === 1 ? a[0] * 1000000000 + a[2] : lineKey(a[other], Math.min(from, b[axis]));
      const cuts = [];
      function cut(u) {
        const t = (u - from) / d;
        if (t > EPS && t < 1 - EPS) cuts.push(t);
      }
      for (const p of lines[axis].get(key) || []) {
        const t = (p[axis] - from) / d;
        if (t <= EPS || t >= 1 - EPS) continue;
        if (axis === 1 || Math.abs(p[1] - a[1] - t * (b[1] - a[1])) < 2e-7 &&
          Math.abs(p[other] - a[other] - t * (b[other] - a[other])) < EPS) cuts.push(t);
      }
      // The neighbouring tile may have the long edge on its side.
      if (!lod && axis === 1 && (a[0] === 0 || a[0] === W || a[2] === 0 || a[2] === W)) {
        for (let y = wallPitch; y < H; y += wallPitch) cut(y);
      }
      const border = (a[other] === 0 || a[other] === W) && a[other] === b[other];
      if (axis !== 1 && border) for (const u of g.borders[axis + (a[other] === W)]) cut(u);
      const band = (a[1] === 0 || a[1] === H) && a[1] === b[1];
      if (axis !== 1 && band && !border && a[other] === b[other]) {
        const rows = g.projections[a[1] / H][axis / 2], u = a[other] / g.pitch;
        for (let i = Math.ceil(u) - 1; i <= Math.floor(u); i++) {
          if (rows[i]) for (const v of rows[i]) cut(v);
        }
      }
      if (axis !== 1 && (border || band)) {
        for (let q = Math.floor(Math.min(from, b[axis]) / SNAP) + 1; q * SNAP < Math.max(from, b[axis]); q++) {
          const u = q * SNAP;
          if (border || a[other] !== b[other] || crosses(axis ? a[0] : u, a[1], axis ? u : a[2])) cut(u);
        }
      }
      out.push(a);
      cuts.sort(ascending);
      for (let i = 0; i < cuts.length; i++) if (!i || cuts[i] - cuts[i - 1] > EPS) {
        out.push(a.map((v, j) => round(v + cuts[i] * (b[j] - v))));
      }
    }
    // Coplanar decks, walls and long guard rails share edge vertices.
    // Keep each riser and fascia independent: GL computes the nosing
    // from that face's highest vertex.
    // A millimetre bucket avoids building a coordinate string for every
    // corner. Compare the actual position and attributes before sharing:
    // sloped decks and clipped seams have sub-millimetre vertices.
    const shared = new Map(), previous = [], remap = [];
    for (const { points, normal, id, finish, material, level, fixture } of faces) {
      const loop = [], first = idx.length;
      for (let i = 0; i < points.length; i++) split(points[i], points[(i + 1) % points.length], loop);
      triangles(loop, normal, 0, idx, material === 2 || material === 8 || material === 22);
      for (let i = 0; i < loop.length; i++) {
        const p = loop[i];
        if (normal[1] || material !== 3 && material !== 5) {
          const key = (Math.round(p[0] * 1000) * 32768 + Math.round(p[2] * 1000)) * 32768 + Math.round(p[1] * 1000);
          const head = shared.get(key);
          let j = head;
          for (; j !== undefined; j = previous[j]) {
            if (mat[j] === material && fin[j] === finish && zone[j] === id && lamp[j] === fixture && nrm[4*j+3] === level &&
                pos[3*j] === p[0] && pos[3*j+1] === p[1] && pos[3*j+2] === p[2] &&
                nrm[4*j] === normal[0] && nrm[4*j+1] === normal[1] && nrm[4*j+2] === normal[2]) break;
          }
          if (j !== undefined) { remap[i] = j; continue; }
          if (head !== undefined) previous[mat.length] = head;
          shared.set(key, mat.length);
        }
        remap[i] = mat.length;
        pos.push(p[0],p[1],p[2]); nrm.push(normal[0],normal[1],normal[2],level);
        mat.push(material); fin.push(finish); zone.push(id); lamp.push(fixture);
      }
      for (let i = first; i < idx.length; i++) idx[i] = remap[idx[i]];
    }
    // The tile gate is 24k vertices. Reject overflow before narrowing:
    // WebGL2 reserves index 65535 for fixed primitive restart.
    if (mat.length > 65535) throw Error(`Mesh index overflow: ${mat.length} vertices`);
    return { pos: Float32Array.from(pos), nrm: Int8Array.from(nrm), mat: Uint8Array.from(mat),
      fin: Uint8Array.from(fin), zone: Uint16Array.from(zone), lamp: Uint16Array.from(lamp), idx: Uint16Array.from(idx),
      counts: { verts: mat.length, tris: idx.length / 3 } };
  }

  function build(world, tx, tz, band = 0, rev = 0, lod = 0) {
    const origin = [tx * W, band * H, tz * W];
    const g = grid(world, tx, tz, band, rev, lod, origin);
    return { tx, tz, band, rev, lod, origin, prisms: g.sides.length > 0, ...triangulate(g, lod) };
  }
  return { build, fitting };
});
