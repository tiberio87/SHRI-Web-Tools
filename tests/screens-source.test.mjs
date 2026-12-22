import test from 'node:test';
import assert from 'node:assert/strict';
import { findStreamFile, getScreenshotsBlocker, pickDvdVob } from '../app/renderer/screens-source.js';

test('screenshot Blu-ray: si trova il file vero anche con maiuscole diverse', () => {
  const files = ['/m/Film/BDMV/BACKUP/00010.m2ts', '/m/Film/BDMV/STREAM/00010.m2ts', '/m/Film/BDMV/STREAM/00011.m2ts'];
  assert.equal(findStreamFile(files, '00010.M2TS'), '/m/Film/BDMV/STREAM/00010.m2ts');
  assert.equal(findStreamFile(files, '00099.M2TS'), '');
});

test('screenshot DVD: un VOB a metà del titolo principale, mai i menu', () => {
  const dir = '/m/Film/VIDEO_TS';
  const files = ['VIDEO_TS.VOB', 'VTS_01_0.VOB', 'VTS_01_1.VOB', 'VTS_02_3.VOB', 'VTS_02_1.VOB', 'VTS_02_2.VOB', 'VTS_02_0.VOB'].map((name) => `${dir}/${name}`);
  assert.equal(pickDvdVob(files, `${dir}/VTS_02_0.IFO`), `${dir}/VTS_02_2.VOB`);
  assert.equal(pickDvdVob(files, `${dir}/VTS_01_0.IFO`), `${dir}/VTS_01_1.VOB`);
  assert.equal(pickDvdVob([], `${dir}/VTS_01_0.IFO`), '');
});

test('upload: servono almeno 3 screenshot pronti e nessuna generazione in corso', () => {
  const ok = { ok: true, displayUrl: 'https://img.test/1.png' };
  const failed = { ok: false, error: 'imgbb: HTTP 400' };
  assert.equal(getScreenshotsBlocker([ok, ok, ok], false), '');
  assert.match(getScreenshotsBlocker([ok, ok, ok], true), /in corso/);
  assert.match(getScreenshotsBlocker([], false), /almeno 3.*pronti 0/);
  assert.match(getScreenshotsBlocker([ok, ok, failed], false), /pronti 2.*HTTP 400/);
});
