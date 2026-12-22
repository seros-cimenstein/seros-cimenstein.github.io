/* Seeded district -> tile cache. Queries use metres except for qx,qz columns
   and tile/band indices. A span index or zone ID is local to its tile. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./01-base.js') : root.WorldBase,
    node ? require('./02-regions.js') : root.WorldRegions,
    node ? require('./03-spans.js') : root.WorldSpans,
    () => node ? require('./58-changes.js') : root.WorldChanges);
  root.World = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Base, Regions, S, changes) {
  const { TILE, SNAP, BAND, column, metres } = Base;
  const bandHeight = metres(BAND), tileWidth = metres(TILE);
  const bandAt = (y) => Math.floor(y / bandHeight);
  const empty = S.build().pack();

  function cache(limit) {
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError('invalid cache size');
    const items = new Map();
    function get(key, load) {
      let value = items.get(key);
      if (value !== undefined) items.delete(key);
      else {
        value = load();
        if (items.size >= limit) items.delete(items.keys().next().value);
      }
      items.set(key, value);
      return value;
    }
    return { get, delete: key => items.delete(key), clear: () => items.clear() };
  }

  // planDistrict(seed, region, index, band) must be pure and return a packed
  // volume in absolute coordinates. Only unbounded floors depend on band;
  // the cutter still owns the region mask and the exact vertical clipping.
  function create(seed, { planRegion = Regions.region, planDistrict = () => empty, maxRegions = 9, maxDistricts = 16,
    maxTiles = 64, revision = 0, districtBand, overrides = [], parentRevisions } = {}) {
    const regions = cache(maxRegions), districts = cache(maxDistricts), tiles = cache(maxTiles);
    const edits = [], revisions = new Map(parentRevisions), darkLamps = new Set();
    let last;
    function revisionAt(tx, tz, band = 0) {
      return revisions.get(`${tx},${tz},${band}`) ?? revision;
    }
    function commit(c) {
      edits.push(c);
      for (const id of changes().affected(c)) revisions.set(id, (revisions.get(id) ?? revision) + 1);
      if (c.ids) for (const id of c.ids) darkLamps.add(id);
      // A district can be cached across bands. Only its volume is stale;
      // old tile keys age out normally, while new queries see the new key.
      for (const b of [-1,0]) districts.delete(`${c.rx},${c.rz},${c.district},${b}`);
      last = undefined;
    }
    for (const c of overrides) commit(c);
    function region(rx, rz) {
      return regions.get(`${rx},${rz}`, () => planRegion(seed, rx, rz));
    }
    function district(r, index, band = 0) {
      if (districtBand) band = districtBand(r, index, band);
      return districts.get(`${r.rx},${r.rz},${index},${band}`, () => {
        let t = planDistrict(seed, r, index, band), copied = false;
        for (const c of edits) {
          if (c.rx !== r.rx || c.rz !== r.rz || c.district !== index || c.kind === 'dark') continue;
          if (!copied) { t = { ...t, columns: t.columns.slice() }; copied = true; }
          changes().apply(t, c);
        }
        return t;
      });
    }
    function tile(tx, tz, band = 0, rev = revision) {
      // Mesh callers pass their own revision to their halo neighbours.
      // A neighbour still owns its revision, not the requesting tile's.
      if (edits.length) rev = revisionAt(tx, tz, band);
      if (last && tx === last.tx && tz === last.tz && band === last.band && rev === last.revision) return last;
      last = tiles.get(`${tx},${tz},${band},${rev}`, () => {
        const r = region(Regions.regionIndex(tx * TILE), Regions.regionIndex(tz * TILE));
        return S.cut(r, (d) => district(r, d, band), tx, tz, band, rev);
      });
      return last;
    }
    function releaseTile(tx, tz, band, rev = revision) {
      last = undefined;
      return tiles.delete(`${tx},${tz},${band},${edits.length ? revisionAt(tx, tz, band) : rev}`);
    }
    function clear() { last = undefined; tiles.clear(); districts.clear(); regions.clear(); }
    // Share immutable plans with a speculative worker build. Only the
    // changed district's columns and the new tile cuts need their own copy.
    function preview(c) {
      const next = create(seed, { revision, districtBand, maxTiles: 9, parentRevisions: revisions,
        planRegion: (_, x, z) => region(x,z), planDistrict: (_, r, i, b) => district(r,i,b) });
      next.lighting = world.lighting;
      for (const id of darkLamps) next.darkLamps.add(id);
      next.commit(c);
      return next;
    }
    const world = { seed, region, district, tile, releaseTile, clear, ...queries(tile),
      overrides: edits, revisionAt, darkLamps, commit, preview };
    return world;
  }

  // Allocation-free with caller-supplied outputs. The convenient spans array
  // is for inspection, not for inner loops. Never retain the scratch ranges.
  function queries(tile) {
    const cell = {}, adjacent = {}, point = {};
    function range(qx, qz, band = 0, out) {
      return S.range(tile(Math.floor(qx / TILE), Math.floor(qz / TILE), band), qx, qz, out);
    }
    function spans(qx, qz, band = 0) {
      const { tile: t, start, end } = range(qx, qz, band, cell), result = [];
      const x = metres(qx + 0.5), z = metres(qz + 0.5);
      for (let i = start; i < end; i++) {
        const floor = S.floor(t, i, x, z), ceiling = S.ceiling(t, i, x, z);
        if (floor < (band + 1) * bandHeight && ceiling > band * bandHeight) {
          result.push({ floor, ceiling, zone: t.zone[i] });
        }
      }
      return result;
    }

    // Highest support at or below the step limit with air above the feet.
    // Pass explicit qx,qz to sample the closed edge of a neighbouring cell.
    function support(x, feet, z, step = 0.35, out = {}, qx = column(x), qz = column(z)) {
      const top = feet + step;
      for (let b = bandAt(top); b >= bandAt(feet); b--) {
        const { tile: t, start, end } = range(qx, qz, b, cell);
        for (let i = end - 1; i >= start; i--) {
          const f = S.floor(t, i, x, z), c = S.ceiling(t, i, x, z);
          if (f <= top && c > feet && f < c) {
            out.tile = t; out.index = i; out.zone = t.zone[i]; out.floor = f; out.ceiling = c;
            const j = t.floor[i] * 6, divisor = t.planes[j + 5] * SNAP * 1000;
            out.gradeX = t.planes[j + 3] / divisor; out.gradeZ = t.planes[j + 4] / divisor;
            return out;
          }
        }
      }
      return null;
    }
    function headroom(x, feet, z) {
      return support(x, feet, z, 0, point) ? point.ceiling - feet : 0;
    }
    function circle(x, z, radius, visit) {
      if (!Number.isFinite(radius) || radius < 0) throw new RangeError('invalid radius');
      for (let qz = column(z - radius); qz <= column(z + radius); qz++) {
        const pz = Math.max(metres(qz), Math.min(z, metres(qz + 1)));
        for (let qx = column(x - radius); qx <= column(x + radius); qx++) {
          const px = Math.max(metres(qx), Math.min(x, metres(qx + 1)));
          const d2 = (px - x) * (px - x) + (pz - z) * (pz - z);
          if (d2 < radius * radius && visit(qx, qz, px, pz, d2) === false) return false;
        }
      }
      return true;
    }

    function partsIn({ x0, y0, z0, x1, y1, z1 }, visit) {
      if (!Number.isFinite(x0 + y0 + z0 + x1 + y1 + z1)) throw new RangeError('expected finite search box');
      for (let tx = Math.floor(x0 / tileWidth); tx * tileWidth < x1; tx++) {
        for (let tz = Math.floor(z0 / tileWidth); tz * tileWidth < z1; tz++) {
          for (let b = bandAt(y0); b * bandHeight < y1; b++) {
            const t = tile(tx, tz, b), a = t.parts;
            for (let i = 0; i < a.length; i += 7) {
              if (a[i + 1] >= x1 * 1000 || a[i + 4] <= x0 * 1000 || a[i + 2] >= y1 * 1000
                || a[i + 5] <= y0 * 1000 || a[i + 3] >= z1 * 1000 || a[i + 6] <= z0 * 1000) continue;
              // A box crossing bands is complete in each; visit it only once.
              if (b === bandAt(Math.max(y0, a[i + 2] / 1000)) && visit(t, i / 7) === false) return false;
            }
          }
        }
      }
      return true;
    }

    // Walk horizontal grid edges. The current open span is complete even
    // across bands. Between edges both it and the ray are linear, so solve
    // the first floor or ceiling intersection exactly, including on a ramp.
    function ray(x, y, z, dx, dy, dz, limit, out = {}) {
      const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (!length || !Number.isFinite(length) || !Number.isFinite(limit) || limit < 0) throw new RangeError('invalid ray');
      // Parameterise by the original vector: varying pitch then leaves the
      // horizontal edge sequence identical for a whole screen column.
      const far = limit / length;
      const sx = Math.sign(dx), sz = Math.sign(dz);
      let qx = column(x), qz = column(z);
      if (dx < 0 && metres(qx) === x) qx--;
      if (dz < 0 && metres(qz) === z) qz--;
      let tx = dx ? (metres(qx + (dx > 0)) - x) / dx : Infinity;
      let tz = dz ? (metres(qz + (dz > 0)) - z) / dz : Infinity;
      const stepX = SNAP / Math.abs(dx), stepZ = SNAP / Math.abs(dz);
      let d = 0, nx = 0, nz = 0, prev = null, index = -1;
      out.kind = 'none'; out.distance = limit; out.nx = out.nz = 0;
      while (d < far) {
        const end = Math.min(tx, tz, far);
        const ax = x + d * dx, ay = y + d * dy, az = z + d * dz;
        const { tile: t, start, end: stop } = range(qx, qz, bandAt(ay), cell);
        let i = start, f, c;
        for (; i < stop; i++) {
          f = S.floor(t, i, ax, az); c = S.ceiling(t, i, ax, az);
          if (f <= ay && ay < c) break;
        }
        if (i === stop) {
          out.kind = prev ? 'wall' : 'solid'; out.distance = d * length;
          // At a grid corner a continuous wall still has just one normal.
          // Test the X-only step before choosing which face was crossed.
          if (nx && nz) {
            if (support(ax, ay, az, 0, point, qx, qz - sz)) nx = 0;
            else nz = 0;
          }
          out.nx = nx; out.nz = nz;
          break;
        }
        prev = t; index = i;
        const bx = x + end * dx, by = y + end * dy, bz = z + end * dz;
        const bottom = S.floor(t, i, bx, bz), top = S.ceiling(t, i, bx, bz);
        if (by < bottom || (by === bottom && ay > f)) {
          out.kind = 'floor'; out.distance = length * (d + (end - d) * (ay - f) / (ay - f + (bottom - by)));
          break;
        }
        if (by >= top) {
          out.kind = 'ceiling'; out.distance = length * (d + (end - d) * (c - ay) / (c - ay + (by - top)));
          break;
        }
        nx = nz = 0;
        // Advance both at a corner, including accumulated round-off, rather
        // than testing a microscopic sliver of either diagonal neighbour.
        const edge = end + 1e-10 / length;
        if (tx <= edge) { tx += stepX; qx += sx; nx = -sx; }
        if (tz <= edge) { tz += stepZ; qz += sz; nz = -sz; }
        d = end;
      }
      if (out.kind === 'none') { prev = null; index = -1; }
      out.tile = prev; out.index = index; out.zone = prev ? prev.zone[index] : -1;
      return out;
    }

    // For each gap in the neighbour, intersect it with our open span and the
    // band. On the edge these are six lines. Split at their intersections so
    // a clipped face is a true trapezoid or triangle, never a stair-step.
    const left = new Float64Array(6), right = new Float64Array(6), cuts = [];
    const value = (i, u) => left[i] === right[i] ? left[i] : left[i] + u * (right[i] - left[i]);
    const lower = (u) => Math.max(value(0, u), value(2, u), left[4]);
    const upper = (u) => Math.min(value(1, u), value(3, u), left[5]);
    const ascending = (a, b) => a - b;
    function emit(t, i, visit) {
      cuts.length = 0; cuts.push(0, 1);
      for (let a = 0; a < 5; a++) for (let b = a + 1; b < 6; b++) {
        const l = left[a] - left[b], r = right[a] - right[b];
        if (l * r < 0) cuts.push(l / (l - r));
      }
      if (cuts.length > 2) cuts.sort(ascending);
      for (let k = 1; k < cuts.length; k++) {
        const u = cuts[k - 1], v = cuts[k];
        if (v <= u || lower((u + v) / 2) >= upper((u + v) / 2)) continue;
        visit(t, i, u, v, lower(u), lower(v), upper(u), upper(v));
      }
    }
    // dx,dz is a cardinal direction. u runs in increasing Z on an X face,
    // increasing X on a Z face. Visit only the solid seen from this column.
    function faces(qx, qz, dx, dz, band, visit) {
      const { tile: a, start, end } = range(qx, qz, band, cell);
      if (start === end) return;
      const { tile: b, start: first, end: last } = range(qx + dx, qz + dz, band, adjacent);
      if (a === b && start === first && end === last) return;
      const x0 = metres(qx + (dx > 0)), z0 = metres(qz + (dz > 0));
      const x1 = x0 + (dz ? SNAP : 0), z1 = z0 + (dx ? SNAP : 0);
      left[4] = right[4] = band * bandHeight; left[5] = right[5] = (band + 1) * bandHeight;
      for (let i = start; i < end; i++) {
        left[0] = S.floor(a, i, x0, z0); right[0] = S.floor(a, i, x1, z1);
        left[1] = S.ceiling(a, i, x0, z0); right[1] = S.ceiling(a, i, x1, z1);
        left[2] = right[2] = -Infinity;
        for (let j = first; j <= last; j++) {
          left[3] = j === last ? Infinity : S.floor(b, j, x0, z0);
          right[3] = j === last ? Infinity : S.floor(b, j, x1, z1);
          emit(a, i, visit);
          if (j < last) {
            left[2] = S.ceiling(b, j, x0, z0); right[2] = S.ceiling(b, j, x1, z1);
          }
        }
      }
    }
    return { range, spans, support, headroom, circle, partsIn, ray, faces };
  }

  return { create, queries };
});
