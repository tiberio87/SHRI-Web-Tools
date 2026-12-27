'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');
const { createPathGuard } = require('../server/paths');
const { createArr, parseEpisodes } = require('../server/services/arr');
const { SECRET_PLACEHOLDER } = require('../server/settings');
const { tempDir, write } = require('./helpers/temp');

const KEY = 'chiave-finta';
const quality = { quality: { id: 3, name: 'WEBDL-1080p' } };

// Radarr e Sonarr finti: rispondono alle poche rotte che servono.
async function setup(t, answers, { appName = 'Radarr', mappings } = {}) {
  const root = tempDir(t);
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const route = url.pathname.replace('/api/v3/', '');
      const call = { method: req.method, route, query: url.searchParams, body: body && JSON.parse(body) };
      calls.push(call);
      if (req.headers['x-api-key'] !== KEY) {
        res.statusCode = 401;
        return res.end();
      }
      const base = { 'system/status': { appName, version: '5' }, 'config/mediamanagement': { copyUsingHardlinks: true } };
      const answer = answers[route] ?? base[route];
      res.statusCode = answer === undefined ? 404 : 200;
      return res.end(JSON.stringify(typeof answer === 'function' ? answer(call) : answer ?? { message: 'NotFound' }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  const values = { radarrUrl: url, sonarrUrl: url, radarrPathMappings: mappings?.(root) || [], sonarrPathMappings: [] };
  const arr = createArr({ guard: createPathGuard([root]), settings: { getPublic: () => values, getSecret: () => KEY }, pollMs: 5 });
  return { arr, root, calls, url };
}

const film = (name, size, extra = {}) => ({ path: `/dati/${name}`, size, quality, languages: [{ id: 5, name: 'Italian' }], rejections: [], ...extra });

test('Radarr: importa in copia solo il file principale, sul film scelto', async (t) => {
  let movieFile;
  const { arr, root, calls } = await setup(t, {
    manualimport: [film('Extra.mkv', 10), film('Il.Film.mkv', 900, { rejections: [{ reason: 'Unknown Movie' }, { reason: 'Sample' }] })],
    movie: () => [{ id: 7, title: 'The Movie', year: 2020, movieFile }],
    'movie/7': () => ({ id: 7, movieFile }),
    command: () => { movieFile = { size: 900 }; return { id: 1, status: 'started' }; },
    'command/1': { id: 1, status: 'completed' }
  }, { mappings: (local) => [{ local, remote: '/dati' }] });
  write(root, { 'Il.Film/Il.Film.mkv': 'x' });
  const body = { service: 'radarr', path: path.join(root, 'Il.Film'), tmdbId: 42 };
  const preview = await arr.preview(arr.parse(body));
  assert.equal(calls[0].query.get('folder'), '/dati/Il.Film');
  const [extra, main] = preview.files;
  assert.match(extra.problem, /principale/);
  assert.equal(main.target, 'The Movie (2020)');
  assert.equal(main.warnings.length, 1);
  assert.equal(main.file, undefined);

  assert.deepEqual(await arr.run(arr.parse({ ...body, plan: preview.plan })), { ok: true, imported: 1 });
  const command = calls.find(({ route }) => route === 'command').body;
  assert.equal(command.importMode, 'copy');
  assert.deepEqual(command.files.map((file) => [file.path, file.movieId]), [['/dati/Il.Film.mkv', 7]]);

  // Un secondo invio dello stesso piano è superato: il film ora c'è.
  await assert.rejects(arr.run(arr.parse({ ...body, plan: preview.plan })), /cambiata/);
  const again = await arr.preview(arr.parse(body));
  assert.equal(again.inLibrary, true);
  assert.equal(calls.filter(({ route }) => route === 'command').length, 1);
});

test('Radarr: avvisa se sostituisce un file e se Radarr ne salta uno', async (t) => {
  const movie = { id: 7, title: 'Film', movieFile: { size: 5, relativePath: 'Vecchio.mkv' } };
  const { arr, root } = await setup(t, { manualimport: [film('Nuovo.mkv', 900)], movie: [movie], 'movie/7': movie, command: { id: 1, status: 'completed' } });
  write(root, { 'Nuovo.mkv': 'x' });
  const body = { service: 'radarr', path: path.join(root, 'Nuovo.mkv'), tmdbId: 42 };
  const preview = await arr.preview(arr.parse(body));
  assert.equal(preview.files[0].replaces, 'Vecchio.mkv');
  const result = await arr.run(arr.parse({ ...body, plan: preview.plan }));
  assert.equal(result.ok, false);
  assert.match(result.error, /0 file su 1.*Nuovo\.mkv/);
});

test('Sonarr: episodi dal nome quando la serie non è riconosciuta, mai due file per uno', async (t) => {
  const episodes = [1, 2].map((number) => ({ id: 100 + number, seasonNumber: 1, episodeNumber: number, episodeFileId: 0, title: `Titolo ${number}` }));
  const { arr, root } = await setup(t, {
    manualimport: ['La.Serie.S01E01.mkv', 'La.Serie.S01E02.mkv', 'La.Serie.S01E02.bis.mkv', 'La.Serie.S01E09.mkv'].map((name) => film(name, 50)),
    series: [{ id: 3, title: 'The Show', tmdbId: 43 }],
    episode: episodes,
    episodefile: []
  }, { appName: 'Sonarr' });
  write(root, { 'S01/a.mkv': 'x' });
  const { files } = await arr.preview(arr.parse({ service: 'sonarr', path: path.join(root, 'S01'), tmdbId: 43 }));
  const byName = Object.fromEntries(files.map((file) => [file.name, file]));
  assert.equal(byName['La.Serie.S01E01.mkv'].target, 'The Show S01E01, Titolo 1');
  assert.match(byName['La.Serie.S01E09.mkv'].problem, /non riconosciuto/);
  assert.equal(files.filter(({ problem }) => /stesso episodio/.test(problem)).length, 1);
});

test('importazione rifiutata: disco, radice, fuori dalle cartelle, film assente, percorso non visto', async (t) => {
  const { arr, root, calls } = await setup(t, { manualimport: ({ query }) => (query.get('folder').endsWith('Vuoto.mkv') ? [] : [film('F.mkv', 9)]), movie: [] });
  write(root, { 'Disco/BDMV/index.bdmv': 'x', 'Film.mkv': 'x', 'Vuoto.mkv': 'x' });
  const preview = (value) => arr.preview(arr.parse({ service: 'radarr', path: value, tmdbId: 1 }));
  await assert.rejects(preview(path.join(root, 'Disco')), /dischi interi/);
  await assert.rejects(preview(root), /radice/);
  await assert.rejects(preview('/etc/passwd'), /fuori dalle cartelle/);
  assert.equal(calls.length, 0);
  await assert.rejects(preview(path.join(root, 'Film.mkv')), /non è nella libreria/);
  await assert.rejects(preview(path.join(root, 'Vuoto.mkv')), /mapping/);
  assert.throws(() => arr.parse({ service: '__proto__', path: root }), /non valido/);
});

test('test di connessione: programma sbagliato, chiave errata e chiave salvata', async (t) => {
  const { arr, url } = await setup(t, {});
  assert.deepEqual(await arr.test({ service: 'radarr', url, apiKey: SECRET_PLACEHOLDER }), { ok: true, version: '5' });
  assert.match((await arr.test({ service: 'sonarr', url, apiKey: KEY })).error, /risponde Radarr/);
  assert.match((await arr.test({ service: 'radarr', url, apiKey: 'altra' })).error, /API key errata/);
});

test('episodi letti dal nome', () => {
  assert.deepEqual(parseEpisodes('Serie.S02E03.mkv'), { season: 2, episodes: [3] });
  assert.deepEqual(parseEpisodes('Serie.S01E01E02.mkv'), { season: 1, episodes: [1, 2] });
  assert.deepEqual(parseEpisodes('Serie.S01E01-E04.mkv'), { season: 1, episodes: [1, 2, 3, 4] });
  assert.equal(parseEpisodes('Film.2020.mkv'), null);
});
