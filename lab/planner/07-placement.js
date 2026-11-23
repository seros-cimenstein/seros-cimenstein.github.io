// Footprints and wall placement; uses the prepared room bounds, openings, and keep-outs.

// ---- placement ----------------------------------------------------------------------------
function fits(rm, x0, z0, x1, z1) {
  const I = rm.in;
  if (x0 < I.x0 + 0.02 || x1 > I.x1 - 0.02 || z0 < I.z0 + 0.02 || z1 > I.z1 - 0.02) return false;
  for (const k of rm.keep) if (x0 < k.x1 && x1 > k.x0 && z0 < k.z1 && z1 > k.z0) return false;
  return true;
}
function claim(rm, cx, cz, fw, fd, pad = 0.15) {
  const x0 = cx - fw / 2, z0 = cz - fd / 2, x1 = cx + fw / 2, z1 = cz + fd / 2;
  if (!fits(rm, x0, z0, x1, z1)) return false;
  rm.keep.push({ x0: x0 - pad, z0: z0 - pad, x1: x1 + pad, z1: z1 + pad });
  return true;
}
const quarter = (yaw) => Math.abs(Math.sin(yaw)) > 0.7;
// Free spans along a wall's interior face (no openings), with margin.
function freeSpans(rm, s, margin = 0.3) {
  const I = rm.in, along = s === 'N' || s === 'S';
  let spans = [[along ? I.x0 : I.z0, along ? I.x1 : I.z1]];
  for (const op of rm.open[s]) {
    const a = op.a - margin, b = op.b + margin, next = [];
    for (const [p, qq] of spans) { if (b <= p || a >= qq) next.push([p, qq]); else { if (a > p) next.push([p, a]); if (b < qq) next.push([b, qq]); } }
    spans = next;
  }
  return spans.filter(([p, qq]) => qq - p > 0.4);
}
// Yaw that makes a prop (front = local -z) face into the room from wall s.
const FACE_IN = { N: Math.PI, S: 0, W: -Math.PI / 2, E: Math.PI / 2 };
// World position at distance `off` from wall s's face, coordinate t along it.
function onWall(rm, s, t, off) {
  const I = rm.in;
  if (s === 'N') return [t, I.z0 + off];
  if (s === 'S') return [t, I.z1 - off];
  if (s === 'W') return [I.x0 + off, t];
  return [I.x1 - off, t];
}

export { fits, claim, quarter, freeSpans, FACE_IN, onWall };
