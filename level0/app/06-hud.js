/* Pose and survey HUD, plus the free-roam field recorder. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const {
      L, canvas, $, markLooped, where, detOuts, sliders, outputs, tapeHud, tapeToggle, tapePanel, tapeStatus,
      tapeRegion, tapeReading, tapeReturn, tapeA, tapeB, tapeRecord, plateCells, chipCells, segmentAt, look,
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
      area: $('q-area'), recall: $('q-recall'),
    };
    // Opening the sheet has to populate it at once: no frame is drawn just because a
    // <details> opened, and the survey must never sit at its placeholder dashes.
    if (surveyEl) surveyEl.addEventListener('toggle', () => { if (surveyEl.open) updateSurvey(); });

    function updateSurvey() {
      if (!surveyEl || !surveyEl.open || !surveyOut.region) return;
      if (!state.Q) { setText(surveyOut.region, 'model not loaded'); return; }
      if (surveyOut.temp) setText(surveyOut.temp, Number(state.Q.opts.temperature).toFixed(2));
      const S = L.CS, cx = Math.floor(cam.eye[0] / S), cz = Math.floor(cam.eye[2] / S);
      if (L.depthOf(cx, cz) < 3) {
        setText(surveyOut.region, 'classical wing');
        setText(surveyOut.mode, '—'); setText(surveyOut.p, '—'); setText(surveyOut.coh, '—');
        setText(surveyOut.n, '—'); setText(surveyOut.partner, '—');
        if (surveyOut.area) setText(surveyOut.area, '—');
        if (surveyOut.recall) setText(surveyOut.recall, '—');
        return;
      }
      const id = cx + ',' + cz, st = state.Q.stats(id);
      setText(surveyOut.region, st && st.measured ? id : id + ' · unmeasured');
      if (!st || !st.measured) {
        setText(surveyOut.mode, '—'); setText(surveyOut.p, '—'); setText(surveyOut.coh, '—');
        setText(surveyOut.n, '0'); setText(surveyOut.partner, '—');
        if (surveyOut.area) setText(surveyOut.area, '—');
        if (surveyOut.recall) setText(surveyOut.recall, '—');
        return;
      }
      setText(surveyOut.mode, st.mode ? st.mode.m + ',' + st.mode.n : '—');
      const pk = st.lastP && st.lastK >= 0 ? st.lastP[st.lastK] : (st.p[st.lastK] || 0);
      setText(surveyOut.p, (pk * 100).toFixed(1) + '%');
      setText(surveyOut.coh, st.coherence.toFixed(3));
      setText(surveyOut.n, String(st.measureCount));
      setText(surveyOut.partner, st.partner || '—');
      if (surveyOut.area) setText(surveyOut.area, st.area ? st.area + (st.echo ? ' · echo' : '') : '—');
      if (surveyOut.recall) setText(surveyOut.recall, st.recallTier ? st.recallTier + (st.recallLoss ? ' (−' + st.recallLoss + ')' : '') : '—');
    }

    /* ---------- Field recorder (roam only) ---------- */
    let tape = null;
    state.tapeCx = 0;
    state.tapeCz = 0;
    const landingHint = 'For the Landing, take the west door in Room 0 and keep west.';

    function readTape(cx, cz) {
      const st = state.Q.stats(cx + ',' + cz);
      // Read the displayed outcome, including first views that adopt a prewarmed plan.
      // lastP is the Born weight before any geometry veto, not the post-collapse state.
      if (!st || !st.frozen || !st.measured || !st.lastP) return null;
      return { k: st.lastK, mode: st.mode, weight: st.lastP[st.lastK], count: st.measureCount };
    }

    function formatTapeReading(reading) {
      return 'Layout ' + (reading.k + 1) + ' (' + reading.mode.m + ',' + reading.mode.n + ') · '
        + (100 * reading.weight).toFixed(1) + '% Born weight';
    }

    function showTape() {
      const deep = L.depthOf(state.tapeCx, state.tapeCz) >= 3;
      let region = 'Here: ' + (deep ? state.tapeCx + ',' + state.tapeCz : 'classical wing');
      let status = deep ? 'Record this room, then leave it and come back.' :
        landingHint + ' Record once you reach the deep rooms.';
      if (tape) {
        region += ' · Tape: ' + tape.cx + ',' + tape.cz;
        const dx = tape.cx - state.tapeCx, dz = tape.cz - state.tapeCz;
        if (tape.b) {
          status = tape.a.k === tape.b.k ? 'Same layout. Both readings agree.' :
            'Layout shifted. The room returned differently.';
        } else if (dx || dz) {
          const direction = (dz < 0 ? 'north' : dz > 0 ? 'south' : '') + (dx < 0 ? 'west' : dx > 0 ? 'east' : '');
          region += ' · Direction: ' + direction + ' (not a route).';
          status = 'Go several rooms away and turn away. Then return to the taped region.';
        } else {
          status = (tape.held ? 'Still held. No new reading. ' : 'Tape A recorded. ')
            + 'Go several rooms away and turn away before returning.';
        }
      }
      setText(tapeStatus, status);
      setText(tapeRegion, region);
      tapeReading.hidden = !tape;
      tapeReturn.hidden = !(tape && tape.b);
      setText(tapeA, tape ? formatTapeReading(tape.a) : '');
      setText(tapeB, tape && tape.b ? formatTapeReading(tape.b) : '');
      setText(tapeRecord, tape ? 'Clear tape' : 'Record here');
      tapeRecord.disabled = !tape && !deep;
    }

    function syncTapePosition() {
      if (!state.Q || (tapePanel.hidden && (!tape || tape.b))) return false;
      const cx = Math.floor(cam.eye[0] / L.CS), cz = Math.floor(cam.eye[2] / L.CS);
      if (cx === state.tapeCx && cz === state.tapeCz) return false;
      state.tapeCx = cx; state.tapeCz = cz;
      // A chunk change back into the taped region is a physical return. Its newer reading
      // may already have resolved in view on the way back, before the player crossed in.
      if (tape && !tape.b && cx === tape.cx && cz === tape.cz) {
        const reading = readTape(cx, cz);
        if (reading && reading.count > tape.a.count) tape.b = reading;
        tape.held = !tape.b;
      }
      if (!tapePanel.hidden) showTape();
      return true;
    }

    function clearTape() {
      if (!tape) return;
      tape = null;
      showTape();
    }

    function setTapeOpen(open) {
      tapePanel.hidden = !open;
      tapeToggle.setAttribute('aria-expanded', String(open));
      tapeHud.classList.toggle('tape-open', !!(state.roam && open));
      if (!open) return;
      if (document.pointerLockElement === canvas && document.exitPointerLock) document.exitPointerLock();
      if (!syncTapePosition()) showTape();
    }

    tapeToggle.addEventListener('click', () => {
      const open = tapePanel.hidden;
      setTapeOpen(open);
      if (!open) canvas.focus({ preventScroll: true });
    });
    tapeRecord.addEventListener('click', () => {
      if (!state.roam || !state.Q || tapePanel.hidden) return;
      if (tape) { clearTape(); return; }
      const reading = readTape(state.tapeCx, state.tapeCz);
      if (!reading) return;
      tape = { cx: state.tapeCx, cz: state.tapeCz, a: reading, b: null, held: false };
      showTape();
      canvas.focus({ preventScroll: true });
    });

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
      // The loop counts as walked at the last plaque in corridor C, while Room 0's drawings
      // are still out of view, so they have changed by the time you step back into it.
      if (st && state.mode === 'world' && (st.loop || st.panel.dataset.panel === 'footer')) markLooped();
      const room = state.roam ? (state.view.w < 760 ? 'Roam' : 'Free roam · WASD') : st ? st.room || lastRoom : '';
      if (room && room !== lastRoom) { lastRoom = room; where.textContent = room; }
      updateSurvey();
    }

    Object.assign(S, { currentStop, setText, landingHint, syncTapePosition, clearTape, setTapeOpen, syncHud });
  }
  (win.WorldParts || (win.WorldParts = {}))['06-hud'] = install;
})(window);
