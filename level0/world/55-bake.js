/* WorldBake.bake(world, tx, tz, band, rev[, killed, dirty]) -> light.
   Worker message {op:'light', key, ms, light}; WorldTiles.onLight receives it.
   light = { levels:[{ y0, y1, map, ceil }], lamps, ids }. Tile-local metres.
   y0..y1 are the floor address interval, not ceiling bounds. mesh.nrm.w is
   the zero-based layer index (round(normal.w * 127) after SNORM conversion).
   Both textures are RGBA8, 66 x 66, x-fast, UV=(pos.xz * 2 + 1) / 66:
     map.rgb * 2 = exposed floor irradiance including fill and contact;
     map.a = unsteady fraction. ceil.r = halo, ceil.g = its unsteady fraction;
     ceil.ba * 51 - 10 = floor and ceiling height in metres, 20 cm steps.
   mesh.lamp is Uint16, one-based into light.lamps (0 for non-fixtures).
   lamps is Float32 [centre x,y,z, grid width, depth, intensity, state,
   unsteady] per fixture; state 0 dead / 1 on / 2 dim / 3 tinted. Material
   10 is a live lens; 11 is dead glass or the 5 cm frame. Both replace the
   ceiling exactly. A killed lens keeps its mesh, changes to state 0. Pass
   ids[row] (absolute x,y,z in mm) to WorldTiles.killLamp. On a kill only
   the affected texels travel; the store merges them before notifying GL. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./17-lights.js') : root.WorldLights,
    node ? require('./03-spans.js') : root.WorldSpans,
    node ? require('./02-regions.js') : root.WorldRegions);
  root.WorldBake = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Lights, S, Regions) {
  // Bounced light in a pale room crosses the whole room. Hop two metres,
  // then one, then half a metre, only along unbroken runs of open probes:
  // 2.1 m deviation, 7.5 m reach. A full stencil apron (not a sampled
  // neighbouring bake) makes both overlapping rows identical even with
  // cold neighbours.
  const hops = [4, 4, 2, 2, 1, 1, 1];
  const N = 66, pad = hops.reduce((a, b) => a + b) + 2, reach = 8;
  const byte = x => Math.min(255, Math.max(0, Math.round(x)));
  // The camera's response: a lit room sits in a narrow bright range. The
  // toe keeps faint spill, and so a dead wing, dark.
  function exposure(raw) {
    const q = raw * raw, light = .011 + 1.02 * Math.sqrt(raw) * q / (q + .008), over = light - .79;
    return over > 0 ? .79 + over / (1 + .9 * over) : light;
  }
  function falloff(d2, height) {
    const h2 = height * height, q = d2 + h2 + 1.25, tail = Math.min(1, (64 - d2) / 28);
    // Same finite diffuser and two cosines as the deep bake. Large halls
    // use high-output ballasts, not a larger ceiling cell or a larger sun.
    const ballast = 1 + .52 * Math.max(0, Math.min(height, 10) - 2.6);
    return ballast * 1.08 * 2.6 * 2.6 * h2 / (q * q) * tail * tail * (3 - 2 * tail);
  }

  // A compact index into the actual quarter-metre stacks. Fast-path a flat
  // first span, but clip rays against both ends of every sloping interval.
  // Bounce and rays cross only open columns, so spread out from under the
  // texels and plan a district when open air reaches it. Most neighbours in
  // range stand behind a solid wall, and planning one costs more than the
  // bake. `open` marks what the light can use; other cells may be missing.
  function field(world, band, x0, z0, width, depth, killed) {
    const cells = new Array(width * depth), open = new Uint8Array(width * depth), lamps = [];
    const x1 = x0 + width, z1 = z0 + depth;
    function load(k) {
      const x = x0 + k % width, z = z0 + Math.floor(k / width);
      const region = world.region(Regions.regionIndex(x), Regions.regionIndex(z));
      const at = region.edges.find(e => x >= e.x0 && x < e.x1 && z >= e.z0 && z < e.z1);
      if (!at) { cells[k] = null; return; }
      const t = world.district(region, at.index, band), stacks = [null];
      for (const l of Lights.sources(world, region, at.index, band)) {
        if (!l.intensity || killed?.has(l.id) || l.x < x0 * 250 || l.x >= x1 * 250 || l.z < z0 * 250 || l.z >= z1 * 250) continue;
        lamps.push(l);
      }
      for (const e of region.edges) if (e.index === at.index) copy(t, e, stacks);
    }
    function copy(t, r, stacks) {
      const ax = Math.max(x0, r.x0, t.x0), az = Math.max(z0, r.z0, t.z0);
      const bx = Math.min(x1, r.x1, t.x1), bz = Math.min(z1, r.z1, t.z1);
      for (let z = az; z < bz; z++) {
        let dest = (z - z0) * width + ax - x0, src = (z - t.z0) * (t.x1 - t.x0) + ax - t.x0;
        for (let x = ax; x < bx; x++, src++, dest++) {
          const k = t.columns[src];
          if (k && !stacks[k]) {
            let row = null;
            for (let i = t.offsets[k + 1] - 1; i >= t.offsets[k]; i--) {
              const f = t.floor[i] * 6, c = t.ceiling[i] * 6, p = t.planes;
              const slope = !!(p[f + 3] || p[f + 4] || p[c + 3] || p[c + 4]);
              row = { f: S.floor(t, i, 0, 0), c: S.ceiling(t, i, 0, 0), t, i, slope,
                key: Lights.level(t, i), dark: t.zones[t.zone[i] * 13 + 5] === -1, next: row };
            }
            stacks[k] = row;
          }
          cells[dest] = stacks[k];
        }
      }
    }
    // Whole runs at a time, corners included: a ray may pass between two
    // columns that only touch diagonally.
    const queue = [];
    function scan(from, to) {
      for (let k = from, air = false; k <= to; k++) {
        if (cells[k] === undefined) load(k);
        if (!cells[k]) air = false;
        else if (!air) { air = true; if (!open[k]) queue.push(k); }
      }
    }
    // The texels and their one-texel extension, in probe positions.
    const edge = 32 + 2 * (pad - 1);
    for (let z = edge; z <= depth - edge - 2; z += 2) {
      for (let x = edge; x <= width - edge - 2; x += 2) scan(z * width + x, z * width + x);
    }
    while (queue.length) {
      const k = queue.pop();
      if (open[k]) continue;
      const row = Math.floor(k / width) * width, last = row + width - 1;
      let a = k, b = k;
      while (a > row) { if (cells[a - 1] === undefined) load(a - 1); if (!cells[a - 1]) break; a--; }
      while (b < last) { if (cells[b + 1] === undefined) load(b + 1); if (!cells[b + 1]) break; b++; }
      open.fill(1, a, b + 1);
      const from = Math.max(row, a - 1), to = Math.min(last, b + 1);
      if (row) scan(from - width, to - width);
      if (last + 1 < cells.length) scan(from + width, to + width);
    }
    // Canonical addition order, independent of tile and clipped patch size.
    lamps.sort((a, b) => a.x - b.x || a.z - b.z || a.y - b.y);
    // Run-length the occlusion grid in two dimensions. A ray then visits
    // each constant stack once, instead of up to 46 identical columns.
    // These are exact span runs, not a coarser shadow mask.
    const blocks = new Array(cells.length);
    for (let z = 0; z < depth; z++) {
      const row = z * width;
      for (let x = 0; x < width;) {
        const k = row + x, s = cells[k];
        if (!open[k]) { x++; continue; }
        let end = x + 1;
        while (end < width && cells[row + end] === s) end++;
        let block = z && blocks[k - width];
        if (!block || block.s !== s || block.x0 !== x || block.x1 !== end) block = { s, x0: x, x1: end, z0: z, z1: z + 1 };
        else block.z1++;
        for (; x < end; x++) blocks[row + x] = block;
      }
    }
    // A lamp hangs where a ray would end. Skip it if no light gets there.
    const lit = lamps.filter(({ x, z }) => {
      const u = x / 250 - x0, v = z / 250 - z0, d = 1e-4;
      for (const j of [v - d, v + d]) for (const i of [u - d, u + d]) {
        if (open[Math.floor(j) * width + Math.floor(i)]) return true;
      }
      return false;
    });
    return { cells, open, blocks, width, x0, z0, lamps: lit };
  }
  function through(s, x, z, y, dx, dz, dy, lo, hi) {
    const low = y + dy * lo, high = y + dy * hi;
    for (; s; s = s.next) {
      if (s.dark) continue;
      if (!s.slope) {
        if (s.f <= Math.min(low, high) && s.c >= Math.max(low, high)) return true;
      } else {
        const { t, i } = s;
        if (S.floor(t, i, x + lo * dx, z + lo * dz) <= low && S.ceiling(t, i, x + lo * dx, z + lo * dz) >= low &&
            S.floor(t, i, x + hi * dx, z + hi * dz) <= high && S.ceiling(t, i, x + hi * dx, z + hi * dz) >= high) return true;
      }
    }
    return false;
  }
  function visible(g, k, x, z, y, dx, dz, dy) {
    // Clip against stack rectangles. Probe centres sit on quarter-metre
    // lattice points. Bias only the *choice* of cell beyond a crossed edge;
    // height tests use the exact interval and the true floor/ceiling planes.
    const u = x * 4 - g.x0, v = z * 4 - g.z0, du = dx * 4, dv = dz * 4;
    const ix = 1 / du, iz = 1 / dv;
    if (dx < 0) k--;
    if (dz < 0) k -= g.width;
    let lo = 0;
    for (;;) {
      const block = g.blocks[k];
      if (!block) return false;
      const nx = ((du >= 0 ? block.x1 : block.x0) - u) * ix;
      const nz = ((dv >= 0 ? block.z1 : block.z0) - v) * iz;
      const hi = Math.min(1, nx, nz), s = block.s;
      if (s.slope || s.dark || s.f > y + dy * lo || s.c < y + dy * hi || dy < 0) {
        if (!through(s, x, z, y, dx, dz, dy, lo, hi)) return false;
      }
      if (hi >= 1 - 1e-10) return true;
      const next = hi + 1e-8;
      k = Math.floor(v + dv * next) * g.width + Math.floor(u + du * next);
      lo = hi;
    }
  }

  function probes(g, band, width, depth) {
    const head = new Int32Array(width * depth), samples = [null];
    const { cells, open } = g, step = g.width;
    for (let j = 0; j < depth; j++) for (let i = 0; i < width; i++) {
      const u = 32 + i * 2, v = 32 + j * 2, k = v * step + u;
      if (!open[k]) continue;
      const x = (u + g.x0) / 4, z = (v + g.z0) / 4, p = j * width + i;
      for (let s = cells[k]; s; s = s.next) {
        const floor = s.slope ? S.floor(s.t, s.i, x, z) : s.f;
        const roof = s.slope ? S.ceiling(s.t, s.i, x, z) : s.c;
        if (floor >= (band + 1) * 28 + 4 || roof <= band * 28 - 4 || !Number.isFinite(floor)) continue;
        const sample = { k, x, z, floor, roof, key: s.key, dark: s.dark, next: head[p], p,
          west: 0, east: 0, north: 0, south: 0, halo: 0, pulse: 0 };
        head[p] = samples.push(sample) - 1;
      }
    }
    // The direct beam already traverses every intervening slab in visible().
    // Bounce normally follows the carpet. At a rim the tall air column can
    // also exchange light with several galleries, but only through their
    // exposed faces. Never link two floors merely because they stack.
    const rims = [];
    function neighbour(i, p, d) {
      const a = samples[i];
      let peer = 0;
      for (let n = head[p]; n; n = samples[n].next) {
        const b = samples[n];
        if (b.dark) continue;
        const y = Math.max(a.floor, b.floor) + .12, opening = Math.min(a.roof, b.roof) - y;
        if (opening <= 0) continue;
        const rise = Math.abs(a.floor - b.floor);
        if (rise > .64) {
          if (rise < 12 && visible(g, a.k, a.x, a.z, y, b.x - a.x, b.z - a.z, 0)) {
            rims.push({ a: i * 3, b: n * 3, gain: .14 * Math.min(1, opening) / (1 + .6 * rise) });
          }
        } else {
          const s = cells[a.k + d];
          if (s && !s.dark && !s.slope && s.f < y && s.c > y ||
              through(s, (a.x + b.x) / 2, (a.z + b.z) / 2, y, 0, 0, 0, 0, 1)) peer = n;
        }
      }
      return peer;
    }
    for (let i = 1; i < samples.length; i++) {
      const a = samples[i];
      if (a.dark) continue;
      if (a.p % width < width - 1) {
        const east = neighbour(i, a.p + 1, 1);
        if (east) { a.east = east; samples[east].west = i; }
      }
      if (a.p < head.length - width) {
        const south = neighbour(i, a.p + width, step);
        if (south) { a.south = south; samples[south].north = i; }
      }
    }
    return { samples, head, rims };
  }
  function irradiance(g, width, depth, samples, head, rims) {
    // Scratch only. Diffuse a white base, the fraction from tinted circuits,
    // and the unsteady contribution. Only quantised RGBA leaves the bake.
    const direct = new Float32Array(samples.length * 3);
    for (const lamp of g.lamps) {
      const x = lamp.x / 1000, z = lamp.z / 1000, y = lamp.y / 1000;
      const cx = (lamp.x - g.x0 * 250) / 500 - 16, cz = (lamp.z - g.z0 * 250) / 500 - 16;
      const wall = lamp.kind === 'wallLamp', radius = wall ? 8 : 16;
      const i0 = Math.max(0, Math.ceil(cx - radius)), i1 = Math.min(width, Math.ceil(cx + radius));
      const j0 = Math.max(0, Math.ceil(cz - radius)), j1 = Math.min(depth, Math.ceil(cz + radius));
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
        for (let n = head[j * width + i]; n; n = samples[n].next) {
          const a = samples[n], height = y - a.floor;
          if (a.dark || height <= .035 || height > 20) continue;
          const dx = x - a.x, dz = z - a.z, d2 = dx * dx + dz * dz;
          if (d2 >= reach * reach) continue;
          // Only the texels themselves and their one-texel extension glow.
          const texel = i >= pad - 1 && i <= width - pad && j >= pad - 1 && j <= depth - pad;
          if (texel && d2 < 6.25 && Math.abs(a.roof - y) < .15 && visible(g, a.k, a.x, a.z, a.roof - .02, dx, dz, y - a.roof)) {
            const halo = lamp.intensity * Math.min(1, (6.25 - d2) / 2.25) / (1 + d2 * 2);
            a.halo += halo; a.pulse += halo * lamp.unsteady;
          }
          if (!visible(g, a.k, a.x, a.z, a.floor + .015, dx, dz, height - .035)) continue;
          // Short frosted wall fittings: occluded just like a socket. Keep
          // their close halo in the same filtered field as the ceiling glow.
          if (wall && d2 < 2.25) a.halo += lamp.intensity * (1 - d2 / 2.25) / (1 + d2 * 5);
          const e = lamp.intensity * falloff(d2, height) * (wall ? Math.max(0, 1 - d2 / 16) : 1);
          direct[n * 3] += e;
          if (lamp.state === 3) direct[n * 3 + 1] += e;
          if (lamp.unsteady) direct[n * 3 + 2] += e;
        }
      }
    }
    let a = direct, b = new Float32Array(a.length), spare = new Float32Array(a.length);
    // Probe 0 is the void: a chain through a wall ends there and stays.
    // Four links per probe, west, east, north, south.
    const count = samples.length, chains = [];
    for (const hop of [1, 2, 4]) {
      const half = chains[hop >> 1], chain = chains[hop] = new Int32Array(count * 4);
      for (let i = 1, k = 4; i < count; i++, k += 4) {
        if (half) {
          for (let d = 0; d < 4; d++) chain[k + d] = half[half[k + d] * 4 + d];
        } else {
          const s = samples[i];
          chain[k] = s.west; chain[k + 1] = s.east; chain[k + 2] = s.north; chain[k + 3] = s.south;
        }
      }
    }
    // Probes are stored row by row. Each pass can drop the rows whose light
    // no longer reaches a texel.
    const rows = new Int32Array(depth + 1);
    for (let i = 1, j = 0; j <= depth; j++) {
      while (i < count && samples[i].p < j * width) i++;
      rows[j] = i;
    }
    let left = pad;
    for (const hop of hops) {
      left -= hop;
      const chain = chains[hop], first = rows[pad - left], last = rows[depth - pad + left];
      for (let i = first; i < last; i++) {
        const w = 3 * chain[4 * i], e = 3 * chain[4 * i + 1], n = 3 * chain[4 * i + 2], h = 3 * chain[4 * i + 3];
        const divisor = 1 / (2 + !!w + !!e + !!n + !!h);
        for (let c = 0; c < 3; c++) {
          const k = 3 * i + c;
          b[k] = (2 * a[k] + a[w + c] + a[e + c] + a[n + c] + a[h + c]) * divisor;
        }
      }
      // Jacobi (read only the previous pass): a rim is a half-metre hop,
      // never longer than the pass it shares. The patch and shared-border
      // aprons still cover every possible light path.
      for (const link of rims) {
        for (let c = 0; c < 3; c++) {
          const i = link.a + c, j = link.b + c;
          b[i] += link.gain * (a[j] - b[i]);
          b[j] += link.gain * (a[i] - b[j]);
        }
      }
      const tmp = a === direct ? spare : a;
      a = b; b = tmp;
    }
    for (let i = 3; i < a.length; i++) a[i] = .23 * direct[i] + .61 * a[i];
    return a;
  }

  function pack(keys, band, rect, samples, head, energy, width) {
    const size = rect.w * rect.h * 4, offsets = [0, -1, 1, -width, width];
    return keys.map(key => {
      const map = new Uint8Array(size), ceil = new Uint8Array(size), base = band * 28;
      const y0 = key * 3 - 1.5 - base, y1 = y0 + 3;
      for (let j = 0, k = 0; j < rect.h; j++) for (let i = 0; i < rect.w; i++, k += 4) {
        const p = (j + pad) * width + i + pad;
        let id = 0, dist = Infinity;
        // Keep the exact level under this texel if present. Otherwise
        // extend by one texel for filtered wall reads. Compare in half
        // levels, preserving the centre, west, east, north, south tie order.
        for (let h = 0; h < offsets.length && dist > 0; h++) {
          for (let n = head[p + offsets[h]]; n; n = samples[n].next) {
            const d = 2 * Math.abs(samples[n].key - key) + (h ? 1 : 0);
            if (d < dist) { dist = d; id = n; }
          }
        }
        if (!id) continue;
        const s = samples[id], e = energy[id * 3], tint = energy[id * 3 + 1];
        const contact = s.west && s.east && s.north && s.south ? 1 : .82 + .18 * .25 / .53;
        const scale = 127.5 * contact;
        map[k] = byte(scale * exposure(e - .10 * tint));
        map[k + 1] = byte(scale * exposure(e + .01 * tint));
        map[k + 2] = byte(scale * exposure(e + .12 * tint));
        map[k + 3] = e ? byte(255 * energy[id * 3 + 2] / e) : 0;
        ceil[k] = byte(255 * s.halo); ceil[k + 1] = s.halo ? byte(255 * s.pulse / s.halo) : 0;
        ceil[k + 2] = byte((s.floor - base + 10) * 5); ceil[k + 3] = byte((s.roof - base + 10) * 5);
      }
      return { y0, y1, map, ceil };
    });
  }

  function bake(world, tx, tz, band = 0, rev = 0, killed = world.darkLamps, dirty) {
    const t = world.tile(tx, tz, band, rev), keys = Lights.levels(t), fixtures = Lights.tile(world, t);
    const lamps = new Float32Array(fixtures.length * 8), ids = [];
    for (const l of fixtures) {
      const off = killed?.has(l.id);
      lamps.set([(l.x - tx * 32000) / 1000, (l.y - band * 28000) / 1000, (l.z - tz * 32000) / 1000,
        l.w / 1000, l.h / 1000, off ? 0 : l.intensity, off ? 0 : l.state, off ? 0 : l.unsteady], ids.length * 8);
      ids.push(l.id);
    }
    if (!keys.length) return { levels: [], lamps, ids };
    const rect = dirty || { x: 0, z: 0, w: N, h: N };
    const width = rect.w + pad * 2, depth = rect.h + pad * 2;
    const x0 = t.x0 - 1 + (rect.x - pad) * 2 - 32, z0 = t.z0 - 1 + (rect.z - pad) * 2 - 32;
    const g = field(world, band, x0, z0, width * 2 + 64, depth * 2 + 64, killed);
    const { samples, head, rims } = probes(g, band, width, depth);
    const energy = irradiance(g, width, depth, samples, head, rims);
    return { levels: pack(keys, band, rect, samples, head, energy, width), lamps, ids };
  }
  return { bake };
});
