'use strict';

// Solo file temporanei generati dal test: mai media reali.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

function tempDir(t, name = 'media') {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'shri-test-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const dir = path.join(base, name);
  fs.mkdirSync(dir);
  return dir;
}

function write(dir, files) {
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(dir, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
}

function tree(dir) {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .sort();
}

function hasTools(...names) {
  return names.every((name) => {
    try {
      execFileSync(name, [name === 'ffmpeg' ? '-version' : '--version'], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  });
}

module.exports = { tempDir, write, tree, hasTools };
