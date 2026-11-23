/* level0/deep/04-walls.js — the deep level, layer 4 of 13: walls.
 * Owns one eigenlayout's plan pipeline, buildWalls (skeleton, gallery, anomalies, props,
 * faces, lights and the reach repair are called from here), the face counter and budget
 * (countFaces, withinFaceBudget) and the rect/gap helpers.
 * Needs: 01-contract (CS, NC, CEIL, LINTEL, WALL_T, FACE_SLOTS, unit, snap); 02-finishes
 * (finishOf, clusterCeilings); 03-props (buildProps); 05-skeleton (buildSkeleton, GALLERY_Y,
 * buildGallery); 06-anomalies (buildRoomEcho, surfaceGlitch, applyAnomalies); 07-faces-lights
 * (makeFaces, planLights); 08-reach (extractRooms, WALK_SIDE, repairReachability); Arch (rng,
 * hash, level0.bayOf, level0.bayLines).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const Arch = S.Arch;
    const { rng, hash } = Arch;
    const { CS, NC, CEIL, LINTEL, WALL_T, FACE_SLOTS, unit, snap, finishOf, clusterCeilings,
      buildProps } = S;
    let buildSkeleton, GALLERY_Y, buildGallery, buildRoomEcho, surfaceGlitch, applyAnomalies,
      makeFaces, planLights, extractRooms, WALK_SIDE, repairReachability;

    const SE = 0.0015;                // the owned seam face is just inside the DDA interval

    function rectDistanceSq(p, x, z) {
      const dx = Math.max(0, p.x0 - x, x - p.x1), dz = Math.max(0, p.z0 - z, z - p.z1);
      return dx * dx + dz * dz;
    }

    function widestGap(mask) {
      let best = 0, width = 0;
      for (let i = 0; i < CS;) {
        if (!mask[i]) { i++; continue; }
        const start = i++;
        while (i < CS && mask[i]) i++;
        if (i - start > width) { best = start; width = i - start; }
      }
      return { centre: best + width * 0.5, width };
    }

    // Thin rectangular solids drive reachability and become cell-clipped renderer faces.
    function buildWalls(r, k, seam, bodyPoint, amp) {
      const { cx, cz, seed, depth, area, cluster, profile, skeleton, recallLoss, echo } = r;
      const recallTier = r.recallOrder[k], room0 = echo?.kind === 'room0';
      const finish = finishOf(room0 ? 'common' : area, cluster.h, depth);
      const fl = new Float64Array(NC), flGx = new Float32Array(NC), flGz = new Float32Array(NC);
      const ceil = new Float64Array(NC).fill(CEIL), ceilGx = new Float32Array(NC), ceilGz = new Float32Array(NC);
      const vari = new Uint8Array(NC).fill(finish.vari), tint = new Uint8Array(NC).fill(finish.tint);
      const uv = new Uint8Array(NC), dark = new Uint8Array(NC), lamp = new Uint8Array(NC);
      clusterCeilings(ceil, r);
      if (area === 'dark' && !room0) {
        const x0 = 2 + (cluster.h & 1), z0 = 2 + ((cluster.h >>> 1) & 1);
        for (let z = z0; z < z0 + 10; z++) dark.fill(1, z * CS + x0, z * CS + x0 + 10);
      }

      const slabs = [], details = [], doorCells = new Set(), header = new Set(), accentLights = [];
      const budget = new Uint8Array(NC);
      const limit = FACE_SLOTS - 6;
      let guardCut = 0, cuts = 0, rejected = false, piece = 0;
      const west = widestGap(seam.W), east = widestGap(seam.E), north = widestGap(seam.N), south = widestGap(seam.S);
      const score = (a, b) => a.width + b.width - 0.5 * Math.abs(a.centre - b.centre);
      // A building module plans along its circulation: the spine and core along the spine, a wing
      // along its finger (perpendicular to the spine). `band` is that lane in plan v.
      const spineRole = r.macro && r.macro.role !== 'wing' && !room0;
      const wingRole = r.macro && r.macro.role === 'wing' && !room0;
      const turn = spineRole ? !r.macro.spine.alongX : wingRole ? r.macro.spine.alongX
        : !room0 && score(north, south) > score(west, east);
      const laneMid = spineRole ? r.macro.spine.lane + r.macro.spine.width / 2 : wingRole ? r.macro.finger.lane + 1
        : Math.max(6.75, Math.min(9.25, turn ? (north.centre + south.centre) / 2 : (west.centre + east.centre) / 2));
      const band = spineRole ? [r.macro.spine.lane, r.macro.spine.lane + r.macro.spine.width]
        : wingRole ? [r.macro.finger.lane, r.macro.finger.lane + 2] : null;
      // The spine lane is the building's main route: nothing stands in it, in a spine module or
      // through the core hall. A finger lane keeps clear of anomalies. A core's hall features take
      // the larger side of the hall beside the lane (`hall`, plan v).
      const lane = spineRole ? [band[0] + 0.05, band[1] - 0.05] : null;
      const keep = lane || (band && [band[0] + 0.1, band[1] - 0.1]);
      const hall = r.macro?.role === 'core' && !room0
        ? (band[0] - 0.35 - 2 > 14 - band[1] - 0.35 ? { lo: 2, hi: band[0] - 0.35 } : { lo: band[1] + 0.35, hi: 14 }) : null;
      // The building's bay lines along this module's bay axis (`bays`) and across it (`crossBays`).
      const bayGrid = r.macro && !room0 && Arch.level0.bayOf(cluster, seed);
      const bayAxisZ = r.macro && (r.macro.role === 'wing') === r.macro.spine.alongX;
      const bays = bayGrid ? Arch.level0.bayLines(bayGrid, bayAxisZ ? cz : cx) : [];
      const crossBays = bayGrid ? Arch.level0.bayLines(bayGrid, bayAxisZ ? cx : cz) : [];
      const base = profile.baseCeil, rand = rng(hash(cx, cz, 0xb210 + 131 * k, seed)); // K eigenstates are real alternative plans
      const shift = recallTier === 'shifted-plan' ? (0.8 + 0.8 * unit(hash(cx, cz, 0x6a07, seed))) *
        (hash(cx, cz, 0x6a08, seed) & 1 ? 1 : -1) : 0;
      const cell = (u, v) => turn ? u * CS + v : v * CS + u;
      const rect = (a, b, c, d) => turn ? { x0: b, z0: a, x1: d, z1: c } : { x0: a, z0: b, x1: c, z1: d };
      // Chunk sides in plan space: the end of a wall running along u (alongU) or v, low or high.
      const sideOf = (alongU, high) => alongU ? (turn ? (high ? 'S' : 'N') : (high ? 'E' : 'W'))
        : (turn ? (high ? 'E' : 'W') : (high ? 'S' : 'N'));
      const edgeAt = (s) => s === 'W' ? (seam.ownW ? SE + WALL_T : SE) : s === 'N' ? (seam.ownN ? SE + WALL_T : SE) : CS - SE;
      const solidSeam = (s, a, b) => {
        for (let i = Math.max(0, Math.floor(a)); i < Math.min(CS, Math.ceil(b)); i++) if (seam[s][i]) return false;
        return true;
      };
      // End of a wall running along u (alongU) or v at cross-coordinate `at`: it meets the seam where the
      // seam is solid there, else it stops 1 m short so the strip stays a passage past the opening.
      const reach = (alongU, high, at, t = WALL_T) => {
        const s = sideOf(alongU, high);
        return solidSeam(s, at - t / 2, at + t / 2) ? edgeAt(s) : high ? CS - 1 : 1;
      };
      const crosses = (p, iv) => iv && (turn ? p.x0 < iv[1] && p.x1 > iv[0] : p.z0 < iv[1] && p.z1 > iv[0]);
      const bodyHit = (p) => bodyPoint && rectDistanceSq(p, bodyPoint.x, bodyPoint.z) < bodyPoint.r ** 2;
      const guarded = (p) => bodyHit(p) || crosses(p, lane);
      const patch = (u0, v0, u1, v1, paint) => {
        for (let v = v0; v < v1; v++) for (let u = u0; u < u1; u++) paint(cell(u, v), u - u0, v - v0);
      };
      const floorPatch = (u0, v0, u1, v1, y, gu = 0, gv = 0) => {
        gu = Math.fround(gu); gv = Math.fround(gv);
        patch(u0, v0, u1, v1, (i, du, dv) => {
          fl[i] = y + gu * du + gv * dv;
          flGx[i] = turn ? gv : gu; flGz[i] = turn ? gu : gv;
          if (area === 'common' && (y < 0 || gu || gv)) vari[i] = 4;
        });
      };
      const roofPatch = (u0, v0, u1, v1, y, gv = 0) => {
        gv = Math.fround(gv);
        patch(u0, v0, u1, v1, (i, du, dv) => {
          ceil[i] = y + gv * dv;
          ceilGx[i] = turn ? gv : 0; ceilGz[i] = turn ? 0 : gv;
        });
      };
      const reserve = (p, list, trim = false) => {
        if (bodyHit(p)) { guardCut++; rejected = true; return; }
        if (crosses(p, lane)) { rejected = true; return; }
        countFaces(budget, p, 1, trim);
        if (!withinFaceBudget(budget, p, limit)) {
          countFaces(budget, p, -1, trim);
          rejected = true;
          return;
        }
        list.push(p);
      };
      // A glazed bay, stair or stacked section is all-or-nothing, including when the
      // observer would land inside one of its pieces. Never leave a missing jamb/rail.
      const batch = (emit) => {
        const a = slabs.length, b = details.length;
        rejected = false;
        emit();
        if (!rejected) return true;
        while (slabs.length > a) countFaces(budget, slabs.pop(), -1);
        while (details.length > b) countFaces(budget, details.pop(), -1, true);
        return false;
      };
      const slab = (u0, v0, u1, v1, style) => {
        if (u1 - u0 > 0.015 && v1 - v0 > 0.015) reserve(Object.assign(rect(u0, v0, u1, v1), style), slabs);
      };
      const h = (a, b, v, t = WALL_T, style) => slab(a, v - t / 2, b, v + t / 2, style);
      const v = (a, b, u, t = WALL_T, style) => slab(u - t / 2, a, u + t / 2, b, style);
      const move = (p, lo, hi) => {
        const n = piece++;
        return shift && (n === 0 || n === 3) ? Math.max(lo, Math.min(hi, p + shift)) : p;
      };
      const pillar = (u, v, w, cross = false) => {
        u = move(u, 2.6, 13.4);
        const d = w / 2, t = cross ? w * 0.17 : d;
        slab(u - d, v - t, u + d, v + t);
        if (cross) slab(u - t, v - d, u + t, v + d);
      };
      const detail = (horizontal, a, b, at, y0, y1, material) => {
        if (y1 <= y0 || b - a < 0.015) return;
        const p = horizontal ? rect(a, at, b, at) : rect(at, a, at, b);
        reserve(Object.assign(p, { horizontal: horizontal !== turn, y0, y1, material }), details, true);
      };
      const markDoor = (horizontal, at, mid, headed) => {
        const i = horizontal ? cell(Math.floor(mid), Math.floor(at)) : cell(Math.floor(at), Math.floor(mid));
        doorCells.add(i);
        if (headed) header.add(i);
        cuts++;
      };
      const opening = (horizontal, lo, hi, at, mid, width, headed = false) => {
        const run = horizontal ? h : v;
        mid = move(mid, lo + width / 2 + 0.48, hi - width / 2 - 0.48);
        // A headed door stays inside cells 2..13, clear of the threshold strip.
        if (headed) {
          const a = Math.max(2.5, lo + width / 2 + 0.48), b = Math.min(13.5, hi - width / 2 - 0.48);
          if (a > b) headed = false; else mid = Math.max(a, Math.min(b, mid));
        }
        if (headed) mid = Math.floor(mid) + 0.5;
        run(lo, mid - width / 2, at);
        run(mid + width / 2, hi, at);
        markDoor(horizontal, at, mid, headed);
        return mid;
      };
      const window = (horizontal, a, b, at, top = base, material = 'glass', wallMaterial = 'partition') => {
        const run = horizontal ? h : v, sill = 0.85, head = Math.min(2.08, top - 0.16);
        run(a, b, at, 0.20, { y0: 0, y1: sill, material: wallMaterial, cap: 'coping' });
        run(a, b, at, 0.17, { y0: sill, y1: head, material });
        run(a, b, at, 0.20, { y0: head, y1: top, material: wallMaterial, cap: 'coping', underside: true });
      };
      const clearSite = (a, b, c, d, margin = 0.65) => {
        const p = rect(a, b, c, d);
        if (guarded(p) || crosses(p, keep)) return false;
        if (slabs.some((q) => p.x0 - margin < q.x1 && p.x1 + margin > q.x0 &&
          p.z0 - margin < q.z1 && p.z1 + margin > q.z0)) return false;
        for (let v = Math.floor(b); v < d; v++) for (let u = Math.floor(a); u < c; u++) {
          const i = cell(u, v);
          if (fl[i] || flGx[i] || flGz[i] || ceilGx[i] || ceilGz[i] || header.has(i)) return false;
        }
        return true;
      };
      const ctx = { r, rand, base, laneMid, band, hall, bays, crossBays, slabs, cell, patch, floorPatch, roofPatch, guarded, rect,
        slab, h, v, move, pillar, detail, markDoor, opening, window, batch, clearSite, accentLights,
        seam, sideOf, edgeAt, solidSeam, reach, amp };
      const hallSection = room0 ? buildRoomEcho(ctx, vari, uv) : buildSkeleton(skeleton, ctx);
      let gallery = !room0 && r.macro?.role === 'core' && (profile.kind === 'tall' || profile.kind === 'split')
        ? buildGallery(ctx) : null;
      let section = gallery ? 'raised-gallery' : hallSection;
      const anomalies = applyAnomalies(ctx, k, recallTier, vari, tint, uv);

      let guardedCell = -1;
      if (bodyPoint) {
        const x = Math.floor(bodyPoint.x), z = Math.floor(bodyPoint.z);
        if (x >= 0 && x < CS && z >= 0 && z < CS) {
          const c = guardedCell = z * CS + x;
          if (fl[c] || flGx[c] || flGz[c]) { guardCut++; fl[c] = flGx[c] = flGz[c] = 0; }
        }
      }
      for (const c of header) {
        const x = c % CS + 0.5, z = (c / CS | 0) + 0.5;
        // A recursive cross-wall can run past the aperture's jamb. Only set a
        // headed cell if its centre is still a usable standing-body doorway.
        if (slabs.some((p) => rectDistanceSq(p, x, z) < 0.35 ** 2)) { header.delete(c); continue; }
        ceil[c] = LINTEL + fl[c]; ceilGx[c] = ceilGz[c] = 0;
      }

      const seams = [];
      for (const side of ['W', 'N']) {
        if (!(side === 'W' ? seam.ownW : seam.ownN)) continue;
        for (let i = 0; i < CS;) {
          if (seam[side][i]) { i++; continue; }
          const a = i++;
          while (i < CS && !seam[side][i]) i++;
          seams.push(side === 'W' ? { x0: SE, z0: a, x1: SE + WALL_T, z1: i, side } :
            { x0: a, z0: SE, x1: i, z1: SE + WALL_T, side });
        }
      }
      const repair = () => repairReachability(slabs, seams, seam, fl, flGx, flGz, ceil, ceilGx, ceilGz, doorCells, guardedCell, budget);
      const kept = gallery && { slabs: slabs.slice(), fl: fl.slice(), flGx: flGx.slice(), flGz: flGz.slice(),
        doors: new Set(doorCells), budget: budget.slice() };
      let walk = repair();
      // The gallery stands only as built: when the repair cuts its balustrade or treads, or the deck
      // is not reached, this plan is rebuilt without it.
      if (gallery && !(walk.pockets === 0 && gallery.slabs.every((p) => slabs.includes(p)) &&
        gallery.cells.every(({ i, y }) => fl[i] === y && !flGx[i] && !flGz[i]) &&
        gallery.deck.every((i) => walk.state[(4 * (i / CS | 0) + 1) * WALK_SIDE + 4 * (i % CS) + 1] === 2))) {
        slabs.length = 0;
        for (const p of kept.slabs) if (!gallery.slabs.includes(p)) slabs.push(p);
        fl.set(kept.fl); flGx.set(kept.flGx); flGz.set(kept.flGz); budget.set(kept.budget);
        doorCells.clear();
        for (const c of kept.doors) doorCells.add(c);
        for (const p of gallery.slabs) countFaces(budget, p, -1);
        for (const { i } of gallery.cells) fl[i] = flGx[i] = flGz[i] = 0;
        gallery = null;
        section = hallSection;
        walk = repair();
      }
      const mesh = makeFaces(slabs, seams, details);
      for (let i = 0; i < CS; i++) {
        if (seam.W[i]) doorCells.add(i * CS);
        if (seam.E[i]) doorCells.add(i * CS + CS - 1);
        if (seam.N[i]) doorCells.add(i);
        if (seam.S[i]) doorCells.add(NC - CS + i);
      }
      const rooms = extractRooms(mesh.segN, doorCells);
      const killed = planLights({ lamp, segN: mesh.segN, header, dark, ceil, fl, area: room0 ? 'common' : area,
        turn, seam, r, finish, tier: recallTier, room0, accents: accentLights, rooms, amp, laneMid });
      // Recollection always degrades: with no working lamp to lose, the surface smears.
      if (recallLoss >= 1 && killed === 0 && !anomalies.includes('uv-glitch')) {
        surfaceGlitch(patch, uv, vari, rng(hash(cx, cz, 0xcf77 + k, seed)), depth, recallLoss);
        anomalies.push('uv-glitch');
      }
      // Furniture keeps off the gallery's stair, the row at its foot and the deck: the deck is
      // reached by the stair alone.
      const clear = gallery && new Set([...gallery.stair.flat(), ...gallery.deck,
        ...gallery.stair[0].map((i, j) => 2 * i - gallery.stair[1][j])]);
      const props = buildProps({ r, k, rooms, segN: mesh.segN, doorCells, fl, flGx, flGz, dark, ceil, ceilGx, ceilGz,
        segs: mesh.segs, bodyPoint, walk, clear });
      const doors = Array.from(header, (i) => ({ lx: i % CS, lz: (i / CS) | 0 }));
      return { ...mesh, doors, props, rooms, ceil, ceilGx, ceilGz, fl, flGx, flGz, vari, tint, uv, dark, lamp,
        mood: finish.mood * (recallLoss >= 3 ? 0.85 : 1), section, anomalies, recallTier, guardCut,
        repairs: walk.repairs, pockets: walk.pockets, cuts, wideGaps: cuts - header.size,
        gallery: gallery && { y: GALLERY_Y, stair: gallery.stair, deck: gallery.deck } };
    }

    // Count the same clipped edges and horizontal trim as makeFaces(), before allocating geometry.
    function countFaces(count, p, delta, trim = false) {
      const x0 = snap(p.x0), x1 = snap(p.x1), z0 = snap(p.z0), z1 = snap(p.z1);
      const x = Math.floor(x0), z = Math.floor(z0), lastX = Math.ceil(x1) - 1, lastZ = Math.ceil(z1) - 1;
      if (trim) {
        if (p.horizontal) for (let i = x; i <= lastX; i++) count[z * CS + i] += delta;
        else for (let j = z; j <= lastZ; j++) count[j * CS + x] += delta;
        return;
      }
      const endX = Math.floor(x1), endZ = Math.floor(z1), cap = p.cap ? delta * (p.underside ? 2 : 1) : 0;
      for (let i = x; i <= lastX; i++) { count[z * CS + i] += delta; count[endZ * CS + i] += delta; }
      for (let j = z; j <= lastZ; j++) { count[j * CS + x] += delta; count[j * CS + endX] += delta; }
      if (cap) for (let j = z; j <= lastZ; j++) for (let i = x; i <= lastX; i++) count[j * CS + i] += cap;
    }

    function withinFaceBudget(count, p, limit) {
      const x0 = Math.floor(snap(p.x0)), x1 = Math.floor(snap(p.x1));
      const z0 = Math.floor(snap(p.z0)), z1 = Math.floor(snap(p.z1));
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
        if (count[z * CS + x] > limit) return false;
      }
      return true;
    }

    Object.assign(S, { rectDistanceSq, widestGap, buildWalls, countFaces, withinFaceBudget });
    return function link() {
      ({ buildSkeleton, GALLERY_Y, buildGallery, buildRoomEcho, surfaceGlitch, applyAnomalies,
        makeFaces, planLights, extractRooms, WALK_SIDE, repairReachability } = S);
    };
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['04-walls'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
