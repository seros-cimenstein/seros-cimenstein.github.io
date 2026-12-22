/* Districts and cut tiles share this transferable layout. Bounds and column
   coordinates are absolute quarter metres, half open. columns[z * width + x]
   (local x,z) indexes a palette of identical stacks; stack 0 is solid. In
   [offsets[k], offsets[k+1]) the floor/ceiling/zone/finish IDs run bottom up.
   Planes: [qx,qz,y,dx,dz,run], y in mm, dx/dz mm rise over run columns.
   Zones: [datum,tileX,tileZ,offsetX,offsetZ,circuit,volume,room,floor,wall,
   ceiling,district,index], lengths in mm, volume in m³. Finishes: three IDs,
   -1 inherits. Floor and ceiling are physical kinds. Wall is the finish byte
   for all three surfaces: BIOMES index in the low nibble, fade towards classic
   (0..15) in the high nibble. Parts: [kind,x0,y0,z0,x1,y1,z1] in mm. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./01-base.js') : root.WorldBase,
    node ? require('./02-regions.js') : root.WorldRegions);
  root.WorldSpans = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function ({ SNAP, TILE, BAND }, { districtRow }) {
  const LIMIT = 0x7fffffff;
  const Part = Object.freeze({ DOOR: 1, GLASS: 2, RAIL: 3, LADDER: 4 });
  const empty = { x0: 0, z0: 0, x1: 0, z1: 0 };

  function integer(n) {
    if (!Number.isInteger(n) || Math.abs(n) >= LIMIT) throw new RangeError('expected integer, got ' + n);
    return n;
  }

  function plane(x, z, y, dx, dz, run = 1) {
    if (run < 1) throw new RangeError('plane run must be positive');
    return [x, z, y, dx, dz, run].map(integer);
  }

  // Evaluate once at the requested point, never by repeated additions. At
  // column edges the numerator is integral even for fractional-mm rises.
  function height(table, id, x, z) {
    const p = table.planes, i = id * 6, y = p[i + 2];
    if (y === LIMIT || y === -LIMIT) return y > 0 ? Infinity : -Infinity;
    if (!p[i + 3] && !p[i + 4]) return y / 1000;
    return (y + ((x / SNAP - p[i]) * p[i + 3] + (z / SNAP - p[i + 1]) * p[i + 4]) / p[i + 5]) / 1000;
  }

  const floor = (t, i, x, z) => height(t, t.floor[i], x, z);
  const ceiling = (t, i, x, z) => height(t, t.ceiling[i], x, z);

  function range(table, qx, qz, out = {}) {
    const { x0, z0, x1, z1 } = table;
    const k = qx < x0 || qz < z0 || qx >= x1 || qz >= z1 ? 0 : table.columns[(qz - z0) * (x1 - x0) + qx - x0];
    out.tile = table;
    out.start = table.offsets[k]; out.end = table.offsets[k + 1];
    return out;
  }

  function zone(table, id, out = {}) {
    const a = table.zones, i = id * 13;
    out.datum = a[i] / 1000; out.tileX = a[i + 1] / 1000; out.tileZ = a[i + 2] / 1000;
    out.offsetX = a[i + 3] / 1000; out.offsetZ = a[i + 4] / 1000;
    out.circuit = a[i + 5]; out.volume = a[i + 6]; out.room = a[i + 7];
    out.floor = a[i + 8]; out.wall = a[i + 9]; out.ceiling = a[i + 10];
    out.district = a[i + 11]; out.index = a[i + 12];
    return out;
  }

  function finish(table, span, out = {}) {
    const a = table.finishes, i = table.finish[span] * 3, z = table.zone[span] * 13 + 8;
    out.floor = a[i] < 0 ? table.zones[z] : a[i];
    out.wall = a[i + 1] < 0 ? table.zones[z + 1] : a[i + 1];
    out.ceiling = a[i + 2] < 0 ? table.zones[z + 2] : a[i + 2];
    return out;
  }

  function part(table, index, out = {}) {
    const a = table.parts, i = index * 7;
    out.kind = a[i];
    out.x0 = a[i + 1] / 1000; out.y0 = a[i + 2] / 1000; out.z0 = a[i + 3] / 1000;
    out.x1 = a[i + 4] / 1000; out.y1 = a[i + 5] / 1000; out.z1 = a[i + 6] / 1000;
    return out;
  }

  function palette() {
    const rows = [], ids = new Map();
    function add(row) {
      const key = row.join(',');
      let id = ids.get(key);
      if (id === undefined) { id = rows.length; ids.set(key, id); rows.push(row); }
      return id;
    }
    return { rows, add };
  }

  // Only one word per column, even in a district with many storeys. The
  // mutable palettes disappear on pack; a tile needs no district references.
  function storage({ x0, z0, x1, z1 }, Columns) {
    [x0, z0, x1, z1].forEach(integer);
    if (x1 < x0 || z1 < z0) throw new RangeError('inverted bounds');
    const columns = new Columns((x1 - x0) * (z1 - z0));
    const stacks = palette(), planes = palette(), finishes = palette(), zones = [], parts = [];
    stacks.add([]); finishes.add([-1, -1, -1]);
    function pack() {
      if (stacks.rows.length > 2 ** (8 * columns.BYTES_PER_ELEMENT)) throw new RangeError('too many different stacks');
      const offsets = new Uint32Array(stacks.rows.length + 1);
      for (let k = 0; k < stacks.rows.length; k++) offsets[k + 1] = offsets[k] + stacks.rows[k].length / 4;
      const size = offsets[stacks.rows.length], floor = new Uint32Array(size), ceiling = new Uint32Array(size);
      const zone = new Uint32Array(size), finish = new Uint32Array(size);
      let i = 0;
      for (const row of stacks.rows) for (let j = 0; j < row.length; j += 4) {
        floor[i] = row[j]; ceiling[i] = row[j + 1]; zone[i] = row[j + 2]; finish[i++] = row[j + 3];
      }
      return { x0, z0, x1, z1, columns, offsets, floor, ceiling, zone, finish,
        planes: Int32Array.from(planes.rows.flat()), zones: Int32Array.from(zones.flat()),
        finishes: Int32Array.from(finishes.rows.flat()), parts: Float64Array.from(parts) };
    }
    return { columns, stacks, planes, zones, finishes, parts, pack };
  }

  function build(bounds = empty) {
    const { x0, z0, x1, z1 } = bounds, width = x1 - x0;
    // Few of these stacks differ. Half the bytes keep twice the districts.
    const store = storage(bounds, Uint16Array), { columns, stacks, planes, zones, finishes, parts } = store;
    // Many single-column landing repairs share the same two heights.
    // Intern each flat plane once per builder, in the usual palette order.
    const flat = new Map();
    function surface(h) {
      if (Array.isArray(h)) return planes.add(plane(...h));
      let id = flat.get(h);
      if (id === undefined) {
        id = planes.add([0, 0, h === Infinity ? LIMIT : h === -Infinity ? -LIMIT : integer(h), 0, 0, 1]);
        flat.set(h, id);
      }
      return id;
    }
    function zone({ datum = 0, tileX = 1200, tileZ = 1200, offsetX = 0, offsetZ = 0,
      circuit = 0, volume = 0, room = 0, floor = 0, wall = 0, ceiling = 0 } = {}) {
      const id = zones.length;
      zones.push([datum, tileX, tileZ, offsetX, offsetZ, circuit, volume, room, floor, wall, ceiling, -1, id].map(integer));
      return id;
    }

    // Compare planes over a whole rectangle. Their difference is linear;
    // opposite extrema mean an intersection. Split at column boundaries only:
    // an interior crossing would require two surfaces in a single cell.
    function order(a, b, x, z, w, d) {
      if (a === b) return 0;
      const p = planes.rows[a], q = planes.rows[b];
      const dx = p[3] * q[5] - q[3] * p[5], dz = p[4] * q[5] - q[4] * p[5];
      const y = (p[2] - q[2]) * p[5] * q[5] + ((x - p[0]) * p[3] + (z - p[1]) * p[4]) * q[5]
        - ((x - q[0]) * q[3] + (z - q[1]) * q[4]) * p[5];
      const lo = y + Math.min(0, dx * w) + Math.min(0, dz * d);
      const hi = y + Math.max(0, dx * w) + Math.max(0, dz * d);
      return lo < 0 && hi > 0 ? NaN : Math.sign(lo || hi);
    }

    // Keep the last uniform transform per stack in dense, reusable arrays.
    // A crossing pair of planes is column-dependent and must never be cached.
    const stamps = [], transformed = [];
    let stamp = 0;
    function change(rect, transform) {
      [rect.x0, rect.z0, rect.x1, rect.z1].forEach(integer);
      const ax = Math.max(x0, rect.x0), az = Math.max(z0, rect.z0);
      const bx = Math.min(x1, rect.x1), bz = Math.min(z1, rect.z1);
      if (ax >= bx || az >= bz) return;
      if (!transform) {
        // Stack zero is completely solid, independent of the old surfaces.
        for (let z = az; z < bz; z++) {
          const start = (z - z0) * width + ax - x0;
          columns.fill(0, start, start + bx - ax);
        }
        return;
      }
      stamp++;
      let x, z, uniform, same = true;
      function compare(a, b) {
        const r = order(a, b, ax, az, bx - ax, bz - az);
        if (!Number.isNaN(r)) return r;
        uniform = false;
        const local = order(a, b, x, z, 1, 1);
        if (Number.isNaN(local)) throw new RangeError(`planes cross inside column ${x},${z}`);
        return local;
      }
      for (z = az; z < bz; z++) {
        const start = (z - z0) * width + ax - x0, end = start + bx - ax;
        for (let i = start; i < end;) {
          const old = columns[i];
          if (stamps[old] !== stamp) {
            x = ax + i - start;
            uniform = true;
            const next = stacks.add(transform(stacks.rows[old], compare));
            if (!uniform) { same = false; columns[i++] = next; continue; }
            stamps[old] = stamp; transformed[old] = next;
          }
          // Large carved floors contain long runs of the same stack.
          // Only a uniform comparison permits reusing its transform.
          const next = transformed[old];
          do { columns[i++] = next; } while (i < end && columns[i] === old);
        }
      }
      return same;
    }

    // Opening an overlapping/touching interval joins the air. The new zone
    // owns the joined span. Subtracting solid can split a span into two.
    function carve(rect, floor, ceiling, zone) {
      if (!zones[integer(zone)]) throw new RangeError('unknown zone');
      const bottom = surface(floor), top = surface(ceiling);
      return change(rect, (row, cmp) => {
        let a = bottom, b = top;
        if (cmp(a, b) >= 0) throw new RangeError('empty carve');
        const result = [];
        for (let i = 0; i < row.length; i += 4) {
          const f = row[i], c = row[i + 1];
          if (cmp(c, a) < 0) result.push(f, c, row[i + 2], row[i + 3]);
          else if (cmp(f, b) > 0) return result.concat([a, b, zone, 0], row.slice(i));
          else {
            if (cmp(f, a) < 0) a = f;
            if (cmp(c, b) > 0) b = c;
          }
        }
        result.push(a, b, zone, 0);
        return result;
      });
    }

    function solid(rect, floor = -Infinity, ceiling = Infinity) {
      const a = surface(floor), b = surface(ceiling);
      if (floor === -Infinity && ceiling === Infinity) return change(rect, null);
      return change(rect, (row, cmp) => {
        if (cmp(a, b) >= 0) throw new RangeError('empty solid');
        const result = [];
        for (let i = 0; i < row.length; i += 4) {
          const f = row[i], c = row[i + 1], zone = row[i + 2], finish = row[i + 3];
          if (cmp(c, a) <= 0 || cmp(f, b) >= 0) result.push(f, c, zone, finish);
          else {
            if (cmp(f, a) < 0) result.push(f, a, zone, finish);
            if (cmp(c, b) > 0) result.push(b, c, zone, finish);
          }
        }
        return result;
      });
    }

    // Move the ceiling of one column (local index): carve up to a higher
    // one, fill down to a lower one. Landings repeat a few such changes
    // along thousands of columns. Only a uniform result may be reused.
    const lids = new Map();
    function lid(k, from, to, zone) {
      const key = `${columns[k]},${from},${to},${zone}`, known = lids.get(key);
      if (known !== undefined) { columns[k] = known; return; }
      const x = x0 + k % width, z = z0 + Math.floor(k / width);
      const rect = { x0: x, z0: z, x1: x + 1, z1: z + 1 };
      if (to > from ? carve(rect, from, to, zone) : solid(rect, to, from)) lids.set(key, columns[k]);
    }

    function finish(rect, { floor, wall, ceiling }, zone) {
      change(rect, (row) => {
        const result = row.slice();
        for (let i = 0; i < row.length; i += 4) if (zone === undefined || row[i + 2] === zone) {
          const old = finishes.rows[row[i + 3]];
          result[i + 3] = finishes.add([floor ?? old[0], wall ?? old[1], ceiling ?? old[2]].map(integer));
        }
        return result;
      });
    }

    function part(kind, { x0, y0, z0, x1, y1, z1 }) {
      if (![x0, y0, z0, x1, y1, z1].every(Number.isSafeInteger) || !(x0 < x1 && y0 < y1 && z0 < z1)) {
        throw new RangeError('invalid part box');
      }
      parts.push(integer(kind), x0, y0, z0, x1, y1, z1);
    }

    // Each tread is a going wide in columns. Round the cumulative rise in
    // mm, not the riser, so the last tread meets its landing exactly.
    function stairs(rect, { axis = 'z', floor, rise, going, ceiling, zone }) {
      if (!['x', 'z', '-x', '-z'].includes(axis)) throw new RangeError('invalid stair direction');
      const a = axis.at(-1) + '0', b = axis.at(-1) + '1';
      const n = (rect[b] - rect[a]) / integer(going);
      if (!Number.isInteger(n) || n < 1 || going < 1 || integer(rise) < n) throw new RangeError('invalid stair run or rise');
      integer(floor);
      for (let i = 0; i < n; i++) {
        const start = axis[0] === '-' ? rect[b] - (i + 1) * going : rect[a] + i * going;
        const tread = { ...rect, [a]: start, [b]: start + going };
        const y = floor + Math.round(rise * (i + 1) / n);
        solid(tread, floor, y);
        carve(tread, y, ceiling, zone);
      }
    }

    // Only the final district snapshot gets its finish. Make variants
    // once per stack and edge depth, not per column or per storey.
    function pack(region, cell) {
      const out = columns.slice();
      if (cell?.look) {
        const fade = edges(region, cell, bounds);
        const cache = Array.from({ length: 16 }, () => [0]);
        // Only the collar's room and unlit switch legs keep tour materials.
        const painted = zones.map(z => z[7] !== -1 && z[5] !== -1);
        for (let i = 0; i < out.length; i++) {
          const depth = fade[i], stack = out[i];
          if (!depth || !stack) continue;
          const ids = cache[depth];
          if (ids[stack] === undefined) {
            const row = stacks.rows[stack].slice();
            for (let k = 3; k < row.length; k += 4) {
              if (!painted[row[k - 1]]) continue;
              const [floor, , ceiling] = finishes.rows[row[k]];
              row[k] = finishes.add([floor, cell.look | depth << 4, ceiling]);
            }
            ids[stack] = stacks.add(row);
          }
          out[i] = ids[stack];
        }
        const table = store.pack();
        for (let i = 0; i < painted.length; i++) if (painted[i]) table.zones[i * 13 + 9] = cell.look;
        table.columns = out;
        return table;
      }
      return { ...store.pack(), columns: out };
    }
    // The same tables over the live columns, for a reader that is done with
    // a column before it changes it.
    return { zone, carve, solid, lid, finish, part, stairs, pack, view: store.pack };
  }

  // Distance to the nearest different wing, including jogs and projecting
  // bays. Same-look districts share a continuous finish. At region limits
  // both sides recede to yellow without requesting the next region.
  function edges(region, cell, { x0, z0, x1, z1 }) {
    const width = x1 - x0, fade = new Uint8Array(width * (z1 - z0));
    function border(a, b, c, d) {
      const left = Math.max(x0, a - 15), right = Math.min(x1, c + 15);
      if (left >= right) return;
      const bottom = Math.min(z1, d + 15);
      for (let z = Math.max(z0, b - 15); z < bottom; z++) {
        const dz = Math.max(1, b - z, z - d + 1);
        let i = (z - z0) * width + left - x0;
        for (let x = left; x < right; x++, i++) {
          fade[i] = Math.max(fade[i], 16 - Math.max(dz, a - x, x - c + 1));
        }
      }
    }
    for (const r of region.edges) if (region.districts[r.index].look !== cell.look) {
      border(r.x0, r.z0, r.x1, r.z1);
    }
    const r = region.bounds;
    border(r.x0, z0, r.x0, z1); border(r.x1, z0, r.x1, z1);
    border(x0, r.z0, x1, r.z0); border(x0, r.z1, x1, r.z1);
    if (region.home) {
      const h = region.home.bounds;
      border(h.x0, h.z0, h.x1, h.z1);
    }
    return fade;
  }

  // A band contains the full surfaces of every span intersecting it, never
  // artificial caps at the band boundary. Extrema may be at different corners.
  function copyStacks(src, dst, district, low, high) {
    const planes = [], zones = [], finishes = [], stacks = [0], p = src.planes;
    function copyPlane(id) {
      return planes[id] ??= dst.planes.add(Array.from(p.subarray(6 * id, 6 * id + 6)));
    }
    function copyZone(id) {
      if (zones[id] === undefined) {
        zones[id] = dst.zones.length;
        const row = Array.from(src.zones.subarray(13 * id, 13 * id + 13));
        row[11] = district;
        dst.zones.push(row);
      }
      return zones[id];
    }
    function copyFinish(id) {
      return finishes[id] ??= dst.finishes.add(Array.from(src.finishes.subarray(3 * id, 3 * id + 3)));
    }
    function extreme(i, x, z, min) {
      const dx = p[i + 3], dz = p[i + 4], y = p[i + 2];
      if (Math.abs(y) === LIMIT) return Math.sign(y) * Infinity;
      return y + ((x - p[i] + (min ? dx < 0 : dx > 0)) * dx
        + (z - p[i + 1] + (min ? dz < 0 : dz > 0)) * dz) / p[i + 5];
    }
    return function copy(x, z) {
      if (x < src.x0 || x >= src.x1 || z < src.z0 || z >= src.z1) return 0;
      const k = src.columns[(z - src.z0) * (src.x1 - src.x0) + x - src.x0];
      if (stacks[k] !== undefined) return stacks[k];
      const row = [];
      let flat = true;
      for (let i = src.offsets[k]; i < src.offsets[k + 1]; i++) {
        const f = src.floor[i], c = src.ceiling[i];
        if (p[6 * f + 3] || p[6 * f + 4] || p[6 * c + 3] || p[6 * c + 4]) flat = false;
        if (extreme(6 * f, x, z, true) < high && extreme(6 * c, x, z, false) > low) {
          row.push(copyPlane(f), copyPlane(c), copyZone(src.zone[i]), copyFinish(src.finish[i]));
        }
      }
      const id = dst.stacks.add(row);
      if (flat) stacks[k] = id;
      return id;
    };
  }

  // Mask even thin boxes at the same column boundaries as the spans. Merge
  // consecutive runs so an ordinary ladder stays one box, not one per row.
  function copyParts(src, dst, district, owners, x0, z0, low, high) {
    const mm = SNAP * 1000, a = src.parts;
    for (let i = 0; i < a.length; i += 7) {
      if (a[i + 2] >= high || a[i + 5] <= low) continue;
      const left = Math.max(x0, src.x0, Math.floor(a[i + 1] / mm));
      const right = Math.min(x0 + TILE, src.x1, Math.ceil(a[i + 4] / mm));
      const top = Math.max(z0, src.z0, Math.floor(a[i + 3] / mm));
      const bottom = Math.min(z0 + TILE, src.z1, Math.ceil(a[i + 6] / mm));
      let prev = -1;
      for (let z = top; z < bottom; z++) {
        const row = (z - z0) * TILE - x0;
        let x = left;
        while (x < right) {
          if (owners[row + x] !== district) { x++; continue; }
          const start = x++;
          while (x < right && owners[row + x] === district) x++;
          const xa = Math.max(start * mm, a[i + 1]), xb = Math.min(x * mm, a[i + 4]);
          const za = Math.max(z * mm, a[i + 3]), zb = Math.min((z + 1) * mm, a[i + 6]);
          if (prev >= 0 && dst[prev + 1] === xa && dst[prev + 4] === xb && dst[prev + 6] === za) {
            dst[prev + 6] = zb;
          } else {
            prev = dst.length;
            dst.push(a[i], xa, a[i + 2], za, xb, a[i + 5], zb);
          }
        }
      }
    }
  }

  // Regions are tile-aligned. First encounter in row order determines every
  // local ID, never the order in which districts were built or cached.
  function cut(region, getDistrict, tx, tz, band = 0, revision = 0) {
    const x0 = tx * TILE, z0 = tz * TILE, x1 = x0 + TILE, z1 = z0 + TILE;
    const low = band * BAND * SNAP * 1000, high = low + BAND * SNAP * 1000;
    const dst = storage({ x0, z0, x1, z1 }, Uint32Array), owners = new Uint16Array(TILE * TILE);
    const districts = [], volumes = [], copy = [];
    let i = 0;
    // Consume the district mask in runs instead of searching all the
    // projecting wings again at every column. First encounter stays z,x.
    for (let z = z0; z < z1; z++) {
      const cells = districtRow(region, z);
      let x = x0;
      for (let j = 0; x < x1; j++) {
        const end = j + 1 === cells.length ? x1 : Math.min(cells[j].x1, x1);
        if (x >= end) continue;
        const d = cells[j].index;
        if (!copy[d]) {
          districts.push(d);
          volumes[d] = getDistrict(d);
          copy[d] = copyStacks(volumes[d], dst, d, low, high);
        }
        const column = copy[d];
        owners.fill(d, i, i + end - x);
        for (; x < end; x++) dst.columns[i++] = column(x, z);
      }
    }
    for (const d of districts) copyParts(volumes[d], dst.parts, d, owners, x0, z0, low, high);
    return { tx, tz, band, revision, rx: region.rx, rz: region.rz,
      districts: Uint16Array.from(districts), ...dst.pack() };
  }

  return { Part, plane, build, cut, range, height, floor, ceiling, zone, finish, part };
});
