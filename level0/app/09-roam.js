/* Free-roam movement, controls, sound and the room's failing-fixture flicker. */
'use strict';
(function (win) {
  // Only movement time advances the rings, cooldown and landing expiry. No timers.
  function crossings(S, body, Storeys) {
    const {L,st,cam} = S;
    const ring = capacity => {
      const data = new Array(capacity);
      let n=0;
      return {push:p=>{data[n++%capacity]=p;}, clear:()=>{data.fill(null);n=0;},
        get size(){return Math.min(n,capacity);},
        at:i=>data[(n-1-i+capacity)%capacity]};
    };
    const motion=ring(240), contacts=ring(64);
    let active=0, last=-1, eligible=0, next=90, previous=null, territory=null, lastChunk=null;
    let heardReplay=false, event=null, landing=null, current=null, candidate=false;
    let past=0, cues=0, matches=0, visuals=0, breaks=0;
    let atFlight=false;
    const enabled=()=>st.roam && st.echoes && !st.plain && !st.noclip && st.visible;
    const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
    const idAt=p=>(Math.floor(p.x/L.CS)+p.storey*Storeys.STOREY_SPAN)+','+Math.floor(p.z/L.CS);
    function revision(p) {
      const r=st.Q?.regions.get(idAt(p));
      return r?.measured ? st.Q.layout(r).hash : L.depthOf(Math.floor(p.x/L.CS),Math.floor(p.z/L.CS))<3 ? 0 : null;
    }
    function clearEncounters() {
      motion.clear(); contacts.clear();
      active=eligible=past=cues=matches=visuals=breaks=0;
      last=-1; next=90; previous=territory=landing=current=event=lastChunk=null;
      atFlight=heardReplay=candidate=false;
      L.figureClear(2);
    }
    function supported(p) {
      if (p.revision==null || revision(p)!==p.revision || !L.loadedSupport(p) || !body.headroomOK(p.x,p.z,p.y)) return false;
      const [x,z]=body.resolveCircle(p.x,p.z,p.y);
      return Math.hypot(x-p.x,z-p.z)<.01;
    }
    function traceSupported(path) {
      for(let i=0;i<path.length;i++) {
        const b=path[i], a=path[i-1];
        if (!supported(b)) return false;
        if (!a) continue;
        const d=distance(a,b);
        if (a.segment!==b.segment || b.t<=a.t || b.t-a.t>.25 || d>.85 || a.storey!==b.storey) return false;
        for(let j=1,n=Math.ceil(d/.09);j<n;j++) {
          const u=j/n, p={x:a.x+(b.x-a.x)*u,y:a.y+(b.y-a.y)*u,z:a.z+(b.z-a.z)*u,storey:a.storey};
          p.revision=idAt(p)===idAt(a)?a.revision:b.revision;
          if (!supported(p)) return false;
        }
      }
      return !!path.length;
    }
    function recordCrossing(r,gait,res,dt,moved) {
      if (!enabled() || r.intro) return;
      const y=r.ey-r.eyeH;
      if (r.air || res.jumped || r.climb || r.crouch) {breaks++;current=null;candidate=false;return;}
      if (!(moved>.001)) return;
      if (current && distance(current,r)>Math.max(.8,dt*4)) clearEncounters();
      const sup=L.supportAt(r.x,r.z,y);
      if (sup.solid || Math.abs(sup.floorY-y)>.05) {breaks++;current=null;return;}
      active+=dt;
      const p={x:r.x,z:r.z,y,storey:sup.storey,yaw:r.yaw,phase:gait.phase,side:gait.out.step,
        t:active,segment:breaks};
      p.revision=revision(p);
      if (p.revision==null) {breaks++;current=null;return;}
      current=p;
      if (active-last>=.1) {motion.push(p);last=active;}
      if (!p.side) return;
      contacts.push(p);
      if (landing && (active>=landing.expires || !r.audio?.running() || !supported(landing.p) ||
          (landing.route && (revision(landing.route)!==landing.route.revision ||
            (idAt(p)!==idAt(landing.route) && idAt(p)!==idAt(landing.p)))))) landing=null;
      if (landing && idAt(p)===idAt(landing.p) && Math.floor(p.x)===Math.floor(landing.p.x) &&
          Math.floor(p.z)===Math.floor(landing.p.z) && p.revision===landing.p.revision && supported(p)) {
        matches++; landing=null;
      }
      const region=st.Q?.regions.get(idAt(p));
      const place=region?.territory?.id || region?.cluster.id;
      // A hall mouth can be too far from the opening to hear the landing.
      // Reaching the actual foot of a verified flight is a distinct crossing.
      const foot=region && Storeys.connectorAt(region.cx,region.cz,L.seed()) && flightAt(p);
      const entering=!!foot && !atFlight;
      atFlight=!!foot;
      if (place && (idAt(p)!==lastChunk || entering)) {
        lastChunk=idAt(p);
        territory=place;
        if (active>=next && place!==previous && !event && !landing) {
          candidate=win.Arch.hash(++eligible,0,0xecc0,L.seed())%8===0;
        }
      }
    }
    function play(p) {
      const audio=st.roam.audio;
      if (!audio?.running() || !supported(p)) return false;
      const path=L.acousticPath(current,p);
      if (!path || path.distance<3) return false;
      const o=path.panOrigin, f=L.lampFieldAt(p.x,p.z,p.y+1.5);
      const pan=.8*Math.sin(Math.atan2(o.x-current.x,o.z-current.z)-current.yaw*Math.PI/180);
      return audio.far(f.vari,f.ceilH,pan,Math.min(.5,1.6/path.distance)*path.transmission,path.lowpass);
    }
    function flightAt(listener) {
      const cx=Math.floor(listener.x/L.CS)+listener.storey*Storeys.STOREY_SPAN, cz=Math.floor(listener.z/L.CS);
      for (const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        const r=st.Q.regions.get(`${cx+dx},${cz+dz}`);
        if (!r?.measured || r.biome?.family!=='approach-hall') continue;
        const wing=st.Q.layout(r)?.biome;
        if (!wing?.upperRoute || wing.connector[0]!==cx || wing.connector[1]!==cz) continue;
        const point=([x,z,rise])=>{
          const y=listener.storey*Storeys.STOREY_H+rise;
          const p={x:Storeys.physCx(r.cx)*L.CS+x,z:r.cz*L.CS+z,y,storey:Storeys.storeyFromY(y)};
          p.revision=revision(p);
          return p;
        };
        const p=point(wing.upperRoute.at(-1)), route=point(wing.upperRoute.at(-2));
        if (distance(route,listener)<1.6 && supported(route)) return {p,route};
      }
      return null;
    }
    function future() {
      const flight=flightAt(current);
      if (!flight || !play(flight.p)) return false;
      landing={...flight,expires:active+90};
      cues++;
      return true;
    }
    function exposed(p) {
      const [x,y,z]=cam.eye, dx=p.x-x, dz=p.z-z;
      const yaw=cam.yaw*Math.PI/180, depth=dx*Math.sin(yaw)+dz*Math.cos(yaw);
      const width=st.view.w/(2*st.view.f);
      if (depth<-.5 || Math.abs(dx*Math.cos(yaw)-dz*Math.sin(yaw))>depth*width+.6) return false;
      for (const h of [.15,.85,1.65]) if (L.airLeg({x,y,z},{x:p.x,y:p.y+h,z:p.z})) return true;
      return false;
    }
    function beginVisual(now) {
      const fig=win.Figure;
      if (!fig?.TRACE || !L.figureAvailable(2,fig.TRACE.shapes.length)) return false;
      let path=[];
      for (let i=motion.size-1;i>=0;i--) {
        const p=motion.at(i);
        if (distance(p,current)<18 || distance(p,current)>L.MAX_DIST-1 || !supported(p)) {path=[];continue;}
        if (path.length && p.segment!==path[0].segment) path=[];
        if (!path.length && exposed(p)) continue;
        path.push(p);
        if (path.length>42) path.shift();
        if (path.length<10 || distance(path[0],p)<2 || exposed(p) || exposed(path[0])) continue;
        if (!path.some(exposed) || !traceSupported(path)) continue;
        const steps=[];
        for (let j=contacts.size-1;j>=0;j--) {
          const c=contacts.at(j);
          if (c.t>=path[0].t && c.t<=p.t && c.segment===p.segment) steps.push(c);
        }
        if (steps.length<2) continue;
        event={path,steps,start:now,body:{}};
        visuals++;
        return true;
      }
      return false;
    }
    function advanceEncounter(now) {
      if (landing && (!st.roam?.audio?.running() || active>=landing.expires || !supported(landing.p))) landing=null;
      if (!event) return;
      const {path,start,steps}=event, end=path.at(-1), t=path[0].t+(now-start)/1000;
      if (!enabled() || !current || t>=end.t || !traceSupported(path) ||
          path.some(p=>distance(p,st.roam)<18) || exposed(end)) {
        L.figureClear(2);event=null;return;
      }
      let i=1;
      while (path[i].t<t) i++;
      const a=path[i-1], b=path[i], u=(t-a.t)/(b.t-a.t);
      const mix=(v,w)=>v+(w-v)*u;
      const yaw=a.yaw+(((b.yaw-a.yaw+540)%360)-180)*u;
      let phase=mix(a.phase,b.phase);
      const j=steps.findIndex(c=>c.t>=t);
      if (j>0) {
        const l=steps[j-1], r=steps[j];
        phase=Math.floor(l.phase/Math.PI)*Math.PI+Math.PI*(t-l.t)/(r.t-l.t);
      }
      const fig=win.Figure;
      L.figureSet(2,fig.place(fig.TRACE,mix(a.x,b.x),mix(a.y,b.y),mix(a.z,b.z),yaw,event.body,fig.tracePose(phase)));
    }
    Object.assign(S,{advanceEncounter,encounterBusy:()=>!!event});
    function considerEncounter(now,observation) {
      if (!enabled() || !candidate || !current || !observation) return;
      candidate=false;
      if (event || landing || active<next || territory===previous || !supported(current)) return;
      let success=false;
      if (heardReplay) success=beginVisual(now);
      if (!success && st.roam.audio?.running()) {
        success=future();
        for(let i=contacts.size-1;!success && i>0;i--) {
          const p=contacts.at(i);
          if (active-p.t>=3 && play(p)) {heardReplay=true;past++;success=true;}
        }
      }
      if (success) {next=active+90;previous=territory;}
    }
    const encounterStats=()=>({active,eligible,territory,heardReplay,past,cues,matches,visuals,
      playing:!!event,pending:!!landing,samples:motion.size,contacts:contacts.size,running:!!st.roam?.audio?.running()});
    Object.assign(S,{recordCrossing,clearEncounters,considerEncounter,encounterStats,traceSupported});
  }

  function install(S) {
    const state = S.st;
    const {
      root, L, Gait, Body, canvas, stopPrewarm, prewarmNear, status, rchip, roamBtns, touchPad, camOverlay,
      camMode, camCounter, camCaption, camFlicker, camGrain, roamBar, roamHudBtn, roamMuteBtn, roamVhsBtn,
      reducedMotion, coarse, bench, DEG, clamp, wrap, smooth, lerp, lerpAngle,
      layout, stopScroll, look, cam, shot, gait, gaitIn, roamFx, shown, requestFrame,
      scheduleStill, dismissNotice, notice, stepStill, setAuto, resetShotCss, setMode,
    } = S;
    let toggleCrumbs, toggleSketch, syncSettings, showSketch, syncPhone;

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
      const f = L.lampFieldAt(x, z, y);
      if (state.roam.audio) state.roam.audio.update(f, cx, cz);
      state.lastField = f;
      const st = state.Q ? state.Q.stats(cx + ',' + cz) : null;
      vhs.recall = (st && st.recallLoss) || 0;
      vhs.wear = f.depth <= 2 ? 0.08 : Math.min(0.85, 0.2 + 0.09 * (f.depth - 3) + 0.06 * vhs.recall);
      if (vhs.depth <= 2 && f.depth >= 3 && !reducedMotion()) { vhs.roll = 6; vhs.rollAge = 0; }
      vhs.depth = f.depth;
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
        yawRate: bench || resting ? 0 : vhs.yawRate || 0, kf: state.view.kf,
        still: reducedMotion(),
        roll: bench || resting ? 0 : vhs.roll, rollAge: vhs.rollAge,
        x0, x1: T.w - x0,
      };
    }

    // One moving frame of tape: the operator's turn rate, auto-gain, the running counter and
    // the odd tracking error, likelier as the tape wears.
    function tapeFrame(t0) {
      // A gap over 100 ms is a resume after a stop or pause: no turn rate and no tape time for it.
      const gap = t0 - vhs.lastT, resumed = !(gap < 100);
      vhs.yawRate = resumed || Number.isNaN(vhs.lastYaw) ? 0 : wrap(cam.yaw - vhs.lastYaw) / Math.max(0.016, gap / 1000);
      const mean = window.VHS.apply(state.fast, vhsParams(state.fast, false));
      if (!bench && !reducedMotion()) vhs.gain += (clamp(0.32 / Math.max(0.05, mean), 0.8, 1.15) - vhs.gain) * 0.12;
      vhs.frame++;
      if (!resumed) vhs.tapeMs += gap;
      vhs.lastYaw = cam.yaw; vhs.lastT = t0;
      if (vhs.roll > 0) { vhs.roll--; vhs.rollAge++; }
      else if (!reducedMotion() && !bench && hashN(vhs.frame, 0x7ac, L.seed()) / 4294967296 < 0.002 + 0.012 * vhs.wear) {
        vhs.roll = 4 + (hashN(vhs.frame, 0x7ad, L.seed()) & 3); vhs.rollAge = 0;
      }
      showCounter();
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
      state.roam.audio.echo(state.lastField.vari, state.lastField.ceilH, (hashN(stopCount, 0xec5, L.seed()) & 1) ? 0.6 : -0.6);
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
      S.clearEncounters();
      root.classList.toggle('noclip', on);
      const r = state.roam;
      if (r) {
        held.delete('Space');
        Gait.reset(gait);
        r.vx = r.vz = r.vy = 0; r.intro = null; r.climb = false;
        if (on) { r.crouch = 0; r.eyeH = Body.STAND_EYE; r.air = false; }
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
      const c = held.has('KeyC');
      if (state.noclip) return held.size > 0 || stick.f !== 0 || stick.s !== 0 || !!r.intro;
      return held.size > (c ? 1 : 0) || stick.f !== 0 || stick.s !== 0 || jumpQueued || !!r.intro ||
        Math.abs(r.vx) + Math.abs(r.vz) > 0.02 ||
        r.vy !== 0 || r.air || !Gait.settled(gait) ||
        (c ? r.crouch < 1 : r.crouch > 0 && body.headroomOK(r.x, r.z, r.ey - r.eyeH));
    }

    // The body (level0/feel/body.js): stairs, ramps, ladders, chutes, falls, jumps and crouching
    // against the stacked building, the same code tools/level0/walk-check.js drives.
    const Storeys = window.Arch && window.Arch.level0 && window.Arch.level0.connectorAt ? window.Arch.level0 : null;
    const body = Body.world(L, Storeys);
    crossings(S,body,Storeys);
    S.validSavedPose = p => {
      L.focus(p.x,p.z,p.y+Body.STAND_EYE);
      const sup = L.supportAt(p.x,p.z,p.y), at = body.place({},p.x,p.z,p.y);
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
    // flips up and down, haptics allows short vibrations on phones that have them.
    const aim = { speed: 1, invert: false, haptics: true };
    const buzz = (ms) => { if (aim.haptics && touchUi && navigator.vibrate) navigator.vibrate(ms); };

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
      S.clearEncounters?.('jump');
      if (!state.roam) startRoam(false);
      if (!state.roam) return null;      // Still mode, or before the first still
      held.clear();
      Gait.reset(gait);
      state.stepsAtStop = 0;
      const fy0 = y !== undefined ? +y : 0;
      L.focus(+x, +z, fy0 + L.EYE);
      jumpQueued = false;
      body.place(state.roam, +x, +z, fy0);
      Object.assign(state.roam, { yaw: wrap(+yaw || 0), pitch: clamp(+pitch || 0, -60, 60), intro: null });
      requestFrame();
      return { x: state.roam.x, z: state.roam.z, ey: state.roam.ey, yaw: state.roam.yaw, pitch: state.roam.pitch };
    }

    // ?near=atrium (or atrium3, skywalk, cantilever, tallhall, pitgrid, shaft, mezzanine, overlook,
    // stairs, ramp, ladder, drop, pits, chute; bare ?near for any) opens straight into free roam
    // at the nearest matching multi-storey structure.
    function roamNear(arg) {
      if (!Storeys) return null;
      const [rawKind, nth] = String(arg).split(':'), want = Math.max(1, Number(nth) || 1);
      const want3 = rawKind === 'atrium3';
      const wantVariant = rawKind === 'skywalk' || rawKind === 'cantilever' || rawKind === 'tallhall' ? rawKind : '';
      const kind = rawKind === 'pits' ? 'pitgrid' : (want3 || wantVariant) ? 'atrium' : rawKind;
      const ccx = Math.floor(cam.eye[0] / L.CS), ccz = Math.floor(cam.eye[2] / L.CS), found = [];
      for (let r = 0; r <= 64 && found.length < want; r++) {
        const ring = [];
        for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const s = Storeys.connectorAt(ccx + dx, ccz + dz, L.seed());
          if (!s || !s.view) continue;
          if (want3 && s.stories < 3) continue;
          if (wantVariant && s.variant !== wantVariant) continue;
          // For drops/chutes/pitgrids start on the upper storey looking down; for atriums/shafts/mezzanines/overlooks/stairs/ladders any level works (prefer lower approach on level 0).
          if ((s.kind === 'drop' || s.kind === 'chute' || s.kind === 'pitgrid') && s.level !== s.stories - 1) continue;
          if (!kind || kind === 'any' || s.kind === kind) {
            ring.push([dx * dx + dz * dz + (s.level === 0 ? 0 : 0.25), ccx + dx, ccz + dz, s]);
          }
        }
        ring.sort((a, b) => a[0] - b[0]);
        found.push(...ring);
      }
      const hit = found[want - 1];
      if (!hit) return null;
      const [, cx, cz, s] = hit;
      return roamTo(cx * L.CS + s.view.x, cz * L.CS + s.view.z, s.view.yaw, s.view.pitch, s.view.y);
    }
    const nearArg = new URLSearchParams(location.search).get('near');
    if (nearArg !== null) S.firstStill = () => roamNear(nearArg);

    function stepRoam(dt) {
      if ((held.size || stick.id >= 0) && camCaption && !camCaption.hidden) hideRoamHint();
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
      if (state.noclip) { stepNoclip(r, dt); return; }
      const x0 = r.x, z0 = r.z;
      const res = body.step(r, bodyIn, dt);
      const yr = r.yaw * DEG, sy = Math.sin(yr), cy = Math.cos(yr);
      const dx = r.x - x0, dz = r.z - z0;
      gaitIn.dt = dt;
      gaitIn.moved = Math.min(Math.hypot(dx, dz), Math.hypot(r.vx, r.vz) * dt);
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
      S.recordCrossing(r,gait,res,dt,gaitIn.moved);
      if (r.audio && (gait.out.step || res.jumped || res.impact > 1.2)) {
        const fl = L.lampFieldAt(r.x, r.z, r.ey);
        // The push-off of a jump is a footfall of its own.
        if (gait.out.step || res.jumped) r.audio.step(fl.vari, fl.ceilH, gait.run > 0.5 || res.jumped, gait.out.step || 1, fl.finish);
        if (res.impact > 1.2) r.audio.land(Math.min(1, res.impact / 5), fl.vari, fl.ceilH);
      }
      if (res.impact > 1.2) buzz(Math.round(8 + Math.min(1, res.impact / 5) * 14));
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

    function syncRoamUi() {
      root.classList.toggle('roaming', !!state.roam);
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
      syncPhone();
    }

    function startRoam(sound = true) {
      if (state.mode !== 'world' || state.roam || !state.baked) return;
      if (state.auto) setAuto(false);
      state.blend = null;
      Gait.reset(gait);
      state.stepsAtStop = 0;
      echoArmed = true;
      lastAudioX = lastAudioZ = lastAudioCx = lastAudioCz = NaN;
      lastWalkT = 0;
      // A fresh take: the counter keeps running for the session; starting deep is no splice.
      vhs.frame = 0; vhs.roll = 0; vhs.lastYaw = NaN; vhs.shownSec = -1;
      vhs.depth = L.lampFieldAt(cam.eye[0], cam.eye[2], cam.eye[1]).depth;
      if (camMode) camMode.textContent = 'PLAY \u25B8';
      showCounter();
      setRoamHud(false);
      state.roam = {
        x: cam.eye[0], z: cam.eye[2], ey: cam.eye[1], yaw: cam.yaw, pitch: cam.pitch, vx: 0, vz: 0, vy: 0, segOverlap: 0,
        eyeH: Body.STAND_EYE, crouch: 0, air: false, climb: false, intro: null,
      };
      jumpQueued = false;
      state.roam.audio = sound ? window.BackroomsAudio : null;
      if (state.roam.audio && state.visible) state.roam.audio.start(); // Keep Web Audio inside the entry gesture.
      const saved = state.savedPose;
      state.savedPose = null;
      if (saved && sound && S.validSavedPose(saved)) {
        body.place(state.roam,saved.x,saved.z,saved.y);
        Object.assign(state.roam,{yaw:saved.yaw,pitch:saved.pitch});
      } else state.roam.intro = roamIntro(state.roam);
      if (state.roam.intro && reducedMotion()) stepIntro();
      look.yaw = look.pitch = 0;
      // The window the player will walk into must already have plans, preview light and bakes;
      // queue it before the first frame so the entry focus is a copy (see prewarmStep).
      state.prewarmKey = '';
      prewarmNear();
      syncRoamUi();
      syncField(state.roam.x, state.roam.z);
      if (!state.grainBuilt && roamFx() && camGrain) buildGrain();
      // A one-shot arrival fade must not replay when the still hands the canvas back.
      canvas.classList.remove('arrive');
      if (state.fastCanvas) state.fastCanvas.classList.remove('arrive');
      if (sound) canvas.focus({ preventScroll: true });
      if (!roamHinted) {
        roamHinted = true;
        const movementHint = touchUi
          ? 'Left thumb walks, push past the ring to hurry, hold it far forward to auto-run · drag the right side or Jump/Crouch to look · Tour to leave.'
          : 'W A S D to walk · Shift to hurry · Space to jump · C to crouch · H for lab HUD · M to mute · V for VHS · Esc for tour.';
        const toolsHint = touchUi ? ' Tap the map to unfold it · HUD has the settings: look speed, tilt to look, noclip.'
          : ' B drops breadcrumbs · P shows the sketch map · N for noclip · H for settings.';
        const text = movementHint + toolsHint;
        // Announced through the status region, shown as a caption until the first step.
        clearTimeout(notice.t);
        status.textContent = text;
        status.dataset.kind = 'roam-hint';
        status.hidden = false;
        // The caption shows only the keys; the status region keeps the full text.
        if (camCaption) { camCaption.textContent = movementHint; camCaption.hidden = false; }
      }
      requestFrame();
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
      state.diagnosticPose = false;
      S.clearEncounters?.('exit');
      stopPrewarm();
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
      const from = { x: state.roam.x, z: state.roam.z, ey: state.roam.ey, yaw: state.roam.yaw, pitch: state.roam.pitch };
      let best = null, bestD = Infinity, any = null, anyD = Infinity;
      for (const st of state.stops) {
        if (st.loop) continue;
        const d = Math.hypot(st.x - from.x, st.z - from.z);
        if (d < anyD) { anyD = d; any = st; }
        if (d < bestD && L.visible(from.x, from.z, st.x, st.z)) { bestD = d; best = st; }
      }
      state.roam = null;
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
          else if (e.code === 'KeyB') toggleCrumbs();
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
      // Far forward and held there: latch auto-run (a short buzz says so).
      const ahead = stick.fast && -dy > d * 0.9;
      if (!ahead) stick.farAt = 0;
      else if (!stick.farAt) stick.farAt = performance.now();
      else if (!stick.lock && performance.now() - stick.farAt > LOCK_MS) { stick.lock = true; buzz(20); }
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
      buzz(8);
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
      buzz(6);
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
      keyStep, turn, startRoam, buildGrain, exitRoam, roamTo, setVhs, setNoclip, setRoamHud, aim, buzz,
    });
    return function link() {
      ({ toggleCrumbs, toggleSketch, syncSettings, showSketch, syncPhone } = S);
    };
  }
  (win.WorldParts || (win.WorldParts = {}))['09-roam'] = install;
})(window);
