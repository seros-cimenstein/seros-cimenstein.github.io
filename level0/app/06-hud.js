/* Pose HUD. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const {
      L, markLooped, where, detOuts, sliders, outputs, plateCells, segmentAt, look,
    } = S;

    /* ---------- HUD ---------- */
    let lastRoom = '';
    function currentStop() {
      if (state.mode === 'still') return state.stillStop;
      const seg = state.segs[segmentAt(window.scrollY)];
      if (!seg) return null;
      if (seg.kind === 'dwell') return seg.stop;
      const t = (window.scrollY - seg.s0) / (seg.s1 - seg.s0);
      return t < 0.5 ? seg.a : seg.b;
    }

    // Text is only written when it changes: every write inside a transformed panel costs a
    // style and layout pass, and the HUD is updated on every frame while walking.
    const setText = (el, t) => { if (el.textContent !== t) el.textContent = t; };

    function syncHud() {
      const R = L.R;
      const fmt = (v) => { const r = Math.round(v * 1000) / 1000; return (r < 0 ? '−' : '\u2007') + Math.abs(r).toFixed(3); };
      const plate = state.mode === 'still' || state.matrixShown;
      if (plate) for (const c of plateCells) setText(c, fmt(R[+c.dataset.m]));
      const det = R[0] * (R[4] * R[8] - R[5] * R[7]) - R[1] * (R[3] * R[8] - R[5] * R[6]) + R[2] * (R[3] * R[7] - R[4] * R[6]);
      for (const o of detOuts) setText(o, det.toFixed(3));
      for (const k of ['yaw', 'pitch', 'roll']) {
        const v = Math.round(look[k]);
        if (+sliders[k].value !== v) sliders[k].value = v;
        if (plate) setText(outputs[k], (v < 0 ? '−' : '') + Math.abs(v) + '°');
      }
      const st = state.roam ? null : currentStop();
      // The last plaque in corridor C marks the tour loop complete.
      if (st && state.mode === 'world' && (st.loop || st.panel.dataset.panel === 'footer')) markLooped();
      const room = state.roam ? (state.view.w < 760 ? 'Roam' : 'Free roam · WASD') : st ? st.room || lastRoom : '';
      if (room && room !== lastRoom) { lastRoom = room; where.textContent = room; }
    }

    Object.assign(S, { currentStop, setText, syncHud });
  }
  (win.WorldParts || (win.WorldParts = {}))['06-hud'] = install;
})(window);
