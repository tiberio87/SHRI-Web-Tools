// La scheda a destra durante l'upload: che cosa si sta caricando, secondo TMDB e il file.
import { createIdLink } from './id-link.js';
import { getFlagSvg } from './flags.js';
import {
  formatBytes, formatLangName, getAudioTracks, getBdInfoAudioLang, getGeneralTrack, getTrackChannels, getTrackLang,
  getTrackValue, mapAudioCodec, normalizeLangTag
} from './media-utils.js';

const IMAGE_HOST = 'https://image.tmdb.org/';

function nameOf(type, code) {
  try {
    const name = new Intl.DisplayNames('it', { type }).of(code);
    return name[0].toUpperCase() + name.slice(1);
  } catch {
    return String(code || '');
  }
}

function formatDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '';
}

const kbps = (track) => {
  const value = Number(getTrackValue(track, ['BitRate', 'BitRate_Nominal']));
  return value > 0 ? `${Math.round(value / 1000)} kb/s` : '';
};
const isOn = (value) => /^yes$/i.test(String(value || ''));

function readTracks(mediaInfo, bdInfo) {
  // Di un disco conta la playlist scelta: le tracce del file non hanno la lingua.
  if (bdInfo?.audioLines?.length) {
    const read = (line, withDetails) => {
      const [codec = '', , ...rest] = String(line).trim().split(/\s{2,}/);
      return { lang: normalizeLangTag(getBdInfoAudioLang(line)), name: formatLangName(getBdInfoAudioLang(line)) || 'Lingua non indicata', details: withDetails ? [codec, ...rest].filter(Boolean).join(' · ') : '' };
    };
    return { audio: bdInfo.audioLines.map((line) => read(line, true)), subtitles: (bdInfo.subtitleLines || []).map((line) => read(line, false)) };
  }
  const read = (track, details) => ({
    lang: normalizeLangTag(getTrackLang(track)),
    name: formatLangName(getTrackLang(track)) || 'Lingua non indicata',
    details: [...details, isOn(track.Forced) && 'Forzati', track.Title].filter(Boolean).join(' · ')
  });
  return {
    audio: getAudioTracks(mediaInfo).map((track) => read(track, [`${mapAudioCodec(track)} ${getTrackChannels(track)}`.trim(), kbps(track)])),
    subtitles: (mediaInfo?.media?.track || [])
      .filter((track) => track['@type'] === 'Text')
      .map((track) => read(track, [String(track.Format || '').replace(/^UTF-8$/, 'SRT')]))
  };
}

// Tutto quello che la scheda mostra, già in italiano. Le righe senza valore spariscono.
export function describeRelease({ metadata, form, mediaInfo, bdInfo, sourcePath, totalSize, fileCount, ids = [] }) {
  const tmdb = metadata?.tmdbCard || {};
  const isTv = /^(tv|anime)/.test(form.type);
  const image = (url) => (String(url || '').startsWith(IMAGE_HOST) ? url : '');
  const season = Number(form.season) || 0;
  const episode = String(form.episode || '').replace(/^0+(?=\d)/, '');
  const isEpisode = /episode$/.test(form.type);
  const size = Number(totalSize) || Number(getTrackValue(getGeneralTrack(mediaInfo), ['FileSize']));
  const container = !bdInfo?.audioLines?.length && /\.([a-z0-9]{2,4})$/i.exec(String(getGeneralTrack(mediaInfo)?.CompleteName || (isEpisode || !isTv ? sourcePath : '') || ''));
  const rows = (items) => items.filter(([, value]) => value);
  return {
    kind: /^anime/.test(form.type) ? 'Anime' : isTv ? 'Serie TV' : 'Film',
    title: form.title || metadata?.title || '',
    year: form.year || metadata?.year || '',
    episode: !isTv || !season ? '' : isEpisode && episode
      ? [`Stagione ${season}, episodio ${episode}`, form.episodeTitle].filter(Boolean).join(' · ')
      : `Stagione ${season}`,
    poster: image(tmdb.poster),
    backdrop: image(tmdb.backdrop),
    genres: tmdb.genres || [],
    overview: metadata?.tmdbOverview || '',
    found: Boolean(metadata?.tmdbId),
    ids,
    ...readTracks(mediaInfo, bdInfo),
    media: rows([
      ['Tipo', form.format],
      ['Sorgente', form.service || form.source],
      ['Risoluzione', form.resolution],
      ['Contenitore', container ? container[1].toLowerCase() : ''],
      ['Video', form.videoCodec],
      ['HDR', (form.hdrTokens || []).join(' ')],
      ['Audio', [form.audioCodec, form.audioChannels, form.audioMeta].filter(Boolean).join(' ')],
      ['Dimensione', size > 0 ? formatBytes(size) : ''],
      ['File', fileCount ? String(fileCount) : '']
    ]),
    details: rows([
      [isTv ? 'Prima puntata' : 'Uscita', formatDate(tmdb.releaseDate)],
      ['Cast', (tmdb.cast || []).join(', ')],
      ['Lingua originale', metadata?.originalLanguage ? formatLangName(metadata.originalLanguage) : ''],
      ['Paese', (tmdb.countries || []).map((code) => nameOf('region', code)).join(', ')]
    ]),
    path: sourcePath || ''
  };
}

function element(tag, className = '', text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function createFlag({ lang, name }) {
  const flag = element('span', 'card-flag');
  flag.title = name;
  flag.setAttribute('role', 'img');
  flag.setAttribute('aria-label', name);
  const svg = getFlagSvg(lang);
  if (svg) {
    flag.innerHTML = svg; // solo disegni di flags.js
  } else {
    flag.classList.add('card-flag-text');
    flag.textContent = lang || '?';
  }
  return flag;
}

function createImage(url, className, alt) {
  const img = element('img', className);
  img.src = url;
  img.alt = alt;
  img.referrerPolicy = 'no-referrer';
  img.addEventListener('error', () => img.remove());
  return img;
}

function createSection(title, ...children) {
  const section = element('section', 'card-section');
  section.append(element('h3', '', title), ...children);
  return section;
}

function createRows(rows) {
  const list = element('dl', 'card-rows');
  for (const [label, value] of rows) {
    list.append(element('dt', '', label), element('dd', '', value));
  }
  return list;
}

// Le linguette Opzioni e Scheda, e il contenuto della seconda.
export function createReleaseCard({ getData, copyToClipboard, onShow = () => {} }) {
  const panel = document.getElementById('uploadOptionsPanel');
  const card = document.getElementById('releaseCard');
  const tabs = [...panel.querySelectorAll('[data-side]')];
  const open = { audio: false, subtitles: false };
  let shown = '';

  function createTracks(id, label, tracks) {
    const block = element('div', 'card-tracks');
    const head = element('label', 'card-tracks-head');
    const text = element('span', '', label);
    text.append(element('small', '', tracks.length === 1 ? '1 traccia' : `${tracks.length} tracce`));
    const holder = element('span', 'switch');
    const toggle = element('input');
    toggle.type = 'checkbox';
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('aria-label', `Dettagli: ${label}`);
    toggle.checked = open[id];
    toggle.disabled = !tracks.length;
    holder.append(toggle);
    head.append(text, holder);
    const flags = element('div', 'card-flags');
    flags.append(...tracks.map(createFlag));
    const list = element('ul', 'card-track-list');
    list.append(...tracks.map((track) => {
      const item = element('li');
      const body = element('span', '', track.name);
      if (track.details) {
        body.append(element('small', '', track.details));
      }
      item.append(createFlag(track), body);
      return item;
    }));
    const update = () => {
      flags.hidden = open[id];
      list.hidden = !open[id];
    };
    toggle.addEventListener('change', () => {
      open[id] = toggle.checked;
      update();
    });
    update();
    block.append(head, flags, list);
    return block;
  }

  function createHero(data) {
    const hero = element('header', 'card-hero');
    if (data.backdrop) {
      hero.append(createImage(data.backdrop, 'card-backdrop', ''));
    }
    if (data.poster) {
      hero.append(createImage(data.poster, 'card-poster', `Locandina di ${data.title}`));
    }
    const heading = element('h2', '', data.title || 'Titolo non rilevato');
    if (data.year) {
      heading.append(' ', element('span', '', `(${data.year})`));
    }
    hero.append(element('div', 'card-kind', data.kind), heading);
    if (data.episode) {
      hero.append(element('div', 'card-episode', data.episode));
    }
    const ids = element('div', 'card-ids');
    ids.append(...data.ids.map(({ label, value, link }) => createIdLink({
      label,
      value,
      link,
      className: `card-id card-id-${label.toLowerCase()}`,
      content: [element('small', '', label), label === 'IMDb' ? `tt${value}` : String(value)]
    }, copyToClipboard)));
    const genres = element('div', 'card-genres');
    genres.append(...data.genres.map((genre) => element('span', '', genre)));
    hero.append(...[ids, genres].filter((node) => node.childNodes.length));
    return hero;
  }

  function render() {
    if (card.hidden) {
      return;
    }
    const data = describeRelease(getData());
    // Si ridisegna solo se qualcosa è cambiato: le immagini non lampeggiano.
    const key = JSON.stringify(data);
    if (key === shown) {
      return;
    }
    shown = key;
    const overview = data.overview || (data.found ? 'TMDB non ha una trama per questo titolo.' : 'Nessuna corrispondenza su TMDB: controlla titolo e ID nella scheda Metadata.');
    card.replaceChildren(
      createHero(data),
      createSection('Trama', element('p', data.overview ? '' : 'card-empty', overview)),
      createSection('Tracce', createTracks('audio', 'Audio', data.audio), createTracks('subtitles', 'Sottotitoli', data.subtitles)),
      createSection('File', createRows(data.media)),
      ...(data.details.length ? [createSection(data.kind === 'Film' ? 'Dettagli del film' : 'Dettagli della serie', createRows(data.details))] : []),
      createSection('Percorso', element('code', 'card-path', data.path))
    );
  }

  function show(side) {
    const isCard = side === 'scheda';
    panel.dataset.shown = side;
    card.hidden = !isCard;
    for (const tab of tabs) {
      tab.setAttribute('aria-pressed', String(tab.dataset.side === side));
    }
    if (isCard) {
      render();
      card.scrollTop = 0;
    }
    onShow(side);
  }

  for (const tab of tabs) {
    tab.addEventListener('click', () => show(tab.dataset.side));
  }
  show('opzioni');
  return { show, render };
}
