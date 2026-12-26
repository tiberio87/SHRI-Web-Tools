'use strict';

const fs = require('fs/promises');
const path = require('path');
const { AppError } = require('../errors');
const { VIDEO_EXTS } = require('./media');

const SEARCH_LIMIT = 100;
const SEARCH_MAX_DIRS = 20000;
const SEARCH_MAX_MS = 10000;
const SYSTEM_DIRS = new Set(['$RECYCLE.BIN', 'System Volume Information', '@eaDir', 'lost+found']);

const normalize = (text) => text.toLowerCase().replace(/[._\s]+/g, ' ');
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
      return { name: entry.name, path: real, kind: 'dir', link, mtime: stats.mtimeMs };
    }
    if (stats.isFile()) {
      const video = VIDEO_EXTS.has(path.extname(real).toLowerCase());
      return { name: entry.name, path: real, kind: 'file', link, size: stats.size, mtime: stats.mtimeMs, video };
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

  // Ricerca per nome nelle sottocartelle. Punti e spazi sono equivalenti. I collegamenti
  // si elencano ma non si percorrono; una ricerca nuova ferma quella precedente.
  let latestSearch = 0;
  async function search({ query, path: input }) {
    const terms = normalize(String(query ?? '')).split(' ').filter(Boolean);
    if (terms.join('').length < 2) {
      throw new AppError(400, 'Scrivi almeno due caratteri.');
    }
    const id = ++latestSearch;
    const deadline = Date.now() + SEARCH_MAX_MS;
    const queue = input ? [await guard.resolveExisting(input)] : [...guard.roots];
    const dirs = [];
    const others = [];
    let visited = 0;
    let truncated = false;
    while (queue.length) {
      if (id !== latestSearch || Date.now() > deadline || visited >= SEARCH_MAX_DIRS || dirs.length >= SEARCH_LIMIT) {
        truncated = true;
        break;
      }
      const dirPath = queue.shift();
      visited += 1;
      const dirents = await fs.readdir(dirPath, { withFileTypes: true }).catch(() => []);
      for (const entry of dirents) {
        if (entry.name.startsWith('.') || SYSTEM_DIRS.has(entry.name)) {
          continue;
        }
        const isDir = entry.isDirectory();
        if (isDir) {
          queue.push(path.join(dirPath, entry.name));
        }
        const name = normalize(entry.name);
        if (!terms.every((term) => name.includes(term))) {
          continue;
        }
        const found = isDir ? dirs : others;
        if (found.length >= SEARCH_LIMIT) {
          truncated = true;
          continue;
        }
        const item = await describe(dirPath, entry);
        if (item?.path) {
          found.push(item);
        }
      }
    }
    const entries = [...dirs, ...others];
    return { ok: true, entries: entries.slice(0, SEARCH_LIMIT), truncated: truncated || entries.length > SEARCH_LIMIT };
  }

  return { list, search };
}

module.exports = { createFiles };
