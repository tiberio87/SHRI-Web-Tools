'use strict';

// Storico degli upload in upload-history.json, dal più recente.
const crypto = require('crypto');
const path = require('path');
const { AppError } = require('../errors');
const { readJson, writeJson } = require('../json-file');

const MAX_ENTRIES = 1000;
const MAX_POSTERS = 60; // titoli cercati per volta: il resto alla prossima apertura
const PARALLEL_POSTERS = 4;

function createUploadHistory({ dataDir, fetchPoster = async () => null }) {
  const filePath = path.join(dataDir, 'upload-history.json');
  const read = () => readJson(filePath) || [];

  // Cerca la locandina delle voci che non l'hanno mai avuta. '' = cercata e non trovata.
  async function fillPosters() {
    const keyOf = (entry) => {
      const id = String(entry.ids?.tmdb ?? '').replace(/\D/g, '').replace(/^0+/, '');
      return entry.poster === undefined && id ? `${entry.category === 'TV' ? 'tv' : 'movie'}/${id}` : '';
    };
    const pending = [...new Set(read().map(keyOf).filter(Boolean))].slice(0, MAX_POSTERS);
    const found = new Map();
    const worker = async () => {
      while (pending.length) {
        const key = pending.shift();
        const [type, id] = key.split('/');
        const poster = await fetchPoster({ type, id }).catch(() => null);
        if (poster) {
          found.set(key, poster);
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL_POSTERS }, worker));
    // Si rilegge: nel frattempo può essere finito un upload.
    const changed = [];
    const entries = read().map((entry) => {
      const poster = found.get(keyOf(entry));
      if (!poster) {
        return entry;
      }
      const values = { poster: poster.url, year: entry.year || poster.year };
      changed.push({ id: entry.id, ...values });
      return { ...entry, ...values };
    });
    if (changed.length) {
      writeJson(filePath, entries);
    }
    return { ok: true, entries: changed };
  }

  return {
    fillPosters,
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
