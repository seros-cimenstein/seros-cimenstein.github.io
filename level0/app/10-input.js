/* Tour input, visibility, resizing and motion preferences. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const {
      root, canvas, $, modeBtn, autoBtn, resetBtn, sliders, panels, camGrain, motionQuery, reducedMotion, touchPad,
      clamp, segmentAt, stopScroll, look, roamFx, resizeTarget, pumpBake, scheduleStill, requestFrame, setMode,
      relayout, syncFlicker, stopFlicker, roamMoving, keyStep, turn, buildGrain, exitRoam, setAuto,
      scheduleStillScan,
    } = S;

    /* ---------- Input ---------- */
    function lookInput() {
      if (state.auto) setAuto(false);
      requestFrame();
    }

    window.addEventListener('scroll', () => {
      if (state.mode === 'still') {
        scheduleStillScan();
        return;
      }
      if (state.mode !== 'world') return;
      if (state.auto) setAuto(false);
      // Scrolling during free roam means "take me back to the tour". With the touch pad up no
      // finger can scroll (it covers the screen, touch-action: none), so a scroll then is the
      // browser's toolbar or a relayout, not the player: stay in roam.
      if (state.roam) { if (touchPad.hidden) exitRoam(false); return; }
      requestFrame();
    }, { passive: true });

    for (const k of ['yaw', 'pitch', 'roll']) {
      sliders[k].addEventListener('input', () => { look[k] = +sliders[k].value; lookInput(); });
    }
    resetBtn.addEventListener('click', () => { look.yaw = look.pitch = look.roll = 0; lookInput(); });
    autoBtn.addEventListener('click', () => setAuto(!state.auto));
    modeBtn.addEventListener('click', () => setMode(state.mode === 'world' ? 'still' : 'world', true));

    // Drag the room to look around. Vertical touch swipes keep scrolling (walking).
    let drag = null;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || document.pointerLockElement === canvas) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, touch: e.pointerType === 'touch' };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const degPerPx = 70 / Math.max(320, canvas.clientWidth);
      turn(-(e.clientX - drag.x) * degPerPx, drag.touch ? 0 : (e.clientY - drag.y) * degPerPx);
      drag.x = e.clientX; drag.y = e.clientY;
      lookInput();
    });
    const endDrag = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const click = Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 4;
      const mouse = !drag.touch;
      drag = null;
      if (click && mouse && state.roam && e.type === 'pointerup' && canvas.requestPointerLock) {
        try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (err) { /* not allowed here */ }
      }
      scheduleStill(60);
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('keydown', (e) => {
      const step = keyStep(e);
      switch (e.key) {
        case 'ArrowLeft': turn(-step, 0); break;
        case 'ArrowRight': turn(step, 0); break;
        case 'ArrowUp': turn(0, step); break;
        case 'ArrowDown': turn(0, -step); break;
        case 'q': case 'Q': look.roll = clamp(look.roll - step, -45, 45); break;
        case 'e': case 'E': look.roll = clamp(look.roll + step, -45, 45); break;
        case '0': case 'Home': look.yaw = look.pitch = look.roll = 0; break;
        default: return;
      }
      e.preventDefault();
      lookInput();
    });

    // Keyboard focus and in-page links walk to the panel they belong to.
    function panelOf(el) { return el && el.closest ? el.closest('[data-panel]') : null; }
    function offsetWithin(el, panel) {
      let y = 0;
      for (let n = el; n && n !== panel; n = n.offsetParent) y += n.offsetTop;
      return y;
    }
    function walkTo(stop, within, smoothly) {
      if (!stop) return;
      window.scrollTo({ top: stopScroll(stop, within), behavior: smoothly && !reducedMotion() ? 'smooth' : 'auto' });
    }
    document.addEventListener('focusin', (e) => {
      if (state.mode !== 'world') return;
      const p = panelOf(e.target);
      const st = p && state.stops.find((s) => s.panel === p);
      if (!st) return;
      const within = offsetWithin(e.target, p) - 40;
      const want = stopScroll(st, within);
      const cur = window.scrollY;
      if (Math.abs(want - cur) > 4 && !(state.segs[segmentAt(cur)].kind === 'dwell' && state.segs[segmentAt(cur)].stop === st && Math.abs(want - cur) < 40)) walkTo(st, within, true);
    });
    const anchorPanel = {
      '#top': '[data-panel="plaque"]', '#main': '[data-panel="plaque"]', '#room': '[data-panel="matrix"]',
      '#work': '[data-panel="project"]', '#profile': '[data-panel="profilehead"]', '#contact': '[data-panel="contact"]',
    };
    document.addEventListener('click', (e) => {
      if (state.mode !== 'world') return;
      const a = e.target.closest && e.target.closest('a[href^="#"]');
      if (!a) return;
      const sel = anchorPanel[a.getAttribute('href')];
      const p = sel && document.querySelector(sel);
      const st = p && state.stops.find((s) => s.panel === p);
      if (!st) return;
      e.preventDefault();
      walkTo(st, 0, true);
      history.replaceState(null, '', a.getAttribute('href'));
    });

    document.addEventListener('visibilitychange', () => {
      state.visible = !document.hidden;
      if (!state.visible) {
        S.clearEncounters('hide');
        if (state.raf) cancelAnimationFrame(state.raf);
        state.raf = 0;
        state.stillJob++;
        stopFlicker();
        if (state.roam && state.roam.audio) state.roam.audio.stop();
      } else {
        pumpBake();
        if (state.roam && roamMoving()) requestFrame();      // finish a stride or a settle first
        else if (state.stale) scheduleStill(0);
        if (state.roam && state.roam.audio && !state.roam.audio.isMuted()) state.roam.audio.start();
        if (state.roam) syncFlicker(state.lastField, true);
      }
    });
    state.resizing = 0;       // a relayout waiting for its animation frame
    if ('ResizeObserver' in window) {
      const ro = new ResizeObserver(() => {
        if (state.resizing) return;
        state.resizing = requestAnimationFrame(() => { state.resizing = 0; resizeTarget(); relayout(); });
      });
      ro.observe(canvas);
      for (const p of panels) ro.observe(p);
    } else {
      window.addEventListener('resize', () => { resizeTarget(); relayout(); });
    }
    // e: the media query's change event, or 'settings' when the HUD's Animations setting
    // changed (that one never switches modes: the visitor is roaming and chose it there).
    const note = $('motion-note');
    function syncMotion(e) {
      autoBtn.disabled = reducedMotion();
      if (note) note.hidden = !reducedMotion();
      if (reducedMotion() && state.auto) setAuto(false);
      // Reduced motion drops the moving grain and the visual flicker; the hum keeps its stutter.
      if (e && state.roam) {
        syncFlicker(state.lastField, true);
        if (roamFx() && !state.grainBuilt && camGrain) buildGrain();
        root.classList.toggle('roam-idle', roamFx() && !root.classList.contains('moving'));
      }
      // Reduced motion switched on mid-visit: settle into still mode unless walk was chosen.
      if (e && e !== 'settings' && reducedMotion() && state.mode === 'world') {
        let chosen = null;
        try { chosen = sessionStorage.getItem('level0-mode'); } catch (err) { /* private mode */ }
        if (chosen !== 'world') setMode('still', false);
      }
    }
    syncMotion();
    if (motionQuery && motionQuery.addEventListener) motionQuery.addEventListener('change', syncMotion);

    Object.assign(S, { anchorPanel, syncMotion });
  }
  (win.WorldParts || (win.WorldParts = {}))['10-input'] = install;
})(window);
