'use strict';

// Statistiche in stats.json, separate dallo storico: svuotarlo non le cancella.
// `uploads` ha una riga per caricamento, senza nulla che lo identifichi; `hours`
// somma [volte, millisecondi, byte] per ora UTC: il giorno locale lo ricava il browser.
const path = require('path');
const { readJson, writeJson } = require('../json-file');
const { profileUpload } = require('./upload-profile');

const SAVE_DELAY_MS = 3000;
const MAX_CHECKS = 500;

const empty = () => ({ version: 1, since: Date.now(), uploads: [], hours: {} });

function createStats({ dataDir, getHistory = () => [], log = console, now = Date.now }) {
  const filePath = path.join(dataDir, 'stats.json');
  const checks = new Map();
  let data = null;
  let failure = '';
  let timer = null;
  let seed = [];

  try {
    data = readJson(filePath) || null;
    if (!data) {
      data = { ...empty(), since: now() };
      seed = getHistory();
    }
  } catch (error) {
    // Un file illeggibile non si sovrascrive: si smette di contare e lo si dice nella pagina.
    failure = error.message;
    log.error('[statistiche]', error.message);
  }

  function save() {
    clearTimeout(timer);
    timer = null;
    try {
      writeJson(filePath, data);
    } catch (error) {
      log.error('[statistiche] salvataggio non riuscito:', error.message);
    }
  }

  function saveSoon() {
    timer ??= setTimeout(save, SAVE_DELAY_MS).unref();
  }

  // Al primo avvio si parte dai caricamenti già nello storico.
  const ready = (async () => {
    if (!failure && seed.length) {
      const old = await Promise.all(seed.map((entry) => profileUpload(entry).catch(() => null)));
      data.uploads.unshift(...old.filter(Boolean).sort((a, b) => a.at - b.at));
      save();
    }
  })();

  // Contare non deve mai far fallire l'operazione contata.
  function count(key, { times = 1, ms = 0, bytes = 0 } = {}) {
    if (failure) {
      return;
    }
    const hour = new Date(now()).toISOString().slice(0, 13);
    const values = ((data.hours[hour] ??= {})[key] ??= [0, 0, 0]);
    values[0] += times;
    values[1] += Math.round(ms);
    values[2] += bytes;
    if (!values.some(Boolean)) {
      delete data.hours[hour][key];
    }
    saveSoon();
  }

  return {
    count,
    ready,

    async addUpload(entry) {
      if (!failure) {
        const profile = await profileUpload(entry);
        await ready;
        data.uploads.push(profile);
        save();
      }
    },

    // Ogni file conta una volta: cambiando tipo o risoluzione la ricerca si ripete
    // e vale l'ultimo esito.
    checkDuplicates({ target, found }) {
      const key = String(target || '').slice(0, 1000);
      const day = new Date(now()).toISOString().slice(0, 13);
      const result = found === true ? 'dupes|found' : 'dupes|clear';
      const previous = checks.get(key);
      if (previous?.result === result) {
        return { ok: true };
      }
      if (previous && !failure && data.hours[previous.day]?.[previous.result]) {
        data.hours[previous.day][previous.result][0] -= 1;
      }
      checks.delete(key);
      checks.set(key, { result, day });
      if (checks.size > MAX_CHECKS) {
        checks.delete(checks.keys().next().value);
      }
      count(result);
      return { ok: true };
    },

    async list() {
      await ready;
      if (failure) {
        return { ok: false, error: failure };
      }
      return { ok: true, since: data.since, uploads: data.uploads, hours: data.hours };
    },

    async reset() {
      await ready;
      if (failure) {
        return { ok: false, error: failure };
      }
      data = { ...empty(), since: now() };
      checks.clear();
      save();
      return { ok: true };
    },

    flush() {
      if (timer) {
        save();
      }
    }
  };
}

module.exports = { createStats };
