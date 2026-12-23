/* Free-roam movement, controls, sound and the room's failing-fixture flicker. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const {
      root, L, Gait, Body, canvas, status, rchip, roamBtns, touchPad, camOverlay,
      camMode, camCounter, camCaption, camFlicker, camGrain, roamBar, roamHudBtn, roamMuteBtn, roamVhsBtn,
      reducedMotion, coarse, bench, DEG, clamp, wrap, smooth, lerp, lerpAngle,
      layout, stopScroll, look, cam, shot, gait, gaitIn, roamFx, shown, requestFrame,
      scheduleStill, dismissNotice, notice, stepStill, resetShotCss, setMode,
    } = S;
    let toggleSketch, syncSettings, showSketch;

    const hashN = (a, b, c) => {
      let h = (a * 374761393 + b * 668265263 + c * 2246822519) >>> 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
      return (h ^ (h >>> 16)) >>> 0;
    };

    /* ---------- Free roam (Walk mode only) ---------- */
    // W/S forward and back, A/D strafe, Shift to hurry, Space to jump, C to crouch (held);
    // arrows, drag or pointer lock to look. The body is level0/feel/body.js: a 0.3 m circle
    // with the eye 1.6 m up (1.0 m crouched) in the stacked building. Scrolling,
    // R, Esc or "Back to tour" rejoins the tour at the nearest stop the camera can see.
    const held = new Set();
    let roamFast = false, roamHinted = false;
    let roamHud = false;
    let lastAudioX = NaN, lastAudioY = NaN, lastAudioZ = NaN, lastAudioCx = NaN, lastAudioCz = NaN;
    const MOVE_KEYS = { KeyW: 1, KeyA: 1, KeyS: 1, KeyD: 1 };
    // Moving time of the take, in ms: it spaces the phantom footstep's echoes.
    let walkMs = 0, lastWalkT = 0;
    // The camcorder: free roam as recovered VHS footage (level0/feel/vhs.js plus the OSD). On
    // by default; V or the VHS button switches to the clean picture, remembered per browser.
    const vhs = { frame: 0, wear: 0.08, gain: 1, roll: 0, rollAge: 0, lastYaw: NaN, lastT: 0, yawRate: 0,
      tapeMs: 0, shownSec: -1, depth: 0, recall: 0 };
    try { state.vhs = localStorage.getItem('level0-vhs') !== 'off'; } catch (e) { state.vhs = true; }
    state.lastField = null;
    state.stepsAtStop = 0;
    let stopCount = 0, lastEchoMs = -Infinity, echoArmed = true, restAt = 0;

    // The field under the body, at most every 0.25 m or on a chunk/storey change: it drives the
    // cross-floor hum, atrium reverb, the failing-fixture flicker and the tape's wear (depth and
    // recall) and splice on leaving the CV behind.
    let fieldVersion = -1;
    function syncField(x, z, ey) {
      const y = ey !== undefined ? ey : (state.roam ? state.roam.ey : L.EYE);
      const cx = Math.floor(x / L.CS), cz = Math.floor(z / L.CS);
      if (fieldVersion === L.planVersion() && cx === lastAudioCx && cz === lastAudioCz) {
        const dx = x - lastAudioX, dy = y - lastAudioY, dz = z - lastAudioZ;
        if (dx * dx + dy * dy + dz * dz <= 0.25 * 0.25) return;
      }
      lastAudioX = x; lastAudioY = y; lastAudioZ = z; lastAudioCx = cx; lastAudioCz = cz;
      fieldVersion = L.planVersion();
      const f = bodyWorld.lampFieldAt(x, z, y);
      if (state.roam.audio) state.roam.audio.update(f, cx, cz);
      state.lastField = f;
      vhs.recall = state.inWorld2 ? state.overrides.length : 0;
      // Span rooms have no classic depth. Keep the same tape through the
      // passage instead of triggering another CV splice on the way back.
      const depth = state.inWorld2 ? 3 : f.depth;
      vhs.wear = depth <= 2 ? 0.08 : Math.min(0.85, 0.2 + 0.09 * (depth - 3) + 0.06 * vhs.recall);
      if (vhs.depth <= 2 && depth >= 3 && !reducedMotion()) { vhs.roll = 6; vhs.rollAge = 0; }
      vhs.depth = depth;
      syncFlicker(f, false);
    }

    // A failing fixture: some lamps dip now and then, the room dimming for 26-38 ms while the
    // hum stutters with it. At most two dips in any second and at most 14 % dimming, well under
    // the WCAG 2.3.1 general-flash threshold. The dim is a compositor-only opacity animation on
    // the overlay (no script runs between dips); off under reduced motion and ?bench, where only
    // the sound keeps the stutter. Times in ms: [start, length, depth].
    const FLICKER = { period: 6700, dips: [[4154, 38, 1], [4232, 26, 0.6], [5923, 30, 0.75]] };
    const FLICKER_KEYS = (() => {
      const k = [{ offset: 0, opacity: 0 }], at = (ms) => ms / FLICKER.period;
      for (const [start, len, depth] of FLICKER.dips) {
        k.push({ offset: at(start), opacity: 0 }, { offset: at(start + 4), opacity: depth },
          { offset: at(start + len - 6), opacity: depth }, { offset: at(start + len), opacity: 0 });
      }
      k.push({ offset: 1, opacity: 0 });
      return k;
    })();
    let flickerAnim = null, flickerHash = 0;
    function syncFlicker(f, force) {
      if (!state.roam || !f) return;
      const on = !bench && f.depth >= 1 && !!f.fixtureHash && f.nearLitDist < 4.5 &&
        (f.fixtureHash >>> 7) % (f.depth >= 3 ? 4 : 7) === 0;
      const key = on ? f.fixtureHash : 0;
      if (key === flickerHash && !force) return;
      if (flickerAnim) { flickerAnim.cancel(); flickerAnim = null; }
      flickerHash = key;
      const offset = on ? (f.fixtureHash >>> 3) % FLICKER.period : 0;
      if (on && !reducedMotion() && camFlicker && camFlicker.animate) {
        camFlicker.style.setProperty('--fk', String(0.14 * clamp(1.4 - f.nearLitDist / 4.5, 0.35, 1)));
        flickerAnim = camFlicker.animate(FLICKER_KEYS, { duration: FLICKER.period, iterations: Infinity, delay: -offset });
      }
      if (state.roam.audio && state.roam.audio.flicker) state.roam.audio.flicker(on ? FLICKER : null, offset);
    }
    function stopFlicker() {
      if (flickerAnim) { flickerAnim.cancel(); flickerAnim = null; }
      flickerHash = 0;
      if (state.roam && state.roam.audio && state.roam.audio.flicker) state.roam.audio.flicker(null);
    }

    // One moving frame: a gap over 100 ms is a resume after a stop or pause, not walking time.
    function walkClock(t0) {
      if (t0 - lastWalkT < 100) walkMs += t0 - lastWalkT;
      lastWalkT = t0;
    }

    // Pillarbox columns of a target: the tape image is 4:3 inside the wider canvas. A resting
    // frame has no turn comb and no tracking roll.
    function vhsParams(T, resting) {
      const vis = Math.min(1, (4 / 3) / (state.view.w / state.view.h)), x0 = Math.round(T.w * (1 - vis) / 2);
      return {
        frame: bench ? 0 : vhs.frame,
        seed: hashN(Math.floor(cam.eye[0]), Math.floor(cam.eye[2]), L.seed()),
        wear: vhs.wear, gain: bench || reducedMotion() ? 1 : vhs.gain,
        auto: !!state.glCanvas && !bench && !reducedMotion(),
        yawRate: bench || resting ? 0 : vhs.yawRate || 0, kf: state.view.kf,
        still: reducedMotion(),
        roll: bench || resting ? 0 : vhs.roll, rollAge: vhs.rollAge,
        x0, x1: T.w - x0,
      };
    }

    // One moving frame of tape: the operator's turn rate, auto-gain, the running counter and
    // the odd tracking error, likelier as the tape wears.
    function tapeFrame(t0, glTarget) {
      // A gap over 100 ms is a resume after a stop or pause: no turn rate and no tape time for it.
      const gap = t0 - vhs.lastT, resumed = !(gap < 100);
      vhs.yawRate = resumed || Number.isNaN(vhs.lastYaw) ? 0 : wrap(cam.yaw - vhs.lastYaw) / Math.max(0.016, gap / 1000);
      const params = vhsParams(glTarget || state.fast, false);
      if (!glTarget) {
        const mean = window.VHS.apply(state.fast, params);
        if (!bench && !reducedMotion()) vhs.gain += (clamp(0.32 / Math.max(0.05, mean), 0.8, 1.15) - vhs.gain) * 0.12;
      }
      vhs.frame++;
      if (!resumed) vhs.tapeMs += gap;
      vhs.lastYaw = cam.yaw; vhs.lastT = t0;
      if (vhs.roll > 0) { vhs.roll--; vhs.rollAge++; }
      else if (!reducedMotion() && !bench && hashN(vhs.frame, 0x7ac, L.seed()) / 4294967296 < 0.002 + 0.012 * vhs.wear) {
        vhs.roll = 4 + (hashN(vhs.frame, 0x7ad, L.seed()) & 3); vhs.rollAge = 0;
      }
      showCounter();
      return params;
    }

    function showCounter() {
      const s = Math.floor(vhs.tapeMs / 1000);
      if (s === vhs.shownSec || !camCounter) return;
      vhs.shownSec = s;
      const m = Math.floor(s / 60) % 60, sec = s % 60;
      camCounter.textContent = Math.floor(s / 3600) + ':' + (m < 10 ? '0' : '') + m + ':' + (sec < 10 ? '0' : '') + sec;
    }

    function setVhs(on) {
      state.vhs = !!on;
      root.classList.toggle('vhs', state.vhs);
      if (roamVhsBtn) {
        roamVhsBtn.setAttribute('aria-pressed', String(state.vhs));
        roamVhsBtn.title = state.vhs ? 'Clean picture (V)' : 'VHS camcorder look (V)';
      }
      try { localStorage.setItem('level0-vhs', state.vhs ? 'on' : 'off'); } catch (e) { /* private mode */ }
      // The picture on screen was drawn with the other look: redraw the still.
      if (state.roam) { state.stale = true; scheduleStill(0); }
      syncSettings();
    }
    root.classList.toggle('vhs', state.vhs);
    if (roamVhsBtn) roamVhsBtn.setAttribute('aria-pressed', String(state.vhs));

    function hideRoamHint() {
      if (status.dataset.kind === 'roam-hint') { status.hidden = true; status.dataset.kind = ''; }
      if (camCaption) camCaption.hidden = true;
    }

    // Coming to rest after walking, in the deep rooms: one footstep too many, off to one side.
    // The first rest of a take always hears it; later ones now and then.
    function roamStopped() {
      restAt = performance.now();
      const walked = gait.steps - state.stepsAtStop;
      state.stepsAtStop = gait.steps;
      if (walked < 2 || !state.roam.audio || !state.roam.audio.echo || !state.lastField || state.lastField.depth < 3) return;
      if (echoArmed) echoArmed = false;
      else if (walkMs - lastEchoMs < 30000 || hashN(++stopCount, 0xec4, L.seed()) % 3 !== 0) return;
      lastEchoMs = walkMs;
      state.roam.audio.echo(state.lastField.vari, state.lastField.ceilH, (hashN(stopCount, 0xec5, L.seed()) & 1) ? 0.6 : -0.6,
        state.inWorld2 ? state.lastField.stepHz : undefined);
    }

    function syncMuteUi() {
      const A = window.BackroomsAudio;
      const muted = !!(A && A.isMuted());
      if (roamMuteBtn) {
        roamMuteBtn.setAttribute('aria-pressed', String(muted));
        roamMuteBtn.title = muted ? 'Unmute audio (M)' : 'Mute audio (M)';
      }
    }

    function toggleMute() {
      const A = window.BackroomsAudio;
      if (!A) return;
      if (!A.setMuted(!A.isMuted()) && state.roam.audio && state.visible) state.roam.audio.start();
      syncMuteUi();
    }

    function setRoamHud(on) {
      roamHud = !!on;
      root.classList.toggle('roam-hud', roamHud);
      if (roamHudBtn) roamHudBtn.setAttribute('aria-pressed', String(roamHud));
    }

    // Noclip (N or the HUD setting): the body lets go of the building and flies where the
    // camera looks, through walls, floors and ceilings. Off again, it drops from where it is.
    state.noclip = false;
    function setNoclip(on) {
      on = !!on;
      if (on === state.noclip) return;
      state.noclip = on;
      root.classList.toggle('noclip', on);
      const r = state.roam;
      if (r) {
        held.delete('Space');
        Gait.reset(gait);
        r.vx = r.vz = r.vy = 0; r.intro = null; r.climb = false;
        if (on) { r.crouch = r.wade = 0; r.eyeH = Body.STAND_EYE; r.air = false; }
        else {
          // Out of any wall it ended inside, then gravity finds the floor below.
          const feet = r.ey - r.eyeH, p = body.resolveCircle(r.x, r.z, feet);
          r.x = p[0]; r.z = p[1]; r.air = true;
        }
        requestFrame();
      }
      syncSettings();
    }
    const NOCLIP_WALK = 3.5, NOCLIP_RUN = 9;
    // One noclip frame: W/S along the view (pitch included), A/D sideways, Space up, C down.
    function stepNoclip(r, dt) {
      const sp = (bodyIn.fast ? NOCLIP_RUN : NOCLIP_WALK) * dt;
      const yr = r.yaw * DEG, pr = r.pitch * DEG, cp = Math.cos(pr);
      const f = bodyIn.f, s = bodyIn.s, u = (held.has('Space') ? 1 : 0) - (held.has('KeyC') ? 1 : 0);
      r.x += (Math.sin(yr) * cp * f + Math.cos(yr) * s) * sp;
      r.z += (Math.cos(yr) * cp * f - Math.sin(yr) * s) * sp;
      // No floor stops it: storeys run on below the ground floor (-1, -2, ...) as they do above.
      r.ey += (Math.sin(pr) * f + u) * sp;
    }

    // Moving until the body has settled too: the nod after a stop and a landing play out, and
    // so do a jump, a fall and the crouch easing down, or back up once C is let go and there is
    // room to. Holding C still, fully down, is at rest: the sharp still comes back.
    function roamMoving() {
      const r = state.roam;
      if (!r) return false;
      if (r.lift && !state.resume) return true;
      const c = held.has('KeyC');
      if (state.noclip) return held.size > 0 || stick.f !== 0 || stick.s !== 0 || !!r.intro;
      return held.size > (c ? 1 : 0) || stick.f !== 0 || stick.s !== 0 || jumpQueued || !!r.intro ||
        Math.abs(r.vx) + Math.abs(r.vz) > 0.02 ||
        r.vy !== 0 || r.air || r.wade > 0 && r.wade < 1 || !Gait.settled(gait) ||
        (c ? r.crouch < 1 : r.crouch > 0 && body.headroomOK(r.x, r.z, r.ey - r.eyeH));
    }

    // The body (level0/feel/body.js): stairs, ramps, ladders, chutes, falls, jumps and crouching
    // against the stacked building, the same code tools/level0/world-walk.js drives.
    const classic = win.BodyWorld.raycaster(L);
    const GL = win.Level0GL, seam = win.Level0Seam, tiles = win.WorldTiles;
    let ways, way, worldSeed, streaming = false, walking = 0, lossTimer, retryTimer;
    // prepared: the saved place is ready on the tour. resumeTimer runs while Roam waits for
    // it. heldAt: since when the switch has been holding the walker back.
    let prepared = false, resumeTimer = 0, heldAt = 0;
    {
      const screen = document.createElement('canvas');
      const open = !!(GL && win.Worker && GL.attach(screen));
      S.useCollar(open);
      if (open) {
        screen.className = 'world-canvas';
        screen.id = 'scene-gl';
        screen.setAttribute('aria-hidden', 'true');
        screen.style.pointerEvents = 'none';
        screen.style.display = 'none';
        canvas.after(screen);
        state.glCanvas = screen;
        // Actual device losses normally recover after GL's preventDefault.
        // The explicit extension also covers a simulated loss in the app.
        let extension = screen.getContext('webgl2').getExtension('WEBGL_lose_context');
        screen.addEventListener('webglcontextlost', () => {
          if (!state.glCanvas) return;
          notice('Picture lost. Trying to restore it…');
          retryTimer = setTimeout(() => {
            if (GL.lost()) extension?.restoreContext();
          }, 120);
          lossTimer = setTimeout(() => {
            if (!GL.lost()) return;
            closeWays();
            exitRoam(true);
            notice('The picture could not be restored. Back to the tour.');
          }, 5000);
        });
        screen.addEventListener('webglcontextrestored', () => {
          if (!state.glCanvas || GL.lost()) return;
          extension = screen.getContext('webgl2').getExtension('WEBGL_lose_context');
          clearTimeout(lossTimer); clearTimeout(retryTimer);
          dismissNotice();
          S.prepareResume();
          requestFrame();
        });
        tiles.onError(error => { console.error('WorldTiles:', error.message); closeWays(); });
        // A stopped walker has no frame loop. Refill the streamer's short
        // queue on arrivals and sharpen the view once that batch completes.
        function refresh() {
          S.prepareResume();
          if (!state.roam || !streaming || state.raf || !state.visible || GL.lost()) return;
          if (state.resume) { requestFrame(); return; }
          if (stream(state.roam)) freeSwitch();
          if (state.inWorld2) scheduleStill(100);
        }
        tiles.onTile(refresh);
        tiles.onLight(() => { fieldVersion = -1; refresh(); });
      }
    }
    const bodyWorld = S.bodyWorld = state.glCanvas ? win.BodyWorld.router(classic) : classic;
    const body = Body.using(bodyWorld);

    // The switch follows the collider, never the camera's side sway. Both
    // solvers own the flat middle leg. Reject only the crossing step until
    // its tiles arrive: backing out and walking along the wall still work.
    const inside = (p, r) => p.x0 <= r.x * 4 && r.x * 4 < p.x1 && p.z0 <= r.z * 4 && r.z * 4 < p.z1;
    const LEAD = 48; // quarter-metres
    function stream(r) {
      streaming = true;
      return GL.stream([r.x, r.ey, r.z]);
    }
    function stopStream() {
      if (streaming) {
        tiles.discard();
        GL.clearStream();
      }
      streaming = prepared = false;
      way = null;
    }
    // The walker waits at the cut: put back after crossing it, or already
    // stopped there by a tile that has not arrived (missing tiles are solid).
    function holdSwitch(r, x, z, ey) {
      const crossed = seam.side(r.x, r.ey - r.eyeH, r.z) === 'new';
      const atCut = way && Math.abs(r[way.switch.axis] * 4 - way.switch[way.switch.axis]) < 2;
      if (state.inWorld2 || !crossed && !atCut ||
          worldSeed === L.seed() && stream(r)) { freeSwitch(); return; }
      if (crossed) {
        r.x = x; r.z = z;
        if (state.noclip) r.ey = ey;
      }
      const now = performance.now();
      if (!heldAt) heldAt = now;
      else if (now - heldAt > 300) caption('Loading the way ahead\u2026');
    }
    function freeSwitch() {
      if (!heldAt) return;
      heldAt = 0;
      hideRoamHint();
    }
    // One worker per seed. False if it could not start: the ways out are closed by then.
    function openWorld(r) {
      if (worldSeed === L.seed()) return true;
      if (r && (state.inWorld2 || way)) returnToRing(r);
      stopStream();
      worldSeed = L.seed();
      ways = state.ways = seam.waysOut(worldSeed);
      try {
        tiles.init(worldSeed, 0, { overrides: state.overrides, url: new URL('level0/world/60-worker.js', document.baseURI) });
        tiles.warm(0, 0); // plan the home region while the worker is idle
      } catch (error) {
        console.warn('WorldTiles:', error.message);
        closeWays();
        return false;
      }
      return true;
    }
    const savedEye = p => ({ x: p.x, z: p.z, ey: p.y + Body.STAND_EYE });
    // On the tour, load the place the last walk ended, so Roam can start there at once.
    // Called after the first still and on every arrival, until its first view is ready.
    S.prepareResume = () => {
      if (!state.glCanvas || state.roam || state.mode !== 'world' || !state.baked) return;
      const p = state.savedPose;
      if (!p || seam.side(p.x, p.y, p.z) === 'old') { stopStream(); return; }
      if (!prepared && openWorld()) prepared = stream(savedEye(p));
    };
    // Roam waits this long for the saved place, not counting time in a hidden tab.
    const RESUME_WAIT = 8000, RESUME_TICK = 500;
    function awaitResume(p) {
      let left = RESUME_WAIT;
      state.resume = p;
      resumeTimer = setInterval(() => {
        if (state.visible && (left -= RESUME_TICK) <= 0) startHere();
      }, RESUME_TICK);
    }
    function endResume() { clearInterval(resumeTimer); resumeTimer = 0; }
    // The opening glide from the tour stop, and the keys.
    function glideIn(r) {
      r.intro = roamIntro(r);
      if (r.intro && reducedMotion()) stepIntro();
      showControls();
    }
    // Give up waiting and walk from the tour. The next Roam of this visit tries the place again.
    function startHere() {
      if (!state.resume) return;
      endResume();
      state.savedPose = state.resume;
      state.resume = null;
      glideIn(state.roam);
      notice('The place you left is not loaded yet, so this walk starts here.');
      requestFrame();
    }
    function returnToRing(r) {
      // Sealing makes even the entry leg solid. Its first path point
      // stands on the lit ring just inside the mouth, facing back in.
      const [a, b] = (way || ways[0]).path;
      if (L.focus(a.x / 4, a.z / 4, L.EYE)) S.pumpBake();
      body.place(r, a.x / 4, a.z / 4, 0);
      r.yaw = Math.atan2(a.x - b.x, a.z - b.z) / DEG;
      r.pitch = 0; r.intro = null;
      Gait.reset(gait);
    }
    function closeWays() {
      if (!state.glCanvas) return;
      startHere();
      const r = state.roam;
      const outside = state.inWorld2 || way;
      clearTimeout(lossTimer); clearTimeout(retryTimer);
      S.clearPeople();
      state.inWorld2 = false;
      state.ways = null;
      state.glCanvas.remove();
      state.glCanvas = null;
      state.fast = null; // restore the 2D moving canvas with its target
      S.useCollar(false);
      if (r && outside) returnToRing(r);
      stopStream();
      GL.release();
      tiles.dispose();
      S.resetTrail();
      S.syncSettings();
      S.pumpBake();
      showSketch();
      requestFrame();
    }
    S.observeChanges = camera => {
      const dt = walking;
      walking = 0;
      if (!state.inWorld2 || worldSeed !== L.seed() || !state.roomsChange || state.noclip ||
          state.roam.air || state.roam.climb || GL.lost()) {
        tiles.discard();
        return false;
      }
      if (!tiles.advance(dt,state.roam,camera)) return false;
      state.overrides = tiles.overrides();
      fieldVersion = -1;
      return true;
    };
    S.routeRoam = r => {
      if (GL.lost() || !openWorld(r)) return;
      // Resume only once the worker has supplied collision, light and
      // geometry around the saved feet. Until then keep the tour picture.
      // The rest of the view arrives nearest first, as on any walk.
      if (state.resume) {
        const p = state.resume;
        stream(savedEye(p));
        if (!GL.footing()) { caption('Loading the place you left\u2026'); return; }
        endResume();
        state.resume = null;
        if (S.validSavedPose(p)) {
          body.place(r,p.x,p.z,p.y);
          Object.assign(r,{yaw:p.yaw,pitch:p.pitch,lift:0});
          Gait.reset(gait);
          showControls();
        } else {
          state.checkpoint = 'invalid';
          glideIn(r);
        }
      } else if (resumeTimer) { // a new seed dropped the saved place
        endResume();
        glideIn(r);
      }
      const outside = seam.side(r.x, r.ey - r.eyeH, r.z) === 'new';
      const passage = ways.find(g => inside(g.entry, r) || inside(g.middle, r));
      if (passage) way = passage;
      else if (!outside) way = null;
      // Start on the ring, 12 m before a way out: about 4 s at a run. Keep
      // the tiles as far on the return too, in case the walker turns around.
      const near = ways.some(({ entry: b }) => Math.hypot(
        Math.max(b.x0 - r.x * 4, 0, r.x * 4 - b.x1), Math.max(b.z0 - r.z * 4, 0, r.z * 4 - b.z1)) < LEAD);
      if (outside || near) stream(r);
      else if (streaming) stopStream();
      if (!!state.inWorld2 === outside) return;
      S.clearPeople();
      state.inWorld2 = outside;
      if (outside) S.releaseClassic();
      showSketch();
    };
    S.validSavedPose = p => {
      if (!state.glCanvas || seam.side(p.x,p.y,p.z) === 'old') L.focus(p.x,p.z,p.y+Body.STAND_EYE);
      const sup = bodyWorld.supportAt(p.x,p.z,p.y), at = body.place({},p.x,p.z,p.y);
      return !sup.solid && sup.storey === p.storey && Math.abs(sup.floorY-p.y)<=.05 &&
        Math.hypot(at.x-p.x,at.z-p.z)<.001 && body.headroomOK(p.x,p.z,p.y);
    };
    const bodyIn = { f: 0, s: 0, fast: false, jump: false, crouch: false };
    // Space queues one jump for the next frame; C is crouch while held.
    let jumpQueued = false;
    // The touch stick (see the touch pad below): f and s are -1..1 like the keys, analog.
    // lock: auto-run, latched by holding the stick far forward.
    const stick = { id: -1, f: 0, s: 0, fast: false, x0: 0, y0: 0, lock: false, farAt: 0 };
    const touchUi = coarse;
    // Look settings (12-settings.js writes them): speed multiplies every look input, invert
    // flips up and down.
    const aim = { speed: 1, invert: false };

    // Free floor ahead of (x, z) along heading yaw, in metres (0.05 m steps, capped).
    function clearAhead(x, z, yaw, max) {
      const dx = Math.sin(yaw * DEG), dz = Math.cos(yaw * DEG);
      let d = 0;
      while (d < max && !body.blocked(Math.floor(x + dx * d), Math.floor(z + dz * d))) d += 0.05;
      return d;
    }

    // A tour stop stands close to its wall so the paper reads at real size. Entering free
    // roam from there would show nothing but wallpaper, so the camera first backs away from
    // the wall and, if that is not enough, turns towards the longest open view nearby.
    // In Room 0 the camera turns, without moving, to the west doorway (cells x 0-1, z 4-5):
    // the way out of the CV is the first shot of the tape.
    function roamIntro(r) {
      if (r.x >= 2 && r.x < 10 && r.z >= 2 && r.z < 10) {
        const yaw1 = Math.atan2(1 - r.x, 5 - r.z) / DEG;
        return { x0: r.x, z0: r.z, yaw0: r.yaw, pitch0: r.pitch, x1: r.x, z1: r.z, yaw1: wrap(yaw1), t0: performance.now() };
      }
      // On phones a stop can be 1.5–1.7 m from its wall and still fill the screen, so aim for
      // about 3 m of open floor ahead.
      if (clearAhead(r.x, r.z, r.yaw, 3) < 3) {
        const back = Math.max(0, clearAhead(r.x, r.z, r.yaw + 180, 3) - 0.45);
        const step = Math.min(back, 2.4);
        const bx = r.x - Math.sin(r.yaw * DEG) * step, bz = r.z - Math.cos(r.yaw * DEG) * step;
        let bestYaw = r.yaw, best = -Infinity;
        for (const t of [0, 30, -30, 55, -55, 80, -80]) {
          const score = Math.min(clearAhead(bx, bz, r.yaw + t, 14), 12) - Math.abs(t) * 0.04;
          if (score > best) { best = score; bestYaw = r.yaw + t; }
        }
        return { x0: r.x, z0: r.z, yaw0: r.yaw, pitch0: r.pitch, x1: bx, z1: bz, yaw1: wrap(bestYaw), t0: performance.now() };
      }
      return null;
    }

    function stepIntro() {
      const it = state.roam.intro;
      const k = reducedMotion() ? 1 : clamp((performance.now() - it.t0) / 700, 0, 1), e = smooth(k);
      state.roam.x = lerp(it.x0, it.x1, e); state.roam.z = lerp(it.z0, it.z1, e);
      state.roam.yaw = lerpAngle(it.yaw0, it.yaw1, e); state.roam.pitch = lerp(it.pitch0, 0, e);
      if (k >= 1) state.roam.intro = null;
    }

    // Free roam with the body put at continuous world (x, z, optional y feet elevation); yaw and pitch in degrees.
    function roamTo(x, z, yaw, pitch, y) {
      state.diagnosticPose = true;
      if (!state.roam) startRoam(false);
      if (!state.roam) return null;      // Still mode, or before the first still
      held.clear();
      Gait.reset(gait);
      state.stepsAtStop = 0;
      const fy0 = y !== undefined ? +y : 0;
      if (state.glCanvas && seam.side(+x, fy0, +z) === 'new') {
        // A diagnostic jump can't stand on an unloaded tile. It can move
        // within the resident world, never bypass the real entrance gate.
        if (!state.inWorld2 || bodyWorld.supportAt(+x, +z, fy0).solid) return null;
      } else if (L.focus(+x, +z, fy0 + L.EYE) && state.glCanvas) S.pumpBake();
      jumpQueued = false;
      body.place(state.roam, +x, +z, fy0);
      Object.assign(state.roam, { yaw: wrap(+yaw || 0), pitch: clamp(+pitch || 0, -60, 60), intro: null, lift: 0 });
      requestFrame();
      return { x: state.roam.x, z: state.roam.z, ey: state.roam.ey, yaw: state.roam.yaw, pitch: state.roam.pitch };
    }

    function stepRoam(dt) {
      if (state.wide < 1) S.setWide(Math.min(1, state.wide + dt));
      if (state.resume || state.glCanvas && GL.lost()) return;
      const lift = state.roam.lift * Math.exp(-6 * dt);
      state.roam.lift = Math.abs(lift) < .002 ? 0 : lift;
      if (!heldAt && (held.size || stick.id >= 0) && camCaption && !camCaption.hidden) hideRoamHint();
      // The opening glide plays out; a fresh key press or touch cuts it (keydown, touch pad).
      if (state.roam.intro) { stepIntro(); return; }
      // The loop sleeps at rest, so the body is told how long it stood (a fresh walk re-phases).
      if (restAt) { gait.idle += (performance.now() - restAt) / 1000; restAt = 0; }
      const r = state.roam;
      bodyIn.f = clamp((held.has('KeyW') ? 1 : 0) - (held.has('KeyS') ? 1 : 0) + stick.f, -1, 1);
      bodyIn.s = clamp((held.has('KeyD') ? 1 : 0) - (held.has('KeyA') ? 1 : 0) + stick.s, -1, 1);
      bodyIn.fast = roamFast || stick.fast;
      bodyIn.jump = jumpQueued;
      bodyIn.crouch = held.has('KeyC');
      jumpQueued = false;
      const x0 = r.x, z0 = r.z, ey0 = r.ey;
      if (state.noclip) {
        stepNoclip(r, dt);
        if (state.glCanvas) holdSwitch(r, x0, z0, ey0);
        return;
      }
      const res = body.step(r, bodyIn, dt);
      if (state.glCanvas) holdSwitch(r, x0, z0, ey0);
      const yr = r.yaw * DEG, sy = Math.sin(yr), cy = Math.cos(yr);
      const dx = r.x - x0, dz = r.z - z0;
      gaitIn.dt = dt;
      gaitIn.moved = Math.min(Math.hypot(dx, dz), Math.hypot(r.vx, r.vz) * dt);
      if (state.inWorld2 && gaitIn.moved > .001 && !r.air) walking += dt;
      gaitIn.fwd = (dx * sy + dz * cy) / dt;
      gaitIn.lat = (dx * cy - dz * sy) / dt;
      gaitIn.run = bodyIn.fast;
      gaitIn.impact = res.impact;
      gaitIn.air = r.air;
      gaitIn.jump = res.jumped;
      gaitIn.crouch = r.crouch;
      gaitIn.motion = roamFx();
      gaitIn.aspect = Math.max(state.view.w / state.view.h, state.view.h / state.view.w);
      Gait.step(gait, gaitIn);
      if (r.audio && (gait.out.step || res.jumped || res.impact > 1.2)) {
        const fl = bodyWorld.lampFieldAt(r.x, r.z, r.ey);
        // The push-off of a jump is a footfall of its own.
        if (gait.out.step || res.jumped) r.audio.step(fl.vari, fl.ceilH, gait.run > 0.5 || res.jumped, gait.out.step || 1, fl.stepHz);
        if (res.impact > 1.2) r.audio.land(Math.min(1, res.impact / 5), fl.vari, fl.ceilH);
      }
    }

    // Degrees per arrow-key press (Shift: a bigger step), for the tour and free roam alike.
    const keyStep = (e) => (e.shiftKey ? 20 : 8);
    function turn(dyaw, dpitch) {
      if (state.roam) {
        state.roam.intro = null; // a manual turn ends the opening glide where it is
        state.roam.yaw = wrap(state.roam.yaw + dyaw);
        state.roam.pitch = clamp(state.roam.pitch + dpitch, -55, 55);
      } else {
        look.yaw = wrap(look.yaw + dyaw);
        look.pitch = clamp(look.pitch + dpitch, -55, 55);
      }
    }

    // Keyboard extensions such as Vimium read keys like D as page scrolling, and a scroll
    // leaves roam. They keep off a field one types in, so the room is one while roaming.
    // They look on focus, hence the blur. Nothing can be typed into it.
    canvas.inputMode = 'none';
    canvas.addEventListener('beforeinput', (e) => e.preventDefault());
    function syncKeys() {
      if (touchUi) return;
      canvas.contentEditable = state.roam ? 'true' : 'inherit';
      if (document.activeElement === canvas) { canvas.blur(); canvas.focus({ preventScroll: true }); }
    }

    function syncRoamUi() {
      root.classList.toggle('roaming', !!state.roam);
      syncKeys();
      if (camOverlay) camOverlay.hidden = !state.roam;
      if (roamBar) roamBar.hidden = !state.roam;
      for (const b of roamBtns) {
        if (!b.closest('#roam-bar')) b.textContent = state.roam ? 'Back to tour' : 'Roam';
        b.setAttribute('aria-pressed', String(!!state.roam));
      }
      syncMuteUi();
      if (!state.roam) setRoamHud(false);
      touchPad.hidden = !(state.roam && touchUi);
      if (!state.roam) resetTouch();
      syncCrouch();
      showSketch();
    }

    function startRoam(sound = true) {
      if (state.mode !== 'world' || state.roam || !state.baked) return;
      state.blend = null;
      Gait.reset(gait);
      state.stepsAtStop = 0;
      echoArmed = true;
      lastAudioX = lastAudioZ = lastAudioCx = lastAudioCz = NaN;
      lastWalkT = 0;
      // A fresh take: the counter keeps running for the session; starting deep is no splice.
      vhs.frame = 0; vhs.roll = 0; vhs.lastYaw = NaN; vhs.shownSec = -1;
      vhs.depth = bodyWorld.lampFieldAt(cam.eye[0], cam.eye[2], cam.eye[1]).depth;
      if (camMode) camMode.textContent = 'PLAY \u25B8';
      showCounter();
      setRoamHud(false);
      // The tour camera cranes down tall papers, but the body stands on the floor at once:
      // feet below it count as another storey. lift eases only the picture up or down to it.
      state.roam = {
        x: cam.eye[0], z: cam.eye[2], ey: Body.STAND_EYE, lift: reducedMotion() ? 0 : cam.eye[1] - Body.STAND_EYE, yaw: cam.yaw, pitch: cam.pitch, vx: 0, vz: 0, vy: 0, segOverlap: 0,
        eyeH: Body.STAND_EYE, crouch: 0, air: false, climb: false, intro: null, scrollY: window.scrollY,
      };
      jumpQueued = false;
      state.roam.audio = sound ? window.BackroomsAudio : null;
      if (state.roam.audio && state.visible) state.roam.audio.start(); // Keep Web Audio inside the entry gesture.
      const saved = state.savedPose;
      state.savedPose = null;
      heldAt = 0;
      if (saved && sound && state.glCanvas && seam.side(saved.x,saved.y,saved.z) === 'new') {
        awaitResume(saved);
      } else if (saved && sound && S.validSavedPose(saved)) {
        body.place(state.roam,saved.x,saved.z,saved.y);
        Object.assign(state.roam,{yaw:saved.yaw,pitch:saved.pitch,lift:0});
        showControls();
      } else glideIn(state.roam);
      if (bench || reducedMotion()) S.setWide(1);
      look.yaw = look.pitch = 0;
      syncRoamUi();
      syncField(state.roam.x, state.roam.z);
      if (!state.grainBuilt && roamFx() && camGrain) buildGrain();
      // A one-shot arrival fade must not replay when the still hands the canvas back.
      canvas.classList.remove('arrive');
      if (state.fastCanvas) state.fastCanvas.classList.remove('arrive');
      if (sound) canvas.focus({ preventScroll: true });
      requestFrame();
    }

    // A line on the tape, announced through the status region (full: what is announced).
    function caption(text, full = text) {
      if (status.dataset.kind === 'roam-hint' && !status.hidden && status.textContent === full) return;
      clearTimeout(notice.t);
      status.textContent = full;
      status.dataset.kind = 'roam-hint';
      status.hidden = false;
      if (camCaption) { camCaption.textContent = text; camCaption.hidden = false; }
    }
    // The controls, once a visit, until the first step. The caption shows only the keys.
    function showControls() {
      hideRoamHint();
      if (roamHinted) return;
      roamHinted = true;
      const movementHint = touchUi
        ? 'Left thumb walks, push past the ring to hurry, hold it far forward to auto-run · drag the right side or Jump/Crouch to look · Tour to leave.'
        : 'W A S D to walk · Shift to hurry · Space to jump · C to crouch · H for HUD · M to mute · V for VHS · Esc for tour.';
      const toolsHint = touchUi ? ' Tap the map to unfold it · HUD has the settings: look speed, noclip.'
        : ' P shows the sketch map · N for noclip · H for settings.';
      caption(movementHint, movementHint + toolsHint);
    }

    // The idle grain: one seeded 96 x 96 grey tile, built on the first roam that shows it and
    // moved by a stepped CSS animation (see .cam-grain).
    state.grainBuilt = false;
    function buildGrain() {
      state.grainBuilt = true;
      const c = document.createElement('canvas');
      c.width = c.height = 96;
      const g = c.getContext('2d');
      if (!g) return;
      const img = g.createImageData(96, 96), d = img.data;
      for (let i = 0; i < 96 * 96; i++) {
        const v = hashN(i, 0x9a1, L.seed()) & 255;
        d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v;
        d[i * 4 + 3] = 255;
      }
      g.putImageData(img, 0, 0);
      camGrain.style.setProperty('--grain', 'url(' + c.toDataURL() + ')');
    }

    function exitRoam(instant) {
      if (!state.roam) return;
      S.saveWorldCheckpoint('exit');
      const waiting = state.resume;
      if (waiting) { state.savedPose = waiting; state.resume = null; }
      endResume();
      state.diagnosticPose = false;
      held.clear();
      Gait.reset(gait);
      shot.lens = 0; shot.roll = 0; shot.zoom = 1;
      resetShotCss();
      root.classList.remove('roam-idle');
      stopFlicker();
      S.clearPeople();
      hideRoamHint();
      if (state.roam.audio) state.roam.audio.stop();
      if (document.pointerLockElement === canvas && document.exitPointerLock) document.exitPointerLock();
      const from = { x: state.roam.x, z: state.roam.z, ey: state.roam.ey + state.roam.lift, yaw: state.roam.yaw, pitch: state.roam.pitch, wide: state.wide };
      let best = null, bestD = Infinity, any = null, anyD = Infinity;
      for (const st of state.stops) {
        if (st.loop) continue;
        const d = Math.hypot(st.x - from.x, st.z - from.z);
        if (d < anyD) { anyD = d; any = st; }
        if (d < bestD && bodyWorld.sightline(from.x, undefined, from.z, st.x, undefined, st.z)) { bestD = d; best = st; }
      }
      state.roam = null;
      if (state.glCanvas) {
        if (!waiting) stopStream(); // else the saved place goes on loading
        state.inWorld2 = false;
        state.glCanvas.style.display = 'none';
        state.fast = null;
      }
      if (roamBar.contains(document.activeElement)) canvas.focus({ preventScroll: true });
      syncRoamUi();
      // Re-plan the walk with the current screen metrics, then land exactly where the stop's
      // dwell starts (the panel's top just below the header), as the dock links do.
      const panel = (best || any) && (best || any).panel;
      layout();
      shown.clear();
      const target = panel && state.stops.find((s) => s.panel === panel && !s.loop);
      state.lastScrollY = -1;
      if (target) window.scrollTo(0, stopScroll(target));
      // Close by, glide back. From deep in the procedural level a glide would pass through
      // walls, so it is a jump with a short fade instead.
      const far = !best || bestD > 20;
      if (!instant && !reducedMotion()) {
        if (far) {
          for (const c of [canvas, state.fastCanvas]) {
            if (!c) continue;
            c.classList.remove('arrive');
            void c.offsetWidth;
            c.classList.add('arrive');
          }
        } else state.blend = { from, t0: performance.now() };
      }
      S.prepareResume();
      requestFrame();
    }

    // Keys only steer the building when nothing else wants them.
    function keyTarget(e) {
      if (e.ctrlKey || e.altKey || e.metaKey) return false;
      const t = e.target;
      return t === document.body || t === document.documentElement || t === canvas || t === document;
    }

    document.addEventListener('keydown', (e) => {
      if (state.roam && !e.ctrlKey && !e.altKey && !e.metaKey &&
          (keyTarget(e) || roamBar.contains(e.target) || rchip.contains(e.target))) {
        if (e.code === 'KeyR' || e.key === 'Escape') { e.preventDefault(); exitRoam(false); return; }
        const tool = { KeyH: 1, KeyM: 1, KeyV: 1, KeyN: 1, KeyB: 1, KeyP: 1 };
        if (tool[e.code]) {
          e.preventDefault();
          if (e.repeat) return;
          if (e.code === 'KeyH') setRoamHud(!roamHud);
          else if (e.code === 'KeyM') toggleMute();
          else if (e.code === 'KeyV') setVhs(!state.vhs);
          else if (e.code === 'KeyN') setNoclip(!state.noclip);
          else toggleSketch();
          return;
        }
      }
      if (!keyTarget(e)) return;
      if (MOVE_KEYS[e.code]) {
        if (state.mode === 'still') {
          // Still mode has no free movement: W and S step to the next or previous stop.
          if (e.code !== 'KeyW' && e.code !== 'KeyS') return;
          stepStill(e.code === 'KeyW' ? 1 : -1);
          e.preventDefault();
          return;
        }
        e.preventDefault();
        roamFast = e.shiftKey;
        // The entering key (and its auto-repeat) lets the opening glide finish, then walks on
        // the heading it turned to; a fresh press cuts the glide where it is.
        if (!state.roam) startRoam();
        else if (state.roam.intro && !e.repeat) state.roam.intro = null;
        if (!state.roam) return;
        held.add(e.code);
        dismissNotice();
        requestFrame();
        return;
      }
      if (!state.roam) return;
      if (e.key === 'Shift') { roamFast = true; return; }
      if (e.code === 'Space' || e.code === 'KeyC') {
        // Space would scroll the page, and scrolling leaves free roam.
        e.preventDefault();
        if (state.roam.intro && !e.repeat) state.roam.intro = null;
        if (e.code === 'KeyC') held.add('KeyC');
        else if (state.noclip) held.add('Space');
        else if (!e.repeat) jumpQueued = true;
        dismissNotice();
        requestFrame();
        return;
      }
      if (e.target !== canvas && e.key.startsWith('Arrow')) {
        const step = keyStep(e);
        turn(e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0,
          e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0);
        e.preventDefault();
        requestFrame();
      }
    });
    document.addEventListener('keyup', (e) => {
      if (e.key === 'Shift') roamFast = false;
      if (held.delete(e.code)) requestFrame();
    });
    window.addEventListener('blur', () => { held.clear(); });
    // A keyboard extension such as Vimium keeps Esc to itself and only takes the focus off the
    // room, so that is Esc too. A click also can, but not between its press and release; a
    // window in the background keeps its active element.
    let pressing = false;
    for (const type of ['pointerdown', 'pointerup', 'pointercancel']) {
      window.addEventListener(type, () => { pressing = type === 'pointerdown'; }, { capture: true, passive: true });
    }
    canvas.addEventListener('blur', () => {
      if (!state.roam || touchUi || pressing) return;
      setTimeout(() => { if (state.roam && document.activeElement === document.body) exitRoam(false); });
    });
    // Roam is an explicit choice to walk, so it also leaves Still mode (a slow device's fallback).
    for (const b of roamBtns) b.addEventListener('click', () => {
      if (state.roam) { exitRoam(false); return; }
      if (state.mode === 'still') setMode('world', true);
      startRoam();
    });
    if (roamHudBtn) roamHudBtn.addEventListener('click', () => {
      if (!state.roam) return;
      setRoamHud(!roamHud);
      canvas.focus({ preventScroll: true });
    });
    if (roamMuteBtn) roamMuteBtn.addEventListener('click', () => {
      if (!state.roam) return;
      toggleMute();
      canvas.focus({ preventScroll: true });
    });
    if (roamVhsBtn) roamVhsBtn.addEventListener('click', () => {
      if (!state.roam) return;
      setVhs(!state.vhs);
      canvas.focus({ preventScroll: true });
    });

    // Touch: the pad covers the room while roaming, so no swipe scrolls the page (a scroll
    // leaves free roam). A left-side touch anchors the stick until release. Distance from that
    // point controls analog walk and strafe; dragging past the ring hurries, and holding far
    // forward latches auto-run (a new left-side touch releases it). A drag on the right
    // looks around, even when it starts on Jump or Crouch. Jump presses; Crouch toggles.
    const stickEl = touchPad.querySelector('.stick'), knobEl = touchPad.querySelector('.stick-knob');
    const jumpBtn = touchPad.querySelector('[data-touch="jump"]');
    const crouchBtn = touchPad.querySelector('[data-touch="crouch"]');
    const STICK_R = 52, STICK_DEAD = 0.12, STICK_RUN = 1.3, LOCK_MS = 650;
    const look1 = { id: -1, x: 0, y: 0, t: 0 };
    function cutIntro() {
      if (state.roam && state.roam.intro && state.roam.intro.t0 < performance.now() - 50) state.roam.intro = null;
    }
    function syncCrouch() { crouchBtn.setAttribute('aria-pressed', String(!!state.roam && held.has('KeyC'))); }
    function resetStick() {
      stick.id = -1; stick.f = stick.s = 0; stick.fast = false; stick.lock = false; stick.farAt = 0;
      stickEl.classList.remove('active', 'run', 'locked');
      stickEl.style.left = stickEl.style.top = '';
      knobEl.style.transform = '';
    }
    function resetTouch() { resetStick(); look1.id = -1; }
    function placeStick() {
      stickEl.style.left = (stick.x0 - STICK_R) + 'px';
      stickEl.style.top = (stick.y0 - STICK_R) + 'px';
    }
    function moveStick(e) {
      const dx = e.clientX - stick.x0, dy = e.clientY - stick.y0, d = Math.hypot(dx, dy);
      const m = Math.min(1, d / STICK_R), k = d > 0 ? Math.min(d, STICK_R) / d : 0;
      const live = m > STICK_DEAD;
      // Rescaled past the dead zone, so a light push is a slow walk rather than a jump in speed.
      const g = live ? (m - STICK_DEAD) / (1 - STICK_DEAD) / m : 0;
      stick.f = -dy / STICK_R * g * (d > STICK_R ? STICK_R / d : 1);
      stick.s = dx / STICK_R * g * (d > STICK_R ? STICK_R / d : 1);
      stick.fast = d > STICK_R * STICK_RUN;
      // Far forward and held there: latch auto-run.
      const ahead = stick.fast && -dy > d * 0.9;
      if (!ahead) stick.farAt = 0;
      else if (!stick.farAt) stick.farAt = performance.now();
      else if (!stick.lock && performance.now() - stick.farAt > LOCK_MS) stick.lock = true;
      if (stick.lock && (!live || (!ahead && -dy < d * 0.5))) stick.lock = false;
      stickEl.classList.toggle('run', stick.fast);
      stickEl.classList.toggle('locked', stick.lock);
      knobEl.style.transform = 'translate(' + (dx * k).toFixed(1) + 'px,' + (dy * k).toFixed(1) + 'px)';
    }
    function startLook(e) {
      look1.id = e.pointerId; look1.x = e.clientX; look1.y = e.clientY; look1.t = e.timeStamp;
    }
    touchPad.addEventListener('pointerdown', (e) => {
      if (!state.roam || e.target.closest('button')) return;
      e.preventDefault();
      cutIntro();
      if (e.clientX < window.innerWidth / 2 && stick.id < 0) {
        if (stick.lock) resetStick();
        stick.id = e.pointerId; stick.x0 = e.clientX; stick.y0 = e.clientY;
        placeStick();
        stickEl.classList.add('active');
        moveStick(e);
      } else if (look1.id < 0) {
        startLook(e);
      } else return;
      touchPad.setPointerCapture(e.pointerId);
      dismissNotice();
      requestFrame();
    });
    // Moves from the pad and, bubbling up, from a drag that started on Jump or Crouch.
    touchPad.addEventListener('pointermove', (e) => {
      if (e.pointerId === stick.id) { moveStick(e); requestFrame(); return; }
      if (e.pointerId !== look1.id) return;
      // About 100 degrees across the short side of the screen at speed 1; a quick flick
      // turns up to 60 % further, so a slow drag still aims finely.
      const dx = e.clientX - look1.x, dy = e.clientY - look1.y, dt = Math.max(1, e.timeStamp - look1.t);
      const v = Math.hypot(dx, dy) / dt;
      const k = 100 / Math.max(320, Math.min(window.innerWidth, window.innerHeight)) * aim.speed *
        (1 + 0.6 * clamp((v - 0.4) / 1.4, 0, 1));
      turn(dx * k, -dy * k * (aim.invert ? -1 : 1));
      look1.x = e.clientX; look1.y = e.clientY; look1.t = e.timeStamp;
      requestFrame();
    });
    const touchUp = (e) => {
      if (e.pointerId === stick.id) {
        if (stick.lock && e.type === 'pointerup') {
          // Auto-run: straight ahead at a hurry until the next touch on the left half.
          stick.id = -1; stick.f = 1; stick.s = 0; stick.fast = true;
          knobEl.style.transform = 'translate(0px,' + (-STICK_R) + 'px)';
        } else resetStick();
        requestFrame();
      } else if (e.pointerId === look1.id) look1.id = -1;
    };
    touchPad.addEventListener('pointerup', touchUp);
    touchPad.addEventListener('pointercancel', touchUp);
    touchPad.addEventListener('lostpointercapture', touchUp);
    touchPad.addEventListener('contextmenu', (e) => e.preventDefault());
    // A press on Jump or Crouch also starts a look drag with that thumb.
    function buttonLook(btn, e) {
      if (look1.id >= 0) return;
      startLook(e);
      try { btn.setPointerCapture(e.pointerId); } catch (err) { /* already released */ }
    }
    jumpBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (!state.roam) return;
      cutIntro();
      jumpQueued = true;
      buttonLook(jumpBtn, e);
      dismissNotice();
      requestFrame();
    });
    crouchBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (!state.roam) return;
      cutIntro();
      if (!held.delete('KeyC')) held.add('KeyC');
      syncCrouch();
      buttonLook(crouchBtn, e);
      dismissNotice();
      requestFrame();
    });
    // Keyboard and switch access reach the same actions with a click.
    jumpBtn.addEventListener('click', (e) => { if (e.detail === 0 && state.roam) { jumpQueued = true; requestFrame(); } });
    crouchBtn.addEventListener('click', (e) => {
      if (e.detail !== 0 || !state.roam) return;
      if (!held.delete('KeyC')) held.add('KeyC');
      syncCrouch();
      requestFrame();
    });

    // Pointer lock is opt-in: a click on the room while roaming. Esc releases it.
    document.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement !== canvas || !state.roam) return;
      turn(-e.movementX * 0.15 * aim.speed, -e.movementY * 0.15 * aim.speed * (aim.invert ? -1 : 1));
      requestFrame();
    });

    Object.assign(S, {
      held, syncField, syncFlicker, stopFlicker, walkClock, vhsParams, tapeFrame, roamStopped, roamMoving, stepRoam,
      keyStep, turn, startRoam, buildGrain, exitRoam, roamTo, setVhs, setNoclip, setRoamHud, aim,
    });
    return function link() {
      ({ toggleSketch, syncSettings, showSketch } = S);
    };
  }
  (win.WorldParts || (win.WorldParts = {}))['09-roam'] = install;
})(window);
