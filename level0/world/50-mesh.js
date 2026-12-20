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
  const flat = y => ({ y, dx: 0, dz: 0 });
  const height = (p, x, z) => p.y + x * p.dx + z * p.dz;
  const planeAt = (p, v) => height(p, v[0], v[2]);
  const ascending = (a, b) => a - b;
  const round = x => Math.round(x * 1e7) / 1e7;
  const same = (a, b) => a.every((v, j) => Math.abs(v - b[j]) < EPS);

  // A halo supplies the opposite side of each seam, never an artificial
  // closing wall. A coarse boundary ramp also needs the next whole tread.
  function grid(world, tx, tz, band, rev, lod, origin) {
    const [ox, oy, oz] = origin, pitch = lod ? 4 : 2;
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
    const marks = [], marked = new Set();
    function reserve(r, d) {
      if (!world.lighting) return;
      const rows = Lights.district(world, r, d, band);
      if (marked.has(rows)) return;
      marked.add(rows);
      for (const l of rows) {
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
        }
      }
    }
    const empty = [], cells = new Array(stride * stride).fill(empty), parts = [];
    const xs = new Set(), zs = new Set();
    let stairs = false;
    for (let q = -margin; q <= TILE + margin; q++) { xs.add(q * SNAP); zs.add(q * SNAP); }
    // A thin strip wholly within one district can read that volume directly.
    // Cutting its entire neighbour would also plan unrelated districts 32 m
    // away. Keep the normal cutter for mixed ownership (including part masks).
    function strip(x0, z0, x1, z1) {
      if (!world.region || !world.district) return null;
      const r = world.region(Regions.regionIndex(x0), Regions.regionIndex(z0));
      const owner = Regions.districtAt(r, x0, z0);
      for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) {
        if (Regions.districtAt(r, x, z) !== owner) return null;
      }
      if (z0 >= tz * TILE && z1 <= (tz + 1) * TILE || x0 >= tx * TILE && x1 <= (tx + 1) * TILE) reserve(r, owner);
      return world.district(r, owner, band);
    }
    function read(ax, az) {
      const x0 = ax < 0 ? -margin : ax * TILE, x1 = ax ? x0 + margin : TILE;
      const z0 = az < 0 ? -margin : az * TILE, z1 = az ? z0 + margin : TILE;
      const qx = tx * TILE, qz = tz * TILE;
      const volume = (ax || az) && strip(qx + x0, qz + z0, qx + x1, qz + z1);
      const t = volume || world.tile(tx + ax, tz + az, band, rev), stacks = [empty], planes = [];
      if (!volume && world.lighting && (!ax || !az) && t.zones.length) {
        const r = world.region(t.rx, t.rz);
        for (const d of t.districts) reserve(r, d);
      }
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
          const stair = S.finish(t, i).floor === FLOOR.STAIR;
          stairs ||= stair;
          const rise = f.y + oy - t.zones[t.zone[i] * 13] / 1000;
          // Jumpable screens and wall stubs are column solids, not fittings.
          const cap = !stair && !f.dx && !f.dz && rise > 0.35 && rise <= 0.6;
          const level = t === table ? layers.indexOf(Lights.level(t, i)) : 0;
          row.push({ f, c, zone: t.zone[i], level, stair, cap, bottom: 0, top: 0 });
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
        if (lod && Math.min(p.x1 - p.x0, p.y1 - p.y0, p.z1 - p.z0) < 1) continue;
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
    if (lod && stairs) ramps(cells, stride, margin);
    const x = [...xs].sort(ascending), z = [...zs].sort(ascending);
    if (!parts.length) return { x, z, cells, stride, pitch, borders, lamps, marks };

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
              if (f < p.y0 - EPS) cut.push({ ...s, c: lo, top: p.kind });
              if (c > p.y1 + EPS) cut.push({ ...s, f: hi, bottom: p.kind, stair: false });
            }
          }
          memo.set(row, cut);
        }
        data[k] = memo.get(row);
      }
    }
    return { x, z, cells: data, stride: width, pitch, borders, lamps, marks };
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
          const next = cells[i].slice(); next[n] = { ...s, f };
          byPlane.set(key, next);
        }
        cells[i] = byPlane.get(key);
      }
    }
  }

  // Half-space clipping also handles a sloped plane crossing another plane
  // along a shared edge, or entering/leaving this band inside a rectangle.
  function clip(poly, p, sign) {
    const out = [];
    let a = poly.at(-1);
    if (!a) return out;
    let u = (a[1] - planeAt(p, a)) * sign;
    for (const b of poly) {
      const v = (b[1] - planeAt(p, b)) * sign;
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
    const pitch = g.pitch;
    const stopAt = u => (Math.floor(u / pitch) + 1) * pitch;
    const left = x.indexOf(0), right = x.indexOf(W), near = z.indexOf(0), far = z.indexOf(W);
    function deck(p, sign, s, material, x0, z0, x1, z1, lamp = 0) {
      if (!Number.isFinite(p.y)) return;
      const v = (a, b) => [a, height(p, a, b), b];
      let poly = [v(x0, z0), v(x0, z1), v(x1, z1), v(x1, z0)];
      // The cutter omits spans ending on the near side of the cut. A part
      // that starts exactly there, however, can expose its bottom into the
      // adjacent band. Its own tile is the only one that knows about it.
      if (sign < 0 && poly.every(a => a[1] <= EPS) && material !== 9 ||
          sign > 0 && poly.every(a => a[1] >= H - EPS) && material !== 7 && material !== 9) return;
      poly = clip(clip(poly, low, 1), high, -1);
      add(sign > 0 ? poly : poly.reverse(), [-p.dx * sign, sign, -p.dz * sign], s, material, lamp);
    }
    // A rectangular subtraction, not a second coplanar quad. Clip the
    // housing, its four rails and the glass against each greedy deck. All
    // resulting edges enter the same seam/ear pass as walls and treads.
    function ceiling(s, mat, x0, z0, x1, z1, first = 0) {
      if (mat !== 9 && !s.c.dx && !s.c.dz) for (let i = first; i < g.lamps.length; i++) {
        const l = g.lamps[i];
        if (Math.abs(l.y - s.c.y) > EPS) continue;
        const a = Math.max(x0, l.x0), b = Math.min(x1, l.x1), c = Math.max(z0, l.z0), d = Math.min(z1, l.z1);
        if (a >= b - EPS || c >= d - EPS) continue;
        if (x0 < a - EPS) ceiling(s, mat, x0, z0, a, z1, i + 1);
        if (x1 > b + EPS) ceiling(s, mat, b, z0, x1, z1, i + 1);
        if (z0 < c - EPS) ceiling(s, mat, a, z0, b, c, i + 1);
        if (z1 > d + EPS) ceiling(s, mat, a, d, b, z1, i + 1);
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
    // Merge identical horizontal runs in successive rows.
    let previous = new Map();
    const rects = [];
    for (let j = near; j < far; j++) {
      const next = new Map();
      for (let i = left; i < right;) {
        const row = cells[j * stride + i];
        let end = i + 1;
        const limit = stopAt(x[i]);
        while (end < right && x[end] < limit && row === cells[j * stride + end]) end++;
        if (row.length) {
          let rect = previous.get(i);
          if (!rect || rect.row !== row || rect.end !== end || z[j] >= stopAt(z[rect.j])) {
            rect = { row, i, end, j }; rects.push(rect);
          }
          rect.stop = j + 1; next.set(i, rect);
        }
        i = end;
      }
      previous = next;
    }
    for (const { row, i, end, j, stop } of rects) for (let n = 0; n < row.length; n++) {
      const s = row[n], cap = s.cap && Math.min(x[end] - x[i], z[stop] - z[j]) <= 1;
      const mat = s.bottom ? s.bottom === PART.RAIL ? 7 : 9 : cap ? 7 : !lod && s.stair ? 4 : 1;
      deck(s.f, 1, s, mat, x[i], z[j], x[end], z[stop]);
      ceiling(s, s.top ? 9 : n + 1 < row.length ? 8 : 2, x[i], z[j], x[end], z[stop]);
    }
    function wall(a, b, axis, sign, coord, start, end) {
      const point = (u, y) => axis ? [u, y, coord] : [coord, y, u];
      for (const s of a) for (let n = 0; n <= b.length; n++) {
        const under = b[n - 1], over = b[n];
        let poly = [point(start, 0), point(start, H), point(end, H), point(end, 0)];
        poly = clip(clip(poly, s.f, 1), s.c, -1);
        if (under) poly = clip(poly, under.c, 1);
        if (over) poly = clip(poly, over.f, -1);
        if (poly.length < 3) continue;
        const part = under?.top || over?.bottom;
        let mat = 0;
        if (part) mat = part === PART.RAIL ? 3 : 9;
        else if (under && over) mat = 3;
        else if (!lod && over && (over.stair || s.stair) && poly.every(p => p[1] - planeAt(s.f, p) <= 0.35 + EPS)) mat = 5;
        else if (!b.length && end - start <= 1.5) mat = 6;
        if ((axis ? -sign : sign) < 0) poly.reverse();
        add(poly, axis ? [0, 0, sign] : [sign, 0, 0], s, mat);
      }
    }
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
        if (i > from) wall(a, b, axis, -1, lines[i], along[j], along[end]);
        if (i < to) wall(b, a, axis, 1, lines[i], along[j], along[end]);
        j = end;
      }
    }
  }

  // Clip the shortest ears first. A centre fan across a long narrow strip
  // puts many needle triangles through the eye plane, even at arm's length.
  // Reject ears that would leave only collinear points on the last edge.
  function triangles(loop, normal, base, idx) {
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
        if (d >= shortest) continue;
        const ear = sign * ((b[u] - a[u]) * y - (b[v] - a[v]) * x);
        const min = 2e-7 * (Math.abs(x) + Math.abs(y));
        if (ear <= min || area - ear <= min) continue;
        pick = i; shortest = d; removed = ear;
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
    const pos = [], nrm = [], mat = [], zone = [], lamp = [], idx = [];
    function register(axis, key, point) {
      let list = lines[axis].get(key);
      if (!list) lines[axis].set(key, list = []);
      list.push(point);
    }
    // No face crosses a merge-pitch boundary. Index collinear candidates
    // per pitch, not by the entire row of a many-storey tile.
    const lineKey = (fixed, u) => fixed + (2 * W) * Math.floor(u / g.pitch);
    function mark(v) {
      register(0, lineKey(v[2], v[0]), v); register(2, lineKey(v[0], v[2]), v);
      register(1, v[0] * 1000000000 + v[2], v);
    }
    for (const p of g.marks) mark(p);
    surfaces(g, lod, (poly, normal, s, material, fixture = 0) => {
      if (poly.length < 3) return;
      const points = poly.map(p => p.map(round)).filter((p, i, a) => !same(p, a[(i + 1) % a.length]));
      if (points.length < 3) return;
      const len = Math.hypot(...normal);
      faces.push({ points, normal: normal.map(v => Math.round(v * 127 / len)), id: s.zone, level: s.level, material, fixture });
      for (const p of points) mark(p);
    });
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
      const border = (a[other] === 0 || a[other] === W) && a[other] === b[other];
      if (axis !== 1 && border) for (const u of g.borders[axis + (a[other] === W)]) cut(u);
      if (axis !== 1 && (border || (a[1] === 0 || a[1] === H) && a[1] === b[1])) {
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
    // Co-planar decks share most edge vertices. Keep each vertical riser
    // independent: GL computes the nosing from that face's highest vertex.
    const shared = new Map(), remap = [];
    for (const { points, normal, id, material, level, fixture } of faces) {
      const loop = [], first = idx.length;
      for (let i = 0; i < points.length; i++) split(points[i], points[(i + 1) % points.length], loop);
      triangles(loop, normal, 0, idx);
      const group = normal[1] ? `${normal}/${id}/${material}/${level}/${fixture}:` : '';
      for (let i = 0; i < loop.length; i++) {
        const p = loop[i], key = group && group + p, seen = group ? shared.get(key) : undefined;
        if (seen !== undefined) { remap[i] = seen; continue; }
        remap[i] = mat.length;
        if (group) shared.set(key, remap[i]);
        pos.push(...p); nrm.push(...normal, level); mat.push(material); zone.push(id); lamp.push(fixture);
      }
      for (let i = first; i < idx.length; i++) idx[i] = remap[idx[i]];
    }
    return { pos: Float32Array.from(pos), nrm: Int8Array.from(nrm), mat: Uint8Array.from(mat),
      zone: Uint16Array.from(zone), lamp: Uint16Array.from(lamp), idx: Uint32Array.from(idx),
      counts: { verts: mat.length, tris: idx.length / 3 } };
  }

  function build(world, tx, tz, band = 0, rev = 0, lod = 0) {
    const origin = [tx * W, band * H, tz * W];
    const g = grid(world, tx, tz, band, rev, lod, origin);
    return { tx, tz, band, rev, lod, origin, ...triangulate(g, lod) };
  }
  return { build };
});
