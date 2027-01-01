'use strict';

// Una release è Scene se il suo nome esatto è registrato su srrDB o su predb.net.
// Il confronto non è mai per somiglianza: un nome simile può essere di un altro gruppo.
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { publishCache, trackedFetch } = require('./outbound');

const SRRDB_API = 'https://api.srrdb.com/v1';
const SRRDB_FILES = 'https://www.srrdb.com/download/file';
const PREDB_API = 'https://api.predb.net';
const TIMEOUT_MS = 15000;
const MAX_NFO_BYTES = 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
// Una release appena uscita può comparire dopo; una su srrDB non cambia più.
const KEEP_MS = { srrdb: 30 * DAY_MS, predb: DAY_MS, none: DAY_MS };
const VIDEO_EXTENSION = /\.(mkv|mp4|avi|m2ts|ts|wmv|mpe?g|m4v|mov|iso)$/i;
const RELEASE_NAME = /^[\w.()+]+(?:-[\w.()+]+)*-[A-Za-z0-9_]+$/;

// Nome da cercare, oppure '' se non ha la forma Titolo.Dati-GRUPPO.
function releaseNameOf(base, isDisc = false) {
  const name = (isDisc ? base : base.replace(VIDEO_EXTENSION, '')).trim().replace(/\s+/g, '.');
  return RELEASE_NAME.test(name) && !/-nogr(ou)?p$/i.test(name) ? name : '';
}

async function request(url) {
  const response = await trackedFetch(url, {
    headers: { 'User-Agent': 'SHRI-Web-Tools' },
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  if (!response.ok) {
    throw new Error(`${new URL(url).host} ha risposto ${response.status}`);
  }
  return response;
}

const requestJson = async (url) => (await request(url)).json();

function sameName(items, name) {
  const wanted = name.toLowerCase();
  return (Array.isArray(items) ? items : []).find((item) => String(item?.release).toLowerCase() === wanted);
}

async function searchSrrdb(name) {
  const data = await requestJson(`${SRRDB_API}/search/r:${encodeURIComponent(name)}`);
  const found = sameName(data.results, name);
  if (!found) {
    return null;
  }
  const imdb = String(found.imdbId || '').replace(/\D/g, '');
  return { source: 'srrdb', name: found.release, imdb: Number(imdb) ? `tt${imdb.padStart(7, '0')}` : '', hasNfo: found.hasNFO === 'yes' };
}

async function searchPredb(name) {
  const data = await requestJson(`${PREDB_API}/?release=${encodeURIComponent(name)}`);
  const found = sameName(data.data, name);
  return found ? { source: 'predb', name: found.release, imdb: '', hasNfo: false } : null;
}

// Il primo archivio che conosce il nome. "Non trovata" vale solo se hanno risposto tutti.
async function search(name) {
  let failure = null;
  for (const lookup of [searchSrrdb, searchPredb]) {
    try {
      const found = await lookup(name);
      if (found) {
        return found;
      }
    } catch (error) {
      failure ||= error;
    }
  }
  if (failure) {
    throw failure;
  }
  return { source: 'none' };
}

async function cachedSearch(name, cacheDir) {
  const key = createHash('sha256').update(name.toLowerCase()).digest('hex').slice(0, 32);
  const file = path.join(cacheDir, 'releases', `${key}.json`);
  try {
    const { time, result } = JSON.parse(await fs.readFile(file, 'utf8'));
    if (Date.now() - time < KEEP_MS[result.source]) {
      publishCache(true);
      return result;
    }
  } catch {
    // Assente o illeggibile: si cerca di nuovo.
  }
  publishCache(false);
  const result = await search(name);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify({ time: Date.now(), result }));
  return result;
}

async function fetchNfo(name, cacheDir) {
  const file = path.join(cacheDir, 'nfo', `${name}.nfo`);
  if ((await fs.stat(file).catch(() => null))?.size) {
    return file;
  }
  const { nfo } = await requestJson(`${SRRDB_API}/nfo/${encodeURIComponent(name)}`);
  const remoteName = Array.isArray(nfo) ? nfo.find((item) => /\.nfo$/i.test(item)) : '';
  if (!remoteName) {
    return '';
  }
  // L'indirizzo si compone qui: quello nella risposta non viene seguito.
  const response = await request(`${SRRDB_FILES}/${encodeURIComponent(name)}/${remoteName.split('/').map(encodeURIComponent).join('/')}`);
  const content = Buffer.from(await response.arrayBuffer());
  if (!content.length || content.length > MAX_NFO_BYTES || /^\s*<(!doctype|html)/i.test(content.subarray(0, 100).toString('latin1'))) {
    return '';
  }
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
  return file;
}

async function lookupScene({ base, isDisc, cacheDir }) {
  const name = releaseNameOf(base, isDisc);
  if (!name) {
    return { ok: true, scene: false };
  }
  let found;
  try {
    found = await cachedSearch(name, cacheDir);
  } catch (error) {
    return { ok: false, scene: false, error: `Verifica Scene non riuscita: ${error.message}` };
  }
  if (found.source === 'none') {
    return { ok: true, scene: false };
  }
  // Senza NFO la release resta riconosciuta.
  const nfoPath = found.hasNfo ? await fetchNfo(found.name, cacheDir).catch(() => '') : '';
  return { ok: true, scene: true, sceneName: found.name, source: found.source, imdb: found.imdb, nfoPath };
}

module.exports = { lookupScene, releaseNameOf };
