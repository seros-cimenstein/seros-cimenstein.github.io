/* Building scale, in quarter metres. A district has two interlocking strips.
   Shared edges are independent of which district (or region) was asked first. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./01-base.js') : root.WorldBase,
    node ? require('../../shared/arch.js') : root.Arch);
  root.WorldRegions = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function ({ REGION, rng, snap, hash }, { level0 }) {
  const pitch = REGION / 4;
  const regionIndex = (q) => Math.floor((q + REGION / 2) / REGION);
  const centre = (a, b) => 2 * Math.floor((a + b) / 4);

  // depthAt on storey zero is Arch's coreDepth. Include the depth-3 collar.
  function homeBlock() {
    const size = snap(level0.CS);
    let x0 = 0, x1 = 1, z0 = 0, z1 = 1;
    while (level0.depthAt(x0 - 1, 0) <= 3) x0--;
    while (level0.depthAt(x1, 0) <= 3) x1++;
    while (level0.depthAt(0, z0 - 1) <= 3) z0--;
    while (level0.depthAt(0, z1) <= 3) z1++;
    return { x0: x0 * size, z0: z0 * size, x1: x1 * size, z1: z1 * size };
  }
  const block = homeBlock();

  // Deal a seeded permutation through each row. Adjacent rows have
  // opposite parity, so neither a horizontal nor a vertical neighbour
  // can have the same great room. A neighbouring site needs no recursion.
  function great(seed, rx, rz) {
    const deck = ['stairHall', 'lowPlaza', 'mainChamber', 'court', 'enclosures', 'chasm'];
    const draw = rng(seed, 'region.great', 0, 0);
    for (let i = deck.length - 1; i; i--) {
      const j = draw(0, i);
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    const shift = (rz & 1) + 2 * (hash(seed, 'region.great.row', 0, rz) % 3);
    return deck[((rx + shift) % deck.length + deck.length) % deck.length];
  }

  // Bisect jittered seed points, then let the dividing line jog part way
  // through each row. Half-metre alignment protects the ends of short walls.
  function layout(seed, rx, rz) {
    const x = rx * REGION, z = rz * REGION, half = REGION / 2;
    const bounds = { x0: x - half, z0: z - half, x1: x + half, z1: z + half };
    const draw = rng(seed, 'region.districts', rx, rz);
    const home = rx === 0 && rz === 0 ? { bounds: block, waysOut: [] } : null;
    function cuts(origin) {
      const p = [0, 1, 2, 3].map(i => origin + i * pitch + pitch / 2 + draw(-79, 79) * 2);
      const xs = [origin];
      for (let i = 1; i < 4; i++) {
        const low = Math.max(xs[i - 1] + 328, origin + REGION - (4 - i) * 640);
        const high = Math.min(xs[i - 1] + 640, origin + REGION - (4 - i) * 328);
        xs.push(Math.max(low, Math.min(high, centre(p[i - 1], p[i]))));
      }
      return [...xs, origin + REGION];
    }
    const districts = [], strips = [];
    const zs = cuts(bounds.z0);
    if (home) {
      zs[1] = -draw(185, 277) * 2; zs[2] = draw(2, 33) * 2; zs[3] = draw(217, 280) * 2;
    }
    const place = rng(seed, home ? 'home.landmark' : 'region.site', rx, rz);
    // The two rows outside the collar can join across an entire bay:
    // one long hall and its approaches, not two square compounds.
    const row = home ? 3 * place(0, 1) : place(0, 3);
    const ribs = rng(seed, 'region.ribs', rx, rz);
    const col = home ? (ribs(0, 2) ? place(2, 3) : 1) : place(0, 3);
    const pair = place(0, 2) ? (home ? (col === 1 ? 0 : 2) : Math.min(2, col)) : -1;
    const kind = great(seed, rx, rz);
    // The long approach runs along z from the collar. Keep the rhythm
    // across narrow halls tight, and let paired wings drift further apart
    // across their tall court. Low fields have the closest setting out.
    let dx = 68, dz = 68;
    if (home) {
      if (kind === 'lowPlaza' || kind === 'stairHall') dx = dz = 60;
      if (kind === 'court') { dx = 76; dz = 64; }
      if (kind === 'chasm' || pair < 0) { dx = 60; dz = 76; }
      if (kind === 'enclosures' && pair >= 0) {
        if (row) dx = dz = 76;
        else dz = 64;
      }
    }
    // Two compact lots share one uninterrupted 164–180 m floor. Either
    // outer strip may do this: a great hall need not be the only large
    // plate, but the inner collar must retain all its individual ways out.
    function paired(a, i, other) {
      const span = ribs(328, 360) * 2;
      let start = i === 0 ? 0 : i === 2 ? REGION - span : ribs(240, 296) * 2;
      if (other) start = Math.max(other[i + 2] - bounds.x0 - 720, Math.min(start, other[i] - bounds.x0 + 720 - span));
      a[i] = bounds.x0 + start;
      a[i + 1] = a[i] + ribs(164, span / 2 - 164) * 2;
      a[i + 2] = a[i] + span;
      if (i !== 1) {
        const j = i ? 1 : 3;
        a[j] = centre(a[j - 1], a[j + 1]) + ribs(-32, 32) * 2;
      }
    }
    let site;
    for (let j = 0; j < 4; j++) {
      const xs = cuts(bounds.x0), xs2 = xs.slice();
      for (let i = 1; i < 4; i++) {
        const left = Math.max(Math.max(xs[i - 1], xs2[i - 1]) + 328, xs[i + 1] - 720);
        const right = Math.min(Math.min(xs[i - 1], xs2[i - 1]) + 720, xs[i + 1] - 328);
        xs2[i] = Math.min(right, Math.max(left, xs[i] + draw(-54, 54) * 2));
      }
      // Keep the four home cells thick enough around the solid block.
      if (home && (j === 1 || j === 2)) {
        for (const a of [xs, xs2]) {
          a[1] = -draw(202, 263) * 2; a[2] = draw(10, 40) * 2; a[3] = draw(262, 280) * 2;
        }
      }
      const combine = j === row ? pair : home && (j === 1 || j === 2) ? -1 : ribs(-3, 2);
      if (combine >= 0) {
        paired(xs, combine);
        paired(xs2, combine, xs);
      }
      const mid = centre(zs[j], zs[j + 1]) + draw(-30, 30) * 2;
      const top = [], bottom = [];
      strips.push({ end: mid, cells: top }, { end: zs[j + 1], cells: bottom });
      for (let i = 0; i < 4;) {
        const next = i + (i === combine ? 2 : 1), index = districts.length;
        const a = { x0: xs[i], z0: zs[j], x1: xs[next], z1: mid, index };
        const b = { x0: xs2[i], z0: mid, x1: xs2[next], z1: zs[j + 1], index };
        top.push(a); bottom.push(b);
        const bounds = { x0: Math.min(a.x0, b.x0), x1: Math.max(a.x1, b.x1), z0: a.z0, z1: b.z1 };
        const core = { ...bounds, x0: Math.max(a.x0, b.x0), x1: Math.min(a.x1, b.x1) };
        const cx = centre(core.x0, core.x1), cz = centre(core.z0, core.z1);
        const merged = next === i + 2;
        districts.push({ x: cx + draw(-dx, dx) * 2, z: cz + draw(-dz, dz) * 2,
          bounds, core, strips: [a, b], tabs: [], index, column: i, row: j, merged, gates: [] });
        if (j === row && col >= i && col < next) {
          const slack = Math.floor(Math.min(core.x1 - core.x0, core.z1 - core.z0) / 2) - 156;
          const shift = Math.max(0, Math.floor(slack / 2));
          site = { x: cx + place(-shift, shift) * 2, z: cz + place(-shift, shift) * 2, district: index,
            kind };
          if (home) {
            // Leave the short side of a joined wing towards the collar.
            // Site and approach have to fit even at the far end of it.
            if (merged) site.x = cx + place(-34, 34) * 2;
            site.front = (site.z < 0 ? '+' : '-') + 'z';
          }
        }
        i = next;
      }
    }
    // Let a downstream wing reach back into the previous row. Its width
    // and shoulders belong to that overlap, not to the whole row. Express
    // the new mask as runs again: districtAt remains a small scan per tile.
    const rows = [];
    for (let j = 0; j < strips.length; j++) {
      const row = strips[j];
      if (!(j & 1) || j === strips.length - 1) { rows.push(row); continue; }
      const acrossHome = home && j === 3;
      const z1 = row.end, offsets = new Set(), projections = [];
      for (const old of row.cells) {
        const upper = districts[old.index];
        for (const next of strips[j + 1].cells) {
          const lower = districts[next.index];
          let lo = Math.max(old.x0, next.x0), hi = Math.min(old.x1, next.x1);
          if (acrossHome) {
            if (hi > block.x1) lo = Math.max(lo, block.x1 + 70);
            else hi = Math.min(hi, block.x0 - 70);
          }
          // Several independently deep shoulders rather than one long
          // rectangle with its original straight seam moved a few metres.
          // The great hall has 44 q of margin; leave room for its terraces.
          const great = upper.index === site.district;
          const cap = Math.min(great ? 20 : 92, z1 - upper.core.z0 - 328,
            720 - lower.bounds.z1 + z1, z1 - old.z0 - 28);
          if (hi - lo < 100 || cap < 16) continue;
          const offset = rng(seed, 'region.wings', lo, z1, hi);
          // Long unbroken returns, one broad shoulder or several
          // interlocks. Let whole lengths of seam disappear in the field.
          const style = offset(0, 4);
          if (!style) continue;
          let x0 = lo + offset(8, 13) * 2;
          while (hi - x0 >= 80) {
            const remaining = hi - x0;
            const x1 = style <= 2 || remaining < 210 ? hi - offset(8, 13) * 2 :
              x0 + offset(36, Math.min(80, remaining / 2 - 52)) * 2;
            const z0 = z1 - 2 * offset(Math.min(14, cap / 2), cap / 2);
            const tab = { x0, z0, x1, z1 };
            offsets.add(z0); projections.push({ ...tab, index: next.index, owner: old.index });
            upper.tabs.push({ ...tab, inset: true }); lower.tabs.push({ ...tab, inset: false });
            if (!great) upper.core.z1 = Math.min(upper.core.z1, z0);
            lower.bounds.z0 = Math.min(lower.bounds.z0, z0);
            x0 = x1 + offset(12, 26) * 2;
          }
        }
      }
      // Different wings end on different lines. Keep the original edge
      // rectangles intact for the gate pass: slicing an unrelated cell
      // here must not subdivide its shared aperture.
      let z0 = row.cells[0].z0;
      for (const end of [...offsets, z1].sort((a, b) => a - b)) {
        const cells = [];
        for (const old of row.cells) {
          let x0 = old.x0;
          for (const t of projections) if (t.owner === old.index && t.z0 <= z0) {
            cells.push({ x0, z0, x1: t.x0, z1: end, index: old.index },
              { x0: t.x0, z0, x1: t.x1, z1: end, index: t.index });
            x0 = t.x1;
          }
          cells.push({ x0, z0, x1: old.x1, z1: end, index: old.index });
        }
        rows.push({ end, cells }); z0 = end;
      }
    }
    // Rejoin vertically contiguous runs before pairing edges across regions.
    const edges = [], active = new Map();
    for (const row of rows) for (const c of row.cells) {
      const key = `${c.index},${c.x0},${c.x1}`;
      const old = active.get(key);
      if (old && old.z1 === c.z0) old.z1 = c.z1;
      else { const copy = { ...c }; active.set(key, copy); edges.push(copy); }
    }
    return { seed, rx, rz, bounds, districts, strips: rows, edges, site, home };
  }

  function districtRow(region, qz) {
    const rows = region.strips;
    let j = 0;
    while (j < rows.length - 1 && qz >= rows[j].end) j++;
    return rows[j].cells;
  }
  function districtAt(region, qx, qz) {
    const cells = districtRow(region, qz);
    let i = 0;
    while (i < cells.length - 1 && qx >= cells[i].x1) i++;
    return cells[i].index;
  }

  // An edge is named by its normal and its actual extent, not local cell IDs.
  // Split out any stretch in the reserved block before hashing the openings.
  function gates(seed, r, neighbour) {
    for (const a of r.edges) {
      for (const b of neighbour.edges) {
        if (r === neighbour && a.index === b.index) continue;
        if (a.x1 === b.x0) edge('x', '+', a.x1, Math.max(a.z0, b.z0), Math.min(a.z1, b.z1));
        if (a.x0 === b.x1) edge('x', '-', a.x0, Math.max(a.z0, b.z0), Math.min(a.z1, b.z1));
        if (a.z1 === b.z0) edge('z', '+', a.z1, Math.max(a.x0, b.x0), Math.min(a.x1, b.x1));
        if (a.z0 === b.z1) edge('z', '-', a.z0, Math.max(a.x0, b.x0), Math.min(a.x1, b.x1));
        function edge(axis, sign, line, start, end) {
          const across = axis === 'x' ? 'z' : 'x';
          if (r.home && line >= block[axis + '0'] && line <= block[axis + '1']) {
            open(start, Math.min(end, block[across + '0'])); open(Math.max(start, block[across + '1']), end);
          } else open(start, end);
          function open(lo, hi) {
            if (hi - lo < 48) return;
            const draw = rng(seed, 'edge.' + axis, line, lo, hi);
            const n = Math.max(1, Math.ceil((hi - lo) / draw(122, 210)));
            for (let k = 0; k < n; k++) {
              const left = lo + 2 * Math.floor((hi - lo) * k / (2 * n));
              const right = lo + 2 * Math.floor((hi - lo) * (k + 1) / (2 * n));
              const cap = Math.min(80, (right - left) / 2 - 8);
              const throat = draw(0, 2) !== 0;
              const width = throat ? draw(4, Math.min(7, Math.floor(cap / 2))) * 4 : 2 * draw(Math.max(16, Math.floor(cap / 2)), cap);
              const pos = left + draw(4, (right - left - width) / 2 - 4) * 2 + width / 2;
              r.districts[a.index].gates.push({ [axis]: line, [across]: pos, side: sign + axis,
                y: 0, width, height: 2600, throat, rx: neighbour.rx, rz: neighbour.rz, district: b.index });
            }
          }
        }
      }
    }
  }

  function exits(seed, r) {
    const draw = rng(seed, 'home.exits', r.site.x, r.site.z);
    const sx = Math.sign(r.site.x), sz = Math.sign(r.site.z), n = draw(2, 4);
    for (let i = 0; i < n; i++) {
      const horizontal = i % 2 === 0, sign = horizontal ? sz : sx;
      const axis = horizontal ? 'z' : 'x', across = horizontal ? 'x' : 'z';
      const side = (sign > 0 ? '+' : '-') + axis;
      const edge = block[axis + (sign > 0 ? '1' : '0')];
      const low = block[across + '0'], high = block[across + '1'];
      const near = (horizontal ? sx : sz) * (i < 2 ? 1 : -1);
      const middle = centre(low, high);
      // Stay on the same side of the seam for the whole entrance, even
      // if the jog between the strips falls in the first few metres.
      const row = sign > 0 ? 2 : 1;
      const cell = (j, i) => r.districts.find(c => c.row === j && c.column === i);
      const seam = horizontal ? (near > 0 ? cell(row, 2).core.x0 :
        cell(row, 1).core.x1) : cell(1, 1).bounds.z1;
      const offset = i < 2 ? Math.max(52, (middle - seam) * near + draw(56, 88) * 2) : draw(26, 42) * 2;
      const along = seam + near * offset;
      const x = horizontal ? along : edge, z = horizontal ? edge : along;
      const district = districtAt(r, x, z);
      r.home.waysOut.push({ x, z, y: 0, width: 2 * draw(4, 7), side, district });
    }
  }

  // One independent anchor per 224 m catchment. Keep a 50 m buffer at
  // region edges, and thin close candidates inside a region deterministically.
  function shafts(seed, r) {
    const sites = [], { x0, z0 } = r.bounds;
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      const draw = rng(seed, 'region.shafts', r.rx * 2 + i, r.rz * 2 + j);
      for (let k = 0; k < 160; k++) {
        const x = x0 + i * pitch * 2 + 2 * draw(100, 348), z = z0 + j * pitch * 2 + 2 * draw(100, 348);
        const district = districtAt(r, x, z), c = r.districts[district].core;
        if (Math.min(x - c.x0, c.x1 - x, z - c.z0, c.z1 - z) < 82 || district === r.site.district) continue;
        if (r.home && x > block.x0 - 70 && x < block.x1 + 70 && z > block.z0 - 70 && z < block.z1 + 70) continue;
        if (r.home && r.home.waysOut.some(g => Math.abs(x - g.x) < 120 && Math.abs(z - g.z) < 120)) continue;
        if (sites.some(p => p.district === district || (p.x - x) ** 2 + (p.z - z) ** 2 < 480 * 480)) continue;
        sites.push({ x, z, district, kind: 'shaft' }); break;
      }
    }
    return sites;
  }

  function axis(bounds, site, dx, dz, draw) {
    const back = dx ? site.x - bounds.x0 : site.z - bounds.z0;
    const length = draw(snap(150), snap(400));
    const start = draw(Math.max(120, length - REGION + back), Math.min(back, length - 120));
    const at = i => ({ x: site.x + i * dx, z: site.z + i * dz });
    return { a: at(-start), b: at(length - start) };
  }
  // Which districts touch. Use the actual jogged boundaries (even a
  // contact too short for a gate), not a parity pattern over the rows.
  function touching(r) {
    const neighbours = r.districts.map(() => new Set());
    for (const a of r.edges) for (const b of r.edges) {
      if (a.index === b.index) continue;
      if (((a.x1 === b.x0 || a.x0 === b.x1) && a.z1 > b.z0 && a.z0 < b.z1) ||
          ((a.z1 === b.z0 || a.z0 === b.z1) && a.x1 > b.x0 && a.x0 < b.x1)) {
        neighbours[a.index].add(r.districts[b.index]);
      }
    }
    return neighbours;
  }
  // Give touching districts different dominant sections. The crowding
  // gradient stays continuous.
  function sections(seed, r) {
    const neighbours = touching(r);
    const order = r.districts.slice().sort((a, b) => neighbours[b.index].size - neighbours[a.index].size);
    const bands = ['low', 'ordinary', 'high', 'hall'];
    function assign(i) {
      if (i === order.length) return true;
      const cell = order[i], draw = rng(seed, 'region.sections', cell.x, cell.z);
      const choices = bands.filter(b => ![...neighbours[cell.index]].some(c => c.band === b));
      while (choices.length) {
        cell.band = choices.splice(draw(0, choices.length - 1), 1)[0];
        if (assign(i + 1)) return true;
        delete cell.band;
      }
      return false;
    }
    if (!assign(0)) throw Error('could not place district sections');
    // Across a region seam even like sections meet unlike ceiling grids.
    r.wideTiles = !!((r.rx + r.rz + hash(seed, 'region.tiles', 0, 0)) & 1);
  }

  // One strange thing to a wing, and a third of the wings have none. The
  // great room and the shafts are theirs already. Deal the others from one
  // hand, so the plain floors in between are never left to luck, and keep
  // like wings apart: two plain ones in a row are a long walk to nothing.
  // level: another storey, room: a lesser structure, walls: partitions that
  // make no sense, shift: the floor and ceiling go wrong.
  const hand = ['plain', 'level', 'room', 'plain', 'walls', 'room', 'plain', 'shift',
    'level', 'plain', 'room', 'walls', 'plain', 'level', 'shift'];
  function lean(seed, r, kinds) {
    const draw = rng(seed, 'region.lean', r.rx, r.rz);
    const other = kinds.slice(), sites = [r.site, ...r.shafts];
    r.lean = [];
    for (let n = draw(2, 3); n; n--) r.lean.push(other.splice(draw(0, other.length - 1), 1)[0]);
    const cells = r.districts.filter(c => !sites.some(s => s.district === c.index)), neighbours = touching(r);
    for (const c of r.districts) c.event = 'site';
    let rooms = 0;
    for (const event of hand.slice(0, cells.length)) {
      const apart = cells.filter(c => ![...neighbours[c.index]].some(n => n.event === event));
      const choices = apart.length ? apart : cells, cell = choices[draw(0, choices.length - 1)];
      cells.splice(cells.indexOf(cell), 1);
      cell.event = event;
      if (event === 'room') cell.lesser = r.lean[rooms++] || other[draw(0, other.length - 1)];
    }
  }

  function region(seed, rx, rz) {
    const r = layout(seed, rx, rz);
    const line = rng(seed, 'region.axes', rx, rz), dx = line(0, 1);
    r.axes = [axis(r.bounds, r.site, dx, 1 - dx, line)];
    if (line(0, 1)) r.axes.push(axis(r.bounds, r.site, 1 - dx, dx, line));
    gates(seed, r, r);
    // A few broad links between regions, not a picket of openings that
    // lets every partition be short-circuited across the same seam. Both
    // sides see the same aperture candidates and use the same tie-break.
    for (const [x, z] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const other = layout(seed, rx + x, rz + z);
      gates(seed, r, other);
      const shared = g => g.rx === other.rx && g.rz === other.rz;
      const options = r.districts.flatMap(c => c.gates.filter(shared));
      options.sort((a, b) => b.width - a.width || a.x - b.x || a.z - b.z);
      const links = [];
      for (const g of options) {
        if (!links.some(a => Math.abs(a.x - g.x) + Math.abs(a.z - g.z) < 640)) links.push(g);
      }
      for (const c of r.districts) c.gates = c.gates.filter(g => !shared(g) || links.includes(g));
    }
    if (r.home) exits(seed, r);
    r.shafts = shafts(seed, r);
    sections(seed, r);
    return r;
  }
  // A neighbouring sight band needs only the footprint, never another
  // region's district plans, gates, or connectors.
  function landmark(seed, rx, rz) {
    const r = layout(seed, rx, rz);
    return { site: r.site, cell: r.districts[r.site.district] };
  }
  return { regionIndex, region, districtRow, districtAt, landmark, lean };
});
