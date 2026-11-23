/* Core and procedural drawings, wall occlusion and panel projection. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const {
      L, panels, DEG, clamp, DECAL_SIZE, DEEP_NEAR, DEEP_FAR, ROAM_FILES, DEEP_W, LAZY, DECALS, wallQuad,
      tiltQuad, look, cam, shot, proj,
    } = S;

    /* ---------- Panels and drawings on the walls ---------- */
    const OFF = 'translate(-300vw, 0)';
    const shown = new Map();
    state.decals = [];        // wall quads for Clark's drawings, built once per layout

    function hideQuad(el) {
      if (shown.get(el) === OFF) return;
      shown.set(el, OFF);
      el.style.transform = OFF;
      el.style.opacity = '0';
      el.style.pointerEvents = 'none';
      // Off-screen elements get no compositor layer while moving (see styles.css).
      el.setAttribute('data-off', '');
    }

    function buildDecals() {
      const layer = document.getElementById('decals') || (() => {
        const d = document.createElement('div');
        d.id = 'decals';
        d.className = 'decals';
        d.setAttribute('aria-hidden', 'true');
        document.getElementById('main').prepend(d);
        return d;
      })();
      if (!layer.childElementCount) {
        for (const dc of DECALS) {
          if (state.looped && dc.after) { dc.file = dc.after; dc.after = null; }
          const [w, h] = DECAL_SIZE[dc.file];
          const img = document.createElement('img');
          img.dataset.src = 'level0/drawings/' + dc.file + '.svg';
          img.alt = '';
          img.width = w; img.height = h;
          img.decoding = 'async';
          img.draggable = false;
          layer.appendChild(img);
        }
      }
      state.decals = DECALS.map((dc, i) => decalQuad(dc, layer.children[i]));
    }
    function decalQuad(dc, el) {
      const [w, h] = DECAL_SIZE[dc.file];
      const q = wallQuad(dc, w, h, dc.width / w, dc.top, dc.height ? dc.height / h : dc.width / w);
      if (dc.tilt) tiltQuad(q, dc.tilt);
      return Object.assign(q, { el, dc, decal: true, lazy: LAZY.has(dc.file) });
    }
    // Swaps a drawing for its after-the-loop version. Only called while it is hidden.
    function swapDecal(q, i) {
      const dc = q.dc;
      dc.file = dc.after; dc.after = null;
      const [w, h] = DECAL_SIZE[dc.file];
      const img = q.el, url = 'level0/drawings/' + dc.file + '.svg';
      img.width = w; img.height = h;
      if (img.dataset.src) img.dataset.src = url; else img.src = url;
      shown.delete(img);
      state.decals[i] = decalQuad(dc, img);
      hideQuad(img);
    }

    // The drawings only download once Walk mode is in use.
    let decalsOn = false;
    function activateDecals() {
      decalsOn = true;
      for (const q of state.decals) {
        const img = q.el;
        if (q.lazy || !img.dataset.src) continue;
        img.src = img.dataset.src;
        img.removeAttribute('data-src');
      }
    }

    /* ---------- Drawings in the procedural level ---------- */
    // Deep in the generated level the drawings thicken: each generated chunk gets scrawls on
    // its walls, very few next to the core and more the farther out it is, chosen from the
    // seed so a place always looks the same. Only the 5 × 5 chunks around the camera are
    // placed, into a fixed pool of images. A placement keeps its image while it stays in the
    // window, and new ones only appear with new chunks, which are beyond drawing distance.
    const POOL = 36;
    const pool = [];               // { el, id }
    let deep = [];                 // placed quads: wallQuad + { el, id, decal: true }
    state.deepKey = '';
    const roamMarks = new Map();   // id -> placement, drawings added in free roam this session
    const hashN = (a, b, c) => { let h = (a * 374761393 + b * 668265263 + c * 2246822519) >>> 0; h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0; return (h ^ (h >>> 16)) >>> 0; };
    const rand01 = (s) => () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    // A wall face next to open cell (x, z) in direction k (0 -z, 1 +z, 2 -x, 3 +x), as a slot.
    const FACE_OF = [['N', 0, 0], ['S', 0, 1], ['W', 1, 0], ['E', 1, 1]];
    function faceSlot(x, z, k, c) {
      const [face, alongX, plus] = FACE_OF[k];
      return alongX ? { face, wall: x + plus, c: z + c } : { face, wall: z + plus, c: x + c };
    }
    function placement(id, file, slot, width, top) {
      const [w, h] = DECAL_SIZE[file];
      return { id, file, quad: wallQuad(slot, w, h, width / w, top) };
    }
    // A procedural drawing needs a shallow (<= 0.20 m) local floor so it clears the walkable
    // terrace and a bay ceiling at least 0.15 m above its top. Reject thin walls in the
    // room cell unless the drawing is deliberately backed by a surveyed wall face.
    function fitsCeiling(q, surveyedWall = false) {
      const nx = q.n[0], nz = q.n[1], top = q.corner[1];
      const x0 = q.corner[0] + nx * 0.05, z0 = q.corner[2] + nz * 0.05;
      const x1 = x0 + q.U[0] * q.w, z1 = z0 + q.U[2] * q.w;
      const ax = Math.min(x0, x1), bx = Math.max(x0, x1), az = Math.min(z0, z1), bz = Math.max(z0, z1);
      for (let z = Math.floor(az - 1e-3); z <= Math.floor(bz + 1e-3); z++) {
        for (let x = Math.floor(ax - 1e-3); x <= Math.floor(bx + 1e-3); x++) {
          const cx = x + 0.5, cz = z + 0.5;
          if (L.ceilAt(cx, cz) < top + 0.15 || L.floorAt(cx, cz) > 0.20 + 1e-9) return false;
          if (!surveyedWall && L.hasSeg(cx, cz)) return false;
        }
      }
      return true;
    }
    // Deep chunks hang their drawings on the seam walls (the only straight, solid-backed wall
    // left): pick a solid span of the edge contract, at least two cells long, and place inside
    // the bay that backs it.
    function seamPlacements(cx, cz, d, r, n, out) {
      const info = L.chunkInfo(cx, cz), q = info.quantum;
      if (!q || !q.seam) return;
      const S = L.CS, seam = q.seam;
      const sides = [
        { face: 'W', mask: seam.W, wall: cx * S, alongZ: true },
        { face: 'E', mask: seam.E, wall: (cx + 1) * S, alongZ: true },
        { face: 'N', mask: seam.N, wall: cz * S, alongZ: false },
        { face: 'S', mask: seam.S, wall: (cz + 1) * S, alongZ: false },
      ];
      const used = new Set();
      for (let tries = 0; out.length < n && tries < 90; tries++) {
        const sd = sides[Math.floor(r() * 4)];
        const i = Math.floor(r() * S);
        if (sd.mask[i]) continue;                        // an open span is a doorway
        let lo = i, hi = i;
        while (lo > 0 && !sd.mask[lo - 1] && i - lo < 2) lo--;
        while (hi < S - 1 && !sd.mask[hi + 1] && hi - i < 2) hi++;
        const run = hi - lo + 1;
        if (run < 2) continue;
        const key = sd.face + ':' + lo + ':' + hi;
        if (used.has(key)) continue;
        used.add(key);
        const set = d >= 4 ? DEEP_FAR : DEEP_NEAR;
        const file = set[Math.floor(r() * set.length)];
        const width = Math.min((0.6 + r() * 0.45) * DEEP_W[file], run - 0.3);
        const along = (lo + hi) / 2 + 0.5;
        const c = (sd.alongZ ? cz : cx) * S + along;
        const slot = sd.alongZ
          ? { face: sd.face, wall: sd.wall, c }
          : { face: sd.face, wall: sd.wall, c };
        const top = 1.6 + r() * 0.65;
        // The seam wall is WALL_T thick and takes its thickness inward: the visible face on a
        // W/N border is one thickness inside the boundary. The E/S face is the neighbour's
        // own inward offset and stays on the boundary.
        const th = (q && q.wallT) || 0;
        if (sd.face === 'W') slot.wall += th;
        else if (sd.face === 'N') slot.wall += th;
        const p = placement('s' + cx + ',' + cz + ',' + out.length, file, slot, width, top);
        if (!fitsCeiling(p.quad)) continue;
        out.push(p);
      }
    }
    function chunkPlacements(cx, cz) {
      const out = [];
      if (cx >= 0 && cx < 3 && cz >= 0 && cz < 2) return out;               // the core has its own
      const d = Math.max(Math.max(0, -cx, cx - 2), Math.max(0, -cz, cz - 1)); // chunks from the core
      const r = rand01(hashN(cx, cz, L.seed()));
      // Depth 3 is nearly clean; deeper, one drawing at most per chunk, rarely two.
      const n = d <= 2 ? (r() < (d === 1 ? 0.15 : 0.4) ? 1 : 0)
        : d === 3 ? (r() < 0.2 ? 1 : 0) : d <= 5 ? (r() < 0.35 ? 1 : 0) : (r() < 0.5 ? 1 : 0) + (r() < 0.2 ? 1 : 0);
      if (d >= 3) { seamPlacements(cx, cz, d, r, n, out); return out; }
      const info = L.chunkInfo(cx, cz), S = L.CS, solid = info.solid;
      const open = (x, z) => x >= 0 && z >= 0 && x < S && z < S ? !solid[z * S + x] : !L.isSolid(cx * S + x, cz * S + z);
      const used = new Set();
      for (let tries = 0; out.length < n && tries < 60; tries++) {
        const x = Math.floor(r() * S), z = Math.floor(r() * S), k = Math.floor(r() * 4);
        if (!open(x, z) || used.has(x + ',' + z)) continue;
        const ox = k === 2 ? -1 : k === 3 ? 1 : 0, oz = k === 0 ? -1 : k === 1 ? 1 : 0;
        if (open(x + ox, z + oz)) continue;
        // The unbroken stretch of this wall (up to 5 cells), so a drawing never hangs past a
        // pillar's edge.
        const ax = oz ? 1 : 0, az = ox ? 1 : 0, wallAt = (j) => open(x + ax * j, z + az * j) && !open(x + ax * j + ox, z + az * j + oz);
        let lo = 0, hi = 0;
        while (lo > -2 && wallAt(lo - 1)) lo--;
        while (hi < 2 && wallAt(hi + 1)) hi++;
        const run = hi - lo + 1;
        if (run < 2) continue;
        used.add(x + ',' + z);
        const set = d >= 4 ? DEEP_FAR : DEEP_NEAR;
        const file = set[Math.floor(r() * set.length)];
        const width = Math.min((0.6 + r() * 0.45) * DEEP_W[file], run - 0.3);
        const along = (lo + hi) / 2 + 0.5;
        const [wx, wz] = [cx * S + x + (ax ? along - 0.5 : 0), cz * S + z + (az ? along - 0.5 : 0)];
        const top = 1.6 + r() * 0.65, slot = faceSlot(wx, wz, k, 0.5);
        const p = placement('d' + cx + ',' + cz + ',' + out.length, file, slot, width, top);
        if (!fitsCeiling(p.quad)) continue;
        out.push(p);
      }
      return out;
    }
    function placeDeep() {
      const o = L.windowOrigin(), k = o[0] + ',' + o[1] + ',' + L.seed() + ',' + roamMarks.size + ',' + L.planVersion();
      if (k === state.deepKey) return;
      state.deepKey = k;
      const ex = cam.eye[0], ez = cam.eye[2], S = L.CS, ocx = Math.floor(o[0] / S), ocz = Math.floor(o[1] / S);
      let all = [];
      for (let dz = 0; dz < 5; dz++) for (let dx = 0; dx < 5; dx++) all = all.concat(chunkPlacements(ocx + dx, ocz + dz));
      all = all.concat([...roamMarks.values()]);
      const dist = (p) => Math.hypot(p.quad.center[0] - ex, p.quad.center[2] - ez);
      all.sort((a, b) => dist(a) - dist(b));
      all.length = Math.min(all.length, POOL);
      const want = new Map(all.map((p) => [p.id, p]));
      for (const slot of pool) if (slot.id && !want.has(slot.id)) { slot.id = ''; hideQuad(slot.el); }
      deep = [];
      for (const p of all) {
        let slot = pool.find((s) => s.id === p.id) || pool.find((s) => !s.id);
        if (!slot) break;
        if (slot.id !== p.id) {
          slot.id = p.id;
          const [w, h] = DECAL_SIZE[p.file], url = 'level0/drawings/' + p.file + '.svg';
          slot.el.width = w; slot.el.height = h;
          if (decalsOn) slot.el.src = url; else slot.el.dataset.src = url;
          shown.delete(slot.el);
          hideQuad(slot.el);
        }
        deep.push(Object.assign({}, p.quad, { el: slot.el, decal: true, procedural: true }));
      }
    }
    function buildPool(layer) {
      while (pool.length < POOL) {
        const img = document.createElement('img');
        img.alt = ''; img.decoding = 'async'; img.draggable = false;
        layer.appendChild(img);
        pool.push({ el: img, id: '' });
      }
    }

    // Free roam, rarely: face the end wall of a dead end, then turn your back on it, and the
    // next time you look there is a drawing on that wall. It is only ever added while the wall
    // is behind you, in generated chunks, at most twice a session.
    let faced = null;
    function watchDeadEnd() {
      if (roamMarks.size >= 2) return;
      const S = L.CS, yaw = cam.yaw * Math.PI / 180, dx = Math.sin(yaw), dz = Math.cos(yaw);
      const x = Math.floor(cam.eye[0]), z = Math.floor(cam.eye[2]);
      if (x >= 0 && x < 3 * S && z >= 0 && z < 2 * S) { faced = null; return; }
      if (faced) {
        if (Math.hypot(cam.eye[0] - faced.x - 0.5, cam.eye[2] - faced.z - 0.5) > 3.5) { faced = null; return; }
        // Back to the wall: the wall's normal points the way the camera looks.
        if (faced.n[0] * dx + faced.n[1] * dz > 0.6) {
          const id = 'r' + faced.x + ',' + faced.z;
          if (!roamMarks.has(id) && hashN(faced.x, faced.z, L.seed() ^ 0x5a17) % 3 !== 0) {
            const file = ROAM_FILES[hashN(faced.z, faced.x, 7) % ROAM_FILES.length];
            if (faced.dist !== undefined) {
              const slot = faceSlot(faced.x, faced.z, faced.k, 0.5);
              const [, alongX, plus] = FACE_OF[faced.k];
              const sign = plus ? 1 : -1;
              slot.wall = (alongX ? faced.x : faced.z) + 0.5 + sign * (faced.dist - 0.01);
              const p = placement(id, file, slot, Math.min(0.9, DEEP_W[file]), 1.75);
              if (fitsCeiling(p.quad, true)) roamMarks.set(id, p);
            } else {
              const p = placement(id, file, faceSlot(faced.x, faced.z, faced.k, 0.5), Math.min(0.9, DEEP_W[file]), 1.75);
              if (fitsCeiling(p.quad)) roamMarks.set(id, p);
            }
          }
          faced = null;
        }
        return;
      }
      // A dead-end cell ahead (this cell or the next two along the view): three walls round it.
      for (let s = 0; s <= 2; s++) {
        const cx = Math.floor(cam.eye[0] + dx * s), cz = Math.floor(cam.eye[2] + dz * s);
        if (L.isSolid(cx, cz)) break;
        if (L.depthOf(Math.floor(cx / S), Math.floor(cz / S)) >= 3) {
          const end = L.deadEndAt(cx, cz);
          if (!end) continue;
          const { k, dist } = end;
          const n = [[0, 1], [0, -1], [1, 0], [-1, 0]][k];
          if (-(n[0] * dx + n[1] * dz) > 0.8) faced = { x: cx, z: cz, k, n, dist };
          break;
        }
        const walls = [L.isSolid(cx, cz - 1), L.isSolid(cx, cz + 1), L.isSolid(cx - 1, cz), L.isSolid(cx + 1, cz)];
        if (walls.filter(Boolean).length !== 3) continue;
        const openK = walls.indexOf(false), k = openK ^ 1;               // the end wall faces the opening
        const n = [[0, 1], [0, -1], [1, 0], [-1, 0]][k];
        if (-(n[0] * dx + n[1] * dz) > 0.8) faced = { x: cx, z: cz, k, n };
        break;
      }
    }

    // Projects one wall quad. Returns false when it must stay hidden. P is the screen map:
    // focal length f, then a rotation-scale (a, b) about the origin (ox, oy), so the papers
    // follow the canvas's CSS roll and zoom and the lens shift exactly (identity: a = f, b = 0,
    // origin the screen centre).
    function projectQuad(q, R, P, ex, ey, ez, edgeRule) {
      const el = q.el;
      const toEye = (ex - q.wallX) * q.n[0] + (ez - q.wallZ) * q.n[1];
      const dist = Math.hypot(ex - q.center[0], ey - q.center[1], ez - q.center[2]);
      const maxDist = q.decal ? 14 : 11;
      if (toEye < 0.05 || dist > maxDist) return false;
      const C = q.corner, U = q.U, V = q.V;
      const qx = C[0] - ex, qy = C[1] - ey, qz = C[2] - ez;
      const a0 = R[0] * qx + R[1] * qy + R[2] * qz, a1 = R[3] * qx + R[4] * qy + R[5] * qz, a2 = R[6] * qx + R[7] * qy + R[8] * qz;
      const b0 = R[0] * U[0] + R[1] * U[1] + R[2] * U[2], b1 = R[3] * U[0] + R[4] * U[1] + R[5] * U[2], b2 = R[6] * U[0] + R[7] * U[1] + R[8] * U[2];
      const c0 = R[0] * V[0] + R[1] * V[1] + R[2] * V[2], c1 = R[3] * V[0] + R[4] * V[1] + R[5] * V[2], c2 = R[6] * V[0] + R[7] * V[1] + R[8] * V[2];
      const w = q.w, h = q.h;
      if (a2 < 0.08 || a2 + w * b2 < 0.08 || a2 + h * c2 < 0.08 || a2 + w * b2 + h * c2 < 0.08) return false;
      // Nose against the wall, an element would be blown up to many times the screen; that
      // is unreadable and expensive to paint, so it waits until you step back.
      const zc = a2 + 0.5 * (w * b2 + h * c2);
      if (P.f * Math.hypot(U[0], U[2]) / zc > (q.decal ? 4 : 3)) return false;
      // Screen positions of the four corners: hide anything entirely off screen (fewer
      // composited layers), and at a stop hide other papers the screen edge would cut.
      let left = 0, right = 0, above = 0, below = 0, cut = false;
      for (let k = 0; k < 4; k++) {
        const u = k & 1 ? w : 0, v = k & 2 ? h : 0;
        const wz = a2 + u * b2 + v * c2;
        const X = a0 + u * b0 + v * c0, Y = a1 + u * b1 + v * c1;
        const sx = P.ox + (P.a * X + P.b * Y) / wz, sy = P.oy + (P.b * X - P.a * Y) / wz;
        if (sx < 0) left++; else if (sx > state.view.w) right++;
        if (sy < 0) above++; else if (sy > state.view.h) below++;
        if (sx < 0 || sx > state.view.w || sy < state.view.top - 10 || sy > state.view.h) cut = true;
      }
      if (left === 4 || right === 4 || above === 4 || below === 4 || (edgeRule && cut)) return false;
      const facing = toEye / Math.max(0.001, Math.hypot(ex - q.center[0], ez - q.center[2]));
      const fade = clamp((maxDist - dist) / 3, 0, 1) * clamp((facing - 0.2) / 0.25, 0, 1);
      // Drawings get a little distance haze, but marker stays marker: at least 0.8 opacity
      // until the distance fade (beyond 11 m) takes over.
      const op = q.decal ? fade * clamp(0.97 - dist * 0.012, 0.8, 0.97) : fade;
      if (op <= 0.01) return false;
      // Hide the whole procedural drawing if a wall, a thin wall segment or a soffit blocks any
      // top-edge sample. Core content keeps its original planar visibility and exact projection.
      if (q.procedural && L.segBlocks && L.segBlocks(ex, ey, ez, q.wallX, q.corner[1], q.wallZ)) return false;
      for (const s of q.samples) {
        if (q.procedural ? !L.visible3(ex, ey, ez, s[0], q.corner[1], s[1]) : !L.visible(ex, ez, s[0], s[1])) return false;
      }
      // Homography from element pixels (u, v) to screen pixels, as a CSS matrix3d (column-major).
      const ox = P.ox, oy = P.oy, pa = P.a, pb = P.b;
      const m = 'matrix3d(' +
        (ox * b2 + pa * b0 + pb * b1) + ',' + (oy * b2 + pb * b0 - pa * b1) + ',0,' + b2 + ',' +
        (ox * c2 + pa * c0 + pb * c1) + ',' + (oy * c2 + pb * c0 - pa * c1) + ',0,' + c2 + ',' +
        '0,0,1,0,' +
        (ox * a2 + pa * a0 + pb * a1) + ',' + (oy * a2 + pb * a0 - pa * a1) + ',0,' + a2 + ')';
      if (shown.get(el) !== m) {
        if (el.hasAttribute('data-off')) el.removeAttribute('data-off');
        shown.set(el, m);
        el.style.transform = m;
        el.style.opacity = op.toFixed(3);
        if (!q.decal) {
          el.style.zIndex = String(2000 - Math.round(dist * 100));
          el.style.pointerEvents = op > 0.5 ? 'auto' : 'none';
        }
      }
      return true;
    }

    state.matrixShown = false;
    function projectPanels() {
      if (state.mode !== 'world') return;
      const R = L.R, P = proj;
      const c = Math.cos(shot.roll * DEG) * shot.zoom, s = Math.sin(shot.roll * DEG) * shot.zoom;
      P.f = state.view.f; P.a = state.view.f * c; P.b = state.view.f * s;
      P.ox = state.view.w / 2 - s * shot.lens; P.oy = state.view.h / 2 + c * shot.lens;
      const ex = cam.eye[0], ey = cam.eye[1], ez = cam.eye[2];
      const steady = !state.roam && state.dwellStop && !look.yaw && !look.pitch;
      state.matrixShown = false;
      for (const st of state.stops) {
        if (st.loop) continue;
        const edge = steady && state.dwellStop.panel !== st.panel;
        if (projectQuad(st, R, P, ex, ey, ez, edge)) { if (st.panel.dataset.panel === 'matrix') state.matrixShown = true; }
        else hideQuad(st.el);
      }
      for (let i = 0; i < state.decals.length; i++) {
        const q = state.decals[i];
        if (q.lazy && decalsOn && Math.abs(ex - q.center[0]) + Math.abs(ez - q.center[2]) < 24) {
          q.lazy = false;
          if (q.el.dataset.src) { q.el.src = q.el.dataset.src; q.el.removeAttribute('data-src'); }
        }
        if (projectQuad(q, R, P, ex, ey, ez, false)) continue;
        hideQuad(q.el);
        if (state.looped && q.dc.after) swapDecal(q, i);
      }
      for (const q of deep) if (!projectQuad(q, R, P, ex, ey, ez, false)) hideQuad(q.el);
    }

    function clearPanels() {
      for (const p of panels) { p.style.transform = ''; p.style.opacity = ''; p.style.zIndex = ''; p.style.pointerEvents = ''; p.removeAttribute('data-off'); }
      for (const q of state.decals) hideQuad(q.el);
      for (const q of deep) hideQuad(q.el);
      shown.clear();
    }

    Object.assign(S, {
      OFF, shown, buildDecals, activateDecals, hashN, placeDeep, buildPool, watchDeadEnd, projectPanels,
      clearPanels,
    });
  }
  (win.WorldParts || (win.WorldParts = {}))['05-drawings'] = install;
})(window);
