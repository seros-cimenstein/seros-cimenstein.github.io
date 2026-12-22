/* Layer 7. Plan wings and long runs on the district, not the tile. The
   ceiling lattice and the final uncut span table decide which sockets fit.
   Positions here are absolute millimetres (rectangles in the plan are q). */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./01-base.js') : root.WorldBase,
    node ? require('./02-regions.js') : root.WorldRegions,
    node ? require('./03-spans.js') : root.WorldSpans,
    node ? require('./45-parts.js') : root.WorldFittings,
    () => node ? require('./06-looks.js') : root.WorldLooks);
  root.WorldLights = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Base, Regions, S, Parts, looks) {
  const W = Base.TILE * 250, H = Base.BAND * 250;
  const dead = 0, on = 1, dim = 2, tinted = 3;
  const contains = (r, x, z) => x >= r.x0 && z >= r.z0 && x < r.x1 && z < r.z1;
  const mod = (x, n) => x - n * Math.floor(x / n);
  const state = n => n < 7 ? dead : n < 21 ? dim : n < 31 ? tinted : on;
  function plan(p) {
    const { bounds, typology, structures, lesser, prisms } = p.info;
    const { name, fixture, power, tileQ, lightPitchQ } = looks().of(p.cell);
    const draw = p.stream('light.wings'), wiring = p.stream('light.wiring');
    const step = lightPitchQ / tileQ;
    const renovation = draw(4, 17), pitch = step + draw(0, 1);
    // Large cells lose whole banks to narrow aisles. Keep the specified
    // pitch along the run, interleaving the adjacent banks like brickwork.
    const concourse = name === 'green-concourse';
    const bank = concourse || name === 'approach-hall' ? 2 :
      name === 'school' || name === 'blue-passage' ? 3 : pitch;
    // A district favours a particular wiring job. Individual wings can
    // still contradict it, even along a single continuous ceiling grid.
    const weights = { target: typology === 'spine' ? 18 : 9, edge: typology === 'pillarGrid' ? 21 : 13,
      line: typology === 'lanes' ? 23 : 9, split: 16, renovation, blackout: draw(3, 9), working: 88 };
    const favoured = Object.keys(weights)[wiring(0, 6)];
    weights[favoured] += wiring(6, 19);
    function choice(exclude) {
      const kinds = Object.keys(weights).filter(k => k !== exclude);
      let n = draw(1, kinds.reduce((s, k) => s + weights[k], 0));
      return kinds.find(k => (n -= weights[k]) <= 0);
    }
    const wings = [], runs = [];
    const prefix = `${p.cell.x}:${p.cell.z}`;
    function wing(rect, kind, axis) {
      const row = draw(0, 6), cycle = Array.from({ length: 8 }, () => state(draw(0, 99)));
      const job = { rect, kind, axis, row, cycle, pitch: bank, step, reverse: !!draw(0, 1), id: `${prefix}:${wings.length}:${runs.length}` };
      if (kind === 'split' && bank !== pitch) {
        // On interleaved feeds lose the outer bank, never the bank
        // facing the district core. Straight rows alternate as before.
        const axisKey = axis === 'x' ? 'z' : 'x';
        job.reverse = p.cell[axisKey] * 2 > rect[axisKey + '0'] + rect[axisKey + '1'];
      }
      if (kind === 'renovation') {
        job.period = wiring(12, 19);
        job.orphan = wiring(13, 22);
        job.stagger = wiring(0, 1);
      }
      if (kind === 'edge' || kind === 'target') job.depth = wiring(14, 28);
      return job;
    }
    for (let z = bounds.z0; z < bounds.z1;) {
      const end = Math.min(bounds.z1, z + draw(100, 196));
      for (let x = bounds.x0; x < bounds.x1;) {
        const right = Math.min(bounds.x1, x + draw(104, 208));
        const kind = choice(wings.length === 1 ? wings[0].kind : null);
        wings.push(wing({ x0: x, z0: z, x1: right, z1: end }, kind, draw(0, 1) ? 'x' : 'z'));
        x = right;
      }
      z = end;
    }
    for (const { rect } of p.region.lanes) {
      if (rect.x0 >= bounds.x1 || rect.x1 <= bounds.x0 || rect.z0 >= bounds.z1 || rect.z1 <= bounds.z0) continue;
      runs.push(wing(rect, 'line', rect.x1 - rect.x0 > rect.z1 - rect.z0 ? 'x' : 'z'));
    }
    for (const reveal of p.reveals) if (reveal.sights) {
      const r = wing(reveal.sights[1], draw(0, 3) ? 'line' : 'target', reveal.side[1]);
      r.reverse = reveal.side[0] === '-'; runs.push(r);
    }
    // The walk behind a blind corner is a small room of its own. Light most
    // of them: a lit wall ahead looks like the end of the way, where a
    // black slot looks like a warning.
    for (const { squeeze, side } of p.reveals) if (squeeze && draw(0, 5))
      runs.unshift(wing(squeeze, 'line', side[1] === 'x' ? 'z' : 'x'));
    const sites = lesser?.kind === 'blackoutHall' ? structures.concat(lesser) : structures;
    // A stair cut off from the mains gets one independent emergency
    // circuit. Prefer the way back into the district over remote stairs.
    const distance = a => Math.abs(a.x - p.cell.x) + Math.abs(a.z - p.cell.z);
    for (const { kind, landing } of p.info.openings) if (kind === 'stair' && landing && landing.y === p.info.datum) {
      const w = wings.find(w => w.kind === 'blackout' && contains(w.rect, landing.x, landing.z));
      if (!w) continue;
      if (!w.landing || distance(landing) < distance(w.landing)) w.landing = landing;
    }
    return { wings, runs, structures: sites, prisms, fixture, stagger: bank !== pitch,
      power: concourse ? 1.6 : power };
  }

  // Work back into the unturned plan. The centre and pitch of a socket
  // are still those of the actual ceiling; only the circuits turn.
  function siteCircuit(s, group, qx, qz, y, u, v, w, h) {
    const { kind, rect: r, params: p } = s, odd = p.turn % 2;
    const x = [qx - r.x0, qz - r.z0, r.x1 - qx, r.z1 - qz][p.turn];
    const z = [qz - r.z0, r.x1 - qx, r.z1 - qz, qx - r.x0][p.turn];
    const dx = (odd ? h : w) / 250, dz = (odd ? w : h) / 250;
    const along = odd ? u : v, across = odd ? v : u;
    if (kind === 'blackoutHall') {
      if (contains(p.bright, x, z)) {
        if (!mod(u + v, 2)) return [group + ':vestibule', on, kind, 1.25];
      } else if (!mod(u, 3) && !mod(v, 3)) return [group + ':hall', dead, kind];
      return;
    }
    if (kind === 'mainChamber') {
      // Centre a continuous row between, never through, the crosses.
      const lengthwise = p.zs.length >= p.xs.length;
      const posts = lengthwise ? p.xs : p.zs;
      const offset = (lengthwise ? x : z) - posts[0], cell = lengthwise ? dx : dz;
      const bay = Math.floor(offset / p.pitch), delta = offset - (bay + .5) * p.pitch;
      if (delta >= -cell / 2 && delta < cell / 2 && !mod(lengthwise ? along : across, 2))
        return [group + ':bay:' + bay, on, kind, 1.18];
      return;
    }
    if (kind === 'enclosures') {
      // Occasional dim pools down the walk, dead glass over the cells.
      const axis = x - (p.walk[0] + p.walk[1]) / 2;
      if (axis >= -dx / 2 && axis < dx / 2) {
        if (!mod(along, 10)) return [group + ':walk', dim, kind];
      } else if (!mod(u, 4) && !mod(v, 4)) return [group + ':dead', dead, kind];
      return;
    }
    const deck = Math.min(p.decks - 1, Math.floor((y - s.y0 - 1) / p.pitch));
    const well = contains(p.void, x, z);
    if (kind === 'court') {
      if (well) {
        if (z > p.void.z1 - 16 && !mod(u, 3) && !mod(v, 3)) return [group + ':roof', on, kind];
        return;
      }
      // A pair of panels just behind selected upper windows. Project
      // through the actual sill and head, never an emissive pane.
      if (deck && z >= p.void.z0 && z < p.void.z1) {
        for (let k = 0; k < p.windows.length; k++) {
          const a = p.windows[k], side = a.x0 < p.rim ? a.x0 - x : x - a.x1;
          if (side < 3 || side >= 3 + dx || Math.abs(z - (a.z0 + a.z1) / 2) >= dz) continue;
          if (Math.floor(a.y0 / p.pitch) === deck && !mod(k + deck, 5)) return [group + ':bay:' + k, on, kind, 1.3];
        }
        if (!mod(u, 4) && !mod(v, 4)) return [group + ':offline', dead, kind];
      } else if (!mod(u, 4) && !mod(v, 4)) return [group + ':stairs', dim, kind];
      return;
    }
    if (kind === 'chasm' && !well) {
      // The bright lip swaps sides each storey; leave the full depth
      // unobstructed so the open corridors throw light onto the bridges.
      const east = x >= p.void.x1, side = east ? x - p.void.x1 : p.void.x0 - x;
      const rim = z >= p.void.z0 && z < p.void.z1;
      if (rim && side >= 3 && side < 3 + dx && !mod(along, 3))
        return [group + ':rim:' + east, !!(deck % 2) === east ? on : dead, kind];
      if (!rim && !mod(u, 4) && !mod(v, 4)) return [group + ':stairs', dim, kind];
    }
  }

  function wingAt(lighting, qx, qz) {
    // Never punch a live row through a failed wing. Dedicated structures
    // have their own feeds, independent of the surrounding rooms.
    const zone = lighting.wings.find(b => contains(b.rect, qx, qz));
    return zone?.kind === 'blackout' ? zone : lighting.runs.find(b => contains(b.rect, qx, qz)) || zone;
  }

  function circuit(lighting, t, i, x, y, z, u, v, w, h) {
    const a = t.zones, j = t.zone[i] * 13, room = a[j + 7], branch = a[j + 5];
    const qx = x / 250, qz = z / 250;
    for (const s of lighting.structures) {
      const { rect: r, params: p } = s;
      if (!p || !contains(r, qx, qz)) continue;
      const group = `${p.room ?? room}:${y}`;
      if (s.kind === 'shaft') {
        const level = Math.round((y - p.clear) / p.pitch);
        // The two gallery runs change phase with the ladder landings.
        if (mod(u + level, 4) || mod(v, 4)) return;
        return [group, level % 5 === 2 ? dim : on, 'shaft'];
      }
      if (s.kind === 'stairHall') {
        if (room !== p.room) {
          if (!mod(u, 3) && !mod(v, 3)) return [group + ':office', on, 'office'];
          return;
        }
        const across = [x - r.x0 * 250, z - r.z0 * 250, r.x1 * 250 - x, r.z1 * 250 - z][p.turn];
        const along = [z - r.z0 * 250, r.x1 * 250 - x, r.z1 * 250 - z, x - r.x0 * 250][p.turn];
        if (along < p.foot * 250) {
          const dx = across - (p.x + p.width / 2) * 250, dz = along - p.foot * 125;
          const [du, dv] = [[dx, dz], [-dz, dx], [-dx, -dz], [dz, -dx]][p.turn];
          if (du >= -w / 2 && du < w / 2 && dv >= -h / 2 && dv < h / 2) return [group + ':foot', on, 'foot', 2];
        } else if (along >= (p.foot + p.run) * 250 && !mod(u, 2) && !mod(v, 2)) return [group + ':crest', on, 'crest'];
        else if (along < (p.foot + p.run) * 250 && !mod(u, 4) && !mod(v, 4)) return [group + ':flight', dim, 'flight'];
        return;
      }
      if (s.kind === 'lowPlaza') {
        const far = branch === 2, below = room !== p.room;
        if (mod(u, far ? 2 : below ? 3 : 4) || mod(v, far ? 2 : below ? 3 : 4)) return;
        if (far) return [group + ':edge', on, 'edge'];
        // A return can open all the way up to the plaza's ceiling.
        // Its live circuit is separate even at the same height and row.
        if (below) return [group + ':return:' + u, on, 'plaza'];
        return [group + ':' + u, mod(u / 4, 5) === 1 ? dead : dim, 'plaza'];
      }
      return siteCircuit(s, group, qx, qz, y, u, v, w, h);
    }
    const wing = wingAt(lighting, qx, qz);
    if (!wing) return;
    const { rect: r, row, pitch, step, kind, reverse, cycle } = wing, alongX = wing.axis === 'x';
    const along = alongX ? u : v, across = alongX ? v : u;
    const start = alongX ? r.x0 : r.z0, end = alongX ? r.x1 : r.z1;
    const left = alongX ? r.z0 : r.x0, right = alongX ? r.z1 : r.x1;
    const pos = alongX ? qx : qz, side = alongX ? qz : qx;
    const far = reverse ? pos - start : end - pos;
    const transverse = (alongX ? z : x) - (left + right) * 125, cell = alongX ? h : w;
    const centre = transverse >= -cell / 2 && transverse < cell / 2;
    const line = Math.floor((across + row) / pitch);
    const phase = lighting.stagger && mod(line, 2) ? Math.floor(step / 2) : 0;
    const regular = !mod(across + row, pitch) && !mod(along + phase, step);
    if (!regular && kind !== 'line' && kind !== 'renovation') return;
    const group = `${wing.id}:${branch}`;
    if (kind === 'line') {
      if (centre && !mod(along, step)) return [group + ':lane', on, kind, 1.15];
      // Low lateral pockets lose the centre line behind the ceiling
      // break. Put a dim return along the low shoulder, not on the axis.
      if (y - a[j] < 2400 && Math.abs(Math.abs(transverse) - 2500) < cell / 2 && !mod(along, step))
        return [group + ':shoulder', dim, kind];
      if (Math.abs(transverse) < 5000) return;
    }
    if (kind === 'renovation') {
      // Replacement pair wired to a tighter cadence, old housings still
      // in place. One offset socket survives in the dead bay between them.
      const strip = mod(across + row, wing.period);
      if (strip < 2 && !mod(along + strip + wing.stagger, step - 1)) return [group + ':strip', on, kind, 1.22];
      if (strip === Math.floor(wing.period / 2) && !mod(along + row, wing.orphan)) return [group + ':orphan', tinted, kind];
      // A 1.5 m concourse grid has a twenty-metre gap between strips.
      // Keep a pair of low-power service runs in the old grid.
      const quarter = Math.round(wing.period / 4);
      if (cell >= 1500 && (strip === quarter || strip === wing.period - quarter) && !mod(along, step + 1))
        return [group + ':service', dim, kind];
      if (regular && strip > 2) return [group + ':old', dead, kind];
      return;
    }
    if (!regular) return;
    if (kind === 'blackout') return [group, dead, kind];
    if (kind === 'target' || kind === 'edge') {
      const bright = far < wing.depth || kind === 'edge' && Math.min(side - left, right - side) < wing.depth;
      if (bright) return [group + ':focus', on, kind, 1.12];
      // A separate low-output emergency leg keeps a silhouette even
      // when a partition hides the target. Only a blackout loses both.
      const standby = mod(line + row, 3) !== 0;
      return [group + ':return:' + line, standby ? dim : dead, kind, kind === 'target' ? .50 : .62];
    }
    if (kind === 'split') {
      if (!lighting.stagger) return [group + ':' + line, mod(line, 3) === 0 ? dead : on, kind];
      const outer = (reverse ? side - left : right - side) * 3 < right - left;
      return outer ? [group + ':outer', dead, kind] : [group + ':inner', on, kind];
    }
    return [group + ':' + line, cycle[mod(line, cycle.length)], kind];
  }

  // Sconces share the bake and source coordinates with the ceiling lights,
  // but are not ceiling sockets: never split a ceiling or address a troffer
  // texture row for one. Put the source inside the diffuser, on the air side.
  const sconces = new WeakMap();
  function wall(t) {
    if (sconces.has(t)) return sconces.get(t);
    const rows = [];
    for (const b of Parts.list(t)) if (b.kind === 'wallLamp') {
      const x = (b.x0+b.x1)/2, y = (b.y0+b.y1)/2, z = (b.z0+b.z1)/2;
      rows.push({ x, y, z, id: `${x},${y},${z}`, kind: 'wallLamp', state: on, intensity: .52, unsteady: 0 });
    }
    sconces.set(t,rows);
    return rows;
  }
  // A diagonal can nick a socket without occupying the centre of a
  // raster column. Separate on the cell axes and the CCW prism normals.
  function clips(prism, x, z, w, h, y) {
    if (y <= prism.y0 || y > prism.y1) return false;
    const pts = prism.pts;
    let left = true, right = true, above = true, below = true;
    for (let j = 0; j < pts.length; j++) {
      const a = pts[j], b = pts[(j + 1) % pts.length];
      const u = a[0] * 250, v = a[1] * 250, nx = a[1] - b[1], nz = b[0] - a[0];
      left &&= u <= x; right &&= u >= x + w; above &&= v <= z; below &&= v >= z + h;
      if (nx * (x - u + (nx > 0 ? w : 0)) + nz * (z - v + (nz > 0 ? h : 0)) <= 0) return false;
    }
    return !(left || right || above || below);
  }
  const fixtures = new WeakMap();
  function district(world, region, index, band) {
    const t = world.district(region, index, band);
    if (fixtures.has(t)) return fixtures.get(t);
    const lighting = world.lighting(region, index), result = [], a = t.zones;
    const grids = new Map(), phase = [], finish = {};
    const suspended = Parts.list(t).filter(b => b.kind === 'exit' || b.kind === 'door' || b.kind === 'frame');
    for (let j = 0; j < a.length; j += 13) {
      if (a[j + 5] === -1) continue;
      const grid = [a[j + 1], a[j + 2], a[j + 3], a[j + 4]], key = grid.join();
      if (!grids.has(key)) grids.set(key, grid);
      phase[j / 13] = grids.get(key);
    }
    // Reject straddling a post, a soffit step or a district edge. A change
    // of floor (even a whole staircase) need not interrupt a ceiling run.
    const width = t.x1 - t.x0, rows = [], sockets = [];
    for (let z = t.z0; z < t.z1; z++) rows.push(Regions.districtRow(region, z));
    for (let i = 0; i < t.zone.length; i++) {
      sockets.push(S.finish(t, i, finish).ceiling === 1 ? null : phase[t.zone[i]]);
    }
    function fits(x0, z0, x1, z1, ceiling, grid) {
      for (let qz = z0; qz < z1; qz++) {
        const cells = rows[qz - t.z0];
        let cell = 0, p = (qz - t.z0) * width + x0 - t.x0;
        for (let qx = x0; qx < x1; qx++) {
          while (cell < cells.length - 1 && qx >= cells[cell].x1) cell++;
          if (cells[cell].index !== index) return false;
          const k = t.columns[p++];
          let j = t.offsets[k];
          while (j < t.offsets[k + 1] && t.ceiling[j] !== ceiling) j++;
          if (j === t.offsets[k + 1] || sockets[j] !== grid) return false;
        }
      }
      return true;
    }
    // Most grids hang over a single small room. Only visit the sockets
    // centred on a column that has its grid.
    const areas = new Map(), above = [];
    for (const grid of grids.values()) areas.set(grid, { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity });
    for (let k = 0; k + 1 < t.offsets.length; k++) {
      above[k] = [...new Set(phase.length ? Array.from(t.zone.subarray(t.offsets[k], t.offsets[k + 1]), id => areas.get(phase[id])) : [])];
    }
    function survey(columns, z) {
      const row = (z - t.z0) * width, end = row + width, left = t.x0 - row;
      for (let p = row; p < end;) {
        const start = p, k = columns[p++];
        while (p < end && columns[p] === k) p++;
        for (const r of above[k]) if (r) {
          if (start + left < r.x0) r.x0 = start + left; if (p + left > r.x1) r.x1 = p + left;
          if (z < r.z0) r.z0 = z; if (z >= r.z1) r.z1 = z + 1;
        }
      }
    }
    for (let z = t.z0; z < t.z1; z++) survey(t.columns, z);
    const relays = new Map();
    for (const [grid, r] of areas) {
      const [w, h, ox, oz] = grid;
      const u0 = Math.ceil(Math.max(t.x0 * 250 - ox, r.x0 * 250 - ox - w / 2) / w);
      const v0 = Math.ceil(Math.max(t.z0 * 250 - oz, r.z0 * 250 - oz - h / 2) / h);
      const right = Math.min(t.x1 * 250 - w / 2, r.x1 * 250), bottom = Math.min(t.z1 * 250 - h / 2, r.z1 * 250);
      for (let v = v0; oz + v * h + h / 2 <= bottom; v++) row(grid, v, u0, right);
    }
    function row(grid, v, u0, right) {
      const [w, h, ox, oz] = grid;
      for (let u = u0; ox + u * w + w / 2 <= right; u++) {
        const x0 = ox + u * w, z0 = oz + v * h, x = x0 + w / 2, z = z0 + h / 2;
        const k = t.columns[(Math.floor(z / 250) - t.z0) * (t.x1 - t.x0) + Math.floor(x / 250) - t.x0];
        for (let i = t.offsets[k]; i < t.offsets[k + 1]; i++) {
          if (phase[t.zone[i]] !== grid) continue;
          const c = t.ceiling[i] * 6, y = t.planes[c + 2];
          if (t.planes[c + 3] || t.planes[c + 4] || y === 0x7fffffff || y - S.floor(t, i, x / 1000, z / 1000) * 1000 < 1100) continue;
          const pick = circuit(lighting, t, i, x, y, z, u, v, w, h);
          if (!pick || !fits(Math.floor(x0 / 250), Math.floor(z0 / 250), Math.ceil((x0 + w) / 250), Math.ceil((z0 + h) / 250), t.ceiling[i], grid)) continue;
          if (suspended.some(b => b.y1 === y && b.x0 < x0+w && b.x1 > x0 && b.z0 < z0+h && b.z1 > z0)) continue;
          if (lighting.prisms?.some(p => clips(p, x0, z0, w, h, y))) continue;
          const [group, state, kind, power = 1] = pick;
          const intensity = state === dead ? 0 : lighting.power * power * (state === dim ? .45 : 1);
          const relay = `${Math.floor(x / W)},${Math.floor(z / W)},${Math.ceil(y / H) - 1}`;
          if (intensity && !relays.has(relay)) relays.set(relay, group);
          result.push({ x, y, z, w, h, group, state, intensity, kind, fixture: lighting.fixture, relay, id: `${x},${y},${z}` });
        }
      }
    }
    for (const wing of lighting.wings) if (wing.landing) {
      const { x, y, z } = wing.landing;
      const reach2 = 8000 ** 2;
      let backup, best = reach2;
      for (const l of result) {
        if (l.y <= y || l.y > y + 6000) continue;
        const d = (l.x - x * 250) ** 2 + (l.z - z * 250) ** 2;
        if (l.intensity && d < reach2) { backup = null; break; }
        if (l.kind === 'blackout' && d < best && contains(wing.rect, l.x / 250, l.z / 250)) {
          backup = l; best = d;
        }
      }
      if (backup) {
        backup.kind = 'emergency'; backup.group = wing.id + ':emergency';
        backup.state = dim; backup.intensity = .45;
      }
    }
    // A service relay can feed branches in both districts at a boundary.
    // Both sides of a clipped lens use its centre's relay, never the tile
    // currently being drawn. Only a single flicker channel is needed.
    for (const l of result) l.unsteady = +(l.intensity > 0 && relays.get(l.relay) === l.group);
    fixtures.set(t, result);
    return result;
  }

  function sources(world, region, index, band) {
    return district(world, region, index, band).concat(wall(world.district(region, index, band)));
  }
  // Clip the same district masks the span cutter uses, over uncut stacks
  // and including lamps just across a height-band cut.
  function visit(world, x0, z0, x1, z1, band, fn) {
    for (let rz = Regions.regionIndex(z0); rz <= Regions.regionIndex(z1 - 1); rz++) {
      for (let rx = Regions.regionIndex(x0); rx <= Regions.regionIndex(x1 - 1); rx++) {
        const r = world.region(rx, rz), seen = new Set();
        for (const e of r.edges) {
          if (e.x0 >= x1 || e.z0 >= z1 || e.x1 <= x0 || e.z1 <= z0) continue;
          const t = world.district(r, e.index, band);
          // A tiny district cache can evict and reconstruct a volume
          // between two disjoint runs. Count its lamps once by plan ID.
          fn(t, e, seen.has(e.index) ? [] : sources(world, r, e.index, band));
          seen.add(e.index);
        }
      }
    }
  }

  function tile(world, t) {
    const rows = [];
    if (!world.lighting || !t.zones.length) return rows;
    const region = world.region(t.rx, t.rz);
    for (const d of t.districts) for (const l of district(world, region, d, t.band)) {
      if (l.y <= t.band * H || l.y > (t.band + 1) * H || l.x + l.w / 2 <= t.x0 * 250 ||
          l.z + l.h / 2 <= t.z0 * 250 || l.x - l.w / 2 >= t.x1 * 250 || l.z - l.h / 2 >= t.z1 * 250) continue;
      rows.push(l);
    }
    return rows;
  }

  // Stable storey addresses, even in a neighbour missing the lower span.
  // Slopes take the level of the plane anchor. Treads may cross a level;
  // the baker diffuses on the connected spans before packing the layers.
  function level(t, i) {
    const y = t.planes[t.floor[i] * 6 + 2];
    return y === -0x7fffffff ? 0 : Math.round(y / 3000) || 0;
  }
  function levels(t) {
    const keys = new Set();
    for (let i = 0; i < t.floor.length; i++) keys.add(level(t, i));
    return [...keys].sort((a, b) => a - b);
  }
  return { plan, district, sources, visit, tile, levels, level, wall, wingAt };
});
