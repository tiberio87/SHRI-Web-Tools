'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createJobs } = require('../server/services/jobs');
const { createSettings } = require('../server/settings');
const { createTracker } = require('../server/services/tracker');
const { createUploadHistory } = require('../server/services/upload-history');
const { isNewer } = require('../server/services/updates');
const { fakeNet } = require('./helpers/fake-net');
const { tempDir, write } = require('./helpers/temp');

const DATA = { name: 'Film 2020', description: 'testo', tmdb: '42', category_id: 1, campo_estraneo: 'x' };

function setup(t, routes, { key = 'chiave-api' } = {}) {
  const dataDir = tempDir(t, 'data');
  const outputDir = path.join(dataDir, 'jobs');
  write(outputDir, { 'Film/BASE.torrent': 'd8:announce0:e' });
  const torrentPath = path.join(outputDir, 'Film/BASE.torrent');
  const jobs = createJobs({ outputDir });
  const calls = fakeNet(t, routes);
  const settings = createSettings({ dataDir, secretKey: '', fixed: {} });
  settings.update({ unit3dApiKey: key });
  const tracker = createTracker({
    dataDir,
    jobs,
    settings,
    torrents: { resolveForUpload: async (payload) => payload.torrentPath, contentSize: async () => 1234 },
    scene: { resolveNfo: (input) => jobs.resolveNfo(input) }
  });
  const upload = async (data = DATA) => tracker.upload(await tracker.parseUpload({ torrentPath, targetPath: '/x', data }));
  return { tracker, calls, upload, torrentPath, dataDir, dir: path.join(outputDir, 'Film') };
}

test('upload: dati corretti, chiave RSS nascosta al browser, download dal server', async (t) => {
  const { tracker, calls, upload, dir, dataDir } = setup(t, {
    '/api/torrents/upload': () => ({ success: true, data: 'https://shareisland.org/torrent/download/77.chiaverss123', message: 'Torrent uploaded successfully.' }),
    '/torrent/download/77.chiaverss123': () => 'd8:announce3:abce'
  });
  const result = await upload();
  assert.equal(result.ok, true, result.error);
  assert.equal(result.data.data, 'https://shareisland.org/torrents/download/77');
  assert.ok(!JSON.stringify(result).includes('chiaverss123'));
  const { url, options } = calls[0];
  assert.equal(url, 'https://shareisland.org/api/torrents/upload');
  assert.equal(options.headers.authorization, 'Bearer chiave-api');
  assert.equal(options.body.get('name'), 'Film 2020');
  assert.equal(options.body.get('category_id'), '1');
  assert.equal(options.body.has('campo_estraneo'), false);
  assert.equal(options.body.get('torrent').name, 'BASE.torrent');

  assert.ok(!fs.readFileSync(path.join(dataDir, 'tracker-downloads.json'), 'utf8').includes('chiaverss123'), 'cifrata anche su disco');

  const saved = await tracker.downloadTorrent({ downloadUrl: result.data.data, outputDir: dir, fileName: 'Film 2020' });
  assert.equal(saved.outputPath, path.join(dir, 'Film 2020.torrent'));
  assert.equal(fs.readFileSync(saved.outputPath, 'utf8'), 'd8:announce3:abce');
  await assert.rejects(tracker.downloadTorrent({ downloadUrl: 'https://altrove.test/torrent/download/99', outputDir: dir }), { status: 404 });
  await assert.rejects(tracker.downloadTorrent({ downloadUrl: result.data.data, outputDir: '/etc' }), { status: 403 });
  assert.equal(calls.length, 2, 'nessuna altra richiesta');
});

test('upload: errori del tracker, pagina HTML e tempo scaduto non sembrano successi', async (t) => {
  let answer;
  const { upload, calls } = setup(t, { '/api/torrents/upload': () => answer() });
  answer = () => new Response(JSON.stringify({ message: 'Validation Error.', errors: { name: ['già usato'] } }), { status: 422 });
  assert.deepEqual(await upload().then(({ ok, error, details }) => ({ ok, error, details })), { ok: false, error: 'Validation Error.', details: 'name: già usato' });
  answer = () => ({ success: false, message: 'No' });
  assert.equal((await upload()).ok, false);
  answer = () => '<html>login</html>';
  assert.equal((await upload()).ok, false);
  answer = () => { throw new DOMException('x', 'TimeoutError'); };
  assert.match((await upload()).error, /Controlla sul sito/);
  assert.equal(calls.length, 4, 'nessun nuovo tentativo automatico');
});

test('upload: due richieste insieme ne inviano una sola', async (t) => {
  let release;
  const { tracker, calls, torrentPath } = setup(t, { '/api/torrents/upload': () => new Promise((resolve) => { release = () => resolve({ success: true }); }) });
  const parse = () => tracker.parseUpload({ torrentPath, targetPath: '/x', data: DATA });
  const first = tracker.upload(await parse());
  await assert.rejects(parse(), { status: 409 });
  release();
  assert.equal((await first).ok, true);
  assert.equal(calls.length, 1);
});

test('upload: senza API key non parte nulla', async (t) => {
  const { upload, calls } = setup(t, {}, { key: '' });
  await assert.rejects(upload(), { status: 400 });
  assert.equal(calls.length, 0);
});

test('duplicati e analisi: solo ShareIsland, con ricerca della stagione', async (t) => {
  const { tracker, calls } = setup(t, {
    'name=S02': () => ({ data: [{ id: 5, attributes: { name: 'Serie S02', download_link: 'https://shareisland.org/torrent/download/5.chiaverss' } }] }),
    '/filter': () => ({ data: [] }),
    '/api/torrents/123': () => ({ id: 123, attributes: { name: 'Film' } })
  });
  const result = await tracker.searchDuplicates({ tmdbId: '42', categoryId: 2, resolutionId: 3, season: '2', baseUrl: 'https://altrove.test' });
  assert.equal(result.data.data[0].id, 5);
  assert.ok(!JSON.stringify(result).includes('chiaverss'));
  assert.ok(calls.every(({ url }) => url.startsWith('https://shareisland.org/api/torrents/filter?')));
  assert.deepEqual(new URL(calls[0].url).searchParams.getAll('resolutions[]'), ['3', '4']);
  assert.equal((await tracker.fetchTorrent({ torrentId: '123' })).data.id, 123);
  await assert.rejects(tracker.fetchTorrent({ torrentId: '../user' }), { status: 400 });
});

test('storico upload e confronto delle versioni', (t) => {
  const history = createUploadHistory({ dataDir: tempDir(t) });
  history.add({ title: 'A' });
  const { entry } = history.add({ title: 'B', id: 'scelto-dal-client' });
  assert.notEqual(entry.id, 'scelto-dal-client');
  assert.deepEqual(history.list().entries.map((item) => item.title), ['B', 'A']);
  history.remove({ id: entry.id });
  assert.deepEqual(history.list().entries.map((item) => item.title), ['A']);
  history.clear();
  assert.deepEqual(history.list().entries, []);
  assert.throws(() => history.add([]), { status: 400 });

  assert.equal(isNewer('6.0.0', '6.0.0-alpha.1'), true);
  assert.equal(isNewer('6.0.0', '6.0.0'), false);
  assert.equal(isNewer('6.0.10', '6.0.9'), true);
  assert.equal(isNewer('5.9.9', '6.0.0-alpha.1'), false);
});

test('storico: le locandine si cercano una volta per titolo e si salvano', async (t) => {
  const calls = [];
  const history = createUploadHistory({
    dataDir: tempDir(t),
    fetchPoster: async ({ type, id }) => {
      calls.push(`${type}/${id}`);
      return { 7: { url: 'https://image.tmdb.org/t/p/w154/a.jpg', year: '2024' }, 8: { url: '', year: '' } }[id] || null;
    }
  });
  history.add({ title: 'E1', category: 'TV', ids: { tmdb: 7 } });
  history.add({ title: 'E2', category: 'TV', ids: { tmdb: '7' }, year: '2020' });
  history.add({ title: 'Senza locandina', category: 'MOVIE', ids: { tmdb: 8 } });
  history.add({ title: 'Senza ID', category: 'MOVIE', ids: { tmdb: 0 } });
  history.add({ title: 'TMDB non risponde', category: 'MOVIE', ids: { tmdb: 9 } });
  assert.equal((await history.fillPosters()).entries.length, 3);
  assert.deepEqual(calls.sort(), ['movie/8', 'movie/9', 'tv/7']);
  const byTitle = Object.fromEntries(history.list().entries.map((entry) => [entry.title, entry]));
  assert.equal(byTitle.E1.year, '2024');
  assert.equal(byTitle.E2.year, '2020');
  assert.equal(byTitle.E2.poster, 'https://image.tmdb.org/t/p/w154/a.jpg');
  assert.equal(byTitle['Senza locandina'].poster, '');
  calls.length = 0;
  await history.fillPosters();
  assert.deepEqual(calls, ['movie/9']);
});

test('upload: durata di Free e Double Upload in giorni, da 1 a 365', async (t) => {
  const { upload, calls } = setup(t, { '/api/torrents/upload': () => ({ success: true }) });
  await upload({ ...DATA, free: '50', fl_until: 7, doubleup: '1', du_until: '3' });
  assert.equal(calls[0].options.body.get('fl_until'), '7');
  assert.equal(calls[0].options.body.get('du_until'), '3');
  for (const wrong of [0, 366, 1.5, 'abc']) {
    await assert.rejects(upload({ ...DATA, fl_until: wrong }), /da 1 a 365/);
  }
});
