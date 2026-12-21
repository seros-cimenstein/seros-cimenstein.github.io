'use strict';

// The ray-caster owns the CV floor through the dark bend. The same seam
// description supplies this cell plan and the span generator's passages.
(function (root) {
  function install(S) {
    const { CS } = S;
    let chunk, planSource;
    function setPlanSource(fn) { planSource = fn; }

    // Read the actual neighbour: the classical connectivity pass may have
    // opened extra cells along the edge after its initial hash.
    function edgeFor(cx, cz, side) {
      const out = new Uint8Array(CS), ch = chunk(cx, cz);
      for (let k = 0; k < CS; k++) {
        out[k] = (side === 'W' ? ch.solid[k * CS] : side === 'E' ? ch.solid[k * CS + CS - 1]
          : side === 'N' ? ch.solid[k] : ch.solid[(CS - 1) * CS + k]) ? 0 : 1;
      }
      return out;
    }

    function generateCollar(ch) {
      const plan = planSource && planSource(ch.cx, ch.cz);
      if (!plan) {
        ch.solid.fill(1);
        return;
      }
      ch.kind = plan.mode;
      ch.solid.set(plan.solid);
      ch.ce.set(plan.ceil);
      ch.lamp.set(plan.lamp);
    }

    Object.assign(S, { setPlanSource, edgeFor, generateCollar });
    return function link() { ({ chunk } = S); };
  }
  (root.Level0Parts || (root.Level0Parts = {}))['02-deep-plan'] = install;
})(window);
