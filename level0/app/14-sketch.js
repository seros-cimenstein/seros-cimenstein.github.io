/* The sketch map (P): Clark's pencil plan of what you have seen, north up, centred on you.
   Walls in heavy line with the architect's overshoot at the corners, low walls thin, overhead
   soffits dashed, solid mass hatched (poché), lamps as ceiling-fixture marks, the walked trail
   dotted (its own setting) with an x where a point of it was eaten. A fan of sight rays across the
   view (the renderer's own trace, so walls stop them) marks the floor cells you have looked
   at, up to the view distance; only those are inked. With "Sleeper on the map", the Sleeper
   (16-people.js) is a blue pencil dot with a heading tick wherever he is on your storey, seen
   or not; past the sheet's edge, a hollow dot on the edge points the way to him. */
'use strict';
(function (win) {
  // One sheet per floor and tile. Keep the quarter-metre sight mask, not a
  // reference to the streaming tile. Only sheets on the paper need pixels.
  // The Node walk uses these same rays and the same clipped pencil strokes.
  function spanPlan(world) {
    const { WorldSpans: Spans, WorldBase: B } = win;
    const { TILE, SNAP, metres, column } = B, width = metres(TILE);
    const pages = new Map(), hit = {}, cell = {}, point = {};
    const directions = [[1,0], [-1,0], [0,1], [0,-1]];
    // Avoid a string key and an LRU update per quarter metre of each ray.
    let last;
    const q = win.World.queries((x, z, b) => {
      if (!last || last.tx !== x || last.tz !== z || last.band !== b) last = world.tile(x, z, b);
      return last;
    });
    const floorOf = y => Math.round(y / 3.5) || 0; // same as BodyWorld.spans
    const bandOf = y => Math.floor(y / metres(B.BAND));
    const key = (tx, tz, b, s) => `${tx},${tz},${b},${s}`;

    // Walk exactly the cells before the first hit, not a disc around the
    // player (which would see through a partition). Use the centre row of
    // the view, including pitch. At a grid corner advance both axes at once.
    function reveal(r, half, far, first = 0, stride = 1) {
      const s = floorOf(r.ey - r.eyeH), yaw = r.yaw * Math.PI / 180;
      const pitch = r.pitch * Math.PI / 180, rise = Math.tan(pitch);
      const count = Math.ceil(2 * half * 160);
      let sh;
      function mark(x, z, y, px, pz) {
        const tx = Math.floor(x / TILE), tz = Math.floor(z / TILE), band = bandOf(y);
        if (!sh || tx !== sh.tx || tz !== sh.tz || band !== sh.band) {
          const id = key(tx, tz, band, s);
          sh = pages.get(id);
          if (!sh) {
            sh = { tx, tz, band, s, mask: new Uint8Array(TILE * TILE), pending: [] };
            pages.set(id, sh);
          }
        }
        const i = (z - tz * TILE) * TILE + x - tx * TILE;
        if (sh.mask[i]) return;
        // A sightline through an atrium may go over a mezzanine or under
        // it. Never expose the hidden floor at the same plan coordinates.
        const p = q.support(px, y, pz, 0, point, x, z);
        if (!p || floorOf(Spans.floor(p.tile, p.index, metres(x + .5), metres(z + .5))) !== s) return;
        sh.mask[i] = 1;
        if (sh.version) sh.pending.push(i);
      }
      mark(column(r.x), column(r.z), r.ey, r.x, r.z);
      for (let i = first; i <= count; i += stride) {
        const a = yaw - half + 2 * half * i / count;
        const dx = Math.sin(a), dz = Math.cos(a), sx = Math.sign(dx), sz = Math.sign(dz);
        const end = q.ray(r.x, r.ey, r.z, dx, rise, dz, far, hit).distance * Math.cos(pitch);
        let x = column(r.x), z = column(r.z);
        let ex = dx ? (metres(x + (dx > 0)) - r.x) / dx : Infinity;
        let ez = dz ? (metres(z + (dz > 0)) - r.z) / dz : Infinity;
        const stepX = SNAP / Math.abs(dx), stepZ = SNAP / Math.abs(dz);
        for (let d = 0; d < end - 1e-9;) {
          const next = Math.min(ex, ez);
          if (next > d) {
            const mid = (d + Math.min(end, next)) / 2;
            mark(x, z, r.ey + mid * rise, r.x + mid * dx, r.z + mid * dz);
          }
          if (ex <= next + 1e-10) { x += sx; ex += stepX; }
          if (ez <= next + 1e-10) { z += sz; ez += stepZ; }
          d = next;
        }
      }
      last = hit.tile = point.tile = null;
    }

    // An absent neighbour is NOT a solid wall. Re-ink the shared edge on
    // arrival, and all seen columns on a revision.
    function ink(sh, reset, begin, wash, line) {
      const { tx, tz, band, s, mask, pending } = sh;
      const tile = world.tile(tx, tz, band);
      if (tile.revision === undefined) return;
      const neighbours = directions.map(([x,z]) => world.tile(tx + x, tz + z, band).revision);
      const version = [tile.revision, ...neighbours].join('/');
      reset = reset || version !== sh.version;
      if (!reset && !pending.length) return;
      begin(reset);
      function draw(i) {
        const x = tx * TILE + i % TILE, z = tz * TILE + Math.floor(i / TILE);
        const cx = metres(x + .5), cz = metres(z + .5);
        const { start, end } = Spans.range(tile, x, z, cell);
        let k = start;
        while (k < end && floorOf(Spans.floor(tile, k, cx, cz)) !== s) k++;
        // Empty air above another storey is not a second floor on this plan.
        if (k === end) return;
        const plane = tile.floor[k] * 6;
        wash(x, z, tile.planes[plane + 3], tile.planes[plane + 4]);
        for (let n = 0; n < directions.length; n++) {
          const [dx, dz] = directions[n];
          if (neighbours[n] === undefined && (x + dx < tile.x0 || x + dx >= tile.x1 ||
              z + dz < tile.z0 || z + dz >= tile.z1)) continue;
          const ax = metres(x + (dx > 0)), az = metres(z + (dz > 0));
          const mx = ax + (dz ? SNAP / 2 : 0), mz = az + (dx ? SNAP / 2 : 0);
          const floor = Spans.floor(tile, k, mx, mz);
          const stroke = (kind, u, v) => line(kind, ax + (dz ? metres(u) : 0), az + (dx ? metres(u) : 0),
            ax + (dz ? metres(v) : 0), az + (dx ? metres(v) : 0), dx, dz);
          // Lower edges of the adjacent mass are the risers themselves.
          q.faces(x, z, dx, dz, band, (t, id, u, v, lo, lo1, hi, hi1) => {
            if (id !== k) return;
            const low = (lo + lo1) / 2 - Math.max(floor, band * metres(B.BAND)), high = (hi + hi1) / 2 - floor;
            if (high < .035 || low > 2.3) return;
            stroke(low > .4 ? 'over' : high < .85 ? 'step' : 'wall', u, v);
          });
          // A ledge seen from above has no face on this side of the cut.
          const below = q.support(mx, floor + .01, mz, 0, point, x + dx, z + dz);
          if (below && floor - below.floor > .35) stroke('drop', 0, 1);
        }
      }
      if (reset) {
        for (let i = 0; i < mask.length; i++) if (mask[i]) draw(i);
      } else for (const i of pending) draw(i);
      pending.length = 0;
      sh.version = version;
      last = cell.tile = point.tile = null;
    }
    // The switch lies exactly on a cell edge. Either half of its two-metre
    // passage counts, including a crossing close to the wall.
    function discovered(sw) {
      for (let i = -4; i < 4; i++) for (let j = -2; j < 2; j++) {
        const x = sw.x + (sw.axis === 'x' ? j : i), z = sw.z + (sw.axis === 'z' ? j : i);
        const tx = Math.floor(x / TILE), tz = Math.floor(z / TILE);
        if (pages.get(key(tx, tz, 0, 0))?.mask[(z - tz * TILE) * TILE + x - tx * TILE]) return true;
      }
      return false;
    }
    return { pages, reveal, ink, floorOf, width, discovered };
  }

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
    // Seen cells on the fixed CV floor, up to the switch in the collar.
    const sheets = new Map();
    const plan = state.glCanvas && spanPlan(win.WorldTiles.world());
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
    // there; nb holds the four neighbours' fixed plans, so mass on the edge is
    // outlined where it meets a neighbour's room, as one drawing rather than a tile.
    function drawChunk(info, nb) {
      const n = (CS + 2 * PAD) * PPM * dpr;
      const img = document.createElement('canvas');
      img.width = img.height = n;
      const g = img.getContext('2d');
      g.scale(PPM * dpr, PPM * dpr);
      g.translate(PAD, PAD);
      g.lineCap = 'round';
      g.strokeStyle = INK;
      const solid = info.solid;
      const solidOf = (o, x, z) => o.solid[z * CS + x];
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

    // The classic plan does not change until a seed reset clears the sheets.
    function sheetAt(pcx, cz) {
      const key = pcx + ':' + cz;
      const old = sheets.get(key);
      if (old && old.dpr === dpr) return old;
      const nb = { n: L.chunkInfo(pcx, cz - 1), s: L.chunkInfo(pcx, cz + 1),
        w: L.chunkInfo(pcx - 1, cz), e: L.chunkInfo(pcx + 1, cz) };
      const sh = { dpr, img: drawChunk(L.chunkInfo(pcx, cz), nb), pcx, cz,
        mask: old ? old.mask : new Uint8Array(CS * CS), shown: old ? old.shown : null, dirty: true };
      sheets.set(key, sh);
      return sh;
    }

    // Mark what is in sight: the cells around the body, and along each ray of a fan across the
    // view up to the first wall it meets (plus the wall's own cell). Each look casts every
    // other ray of the fan, alternating, so a look costs half the rays and two cover it all.
    let odd = 0;
    function reveal() {
      const r = state.roam;
      const near = new Map();
      const mark = (x, z) => {
        // The false wall at the far end of the classic copy of a Z must
        // not close off the real opening on the other side of the bend.
        if (state.glCanvas && win.Level0Seam.side(x, 0, z) === 'new') return;
        const pcx = Math.floor(x / CS), cz = Math.floor(z / CS), key = pcx + ':' + cz;
        let sh = near.get(key);
        if (!sh) { sh = sheetAt(pcx, cz); near.set(key, sh); }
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

    // The chunk as inked so far: its plan cut to the cells seen, on a faint wash of clean
    // paper where you have actually looked.
    function shownImg(sh) {
      if (!sh.dirty) return sh.shown;
      const n = sh.img.width, u = n / (CS + 2 * PAD), o = PAD * u;
      const c = sh.shown || document.createElement('canvas');
      if (c.width !== n) c.width = c.height = n;
      const g = c.getContext('2d');
      g.globalCompositeOperation = 'source-over';
      g.clearRect(0, 0, n, n);
      g.globalAlpha = 1;
      g.drawImage(sh.img, 0, 0);
      // Each seen cell keeps a quarter metre around it, so a wall on its edge is drawn whole.
      g.beginPath();
      for (let k = 0; k < CS * CS; k++) if (sh.mask[k]) g.rect(o + (k % CS - 0.25) * u, o + (((k / CS) | 0) - 0.25) * u, 1.5 * u, 1.5 * u);
      g.globalCompositeOperation = 'destination-in';
      g.fill();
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

    // Accumulate just the newly seen cells into transparent tile canvases.
    // Opaque linework goes on top; the paper wash goes behind existing ink.
    function drawSpans(g, s, ox, oz, vp) {
      const w = plan.width, u = PPM * dpr;
      for (const sh of plan.pages.values()) {
        const x = sh.tx * w, z = sh.tz * w;
        const px = ox + (x - PAD) * vp, pz = oz + (z - PAD) * vp, size = (w + 2 * PAD) * vp;
        if (sh.s !== s || px > SIZE || pz > SIZE || px + size < 0 || pz + size < 0) {
          sh.img = sh.version = null;
          sh.pending.length = 0;
          continue;
        }
        let c, paths;
        function begin(reset) {
          if (!sh.img) sh.img = document.createElement('canvas');
          if (reset) sh.img.width = sh.img.height = (w + 2 * PAD) * u;
          sh.dpr = dpr;
          c = sh.img.getContext('2d');
          c.setTransform(u, 0, 0, u, (PAD - x) * u, (PAD - z) * u);
          c.globalCompositeOperation = 'destination-over';
          c.fillStyle = 'rgba(255, 252, 240, .45)';
          paths = { wall: new Path2D(), step: new Path2D(), over: new Path2D(), drop: new Path2D(), hatch: new Path2D() };
        }
        function arrow(X, Z, dx, dz) {
          const p = paths.step;
          p.moveTo(X - dx, Z - dz); p.lineTo(X, Z);
          p.moveTo(X - dx * .4 + dz * .3, Z - dz * .4 - dx * .3);
          p.lineTo(X, Z); p.lineTo(X - dx * .4 - dz * .3, Z - dz * .4 + dx * .3);
        }
        function wash(qx, qz, gx, gz) {
          c.fillRect(qx / 4, qz / 4, .25, .25);
          if ((gx || gz) && !(qx % 8 || qz % 8)) {
            const len = Math.hypot(gx, gz);
            arrow(qx / 4, qz / 4, gx / len, gz / len);
          }
        }
        function edge(kind, x0, z0, x1, z1, dx, dz) {
          const a = dx ? z0 : x0;
          if (kind === 'over' && (Math.floor(a * 4) & 1)) return;
          pencil(paths[kind], x0, z0, x1, z1, kind === 'wall' ? .045 : 0, 8);
          if (kind === 'wall' && a % .5 === 0) {
            const d = .32 * (dx || dz);
            paths.hatch.moveTo(x0, z0); paths.hatch.lineTo(x0 + d, z0 + d);
          }
          if (kind === 'step' && a % 2 === 0 && (dx ? x0 : z0) % 2 === 0) arrow(x0, z0, dx, dz);
          if (kind === 'drop' && a % .5 === 0) {
            paths.drop.moveTo(x0, z0); paths.drop.lineTo(x0 + dx * .35, z0 + dz * .35);
          }
        }
        plan.ink(sh, sh.dpr !== dpr || !sh.img, begin, wash, edge);
        if (c) {
          c.globalCompositeOperation = 'source-over';
          c.strokeStyle = INK; c.lineCap = 'round';
          c.lineWidth = .22; c.stroke(paths.wall);
          c.lineWidth = .10; c.stroke(paths.step); c.stroke(paths.over);
          c.lineWidth = .14; c.stroke(paths.drop);
          c.strokeStyle = 'rgba(59, 57, 52, .55)';
          c.lineWidth = .08; c.stroke(paths.hatch);
        }
        if (sh.img) g.drawImage(sh.img, px, pz, size, size);
      }
      // The crossing belongs to both solvers. Point back to the CV rooms
      // only at discovered bends, never at an unexplored way out.
      if (s || !state.ways) return;
      for (const { switch: sw } of state.ways) {
        const X = sw.x / 4, Z = sw.z / 4;
        const a = ox + X * vp, b = oz + Z * vp;
        if (a < -15 || b < -15 || a > SIZE + 15 || b > SIZE + 15 || !plan.discovered(sw)) continue;
        g.save();
        g.translate(a + (sw.axis === 'z' ? vp + 13 : 0), b - (sw.axis === 'x' ? vp + 11 : 0));
        g.fillStyle = PAPER; g.fillRect(-10, -8, 20, 16);
        g.fillStyle = INK; g.textAlign = 'center'; g.font = '12px "Clark Hand", cursive';
        g.fillText('CV', 0, 4);
        g.rotate((sw.axis === 'x' ? 0 : Math.PI / 2) + (sw.hand > 0 ? Math.PI : 0));
        g.beginPath(); g.moveTo(11, -3); g.lineTo(16, 0); g.lineTo(11, 3); g.fill();
        g.restore();
      }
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
      const s = state.inWorld2 ? plan.floorOf(r.ey - r.eyeH) : A.storeyFromY(r.ey);
      const floorOf = c => c.s === undefined ? A.storeyFromY(c.y) : c.s;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const vp = scale();
      paper(g, vp);
      const ox = SIZE / 2 - r.x * vp, oz = SIZE / 2 - r.z * vp, span = CS * vp, pad = PAD * vp;
      if (s === 0) for (const sh of sheets.values()) {
        const px = ox + sh.pcx * span - pad, pz = oz + sh.cz * span - pad, w = span + 2 * pad;
        if (px > SIZE || pz > SIZE || px + w < 0 || pz + w < 0) continue;
        g.drawImage(shownImg(sh), px, pz, w, w);
      }
      if (plan && state.glCanvas) drawSpans(g, s, ox, oz, vp);
      // The trail: its points as dots on a dashed line, broken where you climbed, fell or flew.
      if (S.trailOn()) {
        g.strokeStyle = 'rgba(150, 90, 30, 0.7)';
        g.fillStyle = '#9a5f23';
        g.lineWidth = 1;
        g.setLineDash([2, 3]);
        g.beginPath();
        let prev = null;
        for (const c of S.trail) {
          if (floorOf(c) !== s) { prev = null; continue; }
          const X = ox + c.x * vp, Z = oz + c.z * vp;
          if (prev && Math.hypot(c.x - prev.x, c.z - prev.z) < 4) g.lineTo(X, Z); else g.moveTo(X, Z);
          prev = c;
        }
        g.stroke();
        g.setLineDash([]);
        for (const c of S.trail) {
          if (floorOf(c) !== s) continue;
          g.beginPath();
          g.arc(ox + c.x * vp, oz + c.z * vp, 1.6, 0, Math.PI * 2);
          g.fill();
        }
        g.strokeStyle = RED;
        g.lineWidth = 1.1;
        g.beginPath();
        for (const c of S.eaten) {
          if (floorOf(c) !== s) continue;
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
      if (sl && (state.inWorld2 ? plan.floorOf(sl.y) : A.storeyFromY(sl.y + 1.5)) === s) {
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

    // The first span fan and its page ink used to share the switch frame.
    // Keep one snapshot of the look while tracing interleaved rays in slices.
    let survey = 0;
    function sketchSpans(r) {
      const id = ++survey, pose = { ...r }, half = Math.atan(.5 / state.view.kf);
      const far = win.Level0GL.distance();
      let first = 0;
      function step() {
        if (id !== survey || !on || !state.inWorld2 || state.roam !== r) return;
        if (first === 8) { draw(); return; }
        const start = performance.now();
        do { plan.reveal(pose, half, far, first++, 8); }
        while (first < 8 && performance.now() - start < 5);
        setTimeout(step, 0);
      }
      setTimeout(step, 0);
    }

    // Called from syncTrail every roaming frame; looks and draws a few times a second at most,
    // and only once the pose (or the trail) changed.
    function syncSketch(force) {
      const r = state.roam;
      if (!on || !r) return;
      const sl = track && S.sleeperAt();
      const key = (r.x * 4 | 0) + ',' + (r.z * 4 | 0) + ',' + (r.yaw / 4 | 0) + ',' + (r.ey * 2 | 0) + ',' + S.trail.length + ',' + S.eaten.length + ',' + S.trailOn() +
        (sl ? ',' + (sl.x * 4 | 0) + ',' + (sl.z * 4 | 0) + ',' + (sl.yaw / 15 | 0) : '') +
        (state.inWorld2 ? ',span,' + plan.floorOf(r.ey - r.eyeH) + ',' + (r.pitch / 4 | 0) + ',' + win.Level0GL.distance() : '');
      const now = performance.now();
      if (!force && key === lastKey) return;
      if (!force && now - lastDraw < 90) {
        if (!pending) { pending = true; setTimeout(() => { pending = false; syncSketch(true); }, 100); }
        return;
      }
      lastKey = key;
      lastDraw = now;
      if (state.inWorld2) {
        odd = 0;
        if (win.Level0GL.software) { sketchSpans(r); return; }
        plan.reveal(r, Math.atan(.5 / state.view.kf), win.Level0GL.distance());
      } else reveal();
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

    function resetSketch() {
      survey++;
      sheets.clear();
      if (plan) plan.pages.clear();
      lastKey = '';
      // On a seed change the old stream lives until the next routeRoam.
      if (state.roam && on && !state.inWorld2) syncSketch(true);
    }

    // A stationary walker can still get a newly loaded or revised tile.
    if (plan) {
      const refresh = () => {
        if (!state.inWorld2 || !on || !state.roam) return;
        lastKey = '';
        syncSketch();
      };
      win.WorldTiles.onSwap(refresh);
      win.WorldTiles.onTile(({ spans }) => {
        if (state.roam && Math.floor(state.roam.ey / 28) === spans.band) refresh();
      });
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
    if (document.fonts && document.fonts.load) {
      document.fonts.load('15px "Clark Hand"').then(() => {
        lastKey = '';
        if (state.roam && on) syncSketch(true);
      }, () => {});
    }

    Object.assign(S, { sketchOn: () => on, setSketch, toggleSketch, syncSketch, showSketch, resetSketch,
      sleeperMapOn: () => track, setSleeperMap });
  }
  install.spanPlan = spanPlan;
  (win.WorldParts || (win.WorldParts = {}))['14-sketch'] = install;
})(window);
