/* Moving and still frames, render budgets and light-bake scheduling. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const {
      root, L, canvas, ctx, status, perfOut, reducedMotion, saveData, coarse, clamp, cam,
      shot, roamFx, shotCss, computeCamera, setText, syncHud,
    } = S;
    let projectPanels, setMode, walkClock, vhsParams, tapeFrame, roamStopped, roamMoving, stepRoam, stepPeople, peopleBusy;

    /* ---------- Frame scheduling ---------- */
    let still = null;
    state.fast = null;
    state.fastCanvas = null;
    let fastCtx = null;
    let fastCss = '', stillCss = '';
    let fastScale = saveData ? 0.35 : 0.55;
    // Cost model for moving frames: ms per rendered pixel for each render path (the column
    // fast path at pitch 0 / roll 0, and the per-pixel path), the median of the last six
    // frames, plus the fixed per-frame overhead (upload, upscale, panels). Sizing has two
    // regimes (see sizeFor): small overshoots step down slowly so one slow frame never makes
    // the picture pump; big overshoots (a sudden load change) jump straight to the size the
    // new per-pixel cost predicts.
    const cost = { fast: [], slow: [], over: [] };   // over: per-frame overhead in ms, last six
    // Moving frames are capped at ~30 fps (see loop), so each may spend up to ~22 ms; phones
    // keep a little more headroom for compositing.
    // The HUD's Render quality setting scales these (12-settings.js, setRenderQuality).
    const BASE_BUDGET = coarse ? 18 : 22;
    let BUDGET = BASE_BUDGET;
    let FAST_MAX = 0.82;    // largest moving frame, as a fraction of the still's size
    let stillPx = 1;        // multiplies the still's pixel cap
    const recent = [];      // the last three moving frames: { r: ms / budget, c: ms per pixel }
    let shrinkWait = 0;     // frames until another shrink is allowed
    let sinceStill = 0;     // moving frames drawn since the last sharp still
    const stillRef = { fast: 0, slow: 0 };   // cost per pixel of the last still, per path
    const frameMs = [];     // total time of the last six moving frames
    let lastDraw = 0, lastPath = '';
    // If continuous motion is not reaching ~30 fps (the browser's own raster and compositing
    // add to our time), the budget shrinks a little until it does; it recovers slowly.
    const gaps = [];
    let budgetScale = 1, prevFast = 0;
    const fastPath = () => Math.abs(L.R[1]) < 1e-12 && Math.abs(L.R[3]) < 1e-12 && Math.abs(L.R[5]) < 1e-12 && Math.abs(L.R[7]) < 1e-12;
    const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };
    function noteCost(path, perPx) {
      const h = cost[path];
      h.push(perPx);
      if (h.length > 6) h.shift();
    }
    function sizeFor(path) {
      const h = cost[path].length ? cost[path] : cost[path === 'fast' ? 'slow' : 'fast'];
      if (!h.length || !still) return;
      const room = Math.max(4, BUDGET * budgetScale - (cost.over.length ? median(cost.over) : 2)), px = still.w * still.h;
      const scaleFor = (perPx) => clamp(Math.sqrt(room / perPx / px), 0.18, FAST_MAX);
      const want = scaleFor(median(h));
      const switched = path !== lastPath;
      lastPath = path;
      if (switched) { fastScale = want; recent.length = 0; return; }
      if (shrinkWait > 0) shrinkWait--;
      const n = recent.length, last = recent[n - 1], prev = recent[n - 2];
      const target = (c, o) => clamp(Math.sqrt(Math.max(4, BUDGET * budgetScale - o) / c / px), 0.18, FAST_MAX);
      const jump = (c, o) => {
        fastScale = Math.min(fastScale, target(c, o));
        cost.over.length = 0; cost.over.push(o);
        h.length = 0; h.push(c);
        shrinkWait = 6;
        recent.length = 0;
        frameMs.length = 0;
      };
      // The reference cost is from before the overrun: the median of the samples older than
      // the last two, or the last still's cost when there are fewer than three of those.
      const older = h.slice(0, Math.max(0, h.length - 2));
      const ref = older.length >= 3 ? median(older) : (stillRef[path] || median(h));
      const heavy = (f) => f.c > ref * 1.4;
      const overNow = cost.over.length >= 3 ? median(cost.over) : null;
      // 1. Walk start: the first one or two moving frames after a still ran over 1.25× the
      //    budget at a higher render cost than the still's. The load changed while the scene
      //    was still (a throttle, another tab, a battery saver), so size straight from them.
      //    One frame must be over 2× (a first frame has some one-off costs); two frames over
      //    1.25× are sized from the cheaper of the two.
      if (last && sinceStill <= 2 && heavy(last)) {
        const both = sinceStill === 2 && prev && heavy(prev) && prev.r > 1.25 && last.r > 1.25;
        if (both || (sinceStill === 1 && last.r > 2)) {
          const c = both ? Math.min(prev.c, last.c) : last.c, o = both ? Math.min(prev.o, last.o) : last.o;
          jump(c, overNow !== null ? Math.min(overNow, o) : Math.min(o, BUDGET * 0.4));
          return;
        }
      }
      // 2. Big overshoot: the last frame over 2.5× the budget, or the last two over 1.25×,
      //    with the render's own cost per pixel at least 1.4× the pre-overrun reference (a
      //    slow frame from page work outside the render, such as a panel rasterising as it
      //    comes into view, is not a load change). Jump in one step to the size the measured
      //    cost predicts, then hold for six frames.
      const big = shrinkWait === 0 && last && heavy(last) &&
        (last.r > 2.5 || (prev && heavy(prev) && prev.r > 1.25 && last.r > 1.25));
      if (big) {
        const two = prev && heavy(prev) && prev.r > 1.25;
        jump(two ? Math.min(prev.c, last.c) : last.c, two ? Math.min(prev.o, last.o) : last.o);
        return;
      }
      // 3. Steady overrun: the median of the last six frame times is over 1.3× the budget,
      //    and the last frame is still over.
      //    Size from the median cost and overhead, at most once every six frames.
      if (shrinkWait === 0 && frameMs.length >= 6 && last && last.r > 1.15 && median(frameMs) > BUDGET * budgetScale * 1.3) {
        const t = target(median(h), overNow !== null ? overNow : 2);
        if (t < fastScale) { jump(median(h), overNow !== null ? overNow : 2); return; }
      }
      if (want < fastScale) {
        // Small overshoot: at most one 15% step per six frames, only if two of the last three
        // frames ran over budget and the cost model also wants a smaller frame. Overruns from
        // work that doesn't scale with the frame size leave the size alone.
        if (shrinkWait === 0 && want < fastScale * 0.97 && recent.filter((f) => f.r > 1.15).length >= 2) {
          fastScale = Math.max(want, fastScale * 0.85);
          shrinkWait = 6;
          recent.length = 0;
        }
      } else if (n >= 2) {
        // Growth aims at 85% of the budget, inside the band between 0.85× and 1.15× where the
        // size holds, so it doesn't grow into the budget and step back down.
        const aim = scaleFor(median(h) / 0.85);
        if (aim > fastScale && recent.every((f) => f.r < 0.7)) {
          // Plenty of headroom: grow towards the aim in at most two steps.
          fastScale = Math.min(aim, Math.max(fastScale * 1.05, Math.min(fastScale * 1.25, fastScale + (aim - fastScale) / 2 + 1e-3)));
        } else if (aim > fastScale && recent.every((f) => f.r < 0.85)) {
          fastScale = Math.min(aim, fastScale * 1.05);
        }
      }
    }
    state.visible = !document.hidden;
    state.baked = false;
    state.stale = true;
    state.raf = 0;
    let idleTimer = 0, lastTick = 0;
    state.stillJob = 0;
    let slowFrames = 0;
    let drawn = -1;         // the stillJob of the last still that was finished

    function resizeTarget() {
      const w0 = canvas.clientWidth, h0 = canvas.clientHeight;
      if (w0 < 2 || h0 < 2) return false;
      const dpr = coarse ? 1 : Math.min(window.devicePixelRatio || 1, 2);
      let w = w0 * dpr, h = h0 * dpr;
      const cap = (saveData ? 120000 : coarse ? 200000 : 300000) * stillPx;
      if (w * h > cap) { const s = Math.sqrt(cap / (w * h)); w *= s; h *= s; }
      w = Math.max(64, Math.round(w)); h = Math.max(48, Math.round(h));
      if (still && still.w === w && still.h === h && (state.inWorld2 || still.img)) return true;
      if (state.inWorld2) still = { w, h };
      else {
        canvas.width = w; canvas.height = h;
        still = L.makeTarget(w, h);
      }
      state.fast = null;
      state.stale = true;
      return true;
    }

    // q: { px: still pixel cap ×, fast: largest moving frame, budget: moving-frame ms × }.
    // The cost history was measured at the old sizes, so sizing starts over.
    function setRenderQuality(q) {
      stillPx = q.px; FAST_MAX = q.fast; BUDGET = BASE_BUDGET * q.budget;
      cost.fast.length = 0; cost.slow.length = 0; cost.over.length = 0;
      recent.length = 0; frameMs.length = 0; shrinkWait = 0; lastPath = '';
      fastScale = Math.min(fastScale, FAST_MAX);
      if (still) { resizeTarget(); state.stale = true; scheduleStill(0); }
    }

    function ensureFast(output) {
      // On the classic side of Roam, don't cast a large CPU image just
      // to shrink it to the GL sizer's smaller moving picture.
      const w = Math.min(output?.w ?? Infinity, Math.max(64, Math.round(still.w * fastScale)));
      const h = Math.min(output?.h ?? Infinity, Math.max(40, Math.round(still.h * fastScale)));
      if (state.fast && state.fast.w === w && state.fast.h === h) return;
      state.fast = L.makeTarget(w, h);
      if (state.glCanvas && state.roam) return; // upload ImageData directly
      if (!state.fastCanvas) {
        // Moving frames go to their own small canvas, stretched over the scene by CSS. The
        // browser then uploads only the small bitmap each frame (and the compositor scales
        // it), instead of us upscaling into the full-size canvas and committing that.
        state.fastCanvas = document.createElement('canvas');
        state.fastCanvas.className = 'world-canvas-fast';
        state.fastCanvas.setAttribute('aria-hidden', 'true');
        canvas.after(state.fastCanvas);
        fastCtx = state.fastCanvas.getContext('2d', { alpha: false });
      }
      state.fastCanvas.width = w; state.fastCanvas.height = h;
    }

    // Keep the viewport size for GL and input. Invalidate any sliced still,
    // drop both ray targets and reset the classic window without refocusing.
    // The next classic computeCamera / resizeTarget recreates it on demand.
    S.releaseClassic = () => {
      state.stillJob++;
      if (still) still = { w: still.w, h: still.h };
      state.fast = null;
      canvas.width = canvas.height = 1;
      if (state.fastCanvas) state.fastCanvas.width = state.fastCanvas.height = 1;
      L.setSeed(L.seed(), true);
    };

    function movingSize() {
      return win.Level0GL.resize(still.w * FAST_MAX, still.h * FAST_MAX, coarse, true);
    }
    function present(target, now, outputSize, frameStart) {
      const screen = state.glCanvas, GL = win.Level0GL;
      // Hardware draws straight to the resized canvas. Software can leave
      // the last frame on screen until its replacement has finished.
      if (now === undefined) {
        if (GL.software) outputSize = { w: still.w, h: still.h };
        else {
          if (screen.width !== still.w) screen.width = still.w;
          if (screen.height !== still.h) screen.height = still.h;
        }
      } else if (!outputSize) GL.resize(still.w * FAST_MAX, still.h * FAST_MAX, coarse);
      let tape;
      if (state.vhs) {
        // Size the 4:3 window in output pixels. A moving ray frame may
        // have a different resolution from the GL canvas it feeds.
        const output = outputSize || { w: screen.width, h: screen.height };
        tape = now === undefined ? vhsParams(output, true) : tapeFrame(now, output);
        tape.osd = false;
        tape.hold = now === undefined;
      }
      if (!target) S.syncFigures();
      const transform = shotCss();
      GL.frame({ ...cam, fov: 2 * Math.atan(.5 / state.view.kf) / S.DEG, shift: shot.lens / state.view.h,
        old: target?.img, oldWeight: target ? 1 : 0, sharp: now === undefined, outputSize, frameStart, vhs: state.vhs, tape,
        onPresent() {
          if (!state.roam) return;
          screen.style.transform = transform;
          screen.style.display = '';
        } });
    }

    function drawFast(frameStart) {
      if (!still && !resizeTarget()) return;
      state.stillJob++;
      // While moving, the browser may scale the panels' existing bitmaps instead of
      // re-rasterising them every frame (will-change in CSS); the still re-sharpens them.
      if (!root.classList.contains('moving')) root.classList.add('moving');
      root.classList.remove('roam-idle');
      computeCamera();
      if (state.inWorld2) {
        const now = performance.now();
        walkClock(now);
        present(null, now, win.Level0GL.software ? movingSize() : undefined, frameStart ?? now);
        projectPanels();
        syncHud();
        state.stale = true;
        if (state.noteDraw) state.noteDraw(performance.now() - now, win.Level0GL.gpuMs());
        setText(perfOut, 'moving ' + state.glCanvas.width + '×' + state.glCanvas.height + ' · ' + win.Level0GL.gpuMs().toFixed(1) + ' ms GL');
        return;
      }
      // Size this frame for its render path, so a look-around at a pitch (slow path) does
      // not leave the following pitch-0 frames small.
      const path = fastPath() ? 'fast' : 'slow';
      sizeFor(path);
      const screen = state.roam && state.glCanvas;
      const output = screen && win.Level0GL.software ? movingSize() : undefined;
      ensureFast(output);
      const t0 = performance.now();
      L.render(state.fast, cam.eye, L.R, 0, state.fast.h, state.view.kf, shot.lens / state.view.h);
      if (state.roam) {
        walkClock(t0);
        // The camcorder pass runs inside t0..t1, so the size model pays for it per pixel.
        if (!state.glCanvas && state.vhs && window.VHS) tapeFrame(t0);
      }
      const t1 = performance.now();
      if (screen) present(state.fast, t0, output);
      else {
        fastCtx.putImageData(state.fast.img, 0, 0);
        const css = shotCss();
        if (css !== fastCss) { state.fastCanvas.style.transform = css; fastCss = css; }
      }
      projectPanels();
      state.stale = true;
      const ms = performance.now() - t0;
      if (state.noteDraw) state.noteDraw(ms, t1 - t0);
      // The worst recent cost per pixel decides the next size, so a cheap frame (facing a
      // near wall) does not grow the next one past the budget.
      noteCost(path, (t1 - t0) / (state.fast.w * state.fast.h));
      if (prevFast && t0 - prevFast < 100) {
        gaps.push(t0 - prevFast);
        if (gaps.length > 8) gaps.shift();
        if (gaps.length >= 4) {
          // Shrink the budget only while our own frame is at least half of the interval; when
          // the rest of the interval is someone else's work (a busy machine, the browser's
          // own raster), a smaller frame would not bring the frame rate back.
          const g = median(gaps), own = median(frameMs.length ? frameMs : [ms]);
          if (g > 40 && own > g * 0.5) budgetScale = Math.max(0.55, budgetScale * 0.93);
          else if (g < 36 || own < g * 0.35) budgetScale = Math.min(1, budgetScale * 1.04);
        }
      }
      prevFast = t0;
      cost.over.push(ms - (t1 - t0));
      frameMs.push(ms);
      if (frameMs.length > 6) frameMs.shift();
      sinceStill++;
      if (cost.over.length > 6) cost.over.shift();
      recent.push({ r: ms / (BUDGET * budgetScale), c: (t1 - t0) / (state.fast.w * state.fast.h), o: ms - (t1 - t0) });
      if (recent.length > 3) recent.shift();
      setText(perfOut, 'moving ' + state.fast.w + '×' + state.fast.h + ' · ' + ms.toFixed(1) + ' ms' + (path === 'fast' ? '' : ' · per-pixel'));
      syncHud();
      // If even the smallest frames are too slow, the scrolled tour would stutter: switch to Still.
      // Never during free roam: the player chose to walk, and a slow phone still walks at the
      // smallest frame, while Still mode ends roam and hides the Roam button.
      if (state.mode === 'world' && !state.roam && fastScale <= 0.181 && ms > 45) {
        if (++slowFrames >= 3) {
          setMode('still', false);
          notice('Walking was too slow on this device, so the site switched to Still mode. The Walk button switches back.');
        }
      } else slowFrames = 0;
    }

    function drawStill() {
      if (state.glCanvas && win.Level0GL.pending()) { scheduleStill(16); return; }
      if (!still && !resizeTarget()) return;
      const job = ++state.stillJob;
      computeCamera();
      if (state.inWorld2) {
        present(null);
        projectPanels();
        syncHud();
        root.classList.toggle('roam-idle', roamFx());
        root.classList.remove('moving');
        state.stale = false;
        drawn = state.stillJob;
        return;
      }
      if (!still.img && !resizeTarget()) return;
      // Build the 5 x 5 window for the still's camera *here*: a still is shown at the tour and
      // on idle, so the window is ready before free roam and the first entry focus is a shift
      // or a no-op instead of a 25-chunk build inside the walk-in frame.
      if (L.focus(cam.eye[0], cam.eye[2], cam.eye[1])) pumpBake();
      projectPanels();
      syncHud();
      const M = Float64Array.from(L.R);
      const eye = cam.eye.slice();
      const target = still, kf = state.view.kf, lens = shot.lens / state.view.h, css = shotCss();
      let y = 0, busy = 0, stillFast = true;
      const slice = () => {
        if (job !== state.stillJob || target !== still || !state.visible) return;
        const t0 = performance.now();
        do {
          const y1 = Math.min(target.h, y + 8);
          stillFast = L.render(target, eye, M, y, y1, kf, lens);
          y = y1;
        } while (y < target.h && performance.now() - t0 < 10);
        busy += performance.now() - t0;
        if (y < target.h) { setTimeout(slice, 0); return; }
        // A still in free roam is the tape still playing: the same signal, at rest.
        if (state.glCanvas && state.roam) present(target);
        else {
          if (state.roam && state.vhs && window.VHS) window.VHS.apply(target, vhsParams(target, true));
          ctx.putImageData(target.img, 0, 0);
          if (css !== stillCss) { canvas.style.transform = css; stillCss = css; }
        }
        root.classList.toggle('roam-idle', !!state.roam && roamFx());
        // The sharp frame replaces the stretched moving one in the same paint.
        root.classList.remove('moving');
        state.stale = false;
        drawn = job;
        // Seed the moving-frame estimate from the still if no moving frame has been timed yet.
        const sp = stillFast ? 'fast' : 'slow';
        stillRef[sp] = busy / (target.w * target.h);
        if (!cost[sp].length) noteCost(sp, stillRef[sp]);
        // A new walk starts fresh: its first frames are judged against this still.
        sinceStill = 0;
        recent.length = 0;
        frameMs.length = 0;
        root.classList.add('scene-drawn');
        if (status.dataset.kind === 'preparing') { status.hidden = true; status.dataset.kind = ''; }
        setText(perfOut, 'still ' + target.w + '×' + target.h + ' · ' + busy.toFixed(0) + ' ms CPU');
      };
      slice();
    }

    const canRun = () => state.baked && state.visible;

    // Light baking runs in 8 ms slices while chunks near the camera are unbaked, then stops.
    // The first still waits only for the camera's own chunk; later bakes refresh the view
    // once, debounced, so idle work drops back to zero when the queue is empty.
    let pumping = 0, lightChanged = false;
    function pumpBake() {
      if (pumping) return;
      pumping = setTimeout(function step() {
        pumping = 0;
        if (!state.visible) return;
        const r = L.bakeStep(8);
        if (r & 2) {
          if (!state.baked && L.baked(cam.eye[0], cam.eye[2], cam.eye[1])) {
            state.baked = true;
            drawStill();
            S.prepareResume();
          } else if (state.baked) lightChanged = true;
        }
        if (r & 1) pumping = setTimeout(step, 0);
        else if (lightChanged) {
          // On a slow device even one bake can outlast the debounce. Restarting
          // the still after each chunk then prevents any sharp frame finishing.
          lightChanged = false;
          if (!state.raf && !animating()) { state.stale = true; scheduleStill(300); }
        }
      }, 0);
    }

    function scheduleStill(delay) {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => { idleTimer = 0; if (canRun()) drawStill(); }, delay);
    }

    function requestFrame() {
      if (!canRun()) {
        // Before the light map is ready, panels still follow the scroll.
        if (state.mode === 'world') { computeCamera(); projectPanels(); syncHud(); }
        state.stale = true;
        return;
      }
      if (!state.raf) state.raf = requestAnimationFrame(loop);
    }

    // Continuous frames only while something is animating on purpose: a held movement key
    // (or easing to a stop), the blend back to the tour, or someone walking in view
    // (16-people.js). Capped at ~30 fps.
    const animating = () => !!state.blend || !!state.roam && state.wide < 1 || roamMoving() || peopleBusy();
    function loop(now) {
      // Let the browser commit the finished canvas before submitting more
      // work. Otherwise its readback waits for the next frame as well.
      if (state.glCanvas && win.Level0GL.presented(now)) {
        const id = state.raf;
        setTimeout(() => { if (state.raf === id) tick(now, true); }, 0);
      } else tick(now);
    }
    function tick(now, afterPaint = false) {
      state.raf = 0;
      if (!canRun()) return;
      // GL's adaptive sizer measures elapsed time between GPU checkpoints;
      // don't charge it the intentional 30 fps sleep of the CPU path.
      const interval = state.glCanvas && state.roam ? 0 : 32;
      if (now - lastDraw < interval || state.glCanvas && win.Level0GL.pending()) {
        state.raf = requestAnimationFrame(loop); return;
      }
      lastDraw = now;
      const start = state.glCanvas && win.Level0GL.software ? performance.now() : undefined;
      if (animating()) {
        if (lastTick && now - lastTick < interval) { state.raf = requestAnimationFrame(loop); return; }
        const dt = lastTick ? Math.min(now - lastTick, 100) : 33;
        lastTick = now;
        if (state.roam) stepRoam(dt / 1000);
      }
      if (state.roam) stepPeople(now);
      drawFast(start);
      if (!animating()) { lastTick = 0; scheduleStill(80); if (state.roam) roamStopped(); }
      else if (afterPaint && !win.Level0GL.pending()) {
        // The first immediate blit after a fence ran in a timer, not an
        // animation callback. Let it reach the compositor before another
        // draw, or its readback can block on two frames at once.
        state.raf = requestAnimationFrame(() => { state.raf = requestAnimationFrame(loop); });
      } else state.raf = requestAnimationFrame(loop);
    }

    function dismissNotice() {
      if (status.dataset.kind === 'notice') status.hidden = true;
    }
    document.addEventListener('pointerdown', dismissNotice, { capture: true, passive: true });

    function notice(text) {
      status.textContent = text;
      status.dataset.kind = 'notice';
      status.hidden = false;
      clearTimeout(notice.t);
      notice.t = setTimeout(() => { if (status.dataset.kind === 'notice') status.hidden = true; }, 9000);
    }


    function resetShotCss() {
      canvas.style.transform = '';
      if (state.fastCanvas) state.fastCanvas.style.transform = '';
      fastCss = stillCss = '';
    }

    function framesSettled() {
      return state.baked && state.visible && !pumping && !state.raf && !idleTimer && !state.stillScan && !state.resizing &&
        !state.stale && drawn === state.stillJob && !(state.glCanvas && win.Level0GL.pending());
    }

    Object.assign(S, {
      resizeTarget, drawFast, drawStill, canRun, pumpBake, scheduleStill, requestFrame, dismissNotice, notice,
      resetShotCss, framesSettled, setRenderQuality,
    });
    return function link() {
      ({ projectPanels, setMode, walkClock, vhsParams, tapeFrame, roamStopped, roamMoving, stepRoam, stepPeople, peopleBusy } = S);
    };
  }
  (win.WorldParts || (win.WorldParts = {}))['07-frames'] = install;
})(window);
