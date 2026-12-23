'use strict';

// File dell'interfaccia. L'indirizzo di JS e CSS contiene l'impronta del loro
// contenuto: dopo un aggiornamento né il browser né un proxy possono riusare i
// file vecchi insieme alla pagina nuova.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');

function hashFiles(dir) {
  const hash = crypto.createHash('sha256');
  const names = fs.readdirSync(dir, { recursive: true }).map(String).sort();
  for (const name of names) {
    const filePath = path.join(dir, name);
    if (fs.statSync(filePath).isFile()) {
      hash.update(name).update('\0').update(fs.readFileSync(filePath)).update('\0');
    }
  }
  return hash.digest('hex').slice(0, 16);
}

function createAssets(dir) {
  const prefix = `/static/${hashFiles(dir)}`;

  // Aggiunge l'impronta ai riferimenti locali a .js e .css; i moduli importati
  // da questi usano percorsi relativi e quindi la ereditano.
  const renderPage = (name) =>
    fs.readFileSync(path.join(dir, name), 'utf8').replace(/(href|src)="\/?([\w-]+\.(?:css|js))"/g, `$1="${prefix}/$2"`);

  const page = (name) => {
    const html = renderPage(name);
    return (_req, res) => res.set('Cache-Control', 'no-store').type('html').send(html);
  };

  const versioned = express.static(dir, {
    index: false,
    setHeaders: (res) => res.set('Cache-Control', 'private, max-age=31536000, immutable')
  });
  const plain = express.static(dir, { index: false, setHeaders: (res) => res.set('Cache-Control', 'no-cache') });

  return { prefix, page, versioned, plain };
}

module.exports = { createAssets };
