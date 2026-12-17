// Shared planner math, random draws, and constants; no layer dependencies.

export const T2 = 0.075;          // half wall: each room builds its own side
const DEG = Math.PI / 180;
const PITCH = 22, JIT = 4;
const EPS = 1e-6;

export function hashInt(a, b, c, d) {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul((b | 0) + 0x3c6ef372, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) ^ Math.imul((c | 0) + 0x5bd1e995, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) ^ Math.imul((d | 0) + 0x1b873593, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return (h ^ (h >>> 16)) >>> 0;
}
export function mkRng(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const q = (v, s) => Math.round(v / s) * s;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const range = (r, a, b) => a + (b - a) * r();
const pick = (r, a) => a[Math.floor(r() * a.length)];
function wpick(r, list) {
  let t = 0;
  for (const [w] of list) t += w;
  let x = r() * t;
  for (const [w, v] of list) if ((x -= w) < 0) return v;
  return list[list.length - 1][1];
}
function shuffle(r, a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function lin([h, s, l]) {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return [toLin(f(0)), toLin(f(8)), toLin(f(4))];
}

const SIDES = ['N', 'S', 'W', 'E'], OPP = { N: 'S', S: 'N', W: 'E', E: 'W' };
const addOdd = (rm, n) => { rm.odd = rm.odd ? rm.odd + '+' + n : n; };

export { DEG, PITCH, JIT, EPS, q, clamp, range, pick, wpick, shuffle, lin, SIDES, OPP, addOdd };
