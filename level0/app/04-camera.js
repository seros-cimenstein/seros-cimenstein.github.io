/* Camera pose from scroll or free roam, including look offsets. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const {
      L, Gait, syncPending, prewarmNear, reducedMotion, bench, DEG, clamp, wrap, smooth, lerp, lerpAngle,
      along,
    } = S;
    let observe, syncTrail, pumpBake, syncField;

    /* ---------- Camera from scroll ---------- */
    const pose = { x: 0, z: 0, ey: 1.6, yaw: 0, pitch: 0 };
    const tmp = { x: 0, z: 0, heading: 0 };

    function segmentAt(y) {
      for (let i = 0; i < state.segs.length; i++) if (y < state.segs[i].s1) return i;
      return state.segs.length - 1;
    }

    function poseAt(y, out) {
      const seg = state.segs[segmentAt(y)];
      if (!seg) return out;
      if (seg.kind === 'dwell') {
        const st = seg.stop;
        out.x = st.x; out.z = st.z; out.yaw = st.yaw; out.pitch = 0;
        const t = st.crane > 0 ? clamp((y - seg.s0 - st.hold / 2) / st.crane, 0, 1) : 0;
        out.ey = lerp(st.eyArrive, st.eyLeave, t);
        return out;
      }
      const t = clamp((y - seg.s0) / (seg.s1 - seg.s0), 0, 1);
      const e = smooth(smooth(t));
      const a = seg.a, b = seg.b, p = seg.path;
      along(p, e, tmp);
      out.x = tmp.x; out.z = tmp.z; out.pitch = 0;
      const k = 0.2;
      if (p.len < 1.2) {
        out.yaw = lerpAngle(a.yaw, b.yaw, e);
        out.ey = lerp(a.eyLeave, b.eyArrive, e);
      } else if (e < k) {
        const hd = along(p, k, { x: 0, z: 0, heading: 0 }).heading;
        out.yaw = lerpAngle(a.yaw, hd, smooth(e / k));
        out.ey = lerp(a.eyLeave, L.EYE, smooth(e / k));
      } else if (e > 1 - k) {
        const hd = along(p, 1 - k, { x: 0, z: 0, heading: 0 }).heading;
        out.yaw = lerpAngle(hd, b.yaw, smooth((e - (1 - k)) / k));
        out.ey = lerp(L.EYE, b.eyArrive, smooth((e - (1 - k)) / k));
      } else {
        out.yaw = tmp.heading;
        out.ey = L.EYE;
      }
      return out;
    }

    // Scroll position at which a stop is squarely in view (start of its crane).
    function stopScroll(stop, within) {
      const seg = state.segs.find((s) => s.kind === 'dwell' && s.stop === stop);
      if (!seg) return 0;
      return Math.round(seg.s0 + stop.hold / 2 + clamp(within || 0, 0, stop.crane));
    }

    /* ---------- Look offset (drag, keys, sliders) ---------- */
    const look = { yaw: 0, pitch: 0, roll: 0 };
    const cam = { yaw: 0, pitch: 0, roll: 0, eye: [0, L.EYE, 0] };
    // The free-roam body on top of the pose: lens is the nod as a principal-point shift (CSS
    // px, + up), roll the canvas's CSS rotation (deg, clockwise) and zoom its overscan. The
    // tour and every still outside roam keep the identity.
    const shot = { lens: 0, roll: 0, zoom: 1 };
    const proj = { f: 1, ox: 0, oy: 0, a: 1, b: 0 };   // projectPanels' screen map
    // One walker per visit: its own bob, sway, roll and heavier leg (see shared/gait.js).
    const gait = Gait.create((Math.random() * 4294967296) >>> 0);
    const gaitIn = { dt: 0, moved: 0, fwd: 0, lat: 0, run: false, impact: 0, motion: false, aspect: 1, air: false, jump: false, crouch: 0 };
    const roamFx = () => !bench && !reducedMotion();
    const shotCss = () => shot.roll || shot.zoom !== 1 ? 'rotate(' + shot.roll + 'deg) scale(' + shot.zoom + ')' : '';
    state.stillStop = null;   // still mode: the stop whose pose is shown
    state.lastScrollY = -1;
    state.dwellStop = null;   // world mode: the stop the camera is standing at, if any
    state.roam = null;        // free roam: { x, z, yaw, pitch, vx, vz, scrollY }
    state.blend = null;       // leaving free roam: { from, t0 }

    function computeCamera() {
      shot.lens = 0; shot.roll = 0; shot.zoom = 1;
      if (state.mode === 'world' && state.roam) {
        // The body (gait.js): height and side sway move the eye, a small yaw sway turns it.
        // The nod is a lens shift and the roll a CSS rotation, so the column renderer stays
        // on its fast path and the panels stay exact. The collider (roam.x/z/ey) is untouched.
        const g = gait.out, yr = state.roam.yaw * DEG;
        pose.x = state.roam.x + Math.cos(yr) * g.side; pose.z = state.roam.z - Math.sin(yr) * g.side;
        pose.ey = state.roam.ey + g.dy; pose.yaw = state.roam.yaw + g.yaw; pose.pitch = state.roam.pitch;
        shot.lens = state.view.f * Math.tan(g.nod * DEG);
        shot.roll = Math.round(g.roll * 1000) / 1000;
        shot.zoom = Math.round(g.zoom * 1e4) / 1e4;
        state.dwellStop = null;
      } else if (state.mode === 'world') {
        const y = window.scrollY;
        if (state.lastScrollY >= 0 && y !== state.lastScrollY && (look.yaw || look.pitch || look.roll) && !state.auto) {
          // Walking eases the look offset back to the path. Pitch and roll snap to zero
          // sooner, because only a level camera can use the fast column renderer.
          look.yaw *= 0.82; look.pitch *= 0.7; look.roll *= 0.7;
          if (Math.abs(look.yaw) < 0.2) look.yaw = 0;
          if (Math.abs(look.pitch) < 1.5) look.pitch = 0;
          if (Math.abs(look.roll) < 1.5) look.roll = 0;
        }
        state.lastScrollY = y;
        poseAt(y, pose);
        const seg = state.segs[segmentAt(y)];
        state.dwellStop = seg && seg.kind === 'dwell' ? seg.stop : null;
        if (state.blend) {
          // Ease from where free roam left the camera back onto the tour.
          const k = reducedMotion() ? 1 : clamp((performance.now() - state.blend.t0) / 600, 0, 1), e = smooth(k), b = state.blend.from;
          pose.x = lerp(b.x, pose.x, e); pose.z = lerp(b.z, pose.z, e); pose.ey = lerp(b.ey, pose.ey, e);
          pose.yaw = lerpAngle(b.yaw, pose.yaw, e); pose.pitch = lerp(b.pitch, pose.pitch, e);
          if (k >= 1) state.blend = null; else state.dwellStop = null;
        }
      } else if (state.stillStop) {
        pose.x = state.stillStop.x; pose.z = state.stillStop.z; pose.yaw = state.stillStop.yaw; pose.pitch = 0; pose.ey = state.stillStop.eyArrive;
      }
      cam.eye[0] = pose.x; cam.eye[1] = pose.ey; cam.eye[2] = pose.z;
      cam.yaw = wrap(pose.yaw + look.yaw);
      cam.pitch = clamp(pose.pitch + look.pitch, -60, 60);
      cam.roll = look.roll;
      L.setRotation(cam.yaw, cam.pitch, cam.roll);
      // Observe first: a region is collapsed before the window that will show it is built, so
      // a newly entered chunk is generated once from its plan, never as a shell and then again.
      observe();
      // Keep the renderer's 5 × 5-chunk multi-storey window centred on the camera; a move queues bakes.
      if (L.focus(cam.eye[0], cam.eye[2], cam.eye[1])) pumpBake();
      // Plans that changed while their chunk sat outside the window are copied now (the
      // focus may have just brought one in). This is per changed chunk, not a 25-chunk copy.
      syncPending();
      if (state.roam && state.echoes && !state.plain) {
        const now=performance.now();
        S.considerEncounter(now,state.observation);
        S.advanceEncounter?.(now);
      }
      if (state.mode === 'world') {
        if (state.roam) {
          syncTrail();
          syncField(cam.eye[0], cam.eye[2], cam.eye[1]);
        }
        prewarmNear();
      }
    }

    Object.assign(S, {
      segmentAt, stopScroll, look, cam, shot, proj, gait, gaitIn, roamFx, shotCss, computeCamera,
    });
    return function link() {
      ({ observe, syncTrail, pumpBake, syncField } = S);
    };
  }
  (win.WorldParts || (win.WorldParts = {}))['04-camera'] = install;
})(window);
