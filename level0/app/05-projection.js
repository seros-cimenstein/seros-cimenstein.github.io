/* Tour panel projection and visibility. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const { L, panels, DEG, clamp, look, cam, shot, proj } = S;
    const OFF = 'translate(-300vw, 0)';
    const shown = new Map();

    function hideQuad(el) {
      if (shown.get(el) === OFF) return;
      shown.set(el, OFF);
      el.style.transform = OFF;
      el.style.opacity = '0';
      el.style.pointerEvents = 'none';
      // Off-screen elements get no compositor layer while moving (see styles.css).
      el.setAttribute('data-off', '');
    }

    // Projects one wall quad. Returns false when it must stay hidden. P is the screen map:
    // focal length f, then a rotation-scale (a, b) about the origin (ox, oy), so the papers
    // follow the canvas's CSS roll and zoom and the lens shift exactly (identity: a = f, b = 0,
    // origin the screen centre).
    function projectQuad(q, R, P, ex, ey, ez, edgeRule) {
      const el = q.el;
      const toEye = (ex - q.wallX) * q.n[0] + (ez - q.wallZ) * q.n[1];
      const dist = Math.hypot(ex - q.center[0], ey - q.center[1], ez - q.center[2]);
      const maxDist = 11;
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
      if (P.f * Math.hypot(U[0], U[2]) / zc > 3) return false;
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
      const op = clamp((maxDist - dist) / 3, 0, 1) * clamp((facing - 0.2) / 0.25, 0, 1);
      if (op <= 0.01) return false;
      for (const s of q.samples) {
        if (!L.visible(ex, ez, s[0], s[1])) return false;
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
        el.style.zIndex = String(2000 - Math.round(dist * 100));
        el.style.pointerEvents = op > 0.5 ? 'auto' : 'none';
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
    }

    function clearPanels() {
      for (const p of panels) { p.style.transform = ''; p.style.opacity = ''; p.style.zIndex = ''; p.style.pointerEvents = ''; p.removeAttribute('data-off'); }
      shown.clear();
    }

    Object.assign(S, { OFF, shown, projectPanels, clearPanels });
  }
  (win.WorldParts || (win.WorldParts = {}))['05-projection'] = install;
})(window);
