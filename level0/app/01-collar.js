/* The shared collar, saved walks and return visits. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const { L } = S;

    // Every seed starts with the same feed on the ray-caster side. Only
    // open the Z passages once a working GL renderer owns the other side.
    function useCollar(open, seed = L.seed()) {
      L.setSeed(seed, true);
      L.setPlanSource(win.Level0Seam.planSource(L.seed(), L.edgeFor, open));
      epoch++;
      state.savedPose = state.resume = null;
      state.overrides = [];
      state.diagnosticPose = state.restoring = false;
      clearTimeout(saveTimer);
      saveTimer = 0;
      queued = null;
    }

    // One atomic value, never a trail of poses. An old seed cannot win a slow open.
    const MAX_SAVE = 4*1024*1024;
    let epoch=0, saveTimer=0, lastWrite=-Infinity, writing=false, queued=null, dbPromise;
    function database() {
      if (!dbPromise) dbPromise = new Promise((resolve,reject) => {
        const req = indexedDB.open('level0-world',1);
        req.onupgradeneeded = () => req.result.createObjectStore('checkpoint');
        req.onsuccess = () => resolve(req.result);
        req.onerror = req.onblocked = () => reject(new Error('checkpoint unavailable'));
      });
      return dbPromise;
    }
    function report(message) {
      state.checkpoint = message;
      if (message === 'unavailable' || message === 'invalid') console.warn('Level 0 checkpoint: '+message);
    }
    async function flush() {
      if (writing || !queued) return;
      const entry = queued;
      queued = null;
      writing = true;
      try {
        const db = await database();
        if (epoch !== entry.epoch) return;
        await new Promise((resolve,reject) => {
          const tx = db.transaction('checkpoint','readwrite');
          tx.oncomplete = resolve;
          tx.onabort = tx.onerror = reject;
          tx.objectStore('checkpoint').put(entry.data,'world2');
        });
        if (epoch === entry.epoch) report('saved');
      } catch { report('unavailable'); }
      finally { writing=false; if (queued) flush(); }
    }
    function saveWorldCheckpoint(reason) {
      const r = state.roam;
      clearTimeout(saveTimer);
      saveTimer = 0;
      if (!r || r.intro || state.restoring || state.resume || state.diagnosticPose || state.noclip ||
          !state.glCanvas) return;
      const now = performance.now();
      if (reason === 'dirty' && now-lastWrite < 2000) {
        saveTimer = setTimeout(()=>saveWorldCheckpoint('dirty'),2001-(now-lastWrite));
        return;
      }
      if (r.air || r.climb || r.crouch) return;
      const {x,z,yaw,pitch} = r, y = r.ey-r.eyeH;
      const sup = S.bodyWorld.supportAt(x,z,y);
      if (sup.solid || Math.abs(sup.floorY-y)>.05 || sup.ceilY-y < 1.7) return;
      lastWrite = now;
      try {
        const data = win.WorldChanges.encode(L.seed(),{x,z,y,yaw,pitch,storey:sup.storey},state.overrides);
        if (new TextEncoder().encode(data).length > MAX_SAVE) return report('unavailable');
        queued = {data,epoch};
        return flush();
      } catch { report('unavailable'); }
    }
    async function restoreWorldCheckpoint(seed) {
      if (!state.glCanvas) return;
      state.restoring = true;
      const start = epoch;
      let timer;
      try {
        const load = database().then(db=>new Promise((resolve,reject)=>{
          const req = db.transaction('checkpoint').objectStore('checkpoint').get('world2');
          req.onsuccess = ()=>resolve(req.result);
          req.onerror = reject;
        }));
        const data = await Promise.race([load,new Promise((_,reject)=>{timer=setTimeout(reject,1000);})]);
        if (start!==epoch || seed!==L.seed()) return;
        if (data===undefined) return report('fresh');
        if (typeof data !== 'string' || new TextEncoder().encode(data).length > MAX_SAVE) throw Error();
        const saved = win.WorldChanges.decode(data);
        useCollar(true, saved.seed);
        state.savedPose = saved.pose;
        state.overrides = saved.overrides;
        report('restored');
      } catch {
        if (start!==epoch) return;
        useCollar(true, seed);
        report('invalid');
      } finally {
        clearTimeout(timer);
        if (start===epoch) state.restoring=false;
      }
    }
    Object.assign(S,{saveWorldCheckpoint,restoreWorldCheckpoint});
    win.addEventListener('pagehide',()=>saveWorldCheckpoint('hide'));
    document.addEventListener('visibilitychange',()=>{if(document.hidden) saveWorldCheckpoint('hide');});

    function observe() {
      if (state.glCanvas && state.roam && !state.restoring) {
        if (S.observeChanges(S.cam)) saveWorldCheckpoint('change');
        else if (!saveTimer && !state.diagnosticPose && !state.noclip && !state.resume) {
          saveTimer = setTimeout(()=>saveWorldCheckpoint('dirty'),Math.max(50,2001-(performance.now()-lastWrite)));
        }
      }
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

    Object.assign(S, { useCollar, observe, markLooped });
  }
  (win.WorldParts || (win.WorldParts = {}))['01-collar'] = install;
})(window);
