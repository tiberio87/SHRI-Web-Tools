import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window ??= {};
globalThis.document ??= { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
const { state } = await import('../app/renderer/state.js');
const { createUploadKit } = await import('../app/renderer/upload-kit.js');
const { formatLangName, getBdInfoAudioLang } = await import('../app/renderer/media-utils.js');

const FORM = { type: 'movie', title: 'Film', year: '2020', resolution: '1080p', hdrTokens: [], source: '', format: 'WEB-DL', videoCodec: 'H.264', audioCodec: 'DD+', audioChannels: '5.1', audioMeta: '', tag: 'GRP' };

async function describe(form, values) {
  Object.assign(state, {
    metadata: { title: 'Film', tmdbOverview: 'La\ntrama.', tmdbId: 42, tmdbType: 'movie', imdbId: 'tt0000001' },
    bdInfoParsed: null, screenshots: [], targetPath: '/m/Film', mainVideo: '/m/Film.mkv', kind: 'file', totalSize: 0
  }, values);
  const kit = createUploadKit({
    getFormState: () => ({ ...FORM, ...form }),
    getAudioOverrides: () => values.audio || {},
    getPathBaseName: (value) => value.split('/').pop(),
    uploadOptions: { value: () => '', applyTo: (settings) => settings },
    loadSettings: () => ({}),
    logDebug() {}
  });
  return kit.buildUploadDescription({ ...FORM, ...form });
}

const media = (video, audio, general = {}) => ({ media: { track: [
  { '@type': 'General', FileSize: '2147483648', Duration: '5400', OverallBitRate: '3000000', ...general },
  { '@type': 'Video', Format: 'AVC', BitDepth: '8', Width: '1920', Height: '1080', DisplayAspectRatio: '1.778', ...video },
  { '@type': 'Audio', Format: 'E-AC-3', Channels: '6', BitRate: '448000', Language: 'it', ...audio }
] } });

test('descrizione: trama, link e sezioni restano al loro posto', async () => {
  const text = await describe({}, { mediaInfo: media() });
  const order = ['--- FILM ---', '--- RIASSUNTO ---', 'La trama.', '--- SCREENS ---', '--- LINKS ---', 'https://www.imdb.com/title/tt0000001/', 'https://www.themoviedb.org/movie/42', 'INFO GENERALI', '--- RELEASE NOTES ---', '--- SHOUTOUTS ---'];
  const positions = order.map((part) => text.indexOf(part));
  assert.ok(positions.every((position) => position >= 0), String(positions));
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
});

test('descrizione: codec come nel titolo, nessun bitrate a zero', async () => {
  const text = await describe({}, { mediaInfo: media() });
  assert.match(text, /WEB-DL H\.264 DD\+ 5\.1 Italiano/);
  assert.match(text, /Compressore\s+: H\.264/);
  assert.match(text, /2\.0 GiB/);
  assert.doesNotMatch(text, /x264|: 0(\.0)? [kM]b\/s/);
});

test('descrizione: un DVD mostra nome e dimensione del disco, non dell’IFO', async () => {
  const text = await describe({ format: 'Full Disc', source: 'PAL DVD5', resolution: '576i', videoCodec: 'MPEG-2', audioCodec: 'DD' }, {
    kind: 'dir', targetPath: '/m/Film.DVD', mainVideo: '/m/Film.DVD/VIDEO_TS/VTS_01_0.IFO', totalSize: 4 * 1024 ** 3,
    mediaInfo: media({ Format: 'MPEG Video' }, { Format: 'AC-3' }, { FileSize: '20000' })
  });
  assert.match(text, /Nome File\s+: Film\.DVD/);
  assert.match(text, /4\.0 GiB/);
  assert.match(text, /576i PAL DVD5 MPEG-2 DD 5\.1/);
});

test('descrizione: nei Blu-ray l’audio della riga info viene da BDInfo', async () => {
  const text = await describe({ format: 'Full Disc', source: 'BluRay', videoCodec: 'AVC', audioCodec: 'DD', audioChannels: '1.0' }, {
    mediaInfo: media({}, { Format: 'AC-3', Channels: '1', Language: '' }),
    bdInfoParsed: { audioLines: ['DTS-HD Master Audio     Italian         3000 kbps       5.1 / 48 kHz'] },
    audio: { audioCodec: 'DTS-HD MA', audioChannels: '5.1' }
  });
  assert.match(text, /1080p Blu-ray AVC DTS-HD MA 5\.1 Italiano/);
});

test('nomi delle lingue: per esteso anche quelle meno comuni', () => {
  assert.equal(formatLangName('da'), 'Danese');
  assert.equal(formatLangName('cs'), 'Ceco');
  assert.equal(formatLangName('Italian'), 'Italiano');
  assert.equal(formatLangName(''), '');
  assert.equal(getBdInfoAudioLang('Dolby Digital Audio     English         448 kbps'), 'English');
});
