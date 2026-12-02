/* The sketch map (P): Clark's pencil plan of what you have seen, north up, centred on you.
   Walls in heavy line with the architect's overshoot at the corners, low walls thin, overhead
   soffits dashed, solid mass hatched (poché), lamps as ceiling-fixture marks, the walked trail
   dotted (its own setting) with an x where a point of it was eaten. A fan of sight rays across the
   view (the renderer's own trace, so walls stop them) marks the floor cells you have looked
   at, up to the view distance; only those are inked. When a chunk re-collapses, its new plan
   is drawn over a ghost of the old one. With "Sleeper on the map" (Settings), the Sleeper
   (16-people.js) is a blue pencil dot with a heading tick wherever he is on your storey, seen
   or not; past the sheet's edge, a hollow dot on the edge points the way to him. */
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
    const INK = '#3b3934', PAPER = '#efe7d0', RED = '#b8322a', BLUE = '#2f5f9a';
    // 'storey:pcx:cz' -> { hash, img, ghost, s, pcx, cz, mask (cells seen), shown, dirty }
    const sheets = new Map();
    let on = true, dpr = 1, lastKey = '', lastDraw = 0, pending = false, track = false;
    try { on = localStorage.getItem('level0-sketch') !== 'off'; } catch (e) { /* private mode */ }
    try { track = localStorage.getItem('level0-sleepermap') === 'on'; } catch (e) { /* private mode */ }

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
      drawWays(g, s, pcx, cz, info, nb.below);
      return img;
    }

    // A floor cell's plane: origin fl at its corner, rising flGx / flGz per metre.
    const hAt = (o, c, u, v) => o.fl[c] + o.flGx[c] * u + o.flGz[c] * v;
    // Runs of sloped cells of one kind (A.STAIR or A.CHUTE) rising the same way: d is 1 / 2
    // for +x / -x, 3 / 4 for +z / -z. Each comes with its box and its lowest and highest floor.
    function flightsOf(o, kind) {
      const out = [], done = new Uint8Array(CS * CS);
      const dirOf = (c) => {
        const gx = o.flGx[c], gz = o.flGz[c];
        if (Math.abs(gx) >= Math.abs(gz)) return gx > 0 ? 1 : gx < 0 ? 2 : 0;
        return gz > 0 ? 3 : 4;
      };
      const ok = (c) => o.vari[c] === kind && o.solid[c] !== 1;
      for (let c0 = 0; c0 < CS * CS; c0++) {
        if (done[c0] || !ok(c0)) continue;
        const d = dirOf(c0);
        if (!d) continue;
        const f = { d, cells: [], lo: Infinity, hi: -Infinity, x0: CS, z0: CS, x1: 0, z1: 0 };
        const stack = [c0];
        done[c0] = 1;
        while (stack.length) {
          const c = stack.pop(), x = c % CS, z = (c / CS) | 0;
          f.cells.push(c);
          f.x0 = Math.min(f.x0, x); f.x1 = Math.max(f.x1, x + 1);
          f.z0 = Math.min(f.z0, z); f.z1 = Math.max(f.z1, z + 1);
          for (let k = 0; k < 4; k++) {
            const h = hAt(o, c, k & 1, k >> 1);
            f.lo = Math.min(f.lo, h); f.hi = Math.max(f.hi, h);
          }
          for (const [nx, nz] of [[x - 1, z], [x + 1, z], [x, z - 1], [x, z + 1]]) {
            if (nx < 0 || nz < 0 || nx >= CS || nz >= CS) continue;
            const n = nz * CS + nx;
            if (!done[n] && ok(n) && dirOf(n) === d) { done[n] = 1; stack.push(n); }
          }
        }
        // Along the rise: a, from the foot (low end) to the head; across it: the middle line.
        const alongX = d <= 2, sgn = d === 1 || d === 3 ? 1 : -1;
        const a0 = alongX ? f.x0 : f.z0, a1 = alongX ? f.x1 : f.z1;
        f.sgn = sgn;
        f.foot = sgn > 0 ? a0 : a1;
        f.head = sgn > 0 ? a1 : a0;
        f.mid = alongX ? (f.z0 + f.z1) / 2 : (f.x0 + f.x1) / 2;
        f.w = alongX ? f.z1 - f.z0 : f.x1 - f.x0;
        f.pt = (a, c) => (alongX ? [a, c] : [c, a]);
        out.push(f);
      }
      return out;
    }

    // How architects mark the ways up and down on a plan. A stair: a line at every riser
    // (the same 20 per storey the renderer cuts), dashed past the 1.2 m cut behind a break
    // line, and a walking line from a dot at the foot to an arrow, marked UP; on the floor
    // above, the flight seen down its stairwell, marked DN from the head. A floor opening: an
    // X across it. A chute: an arrow down its slope. A ladder: rails and a rung, UP or DN.
    // `below` is the storey underneath (or null), whose stairs and chutes show from above.
    const CUT = 1.2;
    function drawWays(g, s, pcx, cz, info, below) {
      const R = A.STAIR_RISE, H = A.STOREY_H;
      const label = (t, x, z) => {
        g.save();
        g.translate(x, z);
        g.scale(0.1, 0.1);
        g.font = '12px "Clark Hand", "Comic Sans MS", cursive';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        const w = g.measureText(t).width;
        g.globalAlpha = 0.9;
        g.fillStyle = PAPER;
        g.fillRect(-w / 2 - 2, -7, w + 4, 14);
        g.globalAlpha = 1;
        g.fillStyle = INK;
        g.fillText(t, 0, 1);
        g.restore();
      };
      // The riser lines of a flight: each plane's contour at every multiple of R, clipped to
      // its cell; keep(h) picks which.
      const risers = (o, f, keep) => {
        const done = new Set();
        for (const c of f.cells) {
          const x = c % CS, z = (c / CS) | 0, f0 = o.fl[c], gx = o.flGx[c], gz = o.flGz[c];
          let lo = Infinity, hi = -Infinity;
          for (let k = 0; k < 4; k++) { const h = hAt(o, c, k & 1, k >> 1); lo = Math.min(lo, h); hi = Math.max(hi, h); }
          for (let k = Math.ceil(lo / R - 1e-6); k * R <= hi + 1e-6; k++) {
            const h = k * R;
            if (!keep(h)) continue;
            const p = [];
            const add = (u, v) => { if (u >= -1e-6 && u <= 1 + 1e-6 && v >= -1e-6 && v <= 1 + 1e-6 && !p.some((q) => Math.abs(q[0] - u) + Math.abs(q[1] - v) < 1e-4)) p.push([u, v]); };
            if (gz) { add(0, (h - f0) / gz); add(1, (h - f0 - gx) / gz); }
            if (gx) { add((h - f0) / gx, 0); add((h - f0 - gz) / gx, 1); }
            if (p.length < 2) continue;
            const key = [p[0][0] + x, p[0][1] + z, p[1][0] + x, p[1][1] + z].map((v) => Math.round(v * 20)).join(',');
            if (done.has(key)) continue;
            done.add(key);
            g.moveTo(x + p[0][0], z + p[0][1]);
            g.lineTo(x + p[1][0], z + p[1][1]);
          }
        }
      };
      // The walking line from a to b (along the flight), a dot at its start, an arrow at b.
      const walk = (f, a, b) => {
        const dir = Math.sign(b - a), [x0, z0] = f.pt(a, f.mid), [x1, z1] = f.pt(b, f.mid);
        const [hx, hz] = f.pt(b - dir * 0.5, f.mid - 0.3), [kx, kz] = f.pt(b - dir * 0.5, f.mid + 0.3);
        g.lineWidth = 0.09;
        g.beginPath();
        g.moveTo(x0, z0); g.lineTo(x1, z1);
        g.moveTo(hx, hz); g.lineTo(x1, z1); g.lineTo(kx, kz);
        g.stroke();
        g.beginPath();
        g.arc(x0, z0, 0.14, 0, Math.PI * 2);
        g.fill();
      };
      g.save();
      g.strokeStyle = INK;
      g.fillStyle = INK;
      g.lineCap = 'butt';
      g.globalAlpha = 0.85;

      // Stairs on this storey. A flight that reaches the next floor is marked UP; a flight
      // down into a sunken room from this floor, DN from its head.
      for (const f of flightsOf(info, A.STAIR)) {
        const down = f.lo < -0.05 && f.hi <= 0.05;
        const cut = !down && f.hi > CUT + 0.25;
        g.lineWidth = 0.06;
        g.beginPath();
        risers(info, f, (h) => !cut || h <= CUT);
        g.stroke();
        if (cut) {
          g.setLineDash([0.18, 0.16]);
          g.globalAlpha = 0.5;
          g.beginPath();
          risers(info, f, (h) => h > CUT);
          g.stroke();
          g.setLineDash([]);
          g.globalAlpha = 0.85;
          // The break line: a diagonal across the flight where the cut passes, with its jog.
          const len = Math.abs(f.head - f.foot), at = f.foot + f.sgn * len * (CUT - f.lo) / (f.hi - f.lo);
          const c0 = f.mid - f.w / 2, c1 = f.mid + f.w / 2;
          const P = (t, jog) => f.pt(at - 0.4 + 0.8 * t + jog, c0 + (c1 - c0) * t);
          g.lineWidth = 0.08;
          g.beginPath();
          g.moveTo(...P(0, 0)); g.lineTo(...P(0.42, 0)); g.lineTo(...P(0.47, 0.35));
          g.lineTo(...P(0.53, -0.35)); g.lineTo(...P(0.58, 0)); g.lineTo(...P(1, 0));
          g.stroke();
        }
        if (down) {
          walk(f, f.head - f.sgn * 0.3, f.foot + f.sgn * 0.35);
          label('DN', ...f.pt(f.head + f.sgn * 0.8, f.mid));
        } else {
          walk(f, f.foot + f.sgn * 0.3, f.head - f.sgn * 0.35);
          label('UP', ...f.pt(f.foot - f.sgn * 0.8, f.mid));
        }
      }

      // From above: the storey below's stairs and chutes, down through this floor's openings.
      const opening = (c) => (info.open ? info.open[c] & A.OPEN_DN : 0);
      const shown = new Uint8Array(CS * CS);
      if (below) {
        for (const kind of [A.STAIR, A.CHUTE]) {
          for (const f of flightsOf(below, kind)) {
            if (f.hi < H - 0.35 || !f.cells.some(opening)) continue;
            g.save();
            g.beginPath();
            for (const c of f.cells) if (opening(c)) { g.rect(c % CS, (c / CS) | 0, 1, 1); shown[c] = 1; }
            g.clip();
            if (kind === A.STAIR) {
              g.lineWidth = 0.06;
              g.beginPath();
              risers(below, f, () => true);
              g.stroke();
            }
            g.restore();
            // Down from the high end: a stair's head, a chute's mouth.
            const dir = -f.sgn;
            walk(f, f.head + dir * 0.3, f.foot - dir * 0.35);
            label('DN', ...f.pt(f.head - dir * 0.8, f.mid));
          }
        }
      }

      // Floor openings (open to the storey below) with nothing drawn in them: an X across
      // each, and the slab edge where it meets the floor.
      const done = new Uint8Array(CS * CS);
      g.lineWidth = 0.05;
      g.globalAlpha = 0.6;
      for (let c0 = 0; c0 < CS * CS; c0++) {
        if (done[c0] || !opening(c0) || shown[c0] || info.solid[c0] === 1) continue;
        const cells = [], stack = [c0];
        let x0 = CS, z0 = CS, x1 = 0, z1 = 0;
        done[c0] = 1;
        while (stack.length) {
          const c = stack.pop(), x = c % CS, z = (c / CS) | 0;
          cells.push(c);
          x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); z0 = Math.min(z0, z); z1 = Math.max(z1, z + 1);
          for (const [nx, nz] of [[x - 1, z], [x + 1, z], [x, z - 1], [x, z + 1]]) {
            if (nx < 0 || nz < 0 || nx >= CS || nz >= CS) continue;
            const n = nz * CS + nx;
            if (!done[n] && opening(n) && !shown[n] && info.solid[n] !== 1) { done[n] = 1; stack.push(n); }
          }
        }
        g.save();
        g.beginPath();
        for (const c of cells) g.rect(c % CS, (c / CS) | 0, 1, 1);
        g.clip();
        g.beginPath();
        g.moveTo(x0, z0); g.lineTo(x1, z1);
        g.moveTo(x1, z0); g.lineTo(x0, z1);
        g.stroke();
        g.restore();
      }
      // The slab edge round every opening, where it meets floor (walls draw themselves).
      const edge = (c, n) => opening(c) && info.solid[c] !== 1 && n >= 0 && !opening(n) && info.solid[n] !== 1;
      g.lineWidth = 0.08;
      g.globalAlpha = 0.75;
      g.beginPath();
      for (let c = 0; c < CS * CS; c++) {
        const x = c % CS, z = (c / CS) | 0;
        if (edge(c, x > 0 ? c - 1 : -1)) { g.moveTo(x, z); g.lineTo(x, z + 1); }
        if (edge(c, x < CS - 1 ? c + 1 : -1)) { g.moveTo(x + 1, z); g.lineTo(x + 1, z + 1); }
        if (edge(c, z > 0 ? c - CS : -1)) { g.moveTo(x, z); g.lineTo(x + 1, z); }
        if (edge(c, z < CS - 1 ? c + CS : -1)) { g.moveTo(x, z + 1); g.lineTo(x + 1, z + 1); }
      }
      g.stroke();
      g.globalAlpha = 0.85;

      // A fixed ladder: its two rails standing off the wall and a rung, UP at its foot and DN
      // on the floor it climbs to. (x, z) is the wall's face; (nx, nz) points into the wall.
      const con = A.connectorAt(pcx + s * A.STOREY_SPAN, cz, L.seed());
      const lad = con && con.ladder;
      if (lad) {
        const { x, z, nx, nz } = lad, px = -nz, pz = nx;
        g.lineWidth = 0.08;
        g.beginPath();
        for (const k of [-0.24, 0.24]) { g.moveTo(x + px * k - nx * 0.24, z + pz * k - nz * 0.24); g.lineTo(x + px * k, z + pz * k); }
        g.moveTo(x - px * 0.24 - nx * 0.18, z - pz * 0.24 - nz * 0.18); g.lineTo(x + px * 0.24 - nx * 0.18, z + pz * 0.24 - nz * 0.18);
        g.stroke();
        if (lad.bottomStorey === s) label('UP', x - nx * 0.9, z - nz * 0.9);
        else label('DN', x + nx * 1.3, z + nz * 1.3);
      }
      g.restore();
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
    // the outline along the shared edge depends on both, as do the stairs seen from above on
    // the storey below.
    function sheetAt(s, pcx, cz) {
      const key = s + ':' + pcx + ':' + cz;
      const info = L.chunkInfo(pcx + s * A.STOREY_SPAN, cz);
      const hash = planHash(info);
      const nb = { n: settled(s, pcx, cz - 1), s: settled(s, pcx, cz + 1), w: settled(s, pcx - 1, cz), e: settled(s, pcx + 1, cz),
        below: settled(s - 1, pcx, cz) };
      const near = planHash(nb.n) + planHash(nb.s) + planHash(nb.w) + planHash(nb.e) + planHash(nb.below);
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
      // The trail: its points as dots on a dashed line, broken where you climbed, fell or flew.
      if (S.trailOn()) {
        g.strokeStyle = 'rgba(150, 90, 30, 0.7)';
        g.fillStyle = '#9a5f23';
        g.lineWidth = 1;
        g.setLineDash([2, 3]);
        g.beginPath();
        let prev = null;
        for (const c of S.trail) {
          if (A.storeyFromY(c.y) !== s) { prev = null; continue; }
          const X = ox + c.x * vp, Z = oz + c.z * vp;
          if (prev && Math.hypot(c.x - prev.x, c.z - prev.z) < 4) g.lineTo(X, Z); else g.moveTo(X, Z);
          prev = c;
        }
        g.stroke();
        g.setLineDash([]);
        for (const c of S.trail) {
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
      }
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
      // The Sleeper, when tracked and on this storey: a blue pencil dot with a tick along his
      // heading. Off the sheet, a hollow dot on its edge, towards him. Drawn last, so the label
      // patches never cover him.
      const sl = track && S.sleeperAt();
      if (sl && A.storeyFromY(sl.y + 1.5) === s) {
        const m = SIZE / 2 - 8;
        let X = sl.x * vp + ox - SIZE / 2, Z = sl.z * vp + oz - SIZE / 2;
        const k = Math.max(Math.abs(X), Math.abs(Z)) / m, out = k > 1;
        if (out) { X /= k; Z /= k; }
        X += SIZE / 2; Z += SIZE / 2;
        g.strokeStyle = BLUE;
        g.fillStyle = BLUE;
        g.lineWidth = 1.4;
        g.beginPath();
        g.arc(X, Z, out ? 3.5 : 4, 0, Math.PI * 2);
        if (out) { g.fillStyle = PAPER; g.fill(); g.stroke(); }
        else {
          g.fill();
          const a = sl.yaw * DEG;
          g.beginPath();
          g.moveTo(X + Math.sin(a) * 4, Z + Math.cos(a) * 4);
          g.lineTo(X + Math.sin(a) * 9, Z + Math.cos(a) * 9);
          g.stroke();
        }
      }
    }

    // Called from syncTrail every roaming frame; looks and draws a few times a second at most,
    // and only once the pose (or the trail) changed.
    function syncSketch(force) {
      const r = state.roam;
      if (!on || !r) return;
      const sl = track && S.sleeperAt();
      const key = (r.x * 4 | 0) + ',' + (r.z * 4 | 0) + ',' + (r.yaw / 4 | 0) + ',' + (r.ey * 2 | 0) + ',' + S.trail.length + ',' + S.eaten.length + ',' + S.trailOn() +
        (sl ? ',' + (sl.x * 4 | 0) + ',' + (sl.z * 4 | 0) + ',' + (sl.yaw / 15 | 0) : '');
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

    // Sleeper on the map (Settings): show where he is. Turning it on also unfolds the map if
    // it was put away, since there is nowhere else to show him.
    function setSleeperMap(want) {
      track = !!want;
      try { localStorage.setItem('level0-sleepermap', track ? 'on' : 'off'); } catch (e) { /* private mode */ }
      if (track && !on) setSketch(true);
      else if (state.roam && on) syncSketch(true);
    }

    // The font may arrive after the first sheet; redraw with Clark's letters then.
    // The chunks' UP and DN are inked into their sheets, so those are redrawn too.
    if (document.fonts && document.fonts.load) {
      document.fonts.load('15px "Clark Hand"').then(() => {
        for (const sh of sheets.values()) sh.dpr = 0;
        lastKey = '';
        if (state.roam && on) syncSketch(true);
      }, () => {});
    }

    Object.assign(S, { sketchOn: () => on, setSketch, toggleSketch, syncSketch, showSketch, resetSketch,
      wholeMapOn: () => whole, setWholeMap, sleeperMapOn: () => track, setSleeperMap });
  }
  (win.WorldParts || (win.WorldParts = {}))['14-sketch'] = install;
})(window);
