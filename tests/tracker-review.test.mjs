import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window ??= {};
globalThis.document ??= { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
const { state } = await import('../app/renderer/state.js');
const { createUploadKit } = await import('../app/renderer/upload-kit.js');
const { compareFields, describeOutcome, getReviewNotes, parseDescription } = await import('../app/renderer/tracker-review.js');

const FORM = { type: 'movie', title: 'Film', year: '2020', resolution: '1080p', hdrTokens: [], source: 'BluRay', format: 'Encode', videoCodec: 'x264', audioCodec: 'DTS', audioChannels: '5.1', audioMeta: '', tag: 'GRP' };
const shot = (number, extra = {}) => ({ ok: true, displayUrl: `https://img.example/${number}.png`, viewerUrl: `https://img.example/v/${number}`, ...extra });

function createKit() {
  return createUploadKit({
    getFormState: () => FORM,
    getAudioOverrides: () => ({}),
    getPathBaseName: (value) => value.split('/').pop(),
    uploadOptions: { value: () => '', applyTo: (settings) => settings },
    loadSettings: () => ({}),
    logDebug() {}
  });
}

test('descrizione: screenshot, menu e note si ritrovano identici nel nuovo BBCode', () => {
  Object.assign(state, {
    metadata: { title: 'Film', tmdbOverview: 'Trama.', tmdbLogoUrl: 'https://image.tmdb.org/t/p/logo.png' },
    bdInfoParsed: null, mediaInfo: null, mainVideo: 'Film.mkv', kind: 'tracker',
    screenshots: [shot(1), shot(2), shot(3, { viewerUrl: '' }), shot(9, { menu: true })],
    trackerDescription: {
      notes: 'Prima riga\n[b]Seconda[/b]',
      extraText: 'Testo in più',
      encodeExtras: ['[size=13][b][color=#e8024b]--- SORGENTE ---[/color][/b][/size]\n[size=11][color=#FFFFFF]Sorgente...: Blu-ray[/color][/size]']
    }
  });
  const kit = createKit();
  const first = kit.buildUploadDescription(FORM);
  const parsed = parseDescription(first.replace(/\n/g, '\r\n'));
  assert.deepEqual(parsed.shots, state.screenshots);
  assert.equal(parsed.notes, state.trackerDescription.notes);
  assert.equal(parsed.extraText, 'Testo in più');
  assert.deepEqual([parsed.lacksPlot, parsed.hasOtherText, parsed.isEmpty], [false, false, false]);

  state.screenshots = parsed.shots;
  state.trackerDescription = parsed;
  assert.equal(kit.buildUploadDescription(FORM), first);

  // Le note di un torrent analizzato non finiscono negli upload.
  state.kind = 'file';
  assert.doesNotMatch(kit.buildUploadDescription(FORM), /Prima riga|Testo in più|SORGENTE/);
});

test('descrizione: fuori dal modello restano le immagini, senza locandine', () => {
  const parsed = parseDescription('[center]Bello[/center]\n[img]https://image.tmdb.org/t/p/w500/a.jpg[/img]\n[url=https://h.example/1][img=400]https://h.example/1.png[/img][/url] [img]https://h.example/2.png[/img]');
  assert.deepEqual(parsed.shots.map(({ displayUrl, viewerUrl }) => [displayUrl, viewerUrl]), [['https://h.example/1.png', 'https://h.example/1'], ['https://h.example/2.png', '']]);
  assert.equal(parsed.hasOtherText, true);
  assert.equal(parseDescription('[img]https://h.example/2.png[/img]').hasOtherText, false);
  assert.equal(parseDescription(null).isEmpty, true);
  assert.equal(parseDescription('[url=javascript:alert(1)][img]https://h.example/2.png[/img][/url]').shots[0].viewerUrl, '');
});

const MAPPING = { isTv: false, categoryKey: 'MOVIE', categoryId: '1', categoryIds: ['1', '2'], typeId: '15', resolutionId: '3' };
const ids = (tmdb, imdb) => [
  { label: 'TMDB', key: 'tmdb_id', value: tmdb, link: 't', currentLink: 't' },
  { label: 'IMDb', key: 'imdb_id', value: imdb, link: 'i', currentLink: 'i' },
  { label: 'TVDB', key: 'tvdb_id', value: '', link: 'v', currentLink: 'v' }
];
const ATTRS = { category: 'Film', category_id: 1, type: 'Encode', resolution: '1080p', resolution_id: 3, tmdb_id: 42, imdb_id: 1234567, tvdb_id: 0 };
const compare = (values) => Object.fromEntries(compareFields({
  attrs: ATTRS, name: 'Film 2020', title: 'Film 2020', fileName: 'Film.2020.BluRay.x264.mkv', form: FORM, mapping: MAPPING, ids: ids('42', '1234567'), mismatch: null, verified: true, ...values
}).map((row) => [row.key, row]));
const statuses = (rows) => Object.fromEntries(Object.entries(rows).map(([key, { status }]) => [key, status]));

test('confronto: lo stesso tipo scritto in altro modo non è un errore', () => {
  const type = (value, format, fileName) => compare({ attrs: { ...ATTRS, type: value }, form: { ...FORM, format }, fileName }).type;
  assert.equal(type('REMUX', 'Remux', 'Film.2020.BluRay.REMUX.mkv').status, 'ok');
  assert.equal(type('Web-Dl', 'WEB-DL', 'Film.2020.WEB-DL.mkv').status, 'ok');
  assert.equal(type('FULL DISC', 'Full Disc', '').status, 'ok');
  assert.equal(type('ENCODE', 'Remux', 'Film.2020.BluRay.REMUX.mkv').status, 'wrong');
});

test('confronto: tutto giusto, niente da correggere', () => {
  const rows = compare({});
  assert.deepEqual(statuses(rows), { title: 'ok', category: 'ok', type: 'ok', resolution: 'ok', tmdb_id: 'ok', imdb_id: 'ok' });
  assert.deepEqual(describeOutcome(Object.values(rows)), { status: 'ok', text: 'Tutto in regola' });
});

test('confronto: campi sbagliati, vuoti e da controllare', () => {
  const wrong = compare({
    title: 'Film 2020 ITA',
    attrs: { ...ATTRS, type: 'Remux', resolution_id: 5, resolution: '720p', imdb_id: 42, tmdb_id: 0 }
  });
  assert.deepEqual(statuses(wrong), { title: 'wrong', category: 'ok', type: 'wrong', resolution: 'wrong', tmdb_id: 'missing', imdb_id: 'wrong' });
  assert.equal(wrong.type.expected, 'Encode');

  // Il tipo scelto sul tracker passa anche nel modulo: lo smentisce solo il nome del file.
  const byName = compare({ attrs: { ...ATTRS, type: 'WEB-DL' }, form: { ...FORM, format: 'WEB-DL' } });
  assert.deepEqual([byName.type.status, byName.type.expected], ['check', 'Encode']);

  // Una categoria che l'app non conosce non è un errore.
  assert.equal(compare({ attrs: { ...ATTRS, category: 'Altro', category_id: 9 } }).category.status, 'check');
  assert.equal(compare({ verified: false }).tmdb_id.status, 'check');
  const noMatch = compare({ ids: ids('', ''), mismatch: { active: true, reasons: ['title'] } });
  assert.deepEqual([noMatch.tmdb_id.status, noMatch.tmdb_id.note], ['wrong', 'Non trovato: cercalo a mano.']);
});

test('confronto: serie, con stagione da verificare a mano', () => {
  const tv = { ...MAPPING, isTv: true, categoryKey: 'TV', categoryId: '2' };
  const values = { name: 'Serie S02 2020', title: 'Serie S02 2020', fileName: 'Serie.S02E01.BluRay.x264.mkv', form: { ...FORM, type: 'tv-season', season: '02' }, mapping: tv };
  const rows = compare(values);
  assert.deepEqual([rows.category.status, rows.season.status, rows.season.expected, rows.episode.expected], ['wrong', 'check', '2', '0']);
  assert.equal(compare({ ...values, attrs: { ...ATTRS, category_id: 2, season_number: 2, episode_number: 0 } }).season.status, 'ok');
  // Più film insieme non sono per forza una serie.
  assert.equal(compare({ ...values, name: 'Trilogia', title: 'Trilogia', fileName: 'Uno.BluRay.x264.mkv' }).category.status, 'check');
});

test('regole: screenshot, MediaInfo, trama ed Encoding settings', () => {
  const notes = (values) => getReviewNotes({
    attrs: { media_info: 'General\nEncoding settings : cabac=1' }, description: parseDescription('--- SCREENS ---\nx'), screenshots: [shot(1), shot(2), shot(3)], form: FORM, overview: 'Trama', hasBdInfo: false, ...values
  }).map(({ status, text }) => `${status} ${text}`);
  assert.deepEqual(notes({ overview: '' }), []);
  assert.match(notes({}).join(), /check .*trama/);
  assert.match(notes({ screenshots: [shot(1), shot(2), shot(3, { ok: false }), shot(4, { menu: true })] }).join(), /wrong Uno screenshot non si apre.*wrong Screenshot: 2/);
  assert.match(notes({ attrs: {}, needsMediaInfo: true }).join(), /wrong Manca il MediaInfo/);
  assert.match(notes({ attrs: { media_info: 'General' } }).join(), /check .*Encoding settings/);
  // Sostituito dall'utente: conta quello nuovo, che sul tracker va ancora copiato.
  const replaced = notes({ attrs: { media_info: 'General' }, isItalian: true, newMediaInfo: 'General' }).join();
  assert.match(replaced, /wrong Il MediaInfo sul tracker va sostituito/);
  assert.doesNotMatch(replaced, /italiano/);
  assert.match(notes({ hasBdInfo: true }).join(), /wrong Manca il BDInfo/);
  assert.equal(describeOutcome([{ status: 'wrong' }, { status: 'missing' }, { status: 'check' }]).text, '2 cose da correggere, una da controllare');
});
