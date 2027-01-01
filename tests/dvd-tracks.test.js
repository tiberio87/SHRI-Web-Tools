'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { dropUnusedDvdTracks } = require('../server/services/media');

const info = (...track) => ({ media: { track } });
const types = ({ media }) => media.track.map((track) => `${track['@type']}${track.ID || ''}`);

test('DVD: le tracce dichiarate ma mai riprodotte non contano', () => {
  const disc = info({ '@type': 'General' }, { '@type': 'Video' }, { '@type': 'Audio', ID: '128' }, { '@type': 'Audio' }, { '@type': 'Audio', ID: {} }, { '@type': 'Text' });
  dropUnusedDvdTracks(disc, '/media/VIDEO_TS/VTS_01_0.IFO');
  assert.deepEqual(types(disc), ['General', 'Video', 'Audio128', 'Text'], 'senza nessun ID restano tutte');

  const file = info({ '@type': 'Audio', ID: '1' }, { '@type': 'Audio' });
  dropUnusedDvdTracks(file, '/media/film.mkv');
  assert.equal(file.media.track.length, 2, 'vale solo per i DVD');
  assert.doesNotThrow(() => dropUnusedDvdTracks(null, '/media/VIDEO_TS/VTS_01_0.IFO'));
});
