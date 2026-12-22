'use strict';

// Rilevamento delle release Scene, con cache e NFO nella cartella dati.
const fs = require('fs/promises');
const path = require('path');
const { AppError } = require('../errors');
const { detectScene } = require('./scene-detect');

function createScene({ cacheDir, jobs, detect = detectScene }) {
  const nfoDir = path.join(cacheDir, 'nfo');

  function resolveNfo(input) {
    if (typeof input !== 'string' || path.dirname(path.resolve(input)) !== nfoDir || !/\.nfo$/i.test(input)) {
      throw new AppError(403, 'File NFO non valido.');
    }
    return path.resolve(input);
  }

  return {
    // NFO da allegare all'upload: dalla cache o dalla cartella di lavoro.
    resolveNfo: async (input) => (path.dirname(String(input)) === nfoDir ? resolveNfo(input) : jobs.resolveNfo(input)),

    async detect(payload) {
      const text = (value) => (typeof value === 'string' ? value.slice(0, 255) : '');
      const base = text(payload.base);
      if (!base || /[/\\\0]/.test(base)) {
        throw new AppError(400, 'Nome della release non valido.');
      }
      return detect({
        base,
        isDisc: payload.isDisc === true,
        filename: text(payload.filename),
        tag: text(payload.tag),
        imdbId: Number.isInteger(payload.imdbId) ? payload.imdbId : null,
        cacheDir
      });
    },

    async readNfo({ nfoPath }) {
      const file = resolveNfo(nfoPath);
      // In base64: gli NFO non sono in UTF-8.
      return { ok: true, name: path.basename(file), content: (await fs.readFile(file)).toString('base64') };
    },

    async saveNfo({ nfoPath, jobDir, fileName }) {
      const source = resolveNfo(nfoPath);
      const name = String(fileName || '').replace(/[\\/:*?"<>|\0]+/g, '').replace(/\.nfo$/i, '').trim().slice(0, 200);
      const target = path.join(await jobs.resolveDir(jobDir, { create: true }), `${name || 'release'}.nfo`);
      await fs.copyFile(source, target);
      return { ok: true, path: target };
    }
  };
}

module.exports = { createScene };
