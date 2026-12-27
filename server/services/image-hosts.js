'use strict';

// Caricamento delle immagini: ogni host dichiara come si carica e come si verifica la chiave.
const fs = require('fs/promises');
const path = require('path');

const TIMEOUT_MS = 60000;
const TINY_GIF = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const IMGBOX = 'https://imgbox.com';

async function send(url, options, readError) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const data = await response.json().catch(() => null);
  const error = readError(data, response);
  if (!response.ok || error) {
    throw new Error(error || `HTTP ${response.status}`);
  }
  return data || {};
}

const post = (body, headers) => ({ method: 'POST', body, headers });

function formWith(fields) {
  const form = new FormData();
  Object.entries(fields).forEach(([name, value]) => (Array.isArray(value) ? form.append(name, ...value) : form.append(name, value)));
  return form;
}

const isPng = (image) => image.subarray(1, 4).toString() === 'PNG';

function asFile(image, name) {
  return [new Blob([image], { type: isPng(image) ? 'image/png' : /\.gif$/i.test(name) ? 'image/gif' : 'image/jpeg' }), name];
}

const imgbb = {
  label: 'imgBB',
  secret: 'imgbbKey',
  async upload(image, name, apiKey) {
    const data = await send(
      `https://api.imgbb.com/1/upload?key=${encodeURIComponent(apiKey)}`,
      post(formWith({ image: image.toString('base64') })),
      (reply) => (reply?.success ? '' : reply?.error?.message || 'risposta non valida')
    );
    const { url, display_url: display, url_viewer: viewer, image: original } = data.data || {};
    return { displayUrl: display || url, viewerUrl: viewer, rawUrl: original?.url || url };
  }
};

const ptscreens = {
  label: 'PTScreens',
  secret: 'ptscreensKey',
  async upload(image, name, apiKey) {
    const { image: result = {} } = await send(
      'https://ptscreens.com/api/1/upload',
      post(formWith({ source: image.toString('base64') }), { 'X-API-Key': apiKey }),
      (reply, response) => {
        const code = reply?.status_code || reply?.success?.code || response.status;
        const detail = typeof reply?.error === 'string' ? reply.error : reply?.error?.message;
        return String(code) === '200' ? '' : reply?.status_txt || detail || `HTTP ${response.status}`;
      }
    );
    return { displayUrl: result.display_url || result.url_frame || result.url, viewerUrl: result.url_viewer, rawUrl: result.url || result.display_url };
  }
};

const onlyimage = {
  label: 'OnlyImage',
  secret: 'onlyimageKey',
  async upload(image, name, apiKey) {
    const data = await send(
      'https://onlyimage.org/api/files',
      post(formWith({ file: asFile(image, name) }), { 'X-API-Key': apiKey, accept: 'application/json' }),
      (reply, response) => {
        const detail = [reply?.error, reply?.error?.message, reply?.message].find((value) => typeof value === 'string' && value);
        return response.ok && reply ? '' : detail || `HTTP ${response.status}`;
      }
    );
    const original = data.file?.url;
    return { displayUrl: data.display?.url || original, viewerUrl: data.url_viewer, rawUrl: original || data.display?.url };
  }
};

// imgbox non ha chiavi: si apre una galleria come dal sito e si carica lì.
const imgbox = {
  label: 'imgbox',
  secret: '',
  maxBytes: 10 * 1024 * 1024,
  async open() {
    const page = await fetch(`${IMGBOX}/`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const tag = (await page.text()).match(/<meta\b[^>]*\bname="csrf-token"[^>]*>/i)?.[0] || '';
    const csrf = tag.match(/\bcontent="([^"]+)"/i)?.[1];
    if (!page.ok || !csrf) {
      throw new Error(page.ok ? 'pagina non riconosciuta' : `HTTP ${page.status}`);
    }
    const cookie = page.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
    const headers = { 'X-CSRF-Token': csrf, ...(cookie && { cookie }) };
    const body = new URLSearchParams({ gallery: 'true', gallery_title: '', comments_enabled: '0' });
    const gallery = await send(`${IMGBOX}/ajax/token/generate`, post(body, headers), (reply) => (reply?.token_id ? '' : 'galleria non creata'));
    return { headers, gallery };
  },
  async upload(image, name, apiKey, { headers, gallery }) {
    const { token_id, token_secret, gallery_id = 'null', gallery_secret = 'null' } = gallery;
    const form = formWith({
      token_id, token_secret, gallery_id, gallery_secret,
      content_type: '1', thumbnail_size: '800r', comments_enabled: '0',
      'files[]': asFile(image, name)
    });
    const { files } = await send(`${IMGBOX}/upload/process`, post(form, headers), (reply, response) =>
      reply?.files?.[0]?.original_url ? '' : response.status === 413 ? 'immagine troppo grande' : reply?.files?.[0]?.error || 'risposta non valida');
    return { displayUrl: files[0].thumbnail_url || files[0].original_url, viewerUrl: files[0].url, rawUrl: files[0].original_url };
  }
};

const IMAGE_HOSTS = { ptscreens, imgbb, onlyimage, imgbox };
const HOSTS = Object.keys(IMAGE_HOSTS);

// "ptscreens, imgbox": solo host noti, ognuno una volta sola, in ordine di priorità.
function parseHosts(value) {
  const names = String(value || '').split(',').map((name) => name.trim());
  return [...new Set(names)].filter((name) => HOSTS.includes(name));
}

// `sessions` conserva le gallerie aperte: una sola per serie di immagini.
async function uploadImage(filePath, host, getSecret, sessions = new Map()) {
  const { label, secret, maxBytes, open, upload } = IMAGE_HOSTS[host];
  const result = { ok: false, host, displayUrl: '', viewerUrl: '', rawUrl: '', error: '' };
  try {
    const apiKey = secret ? getSecret(secret) : '';
    if (secret && !apiKey) {
      throw new Error('chiave API mancante');
    }
    const image = await fs.readFile(filePath);
    if (maxBytes && image.length > maxBytes) {
      throw new Error(`immagine di ${(image.length / 1048576).toFixed(1)} MB, il massimo è ${maxBytes / 1048576} MB`);
    }
    if (open && !sessions.has(host)) {
      sessions.set(host, open());
    }
    const urls = await upload(image, path.basename(filePath), apiKey, await sessions.get(host));
    if (!urls.displayUrl) {
      throw new Error('indirizzo dell’immagine assente nella risposta');
    }
    return { ...result, ok: true, displayUrl: urls.displayUrl, viewerUrl: urls.viewerUrl || '', rawUrl: urls.rawUrl || '' };
  } catch (error) {
    const reason = error.name === 'TimeoutError' ? 'non risponde' : error.message;
    return { ...result, error: `${label}: ${reason}` };
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Esegue `work` su tutti gli elementi, al massimo `limit` per volta e distanziando le partenze.
async function runPool(items, limit, work, delayMs = 0) {
  let next = 0;
  let startAt = 0;
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      const wait = startAt - Date.now();
      startAt = Math.max(startAt, Date.now()) + delayMs;
      if (wait > 0) {
        await sleep(wait);
      }
      await work(item);
    }
  }));
}

// Prova gli host in ordine. Passa al successivo, per le sole immagini mancanti,
// finché non ne sono riuscite almeno `minimum`. Le immagini sono { filePath, menu }.
async function uploadImages(images, { hosts, getSecret, concurrency, delayMs, minimum, upload = uploadImage, onUploaded = () => {} }) {
  const results = images.map((image) => ({ ...image, ok: false, error: 'Nessun host immagini configurato.' }));
  const sessions = new Map();
  for (const host of hosts) {
    const missing = results.map((image, index) => ({ image, index })).filter(({ image }) => !image.ok);
    await runPool(missing, concurrency || 3, async ({ image, index }) => {
      const uploaded = await upload(image.filePath, host, getSecret, sessions);
      const error = [host === hosts[0] ? '' : image.error, uploaded.error].filter(Boolean).join(' · ');
      results[index] = { ...images[index], ...uploaded, error: uploaded.ok ? '' : error };
      onUploaded(results[index], results.filter(({ ok }) => ok).length);
    }, delayMs);
    const shots = results.filter(({ menu }) => !menu);
    if (shots.filter(({ ok }) => ok).length >= Math.min(minimum, shots.length)) {
      break;
    }
  }
  return results;
}

// La verifica carica un'immagine di un pixel: gli host non offrono altro modo.
const verifyImageHostKey = Object.fromEntries(
  HOSTS.filter((host) => IMAGE_HOSTS[host].secret).map((host) => [
    host,
    async (apiKey) => { await IMAGE_HOSTS[host].upload(Buffer.from(TINY_GIF, 'base64'), 'verifica.gif', apiKey); }
  ])
);

module.exports = { HOSTS, parseHosts, runPool, uploadImage, uploadImages, verifyImageHostKey };
