/* Optional bench instrumentation and the window.__l0 test hook. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const {
      L, wireQuantum, prewarmStats, panels, bench, clamp, wrap, SLOTS, stopScroll, OFF, shown,
      pumpBake, requestFrame, syncSeed, roamTo, framesSettled,
    } = S;

    /* ---------- Bench hook (?bench only) ---------- */
    // Test tools reach the walk through window.__l0, which exists only with ?bench in the
    // URL. It only observes, except roamTo. Units are this file's: x and z in world metres
    // (the core is 0–48 × 0–32, a chunk is L.CS = 16 m), yaw and pitch in degrees, yaw the
    // heading (0 looks along +z, 90 along +x), pitch positive looking up.
    //   poses()          the tour stops in walk order, the closing loop entry included.
    //   stopScroll(i)    the scrollY that stands the camera at stop i.
    //   settled()        bake queue empty, the sharp still of the current pose drawn, and no
    //                    frame, still slice, still timer or relayout pending.
    //   roamTo(...)      enters free roam and puts the body there (pick an open cell), with
    //                    the same refocus and redraw as walking; returns the pose.
    //   timings          ms of focus (window moves), projectPanels and bake (slices that
    //                    baked): { last, total, n }, bake also chunks.
    //   shownCore()      { key, shown, transform } for every core panel and drawing; transform
    //                    is the exact string written to style.transform (which reads back
    //                    rounded to 6 significant digits), null while hidden.
    // The timers wrap L.focus, L.bakeStep and projectPanels here. Without ?bench
    // all the page gains is the bookkeeping of drawn, idleTimer and resizing.
    if (bench) {
      const timer = () => ({ last: 0, total: 0, n: 0 });
      const timings = { observe: Object.assign(timer(), { plans: 0 }), focus: Object.assign(timer(), { plans: 0 }), refresh: Object.assign(timer(), { plans: 0 }), projectPanels: timer(), draw: Object.assign(timer(), { render: 0 }), bake: Object.assign(timer(), { chunks: 0 }) };
      state.noteDraw = (ms, render) => { timings.draw.last = ms; timings.draw.total += ms; timings.draw.n++; timings.draw.render = render; };
      const observe0 = S.observe;
      S.observe = function () {
        const p0 = state.Q ? state.Q.planBuilds() : 0, t0 = performance.now();
        observe0();
        note(timings.observe, t0);
        if (state.Q) timings.observe.plans += state.Q.planBuilds() - p0;
      };
      const note = (t, t0) => { const ms = performance.now() - t0; t.last = ms; t.total += ms; t.n++; };
      const focus0 = L.focus, refresh0 = L.refresh, bake0 = L.bakeStep, project0 = S.projectPanels;
      L.focus = (x, z, ey) => { const p0 = state.Q ? state.Q.planBuilds() : 0, t0 = performance.now(), moved = focus0(x, z, ey); if (moved) { note(timings.focus, t0); if (state.Q) timings.focus.plans += state.Q.planBuilds() - p0; } return moved; };
      L.refresh = () => { const p0 = state.Q ? state.Q.planBuilds() : 0, t0 = performance.now(), r = refresh0(); note(timings.refresh, t0); if (state.Q) timings.refresh.plans += state.Q.planBuilds() - p0; return r; };
      L.bakeStep = (ms) => {
        const t0 = performance.now(), r = bake0(ms);
        if (r) { note(timings.bake, t0); if (r & 2) timings.bake.chunks++; }
        return r;
      };
      S.projectPanels = function () { const t0 = performance.now(); project0(); if (state.mode === 'world') note(timings.projectPanels, t0); };

      const stopPose = (st, i) => ({
        i, kind: st.panel.dataset.panel, slot: SLOTS[st.panel.dataset.panel].indexOf(st.slot), room: st.room, loop: !!st.loop,
        x: st.x, z: st.z, yaw: st.yaw, pitch: 0, eyArrive: st.eyArrive, eyLeave: st.eyLeave, scroll: stopScroll(st),
      });
      // A 0 ms bake slice does no work; it only reports whether bake work is left.
      const settled = () => framesSettled() && !(bake0(0) & 1);
      // Panels keyed by kind and DOM order among their kind, drawings by index and file.
      function shownCore() {
        const seen = {}, els = [];
        for (const p of panels) { const k = p.dataset.panel, n = seen[k] || 0; seen[k] = n + 1; els.push([k + ' ' + n, p]); }
        state.decals.forEach((q, i) => els.push(['decal ' + i + ' ' + q.dc.file, q.el]));
        return els.map(([key, el]) => { const m = shown.get(el), on = !!m && m !== OFF; return { key, shown: on, transform: on ? m : null }; });
      }
      let walker = null;
      // Instrument startup, but don't permit a walk while storage is restoring
      // and the scene controls and layout are still uninitialized.
      S.benchAPI = {
        poses: () => state.stops.map(stopPose),
        // The live body, for the movement tests: position, eye, floor plane under it,
        // headroom over it, whether it is in the air and how far it is crouched.
        roam: () => {
          if (!state.roam) return null;
          const feet = state.roam.ey - state.roam.eyeH;
          const sup = L.supportAt(state.roam.x, state.roam.z, feet);
          return {
            x: state.roam.x, z: state.roam.z, ey: state.roam.ey, yaw: state.roam.yaw, pitch: state.roam.pitch, vy: state.roam.vy,
            feet, eyeH: state.roam.eyeH, crouch: state.roam.crouch, air: state.roam.air,
            storey: sup.storey, floor: sup.floorY, ceil: sup.ceilY,
            headroom: sup.ceilY - sup.floorY, grade: sup.slope,
          };
        },
        stopScroll: (i, within) => (state.stops[i] ? stopScroll(state.stops[i], within) : null),
        prewarm: () => ({ built: L.prewarmStats(), lights: L.lightStats ? L.lightStats() : null, windows: L.windowStats ? L.windowStats() : null, planMisses: prewarmStats.misses, queued: state.prewarmQ.length, toBake: state.prebakeQ.length }),
        settled, roamTo, timings, shownCore,
        checkpoint: () => state.checkpoint,
        encounters: () => S.encounterStats?.(),
        // The plan actually displayed around (x,z), for the visual-proof tool. Test-only.
        quantum: (x, z) => {
          if (!state.Q) return null;
          const S = L.CS, cx = Math.floor(x / S), cz = Math.floor(z / S), id = cx + ',' + cz;
          const st = state.Q.stats(id), plan = state.Q.layout(id);
          return {
            id, depth: L.depthOf(cx, cz),
            stats: st ? { k: st.lastK, mode: st.mode, p: st.lastP, frozen: st.frozen, measured: st.measured, partner: st.partner, temperature: st.temperature } : null,
            solid: plan ? Array.from(plan.solid) : null, amp: plan ? Array.from(plan.amp) : null,
            segs: plan ? plan.segs : null, ceil: plan ? Array.from(plan.ceil) : null,
            fl: plan ? Array.from(plan.fl) : null, wallT: plan ? plan.wallT : 0,
            rooms: plan ? plan.rooms : null,
            wallLen: plan ? plan.wallLen : 0, repairs: plan ? plan.wallRepairs : 0,
            pockets: plan ? plan.pockets : 0,
          };
        },
        // Look without moving (scripted walks), and the collision view, for the bench tools.
        look: (yaw, pitch) => {
          if (!state.roam) return null;
          state.roam.yaw = wrap(+yaw || 0);
          state.roam.pitch = clamp(+pitch || 0, -55, 55);
          requestFrame();
          return { yaw: state.roam.yaw, pitch: state.roam.pitch };
        },
        // Stand Şeref or the Sleeper d metres ahead of the roam body, turned by `turn` degrees from
        // facing it (0 faces the camera, 180 shows his back), for the people tools. meet(null) clears.
        meet: (d = 2.5, turn = 0, side = 0, who = 'seref') => {
          walker = null;
          if (d === null) { L.figureClear(0); state.stale = true; requestFrame(); return null; }
          if (!state.roam || !window.Figure) return null;
          const r = state.roam, a = r.yaw * Math.PI / 180;
          const x = r.x + Math.sin(a) * d + Math.cos(a) * side, z = r.z + Math.cos(a) * d - Math.sin(a) * side;
          const feet = L.supportAt(x, z, r.ey - r.eyeH).floorY;
          const recipe = who === 'sleeper' ? window.Figure.SLEEPER : window.Figure.SEREF;
          L.figureSet(0, window.Figure.place(recipe, x, feet, z, wrap(r.yaw + 180 + turn), {}));
          state.stale = true;
          requestFrame();
          return { x, z, feet };
        },
        // A walking person d metres ahead, heading `turn` degrees off facing
        // the camera; walkTick(n, dt) advances him n fixed frames, so the people tools film
        // the same walk every time. T is his temperature (0.15 sober, 0.85 drunk).
        // For the Sleeper, walkTick's optional third argument is a new world heading in degrees.
        walk: (who = 'sleeper', o = {}) => {
          if (!state.roam || !window.Figure || !(who === 'sleeper' ? window.Ragdoll : window.Stride)) return null;
          const { d = 4, side = 0, turn = 0, T = who === 'sleeper' ? 0.85 : 0.15, speed = 1.1, run = 0, seed = 1 } = o;
          const r = state.roam, a = r.yaw * Math.PI / 180;
          const x = r.x + Math.sin(a) * d + Math.cos(a) * side, z = r.z + Math.cos(a) * d - Math.sin(a) * side;
          const recipe = who === 'sleeper' ? window.Figure.SLEEPER : window.Figure.SEREF;
          const heading = wrap(r.yaw + 180 + turn) * Math.PI / 180;
          const sleeper = who === 'sleeper';
          const w = sleeper ? window.Ragdoll.create(recipe, seed) : window.Stride.create(recipe, seed, T);
          const next = { w, recipe, feet: r.ey - r.eyeH, body: {}, inp: { speed, run, goal: heading, solid: (sx, sz) => L.isSolid(sx, sz) } };
          if (sleeper) {
            next.world = S.sleeperTerrain(() => next.feet, false);
            window.Ragdoll.walk(w, x, z, next.feet, heading, T);
          } else window.Stride.reset(w, x, z, heading);
          walker = next;
          return window.__l0.walkTick(0);
        },
        walkTick: (n = 1, dt = 1 / 30, goalDeg) => {
          if (!walker) return null;
          const { w } = walker;
          if (w.wk) {
            if (Number.isFinite(goalDeg)) walker.inp.goal = goalDeg * Math.PI / 180;
            for (let i = 0; i < n && Number.isFinite(walker.feet); i++) {
              window.Ragdoll.step(w, dt, walker.world, walker.inp);
              walker.feet = w.y;
            }
            if (!Number.isFinite(walker.feet)) {
              walker = null;
              L.figureClear(0);
              state.stale = true;
              requestFrame();
              return null;
            }
          } else {
            for (let i = 0; i < n; i++) window.Stride.step(w, dt, walker.inp);
            walker.feet = L.supportAt(w.x, w.z, walker.feet).floorY;
          }
          L.figureSet(0, window.Figure.place(walker.recipe, w.x, walker.feet, w.z, w.wk ? 0 : w.yawDeg, walker.body, w.pose));
          state.stale = true;
          requestFrame();
          if (!w.wk) return { x: w.x, z: w.z, yaw: w.yawDeg, steps: w.steps, stumbles: w.stumbles };
          const k = w.wk;
          return { x: w.x, z: w.z, yaw: k.yaw * 180 / Math.PI, steps: k.steps, stumbles: k.catches,
            stance: k.st, weight: k.weight, vx: w.vx, vz: w.vz, catch: k.catchNow };
        },
        solid: (x, z) => L.isSolid(x, z),
        // The Sleeper in the halls (16-people.js), off under ?bench until a tool asks; see peopleTool.
        people: (o) => S.peopleTool(o),
        // Deterministic seed change for the visual-proof tool (the button uses Math.random).
        setSeed: (n) => {
          L.setSeed(n >>> 0, true);
          wireQuantum();
          S.observe();
          syncSeed();
          state.stale = true;
          pumpBake();
          requestFrame();
          return L.seed();
        },
        // Force one off-frustum collapse and redraw, for a before/after pixel comparison.
        collapse: (id) => {
          if (!state.Q) return false;
          const [cx, cz] = id.split(',').map(Number);
          state.Q.prepare(cx, cz, performance.now());
          const k = state.Q.measure(id, performance.now(), null);
          if (k === null) return false;
          L.invalidate(cx, cz);
          // Same discipline as observe(): never re-bake a chunk that is visible now.
          for (let dz = -1; dz <= 1; dz++) {
            for (let dx = -1; dx <= 1; dx++) {
              const nid = (cx + dx) + ',' + (cz + dz);
              if (!state.observedNow.has(nid)) L.invalidateBake(cx + dx, cz + dz);
            }
          }
          L.refresh();
          state.stale = true;
          pumpBake();
          requestFrame();
          return true;
        },
      };
    }


  }
  (win.WorldParts || (win.WorldParts = {}))['11-bench'] = install;
})(window);
