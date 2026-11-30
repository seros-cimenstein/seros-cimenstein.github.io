/* The sketch map (P): Clark's pencil plan of what you have seen, north up, centred on you.
   Walls in heavy line with the architect's overshoot at the corners, low walls thin, overhead
   soffits dashed, solid mass hatched (poché), lamps as ceiling-fixture marks, the crumb trail
   dotted, and an x where a crumb was eaten. A fan of sight rays across the view (the renderer's
   own trace, so walls stop them) marks the floor cells you have looked at, up to the view
   distance; only those are inked. When a chunk re-collapses, its new plan is drawn over a ghost
   of the old one. */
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
    const PPM = 8;             // pixels per metre a chunk is drawn at, and the small sheet's scale
    const PAD = 0.5;           // metres of margin around each chunk's drawing, for edge strokes
    const RAYS = 96;           // sight rays across the view per look
    const NEAR = 2.5;          // metres around the body that count as seen without looking
    const INK = '#3b3934', PAPER = '#efe7d0', RED = '#b8322a';
    // 'storey:pcx:cz' -> { hash, img, ghost, s, pcx, cz, mask (cells seen), shown, dirty }
    const sheets = new Map();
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

    // One chunk of plan, drawn once at PPM and kept. The canvas has a PAD margin, so a wall on
    // the chunk's edge keeps its full stroke and corner overshoot instead of being cut in half
    // there; nb holds the four neighbours' settled plans (or null), so mass on the edge is
    // outlined where it meets a neighbour's room, as one drawing rather than a tile.
    function drawChunk(s, pcx, cz, info, nb) {
      const n = (CS + 2 * PAD) * PPM * dpr;
      const img = document.createElement('canvas');
      img.width = img.height = n;
      const g = img.getContext('2d');
      g.scale(PPM * dpr, PPM * dpr);
      g.translate(PAD, PAD);
      g.lineCap = 'round';
      g.strokeStyle = INK;
      const solid = info.solid;
      const solidOf = (o, x, z) => (o ? (o.solid[z * CS + x] === 1 ? 1 : 0) : -1);
      // -1: outside, or a neighbour with no plan yet (no outline until it has one).
      const solidAt = (x, z) => {
        const inX = x >= 0 && x < CS, inZ = z >= 0 && z < CS;
        if (inX && inZ) return solid[z * CS + x] === 1 ? 1 : 0;
        if (inZ) return solidOf(x < 0 ? nb.w : nb.e, x < 0 ? x + CS : x - CS, z);
        if (inX) return solidOf(z < 0 ? nb.n : nb.s, x, z < 0 ? z + CS : z - CS);
        return -1;
      };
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

    // A plan that has settled: the classical core and its ring always, a deep chunk once it
    // has collapsed. Before that it has no plan to draw (null).
    function settled(s, pcx, cz) {
      const cx = pcx + s * A.STOREY_SPAN, Q = state.Q;
      if (Q && L.depthOf(cx, cz) >= Q.opts.depth && !Q.layout(cx + ',' + cz)) return null;
      return L.chunkInfo(cx, cz);
    }
    const planHash = (info) => (!info ? 'x' : info.quantum ? info.quantum.hash : 'c');

    // The sheet of chunk (pcx, cz) on storey s: drawn on first sight, redrawn if its plan
    // re-collapsed (the cells seen stay seen) or a neighbour's plan settled or changed, since
    // the outline along the shared edge depends on both.
    function sheetAt(s, pcx, cz) {
      const key = s + ':' + pcx + ':' + cz;
      const info = L.chunkInfo(pcx + s * A.STOREY_SPAN, cz);
      const hash = planHash(info);
      const nb = { n: settled(s, pcx, cz - 1), s: settled(s, pcx, cz + 1), w: settled(s, pcx - 1, cz), e: settled(s, pcx + 1, cz) };
      const near = planHash(nb.n) + planHash(nb.s) + planHash(nb.w) + planHash(nb.e);
      const old = sheets.get(key);
      if (old && old.hash === hash && old.near === near && old.dpr === dpr) return old;
      // A new plan leaves the old one as a ghost; new neighbours or a new pixel ratio only
      // redraw the ink.
      const ghost = !old ? null : old.hash !== hash ? old.img : old.ghost;
      const sh = { hash, near, dpr, img: drawChunk(s, pcx, cz, info, nb), ghost, s, pcx, cz,
        mask: old ? old.mask : new Uint8Array(CS * CS), shown: old ? old.shown : null, dirty: true };
      sheets.set(key, sh);
      return sh;
    }

    // Mark what is in sight: the cells around the body, and along each ray of a fan across the
    // view up to the first wall it meets (plus the wall's own cell). Each look casts every
    // other ray of the fan, alternating, so a look costs half the rays and two cover it all.
    let odd = 0;
    function reveal() {
      // The storey the eye is in: the one the renderer draws and the sight rays trace, so a
      // look from the top of a stair never inks the floor below (and vice versa).
      const r = state.roam, s = A.storeyFromY(r.ey);
      if (whole) sheetsInReach(r, s);
      const near = new Map();
      const mark = (x, z) => {
        const pcx = Math.floor(x / CS), cz = Math.floor(z / CS), key = pcx + ':' + cz;
        let sh = near.get(key);
        if (!sh) { sh = sheetAt(s, pcx, cz); near.set(key, sh); }
        const c = (Math.floor(z) - cz * CS) * CS + Math.floor(x) - pcx * CS;
        if (!sh.mask[c]) { sh.mask[c] = 1; sh.dirty = true; }
      };
      for (let dz = -NEAR; dz <= NEAR; dz++) for (let dx = -NEAR; dx <= NEAR; dx++) {
        if (dx * dx + dz * dz <= NEAR * NEAR) mark(r.x + dx, r.z + dz);
      }
      // Half the horizontal field of view, a little wider so the screen's edges count.
      const half = Math.atan(state.view.w / 2 / state.view.f) + 3 * DEG, yr = r.yaw * DEG;
      odd ^= 1;
      for (let i = odd; i < RAYS; i += 2) {
        const a = yr - half + 2 * half * i / (RAYS - 1), dx = Math.sin(a), dz = Math.cos(a);
        const t = L.probeRay(r.x, r.ey, r.z, dx, 0, dz).t;
        const end = Math.min(Number.isFinite(t) ? t + 0.3 : L.MAX_DIST, L.MAX_DIST);
        for (let d = 0.4; d < end; d += 0.4) mark(r.x + dx * d, r.z + dz * d);
        mark(r.x + dx * end, r.z + dz * end);
      }
    }

    // Whole map: every chunk the sheet reaches whose plan is settled.
    function sheetsInReach(r, s) {
      const m = SIZE / 2 / scale();
      for (let cz = Math.floor((r.z - m) / CS); cz <= Math.floor((r.z + m) / CS); cz++) {
        for (let pcx = Math.floor((r.x - m) / CS); pcx <= Math.floor((r.x + m) / CS); pcx++) {
          if (settled(s, pcx, cz)) sheetAt(s, pcx, cz);
        }
      }
    }

    // The chunk as inked so far: its plan cut to the cells seen (all of it with Whole map), on
    // a faint wash of clean paper where you have actually looked.
    function shownImg(sh) {
      if (!sh.dirty) return sh.shown;
      const n = sh.img.width, u = n / (CS + 2 * PAD), o = PAD * u;
      const c = sh.shown || document.createElement('canvas');
      if (c.width !== n) c.width = c.height = n;
      const g = c.getContext('2d');
      g.globalCompositeOperation = 'source-over';
      g.clearRect(0, 0, n, n);
      if (sh.ghost) { g.globalAlpha = 0.22; g.drawImage(sh.ghost, 0, 0, n, n); }
      g.globalAlpha = 1;
      g.drawImage(sh.img, 0, 0);
      if (!whole) {
        // Each seen cell keeps a quarter metre around it, so a wall on its edge is drawn whole.
        g.beginPath();
        for (let k = 0; k < CS * CS; k++) if (sh.mask[k]) g.rect(o + (k % CS - 0.25) * u, o + (((k / CS) | 0) - 0.25) * u, 1.5 * u, 1.5 * u);
        g.globalCompositeOperation = 'destination-in';
        g.fill();
      }
      // The wash covers the seen cells exactly, so neighbouring sheets never double it.
      g.beginPath();
      for (let k = 0; k < CS * CS; k++) if (sh.mask[k]) g.rect(o + (k % CS) * u, o + ((k / CS) | 0) * u, u, u);
      g.globalCompositeOperation = 'destination-over';
      g.fillStyle = 'rgba(255, 252, 240, 0.45)';
      g.fill();
      g.globalCompositeOperation = 'source-over';
      sh.shown = c;
      sh.dirty = false;
      return c;
    }

    // Pixels per metre on the sheet: the small one shows at least 26 m across, the unfolded
    // one 64 m, never larger than the chunks were drawn.
    const scale = () => Math.min(PPM, SIZE / (canvas.classList.contains('big') ? 64 : 26));

    function paper(g, vp) {
      g.fillStyle = PAPER;
      g.fillRect(0, 0, SIZE, SIZE);
      // A faint 2 m blue grid, fixed to the floor, like the pad Clark draws on.
      g.strokeStyle = 'rgba(70, 110, 160, 0.16)';
      g.lineWidth = 0.6;
      g.beginPath();
      const r = state.roam, step = 2 * vp;
      const offX = ((SIZE / 2 - r.x * vp) % step + step) % step, offY = ((SIZE / 2 - r.z * vp) % step + step) % step;
      for (let p = offX; p < SIZE; p += step) { g.moveTo(p, 0); g.lineTo(p, SIZE); }
      for (let p = offY; p < SIZE; p += step) { g.moveTo(0, p); g.lineTo(SIZE, p); }
      g.stroke();
    }

    function draw() {
      const r = state.roam;
      if (!r) return;
      const g = ctx;
      const s = A.storeyFromY(r.ey);   // the storey you are looking at (reveal)
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const vp = scale();
      paper(g, vp);
      const ox = SIZE / 2 - r.x * vp, oz = SIZE / 2 - r.z * vp, span = CS * vp, pad = PAD * vp;
      for (const sh of sheets.values()) {
        if (sh.s !== s) continue;
        const px = ox + sh.pcx * span - pad, pz = oz + sh.cz * span - pad, w = span + 2 * pad;
        if (px > SIZE || pz > SIZE || px + w < 0 || pz + w < 0) continue;
        g.drawImage(shownImg(sh), px, pz, w, w);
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
        const X = ox + c.x * vp, Z = oz + c.z * vp;
        if (prev && Math.hypot(c.x - prev.x, c.z - prev.z) < 4) g.lineTo(X, Z); else g.moveTo(X, Z);
        prev = c;
      }
      g.stroke();
      g.setLineDash([]);
      for (const c of S.crumbs) {
        if (A.storeyFromY(c.y) !== s) continue;
        g.beginPath();
        g.arc(ox + c.x * vp, oz + c.z * vp, 1.6, 0, Math.PI * 2);
        g.fill();
      }
      g.strokeStyle = RED;
      g.lineWidth = 1.1;
      g.beginPath();
      for (const c of S.eaten) {
        if (A.storeyFromY(c.y) !== s) continue;
        const X = ox + c.x * vp, Z = oz + c.z * vp;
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
      // North arrow, scale bar and the sheet title, in Clark's hand, each on a patch of clean
      // paper so a busy plan never runs through the letters.
      const title = s === 0 ? 'Level 0 · plan' : 'Level 0 · floor ' + (s > 0 ? '+' : '') + s;
      const bm = vp * 4 < 30 ? 8 : 4, bl = bm * vp;   // the scale bar: 4 m, or 8 m once 4 m is too short
      g.font = '15px "Clark Hand", "Comic Sans MS", cursive';
      const tw = g.measureText(title).width;
      g.fillStyle = PAPER;
      g.globalAlpha = 0.9;
      g.fillRect(4, 4, tw + 12, 22);
      g.fillRect(SIZE - 28, 6, 24, 48);
      g.fillRect(4, SIZE - 22, bl + 44, 18);
      g.globalAlpha = 1;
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
      g.moveTo(10, SIZE - 12); g.lineTo(10 + bl, SIZE - 12);
      g.moveTo(10, SIZE - 16); g.lineTo(10, SIZE - 8);
      g.moveTo(10 + bl / 2, SIZE - 14); g.lineTo(10 + bl / 2, SIZE - 10);
      g.moveTo(10 + bl, SIZE - 16); g.lineTo(10 + bl, SIZE - 8);
      g.stroke();
      g.font = '13px "Clark Hand", "Comic Sans MS", cursive';
      g.fillText(bm + ' m', 16 + bl, SIZE - 8);
      g.font = '15px "Clark Hand", "Comic Sans MS", cursive';
      g.fillText(title, 10, 20);
    }

    // Called from syncTrail every roaming frame; looks and draws a few times a second at most,
    // and only once the pose (or the trail) changed.
    function syncSketch(force) {
      const r = state.roam;
      if (!on || !r) return;
      const key = (r.x * 4 | 0) + ',' + (r.z * 4 | 0) + ',' + (r.yaw / 4 | 0) + ',' + (r.ey * 2 | 0) + ',' + S.crumbs.length + ',' + S.eaten.length;
      const now = performance.now();
      if (!force && key === lastKey) return;
      if (!force && now - lastDraw < 90) {
        if (!pending) { pending = true; setTimeout(() => { pending = false; syncSketch(true); }, 100); }
        return;
      }
      lastKey = key;
      lastDraw = now;
      reveal();
      draw();
      // The other half of the fan follows shortly, so a look that stops is still seen whole.
      if (odd && !pending) { pending = true; setTimeout(() => { pending = false; syncSketch(true); }, 100); }
    }

    function sizeSheet() {
      const d = Math.min(2, window.devicePixelRatio || 1), s = Math.round(canvas.offsetWidth) || SIZE;
      // Chunk ink is redrawn at the new pixel ratio as it comes back into sight (sheetAt).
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

    // Whole map (Settings): draw every settled chunk in reach, not only the cells you have seen.
    let whole = false;
    try { whole = localStorage.getItem('level0-wholemap') === 'on'; } catch (e) { /* private mode */ }
    function setWholeMap(want) {
      whole = !!want;
      try { localStorage.setItem('level0-wholemap', whole ? 'on' : 'off'); } catch (e) { /* private mode */ }
      for (const sh of sheets.values()) sh.dirty = true;
      if (state.roam && on) syncSketch(true);
    }

    // The font may arrive after the first sheet; redraw with Clark's letters then.
    if (document.fonts && document.fonts.load) document.fonts.load('15px "Clark Hand"').then(() => { lastKey = ''; if (state.roam && on) syncSketch(true); }, () => {});

    Object.assign(S, { sketchOn: () => on, setSketch, toggleSketch, syncSketch, showSketch, resetSketch,
      wholeMapOn: () => whole, setWholeMap });
  }
  (win.WorldParts || (win.WorldParts = {}))['14-sketch'] = install;
})(window);
