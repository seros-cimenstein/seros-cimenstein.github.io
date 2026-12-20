/* WorldTiles.init(seed, revision, options) starts one worker. request returns
   the key synchronously. get / onTile expose its {key,ms,mesh,spans} result.
   spansFor(key) is the original packed World.tile object. world() exposes
   World.queries over those same tables to BodyWorld.spans: missing tiles are
   solid until loaded. No plan generation or synchronous fetch on the page.
   Pin the walker's tiles with pin(key); unpin with pin(key, false). */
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
  let worker, revision = 0, js = 0, gpu = 0, budget = limits;
  const size = object => Object.values(object).reduce((n, a) => n + (ArrayBuffer.isView(a) ? a.byteLength : 0), 0);
  function listen(set, fn) { set.add(fn); return () => set.delete(fn); }
  function fail(error) {
    if (error.key === undefined) { pending.clear(); pinned.clear(); }
    else { pending.delete(error.key); pinned.delete(error.key); }
    if (!errors.size) console.error('WorldTiles:', error.message);
    for (const fn of errors) fn(error);
  }
  function release(key) {
    pinned.delete(key);
    if (pending.delete(key)) worker.postMessage({ op: 'cancel', key });
    const value = cache.get(key);
    if (!value) return;
    cache.delete(key);
    gpu -= size(value.mesh); js -= size(value.mesh) + size(value.spans);
    for (const fn of drops) fn(key);
  }
  function receive({ data }) {
    const { op, key, mesh, spans } = data;
    if (op === 'ready') return;
    if (op === 'error' && (key === undefined || key.split(',').length === 2)) return fail(data);
    if (!pending.delete(key)) return;
    if (op === 'error') return fail(data);
    if (mesh.rev !== revision || spans.revision !== revision) return;
    const upload = size(mesh), total = upload + size(spans);
    for (const oldest of cache.keys()) {
      if (js + total <= budget.js && gpu + upload <= budget.gpu) break;
      if (!pinned.has(oldest)) release(oldest);
    }
    if (js + total > budget.js || gpu + upload > budget.gpu) {
      return fail({ op: 'error', key, message: 'Tile exceeds remaining unpinned cache budget' });
    }
    cache.set(key, data); gpu += upload; js += total;
    for (const fn of tiles) fn(data);
  }
  function dispose() {
    if (worker) { worker.onmessage = worker.onerror = null; worker.terminate(); worker = null; }
    pending.clear(); pinned.clear();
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
  function tile(tx, tz, band = 0) {
    const prefix = `${tx},${tz},${band},${revision},`;
    return (get(prefix + '0') || get(prefix + '1'))?.spans ?? empty;
  }
  const queries = { tile, ...World.queries(tile) };
  const api = { init, dispose, request, warm, get, release, limits, world: () => queries,
    spansFor: key => get(key)?.spans, has: key => pending.has(key) || cache.has(key),
    values: () => [...cache.values()].values(), bytes: () => js, gpuBytes: () => gpu,
    pin: (key, value = true) => value ? pinned.add(key) : pinned.delete(key),
    onTile: fn => listen(tiles, fn), onRelease: fn => listen(drops, fn), onError: fn => listen(errors, fn) };
  return api;
});
