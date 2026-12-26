import assert from 'node:assert/strict';
import test from 'node:test';
import { sortEntries } from '../app/renderer/file-browser.js';
import { countResults, filterEntries, formatEpisode, toCsv } from '../app/renderer/history-tools.js';

const at = (day, hour = 12) => new Date(2026, 11, day, hour).getTime();
const entries = [
  { title: 'Il Faro 2024 1080p WEB-DL-GRP', category: 'MOVIE', type: 'WEBDL', resolution: '1080p', createdAt: at(20, 23), ids: { tmdb: 42, imdb: '0111161' } },
  { title: 'Isola S01 2160p-ABC', category: 'TV', type: 'ENCODE', resolution: '2160p', createdAt: at(22), moderation: true, ids: { tmdb: 420 } },
  { title: 'Rotto', category: 'MOVIE', type: 'ENCODE', createdAt: at(25), status: 'error', moderation: true, ids: {} }
];
const titles = (filters) => filterEntries(entries, filters).map((entry) => entry.title.split(' ')[0]);

test('storico: ricerca per testo, ID e date', () => {
  assert.deepEqual(titles({ query: 'il.faro grp' }), ['Il']);
  assert.deepEqual(titles({ query: 'tt0111161' }), ['Il']);
  assert.deepEqual(titles({ query: 'imdb:tt111161' }), ['Il']);
  assert.deepEqual(titles({ query: 'tmdb:42' }), ['Il']);
  assert.deepEqual(titles({ from: '2026-12-20', to: '2026-12-20' }), ['Il']);
  assert.deepEqual(titles({ category: 'MOVIE', type: 'ENCODE' }), ['Rotto']);
  assert.deepEqual(titles({}), ['Il', 'Isola', 'Rotto']);
  assert.deepEqual(countResults(entries), { all: 3, success: 1, moderation: 1, error: 1 });
});

test('storico: stagione ed episodio', () => {
  assert.equal(formatEpisode({ season: 'S01', episode: '0' }), 'S01');
  assert.equal(formatEpisode({ season: 1, episode: 'E05' }), 'S01E05');
  assert.equal(formatEpisode({ season: 0, episode: 3 }), 'S00E03');
  assert.equal(formatEpisode({ season: '', episode: '' }), '');
});

test('storico: il CSV protegge separatori e formule', () => {
  const csv = toCsv([{ title: '=1+1;"x"', createdAt: 0, ids: {} }]);
  assert.ok(csv.startsWith('\uFEFFData;Titolo;'));
  assert.ok(csv.includes(`"'=1+1;""x"""`));
});

test('file: ordinamento con le cartelle sempre sopra', () => {
  const list = [
    { name: 'Ep 10', kind: 'file', size: 1, mtime: 3 },
    { name: 'Ep 2', kind: 'file', size: 9, mtime: 1 },
    { name: 'z', kind: 'dir', mtime: 2 }
  ];
  const names = (order) => sortEntries(list, order).map((entry) => entry.name);
  assert.deepEqual(names('name-asc'), ['z', 'Ep 2', 'Ep 10']);
  assert.deepEqual(names('date-desc'), ['z', 'Ep 10', 'Ep 2']);
  assert.deepEqual(names('size-desc'), ['z', 'Ep 2', 'Ep 10']);
});
