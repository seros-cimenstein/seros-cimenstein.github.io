/* People in the halls (docs/PEOPLE.md, phase 5). Now and then, out in the maze during free
   roam, the Sleeper is somewhere in the building. His behaviour drifts smoothly and
   unpredictably: slow heavy shuffles, drunk ambles, hurried lurches, erratic run bursts,
   dazed swaying pauses, and sitting slumped on his ass on the carpet (often near a wall or
   corner, already seated when you turn a corner or lowering himself down mid-roam, then
   heaving himself back up via active-ragdoll physics). He sometimes crosses your path,
   sometimes wanders off, and sometimes drifts or lurches right toward you before pausing,
   veering past, sitting down nearby, or turning away — never clipping into you and never
   snapping abruptly between actions.

   He is only ever put down out of sight, 9 to 18 m off, so you meet him round a corner or at
   the far end of a corridor, and you may hear him first: soft, uneven footfalls, muffled
   through the walls. He leaves when he is far and unseen, when he has been out a while and
   nobody is looking, or when the building re-collapses under him. Never in the tour; never
   under ?bench unless a tool asks (__l0.people). Setting: "People in the halls", on by default.
   "Take me to the Sleeper" (Settings) calls him if he is away and puts you a few metres from him.
   If the floor drops away under him (a hole, a pit, a shaft) or he trips at his drunkest, his
   muscle tone fades out into a solid-volume ragdoll (shared/ragdoll.js) and he recovers via
   active-ragdoll physics (rolling, crawling, sitting up, or heaving upright).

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
    const roll = (a, b) => a + Math.random() * (b - a);
    const wrapRad = (a) => { while (a > PI) a -= TAU; while (a < -PI) a += TAU; return a; };

    let on = false;
    if (!bench) { try { on = localStorage.getItem('level0-people') !== 'off'; } catch (e) { on = true; } }
    let wait = roll(40, 90);            // seconds of walking until he may come; then 2 to 4 min
    let p = null, lastT = 0, timer = 0, manual = false;
    let rag = null;                     // his limp/active-ragdoll body, made once (shared/ragdoll.js)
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
    const wallAt = (x, z, feet) => {
      if (L.isSolid(x, z, feet)) return true;
      const q = L.segPush(x, z, 0.25, feet, 1.75, 0.35);
      return q[2] === 1 || Math.abs(q[0] - x) + Math.abs(q[1] - z) > 1e-6;
    };
    const inp = {
      speed: 0.8, run: 0, goal: NaN,
      solid: (x, z) => wallAt(x, z, p.feet),
      push: (x, z, r) => {
        const c = cellPush(x, z, r, p.feet);
        const q = L.segPush(c[0], c[1], r, p.feet, 1.75, 0.35);
        const pr = L.propPush(q[0], q[1], r, p.feet + 0.05, p.feet + 1.75);
        return playerPush(pr[0], pr[1], r, p.feet);
      },
    };

    function inView(x, z, y) {
      const dx = x - cam.eye[0], dz = z - cam.eye[2], d2 = dx * dx + dz * dz;
      if (d2 > 30 * 30) return false;
      const half = Math.atan2(state.view.w * 0.5, state.view.f) * R2D + 40 / Math.sqrt(d2 + 1);
      if (d2 > 1.5 && Math.abs(wrap(Math.atan2(dx, dz) * R2D - cam.yaw)) > half) return false;
      return L.visible3(cam.eye[0], cam.eye[1], cam.eye[2], x, y, z);
    }

    const ragWorld = {
      ground(x, y, z, out) {
        const s = L.supportAt(x, z, y);
        out[0] = s.solid ? -Infinity : s.floorY;
        out[1] = s.solid || s.ceilY <= y ? Infinity : s.ceilY;
      },
      push(x, y, z, r) {
        const c = cellPush(x, z, r, y);
        const q = L.segPush(c[0], c[1], r, y - r, 2 * r, 0.05);
        const pr = L.propPush(q[0], q[1], r, y - r, y + r);
        return playerPush(pr[0], pr[1], r, y);
      },
    };

    // A room-sized bit of floor at your level.
    function open(x, z, feet) {
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (wallAt(x + i * 0.7, z + j * 0.7, feet)) return false;
      const sup = L.supportAt(x, z, feet + 0.3);
      return !sup.solid && Math.abs(sup.floorY - feet) < 0.3 && sup.ceilY - sup.floorY > 2.1;
    }

    // Open floor ahead of (x, z) along heading a, up to 12 m.
    function freeRun(x, z, a, feet) {
      const s = Math.sin(a), c = Math.cos(a);
      let d = 0.5;
      while (d < 12 && !wallAt(x + s * d, z + c * d, feet)) d += 0.5;
      return d;
    }

    // Look for a nearby wall face so a sitting spawn can lean casually near a wall or corner,
    // facing outward into open floor with legroom (matching the sketch).
    function findWallSit(x, z, feet) {
      let best = null, bestD = 1.6;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU, s = Math.sin(a), c = Math.cos(a);
        for (let d = 0.5; d <= 1.5; d += 0.25) {
          if (!wallAt(x + s * d, z + c * d, feet)) continue;
          if (d < bestD) {
            const sx = x + s * (d - 0.50), sz = z + c * (d - 0.50);
            const face = wrapRad(a + PI + roll(-0.52, 0.52));
            const sup = L.supportAt(sx, sz, feet + 0.3);
            if (!sup.solid && Math.abs(sup.floorY - feet) < 0.3 && freeRun(sx, sz, face, feet) >= 1.4 && !wallAt(sx, sz, feet)) {
              bestD = d;
              best = [sx, sz, face, sup.floorY];
            }
          }
          break;
        }
      }
      return best;
    }

    // Pick a smoothly fading locomotion mood: slow shuffle, drunk amble, hurried lurch,
    // erratic run burst, dazed pause, or lowering himself to sit on his ass.
    function pickMood(forceMood) {
      const r = state.roam, w = p.w;
      const d = Math.hypot(r.x - w.x, r.z - w.z);
      let m = forceMood;
      if (!m) {
        const u = Math.random();
        if (u < 0.18) m = 'creep';
        else if (u < 0.46) m = 'amble';
        else if (u < 0.64) m = 'lurch';
        else if (u < 0.79) m = 'run';
        else if (u < 0.90) m = 'pause';
        else m = 'sit';
      }
      // Don't start a run right into a dead end, or sit right over a floor edge.
      if (m === 'run' && freeRun(w.x, w.z, p.goalTarget, p.feet) < 3.0) m = 'amble';
      if (m === 'sit' && !open(w.x, w.z, p.feet)) m = 'pause';
      p.mood = m;
      p.wantSit = m === 'sit';
      if (m === 'creep') { p.speedGoal = roll(0.32, 0.58); p.runGoal = 0; p.moodT = roll(5, 11); }
      else if (m === 'amble') { p.speedGoal = roll(0.68, 1.05); p.runGoal = 0; p.moodT = roll(6, 13); }
      else if (m === 'lurch') { p.speedGoal = roll(1.15, 1.55); p.runGoal = roll(0.18, 0.42); p.moodT = roll(4, 9); }
      else if (m === 'run') { p.speedGoal = roll(1.85, 2.75); p.runGoal = roll(0.68, 1.0); p.moodT = roll(3.0, 6.8); }
      else if (m === 'pause') { p.speedGoal = roll(0.03, 0.11); p.runGoal = 0; p.moodT = roll(2.4, 5.6); }
      else if (m === 'sit') { p.speedGoal = 0.04; p.runGoal = 0; p.moodT = 6; }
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

    function ensureRag() {
      if (!rag && window.Ragdoll) {
        const sw = window.Stride.create(window.Figure.SLEEPER, 1, 0.85);
        window.Stride.reset(sw, 0, 0, 0);
        rag = window.Ragdoll.create(window.Figure.SLEEPER, (Math.random() * 4294967296) >>> 0, sw.pose.pos.slice());
      }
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
      if (Number.isNaN(x)) return false;
      const w = window.Stride.create(window.Figure.SLEEPER, (Math.random() * 4294967296) >>> 0, 0.85);
      window.Stride.drift(w, 0.62, 1.0);
      ensureRag();

      let floorY = L.supportAt(x, z, feet + 0.3).floorY;
      let startSit = opts.sit === true || (!at && opts.sit !== false && !!rag && Math.random() < 0.32);
      let yawRad = at && at[2] !== undefined ? at[2] * DEG : NaN;
      if (startSit && !at) {
        const ws = findWallSit(x, z, floorY);
        if (ws) { x = ws[0]; z = ws[1]; yawRad = ws[2]; floorY = ws[3]; }
        else yawRad = Math.random() * TAU;
      }

      p = {
        w, feet: floorY, age: 0, unseen: 0, goalT: 0, moodT: 0, seen: false, near: false,
        lookX: x, lookZ: z, chkX: x, chkZ: z, chkT: 2.5, down: false, thudT: 0,
        mood: 'amble', intent: 'cross', speedGoal: 0.8, runGoal: 0, goalTarget: 0,
        wantSit: false, sitT: 0, closeCD: 0,
      };
      L.figureSeen(SLOT);
      w.x = x; w.z = z;
      inp.goal = NaN;
      pickGoal(opts.intent);
      const heading = Number.isFinite(yawRad) ? yawRad : p.goalTarget;
      inp.goal = heading; p.goalTarget = heading;
      window.Stride.reset(w, x, z, heading);
      pickMood(opts.mood);
      // Start smoothly near his initial mood speed (unless spawning seated).
      inp.speed = startSit ? 0 : p.speedGoal * roll(0.65, 1.0);
      inp.run = startSit ? 0 : p.runGoal * 0.5;
      if (startSit && rag) {
        window.Ragdoll.sit(rag, w, floorY, ragWorld, true);
        p.down = true; p.mood = 'sit'; p.sitT = roll(16, 40); p.closeCD = roll(2, 5);
      }
      lastT = 0;
      show();
      if (!timer) timer = setInterval(tick, 250);
      return true;
    }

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

    // Ragdoll state: falling, lying, sitting down, sitting on his ass, crawling, or getting up.
    function fallStep(dt) {
      const r = state.roam, w = p.w;
      window.Ragdoll.step(rag, dt, ragWorld);
      p.thudT -= dt;
      const d = Math.hypot(r.x - rag.x, r.z - rag.z);
      if (rag.impact > 2.2 && p.thudT <= 0) { footfall(d, rag.x, rag.z, rag.gy, Math.min(2.2, rag.impact / 3)); p.thudT = 0.3; }
      else if (rag.crawlStep && p.thudT <= 0) { footfall(d, rag.x, rag.z, rag.gy, 0.55); p.thudT = 0.35; }
      // Down a shaft with no floor for 5 s: gone.
      if (rag.state === 'fall' && rag.tFall > 5) { leave('fell'); return; }
      // Sitting on his ass: waits out a random spell, or occasionally reacts when you walk close.
      if (rag.state === 'sit') {
        p.sitT -= dt;
        p.closeCD -= dt;
        if (p.sitT <= 0) {
          window.Ragdoll.standFromSit(rag, ragWorld);
        } else if (d < 3.4 && p.closeCD <= 0) {
          p.closeCD = roll(4, 9);
          if (Math.random() < 0.45) window.Ragdoll.standFromSit(rag, ragWorld);
        }
      }
      if (rag.state === 'up') {
        p.down = false; p.feet = rag.floor; p.wantSit = false;
        window.Stride.reset(w, rag.ax, rag.az, rag.ayaw);
        p.chkX = w.x; p.chkZ = w.z; p.chkT = 2.5;
        // Fade smoothly back into walking instead of snapping to full speed.
        inp.speed = 0.08; inp.run = 0; inp.goal = rag.ayaw; p.goalTarget = rag.ayaw;
        pickGoal();
        pickMood(Math.random() < 0.35 ? 'creep' : 'amble');
      }
      show();
      const viewY = rag.state === 'sit' ? rag.gy + 0.55 : rag.P[1];
      p.near = p.down ? inView(rag.x, rag.z, viewY) : inView(w.x, w.z, p.feet + 1.3);
      if (p.seen || p.near) p.unseen = 0; else p.unseen += dt;
      if (!p.seen && !p.near) {
        if (d > GONE) { leave('far'); return; }
        if (rag.state === 'sit' && p.age > LIFE + 30 && p.unseen > 12) { leave('old'); return; }
        if (Math.abs(rag.gy - (r.ey - r.eyeH)) > 2 && rag.state !== 'fall' && p.unseen > 6) { leave('storey'); return; }
      }
    }

    function advance(dt) {
      if (p.down) { p.age += dt; fallStep(dt); return; }
      const r = state.roam, w = p.w;
      p.age += dt; p.goalT -= dt; p.moodT -= dt; p.chkT -= dt; p.closeCD -= dt;
      const dx = r.x - w.x, dz = r.z - w.z, d = Math.hypot(dx, dz);

      // Smoothly ease speed, run blend and heading toward live goals (fading feel, no snaps).
      inp.speed += (p.speedGoal - inp.speed) * Math.min(1, dt * 0.95);
      inp.run += (p.runGoal - inp.run) * Math.min(1, dt * 0.85);
      if (Number.isFinite(inp.goal) && Number.isFinite(p.goalTarget)) {
        inp.goal = wrapRad(inp.goal + wrapRad(p.goalTarget - inp.goal) * Math.min(1, dt * 1.45));
      }

      // If he decided to sit down, smoothly decelerate to a near-stop then lower via ragdoll.
      if (p.wantSit && rag) {
        if (Math.hypot(w.vx, w.vz) < 0.32 && inp.speed < 0.24) {
          if (open(w.x, w.z, p.feet)) {
            window.Ragdoll.sit(rag, w, p.feet, ragWorld, false);
            p.down = true; p.wantSit = false; p.sitT = roll(14, 34); p.closeCD = roll(3, 7);
            show();
            return;
          }
          p.wantSit = false;
          pickMood('pause');
        }
      }

      // Stuck at a wall while trying to move: pick a fresh bearing.
      let stuck = false;
      if (p.chkT <= 0) {
        stuck = p.speedGoal > 0.25 && Math.hypot(w.x - p.chkX, w.z - p.chkZ) < 0.65;
        p.chkX = w.x; p.chkZ = w.z; p.chkT = 2.5;
      }

      // Close-range unpredictable reaction when approaching or meeting the player.
      if (d < 2.6 && p.closeCD <= 0 && !p.wantSit) {
        p.closeCD = roll(4.5, 9.0);
        const u = Math.random();
        if (u < 0.30) { pickMood('pause'); }
        else if (u < 0.58) { pickGoal('cross'); pickMood(Math.random() < 0.5 ? 'creep' : 'amble'); }
        else if (u < 0.78 && open(w.x, w.z, p.feet)) { pickMood('sit'); }
        else { pickGoal('away'); pickMood(Math.random() < 0.35 ? 'run' : 'amble'); }
      } else {
        if (p.moodT <= 0 && !p.wantSit) pickMood();
        if (stuck || p.goalT <= 0) pickGoal();
      }

      // While approaching, gently refresh bearing toward the player so he actually closes in.
      if (p.intent === 'approach' && d > 2.5 && !p.wantSit) {
        const toYou = Math.atan2(dx, dz);
        if (freeRun(w.x, w.z, toYou, p.feet) > 1.8) {
          p.goalTarget = wrapRad(p.goalTarget + wrapRad(toYou - p.goalTarget) * Math.min(1, dt * 0.7));
        }
      }

      window.Stride.step(w, dt, inp);
      const sup = L.supportAt(w.x, w.z, p.feet + 0.3);
      if (sup.solid) { leave('wall'); return; }
      if (sup.floorY < p.feet - 0.5 && rag) { fall(0); return; }
      if (Math.abs(sup.floorY - p.feet) > 0.5) { leave('drop'); return; }
      p.feet = sup.floorY;
      if (w.fallNow && rag) { fall(1); return; }
      show();
      p.near = inView(w.x, w.z, p.feet + 1.3);
      if (p.seen || p.near) p.unseen = 0; else p.unseen += dt;
      if (!p.seen && !p.near) {
        if (d > GONE) { leave('far'); return; }
        if (p.age > LIFE && p.unseen > 8) { leave('old'); return; }
        if (Math.abs(p.feet - (r.ey - r.eyeH)) > 2) { leave('storey'); return; }
      }
      if (w.footfall) footfall(d, w.x, w.z, p.feet, w.stumbleNow ? 1.6 : (0.7 + 0.5 * inp.run));
    }

    function fall(trip) {
      window.Ragdoll.start(rag, p.w, p.feet, trip);
      p.down = true; p.wantSit = false; p.thudT = 0; p.unseen = 0;
      show();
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
      if (state.roam && (o.summon || o.at) && window.Stride && window.Figure) {
        clearPeople();
        spawn(true, o.at, { sit: o.sit === true ? true : o.sit === false ? false : undefined, mood: o.mood, intent: o.intent });
      }
      if (p && o.sit === true && rag && (!p.down || rag.state !== 'sit')) {
        window.Ragdoll.sit(rag, p.w, p.feet, ragWorld, true);
        p.down = true; p.mood = 'sit'; p.sitT = roll(16, 36); show();
      } else if (p && o.sit === 'down' && rag && !p.down) {
        window.Ragdoll.sit(rag, p.w, p.feet, ragWorld, false);
        p.down = true; p.mood = 'sit'; p.sitT = roll(16, 36); show();
      }
      if (p && o.stand && rag && p.down && (rag.state === 'sit' || rag.state === 'sitDown')) {
        window.Ragdoll.standFromSit(rag, ragWorld);
      }
      if (p && o.trip && rag && !p.down) fall(+o.trip || 1);
      if (p && !p.down && o.mood) pickMood(o.mood);
      if (p && !p.down && o.intent) pickGoal(o.intent);
      if (p) sight();
      if (p && o.tick) {
        const dt = o.dt || 1 / 30;
        for (let i = 0; i < o.tick && p; i++) advance(dt);
      }
      if (!p) { requestFrame(); return { left }; }
      requestFrame();
      const a = locate();
      return {
        x: a.x, z: a.z, feet: a.y, yaw: a.yaw, seen: p.seen, near: p.near, age: p.age, steps: p.w.steps,
        down: p.down ? rag.state : '', sitting: p.down ? (rag.state === 'sit' || rag.state === 'sitDown') : false,
        crawling: p.down ? !!rag.crawling : false, way: p.down ? rag.way : '', pace: p.down ? rag.pace : 1,
        mood: p.mood, intent: p.intent, speed: inp.speed, run: inp.run, T: p.w.T,
      };
    }

    const at = { x: 0, z: 0, y: 0, yaw: 0 };
    function locate() {
      if (p.down) { at.x = rag.x; at.z = rag.z; at.y = rag.gy; at.yaw = rag.ayaw * R2D; }
      else { at.x = p.w.x; at.z = p.w.z; at.y = p.feet; at.yaw = p.w.yawDeg; }
      return at;
    }
    function sleeperAt() { return p ? locate() : null; }

    function meetSleeper() {
      if (!state.roam || !window.Stride || !window.Figure) return false;
      if (!on) setPeople(true);
      for (let n = 0; n < 4 && !p; n++) spawn(true);
      if (!p) return false;
      const a = locate(), hx = a.x, hz = a.z, feet = a.y;
      const aimY = p.down ? (rag.state === 'sit' ? 0.55 : 0.3) : 1.3;
      for (let n = 0; n < 120; n++) {
        const ang = Math.random() * TAU, d = roll(5, 7);
        const x = hx + Math.sin(ang) * d, z = hz + Math.cos(ang) * d;
        if (!open(x, z, feet) || !L.visible3(x, feet + 1.5, z, hx, feet + aimY, hz)) continue;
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
