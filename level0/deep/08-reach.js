/* level0/deep/08-reach.js — the deep level, layer 8: reach.
 * Owns the rooms and reachability: extractRooms, the 0.25 m walkable flood (WALK_*,
 * floodWalkable), repairReachability and the binary Heap.
 * Needs: 01-contract (CS, NC, FACE_SLOTS); 04-walls (rectDistanceSq, countFaces,
 * withinFaceBudget); 11-layout (NB).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const { CS, NC, FACE_SLOTS, rectDistanceSq, countFaces, withinFaceBudget } = S;
    let NB;

    function extractRooms(walls, doors) {
      const seen = new Uint8Array(NC), rooms = [];
      for (let i = 0; i < NC; i++) {
        if (seen[i] || walls[i] || doors.has(i)) continue;
        const ids = [i]; seen[i] = 1;
        let sx = 0, sz = 0;
        for (let q = 0; q < ids.length; q++) {
          const c = ids[q], x = c % CS, z = (c / CS) | 0;
          sx += x + 0.5; sz += z + 0.5;
          for (const [dx, dz] of NB) {
            const nx = x + dx, nz = z + dz, n = nz * CS + nx;
            if (nx >= 0 && nz >= 0 && nx < CS && nz < CS && !seen[n] && !walls[n] && !doors.has(n)) {
              seen[n] = 1; ids.push(n);
            }
          }
        }
        if (ids.length >= 4) rooms.push({ ids, cells: ids.length, x: sx / ids.length, z: sz / ids.length });
      }
      return rooms;
    }

    const WALK_STEP = 0.25, WALK_RADIUS = 0.3, WALK_SIDE = CS / WALK_STEP - 1;
    const walkStepOK = (height, a, b) => Math.abs(height[a] - height[b]) <= 0.350001;
    function floodWalkable(state, height, queue, start) {
      const N = WALK_SIDE;
      let qh = 0, qt = 0;
      if (start >= 0) { state[start] = 2; queue[qt++] = start; }
      while (qh < qt) {
        const a = queue[qh++], i = a % N, j = (a / N) | 0;
        if (i > 0 && state[a - 1] === 1 && walkStepOK(height, a, a - 1)) { state[a - 1] = 2; queue[qt++] = a - 1; }
        if (i < N - 1 && state[a + 1] === 1 && walkStepOK(height, a, a + 1)) { state[a + 1] = 2; queue[qt++] = a + 1; }
        if (j > 0 && state[a - N] === 1 && walkStepOK(height, a, a - N)) { state[a - N] = 2; queue[qt++] = a - N; }
        if (j < N - 1 && state[a + N] === 1 && walkStepOK(height, a, a + N)) { state[a + N] = 2; queue[qt++] = a + N; }
      }
    }

    // voidCells: cells the proof leaves out, a connector's own inside (reached from its doorway,
    // proved by the storey check); its walls can then never be cut.
    function repairReachability(slabs, seams, seam, fl, flGx, flGz, ceil, ceilGx, ceilGz, doors, guardedCell, budget, voidCells, bounded) {
      // The quarter-metre raster excludes the border line itself. Start just inside
      // a real seam opening, and compare the floor planes at the nodes being crossed.
      const S = WALK_STEP, R = WALK_RADIUS, N = WALK_SIDE, N2 = N * N;
      const state = new Uint8Array(N2), height = new Float32Array(N2), queue = new Int32Array(N2);
      const node = (x, z) => Math.max(0, Math.min(N - 1, Math.round(z / S) - 1)) * N +
        Math.max(0, Math.min(N - 1, Math.round(x / S) - 1));
      const mask = (p) => {
        const lo = Math.max(0, Math.ceil((p.x0 - R) / S) - 1), hi = Math.min(N - 1, Math.floor((p.x1 + R) / S) - 1);
        for (let j = Math.max(0, Math.ceil((p.z0 - R) / S) - 1); j <= Math.min(N - 1, Math.floor((p.z1 + R) / S) - 1); j++) {
          for (let i = lo; i <= hi; i++) {
            const n = j * N + i, f = height[n];
            if (state[n] && (p.y0 === undefined || p.y0 < f + 1.75 && p.y1 > f + 0.05) &&
              rectDistanceSq(p, (i + 1) * S, (j + 1) * S) < R * R) state[n] = 0;
          }
        }
      };
      // A safe observer cell raised out of a well can become an island. Keep its
      // zero plane, and lay at most two treads toward the nearest reached landing.
      const connectObserver = () => {
        if (guardedCell < 0) return false;
        const gx = guardedCell % CS, gz = (guardedCell / CS) | 0;
        for (let iz = 0; iz < 4; iz++) for (let ix = 0; ix < 4; ix++) {
          const x = gx + ix * S, z = gz + iz * S;
          if (state[node(x, z)] !== 1) continue;
          for (const [dx, dz] of NB) {
            for (let span = 2; span <= 3; span++) {
              const tx = gx + dx * span, tz = gz + dz * span;
              if (tx < 1 || tx >= CS - 1 || tz < 1 || tz >= CS - 1) continue;
              const target = node(x + dx * span, z + dz * span), finish = height[target];
              if (state[target] !== 2 || Math.abs(finish) > 0.30 * span + 1e-6) continue;
              let clear = true;
              for (let i = 1; i < span / S; i++) {
                if (!state[node(x + dx * i * S, z + dz * i * S)]) { clear = false; break; }
              }
              if (!clear) continue;
              let changed = false;
              for (let i = 1; i < span; i++) {
                const c = (gz + dz * i) * CS + gx + dx * i;
                const next = finish * i / span;
                changed ||= fl[c] !== next || !!flGx[c] || !!flGz[c];
                fl[c] = next;
                flGx[c] = flGz[c] = 0;
                doors.add(c);
              }
              if (changed) return true;
            }
          }
        }
        return false;
      };
      let repairs = 0, pockets = 0, start = -1;
      for (;;) {
        for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
          const x = (i + 1) * S, z = (j + 1) * S, ix = x | 0, iz = z | 0, c = iz * CS + ix;
          const n = j * N + i, dx = x - ix, dz = z - iz;
          const f = fl[c] + dx * flGx[c] + dz * flGz[c];
          height[n] = f;
          state[n] = !(voidCells && voidCells[c]) && ceil[c] + dx * ceilGx[c] + dz * ceilGz[c] - f >= 1.75 &&
            flGx[c] ** 2 + flGz[c] ** 2 <= 0.36 ? 1 : 0;
        }
        for (const p of seams) mask(p);
        for (const p of slabs) mask(p);
        if (bounded) for (const p of bounded) mask(p);
        start = -1;
        const take = (i, x, z) => { if (i && state[node(x, z)] === 1) start = node(x, z); };
        for (let i = 1; i < CS - 1 && start < 0; i++) {
          take(seam.W[i], 1.5, i + 0.5); take(seam.E[i], 14.5, i + 0.5);
          take(seam.N[i], i + 0.5, 1.5); take(seam.S[i], i + 0.5, 14.5);
        }
        if (start < 0) start = state.indexOf(1);
        floodWalkable(state, height, queue, start);
        pockets = 0;
        for (const n of state) pockets += n === 1;
        if (!pockets) break;
        if (connectObserver()) { repairs++; continue; }

        // Sample a walkable node on each side of a dividing wall, then cut through
        // the entire slab. Cutting a single face would leave the jamb/back in place.
        // Only when no wall can be cut is a short wall (under 1.5 m, so a cut would leave slivers)
        // removed whole, probed along its full length.
        let repaired = false;
        for (let pass = 0; pass < 2 && !repaired; pass++) for (let i = 0; i < slabs.length && !repaired; i++) {
          const p = slabs[i], horizontal = p.x1 - p.x0 >= p.z1 - p.z0;
          const a = horizontal ? 'x0' : 'z0', b = horizontal ? 'x1' : 'z1';
          const whole = pass === 1;
          if (whole && p[b] - p[a] >= 1.5) continue;
          for (let u = whole ? p[a] : p[a] + 0.6; u <= (whole ? p[b] : p[b] - 0.6); u += S) {
            // The first raster node clear of the wall on each side: 0.42 m off the face can round
            // onto the body radius, and a node beside a crossing wall can be blocked, so step
            // outward and one raster step along the wall until a node is walkable.
            const probe = (far) => {
              let n = -1;
              for (const d of [0.42, 0.55, 0.67]) for (const e of [0, S, -S]) {
                n = horizontal ? node(u + e, far ? p.z1 + d : p.z0 - d) : node(far ? p.x1 + d : p.x0 - d, u + e);
                if (state[n]) return n;
              }
              return n;
            };
            const l = probe(false), r = probe(true);
            if (state[l] + state[r] !== 3 || !walkStepOK(height, l, r)) continue;
            const x = horizontal ? u : (p.x0 + p.x1) / 2, z = horizontal ? (p.z0 + p.z1) / 2 : u;
            // A remnant under 0.3 m would be a sliver, not a wall: the cut takes it too.
            const before = !whole && u - 0.60 - p[a] >= 0.30 ? { ...p, [b]: u - 0.60 } : null;
            const after = !whole && p[b] - u - 0.60 >= 0.30 ? { ...p, [a]: u + 0.60 } : null;
            countFaces(budget, p, -1);
            if (before) countFaces(budget, before, 1);
            if (after) countFaces(budget, after, 1);
            if (!withinFaceBudget(budget, p, FACE_SLOTS)) {
              if (before) countFaces(budget, before, -1);
              if (after) countFaces(budget, after, -1);
              countFaces(budget, p, 1);
              continue;
            }
            slabs.splice(i, 1);
            if (before) slabs.push(before);
            if (after) slabs.push(after);
            doors.add((z | 0) * CS + (x | 0));
            repaired = true;
            break;
          }
        }
        if (!repaired) {
          // A cliff, not a wall, is the remaining barrier. Cut a walkable tread
          // in the rim; never reshape the seam apron or the observer's floor.
          for (let i = 0; i < N2 && !repaired; i++) {
            if (state[i] !== 1) continue;
            const x = i % N, z = (i / N) | 0;
            for (const [dx, dz] of NB) {
              const nx = x + dx, nz = z + dz, n = nz * N + nx;
              if (nx < 0 || nz < 0 || nx >= N || nz >= N || state[n] !== 2 || walkStepOK(height, i, n)) continue;
              const fx = ((x + 1) * S) | 0, fz = ((z + 1) * S) | 0;
              const c = fz * CS + fx;
              if (fx < 2 || fz < 2 || fx >= 14 || fz >= 14 || c === guardedCell) continue;
              fl[c] = height[n] + Math.sign(height[i] - height[n]) * 0.30;
              flGx[c] = flGz[c] = 0;
              repaired = true;
              break;
            }
          }
        }
        if (!repaired || ++repairs === NC) break;
      }
      return { repairs, pockets, state, height, queue, start };
    }

    // A binary heap keyed by (dist, cell index) — deterministic repair paths.
    function Heap() { this.a = []; }
    Heap.prototype.push = function (d, i) {
      const a = this.a;
      a.push([d, i]);
      let j = a.length - 1;
      while (j > 0) {
        const p = (j - 1) >> 1;
        if (a[p][0] < a[j][0] || (a[p][0] === a[j][0] && a[p][1] <= a[j][1])) break;
        const t = a[p]; a[p] = a[j]; a[j] = t; j = p;
      }
    };
    Heap.prototype.pop = function () {
      const a = this.a, top = a[0], last = a.pop();
      if (a.length) {
        a[0] = last;
        let j = 0;
        for (;;) {
          const l = 2 * j + 1, r = l + 1;
          let m = j;
          if (l < a.length && (a[l][0] < a[m][0] || (a[l][0] === a[m][0] && a[l][1] < a[m][1]))) m = l;
          if (r < a.length && (a[r][0] < a[m][0] || (a[r][0] === a[m][0] && a[r][1] < a[m][1]))) m = r;
          if (m === j) break;
          const t = a[m]; a[m] = a[j]; a[j] = t; j = m;
        }
      }
      return top;
    };

    Object.assign(S, { extractRooms, WALK_STEP, WALK_RADIUS, WALK_SIDE, floodWalkable,
      repairReachability });
    return function link() {
      ({ NB } = S);
    };
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['08-reach'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
