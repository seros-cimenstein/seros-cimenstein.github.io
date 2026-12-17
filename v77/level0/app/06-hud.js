/* Pose and survey HUD. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const {
      L, canvas, $, markLooped, where, detOuts, sliders, outputs, plateCells, chipCells, segmentAt, look,
      cam,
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
    const surveyEl = $('qsurvey');
    const surveyOut = {
      region: $('q-region'), mode: $('q-mode'), p: $('q-p'), coh: $('q-coh'),
      n: $('q-n'), partner: $('q-partner'), temp: $('q-temp'),
      recall: $('q-recall'),
    };
    // Opening the sheet has to populate it at once: no frame is drawn just because a
    // <details> opened, and the survey must never sit at its placeholder dashes.
    if (surveyEl) surveyEl.addEventListener('toggle', () => { if (surveyEl.open) updateSurvey(); });

    function updateSurvey() {
      if (!surveyEl || !surveyEl.open || !surveyOut.region) return;
      if (!state.Q) { setText(surveyOut.region, 'model not loaded'); return; }
      if (surveyOut.temp) setText(surveyOut.temp, Number(state.Q.opts.temperature).toFixed(2));
      const S = L.CS, Storeys = window.Arch && window.Arch.level0;
      const st0 = Storeys ? Storeys.storeyFromY(cam.eye[1]) : 0;
      const pcx = Math.floor(cam.eye[0] / S), cz = Math.floor(cam.eye[2] / S);
      const cx = pcx + st0 * (Storeys ? Storeys.STOREY_SPAN : 4096);
      if (L.depthOf(cx, cz) < 3) {
        setText(surveyOut.region, 'classical wing');
        setText(surveyOut.mode, '—'); setText(surveyOut.p, '—'); setText(surveyOut.coh, '—');
        setText(surveyOut.n, '—'); setText(surveyOut.partner, '—');
        if (surveyOut.recall) setText(surveyOut.recall, '—');
        return;
      }
      const id = cx + ',' + cz, st = state.Q.stats(id);
      const label = st0 ? pcx + ',' + cz + ' · F' + (st0 > 0 ? '+' + st0 : st0) : id;
      setText(surveyOut.region, st && st.measured ? label : label + ' · unmeasured');
      if (!st || !st.measured) {
        setText(surveyOut.mode, '—'); setText(surveyOut.p, '—'); setText(surveyOut.coh, '—');
        setText(surveyOut.n, '0'); setText(surveyOut.partner, '—');
        if (surveyOut.recall) setText(surveyOut.recall, '—');
        return;
      }
      setText(surveyOut.mode, st.mode ? st.mode.m + ',' + st.mode.n : '—');
      const pk = st.lastP && st.lastK >= 0 ? st.lastP[st.lastK] : (st.p[st.lastK] || 0);
      setText(surveyOut.p, (pk * 100).toFixed(1) + '%');
      setText(surveyOut.coh, st.coherence.toFixed(3));
      setText(surveyOut.n, String(st.measureCount));
      setText(surveyOut.partner, st.partner || '—');
      if (surveyOut.recall) setText(surveyOut.recall, st.recallTier ? st.recallTier + (st.recallLoss ? ' (−' + st.recallLoss + ')' : '') : '—');
    }

    function syncHud() {
      const R = L.R;
      const fmt = (v) => { const r = Math.round(v * 1000) / 1000; return (r < 0 ? '−' : '\u2007') + Math.abs(r).toFixed(3); };
      const plate = state.mode === 'still' || state.matrixShown;
      for (const c of chipCells) setText(c, fmt(R[+c.dataset.m]));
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
      updateSurvey();
    }

    Object.assign(S, { currentStop, setText, syncHud });
  }
  (win.WorldParts || (win.WorldParts = {}))['06-hud'] = install;
})(window);
