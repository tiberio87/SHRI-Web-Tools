import test from 'node:test';
import assert from 'node:assert/strict';
import { createRenameTools, isUhdRelease } from '../app/renderer/rename.js';
import { detectAudioMeta, mapAudioCodec } from '../app/renderer/media-utils.js';
import { createMetadataTools } from '../app/renderer/metadata.js';
import { applyFolderRenamePath, applyPathMappings, isSamePath, sanitizeName } from '../app/renderer/path-utils.js';
import { buildMkvTitle, collectTrackEdits, formatEpisodeToken, pickReferenceLayout } from '../app/renderer/mkv-titles.js';

const metadata = createMetadataTools({ state: {}, ui: {}, logDebug() {} });

const BASE = {
  type: 'movie',
  title: 'Il Film: parte 2',
  year: '2020',
  includeYear: true,
  languageTag: 'ITA - ENG',
  resolution: '1080p',
  hdrTokens: [],
  audioCodec: 'DD+',
  audioChannels: '5.1',
  videoCodec: 'H.264',
  tag: 'GRP',
  allowNoGroupTag: true
};

function tools(state = {}, form = BASE) {
  return createRenameTools({
    state: { videoFiles: [], episodeMap: {}, ...state },
    ui: { selectedPath: {} },
    getFormState: () => form,
    guessMetadataFromName: metadata.guessMetadataFromName,
    parseSeasonEpisodeRange: metadata.parseSeasonEpisodeRange,
    episodeKey: metadata.episodeKey,
    setHint() {},
    languageCodesPattern: 'ITA|ENG',
    getServiceCodes: () => ['NF', 'AMZN']
  });
}

const title = (form) => tools().computeBaseName({ ...BASE, ...form }, { tokenStyle: 'title' });
const file = (form) => tools().computeBaseName({ ...BASE, ...form }, { separatorStyle: 'dots' });

test('titolo: ordine dei campi per ogni formato', () => {
  assert.equal(title({ format: 'WEB-DL', service: 'NF' }), 'Il Film parte 2 2020 ITA - ENG 1080p NF WEB-DL DD+ 5.1 H.264-GRP');
  assert.equal(title({ format: 'Encode', source: 'BluRay', videoCodec: 'x264' }), 'Il Film parte 2 2020 ITA - ENG 1080p BluRay DD+ 5.1 x264-GRP');
  assert.equal(
    title({ format: 'Remux', source: 'UHD BluRay', resolution: '2160p', hdrTokens: ['DV', 'HDR10+'], videoCodec: 'HEVC', audioCodec: 'TrueHD', audioChannels: '7.1', audioMeta: 'Atmos', uhd: true }),
    'Il Film parte 2 2020 ITA - ENG 2160p UHD BluRay REMUX DV HDR10+ HEVC TrueHD 7.1 Atmos-GRP'
  );
  assert.equal(
    title({ format: 'Full Disc', source: 'BluRay', region: 'EUR', videoCodec: 'AVC', audioCodec: 'DTS-HD MA' }),
    'Il Film parte 2 2020 1080p EUR Blu-ray AVC DTS-HD MA 5.1-GRP'
  );
});

test('titolo: UHD mai per le release WEB', () => {
  assert.doesNotMatch(title({ format: 'WEB-DL', service: 'NF', resolution: '2160p', uhd: true }), /UHD/);
  assert.match(title({ format: 'Encode', source: 'BluRay', resolution: '2160p', uhd: true }), /2160p UHD BluRay/);
});

test('UHD: solo i 2160p da disco, serie comprese (regola 9.5.11)', () => {
  const uhd = (format, source, resolution = '2160p') => isUhdRelease({ format, source, resolution });
  assert.ok(uhd('Remux', 'BluRay') && uhd('Full Disc', 'BluRay') && uhd('Encode', 'UHD BluRay'));
  assert.ok(!uhd('WEB-DL', '') && !uhd('WEBRip', '') && !uhd('', '') && !uhd('Encode', '') && !uhd('Remux', 'BluRay', '1080p'));
  assert.match(
    title({ type: 'tv-season', season: '1', format: 'Remux', source: 'BluRay', resolution: '2160p', uhd: true }),
    /S01 ITA - ENG 2160p UHD BluRay REMUX/
  );
});

test('titolo: episodi, multi-episodio e stagioni', () => {
  const tv = { format: 'WEB-DL', service: 'NF', includeYear: false, season: '1' };
  assert.match(title({ ...tv, type: 'tv-episode', episode: '2', episodeTitle: 'Pilota' }), /^Il Film parte 2 S01E02 Pilota ITA/);
  assert.match(title({ ...tv, type: 'tv-episode', episode: '2', episodeEnd: '3', episodeTitle: 'Pilota' }), /S01E02E03 ITA/);
  assert.match(title({ ...tv, type: 'tv-season' }), /^Il Film parte 2 S01 ITA/);
});

test('nome file: punti, DDP e HDR10Plus', () => {
  assert.equal(
    file({ format: 'WEB-DL', service: 'NF', hdrTokens: ['HDR10+'] }),
    'Il.Film.parte.2.2020.ITA-ENG.1080p.NF.WEB-DL.DDP5.1.HDR10Plus.H.264-GRP'
  );
});

test('audio: codec e Atmos riconosciuti da MediaInfo, scritti secondo le regole', () => {
  const cases = [
    [{ Format: 'E-AC-3', Format_Commercial_IfAny: 'Dolby Digital Plus with Dolby Atmos', Format_AdditionalFeatures: 'JOC' }, '5.1', 'DD+ 5.1 Atmos', 'DDP5.1.Atmos'],
    [{ Format: 'E-AC-3', Format_Commercial_IfAny: 'Dolby Digital Plus' }, '2.0', 'DD+ 2.0', 'DDP2.0'],
    [{ Format: 'AC-3', Format_Commercial_IfAny: 'Dolby Digital' }, '5.1', 'DD 5.1', 'DD5.1'],
    [{ Format: 'AC-3', Format_Commercial_IfAny: 'Dolby Digital EX' }, '5.1', 'DD-EX 5.1', 'DD-EX.5.1'],
    [{ Format: 'AAC', Format_AdditionalFeatures: 'LC' }, '2.0', 'AAC 2.0', 'AAC2.0'],
    [{ Format: 'MLP FBA', Format_Commercial_IfAny: 'Dolby TrueHD with Dolby Atmos', Format_AdditionalFeatures: '16-ch' }, '7.1', 'TrueHD 7.1 Atmos', 'TrueHD.7.1.Atmos'],
    [{ Format: 'DTS', Format_Commercial_IfAny: 'DTS-HD Master Audio', Format_AdditionalFeatures: 'XLL' }, '5.1', 'DTS-HD MA 5.1', 'DTS-HD.MA.5.1'],
    [{ Format: 'DTS', Format_Commercial_IfAny: 'DTS-HD High Resolution Audio', Format_AdditionalFeatures: 'XBR' }, '5.1', 'DTS-HD HRA 5.1', 'DTS-HD.HRA.5.1'],
    [{ Format: 'DTS', Format_Commercial_IfAny: 'DTS-HD MA + DTS:X', Format_AdditionalFeatures: 'XLL X' }, '7.1', 'DTS:X 7.1', 'DTSX.7.1'],
    [{ Format: 'DTS', Format_Commercial_IfAny: 'DTS-HD MA + IMAX Enhanced', Format_AdditionalFeatures: 'XLL X IMAX' }, '7.1', 'DTS:X 7.1', 'DTSX.7.1'],
    [{ Format: 'DTS', Format_Commercial_IfAny: 'DTS-ES Matrix', Format_AdditionalFeatures: 'ES' }, '6.1', 'DTS-ES 6.1', 'DTS-ES.6.1'],
    [{ Format: 'DTS' }, '5.1', 'DTS 5.1', 'DTS.5.1'],
    [{ Format: 'FLAC' }, '2.0', 'FLAC 2.0', 'FLAC.2.0'],
    [{ Format: 'Opus' }, '2.0', 'OPUS 2.0', 'OPUS.2.0'],
    [{ Format: 'MPEG Audio', Format_Profile: 'Layer 3' }, '2.0', 'MP3 2.0', 'MP3.2.0']
  ];
  for (const [track, audioChannels, inTitle, inFile] of cases) {
    const form = { format: 'WEB-DL', service: 'NF', audioCodec: mapAudioCodec(track), audioMeta: detectAudioMeta(track), audioChannels };
    assert.equal(title(form), `Il Film parte 2 2020 ITA - ENG 1080p NF WEB-DL ${inTitle} H.264-GRP`);
    assert.equal(file(form), `Il.Film.parte.2.2020.ITA-ENG.1080p.NF.WEB-DL.${inFile}.H.264-GRP`);
  }
  // Remux: il codec audio è l'ultimo elemento, attaccato al gruppo.
  assert.match(file({ format: 'Remux', source: 'BluRay' }), /H\.264\.DDP5\.1-GRP$/);
});

test('NoGroup solo se consentito', () => {
  assert.match(title({ format: 'WEB-DL', tag: 'NoGroup' }), /-NoGroup$/);
  assert.doesNotMatch(title({ format: 'WEB-DL', tag: 'NoGroup', allowNoGroupTag: false }), /NoGroup/);
});

test('stagione: un nome per ogni episodio, in ordine, con avviso se manca il numero', () => {
  const names = ['Serie.S01E10.1080p.NF.mkv', 'Serie.S01E02.1080p.NF.mkv', 'Serie.1x03.1080p.NF.mkv', 'Speciale.mkv'];
  const form = { ...BASE, type: 'tv-season', title: 'Serie', includeYear: false, format: 'WEB-DL', season: '1' };
  const result = tools(
    { kind: 'dir', targetPath: '/m/Serie', videoFiles: names.map((name) => `/m/Serie/${name}`), mainVideo: `/m/Serie/${names[0]}` },
    form
  ).buildRenameTargets();
  assert.equal(result.folderName, 'Serie.S01.ITA-ENG.1080p.NF.WEB-DL.DDP5.1.H.264-GRP');
  assert.deepEqual(result.fileRenames.slice(0, 3).map((item) => item.baseName.slice(0, 12)), ['Serie.S01E02', 'Serie.S01E03', 'Serie.S01E10']);
  assert.deepEqual(result.warnings, ['Stagione/episodio mancante per Speciale.mkv']);
});

test('dopo la rinomina lo stato punta ai nuovi percorsi', () => {
  const state = { kind: 'dir', targetPath: '/m/s', videoFiles: ['/m/s/a.mkv', '/m/s/A.mkv'], mainVideo: '/m/s/a.mkv' };
  const shared = { episodeMap: {}, ...state };
  createRenameTools({ state: shared, ui: { selectedPath: {} }, setHint() {} }).applyRenameResults(
    { results: [{ from: '/m/s/a.mkv', to: '/m/s/1.mkv', ok: true }, { from: '/m/s/A.mkv', to: '/m/s/2.mkv', ok: true }, { from: '/m/s', to: '/m/S01', ok: true }] },
    { renameFolder: true }
  );
  assert.equal(shared.targetPath, '/m/S01');
  assert.deepEqual(shared.videoFiles, ['/m/S01/1.mkv', '/m/S01/2.mkv']);
  assert.equal(shared.mainVideo, '/m/S01/1.mkv');
});

test('percorsi: confronto esatto e prefissi', () => {
  assert.equal(isSamePath('/m/a', '/m/A'), false);
  assert.equal(applyFolderRenamePath('/m/ab/x', '/m/a', '/m/z'), '/m/ab/x');
  assert.equal(applyFolderRenamePath('/m/a/x', '/m/a', '/m/z'), '/m/z/x');
  assert.equal(sanitizeName('../a:b?/c'), '._ab_c');
});

test('titolo MKV: modello con segnaposto', () => {
  const info = { season: '1', episode: '2' };
  assert.equal(formatEpisodeToken(info), 'S01E02');
  assert.equal(formatEpisodeToken({ ...info, episodeEnd: '3' }), 'S01E02E03');
  assert.equal(formatEpisodeToken({ season: '1' }), '');
  assert.deepEqual(buildMkvTitle('Serie (2020) - {episodio}', '/m/x.mkv', info), { title: 'Serie (2020) - S01E02', missingEpisode: false });
  assert.deepEqual(buildMkvTitle('Serie - {episodio}', '/m/x.mkv', {}), { title: 'Serie', missingEpisode: true });
  assert.equal(buildMkvTitle('{nome}', '/m/A $& B.mkv', {}).title, 'A $& B');
  assert.equal(buildMkvTitle('Film', '/m/x.mkv', {}).missingEpisode, false);
});

test('tracce: riferimento più comune e solo i campi cambiati', () => {
  assert.equal(pickReferenceLayout([{ layout: 'a' }, { layout: 'b' }, { layout: 'b' }, { error: 'x' }]), 'b');
  assert.equal(pickReferenceLayout([{ error: 'x' }]), null);
  const original = [{ number: 1, language: 'und', name: '' }, { number: 2, language: 'ita', name: 'Vecchio' }];
  const edited = [{ ...original[0], source: '' }, { ...original[1], name: '', source: 'WEB-DL' }];
  assert.deepEqual(collectTrackEdits(original, edited), [{ number: 2, name: '', source: 'WEB-DL' }]);
});

test('mapping per il client torrent: cartelle intere, la più specifica, anche verso Windows', () => {
  const mappings = [
    { local: '/film', remote: '/mnt/nas/film/' },
    { local: '/film/4k/', remote: '/mnt/altro/4k' },
    { local: '/serie', remote: 'D:\\Serie' }
  ];
  assert.equal(applyPathMappings('/film', mappings), '/mnt/nas/film/');
  assert.equal(applyPathMappings('/film/A', mappings), '/mnt/nas/film/A');
  assert.equal(applyPathMappings('/film/4k/A', mappings), '/mnt/altro/4k/A');
  assert.equal(applyPathMappings('/filmati/A', mappings), '/filmati/A');
  assert.equal(applyPathMappings('/Film/A', mappings), '/Film/A');
  assert.equal(applyPathMappings('/serie/A/S01', mappings), 'D:\\Serie\\A\\S01');
  assert.equal(applyPathMappings('/a/b', [{ local: '/', remote: '/x' }]), '/x/a/b');
});

test('nomi: la congiunzione "e" fra due numeri non è un episodio', () => {
  const name = '2.cuori.e.2.capanne.2026.1080p.Blu-ray.AVC.DTS-HD.MA.5.1';
  const guess = metadata.guessMetadataFromName(name);
  assert.deepEqual([guess.title, guess.year, guess.season, guess.episode], ['2 cuori e 2 capanne', '2026', '', '']);
  assert.equal(metadata.guessMetadataFromName('Animali.fantastici.Beasts.2.e.3.2020.1080p.AVC').season, '');
  const episodes = { 'Serie.S01E02.1080p': ['01', '02'], 'Serie_S01_E02': ['01', '02'], '[Sub] Anime - 05 [BD]': ['01', '05'], '[Sub] Anime E05 [BD]': ['01', '05'], '[Sub] Anime EP 05 [BD]': ['01', '05'] };
  for (const [input, expected] of Object.entries(episodes)) {
    const { season, episode } = metadata.guessMetadataFromName(input);
    assert.deepEqual([season, episode], expected, input);
  }
});

test('cartelle: film o stagione', () => {
  const type = (folder, files, disc = false) => metadata.guessFolder(`/m/${folder}`, files, disc).typeHint;
  assert.equal(type('2.cuori.e.2.capanne.2026.1080p.Blu-ray.AVC', ['/m/x/BDMV/STREAM/00001.m2ts', '/m/x/BDMV/STREAM/00002.m2ts'], true), 'movie');
  assert.equal(type('Kill Bill - 2 2004 1080p Blu-ray AVC', ['/m/x/BDMV/STREAM/00001.m2ts'], true), 'movie');
  assert.equal(type('Serie.S02.1080p.Blu-ray.AVC', ['/m/x/BDMV/STREAM/00001.m2ts'], true), 'tv-season');
  assert.equal(type('Film.2020.1080p', ['/m/Film.2020.1080p/Film.2020.mkv']), 'movie');
  assert.equal(type('Serie', ['/m/Serie/Serie.S01E01.mkv']), 'tv-season');
  assert.equal(type('Serie', ['/m/Serie/1.mkv', '/m/Serie/2.mkv']), 'tv-season');
});
