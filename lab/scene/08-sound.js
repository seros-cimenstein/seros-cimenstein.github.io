// Sound field: derives hum and reverb from the live lamps and current room.
import { clamp } from './03-light-math.js';

export function soundRoom(rm) {
  if (!rm) return 'pass';
  if (rm.role === 'lobby' || rm.H >= 4.5) return 'C';
  if (rm.cellType === 'maze') return 'pass';
  if (rm.kind === 'corridor' || rm.stretch) return 'B';
  return 'A';
}

export function createSoundField({ lit, roomAt }) {
  const field = { hum: 0, circuits: [0, 0, 0, 0], room: 'A', reverb: 0.3 };
  function soundField(x, z) {
    const c = field.circuits;
    c[0] = c[1] = c[2] = c[3] = 0;
    for (const L of lit) {
      if (L.level <= 0) continue;
      const dx = L.x - x, dz = L.z - z, d2 = dx * dx + dz * dz;
      if (d2 > 400) continue;
      c[L.circuit] += L.level / (1 + d2 / 20);
    }
    let sum = 0;
    for (let k = 0; k < 4; k++) { c[k] = 1 - Math.exp(-c[k] * 0.8); sum += c[k]; }
    field.hum = clamp(sum * 0.6, 0, 1);
    const rm = roomAt(x, z);
    field.room = soundRoom(rm);
    if (rm) {
      const vol = (rm.x1 - rm.x0) * (rm.z1 - rm.z0) * rm.H;
      field.reverb = clamp((Math.log10(vol) - 1.3) / 2.2, 0.15, 0.95);
    }
    return field;
  }

  return soundField;
}
