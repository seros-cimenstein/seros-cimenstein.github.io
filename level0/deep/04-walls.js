/* level0/deep/04-walls.js — the deep level, layer 4: walls.
 * Owns one eigenlayout's plan pipeline, buildWalls (skeleton, faces, lights and the reach
 * repair are called from here), the face counter and budget (countFaces, withinFaceBudget)
 * and the rect helper.
 * Needs: 01-contract (CS, NC, CEIL, WALL_T, SEAM_T, FACE_SLOTS, unit); 02-finishes
 * (finishOf); 05-skeleton (buildSkeleton); 07-faces-lights (makeFaces, planLights); 08-reach
 * (extractRooms, repairReachability); Arch (rng, hash, level0.bayOf, level0.bayLines).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const Arch = S.Arch;
    const { rng, hash } = Arch;
    const { CS, NC, CEIL, WALL_T, SEAM_T, FACE_SLOTS, unit, snap, finishOf } = S;
    let buildSkeleton, makeFaces, planLights, extractRooms, repairReachability;

    const SE = 0.0015;                // the owned seam face is just inside the DDA interval

    function rectDistanceSq(p, x, z) {
      const dx = Math.max(0, p.x0 - x, x - p.x1), dz = Math.max(0, p.z0 - z, z - p.z1);
      return dx * dx + dz * dz;
    }

    // Thin rectangular solids drive reachability and become cell-clipped renderer faces.
    function buildWalls(r, k, seam, bodyPoint, amp) {
      const { cx, cz, seed, depth, cluster, skeleton, macro } = r;
      const recallTier = r.recallOrder[k];
      const finish = finishOf(depth);
      const fl = new Float64Array(NC), flGx = new Float32Array(NC), flGz = new Float32Array(NC);
      const ceil = new Float64Array(NC).fill(CEIL), ceilGx = new Float32Array(NC), ceilGz = new Float32Array(NC);
      const tint = new Uint8Array(NC).fill(finish.tint), lamp = new Uint8Array(NC);

      const slabs = [], doorCells = new Set(), framed = new Set();
      const budget = new Uint8Array(NC);
      const limit = FACE_SLOTS - 6;
      let guardCut = 0, cuts = 0, piece = 0;
      // A building module plans along its circulation: the spine and core along the spine, a wing
      // along its finger (perpendicular to the spine). `band` is that lane in plan v.
      const wing = macro.role === 'wing';
      const turn = wing ? macro.spine.alongX : !macro.spine.alongX;
      const band = wing ? [macro.finger.lane, macro.finger.lane + 2] : [macro.spine.lane, macro.spine.lane + macro.spine.width];
      // The spine lane is the building's main route: nothing stands in it, in a spine module or
      // through the core hall.
      const lane = wing ? null : [band[0] + 0.05, band[1] - 0.05];
      // The building's bay lines along this module's bay axis (`bays`) and across it (`crossBays`).
      const bayGrid = Arch.level0.bayOf(cluster, seed);
      const bayAxisZ = wing === macro.spine.alongX;
      const bays = Arch.level0.bayLines(bayGrid, bayAxisZ ? cz : cx);
      const crossBays = Arch.level0.bayLines(bayGrid, bayAxisZ ? cx : cz);
      const rand = rng(hash(cx, cz, 0xb210 + 131 * k, seed)); // K eigenstates are real alternative plans
      const shift = recallTier === 'shifted-plan' ? (0.8 + 0.8 * unit(hash(cx, cz, 0x6a07, seed))) *
        (hash(cx, cz, 0x6a08, seed) & 1 ? 1 : -1) : 0;
      const cell = (u, v) => turn ? u * CS + v : v * CS + u;
      const rect = (a, b, c, d) => turn ? { x0: b, z0: a, x1: d, z1: c } : { x0: a, z0: b, x1: c, z1: d };
      // Chunk sides in plan space: the end of a wall running along u (alongU) or v, low or high.
      const sideOf = (alongU, high) => alongU ? (turn ? (high ? 'S' : 'N') : (high ? 'E' : 'W'))
        : (turn ? (high ? 'E' : 'W') : (high ? 'S' : 'N'));
      const edgeAt = (s) => s === 'W' ? (seam.ownW ? SE + SEAM_T : SE) : s === 'N' ? (seam.ownN ? SE + SEAM_T : SE) : CS - SE;
      const solidSeam = (s, a, b) => {
        for (let i = Math.max(0, Math.floor(a)); i < Math.min(CS, Math.ceil(b)); i++) if (seam[s][i]) return false;
        return true;
      };
      // End of a wall running along u (alongU) or v at cross-coordinate `at`: it meets the seam where the
      // seam is solid there, else it stops 1 m short of the seam's inner face so the strip stays a
      // passage past the opening.
      const reach = (alongU, high, at, t = WALL_T) => {
        const s = sideOf(alongU, high), edge = edgeAt(s);
        return solidSeam(s, at - t / 2, at + t / 2) ? edge : high ? edge - 1 : edge + 1;
      };
      const crosses = (p) => lane && (turn ? p.x0 < lane[1] && p.x1 > lane[0] : p.z0 < lane[1] && p.z1 > lane[0]);
      const bodyHit = (p) => bodyPoint && rectDistanceSq(p, bodyPoint.x, bodyPoint.z) < bodyPoint.r ** 2;
      const slab = (u0, v0, u1, v1) => {
        if (!(u1 - u0 > 0.015 && v1 - v0 > 0.015)) return;
        const p = rect(u0, v0, u1, v1);
        if (bodyHit(p)) { guardCut++; return; }
        if (crosses(p)) return;
        countFaces(budget, p, 1);
        if (!withinFaceBudget(budget, p, limit)) { countFaces(budget, p, -1); return; }
        slabs.push(p);
      };
      const h = (a, b, v, t = WALL_T) => slab(a, v - t / 2, b, v + t / 2);
      const v = (a, b, u, t = WALL_T) => slab(u - t / 2, a, u + t / 2, b);
      const move = (p, lo, hi) => {
        const n = piece++;
        return shift && (n === 0 || n === 3) ? Math.max(lo, Math.min(hi, p + shift)) : p;
      };
      const pillar = (u, v, w) => {
        u = move(u, 2.6, 13.4);
        slab(u - w / 2, v - w / 2, u + w / 2, v + w / 2);
      };
      // A framed door is a narrow doorway centred in its metre cell. It has no header: the
      // ceiling runs through at full height, as it does over every other opening.
      const opening = (horizontal, lo, hi, at, mid, width, frame = false) => {
        const run = horizontal ? h : v;
        mid = move(mid, lo + width / 2 + 0.48, hi - width / 2 - 0.48);
        // A framed door stays inside cells 2..13, clear of the threshold strip.
        if (frame) {
          const a = Math.max(2.5, lo + width / 2 + 0.48), b = Math.min(13.5, hi - width / 2 - 0.48);
          if (a > b) frame = false; else mid = Math.max(a, Math.min(b, mid));
        }
        if (frame) mid = Math.floor(mid) + 0.5;
        run(lo, mid - width / 2, at);
        run(mid + width / 2, hi, at);
        const i = horizontal ? cell(Math.floor(mid), Math.floor(at)) : cell(Math.floor(at), Math.floor(mid));
        doorCells.add(i);
        if (frame) framed.add(i);
        cuts++;
        return mid;
      };
      buildSkeleton(skeleton, { r, rand, band, bays, crossBays, h, v, pillar, opening, seam, sideOf, edgeAt, reach });

      let guardedCell = -1;
      if (bodyPoint) {
        const x = Math.floor(bodyPoint.x), z = Math.floor(bodyPoint.z);
        if (x >= 0 && x < CS && z >= 0 && z < CS) guardedCell = z * CS + x;
      }
      for (const c of framed) {
        const x = c % CS + 0.5, z = (c / CS | 0) + 0.5;
        // A recursive cross-wall can run past the aperture's jamb. Only record a
        // framed cell if its centre is still a usable standing-body doorway.
        if (slabs.some((p) => rectDistanceSq(p, x, z) < 0.35 ** 2)) framed.delete(c);
      }

      const seams = [];
      for (const side of ['W', 'N']) {
        if (!(side === 'W' ? seam.ownW : seam.ownN)) continue;
        for (let i = 0; i < CS;) {
          if (seam[side][i]) { i++; continue; }
          const a = i++;
          while (i < CS && !seam[side][i]) i++;
          seams.push(side === 'W' ? { x0: SE, z0: a, x1: SE + SEAM_T, z1: i, side } :
            { x0: a, z0: SE, x1: i, z1: SE + SEAM_T, side });
        }
      }
      const walk = repairReachability(slabs, seams, seam, fl, flGx, flGz, ceil, ceilGx, ceilGz, doorCells, guardedCell, budget);
      const mesh = makeFaces(slabs, seams);
      for (let i = 0; i < CS; i++) {
        if (seam.W[i]) doorCells.add(i * CS);
        if (seam.E[i]) doorCells.add(i * CS + CS - 1);
        if (seam.N[i]) doorCells.add(i);
        if (seam.S[i]) doorCells.add(NC - CS + i);
      }
      const rooms = extractRooms(mesh.segN, doorCells);
      planLights({ lamp, segN: mesh.segN, framed, ceil, fl, turn, r, finish, tier: recallTier, rooms, amp });
      const doors = Array.from(framed, (i) => ({ lx: i % CS, lz: (i / CS) | 0 }));
      return { ...mesh, doors, rooms, ceil, ceilGx, ceilGz, fl, flGx, flGz, tint, lamp,
        mood: finish.mood * (r.recallLoss >= 3 ? 0.85 : 1), recallTier, guardCut,
        repairs: walk.repairs, pockets: walk.pockets, cuts, wideGaps: cuts - framed.size };
    }

    // Count the same clipped edges as makeFaces(), before allocating geometry.
    function countFaces(count, p, delta) {
      const x0 = snap(p.x0), x1 = snap(p.x1), z0 = snap(p.z0), z1 = snap(p.z1);
      const x = Math.floor(x0), z = Math.floor(z0), lastX = Math.ceil(x1) - 1, lastZ = Math.ceil(z1) - 1;
      const endX = Math.floor(x1), endZ = Math.floor(z1);
      for (let i = x; i <= lastX; i++) { count[z * CS + i] += delta; count[endZ * CS + i] += delta; }
      for (let j = z; j <= lastZ; j++) { count[j * CS + x] += delta; count[j * CS + endX] += delta; }
    }

    function withinFaceBudget(count, p, limit) {
      const x0 = Math.floor(snap(p.x0)), x1 = Math.floor(snap(p.x1));
      const z0 = Math.floor(snap(p.z0)), z1 = Math.floor(snap(p.z1));
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
        if (count[z * CS + x] > limit) return false;
      }
      return true;
    }

    Object.assign(S, { rectDistanceSq, buildWalls, countFaces, withinFaceBudget });
    return function link() {
      ({ buildSkeleton, makeFaces, planLights, extractRooms, repairReachability } = S);
    };
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['04-walls'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
