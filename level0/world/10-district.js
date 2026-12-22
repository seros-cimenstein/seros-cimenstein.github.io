/* Horizontal planning helpers. Rectangles are absolute, half-open q. Keep
   a short list of builder operations, not a second copy of every column: a
   shaft can replay the ordinary plan into any band without re-rolling it. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./01-base.js') : root.WorldBase,
    node ? require('./03-spans.js') : root.WorldSpans,
    node ? require('./06-looks.js') : root.WorldLooks);
  root.WorldDistrict = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Base, S, Looks) {
  const rect = (x0, z0, x1, z1) => ({ x0, z0, x1, z1 });
  const width = r => r.x1 - r.x0, depth = r => r.z1 - r.z0;
  const area = r => width(r) * depth(r);
  const grow = (r, d) => rect(r.x0 - d, r.z0 - d, r.x1 + d, r.z1 + d);
  const overlap = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
  const contains = (a, b) => a.x0 <= b.x0 && a.x1 >= b.x1 && a.z0 <= b.z0 && a.z1 >= b.z1;
  const middle = r => ({ x: Math.floor((r.x0 + r.x1) / 2), z: Math.floor((r.z0 + r.z1) / 2) });
  const even = n => 2 * Math.floor(n / 2);

  // u along a face, v perpendicular to it. +v points in the given direction.
  function frame(x, z, side, sign = 1) {
    const dx = side.endsWith('x'), normal = side[0] === '+' ? 1 : -1;
    const at = (u, v) => dx ? { x: x + normal * v, z: z + sign * u } : { x: x + sign * u, z: z + normal * v };
    function box(u0, v0, u1, v1) {
      const a = at(u0, v0), b = at(u1, v1);
      return rect(Math.min(a.x, b.x), Math.min(a.z, b.z), Math.max(a.x, b.x), Math.max(a.z, b.z));
    }
    return { at, box };
  }
  const opposite = side => (side[0] === '+' ? '-' : '+') + side[1];
  const sides = ['-x', '+x', '-z', '+z'];

  // Find wall mouths in the *finished* air, including recesses, district
  // gates, and accidental gaps between aligned wall ends. A jamb has two
  // solid columns of depth and an exposed face. A pair needs an unbroken
  // apron; a step across open floor or between parallel walls isn't one.
  function mouths(t, visit) {
    const { columns: c, x0, x1, z0, z1 } = t, w = x1 - x0;
    function face(x, z, k, du, dv, limit) {
      // Exactly one side of the jamb must be open. Only that orientation
      // can qualify; a second walk in the opposite direction cannot.
      if (c[k - 2 * du]) return;
      if (c[k - du + dv]) {
        if (c[k - du - dv]) return;
        dv = -dv;
      } else if (!c[k - du - dv]) return;
      let n = 0;
      while (n < limit && c[k + n * du]) {
        if (!c[k + n * du - dv] || !c[k + n * du + dv]) return;
        n++;
      }
      const end = k + n * du;
      if (n < 3 || n === limit || c[end + dv] || !c[end - dv] || c[end + du]) return;
      visit(x, z, k, du, dv, n);
    }
    // One call per row. V8 enters a long inner loop half-way through the
    // function, and drops that compiled code again at the end of each row.
    function row(c, w, z) {
      const start = (z - z0) * w, end = start + w - 1;
      for (let k = start + 1, before = c[start]; k < end; k++) {
        const here = c[k];
        if (here) {
          if (!c[k - w]) face(x0 + k - start, z, k, w, 1, z1 - z);
          if (!before) face(x0 + k - start, z, k, 1, w, w - k + start);
        }
        before = here;
      }
    }
    for (let z = z0 + 1; z < z1 - 1; z++) row(c, w, z);
  }

  // Run the room's ceiling out past its jambs. Test the neighbouring
  // stack before cutting: a deck takes precedence over an upward step.
  // Preserve the floor, room and other storeys under each changed tile.
  function landings(b, t, { openings, gates, section }, settled = -1) {
    const { columns, offsets, planes } = t, w = width(t);
    const height = i => planes[6 * i + 2];
    const levels = new Float64Array(planes.length / 6);
    for (let i = 0; i < levels.length; i++) levels[i] = planes[6 * i + 3] || planes[6 * i + 4] ? NaN : height(i);
    const flat = i => !Number.isNaN(levels[i]);
    const px = k => t.x0 + k % w, pz = k => t.z0 + Math.floor(k / w);
    const elevation = (k, i) => flat(i) ? levels[i] : 1000 * S.height(t, i, (px(k) + .5) / 4, (pz(k) + .5) / 4);
    // The mouths can touch thousands of columns, but usually one storey
    // per column. Keep a direct index to its short list of participating
    // spans. The array still visits them in first-encounter order.
    const first = new Uint32Array(columns.length), stack = [], aprons = [], fixed = new Set();
    // Keep the advertised head of every fitted opening, including a
    // change of carpet with no wall. Adapt the adjoining room instead.
    for (const { kind, rect: r, y, height } of openings) {
      if (!['wallEnd', 'broad', 'door', 'pair', 'row', 'throat', 'narrowLane', 'dogleg', 'lowSide', 'squeeze', 'finish'].includes(kind)) continue;
      for (let z = r.z0; z < r.z1; z++) for (let x = r.x0; x < r.x1; x++) {
        const k = (z - t.z0) * w + x - t.x0;
        const j = level(k, y);
        if (j != null && elevation(k, t.ceiling[j]) === y + height) fixed.add(k + columns.length * (j - offsets[columns[k]]));
      }
    }
    // A gate is owned by two plans. Keep its agreed ceiling when an
    // oblique avenue drops lower on just one side of the dividing line.
    for (const g of gates) {
      const { box } = frame(g.x, g.z, opposite(g.side));
      const r = box(-g.width / 2, 0, g.width / 2, 4);
      if (!section.spaces.some(s => s.floor === 'terraced' && overlap(s.rect, r))) continue;
      for (let z = r.z0; z < r.z1; z++) for (let x = r.x0; x < r.x1; x++) {
        const k = (z - t.z0) * w + x - t.x0, i = level(k, g.y);
        if (i != null && height(t.ceiling[i]) === g.y + g.height) fixed.add(k + columns.length * (i - offsets[columns[k]]));
      }
    }
    // Two nearby openings may share a landing or meet at right angles.
    // Resolve the plane once per connected set of crossing columns, not
    // in scan order (last-writer wins can leave a strip at the other lip).
    function root(a) {
      while (a.parent) {
        if (a.parent.parent) a.parent = a.parent.parent;
        a = a.parent;
      }
      return a;
    }
    function group(k, i, create = true) {
      const next = first[k];
      for (let id = next; id; id = stack[id - 1].next) {
        const a = stack[id - 1];
        if (a.i === i) return root(a);
      }
      if (!create) return;
      const key = k + columns.length * (i - offsets[columns[k]]);
      const top = i + 1 < offsets[columns[k] + 1] ? height(t.floor[i + 1]) - 400 : Infinity;
      const a = { k, i, top, head: Math.round(elevation(k, t.ceiling[i])), plane: t.ceiling[i],
        fixed: fixed.has(key), next, parent: null };
      first[k] = stack.push(a);
      return a;
    }
    function join(a, b) {
      if (a === b) return;
      b.parent = a;
      a.top = Math.min(a.top, b.top);
      if (b.fixed || a.head > a.top || !flat(a.plane) && flat(b.plane) && b.head <= a.top) {
        a.head = b.head; a.plane = b.plane;
      }
      a.fixed ||= b.fixed;
    }
    function level(k, y) {
      const id = columns[k];
      for (let i = offsets[id]; i < offsets[id + 1]; i++) {
        const f = elevation(k, t.floor[i]);
        if (Math.abs(f - y) <= 350 && elevation(k, t.ceiling[i]) - Math.max(f, y) >= 1150) return i;
      }
    }
    // A broad room can face a metre-wide opening across just one metre
    // of carpet, or join it at right angles. Reserve the approach first
    // so a competing apron can't end in the middle of the thin wall.
    const faces = [], setbacks = new Set();
    mouths(t, (x, z, start, du, dv, n) => {
      faces.push({ start, du, dv, n });
      if (n > 4) return;
      for (let u = 0; u < n; u++) for (let d = 1; d <= 4; d++) {
        const k = start + u * du - d * dv;
        if (!columns[k] || Math.abs(px(k) - px(start + u * du)) > d) break;
        setbacks.add(k);
      }
    });
    function cross({ start, du, dv, n }) {
      const deep = !columns[start - du + 3 * dv] && !columns[start + n * du + 3 * dv];
      for (let u = 0; u < n; u++) {
        const k = start + u * du, id = columns[k];
        for (let i = offsets[id]; i < offsets[id + 1]; i++) {
          const y = elevation(k, t.floor[i]), head = elevation(k, t.ceiling[i]);
          if (head - y < 1150 || Math.abs(y) < settled) continue;
          // Identical flat stacks share both the level and the ceiling.
          const uniform = flat(t.floor[i]) && flat(t.ceiling[i]);
          if (!(uniform && columns[k + dv] === id) && level(k + dv, y) == null) continue;
          const j = uniform && columns[k - dv] === id ? i : level(k - dv, y);
          if (j == null) continue;
          const a = group(k, i), other = group(k - dv, j);
          // In a narrow, deep recess take the room ceiling into the
          // pocket instead of planting a downstand in the open field.
          // Set a shallow ceiling drop back into the room. Don't cut
          // into a crouch passage or project a tall hall through a slot.
          const shallow = head - y >= 1700 && Math.abs(head - other.head) <= 500;
          const inward = (n <= 8 ? deep : shallow && setbacks.has(k - dv)) &&
            !a.fixed && other.head <= a.top && other.head - y >= 1700 && flat(other.plane);
          if (inward) join(other, a);
          else join(a, other);
          if (elevation(k - dv, t.ceiling[j]) !== head) {
            const outside = group(k, i).head === head;
            aprons.push(outside ? { k, i, y, dv } : { k: k - dv, i: j, y, dv: -dv });
          }
        }
      }
    }
    for (const f of faces) cross(f);
    // Give a landing up to a metre of depth, stopping at another opening,
    // a stair or the next storey. Never cut into a slab to gain height.
    for (const { k, i, y, dv } of aprons) {
      for (let d = 2; d <= 4; d++) {
        const q = k - d * dv;
        if (q < 0 || q >= columns.length || Math.abs(px(q) - px(k)) > d) break;
        const j = level(q, y);
        if (j == null || !flat(t.ceiling[j])) break;
        const a = group(k, i), other = group(q, j);
        if (other.fixed || other.top < a.head || a.head - elevation(q, t.floor[j]) < 1200) break;
        if (other.plane !== t.ceiling[j] && other.head < a.head) break;
        join(a, other);
      }
    }
    // A shoulder between two crossing aprons needs two q of thickness.
    // Share the lower lid across a narrow return. When extending a high
    // ceiling, remove the last sliver of its old soffit too.
    function adjacent(k, y) {
      const i = level(k, y);
      if (i == null) return;
      const head = group(k, i, false)?.head ?? elevation(k, t.ceiling[i]);
      return { k, i, head };
    }
    function shoulder(entry) {
      const { k, i } = entry, a = root(entry);
      if (a.plane === t.ceiling[i]) return;
      const old = elevation(k, t.ceiling[i]);
      const y = elevation(k, t.floor[i]);
      for (const step of [1, w]) {
        const left = adjacent(k - step, y), right = adjacent(k + step, y);
        if (left && right && Math.min(left.head, right.head) > a.head) {
          for (const next of [left, right]) {
            const other = group(next.k, next.i);
            if (other.fixed || a.head - elevation(next.k, t.floor[next.i]) < 1200) continue;
            join(a, other);
            break;
          }
        } else if (a.head > old) {
          for (const d of [-step, step]) {
            const q = adjacent(k + d, y), beyond = adjacent(k + 2 * d, y);
            if (!q) continue;
            // A tall cut can meet an upper floor on the other side of
            // the old soffit. The sliver is exposed even though the two
            // floors cannot be crossed in a single step.
            if (!beyond) {
              const id = columns[k + 2 * d];
              for (let j = offsets[id]; j < offsets[id + 1]; j++) {
                const floor = elevation(k + 2 * d, t.floor[j]);
                if (floor <= q.head || Math.min(a.head, elevation(k + 2 * d, t.ceiling[j])) - floor < 1200) continue;
                const other = group(q.k, q.i);
                if (!other.fixed && a.head <= other.top) join(a, other);
              }
              continue;
            }
            if (q.head >= Math.min(a.head, beyond.head)) continue;
            const other = group(q.k, q.i);
            if (!other.fixed && a.head <= other.top) join(a, other);
          }
        }
      }
    }
    for (const entry of stack) shoulder(entry);
    for (const entry of stack) {
      const { k, i } = entry, { head: target, plane } = root(entry), old = height(t.ceiling[i]);
      if (plane === t.ceiling[i] || target === old && flat(t.ceiling[i])) continue;
      if (!flat(t.ceiling[i])) {
        const x = px(k), z = pz(k), patch = rect(x, z, x + 1, z + 1);
        const base = Math.ceil(elevation(k, t.floor[i])) + 500;
        const oldRoof = Array.from(t.planes.subarray(6 * t.ceiling[i], 6 * t.ceiling[i] + 6));
        b.solid(patch, base, oldRoof);
        b.carve(patch, base, target, t.zone[i]);
      } else b.lid(k, old, target, t.zone[i]);
    }
  }

  // A continuous field shared by all regions, not a colour per cell.
  // Project onto a seeded direction and fold between successive sparse
  // and dense wings one to two districts apart. Small local variation
  // keeps two neighbours on the same contour from being exact copies.
  function density(seed, x, z, precincts) {
    const draw = Base.rng(seed, 'crowding.gradient', 0, 0);
    const major = draw(6, 10), minor = draw(2, 6) * (draw(0, 1) ? -1 : 1);
    const run = draw(740, 920) * major;
    const q = (draw(0, 1) ? major * x + minor * z : major * z + minor * x) + draw(0, 2 * run);
    const t = q - Math.floor(q / (2 * run)) * 2 * run;
    // Broaden the two extremes, not the transition between them. A wing
    // can stay almost empty on both sides of a district boundary.
    const slope = Math.abs(t - run);
    let value = Math.round(135 * slope / run) - 17;
    for (const r of precincts) {
      const dx = Math.max(r.x0 - x, x - r.x1, 0), dz = Math.max(r.z0 - z, z - r.z1, 0);
      const distance = Math.max(dx, dz) + Math.floor(Math.min(dx, dz) / 2);
      value = Math.max(value, 82 - Math.round(distance * 82 / 440));
    }
    value += Base.rng(seed, 'crowding.local', x, z)(-7, 7);
    return Math.max(0, Math.min(100, value));
  }

  const kinds = ['openField', 'lanes', 'splitLevel', 'spine', 'comb', 'pillarGrid'];
  function start(seed, region, cell, rerolls) {
    const { x, z, index, bounds, strips, gates } = cell;
    // Boundary contracts are reserved at region time. Re-rolling the
    // interior must not move their setbacks, bearings or port aprons.
    const fixed = layer => Base.rng(seed, layer, x, z);
    const stream = layer => Base.rng(seed, layer, x, z, rerolls);
    const draw = stream('district.form'), first = Base.rng(seed, 'district.kind', x, z)(0, 99);
    const home = region.home && overlap(bounds, region.home.bounds) ? region.home : null;
    // A major structure already occupies this district's largest clear
    // rectangle. Do not promise a second long hall in its approach skirt.
    const great = index === region.site.district;
    const initial = home || first < 54 ? 0 : first < 64 ? 1 : first < 73 ? 2 :
      great ? 1 : first < 83 ? 3 : first < 92 ? 4 : 5;
    const typology = kinds[(initial + rerolls) % (great || home ? 3 : kinds.length)];
    const crowding = density(seed, x, z, region.precincts);
    // The avenues were laid out as one building. Their ordinary wings
    // share a level; the sunken and raised wings cut across that datum.
    const datum = region.lanes.some(l => overlap(l.rect, bounds)) ? 0 : draw(-3, 3) * 50;
    const load = crowding < 50 ? (5 + crowding / 2) / 100 : (85 + 2.5 * (crowding - 50)) / 100;
    const event = cell.event, calm = event !== 'shift';
    const section = { band: cell.band, calm, target: draw(38, 48) + Math.floor(crowding / 9),
      spaces: [], oddities: [] };
    const graph = { nodes: [], links: [] };
    const look = Looks.of(cell);
    const info = { index, bounds, strips, tabs: cell.tabs, merged: cell.merged, typology, event, crowding, datum,
      look: look.id, widenQ: cell.widenQ, prisms: [],
      storeys: { min: 0, max: 0 }, section, gates, graph, structures: [], joins: [], waysBack: [],
      openings: [], series: [], grammars: [], rerolls };
    const zones = [], ops = [], taken = [], mask = [], walls = [], upper = [], wings = [], crossings = [];
    const setback = fixed('district.setback')(1, 3) * 2;
    const pads = strips.map(s => grow(s, -setback));
    pads.push(rect(Math.max(pads[0].x0, pads[1].x0), pads[0].z1,
      Math.min(pads[0].x1, pads[1].x1), pads[1].z0));
    let tileX = (region.wideTiles ? draw(11, 12) : draw(9, 10)) * 100, tileZ = draw(10, 13) * 100;
    if (look.id) tileX = tileZ = look.tileQ * 250;
    const offsetX = draw(0, tileX - 1), offsetZ = draw(0, tileZ - 1);
    function zone(r, room, floor = 0, clear = 2600, gridQ = 0, level = datum) {
      const id = zones.length;
      const grid = gridQ ? { tileX: gridQ * 250, tileZ: gridQ * 250, offsetX: 0, offsetZ: 0 } :
        { tileX, tileZ, offsetX, offsetZ };
      zones.push({ datum: level, ...grid, circuit: id, room: room ?? id + 1,
        volume: Math.round(area(r) * clear / 16000), floor });
      return id;
    }
    // Hang the ceiling from the middle of a narrow room, so that a whole
    // cell, and with it a light, fits between its walls.
    function centre(r, id) {
      const z = zones[id], shift = (a, b, tile) => ((a + b) * 125 - tile / 2) % tile;
      z.offsetX = (shift(r.x0, r.x1, z.tileX) + z.tileX) % z.tileX;
      z.offsetZ = (shift(r.z0, r.z1, z.tileZ) + z.tileZ) % z.tileZ;
      return id;
    }
    const common = zone(bounds);
    function air(r, floor = datum, ceiling = datum + 2600, id = common) {
      ops.push(b => b.carve(r, floor, ceiling, id));
    }
    function close(r) { ops.push(b => b.solid(r)); }
    function wall(r) { walls.push(r); mask.push([r, 0]); }
    function floor(r, id = common, y = datum) { air(r, y, y + 2600, id); mask.push([r, 1]); }
    const insets = cell.tabs.filter(t => t.inset).map(t => grow(t, setback));
    const [north, south, join] = pads;
    const insetStart = Math.min(...insets.map(a => a.z0));
    function inside(r) {
      if (r.z0 < north.z0 || r.z1 > south.z1 || (home && overlap(r, home.bounds))) return false;
      // The connecting strip is exactly the intersection of the two
      // horizontal ranges. A patch touching it must fit both pads.
      const both = join.z0 < r.z1 && join.z1 > r.z0;
      if ((both || north.z0 < r.z1 && north.z1 > r.z0) && (r.x0 < north.x0 || r.x1 > north.x1)) return false;
      if ((both || south.z0 < r.z1 && south.z1 > r.z0) && (r.x0 < south.x0 || r.x1 > south.x1)) return false;
      if (r.z1 > insetStart) for (const inset of insets) if (overlap(inset, r)) return false;
      return true;
    }
    // Layout probes thousands of small patches. Index the append-only
    // stretches in 8 m bins; reset after removing temporary reservations.
    const pitch = 32, cols = Math.ceil(width(bounds) / pitch);
    let bins, indexed = 0;
    function indexReservations() { bins = []; indexed = 0; }
    function bin(r, insert) {
      const x0 = Math.floor((r.x0 - bounds.x0) / pitch), z0 = Math.floor((r.z0 - bounds.z0) / pitch);
      const x1 = (r.x1 - bounds.x0) / pitch, z1 = (r.z1 - bounds.z0) / pitch;
      for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) {
        const k = z * cols + x;
        if (insert) (bins[k] ??= []).push(r);
        else if (bins[k]) for (const a of bins[k]) if (overlap(a, r)) return true;
      }
      return false;
    }
    function free(r) {
      if (bins) {
        while (indexed < taken.length) bin(taken[indexed++], true);
        return !bin(r, false);
      }
      for (let i = 0; i < taken.length; i++) if (overlap(taken[i], r)) return false;
      return true;
    }
    // Two rooms may borrow the same stretch of carpet for their long
    // views. A sight line is never permission to cut through a mass.
    const open = new Set(region.lanes.map(a => a.rect));
    const clear = r => inside(r) && !taken.some(a => overlap(a, r) && !open.has(a));
    // Most placement attempts fail. Only allocate the returned rectangle
    // on success; neither containment nor overlap retains the probe.
    const probe = rect(0, 0, 0, 0);
    function available(x0, z0, x1, z1, space) {
      probe.x0 = x0 - space; probe.x1 = x1 + space;
      probe.z0 = z0 - space; probe.z1 = z1 + space;
      return inside(probe) && free(probe);
    }
    function fits(r, space = 6) {
      return available(r.x0, r.z0, r.x1, r.z1, space);
    }
    function place(draw, w, d, space = 6, tries = 20) {
      const minX = bounds.x0 + setback + space, maxX = bounds.x1 - setback - space - w;
      const minZ = bounds.z0 + setback + space, maxZ = bounds.z1 - setback - space - d;
      if (minX > maxX || minZ > maxZ) return null;
      for (let i = 0; i < tries; i++) {
        const left = even(draw(minX, maxX)), top = even(draw(minZ, maxZ));
        if (available(left, top, left + w, top + d, space)) return rect(left, top, left + w, top + d);
      }
      return null;
    }
    // Give the long view an actual choice of direction. Leave a broad
    // crossing part-way along the sight strip before placing the field
    // of cores and posts. A branch cannot borrow space from a gallery.
    function branch(t, sight) {
      const c = middle(t.reveal), axis = t.side[1];
      c[axis] = t.reveal[axis + (t.side[0] === '-' ? '0' : '1')];
      const { box } = frame(c.x, c.z, t.side);
      const draw = fixed('junction.' + c.x + '.' + c.z);
      const radius = draw(9, 15) * 2, dim = draw(5, 10) * 2;
      const start = draw(39, 51) * 2;
      for (let v = start; v >= 46; v -= 6) {
        for (const u of [0, -radius + 4, radius - 4]) {
          const crossing = box(u - radius, v, u + radius, v + dim);
          if (!inside(crossing) || taken.some(a => a !== sight && overlap(a, crossing))) continue;
          taken.push(crossing); open.add(crossing);
          t.junction = box(-4, v, 4, v + dim);
          return;
        }
      }
    }
    function node(role, r, level = 0, more = {}) {
      const id = graph.nodes.length, centre = middle(r);
      graph.nodes.push({ id, role, rect: r, level, ...centre, ...more });
      return id;
    }
    function link(from, to, kind = 'open', pos = graph.nodes[to]) {
      graph.links.push({ from, to, kind, x: pos.x, z: pos.z });
    }
    function storey(level) {
      info.storeys.min = Math.min(info.storeys.min, level);
      info.storeys.max = Math.max(info.storeys.max, level);
    }
    // Slits are the last cuts. Inspect the complete solid first: only
    // uncarved columns can be pierced. Leave a 0.5 m jamb on either side
    // of a short wall or post; never cut a stair, gallery or the home block.
    function windows(b, volume) {
      const protectedRects = info.structures.map(s => s.rect);
      if (info.overlook) protectedRects.push(info.overlook.gallery);
      if (info.lesser) protectedRects.push(info.lesser.rect);
      if (info.form) protectedRects.push(info.form.rect);
      for (const { pts } of info.prisms) {
        const xs = pts.map(a => a[0]), zs = pts.map(a => a[1]);
        protectedRects.push(grow(rect(Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)), 4));
      }
      for (const { route } of crossings) protectedRects.push(route.core);
      if (home) protectedRects.push(home.bounds, ...home.waysOut.map(g => g.turn.core));
      for (const { rect: r, axis, sill, head } of region.vistas) {
        // A slot along every sight band is a pattern, not a glimpse. One
        // band in four keeps its slots, through every wall it crosses.
        if (!overlap(bounds, r) || Base.rng(seed, 'vista.slots', r.x0, r.z0)(0, 3)) continue;
        const u = axis === 'x' ? 'z' : 'x';
        const lo = Math.max(bounds[u + '0'], r[u + '0']);
        const hi = Math.min(bounds[u + '1'], r[u + '1']);
        const begin = Math.max(bounds[axis + '0'], r[axis + '0']);
        const end = Math.min(bounds[axis + '1'], r[axis + '1']);
        const step = axis === 'x' ? width(bounds) : 1;
        const origin = bounds[u + '0'], base = bounds[axis + '0'];
        function slot(v) {
          const i = (v - base) * (axis === 'x' ? 1 : width(bounds));
          let start;
          for (let q = lo; q <= hi; q++) {
            if (q < hi && !volume.columns[i + (q - origin) * step]) start ??= q;
            else if (start != null) {
              if (q - start >= 8) {
                const slit = { [axis + '0']: v, [axis + '1']: v + 1, [u + '0']: start + 2, [u + '1']: q - 2 };
                if (!protectedRects.some(a => overlap(slit, a))) b.carve(slit, sill, head, common);
              }
              start = null;
            }
          }
        }
        for (let v = begin; v < end; v++) slot(v);
      }
    }
    function build(band) {
      const b = S.build(bounds);
      for (const z of zones) b.zone(z);
      for (const op of ops) op(b, band);
      for (const r of walls) b.solid(r);
      if (home) b.solid(home.bounds);
      if (region.vistas.some(v => overlap(v.rect, bounds))) windows(b, b.pack());
      for (const op of upper) op(b, band);
      landings(b, b.view(), info);
      if (wings.length) {
        // Align the ground-floor mouths before adding distant wings.
        // Then pick up all newly exposed faces, including the shaft
        // doorways, against the finished stack. The faces near the ground
        // must come out alike in every band, so add the same wings first
        // and let those of another band move only the storeys they are on.
        for (const op of wings) op(b, 0);
        landings(b, b.view(), info);
        if (band) {
          for (const op of wings) op(b, band);
          landings(b, b.view(), info, 14000);
        }
      }
      return b.pack(region, cell);
    }
    return { seed, cell, region, info, look, stream, fixed, load, home, pads, setback, taken, ops, mask, walls, upper, wings, reveals: [], crossings,
      zone, centre, common, air, close, wall, floor, free, indexReservations, open, clear, inside, fits, place, branch, node, link, storey, build };
  }

  // Conservative plan check: treat every structure and join as solid, so
  // even without using them the ordinary floor and all gates must connect.
  // A 2x2 sample square is a metre wide. Flood its possible placements, not
  // just its centre, to reject a plan connected only by a crack.
  function connected({ info: { bounds, gates }, mask, home }) {
    const w = width(bounds) / 2 + 3, d = depth(bounds) / 2 + 3;
    const grid = new Uint8Array(w * d);
    function paint(r, value) {
      const x = Math.max(1, 1 + Math.floor((r.x0 - bounds.x0) / 2));
      const end = Math.min(w - 2, 1 + Math.ceil((r.x1 - bounds.x0) / 2));
      const last = Math.min(d - 2, 1 + Math.ceil((r.z1 - bounds.z0) / 2));
      for (let z = Math.max(1, 1 + Math.floor((r.z0 - bounds.z0) / 2)); z < last; z++) {
        grid.fill(value, z * w + x, z * w + end);
      }
    }
    for (const [r, value] of mask) paint(r, value);
    if (home) paint(home.bounds, 0);
    // Join whole horizontal runs, not cells. Two runs in successive rows
    // are one floor where they share a column.
    const roots = [];
    const root = a => { while (roots[a] !== a) a = roots[a] = roots[roots[a]]; return a; };
    let previous = [], runs = [], floors = 0;
    function row(z) {
      let j = 0;
      for (let i = z * w + 1, end = (z + 1) * w - 1; i < end; i++) {
        if (!(grid[i] & grid[i + 1] & grid[i + w] & grid[i + w + 1])) continue;
        const start = i, id = roots.push(roots.length) - 1;
        do i++; while (grid[i] & grid[i + 1] & grid[i + w] & grid[i + w + 1]);
        runs.push(start, i, id); floors++;
        while (j < previous.length && previous[j + 1] + w <= start) j += 3;
        for (let k = j; k < previous.length && previous[k] + w < i; k += 3) {
          const a = root(previous[k + 2]), b = root(id);
          if (a !== b) { roots[a] = b; floors--; }
        }
      }
      [previous, runs] = [runs, previous]; runs.length = 0;
    }
    for (let z = 1; z < d - 1; z++) row(z);
    return floors === 1 && gates.length > 0;
  }
  return { rect, width, depth, area, grow, overlap, contains, middle, even, frame, opposite, sides, kinds, start, connected };
});
