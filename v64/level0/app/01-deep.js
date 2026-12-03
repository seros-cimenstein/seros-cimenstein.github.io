/* Quantum observations, prewarming and return visits. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const { L } = S;
    let cam, shot, pumpBake;

    /* ---------- The quantum deep level ---------- */
    // Depth >= 3 is one quantum system: render.js keeps cells, lamps and light, quantum.js owns
    // the plan. Observation runs immediately before every rendered frame, and a collapse can
    // only touch a region that was outside the frustum, so no visible pixel changes. With
    // quantum.js missing, render.js falls back to a flat diagnostic shell (a loud failure).
    state.Q = null;
    state.observedNow = new Set();
    const deferredBakes = new Set();
    const pendingPlanChunks = new Set();   // plans that changed but are not yet copied into the window
    // Heat dial: ?temp= overrides the model default for bench runs and tests (read-only in the
    // survey). Clamped to [0.5, 8]; an absent or bad value keeps the default.
    function temperatureOpt() {
      try {
        const raw = new URLSearchParams(window.location.search).get('temp');
        if (raw === null || raw === '') return undefined;
        const t = Number(raw);
        return Number.isFinite(t) && t >= 0.5 ? Math.min(8, t) : undefined;
      } catch (e) { return undefined; }
    }
    const TEMPERATURE = temperatureOpt();
    function wireQuantum() {
      const opts = {
        seed: L.seed(),
        edgeOf: (cx, cz, side) => L.edgeFor(cx, cz, side),
        far: 52,               // >= the 36 m render distance plus a chunk diagonal
      };
      if (TEMPERATURE !== undefined) opts.temperature = TEMPERATURE;
      state.Q = window.Quantum ? window.Quantum.create(opts) : null;
      // Plain rooms (12-settings.js) carry over to a new seed's system.
      if (state.Q) state.Q.keep = !!state.plain;
      L.setPlanSource(state.Q ? (cx, cz) => state.Q.layout(cx + ',' + cz) : null);
      state.observedNow = new Set();
      deferredBakes.clear();
      pendingPlanChunks.clear();
    }
    wireQuantum();

    const prewarmStats = { misses: 0 };
    function observe() {
      if (!state.Q) return;
      const builds0 = state.Q.planBuilds();
      const res = state.Q.view({
        x: cam.eye[0], z: cam.eye[2], ey: cam.eye[1], yaw: cam.yaw, pitch: cam.pitch,
        // The frustum grows by the lens shift both ways, so it contains the off-centre lens.
        roll: cam.roll, w: state.view.w, h: state.view.h + 2 * Math.abs(shot.lens), f: state.view.f,
      }, performance.now());
      prewarmStats.misses += state.Q.planBuilds() - builds0;
      state.observedNow = new Set(res.observed);
      // Bakes deferred while a chunk was visible: safe to refresh once it leaves the frustum.
      for (const id of Array.from(deferredBakes)) {
        if (state.observedNow.has(id)) continue;
        deferredBakes.delete(id);
        const [cx, cz] = id.split(',').map(Number);
        L.invalidateBake(cx, cz);
      }
      if (!res.changed.length) return;
      for (const c of res.changed) {
        const [cx, cz] = c.id.split(',').map(Number);
        pendingPlanChunks.add(c.id);
        L.invalidate(cx, cz);
        // A collapse changes the light of its chunk and its immediate neighbours. Never
        // re-bake a chunk that is visible in this frame: that would shift a visible surface.
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nid = (cx + dx) + ',' + (cz + dz);
            if (state.observedNow.has(nid)) deferredBakes.add(nid);
            else L.invalidateBake(cx + dx, cz + dz);
          }
        }
      }
      // Copy only the chunks whose plans changed, and only while they are in the window; a
      // chunk outside is picked up by the next focus. If the camera is about to enter a new
      // chunk the frame calls syncPending() after focus(), so nothing is copied twice.
      const wc = L.windowChunk();
      const ccx0 = Math.floor(cam.eye[0] / L.CS), ccz0 = Math.floor(cam.eye[2] / L.CS);
      const ws0 = window.Arch && window.Arch.level0 ? window.Arch.level0.storeyFromY(cam.eye[1]) : 0;
      if (ccx0 === wc[0] && ccz0 === wc[1] && ws0 === L.windowStorey()) syncPending();
    }

    // Copy changed plans into the current window one chunk at a time (1-4 per frame) instead
    // of rebuilding all 25. Returns nothing; chunks outside the window stay queued.
    function syncPending() {
      let copied = false;
      for (const id of Array.from(pendingPlanChunks)) {
        const [cx, cz] = id.split(',').map(Number);
        if (L.refreshChunk(cx, cz)) { pendingPlanChunks.delete(id); copied = true; }
      }
      if (copied) pumpBake();
    }

    /* ---------- Prewarm the next quantum window ---------- */
    // Walking into depth >= 3 should not build 25 chunks in one frame. While the player is
    // still in the guard band, build the quantum chunks within reach one per 16 ms slice. The
    // chunks are generated from already-collapsed plans, so arrival only copies the window.
    // The queue stops when it is empty, when the player goes deep, or when free roam ends.
    state.prewarmQ = [];
    state.prebakeQ = [];
    let prewarmTimer = 0;
    state.prewarmKey = '';
    function stopPrewarm() {
      if (prewarmTimer) clearTimeout(prewarmTimer);
      prewarmTimer = 0;
      state.prewarmQ.length = 0;
      state.prebakeQ.length = 0;
      state.prewarmKey = '';
    }
    function prewarmStep() {
      prewarmTimer = 0;
      if (!state.Q || state.mode !== 'world' || !state.roam) { state.prewarmQ.length = 0; state.prebakeQ.length = 0; return; }
      // Keep warming while deep too: the next crossing (and the camera window) always needs a
      // ring of ready plans. The queue is capped below, so this cannot run without bound.
      // Build one chunk per tick, and bake one in short slices alongside it.
      if (state.prewarmQ.length) {
        const [cx, cz] = state.prewarmQ.shift();
        const id = cx + ',' + cz;
        if (state.observedNow.has(id) || state.Q.prearm(cx, cz, performance.now())) {
          // A cached diagnostic shell may already be in the window. The first observation
          // adopts the prearmed plan without a changed event; queue its publication now.
          if (L.prefetch(cx, cz)) pendingPlanChunks.add(id);
          L.previewChunk(cx, cz);
          state.prebakeQ.push([cx, cz]);
        }
      }
      if (state.prebakeQ.length) {
        const [bx, bz] = state.prebakeQ[0];
        if (L.prebakeStep(bx, bz, 14)) state.prebakeQ.shift();
      }
      if (state.prewarmQ.length || state.prebakeQ.length) prewarmTimer = setTimeout(prewarmStep, 16);
    }
    function prewarmNear() {
      if (!state.Q || state.mode !== 'world' || !state.roam || prewarmTimer || state.prewarmQ.length) return;
      const S = L.CS, Storeys = window.Arch && window.Arch.level0;
      const pcx = Math.floor(cam.eye[0] / S), cz = Math.floor(cam.eye[2] / S);
      const st = Storeys ? Storeys.storeyFromY(cam.eye[1]) : 0;
      const span = Storeys ? Storeys.STOREY_SPAN : 4096;
      const cx = pcx + st * span;
      const key = cx + ',' + cz;
      if (key === state.prewarmKey) return;
      state.prewarmKey = key;
      const yaw = (cam.yaw || 0) * Math.PI / 180, fx = Math.sin(yaw), fz = Math.cos(yaw);
      const list = [];
      for (let dz = -3; dz <= 3; dz++) {
        for (let dx = -3; dx <= 3; dx++) {
          const nx = cx + dx, nz = cz + dz;
          if (L.depthOf(nx, nz) < 3) continue;
          if (L.isBaked(nx, nz)) continue;
          const ax = (pcx + dx + 0.5) * S - cam.eye[0], az = (nz + 0.5) * S - cam.eye[2];
          const ahead = Math.max(0, ax * fx + az * fz);
          list.push([dx * dx + dz * dz - 1.5 * ahead, nx, nz]);
        }
      }
      // Prewarm stacked storeys for any multi-storey opening within 2 chunks of the camera.
      if (Storeys && Storeys.connectorAt) {
        const adjStoreys = new Set();
        for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
          const con = Storeys.connectorAt(cx + dx, cz + dz, L.seed());
          if (!con) continue;
          if (con.endless) {
            for (const ds of [-2, -1, 1, 2]) adjStoreys.add(st + ds);
          } else {
            for (let lv = 0; lv < con.stories; lv++) {
              const sOther = con.lower + lv;
              if (sOther !== st && Math.abs(sOther - st) <= 2) adjStoreys.add(sOther);
            }
          }
        }
        for (const sOther of adjStoreys) {
          const baseX = pcx + sOther * span;
          for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
            const nx = baseX + dx, nz = cz + dz;
            if (L.depthOf(nx, nz) >= 3 && !L.isBaked(nx, nz)) list.push([1.5 + dx * dx + dz * dz, nx, nz]);
          }
        }
      }
      list.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
      state.prewarmQ = list.map(([, x, z]) => [x, z]);
      state.prebakeQ = [];
      if (state.prewarmQ.length) prewarmTimer = setTimeout(prewarmStep, 0);
    }

    /* ---------- Coming back ---------- */
    // After the walk has come round to Room 0 once this session, or on any later visit, the
    // building is quietly different: two of Room 0's drawings are replaced by after-the-loop
    // versions (only while out of view), the header reads "Level 0?", and on a later visit or
    // reload one of Room 0's lamps is out. Nothing animates and nothing near the CV or links changes.
    const kv = (s, k, v) => { try { if (v === undefined) return s.getItem(k); s.setItem(k, v); } catch (e) { /* storage off */ } return null; };
    let visits = +kv(localStorage, 'level0-visits') || 0;
    if (!kv(sessionStorage, 'level0-counted')) { visits++; kv(localStorage, 'level0-visits', String(visits)); kv(sessionStorage, 'level0-counted', '1'); }
    state.looped = visits > 1 || kv(sessionStorage, 'level0-looped') === '1';
    if (state.looped) L.killLamp(7, 7);            // Room 0's back corner, set before any chunk is built
    const levelQ = document.querySelector('.level-q');
    if (state.looped && levelQ) levelQ.hidden = false;
    function markLooped() {
      if (state.looped) return;
      state.looped = true;
      kv(sessionStorage, 'level0-looped', '1');
      if (levelQ) levelQ.hidden = false;
    }

    Object.assign(S, { wireQuantum, prewarmStats, observe, syncPending, stopPrewarm, prewarmNear, markLooped });
    return function link() {
      ({ cam, shot, pumpBake } = S);
    };
  }
  (win.WorldParts || (win.WorldParts = {}))['01-deep'] = install;
})(window);
