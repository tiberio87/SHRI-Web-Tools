import test from 'node:test';
import assert from 'node:assert/strict';
import { describeRelease } from '../app/renderer/release-card.js';
import { getFlagSvg } from '../app/renderer/flags.js';
import { pickClientCategory, pickNeutralCategory } from '../app/renderer/client-category.js';

const mediaInfo = {
  media: {
    track: [
      { '@type': 'General', CompleteName: '/data/film/Film.2020.mkv', FileSize: '28991029248' },
      { '@type': 'Audio', Format: 'E-AC-3', Channels: '6', ChannelLayout: 'L R C LFE Ls Rs', Language: 'it', BitRate: '768000' },
      { '@type': 'Audio', Format: 'AC-3', Channels: '2', Language: 'xx' },
      { '@type': 'Text', Format: 'UTF-8', Language: 'en', Forced: 'Yes' }
    ]
  }
};

test('scheda: film con i dati di TMDB e del file', () => {
  const data = describeRelease({
    metadata: {
      tmdbId: '42', tmdbOverview: 'Trama.', originalLanguage: 'en',
      tmdbCard: { poster: 'https://image.tmdb.org/t/p/w342/a.jpg', backdrop: 'https://altro.example/b.jpg', genres: ['Azione'], releaseDate: '2020-09-10', cast: ['A', 'B'], countries: ['US'] }
    },
    form: { type: 'movie', title: 'Film', year: '2020', format: 'WEB-DL', service: 'iT', resolution: '2160p', videoCodec: 'H.265', hdrTokens: ['DV', 'HDR'], audioCodec: 'DD+', audioChannels: '5.1' },
    mediaInfo, sourcePath: '/data/film/Film.2020.mkv', fileCount: 1
  });
  assert.equal(data.kind, 'Film');
  assert.equal(data.backdrop, '', 'solo immagini di TMDB');
  assert.deepEqual(data.audio[0], { lang: 'ITA', name: 'Italiano', details: 'DD+ 5.1 · 768 kb/s' });
  assert.equal(data.subtitles[0].details, 'SRT · Forzati');
  assert.deepEqual(Object.fromEntries(data.media), {
    Tipo: 'WEB-DL', Sorgente: 'iT', Risoluzione: '2160p', Contenitore: 'mkv', Video: 'H.265', HDR: 'DV HDR', Audio: 'DD+ 5.1', Dimensione: '27.00 GiB', File: '1'
  });
  assert.deepEqual(Object.fromEntries(data.details), { Uscita: '10/09/2020', Cast: 'A, B', 'Lingua originale': 'Inglese', Paese: 'Stati Uniti' });
});

test('scheda: senza TMDB, stagioni, episodi e dischi', () => {
  const empty = describeRelease({ metadata: null, form: { type: 'movie', title: 'X' }, mediaInfo: null });
  assert.equal(empty.found, false);
  assert.deepEqual([empty.audio, empty.media, empty.details], [[], [], []]);
  assert.equal(describeRelease({ form: { type: 'tv-season', season: '2' } }).episode, 'Stagione 2');
  assert.equal(describeRelease({ form: { type: 'tv-episode', season: '2', episode: '05', episodeTitle: 'Inizio' } }).episode, 'Stagione 2, episodio 5 · Inizio');
  const disc = describeRelease({ form: { type: 'movie' }, mediaInfo, bdInfo: { audioLines: ['Dolby TrueHD/Atmos Audio  Italian  4000 kbps  7.1 / 48 kHz'], subtitleLines: ['Presentation Graphics  English  30 kbps'] } });
  assert.deepEqual(disc.audio, [{ lang: 'ITA', name: 'Italiano', details: 'Dolby TrueHD/Atmos Audio · 4000 kbps · 7.1 / 48 kHz' }]);
  assert.equal(disc.subtitles[0].lang, 'ENG');
});

test('bandierine: disegnate, o niente per le lingue che mancano', () => {
  assert.match(getFlagSvg('ITA'), /^<svg .*#009246/);
  assert.equal(getFlagSvg('HEB'), '');
  assert.equal(getFlagSvg('constructor'), '');
});

test('categoria di qBittorrent: prima la cartella di origine, poi il tipo', () => {
  const pick = (categories, uploadCategory, sourcePath) => pickClientCategory({ categories, uploadCategory, sourcePath });
  const arr = ['sonarr', 'radarr'];
  assert.equal(pick(arr, 'MOVIE', '/data/torrents/radarr/Film.mkv'), 'radarr');
  assert.equal(pick(arr, 'TV', '/data/torrents/sonarr/Serie.S01'), 'sonarr');
  assert.equal(pick(arr, 'TV', '/data/torrents/Radarr/Miniserie/x.mkv'), 'radarr', 'conta la cartella, non il tipo');
  assert.equal(pick(arr, 'MOVIE', '/data/altro/Film.mkv'), 'radarr');
  assert.equal(pick(arr, 'FOREIGN', '/data/altro/Film.mkv'), 'radarr');
  assert.equal(pick(['Serie TV', 'Film'], 'MOVIE', '/data/x.mkv'), 'Film');
  assert.equal(pick(['tv', 'varie'], 'MOVIE', '/data/x.mkv'), 'varie');
  assert.equal(pick(['sonarr', 'radarr'], 'MOVIE', '/data/sonarr'), 'radarr', 'il nome della sorgente non è la cartella');
  assert.equal(pick([], 'MOVIE', '/data/x.mkv'), '');
});

test('categoria di qBittorrent: un file già in libreria non finisce nell’altro programma', () => {
  const pick = (categories) => pickNeutralCategory({ categories, uploadCategory: 'MOVIE', arrCategories: ['radarr', 'tv-sonarr'] });
  assert.equal(pick(['sonarr', 'radarr']), '');
  assert.equal(pick(['tv-sonarr', 'radarr', 'Serie TV', 'Film']), 'Film');
});
