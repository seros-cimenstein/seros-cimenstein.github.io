/* People in the halls (docs/PEOPLE.md, phase 5). Now and then, out in the maze during free
   roam, the Sleeper is somewhere in the building. His behaviour drifts smoothly and
   unpredictably: slow heavy shuffles, drunk ambles, hurried lurches, erratic run bursts
   and dazed swaying pauses. He sometimes crosses your path, sometimes wanders off, and
   sometimes drifts or lurches right toward you before pausing, veering past or turning away
   — never clipping into you.

   He starts out of sight, 9 to 18 m off, so you meet him round a corner or at
   the far end of a corridor, and you may hear him first: soft, uneven footfalls, muffled
   through the walls. He leaves when he is far and unseen, when he has been out a while and
   nobody is looking, or when the building re-collapses under him. Never in the tour; never
   under ?bench unless a tool asks (__l0.people). Setting: "People in the halls", on by default.
   "Take me to the Sleeper" (Settings) calls him if he is away and puts you a few metres from him.
   He stays on walkable floor rather than stepping over a pit or into a shaft.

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
    const PI = Math.PI, TAU = PI * 2, R2D = 180 / PI;
    const NEAR = 9, FAR = 18;           // spawn ring, metres from you
    const GONE = 35;                    // unseen and this far: he has wandered off
    const LIFE = 120;                   // seconds out before he may leave unseen
    const HEAR = 24;                    // footfalls carry this far
    const DEPTH = 2;                    // not in the core rooms: out in the maze
    const PERSONAL = 1.08;              // soft bubble around the player so approaches never clip
    const HEIGHT = 1.75;                 // standing collision height
    const STEP = 0.5;                    // beyond this floor change he needs a different route
    // Ankle to foot joint (8.1 cm), toe offset (4.5), capsule radius (4) and fur (~2).
    const SHOE = 0.19;
    const MOODS = new Set(['creep', 'amble', 'lurch', 'run', 'pause']);
    const roll = (a, b) => a + Math.random() * (b - a);
    const wrapRad = (a) => { while (a > PI) a -= TAU; while (a < -PI) a += TAU; return a; };

    let on = false;
    if (!bench) { try { on = localStorage.getItem('level0-people') !== 'off'; } catch (e) { on = true; } }
    let wait = roll(40, 90);            // seconds of walking until he may come; then 2 to 4 min
    let p = null, lastT = 0, timer = 0, manual = false;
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

    // Keep him out of the player's camera cylinder when approaching on the same storey.
    const pq = [0, 0];
    function playerPush(x, z, r, y) {
      const ro = state.roam;
      if (ro && Math.abs(y - (ro.ey - ro.eyeH)) < 1.5) {
        const dx = x - ro.x, dz = z - ro.z, d = Math.hypot(dx, dz), minD = PERSONAL + r * 0.35;
        if (d < minD) {
          if (d > 1e-6) { x = ro.x + dx / d * minD; z = ro.z + dz / d * minD; }
          else { x = ro.x + minD; }
        }
      }
      pq[0] = x; pq[1] = z;
      return pq;
    }

    // Walls at his level: solid cells on that storey, deep maze's 0.45 m wall slabs, guardrails.
    const wallAt = (x, z, feet, radius = 0.25) => {
      if (L.isSolid(x, z, feet)) return true;
      const q = L.segPush(x, z, radius, feet, HEIGHT, 0.35);
      return q[2] === 1 || Math.abs(q[0] - x) + Math.abs(q[1] - z) > 1e-6;
    };

    function shoeClear(x, z, feet) {
      if (wallAt(x, z, feet, SHOE)) return false;
      // A cell wall can catch the edge of the shoe even when its centre is on carpet.
      const ix = Math.floor(x), iz = Math.floor(z);
      const nx = x - ix < SHOE ? ix - 1 : ix + 1 - x < SHOE ? ix + 1 : ix;
      const nz = z - iz < SHOE ? iz - 1 : iz + 1 - z < SHOE ? iz + 1 : iz;
      if (nx !== ix && L.isSolid(nx, iz, feet) || nz !== iz && L.isSolid(ix, nz, feet)) return false;
      if (nx === ix || nz === iz) return true;
      const dx = x - Math.max(nx, Math.min(nx + 1, x)), dz = z - Math.max(nz, Math.min(nz + 1, z));
      return dx * dx + dz * dz >= SHOE * SHOE || !L.isSolid(nx, nz, feet);
    }

    function hasFloor(sup, feet) {
      return !sup.solid && Math.abs(sup.floorY - feet) <= STEP && sup.ceilY - sup.floorY >= HEIGHT;
    }

    // Check the floor along the whole proposed move, including any wall/player correction.
    // A landing on the same storey doesn't imply there is carpet between here and there.
    function floorSpan(x0, z0, x, z, feet, shoe = false) {
      const dx = x - x0, dz = z - z0, n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.05));
      // Cutouts occupy grid cells. Sample each crossed cell as well, even if the route
      // only clips its corner between two of the regular probes.
      const gridT = (a, d) => d > 0 ? (Math.floor(a) + 1 - a) / d :
        d < 0 ? (Math.ceil(a) - 1 - a) / d : Infinity;
      let tx = gridT(x0, dx), tz = gridT(z0, dz);
      const at = t => {
        const sx = t === 1 ? x : x0 + dx * t, sz = t === 1 ? z : z0 + dz * t;
        return (!shoe || shoeClear(sx, sz, feet)) && hasFloor(L.supportAt(sx, sz, feet + 0.3), feet);
      };
      for (let i = 1, prev = 0; i <= n;) {
        const t = Math.min(i / n, tx, tz);
        if (((t === tx || t === tz || prev !== (i - 1) / n) && !at((prev + t) / 2)) || !at(t)) return prev;
        if (t === tx) tx += 1 / Math.abs(dx);
        if (t === tz) tz += 1 / Math.abs(dz);
        if (t === i / n) i++;
        prev = t;
      }
      return 1;
    }

    function sleeperTerrain(level, avoidPlayer) {
      return {
        solid: (x, z) => {
          const feet = level();
          return wallAt(x, z, feet) || !hasFloor(L.supportAt(x, z, feet + 0.3), feet);
        },
        ground: (x, y, z, out) => {
          const feet = level(), sup = L.supportAt(x, z, feet + 0.3);
          out[0] = hasFloor(sup, feet) ? sup.floorY : NaN;
          out[1] = sup.ceilY;
        },
        floorSpan: (x0, z0, x, z) => floorSpan(x0, z0, x, z, level()),
        footSpan: (x0, z0, x, z) => floorSpan(x0, z0, x, z, level(), true),
        push: (x, y, z, r) => {
          const feet = level(), c = cellPush(x, z, r, feet);
          const q = L.segPush(c[0], c[1], r, feet, HEIGHT, 0.35);
          const pr = L.propPush(q[0], q[1], r, feet + 0.05, feet + HEIGHT);
          return avoidPlayer && r >= 0.25 ? playerPush(pr[0], pr[1], r, feet) : pr;
        },
      };
    }

    const world = sleeperTerrain(() => p.feet, true);
    const inp = { speed: 0.8, run: 0, goal: NaN };

    function inView(x, z, y) {
      const dx = x - cam.eye[0], dz = z - cam.eye[2], d2 = dx * dx + dz * dz;
      if (d2 > 30 * 30) return false;
      const half = Math.atan2(state.view.w * 0.5, state.view.f) * R2D + 40 / Math.sqrt(d2 + 1);
      if (d2 > 1.5 && Math.abs(wrap(Math.atan2(dx, dz) * R2D - cam.yaw)) > half) return false;
      return L.visible3(cam.eye[0], cam.eye[1], cam.eye[2], x, y, z);
    }

    // A room-sized bit of floor at your level.
    function open(x, z, feet) {
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (wallAt(x + i * 0.7, z + j * 0.7, feet)) return false;
      const sup = L.supportAt(x, z, feet + 0.3);
      return !sup.solid && Math.abs(sup.floorY - feet) < 0.3 && sup.ceilY - sup.floorY > 2.1;
    }

    // Open, supported floor ahead of (x, z) along heading a, up to 12 m.
    function freeRun(x, z, a, feet) {
      const s = Math.sin(a), c = Math.cos(a);
      let d = 0.5;
      while (d < 12) {
        const px = x + s * d, pz = z + c * d, sup = L.supportAt(px, pz, feet + 0.3);
        if (!hasFloor(sup, feet) || wallAt(px, pz, sup.floorY)) break;
        feet = sup.floorY;
        d += 0.5;
      }
      return d;
    }

    // Pick a smoothly fading locomotion mood: slow shuffle, drunk amble, hurried lurch,
    // erratic run burst, or dazed standing pause.
    function pickMood(forceMood) {
      const r = state.roam, w = p.w;
      const d = Math.hypot(r.x - w.x, r.z - w.z);
      let m = forceMood;
      if (!MOODS.has(m)) {
        const u = Math.random();
        if (u < 0.26) m = 'creep';
        else if (u < 0.70) m = 'amble';
        else if (u < 0.82) m = 'lurch';
        else if (u < 0.85) m = 'run';
        else m = 'pause';
      }
      // Don't start a run right into a dead end.
      if (m === 'run' && freeRun(w.x, w.z, p.goalTarget, p.feet) < 3.0) m = 'amble';
      p.mood = m;
      if (m === 'creep') { p.speedGoal = roll(0.18, 0.30); p.runGoal = 0; p.moodT = roll(5, 11); }
      else if (m === 'amble') { p.speedGoal = roll(0.30, 0.50); p.runGoal = 0; p.moodT = roll(6, 13); }
      else if (m === 'lurch') { p.speedGoal = roll(0.55, 0.75); p.runGoal = roll(0, 0.10); p.moodT = roll(3, 6); }
      else if (m === 'run') { p.speedGoal = roll(1.00, 1.30); p.runGoal = roll(0.35, 0.55); p.moodT = roll(1.8, 3.2); }
      else if (m === 'pause') { p.speedGoal = roll(0.03, 0.11); p.runGoal = 0; p.moodT = roll(2.4, 5.6); }
      // Slightly longer pause if right beside you.
      if (m === 'pause' && d < 3.5) p.moodT = roll(2.2, 4.8);
    }

    // Where he means to go: unpredictably approaches you, crosses your path, or wanders away.
    // The chosen bearing eases smoothly into inp.goal so turns fade instead of snapping.
    function pickGoal(forceIntent) {
      const r = state.roam, w = p.w;
      const dx = r.x - w.x, dz = r.z - w.z, d = Math.hypot(dx, dz);
      const toYou = Math.atan2(dx, dz);
      let intent = forceIntent;
      if (!intent) {
        const u = Math.random();
        if (d > 3.2 && d < 24 && u < 0.35) intent = 'approach';
        else if (u < 0.72) intent = 'cross';
        else intent = 'away';
      }
      p.intent = intent;
      let g = toYou + PI, best = -1;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU + roll(-0.22, 0.22);
        const off = Math.abs(wrap((a - toYou) * R2D));
        const runLen = freeRun(w.x, w.z, a, p.feet);
        let bias = 1;
        if (intent === 'approach') {
          if (off > 55) continue;
          bias = (1.6 - off / 55) * (runLen >= 1.5 ? 1.2 : 0.4);
        } else if (intent === 'cross') {
          if (off < 30 || off > 150) continue;
          bias = 0.7 + 0.9 * Math.abs(Math.sin(a - toYou));
        } else {
          if (off < 80) continue;
          bias = 0.8 + 0.6 * (off / 180);
        }
        const score = runLen * roll(0.6, 1.4) * bias;
        if (score > best) { best = score; g = a; }
      }
      // Fallback if the chosen cone was blocked by a wall right ahead.
      if (best < 0) {
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * TAU + roll(-0.2, 0.2);
          const score = freeRun(w.x, w.z, a, p.feet) * roll(0.6, 1.4);
          if (score > best) { best = score; g = a; }
        }
      }
      p.goalTarget = g;
      if (!Number.isFinite(inp.goal)) inp.goal = g;
      p.goalT = intent === 'approach' ? roll(5, 11) : roll(6, 14);
    }

    function spawn(force, at, opts = {}) {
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
      if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
      const sup = L.supportAt(x, z, feet + 0.3);
      if (!hasFloor(sup, feet)) return false;
      const w = window.Ragdoll.create(window.Figure.SLEEPER, (Math.random() * 4294967296) >>> 0);
      const yawRad = at && at[2] !== undefined ? at[2] * DEG : NaN;

      p = {
        w, feet: sup.floorY, age: 0, unseen: 0, goalT: 0, moodT: 0, seen: false, near: false,
        lookX: x, lookZ: z, chkX: x, chkZ: z, chkT: 2.5,
        mood: 'amble', intent: 'cross', speedGoal: 0.8, runGoal: 0, goalTarget: 0, closeCD: 0,
      };
      L.figureSeen(SLOT);
      w.x = x; w.z = z;
      inp.goal = NaN;
      // A bench placement with an explicit heading should demonstrate that walk,
      // not immediately turn to follow the test camera unless asked to approach.
      pickGoal(opts.intent || (at && Number.isFinite(yawRad) ? 'cross' : undefined));
      const heading = Number.isFinite(yawRad) ? yawRad : p.goalTarget;
      inp.goal = heading; p.goalTarget = heading;
      window.Ragdoll.walk(w, x, z, p.feet, heading);
      if (w.walkFeet.some(f => world.solid(f.x, f.z))) { p = null; return false; }
      pickMood(opts.mood);
      // Start smoothly near his initial mood speed.
      inp.speed = p.speedGoal * roll(0.65, 1.0);
      inp.run = p.runGoal * 0.5;
      lastT = 0;
      show();
      if (!timer) timer = setInterval(tick, 250);
      return true;
    }

    function show() {
      const w = p.w;
      // Ragdoll's pose already includes the body's world heading and lean.
      L.figureSet(SLOT, window.Figure.place(window.Figure.SLEEPER, w.x, w.y, w.z, 0, body, w.pose));
      state.stale = true;
      S.syncSketch();
    }

    function clearPeople() {
      if (timer) { clearInterval(timer); timer = 0; }
      if (!p) return;
      p = null;
      L.figureClear(SLOT);
      state.stale = true;
      S.syncSketch();
    }

    let left = '';
    function leave(why) {
      left = why;
      clearPeople();
      wait = roll(120, 240);
      requestFrame();
    }

    function footfall(d, x, z, y, loud) {
      const r = state.roam, A = r.audio;
      if (!A || !A.far || d > HEAR) return;
      const fl = L.lampFieldAt(x, z, y + 1.5);
      const clear = p.seen || p.near;
      const k = Math.min(0.5 * loud, 1.6 * loud / Math.max(1, d)) * (clear ? 1 : 0.45) * (0.5 + 0.7 * Math.random());
      const pan = Math.sin(Math.atan2(x - cam.eye[0], z - cam.eye[2]) - cam.yaw * DEG) * 0.8;
      A.far(fl.vari, fl.ceilH, pan, k, clear ? 1100 : 420);
    }

    function advance(dt) {
      const r = state.roam, w = p.w;
      p.age += dt; p.goalT -= dt; p.moodT -= dt; p.chkT -= dt; p.closeCD -= dt;
      const dx = r.x - w.x, dz = r.z - w.z, d = Math.hypot(dx, dz);

      // Smoothly ease speed, run blend and heading toward live goals (fading feel, no snaps).
      inp.speed += (p.speedGoal - inp.speed) * Math.min(1, dt * 0.95);
      inp.run += (p.runGoal - inp.run) * Math.min(1, dt * 0.85);
      if (Number.isFinite(inp.goal) && Number.isFinite(p.goalTarget)) {
        inp.goal = wrapRad(inp.goal + wrapRad(p.goalTarget - inp.goal) * Math.min(1, dt * 1.45));
      }

      // Stuck at a wall while trying to move: pick a fresh bearing.
      let stuck = false;
      if (p.chkT <= 0) {
        // A slow mood and its initial weight transfer are not a blocked route.
        stuck = p.speedGoal > 0.15 && Math.hypot(w.x - p.chkX, w.z - p.chkZ) < Math.min(0.65, p.speedGoal);
        p.chkX = w.x; p.chkZ = w.z; p.chkT = 2.5;
      }

      // Close-range unpredictable reaction when approaching or meeting the player.
      if (d < 2.6 && p.closeCD <= 0) {
        p.closeCD = roll(4.5, 9.0);
        const u = Math.random();
        if (u < 0.50) { pickMood('pause'); }
        else if (u < 0.78) { pickGoal('cross'); pickMood(Math.random() < 0.5 ? 'creep' : 'amble'); }
        else { pickGoal('away'); pickMood(Math.random() < 0.35 ? 'run' : 'amble'); }
      } else {
        if (p.moodT <= 0) pickMood();
        if (stuck || p.goalT <= 0) pickGoal();
      }

      // While approaching, gently refresh bearing toward the player so he actually closes in.
      if (p.intent === 'approach' && d > 2.5) {
        const toYou = Math.atan2(dx, dz);
        if (freeRun(w.x, w.z, toYou, p.feet) > 1.8) {
          p.goalTarget = wrapRad(p.goalTarget + wrapRad(toYou - p.goalTarget) * Math.min(1, dt * 0.7));
        }
      }

      // The maze may re-form under a stationary Sleeper; never render him without a floor.
      const start = L.supportAt(w.x, w.z, p.feet + 0.3);
      if (!hasFloor(start, p.feet)) { leave(start.solid ? 'wall' : 'drop'); return; }
      p.feet = start.floorY;
      window.Ragdoll.step(w, dt, world, inp);
      if (w.wk.blocked && p.goalT > 0.4) p.goalT = 0.4;
      const land = L.supportAt(w.x, w.z, p.feet + 0.3);
      if (!hasFloor(land, p.feet)) { leave(land.solid ? 'wall' : 'drop'); return; }
      p.feet = land.floorY;
      show();
      p.near = inView(w.x, w.z, p.feet + 1.3);
      if (p.seen || p.near) p.unseen = 0; else p.unseen += dt;
      if (!p.seen && !p.near) {
        if (d > GONE) { leave('far'); return; }
        if (p.age > LIFE && p.unseen > 8) { leave('old'); return; }
        if (Math.abs(p.feet - (r.ey - r.eyeH)) > 2) { leave('storey'); return; }
      }
      if (w.wk.footfall) {
        const f = w.walkFeet[w.wk.st];
        footfall(d, f.x, f.z, w.wk.floor, w.wk.caught ? 1.55 : (0.7 + 0.5 * inp.run));
      }
    }

    function sight() {
      const n = L.figureSeen(SLOT);
      if (n >= 0) p.seen = n > 6;
    }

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

    function peopleTool(o = {}) {
      if (o.on !== undefined) { on = !!o.on; if (!on) clearPeople(); }
      if (o.manual !== undefined) manual = !!o.manual;
      if (o.clear) clearPeople();
      if (state.roam && (o.summon || o.at) && window.Ragdoll && window.Figure) {
        clearPeople();
        spawn(true, o.at, o);
      } else if (p) {
        if (MOODS.has(o.mood)) pickMood(o.mood);
        if (o.intent) pickGoal(o.intent);
      }
      if (p) sight();
      if (p && o.tick) {
        const dt = o.dt || 1 / 30;
        for (let i = 0; i < o.tick && p; i++) advance(dt);
      }
      if (!p) { requestFrame(); return { left }; }
      requestFrame();
      const a = locate();
      return {
        x: a.x, z: a.z, feet: a.y, yaw: a.yaw, seen: p.seen, near: p.near, age: p.age, steps: p.w.wk.steps,
        mood: p.mood, intent: p.intent, speed: inp.speed, run: inp.run, T: p.w.wk.temperature,
      };
    }

    const at = { x: 0, z: 0, y: 0, yaw: 0 };
    function locate() {
      at.x = p.w.x; at.z = p.w.z; at.y = p.feet; at.yaw = p.w.wk.yaw * R2D;
      return at;
    }
    function sleeperAt() { return p ? locate() : null; }

    function meetSleeper() {
      if (!state.roam || !window.Ragdoll || !window.Figure) return false;
      if (!on) setPeople(true);
      for (let n = 0; n < 4 && !p; n++) spawn(true);
      if (!p) return false;
      const a = locate(), hx = a.x, hz = a.z, feet = a.y;
      for (let n = 0; n < 120; n++) {
        const ang = Math.random() * TAU, d = roll(5, 7);
        const x = hx + Math.sin(ang) * d, z = hz + Math.cos(ang) * d;
        if (!open(x, z, feet) || !L.visible3(x, feet + 1.5, z, hx, feet + 1.3, hz)) continue;
        S.roamTo(x, z, Math.atan2(hx - x, hz - z) * R2D, 0, feet);
        p.age = 0; p.unseen = 0;
        pickGoal();
        return true;
      }
      return false;
    }

    Object.assign(S, { stepPeople, peopleBusy, clearPeople, peopleOn: () => on, setPeople, peopleTool, sleeperAt, meetSleeper, sleeperTerrain });
    return function link() { ({ requestFrame, syncSettings } = S); };
  }
  (win.WorldParts || (win.WorldParts = {}))['16-people'] = install;
})(window);
