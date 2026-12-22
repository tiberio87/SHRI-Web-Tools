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
    '/3/movie/42': () => ({ id: 42, title: 'Film di prova', original_title: 'Test Movie', release_date: '2020-01-02' })
  });
  const { fetchMetadata } = createMetadata(secrets({ tmdbKey: 'chiave-server' }));
  const result = await fetchMetadata({ imdbId: 'tt0000001', typeHint: 'movie', tmdbKey: 'chiave-browser' });
  assert.equal(String(result.tmdbId), '42');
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
