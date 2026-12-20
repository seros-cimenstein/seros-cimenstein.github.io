#!/usr/bin/env node
/* node tools/level0/world-determinism.js [--seed 42 --seeds 10 --size 96] [--fixture]
 * Chromium runs the Worker via headless.js. Firefox opens the same localhost
 * page, in a disposable headless profile, with a one-use fragment telling it
 * where to POST the Worker results. No driver, extensions or user profiles.
 */
'use strict';

const { spawn, spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { launch } = require('./headless.js');
const { bands, options, fail, summary } = require('./world-solid.js');
const { TILE, rng } = require('../../level0/world/01-base.js');

// Serialized verbatim into the Worker. Include ALL fields, and hash the raw
// array bytes (not JSON representations of rounded or non-finite numbers).
async function digest(tile) {
  const arrays = [], header = [];
  for (const name of Object.keys(tile).sort()) {
    const field = tile[name];
    if (ArrayBuffer.isView(field)) {
      arrays.push(new Uint8Array(field.buffer, field.byteOffset, field.byteLength));
      header.push([name, field.constructor.name, field.byteLength]);
    } else header.push([name, field]);
  }
  const meta = new TextEncoder().encode(JSON.stringify(header));
  const bytes = new Uint8Array(arrays.reduce((n, a) => n + a.length, meta.length));
  bytes.set(meta);
  let p = meta.length;
  for (const a of arrays) { bytes.set(a, p); p += a.length; }
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}

async function sample(world, keys, order) {
  const result = [];
  for (const i of order) result[i] = await digest(world.tile(...keys[i]));
  return result;
}

function jobs({ area, source, seeds, fixture }) {
  return seeds.map(seed => {
    const keys = [];
    for (let z = Math.floor(area.z0 / TILE); z * TILE < area.z1; z++) {
      for (let x = Math.floor(area.x0 / TILE); x * TILE < area.x1; x++) {
        for (const b of bands) keys.push([x, z, b]);
      }
    }
    // Also hit a real shaft when available: requests in adjacent bands
    // should exercise on-demand planning, not just hash empty upper tiles.
    if (!fixture) {
      const shaft = source.describe(source.create(seed), 0, 0).districts
        .flatMap(d => d.structures).find(s => s.kind === 'shaft');
      if (shaft) {
        const x = Math.floor(shaft.rect.x0 / TILE), z = Math.floor(shaft.rect.z0 / TILE);
        if (!keys.some(([a, b]) => a === x && b === z)) for (const b of bands) keys.push([x, z, b]);
      }
    }
    const forward = keys.map((_, i) => i), reverse = forward.slice().reverse(), shuffled = forward.slice();
    const draw = rng(seed, 'checks.tileOrder', area.x0, area.z0);
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = draw(0, i);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return { seed, keys, forward, reverse, shuffled };
  });
}

function workerSource(fixture) {
  return `
    'use strict';
    ${digest}
    ${sample}
    onmessage = async ({data: {origin, scripts, jobs}}) => {
      try {
        importScripts(...scripts.map(path => origin + path));
        const S = WorldSpans, { snap } = WorldBase;
        const create = ${fixture ? require('./world-sheet.js').fixture.toString() : 'WorldGen.create'};
        const rows = [];
        for (const {seed, keys, shuffled} of jobs) rows.push(await sample(create(seed), keys, shuffled));
        postMessage({rows});
      } catch (e) { postMessage({error: String(e) + '\\n' + e.stack}); }
    };`;
}

// Runs in each browser. Load the script list at the same origin as the page.
async function inPage(source, jobs) {
  const response = await fetch('/level0/world/parts.json');
  if (!response.ok) throw Error(`parts.json: ${response.status}`);
  const scripts = ['/shared/arch.js', ...(await response.json()).map(name => '/level0/world/' + name)];
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  const worker = new Worker(url);
  try {
    return await new Promise((resolve, reject) => {
      worker.onmessage = e => resolve(e.data);
      worker.onerror = e => reject(Error(`${e.message} ${e.filename}:${e.lineno}`));
      worker.postMessage({ origin: location.origin, scripts, jobs });
    });
  } finally { worker.terminate(); URL.revokeObjectURL(url); }
}

async function firefox(bin, origin, timeout) {
  const token = '/' + randomUUID();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'level0-firefox-'));
  let child, timer, exited;
  const server = http.createServer();
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = `${origin}/__headless.html#http://127.0.0.1:${server.address().port}${token}`;
    return await new Promise((resolve, reject) => {
      server.on('request', (req, res) => {
        if (req.method !== 'POST' || req.url !== token || req.headers.origin !== origin) return res.writeHead(403).end();
        let body = '';
        req.setEncoding('utf8').on('data', text => { body += text; });
        req.on('end', () => {
          res.writeHead(204).end();
          try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
        });
      });
      child = spawn(bin, ['--headless', '--no-remote', '--profile', profile, url], { stdio: 'ignore' });
      child.once('error', reject);
      exited = new Promise(done => child.once('close', code => { done(); reject(Error(`Firefox exited (${code}) before POST`)); }));
      timer = setTimeout(() => reject(Error('Firefox Worker timed out')), timeout);
    });
  } finally {
    clearTimeout(timer);
    server.close(); server.closeAllConnections();
    if (child?.pid) {
      child.kill();
      const kill = setTimeout(() => child.kill('SIGKILL'), 3000);
      await exited;
      clearTimeout(kill);
    }
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function main() {
  const start = performance.now(), opts = options(96), cases = jobs(opts), results = [];
  for (const { seed, keys, forward, reverse, shuffled } of cases) {
    const create = opts.source.create;
    const baseline = await sample(create(seed), keys, forward);
    const tiny = create(seed, { maxRegions: 1, maxTiles: 1, maxDistricts: 1 });
    await sample(tiny, keys, forward);
    // The frozen synthetic fixture has no cache-size options. Clearing is
    // stronger than eviction and forces the same rebuild in that case.
    if (opts.fixture) tiny.clear();
    results.push({ baseline, reverse: await sample(create(seed), keys, reverse),
      shuffled: await sample(create(seed), keys, shuffled), eviction: await sample(tiny, keys, forward) });
  }
  const timeout = 120000, page = await launch({ timeout });
  try {
    const workerJobs = cases.map(({ seed, keys, shuffled }) => ({ seed, keys, shuffled }));
    const expr = `(${inPage})(${JSON.stringify(workerSource(opts.fixture))},${JSON.stringify(workerJobs)})`;
    await page.open({ html: `<script>if (location.hash) ${expr}.catch(e => ({error:String(e)})).then(result =>
      fetch(location.hash.slice(1), {method:'POST', mode:'no-cors', body:JSON.stringify(result)}));</script>` });
    const browsers = { Chromium: await page.evaluate(expr) };
    if (page.errors.length) throw Error(page.errors.join('\n'));
    const bin = process.env.FIREFOX_BIN || 'firefox';
    const probe = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 5000 });
    if (probe.error?.code === 'ENOENT') console.log(`skip Firefox Worker: ${bin} not found`);
    else {
      if (probe.status !== 0) throw probe.error || Error(`Firefox probe failed: ${probe.stderr}`);
      console.log(probe.stdout.trim());
      browsers.Firefox = await firefox(bin, page.origin, timeout);
    }
    for (const [browser, { rows, error }] of Object.entries(browsers)) {
      if (error || rows?.length !== cases.length) throw Error(`${browser} Worker: ${error || 'incomplete result'}`);
      rows.forEach((row, i) => { results[i][browser] = row; });
    }
  } finally { await page.close(); }
  let passed = 0;
  results.forEach(({ baseline, ...orders }, i) => {
    const { seed, keys } = cases[i], failures = [];
    for (const [order, hashes] of Object.entries(orders)) {
      const mismatch = baseline.findIndex((h, j) => h !== hashes[j]);
      if (mismatch >= 0) failures.push(`${order} tile ${keys[mismatch]}: ${hashes[mismatch]} != ${baseline[mismatch]}`);
    }
    if (!failures.length) passed++;
    console.log(`${failures.length ? 'FAIL' : 'ok'} seed ${seed}: ${keys.length} tiles; forward vs ${Object.keys(orders).join(', ')}${failures.length ? '; ' + failures.join('; ') : ''}`);
  });
  summary('world-determinism', passed, cases.length, start);
}

if (require.main === module) main().catch(fail);
