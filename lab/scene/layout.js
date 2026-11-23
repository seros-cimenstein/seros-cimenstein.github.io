// Cell layout for the /?lab building: runs a cell's plan through gen.buildCell and records the
// boxes and lamps it emits. Pure (no three.js, no DOM), so the browser world and the Node
// checks (tools/lab/lab-check.mjs, tools/lab/lab-sheet.mjs) lay cells out identically.
//
// Boxes longer than a bucket tile are chopped at tile lines so meshes stay small and light
// bakes stay local. C.steps holds every walkable top (kind 'step' and 'floor') for physics.js.

export const TILE = 10;                // bucket tile (m)
export const TILE_P = 9.6;             // tile for periodic (stretch) boxes: a multiple of 0.6 and 2.4
export const STEP = 0.5;
export const STEP_P = 0.6;
export const MAX_LAMPS = 128;
const BOUNCE_Y = 0.08;                 // default bounce plane: just above a floor at y = 0

export function hash3(x, y, z, s) {
  let h = (x * 374761393 + y * 668265263 + z * 1274126177 + s * 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function chopAt(a, b, tile) {
  if (b - a <= tile + 0.5) return null;
  const k = Math.floor(a / tile) * tile + tile;
  return k > a + 0.5 && k < b - 0.5 ? k : (a + b) / 2;
}

// toggle(key) -> { key, on } is shared by both sides of a sealable opening; now() is the clock
// layoutMs is measured with.
export function layoutCell(gen, i, j, epoch, toggle, now = () => performance.now()) {
  const key = i + ',' + j;
  const t0 = now();
  const P = gen.plan(i, j, epoch);
  const C = {
    i, j, key, epoch, P, rect: gen.cellRect(i, j), boxes: [], lamps: [], rooms: P.rooms,
    state: 'layout', meshes: [], panel: null, specs: [], job: null, uLv: null, verts: 0, lampsDropped: 0,
  };
  // room / periodic override o.room / o.periodic (a room's builder passes its own without
  // copying every options object).
  function box(x0, y0, z0, x1, y1, z1, o = {}, room = o.room, periodic = !!o.periodic) {
    if (x0 > x1) [x0, x1] = [x1, x0];
    if (y0 > y1) [y0, y1] = [y1, y0];
    if (z0 > z1) [z0, z1] = [z1, z0];
    if (!o.rot) {
      const tile = periodic ? TILE_P : TILE;
      const cx = chopAt(x0, x1, tile);
      if (cx !== null) { box(x0, y0, z0, cx, y1, z1, o, room, periodic); return box(cx, y0, z0, x1, y1, z1, o, room, periodic); }
      const cz = chopAt(z0, z1, tile);
      if (cz !== null) { box(x0, y0, z0, x1, y1, cz, o, room, periodic); return box(x0, y0, cz, x1, y1, z1, o, room, periodic); }
    }
    const b = {
      lx0: x0, ly0: y0, lz0: z0, lx1: x1, ly1: y1, lz1: z1,
      mat: o.mat || null, kind: o.kind || 'wall', room: room || key,
      phys: o.phys !== false, ray: o.ray !== false, occl: o.occl !== false && !o.tog,
      render: o.render !== false && !!o.mat, ao: o.ao !== false,
      faces: o.faces || null, step: o.step || (periodic ? STEP_P : STEP), rot: o.rot || null,
      tog: o.tog || null, periodic,
      x0, y0, z0, x1, y1, z1,
    };
    if (b.periodic && b.step < 2) b.step = STEP_P;
    if (b.rot) {
      const { yaw, px, pz } = b.rot, c = Math.cos(yaw), s = Math.sin(yaw);
      b.x0 = b.z0 = Infinity; b.x1 = b.z1 = -Infinity;
      for (const lx of [x0, x1]) for (const lz of [z0, z1]) {
        const dx = lx - px, dz = lz - pz, wx = px + c * dx + s * dz, wz = pz - s * dx + c * dz;
        b.x0 = Math.min(b.x0, wx); b.x1 = Math.max(b.x1, wx); b.z0 = Math.min(b.z0, wz); b.z1 = Math.max(b.z1, wz);
      }
    }
    C.boxes.push(b);
    return b;
  }
  // o.bounceY: absolute height of the plane the lamp's one bounce comes off (its room's floor).
  function lamp(x, z, H, o) {
    if (C.lamps.length >= MAX_LAMPS) { C.lampsDropped++; return null; }
    const L = {
      li: C.lamps.length, cell: C, x, y: H - 0.03, z, H, w: o.w, d: o.d, I: o.I, R: o.R, circuit: o.circuit,
      mode: o.mode, base: o.base, room: o.room, tint: o.tint, by: o.bounceY ?? BOUNCE_Y,
      seq: '', seqT: 0, after: 'on', level: 0, phase: hash3(i, j, C.lamps.length, 5) * 100,
    };
    L.R2 = L.R * L.R; L.Ep = L.I / ((L.y - L.by) ** 2 + 0.3);
    L.orig = { mode: L.mode, base: L.base };
    C.lamps.push(L);
    return L;
  }
  gen.buildCell(P, { box, lamp, mat: (d) => d, toggle });
  C.phys = C.boxes.filter((b) => b.phys);
  C.steps = C.boxes.filter((b) => b.kind === 'step' || b.kind === 'floor');
  C.rays = C.boxes.filter((b) => b.ray);
  C.occl = C.boxes.filter((b) => b.occl);
  C.seals = [];
  for (const rm of C.rooms) for (const s of rm.seals || []) {
    const mid = (s.a + s.b) / 2;
    const p = s.s === 'N' ? [mid, rm.z0] : s.s === 'S' ? [mid, rm.z1] : s.s === 'W' ? [rm.x0, mid] : [rm.x1, mid];
    C.seals.push({ tg: s.tg, x: p[0], z: p[1], room: rm });
  }
  C.layoutMs = now() - t0;
  return C;
}
