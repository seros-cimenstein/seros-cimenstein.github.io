/* Optional bench instrumentation and the window.__l0 test hook. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const {
      L, Gait, wireQuantum, prewarmStats, panels, bench, clamp, wrap, SLOTS, stopScroll, gait, OFF, shown,
      pumpBake, requestFrame, syncSeed, held, resolveCircle, startRoam, framesSettled,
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
    //                    the same refocus, drawings and redraw as walking; returns the pose.
    //   timings          ms of focus (window moves), placeDeep (re-placements), projectPanels
    //                    and bake (slices that baked): { last, total, n }, bake also chunks.
    //   shownCore()      { key, shown, transform } for every core panel and drawing; transform
    //                    is the exact string written to style.transform (which reads back
    //                    rounded to 6 significant digits), null while hidden.
    // The timers wrap L.focus, L.bakeStep, placeDeep and projectPanels here. Without ?bench
    // all the page gains is the bookkeeping of drawn, idleTimer and resizing.
    if (bench) {
      const timer = () => ({ last: 0, total: 0, n: 0 });
      const timings = { observe: Object.assign(timer(), { plans: 0 }), focus: Object.assign(timer(), { plans: 0 }), refresh: Object.assign(timer(), { plans: 0 }), placeDeep: timer(), projectPanels: timer(), draw: Object.assign(timer(), { render: 0 }), bake: Object.assign(timer(), { chunks: 0 }) };
      state.noteDraw = (ms, render) => { timings.draw.last = ms; timings.draw.total += ms; timings.draw.n++; timings.draw.render = render; };
      const observe0 = S.observe;
      S.observe = function () {
        const p0 = state.Q ? state.Q.planBuilds() : 0, t0 = performance.now();
        observe0();
        note(timings.observe, t0);
        if (state.Q) timings.observe.plans += state.Q.planBuilds() - p0;
      };
      const note = (t, t0) => { const ms = performance.now() - t0; t.last = ms; t.total += ms; t.n++; };
      const focus0 = L.focus, refresh0 = L.refresh, bake0 = L.bakeStep, placeDeep0 = S.placeDeep, project0 = S.projectPanels;
      L.focus = (x, z) => { const p0 = state.Q ? state.Q.planBuilds() : 0, t0 = performance.now(), moved = focus0(x, z); if (moved) { note(timings.focus, t0); if (state.Q) timings.focus.plans += state.Q.planBuilds() - p0; } return moved; };
      L.refresh = () => { const p0 = state.Q ? state.Q.planBuilds() : 0, t0 = performance.now(), r = refresh0(); note(timings.refresh, t0); if (state.Q) timings.refresh.plans += state.Q.planBuilds() - p0; return r; };
      L.bakeStep = (ms) => {
        const t0 = performance.now(), r = bake0(ms);
        if (r) { note(timings.bake, t0); if (r & 2) timings.bake.chunks++; }
        return r;
      };
      S.placeDeep = function () { const k = state.deepKey, t0 = performance.now(); placeDeep0(); if (state.deepKey !== k) note(timings.placeDeep, t0); };
      S.projectPanels = function () { const t0 = performance.now(); project0(); if (state.mode === 'world') note(timings.projectPanels, t0); };

      const stopPose = (st, i) => ({
        i, kind: st.panel.dataset.panel, slot: SLOTS[st.panel.dataset.panel].indexOf(st.slot), room: st.room, loop: !!st.loop,
        x: st.x, z: st.z, yaw: st.yaw, pitch: 0, eyArrive: st.eyArrive, eyLeave: st.eyLeave, scroll: stopScroll(st),
      });
      // A 0 ms bake slice does no work; it only reports whether bake work is left.
      const settled = () => framesSettled() && !(bake0(0) & 1);
      function roamTo(x, z, yaw, pitch) {
        if (!state.roam) startRoam(false);
        if (!state.roam) return null;      // Still mode, or before the first still
        held.clear();
        Gait.reset(gait);
        state.stepsAtStop = 0;
        const p = resolveCircle(+x, +z);
        Object.assign(state.roam, { x: p[0], z: p[1], ey: L.floorAt(p[0], p[1]) + L.EYE, segOverlap: 0,
          yaw: wrap(+yaw || 0), pitch: clamp(+pitch || 0, -55, 55), vx: 0, vz: 0, vy: 0, intro: null });
        requestFrame();
        return { x: state.roam.x, z: state.roam.z, ey: state.roam.ey, yaw: state.roam.yaw, pitch: state.roam.pitch };
      }
      // Panels keyed by kind and DOM order among their kind, drawings by index and file.
      function shownCore() {
        const seen = {}, els = [];
        for (const p of panels) { const k = p.dataset.panel, n = seen[k] || 0; seen[k] = n + 1; els.push([k + ' ' + n, p]); }
        state.decals.forEach((q, i) => els.push(['decal ' + i + ' ' + q.dc.file, q.el]));
        return els.map(([key, el]) => { const m = shown.get(el), on = !!m && m !== OFF; return { key, shown: on, transform: on ? m : null }; });
      }
      window.__l0 = {
        poses: () => state.stops.map(stopPose),
        // The live body, for the movement tests: position, eye, floor plane under it,
        // headroom over it and whether it is falling.
        roam: () => state.roam && {
          x: state.roam.x, z: state.roam.z, ey: state.roam.ey, yaw: state.roam.yaw, pitch: state.roam.pitch, vy: state.roam.vy,
          floor: L.floorAt(state.roam.x, state.roam.z), ceil: L.ceilAt(state.roam.x, state.roam.z),
          headroom: L.heightAt(state.roam.x, state.roam.z), grade: L.floorSlope(state.roam.x, state.roam.z),
        },
        stopScroll: (i, within) => (state.stops[i] ? stopScroll(state.stops[i], within) : null),
        prewarm: () => ({ built: L.prewarmStats(), lights: L.lightStats ? L.lightStats() : null, windows: L.windowStats ? L.windowStats() : null, planMisses: prewarmStats.misses, queued: state.prewarmQ.length, toBake: state.prebakeQ.length }),
        settled, roamTo, timings, shownCore,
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
            doors: plan ? plan.doors : null, rooms: plan ? plan.rooms : null,
            wallLen: plan ? plan.wallLen : 0, repairs: plan ? plan.wallRepairs : 0,
            pockets: plan ? plan.pockets : 0, cuts: plan ? plan.wallCuts : 0,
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
        solid: (x, z) => L.isSolid(x, z),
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
