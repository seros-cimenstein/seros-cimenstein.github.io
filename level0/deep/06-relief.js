/* level0/deep/06-relief.js — the deep level, layer 6: relief.
 * Owns the floor and ceiling of a place (reliefOf). A module either stamps the connector its
 * storey shares with the storey above or below (Arch.level0.connectorAt: a ramp hall, a stair, a
 * ladder room or a pit room, built cell for cell the same in both storeys, with its fittings:
 * the ladder, handrails), or now and then holds an enclosed room of its own: a low room, whose
 * ceiling steps down inside its doorway, or a sunken room, whose floor goes down from its doorway
 * by a ramp or a short flight of steps. Every change of height stands inside walls, so no edge
 * lies loose on an open floor. The relief belongs to the place, not to one eigenlayout, so every
 * layout of a region stands on the same floor.
 * Needs: 01-contract (CS, NC, CEIL, WALL_T); Arch (hash, rng, level0.connectorAt, STAIR,
 * STAIR_RISE).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const { hash, rng } = S.Arch;
    const { connectorAt, STAIR, STAIR_RISE } = S.Arch.level0;
    const { CS, NC, CEIL, WALL_T } = S;
    // Relief stays off the two outer rings of cells, so every seam, owned or open, meets flat
    // floor under a 2.6 m ceiling on both sides and no neighbour has to agree on anything.
    const LO = 2, HI = CS - 2;
    // Least ceiling-to-floor height at any cell corner: the body needs 1.75 m, a lamp 1.95 m.
    const HEADROOM = 2.05;
    const ROOM_KINDS = ['low-room', 'sunken-room'];
    const RELIEF_KINDS = ['ramp', 'stairs', 'ladder', 'pits'].concat(ROOM_KINDS);

    // A smooth world field about P modules across, 0..1.
    function fieldAt(cx, cz, seed, salt, P) {
      const fx = cx / P, fz = cz / P, x0 = Math.floor(fx), z0 = Math.floor(fz);
      const ease = (t) => t * t * (3 - 2 * t), tx = ease(fx - x0), tz = ease(fz - z0);
      const at = (x, z) => hash(x, z, salt, seed) / 4294967296;
      return (at(x0, z0) * (1 - tx) + at(x0 + 1, z0) * tx) * (1 - tz) +
        (at(x0, z0 + 1) * (1 - tx) + at(x0 + 1, z0 + 1) * tx) * tz;
    }

    // How much happens here, 0..1: a smooth field shades it across the maze and each building
    // leans its own way, so calm stretches give way to busy ones gradually.
    function eventfulnessOf(cx, cz, seed, cluster) {
      const field = fieldAt(cx, cz, seed, 0x7e11, 4), lean = hash(cluster.gx, cluster.gz, 0x7e12, seed) / 4294967296;
      return Math.min(1, Math.max(0, (0.6 * field + 0.4 * lean - 0.2) / 0.6));
    }

    const int = (rand, lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
    const apart = (p, q) => p.x0 >= q.x1 || q.x0 >= p.x1 || p.z0 >= q.z1 || q.z0 >= p.z1;

    // A walled rectangle [x0, x1) x [z0, z1) with doorways on its end walls: each wall run goes
    // on by half a thickness past its ends, so corners close and each jamb stands square.
    function roomWalls(box, doors) {
      const half = WALL_T / 2, out = [];
      const side = (line, at, a, b) => {
        const gaps = doors.filter((d) => d.line === line && d.at === at).sort((p, q) => p.from - q.from);
        let s = a;
        for (const g of gaps.concat([{ from: b, to: b }])) {
          if (g.from > s) {
            const lo = s - half, hi = g.from + half;
            out.push(line === 'x' ? { x0: at - half, z0: lo, x1: at + half, z1: hi } : { x0: lo, z0: at - half, x1: hi, z1: at + half });
          }
          s = g.to;
        }
      };
      side('x', box.x0, box.z0, box.z1); side('x', box.x1, box.z0, box.z1);
      side('z', box.z0, box.x0, box.x1); side('z', box.z1, box.x0, box.x1);
      return out;
    }

    // A room of one storey: 5-9 m long, 4-6 m wide, a 2 m doorway in one or both end walls.
    // low-room: inside the doorway the ceiling steps down 0.25 m once or twice (to no lower than
    // 2.1 m), back up towards a second doorway; the step faces are ceiling tile, like a bulkhead.
    // sunken-room: the floor goes down from the doorway wall, across the whole width, so its
    // sides run against the walls: a ramp of four cells at 1 in 4, or (more often) a flight of
    // 3-6 steps of STAIR_RISE (STAIR cells: the renderer and the walk take the plane in whole
    // risers, the first at the doorway). The ceiling stays, and the room stands tall.
    function roomFeature(rand, kind, lanes) {
      for (let tries = 0; tries < 12; tries++) {
        const long = int(rand, kind === 'sunken-room' ? 6 : 5, 9), short = int(rand, 4, 6), alongX = rand() < 0.5;
        const X = alongX ? long : short, Z = alongX ? short : long;
        const x0 = int(rand, LO, HI - X), z0 = int(rand, LO, HI - Z);
        const box = { x0, z0, x1: x0 + X, z1: z0 + Z };
        if (lanes.some((b) => !apart(box, b))) continue;
        const both = kind === 'low-room' && long >= 7 && rand() < 0.5;
        const first = rand() < 0.5 ? 0 : 1;
        const ends = both ? [0, 1] : [first];
        const doors = ends.map((e) => {
          const at = int(rand, 1, short - 3);
          const line = alongX ? 'x' : 'z', pos = e === 0 ? (alongX ? x0 : z0) : (alongX ? x0 + X : z0 + Z);
          const from = (alongX ? z0 : x0) + at;
          return { line, at: pos, from, to: from + 2, end: e };
        });
        // Cell (along a, across) -> its distance in cells from the nearest doorway end.
        const cells = [];
        for (let z = z0; z < z0 + Z; z++) for (let x = x0; x < x0 + X; x++) {
          const a = alongX ? x - x0 : z - z0;
          const d = Math.min(...ends.map((e) => (e === 0 ? a : long - 1 - a)));
          cells.push({ i: z * CS + x, a, d });
        }
        const R = { box, doors, walls: roomWalls(box, doors), cells: [] };
        if (kind === 'low-room') {
          const s1 = int(rand, 2, 3), steps = long - 1 - (both ? 2 * s1 : s1) >= 2 && rand() < 0.6 ? 2 : 1;
          const s2 = s1 + int(rand, 2, 3);
          for (const c of cells) {
            const n = (c.d >= s1 ? 1 : 0) + (steps === 2 && c.d >= s2 ? 1 : 0);
            R.cells.push({ i: c.i, fl: 0, flGx: 0, flGz: 0, ce: CEIL - 0.25 * n, ceGx: 0, ceGz: 0 });
          }
        } else {
          const sgn = ends[0] === 0 ? 1 : -1;
          const [n, run] = rand() < 0.6 ? [[3, 1], [5, 2], [6, 2]][int(rand, 0, 2)] : [0, 4];
          const k = (n ? n * STAIR_RISE : 1) / run, g = k * sgn;
          for (const c of cells) {
            const ramp = c.d < run, base = ends[0] === 0 ? -k * c.a : -k * (long - c.a);
            R.cells.push({ i: c.i, fl: ramp ? base : -k * run, flGx: ramp && alongX ? -g : 0, flGz: ramp && !alongX ? -g : 0,
              ce: CEIL, ceGx: 0, ceGz: 0, vari: ramp && n ? STAIR : 0 });
          }
        }
        return R;
      }
      return null;
    }

    // The relief of one place, as fresh per-cell planes (the reach repair may still cut a tread
    // into a copy), the walls that belong to the place (the same in every layout), the cells
    // other partitions keep off, the cells the walkability proof leaves out (a connector's own
    // inside, a pit), the lamps the place fixes (-1: the layout's choice), texture variants,
    // the connector cells the light bake keeps apart, the fittings, and the kinds it used.
    function reliefOf(r) {
      const { cx, cz, seed, cluster, macro } = r;
      const R = {
        fl: new Float64Array(NC), flGx: new Float32Array(NC), flGz: new Float32Array(NC),
        ceil: new Float64Array(NC).fill(CEIL), ceilGx: new Float32Array(NC), ceilGz: new Float32Array(NC),
        clear: new Uint8Array(NC), void: new Uint8Array(NC), lamp: new Int8Array(NC).fill(-1),
        vari: new Uint8Array(NC), conn: new Uint8Array(NC), walls: [], props: [], kinds: [], connector: null,
      };
      const paint = (cells) => {
        for (const c of cells) {
          R.fl[c.i] = c.fl; R.flGx[c.i] = c.flGx; R.flGz[c.i] = c.flGz;
          R.ceil[c.i] = c.ce; R.ceilGx[c.i] = c.ceGx; R.ceilGz[c.i] = c.ceGz;
          if (c.lamp !== undefined && c.lamp >= 0) R.lamp[c.i] = c.lamp;
          if (c.vari) R.vari[c.i] = c.vari;
        }
      };
      const con = connectorAt(cx, cz, seed);
      if (con) {
        paint(con.cells);
        R.clear.set(con.clear); R.void.set(con.void); R.conn.set(con.conn);
        R.walls.push(...con.walls);
        R.props.push(...con.props);
        R.kinds.push(con.kind);
        R.connector = con;
        return R;
      }
      const rand = rng(hash(cx, cz, 0x7e10, seed));
      const busy = eventfulnessOf(cx, cz, seed, cluster);
      if (rand() > 0.05 + 0.3 * busy) return R;
      // Each building leans to one kind of room.
      const lean = hash(cluster.gx, cluster.gz, 0x7e20, seed) / 4294967296;
      const kind = rand() < 0.25 + 0.5 * lean ? ROOM_KINDS[0] : ROOM_KINDS[1];
      // The spine lane, the building's main route, crosses the whole module: rooms keep off it.
      const { lane, width, alongX } = macro.spine;
      const lanes = macro.role === 'wing' ? []
        : [alongX ? { x0: 0, z0: lane - 1, x1: CS, z1: lane + width + 1 } : { x0: lane - 1, z0: 0, x1: lane + width + 1, z1: CS }];
      const room = roomFeature(rand, kind, lanes);
      if (!room) return R;
      paint(room.cells);
      R.walls.push(...room.walls);
      const { box } = room;
      for (let z = Math.max(0, box.z0 - 1); z < Math.min(CS, box.z1 + 1); z++) {
        for (let x = Math.max(0, box.x0 - 1); x < Math.min(CS, box.x1 + 1); x++) R.clear[z * CS + x] = 1;
      }
      // Two cells before each doorway stay clear as well.
      for (const d of room.doors) {
        for (let s = d.from; s < d.to; s++) for (let k = 1; k <= 2; k++) {
          const o = d.end === 0 ? d.at - k : d.at + k - 1;
          const x = d.line === 'x' ? o : s, z = d.line === 'x' ? s : o;
          if (x >= 0 && z >= 0 && x < CS && z < CS) R.clear[z * CS + x] = 1;
        }
      }
      R.kinds.push(kind);
      R.room = room;
      return R;
    }

    Object.assign(S, { reliefOf, eventfulnessOf, RELIEF_KINDS, HEADROOM });
    return function link() {};
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['06-relief'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
