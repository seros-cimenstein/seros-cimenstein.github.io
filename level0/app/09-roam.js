/* Free-roam movement, controls, sound and camcorder effects. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const {
      root, L, Gait, canvas, stopPrewarm, prewarmNear, status, rchip, roamBtns, dpad, camOverlay, camMode,
      camCounter, camCaption, camFlicker, camGrain, roamBar, roamHudBtn, roamMuteBtn, tapeHud, tapeToggle,
      tapePanel, reducedMotion, coarse, bench, DEG, clamp, wrap, smooth, lerp, lerpAngle, layout, stopScroll,
      look, cam, shot, gait, gaitIn, roamFx, shown, clearTape, setTapeOpen, requestFrame,
      dismissNotice, notice, stepStill, setAuto, resetShotCss,
    } = S;

    const hashN = (a, b, c) => {
      let h = (a * 374761393 + b * 668265263 + c * 2246822519) >>> 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
      return (h ^ (h >>> 16)) >>> 0;
    };

    /* ---------- Free roam (Walk mode only) ---------- */
    // W/S forward and back, A/D strafe, Shift to hurry; arrows, drag or pointer lock to look.
    // The eye stays at 1.6 m and a 0.3 m body collides with the floor-plan grid. Scrolling,
    // R, Esc or "Back to tour" rejoins the tour at the nearest stop the camera can see.
    const held = new Set();
    let roamFast = false, roamHinted = false;
    let roamHud = false;
    let lastAudioX = NaN, lastAudioZ = NaN, lastAudioCx = NaN, lastAudioCz = NaN;
    const MOVE_KEYS = { KeyW: 1, KeyA: 1, KeyS: 1, KeyD: 1 };
    // Clark's tape: the camcorder state behind the VHS pass (vhs.js) and the OSD.
    const vhs = { frame: 0, wear: 0.08, gain: 1, roll: 0, rollAge: 0, lastYaw: NaN, lastT: 0, yawRate: 0,
      tapeMs: 0, shownSec: -1, depth: 0, recall: 0 };
    state.lastField = null;
    state.stepsAtStop = 0;
    let stopCount = 0, lastEchoMs = -Infinity, echoArmed = true, restAt = 0;

    // The field under the body, at most every 0.25 m or on a chunk change: it drives the hum,
    // the tape's wear (depth and recall) and the splice on leaving the CV behind.
    function syncField(x, z) {
      const cx = Math.floor(x / L.CS), cz = Math.floor(z / L.CS);
      if (cx === lastAudioCx && cz === lastAudioCz) {
        const dx = x - lastAudioX, dz = z - lastAudioZ;
        if (dx * dx + dz * dz <= 0.25 * 0.25) return;
      }
      lastAudioX = x; lastAudioZ = z; lastAudioCx = cx; lastAudioCz = cz;
      const f = L.lampFieldAt(x, z);
      if (state.roam.audio) state.roam.audio.update(f, cx, cz);
      const st = state.Q ? state.Q.stats(cx + ',' + cz) : null;
      vhs.recall = (st && st.recallLoss) || 0;
      vhs.wear = f.depth <= 2 ? 0.08 : Math.min(0.85, 0.2 + 0.09 * (f.depth - 3) + 0.06 * vhs.recall);
      if (vhs.depth <= 2 && f.depth >= 3 && !reducedMotion()) { vhs.roll = 6; vhs.rollAge = 0; }
      vhs.depth = f.depth;
      state.lastField = f;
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

    // Pillarbox columns of a target: the roam image is 4:3 inside the wider canvas. A resting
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
      setCamMode('PLAY \u25B8');
      showCounter();
    }

    function showCounter() {
      const s = Math.floor(vhs.tapeMs / 1000);
      if (s === vhs.shownSec || !camCounter) return;
      vhs.shownSec = s;
      const m = Math.floor(s / 60) % 60, sec = s % 60;
      camCounter.textContent = Math.floor(s / 3600) + ':' + (m < 10 ? '0' : '') + m + ':' + (sec < 10 ? '0' : '') + sec;
    }

    function setCamMode(text) {
      if (camMode && camMode.textContent !== text) camMode.textContent = text;
    }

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
      else if (vhs.tapeMs - lastEchoMs < 30000 || hashN(++stopCount, 0xec4, L.seed()) % 3 !== 0) return;
      lastEchoMs = vhs.tapeMs;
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

    // Moving until the body has settled too: the nod after a stop and a landing play out.
    function roamMoving() {
      return !!state.roam && (held.size > 0 || !!state.roam.intro || Math.abs(state.roam.vx) + Math.abs(state.roam.vz) > 0.02 ||
        state.roam.vy !== 0 || !Gait.settled(gait));
    }

    // The body needs 1.7 m of headroom at its footprint and cannot climb more than 0.35 m in a
    // step or 0.6 m/m on a continuous plane (the same cap the generator's walkability uses).
    const BODY_H = 1.7, STEP_UP = 0.35, WALK_GRADE = 0.6, BODY_R = 0.3;
    const floorAt = (x, z) => L.floorAt(x, z);
    const blocked = (i, j) => L.isSolid(i, j) || L.heightAt(i + 0.5, j + 0.5) < BODY_H;
    // Headroom over the 0.3 m footprint, not only at the body centre. Points inside a wall
    // are ignored (the wall already blocks, and a solid cell's height fields say nothing).
    function headroomOK(x, z) {
      for (const [dx, dz] of [[0, 0], [BODY_R, 0], [-BODY_R, 0], [0, BODY_R], [0, -BODY_R]]) {
        const px = x + dx, pz = z + dz;
        if (L.isSolid(Math.floor(px), Math.floor(pz))) continue;
        if (L.heightAt(px, pz) < BODY_H) return false;
      }
      return true;
    }

    // Free floor ahead of (x, z) along heading yaw, in metres (0.05 m steps, capped).
    function clearAhead(x, z, yaw, max) {
      const dx = Math.sin(yaw * DEG), dz = Math.cos(yaw * DEG);
      let d = 0;
      while (d < max && !blocked(Math.floor(x + dx * d), Math.floor(z + dz * d))) d += 0.05;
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

    /* ---------- Storeys ---------- */
    // Level 0 has storeys above and below (shared/arch.js connectorAt). A ramp hall, a stair, a
    // ladder room or a pit room is built cell for cell the same in two storeys, and the walk
    // moves from one to the other inside it, out of sight of either storey's doorways, so the
    // frame before and after the move is the same picture.
    const Storeys = window.Arch && window.Arch.level0 && window.Arch.level0.connectorAt ? window.Arch.level0 : null;
    const CLIMB = 0.9;   // m/s on a ladder
    function connectorHere(x, z) {
      if (!Storeys) return null;
      const cx = Math.floor(x / L.CS), cz = Math.floor(z / L.CS);
      const s = Storeys.connectorAt(cx, cz, L.seed());
      if (!s) return null;
      const lx = x - cx * L.CS, lz = z - cz * L.CS;
      return { s, lx, lz, role: s.role[Math.floor(lz) * L.CS + Math.floor(lx)] };
    }
    // In a ladder room and in front of its ladder: the ladder's normal (room to the hole), the
    // distance to its wall, the offset along the wall from its centre, and the floors at its foot
    // and at its head.
    function ladderHere(x, z) {
      const h = connectorHere(x, z);
      if (!h || !h.s.ladder || h.role !== 2) return null;
      const { nx, nz, u } = h.s.ladder;
      const face = u - h.s.local(h.lx, h.lz)[0];
      const along = (h.lx - h.s.ladder.x) * -nz + (h.lz - h.s.ladder.z) * nx;
      if (Math.abs(along) > 0.6 || face > 0.8) return null;
      return { nx, nz, face, along, bottom: floorAt(x, z), top: floorAt(x + nx * (face + 0.3), z + nz * (face + 0.3)) };
    }
    // The move into the other storey: along the chunk x axis by a storey span, and the eye by
    // a storey's height. A fall into a pit glitches the tape on the way down.
    function crossStorey() {
      const h = connectorHere(state.roam.x, state.roam.z);
      if (!h || !h.role) return;
      const { s } = h, sw = s.sw, upper = s.map === 1;
      let go = false;
      if (sw.type === 'line' && h.role === 4) {
        const d = (s.local(h.lx, h.lz)[sw.axis] - sw.at) * sw.dir;
        go = upper ? d > 0.15 : d < -0.15;
      } else if (sw.type === 'height' && h.role === 2) {
        go = upper ? state.roam.ey < sw.at - 0.15 : state.roam.ey > sw.at + 0.15;
      } else if (sw.type === 'fall' && h.role === 3 && upper) go = state.roam.ey < sw.at;
      if (!go) return;
      state.roam.x += s.dcx * L.CS;
      state.roam.ey += s.dy;
      if (sw.type === 'fall' && !reducedMotion()) { vhs.roll = 7; vhs.rollAge = 0; }
      // The twin was prewarmed while the walk was in the connector; if its light is not ready
      // yet, finish it now rather than show a frame of provisional light.
      const cx = Math.floor(state.roam.x / L.CS), cz = Math.floor(state.roam.z / L.CS);
      if (!L.isBaked(cx, cz)) L.prebakeStep(cx, cz, 1000);
    }

    // Free roam with the body put at (x, z), world metres, an open cell; yaw and pitch in degrees.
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

    // ?near=ladder (or stairs, ramp, pits; bare ?near for any kind) opens the walk at the
    // nearest such connector of the tour's storey, standing where it is first seen; ladder:3
    // takes the third nearest. Rings of modules outwards from the camera, nearest first.
    function roamNear(arg) {
      if (!Storeys) return null;
      const [kind, nth] = String(arg).split(':'), want = Math.max(1, Number(nth) || 1);
      const ccx = Math.floor(cam.eye[0] / L.CS), ccz = Math.floor(cam.eye[2] / L.CS), found = [];
      for (let r = 0; r <= 64 && found.length < want; r++) {
        const ring = [];
        for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const s = Storeys.connectorAt(ccx + dx, ccz + dz, L.seed());
          if (s && s.view && (!kind || kind === 'any' || s.kind === kind)) ring.push([dx * dx + dz * dz, ccx + dx, ccz + dz, s]);
        }
        ring.sort((a, b) => a[0] - b[0]);
        found.push(...ring);
      }
      const hit = found[want - 1];
      if (!hit) return null;
      const [, cx, cz, s] = hit;
      return roamTo(cx * L.CS + s.view.x, cz * L.CS + s.view.z, s.view.yaw, s.view.pitch);
    }
    const nearArg = new URLSearchParams(location.search).get('near');
    if (nearArg !== null) S.firstStill = () => roamNear(nearArg);

    function stepRoam(dt) {
      if (held.size && camCaption && !camCaption.hidden) hideRoamHint();
      // The opening glide plays out; a fresh key press cuts it (keydown, dpad).
      if (state.roam.intro) { stepIntro(); return; }
      // The loop sleeps at rest, so the body is told how long it stood (a fresh walk re-phases).
      if (restAt) { gait.idle += (performance.now() - restAt) / 1000; restAt = 0; }
      const f = (held.has('KeyW') ? 1 : 0) - (held.has('KeyS') ? 1 : 0);
      const s = (held.has('KeyD') ? 1 : 0) - (held.has('KeyA') ? 1 : 0);
      const n = f && s ? Math.SQRT1_2 : 1;
      const speed = (roamFast ? 3.2 : 1.6) * n;
      const yr = state.roam.yaw * DEG, sy = Math.sin(yr), cy = Math.cos(yr);
      // Forward is (sin yaw, cos yaw); right is (cos yaw, −sin yaw), the camera's x axis.
      const tx = (sy * f + cy * s) * speed, tz = (cy * f - sy * s) * speed;
      const k = Math.min(1, dt * 10);
      state.roam.vx += (tx - state.roam.vx) * k;
      state.roam.vz += (tz - state.roam.vz) * k;
      if (!held.size && Math.abs(state.roam.vx) + Math.abs(state.roam.vz) < 0.02) state.roam.vx = state.roam.vz = 0;
      const x0 = state.roam.x, z0 = state.roam.z, feet = state.roam.ey - L.EYE;
      // On a ladder the push towards it climbs and the push away climbs down; at its head the
      // push towards it steps off onto the floor above, at its foot the push away walks off.
      let mvx = state.roam.vx, mvz = state.roam.vz, climb = 0;
      const lad = ladderHere(x0, z0);
      if (lad) {
        const vn = mvx * lad.nx + mvz * lad.nz, atTop = feet >= lad.top - 0.02 && vn > 0;
        if (!state.roam.climb && vn > 0.1 && !atTop && feet < lad.top - 0.3) state.roam.climb = true;
        if (state.roam.climb && feet <= lad.bottom + 0.01 && vn <= 0) state.roam.climb = false;
        if (state.roam.climb) {
          climb = clamp(vn / 1.6, -1, 1) * CLIMB;
          if (!atTop) { mvx -= vn * lad.nx; mvz -= vn * lad.nz; }
        }
      } else state.roam.climb = false;
      if (mvx || mvz) {
        // Move, then push the body out of any wall it overlaps. The body is a 0.3 m circle,
        // so it slides along walls and round corners instead of snagging on them.
        const p = resolveCircle(state.roam.x + mvx * dt, state.roam.z + mvz * dt);
        // A step higher than 0.35 m is a wall, not a stair, and a continuous ramp is only
        // climbable up to 0.6 m/m; a steeper plane is a wall even though its cells are open.
        // The body also needs 1.7 m of headroom over its footprint at the new position, and a
        // leaning wall it cannot be pushed clear of (its full ankle..head sweep) vetoes the move
        // instead of letting the body tunnel through the overhang. On a ladder the rise counts
        // from the feet.
        const rise = floorAt(p[0], p[1]) - (state.roam.climb ? feet : floorAt(state.roam.x, state.roam.z));
        const climbable = rise <= STEP_UP && !(rise > 0.02 && L.floorSlope(p[0], p[1]) > WALK_GRADE);
        const fits = headroomOK(p[0], p[1]) || !headroomOK(state.roam.x, state.roam.z);
        if (climbable && fits && (!p[2] || state.roam.segOverlap)) {
          // Walking over the head of a ladder takes hold of it instead of dropping down the shaft.
          const into = !state.roam.climb && ladderHere(p[0], p[1]);
          if (into && feet > into.bottom + STEP_UP && mvx * into.nx + mvz * into.nz < 0) state.roam.climb = true;
          state.roam.x = p[0]; state.roam.z = p[1];
          state.roam.segOverlap = p[2];
        }
      }
      let impact = 0;
      if (state.roam.climb) {
        const on = ladderHere(state.roam.x, state.roam.z);
        state.roam.vy = 0;
        if (on) {
          state.roam.ey = clamp(state.roam.ey + climb * dt, on.bottom + L.EYE, on.top + L.EYE);
          // On the rungs the body hangs square to the ladder: centred on it and half a metre off
          // its wall, clear of the rails; at the head it is free to step off.
          const e = Math.min(1, dt * 6), feetNow = state.roam.ey - L.EYE;
          const df = feetNow < on.top - 0.05 ? on.face - 0.5 : 0;
          state.roam.x += (on.nx * df + on.nz * on.along) * e;
          state.roam.z += (on.nz * df - on.nx * on.along) * e;
        } else state.roam.climb = false;   // stepped off at the head (or the side: then a fall)
      } else {
        // The eye rides the floor plane. A drop deeper than a step is a fall: gravity, then a
        // landing exactly on the floor; a ramp is followed by the easing so it stays smooth.
        const target = floorAt(state.roam.x, state.roam.z) + L.EYE;
        // A fall, once started, keeps its speed until the floor: the landing is a real impact.
        if (target < state.roam.ey - 0.3 || (state.roam.vy < 0 && target < state.roam.ey)) {
          state.roam.vy -= 9.8 * dt;
          state.roam.ey += state.roam.vy * dt;
          if (state.roam.ey <= target) { state.roam.ey = target; impact = Math.max(0, -state.roam.vy); state.roam.vy = 0; }
        } else {
          state.roam.vy = 0;
          const ease = target < state.roam.ey ? 12 : 18;
          state.roam.ey += (target - state.roam.ey) * Math.min(1, dt * ease);
          if (Math.abs(target - state.roam.ey) < 0.002) state.roam.ey = target;
        }
      }
      const sx0 = state.roam.x;
      crossStorey();
      const shifted = state.roam.x - sx0;
      // The body walks the distance actually covered: pushing into a wall takes no steps, and
      // the collision's push-out cannot add any.
      const dx = state.roam.x - shifted - x0, dz = state.roam.z - z0;
      gaitIn.dt = dt;
      gaitIn.moved = Math.min(Math.hypot(dx, dz), Math.hypot(state.roam.vx, state.roam.vz) * dt);
      gaitIn.fwd = (dx * sy + dz * cy) / dt;
      gaitIn.lat = (dx * cy - dz * sy) / dt;
      gaitIn.run = roamFast;
      gaitIn.impact = impact;
      gaitIn.motion = roamFx();
      gaitIn.aspect = Math.max(state.view.w / state.view.h, state.view.h / state.view.w);
      Gait.step(gait, gaitIn);
      if (state.roam.audio && (gait.out.step || impact > 1.2)) {
        const fl = L.lampFieldAt(state.roam.x, state.roam.z);
        if (gait.out.step) state.roam.audio.step(fl.vari, fl.ceilH, gait.run > 0.5, gait.out.step);
        if (impact > 1.2) state.roam.audio.land(Math.min(1, impact / 5), fl.vari, fl.ceilH);
      }
    }

    function resolveCircle(x, z) {
      const r = 0.3;
      for (let it = 0; it < 3; it++) {
        let moved = false;
        const cx = Math.floor(x), cz = Math.floor(z);
        for (let j = cz - 1; j <= cz + 1; j++) for (let i = cx - 1; i <= cx + 1; i++) {
          if (!blocked(i, j)) continue;
          const px = x < i ? i : x > i + 1 ? i + 1 : x, pz = z < j ? j : z > j + 1 ? j + 1 : z;
          const dx = x - px, dz = z - pz, d2 = dx * dx + dz * dz;
          if (d2 >= r * r) continue;
          if (d2 > 1e-12) {
            const d = Math.sqrt(d2), push = r - d;
            x += dx / d * push; z += dz / d * push;
          } else {
            // Centre inside the wall cell: leave by the nearest face.
            const l = x - i, rr = i + 1 - x, t = z - j, b = j + 1 - z, m = Math.min(l, rr, t, b);
            if (m === l) x = i - r; else if (m === rr) x = i + 1 + r; else if (m === t) z = j - r; else z = j + 1 + r;
          }
          moved = true;
        }
        if (!moved) break;
      }
      const q = L.segPush(x, z, r);
      // The fittings (a ladder's rails, a handrail) stop a slimmer body: arms and shoulders pass.
      const feet = state.roam ? state.roam.ey - L.EYE : L.floorAt(q[0], q[1]);
      const p = L.propPush(q[0], q[1], 0.12, feet + 0.05, feet + 1.7);
      return [p[0], p[1], q[2]];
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
      dpad.hidden = !(state.roam && (coarse || state.view.w < 760));
      tapeHud.hidden = !state.roam || !state.Q;
      if (tapeHud.hidden) {
        if (tapeHud.contains(document.activeElement)) canvas.focus({ preventScroll: true });
        setTapeOpen(false);
        state.tapeCx = state.tapeCz = 0;
        clearTape();
      }
    }

    function startRoam(sound = true) {
      if (state.mode !== 'world' || state.roam || !state.baked) return;
      if (state.auto) setAuto(false);
      state.blend = null;
      Gait.reset(gait);
      state.stepsAtStop = 0;
      echoArmed = true;
      lastAudioX = lastAudioZ = lastAudioCx = lastAudioCz = NaN;
      // A fresh take: the counter keeps running for the session; starting deep is no splice.
      vhs.frame = 0; vhs.roll = 0; vhs.lastYaw = NaN; vhs.shownSec = -1;
      vhs.depth = L.lampFieldAt(cam.eye[0], cam.eye[2]).depth;
      setRoamHud(false);
      state.roam = { x: cam.eye[0], z: cam.eye[2], ey: cam.eye[1], yaw: cam.yaw, pitch: cam.pitch, vx: 0, vz: 0, vy: 0, segOverlap: 0, intro: null };
      state.roam.audio = sound ? window.BackroomsAudio : null;
      if (state.roam.audio && state.visible) state.roam.audio.start(); // Keep Web Audio inside the entry gesture.
      state.roam.intro = roamIntro(state.roam);
      if (state.roam.intro && reducedMotion()) stepIntro();
      look.yaw = look.pitch = 0;
      // The window the player will walk into must already have plans, preview light and bakes;
      // queue it before the first frame so the entry focus is a copy (see prewarmStep).
      state.prewarmKey = '';
      prewarmNear();
      syncRoamUi();
      syncField(state.roam.x, state.roam.z);
      setCamMode('PLAY \u25B8');
      if (!state.grainBuilt && roamFx() && camGrain) buildGrain();
      // A one-shot arrival fade must not replay when the idle breathing hands the canvas back.
      canvas.classList.remove('arrive');
      if (state.fastCanvas) state.fastCanvas.classList.remove('arrive');
      showCounter();
      if (sound) canvas.focus({ preventScroll: true });
      if (!roamHinted) {
        roamHinted = true;
        const movementHint = coarse || state.view.w < 760
          ? 'Roam: arrows move and step sideways, swipe sideways to turn. Tour returns you to the walk.'
          : 'W A S D to walk · Shift to hurry · H for lab HUD · M to mute · Esc for tour.';
        const recorderHint = coarse || state.view.w < 760 ? ' HUD shows the Field recorder.' : ' T opens the field recorder.';
        const text = movementHint + (state.Q ? recorderHint : '');
        // Announced through the status region, shown as a caption on the tape until the first step.
        clearTimeout(notice.t);
        status.textContent = text;
        status.dataset.kind = 'roam-hint';
        status.hidden = false;
        // The tape shows only the keys; the status region keeps the full text.
        if (camCaption) { camCaption.textContent = movementHint; camCaption.hidden = false; }
      }
      requestFrame();
    }

    // The idle tape's grain: one seeded 96 x 96 grey tile, built on the first roam that shows it
    // and moved by a stepped CSS animation (see .cam-grain).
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
      stopPrewarm();
      held.clear();
      Gait.reset(gait);
      shot.lens = 0; shot.roll = 0; shot.zoom = 1;
      resetShotCss();
      root.classList.remove('roam-idle');
      stopFlicker();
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
          (keyTarget(e) || roamBar.contains(e.target) || tapeHud.contains(e.target) || rchip.contains(e.target))) {
        if (e.code === 'KeyR' || e.key === 'Escape') { e.preventDefault(); exitRoam(false); return; }
        if (e.code === 'KeyH' || e.code === 'KeyM' || (e.code === 'KeyT' && !tapeHud.hidden)) {
          e.preventDefault();
          if (e.repeat) return;
          if (e.code === 'KeyH') setRoamHud(!roamHud);
          else if (e.code === 'KeyM') toggleMute();
          else {
            const open = tapePanel.hidden;
            setTapeOpen(open);
            (open ? tapeToggle : canvas).focus({ preventScroll: true });
          }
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
    for (const b of roamBtns) b.addEventListener('click', () => { if (state.roam) exitRoam(false); else startRoam(); });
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

    // On-screen arrows for touch screens while roaming.
    for (const b of dpad.querySelectorAll('[data-key]')) {
      const code = b.dataset.key;
      const up = () => { if (held.delete(code)) requestFrame(); };
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (state.roam && state.roam.intro && state.roam.intro.t0 < performance.now() - 50) state.roam.intro = null;
        b.setPointerCapture(e.pointerId);
        held.add(code);
        dismissNotice();
        requestFrame();
      });
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      b.addEventListener('lostpointercapture', up);
      b.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    // Pointer lock is opt-in: a click on the room while roaming. Esc releases it.
    document.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement !== canvas || !state.roam) return;
      turn(-e.movementX * 0.15, -e.movementY * 0.15);
      requestFrame();
    });

    Object.assign(S, {
      held, syncField, syncFlicker, stopFlicker, vhsParams, tapeFrame, roamStopped, roamMoving, stepRoam,
      resolveCircle, keyStep, turn, startRoam, buildGrain, exitRoam, roamTo,
    });
  }
  (win.WorldParts || (win.WorldParts = {}))['09-roam'] = install;
})(window);
