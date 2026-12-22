'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { lookupScene, releaseNameOf } = require('../server/services/scene-lookup');
const { buildScreenshotTimes } = require('../server/services/frame');
const { fakeNet } = require('./helpers/fake-net');
const { tempDir } = require('./helpers/temp');

const release = 'Serie.S01E02.1080p.WEB.H264-GRP';

test('Scene: nome da cercare', () => {
  assert.equal(releaseNameOf(`${release}.mkv`), release);
  assert.equal(releaseNameOf('Film 2020 1080p BluRay x264-GRP.mkv'), 'Film.2020.1080p.BluRay.x264-GRP');
  assert.equal(releaseNameOf('Film.2020.WEB-DL.H.264-GRP'), 'Film.2020.WEB-DL.H.264-GRP');
  for (const name of ['Vacanze.mkv', 'Film.2020-NoGroup.mkv', 'Film?.2020-GRP', 'Film [x]-GRP.mkv']) {
    assert.equal(releaseNameOf(name), '', name);
  }
});

test('Scene: se srrDB non la conosce si prova predb.net', async (t) => {
  const calls = fakeNet(t, {
    'api.srrdb.com': () => ({ results: [{ release: `${release}2`, imdbId: '1', hasNFO: 'yes' }], resultsCount: 1 }),
    'api.predb.net': () => ({ status: 'success', data: [{ release: release.toUpperCase() }] })
  });
  const found = await lookupScene({ base: `${release}.mkv`, cacheDir: tempDir(t) });
  assert.deepEqual(found, { ok: true, scene: true, sceneName: release.toUpperCase(), source: 'predb', imdb: '', nfoPath: '' });
  assert.equal(calls.length, 2);
});

test('Scene: un archivio che non risponde non vale come "non trovata"', async (t) => {
  let down = true;
  fakeNet(t, {
    'api.srrdb.com': () => (down ? new Response('', { status: 503 }) : { results: [] }),
    'api.predb.net': () => ({ status: 'success', results: 0, message: 'No results found.' })
  });
  const options = { base: release, cacheDir: tempDir(t) };
  const failed = await lookupScene(options);
  assert.equal(failed.ok, false);
  assert.match(failed.error, /503/);
  down = false;
  assert.deepEqual(await lookupScene(options), { ok: true, scene: false });
});

test('Scene: una pagina web al posto dell\'NFO viene scartata', async (t) => {
  fakeNet(t, {
    '/search/r:': () => ({ results: [{ release, imdbId: null, hasNFO: 'yes' }] }),
    '/v1/nfo/': () => ({ nfo: ['grp.nfo'] }),
    'grp.nfo': () => '<!DOCTYPE html><title>Verifica</title>'
  });
  const found = await lookupScene({ base: release, cacheDir: tempDir(t) });
  assert.equal(found.scene, true);
  assert.equal(found.nfoPath, '');
});

test('screenshot: istanti crescenti, distanziati e lontani da inizio e fine', () => {
  for (const [duration, count, type] of [[7200, 6, 'movie'], [1320, 4, 'tv-episode'], [1440, 12, 'anime-episode'], [3, 2, '']]) {
    const times = buildScreenshotTimes(duration, count, type);
    assert.equal(times.length, count);
    assert.ok(times[0] > duration * 0.06 && times.at(-1) < duration * 0.9);
    const gaps = times.slice(1).map((time, index) => time - times[index]);
    assert.ok(gaps.every((gap) => gap > 0 && Math.abs(gap - gaps[0]) < 0.01));
  }
  assert.ok(buildScreenshotTimes(1000, 6, 'tv-episode')[0] > buildScreenshotTimes(1000, 6, 'movie')[0]);
  assert.equal(buildScreenshotTimes(1000, 99).length, 12);
  assert.deepEqual(buildScreenshotTimes(0, 6), []);
  assert.deepEqual(buildScreenshotTimes(NaN, 6), []);
});
