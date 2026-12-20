/* Classic worker. One build per turn so cancellation and reseeding can get
   ahead of queued work. The page also ignores results already in flight. */
'use strict';

const scripts = fetch('parts.json').then(async response => {
  if (!response.ok) throw Error(`world/parts.json: ${response.status}`);
  importScripts('../../shared/arch.js', ...await response.json());
});
let world, scheduled = false, generation = 0;
const queue = new Map(), regions = new Map(), killed = new Set();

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
  const [job, { op, key, tx, tz, band, rev, lod, dirty }] = queue.entries().next().value;
  queue.delete(job);
  try {
    const start = performance.now();
    if (op === 'light') {
      const light = WorldBake.bake(world, tx, tz, band, rev, killed, dirty);
      const buffers = [light.lamps.buffer];
      for (const l of light.levels) buffers.push(l.map.buffer, l.ceil.buffer);
      const reply = { op, key, ms: performance.now() - start, light };
      if (dirty) reply.dirty = dirty;
      postMessage(reply, buffers);
      if (buffers.some(b => b.byteLength)) throw Error('Worker retained a transferred light buffer');
      schedule();
      return;
    }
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
      world = null; queue.clear(); regions.clear(); killed.clear();
      await scripts;
      if (current !== generation) return;
      world = WorldGen.create(data.seed, { revision: data.revision, maxTiles: 24, maxRegions: 4 });
      postMessage({ op: 'ready' });
    } else if (op === 'warm') {
      const { rx, rz } = data;
      if (!Number.isSafeInteger(rx) || !Number.isSafeInteger(rz)) throw Error('Expected integer region coordinates');
      regions.set(`${rx},${rz}`, data);
    } else if (op === 'cancel') {
      queue.delete(key); queue.delete('light:' + key);
    } else if (op === 'kill') {
      killed.add(data.id);
    } else if (op === 'light') {
      const args = key.split(',').map(Number), [tx, tz, band, rev, lod] = args;
      if (!generation || args.length !== 5 || !args.every(Number.isSafeInteger) || ![0, 1].includes(lod) || key !== args.join(',')) {
        throw Error('Expected init then light key tx,tz,band,rev,lod');
      }
      const id = 'light:' + key, pending = queue.get(id);
      let dirty = data.dirty;
      if (pending) {
        const old = pending.dirty;
        if (!old || !dirty) dirty = undefined;
        else {
          const x = Math.min(dirty.x, old.x), z = Math.min(dirty.z, old.z);
          dirty = { x, z, w: Math.max(old.x + old.w, dirty.x + dirty.w) - x, h: Math.max(old.z + old.h, dirty.z + dirty.h) - z };
        }
      }
      queue.set(id, { op, key, tx, tz, band, rev, dirty });
    } else if (op === 'tile') {
      const args = [data.tx, data.tz, data.band, data.rev, data.lod];
      if (!generation || !args.every(Number.isSafeInteger) || ![0, 1].includes(data.lod) || key !== args.join(',')) {
        throw Error('Expected init then tile key tx,tz,band,rev,lod');
      }
      queue.set(key, data);
    } else throw Error(`Unknown worker operation: ${op}`);
    schedule();
  } catch (error) { report(key, error); }
};
