/* level0/deep/03-props.js — the deep level, layer 3 of 13: props.
 * Owns the furniture: the prop box builders and pools, prop footprints and route checks,
 * wall anchoring, makeProp and buildProps.
 * Needs: 01-contract (CS); 04-walls (rectDistanceSq); 08-reach (WALK_STEP, WALK_RADIUS,
 * WALK_SIDE, floodWalkable); Arch (pace, hash, rng, level0.depthAt).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const { pace, hash, rng } = S.Arch;
    const { depthAt } = S.Arch.level0;
    const { CS } = S;
    let rectDistanceSq, WALK_STEP, WALK_RADIUS, WALK_SIDE, floodWalkable;

    /* ---------- Furniture: sparse, grounded objects and architectural errors --------------
       Props are collapsed with the plan, never animated. Each is a set of yawed boxes
       that render.js draws and collides. Placement protects thresholds and proves that
       the same 0.25 m walkable volume still connects after furniture is added. */
    const PMAT = { wood: 0, wood2: 1, fabric: 2, fabric2: 3, metal: 4, accent: 5, plant: 6, shade: 7 };
    const box = (lx, lz, y0, y1, hx, hz, mat, kx, kz) => ({
      lx, lz, y0, y1, hx, hz, mat, kx: kx || 0, kz: kz || 0,
    });
    const scaleBoxes = (boxes, s, dy) => boxes.map((b) => box(
      b.lx * s, b.lz * s, b.y0 * s + (dy || 0), b.y1 * s + (dy || 0),
      b.hx * s, b.hz * s, b.mat, b.kx, b.kz));
    const flipBoxes = (boxes, top) => boxes.map((b) => box(
      b.lx, b.lz, top - b.y1, top - b.y0, b.hx, b.hz, b.mat, b.kx, b.kz));
    const moveBoxes = (boxes, dx, dy, dz) => boxes.map((b) => box(
      b.lx + (dx || 0), b.lz + (dz || 0), b.y0 + (dy || 0), b.y1 + (dy || 0),
      b.hx, b.hz, b.mat, b.kx, b.kz));

    // A readable chair: four legs, a seat slab and a back that rises above it.
    function chairBoxes() {
      const out = [
        box(0, 0, 0.42, 0.49, 0.235, 0.225, PMAT.wood),
        box(0, -0.205, 0.49, 0.93, 0.235, 0.035, PMAT.wood2),
        box(0, 0.19, 0.49, 0.58, 0.235, 0.028, PMAT.wood),
      ];
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        out.push(box(sx * 0.195, sz * 0.175, 0, 0.42, 0.026, 0.026, PMAT.wood2));
      }
      return out;
    }
    // Couch: a deep seat, a tall back and two arms. Feet keep it off the carpet.
    function couchBoxes() {
      return [
        box(0, 0.02, 0.17, 0.45, 0.95, 0.36, PMAT.fabric),
        box(0, -0.345, 0.45, 0.94, 0.95, 0.105, PMAT.fabric2),
        box(-0.95, 0.02, 0.30, 0.70, 0.115, 0.40, PMAT.fabric2),
        box(0.95, 0.02, 0.30, 0.70, 0.115, 0.40, PMAT.fabric2),
        box(-0.82, 0.02, 0.06, 0.17, 0.06, 0.06, PMAT.metal),
        box(0.82, 0.02, 0.06, 0.17, 0.06, 0.06, PMAT.metal),
      ];
    }
    function deskBoxes() {
      const out = [
        box(0, 0, 0.70, 0.77, 0.75, 0.38, PMAT.wood),
        box(0, -0.32, 0.34, 0.70, 0.70, 0.03, PMAT.wood2),
      ];
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        out.push(box(sx * 0.66, sz * 0.30, 0, 0.70, 0.032, 0.032, PMAT.metal));
      }
      return out;
    }
    function tableBoxes() {
      const out = [box(0, 0, 0.70, 0.77, 0.70, 0.46, PMAT.wood2)];
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        out.push(box(sx * 0.61, sz * 0.37, 0, 0.70, 0.033, 0.033, PMAT.wood));
      }
      return out;
    }
    function cabinetBoxes(echo) {
      const out = [box(0, 0, 0.02, 1.62, 0.45, 0.26, PMAT.metal)];
      for (let i = 0; i < 6; i++) {
        const y = 0.16 + i * 0.235;
        out.push(box(0, 0.268, y, y + 0.19, 0.40, 0.022, PMAT.wood2));
        out.push(box(0, 0.298, y + 0.075, y + 0.10, 0.08, 0.012, PMAT.metal));
      }
      if (echo) {
        // The cabinet repeats its own drawer face, each copy a little smaller and further out.
        for (let i = 0; i < 4; i++) {
          const s = 1 - i * 0.16;
          out.push(box(0, 0.30 + i * 0.055, 0.30 + i * 0.14, 0.30 + i * 0.14 + 0.19 * s, 0.40 * s, 0.019, PMAT.wood));
        }
      }
      return out;
    }
    function chairStackBoxes() {
      // Three chairs overlapping in place, each a step smaller and turned a little.
      const out = [];
      const s = [1, 0.84, 0.68];
      for (let i = 0; i < 3; i++) {
        const c = scaleBoxes(chairBoxes(), s[i], 0.12 + i * 0.30);
        const a = (i * 17) * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
        for (const b of c) out.push(box(b.lx * ca - b.lz * sa, b.lx * sa + b.lz * ca, b.y0, b.y1, b.hx, b.hz, b.mat, 0, 0));
      }
      return out;
    }
    // Plant: a pot, a stem that bends past its own pot and keeps going, leaves along it.
    function plantBoxes() {
      const out = [box(0, 0, 0, 0.42, 0.16, 0.16, PMAT.accent)];
      let x = 0;
      for (let i = 0; i < 4; i++) {
        const y0 = 0.36 + i * 0.52;
        out.push(box(x * 0.5, 0, y0, y0 + 0.58, 0.025, 0.025, PMAT.plant, 0.22 + i * 0.16, 0.06));
        x += 0.22 + i * 0.12;
        if (i) {
          const a = i % 2 ? 0.30 : -0.30;
          out.push(box(x + a, 0.04, y0 + 0.30, y0 + 0.36, 0.23, 0.10, PMAT.plant, 0.12, 0));
          out.push(box(x - a * 0.6, -0.10, y0 + 0.16, y0 + 0.22, 0.17, 0.08, PMAT.plant, -0.08, 0));
        }
      }
      return out;
    }
    // Floor lamp: a base, a stem that leans, and a shade that runs through the ceiling.
    function lampBoxes() {
      const out = [
        box(0, 0, 0, 0.06, 0.17, 0.17, PMAT.metal),
        box(0, 0, 0.06, 2.32, 0.022, 0.022, PMAT.metal, 0.10, 0.02),
        box(0.24, 0.05, 2.32, 2.38, 0.22, 0.22, PMAT.shade),
        box(0.24, 0.05, 2.38, 2.74, 0.24, 0.24, PMAT.shade),
        box(0.24, 0.05, 2.74, 2.80, 0.26, 0.26, PMAT.metal),
      ];
      return out;
    }
    // Half of the ordinary desk is on the other side of the wall plane.
    function wallDeskBoxes() {
      const out = deskBoxes();
      for (const b of out) b.lz -= 0.34;
      return out;
    }
    // A chair whose seat half lives on the other side of the wall plane.
    function wallChairBoxes() {
      const out = chairBoxes();
      for (const b of out) { b.lz -= 0.30; b.kz = 0.18; }
      return out;
    }
    function ceilingChairBoxes(ceil) { return flipBoxes(chairBoxes(), ceil - 0.02); }
    function stretchedChairBoxes() {
      const seat = 0.42, shift = seat * 0.45;
      return chairBoxes().map((b) => box(b.lx * 0.85, b.lz,
        b.y0 === 0 ? 0 : b.y0 + shift, b.y1 + shift, b.hx * 0.85, b.hz, b.mat));
    }
    const ENTRY_PROPS = ['plain-chair', 'plain-desk', 'plain-cabinet', 'sunk-chair', 'wall-chair'];
    const MID_PROPS = [...ENTRY_PROPS, 'wall-desk', 'wall-sofa', 'clipped-table', 'stretched-chair', 'echo-cabinet', 'plant-pillar'];
    const DEEP_PROPS = [...MID_PROPS, 'couch-chain', 'lamp-through', 'stacked-chairs'];
    const LAST_PROPS = [...DEEP_PROPS, 'ceiling-chair'];
    const CHAIN_SCALES = [1, 0.78, 0.61, 0.48, 0.37], CHAIN_GAPS = [1.16, 0.90, 0.70, 0.55];

    // Squared distance to the closest wall, for ranking open sites in each room.
    function wallDistanceSq(pieces, x, z) {
      let best = 99;
      for (const p of pieces) {
        const ex = p.bx - p.ax, ez = p.bz - p.az, l2 = ex * ex + ez * ez;
        let t = l2 > 1e-12 ? ((x - p.ax) * ex + (z - p.az) * ez) / l2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const d = (x - (p.ax + ex * t)) ** 2 + (z - (p.az + ez * t)) ** 2;
        if (d < best) best = d;
      }
      return best;
    }
    // World-space footprint of one box (yaw + shear sampled at its two heights).
    function boxFootprint(prop, b) {
      const ca = Math.cos(prop.yaw), sa = Math.sin(prop.yaw);
      let x0 = 99, x1 = -99, z0 = 99, z1 = -99;
      for (const yy of [b.y0, b.y1]) {
        const cx = b.lx - b.kx * yy, cz = b.lz - b.kz * yy;
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          const qx = cx + sx * b.hx, qz = cz + sz * b.hz;
          const wx = prop.x + ca * qx - sa * qz, wz = prop.z + sa * qx + ca * qz;
          if (wx < x0) x0 = wx; if (wx > x1) x1 = wx;
          if (wz < z0) z0 = wz; if (wz > z1) z1 = wz;
        }
      }
      return { x0, x1, z0, z1 };
    }
    // Cells of the room raster that a prop blocks for the body. Only boxes whose visible
    // volume overlaps a standing body count: a chair buried under the floor does not.
    function propBlocksAt(prop, x, z, floorY, bodyR) {
      const ca = Math.cos(prop.yaw), sa = Math.sin(prop.yaw);
      const rx = x - prop.x, rz = z - prop.z;
      const lx = ca * rx + sa * rz, lz = -sa * rx + ca * rz;
      for (const b of prop.boxes) {
        if (b.y1 <= floorY + 0.12 || b.y0 >= floorY + 1.72) continue;
        const yMid = Math.max(b.y0, Math.min(b.y1, floorY + 0.9));
        const qx = lx + b.kx * yMid, qz = lz + b.kz * yMid;
        const dx = Math.max(Math.abs(qx - b.lx) - b.hx, 0);
        const dz = Math.max(Math.abs(qz - b.lz) - b.hz, 0);
        if (dx * dx + dz * dz < bodyR * bodyR) return true;
      }
      return false;
    }

    // Reuse the wall proof's physical raster instead of treating an entire metre
    // cell as solid. Commit accepted masks so multiple props can't pinch a route.
    function propKeepsRoute(prop, bounds, walk, trial) {
      const { state, height, queue, start } = walk, S = WALK_STEP, R = WALK_RADIUS, N = WALK_SIDE;
      for (let i = 0; i < state.length; i++) trial[i] = state[i] === 2 ? 1 : 0;
      const x0 = Math.max(0, Math.ceil((bounds.x0 - R) / S) - 1), x1 = Math.min(N - 1, Math.floor((bounds.x1 + R) / S) - 1);
      const z0 = Math.max(0, Math.ceil((bounds.z0 - R) / S) - 1), z1 = Math.min(N - 1, Math.floor((bounds.z1 + R) / S) - 1);
      for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) {
        const n = j * N + i;
        if (trial[n] && propBlocksAt(prop, (i + 1) * S, (j + 1) * S, height[n], R)) trial[n] = 0;
      }
      if (!trial[start]) return false;
      floodWalkable(trial, height, queue, start);
      if (trial.includes(1)) return false;
      state.set(trial);
      return true;
    }

    // An actual orthogonal wall face supplies both the clipping plane and the yaw.
    function wallAnchor(x, z, faces) {
      let best = 1.6, anchor = null;
      for (const s of faces) {
        if (s.seam || s.link || s.y0 !== undefined || s.len < 0.30) continue;
        if (s.ax === s.bx && z > s.az + 0.05 && z < s.bz - 0.05) {
          const d = Math.abs(x - s.ax);
          if (d <= 0.32 || d >= best) continue;
          const sign = Math.sign(x - s.ax);
          best = d;
          anchor = { x: s.ax + sign * 0.34, z, yaw: -sign * Math.PI / 2 };
        } else if (s.az === s.bz && x > s.ax + 0.05 && x < s.bx - 0.05) {
          const d = Math.abs(z - s.az);
          if (d <= 0.32 || d >= best) continue;
          const sign = Math.sign(z - s.az);
          best = d;
          anchor = { x, z: s.az + sign * 0.34, yaw: sign > 0 ? 0 : Math.PI };
        }
      }
      return anchor;
    }

    function makeProp(kind, depth, x, z, yaw, floorY, ceilY, rand) {
      let boxes, meta;
      switch (kind) {
        case 'plain-chair': boxes = chairBoxes(); break;
        case 'plain-desk': boxes = deskBoxes(); break;
        case 'plain-cabinet': boxes = cabinetBoxes(false); break;
        case 'stretched-chair': boxes = stretchedChairBoxes(); break;
        case 'clipped-table': boxes = tableBoxes(); floorY -= 0.28; break;
        case 'sunk-chair':
          boxes = chairBoxes();
          floorY -= depth === 3 ? 0.08 + rand() * 0.08 : 0.16 + rand() * 0.10;
          break;
        case 'wall-chair': boxes = wallChairBoxes(); break;
        case 'wall-desk': boxes = wallDeskBoxes(); break;
        case 'wall-sofa': boxes = moveBoxes(couchBoxes(), 0, 0, -0.34); break;
        case 'echo-cabinet': boxes = cabinetBoxes(true); break;
        case 'plant-pillar': boxes = plantBoxes(); break;
        case 'lamp-through': boxes = lampBoxes(); break;
        case 'stacked-chairs': boxes = chairStackBoxes(); meta = { copies: 3 }; break;
        case 'ceiling-chair': return { x, z, yaw, kind, boxes: ceilingChairBoxes(ceilY) };
        case 'couch-chain': {
          boxes = [];
          let lx = 0;
          for (let i = 0; i < CHAIN_SCALES.length; i++) {
            const last = i === CHAIN_SCALES.length - 1;
            const group = scaleBoxes(couchBoxes(), CHAIN_SCALES[i], last ? -0.36 : 0);
            for (const b of group) { b.lx += lx; boxes.push(b); }
            if (!last) lx += CHAIN_GAPS[i];
          }
          meta = { scales: CHAIN_SCALES.slice(), gaps: CHAIN_GAPS.slice() };
          break;
        }
      }
      const prop = { x, z, yaw, kind, boxes: moveBoxes(boxes, 0, floorY, 0) };
      if (meta) prop.meta = meta;
      return prop;
    }

    function buildProps(ctx) {
      const { r, k, rooms, segN, doorCells, fl, flGx, flGz, dark, ceil, ceilGx, ceilGz, segs, bodyPoint, walk, clear } = ctx;
      const { cx, cz, seed } = r, depth = depthAt(cx, cz);
      const { rate, tier } = pace(depth);
      if (!rooms.length || walk.start < 0 || hash(cx, cz, 0x51f0, seed) / 4294967296 >= rate) return [];
      const pool = tier === 'entry' ? ENTRY_PROPS : tier === 'mid' ? MID_PROPS : tier === 'deep' ? DEEP_PROPS : LAST_PROPS;
      const rand = rng(hash(cx, cz, 0x51f1 + k * 977, seed));
      rooms.sort((a, b) => b.cells - a.cells || a.ids[0] - b.ids[0]);
      const want = depth >= 6 && rooms[0].cells >= 45 && rand() < 0.14 ? 3 : depth > 3 && rand() < 0.43 ? 2 : 1;
      const out = [], occupied = [], trial = new Uint8Array(walk.state.length);
      const floorOK = (c) => !flGx[c] && !flGz[c] && (depth >= 6 || !dark[c]) && !clear?.has(c);
      const thresholds = Array.from(doorCells, (c) => ({ x: c % CS + 0.5, z: (c / CS | 0) + 0.5 }));
      // The circulation lanes stay clear: the spine lane through spine and core, the finger in a wing.
      const m = r.macro, wing = m?.role === 'wing';
      const laneX = m && (wing === m.spine.alongX);
      const lane = m && (wing ? [m.finger.lane, m.finger.lane + 2] : [m.spine.lane, m.spine.lane + m.spine.width]);
      const inLane = (f) => lane && (laneX ? f.x0 < lane[1] && f.x1 > lane[0] : f.z0 < lane[1] && f.z1 > lane[0]);
      for (const room of rooms) {
        if (room.cells < 9 || out.length >= want) break;
        if (room.light === 2) continue;
        const sites = [];
        for (const c of room.ids) {
          const x = c % CS + 0.5, z = (c / CS | 0) + 0.5;
          if (x < 2 || z < 2 || x >= 14 || z >= 14 || !floorOK(c) || inLane({ x0: x, x1: x, z0: z, z1: z })) continue;
          const dist = wallDistanceSq(segs, x, z);
          if (dist >= 0.36) sites.push({ x, z, dist });
        }
        if (!sites.length) continue;
        // Nearest the walls first: the pick from the first 24 hugs walls and corners, never mid-hall.
        sites.sort((a, b) => a.dist - b.dist);
        let rim = null;
        const limit = want === 3 && room.cells < 45 ? 2 : want;
        for (let attempt = 0; out.length < limit && attempt < 20; attempt++) {
          const kind = pool[(rand() * pool.length) | 0], wall = kind.startsWith('wall-');
          if (wall && !rim) rim = sites.map((s) => wallAnchor(s.x, s.z, segs)).filter(Boolean);
          const anchors = wall ? rim : sites;
          if (!anchors.length) continue;
          const a = anchors[(rand() * (wall ? anchors.length : Math.min(24, anchors.length))) | 0];
          const x = a.x, z = a.z, c = (z | 0) * CS + (x | 0), floorY = fl[c], ceilY = ceil[c];
          if (!floorOK(c)) continue;
          if (kind === 'ceiling-chair' && (ceilY < 2.6 || ceilY > 3.4 || ceilGx[c] || ceilGz[c])) continue;
          if (kind === 'lamp-through' && (ceilY - floorY < 2.37 || ceilY - floorY > 2.79)) continue;
          const yaw = wall ? a.yaw : ((rand() * 4) | 0) * Math.PI / 2 + (rand() - 0.5) * 0.3;
          const prop = makeProp(kind, depth, x, z, yaw, floorY, ceilY, rand);
          if (r.recallLoss >= 2 && !wall && kind !== 'ceiling-chair' && kind !== 'lamp-through') {
            for (const b of prop.boxes) { b.y0 -= 0.10; b.y1 -= 0.10; }
          }
          const p = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity };
          let blocked = false;
          for (const b of prop.boxes) {
            const f = boxFootprint(prop, b);
            if (f.x0 < 0.05 || f.x1 > CS - 0.05 || f.z0 < 0.05 || f.z1 > CS - 0.05 ||
              thresholds.some((d) => rectDistanceSq(f, d.x, d.z) < 1.05 ** 2) || inLane(f) ||
              bodyPoint && f.x0 < bodyPoint.x + 0.8 && f.x1 > bodyPoint.x - 0.8 &&
                f.z0 < bodyPoint.z + 0.8 && f.z1 > bodyPoint.z - 0.8) { blocked = true; break; }
            for (let bz = f.z0 | 0; bz <= (f.z1 | 0) && !blocked; bz++) for (let bx = f.x0 | 0; bx <= (f.x1 | 0); bx++) {
              const j = bz * CS + bx;
              if (!floorOK(j) || fl[j] !== floorY || !wall && segN[j] ||
                kind === 'ceiling-chair' && (ceil[j] !== ceilY || ceilGx[j] || ceilGz[j])) { blocked = true; break; }
            }
            if (blocked) break;
            p.x0 = Math.min(p.x0, f.x0); p.x1 = Math.max(p.x1, f.x1);
            p.z0 = Math.min(p.z0, f.z0); p.z1 = Math.max(p.z1, f.z1);
          }
          if (blocked || occupied.some((a) => p.x1 > a.x0 - 0.25 && p.x0 < a.x1 + 0.25 &&
            p.z1 > a.z0 - 0.25 && p.z0 < a.z1 + 0.25)) continue;
          if (!propKeepsRoute(prop, p, walk, trial)) continue;
          out.push(prop); occupied.push(p);
        }
      }
      return out;
    }

    Object.assign(S, { box, buildProps });
    return function link() {
      ({ rectDistanceSq, WALK_STEP, WALK_RADIUS, WALK_SIDE, floodWalkable } = S);
    };
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['03-props'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
