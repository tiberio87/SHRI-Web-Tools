'use strict';

// ID scelti o confermati per un file, in remembered-ids.json: riaprendolo non si
// ripete la ricerca. La chiave è il percorso, che segue le rinomine fatte dall'app.
const path = require('path');
const { AppError } = require('../errors');
const { readJson, writeJson } = require('../json-file');

const MAX_ENTRIES = 3000;
const FIELDS = ['tmdb', 'imdb', 'tvdb', 'mal'];

const isInside = (parent, child) => child === parent || child.startsWith(`${parent}${path.sep}`);

function createRememberedIds({ dataDir, log = console }) {
  const filePath = path.join(dataDir, 'remembered-ids.json');
  const read = () => readJson(filePath) || {};

  function requirePath(input) {
    if (typeof input !== 'string' || !path.isAbsolute(input) || input.length > 4096) {
      throw new AppError(400, 'Percorso non valido.');
    }
    return input;
  }

  function get({ path: input }) {
    return { ok: true, ids: Object.hasOwn(read(), requirePath(input)) ? read()[input] : null };
  }

  // Senza nessun ID la voce si toglie: si torna alla ricerca automatica.
  function save({ path: input, ids = {} }) {
    const key = requirePath(input);
    const clean = Object.fromEntries(
      FIELDS.map((name) => [name, String(ids?.[name] ?? '').replace(/\D/g, '').slice(0, 12)]).filter(([, value]) => Number(value))
    );
    const { [key]: _old, ...others } = read();
    const entries = Object.entries(others);
    if (Object.keys(clean).length) {
      entries.push([key, { ...clean, type: ids.type === 'tv' ? 'tv' : 'movie' }]);
    }
    writeJson(filePath, Object.fromEntries(entries.slice(-MAX_ENTRIES)));
    return { ok: true };
  }

  // `moves` nell'ordine in cui sono avvenute: prima i file, poi la cartella.
  function follow(moves) {
    try {
      const before = read();
      const after = Object.fromEntries(Object.entries(before).map(([key, ids]) => [
        moves.reduce((current, { from, to }) => (isInside(from, current) ? to + current.slice(from.length) : current), key), ids
      ]));
      if (Object.keys(after).join('\0') !== Object.keys(before).join('\0')) {
        writeJson(filePath, after);
      }
    } catch (error) {
      // La rinomina è già fatta: al massimo si rifà la ricerca.
      log.error('[id ricordati]', error.message);
    }
  }

  return { get, save, follow };
}

module.exports = { createRememberedIds };
