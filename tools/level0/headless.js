#!/usr/bin/env node
/* Node 26, system Chromium (override its executable with CHROMIUM_BIN).
 *   node tools/level0/headless.js --url / [--canvas '#view'] [--out DIR]
 *   node tools/level0/headless.js --html '<h1>Test</h1>'
 *
 * const page = await launch({ timeout: 15000 });  // ms per operation
 * try {
 *   await page.open('/');  // repo path, http(s) URL, or { html: '...' } at page.origin
 *   const value = await page.evaluate('Promise.resolve(42)');
 *   await page.screenshot(file, '#view');  // omit selector for the full page
 *   if (page.errors.length) throw Error(page.errors.join('\n'));
 * } finally { await page.close(); }
 */
'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { parseArgs } = require('node:util');
const { ROOT } = require('../lib/engine.js');

const OUT = path.join(os.homedir(), '.cache', 'level0');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.mjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
};

function chromium() {
  if (process.env.CHROMIUM_BIN) return process.env.CHROMIUM_BIN;
  for (const name of ['chromium', 'chromium-browser', 'google-chrome']) {
    for (const dir of process.env.PATH.split(path.delimiter)) {
      const file = path.join(dir, name);
      try { fs.accessSync(file, fs.constants.X_OK); return file; } catch { /* next */ }
    }
  }
  throw Error('Chromium not found; set CHROMIUM_BIN to the browser executable');
}

function serve(req, res, html) {
  const fail = code => res.writeHead(code).end();
  if (req.headers.host !== `127.0.0.1:${req.socket.localPort}`) return fail(403);
  if (!['HEAD', 'GET'].includes(req.method)) return fail(405);
  let url;
  try { url = decodeURIComponent(req.url.split('?')[0]); } catch { return fail(400); }
  if (url.split('/').some(part => part.startsWith('.')) || url.includes('\0')) return fail(403);
  if (url === '/favicon.ico') return fail(204);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (url === '/__headless.html' && html != null) {
    return res.writeHead(200, { 'Content-Type': MIME['.html'] }).end(html);
  }
  if (url.endsWith('/')) url += 'index.html';
  try {
    const file = fs.realpathSync(path.join(ROOT, url));
    if (!file.startsWith(ROOT + path.sep)) return fail(403); // includes symlink escapes
    if (!fs.statSync(file).isFile()) return fail(404);
    res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).on('error', err => res.destroy(err)).pipe(res);
  } catch { fail(404); }
}

function endpoint(child) {
  return new Promise((resolve, reject) => {
    let log = '';
    child.stderr.setEncoding('utf8').on('data', text => {
      log = (log + text).slice(-4096);
      const match = /DevTools listening on (ws:\/\/[^\s]+)\s/.exec(log);
      if (match) resolve(match[1]);
    });
    child.once('error', reject);
    child.once('exit', code => reject(Error(`Chromium exited (${code}): ${log.trim()}`)));
  });
}

async function launch({ timeout = 15000 } = {}) {
  const bin = chromium();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'l0-headless-'));
  let child, exited, socket, sessionId, closing, html, loaded;
  let id = 0;
  const server = http.createServer((req, res) => serve(req, res, html));
  const pending = new Map(), errors = [];

  // Detached gives this run its own process group, including GPU and renderer children.
  function killGroup() {
    if (!child?.pid) return;
    try { process.kill(-child.pid, 'SIGKILL'); } catch (e) { if (e.code !== 'ESRCH') throw e; }
  }
  function cleanup() {
    killGroup();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  }
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  function stop(signal) { close().finally(() => process.exit(128 + os.constants.signals[signal])); }
  for (const signal of signals) process.once(signal, stop);
  process.once('exit', cleanup);

  function close() {
    return closing ??= (async () => {
      server.close();
      server.closeAllConnections();
      try {
        if (socket?.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ id: ++id, method: 'Browser.close' }));
        } else if (child?.pid) child.kill('SIGTERM');
        if (exited) {
          const kill = setTimeout(killGroup, 2000);
          try { await exited; } finally { clearTimeout(kill); }
        }
      } finally {
        socket?.close();
        cleanup();
        for (const signal of signals) process.off(signal, stop);
        process.off('exit', cleanup);
      }
    })();
  }

  async function bounded(label, promise) {
    let timer, timedOut = false;
    try {
      return await Promise.race([promise, new Promise((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(Error(`${label} timed out after ${timeout} ms`));
        }, timeout);
      })]);
    } finally {
      clearTimeout(timer);
      if (timedOut) await close();
    }
  }

  function send(method, params = {}) {
    if (socket.readyState !== WebSocket.OPEN) throw Error('Chromium disconnected');
    const message = { id: ++id, method, params, sessionId };
    return bounded(method, new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify(message));
    }));
  }

  function receive({ data }) {
    const { id, method, params, result, error } = JSON.parse(data);
    const call = pending.get(id);
    if (call) {
      pending.delete(id);
      if (error) call.reject(Error(error.message)); else call.resolve(result);
    } else if (method === 'Page.loadEventFired') {
      loaded?.();
    } else if (method === 'Runtime.exceptionThrown') {
      const d = params.exceptionDetails;
      errors.push(d.exception?.description || `${d.text} at ${d.url}:${d.lineNumber + 1}`);
    } else if (method === 'Runtime.consoleAPICalled' && ['error', 'assert'].includes(params.type)) {
      errors.push(params.args.map(a => a.description ?? a.value ?? a.type).join(' ') || params.type);
    } else if (method === 'Log.entryAdded' && params.entry.level === 'error') {
      errors.push(`${params.entry.text} ${params.entry.url || ''}`.trim());
    }
  }

  try {
    server.listen(0, '127.0.0.1');
    await bounded('HTTP listen', once(server, 'listening'));
    const origin = `http://127.0.0.1:${server.address().port}`;
    child = spawn(bin, [
      '--headless', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
      // Force ANGLE's software GPU even on machines with a hardware display.
      '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
      `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank',
    ], { detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
    exited = new Promise(resolve => child.once('close', resolve));
    socket = new WebSocket(await bounded('Chromium launch', endpoint(child)));
    socket.addEventListener('message', receive);
    socket.addEventListener('close', () => {
      for (const call of pending.values()) call.reject(Error('Chromium disconnected'));
      pending.clear();
    });
    await bounded('DevTools connect', new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', e => reject(Error(e.message)), { once: true });
    }));
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    ({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }));
    await Promise.all(['Page', 'Runtime', 'Log'].map(domain => send(`${domain}.enable`)));

    async function open(input) {
      if (typeof input?.html === 'string') {
        html = input.html;
        input = '/__headless.html';
      }
      const url = new URL(input, origin);
      if (!['http:', 'https:'].includes(url.protocol)) throw Error('Expected HTTP(S) URL or repo path');
      const ready = new Promise(resolve => { loaded = resolve; });
      try {
        const nav = await send('Page.navigate', { url: url.href });
        if (nav.errorText) throw Error(`${url}: ${nav.errorText}`);
        if (nav.loaderId) await bounded(`Load ${url}`, ready);
      } finally { loaded = null; }
    }

    async function evaluate(expression) {
      const { result, exceptionDetails } = await send('Runtime.evaluate', {
        expression, awaitPromise: true, returnByValue: true,
      });
      if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
      return result.value;
    }

    async function screenshot(file, canvas) {
      const rect = canvas ? await evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(canvas)});
        if (!(el instanceof HTMLCanvasElement)) throw Error('Canvas not found');
        const { x, y, width, height } = el.getBoundingClientRect();
        return { x: x + scrollX, y: y + scrollY, width, height };
      })()`) : (await send('Page.getLayoutMetrics')).cssContentSize;
      const { data } = await send('Page.captureScreenshot', {
        format: 'png', captureBeyondViewport: true, clip: { ...rect, scale: 1 },
      });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
    }
    return { origin, open, evaluate, screenshot, errors, close };
  } catch (e) {
    await close();
    throw e;
  }
}

module.exports = { launch, OUT };

async function main() {
  const usage = 'Usage: headless.js (--url URL | --html HTML) [--canvas SELECTOR] [--out DIR]';
  const string = { type: 'string' };
  const { values: args } = parseArgs({ options: {
    url: string, html: string, canvas: string, out: string, help: { type: 'boolean', short: 'h' },
  } });
  if (args.help) return console.log(usage);
  if ((args.url == null) === (args.html == null)) throw Error(usage);
  const file = path.resolve(args.out || OUT, 'headless.png');
  const page = await launch();
  try {
    await page.open(args.url ?? { html: args.html });
    await page.screenshot(file, args.canvas);
    if (page.errors.length) throw Error(page.errors.join('\n'));
    console.log(file);
  } finally { await page.close(); }
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exitCode = 1; });
