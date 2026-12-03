// Grid, buildings, and epoch-free shared doors; uses Arch and the per-seed site caches.
import { PITCH, JIT, EPS, hashInt, mkRng, q, clamp, range } from './01-util.js';

const WINGS = ['suite', 'cellular', 'open', 'maze'];

export function makeSite(G) {
  const { Arch, seed, lines, raws, owners, sizes, buildings, bases, groups, sites, doorCache } = G;

  function line(axis, i) {
    const k = axis + ':' + i;
    let v = lines.get(k);
    if (v === undefined) { v = i * PITCH + (mkRng(hashInt(axis, i, 7, seed))() - 0.5) * 2 * JIT; lines.set(k, v); }
    return v;
  }
  const X = (i) => line(1, i), Z = (j) => line(2, j);
  function ix(x) { let i = Math.floor(x / PITCH); while (X(i) > x) i--; while (X(i + 1) <= x) i++; return i; }
  function iz(z) { let j = Math.floor(z / PITCH); while (Z(j) > z) j--; while (Z(j + 1) <= z) j++; return j; }

  // ---- site plan (epoch-free) -----------------------------------------------------------------
  const ring = (i, j) => Math.max(Math.abs(i), Math.abs(j));
  const depthOf = (i, j) => 3 + Math.floor(ring(i, j) / 2);
  // A lane w wide inside [lo, hi], 3 m clear of both ends; f in [0, 1] slides it. Grid lines are
  // global, so every cell of a row (column) agrees on its lanes.
  const laneBand = (lo, hi, f, w) => { const a = q(lo + 3 + (hi - lo - 6 - w) * f, 0.05); return { a, b: a + w }; };

  // Buildings are the site plan's clusters, except that a cluster of one or two cells joins the
  // neighbouring building it shares most edges with (a hut is not a building).
  const raw = (i, j) => { const k = i + ',' + j; let c = raws.get(k); if (!c) raws.set(k, c = Arch.clusterOf(i, j, seed)); return c; };
  function cellsOf(c) {
    const out = [];
    for (let j = c.gz * 3 - 3; j <= c.gz * 3 + 5; j++) for (let i = c.gx * 3 - 3; i <= c.gx * 3 + 5; i++) if (raw(i, j).id === c.id) out.push([i, j]);
    return out;
  }
  const sizeOf = (c) => { let n = sizes.get(c.id); if (n === undefined) sizes.set(c.id, n = cellsOf(c).length); return n; };
  function ownerOf(c) {
    let o = owners.get(c.id);
    if (o) return o;
    o = c;
    if (sizeOf(c) <= 2) {
      const tally = new Map();
      for (const [i, j] of cellsOf(c)) for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const n = raw(i + di, j + dj);
        if (n.id === c.id) continue;
        const t = tally.get(n.id) || { c: n, k: 0 };
        t.k++;
        tally.set(n.id, t);
      }
      let best = null;
      for (const t of tally.values()) {
        const n = sizeOf(t.c);
        if (n > 2 && (!best || t.k > best.k || (t.k === best.k && (n > best.n || (n === best.n && t.c.id < best.c.id))))) best = { ...t, n };
      }
      if (best) o = best.c;
    }
    owners.set(c.id, o);
    return o;
  }

  // Building-wide decisions, taken at the core (the cell holding the site point).
  function buildingOf(cluster) {
    let b = buildings.get(cluster.id);
    if (b) return b;
    const depth = depthOf(Math.floor(cluster.sx), Math.floor(cluster.sz));
    const w = Arch.ZONE[Arch.zoneOf(cluster, depth, seed)].wings;
    let x = (Arch.hash(cluster.gx, cluster.gz, 0x6a3, seed) / 4294967296) * w.reduce((t, v) => t + v, 0), grammar = 'suite';
    for (let k = 0; k < w.length; k++) if ((x -= w[k]) < 0) { grammar = WINGS[k]; break; }
    b = {
      depth, grammar,
      quiet: ownerOf(raw(0, 0)).id === cluster.id || Arch.quietOf(cluster, depth, seed),
      setPiece: Arch.setPieceOf(cluster, depth, seed),
    };
    buildings.set(cluster.id, b);
    return b;
  }

  function baseOf(i, j) {
    const k = i + ',' + j;
    let s = bases.get(k);
    if (s) return s;
    const own = raw(i, j), cluster = ownerOf(own), spine = Arch.spineOf(cluster, seed), finger = Arch.fingerOf(cluster, seed);
    // A joined cell is a wing of its new building, whatever row it lies on.
    const role = own.id === cluster.id ? Arch.macroOf(i, j, seed, cluster).role : 'wing', depth = depthOf(i, j), bld = buildingOf(cluster);
    const zone = Arch.zoneOf(cluster, depth, seed), section = Arch.sectionOf(cluster.h, zone, depth);
    const ax = spine.alongX, sw = spine.width === 3 ? 3.0 : 2.4, fw = (finger.lane & 1) ? 2.2 : 1.8;
    const fs = (spine.lane - 5) / 4, ff = (finger.lane - 5) / 4;
    // lanes.spine runs across the spine (z for an x spine), lanes.finger across the finger.
    const lanes = ax
      ? { spine: laneBand(Z(spine.row), Z(spine.row + 1), fs, sw), finger: laneBand(X(i), X(i + 1), ff, fw) }
      : { spine: laneBand(X(spine.row), X(spine.row + 1), fs, sw), finger: laneBand(Z(j), Z(j + 1), ff, fw) };
    // The core's hall spans the spine band and more, leaving 3-5 m flanks where the cell allows.
    if (role === 'core') {
      const v0 = ax ? Z(j) : X(i), v1 = ax ? Z(j + 1) : X(i + 1), t = clamp((v1 - v0 - 12) / 2, 3, 5);
      lanes.lobby = v1 - v0 - 2 * t >= 9 ? { a: q(Math.min(v0 + t, lanes.spine.a), 0.05), b: q(Math.max(v1 - t, lanes.spine.b), 0.05) } : { a: v0, b: v1 };
    }
    const along = ax ? i : j, side = role === 'wing' ? ((ax ? j : i) > spine.row ? 1 : 0) : 2;
    // Wing grammar: the building's, but one wing in five (a whole column of it) takes the open
    // hall; the maze belongs to deep back-of-house.
    let grammar = null;
    if (role === 'wing') {
      grammar = hashInt(cluster.h, along, side, seed ^ 0x09e) % 5 === 0 ? 'open' : bld.grammar;
      if (grammar === 'maze' && !((zone === 'service' || zone === 'dark') && depth >= 5)) grammar = 'suite';
    }
    // Circulation tiers read apart: the spine at the tier's full height, the finger a step lower.
    const roomH = q(section.baseCeil, 0.05), spineH = q(Math.min(roomH, Arch.CIRCULATION.spine.maxH), 0.05);
    s = {
      i, j, depth, cluster, role, spine, finger, zone, section, lanes, grammar,
      quiet: bld.quiet, setPiece: bld.setPiece,
      stretch: bld.setPiece && role === 'spine' && (ax ? X(i + 1) - X(i) : Z(j + 1) - Z(j)) >= 26,
      along, side, roomH, spineH,
      fingerH: q(clamp(spineH - 0.2, Math.min(2.1, spineH), Arch.CIRCULATION.finger.maxH), 0.05),
      datum: 0, stairSide: null,
    };
    bases.set(k, s);
    return s;
  }
  // Ceiling height of a wing's rooms.
  const wingH = (S) => (S.grammar === 'open' ? Math.max(S.roomH, 3.2) : S.roomH);

  // A wing's room grid, a function of its site so that neighbours can match it: the strips either
  // side of the finger (u), each in one row or, when deep, two; and bays along the finger (v)
  // between the building's world-aligned bay lines (Arch.level0.bayOf: one pitch and offset per
  // building), every line for the cellular grammar at the zone's bay, two lines in three for
  // suites. Lines within 1.8 m of the cell edge are dropped (that bay runs on across the edge).
  // The open hall is one room per strip; the maze has no grid (its own partition).
  function gridOf(S) {
    if (S.grid !== undefined) return S.grid;
    S.grid = null;
    if (S.role !== 'wing' || S.grammar === 'maze') return null;
    const ax = S.spine.alongX, r = cellRect(S.i, S.j), { a: fa, b: fb } = S.lanes.finger;
    const u0 = ax ? r.x0 : r.z0, u1 = ax ? r.x1 : r.z1, v0 = ax ? r.z0 : r.x0, v1 = ax ? r.z1 : r.x1;
    const open = S.grammar === 'open';
    const rows = (a, b) => { if (open || b - a <= 9) return [[a, b]]; const m = q((a + b) / 2, 0.05); return [[a, m], [m, b]]; };
    const cuts = [v0];
    if (!open) {
      const bay = Arch.level0.bayOf(S.cluster, seed), pitch = S.grammar === 'cellular' ? Arch.ZONE[S.zone].bay || 3.6 : bay.pitch;
      for (let k = Math.ceil((v0 + 1.8 - bay.offset) / pitch); bay.offset + k * pitch <= v1 - 1.8; k++) {
        if (S.grammar === 'suite' && hashInt(S.cluster.h, k, 0xb41, seed) % 3 === 0) continue;
        cuts.push(q(bay.offset + k * pitch, 0.05));
      }
    }
    cuts.push(v1);
    const bays = [];
    for (let k = 0; k + 1 < cuts.length; k++) bays.push([cuts[k], cuts[k + 1]]);
    S.grid = { strips: [rows(u0, fa), rows(fb, u1)], bays };
    return S.grid;
  }

  // Walls of cell S meeting one of its edges, as positions along it (cross: the spine crosses the
  // edge): corridor walls and room-grid partitions. A door never comes within 0.3 m of one.
  function wallsOn(S, cross) {
    const w = [];
    if (cross && S.role === 'spine') w.push(S.lanes.spine.a, S.lanes.spine.b);
    if (cross && S.role === 'core') w.push(S.lanes.lobby.a, S.lanes.lobby.b);
    if (!cross) w.push(S.lanes.finger.a, S.lanes.finger.b);
    const g = gridOf(S);
    if (g) for (const [a] of cross ? g.bays.slice(1) : g.strips.flatMap((st) => st.slice(1))) w.push(a);
    return w;
  }
  // A w-wide door within [a0, a1] clear of the walls, on the 0.05 m grid, scanned from a start
  // offset off in [0, 1); null when none fits.
  function scanDoor(walls, a0, a1, w, off) {
    const n = Math.floor((a1 - a0 - w) / 0.05 + EPS) + 1;
    for (let t = 0; t < n; t++) {
      const a = q(a0 + ((t + Math.floor(off * n)) % n) * 0.05, 0.05), b = a + w;
      if (b <= a1 + EPS && walls.every((x) => x < a - 0.3 || x > b + 0.3)) return { a, b };
    }
    return null;
  }
  const STAIR_DOOR = 0.8;   // narrowest door into a stair hall from another building

  // Split levels. The wing cells of a building in one column (row) on one side of its spine share
  // a datum, entered at 0 at the group's end nearer the start: next to the spine (a stair hall
  // behind the finger portal) when the column runs outward from it, else at the far end (behind
  // the boundary door), so a split level is always met on the way out. Only for a building's own,
  // not-quiet wings with every cell at depth >= 4, and a spine-side stair never off a stretch.
  function datumGroup(S) {
    const ax = S.spine.alongX, dir = S.side ? 1 : -1, key = S.cluster.id + '|' + S.along + '|' + dir;
    let g = groups.get(key);
    if (g) return g;
    g = { datum: 0, stair: null, stairSide: null, cells: new Set() };
    groups.set(key, g);
    const at = (p) => (ax ? baseOf(S.along, p) : baseOf(p, S.along));
    const sp = at(S.spine.row), h = Arch.hash(S.cluster.gx, S.cluster.gz, S.along * 2 + S.side, seed);
    if (S.quiet || h % 3 !== 0 || sp.cluster.id !== S.cluster.id || !onSpineRole(sp)) return g;
    let zone = null, last = null, out = null;
    const cells = [];
    for (let p = S.spine.row + dir; ; p += dir) {
      const c = at(p);
      if (c.cluster.id !== S.cluster.id) { out = c; break; }
      if (c.depth < 4) return g;
      zone = zone || c.zone;
      last = c;
      cells.push(c);
    }
    if (!zone) return g;
    const head = at(S.spine.row + dir), inward = ring(head.i, head.j) < ring(sp.i, sp.j);
    if (!inward && sp.stretch) return g;
    // The far end's door needs a neighbour surely at 0 (any wing that may be split is refused),
    // and room for a door into the stair hall between both buildings' walls on that edge.
    if (inward && out.role === 'wing' && !out.quiet && Arch.hash(out.cluster.gx, out.cluster.gz, out.along * 2 + out.side, seed) % 3 === 0) return g;
    if (inward) {
      const fl = last.lanes.finger, cross = !ax === out.spine.alongX;
      if (!scanDoor([...wallsOn(last, false), ...wallsOn(out, cross)], fl.a + 0.35, fl.b - 0.35, STAIR_DOOR, 0)) return g;
    }
    const list = Arch.ZONE[zone].datum;
    g.datum = list[h % list.length];
    g.stair = inward ? last : head;
    g.stairSide = (inward ? dir < 0 : dir > 0) ? (ax ? 'N' : 'W') : (ax ? 'S' : 'E');
    for (const c of cells) g.cells.add(c);
    return g;
  }

  // The site of a cell: { i, j, depth, cluster (its building's), role ('core' | 'spine' | 'wing'),
  // spine, finger, zone, section, lanes: { spine, finger } (world bands { a, b }), grammar (wings),
  // quiet, setPiece, stretch, along (cell index along the spine), side (0 | 1 of the spine for
  // wings, 2 on it), roomH, spineH, fingerH, datum (floor level of a split-level wing, 0
  // otherwise), stairSide (edge of its stair hall) }.
  function siteOf(i, j) {
    const k = i + ',' + j;
    let s = sites.get(k);
    if (s) return s;
    s = baseOf(i, j);
    if (s.role === 'wing') {
      const g = datumGroup(s);
      if (g.datum && g.cells.has(s)) { s.datum = g.datum; if (g.stair === s) s.stairSide = g.stairSide; }
    }
    sites.set(k, s);
    return s;
  }
  // Floor level a cell offers on one of its edges.
  const levelAt = (S, side) => (S.datum && S.stairSide !== side ? S.datum : 0);
  const onSpineRole = (S) => S.role === 'spine' || S.role === 'core';

  // Openings on a shared edge, a function of the two cells' sites (epoch-free). V(i, j): x = X(i),
  // z in [Z(j), Z(j+1)], between cells (i-1, j) and (i, j). H(i, j): z = Z(j), between (i, j-1)
  // and (i, j). Each is { a, b, h, st, leaf, seal, key, lvl (floor level), tier }; st 'merge' is a
  // portal (no frame, leaf or wall): tier 'spine' / 'finger' carry the corridors across, tier
  // 'bay' runs a room on into the next cell (the building continues; its partitions meet on the
  // edge), tier 'wide' is an airy party wall's wide opening.
  const sameGrid = (p, qq) => JSON.stringify(p) === JSON.stringify(qq);
  function edgeDoors(kind, i, j) {
    const key = kind + i + ',' + j;
    let out = doorCache.get(key);
    if (out) return out;
    out = [];
    doorCache.set(key, out);
    const V = kind === 'V';
    const A = V ? siteOf(i - 1, j) : siteOf(i, j - 1), Bs = siteOf(i, j), sa = V ? 'E' : 'S', sb = V ? 'W' : 'N';
    const lv = levelAt(A, sa);
    if (lv !== levelAt(Bs, sb)) return out;              // split levels meet: a wall
    const lo = V ? Z(j) : X(i), hi = V ? Z(j + 1) : X(i + 1);
    const r = mkRng(hashInt(V ? 71 : 73, i, j, seed));
    const same = A.cluster.id === Bs.cluster.id;
    const crossA = V === A.spine.alongX, crossB = V === Bs.spine.alongX;   // the spine crosses the edge
    // Corridor walls and wing partitions meeting the edge: a door never straddles one.
    const cw = [...wallsOn(A, crossA), ...wallsOn(Bs, crossB)];
    const clear = (a, b) => cw.every((w) => w < a - 0.3 || w > b + 0.3) && out.every((d) => b < d.a - 1.4 || a > d.b + 1.4);
    const door = (w, a0, a1, leafP) => {
      for (let t = 0; t < 16; t++) {
        const a = q(a0 + r() * Math.max(0, a1 - a0 - w), 0.05), b = a + w;
        if (b > a1 + EPS || !clear(a, b)) continue;
        const leaf = r() < leafP ? { side: r() < 0.5 ? 0 : 1, hinge: r() < 0.5 ? 0 : 1, ang: range(r, 84, 100) } : null;
        const d = { a, b, h: 2.05, st: 'door', leaf, seal: null, key: key + '#' + out.length, lvl: lv, tier: null };
        out.push(d);
        return d;
      }
      return null;
    };
    const merge = (a, b, h, tier) => out.push({ a, b, h, st: 'merge', leaf: null, seal: null, key: key + '#' + out.length, lvl: lv, tier });
    const extra = () => { if (r() < 0.5) { const d = door(0.92, lo + 1.3, hi - 1.3, 0.55); if (d && r() < 0.5) d.seal = d.key; } };
    // Two wings of one building, one zone, whose room grids agree along this edge.
    const gA = gridOf(A), gB = gridOf(Bs);
    const wings = same && A.role === 'wing' && Bs.role === 'wing' && A.zone === Bs.zone && gA && gB && A.grammar === Bs.grammar;
    const hW = Math.min(wingH(A), wingH(Bs));
    if (same && crossA && onSpineRole(A) && onSpineRole(Bs)) {
      merge(A.lanes.spine.a, A.lanes.spine.b, Math.min(A.spineH, Bs.spineH), 'spine');
      // Side rooms run on along the spine; the lobby's end walls keep to the portal alone.
      if (A.role === 'spine' && Bs.role === 'spine' && !A.stretch && !Bs.stretch && A.zone === Bs.zone) {
        for (const [a, b] of [[lo, A.lanes.spine.a], [A.lanes.spine.b, hi]]) if (b - a >= 1) merge(a, b, A.roomH, 'bay');
      } else if (A.role === 'spine' && Bs.role === 'spine' && !A.stretch && !Bs.stretch) extra();
    } else if (same && !crossA && (A.role === 'wing' || Bs.role === 'wing') && !A.stretch && !Bs.stretch) {
      merge(A.lanes.finger.a, A.lanes.finger.b, Math.min(A.fingerH, Bs.fingerH), 'finger');
      // Along a column the rows either side of the finger run on.
      if (wings && sameGrid(gA.strips, gB.strips)) for (const [a, b] of gA.strips.flat()) merge(a, b, hW, 'bay');
      else if (A.stairSide !== sa && Bs.stairSide !== sb) extra();
    } else if (same && wings && sameGrid(gA.bays, gB.bays)) {
      // The backs of two columns: the bays run through, one in six keeping its party wall (with a
      // door where it fits).
      const walled = gA.bays.map((_, k) => hashInt(V ? 1 : 2, i * 64 + k, j, seed ^ 0xba0) % 6 === 0);
      gA.bays.forEach(([a, b], k) => { if (walled[k]) door(0.92, a + 0.35, b - 0.35, 0.55); });
      gA.bays.forEach(([a, b], k) => { if (!walled[k]) merge(a, b, hW, 'bay'); });
      if (!out.length) door(0.92, lo + 1.3, hi - 1.3, 0.55);
    } else if (same) {                                       // party wall
      if (A.stretch || Bs.stretch) return out;               // a stretch's flanks are blind
      door(0.92, lo + 1.3, hi - 1.3, 0.55);
      if (Arch.ZONE[A.zone].airy && Arch.ZONE[Bs.zone].airy && r() < Arch.CIRCULATION.party.airyWide) {
        const w = q(range(r, 3, 5), 0.05), h = q(range(r, 2.1, 2.4), 0.05);
        for (let t = 0; t < 12; t++) {
          const a = q(lo + 1.3 + r() * (hi - lo - 2.6 - w), 0.05);
          if (clear(a, a + w)) { merge(a, a + w, h, 'wide'); break; }
        }
      }
    } else {                                                 // building boundary
      if ((A.stretch && !crossA) || (Bs.stretch && !crossB)) return out;
      const w = q(range(r, 0.92, 1.2), 0.05);
      // The end of a spine run: the door sits on the spine, closing the axis.
      const sp = crossA && A.role === 'spine' ? A : crossB && Bs.role === 'spine' ? Bs : null;
      // A split level entered from outside its building: the door opens onto its stair hall. It
      // is the level's way in, so it is required: the hall's width is scanned (0.35 m off its
      // walls) for a place clear of both buildings' walls, narrowing to STAIR_DOOR if need be
      // (datumGroup only splits a column whose stair door fits at that width).
      const st = A.stairSide === sa ? A : Bs.stairSide === sb ? Bs : null;
      if (st) {
        const fl = st.lanes.finger, a0 = fl.a + 0.35, a1 = fl.b - 0.35, off = r();
        let s = null;
        for (let ww = q(Math.min(w, a1 - a0), 0.05); !s && ww >= STAIR_DOOR - EPS; ww = q(ww - 0.05, 0.05)) s = scanDoor(cw, a0, a1, ww, off);
        if (!s) throw new Error(`lab/gen.js: no door fits the stair hall at ${key}`);
        const leaf = { side: r() < 0.5 ? 0 : 1, hinge: r() < 0.5 ? 0 : 1, ang: range(r, 84, 100) };
        out.push({ a: s.a, b: s.b, h: 2.05, st: 'door', leaf, seal: null, key: key + '#0', lvl: lv, tier: null });
      } else if (!(sp && door(w, sp.lanes.spine.a + 0.35, sp.lanes.spine.b - 0.35, 1))) door(w, lo + 1.3, hi - 1.3, 1);
    }
    return out;
  }
  const cellRect = (i, j) => ({ x0: X(i), z0: Z(j), x1: X(i + 1), z1: Z(j + 1) });
  const cellDoors = (i, j) => ({ W: edgeDoors('V', i, j), E: edgeDoors('V', i + 1, j), N: edgeDoors('H', i, j), S: edgeDoors('H', i, j + 1) });

  return { X, Z, ix, iz, edgeDoors, cellRect, siteOf, depthOf, cellDoors, wingH, gridOf };
}
