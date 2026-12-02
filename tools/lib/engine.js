'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '../..');

function parts(root, dir) {
  const list = JSON.parse(fs.readFileSync(path.join(root, dir, 'parts.json'), 'utf8'));
  return list.map((file) => `${dir}/${file}`);
}

function engineList(root = ROOT) {
  return [
    'shared/arch.js',
    ...parts(root, 'level0/deep'),
    ...parts(root, 'level0/render'),
    'level0/feel/vhs.js',
    'level0/feel/audio.js',
    'shared/gait.js',
    'shared/figure.js',
    'shared/stride.js',
    'shared/ragdoll.js',
    'level0/feel/body.js',
    ...parts(root, 'level0/app'),
    'page/app.js',
  ];
}

function rendererFiles(root = ROOT) {
  return fs.existsSync(path.join(root, 'level0/render/parts.json'))
    ? parts(root, 'level0/render').map((file) => path.resolve(root, file))
    : [path.resolve(root, 'render.js')];
}

// The ceiling fixture instruments source in memory; goldens hash it as it is loaded.
function loadRenderer(root, params, args, filenameHint, sourceOf = (src) => src) {
  const files = rendererFiles(root);
  for (const file of files) {
    const filename = files.length === 1 && filenameHint ? filenameHint : file;
    const src = sourceOf(fs.readFileSync(file, 'utf8'), file);
    vm.compileFunction(src, params, { filename })(...args);
  }
}

function requireQuantum(root = ROOT) {
  const file = path.resolve(root, 'level0/deep/quantum.js');
  return require(fs.existsSync(file) ? file : path.resolve(root, 'quantum.js'));
}

function requireArch(root = ROOT) {
  const file = path.resolve(root, 'shared/arch.js');
  if (fs.existsSync(file)) return require(file);
  const legacy = path.resolve(root, 'arch.js');
  if (fs.existsSync(legacy)) return require(legacy);
  // Historical renderers from before Arch do not need it.
}

module.exports = { ROOT, engineList, rendererFiles, loadRenderer, requireQuantum, requireArch };

if (require.main === module) {
  try {
    const expected = engineList();
    if (process.argv[2] === '--print') {
      console.log(JSON.stringify(expected, null, 2));
    } else if (process.argv[2] === '--check') {
      const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
      const match = html.match(/(\[[^\[\]]*\])\s*\.forEach\(function\s*\(f\)/);
      if (!match) throw new Error('index.html has no inline engine array');
      const actual = JSON.parse(match[1].replaceAll("'", '"').replace(/,\s*\]$/, ']'));
      if (actual.length === expected.length && expected.every((file, i) => file === actual[i])) {
        console.log(`ENGINE ok: ${expected.length} files`);
      } else {
        console.error('ENGINE mismatch: - index.html, + engineList()');
        for (let i = 0; i < Math.max(actual.length, expected.length); i++) {
          if (actual[i] === expected[i]) continue;
          if (i < actual.length) console.error(`- ${i + 1}: ${actual[i]}`);
          if (i < expected.length) console.error(`+ ${i + 1}: ${expected[i]}`);
        }
        process.exitCode = 1;
      }
    } else {
      throw new Error('Usage: node tools/lib/engine.js --check | --print');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
