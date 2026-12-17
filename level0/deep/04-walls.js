/* level0/deep/04-walls.js — the deep level, layer 4: walls.
 * Owns one eigenlayout's plan pipeline, buildWalls (skeleton, faces, lights and the reach
 * repair are called from here), the face counter and budget (countFaces, withinFaceBudget)
 * and the rect helper.
 * Needs: 01-contract (CS, NC, WALL_T, SEAM_T, FACE_SLOTS, unit); 02-finishes
 * (finishOf, stairFloor); 05-skeleton (buildSkeleton); 06-relief (reliefOf); 07-faces-lights (makeFaces,
 * planLights); 08-reach (extractRooms, repairReachability); Arch (rng, hash, level0.bayOf,
 * level0.bayLines).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const Arch = S.Arch;
    const { rng, hash } = Arch;
    const { CS, NC, WALL_T, SEAM_T, FACE_SLOTS, unit, snap, finishOf, stairFloor } = S;
    let buildSkeleton, reliefOf, makeFaces, planLights, extractRooms, repairReachability;

    const SE = 0.0015;                // the owned seam face is just inside the DDA interval

    function rectDistanceSq(p, x, z) {
      const dx = Math.max(0, p.x0 - x, x - p.x1), dz = Math.max(0, p.z0 - z, z - p.z1);
      return dx * dx + dz * dz;
    }

    // Thin rectangular solids drive reachability and become cell-clipped renderer faces.
    function buildWalls(r, k, seam, bodyPoint, amp, allowWing = true) {
      const { cx, cz, seed, depth, cluster, skeleton, macro } = r;
      const recallTier = r.recallOrder[k];
      const finish = finishOf(depth);
      // The floor and ceiling belong to the place; this layout's walls keep off its ramps.
      const R = reliefOf(r);
      const { fl, flGx, flGz, ceil, ceilGx, ceilGz, open, clear, walls, bounded, kinds } = R;
      const onRamp = (p) => {
        for (let z = Math.floor(p.z0); z < Math.ceil(p.z1); z++) for (let x = Math.floor(p.x0); x < Math.ceil(p.x1); x++) {
          if (x >= 0 && z >= 0 && x < CS && z < CS && clear[z * CS + x]) return true;
        }
        return false;
      };
      const row = r.biome && r.biome.level === 3 ? Arch.BIOMES[r.biome.index] : null;
      const tint = new Uint8Array(NC).fill(Arch.BIOMES[r.fin.finC].light.lamp ? 2 + r.fin.finC : finish.tint), lamp = new Uint8Array(NC);

      const slabs = [], doorCells = new Set();
      const boundedList = bounded ? bounded.slice() : [];
      const budget = new Uint8Array(NC);
      const limit = FACE_SLOTS - 8;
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
      // A storey above or below starts from the ground storey's plan of the same place (its
      // walls are seeded from physCx) and storeyRand changes some of it, so the floor above
      // reads as the same room, slightly wrong.
      const storey = Arch.level0.storeyOf(cx), pcx = Arch.level0.physCx(cx);
      const rand = rng(hash(pcx, cz, 0xb210 + 131 * k, seed)); // K eigenstates are real alternative plans
      const storeyRand = storey !== 0 ? rng(hash(cx, cz, 0xd3a7 + 97 * k, seed)) : null;
      const twinSeed = r.pair ? hash(Math.min(r.pair.a.cx, r.pair.b.cx), Math.min(r.pair.a.cz, r.pair.b.cz), 0xe170 + 73 * k, seed) : 0;
      const shift = recallTier === 'shifted-plan' ? (0.75 + 0.75 * unit(hash(cx, cz, 0x6a07 + k * 19, seed))) *
        (hash(cx, cz, 0x6a08 + k * 13, seed) & 1 ? 1 : -1) : 0;
      const rect = (a, b, c, d) => turn ? { x0: b, z0: a, x1: d, z1: c } : { x0: a, z0: b, x1: c, z1: d };
      const crosses = (p) => lane && (turn ? p.x0 < lane[1] && p.x1 > lane[0] : p.z0 < lane[1] && p.z1 > lane[0]);
      const bodyHit = (p) => bodyPoint && rectDistanceSq(p, bodyPoint.x, bodyPoint.z) < bodyPoint.r ** 2;
      // Partitions keep 1.2 m off a module edge that stands any seam wall, so none ends a hand's
      // width short of one, and 0.6 m off an edge open along its whole length (u, v: this
      // module's plan axes).
      const edgeClear = (s) => seam[s].every(Boolean) ? 0.6 : 1.2;
      const margin = turn ? { u0: edgeClear('N'), u1: edgeClear('S'), v0: edgeClear('W'), v1: edgeClear('E') }
        : { u0: edgeClear('W'), u1: edgeClear('E'), v0: edgeClear('N'), v1: edgeClear('S') };
      const uMin = margin.u0, uMax = CS - margin.u1, vMin = margin.v0, vMax = CS - margin.v1;
      // The place's own walls (a connector's, a room's) stand the same in every layout, so the
      // body can never be inside one; every other partition keeps off their clear cells.
      const place = (p, own) => {
        if (!own && bodyHit(p)) { guardCut++; return false; }
        if (!own && (crosses(p) || onRamp(p))) return false;
        countFaces(budget, p, 1);
        if (!withinFaceBudget(budget, p, limit)) { countFaces(budget, p, -1); return false; }
        slabs.push(p);
        return true;
      };
      const slab = (u0, v0, u1, v1) => {
        if (u1 - u0 <= 0.015 || v1 - v0 <= 0.015) return false;
        if (u0 < uMin - 1e-6 || u1 > uMax + 1e-6 || v0 < vMin - 1e-6 || v1 > vMax + 1e-6) return false;
        return place(rect(u0, v0, u1, v1), false);
      };
      // A low wall: a bounded slab from y0 to y1 with a capped top, kept inside the margin and
      // the face budget like any partition. Low enough to see over and to jump.
      const stub = (u0, v0, u1, v1, y0 = 0, y1 = 0.88) => {
        if (u1 - u0 <= 0.05 || v1 - v0 <= 0.05) return false;
        if (u0 < uMin - 1e-6 || u1 > uMax + 1e-6 || v0 < vMin - 1e-6 || v1 > vMax + 1e-6) return false;
        const p = { ...rect(u0, v0, u1, v1), y0, y1, cap: true };
        if (bodyHit(p)) { guardCut++; return false; }
        if (crosses(p) || onRamp(p)) return false;
        countFaces(budget, p, 1); countCaps(budget, p, 1);
        if (!withinFaceBudget(budget, p, limit)) { countFaces(budget, p, -1); countCaps(budget, p, -1); return false; }
        boundedList.push(p);
        return true;
      };
      // An atomic group: every piece fn() places stays, or (fn() false) none of them does.
      const batch = (fn) => {
        const sBefore = slabs.length, bBefore = boundedList.length;
        if (fn()) return true;
        while (slabs.length > sBefore) countFaces(budget, slabs.pop(), -1);
        while (boundedList.length > bBefore) {
          const q = boundedList.pop();
          countFaces(budget, q, -1); countCaps(budget, q, -1);
        }
        return false;
      };
      // A solid wall run with a non-walkable viewing cut anchored strictly between full-height
      // chunky jamb walls on both ends (never a doorway header beam):
      //   'eye-slot'   : sill 0..1.12 m + upper wall 1.82..2.60 m (0.70 m eye-level viewing window)
      //   'floor-slot' : anchored wall 0.50..2.60 m (surreal floor-level carpet & light peek slit)
      //   'clerestory' : solid wall 0..2.02 m stopping 0.58 m short of the acoustic ceiling
      //   'chest'      : solid wall 0..1.28 m between full-height jambs (see over, cannot jump)
      // Atomic: if any piece fails margin/body/budget, falls back cleanly to a plain full wall.
      const windowWall = (alongU, fixed, a, b, winStart, winEnd, mode = 'eye-slot', t = WALL_T) => {
        const halfT = t / 2;
        const span = (p0, p1) => alongU
          ? [p0, fixed - halfT, p1, fixed + halfT]
          : [fixed - halfT, p0, fixed + halfT, p1];
        const okJambs = winStart - a >= 0.55 && b - winEnd >= 0.55 && winEnd - winStart >= 0.85;
        if (!okJambs) return alongU ? h(a, b, fixed, t) : v(a, b, fixed, t);
        const j0 = span(a, winStart), j1 = span(winEnd, b), wm = span(winStart, winEnd);
        const placed = batch(() => {
          if (!slab(j0[0], j0[1], j0[2], j0[3]) || !slab(j1[0], j1[1], j1[2], j1[3])) return false;
          if (mode === 'eye-slot') return stub(wm[0], wm[1], wm[2], wm[3], 0, 1.12) && stub(wm[0], wm[1], wm[2], wm[3], 1.82, 2.6);
          if (mode === 'floor-slot') return stub(wm[0], wm[1], wm[2], wm[3], 0.50, 2.6);
          if (mode === 'clerestory') return stub(wm[0], wm[1], wm[2], wm[3], 0, 2.02);
          return stub(wm[0], wm[1], wm[2], wm[3], 0, 1.28);
        });
        if (placed) return true;
        return alongU ? h(a, b, fixed, t) : v(a, b, fixed, t);
      };
      const move = (p, lo, hi) => {
        const n = piece++;
        return shift && (n === 0 || n === 3) ? Math.max(lo, Math.min(hi, p + shift)) : p;
      };
      const h = (a, b, vPos, t = WALL_T) => slab(a, vPos - t / 2, b, vPos + t / 2);
      const v = (a, b, uPos, t = WALL_T) => slab(uPos - t / 2, a, uPos + t / 2, b);
      const mass = (u0, v0, u1, v1) => slab(u0, v0, u1, v1);
      const pillar = (u, vPos, w) => {
        if (skeleton === 'pillar-nave') u = move(u, Math.max(2.0, uMin + w / 2), Math.min(14.0, uMax - w / 2));
        const vv = Math.max(vMin + w / 2, Math.min(vMax - w / 2, vPos));
        return slab(u - w / 2, vv - w / 2, u + w / 2, vv + w / 2);
      };
      for (const p of walls) place(p, true);
      for (const p of boundedList) { countFaces(budget, p, 1); countCaps(budget, p, 1); }
      const wanted = !!(allowWing && row && row.fitted && r.biome.core && wing && skeleton === 'open-floor');
      const candidate = wanted && !R.connector && !clear.some(Boolean) ? r.biome : null;
      const biome = buildSkeleton(skeleton, {
        r, k, rand, storeyRand, twinSeed, shift, recallTier, recallLoss: r.recallLoss,
        // Never displace a connector, structural column or local change of level.
        biome: candidate,
        lines, lane, seam, turn, margin, h, v, mass, pillar, stub, windowWall, batch,
        free: (a, b, c, d) => !onRamp(rect(a, b, c, d)),
      });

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
      const walk = repairReachability(slabs, seams, seam, fl, flGx, flGz, ceil, ceilGx, ceilGz, doorCells, guardedCell, budget, R.void, boundedList);
      const mesh = makeFaces(slabs, seams, boundedList);
      for (let i = 0; i < CS; i++) {
        if (seam.W[i]) doorCells.add(i * CS);
        if (seam.E[i]) doorCells.add(i * CS + CS - 1);
        if (seam.N[i]) doorCells.add(i);
        if (seam.S[i]) doorCells.add(NC - CS + i);
      }
      const rooms = extractRooms(mesh.segN, doorCells);
      const rejection = candidate ? guardCut ? 'body guard' : !biome ? 'placement' :
        walk.repairs ? 'repair' : walk.pockets ? 'pocket' : validateWing(mesh, biome, walk, seam, R) : null;
      planLights({ lamp, segN: mesh.segN, ceil, fl, open, turn, r, finish, tier: recallTier, rooms, amp,
        territory: row ? r.biome : null });
      // A connector fixes its own lamps, the same in both storeys and every layout; a two-cell
      // fixture of the layout's that it cuts in half goes as a whole.
      const step = turn ? CS : 1;
      for (let i = 0; i < NC; i++) {
        if (R.lamp[i] < 0) continue;
        if (!R.conn[i] && R.lamp[i] > 0 && mesh.segN[i]) continue;
        if (lamp[i] === 4 && i - step >= 0 && R.lamp[i - step] < 0) lamp[i - step] = 0;
        else if (lamp[i] && i + step < NC && lamp[i + step] === 4 && R.lamp[i + step] < 0) lamp[i + step] = 0;
        lamp[i] = R.lamp[i];
      }
      // Recall loss dims a module; a connector keeps its storeys' light the same on both sides.
      const twin = !!R.connector;
      return { ...mesh, rooms, ceil, ceilGx, ceilGz, fl, flGx, flGz, open, tint, lamp, relief: kinds,
        wanted, finF: stairFloor(r, R), finW: r.fin.finW, finC: r.fin.finC,
        // The survey path describes a complete assembly, never a repaired fragment.
        rejection, biome: biome && !rejection && !walk.repairs && !walk.pockets ? biome : null,
        vari: R.vari, conn: R.conn, voidCells: R.void, props: R.props, connector: R.connector ? R.connector.kind : null,
        mood: finish.mood * (r.recallLoss >= 3 && !twin ? 0.85 : 1), recallTier, guardCut,
        repairs: walk.repairs, pockets: walk.pockets };
    }

    // Use the repair flood for connectivity, then check the actual emitted
    // faces between raster nodes. Never retain the flood in the layout cache.
    function validateWing(mesh, wing, walk, seam, R) {
      const { WALK_SIDE: n, WALK_STEP: step, WALK_RADIUS: radius } = S;
      if (mesh.maxFaces > FACE_SLOTS) return 'face budget';
      const cell = x => Math.max(0, Math.min(n - 1, Math.round(x / step) - 1));
      const reached = (x,z) => walk.state[cell(z) * n + cell(x)] === 2;
      for (const side of ['W','E','N','S']) {
        let connected = false;
        for (let i = 0; i < CS; i++) {
          if (!seam[side][i]) continue;
          const p = i + .5;
          connected ||= side === 'W' ? reached(.5,p) : side === 'E' ? reached(CS-.5,p) :
            side === 'N' ? reached(p,.5) : reached(p,CS-.5);
          if (!seam[side][i+1]) {
            if (!connected) return 'blocked exit';
            connected = false;
          }
        }
      }
      for (let i = 1; i < wing.path.length; i++) {
        const [a,b] = wing.path[i-1], [c,d] = wing.path[i];
        const steps = Math.max(1, Math.ceil(Math.hypot(c-a,d-b) / .1));
        for (let j = 0; j <= steps; j++) {
          const x = a + (c-a)*j/steps, z = b + (d-b)*j/steps, k = Math.floor(z)*CS + Math.floor(x);
          if (!reached(x,z) || R.void[k] || R.ceil[k] - R.fl[k] < 1.75) return 'unsupported path';
          for (const f of mesh.segs) {
            const dx = Math.max(0, Math.min(f.ax,f.bx)-x, x-Math.max(f.ax,f.bx));
            const dz = Math.max(0, Math.min(f.az,f.bz)-z, z-Math.max(f.az,f.bz));
            if (dx*dx + dz*dz < radius*radius) return 'blocked path';
          }
        }
      }
      return null;
    }
    // Count the same clipped edges as makeFaces(), before allocating geometry.
    function countFaces(count, p, delta) {
      const x0 = snap(p.x0), x1 = snap(p.x1), z0 = snap(p.z0), z1 = snap(p.z1);
      const x = Math.floor(x0), z = Math.floor(z0), lastX = Math.ceil(x1) - 1, lastZ = Math.ceil(z1) - 1;
      const endX = Math.floor(x1), endZ = Math.floor(z1);
      for (let i = x; i <= lastX; i++) { count[z * CS + i] += delta; count[endZ * CS + i] += delta; }
      for (let j = z; j <= lastZ; j++) { count[j * CS + x] += delta; count[j * CS + endX] += delta; }
    }

    // A bounded slab's horizontal caps, its top under the ceiling and its underside over the
    // floor, take one face in each cell they cover, as makeFaces() clips them.
    function countCaps(count, p, delta) {
      if (!p.cap) return;
      const n = (p.y1 < 2.59 ? 1 : 0) + (p.y0 > 0.01 ? 1 : 0);
      if (!n) return;
      const x0 = snap(p.x0), x1 = snap(p.x1), z0 = snap(p.z0), z1 = snap(p.z1);
      for (let z = Math.floor(z0); z < Math.ceil(z1); z++) for (let x = Math.floor(x0); x < Math.ceil(x1); x++) {
        count[z * CS + x] += delta * n;
      }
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
