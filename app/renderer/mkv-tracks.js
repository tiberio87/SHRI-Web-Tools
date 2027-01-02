// Controlli e correzioni proposte per le tracce di un MKV. Nessuna modifica parte da qui:
// il risultato riempie la tabella, che l'utente conferma.
import { normalizeLangTag } from './media-utils.js';

const KIND_NAMES = { forced: 'Forced', sdh: 'SDH', regular: 'Regolari' };
// Sotto un quarto delle battute della traccia più lunga, nella stessa lingua, è un forced.
const FORCED_RATIO = 0.25;

const langOf = (track) => (/^(?:und|mis|zxx)?$/i.test(track.language.trim()) ? '' : normalizeLangTag(track.language.split('-')[0]));
const isCommentary = (track) => track.commentary || /comment(?:ary|o|i)\b|audio[\s-]?descri/i.test(track.name);
const isItalian = (track) => langOf(track) === 'ITA';

// '' se non si capisce: due tracce uguali che nessun dato distingue.
export function getSubtitleKinds(tracks) {
  const subtitles = tracks.filter((track) => track.type === 'subtitles');
  const kinds = new Map();
  for (const track of subtitles) {
    if (/forced|forzat/i.test(track.name)) {
      kinds.set(track, 'forced');
    } else if (track.hearingImpaired || /\bSDH\b|\bCC\b|non udenti|hearing/i.test(track.name)) {
      kinds.set(track, 'sdh');
    } else if (track.forced) {
      kinds.set(track, 'forced');
    }
  }
  for (const track of subtitles) {
    if (kinds.has(track)) {
      continue;
    }
    const same = subtitles.filter((item) => langOf(item) === langOf(track) && item.codec === track.codec);
    const longest = Math.max(...same.map((item) => item.entries || 0));
    if (track.entries && track.entries < longest * FORCED_RATIO) {
      kinds.set(track, 'forced');
    }
  }
  for (const track of subtitles) {
    if (!kinds.has(track)) {
      const rivals = subtitles.filter((item) => item !== track && !kinds.get(item) && langOf(item) === langOf(track) && item.codec === track.codec);
      kinds.set(track, rivals.length ? '' : 'regular');
    }
  }
  return tracks.map((track) => kinds.get(track) ?? '');
}

// Si rinominano solo i nomi che dicono la lingua o il tipo: gli altri hanno un senso loro.
function isPlainName(name, language) {
  const rest = name.toLowerCase()
    .replace(/\b(?:forced|forzat[io]|sdh|cc|regular|regolar[ei]|full|complet[io]|subs?|subtitles?|sottotitoli|non udenti|hearing impaired)\b/g, '')
    .replace(/[^\p{L}]+/gu, ' ').trim();
  if (!rest) {
    return true;
  }
  try {
    const short = { ger: 'de', fre: 'fr', dut: 'nl', chi: 'zh', cze: 'cs', gre: 'el', rum: 'ro' }[language.toLowerCase()];
    const code = short || new Intl.Locale(language).language;
    return [language.toLowerCase(), ...['it', 'en', code].map((locale) => new Intl.DisplayNames([locale], { type: 'language' }).of(code).toLowerCase())].includes(rest);
  } catch {
    return false;
  }
}

export function suggestTracks(tracks) {
  const kinds = getSubtitleKinds(tracks);
  const pick = (type, ...tests) => {
    const candidates = tracks.filter((track) => track.type === type);
    for (const test of tests) {
      const matches = candidates.filter(test);
      if (matches.length) {
        return matches.find((track) => track.default) || matches[0];
      }
    }
    return null;
  };
  const kindOf = (track) => kinds[tracks.indexOf(track)];
  const audio = pick('audio', (track) => isItalian(track) && !isCommentary(track), (track) => track.default && !isCommentary(track), (track) => !isCommentary(track));
  // Con l'audio italiano partono da soli solo i forced; senza, i sottotitoli completi.
  const subtitle = audio && isItalian(audio)
    ? pick('subtitles', (track) => isItalian(track) && kindOf(track) === 'forced')
    : pick('subtitles', (track) => isItalian(track) && kindOf(track) === 'regular', (track) => isItalian(track) && kindOf(track) !== 'forced');
  const chosen = [pick('video', () => true), audio, subtitle];

  return tracks.map((track, index) => {
    const kind = kinds[index];
    const next = { ...track, default: chosen.includes(track) };
    if (kind) {
      next.forced = kind === 'forced';
      if (isPlainName(track.name, track.language)) {
        next.name = KIND_NAMES[kind];
      }
    }
    return next;
  });
}

// originalLanguage vuoto: non si controllano le lingue in più.
export function getTrackWarnings(tracks, { originalLanguage = '', isRemux = false } = {}) {
  const warnings = [];
  const list = (items) => items.map((track) => track.number).join(', ');
  const spoken = tracks.filter((track) => track.type === 'audio' || track.type === 'subtitles');
  const audio = tracks.filter((track) => track.type === 'audio' && !isCommentary(track));

  const unknown = spoken.filter((track) => !langOf(track));
  if (unknown.length) {
    warnings.push(`Lingua mancante: traccia ${list(unknown)}.`);
  }
  const groups = new Map();
  for (const track of spoken) {
    const key = [track.type, langOf(track), track.name.trim().toLowerCase(), track.codec, track.channels, track.forced, track.hearingImpaired].join('|');
    groups.set(key, [...(groups.get(key) || []), track]);
  }
  for (const group of groups.values()) {
    if (group.length > 1) {
      warnings.push(`Le tracce ${list(group)} non si distinguono: stessa lingua e stesso nome${group[0].name.trim() ? ` "${group[0].name.trim()}"` : ''}.`);
    }
  }
  for (const track of audio.filter((item) => /^DTS(?:-ES)?$/i.test(item.codec))) {
    const master = audio.find((item) => /DTS-HD Master/i.test(item.codec) && langOf(item) === langOf(track));
    if (master) {
      warnings.push(`La traccia ${track.number} (DTS) sembra un doppione della ${master.number} (DTS-HD MA).`);
    }
  }
  const original = normalizeLangTag(originalLanguage);
  const extra = original && !isRemux ? audio.filter((track) => langOf(track) && ![original, 'ITA'].includes(langOf(track))) : [];
  if (extra.length) {
    warnings.push(`Audio oltre a italiano e originale: traccia ${list(extra)}. Consentito, ma il torrent può essere sostituito da uno senza (2.3).`);
  }
  for (const [type, label] of [['audio', 'audio'], ['subtitles', 'sottotitoli']]) {
    const defaults = tracks.filter((track) => track.type === type && track.default);
    if (defaults.length > 1) {
      warnings.push(`Più tracce ${label} predefinite: ${list(defaults)}.`);
    }
  }
  const main = audio.find((track) => track.default);
  if (main && !isItalian(main) && audio.some(isItalian)) {
    warnings.push(`L'audio predefinito è la traccia ${main.number}, non quella italiana.`);
  }
  return warnings;
}
