'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');
const { createPathGuard } = require('../server/paths');
const { createArr, parseEpisodes } = require('../server/services/arr');
const { correct, getReleaseName, parseFix, qualityNames } = require('../server/services/arr-corrections');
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
  const values = { radarrEnabled: true, sonarrEnabled: false, radarrUrl: url, sonarrUrl: url, radarrPathMappings: mappings?.(root) || [], sonarrPathMappings: [] };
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

  assert.deepEqual(await arr.run(arr.parse({ ...body, plan: preview.plan })), { ok: true, imported: 1, updated: 0 });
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

const HDTV = { quality: { id: 16, name: 'HDTV-2160p' }, revision: { version: 1, real: 0, isRepack: false } };
const catalog = {
  qualitydefinition: [HDTV.quality, { id: 18, name: 'WEBDL-2160p' }].map((entry) => ({ quality: entry })),
  language: [{ id: 5, name: 'Italian' }, { id: 1, name: 'English' }]
};
const fix = { title: 'War', group: 'CTRLHITS', format: 'WEB-DL', resolution: '2160p', languages: ['ITA', 'ENG'], releaseName: 'War.S01E01.ITA-ENG.2160p.WEB-DL.H.265-CTRLHITS', season: '1', episode: '1' };

test('correzioni della scheda: arrivano a Sonarr e sistemano anche un file già in libreria', async (t) => {
  let library = [];
  const name = 'War꞉ Il divorzio del secolo S01E01 È Fatta 2160p DVHDR10.mkv';
  const { arr, root, calls } = await setup(t, {
    ...catalog,
    manualimport: [film(name, 50, { quality: HDTV, languages: [{ id: 0, name: 'Unknown' }] })],
    series: [{ id: 3, title: 'War', tmdbId: 43 }],
    episode: () => [{ id: 101, seasonNumber: 1, episodeNumber: 1, episodeFileId: library.length ? 9 : 0 }],
    episodefile: () => library,
    'episodefile/9': ({ method, body }) => { if (method === 'PUT') { library[0] = { ...body, languages: library[0].languages }; } return library[0]; },
    // Come Sonarr vero: la rotta del file ignora le lingue, l'editor le salva.
    'episodefile/editor': ({ body }) => { library[0].languages = body.languages; return []; },
    'config/naming': { renameEpisodes: true },
    command: { id: 1, status: 'completed' }
  }, { appName: 'Sonarr' });
  write(root, { [name]: 'x' });
  const body = { service: 'sonarr', path: path.join(root, name), tmdbId: 43 };

  assert.deepEqual((await arr.preview(arr.parse(body))).files[0].changes, []);
  const preview = await arr.preview(arr.parse({ ...body, fix }));
  assert.deepEqual(preview.files[0].changes, [
    { label: 'Gruppo', from: '', to: 'CTRLHITS' },
    { label: 'Qualità', from: 'HDTV-2160p', to: 'WEBDL-2160p' },
    { label: 'Lingue', from: '', to: 'Italian, English' }
  ]);
  // Il piano vale solo con le stesse correzioni.
  await assert.rejects(arr.run(arr.parse({ ...body, plan: preview.plan })), /cambiata/);
  await arr.run(arr.parse({ ...body, fix, plan: preview.plan }));
  const [sent] = calls.find(({ route }) => route === 'command').body.files;
  assert.deepEqual([sent.releaseGroup, sent.quality.quality.id, sent.folderName], ['CTRLHITS', 18, fix.releaseName]);

  library = [{ id: 9, size: 50, quality: HDTV, languages: [{ id: 5, name: 'Italian' }], relativePath: 'S01E01 HDTV.mkv' }];
  const again = await arr.preview(arr.parse({ ...body, fix }));
  assert.equal(again.files[0].update, true);
  assert.equal(again.inLibrary, true);
  assert.deepEqual(await arr.run(arr.parse({ ...body, fix, plan: again.plan })), { ok: true, imported: 0, updated: 1 });
  assert.deepEqual([library[0].releaseGroup, library[0].quality.quality.name, library[0].size], ['CTRLHITS', 'WEBDL-2160p', 50]);
  assert.deepEqual(calls.filter(({ route }) => route === 'command').map(({ body: sentBody }) => sentBody.name), ['ManualImport', 'RenameFiles']);
  assert.match((await arr.preview(arr.parse({ ...body, fix }))).files[0].problem, /già in libreria/);
});

test('Sonarr: le serie annidate nella cartella restano fuori, un file senza SxxEyy usa la scheda', async (t) => {
  let names = ['MobLand/MobLand.S01E01.mkv', 'MobLand/Pluribus/Pluribus.S01E02.mkv', 'MobLand/Altra/Altra.S01E02.mkv'];
  const { arr, root } = await setup(t, {
    ...catalog,
    manualimport: () => names.map((name) => film(name, 50, name.includes('Altra') ? { series: { id: 8 }, episodes: [{ id: 800 }] } : {})),
    series: [{ id: 3, title: 'Terra di mafia', tmdbId: 43 }],
    episode: [1, 2].map((number) => ({ id: 100 + number, seasonNumber: 1, episodeNumber: number })),
    episodefile: []
  }, { appName: 'Sonarr' });
  write(root, { 'S01/a.mkv': 'x', 'puntata.mkv': 'x' });
  const preview = (value, extra) => arr.preview(arr.parse({ service: 'sonarr', path: path.join(root, value), tmdbId: 43, ...extra }));
  const { files } = await preview('S01');
  assert.deepEqual(files.map((file) => [file.name, /altra serie/.test(file.problem)]), [['Altra.S01E02.mkv', true], ['MobLand.S01E01.mkv', false], ['Pluribus.S01E02.mkv', true]]);
  // La risoluzione è quella del file e non si usano lingue e nome letti, forse, da un'altra serie.
  names = ['MobLand.S01E01.mkv', 'Pluribus/Pluribus.S01E02.mkv'];
  quality.quality.resolution = 2160;
  const [mixed] = (await preview('S01', { fix: { ...fix, title: 'MobLand', resolution: '1080p' } })).files;
  delete quality.quality.resolution;
  assert.deepEqual([mixed.quality, mixed.changes.map(({ label }) => label)], ['WEBDL-2160p', ['Gruppo', 'Qualità']]);
  names = ['puntata.mkv'];
  assert.match((await preview('puntata.mkv')).files[0].problem, /non riconosciuto/);
  assert.equal((await preview('puntata.mkv', { fix: { season: '1', episode: '2' } })).files[0].target, 'Terra di mafia S01E02');
});

test('qualità, nome della release e valori non validi', () => {
  assert.deepEqual(qualityNames({ format: 'Remux', source: 'UHD BluRay', resolution: 2160 }), ['Remux-2160p', 'Bluray-2160p Remux', 'Bluray-2160p']);
  assert.deepEqual(qualityNames({ format: 'Encode', source: 'BluRay', resolution: 1080 }), ['Bluray-1080p']);
  assert.deepEqual(qualityNames({ format: 'Remux', source: 'PAL DVD', resolution: 576 }), ['DVD']);
  assert.deepEqual(qualityNames({ format: 'WEB-DL', source: '', resolution: 0 }), []);
  assert.equal(getReleaseName('La.Serie.S01.1080p-GRP', [{ seasonNumber: 1, episodeNumber: 4 }, { seasonNumber: 1, episodeNumber: 5 }]), 'La.Serie.S01E04E05.1080p-GRP');
  assert.equal(getReleaseName('La.Serie.1080p-GRP', [{ seasonNumber: 1, episodeNumber: 4 }]), '');
  const bad = parseFix({ group: '../x', releaseName: 'a/b', languages: ['__proto__', 'ITA'], resolution: 'x', edition: 5 });
  assert.deepEqual([bad.group, bad.releaseName, bad.languages, bad.resolution, bad.edition], ['', '', ['Italian'], 0, '']);
  assert.equal(parseFix({ group: 'NoGroup' }).group, '');
  // Scheda vuota: nessuna correzione.
  assert.deepEqual(correct({ quality: HDTV, releaseGroup: 'A' }, parseFix({}), { qualities: [], languages: [] }).changes, []);
  const { values } = correct({ quality: HDTV, edition: '' }, parseFix({ repack: 'REPACK', edition: 'IMAX' }), { qualities: [], languages: [], withEdition: true });
  assert.deepEqual([values.quality.revision.version, values.quality.revision.isRepack, values.edition], [2, true, 'IMAX']);
});

test('ID da Radarr: solo se attivo, e un errore non blocca la ricerca', async (t) => {
  let movie = { tmdbId: 42, imdbId: 'tt0000042' };
  const { arr, calls } = await setup(t, { parse: () => ({ movie }) });
  assert.deepEqual((await arr.findIds({ service: 'radarr', name: 'Il.Film.2020.mkv' })).ids, { tmdb: '42', imdb: 'tt0000042', tvdb: '', type: 'movie', from: 'Radarr' });
  assert.equal(calls[0].query.get('title'), 'Il.Film.2020.mkv');
  movie = null;
  assert.equal((await arr.findIds({ service: 'radarr', name: 'Ignoto' })).ids, null);
  assert.equal((await arr.findIds({ service: 'sonarr', name: 'Serie.S01' })).ids, null);
  assert.equal(calls.length, 2, 'Sonarr è spento: nessuna richiesta');
  const broken = await setup(t, {});
  assert.equal((await broken.arr.findIds({ service: 'radarr', name: 'Il.Film' })).ids, null);
});
