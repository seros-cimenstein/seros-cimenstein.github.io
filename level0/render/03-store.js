'use strict';

// Owns the chunk cache and LRU, using chunk generation, window residency and bake previews.
(function (root) {
  function install(S) {
    const { makeChunk, depthOf, getPlanSource } = S;
    let windowState, inWindow, bumpPlanVersion, provisional, getPreChunk;

    /* ---------- Chunk store (LRU) ---------- */
    const store = new Map();
    const STORE_CAP = 96;   // 49 prewarmed + a 25-chunk window + the core; eviction keeps the live pre ring
    let useClock = 0;
    const key = (cx, cz) => cx + ',' + cz;
    /* ---------- Walkability over a height field ---------- */
    // A cell is walkable when its non-solid, non-segment floor has 1.7 m of headroom at its
    // LOWEST corner (a sloped ceiling may pinch a doorway even when its centre is high), and
    // two neighbouring cells are connected when the floor height at their shared edge differs
    // by at most 0.35 m (a step) or 0.6 m/m (a ramp, 31 degrees). Continuous planes are
    // evaluated at the edge midpoint, so a ramp reads as a ramp, not as a chain of steps.
    const BODY_H = 1.7, WALK_RISE = 0.35, WALK_GRADE = 0.6;
    function chunk(cx, cz) {
      const k = key(cx, cz);
      let ch = store.get(k);
      if (!ch) {
        ch = makeChunk(cx, cz);
        store.set(k, ch);
        if (store.size > STORE_CAP) evict(ch);
      }
      ch.use = ++useClock;
      return ch;
    }
    // Prewarm hook: build a chunk (and therefore its plan) without drawing it. The record is
    // marked so the LRU prefers evicting other non-window chunks while it is still within the
    // prewarm ring, not the window about to be entered; copyChunk clears the mark when the
    // chunk joins the render window.
    const preStats = { hit: 0, miss: 0 };
    const lightStats = [0, 0, 0];   // previews made: camera, 3 x 3, outer ring
    function prefetch(cx, cz) {
      const id = key(cx, cz), cached = store.get(id);
      // A window or a neighbour bake can cache and even bake the diagnostic shell before
      // Q prearms its real plan. Never retain that shell as a successful prewarm.
      const planSource = getPlanSource();
      if (planSource && cached && cached.kind === 'quantum' && !cached.quantum) {
        const plan = planSource(cx, cz);
        if (plan) {
          const ch = makeChunk(cx, cz, plan);
          ch.use = ++useClock; ch.pre = 1;
          store.set(id, ch);
          bumpPlanVersion();
          return inWindow(cx, cz); // caller recopies only a shell already in the active window
        }
      }
      chunk(cx, cz).pre = 1;
      return false;
    }
    // Prewarm hook: make sure a future-window chunk has a preview light map, so the frame that
    // first copies it never computes one. A prewarmed chunk is always meant to be baked later,
    // so it takes the cheap 1 m-block preview; the camera chunk still gets 0.5 m blocks if it is
    // ever missing at focus.
    function previewChunk(cx, cz) {
      if (depthOf(cx, cz) < 3) return false;            // depthOf is defined below; hoisted use is fine
      const ch = chunk(cx, cz);
      if (!ch.light) provisional(ch, 4);
      return true;
    }
    // Non-generating cache probes for the prewarm scheduler.
    const isCached = (cx, cz) => store.has(key(cx, cz));
    const isBaked = (cx, cz) => {
      const ch = store.get(key(cx, cz));
      return !!(ch && ch.baked && (!getPlanSource() || ch.kind !== 'quantum' || ch.quantum));
    };
    function evict(keep) {
      const preChunk = getPreChunk();
      const { wcx, wcz } = windowState;
      let old = null, oldPre = null;
      for (const ch of store.values()) {
        // Never the chunk just built (its caller holds it), nor the one a prewarm bake runs on:
        // the next slice would rebuild it and restart its bake, and the prewarm would spin.
        if (ch === keep || ch === preChunk || inWindow(ch.cx, ch.cz)) continue;
        // A prewarmed chunk is kept only while it is still in the prewarm ring (3 chunks): a
        // stale mark behind the camera must not push out the neighbours the ring's bakes need.
        if (ch.pre && Math.max(Math.abs(ch.cx - wcx), Math.abs(ch.cz - wcz)) <= 3) {
          if (!oldPre || ch.use < oldPre.use) oldPre = ch;
          continue;
        }
        if (!old || ch.use < old.use) old = ch;
      }
      if (!old) old = oldPre;
      if (old) store.delete(key(old.cx, old.cz));
    }

    Object.assign(S, { store, key, chunk, preStats, lightStats, prefetch, previewChunk, isCached, isBaked });
    return function link() { ({ windowState, inWindow, bumpPlanVersion, provisional, getPreChunk } = S); };
  }
  (root.Level0Parts || (root.Level0Parts = {}))['03-store'] = install;
})(window);
