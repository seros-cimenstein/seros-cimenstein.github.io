/* People in the halls (docs/PEOPLE.md, phase 5). Now and then, out in the maze during free
   roam, the Sleeper is somewhere in the building. He walks his own way (shared/stride.js, the
   drunk walk), mostly across your path, and turns off when you come close; he never follows.
   He is only ever put down out of sight, 9 to 18 m off, so you meet him round a corner or at
   the far end of a corridor, and you may hear him first: soft, uneven footfalls, muffled
   through the walls. He leaves when he is far and unseen, when he has been out a while and
   nobody is looking, or when the building re-collapses under him. Never in the tour; never
   under ?bench unless a tool asks (__l0.people). Setting: "People in the halls", on by default.
   "Take me to the Sleeper" (Settings) calls him if he is away and puts you a few metres from him.

   Seen means drawn: the renderer counts his pixels (L.figureSeen), so a pillar or a wall in
   the way hides him as it hides the picture. While he is on screen the loop keeps running
   (animating() in 07-frames.js); off screen he still walks on a 4 Hz timer, which asks for a
   frame now and then while he is roughly in front of you (near: inside the view cone with no
   solid cell between), to find out whether he shows. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const { L, bench, cam, wrap, DEG } = S;
    let requestFrame, syncSettings;

    const SLOT = 1;                     // figure slot (the bench's walk and meet use 0)
    const TAU = Math.PI * 2, R2D = 180 / Math.PI;
    const NEAR = 9, FAR = 18;           // spawn ring, metres from you
    const GONE = 35;                    // unseen and this far: he has wandered off
    const LIFE = 120;                   // seconds out before he may leave unseen
    const SHY = 5;                      // closer than this he turns away
    const HEAR = 24;                    // footfalls carry this far
    const DEPTH = 2;                    // not in the core rooms: out in the maze
    const roll = (a, b) => a + Math.random() * (b - a);

    let on = false;
    if (!bench) { try { on = localStorage.getItem('level0-people') !== 'off'; } catch (e) { on = true; } }
    let wait = roll(40, 90);            // seconds of walking until he may come; then 2 to 4 min
    let p = null, lastT = 0, timer = 0, manual = false;
    const body = {};
    // Walls at his level: cells solid on that storey, and the deep maze's 0.45 m wall slabs,
    // which have no cell of their own: a point inside one is within 0.25 of a face, so a
    // circle of 0.25 there is moved (segPush flags only what it could not push clear). And
    // guardrails, for his body.
    const wallAt = (x, z, feet) => {
      if (L.isSolid(x, z, feet)) return true;
      const q = L.segPush(x, z, 0.25, feet, 1.75, 0.35);
      return q[2] === 1 || Math.abs(q[0] - x) + Math.abs(q[1] - z) > 1e-6;
    };
    const inp = { speed: 0.9, run: 0, goal: NaN,
      solid: (x, z) => wallAt(x, z, p.feet),
      push: (x, z, r) => {
        const q = L.segPush(x, z, r, p.feet, 1.75, 0.35);
        return L.propPush(q[0], q[1], r, p.feet + 0.05, p.feet + 1.75);
      } };

    // In the picture: inside the frame's width (plus a body's breadth), within 30 m, and
    // nothing solid in between, eye to chest.
    function inView(x, z, feet) {
      const dx = x - cam.eye[0], dz = z - cam.eye[2], d2 = dx * dx + dz * dz;
      if (d2 > 30 * 30) return false;
      const half = Math.atan2(state.view.w * 0.5, state.view.f) * R2D + 40 / Math.sqrt(d2 + 1);
      if (d2 > 1.5 && Math.abs(wrap(Math.atan2(dx, dz) * R2D - cam.yaw)) > half) return false;
      return L.visible3(cam.eye[0], cam.eye[1], cam.eye[2], x, feet + 1.3, z);
    }

    // A room-sized bit of floor at your level, nobody looking at it.
    function open(x, z, feet) {
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (wallAt(x + i * 0.7, z + j * 0.7, feet)) return false;
      const sup = L.supportAt(x, z, feet + 0.3);
      return !sup.solid && Math.abs(sup.floorY - feet) < 0.3 && sup.ceilY - sup.floorY > 2.1;
    }

    function spawn(force, at) {
      const r = state.roam, feet = r.ey - r.eyeH;
      if (!force && L.lampFieldAt(r.x, r.z, r.ey).depth < DEPTH) return false;
      let x = NaN, z = NaN;
      if (at) { x = at[0]; z = at[1]; }
      else {
        for (let n = 0; n < 60; n++) {
          const a = Math.random() * TAU, d = roll(NEAR, FAR);
          const cx = Math.floor(r.x + Math.sin(a) * d) + 0.5, cz = Math.floor(r.z + Math.cos(a) * d) + 0.5;
          if (!open(cx, cz, feet) || inView(cx, cz, feet)) continue;
          if (!force && L.lampFieldAt(cx, cz, feet + 1.5).depth < DEPTH) continue;
          x = cx; z = cz; break;
        }
      }
      if (Number.isNaN(x)) return false;
      const w = window.Stride.create(window.Figure.SLEEPER, (Math.random() * 4294967296) >>> 0, 0.85);
      p = { w, feet: L.supportAt(x, z, feet + 0.3).floorY, age: 0, unseen: 0, goalT: 0, seen: false, near: false,
        lookX: x, lookZ: z, chkX: x, chkZ: z, chkT: 2.5 };
      L.figureSeen(SLOT);
      inp.speed = roll(0.75, 1.0);
      w.x = x; w.z = z;
      pickGoal();
      window.Stride.reset(w, x, z, at && at[2] !== undefined ? at[2] * DEG : inp.goal);
      lastT = 0;
      show();
      if (!timer) timer = setInterval(tick, 250);
      return true;
    }

    // Open floor ahead of (x, z) along heading a, up to 12 m.
    function freeRun(x, z, a, feet) {
      const s = Math.sin(a), c = Math.cos(a);
      let d = 0.5;
      while (d < 12 && !wallAt(x + s * d, z + c * d, feet)) d += 0.5;
      return d;
    }

    // Where he means to go: down the longest way open, rather across your way than along it,
    // never at you, and away from you when you are close.
    function pickGoal() {
      const r = state.roam, w = p.w;
      const toYou = Math.atan2(r.x - w.x, r.z - w.z), near = Math.hypot(r.x - w.x, r.z - w.z) < SHY;
      let g = toYou + Math.PI, best = 0;
      for (let i = 0; i < 12; i++) {
        const a = i / 12 * TAU + roll(-0.2, 0.2), off = Math.abs(wrap((a - toYou) * R2D));
        if (off < (near ? 100 : 60)) continue;
        const score = freeRun(w.x, w.z, a, p.feet) * roll(0.6, 1.4) * (1 + 0.5 * Math.abs(Math.sin(a - toYou)));
        if (score > best) { best = score; g = a; }
      }
      inp.goal = g;
      p.goalT = roll(6, 15);
    }

    // His body for the renderer, and his dot on the sketch map (moving even while you stand still).
    function show() {
      const w = p.w;
      L.figureSet(SLOT, window.Figure.place(window.Figure.SLEEPER, w.x, p.feet, w.z, w.yawDeg, body, w.pose));
      state.stale = true;
      S.syncSketch();
    }

    function clearPeople() {
      if (timer) { clearInterval(timer); timer = 0; }
      if (!p) return;
      p = null;
      L.figureClear(SLOT);
      state.stale = true;
      S.syncSketch();   // off the map too
    }

    let left = '';   // why he last left, for the people tools
    function leave(why) {
      left = why;
      clearPeople();
      wait = roll(120, 240);
      requestFrame();
    }

    // Soft and uneven: quieter with distance, darker and quieter again through walls.
    function footfall(d) {
      const r = state.roam, A = r.audio, w = p.w;
      if (!A || !A.far || d > HEAR) return;
      const fl = L.lampFieldAt(w.x, w.z, p.feet + 1.5);
      const clear = p.seen || p.near;
      const k = Math.min(0.5, 1.6 / Math.max(1, d)) * (clear ? 1 : 0.45) * (0.5 + 0.7 * Math.random()) * (w.stumbleNow ? 1.6 : 1);
      const pan = Math.sin(Math.atan2(w.x - cam.eye[0], w.z - cam.eye[2]) - cam.yaw * DEG) * 0.8;
      A.far(fl.vari, fl.ceilH, pan, k, clear ? 1100 : 420);
    }

    function advance(dt) {
      const r = state.roam, w = p.w;
      p.age += dt; p.goalT -= dt; p.chkT -= dt;
      const dx = r.x - w.x, dz = r.z - w.z, d = Math.hypot(dx, dz);
      // Stuck at a wall for a while: another way.
      let stuck = false;
      if (p.chkT <= 0) {
        stuck = Math.hypot(w.x - p.chkX, w.z - p.chkZ) < 0.8;
        p.chkX = w.x; p.chkZ = w.z; p.chkT = 2.5;
      }
      // Turn off before he walks into you.
      if (stuck || p.goalT <= 0 || (d < SHY && Math.sin(inp.goal) * dx + Math.cos(inp.goal) * dz > 0)) pickGoal();
      window.Stride.step(w, dt, inp);
      const sup = L.supportAt(w.x, w.z, p.feet + 0.3);
      // The building closed over him, or the floor went from under him: he is not there any more.
      if (sup.solid) { leave('wall'); return; }
      if (Math.abs(sup.floorY - p.feet) > 0.5) { leave('drop'); return; }
      p.feet = sup.floorY;
      show();
      p.near = inView(w.x, w.z, p.feet);
      if (p.seen || p.near) p.unseen = 0; else p.unseen += dt;
      if (!p.seen && !p.near) {
        if (d > GONE) { leave('far'); return; }
        if (p.age > LIFE && p.unseen > 8) { leave('old'); return; }
        if (Math.abs(p.feet - (r.ey - r.eyeH)) > 2) { leave('storey'); return; }
      }
      if (w.footfall) footfall(d);
    }

    // How many of his pixels the frames since the last look drew (none drawn: no news).
    function sight() {
      const n = L.figureSeen(SLOT);
      if (n >= 0) p.seen = n > 6;
    }

    // From the frame loop (every roaming frame) and the 4 Hz timer while he is out.
    function stepPeople(now) {
      const dt = lastT ? Math.min((now - lastT) / 1000, 0.25) : 0;
      lastT = now;
      const r = state.roam;
      if (p) sight();
      if (!r || !on || manual || dt === 0) return;
      if (!p) {
        if (r.intro || state.noclip) return;
        wait -= dt;
        if (wait <= 0 && !spawn(false)) wait = roll(4, 10);
        return;
      }
      advance(dt);
    }

    function tick() {
      if (!state.visible || !state.roam) { lastT = 0; return; }
      if (state.raf || manual) return;
      stepPeople(performance.now());
      // Roughly in front and 0.4 m on since the last look: draw a frame to see if he shows.
      if (p && p.near && !p.seen && Math.hypot(p.w.x - p.lookX, p.w.z - p.lookZ) > 0.4) {
        p.lookX = p.w.x; p.lookZ = p.w.z;
        requestFrame();
      }
    }

    const peopleBusy = () => !!p && p.seen && !manual;

    function setPeople(want) {
      on = !!want;
      try { localStorage.setItem('level0-people', on ? 'on' : 'off'); } catch (e) { /* private mode */ }
      if (!on) { clearPeople(); requestFrame(); }
      syncSettings();
    }

    // ?bench: the people tools turn him on, put him down and step him by hand.
    //   { on }                 people on or off for this page (not remembered)
    //   { summon: true }       put him down now, by the spawn rules minus the depth and timer
    //   { at: [x, z, yaw] }    put him down there, heading yaw degrees
    //   { manual, tick, dt }   manual stops real time; tick steps him n frames of dt seconds
    //   { clear: true }        take him away
    // Returns { x, z, feet, yaw, seen, near, age, steps } while he is out (seen: the frames
    // drawn since the last call showed him), else { left } (why he went).
    function peopleTool(o = {}) {
      if (o.on !== undefined) { on = !!o.on; if (!on) clearPeople(); }
      if (o.manual !== undefined) manual = !!o.manual;
      if (o.clear) clearPeople();
      if (state.roam && (o.summon || o.at) && window.Stride && window.Figure) { clearPeople(); spawn(true, o.at); }
      if (p) sight();
      if (p && o.tick) {
        const dt = o.dt || 1 / 30;
        for (let i = 0; i < o.tick && p; i++) advance(dt);
      }
      if (!p) { requestFrame(); return { left }; }
      requestFrame();
      return { x: p.w.x, z: p.w.z, feet: p.feet, yaw: p.w.yawDeg, seen: p.seen, near: p.near, age: p.age, steps: p.w.steps };
    }

    // Where he is, for the sketch map's tracker (14-sketch.js); null while he is away.
    const at = { x: 0, z: 0, y: 0, yaw: 0 };
    function sleeperAt() {
      if (!p) return null;
      at.x = p.w.x; at.z = p.w.z; at.y = p.feet; at.yaw = p.w.yawDeg;
      return at;
    }

    // "Take me to the Sleeper" (Settings): if he is away he comes now (his timer and the
    // core-rooms rule waived, People in the halls turned on), then you are put 5 to 7 m from
    // him on his floor, facing him with nothing in between. False if no spot was found.
    function meetSleeper() {
      if (!state.roam || !window.Stride || !window.Figure) return false;
      if (!on) setPeople(true);
      for (let n = 0; n < 4 && !p; n++) spawn(true);
      if (!p) return false;
      const w = p.w;
      for (let n = 0; n < 120; n++) {
        const a = Math.random() * TAU, d = roll(5, 7);
        const x = w.x + Math.sin(a) * d, z = w.z + Math.cos(a) * d;
        if (!open(x, z, p.feet) || !L.visible3(x, p.feet + 1.5, z, w.x, p.feet + 1.3, w.z)) continue;
        S.roamTo(x, z, Math.atan2(w.x - x, w.z - z) * R2D, 0, p.feet);
        p.age = 0; p.unseen = 0;
        pickGoal();
        return true;
      }
      return false;
    }

    Object.assign(S, { stepPeople, peopleBusy, clearPeople, peopleOn: () => on, setPeople, peopleTool, sleeperAt, meetSleeper });
    return function link() { ({ requestFrame, syncSettings } = S); };
  }
  (win.WorldParts || (win.WorldParts = {}))['16-people'] = install;
})(window);
