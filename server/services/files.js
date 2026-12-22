'use strict';

const fs = require('fs/promises');
const path = require('path');
const { AppError } = require('../errors');
const { VIDEO_EXTS } = require('./media');

const collator = new Intl.Collator('it', { numeric: true, sensitivity: 'base' });

function createFiles({ guard }) {
  async function describe(dirPath, entry) {
    const entryPath = path.join(dirPath, entry.name);
    const link = entry.isSymbolicLink();
    let real = entryPath;
    if (link) {
      try {
        real = await guard.resolveExisting(entryPath);
      } catch {
        // Symlink rotto o che esce dalle cartelle configurate.
        return { name: entry.name, kind: 'blocked' };
      }
    }
    let stats;
    try {
      stats = await fs.lstat(real);
    } catch {
      return { name: entry.name, kind: 'blocked' };
    }
    if (stats.isDirectory()) {
      return { name: entry.name, path: real, kind: 'dir', link };
    }
    if (stats.isFile()) {
      const video = VIDEO_EXTS.has(path.extname(real).toLowerCase());
      return { name: entry.name, path: real, kind: 'file', link, size: stats.size, video };
    }
    return null;
  }

  async function list(input) {
    if (!input) {
      const entries = guard.roots.map((root) => ({ name: root, path: root, kind: 'dir', root: true }));
      return { ok: true, path: '', parent: null, root: '', entries };
    }
    const dirPath = await guard.resolveExisting(input);
    let dirents;
    try {
      dirents = await fs.readdir(dirPath, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOTDIR') {
        throw new AppError(400, 'Il percorso non è una cartella.');
      }
      throw new AppError(403, 'Cartella non leggibile: controlla i permessi (PUID/PGID).');
    }
    const entries = [];
    for (const entry of dirents) {
      if (entry.name.startsWith('.')) {
        continue;
      }
      const item = await describe(dirPath, entry);
      if (item) {
        entries.push(item);
      }
    }
    entries.sort((a, b) => (a.kind === 'dir' ? 0 : 1) - (b.kind === 'dir' ? 0 : 1) || collator.compare(a.name, b.name));
    return {
      ok: true,
      path: dirPath,
      parent: guard.isRoot(dirPath) ? '' : path.dirname(dirPath),
      root: guard.roots.find((root) => dirPath === root || dirPath.startsWith(`${root}${path.sep}`)),
      entries
    };
  }

  return { list };
}

module.exports = { createFiles };
