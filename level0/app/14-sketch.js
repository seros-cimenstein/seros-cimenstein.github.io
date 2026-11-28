/* The sketch map (P): Clark's pencil plan of the rooms you have walked through, north up,
   centred on you. Walls in heavy line with the architect's overshoot at the corners, low walls
   thin, overhead soffits dashed, solid mass hatched (poché), lamps as ceiling-fixture marks,
   the crumb trail dotted, and an x where a crumb was eaten. Only chunks you have stood in are
   drawn; when a chunk re-collapses, its new plan is drawn over a ghost of the old one. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const { L, $, DEG } = S;
    const A = window.Arch.level0;
    const CS = 16;
    const canvas = $('sketch-map');
    const ctx = canvas.getContext('2d');
    let SIZE = 220;            // CSS pixels, from the canvas's laid-out width
    const PPM = 8;             // pixels per metre: the sheet shows about 27 m across
    const INK = '#3b3934', PAPER = '#efe7d0', RED = '#b8322a';
    const sheets = new Map();  // 'storey:pcx:cz' -> { hash, img, ghost }
    let on = true, dpr = 1, lastKey = '', lastDraw = 0, pending = false;
    try { on = localStorage.getItem('level0-sketch') !== 'off'; } catch (e) { /* private mode */ }

    // Deterministic wobble: the same wall is drawn with the same hand every time.
    const rnd = (a, b, k) => {
      let h = Math.imul((a * 131 + k * 7) | 0, 73856093) ^ Math.imul((b * 137) | 0, 19349663);
      h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
      return ((h ^ (h >>> 15)) >>> 0) / 4294967296 - 0.5;
    };

    // Units are metres. Ends run past the corner (over, ±35 %) and wander by up to 4 cm.
    function pencil(g, x0, y0, x1, y1, over, k) {
      const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 1;
      const ux = dx / len, uy = dy / len;
      const j = (n) => rnd(x0 * 10 + n, y1 * 10 - n, k) * 0.7;
      const oa = over * (1 + j(1)), ob = over * (1 + j(3));
      const ax = x0 - ux * oa + j(6) * 0.08, ay = y0 - uy * oa + j(7) * 0.08;
      const bx = x1 + ux * ob + j(8) * 0.08, by = y1 + uy * ob + j(9) * 0.08;
      // A slight bow in the middle, like a line pulled without a ruler.
      const bow = j(5) * Math.min(0.12, len * 0.012);
      g.moveTo(ax, ay);
      g.quadraticCurveTo((ax + bx) / 2 - uy * bow, (ay + by) / 2 + ux * bow, bx, by);
    }

    // One chunk of plan, drawn once at PPM and kept.
    function drawChunk(s, pcx, cz, info) {
      const n = CS * PPM * dpr;
      const img = document.createElement('canvas');
      img.width = img.height = n;
      const g = img.getContext('2d');
      g.scale(PPM * dpr, PPM * dpr);
      g.lineCap = 'round';
      g.strokeStyle = INK;
      const solid = info.solid;
      const solidAt = (x, z) => x < 0 || z < 0 || x >= CS || z >= CS ? -1 : solid[z * CS + x] === 1 ? 1 : 0;
      // Poché: solid mass hatched at 45°, outlined where it meets a room.
      g.save();
      g.beginPath();
      for (let z = 0; z < CS; z++) for (let x = 0; x < CS; x++) if (solidAt(x, z) === 1) g.rect(x, z, 1, 1);
      g.clip();
      g.globalAlpha = 0.55;
      g.lineWidth = 0.08;
      g.beginPath();
      for (let t = -CS; t < CS * 2; t += 0.9) { g.moveTo(t, 0); g.lineTo(t + CS, CS); }
      g.stroke();
      g.restore();
      // Outlines as long ruled strokes: each straight run of mass meeting room is one line.
      const runs = (test, emit) => {
        let a = -1;
        for (let i = 0; i <= CS; i++) {
          const ok = i < CS && test(i);
          if (ok && a < 0) a = i;
          else if (!ok && a >= 0) { emit(a, i); a = -1; }
        }
      };
      g.lineWidth = 0.22;
      g.beginPath();
      for (let k = 0; k < CS; k++) {
        runs((x) => solidAt(x, k) === 1 && solidAt(x, k - 1) === 0, (a, b) => pencil(g, a, k, b, k, 0.25, 1));
        runs((x) => solidAt(x, k) === 1 && solidAt(x, k + 1) === 0, (a, b) => pencil(g, a, k + 1, b, k + 1, 0.25, 2));
        runs((z) => solidAt(k, z) === 1 && solidAt(k - 1, z) === 0, (a, b) => pencil(g, k, a, k, b, 0.25, 3));
        runs((z) => solidAt(k, z) === 1 && solidAt(k + 1, z) === 0, (a, b) => pencil(g, k + 1, a, k + 1, b, 0.25, 4));
      }
      g.stroke();
      // Thin walls: a segment is listed in every cell it crosses, so draw each one once.
      const seen = new Set(), full = [], low = [], over = [];
      const { seg, segN, segLean, boundedN } = info;
      for (let c = 0; c < CS * CS; c++) {
        for (let q = 0; q < segN[c]; q++) {
          const o = c * 96 + q * 4;
          const ox = c % CS, oz = (c / CS) | 0;
          const ax = seg[o] + ox, az = seg[o + 1] + oz, bx = seg[o + 2] + ox, bz = seg[o + 3] + oz;
          const y0 = boundedN ? segLean[o] : -1, y1 = boundedN ? segLean[o + 1] : -1;
          const key = [ax, az, bx, bz, y0, y1].map((v) => Math.round(v * 50)).join(',');
          if (seen.has(key)) continue;
          seen.add(key);
          if (y0 === -1 || (y0 <= 0.05 && y1 >= 2.2)) full.push([ax, az, bx, bz]);
          else if (y0 === y1) continue;                 // a cap: the top of a low wall
          else if (y0 <= 0.05) low.push([ax, az, bx, bz]);
          else over.push([ax, az, bx, bz]);
        }
      }
      g.lineWidth = 0.24;
      g.beginPath();
      for (const w of full) pencil(g, w[0], w[1], w[2], w[3], 0.3, 5);
      g.stroke();
      g.lineWidth = 0.1;
      g.beginPath();
      for (const w of low) pencil(g, w[0], w[1], w[2], w[3], 0.12, 6);
      g.stroke();
      g.setLineDash([0.35, 0.3]);
      g.globalAlpha = 0.75;
      g.beginPath();
      for (const w of over) pencil(g, w[0], w[1], w[2], w[3], 0, 7);
      g.stroke();
      g.setLineDash([]);
      // Ceiling fixtures: a small box with a cross; dead ones only the box.
      g.lineWidth = 0.07;
      g.globalAlpha = 0.4;
      g.beginPath();
      for (let c = 0; c < CS * CS; c++) {
        const lamp = info.lamp[c];
        if (!lamp || solid[c] === 1) continue;
        const x = c % CS + 0.5, z = ((c / CS) | 0) + 0.5;
        g.rect(x - 0.28, z - 0.28, 0.56, 0.56);
        if (lamp !== 2) { g.moveTo(x - 0.28, z - 0.28); g.lineTo(x + 0.28, z + 0.28); g.moveTo(x + 0.28, z - 0.28); g.lineTo(x - 0.28, z + 0.28); }
      }
      g.stroke();
      return img;
    }

    // Visit the chunk under the feet: draw it, or redraw it if its plan re-collapsed.
    function visit(x, z, y) {
      const s = A.storeyFromY(y);
      const pcx = Math.floor(x / CS), cz = Math.floor(z / CS);
      const key = s + ':' + pcx + ':' + cz;
      const info = L.chunkInfo(pcx + s * A.STOREY_SPAN, cz);
      const hash = info.quantum ? info.quantum.hash : 0;
      const old = sheets.get(key);
      if (old && old.hash === hash) return false;
      sheets.set(key, { hash, img: drawChunk(s, pcx, cz, info), ghost: old ? old.img : null, s, pcx, cz });
      return true;
    }

    function paper(g) {
      g.fillStyle = PAPER;
      g.fillRect(0, 0, SIZE, SIZE);
      // A faint 2 m blue grid, fixed to the floor, like the pad Clark draws on.
      g.strokeStyle = 'rgba(70, 110, 160, 0.16)';
      g.lineWidth = 0.6;
      g.beginPath();
      const r = state.roam, step = 2 * PPM;
      const offX = ((SIZE / 2 - r.x * PPM) % step + step) % step, offY = ((SIZE / 2 - r.z * PPM) % step + step) % step;
      for (let p = offX; p < SIZE; p += step) { g.moveTo(p, 0); g.lineTo(p, SIZE); }
      for (let p = offY; p < SIZE; p += step) { g.moveTo(0, p); g.lineTo(SIZE, p); }
      g.stroke();
    }

    function draw() {
      const r = state.roam;
      if (!r) return;
      const g = ctx;
      const feet = r.ey - r.eyeH, s = A.storeyFromY(feet);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      paper(g);
      const ox = SIZE / 2 - r.x * PPM, oz = SIZE / 2 - r.z * PPM, span = CS * PPM;
      for (const sh of sheets.values()) {
        if (sh.s !== s) continue;
        const px = ox + sh.pcx * span, pz = oz + sh.cz * span;
        if (px > SIZE || pz > SIZE || px + span < 0 || pz + span < 0) continue;
        if (sh.ghost) { g.globalAlpha = 0.22; g.drawImage(sh.ghost, px, pz, span, span); }
        g.globalAlpha = 1;
        g.drawImage(sh.img, px, pz, span, span);
      }
      // The trail: crumbs as dots on a dashed line, broken where you climbed, fell or flew.
      g.strokeStyle = 'rgba(150, 90, 30, 0.7)';
      g.fillStyle = '#9a5f23';
      g.lineWidth = 1;
      g.setLineDash([2, 3]);
      g.beginPath();
      let prev = null;
      for (const c of S.crumbs) {
        if (A.storeyFromY(c.y) !== s) { prev = null; continue; }
        const X = ox + c.x * PPM, Z = oz + c.z * PPM;
        if (prev && Math.hypot(c.x - prev.x, c.z - prev.z) < 4) g.lineTo(X, Z); else g.moveTo(X, Z);
        prev = c;
      }
      g.stroke();
      g.setLineDash([]);
      for (const c of S.crumbs) {
        if (A.storeyFromY(c.y) !== s) continue;
        g.beginPath();
        g.arc(ox + c.x * PPM, oz + c.z * PPM, 1.6, 0, Math.PI * 2);
        g.fill();
      }
      g.strokeStyle = RED;
      g.lineWidth = 1.1;
      g.beginPath();
      for (const c of S.eaten) {
        if (A.storeyFromY(c.y) !== s) continue;
        const X = ox + c.x * PPM, Z = oz + c.z * PPM;
        g.moveTo(X - 2.2, Z - 2.2); g.lineTo(X + 2.2, Z + 2.2); g.moveTo(X + 2.2, Z - 2.2); g.lineTo(X - 2.2, Z + 2.2);
      }
      g.stroke();
      // You: a red marker arrow along the view.
      const yr = r.yaw * DEG, fx = Math.sin(yr), fz = Math.cos(yr), c0 = SIZE / 2;
      g.fillStyle = RED;
      g.beginPath();
      g.moveTo(c0 + fx * 9, c0 + fz * 9);
      g.lineTo(c0 - fx * 5 + fz * 5, c0 - fz * 5 - fx * 5);
      g.lineTo(c0 - fx * 2, c0 - fz * 2);
      g.lineTo(c0 - fx * 5 - fz * 5, c0 - fz * 5 + fx * 5);
      g.closePath();
      g.fill();
      // North arrow, scale bar and the sheet title, in Clark's hand.
      g.strokeStyle = INK;
      g.fillStyle = INK;
      g.lineWidth = 1.2;
      g.beginPath();
      g.moveTo(SIZE - 16, 34); g.lineTo(SIZE - 16, 14);
      g.moveTo(SIZE - 21, 20); g.lineTo(SIZE - 16, 13); g.lineTo(SIZE - 11, 20);
      g.stroke();
      g.font = '15px "Clark Hand", "Comic Sans MS", cursive';
      g.textAlign = 'center';
      g.fillText('N', SIZE - 16, 48);
      g.textAlign = 'left';
      g.beginPath();
      g.moveTo(10, SIZE - 12); g.lineTo(10 + 4 * PPM, SIZE - 12);
      g.moveTo(10, SIZE - 16); g.lineTo(10, SIZE - 8);
      g.moveTo(10 + 2 * PPM, SIZE - 14); g.lineTo(10 + 2 * PPM, SIZE - 10);
      g.moveTo(10 + 4 * PPM, SIZE - 16); g.lineTo(10 + 4 * PPM, SIZE - 8);
      g.stroke();
      g.font = '13px "Clark Hand", "Comic Sans MS", cursive';
      g.fillText('4 m', 16 + 4 * PPM, SIZE - 8);
      g.font = '15px "Clark Hand", "Comic Sans MS", cursive';
      g.fillText(s === 0 ? 'Level 0 · plan' : 'Level 0 · floor ' + (s > 0 ? '+' : '') + s, 10, 20);
    }

    // Called from syncTrail every roaming frame; draws a few times a second at most.
    function syncSketch(force) {
      const r = state.roam;
      if (!on || !r) return;
      const feet = r.ey - r.eyeH;
      const fresh = visit(r.x, r.z, feet);
      const key = (r.x * 4 | 0) + ',' + (r.z * 4 | 0) + ',' + (r.yaw / 4 | 0) + ',' + (feet * 2 | 0) + ',' + S.crumbs.length + ',' + S.eaten.length;
      const now = performance.now();
      if (!force && !fresh && key === lastKey) return;
      if (!force && now - lastDraw < 90) {
        if (!pending) { pending = true; setTimeout(() => { pending = false; syncSketch(true); }, 100); }
        return;
      }
      lastKey = key;
      lastDraw = now;
      draw();
    }

    function sizeSheet() {
      const d = Math.min(2, window.devicePixelRatio || 1), s = Math.round(canvas.offsetWidth) || SIZE;
      if (d !== dpr) sheets.clear();   // chunk sheets are drawn at the device pixel ratio
      if (d === dpr && s === SIZE && canvas.width === s * d) return;
      dpr = d; SIZE = s;
      canvas.width = canvas.height = SIZE * dpr;
    }
    // A tap (or click) unfolds the sheet to show more of the plan; another folds it.
    canvas.addEventListener('click', () => {
      canvas.classList.toggle('big');
      sizeSheet();
      syncSketch(true);
    });
    window.addEventListener('resize', () => { if (!canvas.hidden) { sizeSheet(); syncSketch(true); } });

    function showSketch() {
      const want = on && !!state.roam;
      canvas.hidden = !want;
      if (want) { sizeSheet(); syncSketch(true); }
    }

    function setSketch(want) {
      on = !!want;
      try { localStorage.setItem('level0-sketch', on ? 'on' : 'off'); } catch (e) { /* private mode */ }
      showSketch();
      S.syncSettings();
    }
    const toggleSketch = () => setSketch(!on);

    function resetSketch() { sheets.clear(); lastKey = ''; if (state.roam && on) syncSketch(true); }

    // The font may arrive after the first sheet; redraw with Clark's letters then.
    if (document.fonts && document.fonts.load) document.fonts.load('15px "Clark Hand"').then(() => { lastKey = ''; if (state.roam && on) syncSketch(true); }, () => {});

    Object.assign(S, { sketchOn: () => on, setSketch, toggleSketch, syncSketch, showSketch, resetSketch });
  }
  (win.WorldParts || (win.WorldParts = {}))['14-sketch'] = install;
})(window);
