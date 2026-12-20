/* Walk and Still modes, relayout and the procedural seed control. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const {
      root, L, $, wireQuantum, stopPrewarm, spacer, modeBtn, reducedMotion, clamp, layout, measureView, segmentAt,
      stopScroll, computeCamera, shown, activateDecals, clearPanels, currentStop, syncHud, drawFast,
      drawStill, canRun, pumpBake, scheduleStill, requestFrame,
    } = S;
    let observe, projectPanels, exitRoam, resetTrail;

    /* ---------- Modes ---------- */
    // Still mode keeps an explicit current stop. W/S step it through the stops in DOM order
    // (card by card, even inside a grid row) and scroll that panel to the top. Only scrolling
    // by the user re-derives it: the first panel in DOM order that is substantially visible.
    const stillList = () => state.stops.filter((s) => !s.loop);
    let stepLock = 0;       // until this time, scroll events come from our own step

    function setStill(st) {
      if (!st || st === state.stillStop) return;
      state.stillStop = st;
      requestStill();
    }

    function stepStill(dir) {
      const list = stillList();
      const i = Math.max(0, list.indexOf(state.stillStop));
      const next = list[clamp(i + dir, 0, list.length - 1)];
      if (!next || next === state.stillStop) return;
      const top = (document.querySelector('.ceiling') || {}).offsetHeight || 56;
      const y = Math.max(0, Math.round(next.panel.getBoundingClientRect().top + window.scrollY - top - 12));
      stepLock = performance.now() + (reducedMotion() ? 200 : 1200);
      window.scrollTo({ top: y, behavior: reducedMotion() ? 'auto' : 'smooth' });
      setStill(next);
    }

    state.stillScan = 0;
    function scanStill() {
      state.stillScan = 0;
      if (state.mode !== 'still') return;
      const top = ((document.querySelector('.ceiling') || {}).offsetHeight || 56) + 8;
      const bottom = innerHeight;
      for (const st of stillList()) {
        const r = st.panel.getBoundingClientRect();
        const seen = Math.min(r.bottom, bottom) - Math.max(r.top, top);
        if (seen > Math.min(r.height * 0.5, (bottom - top) * 0.4)) { setStill(st); return; }
      }
    }
    // Any direct scrolling input hands control back to the scroll position.
    for (const ev of ['wheel', 'touchstart']) window.addEventListener(ev, () => { stepLock = 0; }, { passive: true });

    function requestStill() {
      if (!canRun()) { state.stale = true; return; }
      computeCamera();
      syncHud();
      drawStill();
    }

    function syncModeBtn() {
      modeBtn.textContent = state.mode === 'world' ? 'Mode: Walk' : 'Mode: Still';
      modeBtn.setAttribute('aria-label', state.mode === 'world' ? 'Mode: Walk. Switch to Still mode' : 'Mode: Still. Switch to Walk mode');
    }

    function setMode(next, remember) {
      if (state.roam) exitRoam(true);
      stopPrewarm();
      const active = currentStop();
      state.mode = next;
      root.classList.toggle('world', next === 'world');
      root.classList.toggle('still', next === 'still');
      syncModeBtn();
      if (remember) { try { sessionStorage.setItem('level0-mode', next); } catch (e) { /* private mode */ } }
      if (next === 'still') {
        spacer.style.height = '0px';
        clearPanels();
        layout();
        state.stillStop = (active && active.panel && state.stops.find((s) => s.panel === active.panel && !s.loop)) || state.stops[0];
        const top = (document.querySelector('.ceiling') || {}).offsetHeight || 56;
        if (state.stillStop && state.stillStop.panel) window.scrollTo(0, Math.max(0, Math.round(state.stillStop.panel.getBoundingClientRect().top + window.scrollY - top - 12)));
        stepLock = performance.now() + 200;
        requestStill();
      } else {
        activateDecals();
        layout();
        const target = active && active.panel ? state.stops.find((s) => s.panel === active.panel) : state.stops[0];
        window.scrollTo(0, target ? stopScroll(target) : 0);
        state.lastScrollY = -1;
        requestFrame();
      }
    }

    const sameStop = (a, b) => a.panel === b.panel && !!a.loop === !!b.loop;

    // Keep the reader at the same place in the walk when the layout changes. Free roam does
    // not follow the tour: it keeps going (a late font or footer line must not end it), and
    // leaving it lays the walk out afresh (exitRoam).
    function relayout(anchorPanel) {
      // Roaming keeps the tour plan, but a rotated or resized screen still needs its own focal
      // length, or the old one zooms the room in (portrait to landscape) or out.
      if (state.roam) { measureView(); requestFrame(); return; }
      if (state.mode !== 'world') {
        // Layout rebuilds the stop objects; keep pointing at the same panel.
        const p = state.stillStop && state.stillStop.panel;
        layout();
        state.stillStop = state.stops.find((s) => s.panel === p && !s.loop) || state.stops[0];
        return;
      }
      const y = window.scrollY;
      const i = segmentAt(y), old = state.segs[i];
      const frac = old ? (y - old.s0) / Math.max(1, old.s1 - old.s0) : 0;
      const oldStop = old && (old.kind === 'dwell' ? old.stop : old.b);
      layout();
      let ny;
      if (anchorPanel) {
        const st = state.stops.find((s) => s.panel === anchorPanel);
        ny = st ? stopScroll(st) : 0;
      } else if (old && state.segs[i] && state.segs[i].kind === old.kind && oldStop && sameStop(state.segs[i].kind === 'dwell' ? state.segs[i].stop : state.segs[i].b, oldStop)) {
        ny = state.segs[i].s0 + frac * (state.segs[i].s1 - state.segs[i].s0);
      } else {
        const st = oldStop && state.stops.find((s) => sameStop(s, oldStop));
        ny = st ? stopScroll(st) : 0;
      }
      window.scrollTo(0, Math.round(ny));
      state.lastScrollY = -1;
      shown.clear();
      computeCamera();
      projectPanels();
      syncHud();
      if (canRun()) { state.stale = true; scheduleStill(60); drawFast(); }
    }

    /* ---------- Seed of the procedural level ---------- */
    const seedOut = $('seed-out');
    const seedBtn = $('seed-new');
    function syncSeed() {
      seedOut.textContent = String(L.seed());
      // A new building: the trail, the sketch and whoever was walking in it belonged to the old one.
      resetTrail();
      S.clearPeople();
    }
    seedBtn.addEventListener('click', () => {
      // Regenerates only the procedural chunks; the core and the tour stay as they are. The
      // window is built once, from the new plans, by observe(); no shell pass in between.
      L.setSeed((Math.random() * 4294967296) >>> 0, true);
      wireQuantum();
      observe();
      syncSeed();
      // Test only the point that the new seed might have made solid. Do not move it.
      if (state.roam && S.bodyWorld.pushOut(state.roam.x, state.roam.z, 0)[2]) exitRoam(true);
      state.stale = true;
      pumpBake();
      requestFrame();
    });


    function scheduleStillScan() {
      if (performance.now() > stepLock && !state.stillScan) state.stillScan = requestAnimationFrame(scanStill);
    }

    Object.assign(S, { stepStill, scanStill, syncModeBtn, setMode, relayout, syncSeed, scheduleStillScan });
    return function link() {
      ({ observe, projectPanels, exitRoam, resetTrail } = S);
    };
  }
  (win.WorldParts || (win.WorldParts = {}))['08-modes'] = install;
})(window);
