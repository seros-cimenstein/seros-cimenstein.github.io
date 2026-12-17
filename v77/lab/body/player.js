// Body + camcorder operator: input (keys, pointer-lock mouse, two touch zones, jump/crouch/
// prone buttons), a walking body that collides through world.move, jumps under gravity,
// crouches under desks and crawls prone under chairs and low tables, and the handheld layers
// (breath, drift, gait, trauma, stair dip, autofocus hunt with FOV breathing) applied to the
// render camera only.

import { STEP_UP } from './physics.js';

const DEG = Math.PI / 180;
const RADIUS = 0.28, HEAD = 0.14;           // HEAD: eye to top of skull
// Postures 0 stand, 1 crouch, 2 prone: body height for world.move, eye height, footprint
// radius (prone is head and shoulders, thin enough to pass between chair legs), top speed.
const TOPS = [1.85, 0.66, 0.36], EYES = [1.6, 1.0, 0.3], RADII = [RADIUS, RADIUS, 0.17];
const ROOF_GAP = 0.1;                       // the eye never comes closer than this to an underside
const FIT_SLACK = 0.03;                     // a body pressed against an edge is not under or inside it
const WALK = 1.35, RUN = 2.6, CROUCH = 0.7, PRONE = 0.35, ACCEL_TAU = 0.085;   // ~95 % of target speed in 0.25 s
const AIR_TAU = 0.6;                                             // little steering in the air
const GRAVITY = 9.81, JUMP_V = 2.9, JUMP_BUFFER = 0.12;           // ~0.43 m apex, press counts 0.12 s
const LOOK_HALF_LIFE = 0.06, PITCH_MAX = 80 * DEG;
const MOUSE_SENS = 0.0022, TOUCH_SENS = 0.0055, STICK_R = 60;
const FOCUS_MAX = 30, FOCUS_PERIOD = 0.1;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Exact critically damped spring by half-life (Holden): stable at any dt.
function spring(s, goal, halfLife, dt) {
  const y = 2 * Math.LN2 / halfLife;
  const j0 = s.x - goal, j1 = s.v + j0 * y, e = Math.exp(-y * dt);
  s.x = e * (j0 + j1 * dt) + goal;
  s.v = e * (s.v - j1 * y * dt);
  return s.x;
}

// Smooth 1D value noise in [-1, 1], one lattice per seed.
function hash1(i, seed) {
  let h = (i * 374761393 + seed * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295 * 2 - 1;
}
function noise1(t, seed) {
  const i = Math.floor(t), f = t - i, u = f * f * f * (f * (f * 6 - 15) + 10);
  return hash1(i, seed) + (hash1(i + 1, seed) - hash1(i, seed)) * u;
}
// Two octaves for drift so it never looks periodic.
const fbm = (t, seed) => noise1(t, seed) * 0.7 + noise1(t * 2.13 + 17.3, seed + 101) * 0.3;

export function createPlayer({ THREE, camera, dom, world, gait }) {
  const doc = dom.ownerDocument || document;
  const win = doc.defaultView || window;
  const Gait = gait || win.Gait;
  const g = Gait ? Gait.create() : null;

  const spawn = world.spawn || { x: 0, z: 0, yaw: 0 };
  const body = { x: spawn.x, z: spawn.z, vx: 0, vz: 0, floor: 0, eye: { x: 0, v: 0 }, speed: 0, air: 0, vy: 0, stance: { x: EYES[0], v: 0 } };
  const look = { yaw: spawn.yaw || 0, pitch: 0, sy: { x: spawn.yaw || 0, v: 0 }, sp: { x: 0, v: 0 } };
  const dip = { x: 0, v: 0 };
  const focus = { s: { x: 3, v: 0 }, target: 3, from: 3, timer: 0, hunt: -1, huntLen: 0.4, huntDir: 1, blur: 0 };
  let trauma = 0, time = 0, steps = 0, jumpQueued = -1, prone = false;
  const keys = new Set();
  const touch = { move: null, look: null, roles: new Map(), mx: 0, my: 0, crouch: false };

  const tmpDir = new THREE.Vector3();
  const tmpOrigin = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  const state = { x: 0, z: 0, y: 0, floor: 0, yaw: 0, pitch: 0, speed: 0, stepped: false, focus: 3, focusBlur: 0, trauma: 0, air: 0, crouch: false, prone: false, posture: 0, jumped: false, landed: 0 };

  // y: feet height the floor is looked up from (decks and split levels stack floors).
  function floorAt(x, z, y) {
    const f = world.floorAt ? world.floorAt(x, z, y) : 0;
    return Number.isFinite(f) ? f : 0;
  }

  // ---- input ----------------------------------------------------------------------------
  const KEYMAP = {
    KeyW: 'f', ArrowUp: 'f', KeyS: 'b', ArrowDown: 'b', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r',
    ShiftLeft: 'run', ShiftRight: 'run', Space: 'jump', KeyC: 'crouch', KeyZ: 'prone',
  };
  // Crouch is held; prone is a toggle, and crouching or ducking leaves it.
  function setProne(on) {
    prone = on;
    if (on) touch.crouch = false;
    if (proneBtn) proneBtn.setAttribute('aria-pressed', prone ? 'true' : 'false');
    if (crouchBtn) crouchBtn.setAttribute('aria-pressed', touch.crouch ? 'true' : 'false');
  }
  function onKey(e) {
    const k = KEYMAP[e.code];
    if (!k) return;
    if (e.type === 'keydown') {
      if (!e.repeat) {
        if (k === 'jump') { if (prone) setProne(false); else jumpQueued = JUMP_BUFFER; }
        else if (k === 'prone') setProne(!prone);
        else if (k === 'crouch' && prone) setProne(false);
      }
      keys.add(k);
    } else keys.delete(k);
    if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
  }
  const clearKeys = () => { keys.clear(); jumpQueued = -1; };

  const locked = () => doc.pointerLockElement === dom;
  function onMouseMove(e) {
    if (!locked()) return;
    look.yaw -= e.movementX * MOUSE_SENS;
    look.pitch = clamp(look.pitch - e.movementY * MOUSE_SENS, -PITCH_MAX, PITCH_MAX);
  }

  // Promise-based lock: raw input first, plain lock when unadjustedMovement is unsupported.
  async function lock() {
    if (locked() || !dom.requestPointerLock) return locked();
    try {
      await dom.requestPointerLock({ unadjustedMovement: true });
    } catch (err) {
      if (err && err.name === 'NotSupportedError') {
        try { await dom.requestPointerLock(); } catch (e2) { return false; }
      } else return false;
    }
    return locked();
  }
  function unlock() { if (locked() && doc.exitPointerLock) doc.exitPointerLock(); }

  // Touch zones: a finger keeps the role it started with (Map<pointerId, role>).
  const zoneMove = doc.getElementById('touch-move');
  const zoneLook = doc.getElementById('touch-look');
  const stickEl = doc.getElementById('stick'), knobEl = doc.getElementById('stick-knob');
  const touchRoot = doc.getElementById('touch') || dom;
  const crouchBtn = doc.getElementById('touch-crouch');
  const proneBtn = doc.getElementById('touch-prone');
  function showStick(on, x0, y0, x, y) {
    if (!stickEl || !knobEl) return;
    stickEl.style.visibility = knobEl.style.visibility = on ? 'visible' : 'hidden';
    if (!on) return;
    stickEl.style.transform = `translate(${x0}px, ${y0}px)`;
    knobEl.style.transform = `translate(${x}px, ${y}px)`;
  }
  function onPointerDown(e) {
    if (e.pointerType === 'mouse') return;
    const act = e.target.dataset && e.target.dataset.act;
    if (act) {                                  // jump / crouch / prone buttons sit over the look zone
      if (act === 'jump') { if (prone) setProne(false); else jumpQueued = JUMP_BUFFER; }
      else if (act === 'prone') setProne(!prone);
      else if (act === 'crouch') {
        touch.crouch = !touch.crouch;
        setProne(false);
      }
      e.preventDefault();
      return;
    }
    let role = null;
    if (e.target === zoneMove) role = 'move';
    else if (e.target === zoneLook) role = 'look';
    else role = e.clientX < win.innerWidth / 2 ? 'move' : 'look';
    if (touch[role]) return;                    // that zone already has a finger
    touch.roles.set(e.pointerId, role);
    touch[role] = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY };
    if (e.target.setPointerCapture) { try { e.target.setPointerCapture(e.pointerId); } catch (err) { /* gone */ } }
    if (role === 'move') showStick(true, e.clientX, e.clientY, e.clientX, e.clientY);
    e.preventDefault();
  }
  function onPointerMove(e) {
    const role = touch.roles.get(e.pointerId);
    if (!role) return;
    const p = touch[role];
    if (role === 'look') {
      look.yaw -= (e.clientX - p.x) * TOUCH_SENS;
      look.pitch = clamp(look.pitch - (e.clientY - p.y) * TOUCH_SENS, -PITCH_MAX, PITCH_MAX);
      p.x = e.clientX; p.y = e.clientY;
    } else {
      p.x = e.clientX; p.y = e.clientY;
      let dx = p.x - p.x0, dy = p.y - p.y0;
      const d = Math.hypot(dx, dy);
      // Past 1.15 x the rim the stick runs; the knob stays on the rim.
      touch.run = d > STICK_R * 1.15;
      if (d > STICK_R) { dx *= STICK_R / d; dy *= STICK_R / d; }
      touch.mx = dx / STICK_R; touch.my = dy / STICK_R;
      showStick(true, p.x0, p.y0, p.x0 + dx, p.y0 + dy);
    }
    e.preventDefault();
  }
  function onPointerUp(e) {
    const role = touch.roles.get(e.pointerId);
    if (!role) return;
    touch.roles.delete(e.pointerId);
    touch[role] = null;
    if (role === 'move') { touch.mx = touch.my = 0; touch.run = false; showStick(false); }
  }

  win.addEventListener('keydown', onKey);
  win.addEventListener('keyup', onKey);
  win.addEventListener('blur', clearKeys);
  doc.addEventListener('mousemove', onMouseMove);
  touchRoot.addEventListener('pointerdown', onPointerDown);
  touchRoot.addEventListener('pointermove', onPointerMove);
  touchRoot.addEventListener('pointerup', onPointerUp);
  touchRoot.addEventListener('pointercancel', onPointerUp);

  // ---- body -----------------------------------------------------------------------------
  // y: feet height to land from (a deck over a hall, or the hall floor under it).
  function snapBody(y = 0) {
    body.floor = floorAt(body.x, body.z, y);
    body.air = body.vy = 0;
    state.floor = body.floor; state.air = 0;
    body.stance.x = EYES[prone ? 2 : keys.has('crouch') || touch.crouch ? 1 : 0]; body.stance.v = 0;
    body.eye.x = body.floor + body.stance.x; body.eye.v = 0;
    body.vx = body.vz = 0; body.speed = 0;
    dip.x = dip.v = 0;
    jumpQueued = -1;
    if (g && Gait.reset) Gait.reset(g);
    focus.timer = FOCUS_PERIOD;   // re-measure on the next frame
    focus.hunt = -1;
  }

  // Posture L fits here: nothing over the footprint below its height, and its footprint
  // (minus slack) overlaps nothing it collides with, so rising never lands inside a leg.
  function fits(L) {
    const r = RADII[L] - FIT_SLACK, y = body.floor + body.air;
    if (world.headroomAt && world.headroomAt(body.x, body.z, r, y) < TOPS[L]) return false;
    if (!world.move) return true;
    const p = world.move(body.x, body.z, body.x, body.z, r, TOPS[L], y);
    return Math.abs(p.x - body.x) + Math.abs(p.z - body.z) < 1e-3;
  }

  // The destination's cells are laid out first (world.prepare), so the requested feet height
  // lands on their floors (a mezzanine deck) and not on unloaded ground at 0.
  function teleport(x, z, yaw, y = 0) {
    body.x = x; body.z = z;
    if (Number.isFinite(yaw)) { look.yaw = yaw; look.sy.x = yaw; look.sy.v = 0; }
    if (world.prepare) world.prepare(x, z);
    snapBody(Number.isFinite(y) ? y : 0);
  }

  // Seamless relocation between identical copies of geometry: keeps velocity, gait and look.
  function shift(dx, dz) {
    body.x += dx; body.z += dz;
    camera.position.x += dx; camera.position.z += dz;
    camera.updateMatrixWorld();
    state.x = body.x; state.z = body.z;
  }

  function setLook(yaw, pitch) {
    if (Number.isFinite(yaw)) { look.yaw = yaw; look.sy.x = yaw; look.sy.v = 0; }
    if (Number.isFinite(pitch)) { look.pitch = clamp(pitch, -PITCH_MAX, PITCH_MAX); look.sp.x = look.pitch; look.sp.v = 0; }
  }

  function addTrauma(v) { trauma = clamp(trauma + v, 0, 1); }

  function autofocus(dt) {
    focus.timer += dt;
    if (focus.timer >= FOCUS_PERIOD && world.rayDistance) {
      focus.timer = 0;
      camera.getWorldDirection(tmpDir);
      camera.getWorldPosition(tmpOrigin);
      let d = world.rayDistance(tmpOrigin, tmpDir, FOCUS_MAX);
      if (!Number.isFinite(d) || d <= 0) d = FOCUS_MAX;
      d = clamp(d, 0.25, FOCUS_MAX);
      const jump = Math.abs(d - focus.target) / Math.max(focus.target, 0.3);
      if (jump > 0.35 && focus.hunt < 0) {
        focus.from = focus.s.x;
        focus.hunt = 0;
        focus.huntLen = 0.3 + 0.3 * (0.5 + 0.5 * hash1(Math.floor(time * 10), 991));
        focus.huntDir = d > focus.target ? 1 : -1;
      }
      focus.target = d;
    }
    // Hunt: the lens racks past the subject, comes back short, then settles.
    let goal = focus.target, huntEnv = 0;
    if (focus.hunt >= 0) {
      focus.hunt += dt;
      const p = Math.min(1, focus.hunt / focus.huntLen);
      const over = Math.abs(focus.target - focus.from) * 0.45 + focus.target * 0.15;
      goal = focus.target + focus.huntDir * over * Math.cos(p * 2.5 * Math.PI) * (1 - p);
      huntEnv = Math.sin(Math.PI * p);
      if (p >= 1) focus.hunt = -1;
    }
    goal = Math.max(0.2, goal);
    const f = spring(focus.s, goal, 0.07, dt);
    const err = Math.abs(f - focus.target) / Math.max(focus.target, 0.5);
    focus.blur = clamp(Math.max(err * 2.2, huntEnv * 0.65), 0, 1);
    return f;
  }

  function update(dt) {
    dt = clamp(dt, 0, 0.1);
    time += dt;

    // Look spring.
    const yawS = spring(look.sy, look.yaw, LOOK_HALF_LIFE, dt);
    const pitchS = spring(look.sp, look.pitch, LOOK_HALF_LIFE, dt);

    // Wish direction in the body frame (forward = -Z at yaw 0).
    let f = 0, s = 0;
    if (keys.has('f')) f += 1;
    if (keys.has('b')) f -= 1;
    if (keys.has('r')) s += 1;
    if (keys.has('l')) s -= 1;
    let mag = Math.hypot(f, s);
    if (mag > 1) { f /= mag; s /= mag; }
    if (touch.move) { f -= touch.my; s += touch.mx; mag = Math.hypot(f, s); if (mag > 1) { f /= mag; s /= mag; } }
    // Posture: crouch held or prone toggled, raised to the lowest one that fits here (under a
    // desk you stay crouched, under a chair you stay prone, whatever the keys say).
    let pose = prone ? 2 : keys.has('crouch') || touch.crouch ? 1 : 0;
    while (pose < 2 && !fits(pose)) pose++;
    const run = pose === 0 && (keys.has('run') || !!touch.run);
    const max = pose === 2 ? PRONE : pose === 1 ? CROUCH : run ? RUN : WALK;
    const sy = Math.sin(look.yaw), cy = Math.cos(look.yaw);
    const tvx = (-sy * f + cy * s) * max, tvz = (-cy * f - sy * s) * max;
    const airborne = body.air > 0 || body.vy > 0;
    const a = 1 - Math.exp(-dt / (airborne ? AIR_TAU : ACCEL_TAU));
    body.vx += (tvx - body.vx) * a;
    body.vz += (tvz - body.vz) * a;
    if (Math.abs(body.vx) < 1e-4 && tvx === 0) body.vx = 0;
    if (Math.abs(body.vz) < 1e-4 && tvz === 0) body.vz = 0;

    const ox = body.x, oz = body.z, feet = body.floor + body.air;
    if (body.vx || body.vz) {
      const p = airborne ? 0 : pose;
      const res = world.move ? world.move(ox, oz, ox + body.vx * dt, oz + body.vz * dt, RADII[p], TOPS[p], feet) : { x: ox + body.vx * dt, z: oz + body.vz * dt };
      if (res && Number.isFinite(res.x) && Number.isFinite(res.z)) { body.x = res.x; body.z = res.z; }
    }
    const mx = body.x - ox, mz = body.z - oz, moved = Math.hypot(mx, mz);
    // A wall eats the velocity it blocks, so a slide doesn't keep pushing.
    if (dt > 0) {
      const avx = mx / dt, avz = mz / dt;
      if (Math.abs(avx) < Math.abs(body.vx)) body.vx = avx;
      if (Math.abs(avz) < Math.abs(body.vz)) body.vz = avz;
    }
    body.speed = dt > 0 ? moved / dt : 0;

    // Floor support (stairs): eye follows the floor on a stiff spring; each step change dips.
    // In the air the feet keep their height over a floor change, and the eye moves with them.
    // Walking off a drop deeper than a step (a deck edge) leaves the body in the air.
    const floor = floorAt(body.x, body.z, feet);
    const roof = world.headroomAt ? world.headroomAt(body.x, body.z, RADII[pose] - FIT_SLACK, feet) : Infinity;
    const dh = floor - body.floor;
    const ledge = !airborne && dh < -STEP_UP;
    if (ledge) body.vy = 0;
    if (airborne || ledge) { body.air -= dh; body.eye.x += dh; }
    else if (Math.abs(dh) > 0.03) dip.v -= Math.min(Math.abs(dh), 0.25) * (dh < 0 ? 0.9 : 0.55);
    body.floor = floor;

    // Jump (buffered press, ground only) and gravity; landing hands its speed to the gait.
    let jumped = false, impact = 0;
    if (jumpQueued >= 0) {
      if (!airborne && !ledge && pose < 2 && roof >= TOPS[0]) { body.vy = JUMP_V; jumped = true; jumpQueued = -1; }
      else if ((jumpQueued -= dt) < 0) jumpQueued = -1;
    }
    if (body.vy !== 0 || body.air > 0) {
      body.vy -= GRAVITY * dt;
      body.air += body.vy * dt;
      if (body.air <= 0) { impact = Math.max(0, -body.vy); body.air = 0; body.vy = 0; }
      else {
        // Headroom: the skull stops at the ceiling (centre ray) or any solid over the footprint.
        let top = floor + roof;
        if (world.rayDistance) {
          tmpOrigin.set(body.x, floor + 0.5, body.z);
          const up = world.rayDistance(tmpOrigin, UP, 4);
          if (Number.isFinite(up)) top = Math.min(top, floor + 0.5 + up);
        }
        const room = top - HEAD - body.eye.x;
        if (body.air > room) { body.air = Math.max(0, room); if (body.vy > 0) body.vy = 0; }
      }
    }

    // Under a desk or chair the eye sinks below the posture's height to clear the underside,
    // and never touches it.
    spring(body.stance, Math.min(EYES[pose], Math.max(TOPS[pose] - HEAD, roof - HEAD)), 0.07, dt);
    spring(body.eye, floor + body.stance.x, 0.05, dt);
    if (body.eye.x > floor + roof - ROOF_GAP) { body.eye.x = floor + roof - ROOF_GAP; body.eye.v = Math.min(0, body.eye.v); }
    dip.v += (-160 * dip.x - 16 * dip.v) * dt;
    dip.x = clamp(dip.x + dip.v * dt, -0.06, 0.02);

    // Gait (read-only API): camera-relative velocity, footfalls from the step counter.
    let gdy = 0, gside = 0, gyaw = 0, groll = 0, gnod = 0, stepped = false;
    if (g && dt > 0) {
      const fwd = (-sy * mx - cy * mz) / dt, lat = (cy * mx - sy * mz) / dt;
      const out = Gait.step(g, { dt, moved: body.air > 0 ? 0 : moved, fwd, lat, run, impact, motion: true, aspect: camera.aspect || 1.6 });
      if (g.steps !== steps) { stepped = g.steps > steps; steps = g.steps; }
      gdy = out.dy; gside = out.side; gyaw = out.yaw; groll = out.roll; gnod = out.nod;
    }

    // Trauma: decays linearly, shake is trauma^2 x fast noise.
    trauma = Math.max(0, trauma - dt * 0.9);
    const shake = trauma * trauma, tt = time * 14;

    // Breathing sway (0.3-0.8 Hz, +-0.4 deg) and slow drift (separate seeds per axis).
    const tau = Math.PI * 2;
    const breathP = (0.26 * Math.sin(tau * 0.33 * time) + 0.12 * Math.sin(tau * 0.71 * time + 1.3)) * DEG;
    const breathY = (0.22 * Math.sin(tau * 0.29 * time + 0.5) + 0.1 * Math.sin(tau * 0.57 * time + 2.1)) * DEG;
    const breathR = 0.16 * Math.sin(tau * 0.41 * time + 0.9) * DEG;
    const breathH = 0.004 * Math.sin(tau * 0.33 * time - 0.6);
    const dt2 = time * 0.27;
    const driftY = fbm(dt2, 11) * 0.55 * DEG, driftP = fbm(dt2 * 1.1, 23) * 0.4 * DEG, driftR = fbm(dt2 * 0.9, 37) * 0.45 * DEG;
    const driftX = fbm(dt2 * 0.8, 41) * 0.008, driftZ = fbm(dt2 * 0.8, 53) * 0.008, driftH = fbm(dt2 * 0.7, 67) * 0.005;

    const camYaw = yawS + breathY + driftY + gyaw * DEG + shake * noise1(tt, 101) * 2.5 * DEG;
    const camPitch = clamp(pitchS + breathP + driftP - gnod * DEG + shake * noise1(tt, 103) * 2.5 * DEG, -85 * DEG, 85 * DEG);
    const camRoll = breathR + driftR + groll * DEG + shake * noise1(tt, 107) * 3.5 * DEG;

    // Lateral gait sway and shake along the camera's right vector.
    const side = gside + shake * noise1(tt, 109) * 0.03;
    const rx = Math.cos(yawS), rz = -Math.sin(yawS);
    camera.position.set(
      body.x + rx * side + driftX,
      body.eye.x + body.air + gdy + dip.x + breathH + driftH + shake * noise1(tt, 113) * 0.02,
      body.z + rz * side + driftZ,
    );
    camera.rotation.set(camPitch, camYaw, camRoll, 'YXZ');
    camera.updateMatrixWorld();

    // Autofocus from the centre ray; FOV breathes ~2.5 % toward close focus.
    const fd = autofocus(dt);
    const baseFov = (camera.userData && camera.userData.baseFov) || camera.fov;
    if (camera.userData) camera.userData.baseFov = baseFov;
    const fov = baseFov * (1 - 0.025 * clamp(0.6 / Math.max(fd, 0.05), 0, 1));
    if (Math.abs(fov - camera.fov) > 1e-3) { camera.fov = fov; camera.updateProjectionMatrix(); }

    state.x = body.x; state.z = body.z; state.y = body.eye.x + body.air; state.floor = body.floor;
    state.yaw = yawS; state.pitch = pitchS; state.speed = body.speed; state.stepped = stepped;
    state.run = run; state.focus = fd; state.focusBlur = focus.blur; state.trauma = trauma;
    state.air = body.air; state.crouch = pose === 1; state.prone = pose === 2; state.posture = pose;
    state.jumped = jumped; state.landed = impact;
    return state;
  }

  function dispose() {
    win.removeEventListener('keydown', onKey);
    win.removeEventListener('keyup', onKey);
    win.removeEventListener('blur', clearKeys);
    doc.removeEventListener('mousemove', onMouseMove);
    touchRoot.removeEventListener('pointerdown', onPointerDown);
    touchRoot.removeEventListener('pointermove', onPointerMove);
    touchRoot.removeEventListener('pointerup', onPointerUp);
    touchRoot.removeEventListener('pointercancel', onPointerUp);
  }

  snapBody();
  return { update, addTrauma, teleport, shift, look: setLook, lock, unlock, locked, clearKeys, dispose, state: () => state };
}
