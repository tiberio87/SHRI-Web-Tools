'use strict';

// Correzioni della scheda per Radarr e Sonarr: quando il nome del file è
// incompleto, gruppo, qualità, lingue ed edizione arrivano da qui.
const LANGUAGES = {
  ITA: 'Italian', ENG: 'English', FRA: 'French', GER: 'German', SPA: 'Spanish', POR: 'Portuguese', JPN: 'Japanese',
  RUS: 'Russian', CHI: 'Chinese', KOR: 'Korean', UKR: 'Ukrainian', NLD: 'Dutch', DUT: 'Dutch', POL: 'Polish', SWE: 'Swedish',
  ARA: 'Arabic', BUL: 'Bulgarian', CAT: 'Catalan', CZE: 'Czech', DAN: 'Danish', GRE: 'Greek', EST: 'Estonian', PER: 'Persian',
  FIN: 'Finnish', HEB: 'Hebrew', HIN: 'Hindi', HRV: 'Croatian', HUN: 'Hungarian', IND: 'Indonesian', ICE: 'Icelandic',
  LIT: 'Lithuanian', LAV: 'Latvian', NOR: 'Norwegian', RUM: 'Romanian', SLO: 'Slovak', SLV: 'Slovenian', SRP: 'Serbian',
  TAM: 'Tamil', TEL: 'Telugu', THA: 'Thai', TUR: 'Turkish', VIE: 'Vietnamese'
};

const pad = (value) => String(value).padStart(2, '0');

// Il valore arriva dal browser: solo testo breve, su una riga e senza percorsi.
function text(value, max = 60) {
  const clean = typeof value === 'string' ? value.trim() : '';
  return clean.length <= max && !/[\\/\u0000-\u001f]/.test(clean) ? clean : '';
}

function parseFix(input) {
  if (!input || typeof input !== 'object') {
    return null;
  }
  const group = text(input.group).replace(/^[-\s]+/, '');
  const number = (value) => (/^\d{1,4}$/.test(String(value ?? '')) ? Number(value) : null);
  return {
    title: text(input.title, 200),
    group: /^nogroup$/i.test(group) ? '' : group,
    format: text(input.format),
    source: text(input.source),
    resolution: Number(/^(\d{3,4})[ip]$/i.exec(text(input.resolution))?.[1]) || 0,
    languages: (Array.isArray(input.languages) ? input.languages : []).slice(0, 40).map((code) => (Object.hasOwn(LANGUAGES, code) ? LANGUAGES[code] : '')).filter(Boolean),
    repack: text(input.repack).toUpperCase(),
    edition: text(input.edition),
    service: text(input.service),
    releaseName: text(input.releaseName, 240),
    season: number(input.season),
    episode: number(input.episode)
  };
}

// I nomi possibili, dal più preciso: Radarr e Sonarr chiamano i Remux in modo diverso.
function qualityNames({ format, source, resolution }) {
  if (/^WEB/.test(format)) {
    const size = resolution === 576 ? 480 : resolution;
    return size ? [`${format === 'WEBRip' ? 'WEBRip' : 'WEBDL'}-${size}p`] : [];
  }
  if (format === 'HDTV' || source === 'HDTV') {
    return resolution ? [resolution < 720 ? 'SDTV' : `HDTV-${resolution}p`] : [];
  }
  if (!['Encode', 'Remux'].includes(format) || !source) {
    return [];
  }
  if (/DVD/.test(source) && source !== 'HD DVD') {
    return ['DVD'];
  }
  const bluray = resolution ? [`Bluray-${resolution}p`] : [];
  return format === 'Remux' && resolution ? [`Remux-${resolution}p`, `Bluray-${resolution}p Remux`, ...bluray] : bluray;
}

const languageNames = (languages) => (languages || []).map(({ name }) => name).filter((name) => name && name !== 'Unknown');
const sameSet = (left, right) => left.length === right.length && left.every((value) => right.includes(value));

// Cosa sa già il programma (file letto o già in libreria) e cosa cambia.
function correct(current, fix, { qualities, languages, withEdition, episodes }) {
  const values = {};
  const changes = [];
  const change = (label, from, to) => changes.push({ label, from: from || '', to });

  if (fix.group && fix.group !== current.releaseGroup) {
    values.releaseGroup = fix.group;
    change('Gruppo', current.releaseGroup, fix.group);
  }
  const wanted = qualityNames(fix).map((name) => qualities.find((entry) => entry.name === name)).find(Boolean);
  const old = current.quality?.quality;
  const revision = current.quality?.revision || { version: 1, real: 0, isRepack: false };
  const repack = Boolean(fix.repack) && !(revision.version > 1);
  if ((wanted && wanted.id !== old?.id) || repack) {
    values.quality = {
      quality: wanted || old,
      revision: repack ? { ...revision, version: 2, isRepack: fix.repack !== 'PROPER' } : revision
    };
  }
  if (wanted && wanted.id !== old?.id) {
    change('Qualità', old?.name, wanted.name);
  }
  if (repack) {
    change('Versione', '', fix.repack);
  }
  const known = fix.languages.map((name) => languages.find((entry) => entry.name === name)).filter(Boolean);
  const spoken = [...new Map(known.map(({ id, name }) => [id, { id, name }])).values()];
  if (spoken.length && !sameSet(languageNames(spoken), languageNames(current.languages))) {
    values.languages = spoken;
    change('Lingue', languageNames(current.languages).join(', '), languageNames(spoken).join(', '));
  }
  if (withEdition && fix.edition && fix.edition !== current.edition) {
    values.edition = fix.edition;
    change('Edizione', current.edition, fix.edition);
  }
  // Il servizio non è un campo: i Custom Format lo cercano nel nome della release.
  const name = current.sceneName || String(current.relativePath || current.path || '');
  if (fix.service && fix.releaseName && !name.toUpperCase().split(/[^A-Z0-9+]+/).includes(fix.service.toUpperCase())) {
    change('Servizio', '', fix.service);
  }
  return { values, changes, releaseName: getReleaseName(fix.releaseName, episodes) };
}

// La scheda dà un nome solo: per ogni file di una stagione si mette il suo episodio.
function getReleaseName(name, episodes) {
  if (!name || !episodes) {
    return name;
  }
  const token = `S${pad(episodes[0].seasonNumber)}${episodes.map(({ episodeNumber }) => `E${pad(episodeNumber)}`).join('')}`;
  const pattern = /(?<=^|[ .])S\d{1,4}(?:E\d+)*(?=$|[ .])/i;
  return pattern.test(name) ? name.replace(pattern, token) : '';
}

module.exports = { correct, getReleaseName, parseFix, qualityNames };
