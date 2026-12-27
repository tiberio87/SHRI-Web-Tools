'use strict';

// Cartelle di lavoro: <uscita>/<titolo>/ con screenshot, MediaInfo, descrizione.
// Il browser può scrivere e leggere solo lì, un livello sotto e con nomi previsti.
const fs = require('fs/promises');
const path = require('path');
const { AppError } = require('../errors');
const { assertValidName } = require('../paths');

const TEXT_FILES = new Set(['MEDIAINFO.txt', 'DEBUG.txt', '[SHRI]DESCRIPTION.txt', 'image_data.json', 'image_urls.txt']);

function createJobs({ outputDir }) {
  async function resolveDir(input, { create = false } = {}) {
    if (typeof input !== 'string' || !path.isAbsolute(input) || path.dirname(input) !== outputDir) {
      throw new AppError(403, 'Cartella di lavoro non valida.');
    }
    const dir = path.join(outputDir, assertValidName(path.basename(input)));
    if (create) {
      await fs.mkdir(dir, { recursive: true });
    }
    const stat = await fs.lstat(dir).catch(() => null);
    if (stat && !stat.isDirectory()) {
      throw new AppError(403, 'Cartella di lavoro non valida.');
    }
    return dir;
  }

  async function resolveFile(input, isAllowed, options) {
    if (typeof input !== 'string') {
      throw new AppError(400, 'Percorso non valido.');
    }
    const name = assertValidName(path.basename(input));
    if (!isAllowed(name)) {
      throw new AppError(403, 'Tipo di file non consentito.');
    }
    const file = path.join(await resolveDir(path.dirname(input), options), name);
    const stat = await fs.lstat(file).catch(() => null);
    if (stat && !stat.isFile()) {
      throw new AppError(403, 'File non valido.');
    }
    return file;
  }

  const isText = (name) => TEXT_FILES.has(name);
  const isTorrent = (name) => /\.torrent$/i.test(name);
  const isNfo = (name) => /\.nfo$/i.test(name);
  const isScreenshot = (name) => /\.(png|jpe?g)$/i.test(name);

  return {
    resolveDir,
    resolveScreenshot: (input) => resolveFile(input, isScreenshot),
    resolveTorrent: (input, options) => resolveFile(input, isTorrent, options),
    resolveNfo: (input) => resolveFile(input, isNfo),

    async write({ filePath, content }) {
      if (typeof content !== 'string') {
        throw new AppError(400, 'Contenuto non valido.');
      }
      await fs.writeFile(await resolveFile(filePath, isText, { create: true }), content);
      return { ok: true, saved: true };
    },

    async read({ filePath }) {
      try {
        return { ok: true, content: await fs.readFile(await resolveFile(filePath, isText), 'utf8') };
      } catch (error) {
        if (error.code === 'ENOENT') {
          return { ok: false, content: '', error: 'File non presente.' };
        }
        throw error;
      }
    },

    async removeScreenshot({ filePath }) {
      await fs.rm(await resolveFile(filePath, isScreenshot), { force: true });
      return { ok: true };
    }
  };
}

module.exports = { createJobs };
