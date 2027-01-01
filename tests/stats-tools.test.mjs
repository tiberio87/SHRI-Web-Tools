import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFlow, buildHeatmap, buildMatrix, buildTimeline, change, collect, dayKey, distribute, firstActivity, formatBytes, formatTime,
  resolvePeriod, timelineToCsv
} from '../app/renderer/stats-tools.js';

const now = new Date(2026, 2, 31, 15); // il 29 marzo cambia l'ora: un giorno dura 23 ore
const at = (month, day, hour = 12) => new Date(2026, month - 1, day, hour).getTime();
const hour = (time) => new Date(time).toISOString().slice(0, 13);
const upload = (time, extra = {}) => ({ at: time, outcome: 'success', category: 'MOVIE', type: 'WEB-DL', resolution: '1080p', video: 'AVC (H.264)', hdr: 'SDR', bytes: 100, seconds: 60, ...extra });
const days = ({ start, end }) => [dayKey(start), dayKey(end)];

test('periodi: estremi e confronto con quello precedente', () => {
  const period = (id, options) => resolvePeriod(id, { now, ...options });
  assert.deepEqual(days(period('today')), ['2026-03-31', '2026-04-01']);
  assert.deepEqual(days(period('7d')), ['2026-03-25', '2026-04-01']);
  assert.deepEqual(days(period('7d').previous), ['2026-03-18', '2026-03-25']);
  assert.deepEqual(days(period('month')), ['2026-03-01', '2026-04-01']);
  assert.deepEqual(days(period('lastMonth')), ['2026-02-01', '2026-03-01']);
  assert.deepEqual(days(period('lastMonth').previous), ['2026-01-01', '2026-02-01']);
  assert.deepEqual(days(period('custom', { from: '2026-03-10', to: '2026-03-01' })), ['2026-03-01', '2026-03-11'], 'date invertite');
  const all = period('all', { first: at(1, 5) });
  assert.deepEqual([...days(all), all.previous], ['2026-01-05', '2026-04-01', null]);
});

test('riepilogo: solo il periodo scelto, esiti e conteggi', () => {
  const data = {
    uploads: [upload(at(3, 1)), upload(at(3, 30)), upload(at(3, 31), { outcome: 'moderation', bytes: 50 }), upload(at(3, 31), { outcome: 'error', bytes: 999 })],
    hours: {
      [hour(at(3, 30))]: { 'api|tmdb|ok': [3, 300, 0], 'api|tmdb|error': [1, 100, 0], 'image|imgbb|ok': [2, 10, 5], 'torrent|created': [1, 2000, 4000], 'torrent|reused': [1, 0, 8000], 'dupes|found': [1, 0, 0], 'dupes|clear': [3, 0, 0] },
      [hour(at(3, 1))]: { 'api|tmdb|ok': [50, 0, 0] }
    }
  };
  const result = collect(data, resolvePeriod('7d', { now }));
  assert.equal(result.attempts, 3);
  assert.equal(result.successes, 2);
  assert.equal(result.bytes, 150, 'i falliti non contano nei dati caricati');
  assert.equal(result.calls, 6);
  assert.deepEqual(result.family('api', { tmdb: 'TMDB' })[0], { id: 'tmdb', label: 'TMDB', times: 4, ok: 3, errors: 1, bytes: 0, average: 100 });
  assert.equal(result.speed, 2000);
  assert.equal(result.savedSeconds, 4);
  assert.equal(result.newRate, 75);
  assert.equal(firstActivity(data), new Date(`${hour(at(3, 1))}:00:00Z`).getTime());
  const none = collect({ uploads: [], hours: {} }, resolvePeriod('today', { now }));
  assert.deepEqual([none.successRate, none.newRate, none.callRate, none.averageBytes], [null, null, null, 0]);
  assert.deepEqual([change(3, 2), change(1, 0)], [50, null]);
});

test('andamento: giorni, settimane e mesi senza buchi né doppioni', () => {
  const data = { uploads: [upload(at(3, 29, 1)), upload(at(3, 29, 23), { outcome: 'error' })], hours: { [hour(at(3, 29))]: { 'api|x|ok': [4, 0, 0], 'torrent|created': [1, 1, 7] } } };
  const daily = buildTimeline(data, resolvePeriod('30d', { now }));
  assert.equal(daily.unit, 'day');
  assert.equal(new Set(daily.rows.map(({ key }) => key)).size, 30);
  const day = daily.rows.find(({ key }) => key === '2026-03-29');
  assert.deepEqual([day.attempts, day.success, day.error, day.calls, day.bytes, day.hashed], [2, 1, 1, 4, 100, 7]);
  const weekly = buildTimeline(data, resolvePeriod('1y', { now }));
  assert.equal(weekly.unit, 'week');
  assert.equal(weekly.rows.reduce((sum, { attempts }) => sum + attempts, 0), 2);
  assert.equal(buildTimeline(data, { start: new Date(2020, 0, 1), end: new Date(2026, 3, 1) }).unit, 'month');
  assert.match(timelineToCsv(daily), /^\uFEFFDal;Al;Tentativi.*\r\n2026-03-02;2026-03-02;0;/);
});

test('calendario: 53 settimane da lunedì e giorni consecutivi', () => {
  const { cells, longest, active, maximum } = buildHeatmap({ uploads: [at(3, 28), at(3, 29), at(3, 30), at(3, 30), at(3, 1)].map((time) => upload(time)) }, now);
  assert.equal(cells[0].date.getDay(), 1);
  assert.equal(dayKey(cells.at(-1).date), '2026-03-31');
  assert.deepEqual([longest, active, maximum], [3, 4, 2]);
});

test('gruppi: classifica, tabella delle risoluzioni e percorso', () => {
  const uploads = [upload(1), upload(2, { resolution: '2160p', hdr: 'HDR10', video: 'HEVC (H.265)' }), upload(3, { category: 'TV', outcome: 'error' }), upload(4, { resolution: '' })];
  assert.deepEqual(distribute(uploads, ({ category }) => category).map(({ label, value, bytes }) => [label, value, bytes]), [['MOVIE', 3, 300], ['TV', 1, 100]]);
  const matrix = buildMatrix(uploads);
  assert.deepEqual(matrix.rows, [{ resolution: '2160p', values: [0, 1] }, { resolution: '1080p', values: [2, 0] }]);
  assert.deepEqual(buildFlow(uploads), [{ from: 'Film', to: 'success', value: 3 }, { from: 'Serie TV', to: 'error', value: 1 }]);
});

test('formati', () => {
  assert.deepEqual([0, 1536, 5 * 1024 ** 3, 1.25 * 1024 ** 4].map(formatBytes), ['0 B', '2 KiB', '5 GiB', '1,3 TiB']);
  assert.deepEqual([0, 0.85, 4.24, 200, 3600, 18720].map(formatTime), ['0 s', '850 ms', '4,2 s', '3 min 20 s', '1 h', '5 h 12 min']);
});
