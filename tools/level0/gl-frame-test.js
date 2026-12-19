#!/usr/bin/env node
/* node tools/level0/gl-frame-test.js [--out DIR]
 * Exercise software WebGL2, Worker script loading and the actual composited canvas.
 */
'use strict';

const path = require('node:path');
const { parseArgs } = require('node:util');
const { launch, OUT } = require('./headless.js');

// Runs in Chromium. Keep the buffer for inspection after the Worker round trip.
async function draw() {
  const canvas = document.querySelector('canvas');
  const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
  if (!gl) throw Error('WebGL2 context unavailable');
  const program = gl.createProgram();
  function shader(type, source) {
    const s = gl.createShader(type);
    gl.shaderSource(s, '#version 300 es\n' + source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
    gl.attachShader(program, s);
  }
  // Full-screen triangle, then a smaller one. Values in the corners and at
  // the centre distinguish a flipped frame, a missing pass and a clear buffer.
  shader(gl.VERTEX_SHADER, `
    const vec2 p[6] = vec2[6](
      vec2(-1,-1), vec2(3,-1), vec2(-1,3),
      vec2(-0.48,-0.60), vec2(0.48,-0.60), vec2(0,0.86));
    out vec3 colour;
    void main() {
      vec2 pos = p[gl_VertexID];
      gl_Position = vec4(pos, 0, 1);
      vec2 uv = 0.5 + 0.5 * pos;
      colour = gl_VertexID < 3
        ? vec3(12,22,50) + uv.x * vec3(8,65,70) + uv.y * vec3(3,42,30)
        : vec3(250,50,86) + uv.x * vec3(-12,50,-50) + uv.y * vec3(10,170,10);
    }`);
  shader(gl.FRAGMENT_SHADER, `
    precision highp float;
    in vec3 colour;
    out vec4 pixel;
    void main() { pixel = vec4(colour / 255.0, 1.0); }`);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.drawArrays(gl.TRIANGLES, 0, 6);

  function check(x, y, expected) {
    const rgba = new Uint8Array(4);
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    if (rgba.some((c, i) => Math.abs(c - expected[i]) > 1)) {
      throw Error(`pixel (${x},${y}) = ${rgba}, expected ${expected}`);
    }
  }
  check(0, 0, [12, 22, 50, 255]);
  check(799, 449, [23, 129, 150, 255]);
  check(400, 225, [249, 160, 66, 255]);

  const caps = {
    MAX_TEXTURE_SIZE: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    MAX_ARRAY_TEXTURE_LAYERS: gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS),
    EXT_color_buffer_float: !!gl.getExtension('EXT_color_buffer_float'),
  };
  const error = gl.getError();
  if (error !== gl.NO_ERROR) throw Error(`WebGL error 0x${error.toString(16)}`);

  // Use the server, not just a blob echo: the Worker must load a real repo script.
  const source = `importScripts('${location.origin}/shared/arch.js'); postMessage(typeof Arch.hash);`;
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  const worker = new Worker(url);
  try {
    const reply = await new Promise((resolve, reject) => {
      worker.onmessage = e => resolve(e.data);
      worker.onerror = e => reject(Error(e.message || 'Worker failed'));
    });
    if (reply !== 'function') throw Error('Worker did not load shared/arch.js');
    return { ...caps, Worker: true };
  } finally {
    worker.terminate();
    URL.revokeObjectURL(url);
  }
}

async function main() {
  const { values } = parseArgs({ options: { out: { type: 'string' }, help: { type: 'boolean', short: 'h' } } });
  if (values.help) return console.log('Usage: gl-frame-test.js [--out DIR]');
  const file = path.resolve(values.out || OUT, 'gl-frame-test.png');
  const page = await launch();
  try {
    await page.open({ html: '<!doctype html><canvas width="800" height="450"></canvas>' });
    const caps = await page.evaluate(`(${draw})()`);
    await page.screenshot(file, 'canvas');
    if (page.errors.length) throw Error(page.errors.join('\n'));
    console.log('WebGL2 ok:', caps);
    console.log(file);
  } finally { await page.close(); }
}

main().catch(e => { console.error(e.message); process.exitCode = 1; });
