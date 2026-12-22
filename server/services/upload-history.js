'use strict';

// Storico degli upload in upload-history.json, dal più recente.
const crypto = require('crypto');
const path = require('path');
const { AppError } = require('../errors');
const { readJson, writeJson } = require('../json-file');

const MAX_ENTRIES = 1000;

function createUploadHistory({ dataDir }) {
  const filePath = path.join(dataDir, 'upload-history.json');
  const read = () => readJson(filePath) || [];

  return {
    list: () => ({ ok: true, entries: read() }),
    add(entry) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new AppError(400, 'Voce non valida.');
      }
      const item = { ...entry, id: crypto.randomUUID(), createdAt: Date.now() };
      writeJson(filePath, [item, ...read()].slice(0, MAX_ENTRIES));
      return { ok: true, entry: item };
    },
    remove({ id }) {
      writeJson(filePath, read().filter((entry) => entry.id !== id));
      return { ok: true };
    },
    clear() {
      writeJson(filePath, []);
      return { ok: true };
    }
  };
}

module.exports = { createUploadHistory };
