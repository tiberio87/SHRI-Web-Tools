'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { createApp } = require('../server/app');
const { createSettings, SECRET_PLACEHOLDER } = require('../server/settings');
const { createTasks } = require('../server/tasks');
const { tempDir, write, tree } = require('./helpers/temp');

const PASSWORD = 'password-di-test';
const quiet = { info() {}, warn() {}, error() {} };

async function start(t) {
  const root = tempDir(t);
  const dataDir = path.join(path.dirname(root), 'data');
  fs.mkdirSync(dataDir);
  const outputDir = path.join(dataDir, 'jobs');
  const app = createApp(
    { username: 'admin', password: PASSWORD, roots: [root], dataDir, outputDir, trustProxy: false, secretKey: '', tools: { mkvmerge: '/manca', mkvpropedit: '/manca', ffmpeg: '', ffprobe: '', bdinfo: '' } },
    { log: quiet }
  );
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const request = (method, url, body, headers = {}) =>
    fetch(base + url, {
      method,
      redirect: 'manual',
      headers: { Origin: base, Cookie: cookie, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  const login = async (password = PASSWORD, username = 'admin') => {
    const response = await request('POST', '/api/login', { username, password });
    if (response.ok) {
      cookie = response.headers.get('set-cookie').split(';')[0];
    }
    return response;
  };
  return { root, dataDir, request, login, setCookie: (value) => { cookie = value; }, getCookie: () => cookie };
}

test('senza login si vede solo la pagina di accesso', async (t) => {
  const { request } = await start(t);
  for (const url of ['/', '/index.html', '/renderer.js', '/renderer/rename.js', '/services.json', '/style.css']) {
    const response = await request('GET', url);
    assert.equal(response.status, 302, url);
    assert.equal(response.headers.get('location'), '/login');
  }
  for (const [method, url] of [['GET', '/api/settings'], ['GET', '/api/files'], ['GET', '/api/events'], ['POST', '/api/rename/apply'], ['POST', '/api/mkv/run'], ['POST', '/api/metadata'], ['POST', '/api/metadata/search'], ['POST', '/api/keys/verify'], ['POST', '/api/screens/generate'], ['POST', '/api/jobs/read'], ['GET', '/api/tasks/x'], ['POST', '/api/tracker/upload'], ['POST', '/api/torrents/create'], ['POST', '/api/client/add'], ['POST', '/api/arr/import'], ['POST', '/api/arr/ids'], ['GET', '/api/jobs/torrent?path=x'], ['GET', '/api/uploads'], ['GET', '/api/stats'], ['POST', '/api/stats/reset'], ['POST', '/api/ids'], ['POST', '/api/ids/save'], ['POST', '/api/notifications/test'], ['GET', '/api/schedule'], ['POST', '/api/schedule'], ['POST', '/api/schedule/run'], ['GET', '/api/inesistente']]) {
    assert.equal((await request(method, url, method === 'POST' ? {} : undefined)).status, 401, url);
  }
  assert.equal((await request('GET', '/login')).status, 200);
  assert.equal((await request('GET', '/healthz')).status, 200);
});

test('interfaccia: ogni versione ha indirizzi propri, la pagina non resta in cache', async (t) => {
  const { request, login } = await start(t);
  const loginPage = await request('GET', '/login');
  const script = /src="(\/static\/[0-9a-f]{16}\/login\.js)"/.exec(await loginPage.text())[1];
  assert.equal((await request('GET', script)).status, 200, 'la pagina di accesso funziona senza sessione');
  const base = script.replace('login.js', '');
  assert.equal((await request('GET', `${base}renderer.js`)).status, 302);
  await login();
  const page = await request('GET', '/');
  assert.equal(page.headers.get('cache-control'), 'no-store');
  const html = await page.text();
  const local = [...html.matchAll(/<(?:link|script)[^>]+(?:href|src)="(?!https:)([^"]+)"/g)].map((match) => match[1]).filter((url) => url !== 'icon.png');
  assert.equal(local.length, 4);
  for (const url of [...local, `${base}renderer/rename.js`]) {
    assert.ok(url.startsWith(base), url);
    const response = await request('GET', url);
    assert.equal(response.status, 200, url);
    assert.match(response.headers.get('cache-control'), /immutable/);
  }
  assert.equal((await request('GET', '/renderer.js')).headers.get('cache-control'), 'no-cache');
  // Durante un aggiornamento il server non deve dare file suoi per un'altra versione.
  const other = await request('GET', '/static/0000000000000000/renderer.js');
  assert.equal(other.status, 404);
  assert.equal(other.headers.get('cache-control'), 'no-store');
});

test('login, cookie protetto e logout', async (t) => {
  const { request, login, getCookie, setCookie } = await start(t);
  assert.equal((await login('sbagliata')).status, 401);
  assert.equal((await login(PASSWORD, 'altro')).status, 401);
  const response = await login();
  assert.match(response.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  assert.equal((await request('GET', '/')).status, 200);
  assert.equal((await request('GET', '/api/session')).status, 200);
  const old = getCookie();
  await request('POST', '/api/logout', {});
  setCookie(old);
  assert.equal((await request('GET', '/api/session')).status, 401);
});

test('troppi tentativi bloccano anche la password giusta', async (t) => {
  const { login } = await start(t);
  const attempts = await Promise.all(Array.from({ length: 12 }, () => login('sbagliata')));
  assert.equal(attempts.filter((response) => response.status === 429).length, 2);
  assert.equal((await login()).status, 429);
});

test('rifiuta scritture da altri siti o non JSON', async (t) => {
  const { request, login } = await start(t);
  await login();
  const status = async (headers) => (await request('POST', '/api/rename/preview', {}, headers)).status;
  assert.equal(await status({ Origin: 'https://altro.example' }), 403);
  assert.equal(await status({ Origin: 'null' }), 403);
  assert.equal(await status({ 'Sec-Fetch-Site': 'cross-site' }), 403);
  assert.equal(await status({ 'Content-Type': 'text/plain' }), 415);
});

test('i segreti non tornano mai al browser e sono cifrati su disco', async (t) => {
  const { request, login, dataDir } = await start(t);
  await login();
  const put = async (body) => (await request('PUT', '/api/settings', body)).json();
  const saved = await put({ tmdbKey: 'chiave-segreta', tagList: 'GRP' });
  assert.equal(saved.settings.tmdbKey, SECRET_PLACEHOLDER);
  assert.equal(saved.settings.omdbKey, '');
  const text = await (await request('GET', '/api/settings')).text();
  assert.doesNotMatch(text, /chiave-segreta/);
  for (const name of ['secrets.json', 'settings.json']) {
    const file = path.join(dataDir, name);
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /chiave-segreta/);
    assert.equal(fs.statSync(file).mode & 0o077, 0);
  }

  const reread = () => createSettings({ dataDir, secretKey: '', log: quiet });
  await put({ tmdbKey: SECRET_PLACEHOLDER, tagList: 'ALTRO' });
  assert.equal(reread().getSecret('tmdbKey'), 'chiave-segreta');
  assert.equal((await put({ tmdbKey: `${SECRET_PLACEHOLDER}x` })).ok, false);
  await put({ tmdbKey: '' });
  assert.equal(reread().getSecret('tmdbKey'), '');
});

test('il client non può cambiare tracker, programmi o chiavi sconosciute', async (t) => {
  const { request, login } = await start(t);
  await login();
  const body = { unit3dBaseUrl: 'https://altro.example', ffmpegPath: '/bin/sh', torrentAnnounceUrl: 'https://x/y', sconosciuta: 1 };
  const { settings } = await (await request('PUT', '/api/settings', body)).json();
  assert.equal(settings.unit3dBaseUrl, 'https://shareisland.org');
  assert.equal(settings.ffmpegPath, '');
  assert.equal(settings.torrentAnnounceUrl, '');
  assert.equal('sconosciuta' in settings, false);
  assert.equal((await request('PUT', '/api/settings', { autoTagDetect: 'sì' })).status, 400);
});

test('importa i segreti salvati dalla versione Electron', (t) => {
  const dataDir = tempDir(t);
  const key = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update('vecchia-chiave'), cipher.final()]);
  const legacy = path.join(dataDir, '.config/shri-tools');
  fs.mkdirSync(legacy, { recursive: true });
  fs.writeFileSync(path.join(legacy, '.secret-key'), key);
  fs.writeFileSync(
    path.join(legacy, 'secrets.json'),
    JSON.stringify({ tmdbKey: ['aesgcm', ...[iv, cipher.getAuthTag(), data].map((part) => part.toString('base64'))].join(':'), omdbKey: 'safe:xxxx' })
  );
  const settings = createSettings({ dataDir, secretKey: '', log: quiet });
  assert.equal(settings.getSecret('tmdbKey'), 'vecchia-chiave');
  assert.equal(settings.getSecret('omdbKey'), '');
  assert.equal(createSettings({ dataDir, secretKey: '', log: quiet }).getSecret('tmdbKey'), 'vecchia-chiave');
});

test('rinomina via HTTP: anteprima, applicazione, cronologia, annullamento', async (t) => {
  const { root, request, login } = await start(t);
  write(root, { 'a.mkv': 'x' });
  await login();
  const post = async (url, body) => (await request('POST', `/api${url}`, body)).json();
  const file = path.join(root, 'a.mkv');
  const payload = { targetPath: file, renameFiles: true, fileRenames: [{ path: file, baseName: 'Nuovo' }] };
  const { planId } = await post('/rename/preview', payload);
  const applied = await post('/rename/apply', { ...payload, planId });
  assert.deepEqual(tree(root), ['Nuovo.mkv']);
  const { entries } = await (await request('GET', '/api/rename/history')).json();
  assert.equal(entries[0].id, applied.id);
  assert.equal((await post('/rename/undo', { id: applied.id })).ok, true);
  assert.deepEqual(tree(root), ['a.mkv']);
  assert.equal((await request('POST', '/api/media/scan', { path: '/etc/passwd' })).status, 403);
  assert.equal((await request('GET', '/api/files?path=/etc')).status, 403);
});

test('gli eventi si interrompono al logout', async (t) => {
  const { request, login } = await start(t);
  await login();
  const stream = await request('GET', '/api/events');
  assert.match(stream.headers.get('content-type'), /event-stream/);
  await request('POST', '/api/logout', {});
  await stream.text(); // termina solo se il server chiude il flusso
});

test('fase 2: video e dischi solo dalle cartelle configurate', async (t) => {
  const { root, dataDir, request, login } = await start(t);
  await login();
  write(root, { 'note.txt': 'x' });
  const videoPath = path.join(dataDir, 'settings.json');
  for (const url of ['/api/screens/probe', '/api/screens/preview', '/api/screens/generate']) {
    assert.equal((await request('POST', url, { videoPath, timeSec: 1 })).status, 403, url);
    assert.equal((await request('POST', url, { videoPath: path.join(root, 'note.txt'), timeSec: 1 })).status, 400, url);
  }
  assert.equal((await request('POST', '/api/bdinfo/run', { path: root, requestId: 'a' })).status, 501);
  assert.equal((await request('GET', '/api/tasks/inesistente')).status, 404);
  const settings = await (await request('GET', '/api/settings')).json();
  assert.ok(JSON.stringify(settings).includes(path.join(dataDir, 'jobs')));
});

test('lavori lunghi: esito a richiesta', async () => {
  const tasks = createTasks({ waitMs: 20 });
  let finish;
  const { task } = tasks.start(() => new Promise((resolve) => { finish = resolve; }));
  assert.deepEqual(await tasks.wait(task), { ok: true, done: false });
  finish({ ok: true, valore: 1 });
  assert.deepEqual(await tasks.wait(task), { ok: true, done: true, result: { ok: true, valore: 1 } });
  const failed = tasks.start(() => { throw new Error('guasto'); });
  assert.deepEqual((await tasks.wait(failed.task)).result, { ok: false, error: 'guasto' });
});

test('download del .torrent: solo dalle cartelle di lavoro', async (t) => {
  const { dataDir, request, login } = await start(t);
  await login();
  const get = (file) => request('GET', `/api/jobs/torrent?path=${encodeURIComponent(file)}`);
  write(dataDir, { 'jobs/Film/Film.torrent': 'contenuto', 'jobs/Film/DEBUG.txt': 'x' });
  const response = await get(path.join(dataDir, 'jobs/Film/Film.torrent'));
  assert.equal(await response.text(), 'contenuto');
  assert.match(response.headers.get('content-disposition'), /attachment; filename="?Film.torrent"?/);
  assert.equal((await get(path.join(dataDir, 'jobs/Film/DEBUG.txt'))).status, 403);
  assert.equal((await get(path.join(dataDir, 'secrets.json'))).status, 403);
  assert.equal((await get(path.join(dataDir, 'jobs/Film/manca.torrent'))).status, 404);
});
