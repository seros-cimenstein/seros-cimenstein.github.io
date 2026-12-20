/* WorldTiles.init(seed, revision, options) starts one worker. request returns
   the key synchronously. get / onTile expose its {key,ms,mesh,spans} result.
   spansFor(key) is the original packed World.tile object. world() exposes
   World.queries over those same tables to BodyWorld.spans: missing tiles are
   solid until loaded. No plan generation or synchronous fetch on the page.
   Pin the walker's tiles with pin(key); unpin with pin(key, false).
   requestLight(key) accepts a resident or pending tile. onLight receives
   {op:'light', key, ms, light}; light(key) returns that same light object.
   killLamp(light.ids[i]) persists across evictions until init/dispose. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./03-spans.js') : root.WorldSpans,
    node ? require('./04-world.js') : root.World, root.document?.currentScript?.src);
  root.WorldTiles = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (S, World, script) {
  const limits = Object.freeze({ js: 48 * 1024 ** 2, gpu: 40 * 1024 ** 2 });
  const empty = S.build().pack(), cache = new Map(), pending = new Set(), pinned = new Set();
  const tiles = new Set(), drops = new Set(), errors = new Set();
  const lights = new Set(), baking = new Set(), killed = new Set();
  let worker, revision = 0, js = 0, gpu = 0, budget = limits;
  const size = object => Object.values(object).reduce((n, a) => n + (ArrayBuffer.isView(a) ? a.byteLength : 0), 0);
  // Match GL's extra two-component edge attributes, two RGBA zone texels
  // and minimum one-row fixture texture. IDs stay in JS, not on the GPU.
  function meshGPU(mesh, spans) {
    if (!mesh.idx.length) return 0;
    const edges = mesh.mat.some(id => id >= 3 && id <= 5 || id === 9 || id >= 12 && id <= 20);
    return size(mesh) + (edges ? 4 * mesh.mat.length : 0) + 32 * Math.max(1, spans.zones.length / 13);
  }
  function lightBytes(light, upload = false) {
    const maps = light.levels.reduce((n, l) => n + size(l), 0);
    if (upload) return maps ? maps + Math.max(32, light.lamps.byteLength) : 0;
    return maps + light.lamps.byteLength + light.ids.reduce((n, id) => n + 2 * id.length, 0);
  }
  function listen(set, fn) { set.add(fn); return () => set.delete(fn); }
  function fail(error) {
    if (error.key === undefined) { pending.clear(); pinned.clear(); baking.clear(); }
    else { pending.delete(error.key); pinned.delete(error.key); baking.delete(error.key); }
    if (!errors.size) console.error('WorldTiles:', error.message);
    for (const fn of errors) fn(error);
  }
  function release(key) {
    pinned.delete(key);
    const queued = pending.delete(key);
    if (baking.delete(key) || queued) worker.postMessage({ op: 'cancel', key });
    const value = cache.get(key);
    if (!value) return;
    cache.delete(key);
    gpu -= meshGPU(value.mesh, value.spans); js -= size(value.mesh) + size(value.spans);
    if (value.light) {
      gpu -= lightBytes(value.light, true); js -= lightBytes(value.light);
    }
    for (const fn of drops) fn(key);
  }
  function room(key, total, upload) {
    for (const oldest of cache.keys()) {
      if (js + total <= budget.js && gpu + upload <= budget.gpu) return true;
      if (oldest !== key && !pinned.has(oldest)) release(oldest);
    }
    return js + total <= budget.js && gpu + upload <= budget.gpu;
  }
  function receiveLight(data) {
    const { key, light, dirty } = data, value = cache.get(key);
    if (!value || !baking.has(key) && !value.light) return;
    baking.delete(key);
    if (dirty) {
      if (!value.light) return;
      const { x, z, w, h } = dirty;
      light.levels.forEach((l, i) => {
        const target = value.light.levels[i];
        for (const name of ['map', 'ceil']) for (let j = 0; j < h; j++) {
          target[name].set(l[name].subarray(j * w * 4, (j + 1) * w * 4), ((z + j) * 66 + x) * 4);
        }
      });
      light.levels = value.light.levels;
    }
    if (!value.light) {
      const upload = lightBytes(light, true), total = lightBytes(light);
      if (!room(key, total, upload)) return fail({ op: 'error', key, message: 'Light exceeds remaining unpinned cache budget' });
      gpu += upload; js += total;
    }
    value.light = light;
    for (const fn of lights) fn(data);
  }
  function receive({ data }) {
    const { op, key, mesh, spans } = data;
    if (op === 'ready') return;
    if (op === 'light') return receiveLight(data);
    if (op === 'error' && (key === undefined || key.split(',').length === 2 || baking.has(key))) return fail(data);
    if (!pending.delete(key)) return;
    if (op === 'error') return fail(data);
    if (mesh.rev !== revision || spans.revision !== revision) return;
    const upload = meshGPU(mesh, spans), total = size(mesh) + size(spans);
    if (!room(key, total, upload)) {
      return fail({ op: 'error', key, message: 'Tile exceeds remaining unpinned cache budget' });
    }
    cache.set(key, data); gpu += upload; js += total;
    for (const fn of tiles) fn(data);
  }
  function dispose() {
    if (worker) { worker.onmessage = worker.onerror = null; worker.terminate(); worker = null; }
    pending.clear(); pinned.clear(); baking.clear(); killed.clear();
    for (const key of cache.keys()) release(key);
  }
  function init(seed, rev = 0, options = {}) {
    dispose();
    revision = rev;
    budget = { js: Math.min(options.js ?? limits.js, limits.js), gpu: Math.min(options.gpu ?? limits.gpu, limits.gpu) };
    worker = new Worker(options.url ?? new URL('60-worker.js', script));
    worker.onmessage = receive;
    worker.onerror = event => fail({ op: 'error', message: event.message });
    worker.postMessage({ op: 'init', seed, revision });
    return api;
  }
  function get(key) {
    const value = cache.get(key);
    if (value) { cache.delete(key); cache.set(key, value); }
    return value;
  }
  function warm(rx, rz) {
    if (!worker) throw Error('WorldTiles.init must precede warm');
    worker.postMessage({ op: 'warm', rx, rz });
  }
  function request(tx, tz, band = 0, lod = 0) {
    if (!worker) throw Error('WorldTiles.init must precede request');
    const key = `${tx},${tz},${band},${revision},${lod}`;
    if (!get(key) && !pending.has(key)) {
      pending.add(key);
      worker.postMessage({ op: 'tile', key, tx, tz, band, rev: revision, lod });
    }
    return key;
  }
  function requestLight(key) {
    if (!worker) throw Error('WorldTiles.init must precede requestLight');
    const value = cache.get(key);
    if (!value && !pending.has(key)) return;
    if (!value?.light && !baking.has(key)) {
      baking.add(key);
      worker.postMessage({ op: 'light', key });
    }
    return key;
  }
  function killLamp(id) {
    if (!worker) throw Error('WorldTiles.init must precede killLamp');
    if (killed.has(id)) return false;
    const coords = id.split(',').map(Number);
    if (coords.length !== 3 || !coords.every(Number.isSafeInteger) || coords.join(',') !== id) throw Error('Invalid lamp id');
    killed.add(id);
    worker.postMessage({ op: 'kill', id });
    const [x, y, z] = coords.map(v => v / 1000);
    // Direct reach 8 m + 10 half-metre diffusion links + wall extension.
    // Include both copies of a border texel. Pending first bakes have no
    // previous map into which we could merge a subrectangle.
    for (const key of pending) {
      if (baking.has(key)) worker.postMessage({ op: 'light', key });
    }
    for (const [key, value] of cache) {
      if (!value.light && !baking.has(key)) continue;
      const [ox, oy, oz] = value.mesh.origin;
      if (y < oy - 4 || y > oy + 48) continue;
      const u = (x - ox) * 2 + .5, v = (z - oz) * 2 + .5;
      const a = Math.max(0, Math.floor(u - 27)), b = Math.max(0, Math.floor(v - 27));
      const w = Math.min(66, Math.ceil(u + 28)) - a, h = Math.min(66, Math.ceil(v + 28)) - b;
      if (w <= 0 || h <= 0) continue;
      const dirty = value.light ? { x: a, z: b, w, h } : undefined;
      baking.add(key);
      worker.postMessage({ op: 'light', key, dirty });
    }
    return true;
  }
  function tile(tx, tz, band = 0) {
    const prefix = `${tx},${tz},${band},${revision},`;
    return (get(prefix + '0') || get(prefix + '1'))?.spans ?? empty;
  }
  const queries = { tile, ...World.queries(tile) };
  const api = { init, dispose, request, warm, get, release, limits, world: () => queries,
    requestLight, light: key => get(key)?.light, onLight: fn => listen(lights, fn), killLamp, lightBytes, meshGPU,
    spansFor: key => get(key)?.spans, has: key => pending.has(key) || cache.has(key),
    values: () => [...cache.values()].values(), bytes: () => js, gpuBytes: () => gpu,
    pin: (key, value = true) => value ? pinned.add(key) : pinned.delete(key),
    onTile: fn => listen(tiles, fn), onRelease: fn => listen(drops, fn), onError: fn => listen(errors, fn) };
  return api;
});
