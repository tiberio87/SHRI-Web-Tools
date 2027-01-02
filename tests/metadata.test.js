'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createApiKeys } = require('../server/services/api-keys');
const { createMetadata } = require('../server/services/metadata');
const { SECRET_PLACEHOLDER } = require('../server/settings');
const { fakeNet } = require('./helpers/fake-net');

const secrets = (values) => ({ getSecret: (name) => values[name] || '' });

test('metadata: usa le chiavi del server e ignora quelle del browser', async (t) => {
  const calls = fakeNet(t, {
    '/3/find/tt0000001': () => ({ movie_results: [{ id: 42 }], tv_results: [] }),
    '/3/movie/42': () => ({
      id: 42, title: 'Film di prova', original_title: 'Test Movie', release_date: '2020-01-02', poster_path: '/a.jpg', backdrop_path: '/../x', genres: [{ id: 28, name: 'Azione' }],
      production_countries: [{ iso_3166_1: 'US' }], credits: { cast: ['A', 'B', 'C', 'D', 'E', 'F'].map((name) => ({ name })) }
    })
  });
  const { fetchMetadata } = createMetadata(secrets({ tmdbKey: 'chiave-server' }));
  const result = await fetchMetadata({ imdbId: 'tt0000001', typeHint: 'movie', tmdbKey: 'chiave-browser' });
  assert.equal(String(result.tmdbId), '42');
  assert.deepEqual(result.tmdbCard, {
    poster: 'https://image.tmdb.org/t/p/w342/a.jpg', backdrop: '', genres: ['Azione'], releaseDate: '2020-01-02', cast: ['A', 'B', 'C', 'D', 'E'], countries: ['US']
  });
  const tmdb = calls.filter((call) => call.url.includes('themoviedb'));
  assert.ok(tmdb.length);
  assert.ok(tmdb.every((call) => call.url.includes('api_key=chiave-server')));
  assert.ok(!JSON.stringify(result).includes('chiave-server'));
});

test('metadata: gli id accettano solo cifre e un errore non rivela la chiave', async (t) => {
  const calls = fakeNet(t, { themoviedb: () => new Response('no', { status: 401 }) });
  const { fetchMetadata } = createMetadata(secrets({ tmdbKey: 'chiave-server' }));
  const result = await fetchMetadata({ imdbId: 'tt1/../../account?x=', title: 'Prova', typeHint: 'movie' });
  assert.ok(calls.every((call) => !call.url.includes('account')));
  assert.ok(!JSON.stringify(result).includes('chiave-server'));
  await assert.rejects(fetchMetadata({ title: { a: 1 } }), { status: 400 });
});

test('metadata: se con l\'anno del nome non c\'è nulla prova quello vicino', async (t) => {
  let found = { id: 7, title: '2 cuori e 2 capanne', release_date: '2025-10-22' };
  const calls = fakeNet(t, {
    '&year=2026': () => ({ results: [] }),
    '/3/search/movie': () => ({ results: [{ id: 6, title: 'Altro', release_date: '1990-01-01' }, found] }),
    '/3/movie/7': () => found
  });
  const { fetchMetadata } = createMetadata(secrets({ tmdbKey: 'k' }));
  const query = { title: '2 cuori e 2 capanne', year: '2026', typeHint: 'movie' };
  assert.equal((await fetchMetadata(query)).tmdbId, '7');
  assert.ok(calls.some((call) => call.url.includes('query=2+cuori+e+2+capanne')));
  found = { ...found, release_date: '2019-01-01' };
  assert.equal((await fetchMetadata(query)).tmdbId, '', 'un film di un altro anno non va bene');
});

test('verifica chiavi: il segnaposto usa quella salvata, senza rivelarla', async (t) => {
  const calls = fakeNet(t, {
    'configuration?api_key=salvata': () => ({ images: {} }),
    'configuration?api_key=': () => new Response('{}', { status: 401 })
  });
  const { verify } = createApiKeys(secrets({ tmdbKey: 'salvata' }));
  assert.deepEqual(await verify({ service: 'tmdb', apiKey: SECRET_PLACEHOLDER }), { ok: true });
  const wrong = await verify({ service: 'tmdb', apiKey: 'nuova-errata' });
  assert.equal(wrong.ok, false);
  assert.ok(!wrong.error.includes('nuova-errata'));
  assert.equal(calls.length, 2);
  assert.equal((await verify({ service: 'omdb', apiKey: SECRET_PLACEHOLDER })).ok, false);
  await assert.rejects(verify({ service: 'constructor', apiKey: 'x' }), { status: 400 });
});

test('metadata: l\'anno nel titolo di una serie si legge da TVDB', async (t) => {
  fakeNet(t, {
    '/v4/login': () => ({ data: { token: 't' } }),
    '/v4/series/9/episodes': () => ({ data: { episodes: [] } }),
    '/v4/series/9': () => ({ data: { id: 9, name: 'Serie di prova (2021)', slug: 'serie-di-prova' } })
  });
  const { fetchMetadata } = createMetadata(secrets({ tvdbKey: 'k' }));
  const query = { title: 'Serie di prova', tvdbId: '9', typeHint: 'tv-season' };
  const result = await fetchMetadata(query);
  assert.deepEqual([result.title, result.year], ['Serie di prova', '2021']);
});

test('metadata: il titolo italiano mancante arriva da IMDb, con il nome del client', async (t) => {
  const calls = fakeNet(t, {
    '/3/find/tt0000001': () => ({ movie_results: [{ id: 42 }], tv_results: [] }),
    '/3/movie/42': () => ({ id: 42, title: 'Test Movie', original_title: 'Test Movie', original_language: 'en', release_date: '2020-01-02' }),
    'graphql.imdb.com': (_url, { headers }) => (headers['x-imdb-client-name']
      ? { data: { title: { akas: { edges: [{ node: { text: 'Film di prova', country: { text: 'Italy' } } }] } } } }
      : new Response('', { status: 403 }))
  });
  const { fetchMetadata } = createMetadata(secrets({ tmdbKey: 'k' }));
  assert.equal((await fetchMetadata({ imdbId: 'tt0000001', typeHint: 'movie', preferredLanguage: 'it-IT' })).title, 'Film di prova');
  assert.ok(calls.some(({ url }) => url.includes('graphql.imdb.com')));
});

test('metadata: un ID TMDB già scelto vale più della ricerca per IMDb e per titolo', async (t) => {
  const calls = fakeNet(t, { '/3/movie/7': () => ({ id: 7, title: 'Quello giusto', release_date: '1999-01-01' }) });
  const { fetchMetadata } = createMetadata(secrets({ tmdbKey: 'k' }));
  const result = await fetchMetadata({ title: 'Omonimo', imdbId: 'tt0000001', typeHint: 'movie', forceTmdbId: '7', forceTmdbType: 'movie' });
  assert.deepEqual([result.tmdbId, result.title, result.imdbId], ['7', 'Quello giusto', 'tt0000001']);
  assert.ok(calls.every(({ url }) => !/\/(find|search)\//.test(url)));
});

test('metadata: con un ID TMDB l’IMDb arriva da TMDB, non da una ricerca per titolo', async (t) => {
  const calls = fakeNet(t, {
    '/3/movie/613486': () => ({ id: 613486, title: 'Film', release_date: '2019-01-01', imdb_id: 'tt7654321' }),
    omdbapi: () => ({ Title: 'Altro', imdbID: 'tt0000009' })
  });
  const { fetchMetadata } = createMetadata(secrets({ tmdbKey: 'k', omdbKey: 'o' }));
  const result = await fetchMetadata({ title: 'Film', typeHint: 'movie', forceTmdbId: '613486', forceTmdbType: 'movie' });
  assert.deepEqual([result.imdbId, result.title], ['tt7654321', 'Film']);
  assert.ok(calls.every(({ url }) => !url.includes('omdbapi')));
});

test('metadata: le ricerche indipendenti partono insieme e nessuna si ripete', async (t) => {
  let running = 0;
  let most = 0;
  const slow = (answer) => async () => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((resolve) => setTimeout(resolve, 20));
    running -= 1;
    return answer;
  };
  const calls = fakeNet(t, {
    omdbapi: slow({ Response: 'False', Error: 'no' }),
    '/search/tv': slow({ results: [{ id: 9, name: 'Serie', first_air_date: '2020-01-01' }] }),
    '/external_ids': slow({ tvdb_id: 77 }),
    '/keywords': slow({ results: [{ name: 'mare' }] }),
    '/images': slow({ logos: [{ file_path: '/l.png' }] }),
    '/3/tv/9?': slow({ id: 9, name: 'Serie', original_name: 'Serie', first_air_date: '2020-01-01', overview: 'Trama' }),
    '/v4/login': slow({ data: { token: 't' } }),
    '/episodes/': slow({ data: { episodes: [{ seasonNumber: 1, number: 1, name: 'Uno' }] } }),
    '/v4/series/77': slow({ data: { name: 'Serie', slug: 'serie' } })
  });
  const { fetchMetadata } = createMetadata(secrets({ tmdbKey: 'k', tvdbKey: 'v', omdbKey: 'o' }));
  const query = { title: 'Serie', year: '2020', season: '1', typeHint: 'tv-season' };
  const result = await fetchMetadata(query);
  assert.deepEqual(
    [result.title, result.tmdbOverview, result.tvdbSeriesId, result.episodes[0].name, result.keywords, result.tmdbLogoPath, result.warnings],
    ['Serie', 'Trama', '77', 'Uno', 'mare', '/l.png', []]
  );
  assert.ok(most >= 4, String(most));
  const urls = calls.map(({ url }) => url);
  assert.equal(new Set(urls).size, urls.length);

  // Alla ricerca dopo l'accesso a TVDB è già fatto.
  await fetchMetadata(query);
  assert.equal(calls.filter(({ url }) => url.includes('/login')).length, 1);
});

test('metadata: un accesso a TVDB fallito non resta in memoria', async (t) => {
  let works = false;
  fakeNet(t, {
    '/v4/login': () => (works ? { data: { token: 't' } } : new Response('no', { status: 401 })),
    '/episodes/': () => ({ data: { episodes: [{ seasonNumber: 1, number: 1, name: 'Uno' }] } }),
    '/v4/series/77': () => ({ data: { name: 'Serie' } })
  });
  const { fetchMetadata } = createMetadata(secrets({ tvdbKey: 'v' }));
  const query = { title: 'Serie', tvdbId: '77', season: '1', typeHint: 'tv-season' };
  assert.match((await fetchMetadata(query)).warnings.join(), /401/);
  works = true;
  assert.equal((await fetchMetadata(query)).episodes.length, 1);
});

test('ricerca titoli: di un seguito cerca anche senza numero, prima l\'anno giusto', async (t) => {
  const calls = fakeNet(t, {
    'query=Un+film+2&': () => ({ results: [] }),
    'query=Un+film&': () => ({ results: [{ id: 1, title: 'Un film', release_date: '2017-01-01' }, { id: 2, title: 'Un film - Il ritorno', release_date: '2021-01-01', poster_path: '/a.jpg' }] })
  });
  const { searchTitles } = createMetadata(secrets({ tmdbKey: 'k' }));
  const { candidates } = await searchTitles({ title: 'Un film 2', year: '2021', typeHint: 'movie' });
  assert.deepEqual(candidates.map(({ id, year }) => [id, year]), [[2, '2021'], [1, '2017']]);
  assert.equal(candidates[0].posterUrl, 'https://image.tmdb.org/t/p/w92/a.jpg');
  assert.equal(calls.length, 4);
  assert.deepEqual(await createMetadata(secrets({})).searchTitles({ title: 'Un film' }), { ok: true, candidates: [] });
});

test('metadata: fra i titoli dello stesso anno sceglie quello simile, altrimenti li propone', async (t) => {
  const film = (id, title, original) => ({ id, title, original_title: original || title, release_date: '2021-05-01' });
  const films = [film(1, 'Popolare'), film(2, 'Il mio film', 'My Movie')];
  fakeNet(t, {
    'query=Mai+visto+2&': () => ({ results: [] }),
    'query=Mai+visto&': () => ({ results: [film(3, 'Mai visto - Il ritorno')] }),
    'query=Ignoto+2&': () => ({ results: [] }),
    'query=Ignoto&': () => ({ results: [{ ...film(4, 'Ignoto'), release_date: '1990-01-01' }] }),
    '/3/search/movie': () => ({ results: films }),
    '/3/movie/1?': () => films[0],
    '/3/movie/2?': () => films[1],
    '/3/movie/3?': () => film(3, 'Mai visto - Il ritorno')
  });
  const { fetchMetadata } = createMetadata(secrets({ tmdbKey: 'k' }));
  const search = async (title) => {
    const { tmdbId, candidates } = await fetchMetadata({ title, year: '2021', typeHint: 'movie', preferredLanguage: 'it-IT' });
    return [tmdbId, candidates?.map(({ id }) => id)];
  };
  assert.deepEqual(await search('My Movie'), ['2', undefined]);
  assert.deepEqual(await search('Tutt altro'), ['1', [1, 2]]);
  assert.deepEqual(await search('Mai visto 2'), ['3', undefined], 'un seguito con il sottotitolo');
  assert.deepEqual(await search('Ignoto 2'), ['', [4]], 'un film di un altro anno si propone soltanto');
});

test('metadata: titolo, anno e IMDb vengono da TMDB, non da un omonimo su OMDb', async (t) => {
  const film = { id: 5, title: 'Il gruppo e il destino', original_title: 'The Group in the Pick', original_language: 'en', release_date: '2006-11-22', imdb_id: 'tt0000005' };
  const calls = fakeNet(t, {
    omdbapi: () => ({ Title: 'The Group', Year: '1998', Type: 'series', imdbID: 'tt0000009' }),
    '/3/search/movie': () => ({ results: [film] }),
    '/3/movie/5?': () => film
  });
  const { fetchMetadata } = createMetadata(secrets({ tmdbKey: 'k', omdbKey: 'o' }));
  const result = await fetchMetadata({ title: 'The Group in the Pick', typeHint: 'movie', preferredLanguage: 'it-IT' });
  assert.deepEqual([result.title, result.year, result.imdbId, result.type], ['Il gruppo e il destino', '2006', 'tt0000005', '']);
  assert.ok(calls.every(({ url }) => !url.includes('omdbapi')));
});

test('metadata: OMDb vale solo se TMDB non trova nulla e l\'opera corrisponde', async (t) => {
  let found = { Title: 'My Movie', Year: '2010', Type: 'movie', imdbID: 'tt0000001' };
  const film = { id: 8, title: 'Il mio film', original_title: 'My Movie', release_date: '2010-01-01' };
  fakeNet(t, {
    omdbapi: () => found,
    '/3/search/movie': () => ({ results: [] }),
    '/3/find/tt0000001': () => ({ movie_results: [film] }),
    '/3/movie/8?': () => film
  });
  const { fetchMetadata } = createMetadata(secrets({ tmdbKey: 'k', omdbKey: 'o' }));
  const query = { title: 'My Movie', year: '2010', typeHint: 'movie', preferredLanguage: 'it-IT' };
  const right = await fetchMetadata(query);
  assert.deepEqual([right.tmdbId, right.title, right.imdbId], ['8', 'Il mio film', 'tt0000001']);
  const right2 = found;
  for (const wrong of [{ Year: '1998' }, { Type: 'series' }, { Title: 'Altro' }]) {
    found = { ...right2, ...wrong };
    const result = await fetchMetadata(query);
    assert.deepEqual([result.tmdbId, result.imdbId, result.title], ['', '', ''], JSON.stringify(wrong));
  }
});

test('metadata: di una serie con ID TVDB trova la scheda TMDB giusta', async (t) => {
  const calls = fakeNet(t, {
    '/3/find/77?external_source=tvdb_id': () => ({ tv_results: [{ id: 9 }] }),
    '/3/tv/9/external_ids': () => ({ imdb_id: 'tt0000003', tvdb_id: 77 }),
    '/3/tv/9?': () => ({ id: 9, name: 'Serie', original_name: 'Serie', first_air_date: '2022-08-21' })
  });
  const { fetchMetadata } = createMetadata(secrets({ tmdbKey: 'k' }));
  const result = await fetchMetadata({ title: 'Omonima', tvdbId: '77', typeHint: 'tv-season' });
  assert.deepEqual([result.tmdbId, result.year, result.imdbId], ['9', '2022', 'tt0000003']);
  assert.ok(calls.every(({ url }) => !url.includes('/search/')));
});

test('metadata: dice se il titolo è su Netflix, e un errore non blocca la ricerca', async (t) => {
  let providers = { results: { IT: { flatrate: [{ provider_name: 'Netflix' }] } } };
  let details = { id: 9, name: 'Serie', first_air_date: '2026-09-21' };
  fakeNet(t, {
    '/3/tv/9/watch/providers': () => providers,
    '/3/tv/9/external_ids': () => ({}),
    '/3/tv/9/': () => ({}),
    '/3/tv/9?': () => details
  });
  const { fetchMetadata } = createMetadata(secrets({ tmdbKey: 'k' }));
  const check = async () => (await fetchMetadata({ title: 'Serie', typeHint: 'tv-season', forceTmdbId: '9', forceTmdbType: 'tv' })).isOnNetflix;
  assert.equal(await check(), true);
  providers = { results: { IT: { flatrate: [{ provider_name: 'Altro' }], buy: [{ provider_name: 'Netflix' }] } } };
  assert.equal(await check(), false);
  providers = new Response('no', { status: 500 });
  assert.equal(await check(), false);
  details = { ...details, networks: [{ name: 'Netflix' }] };
  providers = {};
  assert.equal(await check(), true, 'produzione Netflix');
});
