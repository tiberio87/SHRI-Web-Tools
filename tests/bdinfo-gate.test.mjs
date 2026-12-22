import test from 'node:test';
import assert from 'node:assert/strict';
import { state } from '../app/renderer/state.js';
import { getBdInfoBlocker, getBdInfoCandidates } from '../app/renderer/parsing-tools.js';

const EMPTY = { bdInfoLoading: false, bdInfoError: '', bdInfoRaw: '', bdInfoSelectedPlaylist: '', bdInfoScannedPlaylist: '', bdInfoPlaylists: [] };
const disc = (extra) => Object.assign(state, EMPTY, { kind: 'dir', videoFiles: ['/media/Film/BDMV/STREAM/00010.m2ts'] }, extra);

test('Blu-ray: si prosegue solo con la scansione della playlist selezionata', () => {
  disc({ bdInfoSelectedPlaylist: '00800.MPLS' });
  assert.match(getBdInfoBlocker(), /scansiona prima/);
  disc({ bdInfoLoading: true });
  assert.match(getBdInfoBlocker(), /in corso/);
  disc({ bdInfoError: 'Operazione annullata.', bdInfoRaw: 'parziale' });
  assert.match(getBdInfoBlocker(), /annullata/);
  const scanned = { bdInfoRaw: 'report', bdInfoSelectedPlaylist: '00800.MPLS', bdInfoScannedPlaylist: '00800.MPLS' };
  disc(scanned);
  assert.equal(getBdInfoBlocker(), '');
  disc({ ...scanned, bdInfoSelectedPlaylist: '00801.MPLS' });
  assert.match(getBdInfoBlocker(), /00801\.MPLS.*00800\.MPLS/);
});

test('file, stagioni e DVD non aspettano BDInfo', () => {
  disc({ kind: 'file', videoFiles: ['/media/film.mkv'] });
  assert.equal(getBdInfoBlocker(), '');
  disc({ videoFiles: ['/media/Serie/S01E01.mkv', '/media/Serie/S01E02.mkv'] });
  assert.equal(getBdInfoBlocker(), '');
  disc({ videoFiles: ['/media/Film/VIDEO_TS/VTS_01_1.VOB'] });
  assert.equal(getBdInfoBlocker(), '');
});

test('playlist: quelle brevi si nascondono, ma non se il disco ha solo quelle', () => {
  const names = () => getBdInfoCandidates().map((item) => item.playlist);
  disc({ bdInfoPlaylists: [{ playlist: 'corta', durationSeconds: 60 }, { playlist: 'extra', durationSeconds: 900 }, { playlist: 'film', durationSeconds: 7200 }] });
  assert.deepEqual(names(), ['film', 'extra']);
  disc({ bdInfoPlaylists: [{ playlist: 'a', durationSeconds: 60 }, { playlist: 'b', durationSeconds: 300 }] });
  assert.deepEqual(names(), ['b', 'a']);
});
