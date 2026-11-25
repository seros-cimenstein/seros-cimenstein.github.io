/* level0/deep/04-walls.js — the deep level, layer 4: walls.
 * Owns one eigenlayout's plan pipeline, buildWalls (skeleton, faces, lights and the reach
 * repair are called from here), the face counter and budget (countFaces, withinFaceBudget)
 * and the rect helper.
 * Needs: 01-contract (CS, NC, WALL_T, SEAM_T, FACE_SLOTS, unit); 02-finishes
 * (finishOf); 05-skeleton (buildSkeleton); 06-relief (reliefOf); 07-faces-lights (makeFaces,
 * planLights); 08-reach (extractRooms, repairReachability); Arch (rng, hash, level0.bayOf,
 * level0.bayLines).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const Arch = S.Arch;
    const { rng, hash } = Arch;
    const { CS, NC, WALL_T, SEAM_T, FACE_SLOTS, unit, snap, finishOf } = S;
    let buildSkeleton, reliefOf, makeFaces, planLights, extractRooms, repairReachability;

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
      // The floor and ceiling belong to the place; this layout's walls keep off its ramps.
      const R = reliefOf(r);
      const { fl, flGx, flGz, ceil, ceilGx, ceilGz, clear, walls, kinds } = R;
      const onRamp = (p) => {
        for (let z = Math.floor(p.z0); z < Math.ceil(p.z1); z++) for (let x = Math.floor(p.x0); x < Math.ceil(p.x1); x++) {
          if (x >= 0 && z >= 0 && x < CS && z < CS && clear[z * CS + x]) return true;
        }
        return false;
      };
      const tint = new Uint8Array(NC).fill(finish.tint), lamp = new Uint8Array(NC);

      const slabs = [], doorCells = new Set();
      const budget = new Uint8Array(NC);
      const limit = FACE_SLOTS - 6;
      let guardCut = 0, piece = 0;
      // A building module plans along its circulation: the spine and core along the spine, a wing
      // along its finger (perpendicular to the spine).
      const wing = macro.role === 'wing';
      const turn = wing ? macro.spine.alongX : !macro.spine.alongX;
      // The spine lane is the building's main route: nothing stands in it, in a spine module or
      // through the core hall.
      const lane = wing ? null : [macro.spine.lane + 0.05, macro.spine.lane + macro.spine.width - 0.05];
      // Partitions stand on the building's half-bay lines, world-aligned, so walls in one building
      // line up with each other across its modules: u lines along this module's bay axis, v across.
      const bayGrid = Arch.level0.bayOf(cluster, seed), half = { pitch: bayGrid.pitch / 2, offset: bayGrid.offset };
      const bayAxisZ = wing === macro.spine.alongX;
      const lines = { u: Arch.level0.bayLines(half, bayAxisZ ? cz : cx), v: Arch.level0.bayLines(half, bayAxisZ ? cx : cz) };
      const rand = rng(hash(cx, cz, 0xb210 + 131 * k, seed)); // K eigenstates are real alternative plans
      const shift = recallTier === 'shifted-plan' ? (0.8 + 0.8 * unit(hash(cx, cz, 0x6a07, seed))) *
        (hash(cx, cz, 0x6a08, seed) & 1 ? 1 : -1) : 0;
      const rect = (a, b, c, d) => turn ? { x0: b, z0: a, x1: d, z1: c } : { x0: a, z0: b, x1: c, z1: d };
      const crosses = (p) => lane && (turn ? p.x0 < lane[1] && p.x1 > lane[0] : p.z0 < lane[1] && p.z1 > lane[0]);
      const bodyHit = (p) => bodyPoint && rectDistanceSq(p, bodyPoint.x, bodyPoint.z) < bodyPoint.r ** 2;
      // The place's own walls (a connector's, a room's) stand the same in every layout, so the
      // body can never be inside one; every other partition keeps off their clear cells.
      const place = (p, own) => {
        if (!own && bodyHit(p)) { guardCut++; return; }
        if (!own && (crosses(p) || onRamp(p))) return;
        countFaces(budget, p, 1);
        if (!withinFaceBudget(budget, p, limit)) { countFaces(budget, p, -1); return; }
        slabs.push(p);
      };
      const slab = (u0, v0, u1, v1) => {
        if (u1 - u0 > 0.015 && v1 - v0 > 0.015) place(rect(u0, v0, u1, v1), false);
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
      for (const p of walls) place(p, true);
      buildSkeleton(skeleton, { r, rand, lines, lane, seam, turn, h, v, pillar, free: (a, b, c, d) => !onRamp(rect(a, b, c, d)) });

      let guardedCell = -1;
      if (bodyPoint) {
        const x = Math.floor(bodyPoint.x), z = Math.floor(bodyPoint.z);
        if (x >= 0 && x < CS && z >= 0 && z < CS) guardedCell = z * CS + x;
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
      const walk = repairReachability(slabs, seams, seam, fl, flGx, flGz, ceil, ceilGx, ceilGz, doorCells, guardedCell, budget, R.void);
      const mesh = makeFaces(slabs, seams);
      for (let i = 0; i < CS; i++) {
        if (seam.W[i]) doorCells.add(i * CS);
        if (seam.E[i]) doorCells.add(i * CS + CS - 1);
        if (seam.N[i]) doorCells.add(i);
        if (seam.S[i]) doorCells.add(NC - CS + i);
      }
      const rooms = extractRooms(mesh.segN, doorCells);
      planLights({ lamp, segN: mesh.segN, ceil, fl, turn, r, finish, tier: recallTier, rooms, amp });
      // A connector fixes its own lamps, the same in both storeys and every layout; a two-cell
      // fixture of the layout's that it cuts in half goes as a whole.
      const step = turn ? CS : 1;
      for (let i = 0; i < NC; i++) {
        if (R.lamp[i] < 0) continue;
        if (lamp[i] === 4 && i - step >= 0 && R.lamp[i - step] < 0) lamp[i - step] = 0;
        else if (lamp[i] && i + step < NC && lamp[i + step] === 4 && R.lamp[i + step] < 0) lamp[i + step] = 0;
        lamp[i] = R.lamp[i];
      }
      // Recall loss dims a module; a connector keeps its storeys' light the same on both sides.
      const twin = R.connector && R.connector.kind !== 'pits';
      return { ...mesh, rooms, ceil, ceilGx, ceilGz, fl, flGx, flGz, tint, lamp, relief: kinds,
        vari: R.vari, conn: R.conn, voidCells: R.void, props: R.props, connector: R.connector ? R.connector.kind : null,
        mood: finish.mood * (r.recallLoss >= 3 && !twin ? 0.85 : 1), recallTier, guardCut,
        repairs: walk.repairs, pockets: walk.pockets };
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
      ({ buildSkeleton, reliefOf, makeFaces, planLights, extractRooms, repairReachability } = S);
    };
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['04-walls'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
