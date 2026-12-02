/* People in the halls (docs/PEOPLE.md, phase 5). Now and then, out in the maze during free
   roam, the Sleeper is somewhere in the building. He walks his own way (shared/stride.js, the
   drunk walk), mostly across your path, and turns off when you come close; he never follows.
   He is only ever put down out of sight, 9 to 18 m off, so you meet him round a corner or at
   the far end of a corridor, and you may hear him first: soft, uneven footfalls, muffled
   through the walls. He leaves when he is far and unseen, when he has been out a while and
   nobody is looking, or when the building re-collapses under him. Never in the tour; never
   under ?bench unless a tool asks (__l0.people). Setting: "People in the halls", on by default.
   "Take me to the Sleeper" (Settings) calls him if he is away and puts you a few metres from him.
   If the floor drops away under him (a hole, a pit, a shaft) he falls limp (shared/ragdoll.js)
   onto whatever is below, with a thud, lies there a moment and gets up the way he landed,
   then walks on from there. A shaft with no bottom in sight takes him for good. How drunk he
   is drifts up and down while he is out (Stride.drift), and at his drunkest a stumble now and
   then trips him flat on his own floor, the same fall.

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
    let rag = null;                     // his limp body, made once (shared/ragdoll.js)
    const body = {};
    // A ball of radius r at height y pushed out of the solid cells around it, as [x, z] (cq).
    const cq = [0, 0];
    function cellPush(x, z, r, y) {
      for (let it = 0; it < 2; it++) {
        let moved = false;
        const cx = Math.floor(x), cz = Math.floor(z);
        for (let j = cz - 1; j <= cz + 1; j++) for (let i = cx - 1; i <= cx + 1; i++) {
          if (!L.isSolid(i, j, y)) continue;
          const px = x < i ? i : x > i + 1 ? i + 1 : x, pz = z < j ? j : z > j + 1 ? j + 1 : z;
          const dx = x - px, dz = z - pz, d = Math.hypot(dx, dz);
          if (d >= r) continue;
          if (d > 1e-9) { x += dx / d * (r - d); z += dz / d * (r - d); }
          else {
            const l = x - i, rr = i + 1 - x, t = z - j, b = j + 1 - z, m = Math.min(l, rr, t, b);
            if (m === l) x = i - r; else if (m === rr) x = i + 1 + r; else if (m === t) z = j - r; else z = j + 1 + r;
          }
          moved = true;
        }
        if (!moved) break;
      }
      cq[0] = x; cq[1] = z;
      return cq;
    }

    // Walls at his level: cells solid on that storey, and the deep maze's 0.45 m wall slabs,
    // which have no cell of their own: a point inside one is within 0.25 of a face, so a
    // circle of 0.25 there is moved (segPush flags only what it could not push clear). And
    // guardrails, for his body. His body is pushed out of all three: solid cells too, or a
    // drunk lurch would carry him into one.
    const wallAt = (x, z, feet) => {
      if (L.isSolid(x, z, feet)) return true;
      const q = L.segPush(x, z, 0.25, feet, 1.75, 0.35);
      return q[2] === 1 || Math.abs(q[0] - x) + Math.abs(q[1] - z) > 1e-6;
    };
    const inp = { speed: 0.9, run: 0, goal: NaN,
      solid: (x, z) => wallAt(x, z, p.feet),
      push: (x, z, r) => {
        const c = cellPush(x, z, r, p.feet);
        const q = L.segPush(c[0], c[1], r, p.feet, 1.75, 0.35);
        return L.propPush(q[0], q[1], r, p.feet + 0.05, p.feet + 1.75);
      } };

    // In the picture: inside the frame's width (plus a body's breadth), within 30 m, and
    // nothing solid in between, eye to the point (x, y, z) of him.
    function inView(x, z, y) {
      const dx = x - cam.eye[0], dz = z - cam.eye[2], d2 = dx * dx + dz * dz;
      if (d2 > 30 * 30) return false;
      const half = Math.atan2(state.view.w * 0.5, state.view.f) * R2D + 40 / Math.sqrt(d2 + 1);
      if (d2 > 1.5 && Math.abs(wrap(Math.atan2(dx, dz) * R2D - cam.yaw)) > half) return false;
      return L.visible3(cam.eye[0], cam.eye[1], cam.eye[2], x, y, z);
    }

    // The world his limp body falls through: floors and ceilings under each joint, and walls,
    // solid cells and guardrails at its height pushing it out. Over a shaft supportAt answers
    // with the storey at its bottom, whose ceiling is below him: open above, so no ceiling.
    const ragWorld = {
      ground(x, y, z, out) {
        const s = L.supportAt(x, z, y);
        out[0] = s.solid ? -Infinity : s.floorY;
        out[1] = s.solid || s.ceilY <= y ? Infinity : s.ceilY;
      },
      push(x, y, z, r) {
        const c = cellPush(x, z, r, y);
        const q = L.segPush(c[0], c[1], r, y - r, 2 * r, 0.05);
        return L.propPush(q[0], q[1], r, y - r, y + r);
      },
    };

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
          if (!open(cx, cz, feet) || inView(cx, cz, feet + 1.3)) continue;
          if (!force && L.lampFieldAt(cx, cz, feet + 1.5).depth < DEPTH) continue;
          x = cx; z = cz; break;
        }
      }
      if (Number.isNaN(x)) return false;
      const w = window.Stride.create(window.Figure.SLEEPER, (Math.random() * 4294967296) >>> 0, 0.85);
      window.Stride.drift(w, 0.62, 1.0);
      if (!rag && window.Ragdoll) {
        // He gets up into the walker's own standing pose, so the walk picks up without a jump.
        const sw = window.Stride.create(window.Figure.SLEEPER, 1, 0.85);
        window.Stride.reset(sw, 0, 0, 0);
        rag = window.Ragdoll.create(window.Figure.SLEEPER, (Math.random() * 4294967296) >>> 0, sw.pose.pos.slice());
      }
      p = { w, feet: L.supportAt(x, z, feet + 0.3).floorY, age: 0, unseen: 0, goalT: 0, seen: false, near: false,
        lookX: x, lookZ: z, chkX: x, chkZ: z, chkT: 2.5, down: false, thudT: 0 };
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
      if (p.down) L.figureSet(SLOT, window.Figure.place(window.Figure.SLEEPER, rag.x, rag.y, rag.z, 0, body, rag.pose));
      else L.figureSet(SLOT, window.Figure.place(window.Figure.SLEEPER, w.x, p.feet, w.z, w.yawDeg, body, w.pose));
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

    // Soft and uneven: quieter with distance, darker and quieter again through walls. A body
    // landing is the same sound, louder by how hard it hit.
    function footfall(d, x, z, y, loud) {
      const r = state.roam, A = r.audio;
      if (!A || !A.far || d > HEAR) return;
      const fl = L.lampFieldAt(x, z, y + 1.5);
      const clear = p.seen || p.near;
      const k = Math.min(0.5 * loud, 1.6 * loud / Math.max(1, d)) * (clear ? 1 : 0.45) * (0.5 + 0.7 * Math.random());
      const pan = Math.sin(Math.atan2(x - cam.eye[0], z - cam.eye[2]) - cam.yaw * DEG) * 0.8;
      A.far(fl.vari, fl.ceilH, pan, k, clear ? 1100 : 420);
    }

    // The floor went from under him: limp, falling, landing, lying, getting up.
    function fallStep(dt) {
      const r = state.roam, w = p.w;
      window.Ragdoll.step(rag, dt, ragWorld);
      p.thudT -= dt;
      const d = Math.hypot(r.x - rag.x, r.z - rag.z);
      if (rag.impact > 2.5 && p.thudT <= 0) { footfall(d, rag.x, rag.z, rag.gy, Math.min(2.2, rag.impact / 3)); p.thudT = 0.3; }
      else if (rag.crawlStep && p.thudT <= 0) { footfall(d, rag.x, rag.z, rag.gy, 0.55); p.thudT = 0.35; }
      // Down a shaft with no floor for 5 s: gone.
      if (rag.state === 'fall' && rag.tFall > 5) { leave('fell'); return; }
      if (rag.state === 'up') {
        p.down = false; p.feet = rag.floor;
        window.Stride.reset(w, rag.ax, rag.az, rag.ayaw);
        p.chkX = w.x; p.chkZ = w.z; p.chkT = 2.5;
        pickGoal();
      }
      show();
      p.near = p.down ? inView(rag.x, rag.z, rag.P[1]) : inView(w.x, w.z, p.feet + 1.3);
      if (p.seen || p.near) p.unseen = 0; else p.unseen += dt;
      if (!p.seen && !p.near) {
        if (d > GONE) { leave('far'); return; }
        // Fallen to another storey: still there a while, for you to look over the edge.
        if (Math.abs(rag.gy - (r.ey - r.eyeH)) > 2 && rag.state !== 'fall' && p.unseen > 6) { leave('storey'); return; }
      }
    }

    function advance(dt) {
      if (p.down) { p.age += dt; fallStep(dt); return; }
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
      // The building closed over him: he is not there any more. The floor went from under
      // him: he falls.
      if (sup.solid) { leave('wall'); return; }
      if (sup.floorY < p.feet - 0.5 && rag) { fall(0); return; }
      if (Math.abs(sup.floorY - p.feet) > 0.5) { leave('drop'); return; }
      p.feet = sup.floorY;
      // A stumble he did not catch: down on his own floor.
      if (w.fallNow && rag) { fall(1); return; }
      show();
      p.near = inView(w.x, w.z, p.feet + 1.3);
      if (p.seen || p.near) p.unseen = 0; else p.unseen += dt;
      if (!p.seen && !p.near) {
        if (d > GONE) { leave('far'); return; }
        if (p.age > LIFE && p.unseen > 8) { leave('old'); return; }
        if (Math.abs(p.feet - (r.ey - r.eyeH)) > 2) { leave('storey'); return; }
      }
      if (w.footfall) footfall(d, w.x, w.z, p.feet, w.stumbleNow ? 1.6 : 1);
    }

    // Limp from here: the floor went from under him (trip 0), or he tripped (trip 1).
    function fall(trip) {
      window.Ragdoll.start(rag, p.w, p.feet, trip);
      p.down = true; p.thudT = 0; p.unseen = 0;
      show();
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
    // Returns { x, z, feet, yaw, seen, near, age, steps, down, T } while he is out (seen: the frames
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
      const a = locate();
      return { x: a.x, z: a.z, feet: a.y, yaw: a.yaw, seen: p.seen, near: p.near, age: p.age, steps: p.w.steps,
        down: p.down ? rag.state : '', crawling: p.down ? !!rag.crawling : false, pace: p.down ? rag.pace : 1, T: p.w.T };
    }

    // Where he is, for the sketch map's tracker (14-sketch.js); null while he is away. Down,
    // it is his pelvis over the floor under it.
    const at = { x: 0, z: 0, y: 0, yaw: 0 };
    function locate() {
      if (p.down) { at.x = rag.x; at.z = rag.z; at.y = rag.gy; at.yaw = rag.ayaw * R2D; }
      else { at.x = p.w.x; at.z = p.w.z; at.y = p.feet; at.yaw = p.w.yawDeg; }
      return at;
    }
    function sleeperAt() { return p ? locate() : null; }

    // "Take me to the Sleeper" (Settings): if he is away he comes now (his timer and the
    // core-rooms rule waived, People in the halls turned on), then you are put 5 to 7 m from
    // him on his floor, facing him with nothing in between. False if no spot was found.
    function meetSleeper() {
      if (!state.roam || !window.Stride || !window.Figure) return false;
      if (!on) setPeople(true);
      for (let n = 0; n < 4 && !p; n++) spawn(true);
      if (!p) return false;
      const a = locate(), hx = a.x, hz = a.z, feet = a.y;
      for (let n = 0; n < 120; n++) {
        const ang = Math.random() * TAU, d = roll(5, 7);
        const x = hx + Math.sin(ang) * d, z = hz + Math.cos(ang) * d;
        if (!open(x, z, feet) || !L.visible3(x, feet + 1.5, z, hx, feet + (p.down ? 0.3 : 1.3), hz)) continue;
        S.roamTo(x, z, Math.atan2(hx - x, hz - z) * R2D, 0, feet);
        p.age = 0; p.unseen = 0;
        if (!p.down) pickGoal();
        return true;
      }
      return false;
    }

    Object.assign(S, { stepPeople, peopleBusy, clearPeople, peopleOn: () => on, setPeople, peopleTool, sleeperAt, meetSleeper });
    return function link() { ({ requestFrame, syncSettings } = S); };
  }
  (win.WorldParts || (win.WorldParts = {}))['16-people'] = install;
})(window);
