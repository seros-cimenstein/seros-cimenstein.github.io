/* Roam's body in the stacked Level 0 building: walking, stepping, stairs and ramps, ladders,
   one-way chutes, falls, jumps and crouching, resolved against Level0's 3D support and
   collision queries. No DOM: free roam (09-roam.js) feeds it keys, tools/level0/walk-check.js
   feeds it routes, and both run this same code.

   The body is a 0.3 m circle with its feet at r.ey - r.eyeH. Standing, the eye is 1.6 m up and
   the body 1.7 m tall; crouched, 1.0 m and 1.15 m. A jump leaves the floor at 3.5 m/s (0.62 m
   of feet clearance); crouching in the air tucks the legs up under a fixed eye, so a tucked
   jump clears about 1.2 m: guardrails, parapets, handrails, sills and ledges, never a wall. */
(function (BodyWorld) {
  'use strict';

  const DEG = Math.PI / 180;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  const STAND_EYE = 1.6, CROUCH_EYE = 1.0;
  const STAND_H = 1.7, CROUCH_H = 1.15, CHUTE_H = 1.25;
  const STEP_UP = 0.35, WALK_GRADE = 0.6, BODY_R = 0.3;
  const GRAVITY = 9.8, JUMP_V = 3.5, CLIMB = 0.9;
  const WALK = 1.6, RUN = 3.2, CROUCH_SPEED = 0.55;
  // A step down further than this is a fall, not a stride.
  const FALL_GAP = 0.3;

  // Existing Node callers pass a renderer. New callers supply the world questions directly.
  function world(L, Storeys) {
    return using(BodyWorld.raycaster(L, Storeys));
  }

  function using(w) {
    // Bend into a partial crouch when wading. A crouched player already
    // has bent knees; keep the eye clear of the deepest water.
    const eyeHeight = (c, w) => STAND_EYE + (CROUCH_EYE - STAND_EYE) * c - (0.42 - 0.20*c) * w*w*(3 - 2*w);
    const bodyH = (r) => STAND_H + (CROUCH_H - STAND_H) * (r.crouch || 0);
    const feetOf = (r) => r.ey - r.eyeH;

    const blocked = (i, j, feetY) => !!w.pushOut(i, j, 0, feetY, STAND_H)[2];
    const headroomOK = (x, z, feetY, h = STAND_H) => w.headroomOK(x, z, BODY_R, feetY, h, CHUTE_H);
    const resolveCircle = (x, z, feetY, h = STAND_H) => w.pushOut(x, z, BODY_R, feetY, h, STEP_UP);
    const ladderHere = (x, z, feetY) => w.ladderHere(x, z, feetY);

    // A fresh body standing at (x, z) on the floor under feet height y.
    function place(r, x, z, y) {
      const p = resolveCircle(x, z, y);
      const sup = w.supportAt(p[0], p[1], y);
      const wade = w.surfaceKind(sup) === 'water' ? 1 : 0, eyeH = eyeHeight(0, wade);
      Object.assign(r, {
        x: p[0], z: p[1], ey: sup.floorY + eyeH, eyeH, wade, crouch: 0, air: false,
        vx: 0, vz: 0, vy: 0, climb: false, segOverlap: 0,
      });
      return r;
    }

    // One frame. i = { f, s, fast, jump, crouch }: f and s are -1..1 (forward, right), jump is
    // true on the frame the key goes down, crouch while it is held. Returns the landing speed
    // (m/s, 0 when not landing) and whether the body left the floor this frame.
    const result = { impact: 0, jumped: false };
    function step(r, i, dt) {
      result.impact = 0; result.jumped = false;
      if (r.eyeH === undefined) { r.eyeH = STAND_EYE; r.crouch = 0; r.air = false; }
      // f and s may be analog (a touch stick); only a push past the unit circle is scaled back.
      const len = Math.hypot(i.f, i.s), n = len > 1 ? 1 / len : 1;
      // Crouched feet walk slowly; a tuck in the air keeps the jump's speed.
      const crouched = r.crouch > 0.5 && !r.air;
      let feet = feetOf(r);
      const x0 = r.x, z0 = r.z;
      const sup0 = w.supportAt(x0, z0, feet), surface = w.surfaceKind(sup0);
      const wet = !r.air && surface === 'water';
      const speed = (crouched ? CROUCH_SPEED : i.fast ? RUN : WALK) * n * (wet ? 0.7 : 1);
      const yr = r.yaw * DEG, sy = Math.sin(yr), cy = Math.cos(yr);
      // Forward is (sin yaw, cos yaw); right is (cos yaw, −sin yaw), the camera's x axis.
      const tx = (sy * i.f + cy * i.s) * speed, tz = (cy * i.f - sy * i.s) * speed;
      // Feet planted, the body answers the keys at once; in the air it mostly keeps its momentum.
      const k = Math.min(1, dt * (r.air ? 1.5 : 10));
      r.vx += (tx - r.vx) * k;
      r.vz += (tz - r.vz) * k;
      if (!i.f && !i.s && !r.air && Math.abs(r.vx) + Math.abs(r.vz) < 0.02) r.vx = r.vz = 0;

      // Crouch: on the floor the eye sinks over the planted feet; in the air the legs tuck up
      // under the eye. Standing back up needs the headroom for it. A chute is ridden crouched.
      // Ease the gaze, never the collision hull or the feet, over a quarter second.
      if (wet || r.wade) {
        r.wade = clamp((r.wade || 0) + (wet ? 4 : -4) * dt, 0, 1);
        r.eyeH = eyeHeight(r.crouch, r.wade);
        r.ey = feet + r.eyeH;
      }
      const want = i.crouch || (!r.air && surface === 'chute') ? 1
        : (r.crouch > 0 && !headroomOK(r.x, r.z, feet, STAND_H) ? r.crouch : 0);
      if (want !== r.crouch) {
        const c = clamp(r.crouch + Math.sign(want - r.crouch) * dt * 6, Math.min(r.crouch, want), Math.max(r.crouch, want));
        const eyeH = eyeHeight(c, r.wade || 0);
        if (r.air) {
          // A tucked body untucking in the air must not put its feet through the floor.
          if (r.ey - eyeH >= sup0.floorY) { r.crouch = c; r.eyeH = eyeH; }
        } else {
          r.crouch = c; r.eyeH = eyeH;
          r.ey = feet + eyeH;
        }
        feet = feetOf(r);
      }
      const h = bodyH(r);

      if (i.jump && !r.air && !r.climb) {
        r.air = true; r.vy = JUMP_V; result.jumped = true;
      }
      // On a steep one-way chute, gravity slides the body downhill and out the high wall outlet.
      let mvx = r.vx, mvz = r.vz, climb = 0;
      if (!r.air && surface === 'chute' && sup0.slope > 0.3) {
        const inv = 1 / sup0.slope;
        mvx += -sup0.flGx * inv * 2.8;
        mvz += -sup0.flGz * inv * 2.8;
      }
      // On a ladder the push towards it climbs and the push away climbs down; at its head the
      // push towards it steps off onto the upper floor, at its foot the push away walks off.
      const lad = r.air ? null : ladderHere(x0, z0, feet);
      if (lad) {
        const vn = mvx * lad.nx + mvz * lad.nz, atTop = feet >= lad.top - 0.04 && vn > 0;
        if (!r.climb && vn > 0.1 && !atTop && feet < lad.top - 0.25) r.climb = true;
        if (r.climb && feet <= lad.bottom + 0.02 && vn <= 0) r.climb = false;
        if (r.climb) {
          climb = clamp(vn / WALK, -1, 1) * CLIMB;
          if (!atTop) { mvx -= vn * lad.nx; mvz -= vn * lad.nz; }
        }
      } else r.climb = false;

      if (mvx || mvz) {
        const p = resolveCircle(r.x + mvx * dt, r.z + mvz * dt, feet, h);
        const supNext = w.supportAt(p[0], p[1], feet);
        // Walking, a rise is measured floor to floor; in the air or on a ladder, from the feet.
        const rise = supNext.floorY - (r.climb || r.air ? feet : sup0.floorY);
        const climbable = !supNext.solid && rise <= STEP_UP && !(rise > 0.02 && supNext.slope > WALK_GRADE);
        const fits = headroomOK(p[0], p[1], feet, h) || !headroomOK(r.x, r.z, feet, h);
        if (climbable && fits && (!p[2] || r.segOverlap)) {
          // Walking over the head of a ladder takes hold of it instead of dropping down the shaft.
          const into = !r.climb && !r.air && ladderHere(p[0], p[1], feet);
          if (into && feet > into.bottom + STEP_UP && mvx * into.nx + mvz * into.nz < 0) r.climb = true;
          r.x = p[0]; r.z = p[1];
          r.segOverlap = p[2];
        } else if (r.air) {
          // A jump into a wall loses its push, not its height.
          r.vx = r.vz = 0;
        }
      }

      if (r.climb) {
        const on = ladderHere(r.x, r.z, feet);
        r.vy = 0;
        if (on) {
          // From the head of the ladder the body first swings out over the shaft (its back to the
          // drop, 0.5 m off the rungs), then climbs down.
          const down = climb < 0, over = on.face > 0.3;
          if (down && !over) climb = 0;
          feet = clamp(feet + climb * dt, on.bottom, on.top);
          const e = Math.min(1, dt * 6);
          const df = feet < on.top - 0.05 || down ? on.face - 0.5 : 0;
          r.x += (on.nx * df + on.nz * on.along) * e;
          r.z += (on.nz * df - on.nx * on.along) * e;
        } else r.climb = false;
      } else {
        // Continuous 3D gravity and floor following across stacked storeys.
        const target = w.supportAt(r.x, r.z, feet).floorY;
        if (!r.air && target < feet - FALL_GAP) { r.air = true; r.vy = 0; }
        if (r.air) {
          r.vy -= GRAVITY * dt;
          feet += r.vy * dt;
          if (r.vy > 0) {
            const top = w.ceilingOver(r.x, r.z, BODY_R, feet) - h;
            if (feet > top) { feet = Math.max(top, target); r.vy = 0; }
          }
          if (r.vy <= 0) {
            // Keep a ledge sampled before gravity: a single frame can cross its full
            // support tolerance. Re-query at the new height for dropped storeys.
            const land = Math.max(target, w.supportAt(r.x, r.z, feet).floorY);
            if (feet <= land) {
              result.impact = -r.vy;
              feet = land; r.vy = 0; r.air = false;
            }
          }
        } else {
          r.vy = 0;
          const ease = target < feet ? 12 : 18;
          feet += (target - feet) * Math.min(1, dt * ease);
          if (Math.abs(target - feet) < 0.002) feet = target;
        }
      }
      r.ey = feet + r.eyeH;
      return result;
    }

    return { blocked, headroomOK, resolveCircle, ladderHere, place, step, bodyH };
  }

  const Body = {
    world, using, STAND_EYE, CROUCH_EYE, STAND_H, CROUCH_H, STEP_UP, WALK_GRADE, BODY_R, JUMP_V, GRAVITY, WALK, RUN,
  };
  if (typeof window !== 'undefined') window.Body = Body;
  if (typeof module !== 'undefined') module.exports = Body;
})(typeof module !== 'undefined' ? require('./body-world.js') : window.BodyWorld);
