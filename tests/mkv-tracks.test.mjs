import test from 'node:test';
import assert from 'node:assert/strict';
import { getSubtitleKinds, getTrackWarnings, suggestTracks } from '../app/renderer/mkv-tracks.js';
import { collectFileEdits } from '../app/renderer/mkv-titles.js';

const make = (...list) => list.map(([type, language, name = '', extra = {}], index) => ({
  number: index + 1, type, language, name, source: '', default: true, forced: false, hearingImpaired: false, commentary: false, channels: type === 'audio' ? 6 : 0,
  entries: 0, codec: { video: 'AVC', audio: 'E-AC-3', subtitles: 'SubRip/SRT' }[type], ...extra
}));
const flags = (tracks) => tracks.map((track) => `${track.default ? 'D' : '-'}${track.forced ? 'F' : '-'} ${track.name}`);

test('proposte: un file Netflix con tutte le tracce predefinite e due sottotitoli uguali', () => {
  const tracks = make(['video', 'und'], ['audio', 'eng', 'inglese (Stati Uniti) [Originale]'], ['audio', 'ita', 'Italiano'],
    ['subtitles', 'ita', 'Italiano', { entries: 800 }], ['subtitles', 'ita', 'Italiano', { entries: 12 }], ['subtitles', 'eng', 'English SDH', { entries: 900 }]);
  assert.match(getTrackWarnings(tracks).join(), /tracce 4, 5 non si distinguono.*Più tracce audio predefinite: 2, 3.*non quella italiana/);
  const fixed = suggestTracks(tracks);
  assert.deepEqual(flags(fixed), ['D- ', '-- inglese (Stati Uniti) [Originale]', 'D- Italiano', '-- Regolari', 'DF Forced', '-- SDH']);
  assert.deepEqual(getTrackWarnings(fixed), []);
  assert.deepEqual(flags(suggestTracks(fixed)), flags(fixed), 'rifarle non cambia nulla');
  assert.equal(tracks[1].default, true, 'le tracce di partenza restano intatte');
});

test('proposte: casi dubbi e nomi con un significato', () => {
  const twins = make(['audio', 'ita'], ['subtitles', 'ita', 'Italiano', { entries: 700 }], ['subtitles', 'ita', 'Italiano', { entries: 690 }]);
  assert.deepEqual(getSubtitleKinds(twins), ['', '', '']);
  assert.deepEqual(flags(suggestTracks(twins)).slice(1), ['-- Italiano', '-- Italiano'], 'non si tira a indovinare');
  const named = make(['audio', 'ita', 'Commento del regista'], ['audio', 'ita', 'AC3'], ['subtitles', 'eng', 'English (US)'], ['subtitles', 'ger', 'German'], ['subtitles', 'ita', 'Forzati']);
  assert.deepEqual(flags(suggestTracks(named)), ['-- Commento del regista', 'D- AC3', '-- English (US)', '-- Regolari', 'DF Forced']);
  // Senza audio italiano partono i sottotitoli italiani completi.
  const foreign = make(['audio', 'fre'], ['subtitles', 'ita', 'Forced'], ['subtitles', 'ita', 'Italian'], ['subtitles', 'fre', '']);
  assert.deepEqual(flags(suggestTracks(foreign)), ['D- ', '-F Forced', 'D- Regolari', '-- Regolari']);
});

test('avvisi: lingua, doppione DTS e lingue in più', () => {
  const tracks = make(['video', 'und'], ['audio', 'ita', 'MA', { codec: 'DTS-HD Master Audio' }], ['audio', 'ita', 'Core', { codec: 'DTS', default: false }], ['audio', 'fra', 'x', { default: false }], ['subtitles', 'und']);
  const text = (options) => getTrackWarnings(tracks, options).join('\n');
  assert.match(text(), /Lingua mancante: traccia 5\./);
  assert.match(text(), /traccia 3 \(DTS\) sembra un doppione della 2/);
  assert.doesNotMatch(text(), /oltre a italiano/, 'lingua originale ignota');
  assert.match(text({ originalLanguage: 'ENG' }), /oltre a italiano e originale: traccia 4/);
  assert.doesNotMatch(text({ originalLanguage: 'FRA' }), /oltre a italiano/);
  assert.doesNotMatch(text({ originalLanguage: 'ENG', isRemux: true }), /oltre a italiano/);
});

test('stagione: ogni episodio riceve solo gli indicatori che gli mancano', () => {
  const original = make(['audio', 'eng', '', { default: false }], ['audio', 'ita', 'Ita']);
  const other = make(['audio', 'eng'], ['audio', 'ita', 'Altro nome']);
  const edited = original.map((track) => ({ ...track }));
  assert.deepEqual(collectFileEdits(other, original, edited), []);
  assert.deepEqual(collectFileEdits(other, original, edited, { alignFlags: true }), [{ number: 1, default: false }]);
  edited[1].name = 'Italiano';
  assert.deepEqual(collectFileEdits(original, original, edited, { alignFlags: true }), [{ number: 2, name: 'Italiano' }]);
});
