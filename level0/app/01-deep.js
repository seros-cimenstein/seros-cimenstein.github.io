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
    // Heat dial: ?temp= overrides the model default for bench runs and tests.
    // Clamped to [0.5, 8]; an absent or bad value keeps the default.
    function temperatureOpt() {
      try {
        const raw = new URLSearchParams(window.location.search).get('temp');
        if (raw === null || raw === '') return undefined;
        const t = Number(raw);
        return Number.isFinite(t) && t >= 0.5 ? Math.min(8, t) : undefined;
      } catch (e) { return undefined; }
    }
    const TEMPERATURE = temperatureOpt();
    function applyWorldSettings() {
      if (state.Q) state.Q.keep = !!state.plain;
    }
    S.applyWorldSettings = applyWorldSettings;
    // Only the opt-in Roam loader calls this, once its world scripts are
    // ready. Remember the feed across seed changes. Clear any old quantum
    // plans (including diagnostic shells) before allowing a new focus.
    let collar;
    S.useCollar = (open = true) => {
      collar = open;
      L.setSeed(L.seed(), true);
      wireQuantum();
    };
    function wireQuantum() {
      epoch++;
      state.savedPose = null;
      if (collar !== undefined) {
        state.overrides = [];
        state.resume = null;
      }
      state.diagnosticPose = false;
      state.restoring = false;
      clearTimeout(saveTimer);
      queued = null;
      const opts = {
        seed: L.seed(),
        edgeOf: (cx, cz, side) => L.edgeFor(cx, cz, side),
        far: 52,               // >= the 36 m render distance plus a chunk diagonal
      };
      if (TEMPERATURE !== undefined) opts.temperature = TEMPERATURE;
      state.Q = collar === undefined && window.Quantum ? window.Quantum.create(opts) : null;
      // Plain rooms (12-settings.js) carry over to a new seed's system.
      applyWorldSettings();
      if (collar !== undefined) L.setPlanSource(win.Level0Seam.planSource(opts.seed, opts.edgeOf, collar));
      else L.setPlanSource(state.Q ? (cx, cz) => state.Q.layout(cx + ',' + cz) : null);
      state.observedNow = new Set();
      deferredBakes.clear();
      pendingPlanChunks.clear();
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
    function signature() {
      return JSON.stringify([!!state.plain,state.Q.opts.temperature,state.Q.opts.K]);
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
          tx.objectStore('checkpoint').put(entry.data,entry.key || 'active');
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
          !state.Q && !state.glCanvas) return;
      const now = performance.now();
      if (reason === 'dirty' && now-lastWrite < 2000) {
        saveTimer = setTimeout(()=>saveWorldCheckpoint('dirty'),2001-(now-lastWrite));
        return;
      }
      if (r.air || r.climb || r.crouch) return;
      const {x,z,yaw,pitch} = r, y = r.ey-r.eyeH;
      const sup = (state.glCanvas ? S.bodyWorld : L).supportAt(x,z,y);
      if (sup.solid || Math.abs(sup.floorY-y)>.05 || sup.ceilY-y < 1.7) return;
      lastWrite = now;
      try {
        if (state.glCanvas) {
          const data = win.WorldChanges.encode(L.seed(),{x,z,y,yaw,pitch,storey:sup.storey},state.overrides);
          if (new TextEncoder().encode(data).length > MAX_SAVE) return report('unavailable');
          queued = {data,epoch,key:'world2'};
          return flush();
        }
        const snapshot = state.Q.serialize();
        delete snapshot.log;
        const data = JSON.stringify({format:1,seed:L.seed(),generatorRevision:snapshot.generatorRevision,
          settings:signature(),anchor:now,pose:{x,z,y,yaw,pitch,storey:sup.storey},snapshot});
        if (new TextEncoder().encode(data).length > MAX_SAVE) return report('unavailable');
        queued = {data,epoch};
        return flush();
      } catch { report('unavailable'); }
    }
    function decode(data,seed) {
      if (typeof data !== 'string' || new TextEncoder().encode(data).length > MAX_SAVE) throw Error();
      const value = JSON.parse(data), {snapshot:q,pose:p,anchor} = value;
      if (value.format!==1 || value.seed!==seed || q.seed!==seed || value.settings!==signature() ||
          q.generatorRevision!==value.generatorRevision ||
          q.K!==state.Q.opts.K || !Number.isFinite(anchor) || anchor<0 ||
          ![p.x,p.z,p.y,p.yaw,p.pitch,p.storey].every(Number.isFinite) || !Number.isInteger(p.storey) ||
          Math.abs(p.pitch)>60 || Math.abs(p.x)>1e6 || Math.abs(p.z)>1e6 || Math.abs(p.y)>1e5) throw Error();
      const delta = performance.now()-anchor;
      // Never accept saved generation options, function hooks or camera logs from storage.
      q.opts = state.Q.opts;
      delete q.log;
      const rebase = r => {
        if (!Number.isFinite(r.tLast) || !Number.isSafeInteger(r.measureCount) || r.measureCount<0) throw Error();
        r.tLast += delta;
        if (Number.isFinite(r.lastThawedAt)) r.lastThawedAt += delta;
        if (r.rhoRe && (![r.rhoRe,r.rhoIm].every(a=>Array.isArray(a) && a.every(Number.isFinite)))) throw Error();
      };
      for (const [id,r] of [...Object.entries(q.regions),...q.notes]) {
        if (!/^-?\d+,-?\d+$/.test(id) || !Number.isInteger(r.lastK) || r.lastK < -1 || r.lastK>=q.K) throw Error();
        rebase(r);
      }
      for (const r of [...q.pairs,...q.pairNotes.map(entry=>entry[1])]) rebase(r);
      const validCell = p => !p || ([p.lx,p.lz].every(n=>Number.isInteger(n) && n>=0 && n<L.CS) &&
        [p.x,p.z].every(n=>n===undefined || Number.isFinite(n)));
      for (const r of [...Object.values(q.regions),...q.notes.map(entry=>entry[1])]) {
        if (!validCell(r.bodyCell) || !validCell(r.replayCell) ||
            !Number.isInteger(r.recallLoss) || r.recallLoss<0 || r.recallLoss>4) throw Error();
      }
      for (const r of Object.values(q.regions)) {
        if (r.rhoRe?.length!==q.K*q.K || r.rhoIm?.length!==q.K*q.K || r.measured!==(r.lastK>=0)) throw Error();
      }
      const restored = window.Quantum.restore(q);
      state.Q = restored;
      applyWorldSettings();
      L.setPlanSource((cx,cz)=>restored.layout(`${cx},${cz}`));
      if (!S.validSavedPose(p)) throw Error();
      state.savedPose = p;
    }
    async function restoreWorldCheckpoint(seed) {
      const spans = !!state.glCanvas;
      if (!state.Q && !spans) return;
      state.restoring = true;
      const start = epoch;
      let timer;
      try {
        const load = database().then(db=>new Promise((resolve,reject)=>{
          const req = db.transaction('checkpoint').objectStore('checkpoint').get(spans ? 'world2' : 'active');
          req.onsuccess = ()=>resolve(req.result);
          req.onerror = reject;
        }));
        const data = await Promise.race([load,new Promise((_,reject)=>{timer=setTimeout(reject,1000);})]);
        if (start!==epoch || seed!==L.seed()) return;
        if (data===undefined) return report('fresh');
        if (spans) {
          if (typeof data !== 'string' || new TextEncoder().encode(data).length > MAX_SAVE) throw Error();
          const saved = win.WorldChanges.decode(data);
          L.setSeed(saved.seed,true);
          wireQuantum();
          state.savedPose = saved.pose;
          state.overrides = saved.overrides;
        } else decode(data,seed);
        report('restored');
      } catch {
        if (start!==epoch) return;
        L.setSeed(seed,true);
        wireQuantum();
        report('invalid');
      } finally {
        clearTimeout(timer);
        if (start===epoch) state.restoring=false;
      }
    }
    Object.assign(S,{saveWorldCheckpoint,restoreWorldCheckpoint});
    win.addEventListener('pagehide',()=>saveWorldCheckpoint('hide'));
    document.addEventListener('visibilitychange',()=>{if(document.hidden) saveWorldCheckpoint('hide');});
    wireQuantum();

    const prewarmStats = { misses: 0 };
    function observe() {
      if (state.glCanvas && state.roam && !state.restoring) {
        if (S.observeChanges(cam)) saveWorldCheckpoint('change');
        else if (!saveTimer && !state.diagnosticPose && !state.noclip && !state.resume) {
          saveTimer = setTimeout(()=>saveWorldCheckpoint('dirty'),Math.max(50,2001-(performance.now()-lastWrite)));
        }
        return;
      }
      if (!state.Q || state.restoring) return;
      const builds0 = state.Q.planBuilds();
      const res = state.Q.view({
        x: cam.eye[0], z: cam.eye[2], ey: cam.eye[1], yaw: cam.yaw, pitch: cam.pitch,
        // The frustum grows by the lens shift both ways, so it contains the off-centre lens.
        roll: cam.roll, w: state.view.w, h: state.view.h + 2 * Math.abs(shot.lens), f: state.view.f,
      }, performance.now());
      prewarmStats.misses += state.Q.planBuilds() - builds0;
      state.observedNow = new Set(res.observed);
      state.observation = res;
      if (state.roam && !saveTimer && !state.diagnosticPose && !state.noclip) {
        saveTimer = setTimeout(()=>saveWorldCheckpoint('dirty'),Math.max(50,2001-(performance.now()-lastWrite)));
      }
      // Bakes deferred while a chunk was visible: safe to refresh once it leaves the frustum.
      for (const id of Array.from(deferredBakes)) {
        if (state.observedNow.has(id)) continue;
        deferredBakes.delete(id);
        const [cx, cz] = id.split(',').map(Number);
        L.invalidateBake(cx, cz);
      }
      if (!res.changed.length) return;
      const bakes = new Set();
      for (const c of res.changed) {
        if (pendingPlanChunks.has(c.id)) continue;
        const [cx, cz] = c.id.split(',').map(Number);
        pendingPlanChunks.add(c.id);
        L.invalidate(cx, cz);
        // A collapse changes the light of its chunk and its immediate neighbours. Never
        // re-bake a chunk that is visible in this frame: that would shift a visible surface.
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nid = (cx + dx) + ',' + (cz + dz);
            if (bakes.has(nid)) continue;
            bakes.add(nid);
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

    // Only resident layers need recopying; focus loads an invalidated chunk from its plan.
    function syncPending() {
      let copied = false;
      for (const id of Array.from(pendingPlanChunks)) {
        const [cx, cz] = id.split(',').map(Number);
        if (L.refreshChunk(cx, cz)) copied = true;
        pendingPlanChunks.delete(id);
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
      if (state.restoring) return;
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
