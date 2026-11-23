/* level0/deep/05-skeleton.js — the deep level, layer 5 of 13: skeleton.
 * Owns the building skeleton per grammar: buildSkeleton, the spine and its low strip
 * (lowSpineAt, buildSpine), the wings, the hall features (hallAt, buildBasin,
 * buildDoubleSkin, buildFacadeCourt) and the raised gallery (buildGallery).
 * Needs: 01-contract (CS, GRAMMARS, ROOM_GRAMMARS); Arch (clusterOf, zoneOf, macroOf,
 * sectionOf, hash, level0.depthAt, level0.isLandmark, level0.nearFinger, level0.bayOf,
 * level0.bayLines).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const Arch = S.Arch;
    const { clusterOf, zoneOf, macroOf, sectionOf, hash } = Arch;
    const { depthAt, isLandmark } = Arch.level0;
    const { CS, GRAMMARS, ROOM_GRAMMARS } = S;

    function buildSkeleton(grammar, g) {
      const { r, rand, base, band, slab, h, v, move, pillar, opening, window, markDoor, detail, clearSite, edgeAt, sideOf, reach } = g;
      const { area, depth } = r;
      if (r.macro?.role === 'wing' && ROOM_GRAMMARS.some((i) => GRAMMARS[i] === grammar)) return buildWing(g, grammar);
      switch (grammar) {
        case 'spine-corridor': return buildSpine(g);
        case 'bsp-suite': {
          // Rooms close against the seam walls: the root is the whole chunk, and a partition that
          // ends on a chunk edge prefers a station where that seam is solid. In a core the first
          // split is the spine lane: two partitions from seam to seam, one door each, and the suite
          // divides the halves either side.
          const u0 = edgeAt(sideOf(true, false)), v0 = edgeAt(sideOf(false, false));
          const u1 = edgeAt(sideOf(true, true)), v1 = edgeAt(sideOf(false, true));
          const goal = 4 + (rand() * 4 | 0), gaps = [];
          // A child partition that ends on its parent wall stays clear of that wall's door.
          const blocksDoor = (horizontal, lo, hi, at) => gaps.some((g) => g.horizontal !== horizontal &&
            (Math.abs(g.at - lo) < 0.2 || Math.abs(g.at - hi) < 0.2) && at > g.a - 0.6 && at < g.b + 0.6);
          const divide = ([a, b, c, d, level]) => {
            const w = c - a, l = d - b;
            const horizontal = l >= 5.6 && (w < 5.6 || l * (0.83 + 0.34 * rand()) > w);
            const start = horizontal ? b : a, end = horizontal ? d : c;
            let lo = horizontal ? a : b, hi = horizontal ? c : d, at = start;
            const edgeLo = lo === (horizontal ? u0 : v0), edgeHi = hi === (horizontal ? u1 : v1);
            // Door clearance first, then a station whose chunk-edge ends land on solid seam.
            let clear = -1;
            for (let tries = 0; tries < 6; tries++) {
              at = start + 2.8 + (end - start - 5.6) * rand();
              if (blocksDoor(horizontal, lo, hi, at)) continue;
              if ((!edgeLo || reach(horizontal, false, at) === lo) && (!edgeHi || reach(horizontal, true, at) === hi)) { clear = -1; break; }
              if (clear < 0) clear = at;
            }
            if (clear >= 0) at = clear;
            if (edgeLo) lo = reach(horizontal, false, at);
            if (edgeHi) hi = reach(horizontal, true, at);
            // Doors sit toward a corner, as in a real suite: centred doors line up into long through-views.
            const near = rand() < 0.5, mid = near ? lo + 1.3 + 1.2 * rand() : hi - 1.3 - 1.2 * rand();
            const choice = rand(), headed = choice < 0.28 && base > 2.4;
            const width = headed ? 1.15 + 0.25 * rand() : 1.2 + 0.8 * rand();
            if (choice > 0.72 && depth >= 4 && base > 2.35 &&
              (area === 'clinical' || area === 'white' || area === 'common') && hi - lo > 4.8) {
              const run = horizontal ? h : v, door = lo + 1.5, glass = hi - 1.65;
              run(lo, door - 0.65, at); run(door + 0.65, glass - 0.6, at); run(glass + 0.6, hi, at);
              window(horizontal, glass - 0.6, glass + 0.6, at, base, 'glass', area === 'clinical' ? 'clinicWall' : 'partition');
              markDoor(horizontal, at, door, false);
              gaps.push({ horizontal, at, a: door - 0.65, b: door + 0.65 });
            } else {
              const m = opening(horizontal, lo, hi, at, mid, width, headed);
              gaps.push({ horizontal, at, a: m - width / 2, b: m + width / 2 });
            }
            if (horizontal) return [[a, b, c, at, level + 1], [a, at, c, d, level + 1]];
            return [[a, b, at, d, level + 1], [at, b, c, d, level + 1]];
          };
          // Split the largest open region first, so the room budget spreads over the whole chunk
          // instead of one corner taking every partition and leaving a hall behind.
          const open = [];
          if (band) {
            const lo = band[0] - 0.08, hi = band[1] + 0.08;
            for (const at of [lo, hi]) {
              const a = reach(true, false, at), b = reach(true, true, at), width = 1.0 + 0.4 * rand();
              const m = opening(true, a, b, at, a + (b - a) * (0.2 + 0.6 * rand()), width);
              gaps.push({ horizontal: true, at, a: m - width / 2, b: m + width / 2 });
            }
            open.push([u0, v0, u1, lo, 0], [u0, hi, u1, v1, 0]);
          } else open.push([u0, v0, u1, v1, 0]);
          for (let rooms = open.length; rooms < goal;) {
            let pick = -1, most = 0;
            for (let i = 0; i < open.length; i++) {
              const [a, b, c, d, level] = open[i], size = (c - a) * (d - b);
              if (level < 4 && Math.max(c - a, d - b) >= 5.6 && size > most) { most = size; pick = i; }
            }
            if (pick < 0) break;
            open.push(...divide(open.splice(pick, 1)[0]));
            rooms++;
          }
          return null;
        }
        case 'pillar-nave': {
          const n = rand() < 0.5 ? 3 : 4, pitch = n === 3 ? 3.7 + 0.35 * rand() : 2.85 + 0.25 * rand();
          const start = (16 - pitch * (n - 1)) / 2, width = 0.6 + 0.25 * rand();
          const miss = (rand() * n * n) | 0, twice = rand() < 0.45, drift = 0.35 + 0.2 * rand();
          const cross = depth >= 4 && (area === 'clinical' || area === 'common') && rand() < 0.35;
          for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
            const p = j * n + i;
            if (p !== miss && !(twice && p === (miss + n) % (n * n))) {
              pillar(start + i * pitch + (p === (miss + 1) % (n * n) ? drift : 0), start + j * pitch, width, cross);
            }
          }
          h(start - 0.25, start + pitch * 1.57, start + pitch * 0.53, 0.24);
          if (rand() < 0.55) h(start + pitch * 0.73, start + (n - 1) * pitch + 0.35, start + pitch * (n - 1.55), 0.24);
          return null;
        }
        case 'split-basin': return buildBasin(g);
        case 'double-skin': return buildDoubleSkin(g);
        case 'facade-court': return buildFacadeCourt(g);
      }
    }

    // Is the next chunk along this spine a low corridor too? Then the low ceiling runs through the strip.
    function lowSpineAt(x, z, seed, cluster, area) {
      if (depthAt(x, z) < 3 || isLandmark(x, z)) return false;
      const next = clusterOf(x, z, seed);
      if (next.id !== cluster.id || zoneOf(next, depthAt(x, z), seed) !== area) return false;
      return macroOf(x, z, seed, next).role === 'spine' && sectionOf(next.h, area, depthAt(x, z)).baseCeil >= 2.75;
    }

    // The cluster's corridor: two walls on the seam portal's lane, a row of rooms behind each, one
    // door per room. Under a tall section the corridor runs low and opens into the core hall. The
    // rooms' cross walls stand on the building's bay lines along the spine (each plan keeps its own
    // subset), so rooms run on across the spine seams. Where a side's seam carries the finger
    // portal, the corridor wall stops at the finger band and two cross walls run on to the seam:
    // the branch into the wing. The corridor itself stays clear: it is the building's main route.
    function buildSpine(g) {
      const { r, rand, base, h, v, opening, detail, roofPatch, floorPatch, clearSite, reach, sideOf, seam } = g;
      const { cx, cz, seed, area, cluster, macro } = r, { lane, width, alongX } = macro.spine, finger = macro.finger.lane;
      const lo = lane - 0.08, hi = lane + width + 0.08, blind = area === 'hotel' || area === 'clinical';
      if (base >= 2.75) {
        const dx = alongX ? 1 : 0, dz = 1 - dx;
        roofPatch(lowSpineAt(cx - dx, cz - dz, seed, cluster, area) ? 0 : 2, lane,
          lowSpineAt(cx + dx, cz + dz, seed, cluster, area) ? CS : 14, lane + width, 2.4);
      }
      const gaps = { [lo]: [], [hi]: [] }, rooms = [];
      for (const [at, far] of [[lo, false], [hi, true]]) {
        const u0 = reach(true, false, at), u1 = reach(true, true, at), crossSide = sideOf(false, far);
        const branch = seam[crossSide][finger] && seam[crossSide][finger + 1] ? [finger - 0.08, finger + 2.08] : null;
        const ends = [u0, u1];
        if (branch) ends.push(...branch);
        for (const u of g.bays) {
          if (rand() < 0.3 || branch && Arch.level0.nearFinger(u, finger)) continue;
          if (ends.every((e) => Math.abs(e - u) >= 1.2)) ends.push(u);
        }
        ends.sort((p, q) => p - q);
        for (let i = 0; i + 1 < ends.length; i++) {
          const a = ends[i], b = ends[i + 1];
          if (branch && a === branch[0]) gaps[at].push([a, b]);
          else if (b - a < 2.4) h(a, b, at);
          else {
            const doorW = 0.95 + 0.25 * rand();
            const gap = opening(true, a, b, at, a + (b - a) * (0.3 + 0.4 * rand()), doorW);
            gaps[at].push([gap - doorW / 2, gap + doorW / 2]);
            rooms.push({ a, b, at, far });
            if (blind && base > 2.1) {
              // A blind door on the corridor face beside the real one (axial-gallery's bay).
              const side = far ? 1 : -1, u = gap - a > b - gap ? a + 0.90 : b - 0.90;
              if (Math.abs(u - gap) >= doorW / 2 + 0.55) {
                const face = at - side * 0.08;
                detail(true, u - 0.45, u + 0.45, face, 0.02, 2.07, 'uprightDoor');
                detail(true, u + 0.28, u + 0.35, face - side * 0.02, 1.02, 1.08, 'brass');
              }
            }
          }
          if (i > 0) {
            if (far) v(at, reach(false, true, a), a);
            else v(reach(false, false, a), at, a);
          }
        }
      }
      // Some corridors keep a sunken room: a step down one metre in from its door.
      if (rooms.length && rand() < 0.6) {
        const room = rooms[(rand() * rooms.length) | 0];
        const ua = Math.max(2, Math.ceil(room.a + 1)), ub = Math.min(14, Math.floor(room.b - 1));
        const va = room.far ? Math.ceil(room.at) + 1 : 2, vb = room.far ? 14 : Math.floor(room.at) - 1;
        if (ub - ua >= 2 && vb - va >= 2 && clearSite(ua, va, ub, vb, 0.25)) floorPatch(ua, va, ub, vb, -0.15 - 0.15 * rand());
      }
      return null;
    }

    // A wing: its finger corridor runs edge to edge along the finger lane, and its rooms stand in
    // the building's bays (world-aligned lines across the finger), so a room runs on across a seam
    // the finger crosses and a bay partition continues across a wing's back seam. The bay lines are
    // the building's; each eigenlayout keeps its own subset with its own doors and suites, and one
    // in three leaves the finger unwalled (an aisle past open bays), so a remeasured plan is a real
    // alternative. The grammar is the treatment: bsp-suite splits deep bays into suites,
    // axial-gallery keeps nearly every bay as a cell (a blind door beside the real one in hotels and
    // clinics), slab-field keeps few lines and opens its bays wide onto the finger.
    const WING_TREATMENT = {
      'bsp-suite': { keep: 0.75, split: 0.6, door: [0.95, 0.25], blind: false },
      'axial-gallery': { keep: 0.92, split: 0, door: [0.9, 0.2], blind: true },
      'slab-field': { keep: 0.45, split: 0, door: [1.6, 1.0], blind: false },
    };
    function buildWing(g, grammar) {
      const { r, rand, base, band, bays, crossBays, h, v, opening, detail, reach, seam, sideOf } = g;
      const { cx, cz, seed, cluster, area } = r, { alongX } = r.macro.spine, L0 = Arch.level0;
      const t = WING_TREATMENT[grammar], walled = rand() >= 0.33;
      const blind = t.blind && (area === 'hotel' || area === 'clinical') && base > 2.1;
      // Toward the spine row of the same building (spine rooms or the core hall, across its open
      // seam), the end bay continues the spine rooms: their cross walls run on from the seam's posts
      // to the first bay line, at most one bay deep.
      const grid = L0.bayOf(cluster, seed), pitch = grid.pitch;
      const spineLines = crossBays.filter((s) => !L0.nearFinger(s, band[0]));
      const sameBuilding = (nx, nz, role) => {
        const next = clusterOf(nx, nz, seed);
        return depthAt(nx, nz) >= 3 && !isLandmark(nx, nz) && next.id === cluster.id && macroOf(nx, nz, seed, next).role === role;
      };
      const towardSpine = [false, true].filter((high) => {
        const d = high ? 1 : -1, nx = cx + (alongX ? 0 : d), nz = cz + (alongX ? d : 0);
        return sameBuilding(nx, nz, 'spine') || sameBuilding(nx, nz, 'core');
      });
      // Back to back with a wing of the same building (across an open back seam), the bays that run
      // on across the seam close on one back wall, on the building's cross line nearest the seam in
      // whichever module the seam's hash picks (the other if that one has no line), so both modules
      // agree and a bay is never deeper than its own side plus the neighbour's.
      const vIndex = alongX ? cx : cz;
      const backWall = (far) => {
        const d = far ? 1 : -1, nx = cx + (alongX ? d : 0), nz = cz + (alongX ? 0 : d);
        if (!sameBuilding(nx, nz, 'wing')) return null;
        const mask = seam[sideOf(false, far)];
        let open = 0;
        for (let i = 1; i < CS; i++) open += mask[i];
        if (open < 8) return null;
        const low = far ? vIndex : vIndex - 1;
        const lowAt = L0.bayLines(grid, low).filter((s) => s >= band[1] + 2.2).pop();
        const highAt = L0.bayLines(grid, low + 1).filter((s) => s <= band[0] - 2.2)[0];
        const pick = hash(low, alongX ? cz : cx, 0xbac, seed) & 1
          ? (highAt !== undefined ? 'high' : lowAt !== undefined ? 'low' : null)
          : (lowAt !== undefined ? 'low' : highAt !== undefined ? 'high' : null);
        return pick === (far ? 'low' : 'high') ? (far ? lowAt : highAt) : null;
      };
      for (const [at, far] of [[band[0] - 0.08, false], [band[1] + 0.08, true]]) {
        const u0 = reach(true, false, at), u1 = reach(true, true, at), back = (u) => reach(false, far, u);
        // The lines nearest the module's ends always stand, so a bay running on across a seam the
        // finger crosses closes within a pitch of it; the lines between are this plan's choice.
        const fit = bays.filter((u) => u - u0 >= 1 && u1 - u >= 1);
        const lines = fit.filter((u, i) => rand() < t.keep || i === 0 || i === fit.length - 1);
        const backAt = backWall(far);
        if (backAt != null) h(reach(true, false, backAt), reach(true, true, backAt), backAt);
        for (const u of lines) {
          if (far) v(at, back(u), u);
          else v(back(u), at, u);
        }
        for (const high of towardSpine) {
          const first = lines.length ? lines[high ? lines.length - 1 : 0] : null;
          for (const s of spineLines) {
            if (far ? s <= at + 0.6 : s >= at - 0.6) continue;
            const edge = reach(true, high, s), limit = high ? edge - pitch : edge + pitch;
            const end = first === null || (high ? first < limit : first > limit) ? limit : first;
            h(Math.min(edge, end), Math.max(edge, end), s);
          }
        }
        // A suite's front/back wall stands on the building's cross line nearest the band's middle,
        // the same line in every bay of the band, so the suites line up with the spine rooms' walls.
        const mid = (at + (backAt ?? (far ? CS : 0))) / 2;
        const splitAt = spineLines.filter((s) => (far ? s >= at + 2.2 && s <= CS - 2.2 : s <= at - 2.2 && s >= 2.2) &&
          (backAt == null || (far ? s <= backAt - 2.2 : s >= backAt + 2.2)))
          .sort((p, q) => Math.abs(p - mid) - Math.abs(q - mid))[0];
        const ends = [u0, ...lines, u1], side = far ? 1 : -1;
        for (let i = 0; i + 1 < ends.length; i++) {
          const a = ends[i], b = ends[i + 1];
          if (t.split && splitAt !== undefined && i > 0 && i + 2 < ends.length && b - a >= 2.4 && rand() < t.split) {
            // Headers stay on the suites' inner doors, off the corridors where they read as blocks.
            opening(true, a, b, splitAt, a + (b - a) * (0.3 + 0.4 * rand()), 0.95, base > 2.4 && rand() < 0.5);
          }
          if (!walled) continue;
          if (b - a < 2.2) { h(a, b, at); continue; }
          const width = Math.min(t.door[0] + t.door[1] * rand(), b - a - 1);
          const gap = opening(true, a, b, at, a + (b - a) * (0.25 + 0.5 * rand()), width);
          const u = gap - a > b - gap ? a + 0.90 : b - 0.90;
          if (blind && Math.abs(u - gap) >= width / 2 + 0.55) {
            const face = at - side * 0.08;
            detail(true, u - 0.45, u + 0.45, face, 0.02, 2.07, 'uprightDoor');
            detail(true, u + 0.28, u + 0.35, face - side * 0.02, 1.02, 1.08, 'brass');
          }
        }
      }
      return null;
    }

    // A station for a hall feature reaching `before` below and `after` above it, inside the core's
    // hall beside the spine lane; null when it does not fit.
    function hallAt(hall, before, after, t) {
      const lo = hall.lo + before, hi = hall.hi - after;
      return hi < lo ? null : lo + (hi - lo) * t;
    }

    function buildBasin(g) {
      const { r, rand, base, h, v, move, guarded, rect, floorPatch, roofPatch, batch, hall } = g;
      const u = Math.round(move(3 + (rand() * 4 | 0), 3, 7)), w = 4 + (rand() * 3 | 0);
      let a = 3 + (rand() * 3 | 0);
      const type = rand() * 4 | 0, material = r.area === 'pool' ? 'poolTile' : 'concrete';
      const rail = (y) => ({ y0: y - 0.06, y1: 0.95, material, cap: 'coping' });
      const d = type === 0 ? 8 : type === 3 ? 6 : 7;
      let b = Math.min(13, a + d);
      // In a core the basin fits the hall beside the lane, shortened down to its least depth.
      if (hall) {
        a = Math.ceil(hall.lo + 0.2); b = Math.min(a + d, Math.floor(hall.hi - 0.2));
        if (b - a < (type === 0 ? 6 : 5)) return null;
      }
      if (guarded(rect(u, a, u + w, b))) return null;
      if (type === 0) {
        const grade = Math.fround(0.22 + 0.04 * rand()), low = -3 * grade;
        if (!batch(() => { for (const x of [u, u + w]) v(a, b, x, 0.18, rail(low)); })) return null;
        floorPatch(u, a, u + w, a + 3, 0, 0, -grade);
        floorPatch(u, a + 3, u + w, b - 3, low);
        floorPatch(u, b - 3, u + w, b, low, 0, grade);
        return 'ramp-well';
      }
      if (type === 1) {
        const step = 0.25 + 0.05 * rand(), n = rand() < 0.5 ? 2 : 3;
        if (!batch(() => {
          for (const x of [u, u + w]) v(a, b + 0.08, x, 0.18, rail(-step * n));
          h(u - 0.09, u + w + 0.09, b, 0.18, rail(-step * n));
        })) return null;
        for (let z = a; z < b; z++) floorPatch(u, z, u + w, z + 1, -step * Math.min(n, z - a + 1));
        return 'stepped-terrace';
      }
      if (type === 2) {
        const grade = Math.fround(0.10 + 0.05 * rand()), rise = 0.08 + 0.04 * rand(), end = b - 1;
        if (!batch(() => {
          v(a, b + 0.08, u, 0.18, rail(-grade * (end - a)));
          v(a, end - 1, u + w - 2, 0.18, rail(-grade * (end - a)));
          v(end - 2, b + 0.08, u + w, 0.18, rail(-grade * (end - a)));
          h(u - 0.09, u + w + 0.09, b, 0.18, rail(-grade * (end - a)));
        })) return null;
        floorPatch(u, a, u + w - 2, end, 0, 0, -grade);
        floorPatch(u, end, u + w - 2, b, -grade * (end - a));
        roofPatch(u, a, u + w - 2, b, base, rise);
        for (let z = end - 2; z < b; z++) floorPatch(u + w - 2, z, u + w, z + 1, -grade * (z - (end - 3)) * 1.5);
        return 'raked-hall';
      }
      const lift = Math.fround(0.18 + 0.06 * rand()), top = Math.max(base, 2.28);
      floorPatch(u, a, u + w, a + 2, 0, 0, lift);
      floorPatch(u, a + 2, u + w, a + 4, 2 * lift);
      floorPatch(u, a + 4, u + w, b, 2 * lift, 0, -lift);
      roofPatch(u, a, u + w, b, top);
      return 'pointless-ramp';
    }

    function buildDoubleSkin(g) {
      const { rand, base, h, v, move, window, markDoor, detail, batch, accentLights, cell, laneMid, hall } = g;
      const a = 2.6 + 1.5 * rand(), b = a + 6 + 3 * rand();
      const at = hall ? hallAt(hall, 0.5, 2.55, rand()) : move(laneMid - 1 + 2 * rand(), 4.8, 10.6);
      if (at === null) return null;
      if (rand() < 0.5) {
        const gap = 0.40 + 0.12 * rand(), t = 0.16;
        batch(() => {
          h(a, b, at, t); h(a, b, at + gap + t, t);
          detail(false, at + t / 2, at + t / 2 + gap, b - 0.05, 1.55, Math.min(base - 0.05, 2.20), 'frost');
        });
        return 'view-slit';
      }
      const t = 0.70 + 0.20 * rand(), mid = a + (b - a) * 0.50, width = 1.6 + 0.8 * rand();
      const door = b - 0.9, g0 = mid - width / 2, g1 = mid + width / 2;
      if (batch(() => {
        for (const [lo, hi] of [[a, g0], [g1, door - 0.61], [door + 0.61, b]]) {
          h(lo, hi, at, t);
          // An internal web closes the hollow core to the surface-only body
          // collision model without changing either visible edge of the mass.
          detail(true, lo, hi, at, 0, base, 'partition');
        }
        h(g0, g1, at, t, { y0: 0, y1: 0.90, cap: 'coping' });
        detail(true, g0, g1, at, 0, 0.90);
        if (base > 2.09) h(g0, g1, at, t, { y0: 2.05, y1: base, material: 'fascia', cap: 'concrete', underside: true });
        v(at + t / 2, at + 2.4, a);
        window(true, a + 0.4, a + 1.8, at + 2.4, base);
      })) {
        markDoor(true, at, door, false);
        accentLights.push(cell(Math.floor(mid), Math.floor(at + 1.5)));
      }
      return 'sill-wall';
    }

    function buildFacadeCourt(g) {
      const { rand, h, v, move, detail, batch, guarded, rect, floorPatch, roofPatch, hall } = g;
      const top = 4.2 + 0.6 * rand();
      roofPatch(2, 2, 14, 14, top);
      const a = 3 + (rand() * 3 | 0), b = a + 6 + (rand() * 2 | 0);
      if (rand() < 0.53) {
        const t = rand(), low = -4.5 - 2 * rand(), lo = hall && Math.ceil(hall.lo + 0.4), hi = hall && Math.floor(hall.hi - 1.3);
        const z = !hall ? Math.round(move(9 + (t * 3 | 0), 8, 12)) : hi < lo ? null : lo + Math.floor(t * (hi - lo + 1));
        if (z === null || guarded(rect(a, z - 0.4, b, z + 1.3))) return null;
        if (!batch(() => {
          // The entire depth plane is one metre wide, but the clear shaft between the
          // parapet's rear face and the retaining wall is only 0.56 m.
          h(a, b, z + 0.08, 0.32, { y0: low, y1: 0.92, material: 'concrete', cap: 'coping' });
          h(a, b, z + 0.94, 0.28, { y0: low, y1: top, material: 'concrete' });
          for (const x of [a, b]) v(z - 0.08, z + 1.08, x, 0.20, { y0: low, y1: 0.92, material: 'concrete', cap: 'coping' });
          for (const y of [low * 0.34, low * 0.69]) {
            h(a + 1.08, b - 1.08, z + 0.68, 0.24, { y0: y - 0.18, y1: y, material: 'fascia', cap: 'coping' });
            detail(true, a + 1.08, b - 1.08, z + 0.56, y, y + 0.40, 'gallery');
            for (let x = a + 1.18; x < b - 1.68; x += 1.65) detail(true, x, x + 0.52, z + 0.79, y + 0.65, y + 0.93, 'frost');
          }
        })) return null;
        floorPatch(a, z, b, z + 1, low);
        return 'stacked-atrium';
      }
      const z = hall ? hallAt(hall, 0.6, 2.3, rand()) : move(8.3 + 1.5 * rand(), 6.8, 10.7);
      if (z === null) return null;
      const mid = (a + b) / 2, siding = rand() < 0.5 ? 'siding' : 'blueSiding';
      if (!batch(() => {
        h(a, b, z, 0.22, { y0: 0.14, y1: 2.72, material: siding });
        h(a - 0.12, b, z - 0.02, 0.65, { y0: 2.68, y1: 2.79, material: 'roof', cap: 'roof', underside: true });
        for (let i = 0; i < 4; i++) {
          const inset = 0.45 + i * 0.56;
          detail(true, a + inset, b - inset * 0.5, z - 0.11, 2.79 + i * 0.22, 3.01 + i * 0.22, siding);
        }
        h(a - 0.08, b, z - 0.16, 0.56, { y0: 0, y1: 0.15, material: 'skirting', cap: 'coping' });
        v(z - 0.55, z + 2.25, b, 0.18);
        detail(true, mid - 0.47, mid + 0.47, z - 0.119, 0.15, 2.21, 'uprightDoor');
        detail(true, mid + 0.30, mid + 0.37, z - 0.134, 1.15, 1.21, 'brass');
        detail(true, mid + 0.58, mid + 0.76, z - 0.133, 2.12, 2.40, 'frost');
        for (const x of [a + 0.9, b - 0.9]) {
          detail(true, x - 0.44, x + 0.44, z - 0.12, 1.03, 2.14, 'glass');
          h(x - 0.50, x + 0.50, z - 0.13, 0.11, { y0: 0.98, y1: 1.04, material: 'skirting', cap: 'coping' });
        }
      })) return null;
      return 'clipped-frontage';
    }

    // A raised gallery in a tall or split core: a deck three cells deep at +1.20 m along a side of
    // the hall (first the side its hall feature leaves free), reached by a straight stair of four
    // 0.30 m risers on 1 m treads at one end, behind a solid balustrade on every open edge. A finger
    // portal on that side keeps its band at floor level. All-or-nothing: a clear site (off the spine
    // lane), and the balustrade inside the face budget.
    const GALLERY_Y = 1.2, GALLERY_STAIR = 4;
    function buildGallery(g) {
      const { r, rand, seam, sideOf, clearSite, batch, h, v, floorPatch, cell, slabs, hall } = g;
      const { spine, finger } = r.macro, f = finger.lane, hallHigh = hall.lo > spine.lane;
      const first = rand() < 0.5 ? 1 : -1, sites = [];
      for (const high of [!hallHigh, hallHigh]) {
        const v0 = high ? 11 : 2, s = seam[sideOf(false, high)];
        const spans = s[f] && s[f + 1] ? [[2, f], [f + 2, 14]] : [[2, 14]];
        for (let n = 10; n >= GALLERY_STAIR + 2; n--) for (const [lo, hi] of spans) {
          for (let a = lo; a + n <= hi; a++) sites.push([a, a + n, first, high, v0], [a, a + n, -first, high, v0]);
        }
      }
      // The stair foot keeps one clear cell in front of it.
      const site = sites.find(([a, b, dir, , v0]) => clearSite(dir > 0 ? a - 1 : a, v0, dir > 0 ? b : b + 1, v0 + 3));
      if (!site) return null;
      const [a, b, dir, high, v0] = site, v1 = v0 + 3, front = high ? v0 : v1, back = high ? v1 : v0, start = slabs.length;
      const style = { y0: 0, y1: 2.15, material: 'partition', cap: 'coping' };
      // The rails begin at the second tread, where the stair side becomes a drop.
      const r0 = dir > 0 ? a + 1 : a - 0.09, r1 = dir > 0 ? b + 0.09 : b - 1;
      if (!batch(() => {
        h(r0, r1, front, 0.18, style);
        h(r0, r1, back, 0.18, style);
        v(v0 - 0.09, v1 + 0.09, dir > 0 ? b : a, 0.18, style);
      })) return null;
      const cells = [], stair = [], deck = [];
      for (let k = 0; k < b - a; k++) {
        const u = dir > 0 ? a + k : b - 1 - k, y = k < GALLERY_STAIR ? 3 * (k + 1) / 10 : GALLERY_Y, row = [];
        floorPatch(u, v0, u + 1, v1, y);
        for (let w = v0; w < v1; w++) { cells.push({ i: cell(u, w), y }); row.push(cell(u, w)); }
        if (k < GALLERY_STAIR) stair.push(row); else deck.push(...row);
      }
      return { slabs: slabs.slice(start), cells, stair, deck };
    }

    Object.assign(S, { buildSkeleton, GALLERY_Y, buildGallery });
    return function link() {};
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['05-skeleton'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
