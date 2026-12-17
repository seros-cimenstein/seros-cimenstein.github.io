// The building, generated. Pure layout: no three.js, no DOM.
//
// The plane is cut by jittered grid lines into cells (14-30 m). The site plan (arch.js) groups
// cells into buildings: each has one corridor spine along a row of cells, a double-height lobby
// with a mezzanine on it (the core), and wings off it, each threaded edge to edge by a finger
// corridor (comb circulation: spine -> finger -> room). Every shared cell edge owns its openings,
// a pure function of the two cells' sites, so both neighbours agree without talking: spine and
// finger portals merge the corridors, a party wall inside a building takes one door, a building
// boundary one door. A building has one zone, one palette varied by role, one wing grammar, and
// some of its wings sit on a split level (a datum) reached by a short stair off the spine.
// Strangeness is paced by depth (Arch.pace). A cell's interior also depends on its epoch: the
// world bumps it when a cell is forgotten, so the way back is never quite the way you came.
//
// buildCell(plan, B) emits geometry through B: B.box(x0, y0, z0, x1, y1, z1, opts, room?, periodic?),
// B.lamp(x, z, H, opts), B.mat(def) -> material, B.toggle(key) -> { on }.

import { PITCH } from './01-util.js';
import { makeSite } from './02-site.js';
import { makePlans } from './03-plans.js';
import { makeFinishes } from './04-finishes.js';
import { makeRooms } from './05-rooms.js';
import { makeLights } from './06-lights.js';
import { makeProps } from './08-props.js';
import { makeArchitecture } from './09-architecture.js';
import { makeProgram } from './10-program.js';

export { T2, hashInt, mkRng } from './01-util.js';

// The shared architectural language (arch.js, a classic script loaded before this module).
const Arch = globalThis.Arch;
if (!Arch) throw new Error('lab/gen.js: load arch.js first');

// ---- the generator ----------------------------------------------------------------------------

export function createGen(seed) {
  seed >>>= 0;
  const G = {
    Arch, seed,
    lines: new Map(), raws: new Map(), owners: new Map(), sizes: new Map(),
    buildings: new Map(), bases: new Map(), groups: new Map(), sites: new Map(), doorCache: new Map(),
    looks: new Map(), palettes: new Map(),
    WALLF: ['px', 'nx', 'pz', 'nz'], LINTELF: ['px', 'nx', 'pz', 'nz', 'ny'],
  };
  G.site = makeSite(G);
  G.plans = makePlans(G);
  G.finishes = makeFinishes(G);
  G.lightRoom = makeLights(G);
  G.props = makeProps(G);
  G.architecture = makeArchitecture(G);
  G.program = makeProgram(G);
  const buildCell = makeRooms(G);

  const { X, Z, ix, iz, edgeDoors, cellRect, siteOf, depthOf } = G.site;
  const { plan } = G.plans;
  return { X, Z, ix, iz, plan, buildCell, edgeDoors, cellRect, siteOf, depthOf, PITCH };
}
