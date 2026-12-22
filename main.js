// RESIDUO della versione Electron: NON eseguibile, serve solo come sorgente.
// Contiene gli handler ancora da spostare in server/services/ (Fase 3).
// Quelli delle Fasi 1 e 2 sono già stati spostati; il file sparirà a fine Fase 3.

// ===== Imports & globals =====
const {
  collectVideoFiles,
  getTotalSize,
  isVideoFile,
  pickMainVideo
} = require('./server/services/media');
const path = require('path');
const os = require('os');
const fs = require('fs/promises');
const fsSync = require('fs');
const crypto = require('crypto');
const { spawn } = require('child_process');

function createFormData() {
  if (!global.FormData) {
    throw new Error('FormData non disponibile. Aggiorna Electron/Node o abilita una versione che includa fetch.');
  }
  return new global.FormData();
}

function appendFormField(form, key, value) {
  if (value === undefined || value === null) {
    return;
  }
  if (typeof value === 'boolean') {
    form.append(key, value ? '1' : '0');
    return;
  }
  form.append(key, String(value));
}
// ===== Constants =====
const MIN_PIECE_LENGTH = 16 * 1024;
const MAX_PIECE_LENGTH = 4 * 1024 * 1024;
const MAX_TORRENT_SIZE = 2 * 1024 * 1024;
const MAX_PIECES_TARGET = 100000;

// ===== Runtime state =====
let createTorrentModule = null;
const transmissionSessions = new Map();

// ===== Process execution helpers =====
function stripAnsi(text) {
  return String(text || '').replace(/\x1b\[[0-9;]*m/g, '');
}

function runCommand(command, args, options = {}) {
  return new Promise((resolve) => {
    try {
      const child = spawn(command, args, {
        ...options,
        windowsHide: true
      });
      let stdout = '';
      let stderr = '';
      child.stdout?.on('data', (chunk) => {
        stdout += chunk.toString();
      });
      child.stderr?.on('data', (chunk) => {
        stderr += chunk.toString();
      });
      child.on('error', (error) => {
        resolve({
          ok: false,
          error,
          stdout: stdout.trim(),
          stderr: stderr.trim(),
          code: -1
        });
      });
      child.on('close', (code) => {
        resolve({
          ok: code === 0,
          stdout: stdout.trim(),
          stderr: stderr.trim(),
          code
        });
      });
    } catch (error) {
      resolve({ ok: false, error, stdout: '', stderr: '', code: -1 });
    }
  });
}

function runCommandWithTimeout(command, args, options = {}) {
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 120000;
  const spawnOptions = { ...options };
  const onStdout = typeof spawnOptions.onStdout === 'function' ? spawnOptions.onStdout : null;
  const onStderr = typeof spawnOptions.onStderr === 'function' ? spawnOptions.onStderr : null;
  delete spawnOptions.timeoutMs;
  delete spawnOptions.onStdout;
  delete spawnOptions.onStderr;

  return new Promise((resolve) => {
    try {
      const child = spawn(command, args, {
        ...spawnOptions,
        windowsHide: true
      });
      let stdout = '';
      let stderr = '';
      let settled = false;
      const finish = (result) => {
        if (settled) {
          return;
        }
        settled = true;
        resolve(result);
      };

      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch (error) {
          // ignore kill errors
        }
        finish({
          ok: false,
          stdout: stdout.trim(),
          stderr: stderr.trim(),
          code: -1,
          timeout: true
        });
      }, timeoutMs);

      child.stdout?.on('data', (chunk) => {
        const text = chunk.toString();
        stdout += text;
        if (onStdout) {
          onStdout(text);
        }
      });
      child.stderr?.on('data', (chunk) => {
        const text = chunk.toString();
        stderr += text;
        if (onStderr) {
          onStderr(text);
        }
      });
      child.on('error', (error) => {
        clearTimeout(timer);
        finish({
          ok: false,
          error,
          stdout: stdout.trim(),
          stderr: stderr.trim(),
          code: -1
        });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        finish({
          ok: code === 0,
          stdout: stdout.trim(),
          stderr: stderr.trim(),
          code
        });
      });
    } catch (error) {
      resolve({ ok: false, error, stdout: '', stderr: '', code: -1 });
    }
  });
}

// ===== Unit3D API helpers =====
async function fetchUnit3dTorrent({ baseUrl, apiKey, torrentId }) {
  if (!baseUrl || !apiKey) {
    return { ok: false, error: 'Base URL o API key mancanti.' };
  }
  if (!torrentId) {
    return { ok: false, error: 'ID torrent mancante.' };
  }
  const base = String(baseUrl).replace(/\/+$/, '');
  const response = await fetch(`${base}/api/torrents/${encodeURIComponent(torrentId)}`, {
    headers: {
      authorization: `Bearer ${apiKey}`,
      accept: 'application/json'
    }
  });
  const text = await response.text();
  const raw = text || '';
  let payload = null;
  try {
    payload = raw ? JSON.parse(raw) : null;
  } catch {
    payload = null;
  }
  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      error: payload?.message || raw || `HTTP ${response.status}`,
      raw
    };
  }
  return { ok: true, status: response.status, data: payload, raw };
}

async function searchUnit3dDuplicates({
  baseUrl,
  apiKey,
  tmdbId,
  categoryId,
  typeId,
  resolutionId,
  season
}) {
  if (!baseUrl || !apiKey) {
    return { ok: false, error: 'Base URL o API key mancanti.' };
  }
  if (!tmdbId) {
    return { ok: false, error: 'TMDb ID mancante.' };
  }
  const base = String(baseUrl).replace(/\/+$/, '');
  const seasonValue = String(season || '').trim();
  const baseParams = new URLSearchParams();
  baseParams.append('tmdbId', String(tmdbId));
  if (categoryId) {
    baseParams.append('categories[]', String(categoryId));
  }
  baseParams.append('perPage', '100');
  const resValue = String(resolutionId || '').trim();
  if (resValue) {
    if (resValue === '3' || resValue === '4') {
      baseParams.append('resolutions[]', '3');
      baseParams.append('resolutions[]', '4');
    } else {
      baseParams.append('resolutions[]', resValue);
    }
  }
  const typeValue = String(typeId || '').trim();
  if (typeValue) {
    baseParams.append('types[]', typeValue);
  }

  const fetchWithName = async (nameValue) => {
    const params = new URLSearchParams(baseParams);
    params.append('name', nameValue);
    const response = await fetch(`${base}/api/torrents/filter?${params.toString()}`, {
      headers: {
        authorization: `Bearer ${apiKey}`,
        accept: 'application/json'
      }
    });
    const text = await response.text();
    const raw = text || '';
    let payload = null;
    try {
      payload = raw ? JSON.parse(raw) : null;
    } catch {
      payload = null;
    }
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: payload?.message || raw || `HTTP ${response.status}`,
        raw
      };
    }
    return { ok: true, status: response.status, data: payload, raw };
  };

  // UA-style dupe search: use name filter for season packs and fallback for ShareIsland.
  const initialName = seasonValue ? ` ${seasonValue}` : '';
  let result = await fetchWithName(initialName);

  const allowSeasonFallback = Boolean(seasonValue)
    && /shareisland\.org$/i.test(base);
  const hasResults = Array.isArray(result?.data?.data) && result.data.data.length > 0;
  if (allowSeasonFallback && !hasResults) {
    const numericSeason = seasonValue.match(/^\d+$/)
      ? seasonValue.padStart(2, '0')
      : seasonValue.replace(/^S/i, '');
    const fallbackName = `S${numericSeason}`;
    const fallbackResult = await fetchWithName(fallbackName);
    if (fallbackResult?.ok) {
      result = fallbackResult;
    }
  }

  return result;
}

async function uploadUnit3dTorrent({ baseUrl, apiKey, torrentPath, nfoPath, data }) {
  if (!baseUrl || !apiKey) {
    return { ok: false, error: 'Base URL o API key mancanti.' };
  }
  if (!torrentPath) {
    return { ok: false, error: 'File .torrent non disponibile.' };
  }
  const base = String(baseUrl).replace(/\/+$/, '');
  const form = createFormData();
  const torrentBytes = await fs.readFile(torrentPath);
  if (!global.Blob) {
    throw new Error('Blob non disponibile. Aggiorna Electron/Node o abilita una versione che includa fetch.');
  }
  const torrentBlob = new global.Blob([torrentBytes], { type: 'application/x-bittorrent' });
  form.append('torrent', torrentBlob, path.basename(torrentPath));

  if (nfoPath) {
    try {
      const nfoBytes = await fs.readFile(nfoPath);
      const nfoBlob = new global.Blob([nfoBytes], { type: 'application/octet-stream' });
      form.append('nfo', nfoBlob, path.basename(nfoPath));
    } catch {
      // NFO opzionale: se non leggibile si procede con l'upload senza allegarlo.
    }
  }

  Object.entries(data || {}).forEach(([key, value]) => {
    appendFormField(form, key, value);
  });

  const response = await fetch(`${base}/api/torrents/upload`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      accept: 'application/json'
    },
    body: form
  });
  const text = await response.text();
  const raw = text || '';
  let payload = null;
  try {
    payload = raw ? JSON.parse(raw) : null;
  } catch {
    payload = null;
  }
  const details = payload?.errors
    ? Object.entries(payload.errors)
        .map(([field, messages]) => {
          const list = Array.isArray(messages) ? messages.join(', ') : String(messages);
          return `${field}: ${list}`;
        })
        .join(' | ')
    : '';

  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      error: payload?.message || text || 'Errore API',
      details,
      raw
    };
  }
  if (payload && payload.success === false) {
    return {
      ok: false,
      status: response.status,
      error: payload.message || 'Errore API',
      details,
      raw
    };
  }
  return { ok: true, status: response.status, data: payload, raw };
}

function sanitizeTorrentFilename(name) {
  const cleaned = String(name || '')
    .replace(/[\\/:*?"<>|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) {
    return 'tracker.torrent';
  }
  const base = cleaned.replace(/\.+$/, '');
  return base.toLowerCase().endsWith('.torrent') ? base : `${base}.torrent`;
}

async function downloadUnit3dTorrent({ baseUrl, apiKey, downloadUrl, outputDir, fileName }) {
  if (!baseUrl || !apiKey) {
    return { ok: false, error: 'Base URL o API key mancanti.' };
  }
  if (!downloadUrl) {
    return { ok: false, error: 'URL di download mancante.' };
  }
  if (!outputDir) {
    return { ok: false, error: 'Cartella output mancante.' };
  }
  const base = String(baseUrl).replace(/\/+$/, '');
  const rawUrl = String(downloadUrl).trim();
  const resolvedUrl = /^https?:\/\//i.test(rawUrl)
    ? rawUrl
    : `${base}/${rawUrl.replace(/^\/+/, '')}`;

  const response = await fetch(resolvedUrl, {
    headers: {
      authorization: `Bearer ${apiKey}`,
      accept: 'application/x-bittorrent'
    }
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    return {
      ok: false,
      status: response.status,
      error: text || `HTTP ${response.status}`
    };
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  await fs.mkdir(outputDir, { recursive: true });
  const safeName = sanitizeTorrentFilename(fileName);
  const outputPath = path.join(outputDir, safeName);
  await fs.writeFile(outputPath, buffer);
  return { ok: true, outputPath, status: response.status };
}

// ===== Torrent client integrations =====
const { getQbitSeedingParameterName } = require('./app/qbittorrent-api');


// Use Node.js native http/https for login to avoid Electron's Chromium session
// intercepting Set-Cookie headers before they reach the fetch response object.
const _http = require('http');
const _https = require('https');

function _httpRequest(url, options, body) {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? _https : _http;
    const req = mod.request({
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname + (url.search || ''),
      method: options.method || 'GET',
      headers: options.headers || {},
      // Validazione certificato attiva di default; disattivabile solo su richiesta
      // esplicita (client con certificato self-signed).
      rejectUnauthorized: options.rejectUnauthorized !== false
    }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function loginQbittorrent(baseUrl, username, password, allowInsecure = false) {
  const body = new URLSearchParams({ username, password }).toString();
  let res;
  try {
    res = await _httpRequest(new URL(`${baseUrl}/api/v2/auth/login`), {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': Buffer.byteLength(body),
        'referer': baseUrl,
        'origin': baseUrl
      },
      rejectUnauthorized: !allowInsecure
    }, body);
  } catch (err) {
    return { ok: false, error: err.message };
  }
  if (res.status === 403) {
    return { ok: false, error: 'IP bannato per troppi tentativi falliti.' };
  }
  // qBittorrent >= 5.2.0 returns 204 No Content on success (empty body)
  // Older versions return 200 with "Ok." text
  if (res.status !== 200 && res.status !== 204) {
    return { ok: false, error: normalizeHttpError(res.body, res.status) };
  }
  if (res.status === 200 && !res.body.toLowerCase().includes('ok')) {
    return { ok: false, error: normalizeHttpError(res.body, res.status) };
  }
  // res.headers['set-cookie'] is always an array in Node.js http module
  // qBittorrent >= 5.2.0 uses cookie name: QBT_SID_<port> (e.g. QBT_SID_8080)
  // Older versions use: SID
  const setCookies = res.headers['set-cookie'] || [];
  const sidEntry = setCookies.find(c => /(?:QBT_)?SID(?:_\d+)?=/i.test(c));
  if (!sidEntry) {
    return { ok: false, error: 'Cookie SID non trovato.' };
  }
  const match = sidEntry.match(/((?:QBT_)?SID(?:_\d+)?)=([^;]+)/i);
  if (!match) {
    return { ok: false, error: 'Cookie SID non trovato.' };
  }
  return { ok: true, cookie: `${match[1]}=${match[2]}` };
}

async function getQbitSeedingParameter(baseUrl, cookie, allowInsecure) {
  // qBittorrent WebAPI 2.16.0 (qBittorrent 5.3+) replaced skip_checking
  // with seedMode. Use the negotiated WebAPI version, not the app version.
  let response;
  try {
    response = await _httpRequest(new URL(`${baseUrl}/api/v2/app/webapiVersion`), {
      method: 'GET',
      headers: {
        cookie,
        referer: baseUrl,
        origin: baseUrl
      },
      rejectUnauthorized: !allowInsecure
    });
  } catch (error) {
    throw new Error(`Impossibile rilevare la versione WebAPI qBittorrent: ${error.message || error}`);
  }
  if (response.status !== 200) {
    throw new Error(`Impossibile rilevare la versione WebAPI qBittorrent: ${normalizeHttpError(response.body, response.status)}`);
  }
  return getQbitSeedingParameterName(response.body);
}

async function addQbittorrentTorrent({ baseUrl, username, password, torrentPath, savePath, category, paused, skipChecking, allowInsecure }) {
  if (!baseUrl || !username || !password) {
    return { ok: false, error: 'Credenziali qBittorrent mancanti.' };
  }
  if (!torrentPath) {
    return { ok: false, error: 'File .torrent mancante.' };
  }
  const login = await loginQbittorrent(baseUrl, username, password, allowInsecure === true);
  if (!login.ok) {
    return login;
  }
  // Non perdere silenziosamente il seed immediato sulle API nuove:
  // se la versione non e' rilevabile, mostra un errore invece di inviare
  // un parametro ignorato da qBittorrent e avviare una verifica completa.
  const seedingParameter = skipChecking
    ? await getQbitSeedingParameter(baseUrl, login.cookie, allowInsecure === true)
    : '';
  const torrentBytes = await fs.readFile(torrentPath);
  const form = createFormData();
  const torrentBlob = new global.Blob([torrentBytes], { type: 'application/x-bittorrent' });
  form.append('torrents', torrentBlob, path.basename(torrentPath));
  if (savePath) {
    form.append('savepath', savePath);
  }
  if (category) {
    form.append('category', category);
  }
  if (paused) {
    form.append('paused', 'true');
  }
  if (seedingParameter) {
    form.append(seedingParameter, 'true');
  }
  const response = await fetch(`${baseUrl}/api/v2/torrents/add`, {
    method: 'POST',
    headers: {
      cookie: login.cookie
    },
    body: form
  });
  // qBittorrent >= 5.2.0 returns 204 No Content on success (empty body)
  const text = await response.text();
  // qBit 5.2.0 returns JSON {success_count, failure_count, ...} or 204 No Content
  // Older versions return plain "Ok."
  if (response.status === 204) {
    return { ok: true, message: 'Torrent aggiunto con successo.' };
  }
  if (response.ok) {
    try {
      const json = JSON.parse(text);
      if (json.failure_count > 0) {
        return { ok: false, error: `qBittorrent: ${json.failure_count} torrent non aggiunto.` };
      }
      return { ok: true, message: 'Torrent aggiunto con successo.' };
    } catch {
      // plain text response (older qBit)
      if (text.toLowerCase().includes('ok')) {
        return { ok: true, message: 'Torrent aggiunto con successo.' };
      }
      return { ok: false, error: normalizeHttpError(text, response.status) };
    }
  }
  return { ok: false, error: normalizeHttpError(text, response.status) };
}

function buildQbitBaseUrl(host, port, useHttps) {
  const raw = String(host || '').trim();
  if (!raw) {
    return '';
  }
  if (/^https?:\/\//i.test(raw)) {
    const trimmed = raw.replace(/\/+$/, '');
    if (port && !/:\d+$/.test(trimmed)) {
      return `${trimmed}:${port}`;
    }
    return trimmed;
  }
  const protocol = useHttps ? 'https' : 'http';
  const hostTrim = raw.replace(/\/+$/, '');
  const hasPort = /:\d+$/.test(hostTrim);
  const portPart = port && !hasPort ? `:${port}` : '';
  return `${protocol}://${hostTrim}${portPart}`;
}

async function testQbittorrentConnection({ host, port, https, username, password, allowInsecure }) {
  const baseUrl = buildQbitBaseUrl(host, port, https);
  if (!baseUrl) {
    return { ok: false, error: 'Host qBittorrent non valido.' };
  }
  if (!username || !password) {
    return { ok: false, error: 'Credenziali mancanti.' };
  }
  const login = await loginQbittorrent(baseUrl, username, password, allowInsecure === true);
  if (!login.ok) {
    return login;
  }
  const response = await fetch(`${baseUrl}/api/v2/app/version`, {
    headers: {
      cookie: login.cookie
    }
  });
  const text = await response.text();
  if (!response.ok) {
    return { ok: false, error: normalizeHttpError(text, response.status) };
  }
  return { ok: true, version: text.trim() };
}

function buildTransmissionBaseUrl(host, port, useHttps) {
  const raw = String(host || '').trim();
  if (!raw) {
    return '';
  }
  if (/^https?:\/\//i.test(raw)) {
    const trimmed = raw.replace(/\/+$/, '');
    if (port && !/:\d+$/.test(trimmed)) {
      return `${trimmed}:${port}`;
    }
    return trimmed;
  }
  const protocol = useHttps ? 'https' : 'http';
  const hostTrim = raw.replace(/\/+$/, '');
  const hasPort = /:\d+$/.test(hostTrim);
  const portPart = port && !hasPort ? `:${port}` : '';
  return `${protocol}://${hostTrim}${portPart}`;
}

function resolveTransmissionRpcUrl(baseUrl) {
  const trimmed = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    return '';
  }
  if (/\/transmission\/rpc$/i.test(trimmed)) {
    return trimmed;
  }
  if (/\/transmission$/i.test(trimmed)) {
    return `${trimmed}/rpc`;
  }
  return `${trimmed}/transmission/rpc`;
}

async function transmissionRpc({ rpcUrl, username, password, sessionId, body }) {
  const headers = {
    'content-type': 'application/json'
  };
  if (sessionId) {
    headers['x-transmission-session-id'] = sessionId;
  }
  if (username || password) {
    const token = Buffer.from(`${username || ''}:${password || ''}`).toString('base64');
    headers.authorization = `Basic ${token}`;
  }
  const response = await fetch(rpcUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
  if (response.status === 409) {
    const newId = response.headers.get('x-transmission-session-id') || '';
    return { ok: false, status: response.status, sessionId: newId, error: 'Session ID richiesto.' };
  }
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    return { ok: false, status: response.status, error: normalizeHttpError(text, response.status) };
  }
  if (!response.ok) {
    return { ok: false, status: response.status, error: normalizeHttpError(text, response.status) };
  }
  if (json?.result && json.result !== 'success') {
    return { ok: false, status: response.status, error: json.result, data: json };
  }
  return { ok: true, status: response.status, data: json, sessionId };
}

async function transmissionRequest({ rpcUrl, username, password, body }) {
  const key = `${rpcUrl}|${username || ''}`;
  let sessionId = transmissionSessions.get(key) || '';
  let response = await transmissionRpc({ rpcUrl, username, password, sessionId, body });
  if (response.status === 409 && response.sessionId) {
    sessionId = response.sessionId;
    transmissionSessions.set(key, sessionId);
    response = await transmissionRpc({ rpcUrl, username, password, sessionId, body });
  }
  if (response.ok && sessionId) {
    transmissionSessions.set(key, sessionId);
  }
  return response;
}

async function addTransmissionTorrent({ baseUrl, username, password, torrentPath, savePath, paused }) {
  const rpcUrl = resolveTransmissionRpcUrl(baseUrl);
  if (!rpcUrl) {
    return { ok: false, error: 'Host Transmission non valido.' };
  }
  if (!torrentPath) {
    return { ok: false, error: 'File .torrent mancante.' };
  }
  const torrentBytes = await fs.readFile(torrentPath);
  const argumentsPayload = {
    metainfo: torrentBytes.toString('base64')
  };
  if (savePath) {
    argumentsPayload['download-dir'] = savePath;
  }
  if (paused) {
    argumentsPayload.paused = true;
  }
  const response = await transmissionRequest({
    rpcUrl,
    username,
    password,
    body: {
      method: 'torrent-add',
      arguments: argumentsPayload
    }
  });
  if (!response.ok) {
    return { ok: false, error: response.error || 'Errore invio.' };
  }
  return { ok: true, message: response.data?.result || 'success' };
}

async function testTransmissionConnection({ host, port, https, username, password }) {
  const baseUrl = buildTransmissionBaseUrl(host, port, https);
  const rpcUrl = resolveTransmissionRpcUrl(baseUrl);
  if (!rpcUrl) {
    return { ok: false, error: 'Host Transmission non valido.' };
  }
  const response = await transmissionRequest({
    rpcUrl,
    username,
    password,
    body: { method: 'session-get' }
  });
  if (!response.ok) {
    return { ok: false, error: response.error || 'Errore connessione.' };
  }
  const version = response.data?.arguments?.version || '';
  return { ok: true, version };
}

function normalizeHttpError(text, status) {
  const raw = String(text || '').trim();
  if (!raw) {
    return `HTTP ${status}`;
  }
  if (/<html|<!doctype/i.test(raw)) {
    return `HTTP ${status}: risposta HTML (verifica host/porta)`;
  }
  const cleaned = raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return `HTTP ${status}`;
  }
  return cleaned.length > 200 ? `${cleaned.slice(0, 200)}…` : cleaned;
}

// ===== Torrent creation helpers =====
function calculatePieceLength(totalBytes) {
  if (!totalBytes) {
    return MIN_PIECE_LENGTH;
  }
  let target = Math.ceil(totalBytes / MAX_PIECES_TARGET);
  let piece = MIN_PIECE_LENGTH;
  while (piece < target) {
    piece *= 2;
  }
  if (piece > MAX_PIECE_LENGTH) {
    piece = MAX_PIECE_LENGTH;
  }
  return piece;
}

async function getCreateTorrent() {
  if (!createTorrentModule) {
    createTorrentModule = await import('create-torrent');
  }
  return createTorrentModule.default || createTorrentModule;
}

async function createTorrentBuffer(targetPath, options) {
  const createTorrent = await getCreateTorrent();
  return new Promise((resolve, reject) => {
    createTorrent(targetPath, options, (error, torrent) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(torrent);
    });
  });
}

async function runMkbrrCreate({
  mkbrrPath,
  targetPath,
  announce,
  outputPath,
  isPrivate,
  mkbrrWorkers,
  onLine
}) {
  return new Promise((resolve, reject) => {
    const args = ['create', targetPath, '-t', announce, '-o', outputPath];
    if (Number.isFinite(mkbrrWorkers) && mkbrrWorkers > 0) {
      args.push('--workers', String(mkbrrWorkers));
    }
    if (isPrivate === false) {
      args.push('--private=false');
    }
    const child = spawn(mkbrrPath, args, { windowsHide: true });
    let stdoutBuffer = '';
    let stdout = '';
    let stderr = '';
    const flushLines = (buffer) => {
      const lines = buffer.split(/[\r\n]+/);
      const tail = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed && onLine) {
          onLine(trimmed);
        }
      }
      return tail;
    };
    child.stdout.on('data', (data) => {
      const chunk = data.toString();
      stdout += chunk;
      stdoutBuffer = flushLines(stdoutBuffer + chunk);
    });
    child.stderr.on('data', (data) => {
      const chunk = data.toString();
      stderr += chunk;
      if (onLine) {
        for (const line of chunk.split(/[\r\n]+/)) {
          const trimmed = line.trim();
          if (trimmed) {
            onLine(trimmed);
          }
        }
      }
    });
    child.on('error', (error) => reject(error));
    child.on('close', (code) => {
      if (stdoutBuffer.trim() && onLine) {
        onLine(stdoutBuffer.trim());
      }
      if (code === 0) {
        resolve();
        return;
      }
      const message = stderr.trim() || stdout.trim() || `mkbrr exited with code ${code}`;
      reject(new Error(message));
    });
  });
}

// ===== Metadata providers (OMDb/TMDb/TVDb/AniList) =====
// ===== IPC handlers =====
function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

ipcMain.handle('check-update', async () => {
  try {
    const resp = await fetch('https://api.github.com/repos/tiberio87/SHRI-Tools/releases/latest', {
      headers: { 'User-Agent': 'SHRI-Tools-updater' }
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return { hasUpdate: false, error: `HTTP ${resp.status}`, detail: errText.slice(0, 200) };
    }
    const data = await resp.json();
    const latest = String(data.tag_name || '').replace(/^v/, '');
    const current = app.getVersion();
    const hasUpdate = latest && compareVersions(latest, current) > 0;
    return { hasUpdate: !!hasUpdate, latestVersion: latest, currentVersion: current, releaseUrl: data.html_url || '' };
  } catch (err) {
    return { hasUpdate: false, error: String(err?.message || err) };
  }
});

// --- Storico upload: persistito in userData/upload-history.json ------------
function getUploadHistoryPath() {
  return path.join(app.getPath('userData'), 'upload-history.json');
}

async function readUploadHistory() {
  try {
    const raw = await fs.readFile(getUploadHistoryPath(), 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeUploadHistory(list) {
  const filePath = getUploadHistoryPath();
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(list, null, 2));
}

ipcMain.handle('upload-history:get', async () => {
  try {
    return { ok: true, entries: await readUploadHistory() };
  } catch (error) {
    return { ok: false, error: String(error?.message || error), entries: [] };
  }
});

ipcMain.handle('upload-history:add', async (_event, entry) => {
  try {
    const list = await readUploadHistory();
    const item = {
      id: entry?.id || crypto.randomUUID(),
      createdAt: entry?.createdAt || Date.now(),
      ...entry
    };
    list.unshift(item);
    await writeUploadHistory(list);
    return { ok: true, entry: item };
  } catch (error) {
    return { ok: false, error: String(error?.message || error) };
  }
});

ipcMain.handle('upload-history:delete', async (_event, id) => {
  try {
    const list = await readUploadHistory();
    await writeUploadHistory(list.filter((e) => e && e.id !== id));
    return { ok: true };
  } catch (error) {
    return { ok: false, error: String(error?.message || error) };
  }
});

ipcMain.handle('upload-history:clear', async () => {
  try {
    await writeUploadHistory([]);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: String(error?.message || error) };
  }
});


ipcMain.handle('create-torrent', async (_event, payload) => {
  try {
    const targetPath = payload?.targetPath || '';
    const announce = payload?.announce || '';
    const outputDir = payload?.outputDir || '';
    const outputName = payload?.outputName || '';
    const isPrivate = payload?.private !== false;
    const mkbrrPath = String(payload?.mkbrrPath || '').trim();
    const mkbrrWorkersRaw = payload?.mkbrrWorkers;
    const mkbrrWorkers = Number.isFinite(Number(mkbrrWorkersRaw))
      ? Number(mkbrrWorkersRaw)
      : Number.parseInt(String(mkbrrWorkersRaw || ''), 10);
    const requestId = payload?.requestId || '';
    const sendProgress = (progress, stage, logLine, generator) => {
      if (_event?.sender) {
        const payload = { requestId };
        if (typeof progress === 'number') {
          payload.progress = progress;
        }
        if (stage) {
          payload.stage = stage;
        }
        if (logLine) {
          payload.logLine = logLine;
        }
        if (generator) {
          payload.generator = generator;
        }
        _event.sender.send('torrent-progress', payload);
      }
    };

    if (!targetPath) {
      return { ok: false, error: 'Percorso mancante.' };
    }
    if (!announce) {
      return { ok: false, error: 'Announce URL mancante.' };
    }
    if (!outputDir) {
      return { ok: false, error: 'Cartella output mancante.' };
    }
    if (!outputName) {
      return { ok: false, error: 'Nome file .torrent mancante.' };
    }
    if (!fsSync.existsSync(targetPath)) {
      return { ok: false, error: 'Percorso non trovato.' };
    }

    const safeName = path.basename(outputName);
    const outputFile = safeName.toLowerCase().endsWith('.torrent')
      ? safeName
      : `${safeName}.torrent`;
    const outputPath = path.join(outputDir, outputFile);
    if (fsSync.existsSync(outputPath)) {
      return { ok: false, error: 'File .torrent già esistente.' };
    }

    await fs.mkdir(outputDir, { recursive: true });
    let pieceLength = null;
    let torrent = null;
    let warning = '';
    let generator = 'node';

    if (mkbrrPath) {
      try {
        sendProgress(0, 'hashing', null, 'mkbrr');
        const handleMkbrrLine = (rawLine) => {
          let line = stripAnsi(rawLine).replace(/\s+/g, ' ').trim();
          if (!line) {
            return;
          }
          if (line.startsWith('Hashing pieces')) {
            if (line.includes('Hashing pieces', 1)) {
              const parts = line.split('Hashing pieces').filter(Boolean);
              const last = parts[parts.length - 1] || '';
              line = `Hashing pieces${last}`;
            }
            line = line
              .replace(/\[[= >]+\]/g, '')
              .replace(/\[\d+s:\d+s\]/g, '')
              .replace(/\s+/g, ' ')
              .trim();
            const percentMatch = line.match(/(\d{1,3})%/);
            if (percentMatch) {
              const percent = Math.min(100, parseInt(percentMatch[1], 10) || 0);
              sendProgress(percent / 100, 'hashing', line, 'mkbrr');
              return;
            }
            sendProgress(null, null, line, 'mkbrr');
            return;
          }
          if (line.startsWith('Concurrency:') || line.startsWith('Files being hashed:')) {
            sendProgress(null, null, line, 'mkbrr');
            return;
          }
          if (/^[└├]─/.test(line) && !/\((?:\d+(?:\.\d+)?\s)?(GiB|MiB|KiB|GB|MB|KB)\)/.test(line)) {
            sendProgress(null, null, line, 'mkbrr');
            return;
          }
          if (line.startsWith('Wrote ')) {
            sendProgress(null, null, line, 'mkbrr');
          }
        };
        await runMkbrrCreate({
          mkbrrPath,
          targetPath,
          announce,
          outputPath,
          isPrivate,
          mkbrrWorkers,
          onLine: handleMkbrrLine
        });
        generator = 'mkbrr';
        sendProgress(0.99, 'writing');
        const stats = await fs.stat(outputPath);
        if (stats.size > MAX_TORRENT_SIZE) {
          warning = 'Il file .torrent supera 2MB. Aumenta la piece size.';
        }
        sendProgress(1, 'done');
        return {
          ok: true,
          outputPath,
          pieceLength: null,
          warning,
          generator
        };
      } catch {
        generator = 'node';
        sendProgress(null, 'hashing', 'mkbrr non disponibile, uso Node.', 'node');
      }
    }

    for (let attempt = 0; attempt < 6; attempt += 1) {
      sendProgress(0, 'hashing');
      const options = {
        announce: [announce],
        private: isPrivate,
        name: path.basename(targetPath),
        createdBy: 'SHRI-Tools',
        pad: false,
        onProgress: (progress) => {
          const normalized = Math.max(0, Math.min(1, Number(progress) || 0));
          const clamped = normalized >= 1 ? 0.98 : normalized;
          sendProgress(clamped, 'hashing');
        }
      };
      if (pieceLength) {
        options.pieceLength = pieceLength;
      }
      torrent = await createTorrentBuffer(targetPath, options);
      sendProgress(0.99, 'encoding');

      if (!torrent || torrent.length <= MAX_TORRENT_SIZE || pieceLength >= MAX_PIECE_LENGTH) {
        break;
      }
      pieceLength = pieceLength ? Math.min(pieceLength * 2, MAX_PIECE_LENGTH) : MIN_PIECE_LENGTH;
    }

    if (torrent && torrent.length > MAX_TORRENT_SIZE) {
      warning = 'Il file .torrent supera 2MB. Aumenta la piece size.';
    }

    if (!torrent) {
      return { ok: false, error: 'Impossibile generare il torrent.' };
    }

    sendProgress(0.99, 'writing');
    await fs.writeFile(outputPath, torrent);
    sendProgress(1, 'done');
    return {
      ok: true,
      outputPath,
      pieceLength,
      warning,
      generator
    };
  } catch (error) {
    return { ok: false, error: String(error) };
  }
});

ipcMain.handle('unit3d-upload', async (_event, payload) => {
  try {
    const result = await uploadUnit3dTorrent(payload || {});
    if (result.ok) {
      const message = result.data?.message || 'Upload completato.';
      return {
        ok: true,
        message,
        data: result.data || null,
        raw: result.raw || '',
        status: result.status || 0
      };
    }
    return {
      ok: false,
      error: result.error || 'Errore upload.',
      details: result.details || '',
      raw: result.raw || '',
      status: result.status || 0
    };
  } catch (error) {
    return { ok: false, error: error?.message || 'Errore upload.' };
  }
});

ipcMain.handle('unit3d-fetch-torrent', async (_event, payload) => {
  try {
    const result = await fetchUnit3dTorrent(payload || {});
    if (result.ok) {
      return {
        ok: true,
        status: result.status || 0,
        data: result.data || null,
        raw: result.raw || ''
      };
    }
    return {
      ok: false,
      status: result.status || 0,
      error: result.error || 'Errore fetch torrent.',
      raw: result.raw || ''
    };
  } catch (error) {
    return { ok: false, error: error?.message || 'Errore fetch torrent.' };
  }
});

ipcMain.handle('unit3d-search-duplicates', async (_event, payload) => {
  try {
    const result = await searchUnit3dDuplicates(payload || {});
    if (result.ok) {
      return {
        ok: true,
        status: result.status || 0,
        data: result.data || null,
        raw: result.raw || ''
      };
    }
    return {
      ok: false,
      status: result.status || 0,
      error: result.error || 'Errore verifica duplicati.',
      raw: result.raw || ''
    };
  } catch (error) {
    return { ok: false, error: error?.message || 'Errore verifica duplicati.' };
  }
});

ipcMain.handle('unit3d-download-torrent', async (_event, payload) => {
  try {
    const result = await downloadUnit3dTorrent(payload || {});
    if (result.ok) {
      return {
        ok: true,
        outputPath: result.outputPath || '',
        status: result.status || 0
      };
    }
    return {
      ok: false,
      error: result.error || 'Errore download.',
      status: result.status || 0
    };
  } catch (error) {
    return { ok: false, error: error?.message || 'Errore download.' };
  }
});

ipcMain.handle('qbit-add-torrent', async (_event, payload) => {
  try {
    const result = await addQbittorrentTorrent(payload || {});
    if (result.ok) {
      return { ok: true, message: result.message || 'Ok.' };
    }
    return { ok: false, error: result.error || 'Errore qBittorrent.' };
  } catch (error) {
    return { ok: false, error: error?.message || 'Errore qBittorrent.' };
  }
});

ipcMain.handle('qbit-test', async (_event, payload) => {
  try {
    const result = await testQbittorrentConnection(payload || {});
    if (result.ok) {
      return { ok: true, version: result.version || '' };
    }
    return { ok: false, error: result.error || 'Errore qBittorrent.' };
  } catch (error) {
    return { ok: false, error: error?.message || 'Errore qBittorrent.' };
  }
});

ipcMain.handle('transmission-add-torrent', async (_event, payload) => {
  try {
    const result = await addTransmissionTorrent(payload || {});
    if (result.ok) {
      return { ok: true, message: result.message || 'Ok.' };
    }
    return { ok: false, error: result.error || 'Errore Transmission.' };
  } catch (error) {
    return { ok: false, error: error?.message || 'Errore Transmission.' };
  }
});

ipcMain.handle('transmission-test', async (_event, payload) => {
  try {
    const result = await testTransmissionConnection(payload || {});
    if (result.ok) {
      return { ok: true, version: result.version || '' };
    }
    return { ok: false, error: result.error || 'Errore Transmission.' };
  } catch (error) {
    return { ok: false, error: error?.message || 'Errore Transmission.' };
  }
});

