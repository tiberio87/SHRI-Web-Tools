'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { createPathGuard } = require('../server/paths');
const { createMkv, buildTagsXml } = require('../server/services/mkv');
const { tempDir, write, hasTools } = require('./helpers/temp');

const skip = hasTools('ffmpeg', 'mkvmerge', 'mkvpropedit', 'mkvextract') ? false : 'servono ffmpeg e mkvtoolnix';
const tools = { mkvmerge: 'mkvmerge', mkvpropedit: 'mkvpropedit' };
process.env.LC_ALL = 'C.UTF-8'; // nomi accentati nei programmi di supporto
const TAGS = { imdb: 'tt1234567', tmdb: 'tv/1', tvdb: '2', encoder: 'SHRI' };

// MKV finto di mezzo secondo con N tracce audio.
function makeMkv(target, audioTracks = 1) {
  const raw = `${target}.raw.mkv`;
  const audio = Array.from({ length: audioTracks }, (_, i) => ['-f', 'lavfi', '-i', `sine=d=0.5:f=${440 + i}`]).flat();
  const maps = Array.from({ length: audioTracks }, (_, i) => ['-map', String(i + 1)]).flat();
  execFileSync('ffmpeg', [
    '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=d=0.5:s=64x64:r=10', ...audio,
    '-map', '0', ...maps, '-c:v', 'mpeg4', '-c:a', 'aac', raw
  ]);
  execFileSync('mkvmerge', ['-q', '-o', target, raw]);
  fs.rmSync(raw);
}

function read(file) {
  const info = JSON.parse(execFileSync('mkvmerge', ['-J', file]));
  const xml = execFileSync('mkvextract', [file, 'tags', '-']).toString();
  const tag = (name) => [...xml.matchAll(new RegExp(`<Name>${name}</Name>\\s*<String>([^<]*)`, 'g'))].map((match) => match[1]);
  return { title: info.container.properties.title, tracks: info.tracks.map((track) => track.properties), tag };
}

function setup(t, layouts) {
  const root = tempDir(t);
  const files = Object.entries(layouts).map(([name, audioTracks]) => {
    const target = path.join(root, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    makeMkv(target, audioTracks);
    return target;
  });
  const progress = [];
  const mkv = createMkv({ guard: createPathGuard([root]), tools, onProgress: (data) => progress.push(data) });
  const run = async (payload) => mkv.runJob(await mkv.parseJob(payload));
  return { root, files, mkv, progress, run };
}

test('XML dei tag: caratteri speciali e valori vuoti', () => {
  const xml = buildTagsXml({ IMDB: 'a & b <c>', TMDB: '' });
  assert.match(xml, /<String>a &amp; b &lt;c&gt;<\/String>/);
  assert.doesNotMatch(xml, /TMDB/);
});

test('file singolo: titolo, ID, tracce e source, poi pulizia', { skip }, async (t) => {
  const { files: [file], run, mkv } = setup(t, { 'Perché no.mkv': 2 });
  const result = await run({
    action: 'apply',
    files: [{ path: file, title: 'Perché è così & "basta" (2020)', tracks: [{ number: 3, language: 'ita', name: 'Italiano', source: 'WEB-DL' }] }],
    tags: TAGS
  });
  assert.equal(result.results[0].error, '');
  let info = read(file);
  assert.equal(info.title, 'Perché è così & "basta" (2020)');
  assert.deepEqual(info.tracks.map((track) => track.language), ['und', 'und', 'ita']);
  assert.equal(info.tracks[2].track_name, 'Italiano');
  assert.deepEqual([info.tag('IMDB'), info.tag('TMDB'), info.tag('Encoder'), info.tag('Source')], [['tt1234567'], ['tv/1'], ['SHRI'], ['WEB-DL']]);

  await run({ action: 'apply', files: [{ path: file, tracks: [{ number: 3, name: '' }] }], tags: TAGS });
  info = read(file);
  assert.equal(info.tracks[2].track_name, undefined);
  assert.equal(info.tracks[2].language, 'ita');
  assert.match(info.title, /^Perché/); // titolo vuoto = invariato

  assert.equal((await run({ action: 'clear', files: [{ path: file }] })).results[0].ok, true);
  info = read(file);
  assert.equal(info.title, undefined);
  assert.deepEqual(info.tag('IMDB'), []);
  assert.equal((await mkv.inspect(file)).files.length, 1);
});

test('stagione: titolo per episodio, un file rotto non ferma gli altri', { skip }, async (t) => {
  const { root, files, mkv, progress, run } = setup(t, { 'S/E10.mkv': 1, 'S/E2.mkv': 1, 'S/Extra/E11.mkv': 2 });
  write(root, { 'S/E3.mkv': 'non sono un mkv', 'S/note.txt': 'x' });
  fs.linkSync(files[0], path.join(root, 'copia.mkv'));

  const { files: found } = await mkv.inspect(path.join(root, 'S'));
  assert.deepEqual(found.map((file) => file.name), ['E2.mkv', 'E3.mkv', 'E10.mkv', 'E11.mkv']);
  assert.equal(found[0].layout, found[2].layout);
  assert.notEqual(found[0].layout, found[3].layout);
  assert.ok(found[1].error);
  assert.equal(found[2].hardlinks, 2);

  const result = await run({
    action: 'apply',
    files: found.map((file) => ({ path: file.path, title: `Titolo ${file.name}`, tracks: [] })),
    tags: TAGS
  });
  assert.deepEqual(result.results.map((item) => item.ok), [true, false, true, true]);
  assert.equal(read(files[1]).title, 'Titolo E2.mkv');
  assert.equal(read(files[2]).title, 'Titolo E11.mkv');
  assert.equal(fs.readFileSync(path.join(root, 'S/E3.mkv'), 'utf8'), 'non sono un mkv');
  assert.equal(progress.at(-1).running, false);
  assert.equal(progress.at(-1).results.length, 4);
});

test('interruzione: finisce il file in corso e si ferma', async (t) => {
  const root = tempDir(t);
  write(root, { 'a.mkv': 'a', 'b.mkv': 'b' });
  const calls = [];
  const mkv = createMkv({
    guard: createPathGuard([root]),
    tools,
    run: async (_command, args) => {
      calls.push(path.basename(args[0]));
      mkv.cancel();
      return { code: 0, stdout: '', stderr: '' };
    }
  });
  const job = await mkv.parseJob({ action: 'clear', files: ['a.mkv', 'b.mkv'].map((name) => ({ path: path.join(root, name) })) });
  const result = await mkv.runJob(job);
  assert.deepEqual(calls, ['a.mkv']);
  assert.equal(result.cancelled, true);
  assert.equal(result.results.length, 1);
  assert.equal(mkv.cancel().ok, false);
});

test('codice 1 di mkvpropedit è un successo con avvisi, 2 un errore', async (t) => {
  const root = tempDir(t);
  write(root, { 'a.mkv': 'a' });
  const outcome = async (reply) => {
    const mkv = createMkv({ guard: createPathGuard([root]), tools, run: async () => reply });
    const job = await mkv.parseJob({ action: 'clear', files: [{ path: path.join(root, 'a.mkv') }] });
    return (await mkv.runJob(job)).results[0];
  };
  const warning = await outcome({ code: 1, stdout: 'Warning: attenzione\nDone.', stderr: '' });
  assert.deepEqual([warning.ok, warning.warning], [true, 'Warning: attenzione']);
  const error = await outcome({ code: 2, stdout: 'Analisi\nError: rotto', stderr: '' });
  assert.deepEqual([error.ok, error.error], [false, 'Error: rotto']);
});

test('richieste non valide rifiutate prima di toccare i file', async (t) => {
  const root = tempDir(t);
  write(root, { 'a.mkv': 'a', 'b.txt': 'b' });
  const run = () => assert.fail('nessun programma deve partire');
  const mkv = createMkv({ guard: createPathGuard([root]), tools, run });
  const file = path.join(root, 'a.mkv');
  const bad = [
    { action: 'altro', files: [{ path: file }] },
    { action: 'apply', files: [] },
    { action: 'apply', files: [{ path: '/etc/passwd' }] },
    { action: 'apply', files: [{ path: path.join(root, 'b.txt') }] },
    { action: 'apply', files: [{ path: file }, { path: file }] },
    { action: 'apply', files: [{ path: file, title: 'a\nb' }] },
    { action: 'apply', files: [{ path: file, tracks: [{ number: 0 }] }] },
    { action: 'apply', files: [{ path: file, tracks: [{ number: 1, language: 'ita --set x' }] }] },
    { action: 'apply', files: [{ path: file }], tags: { imdb: 3 } }
  ];
  for (const payload of bad) {
    await assert.rejects(mkv.parseJob(payload), (error) => error.status >= 400 && error.status < 500, JSON.stringify(payload));
  }
});

test('indicatori predefinita e forzata: letti, scritti, valori non validi rifiutati', { skip }, async (t) => {
  const { files: [file], run, mkv } = setup(t, { 'a.mkv': 2 });
  const edit = (tracks) => run({ action: 'apply', files: [{ path: file, tracks }], tags: TAGS });
  assert.equal((await edit([{ number: 2, default: false }, { number: 3, default: true, forced: true }])).results[0].error, '');
  const flags = async () => (await mkv.inspect(file)).files[0].tracks.slice(1).map((track) => [track.default, track.forced]);
  assert.deepEqual(await flags(), [[false, false], [true, true]]);
  await edit([{ number: 3, forced: false }]);
  assert.deepEqual(await flags(), [[false, false], [true, false]], 'gli altri indicatori restano');
  await assert.rejects(edit([{ number: 2, default: 'sì' }]), /non valido/);
});
