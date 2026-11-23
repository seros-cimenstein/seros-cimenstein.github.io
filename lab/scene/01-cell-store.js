// Cell store: records layouts, epochs and shared door toggles for one world.
import { layoutCell } from './layout.js';

export const ckey = (i, j) => i + ',' + j;

export function createCellStore({ gen, cells, epochs, toggles, now }) {
  // ---- layout ------------------------------------------------------------------------------
  function toggle(key) {
    let t = toggles.get(key);
    if (!t) { t = { key, on: false }; toggles.set(key, t); }
    return t;
  }

  function layout(i, j) {
    const C = layoutCell(gen, i, j, epochs.get(ckey(i, j)) || 0, toggle, now);
    cells.set(C.key, C);
    return C;
  }
  const cell = (i, j) => cells.get(ckey(i, j));
  function ensure(i, j) { return cell(i, j) || layout(i, j); }

  return { toggle, layout, cell, ensure };
}
