'use strict';

// Invio dei .torrent a qBittorrent o Transmission, anche su un altro server.
// Indirizzi e credenziali vengono dalle impostazioni, mai dalla richiesta.
const fs = require('fs/promises');
const http = require('http');
const https = require('https');
const path = require('path');
const { AppError } = require('../errors');
const { SECRET_PLACEHOLDER } = require('../settings');
const { getQbitSeedingParameterName } = require('./qbittorrent-api');

const TIMEOUT_MS = 30000;

// http nativo: permette i certificati self-signed quando l'utente li autorizza.
async function request(url, { method = 'GET', headers = {}, body, allowInsecure = false, name = 'Il client', timeout = TIMEOUT_MS } = {}) {
  let payload = body;
  const allHeaders = { ...headers };
  if (body instanceof FormData) {
    const encoded = new Response(body);
    allHeaders['content-type'] = encoded.headers.get('content-type');
    payload = Buffer.from(await encoded.arrayBuffer());
  }
  if (payload) {
    allHeaders['content-length'] = Buffer.byteLength(payload);
  }
  return new Promise((resolve, reject) => {
    const req = (url.startsWith('https:') ? https : http).request(
      url,
      { method, headers: allHeaders, rejectUnauthorized: !allowInsecure, signal: AbortSignal.timeout(timeout) },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
      }
    );
    req.on('error', (error) =>
      reject(new Error(error.name === 'TimeoutError' || error.cause?.name === 'TimeoutError' ? `${name} non ha risposto in tempo.` : `${name} non è raggiungibile: ${error.code || error.message}`))
    );
    req.end(payload);
  });
}

function httpError({ body, status }) {
  if (/<html|<!doctype/i.test(body)) {
    return new Error(`HTTP ${status}: risposta HTML (verifica host e porta)`);
  }
  const text = body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return new Error(text ? text.slice(0, 200) : `HTTP ${status}`);
}

function buildBaseUrl(host, port, useHttps) {
  const trimmed = String(host || '').trim().replace(/\/+$/, '');
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `${useHttps ? 'https' : 'http'}://${trimmed}`;
  const full = port && !/:\d+(\/|$)/.test(withProtocol.replace(/^https?:/i, '')) ? withProtocol.replace(/^(https?:\/\/[^/]+)/i, `$1:${port}`) : withProtocol;
  if (!trimmed || !URL.canParse(full)) {
    throw new AppError(400, 'Indirizzo non valido.');
  }
  return full;
}

// ── qBittorrent ─────────────────────────────────────────────────────────────

async function qbitLogin({ baseUrl, username, password, allowInsecure }) {
  if (!username || !password) {
    throw new AppError(400, 'Credenziali qBittorrent mancanti.');
  }
  const origin = { referer: baseUrl, origin: new URL(baseUrl).origin };
  const response = await request(`${baseUrl}/api/v2/auth/login`, {
    method: 'POST',
    headers: { ...origin, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username, password }).toString(),
    allowInsecure
  });
  if (response.status === 403) {
    throw new Error('IP bannato per troppi tentativi falliti.');
  }
  // qBittorrent 5.2+ risponde 204 senza testo, le versioni precedenti 200 "Ok.".
  if (response.status !== 204 && !(response.status === 200 && /ok/i.test(response.body))) {
    throw /^fails/i.test(response.body.trim()) ? new Error('Username o password errati.') : httpError(response);
  }
  const cookie = (response.headers['set-cookie'] || []).join(';').match(/(?:QBT_)?SID(?:_\d+)?=[^;]+/i)?.[0];
  if (!cookie) {
    throw new Error('Cookie SID non trovato.');
  }
  return (url, options = {}) =>
    request(`${baseUrl}${url}`, { ...options, headers: { ...origin, cookie }, allowInsecure });
}

async function qbitAdd(connection, { torrent, fileName, savePath, category, tag, paused, skipChecking }) {
  const call = await qbitLogin(connection);
  const form = new FormData();
  form.append('torrents', new Blob([torrent], { type: 'application/x-bittorrent' }), fileName);
  form.append('savepath', savePath);
  // Con la gestione automatica qBittorrent ignorerebbe il percorso indicato.
  form.append('autoTMM', 'false');
  if (category) {
    form.append('category', category);
  }
  if (tag) {
    form.append('tags', tag);
  }
  if (paused) {
    form.append('paused', 'true');
    form.append('stopped', 'true'); // nome usato da qBittorrent 5
  }
  if (skipChecking) {
    const response = await call('/api/v2/app/webapiVersion');
    if (response.status !== 200) {
      throw httpError(response);
    }
    form.append(getQbitSeedingParameterName(response.body), 'true');
  }
  const response = await call('/api/v2/torrents/add', { method: 'POST', body: form });
  const text = response.body.trim();
  if (response.status !== 204 && response.status !== 200) {
    throw httpError(response);
  }
  if (/^fails/i.test(text) || /"failure_count"\s*:\s*[1-9]/.test(text)) {
    throw new Error('qBittorrent non ha aggiunto il torrent: potrebbe essere già presente.');
  }
  return { ok: true, message: 'Torrent aggiunto con successo.' };
}

async function qbitVersion(connection) {
  const response = await (await qbitLogin(connection))('/api/v2/app/version');
  if (response.status !== 200) {
    throw httpError(response);
  }
  return response.body.trim().replace(/^v/i, '');
}

// ── Transmission ────────────────────────────────────────────────────────────

function transmissionUrl(baseUrl) {
  if (/\/transmission\/rpc$/i.test(baseUrl)) {
    return baseUrl;
  }
  return /\/transmission$/i.test(baseUrl) ? `${baseUrl}/rpc` : `${baseUrl}/transmission/rpc`;
}

async function transmissionCall({ baseUrl, username, password }, method, args) {
  const headers = { 'content-type': 'application/json' };
  if (username || password) {
    headers.authorization = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
  }
  const send = () =>
    request(transmissionUrl(baseUrl), { method: 'POST', headers, body: JSON.stringify({ method, arguments: args }) });
  let response = await send();
  const sessionId = response.headers['x-transmission-session-id'];
  if (response.status === 409 && sessionId) {
    headers['x-transmission-session-id'] = sessionId;
    response = await send();
  }
  if (response.status !== 200) {
    throw response.status === 401 ? new Error('Username o password errati.') : httpError(response);
  }
  const data = JSON.parse(response.body);
  if (data.result !== 'success') {
    throw new Error(data.result || 'Risposta non valida.');
  }
  return data.arguments || {};
}

async function transmissionAdd(connection, { torrent, savePath, paused }) {
  const result = await transmissionCall(connection, 'torrent-add', {
    metainfo: torrent.toString('base64'),
    'download-dir': savePath,
    paused
  });
  return { ok: true, message: result['torrent-duplicate'] ? 'Torrent già presente nel client.' : 'Torrent aggiunto con successo.' };
}

// ── Servizio ────────────────────────────────────────────────────────────────

function createTorrentClients({ settings, jobs }) {
  function connection(client, values) {
    const prefix = client === 'transmission' ? 'transmission' : 'qbit';
    return {
      baseUrl: buildBaseUrl(values[`${prefix}Host`], values[`${prefix}Port`], values[`${prefix}Https`]),
      username: values[`${prefix}Username`],
      password: values[`${prefix}Password`],
      allowInsecure: client !== 'transmission' && values.qbitAllowSelfSigned === true
    };
  }

  const soft = (promise) =>
    promise.catch((error) => {
      if (error instanceof AppError) {
        throw error;
      }
      return { ok: false, error: error.message };
    });

  // Prova i valori del modulo, anche non ancora salvati.
  async function test({ client, host, port, https: useHttps, username, password, allowInsecure }) {
    const isTransmission = client === 'transmission';
    const stored = settings.getSecret(isTransmission ? 'transmissionPassword' : 'qbitPassword');
    const target = {
      baseUrl: buildBaseUrl(host, port, useHttps === true),
      username: String(username || ''),
      password: password === SECRET_PLACEHOLDER ? stored : String(password || ''),
      allowInsecure: allowInsecure === true
    };
    return soft(
      isTransmission
        ? transmissionCall(target, 'session-get').then(({ version }) => ({ ok: true, version: String(version || '') }))
        : qbitVersion(target).then((version) => ({ ok: true, version }))
    );
  }

  async function add({ torrentPath, savePath, category, tag }) {
    if (typeof savePath !== 'string' || !savePath.trim()) {
      throw new AppError(400, 'Percorso dati non valido.');
    }
    const file = await jobs.resolveTorrent(torrentPath);
    const values = settings.getPublic();
    const isTransmission = values.torrentClient === 'transmission';
    const target = {
      ...connection(values.torrentClient, values),
      password: settings.getSecret(isTransmission ? 'transmissionPassword' : 'qbitPassword')
    };
    const torrent = await fs.readFile(file).catch(() => {
      throw new AppError(404, 'File .torrent non trovato: scaricalo di nuovo dal tracker.');
    });
    const common = { torrent, fileName: path.basename(file), savePath: savePath.trim() };
    return soft(
      isTransmission
        ? transmissionAdd(target, { ...common, paused: values.transmissionAutoStart === false })
        : qbitAdd(target, {
            ...common,
            category: String(category || ''),
            tag: String(tag || '').trim().slice(0, 200),
            paused: values.qbitAutoStart === false,
            skipChecking: values.qbitSkipChecking !== false
          })
    );
  }

  return { test, add };
}

module.exports = { buildBaseUrl, createTorrentClients, request };
