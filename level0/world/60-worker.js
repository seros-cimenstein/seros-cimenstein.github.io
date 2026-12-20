/* Classic worker. One build per turn so cancellation and reseeding can get
   ahead of queued work. The page also ignores results already in flight. */
'use strict';

const scripts = fetch('parts.json').then(async response => {
  if (!response.ok) throw Error(`world/parts.json: ${response.status}`);
  importScripts('../../shared/arch.js', ...await response.json());
});
let world, scheduled = false, generation = 0;
const queue = new Map(), regions = new Map();

function report(key, error) {
  postMessage({ op: 'error', key, message: error.message || String(error) });
}
function schedule() {
  if (!scheduled && world && (queue.size || regions.size)) {
    scheduled = true;
    setTimeout(build, 0);
  }
}
function build() {
  scheduled = false;
  if (!world) return;
  if (!queue.size) {
    // A visible tile always wins over speculative planning, including when
    // it arrived after warm() but before this turn. Don't build districts
    // here: a whole region's volumes would evict the walker's working set.
    if (!regions.size) return;
    const { rx, rz } = regions.values().next().value;
    const key = `${rx},${rz}`;
    regions.delete(key);
    try { world.region(rx, rz); } catch (error) { report(key, error); }
    schedule();
    return;
  }
  const { key, tx, tz, band, rev, lod } = queue.values().next().value;
  queue.delete(key);
  try {
    const start = performance.now();
    const mesh = WorldMesh.build(world, tx, tz, band, rev, lod);
    const spans = world.tile(tx, tz, band, rev);
    // The page now owns all these buffers. Never reuse a detached span table.
    world.releaseTile(tx, tz, band, rev);
    const buffers = [...Object.values(mesh), ...Object.values(spans)].filter(ArrayBuffer.isView).map(a => a.buffer);
    postMessage({ op: 'tile', key, ms: performance.now() - start, mesh, spans }, buffers);
    if (buffers.some(b => b.byteLength)) throw Error('Worker retained a transferred tile buffer');
  } catch (error) { report(key, error); }
  schedule();
}

onmessage = async ({ data }) => {
  const { op, key } = data;
  try {
    if (op === 'init') {
      const current = ++generation;
      world = null; queue.clear(); regions.clear();
      await scripts;
      if (current !== generation) return;
      world = WorldGen.create(data.seed, { revision: data.revision, maxTiles: 24, maxRegions: 4 });
      postMessage({ op: 'ready' });
    } else if (op === 'warm') {
      const { rx, rz } = data;
      if (!Number.isSafeInteger(rx) || !Number.isSafeInteger(rz)) throw Error('Expected integer region coordinates');
      regions.set(`${rx},${rz}`, data);
    } else if (op === 'cancel') queue.delete(key);
    else if (op === 'tile') {
      const args = [data.tx, data.tz, data.band, data.rev, data.lod];
      if (!generation || !args.every(Number.isSafeInteger) || ![0, 1].includes(data.lod) || key !== args.join(',')) {
        throw Error('Expected init then tile key tx,tz,band,rev,lod');
      }
      queue.set(key, data);
    } else throw Error(`Unknown worker operation: ${op}`);
    schedule();
  } catch (error) { report(key, error); }
};
