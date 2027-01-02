import test from 'node:test';
import assert from 'node:assert/strict';
import titleSearch from '../server/services/title-search.js';
import { getRuntimeMinutes, isSameWork, readTagIds } from '../app/renderer/auto-detect.js';

const film = (id, title, year, extra = {}) => ({ id, title, release_date: year ? `${year}-05-01` : '', ...extra });

// `index`: cosa risponde TMDB a ogni titolo cercato.
async function find(query, index, runtimes = {}) {
  const asked = [];
  const { first, candidates = [] } = await titleSearch.findTitle({
    type: 'movie',
    year: '',
    search: async (title, year) => {
      asked.push(title);
      return (index[title] || []).filter((item) => !year || (item.release_date || item.first_air_date).startsWith(year));
    },
    searchSimilar: async () => [],
    getRuntime: async (id) => runtimes[id] || 0,
    ...query
  });
  return { id: first?.id, candidates: candidates.map(({ id }) => id), asked };
}

test('omonimi: decide la durata, altrimenti si chiede', async () => {
  const index = { Duna: [film(1, 'Duna', 1984), film(2, 'Duna', 2021), film(3, 'Duna - Parte due', 2024)] };
  const runtimes = { 1: 137, 2: 155 };
  assert.deepEqual(await find({ title: 'Duna', runtime: 154 }, index, runtimes), { id: 2, candidates: [], asked: ['Duna'] });
  assert.deepEqual((await find({ title: 'Duna' }, index, runtimes)).candidates, [1, 2]);
  assert.deepEqual((await find({ title: 'Duna', runtime: 146 }, index, runtimes)).candidates, [1, 2], 'vanno bene entrambi');
  assert.deepEqual((await find({ title: 'Duna', runtime: 90 }, index, runtimes)).candidates, [1, 2], 'nessuno');
  const dated = await find({ title: 'Duna', year: '1984' }, index);
  assert.deepEqual([dated.id, dated.candidates], [1, []]);
});

test('lo stesso titolo vince su uno simile, e uno simile vicino su uno diverso dell\'anno', async () => {
  const same = await find({ title: 'Il treno', year: '2020' }, { 'Il treno': [film(1, 'Il treno dei ricordi', 2020), film(2, 'Il treno', 2020)] });
  assert.deepEqual([same.id, same.candidates], [2, []]);
  const near = await find({ title: 'Il treno', year: '2021' }, { 'Il treno': [film(1, 'Tutt\'altro', 2021), film(2, 'Il treno', 2020)] });
  assert.deepEqual([near.id, near.candidates], [2, []]);
});

test('numeri romani, doppio titolo e titolo accorciato', async () => {
  assert.equal((await find({ title: 'Il boxeur II' }, { 'Il boxeur 2': [film(1, 'Il boxeur 2', 1979)] })).id, 1);
  assert.equal((await find({ title: 'Il boxeur 2' }, { 'Il boxeur II': [film(1, 'Il boxeur II', 1979)] })).id, 1);
  assert.equal((await find({ title: 'Uno strano film AKA A Strange Movie' }, { 'A Strange Movie': [film(1, 'Lo strano', 1990, { original_title: 'A Strange Movie' })] })).id, 1);
  const index = { 'Il lungo viaggio': [film(1, 'Il lungo viaggio', 1999)] };
  assert.equal((await find({ title: 'Il lungo viaggio restaurato', year: '1999' }, index)).id, 1);
  const unsure = await find({ title: 'Il lungo viaggio restaurato' }, index);
  assert.deepEqual([unsure.id, unsure.candidates], [undefined, [1]], 'senza anno si chiede');
  assert.equal((await find({ title: 'Mai visto prima', year: '1999' }, {})).id, undefined);
});

test('serie: l\'anno può essere quello della stagione', async () => {
  const show = (id, name, year) => ({ id, name, first_air_date: `${year}-01-01` });
  const index = { Serie: [show(1, 'Serie', 2022), show(2, 'Serie', 2030)] };
  const result = await find({ title: 'Serie', year: '2024', type: 'tv' }, index);
  assert.deepEqual([result.id, result.candidates], [1, []]);
});

const info = (general) => ({ media: { track: [{ '@type': 'General', ...general }] } });

test('ID dai tag del MKV', () => {
  const extra = { IMDB: 'tt0365830', TMDB: 'movie/2179' };
  assert.deepEqual(readTagIds(info({ extra }), false), { tmdb: '2179', imdb: 'tt0365830', tvdb: '', type: 'movie', from: 'tag MKV' });
  assert.equal(readTagIds(info({ extra }), true), null, 'un film non vale per una serie, e l\'IMDb può essere di un episodio');
  assert.equal(readTagIds(info({ extra: { tvdb2: 'series/77' } }), true).tvdb, '77');
  assert.equal(readTagIds(info({ extra: { TMDB: 'altro' } }), false), null);
  assert.equal(readTagIds(null, false), null);
});

test('durata e controllo degli ID trovati', () => {
  assert.equal(getRuntimeMinutes(info({ Duration: '5640.12' })), 94);
  assert.equal(getRuntimeMinutes(info({ Duration: '1 h 34 min' })), 94);
  assert.equal(getRuntimeMinutes(null), 0);
  const guess = { title: 'My Movie', year: '2006' };
  assert.ok(isSameWork(guess, { tmdbId: '1', title: 'Il mio film', year: '2007' }));
  assert.ok(isSameWork(guess, { tmdbId: '1', title: 'Il mio film', originalTitle: 'My Movie', year: '1990' }));
  assert.ok(!isSameWork(guess, { tmdbId: '1', title: 'Altro', originalTitle: 'Other', year: '1990' }));
  assert.ok(!isSameWork(guess, {}));
});
