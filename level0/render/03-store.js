'use strict';

// Owns the chunk cache and LRU, using chunk generation, window residency and bake previews.
(function (root) {
  function install(S) {
    const { makeChunk, depthOf } = S;
    let windowState, inWindow, provisional, getPreChunk;

    /* ---------- Chunk store (LRU) ---------- */
    const store = new Map();
    const STORE_CAP = 256;  // multi-storey 5x5 stack (up to 5 storeys = 125) + prewarm ring + core
    let useClock = 0;
    const key = (cx, cz) => cx + ',' + cz;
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
      const ch = chunk(cx, cz);
      ch.pre = 1;
      if (!ch.light && depthOf(cx, cz) >= 3) provisional(ch, 4);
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
      return !!(ch && ch.baked);
    };
    function evict(keep) {
      const preChunk = getPreChunk();
      const { wcx, wcz } = windowState;
      const { physCx } = S.Arch.level0;
      let old = null, oldPre = null;
      for (const ch of store.values()) {
        // Never the chunk just built (its caller holds it), nor the one a prewarm bake runs on:
        // the next slice would rebuild it and restart its bake, and the prewarm would spin.
        if (ch === keep || ch === preChunk || inWindow(ch.cx, ch.cz)) continue;
        // A prewarmed chunk is kept only while it is still in the prewarm ring (3 chunks): a
        // stale mark behind the camera must not push out the neighbours the ring's bakes need.
        if (ch.pre && Math.max(Math.abs(physCx(ch.cx) - wcx), Math.abs(ch.cz - wcz)) <= 3) {
          if (!oldPre || ch.use < oldPre.use) oldPre = ch;
          continue;
        }
        if (!old || ch.use < old.use) old = ch;
      }
      if (!old) old = oldPre;
      if (old) store.delete(key(old.cx, old.cz));
    }

    Object.assign(S, { store, key, chunk, preStats, lightStats, prefetch, previewChunk, isCached, isBaked });
    return function link() { ({ windowState, inWindow, provisional, getPreChunk } = S); };
  }
  (root.Level0Parts || (root.Level0Parts = {}))['03-store'] = install;
})(window);
