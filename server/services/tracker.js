'use strict';

// ShareIsland (API UNIT3D): duplicati, analisi, upload e download del .torrent.
const fs = require('fs/promises');
const path = require('path');
const { AppError } = require('../errors');
const { readJson, writeJson } = require('../json-file');

const BASE_URL = 'https://shareisland.org';
const TIMEOUT_MS = 30000;
const UPLOAD_TIMEOUT_MS = 3 * 60 * 1000;
const MAX_DOWNLOADS = 500;

const UPLOAD_FIELDS = [
  'name', 'description', 'mediainfo', 'bdinfo', 'category_id', 'type_id', 'resolution_id', 'season_number', 'episode_number',
  'tmdb', 'imdb', 'tvdb', 'mal', 'igdb', 'anonymous', 'personal_release', 'mod_queue_opt_in', 'stream', 'sd', 'keywords',
  'internal', 'refundable', 'featured', 'free', 'fl_until', 'doubleup', 'du_until', 'sticky'
];
const DAY_FIELDS = new Set(['fl_until', 'du_until']);

// Il link di download contiene la chiave RSS dell'utente: al browser arriva senza.
const DOWNLOAD_LINK = /\/torrents?\/download\/(\d+)[./]([A-Za-z0-9]+)/;

function mapStrings(value, change) {
  if (typeof value === 'string') {
    return change(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => mapStrings(item, change));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapStrings(item, change)]));
  }
  return value;
}

const redact = (value) =>
  mapStrings(value, (text) => text.replace(new RegExp(DOWNLOAD_LINK, 'g'), '/torrents/download/$1'));

const digits = (value) => String(value ?? '').replace(/\D/g, '').slice(0, 12);

function createTracker({ settings, jobs, torrents, scene, dataDir }) {
  const downloadsPath = path.join(dataDir, 'tracker-downloads.json');
  const uploading = new Set();

  function requireKey() {
    const key = settings.getSecret('unit3dApiKey');
    if (!key) {
      throw new AppError(400, 'Imposta la API key di ShareIsland nelle Impostazioni.');
    }
    return key;
  }

  // Risposta con la forma attesa dall'interfaccia, più `secret` con i dati integrali per il server.
  async function call(url, options = {}) {
    const response = await fetch(`${BASE_URL}${url}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...options,
      headers: { authorization: `Bearer ${requireKey()}`, accept: 'application/json' }
    });
    const text = await response.text();
    const { status } = response;
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      return {
        result: { ok: false, status, data: null, error: response.ok ? 'Risposta non riconosciuta dal tracker: verifica la API key.' : `HTTP ${status}` }
      };
    }
    const failed = !response.ok || data?.success === false;
    const details = Object.entries(data?.errors || {})
      .map(([field, messages]) => `${field}: ${[].concat(messages).join(', ')}`)
      .join(' | ');
    return {
      secret: data,
      result: redact({ ok: !failed, status, data, ...(failed ? { error: data?.message || `HTTP ${status}`, details } : {}) })
    };
  }

  async function soft(run) {
    try {
      return (await run()).result;
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      return { ok: false, error: error.name === 'TimeoutError' ? 'Il tracker non ha risposto in tempo.' : `Tracker non raggiungibile: ${error.cause?.code || error.message}` };
    }
  }

  async function fetchTorrent({ torrentId }) {
    const id = digits(torrentId);
    if (!id) {
      throw new AppError(400, 'ID torrent mancante.');
    }
    return soft(() => call(`/api/torrents/${id}`));
  }

  async function searchDuplicates({ tmdbId, categoryId, typeId, resolutionId, season }) {
    const tmdb = digits(tmdbId);
    if (!tmdb) {
      throw new AppError(400, 'TMDb ID mancante.');
    }
    const params = new URLSearchParams({ tmdbId: tmdb, perPage: '100' });
    const category = digits(categoryId);
    const type = digits(typeId);
    const resolution = digits(resolutionId);
    if (category) {
      params.append('categories[]', category);
    }
    // 1080p e 1080i si considerano insieme.
    for (const id of ['3', '4'].includes(resolution) ? ['3', '4'] : [resolution].filter(Boolean)) {
      params.append('resolutions[]', id);
    }
    if (type) {
      params.append('types[]', type);
    }
    const seasonText = String(season ?? '').trim().slice(0, 10);
    const search = (name) => {
      params.set('name', name);
      return call(`/api/torrents/filter?${params}`);
    };
    return soft(async () => {
      const first = await search(seasonText ? ` ${seasonText}` : '');
      if (!seasonText || first.result.data?.data?.length) {
        return first;
      }
      const number = /^\d+$/.test(seasonText) ? seasonText.padStart(2, '0') : seasonText.replace(/^S/i, '');
      const second = await search(`S${number}`);
      return second.result.ok ? second : first;
    });
  }

  function rememberDownload(data) {
    let found = null;
    mapStrings(data, (text) => {
      found ??= DOWNLOAD_LINK.exec(text);
      return text;
    });
    if (found) {
      const entries = Object.entries(readJson(downloadsPath) || {}).filter(([id]) => id !== `id-${found[1]}`);
      writeJson(downloadsPath, Object.fromEntries([...entries.slice(1 - MAX_DOWNLOADS), [`id-${found[1]}`, settings.encrypt(found[0])]]));
    }
  }

  // Chiamata solo dopo la conferma esplicita nell'interfaccia. Non riprova mai da sola.
  async function parseUpload({ torrentPath, targetPath, nfoPath, data }) {
    requireKey();
    if (!data || typeof data !== 'object' || !String(data.name || '').trim()) {
      throw new AppError(400, 'Dati di upload non validi.');
    }
    const form = new FormData();
    for (const field of UPLOAD_FIELDS) {
      const value = data[field];
      if (value === undefined || value === null) {
        continue;
      }
      if (typeof value !== 'string' && typeof value !== 'number') {
        throw new AppError(400, `Valore non valido per "${field}".`);
      }
      if (DAY_FIELDS.has(field) && !(Number.isInteger(Number(value)) && value >= 1 && value <= 365)) {
        throw new AppError(400, 'La durata in giorni va da 1 a 365.');
      }
      form.append(field, String(value));
    }
    const torrent = await torrents.resolveForUpload({ torrentPath, targetPath });
    form.append('torrent', new Blob([await fs.readFile(torrent)], { type: 'application/x-bittorrent' }), path.basename(torrent));
    if (nfoPath) {
      // L'NFO è facoltativo: se non c'è più si carica senza.
      const nfo = await scene.resolveNfo(nfoPath);
      const content = await fs.readFile(nfo).catch(() => null);
      if (content) {
        form.append('nfo', new Blob([content]), path.basename(nfo));
      }
    }
    const size = await torrents.contentSize(torrent);
    if (uploading.has(torrent)) {
      throw new AppError(409, 'Upload già in corso per questo torrent.');
    }
    uploading.add(torrent);
    return { torrent, form, size };
  }

  async function upload({ torrent, form, size }) {
    try {
      const { secret, result } = await call('/api/torrents/upload', {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS)
      });
      if (result.ok) {
        rememberDownload(secret);
      }
      const torrentId = JSON.stringify(result.data ?? '').match(/\/torrents?\/download\/(\d+)/)?.[1] || '';
      return { ...result, size, ...(result.ok && { torrentId }), message: result.data?.message || (result.ok ? 'Upload completato.' : '') };
    } catch (error) {
      return {
        ok: false,
        size,
        error: `Nessuna risposta dal tracker (${error.name === 'TimeoutError' ? 'tempo scaduto' : error.cause?.code || error.message}). Controlla sul sito se il torrent è stato caricato prima di riprovare.`
      };
    } finally {
      uploading.delete(torrent);
    }
  }

  async function downloadTorrent({ downloadUrl, outputDir, fileName }) {
    const id = String(downloadUrl || '').match(/\/torrents?\/download\/(\d+)/)?.[1];
    const stored = id && (readJson(downloadsPath) || {})[`id-${id}`];
    let link = '';
    try {
      link = stored && settings.decrypt(stored);
    } catch {
      // Chiave di cifratura cambiata: il link non è più leggibile.
    }
    if (!link) {
      throw new AppError(404, 'Link di download non disponibile: scarica il .torrent dal sito.');
    }
    const name = `${String(fileName || '').replace(/[\\/:*?"<>|]+/g, '').replace(/\.torrent$/i, '').replace(/^\.+|\.+$/g, '').slice(0, 200) || 'tracker'}.torrent`;
    const target = await jobs.resolveTorrent(path.join(String(outputDir), name === 'BASE.torrent' ? 'tracker.torrent' : name), { create: true });
    let response;
    try {
      response = await fetch(`${BASE_URL}${link}`, {
        headers: { authorization: `Bearer ${requireKey()}`, accept: 'application/x-bittorrent' },
        signal: AbortSignal.timeout(TIMEOUT_MS)
      });
    } catch (error) {
      return { ok: false, error: `Tracker non raggiungibile: ${error.cause?.code || error.message}` };
    }
    const content = Buffer.from(await response.arrayBuffer());
    // Un .torrent è un dizionario bencode: comincia con "d" e una lunghezza.
    if (!response.ok || !/^d\d/.test(content.subarray(0, 2).toString('latin1'))) {
      return { ok: false, status: response.status, error: response.ok ? 'Il tracker non ha restituito un file .torrent.' : `HTTP ${response.status}` };
    }
    await fs.writeFile(target, content);
    return { ok: true, outputPath: target };
  }

  // Per chi ha chiamato parseUpload solo per verificare i dati.
  const release = ({ torrent }) => uploading.delete(torrent);

  return { fetchTorrent, searchDuplicates, parseUpload, release, upload, downloadTorrent };
}

module.exports = { createTracker, redact };
