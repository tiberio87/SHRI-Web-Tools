'use strict';

// Unico punto in cui un percorso ricevuto dal client diventa un percorso reale.
const fs = require('fs/promises');
const path = require('path');
const { AppError } = require('./errors');

const MAX_NAME_BYTES = 255;

function isInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

// Un nuovo nome deve essere un singolo componente, mai un percorso.
function assertValidName(name) {
  const value = String(name ?? '');
  if (!value.trim() || value === '.' || value === '..' || /[/\\\u0000-\u001f]/.test(value)) {
    throw new AppError(400, `Nome non valido: "${value}".`);
  }
  if (Buffer.byteLength(value) > MAX_NAME_BYTES) {
    throw new AppError(400, `Nome troppo lungo (massimo ${MAX_NAME_BYTES} byte): "${value.slice(0, 60)}…".`);
  }
  return value;
}

function createPathGuard(roots) {
  const outside = () => new AppError(403, 'Percorso fuori dalle cartelle configurate.');

  // Restituisce il percorso reale (symlink risolti) se sta in una radice.
  async function resolveExisting(input) {
    if (typeof input !== 'string' || !path.isAbsolute(input) || input.includes('\0')) {
      throw new AppError(400, 'Percorso non valido.');
    }
    // Controllo preliminare: non rivelare se esiste qualcosa fuori dalle radici.
    if (!roots.some((root) => isInside(root, path.resolve(input)))) {
      throw outside();
    }
    let real;
    try {
      real = await fs.realpath(input);
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
        throw new AppError(404, 'Percorso non trovato.');
      }
      throw new AppError(403, 'Percorso non accessibile.');
    }
    if (!roots.some((root) => isInside(root, real))) {
      throw outside();
    }
    return real;
  }

  function isRoot(realPath) {
    return roots.includes(realPath);
  }

  // Da chiamare subito prima di spostare: né l'origine né la cartella che la
  // contiene possono essere passate per un symlink nel frattempo.
  async function assertSafeMove(from, to) {
    const parent = path.dirname(from);
    if (path.dirname(to) !== parent || isRoot(from)) {
      throw outside();
    }
    assertValidName(path.basename(to));
    if ((await resolveExisting(parent)) !== parent) {
      throw outside();
    }
  }

  return { roots, resolveExisting, isRoot, assertSafeMove };
}

module.exports = { createPathGuard, assertValidName, isInside };
