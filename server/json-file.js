'use strict';

const crypto = require('crypto');
const fs = require('fs');

// undefined se manca; un file corrotto è un errore, per non sovrascriverlo in silenzio.
function readJson(filePath) {
  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`File dati corrotto: ${filePath}`);
  }
}

// Scrittura atomica: un'interruzione lascia intatta la versione precedente.
function writeJson(filePath, data) {
  const tmp = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const handle = fs.openSync(tmp, 'wx', 0o600);
  try {
    fs.writeFileSync(handle, JSON.stringify(data, null, 2));
    fs.fsyncSync(handle);
  } finally {
    fs.closeSync(handle);
  }
  fs.renameSync(tmp, filePath);
}

module.exports = { readJson, writeJson };
