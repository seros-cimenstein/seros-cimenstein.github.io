// Lamps: evaluates live lamp levels and updates shader channels for baked meshes.
import { hash3 } from './layout.js';
import { CH } from './02-materials.js';
import { smooth } from './03-light-math.js';

export const DIE = 'mmnmamaammabaa';
export const ON = 'abacamaamnmm';
export const FLASH = 'amzmaa';
const code = (s, i) => (s.charCodeAt(i) - 97) / 12;

// ---- lamps -------------------------------------------------------------------------------
export function startSeq(L, seq, after) { L.mode = 'seq'; L.seq = seq; L.seqT = 0; L.after = after; }
function lampLevel(L, t, dt, p) {
  switch (L.mode) {
    case 'on': return L.base * (1 + 0.012 * Math.sin(t * 2.3 + L.phase) + 0.008 * Math.sin(t * 7.1 + L.phase * 1.7));
    case 'bad': {
      const h = hash3(L.li, Math.floor(t * 10), L.cell.i * 31 + L.cell.j, 77);
      const v = h < 0.06 ? 0.08 : h < 0.14 ? 0.55 : h < 0.17 ? 1.25 : 1;
      return L.base * v * (1 + 0.03 * Math.sin(t * 3.1 + L.phase));
    }
    case 'sensor': return L.base * smooth(6.2, 3.6, Math.hypot(L.x - p.x, L.z - p.z));
    case 'seq': {
      L.seqT += dt;
      const k = Math.floor(L.seqT * 10);
      if (k >= L.seq.length) { L.mode = L.after; if (L.mode !== 'off') L.base = L.orig.base; return lampLevel(L, t, 0, p); }
      return L.orig.base * code(L.seq, k);
    }
    default: return 0;
  }
}

export function createLamps({ gen, cells }) {
  const lit = [];

  function updateLamps(dt, t, p) {
    // Lamps within reach of anything live.
    lit.length = 0;
    const pi = gen.ix(p.x), pj = gen.iz(p.z);
    for (const C of cells.values()) {
      if (Math.max(Math.abs(C.i - pi), Math.abs(C.j - pj)) > 3) continue;
      for (const L of C.lamps) { L.level = Math.max(0, lampLevel(L, t, dt, p)); lit.push(L); }
      if (C.uLv) for (const L of C.lamps) C.uLv[L.li] = L.level;
    }
    for (const C of cells.values()) {
      if (C.state !== 'live') continue;
      for (const s of C.meshes) {
        if (s.tog) s.mesh.visible = s.tog.on;
        if (!s.mesh.visible) continue;
        for (let k = 0; k < CH; k++) {
          const L = s.ids[k];
          if (!L) { s.uR[k] = s.uG[k] = s.uB[k] = 0; continue; }
          s.uR[k] = L.level * L.tint[0]; s.uG[k] = L.level * L.tint[1]; s.uB[k] = L.level * L.tint[2];
        }
      }
    }
  }

  return { lit, updateLamps };
}
