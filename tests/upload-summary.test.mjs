import test from 'node:test';
import assert from 'node:assert/strict';
import { describeUploadFacts, getUploadOutcome } from '../app/renderer/upload-summary.js';

test('riepilogo: i dati su una riga', () => {
  const tv = { category: 'TV', format: 'WEB-DL', resolution: '2160p', season: '01', episode: '05' };
  assert.equal(describeUploadFacts(tv), 'Serie TV · Stagione 1, episodio 5 · WEB-DL · 2160p');
  assert.equal(describeUploadFacts({ ...tv, isSeasonPack: true }), 'Serie TV · Stagione 1 completa · WEB-DL · 2160p');
  assert.equal(describeUploadFacts({ ...tv, episode: '01-02' }), 'Serie TV · Stagione 1, episodio 1-02 · WEB-DL · 2160p');
  assert.equal(
    describeUploadFacts({ category: 'MOVIE', format: 'Full Disc', resolution: '1080p', fullDisc: true, region: 'EUR' }),
    'Film · Full Disc · 1080p · Regione EUR'
  );
});

test('riepilogo: passaggi e pulsanti dopo la conferma', () => {
  const outcome = (values) => {
    const { steps, main, close, busy, canSave, showClient } = getUploadOutcome({ client: 'qBittorrent', canDownload: true, ...values });
    return [steps.map(({ status }) => status).join(' '), main, close, { busy, canSave, showClient }];
  };
  const idle = { busy: false, canSave: true, showClient: true };
  assert.deepEqual(outcome({ upload: 'loading' }), ['loading', '', 'Torna all’upload', { busy: true, canSave: false, showClient: false }]);
  assert.deepEqual(outcome({ upload: 'failed', error: 'No' }), ['missing', '', 'Torna all’upload', { busy: false, canSave: false, showClient: false }]);
  assert.deepEqual(outcome({ upload: 'ok' }), ['ok', 'Invia a qBittorrent', 'Chiudi', idle], 'interruttore spento: si può ancora inviare');
  assert.deepEqual(outcome({ upload: 'ok', torrent: 'loading' })[3].busy, true);
  assert.deepEqual(outcome({ upload: 'ok', torrent: 'ok', sending: 'ok' }), ['ok ok ok', '', 'Chiudi', { ...idle, showClient: false }]);
  assert.deepEqual(outcome({ upload: 'ok', torrent: 'ok', sending: 'failed' }), ['ok ok warn', 'Riprova l’invio', 'Chiudi', idle]);
  assert.deepEqual(outcome({ upload: 'ok', torrent: 'failed' }), ['ok warn', 'Invia a qBittorrent', 'Chiudi', idle]);
  assert.deepEqual(outcome({ upload: 'ok', client: null }), ['ok', '', 'Chiudi', { ...idle, showClient: false }]);
  assert.deepEqual(outcome({ upload: 'ok', canDownload: false }), ['ok warn', '', 'Chiudi', { busy: false, canSave: false, showClient: false }]);
});
