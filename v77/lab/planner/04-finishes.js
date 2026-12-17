// Building colors, finishes, and material palettes; uses the zone and per-seed finish caches.
import { EPS, hashInt, mkRng, q, clamp, range, pick, wpick, lin } from './01-util.js';

// ---- colour -----------------------------------------------------------------------------------
const HUES = [
  [22, [46, 56], [42, 64], [60, 74]],     // yellow
  [10, [36, 45], [40, 58], [50, 62]],     // ochre
  [14, [32, 48], [18, 34], [72, 82]],     // beige / cream
  [9, [72, 110], [14, 30], [60, 72]],     // mint
  [5, [150, 178], [12, 24], [58, 70]],    // seafoam
  [7, [10, 24], [32, 48], [64, 76]],      // salmon
  [5, [338, 356], [16, 28], [66, 76]],    // dusty pink
  [7, [195, 215], [14, 26], [64, 76]],    // pale blue
  [10, [40, 60], [3, 9], [70, 82]],       // off-white grey
  [5, [24, 34], [22, 34], [40, 54]],      // tan
  [3, [258, 280], [10, 20], [64, 74]],    // lilac
  [3, [92, 120], [18, 30], [36, 46]],     // institutional green
];
const sh = ([h, s, l], dl, ds = 0, dh = 0) => [Math.round(h + dh + 360) % 360, clamp(Math.round(s + ds), 0, 100), clamp(Math.round(l + dl), 2, 98)];

const TINTS = [
  [40, [1.0, 0.93, 0.64]],      // sodium-ish warm
  [30, [1.0, 0.97, 0.84]],      // neutral warm
  [14, [0.86, 0.95, 1.0]],      // cool white
  [10, [0.9, 1.0, 0.74]],       // sick green
  [4, [1.0, 0.82, 0.6]],        // amber
];

export function makeFinishes(G) {
  const { Arch, seed, looks, palettes } = G;

  function trimColor(r) { return lin(wpick(r, [[3, [28, 40, 12]], [2, [40, 10, 88]], [2, [30, 10, 50]], [1, [0, 0, 8]], [1, [36, 30, 30]]])); }
  function fabricColor(r) {
    return lin(wpick(r, [[3, [215, 20, 22]], [2, [0, 0, 18]], [2, [350, 40, 22]], [2, [150, 25, 20]], [2, [25, 50, 30]], [1, [45, 55, 40]], [1, [190, 35, 28]], [1, [280, 15, 25]]]));
  }
  function woodColor(r) { return lin([Math.round(range(r, 22, 36)), Math.round(range(r, 30, 50)), Math.round(range(r, 22, 48))]); }
  function woodHsl(r) { return [Math.round(range(r, 22, 36)), Math.round(range(r, 30, 50)), Math.round(range(r, 26, 48))]; }
  const WALL_SIZE = { stripe: [0.45, 0.9], pinstripe: [0.35, 0.8], chevron: [0.45, 0.8], damask: [0.8, 1.3], diamond: [0.35, 0.8], dots: [0.3, 0.6], floral: [0.5, 0.9], plaid: [0.6, 1.0], bands: [0.8, 1.6], paint: [1.5, 1.5], panel: [1.0, 1.4], tile: [0.45, 0.9], brick: [0.8, 0.8], block: [0.8, 0.8], flock: [0.4, 0.7] };
  const famKey = (s) => { let h = 7; for (let k = 0; k < s.length; k++) h = Math.imul(h, 31) + s.charCodeAt(k) | 0; return h; };

  // The look of a building in its zone: base hue from the zone's HUES family, every colour and
  // texture seed from the cluster, so walls and ceilings run on unchanged across its portals.
  function lookOf(S) {
    const key = S.cluster.id + ':' + S.zone;
    let L = looks.get(key);
    if (L) return L;
    const zi = Arch.ZONES.indexOf(S.zone), Zf = Arch.ZONE[S.zone].finish, hf = HUES[Zf.hue];
    const r = mkRng(hashInt(S.cluster.h, zi, 0xba5e, seed));
    const base = [Math.round(range(r, hf[1][0], hf[1][1]) + 360) % 360, Math.round(range(r, hf[2][0], hf[2][1])), Math.round(range(r, hf[3][0], hf[3][1]))];
    const fc = wpick(r, [[4, [32, 25, 42]], [2, [30, 8, 40]], [2, [210, 12, 34]], [1, [150, 18, 30]], [1, [350, 30, 30]], [1, [20, 40, 34]], [1, [45, 30, 52]]]);
    L = {
      h: S.cluster.h, zi, Zf, base, u: r(), mats: new Map(),
      c2: r() < 0.6 ? sh(base, pick(r, [-10, -14, 8, 12])) : sh(base, pick(r, [-8, 6]), 6, pick(r, [-25, 20, 160])), c3: sh(base, -24, 4),
      fc, fcol: [sh(fc, range(r, -6, 8), range(r, -5, 5), range(r, -8, 8)), sh(fc, 14), sh(fc, -12, 10, 30)],
      wood: woodHsl(r), conc: Math.round(range(r, 45, 60)), slat: woodHsl(r), dado: q(range(r, 0.85, 1.25), 0.05),
      grid: pick(r, [[0.6, 0.6], [0.6, 1.2], [1.2, 0.6], [1.2, 1.2]]),
      cc: [Math.round(range(r, 35, 60)), Math.round(range(r, 4, 16)), Math.round(range(r, 72, 84))],
      panel: pick(r, [[0.6, 1.2], [0.6, 1.2], [1.2, 1.2], [0.6, 0.6]]),
    };
    const trim = trimColor(r);
    L.common = {
      trim: { color: trim }, frame: { color: r() < 0.5 ? trim : lin(sh(base, -30, -10)) },
      door: { tex: { fam: 'door', seed: hashInt(L.h, zi, 0xd00, seed) & 0x3fffffff, c: [r() < 0.6 ? woodHsl(r) : sh(base, -15, -10)] }, size: [0.92, 2.05], uvLocal: true },
      fab: { color: fabricColor(r) }, wood: { color: woodColor(r) },
      metal: { color: lin(pick(r, [[0, 0, 22], [40, 8, 45], [210, 8, 40], [30, 10, 30]])) },
      lam: { color: lin(pick(r, [[40, 20, 78], [0, 0, 82], [30, 15, 60], [200, 8, 70]])) },
      card: { color: lin([32, 38, Math.round(range(r, 42, 56))]) },
      black: { color: [0.003, 0.003, 0.003] },
      drywall: { tex: { fam: 'paint', seed: 11, c: [[40, 4, 74]] }, size: [1.2, 1.2] },
      tint: TINTS[Zf.lamp][1], dado: L.dado,
    };
    looks.set(key, L);
    return L;
  }
  // One material object per (building look, surface, family, variant).
  function surface(L, kind, fam, alt = false) {
    const k = kind + ':' + fam + (alt ? ':alt' : '');
    let m = L.mats.get(k);
    if (m) return m;
    const seedOf = () => hashInt(L.h, L.zi, famKey(k), seed ^ 0x7e5) & 0x3fffffff;
    const { base, c2, c3 } = L;
    if (kind === 'wall') {
      const c = fam === 'panel' ? [sh(base, -24, 10, 0)] : fam === 'tile' ? [alt ? c2 : base, sh(base, -22, -10), c3] : alt ? [c2, base, c3] : [base, c2, c3];
      const sz = WALL_SIZE[fam], ws = q(sz[0] + (sz[1] - sz[0]) * L.u, 0.05);
      m = { tex: { fam, seed: seedOf(), c }, size: [ws, ws] };
    } else if (kind === 'floor') {
      const c = fam === 'lino' ? [sh(base, 10, -20), sh(L.fc, -10)] : fam === 'terrazzo' ? [[40, 10, 70], [20, 30, 40], [200, 15, 30]] : fam === 'tile' ? [[45, 8, 75], [40, 6, 55]]
        : fam === 'parquet' ? [L.wood] : fam === 'concrete' ? [[40, 5, L.conc]] : L.fcol;
      const s = fam === 'lino' ? q(0.5 + 0.7 * L.u, 0.1) : fam === 'tile' ? 0.9 : fam === 'parquet' ? 1.6 : q(0.8 + 0.8 * L.u, 0.1);
      m = { tex: { fam, seed: seedOf(), c }, size: [s, s] };
    } else if (kind === 'ceil') {
      m = { tex: { fam, seed: seedOf(), c: [fam === 'slat' ? L.slat : fam === 'concrete' ? [40, 5, L.conc + 12] : L.cc] }, size: fam === 'acoustic' ? L.grid : [1.5, 1.5] };
    } else {
      m = { tex: { fam, seed: seedOf(), c: fam === 'panel' ? [L.wood] : [sh(base, -18, 6), sh(base, -30), sh(base, -10)] }, size: [0.6, 0.6] };
    }
    L.mats.set(k, m);
    return m;
  }
  // One palette per building and role (room | corridor | service | lobby | accent): rooms and
  // corridors share the building's wall; corridors take the corridor floor (and a wainscot in
  // clinical, hotel and white buildings), service rooms the service zone's families, the lobby
  // and the odd accent room the zone's alternate wall.
  function buildingPalette(S, role) {
    const key = S.cluster.id + ':' + S.zone + ':' + role;
    let pal = palettes.get(key);
    if (pal) return pal;
    const L = lookOf(S), Zf = L.Zf, svc = Arch.ZONE.service.finish;
    const fam = role === 'service' ? { wall: svc.wall, floor: svc.floor, ceil: svc.ceiling, wain: null }
      : role === 'lobby' ? { wall: Zf.wallAlt, floor: 'terrazzo', ceil: Zf.ceiling, wain: null }
        : role === 'corridor' ? { wall: Zf.wall, floor: Zf.corridorFloor, ceil: Zf.ceiling, wain: ['clinical', 'hotel', 'white'].includes(S.zone) ? Zf.wainscot || 'panel' : null }
          : { wall: role === 'accent' ? Zf.wallAlt : Zf.wall, floor: Zf.floor, ceil: Zf.ceiling, wain: Zf.wainscot };
    pal = {
      ...L.common,
      wall: surface(L, 'wall', fam.wall, role === 'accent'), floor: surface(L, 'floor', fam.floor), ceil: surface(L, 'ceil', fam.ceil),
      wain: fam.wain && fam.wain !== fam.wall ? surface(L, 'wain', fam.wain) : null,
    };
    palettes.set(key, pal);
    return pal;
  }
  // A stretch repeats every D metres: its surfaces take sizes that divide the period.
  function stretchPalette(S, pal, D) {
    const key = S.cluster.id + ':' + S.zone + ':stretch:' + D;
    let p = palettes.get(key);
    if (p) return p;
    const ws = D / Math.max(1, Math.round(D / pal.wall.size[0]));
    p = {
      ...pal, wain: null,
      wall: { tex: pal.wall.tex, size: [ws, ws] }, floor: { tex: pal.floor.tex, size: [1.2, 1.2] },
      ceil: { tex: pal.ceil.tex, size: pal.ceil.tex.fam === 'acoustic' ? [0.6, 0.6] : [1.2, 1.2] },
    };
    palettes.set(key, p);
    return p;
  }
  function roomPalette(P, rm) {
    let role = rm.role;
    // One room in six is an accent, among rooms off the cell's skin (the building's walls run on
    // unchanged across its seams).
    const inner = rm.x0 > P.cell.x0 + EPS && rm.x1 < P.cell.x1 - EPS && rm.z0 > P.cell.z0 + EPS && rm.z1 < P.cell.z1 - EPS;
    if (role === 'room' && inner && hashInt(P.uid, rm.n, 0xacc, seed) % 6 === 0) { rm.accent = true; role = 'accent'; }
    let pal = buildingPalette(P.site, role);
    if (rm.stretch) pal = stretchPalette(P.site, pal, rm.stretch.D);
    // Surreal: carpet on the walls, or floor and ceiling swapped.
    if (rm.hardAnom === 'carpetWalls') pal = { ...pal, wall: pal.floor, wain: null, odd: 'carpetWalls' };
    else if (rm.hardAnom === 'inverted') pal = { ...pal, floor: pal.ceil, ceil: pal.floor, odd: 'inverted' };
    return pal;
  }

  return { lookOf, roomPalette };
}
