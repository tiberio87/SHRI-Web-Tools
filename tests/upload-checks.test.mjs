import test from 'node:test';
import assert from 'node:assert/strict';
import { filterByIds, filterUaDupes } from '../app/renderer/dupe-check.js';
import { getUploadChecks, summarizeUploadChecks } from '../app/renderer/upload-checks.js';

const READY = { dupes: { status: 'ok', count: 0 }, torrentReady: true, screensReady: 6 };
const summary = (extra) => summarizeUploadChecks(getUploadChecks({ ...READY, ...extra }));
const status = (extra, id) => getUploadChecks({ ...READY, ...extra }).find((check) => check.id === id).status;

test('controlli upload: tutto pronto', () => {
  assert.equal(summary({}), 'Tutto pronto.');
});

test('controlli upload: torrent, screenshot e descrizione bloccano', () => {
  assert.equal(summary({ torrentReady: false }), 'Manca: torrent.');
  assert.equal(summary({ torrentBusy: true, screensBusy: true }), 'Manca: torrent, screenshot.');
  assert.equal(summary({ screensBlocker: 'pochi', screensReady: 1 }), 'Manca: screenshot.');
  assert.equal(summary({ descriptionBlocker: 'nessuno screenshot' }), 'Manca: descrizione.');
});

test('controlli upload: nomi e duplicati avvisano soltanto', () => {
  assert.equal(summary({ badNames: 2, dupes: { status: 'dupe', count: 3 } }), 'Pronto. Da controllare: nomi, duplicati.');
  assert.equal(status({ dupes: { status: 'loading' } }, 'dupes'), 'loading');
  // Un controllo fallito non deve sembrare "nessun duplicato".
  assert.equal(status({ dupes: { status: 'error' } }, 'dupes'), 'warn');
  assert.equal(status({ dupes: { status: 'idle' } }, 'dupes'), 'warn');
});

test('duplicati: gli ID IMDb si confrontano come numeri', () => {
  const found = (entry) => filterByIds([entry], { tmdbId: 278, imdbId: 'tt0111161' }).items.length;
  assert.equal(found({ tmdbId: '278', imdbId: 111161 }), 1);
  assert.equal(found({ tmdbId: '278', imdbId: 0 }), 1);
  assert.equal(found({ tmdbId: '278', imdbId: 999 }), 0);
  assert.equal(found({ tmdbId: '279', imdbId: 111161 }), 0);
});

test('duplicati: contano solo le release dello stesso genere', () => {
  const meta = { name: 'Film.2020', type: 'REMUX', format: 'Remux', source: 'UHD BluRay', resolution: '2160p', hdr: 'DV', uhd: true, category: 'MOVIE', is_disc: false };
  const names = ['Film 2020 ITA 2160p UHD BluRay REMUX DV HEVC DTS-GRP', 'Film 2020 ITA 1080p BluRay REMUX AVC DTS-GRP', 'Film 2020 ITA 2160p NF WEB-DL DV H.265-GRP'];
  assert.deepEqual(filterUaDupes(names.map((name) => ({ name })), meta).map((item) => item.name), [names[0]]);
});
