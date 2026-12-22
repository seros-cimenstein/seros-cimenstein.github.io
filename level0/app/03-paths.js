/* Pathfinding and layout of tour stops and scroll distances. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const { root, L, canvas, spacer, panels, DEG, clamp, lerp, FACE, SLOTS } = S;

    /* ---------- Paths between stops: BFS over the grid, simplified, then splined ---------- */
    function clearSegment(ax, az, bx, bz) {
      const len = Math.hypot(bx - ax, bz - az);
      const n = Math.max(1, Math.ceil(len / 0.15));
      for (let i = 0; i <= n; i++) {
        const x = ax + (bx - ax) * i / n, z = az + (bz - az) * i / n;
        if (L.isSolid(Math.floor(x - 0.4), Math.floor(z)) || L.isSolid(Math.floor(x + 0.4), Math.floor(z)) ||
            L.isSolid(Math.floor(x), Math.floor(z - 0.4)) || L.isSolid(Math.floor(x), Math.floor(z + 0.4))) return false;
      }
      return true;
    }

    function route(ax, az, bx, bz) {
      const W = L.MW, H = L.MH;
      const start = Math.floor(az) * W + Math.floor(ax), goal = Math.floor(bz) * W + Math.floor(bx);
      const prev = new Int32Array(W * H).fill(-1);
      const queue = [start];
      prev[start] = start;
      for (let qi = 0; qi < queue.length && prev[goal] < 0; qi++) {
        const k = queue[qi], x = k % W, z = (k - x) / W;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, nz = z + dz;
          if (nx < 0 || nz < 0 || nx >= W || nz >= H || L.isSolid(nx, nz)) continue;
          const nk = nz * W + nx;
          if (prev[nk] >= 0) continue;
          prev[nk] = k;
          queue.push(nk);
        }
      }
      const cellsOnPath = [];
      for (let k = goal; prev[k] >= 0 && k !== start; k = prev[k]) cellsOnPath.push(k);
      cellsOnPath.reverse();
      const pts = [[ax, az]];
      for (let i = 0; i < cellsOnPath.length - 1; i++) {
        const k = cellsOnPath[i];
        pts.push([k % W + 0.5, Math.floor(k / W) + 0.5]);
      }
      pts.push([bx, bz]);
      // Keep only the turning points that are needed to stay clear of walls.
      const keep = [pts[0]];
      for (let i = 0; i < pts.length - 1;) {
        let j = pts.length - 1;
        while (j > i + 1 && !clearSegment(pts[i][0], pts[i][1], pts[j][0], pts[j][1])) j--;
        keep.push(pts[j]);
        i = j;
      }
      // Catmull-Rom through the kept points, sampled into a polyline with arc lengths.
      const xs = [], zs = [], cum = [];
      const P = (i) => keep[clamp(i, 0, keep.length - 1)];
      let total = 0;
      for (let i = 0; i < keep.length - 1; i++) {
        const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
        for (let s = 0; s < 16; s++) {
          const t = s / 16, t2 = t * t, t3 = t2 * t;
          const x = 0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
          const z = 0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
          if (xs.length) total += Math.hypot(x - xs[xs.length - 1], z - zs[zs.length - 1]);
          xs.push(x); zs.push(z); cum.push(total);
        }
      }
      total += Math.hypot(bx - xs[xs.length - 1], bz - zs[zs.length - 1]);
      xs.push(bx); zs.push(bz); cum.push(total);
      return { xs, zs, cum, len: total };
    }

    // Position and travel heading at arc fraction e of a path.
    function along(path, e, out) {
      const target = e * path.len, cum = path.cum;
      let lo = 0, hi = cum.length - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= target) lo = mid; else hi = mid; }
      const seg = cum[hi] - cum[lo] || 1;
      const t = clamp((target - cum[lo]) / seg, 0, 1);
      out.x = lerp(path.xs[lo], path.xs[hi], t);
      out.z = lerp(path.zs[lo], path.zs[hi], t);
      out.heading = Math.atan2(path.xs[hi] - path.xs[lo], path.zs[hi] - path.zs[lo]) / DEG;
      return out;
    }

    /* ---------- Layout: stops, walks and the scroll they occupy ---------- */
    state.view = { w: 1, h: 1, f: 1, kf: 1, top: 64, bottom: 16, avail: 1 };
    state.wide = 0;       // 0 the tour's lens .. 1 free roam's camcorder wide angle
    state.stops = [];     // { panel, slot, x, z, yaw, eyArrive, eyLeave, h, crane, hold, corner, U, V, wallX, wallZ, n, center }
    state.segs = [];      // { kind: 'dwell'|'walk', s0, s1, stop | a, b, path }
    let total = 0;
    state.mode = root.classList.contains('world') ? 'world' : 'still';

    function focal(w, h) {
      // A 74 degree field across the geometric mean of the sides, but never under 58 degrees
      // top to bottom: on a wide, short screen (a phone held sideways) the mean alone would
      // shrink the vertical view to about 50 degrees and the room would look zoomed in.
      const tour = Math.min(0.5 * Math.sqrt(w * h) / Math.tan(37 * DEG), 0.5 * h / Math.tan(29 * DEG));
      // The camcorder sees 95 degrees across its 4:3 picture, so 78.6 top to bottom. A
      // portrait phone stops at 82 across the mean, before the floor and ceiling stretch.
      const roam = Math.min(0.5 * Math.sqrt(w * h) / Math.tan(41 * DEG), 0.5 * h / Math.tan(39.3 * DEG));
      const k = state.wide;
      return lerp(tour, roam, k * k * (3 - 2 * k));
    }
    // Free roam eases between the two without measuring the page again.
    function setWide(k) {
      const v = state.view;
      state.wide = k;
      v.f = focal(v.w, v.h);
      v.kf = v.f / v.w;
    }

    function measureView() {
      const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight;
      if (!state.roam) state.wide = 0; // The tour's stops are placed for its own lens.
      const f = focal(w, h);
      const header = document.querySelector('.ceiling');
      const dock = document.querySelector('.dock');
      const top = (header ? header.offsetHeight : 56) + 10;
      const bottom = (dock && dock.getClientRects().length ? dock.offsetHeight : 0) + 14;
      state.view = { w, h, f, kf: f / w, top, bottom, avail: Math.max(120, h - top - bottom) };
    }

    // A rectangle on a wall: top-left corner, steps per element pixel along (U) and down (V)
    // the wall, plus sample points for the occlusion test.
    function wallQuad(slot, w, h, s, yTop, sy = s) {
      const face = FACE[slot.face], n = face.n, r = face.r;
      const wallX = slot.face === 'N' || slot.face === 'S' ? slot.c : slot.wall;
      const wallZ = slot.face === 'N' || slot.face === 'S' ? slot.wall : slot.c;
      const W = w * s, H = h * sy;
      const samples = [];
      for (const t of [-0.46, -0.23, 0, 0.23, 0.46]) samples.push([wallX + n[0] * 0.05 + r[0] * W * t, wallZ + n[1] * 0.05 + r[1] * W * t]);
      return {
        w, h, wallX, wallZ, n, samples,
        corner: [wallX + n[0] * 0.004 - r[0] * W / 2, yTop, wallZ + n[1] * 0.004 - r[1] * W / 2],
        U: [r[0] * s, 0, r[1] * s], V: [0, -sy, 0],
        center: [wallX + n[0] * 0.05, yTop - H / 2, wallZ + n[1] * 0.05],
      };
    }

    // Papers hang a little crooked: each is tilted in the wall plane by under 1°, the same
    // every visit (rotating the quad the panel is mapped onto costs nothing per frame).
    const TILTED = { memo: 0, project: 3, pinned: 6 };
    function tiltQuad(q, deg) {
      const a = deg * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a), U = q.U, V = q.V;
      const U2 = [0, 1, 2].map((i) => c * U[i] + sn * V[i]);
      const V2 = [0, 1, 2].map((i) => c * V[i] - sn * U[i]);
      const mid = [0, 1, 2].map((i) => q.corner[i] + (U[i] * q.w + V[i] * q.h) / 2);
      q.corner = [0, 1, 2].map((i) => mid[i] - (U2[i] * q.w + V2[i] * q.h) / 2);
      q.U = U2; q.V = V2;
    }

    function placeStop(panel, slot, tilt) {
      const face = FACE[slot.face];
      const w = panel.offsetWidth || 300, h = panel.offsetHeight || 200;
      // Stand as far back as the room allows, as long as the panel (drawn 1:1 in CSS px at
      // the stop) still fits the wall: at most 2.3 m tall and maxW wide.
      const dmax = slot.dmax || 3.4, maxW = slot.maxW || 2.2;
      const d = clamp(Math.min(dmax, 2.3 * state.view.f / h, maxW * state.view.f / w), 0.4, dmax);
      const s = d / state.view.f;
      const H = h * s;
      const yTop = Math.min(2.45, 1.35 + H / 2), yC = yTop - H / 2;
      const wallX = slot.face === 'N' || slot.face === 'S' ? slot.c : slot.wall;
      const wallZ = slot.face === 'N' || slot.face === 'S' ? slot.wall : slot.c;
      const cy = state.view.h / 2;
      const crane = Math.max(0, h - state.view.avail);
      let eyArrive, eyLeave;
      if (crane > 0) {
        eyArrive = yTop - (cy - state.view.top) * s;
        eyLeave = eyArrive - crane * s;
      } else {
        eyArrive = eyLeave = yC - (cy - (state.view.top + state.view.avail / 2)) * s;
      }
      const n = face.n;
      const quad = wallQuad(slot, w, h, s, yTop);
      if (tilt) tiltQuad(quad, tilt);
      return Object.assign(quad, {
        panel, el: panel, slot, room: slot.room,
        x: wallX + n[0] * d, z: wallZ + n[1] * d, yaw: face.yaw,
        eyArrive: clamp(eyArrive, 0.2, 2.45), eyLeave: clamp(eyLeave, 0.2, 2.45),
        crane, hold: Math.round(state.view.h * 0.55),
      });
    }

    function layout() {
      measureView();
      const used = {};
      state.stops = [];
      for (const panel of panels) {
        if (panel.hidden) continue;
        const kind = panel.dataset.panel;
        const list = SLOTS[kind];
        const i = used[kind] || 0;
        used[kind] = i + 1;
        if (!list || !list[i]) continue;
        const tilt = kind in TILTED ? (((i * 7 + TILTED[kind]) % 9) - 4) * 0.22 : 0;
        state.stops.push(placeStop(panel, list[i], tilt));
      }
      // The walk ends where it began.
      if (state.stops.length) state.stops.push(Object.assign({}, state.stops[0], { room: 'Room 0 · again', loop: true }));
      let projectNo = 0;
      const projects = state.stops.filter((s) => s.panel && s.panel.dataset.panel === 'project').length;
      for (const s of state.stops) if (s.panel && s.panel.dataset.panel === 'project') s.room = 'Room 1 · Work ' + (++projectNo) + '/' + projects;

      state.segs = [];
      let y = 0;
      state.stops.forEach((stop, i) => {
        if (i > 0) {
          const a = state.stops[i - 1];
          const path = route(a.x, a.z, stop.x, stop.z);
          const px = Math.round(clamp(path.len * 130, state.view.h * 0.45, state.view.h * 2.2));
          state.segs.push({ kind: 'walk', a, b: stop, path, s0: y, s1: y + px });
          y += px;
        }
        const len = stop.hold + stop.crane;
        state.segs.push({ kind: 'dwell', stop, s0: y, s1: y + len });
        y += len;
      });
      total = y;
      if (state.mode === 'world') spacer.style.height = (total + state.view.h) + 'px';
    }

    Object.assign(S, { along, wallQuad, tiltQuad, layout, measureView, setWide });
  }
  (win.WorldParts || (win.WorldParts = {}))['03-paths'] = install;
})(window);
