// Metadata helpers: normalize titles, derive ids, and extract key tokens from MediaInfo.
import { STOP_WORDS } from './constants.js';
import {
  detectAudioMeta,
  formatBytes,
  formatDuration,
  getAudioTracks,
  getGeneralTrack,
  getTrackChannels,
  getTrackLang,
  getTrackValue,
  getVideoTrack,
  mapAudioCodec,
  mapVideoCodec,
  normalizeLangTag,
  orderAudioLangsByQuality,
  pickBestItalianAudioFromBdInfo,
  scoreAudioTrack
} from './media-utils.js';
import { getParentPath, getPathBaseName, pad2, stripExtension } from './path-utils.js';

// Real video container extensions. Used to strip extensions only for actual
// media files, so folder names like "...DDP.7.1-Tib7" keep their group tag.
const MEDIA_FILE_EXT_PATTERN = /\.(mkv|mp4|m4v|avi|mov|wmv|flv|webm|ts|m2ts|mts|mpg|mpeg|m2v|vob|iso|ogm|divx|rmvb|3gp|asf)$/i;

const CLEAN_TITLE_TOKENS = new Set([
  'HD',
  'UHD',
  '4K',
  '2160P',
  '1080P',
  '720P',
  '480P',
  'WEB',
  'WEBDL',
  'WEBRIP',
  'WEBMUX',
  'DLMUX',
  'HDTV',
  'BLURAY',
  'BDRIP',
  'BRRIP',
  'BD',
  'BDREMUX',
  'REMUX',
  'H264',
  'H265',
  'X264',
  'X265',
  'HEVC',
  'AVC',
  'HDR',
  'HDR10',
  'HDR10PLUS',
  'DV',
  'DOLBYVISION',
  'AAC',
  'AC3',
  'DD',
  'DDP',
  'DTS',
  'FLAC',
  'EAC3',
  'TRUEHD',
  'ATMOS',
  'MAIN10',
  'SUBS',
  'SUBBED',
  '10BIT',
  '8BIT',
  '12BIT',
  'MULTI',
  'ITA',
  'ENG',
  'JPN',
  'JAP',
  'KOR',
  'SPA',
  'FRA',
  'FRE',
  'DEU',
  'GER',
  'RUS',
  'AMZN',
  'NF',
  'DSNP',
  'ATVP',
  'HMAX',
  'HBO',
  'MAX',
  'HULU',
  'NOW',
  'DAZN',
  'DSCP',
  'CR',
  'IT',
  'PMTP',
  'TIMV',
  'RKTN',
  'PLTV',
  'MUBI'
]);
const SEARCH_CLEAN_TOKENS = new Set([
  'UNRATED',
  'UNCUT',
  'EXTENDED',
  'DIRECTOR',
  'DIRECTORS',
  'DIRECTORSCUT',
  'DIRECTORSCUT',
  'THEATRICAL',
  'LIMITED',
  'REMASTERED',
  'SPECIAL',
  'FINAL',
  'VF',
  'VF2',
  'VFF',
  'VFI',
  'VO',
  'VOST',
  'VOSTFR',
  'SUBBED',
  'SUBFRENCH'
]);
const NO_GROUP_PATTERN = /-(nogrp|nogroup|unknown|unk)(?=[._\-\s]|$)/i;
const LANGUAGE_WORDS = new Set([
  'ITALIAN',
  'ENGLISH',
  'FRENCH',
  'GERMAN',
  'SPANISH',
  'PORTUGUESE',
  'DUTCH',
  'POLISH',
  'RUSSIAN',
  'JAPANESE',
  'KOREAN'
]);

// Technical/release markers that always follow the title+year block. Used to
// bound the search for the release year so a leading year that is part of the
// title (e.g. "2001 A Space Odyssey", "1917") is not mistaken for it.
export const RELEASE_INFO_RE = /\b(?:\d{3,4}[pi]|4k|uhd|web[-_.]?dl|web[-_.]?rip|webmux|dlmux|hdtv|blu[-_.]?ray|bd(?:remux|rip|mux)?|br[-_.]?rip|remux|hdrip|dvdrip|x26[45]|h[-_.]?26[45]|hevc|avc|av1)\b/i;

// Pick the release year out of a name, correctly handling titles that start
// with a year. Returns { year, index } where index is where the chosen year
// begins (-1 when none). A year at position 0 is treated as part of the title.
export function findReleaseYear(rawText) {
  const text = String(rawText || '');
  const parenMatch = text.match(/\((19\d{2}|20\d{2})\)/);
  if (parenMatch) {
    return { year: parenMatch[1], index: parenMatch.index };
  }
  const yearRe = /\b(19\d{2}|20\d{2})\b/g;
  const matches = [];
  let match;
  while ((match = yearRe.exec(text)) !== null) {
    matches.push({ year: match[1], index: match.index });
  }
  if (!matches.length) {
    return { year: '', index: -1 };
  }
  const releaseMatch = text.match(RELEASE_INFO_RE);
  const releaseIndex = releaseMatch ? releaseMatch.index : text.length;
  const beforeRelease = matches.filter((entry) => entry.index < releaseIndex);
  const pool = beforeRelease.length ? beforeRelease : matches;
  // A leading year belongs to the title; the real release year is the last
  // remaining (non-leading) year token in the candidate pool.
  const nonLeading = pool.filter((entry) => entry.index > 0);
  if (!nonLeading.length) {
    return { year: '', index: -1 };
  }
  return nonLeading[nonLeading.length - 1];
}

export function hasCjkChars(value) {
  const text = String(value || '');
  return /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uF900-\uFAFF]/.test(text);
}

export function createMetadataTools(deps) {
  const { state, ui, logDebug, setDropdownAuto, setInputAuto, applyFormatSuggestion } = deps;

  // Nei Blu-ray il Dolby Vision sta in una seconda traccia video: si guardano tutte.
  function getHdrTokens(...videoTracks) {
    const found = videoTracks.map(getTrackHdrTokens);
    const has = (token) => found.some((tokens) => tokens.includes(token));
    return [has('DV') && 'DV', has('HDR10+') ? 'HDR10+' : has('HDR') && 'HDR'].filter(Boolean);
  }

  function getTrackHdrTokens(videoTrack) {
    const hdrFields = {
      HDR_Format: videoTrack?.HDR_Format || '',
      HDR_Format_String: videoTrack?.HDR_Format_String || '',
      HDR_Format_Compatibility: videoTrack?.HDR_Format_Compatibility || '',
      'HDR format': videoTrack?.['HDR format'] || '',
      'HDR format string': videoTrack?.['HDR format string'] || '',
      'HDR format compatibility': videoTrack?.['HDR format compatibility'] || ''
    };
    const hdrRaw = Object.values(hdrFields)
      .filter(Boolean)
      .join(' | ')
      .toLowerCase();
    logDebug?.('HDR fields', hdrFields);
    logDebug?.('HDR combined', hdrRaw);

    const tokens = [];
    const hasDv = hdrRaw.includes('dolby vision');
    const hasHdr10Plus = hdrRaw.includes('hdr10+') || hdrRaw.includes('hdr10 plus');
    // HLG e PQ senza metadati si riconoscono solo dalla curva di trasferimento. Il
    // Dolby Vision profilo 5 usa PQ ma non ha una base HDR.
    const isHdrTransfer = !hasDv && /\b(?:PQ|HLG)\b/.test(String(videoTrack?.transfer_characteristics || ''));
    const hasHdr = /hdr|hlg/.test(hdrRaw) || hdrRaw.includes('smpte st 2086') || isHdrTransfer;

    if (hasDv) {
      tokens.push('DV');
    }
    if (hasHdr10Plus) {
      tokens.push('HDR10+');
    } else if (hasHdr) {
      tokens.push('HDR');
    }
    return tokens;
  }

  function getResolution(videoTrack) {
    const widthRaw = parseInt(String(videoTrack?.Width || '').replace(/[^\d]/g, ''), 10);
    const heightRaw = parseInt(String(videoTrack?.Height || '').replace(/[^\d]/g, ''), 10);
    if (!widthRaw || !heightRaw) {
      return '';
    }

    // 640x360 e i suoi ritagli, come 640x320 (regola 9.5.7).
    if (widthRaw <= 640 && heightRaw <= 360) {
      return '360p';
    }

    const widthList = [3840, 2560, 1920, 1280, 1024, 854, 720, 15360, 7680, 0].slice().sort((a, b) => a - b);
    const heightList = [2160, 1440, 1080, 720, 576, 540, 480, 8640, 4320, 0].slice().sort((a, b) => a - b);
    const snapUp = (list, value) => {
      for (const entry of list) {
        if (value <= entry) {
          return entry;
        }
      }
      return list[list.length - 1] || value;
    };

    const width = snapUp(widthList, widthRaw);
    const height = snapUp(heightList, heightRaw);
    const scan = /interlaced|mbaff|paff/i.test(String(videoTrack?.ScanType || videoTrack?.['Scan type'] || '')) ? 'i' : 'p';

    if (width >= 3840 || height >= 2160) {
      return '2160p';
    }
    if (width >= 2560 || height >= 1440) {
      return '1440p';
    }
    if (width >= 1920 || height >= 1080) {
      return `1080${scan}`;
    }
    if (width >= 1280 || height >= 720) {
      return '720p';
    }
    if (width >= 1024 || height >= 576) {
      return `576${scan}`;
    }
    if (width >= 854 || height >= 480) {
      return `480${scan}`;
    }
    return '';
  }

  function buildLanguageTag(audioLangs, originalLangTag) {
    const langs = [];
    for (const rawLang of audioLangs || []) {
      const normalized = normalizeLangTag(rawLang);
      if (!normalized) {
        continue;
      }
      if (!langs.includes(normalized)) {
        langs.push(normalized);
      }
    }
    if (!langs.length) {
      return '';
    }

    const separator = ' - ';
    // 3 o più lingue: si usa il tag MULTI (ITA anteposto se presente).
    if (langs.length >= 3) {
      if (langs.includes('ITA')) {
        return `ITA${separator}MULTI`;
      }
      return 'MULTI';
    }

    if (langs.length === 1) {
      return langs[0];
    }

    // Guida ai tag: prima la lingua con l'audio migliore (ITA - ENG o ENG - ITA).
    return langs.join(separator);
  }

  function extractYear(raw) {
    return findReleaseYear(raw).year;
  }

  function isNoiseTag(token) {
    if (!token) {
      return true;
    }
    const upper = token.toUpperCase();
    const compact = upper.replace(/[._-]/g, '');
    if (STOP_WORDS.has(upper) || STOP_WORDS.has(compact)) {
      return true;
    }
    if (/^\d{3,4}P$/.test(upper) || /^(19|20)\d{2}$/.test(upper)) {
      return true;
    }
    if (
      /^(ITA|ENG|FRA|FRE|GER|SPA|POR|JPN|RUS|CHI|KOR|UKR|NLD|POL|SWE)([-_.](ITA|ENG|FRA|FRE|GER|SPA|POR|JPN|RUS|CHI|KOR|UKR|NLD|POL|SWE))+$/i.test(
        upper
      )
    ) {
      return true;
    }
    return false;
  }

  function extractGroupTagFromName(filePath, knownTags = [], options = {}) {
    if (!filePath) {
      return '';
    }
    const allowNoGroup = options?.allowNoGroup === true;
    const isTrackerContext = options?.source === 'tracker';
    const rawBase = getPathBaseName(filePath).trim();
    // Strip only real media-file extensions. A naive stripExtension would treat
    // the trailing token of folder names like "...DDP.7.1-Tib7" as an extension
    // (".1-Tib7") and remove the group tag along with the channel layout.
    const base = (isTrackerContext
      ? rawBase
      : rawBase.replace(MEDIA_FILE_EXT_PATTERN, '')
    ).trim();
    if (!base) {
      return '';
    }

    if (NO_GROUP_PATTERN.test(base)) {
      logDebug?.('tag detect', { mode: 'invalid-token', base });
      return allowNoGroup ? 'NoGroup' : '';
    }

    const knownMap = new Map();
    for (const tag of knownTags) {
      const clean = String(tag || '').trim();
      if (clean) {
        knownMap.set(clean.toUpperCase(), clean);
      }
    }
    if (knownMap.size) {
      const tokens = base.split(/[._\s-]+/).filter(Boolean);
      const last = tokens[tokens.length - 1] || '';
      const known = knownMap.get(last.toUpperCase());
      if (known && !isNoiseTag(last)) {
        logDebug?.('tag detect', { mode: 'known', base, last, known });
        return known;
      }
    }

    let candidate = '';
    const bracketMatch = base.match(/[\[\(\{]([A-Za-z0-9][A-Za-z0-9._-]{1,})[\]\)\}]\s*$/);
    if (bracketMatch) {
      candidate = bracketMatch[1];
    } else {
      const tailMatch = base.match(/[-–—]\s*([A-Za-z0-9]{2,20})\s*$/);
      if (tailMatch) {
        candidate = tailMatch[1];
      }
    }

    candidate = candidate.replace(/^[.\-]+|[.\-]+$/g, '').trim();
    if (!candidate && isTrackerContext) {
      const dashMatch = base.match(/-(?!.*-)\s*([A-Za-z0-9]{2,20})\s*$/);
      if (dashMatch) {
        candidate = dashMatch[1];
      }
    }
    if (!candidate || candidate.length < 2 || candidate.length > 20 || /\s/.test(candidate)) {
      if (/\s-\s/.test(base)) {
        logDebug?.('tag detect', { mode: 'spaced-dash', base });
        return allowNoGroup ? 'NoGroup' : '';
      }
      logDebug?.('tag detect', { mode: 'suffix', base, rawCandidate: candidate });
      return allowNoGroup ? 'NoGroup' : '';
    }
    if (candidate.length <= 2 && !knownMap.has(candidate.toUpperCase())) {
      if (/\s-\s/.test(base)) {
        logDebug?.('tag detect', { mode: 'spaced-dash', base });
        return allowNoGroup ? 'NoGroup' : '';
      }
      logDebug?.('tag detect', { mode: 'suffix', base, rawCandidate: candidate });
      return allowNoGroup ? 'NoGroup' : '';
    }
    if (isNoiseTag(candidate)) {
      if (/\s-\s/.test(base)) {
        logDebug?.('tag detect', { mode: 'spaced-dash', base });
        return allowNoGroup ? 'NoGroup' : '';
      }
      logDebug?.('tag detect', { mode: 'suffix', base, rawCandidate: candidate });
      return allowNoGroup ? 'NoGroup' : '';
    }
    logDebug?.('tag detect', { mode: 'suffix', base, rawCandidate: candidate });
    return candidate;
  }

  function parseSeasonEpisodeRange(text) {
    if (!text) {
      return { season: '', episode: '', episodeEnd: '', index: -1 };
    }
    const dashed =
      text.match(/(?<![a-z])S[.\s_-]*(\d{1,2})[.\s_-]*E[.\s_-]*(\d{1,3})\s*[-–—]\s*E?(\d{1,3})/i) ||
      text.match(/(\d{1,2})\s*[xX]\s*(\d{1,3})\s*[-–—]\s*(?:\1\s*[xX]\s*)?(\d{1,3})/i);
    if (dashed) {
      return { season: dashed[1], episode: dashed[2], episodeEnd: dashed[3], index: dashed.index };
    }
    const chained = text.match(/(?<![a-z])S[.\s_-]*(\d{1,2})[.\s_-]*E[.\s_-]*(\d{1,3})[.\s_-]*E[.\s_-]*(\d{1,3})/i);
    if (chained) {
      return { season: chained[1], episode: chained[2], episodeEnd: chained[3], index: chained.index };
    }
    return { season: '', episode: '', episodeEnd: '', index: -1 };
  }

  function parseSeasonEpisode(text) {
    const match =
      text.match(/(?<![a-z])S[.\s_-]*(\d{1,2})[.\s_-]*E[.\s_-]*(\d{1,2})/i) ||
      text.match(/(\d{1,2})\s*[xX]\s*(\d{1,2})/i);
    if (match) {
      return { season: match[1], episode: match[2], index: match.index };
    }
    return { season: '', episode: '', index: -1 };
  }

  function parseSeasonOnly(text) {
    const match = text.match(/\bS[.\s-]*(\d{1,2})\b/i);
    if (match) {
      return { season: match[1], index: match.index };
    }
    const matchSeason = text.match(/\bSeason\s+(\d{1,2})\b/i);
    if (matchSeason) {
      return { season: matchSeason[1], index: matchSeason.index };
    }
    return { season: '', index: -1 };
  }

  function parseBareEpisode(text) {
    if (!text) {
      return { episode: '', index: -1 };
    }
    const cleaned = String(text);
    // Una "e" staccata dal numero è una congiunzione ("2 cuori e 2 capanne"), non un episodio.
    const episodeMatch =
      cleaned.match(/\b(?:(?:EP|Episode)\s*[-_.]?\s*|E)(\d{1,3})(?:v\d+)?\b/i) ||
      cleaned.match(/\s[-–—]\s*(\d{1,3})(?:v\d+)?\b/);
    if (episodeMatch) {
      return { episode: episodeMatch[1], index: episodeMatch.index };
    }
    return { episode: '', index: -1 };
  }

  function isEpisodeNoiseToken(token) {
    const raw = String(token || '').replace(/[()[\]{}]/g, '').trim();
    if (!raw) {
      return true;
    }
    const upper = raw.toUpperCase();
    const normalized = upper.replace(/[^A-Z0-9]/g, '');
    if (!normalized) {
      return true;
    }
    if (normalized.length === 1) {
      return true;
    }
    if (/^(?:SUBS?|SUBBED|HARDSUBS?|HDTV|DLMUX)$/i.test(upper)) {
      return true;
    }
    if (/(?:\b10BIT\b|\b8BIT\b|\b12BIT\b)/i.test(upper)) {
      return true;
    }
    if (CLEAN_TITLE_TOKENS.has(normalized) || SEARCH_CLEAN_TOKENS.has(normalized)) {
      return true;
    }
    if (/^\d{3,4}P$/i.test(normalized)) {
      return true;
    }
    if (/^\d{4}$/.test(normalized)) {
      return true;
    }
    if (/^(?:S?\d{1,2}E\d{1,2}|\d{1,2}X\d{1,2})$/i.test(normalized)) {
      return true;
    }
    if (/^(?:DDP?|DTS|AAC|AC3|EAC3|TRUEHD|ATMOS|FLAC|MP3|OPUS)$/i.test(normalized)) {
      return true;
    }
    if (/^(?:H264|H265|X264|X265|HEVC|AVC|AV1)$/i.test(normalized)) {
      return true;
    }
    if (/(?:E-?AC3|AC3|DDP|DD\+?|DTS|TRUEHD|ATMOS)/i.test(upper)) {
      return true;
    }
    if (/^\d+(?:\.\d+)?$/.test(raw.replace(/[^0-9.]/g, ''))) {
      return true;
    }
    const parts = raw.split(/[-_/]/).filter(Boolean);
    if (parts.length > 1 && parts.every((part) => CLEAN_TITLE_TOKENS.has(part.toUpperCase()))) {
      return true;
    }
    return false;
  }

  function parseEpisodeTitleFromName(rawName) {
    const cleaned = stripExtension(rawName)
      .replace(/[_\.]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const rangeMatch = parseSeasonEpisodeRange(cleaned);
    if (rangeMatch.episodeEnd) {
      return '';
    }
    const match =
      cleaned.match(/(?<![a-z])S[.\s_-]*\d{1,2}[.\s_-]*E[.\s_-]*\d{1,2}/i) ||
      cleaned.match(/\d{1,2}\s*[xX]\s*\d{1,2}/i);
    if (!match) {
      return '';
    }

    const matchIndex = cleaned.indexOf(match[0]);
    const after = cleaned.slice(matchIndex + match[0].length).trim();
    if (!after) {
      return '';
    }

    const tokens = after.split(' ').filter((token) => token && !STOP_WORDS.has(token.toUpperCase()));
    const kept = [];
    for (const token of tokens) {
      if (isEpisodeNoiseToken(token)) {
        if (kept.length) {
          break;
        }
        continue;
      }
      kept.push(token);
    }
    if (kept.length === 1 && LANGUAGE_WORDS.has(kept[0].toUpperCase())) {
      return '';
    }
    return kept.join(' ').trim();
  }

  function guessTitleFromName(rawName, { bareEpisodes = true } = {}) {
    let cleaned = stripExtension(rawName);
    cleaned = cleaned.replace(/\[[^\]]+\]|\([^\)]+\)|\{[^}]+\}/g, (match) => {
      const year = match.match(/\b(19|20)\d{2}\b/);
      return year ? ` ${year[0]} ` : ' ';
    });
    cleaned = cleaned.replace(/[_\.]/g, ' ');
    cleaned = cleaned.replace(/\b(?:stagione|stag|season)\s*\d+(?:\s*[.\-]\s*\d+)*\b/gi, ' ');
    cleaned = cleaned.replace(/\s+/g, ' ').trim();
    const seasonEpisodeRange = parseSeasonEpisodeRange(cleaned);
    const seasonEpisode = seasonEpisodeRange.episode
      ? { season: seasonEpisodeRange.season, episode: seasonEpisodeRange.episode, index: seasonEpisodeRange.index }
      : parseSeasonEpisode(cleaned);
    const bareEpisode = bareEpisodes ? parseBareEpisode(cleaned) : { episode: '', index: -1 };
    let cutIndex = cleaned.length;
    const hasFansubMarkers =
      /^\s*\[[^\]]+\]/.test(rawName) ||
      /\[[A-F0-9]{8}\]/i.test(rawName) ||
      /\b(?:BD|FLAC|MAIN10|X265|H\.?265|HEVC|AVC)\b/i.test(rawName);
    if (seasonEpisodeRange.index !== -1) {
      cutIndex = seasonEpisodeRange.index;
    } else if (seasonEpisode.index !== -1) {
      cutIndex = seasonEpisode.index;
    } else if (bareEpisode.index !== -1 && bareEpisode.episode && hasFansubMarkers) {
      cutIndex = bareEpisode.index;
    } else {
      const seasonOnly = parseSeasonOnly(cleaned);
      if (seasonOnly.index !== -1) {
        cutIndex = seasonOnly.index;
      }
    }
    const releaseYear = findReleaseYear(cleaned);
    if (releaseYear.index > 0 && releaseYear.index < cutIndex) {
      cutIndex = releaseYear.index;
    }
    // Safety net: cut at the technical/release block too, so a title that
    // starts with a year but has no separate release year (e.g. "1917")
    // still drops the trailing resolution/source/codec tokens.
    const releaseInfoMatch = cleaned.match(RELEASE_INFO_RE);
    if (releaseInfoMatch && releaseInfoMatch.index > 0 && releaseInfoMatch.index < cutIndex) {
      cutIndex = releaseInfoMatch.index;
    }
    const titleChunk = cleaned.slice(0, cutIndex).trim();
    const tokens = titleChunk
      .split(' ')
      .filter((token) => token && !STOP_WORDS.has(token.toUpperCase()))
      .filter((token) => !/^[\-\u2013\u2014]+$/.test(token))
      .filter((token) => !/^[()\[\]{}]+$/.test(token));
    return tokens.join(' ').trim();
  }

  function cleanSearchTitle(title) {
    if (!title) {
      return '';
    }
    let cleaned = String(title)
      .replace(/\[[^\]]+\]|\([^\)]+\)|\{[^}]+\}/g, ' ')
      .replace(/\b(x265|x264|h\.?265|h\.?264|hevc|avc|av1)\b[-_.]([A-Za-z0-9]{2,12})$/gi, '$1')
      .replace(/^\s*[A-Za-z][A-Za-z0-9]{1,9}[-_.]+/, '')
      .replace(/^\s*\d{1,2}\s*[-_.]\s*/g, ' ');

    const akaIndex = cleaned.search(/\b(?:aka|a\.k\.a\.?)\b/i);
    if (akaIndex >= 0) {
      cleaned = cleaned.slice(0, akaIndex).trim();
    }

    cleaned = cleaned
      .replace(/[_\.]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    while (/[-_.][A-Za-z0-9]{2,20}$/.test(cleaned)) {
      cleaned = cleaned.replace(/[-_.][A-Za-z0-9]{2,20}$/, '').trim();
    }

    const tokens = cleaned.split(' ');
    let end = tokens.length;
    while (end > 0) {
      const token = tokens[end - 1].replace(/[()[\]{}]/g, '');
      const normalized = token.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!normalized) {
        end -= 1;
        continue;
      }
      if (CLEAN_TITLE_TOKENS.has(normalized) || SEARCH_CLEAN_TOKENS.has(normalized)) {
        end -= 1;
        continue;
      }
      break;
    }
    return tokens.slice(0, end).join(' ').trim();
  }

  // bareEpisodes: accetta anche gli episodi senza stagione ("Anime - 05").
  function guessMetadataFromName(filePath, { bareEpisodes = true } = {}) {
    const base = getPathBaseName(filePath);
    const cleaned = stripExtension(base);
    const seasonEpisodeRange = parseSeasonEpisodeRange(cleaned);
    const seasonEpisode = seasonEpisodeRange.episode
      ? { season: seasonEpisodeRange.season, episode: seasonEpisodeRange.episode, index: seasonEpisodeRange.index }
      : parseSeasonEpisode(cleaned);
    const bareEpisode = seasonEpisode.episode || !bareEpisodes ? { episode: '', index: -1 } : parseBareEpisode(cleaned);
    const seasonOnly = seasonEpisode.episode ? { season: '', index: -1 } : parseSeasonOnly(cleaned);
    const year = extractYear(cleaned);
    let title = guessTitleFromName(cleaned, { bareEpisodes });
    let episodeTitle = parseEpisodeTitleFromName(cleaned);
    const hasFansubMarkers =
      /^\s*\[[^\]]+\]/.test(base) ||
      /\[[A-F0-9]{8}\]/i.test(base) ||
      /\b(?:BD|FLAC|MAIN10|X265|H\.?265|HEVC|AVC)\b/i.test(base);
    const useBareEpisode = Boolean(bareEpisode.episode && hasFansubMarkers);

    const bracketed = (() => {
      const match = cleaned.match(/^\s*\[\s*(S[.\s_-]*\d{1,2}[.\s_-]*E[.\s_-]*\d{1,2}|\d{1,2}\s*[xX]\s*\d{1,2})\s*\]\s*/);
      if (!match) {
        return null;
      }
      const rest = cleaned.slice(match[0].length).trim();
      const parts = rest.split(/\s[-–—]\s/);
      if (parts.length < 2) {
        return null;
      }
      const seriesPart = parts.shift().trim();
      const episodePart = parts.join(' - ').trim();
      if (!seriesPart || !episodePart) {
        return null;
      }
      const cleanedEpisode = episodePart.replace(/[-_.]?\s*\d+$/g, '').trim();
      return {
        title: seriesPart,
        episodeTitle: cleanedEpisode || episodePart
      };
    })();

    if (bracketed?.title) {
      title = bracketed.title;
    }
    if (bracketed?.episodeTitle) {
      episodeTitle = bracketed.episodeTitle;
    }
    if (!title && seasonEpisode.index === 0) {
      const tail = cleaned
        .replace(/^\s*\[[^\]]+\]\s*/, '')
        .replace(
          /^\s*(S[.\s_-]*\d{1,2}[.\s_-]*E[.\s_-]*\d{1,2}|\d{1,2}\s*[xX]\s*\d{1,2})\s*/i,
          ''
        )
        .replace(/^\s*[-_.]+\s*/, '')
        .trim();
      if (tail) {
        title = guessTitleFromName(tail) || tail;
      }
    }
    if (!title) {
      const parentPath = getParentPath(filePath);
      const parentName = parentPath ? getPathBaseName(parentPath) : '';
      const parentTitle = parentName ? guessTitleFromName(parentName) : '';
      if (parentTitle) {
        title = parentTitle;
      }
    }
    if (!title && year) {
      const numericTitleMatch = cleaned.match(/^\s*(\d{3,4})\s*\((19\d{2}|20\d{2})\)\s*$/);
      if (numericTitleMatch) {
        title = numericTitleMatch[1];
      }
    }
    if (!title) {
      const numericCandidate = cleaned
        .replace(/\b(19|20)\d{2}\b/g, '')
        .replace(/[()\[\]{}]/g, '')
        .replace(/[_\-.]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (/^\d{3,4}$/.test(numericCandidate)) {
        title = numericCandidate;
      }
    }
    if (seasonEpisodeRange.episodeEnd) {
      episodeTitle = '';
    }
    return {
      title,
      year,
      season: seasonEpisode.season || seasonOnly.season || (useBareEpisode ? '01' : ''),
      episode: seasonEpisode.episode || (useBareEpisode ? bareEpisode.episode : ''),
      episodeEnd: seasonEpisodeRange.episodeEnd || '',
      episodeTitle
    };
  }

  // Una cartella è una stagione solo se il nome o i file lo dicono, o se contiene
  // più video: un disco o un solo file senza stagione sono un film.
  function guessFolder(folderPath, videoFiles, isDisc) {
    const folder = guessMetadataFromName(getPathBaseName(folderPath), { bareEpisodes: !isDisc });
    const file = !isDisc && videoFiles.length ? guessMetadataFromName(videoFiles[0]) : {};
    const season = folder.season || file.season || '';
    return {
      title: folder.title || file.title || '',
      year: folder.year || file.year || '',
      season,
      episode: '',
      typeHint: !season && (isDisc || videoFiles.length === 1) ? 'movie' : 'tv-season'
    };
  }

  function episodeKey(season, episode) {
    if (!season || !episode) {
      return '';
    }
    return `S${pad2(season)}E${pad2(episode)}`;
  }

  function fillFromMediaInfo() {
    if (!state.mediaInfo || state.mediaInfo.error) {
      return;
    }

    const videoTrack = getVideoTrack(state.mediaInfo);
    const audioTracks = getAudioTracks(state.mediaInfo);
    logDebug?.('MediaInfo tracks', {
      video: Boolean(videoTrack),
      audioCount: audioTracks.length
    });

    if (videoTrack) {
      const resolution = getResolution(videoTrack);
      if (ui.resolutionSelectBtn) {
        setDropdownAuto(ui.resolutionInput, ui.resolutionSelectBtn, resolution, resolution);
      } else {
        setInputAuto(ui.resolutionInput, resolution);
      }

      const hdrTokens = getHdrTokens(...state.mediaInfo.media.track.filter((track) => track['@type'] === 'Video'));
      for (const [checkbox, token] of [[ui.dvCheckbox, 'DV'], [ui.hdr10plusCheckbox, 'HDR10+'], [ui.hdrCheckbox, 'HDR']]) {
        if (checkbox.dataset.manual !== 'true') {
          checkbox.checked = hdrTokens.includes(token);
        }
      }

      const format = ui.formatSelect.value;
      const videoCodec = mapVideoCodec(videoTrack, format);
      if (ui.videoCodecSelectBtn) {
        setDropdownAuto(ui.videoCodecInput, ui.videoCodecSelectBtn, videoCodec, videoCodec);
      } else {
        setInputAuto(ui.videoCodecInput, videoCodec);
      }

    }

    applyFormatSuggestion('');

    if (audioTracks.length) {
      const cleanAudio = audioTracks.filter((track) => {
        const title = String(track.Title || '').toLowerCase();
        return !title.includes('commentary');
      });

      // Ordina le lingue in base alla qualità della miglior traccia audio (migliore per prima).
      const uniqueLangs = orderAudioLangsByQuality(cleanAudio);
      state.audioLangs = uniqueLangs;
      ui.audioLangHint.textContent = uniqueLangs.length
        ? `Lingue audio rilevate: ${uniqueLangs.join(', ')}`
        : 'Lingue audio rilevate: -';

      const preferredTracks = cleanAudio.filter((track) => normalizeLangTag(getTrackLang(track)) === 'ITA');
      const selectionPool = preferredTracks.length ? preferredTracks : cleanAudio;
      const best = selectionPool.reduce((bestTrack, track) => {
        if (!bestTrack) {
          return track;
        }
        return scoreAudioTrack(track) > scoreAudioTrack(bestTrack) ? track : bestTrack;
      }, null);

      if (best) {
        const mappedAudio = mapAudioCodec(best);
        const channels = getTrackChannels(best);
        if (ui.audioCodecSelectBtn) {
          setDropdownAuto(ui.audioCodecInput, ui.audioCodecSelectBtn, mappedAudio, mappedAudio);
        } else {
          setInputAuto(ui.audioCodecInput, mappedAudio);
        }
        if (ui.audioChannelsSelectBtn) {
          setDropdownAuto(ui.audioChannelsInput, ui.audioChannelsSelectBtn, channels, channels);
        } else {
          setInputAuto(ui.audioChannelsInput, channels);
        }
        setInputAuto(ui.audioMetaInput, detectAudioMeta(best));
      }

      if (!ui.languageTagInput.dataset.manual || !ui.languageTagInput.value) {
        const computedLang = buildLanguageTag(uniqueLangs, ui.originalLanguageInput.value);
        if (computedLang) {
          setInputAuto(ui.languageTagInput, computedLang);
        }
      }
    }
  }

  function buildMediaInfoShort() {
    if (!state.mediaInfo) {
      return 'MediaInfo non disponibile.';
    }
    const general = getGeneralTrack(state.mediaInfo) || {};
    const video = getVideoTrack(state.mediaInfo) || {};
    const audioTracks = getAudioTracks(state.mediaInfo);
    const textTracks = (state.mediaInfo?.media?.track || []).filter((track) => track['@type'] === 'Text');
    const resolveLangName = (track) =>
      String(
        getTrackValue(track, [
          'Language/String',
          'Language_String',
          'Language/String3',
          'Language_String3',
          'Language'
        ]) || ''
      ).trim();
    const formatMaybeBytes = (raw) => {
      const cleaned = String(raw || '').trim();
      if (!cleaned) {
        return '';
      }
      if (/[A-Za-z]/.test(cleaned)) {
        return cleaned;
      }
      const numeric = Number(cleaned);
      return Number.isFinite(numeric) ? formatBytes(numeric) : cleaned;
    };
    const formatMaybeDuration = (raw) => {
      const cleaned = String(raw || '').trim();
      if (!cleaned) {
        return '';
      }
      if (/[A-Za-z]/.test(cleaned) || cleaned.includes(':')) {
        return cleaned;
      }
      const numeric = Number(cleaned);
      return Number.isFinite(numeric) ? formatDuration(numeric) : cleaned;
    };
    const formatMaybeBitrate = (raw) => {
      const cleaned = String(raw || '').trim();
      if (!cleaned) {
        return '';
      }
      if (/[A-Za-z]/.test(cleaned)) {
        return cleaned;
      }
      const numeric = Number(cleaned);
      if (!Number.isFinite(numeric)) {
        return cleaned;
      }
      const mbps = numeric / 1_000_000;
      return `${mbps.toFixed(2)} Mb/s`;
    };
    const simplifyWritingLibrary = (raw) => {
      const cleaned = String(raw || '').trim();
      if (!cleaned) {
        return '';
      }
      return cleaned.split(/[\s/]+/)[0] || cleaned;
    };

    const lines = [];
    lines.push('General');
    const fileSize = getTrackValue(general, ['FileSize/String', 'FileSize_String', 'FileSize']);
    const duration = getTrackValue(general, ['Duration/String3', 'Duration/String2', 'Duration/String', 'Duration']);
    const bitrate = getTrackValue(general, [
      'OverallBitRate/String',
      'OverallBitRate_String',
      'OverallBitRate'
    ]);
    if (fileSize) {
      lines.push(`File size       : ${formatMaybeBytes(fileSize)}`);
    }
    if (duration) {
      lines.push(`Durata          : ${formatMaybeDuration(duration)}`);
    }
    if (bitrate) {
      lines.push(`Bitrate         : ${formatMaybeBitrate(bitrate)}`);
    }

    if (video && Object.keys(video).length) {
      lines.push('');
      lines.push('Video');
      const format = getTrackValue(video, ['Format', 'Format/String']);
      const formatProfileRaw = getTrackValue(video, [
        'Format_Profile',
        'Format_Profile/String',
        'Format_Profile_String',
        'Format profile',
        'Format profile/String'
      ]);
      const formatLevelRaw = getTrackValue(video, [
        'Format_Level',
        'Format_Level/String',
        'Format_Profile_Level',
        'Format_Profile_Level/String',
        'Format_Profile_Level_String',
        'Format level',
        'Format level/String'
      ]);
      let formatProfile = formatProfileRaw ? String(formatProfileRaw).trim() : '';
      if (formatProfile && !formatProfile.includes('@') && formatLevelRaw) {
        let level = String(formatLevelRaw).trim();
        if (level) {
          if (!level.toUpperCase().startsWith('L')) {
            level = `L${level}`;
          }
          formatProfile = `${formatProfile}@${level}`;
        }
      }
      const width = getTrackValue(video, ['Width']);
      const height = getTrackValue(video, ['Height']);
      const bitDepth = getTrackValue(video, ['BitDepth', 'Bit_depth']);
      const hdrSources = [
        video?.HDR_Format_String,
        video?.['HDR format string'],
        video?.HDR_Format,
        video?.['HDR format'],
        video?.HDR_Format_Compatibility,
        video?.['HDR format compatibility']
      ]
        .map((value) => String(value || '').trim())
        .filter(Boolean);
      const hdrTextRaw = hdrSources.join(' | ');
      const hdrTokensSet = new Set();
      const addHdrToken = (token) => {
        if (!token) {
          return;
        }
        hdrTokensSet.add(token);
      };
      const hasHdr10 = /hdr10/i.test(hdrTextRaw);
      const hasHdr10Plus = /hdr10\+/i.test(hdrTextRaw);
      const hasSmpte = /smpte\s*st\s*2086/i.test(hdrTextRaw);
      const hasHlg = /hlg/i.test(hdrTextRaw);
      if (hasHdr10Plus) {
        addHdrToken('HDR10+');
      } else if (hasHdr10) {
        addHdrToken('HDR10');
      }
      if (hasSmpte) {
        addHdrToken('SMPTE ST 2086');
      }
      if (hasHlg) {
        addHdrToken('HLG');
      }
      const writingLibrary = simplifyWritingLibrary(
        getTrackValue(video, [
          'Writing_library',
          'Writing library',
          'Encoded_Library',
          'Encoded_Library/String',
          'Encoded_Library_Name',
          'Encoded_Library_Name/String'
        ])
      );
      const hdrDetailSources = [hdrTextRaw];
      const addHdrDetail = (sourceTrack) => {
        if (!sourceTrack) {
          return;
        }
        for (const [key, value] of Object.entries(sourceTrack)) {
          const raw = String(value || '').trim();
          if (!raw) {
            continue;
          }
          if (/hdr/i.test(key) || /dolby\s*vision|dvhe/i.test(raw)) {
            hdrDetailSources.push(raw);
          }
        }
      };
      addHdrDetail(video);
      addHdrDetail(general);
      const hdrDetailRaw = hdrDetailSources.join(' | ');
      const dvProfileValue =
        getTrackValue(video, ['HDR_Format_Profile', 'HDR_Format_Profile/String', 'HDR_Format_Profile_String']) ||
        getTrackValue(general, ['HDR_Format_Profile', 'HDR_Format_Profile/String', 'HDR_Format_Profile_String']);
      const dvLevelValue =
        getTrackValue(video, [
          'HDR_Format_Level',
          'HDR_Format_Level/String',
          'HDR_Format_Profile_Level',
          'HDR_Format_Profile_Level/String',
          'HDR_Format_Profile_Level_String'
        ]) ||
        getTrackValue(general, [
          'HDR_Format_Level',
          'HDR_Format_Level/String',
          'HDR_Format_Profile_Level',
          'HDR_Format_Profile_Level/String',
          'HDR_Format_Profile_Level_String'
        ]);
      const dvProfileMatch = hdrDetailRaw.match(/Profile\s*([0-9.]+)/i);
      let dvProfile = dvProfileMatch ? dvProfileMatch[1] : '';
      if (!dvProfile && dvProfileValue) {
        const match = String(dvProfileValue).match(/([0-9]+(?:\.[0-9]+)?)/);
        dvProfile = match ? match[1] : '';
      }
      const dvheMatch = hdrDetailRaw.match(/dvhe\.\d{2}\.\d{2}/i);
      let dvhe = dvheMatch ? dvheMatch[0] : '';
      if (!dvhe && dvProfileValue) {
        const match = String(dvProfileValue).match(/dvhe\.\d{2}\.\d{2}/i);
        dvhe = match ? match[0] : '';
      }
      if (!dvhe && dvProfile && dvLevelValue) {
        const profileDigits = String(dvProfile).replace(/[^\d]/g, '');
        const levelDigitsMatch = String(dvLevelValue).match(/(\d{2})/);
        const levelDigits = levelDigitsMatch ? levelDigitsMatch[1] : '';
        if (profileDigits && levelDigits) {
          const normalizedProfile = profileDigits.padStart(2, '0').slice(-2);
          dvhe = `dvhe.${normalizedProfile}.${levelDigits}`;
        }
      }
      if (dvhe) {
        if (!dvProfile || !dvProfile.includes('.')) {
          if (/dvhe\.08\.06/i.test(dvhe)) {
            dvProfile = '8.1';
          } else if (/dvhe\.08\.07/i.test(dvhe)) {
            dvProfile = '8.2';
          } else if (/dvhe\.08\.04/i.test(dvhe)) {
            dvProfile = '8.4';
          }
        }
      }
      const hasDV =
        /dolby\s*vision/i.test(hdrDetailRaw) || Boolean(dvProfile) || Boolean(dvhe);
      let hdrText = '';
      if (hasDV) {
        const dvParts = [];
        if (dvProfile) {
          dvParts.push(`Profile ${dvProfile}`);
        }
        if (dvhe) {
          dvParts.push(dvhe);
        }
        const dvLabel = dvParts.length ? `Dolby Vision (${dvParts.join(', ')})` : 'Dolby Vision';
        const ordered = [...hdrTokensSet];
        ordered.push(dvLabel);
        hdrText = ordered.filter(Boolean).join(' | ');
      } else {
        hdrText = [...hdrTokensSet].filter(Boolean).join(' | ');
      }

      if (format) {
        const formatLine = formatProfile ? `${format} | ${formatProfile}` : format;
        lines.push(`Format          : ${formatLine}`);
      }
      if (width && height) {
        lines.push(`Risoluzione     : ${String(width).replace(/\D/g, '')}x${String(height).replace(/\D/g, '')}`);
      }
      if (bitDepth) {
        lines.push(`Bit depth       : ${bitDepth}`);
      }
      if (hdrText) {
        lines.push(`HDR/DV          : ${hdrText}`);
      }
      lines.push(`Writing library : ${writingLibrary || 'Non presente'}`);
    }

    if (audioTracks.length) {
      lines.push('');
      lines.push('Audio');
      audioTracks.forEach((track, index) => {
        const format = getTrackValue(track, ['Format', 'Format/String']);
        const commercial = getTrackValue(track, ['Format_Commercial', 'Format_Commercial_IfAny', 'Format_Commercial/String']);
        const lang = resolveLangName(track);
        const title = getTrackValue(track, ['Title', 'Title/String']) || '';
        const formatLine = [format, commercial].filter(Boolean).join(' / ');
        const labelParts = [];
        if (lang) {
          labelParts.push(lang);
        }
        if (formatLine) {
          labelParts.unshift(formatLine);
        }
        const detail = title ? ` | Title: ${title}` : '';
        lines.push(`#${index + 1}            : ${labelParts.join(' / ') || 'Traccia audio'}${detail}`);
      });
    }

    if (textTracks.length) {
      lines.push('');
      lines.push('Sottotitoli');
      const visibleSubs = textTracks.slice(0, 5);
      visibleSubs.forEach((track, index) => {
        const lang = resolveLangName(track);
        const title = getTrackValue(track, ['Title', 'Title/String']) || '';
        const detail = title ? ` | Title: ${title}` : '';
        lines.push(`#${index + 1}            : ${lang || 'Sottotitolo'}${detail}`);
      });
      if (textTracks.length > visibleSubs.length) {
        const remaining = textTracks.length - visibleSubs.length;
        lines.push(`Altri ${remaining} sottotitoli presenti e non mostrati`);
      }
    }

    return lines.join('\n').trim() || 'MediaInfo non disponibile.';
  }

  function parseBdInfoText(raw) {
    const result = {
      discTitle: '',
      discLabel: '',
      discSize: '',
      playlist: '',
      playlistLabel: '',
      duration: '',
      region: '',
      videoLine: '',
      audioLines: [],
      subtitleLines: []
    };
    const text = String(raw || '').trim();
    if (!text) {
      return result;
    }

    if (text.startsWith('{') || text.startsWith('[')) {
      try {
        const parsed = JSON.parse(text);
        const pickFirst = (keys, fallback = '') => {
          for (const key of keys) {
            if (parsed && Object.prototype.hasOwnProperty.call(parsed, key) && parsed[key]) {
              return String(parsed[key]).trim();
            }
          }
          return fallback;
        };
        result.discTitle = pickFirst(['disc_title', 'discTitle', 'title', 'discTitleString']);
        result.discLabel = pickFirst(['disc_label', 'discLabel', 'label']);
        result.discSize = pickFirst(['disc_size', 'discSize', 'size']);
        result.playlist = pickFirst(['playlist', 'mainPlaylist', 'mpls']);
        result.playlistLabel = pickFirst(['playlist_label', 'playlistLabel', 'label', 'comment', 'name']);
        result.duration = pickFirst(['duration', 'length']);
        result.region = pickFirst(['region', 'disc_region', 'discRegion']);
        const video = parsed?.video || parsed?.VIDEO || null;
        if (video && typeof video === 'string') {
          result.videoLine = video.trim();
        } else if (video && typeof video === 'object') {
          const videoParts = [];
          if (video.codec) {
            videoParts.push(video.codec);
          }
          if (video.resolution) {
            videoParts.push(video.resolution);
          }
          if (video.fps) {
            videoParts.push(video.fps);
          }
          if (video.hdr) {
            videoParts.push(video.hdr);
          }
          result.videoLine = videoParts.join(' / ');
        }
        const audio = parsed?.audio || parsed?.AUDIO || [];
        if (Array.isArray(audio)) {
          result.audioLines = audio.map((entry) => String(entry || '').trim()).filter(Boolean);
        }
        const subs = parsed?.subtitles || parsed?.SUBTITLES || [];
        if (Array.isArray(subs)) {
          result.subtitleLines = subs.map((entry) => String(entry || '').trim()).filter(Boolean);
        }
        return result;
      } catch (error) {
        // fallback to text parsing
      }
    }

    const lines = text.split(/\r?\n/).map((line) => line.trim());
    const isTableHeader = (value) => {
      const raw = String(value || '').trim();
      if (!raw) {
        return true;
      }
      if (/^[\-\s|]+$/.test(raw)) {
        return true;
      }
      const cleaned = raw.replace(/\s{2,}/g, ' ').trim().toLowerCase();
      if (!cleaned) {
        return true;
      }
      if (cleaned === 'codec bitrate description') {
        return true;
      }
      if (cleaned === 'codec language bitrate description') {
        return true;
      }
      if (cleaned.startsWith('codec language') && cleaned.includes('bitrate')) {
        return true;
      }
      return false;
    };
    let section = '';
    const summaryAudio = [];
    for (const line of lines) {
      if (!line) {
        continue;
      }
      const upper = line.toUpperCase();
      if (/^DISC\s+INFO/.test(upper)) {
        section = 'disc';
        continue;
      }
      if (/^PLAYLIST/.test(upper)) {
        section = 'playlist';
        continue;
      }
      if (/^VIDEO\s*:/.test(upper)) {
        section = 'video';
        const rest = line.split(':').slice(1).join(':').trim();
        if (rest && !result.videoLine) {
          result.videoLine = rest;
        }
        continue;
      }
      if (/^AUDIO\s*:/.test(upper)) {
        section = 'audio';
        // Riassunto: "Audio: Italian / DTS-HD Master Audio / 5.1 / 48 kHz / 2100 kbps".
        // Diventa una riga della tabella: codec, lingua, bitrate, dettagli.
        const [language, codec, ...details] = line.replace(/^audio\s*:/i, '').split(' / ').map((part) => part.trim());
        if (codec) {
          summaryAudio.push([codec, language, details.find((part) => /kbps/i.test(part)) || '0 kbps', details.join(' / ')].join('   '));
        }
        continue;
      }
      if (/^SUBTITLES?\s*:/.test(upper)) {
        section = 'subs';
        continue;
      }
      if (/^[A-Z][A-Z0-9 _-]{2,}:\s*$/.test(upper)) {
        section = '';
        continue;
      }

      if (!result.discTitle && /^Disc Title\s*:/i.test(line)) {
        result.discTitle = line.split(':').slice(1).join(':').trim();
        continue;
      }
      if (!result.discLabel && /^Disc Label\s*:/i.test(line)) {
        result.discLabel = line.split(':').slice(1).join(':').trim();
        continue;
      }
      if (!result.discSize && /^Disc Size\s*:/i.test(line)) {
        result.discSize = line.split(':').slice(1).join(':').trim();
        continue;
      }
      if (!result.region && /region/i.test(line)) {
        const match = line.match(/(?:disc\s*)?region(?:\s*code)?\s*[:=]\s*([A-Z0-9\s]+)/i);
        if (match) {
          result.region = match[1].replace(/[^A-Z0-9]/gi, '').trim();
          continue;
        }
      }

      if (section === 'playlist') {
        if (!result.playlist && /^(Playlist|MPLS)\s*:/i.test(line)) {
          const candidate = line.split(':').slice(1).join(':').trim();
          if (candidate) {
            const match = candidate.match(/([0-9]{5}\.MPLS)/i);
            result.playlist = match ? match[1] : candidate;
          }
          continue;
        }
        if (!result.playlist && /^Name\s*:/i.test(line)) {
          result.playlist = line.split(':').slice(1).join(':').trim();
          continue;
        }
        if (!result.playlistLabel && /^(Label|Comment|Description|Title)\s*:/i.test(line)) {
          result.playlistLabel = line.split(':').slice(1).join(':').trim();
          continue;
        }
        if (!result.duration && /^(Length|Duration)\s*:/i.test(line)) {
          result.duration = line.split(':').slice(1).join(':').trim();
          continue;
        }
      }

      if (section === 'video' && !result.videoLine) {
        if (/^-{3,}$/.test(line) || isTableHeader(line)) {
          continue;
        }
        result.videoLine = line.replace(/^VIDEO\s*:/i, '').trim();
        continue;
      }
      if (section === 'audio') {
        if (/^-{3,}$/.test(line) || isTableHeader(line)) {
          continue;
        }
        if (!/^-+$/.test(line)) {
          result.audioLines.push(line);
        }
        continue;
      }
      if (section === 'subs') {
        if (/^-{3,}$/.test(line) || isTableHeader(line)) {
          continue;
        }
        if (!/^-+$/.test(line)) {
          result.subtitleLines.push(line);
        }
      }
    }
    // Il rapporto completo ha già la tabella: il riassunto ripete le stesse tracce.
    if (!result.audioLines.length) {
      result.audioLines = summaryAudio;
    }

    return result;
  }

  function formatBdInfoAudio(line) {
    const cleaned = String(line || '').replace(/\s{2,}/g, ' ').trim();
    if (!cleaned) {
      return '';
    }
    const columns = String(line || '')
      .trim()
      .split(/\s{2,}/)
      .map((part) => part.trim())
      .filter(Boolean);
    if (columns.length >= 2) {
      const codec = columns[0];
      const language = columns[1];
      const descriptionRaw = columns[3] || columns[2] || '';
      const description = descriptionRaw.replace(/\s*\/\s*$/g, '').replace(/\s{2,}/g, ' ').trim();
      const details = [codec, description].filter(Boolean).join(' ');
      return language ? `${language} | ${details || codec}` : details || cleaned;
    }
    const parts = cleaned.split('/').map((part) => part.trim()).filter(Boolean);
    if (parts.length < 2) {
      return cleaned;
    }
    const lang = parts[parts.length - 1];
    const codec = parts[0];
    const channels = parts.find((part) => /\d\.\d/.test(part) || /channels?/i.test(part));
    const detail = [codec, channels].filter(Boolean).join(' ');
    return detail ? `${lang} | ${detail}` : cleaned;
  }

  function formatBdInfoSubtitle(line) {
    const cleaned = String(line || '').replace(/\s{2,}/g, ' ').trim();
    if (!cleaned) {
      return '';
    }
    const columns = String(line || '')
      .trim()
      .split(/\s{2,}/)
      .map((part) => part.trim())
      .filter(Boolean);
    if (columns.length >= 2) {
      const codec = columns[0];
      const language = columns[1];
      const descriptionRaw = columns[3] || columns[2] || '';
      const description = descriptionRaw.replace(/\s*\/\s*$/g, '').replace(/\s{2,}/g, ' ').trim();
      const details = [codec, description].filter(Boolean).join(' ');
      return language ? `${language}${details ? ` | ${details}` : ''}` : details || cleaned;
    }
    return cleaned;
  }

  function buildBdInfoShort() {
    if (state.bdInfoLoading) {
      return 'BDInfo in caricamento...';
    }
    if (state.bdInfoError) {
      return `BDInfo non disponibile: ${state.bdInfoError}`;
    }
    if (!state.bdInfoRaw) {
      if (state.bdInfoPlaylists && state.bdInfoPlaylists.length) {
        return 'Seleziona una playlist per generare il report BDInfo.';
      }
      return 'BDInfo non disponibile.';
    }
    const parsed = state.bdInfoParsed || parseBdInfoText(state.bdInfoRaw);
    state.bdInfoParsed = parsed;

    const lines = [];
    lines.push('BDInfo');
    const title = parsed.discTitle || parsed.discLabel;
    if (title) {
      lines.push(`Titolo disco   : ${title}`);
    }
    const selectedPlaylist = state.bdInfoSelectedPlaylist || parsed.playlist;
    if (selectedPlaylist) {
      lines.push(`Playlist      : ${selectedPlaylist}`);
    }
    if (parsed.duration) {
      lines.push(`Durata        : ${parsed.duration}`);
    }
    if (parsed.playlistLabel) {
      lines.push(`Commento      : ${parsed.playlistLabel}`);
    }
    if (parsed.discSize) {
      lines.push(`Dimensione    : ${parsed.discSize}`);
    }
    if (parsed.region) {
      lines.push(`Regione       : ${parsed.region}`);
    }

    const playlists = Array.isArray(state.bdInfoPlaylists) ? state.bdInfoPlaylists : [];
    if (playlists.length) {
      lines.push('');
      lines.push('Playlists');
      const filtered = playlists
        .filter((item) => Number.isFinite(item?.durationSeconds) ? item.durationSeconds >= 600 : true)
        .sort((a, b) => (b.durationSeconds || 0) - (a.durationSeconds || 0));
      const top = filtered.slice(0, 6);
      top.forEach((item) => {
        const playlistName = item.playlist || '';
        const duration = item.duration || '';
        const isSelected = selectedPlaylist && playlistName === selectedPlaylist;
        const label = isSelected && parsed.playlistLabel ? ` — ${parsed.playlistLabel}` : '';
        lines.push(`${isSelected ? '*' : ' '} ${playlistName} — ${duration}${label}`);
        if (isSelected && parsed.videoLine) {
          lines.push(`  Video: ${parsed.videoLine}`);
        }
        if (isSelected && parsed.audioLines.length) {
          const audioSummary = parsed.audioLines
            .slice(0, 4)
            .map((line) => formatBdInfoAudio(line) || line)
            .filter(Boolean)
            .join('; ');
          if (audioSummary) {
            lines.push(`  Audio: ${audioSummary}`);
          }
        }
        if (isSelected && parsed.subtitleLines.length) {
          const subsSummary = parsed.subtitleLines
            .slice(0, 5)
            .map((line) => formatBdInfoSubtitle(line) || String(line || '').replace(/\s{2,}/g, ' ').trim())
            .filter(Boolean)
            .join('; ');
          if (subsSummary) {
            lines.push(`  Sub: ${subsSummary}`);
          }
          if (parsed.subtitleLines.length > 5) {
            lines.push(`  Altri ${parsed.subtitleLines.length - 5} sottotitoli non mostrati`);
          }
        }
      });
    } else {
      if (parsed.videoLine) {
        lines.push('');
        lines.push('Video');
        lines.push(`Dettagli      : ${parsed.videoLine}`);
      }

      if (parsed.audioLines.length) {
        lines.push('');
        lines.push('Audio');
        parsed.audioLines.slice(0, 4).forEach((line, index) => {
          const formatted = formatBdInfoAudio(line);
          lines.push(`#${index + 1}            : ${formatted || line}`);
        });
      }

      if (parsed.subtitleLines.length) {
        lines.push('');
        lines.push('Sottotitoli');
        parsed.subtitleLines.slice(0, 5).forEach((line, index) => {
          const cleaned = String(line || '').replace(/\s{2,}/g, ' ').trim();
          if (cleaned) {
            lines.push(`#${index + 1}            : ${cleaned}`);
          }
        });
        if (parsed.subtitleLines.length > 5) {
          lines.push(`Altri ${parsed.subtitleLines.length - 5} sottotitoli presenti e non mostrati`);
        }
      }
    }

    return lines.join('\n').trim() || 'BDInfo non disponibile.';
  }

  function fillFromBdInfo() {
    if (!state.bdInfoRaw) {
      return;
    }
    const parsed = state.bdInfoParsed || parseBdInfoText(state.bdInfoRaw);
    state.bdInfoParsed = parsed;
    if (parsed.region) {
      setInputAuto(ui.regionInput, parsed.region);
    }
  }

  // In Analisi il disco non c'è: video e audio si leggono dal BDInfo del torrent.
  function fillFromTrackerBdInfo() {
    fillFromBdInfo();
    const { videoLine = '', audioLines = [] } = state.bdInfoParsed || {};
    setInputAuto(ui.videoCodecInput, /AVC|HEVC|VC-1|MPEG-2/i.exec(videoLine)?.[0].toUpperCase());
    if (!ui.resolutionInput.value) {
      setInputAuto(ui.resolutionInput, /\b(?:2160|1080|720|576|480)[pi]\b/i.exec(videoLine)?.[0]);
    }
    if (/Dolby Vision/i.test(videoLine)) {
      ui.dvCheckbox.checked = true;
    }
    if (/HDR10\+/i.test(videoLine)) {
      ui.hdr10plusCheckbox.checked = true;
    } else if (/HDR/i.test(videoLine)) {
      ui.hdrCheckbox.checked = true;
    }
    const audio = pickBestItalianAudioFromBdInfo(audioLines);
    setInputAuto(ui.audioCodecInput, audio?.codec);
    setInputAuto(ui.audioChannelsInput, audio?.channels);
    setInputAuto(ui.audioMetaInput, audio?.isAtmos ? 'Atmos' : '');
  }

  return {
    buildLanguageTag,
    buildBdInfoShort,
    buildMediaInfoShort,
    cleanSearchTitle,
    extractGroupTagFromName,
    fillFromBdInfo,
    fillFromTrackerBdInfo,
    fillFromMediaInfo,
    getHdrTokens,
    getResolution,
    guessFolder,
    guessMetadataFromName,
    parseSeasonEpisodeRange,
    episodeKey
  };
}
