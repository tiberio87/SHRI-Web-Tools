'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createRememberedIds } = require('../server/services/remembered-ids');
const { tempDir } = require('./helpers/temp');

test('ID ricordati: si salvano, seguono le rinomine e si dimenticano', (t) => {
  const store = createRememberedIds({ dataDir: tempDir(t, 'data') });
  const get = (path) => store.get({ path }).ids;
  store.save({ path: '/media/Serie/Ep1.mkv', ids: { tmdb: 42, type: 'tv', imdb: 'tt0111161', tvdb: '', mal: null, altro: 'x' } });
  store.save({ path: '/media/Serie', ids: { tmdb: '42', type: 'tv' } });
  store.save({ path: '/media/Serie 2', ids: { tmdb: '7', type: 'movie' } });
  assert.deepEqual(get('/media/Serie/Ep1.mkv'), { tmdb: '42', imdb: '0111161', type: 'tv' });
  assert.equal(get('/media/altro.mkv'), null);

  // Prima il file, poi la cartella: come le esegue la rinomina.
  store.follow([
    { from: '/media/Serie/Ep1.mkv', to: '/media/Serie/Serie.S01E01.mkv' },
    { from: '/media/Serie', to: '/media/Serie.S01' }
  ]);
  assert.equal(get('/media/Serie/Ep1.mkv'), null);
  assert.equal(get('/media/Serie.S01/Serie.S01E01.mkv').tmdb, '42');
  assert.equal(get('/media/Serie.S01').tmdb, '42');
  assert.equal(get('/media/Serie 2').tmdb, '7', 'un nome simile non si tocca');

  store.save({ path: '/media/Serie 2', ids: {} });
  assert.equal(get('/media/Serie 2'), null);
  assert.equal(get('/constructor'), null);
  assert.throws(() => store.save({ path: 'relativo', ids: {} }), { status: 400 });
});
