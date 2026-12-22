'use strict';

// Caricamento immagini su imgBB e PTScreens.
const fs = require('fs/promises');

const HOSTS = ['imgbb', 'ptscreens'];
const TIMEOUT_MS = 60000;
const TINY_GIF = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

async function verifyImgbbKey(apiKey) {
  const form = new FormData();
  form.append('image', TINY_GIF);
  const url = `https://api.imgbb.com/1/upload?key=${encodeURIComponent(apiKey)}`;
  const response = await fetch(url, { method: 'POST', body: form, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.success) {
    const message = data?.error?.message || `HTTP ${response.status}`;
    throw new Error(message);
  }
}

async function verifyPtscreensKey(apiKey) {
  const form = new FormData();
  form.append('source', TINY_GIF);
  const response = await fetch('https://ptscreens.com/api/1/upload', {
    method: 'POST',
    headers: { 'X-API-Key': apiKey },
    body: form,
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  const data = await response.json().catch(() => null);
  const statusCode = data?.status_code || data?.success?.code || response.status;
  if (!response.ok || String(statusCode) !== '200') {
    const message = data?.status_txt || data?.error || `HTTP ${response.status}`;
    throw new Error(message);
  }
}

async function uploadToImgbb(filePath, apiKey) {
  if (!apiKey) {
    throw new Error('Chiave imgBB mancante.');
  }
  const buffer = await fs.readFile(filePath);
  const base64 = buffer.toString('base64');
  const form = new FormData();
  form.append('image', base64);
  const url = `https://api.imgbb.com/1/upload?key=${encodeURIComponent(apiKey)}`;
  const response = await fetch(url, { method: 'POST', body: form, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.success) {
    const message = data?.error?.message || `HTTP ${response.status}`;
    throw new Error(message);
  }
  return {
    displayUrl: data?.data?.display_url || data?.data?.url,
    viewerUrl: data?.data?.url_viewer || '',
    rawUrl: data?.data?.image?.url || data?.data?.url
  };
}

async function uploadToPtscreens(filePath, apiKey) {
  if (!apiKey) {
    throw new Error('Chiave PTScreens mancante.');
  }
  const buffer = await fs.readFile(filePath);
  const base64 = buffer.toString('base64');
  const form = new FormData();
  form.append('source', base64);
  const response = await fetch('https://ptscreens.com/api/1/upload', {
    method: 'POST',
    headers: { 'X-API-Key': apiKey },
    body: form,
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  const data = await response.json().catch(() => null);
  const statusCode = data?.status_code || data?.success?.code || response.status;
  if (!response.ok || String(statusCode) !== '200') {
    const message = data?.status_txt || data?.error || `HTTP ${response.status}`;
    throw new Error(message);
  }
  const image = data?.image || {};
  return {
    displayUrl: image.display_url || image.url_frame || image.url,
    viewerUrl: image.url_viewer || '',
    rawUrl: image.url || image.display_url
  };
}

// Un solo host per volta: il passaggio a quello di riserva lo decide l'utente.
async function uploadImage(filePath, host, getSecret) {
  try {
    const result =
      host === 'imgbb'
        ? await uploadToImgbb(filePath, getSecret('imgbbKey'))
        : await uploadToPtscreens(filePath, getSecret('ptscreensKey'));
    return {
      ok: true,
      host,
      displayUrl: result.displayUrl || '',
      viewerUrl: result.viewerUrl || '',
      rawUrl: result.rawUrl || '',
      error: ''
    };
  } catch (error) {
    return { ok: false, host, displayUrl: '', viewerUrl: '', rawUrl: '', error: `${host}: ${error.message}` };
  }
}

// La verifica carica un'immagine di un pixel: gli host non offrono altro modo.
const verifyImageHostKey = { imgbb: verifyImgbbKey, ptscreens: verifyPtscreensKey };

module.exports = { HOSTS, uploadImage, verifyImageHostKey };
