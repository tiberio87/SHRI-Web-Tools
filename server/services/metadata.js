'use strict';

// Ricerca metadata su OMDb, TMDb, TVDb, AniList e IMDb. Le chiavi vengono dalle
// impostazioni del server: quelle eventualmente presenti nel payload si ignorano.
const { AppError } = require('../errors');
const { trackedFetch } = require('./outbound');

const TIMEOUT_MS = 20000;

async function fetchJson(url, options = {}) {
  const response = await trackedFetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), ...options });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`HTTP ${response.status}: ${text.slice(0, 200)}`);
  }
  return response.json();
}

async function fetchOmdbByImdb(imdbId, apiKey) {
  const url = `https://www.omdbapi.com/?apikey=${encodeURIComponent(apiKey)}&plot=short&i=${encodeURIComponent(imdbId)}`;
  const data = await fetchJson(url);
  if (data.Response === 'False') {
    throw new Error(data.Error || 'Errore OMDb');
  }
  return data;
}

async function fetchOmdbByTitle(title, year, apiKey) {
  const params = new URLSearchParams({ apikey: apiKey, plot: 'short', t: title });
  if (year) {
    params.set('y', String(year));
  }
  const data = await fetchJson(`https://www.omdbapi.com/?${params.toString()}`);
  if (data.Response === 'False') {
    throw new Error(data.Error || 'Errore OMDb');
  }
  return data;
}

async function fetchTmdbByImdb(imdbId, apiKey) {
  const url = `https://api.themoviedb.org/3/find/${encodeURIComponent(imdbId)}?external_source=imdb_id&api_key=${encodeURIComponent(apiKey)}`;
  return fetchJson(url);
}

async function fetchTmdbSearch(query, type, apiKey, language, year) {
  const params = new URLSearchParams({ api_key: apiKey, query });
  if (language) {
    params.set('language', language);
  }
  if (year) {
    if (type === 'tv') {
      params.set('first_air_date_year', String(year));
    } else {
      params.set('year', String(year));
    }
  }
  const url = `https://api.themoviedb.org/3/search/${type}?${params.toString()}`;
  return fetchJson(url);
}

// L'anno nel nome può non essere quello di TMDB: un film presentato a fine anno
// esce spesso l'anno dopo, e per le serie può essere quello della stagione.
async function searchTmdbByTitle(query, type, apiKey, language, year) {
  const search = async (searchYear) => {
    const data = await fetchTmdbSearch(query, type, apiKey, language, searchYear);
    return Array.isArray(data?.results) ? data.results : [];
  };
  const results = await search(year);
  if (results.length || !year) {
    return results;
  }
  return (await search('')).filter((item) => {
    const diff = Number(year) - Number(extractYear(item?.first_air_date || item?.release_date) || NaN);
    return type === 'tv' ? diff >= 0 : Math.abs(diff) <= 1;
  });
}

async function fetchTmdbDetails(type, id, apiKey, language, append = '') {
  const params = new URLSearchParams({ api_key: apiKey });
  if (append) {
    params.set('append_to_response', append);
  }
  if (language) {
    params.set('language', language);
  }
  const url = `https://api.themoviedb.org/3/${type}/${id}?${params.toString()}`;
  return fetchJson(url);
}

async function fetchTmdbExternalIds(type, id, apiKey) {
  const params = new URLSearchParams({ api_key: apiKey });
  const url = `https://api.themoviedb.org/3/${type}/${id}/external_ids?${params.toString()}`;
  return fetchJson(url);
}

async function fetchTmdbImages(type, id, apiKey) {
  const params = new URLSearchParams({ api_key: apiKey });
  const url = `https://api.themoviedb.org/3/${type}/${id}/images?${params.toString()}`;
  return fetchJson(url);
}

async function fetchTmdbKeywords(type, id, apiKey) {
  const params = new URLSearchParams({ api_key: apiKey });
  const endpoint = type === 'tv' ? 'tv' : 'movie';
  const url = `https://api.themoviedb.org/3/${endpoint}/${id}/keywords?${params.toString()}`;
  return fetchJson(url);
}

async function fetchTmdbTvSeason(tvId, season, apiKey, language) {
  const params = new URLSearchParams({ api_key: apiKey });
  if (language) {
    params.set('language', language);
  }
  const url = `https://api.themoviedb.org/3/tv/${tvId}/season/${season}?${params.toString()}`;
  return fetchJson(url);
}

async function fetchTmdbConfig(apiKey) {
  const url = `https://api.themoviedb.org/3/configuration?api_key=${encodeURIComponent(apiKey)}`;
  return fetchJson(url);
}

function extractYear(value) {
  if (!value) {
    return '';
  }
  return String(value).slice(0, 4);
}

function normalizeTvdbSeriesId(value) {
  const text = String(value || '').trim();
  if (!text) {
    return '';
  }
  const numeric = text.match(/\d+/);
  return numeric ? numeric[0] : '';
}

function getTmdbLangCode(language) {
  if (!language) {
    return '';
  }
  return String(language).split('-')[0].toLowerCase();
}

async function fetchImdbAkas(imdbId) {
  if (!imdbId) {
    return [];
  }
  const normalized = String(imdbId).startsWith('tt') ? String(imdbId) : `tt${String(imdbId).padStart(7, '0')}`;
  const query = {
    query: `
      query GetAkas {
        title(id: "${normalized}") {
          akas(first: 100) {
            edges {
              node {
                text
                country { text }
                language { text }
                attributes { text }
              }
            }
          }
        }
      }
    `
  };

  const response = await fetchJson('https://api.graphql.imdb.com/', {
    method: 'POST',
    // Senza il nome del client IMDb risponde 403.
    headers: { 'Content-Type': 'application/json', 'x-imdb-client-name': 'imdb-web-next' },
    body: JSON.stringify(query)
  });
  const edges = response?.data?.title?.akas?.edges || [];
  return edges.map((edge) => ({
    title: edge?.node?.text || '',
    country: edge?.node?.country?.text || '',
    language: edge?.node?.language?.text || '',
    attributes: edge?.node?.attributes || []
  }));
}

async function fetchAniListAnime(searchTerm) {
  const rawTerm = String(searchTerm || '').trim();
  if (!rawTerm) {
    return null;
  }
  const cleaned = rawTerm
    .replace(/\[[^\]]+]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[_\\.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const candidates = [
    rawTerm,
    cleaned,
    cleaned.replace(/\bthe movie\b/i, '').trim()
  ].filter(Boolean);
  const query = `
    query ($search: String) {
      Page (page: 1, perPage: 5) {
        media (search: $search, type: ANIME, sort: SEARCH_MATCH) {
          id
          idMal
          title {
            romaji
            english
            native
          }
          seasonYear
          episodes
          tags {
            name
          }
        }
      }
    }
  `;
  const demographics = ['Shounen', 'Seinen', 'Shoujo', 'Josei', 'Kodomo', 'Mina'];

  for (const candidate of candidates) {
    try {
      const response = await fetchJson('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query, variables: { search: candidate } })
      });
      const media = response?.data?.Page?.media;
      if (!Array.isArray(media) || !media.length) {
        continue;
      }
      const best = media[0] || {};
      const titles = best.title || {};
      const tags = Array.isArray(best.tags) ? best.tags : [];
      let demographic = '';
      for (const tag of demographics) {
        if (tags.some((entry) => String(entry?.name || '').toLowerCase() === tag.toLowerCase())) {
          demographic = tag;
          break;
        }
      }
      return {
        romaji: String(titles.romaji || ''),
        english: String(titles.english || ''),
        native: String(titles.native || ''),
        malId: Number(best.idMal || 0),
        seasonYear: Number(best.seasonYear || 0),
        episodes: Number(best.episodes || 0),
        demographic
      };
    } catch {
      // Try next candidate
    }
  }

  return null;
}

async function fetchAniListByMalId(malId) {
  const numericId = Number(String(malId || '').replace(/[^\d]/g, ''));
  if (!numericId) {
    return null;
  }
  const query = `
    query ($id: Int) {
      Media (idMal: $id, type: ANIME) {
        id
        idMal
        title {
          romaji
          english
          native
        }
        seasonYear
        episodes
        tags {
          name
        }
      }
    }
  `;
  const demographics = ['Shounen', 'Seinen', 'Shoujo', 'Josei', 'Kodomo', 'Mina'];
  const response = await fetchJson('https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query, variables: { id: numericId } })
  });
  const best = response?.data?.Media;
  if (!best) {
    return null;
  }
  const titles = best.title || {};
  const tags = Array.isArray(best.tags) ? best.tags : [];
  let demographic = '';
  for (const tag of demographics) {
    if (tags.some((entry) => String(entry?.name || '').toLowerCase() === tag.toLowerCase())) {
      demographic = tag;
      break;
    }
  }
  return {
    romaji: String(titles.romaji || ''),
    english: String(titles.english || ''),
    native: String(titles.native || ''),
    malId: Number(best.idMal || numericId || 0),
    seasonYear: Number(best.seasonYear || 0),
    episodes: Number(best.episodes || 0),
    demographic
  };
}

function pickItalianImdbTitle(akas) {
  if (!Array.isArray(akas)) {
    return '';
  }
  const hasAttrs = (attrs) => Array.isArray(attrs) && attrs.length > 0;
  const countryMatch = akas.find((aka) => aka?.country === 'Italy' && !hasAttrs(aka?.attributes));
  if (countryMatch?.title) {
    return String(countryMatch.title);
  }
  const languageMatch = akas.find((aka) => aka?.language === 'Italy' && !hasAttrs(aka?.attributes));
  return languageMatch?.title ? String(languageMatch.title) : '';
}

function hasCjkChars(value) {
  return /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uF900-\uFAFF]/.test(String(value || ''));
}

function toEpisodeKey(season, episode) {
  const seasonNum = Number(season || 0);
  const episodeNum = Number(episode || 0);
  if (!seasonNum && !episodeNum) {
    return '';
  }
  return `${seasonNum}-${episodeNum}`;
}

function buildEpisodeFallbackMap(episodes, seasonHint = '') {
  const map = new Map();
  const seasonTarget = Number(seasonHint || 0);
  if (!Array.isArray(episodes)) {
    return map;
  }
  episodes.forEach((ep) => {
    const season = Number(ep?.season ?? ep?.season_number ?? seasonTarget);
    const episode = Number(ep?.episode ?? ep?.episode_number ?? 0);
    const name = ep?.name || '';
    const key = toEpisodeKey(season, episode);
    if (key && name) {
      map.set(key, name);
    }
  });
  return map;
}

function pickTmdbLogo(logos, preferredLang, originalLang) {
  if (!Array.isArray(logos) || !logos.length) {
    return '';
  }
  const preferred = getTmdbLangCode(preferredLang);
  const original = getTmdbLangCode(originalLang);
  if (preferred) {
    const match = logos.find((logo) => logo?.iso_639_1 === preferred);
    if (match?.file_path) {
      return match.file_path;
    }
  }
  if (original) {
    const match = logos.find((logo) => logo?.iso_639_1 === original);
    if (match?.file_path) {
      return match.file_path;
    }
  }
  const fallback = logos.find((logo) => logo?.file_path);
  return fallback?.file_path || '';
}

async function tvdbLogin(apiKey) {
  const data = await fetchJson('https://api4.thetvdb.com/v4/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apikey: apiKey })
  });
  const token = data?.data?.token || data?.token;
  if (!token) {
    throw new Error('TVDB login fallito.');
  }
  return token;
}

async function tvdbRequest(pathname, token, language) {
  const headers = { Authorization: `Bearer ${token}` };
  if (language) {
    headers['Accept-Language'] = language;
  }
  return fetchJson(`https://api4.thetvdb.com/v4${pathname}`, { headers });
}

async function tvdbSearchSeries(query, token, language) {
  const data = await tvdbRequest(`/search?query=${encodeURIComponent(query)}&type=series`, token, language);
  const list = Array.isArray(data?.data) ? data.data : [];
  return list[0] || null;
}

async function tvdbFetchSeries(seriesId, token, language) {
  const data = await tvdbRequest(`/series/${seriesId}`, token, language);
  return data?.data || null;
}

async function tvdbFetchEpisodes(seriesId, token, language) {
  const episodes = [];
  let page = 0;
  let hasNext = true;
  let safety = 0;
  const debug = { language: language || '', pages: 0, pageSizes: [], lastKeys: [], lastLinks: null };

  while (hasNext && safety < 50) {
    const data = await tvdbRequest(`/series/${seriesId}/episodes/default?page=${page}`, token, language);
    const dataNode = data?.data;
    const pageEpisodes = Array.isArray(dataNode)
      ? dataNode
      : Array.isArray(dataNode?.episodes)
        ? dataNode.episodes
        : Array.isArray(dataNode?.items)
          ? dataNode.items
          : [];
    episodes.push(...pageEpisodes);
    debug.pages += 1;
    debug.pageSizes.push(pageEpisodes.length);
    debug.lastKeys = Object.keys(data || {});
    debug.lastLinks = data?.links || null;
    const next = data?.links?.next;
    if (typeof next === 'number') {
      page = next;
      hasNext = true;
    } else if (typeof next === 'string' && next !== '') {
      page = Number(next);
      hasNext = Number.isFinite(page);
    } else {
      hasNext = false;
    }
    safety += 1;
  }

  return {
    episodes: episodes.map((ep) => ({
      season: ep.seasonNumber ?? ep.season,
      episode: ep.number ?? ep.episodeNumber ?? ep.absoluteNumber,
      name: ep.name || ep.episodeName || ''
    })),
    debug
  };
}

// Questi valori finiscono negli indirizzi delle API: solo formati attesi.
function cleanPayload(payload = {}) {
  const text = (name, max = 300) => {
    const value = payload[name] ?? '';
    if (typeof value !== 'string' && typeof value !== 'number') {
      throw new AppError(400, `Valore non valido per "${name}".`);
    }
    return String(value).trim().slice(0, max);
  };
  const digits = (name) => text(name).replace(/\D/g, '').slice(0, 12);
  const imdb = digits('imdbId');
  return {
    imdbId: imdb ? `tt${imdb.padStart(7, '0')}` : '',
    tvdbId: digits('tvdbId'),
    malId: digits('malId'),
    title: text('title'),
    year: digits('year').slice(0, 4),
    season: digits('season').slice(0, 4),
    typeHint: text('typeHint', 20),
    filename: text('filename'),
    preferredLanguage: /^[a-z]{2}(-[A-Z]{2})?$/.test(text('preferredLanguage')) ? text('preferredLanguage') : '',
    forceTmdbId: digits('forceTmdbId'),
    forceTmdbType: payload.forceTmdbType === 'tv' || payload.forceTmdbType === 'movie' ? payload.forceTmdbType : ''
  };
}

const tmdbImage = (size, file) => (/^\/[\w-]+\.\w+$/.test(file) ? `https://image.tmdb.org/t/p/${size}${file}` : '');

// Un risultato della ricerca, per la finestra in cui si sceglie il titolo.
const toCandidate = (item, type) => ({
  id: item.id,
  title: item.title || item.name || '',
  year: extractYear(item.release_date || item.first_air_date || ''),
  type,
  posterUrl: tmdbImage('w92', item.poster_path)
});

// Quello che serve alla scheda mostrata durante l'upload.
function buildTmdbCard(details) {
  const names = (list) => (Array.isArray(list) ? list : []).map((item) => String(item?.name || '').trim()).filter(Boolean);
  const produced = (Array.isArray(details?.production_countries) ? details.production_countries : []).map((item) => item?.iso_3166_1);
  const origin = Array.isArray(details?.origin_country) ? details.origin_country : [];
  return {
    poster: tmdbImage('w342', details?.poster_path),
    backdrop: tmdbImage('w780', details?.backdrop_path),
    genres: names(details?.genres),
    releaseDate: String(details?.release_date || details?.first_air_date || ''),
    cast: names(details?.credits?.cast).slice(0, 5),
    countries: (origin.length ? origin : produced).filter((code) => /^[A-Z]{2}$/.test(code))
  };
}

async function enrichTmdbMetadata(result, tmdbKey, preferredLanguage, typeHint, fallbackTitle, loadTmdb) {
  if (!tmdbKey || !result?.tmdbId) {
    return;
  }
  const hint = typeHint || '';
  const inferredType = hint.startsWith('tv') || hint.startsWith('anime') ? 'tv' : 'movie';
  const type = result.tmdbType || inferredType;

  const loaded = loadTmdb(type, result.tmdbId);
  const details = await loaded.details;
  result.tmdbCard = buildTmdbCard(details);
  if (!result.title) {
    result.title = details?.title || details?.name || result.title;
  }
  if (!result.year) {
    result.year = extractYear(details?.release_date || details?.first_air_date);
  }
  if (!result.originalLanguage && details?.original_language) {
    result.originalLanguage = details.original_language;
  }
  if (details?.overview) {
    result.tmdbOverview = details.overview;
  } else if (preferredLanguage && preferredLanguage !== 'en-US') {
    const fallback = await fetchTmdbDetails(type, result.tmdbId, tmdbKey, 'en-US');
    if (fallback?.overview) {
      result.tmdbOverview = fallback.overview;
    }
  }
  result.tmdbType = type;

  const genres = Array.isArray(details?.genres) ? details.genres : [];
  const isAnimation =
    genres.some((genre) => /animation/i.test(String(genre?.name || ''))) ||
    genres.some((genre) => Number(genre?.id) === 16);
  const originalLanguage = String(details?.original_language || result.originalLanguage || '').toLowerCase();
  if (isAnimation && originalLanguage === 'ja') {
    result.isAnime = true;
    if (!result.type) {
      result.type = 'anime';
    }
  }

  const shouldFetchAniList = result.isAnime || hint.startsWith('anime');
  if (shouldFetchAniList) {
    const searchTitle =
      result.title || details?.title || details?.name || details?.original_title || details?.original_name || '';
    let animeInfo = await fetchAniListAnime(searchTitle);
    if (!animeInfo && fallbackTitle && fallbackTitle !== searchTitle) {
      animeInfo = await fetchAniListAnime(fallbackTitle);
    }
    if (animeInfo) {
      result.malId = animeInfo.malId || result.malId || '';
      result.animeRomaji = animeInfo.romaji || result.animeRomaji || '';
      result.animeEnglish = animeInfo.english || result.animeEnglish || '';
      result.animeNative = animeInfo.native || result.animeNative || '';
      result.animeYear = animeInfo.seasonYear || result.animeYear || '';
      result.animeEpisodes = animeInfo.episodes || result.animeEpisodes || '';
      result.animeDemographic = animeInfo.demographic || result.animeDemographic || '';
      if (!result.isAnime) {
        result.isAnime = true;
      }
      if (!result.type) {
        result.type = 'anime';
      }
    }
  }

  const keywordsData = await loaded.keywords;
  const keywordsList = Array.isArray(keywordsData?.keywords)
    ? keywordsData.keywords
    : Array.isArray(keywordsData?.results)
      ? keywordsData.results
      : [];
  if (keywordsList.length) {
    const keywords = keywordsList
      .map((entry) => String(entry?.name || '').replace(/,/g, ' ').trim())
      .filter(Boolean);
    if (keywords.length) {
      result.keywords = keywords.join(', ');
    }
  }

  const images = await loaded.images;
  const logoPath = pickTmdbLogo(images?.logos, preferredLanguage, result.originalLanguage);
  if (logoPath) {
    const normalized = logoPath.startsWith('/') ? logoPath : `/${logoPath}`;
    result.tmdbLogoPath = normalized;
    result.tmdbLogoUrl = `https://image.tmdb.org/t/p/w300${normalized}`;
  }
}


// Fa partire subito una richiesta che servirà dopo: l'errore lo riceve chi l'aspetta.
function startEarly(request) {
  request.catch(() => {});
  return request;
}

// I dati TMDB di un titolo servono in più punti: si chiedono insieme e una volta sola.
function createTmdbLoader(apiKey, language) {
  const loaded = new Map();
  return (type, id) => {
    const key = `${type}/${id}`;
    if (!loaded.has(key)) {
      loaded.set(key, {
        details: startEarly(fetchTmdbDetails(type, id, apiKey, language, 'credits')),
        external: startEarly(type === 'tv' ? fetchTmdbExternalIds(type, id, apiKey) : Promise.resolve(null)),
        keywords: startEarly(fetchTmdbKeywords(type, id, apiKey)),
        images: startEarly(fetchTmdbImages(type, id, apiKey))
      });
    }
    return loaded.get(key);
  };
}

// Chiamata minima per sapere se una chiave è valida.
const verifyMetadataKey = {
  omdb: (key) => fetchOmdbByImdb('tt0111161', key),
  tmdb: (key) => fetchTmdbConfig(key),
  tvdb: (key) => tvdbLogin(key)
};

const TVDB_TOKEN_MS = 12 * 60 * 60 * 1000;

function createMetadata({ getSecret }) {
  // Il token di TVDB vale un mese: un accesso basta per molte ricerche.
  let tvdbSession = null;
  function getTvdbToken(apiKey) {
    if (tvdbSession?.apiKey !== apiKey || Date.now() - tvdbSession.time > TVDB_TOKEN_MS) {
      const session = { apiKey, time: Date.now(), token: startEarly(tvdbLogin(apiKey)) };
      session.token.catch(() => forgetTvdbToken(session));
      tvdbSession = session;
    }
    return tvdbSession.token;
  }
  function forgetTvdbToken(session = tvdbSession) {
    tvdbSession = tvdbSession === session ? null : tvdbSession;
  }

  async function fetchMetadata(rawPayload) {
    const payload = cleanPayload(rawPayload);
    const result = {
      title: '',
      year: '',
      type: '',
      originalLanguage: '',
      episodes: [],
      warnings: [],
      imdbId: '',
      tmdbId: '',
      tmdbType: '',
      tmdbOverview: '',
      tmdbLogoPath: '',
      tmdbLogoUrl: '',
      keywords: '',
      tvdbAttempted: false,
      tvdbSeriesId: '',
      tvdbSeriesSlug: '',
      tvdbEpisodesInfo: null,
      tmdbFallback: false,
      isAnime: false,
      malId: '',
      animeRomaji: '',
      animeEnglish: '',
      animeNative: '',
      animeYear: '',
      animeEpisodes: '',
      animeDemographic: ''
    };

    const imdbId = payload.imdbId || '';
    const tvdbId = payload.tvdbId || '';
    const malId = payload.malId || '';
    const titleGuess = payload.title || '';
    const yearGuess = payload.year || '';
    const typeHint = payload.typeHint || '';
    const seasonHint = payload.season || '';

    const omdbKey = getSecret('omdbKey');
    const tmdbKey = getSecret('tmdbKey');
    const tvdbKey = getSecret('tvdbKey');
    const preferredLanguage = payload.preferredLanguage || '';
    let tmdbTvId = '';
    const preferredLangCode = getTmdbLangCode(preferredLanguage);
    const wantsItalianTitle = preferredLangCode === 'it';

    const normalizedMal = String(malId).replace(/[^\d]/g, '');
    const hasManualAnime = Boolean(normalizedMal);
    const isTvHint =
      typeHint.startsWith('tv') || typeHint.startsWith('anime') || hasManualAnime;
    if (imdbId) {
      result.imdbId = imdbId;
    }
    if (normalizedMal) {
      result.malId = normalizedMal;
      result.isAnime = true;
      if (!result.type) {
        result.type = 'anime';
      }
    }

    // OMDb, TMDB e accesso a TVDB non dipendono uno dall'altro: partono insieme.
    const loadTmdb = createTmdbLoader(tmdbKey, preferredLanguage);
    const searchesTmdb = tmdbKey && !payload.forceTmdbId;
    const tmdbFound = searchesTmdb && imdbId ? startEarly(fetchTmdbByImdb(imdbId, tmdbKey)) : null;
    const tmdbResults = searchesTmdb && !imdbId && titleGuess
      ? startEarly(searchTmdbByTitle(titleGuess, isTvHint ? 'tv' : 'movie', tmdbKey, preferredLanguage, yearGuess))
      : null;
    if (tvdbKey && (isTvHint || seasonHint || tvdbId)) {
      getTvdbToken(tvdbKey);
    }

    if (normalizedMal) {
      try {
        const animeInfo = await fetchAniListByMalId(normalizedMal);
        if (animeInfo) {
          result.malId = animeInfo.malId || result.malId || '';
          result.animeRomaji = animeInfo.romaji || result.animeRomaji || '';
          result.animeEnglish = animeInfo.english || result.animeEnglish || '';
          result.animeNative = animeInfo.native || result.animeNative || '';
          result.animeYear = animeInfo.seasonYear || result.animeYear || '';
          result.animeEpisodes = animeInfo.episodes || result.animeEpisodes || '';
          result.animeDemographic = animeInfo.demographic || result.animeDemographic || '';
          if (!result.title) {
            result.title = animeInfo.romaji || animeInfo.english || animeInfo.native || result.title;
          }
          if (!result.year && animeInfo.seasonYear) {
            result.year = String(animeInfo.seasonYear);
          }
          if (!result.isAnime) {
            result.isAnime = true;
          }
          if (!result.type) {
            result.type = 'anime';
          }
        } else {
          result.warnings.push('AniList: MAL ID non trovato.');
        }
      } catch (error) {
        result.warnings.push(String(error));
      }
    }

    try {
      if (!isTvHint) {
        if (imdbId && omdbKey) {
          const omdbData = await fetchOmdbByImdb(imdbId, omdbKey);
          result.title = omdbData.Title || result.title;
          result.year = String(omdbData.Year || result.year).slice(0, 4);
          result.type = omdbData.Type || result.type;
          result.imdbId = omdbData.imdbID || result.imdbId;
        } else if (titleGuess && omdbKey && !(tmdbKey && payload.forceTmdbId)) {
          const omdbData = await fetchOmdbByTitle(titleGuess, yearGuess, omdbKey);
          result.title = omdbData.Title || result.title;
          result.year = String(omdbData.Year || result.year).slice(0, 4);
          result.type = omdbData.Type || result.type;
          result.imdbId = omdbData.imdbID || result.imdbId;
        }
      }
    } catch (error) {
      result.warnings.push(String(error));
    }

    try {
      // Un ID TMDB già scelto vale più della ricerca per IMDb.
      if (tmdbKey && imdbId && !payload.forceTmdbId) {
        const tmdbFind = await tmdbFound;
        const movie = tmdbFind?.movie_results?.[0];
        const tv = tmdbFind?.tv_results?.[0];
        if (tv?.id) {
          tmdbTvId = String(tv.id);
        }
        const hasTv = Boolean(tv?.id);
        const hasMovie = Boolean(movie?.id);
        const type = hasTv && (!hasMovie || isTvHint) ? 'tv' : 'movie';
        const tmdbId = type === 'tv' ? tv?.id : movie?.id;
        if (tmdbId) {
          const details = await loadTmdb(type, tmdbId).details;
          if (details?.original_language) {
            result.originalLanguage = details.original_language;
          }
          const tmdbTitle = details?.title || details?.name || '';
          const tmdbOriginalTitle = details?.original_title || details?.original_name || '';
          const preferTmdbTitle = wantsItalianTitle && tmdbTitle;
          if (preferTmdbTitle) {
            result.title = tmdbTitle;
          } else if (!result.title) {
            result.title = tmdbTitle || result.title;
          }
          if (!result.year) {
            result.year = extractYear(details.release_date || details.first_air_date);
          }
          result.tmdbId = String(tmdbId);
          result.tmdbType = type;
          if (details?.imdb_id && !result.imdbId) {
            result.imdbId = details.imdb_id;
          }
          let external = null;
          if (type === 'tv' || !result.imdbId) {
            external = await (loadTmdb(type, tmdbId).external.then((ids) => ids || fetchTmdbExternalIds(type, tmdbId, tmdbKey)));
          }
          if (!result.imdbId && external?.imdb_id) {
            result.imdbId = external.imdb_id;
          }
          if (type === 'tv' && !result.tvdbSeriesId) {
            const tmdbTvdbId = normalizeTvdbSeriesId(external?.tvdb_id || external?.tvdbId);
            if (tmdbTvdbId) {
              result.tvdbSeriesId = tmdbTvdbId;
            }
          }
          const originalLang = String(details?.original_language || '');
          const tmdbMissingLocalizedTitle =
            wantsItalianTitle &&
            tmdbTitle &&
            tmdbOriginalTitle &&
            tmdbTitle === tmdbOriginalTitle &&
            originalLang &&
            originalLang !== preferredLangCode;
          if (wantsItalianTitle && !tmdbTitle) {
            result.warnings.push('TMDB: titolo localizzato non disponibile.');
          }
          if (tmdbMissingLocalizedTitle || (wantsItalianTitle && !result.title)) {
            const imdbLookup = result.imdbId || '';
            if (imdbLookup) {
              const akas = await fetchImdbAkas(imdbLookup);
              const italianTitle = pickItalianImdbTitle(akas);
              if (italianTitle) {
                result.title = italianTitle;
              }
            }
          }
        } else {
          if (movie?.original_language) {
            result.originalLanguage = movie.original_language;
          } else if (tv?.original_language) {
            result.originalLanguage = tv.original_language;
          }
          if (!result.title) {
            result.title = movie?.title || tv?.name || result.title;
          }
          if (!result.year) {
            result.year = extractYear(movie?.release_date || tv?.first_air_date);
          }
          if (movie?.id && !isTvHint) {
            result.tmdbId = String(movie.id);
            result.tmdbType = 'movie';
          } else if (tv?.id) {
            result.tmdbId = String(tv.id);
            result.tmdbType = 'tv';
          } else if (movie?.id) {
            result.tmdbId = String(movie.id);
            result.tmdbType = 'movie';
          }
        }
      } else if (tmdbKey && (titleGuess || payload.forceTmdbId)) {
        const type = isTvHint ? 'tv' : 'movie';
        const forceTmdbId = payload.forceTmdbId ? Number(payload.forceTmdbId) : 0;
        const resolvedType = forceTmdbId ? (payload.forceTmdbType || type) : type;

        let first;
        if (forceTmdbId) {
          // L'utente ha già selezionato un risultato dalla disambiguazione
          first = { id: forceTmdbId };
        } else {
          const results = await tmdbResults;
          first = results[0];
          const { areTitlesSimilar } = await import('../../app/renderer/title-match.js');
          const isSimilar = (item) => [item.title || item.name, item.original_title || item.original_name].some((name) => name && areTitlesSimilar(titleGuess, name));
          if (yearGuess && results.length) {
            const targetYear = String(yearGuess);
            const sameYear = results.filter((item) => (item?.first_air_date || item?.release_date || '').startsWith(targetYear));
            first = sameYear.find(isSimilar) || sameYear[0] || first;
            // Più titoli di quell'anno e nessuno somiglia al nome: si sceglie.
            if (sameYear.length > 1 && !sameYear.some(isSimilar)) {
              result.candidates = sameYear.slice(0, 6).map((item) => toCandidate(item, type));
            }
          }
          // Nessun risultato: un seguito numerato può avere un sottotitolo al posto del numero.
          // Di un episodio si riprova prima con il nome della cartella.
          if (!results.length) {
            const { candidates } = await searchTitles(rawPayload);
            const matching = candidates.filter((item) => yearGuess && Math.abs(yearGuess - item.year) <= 1 && areTitlesSimilar(titleGuess, item.title));
            if (matching.length === 1) {
              [first] = matching;
            } else if (!typeHint.endsWith('episode')) {
              result.candidates = candidates;
            }
          }
          // Rileva ambiguità: più risultati con anni diversi e nessun anno fornito
          if (!yearGuess && results.length > 1) {
            const topResults = results.slice(0, 8);
            const uniqueYears = new Set(
              topResults.map((r) => extractYear(r.release_date || r.first_air_date || '')).filter(Boolean)
            );
            if (uniqueYears.size > 1) {
              result.candidates = topResults
                .map((item) => toCandidate(item, type))
                .filter((c) => c.year)
                .slice(0, 6);
            }
          }
        }

        if (first?.id) {
          if (resolvedType === 'tv') {
            tmdbTvId = String(first.id);
          }
          const details = await loadTmdb(resolvedType, first.id).details;
          if (details?.original_language) {
            result.originalLanguage = details.original_language;
          }
          const tmdbTitle = details?.title || details?.name || '';
          const tmdbOriginalTitle = details?.original_title || details?.original_name || '';
          const preferTmdbTitle = wantsItalianTitle && tmdbTitle;
          if (preferTmdbTitle) {
            result.title = tmdbTitle;
          } else if (!result.title) {
            result.title = tmdbTitle || result.title;
          }
          if (!result.year) {
            result.year = extractYear(details.release_date || details.first_air_date);
          }
          result.tmdbId = String(first.id);
          result.tmdbType = resolvedType;
          if (details?.imdb_id && !result.imdbId) {
            result.imdbId = details.imdb_id;
          }
          let external = null;
          if (resolvedType === 'tv' || !result.imdbId) {
            external = await (loadTmdb(resolvedType, first.id).external.then((ids) => ids || fetchTmdbExternalIds(resolvedType, first.id, tmdbKey)));
          }
          if (!result.imdbId && external?.imdb_id) {
            result.imdbId = external.imdb_id;
          }
          if (resolvedType === 'tv' && !result.tvdbSeriesId) {
            const tmdbTvdbId = normalizeTvdbSeriesId(external?.tvdb_id || external?.tvdbId);
            if (tmdbTvdbId) {
              result.tvdbSeriesId = tmdbTvdbId;
            }
          }
          const originalLang = String(details?.original_language || '');
          const tmdbMissingLocalizedTitle =
            wantsItalianTitle &&
            tmdbTitle &&
            tmdbOriginalTitle &&
            tmdbTitle === tmdbOriginalTitle &&
            originalLang &&
            originalLang !== preferredLangCode;
          if (wantsItalianTitle && !tmdbTitle) {
            result.warnings.push('TMDB: titolo localizzato non disponibile.');
          }
          if (tmdbMissingLocalizedTitle || (wantsItalianTitle && !result.title)) {
            const imdbLookup = result.imdbId || '';
            if (imdbLookup) {
              const akas = await fetchImdbAkas(imdbLookup);
              const italianTitle = pickItalianImdbTitle(akas);
              if (italianTitle) {
                result.title = italianTitle;
              }
            }
          }
        }
      }
    } catch (error) {
      result.warnings.push(String(error));
    }

    try {
      const tvdbWanted =
        typeHint.startsWith('tv') ||
        typeHint.startsWith('anime') ||
        result.type === 'series' ||
        seasonHint ||
        tvdbId;
      if (!tvdbKey && tvdbWanted) {
        result.warnings.push('TVDB key mancante: episodi non recuperati.');
        if (tvdbId) {
          result.tvdbSeriesId = normalizeTvdbSeriesId(tvdbId);
        }
      }

      if (tvdbKey && tvdbWanted) {
        result.tvdbAttempted = true;
        const token = await getTvdbToken(tvdbKey);
        let seriesId = normalizeTvdbSeriesId(tvdbId) || result.tvdbSeriesId || '';
        let seriesName = '';
        let seriesSlug = '';
        let firstEpisodes = null;

        if (!seriesId) {
          const series = await tvdbSearchSeries(titleGuess || result.title, token, preferredLanguage);
          if (series) {
            seriesId = normalizeTvdbSeriesId(series.tvdb_id || series.id || '');
            seriesName = series.name || series.seriesName || '';
            seriesSlug = series.slug || series.slugName || '';
          }
        } else {
          firstEpisodes = startEarly(tvdbFetchEpisodes(seriesId, token, preferredLanguage));
          const series = await tvdbFetchSeries(seriesId, token, preferredLanguage);
          if (series) {
            seriesName = series.name || series.seriesName || '';
            seriesSlug = series.slug || series.slugName || '';
          }
        }

        if (seriesId) {
          result.tvdbSeriesId = seriesId;
        }
        result.tvdbTitleHasYear = /\S \((19|20)\d{2}\)$/.test(seriesName.trim());
        if (seriesSlug) {
          result.tvdbSeriesSlug = seriesSlug;
        }
        if (seriesName && !result.title) {
          // "Serie (2021)": l'anno ha il suo campo.
          const [, title, titleYear] = seriesName.trim().match(/^(.+?)(?: \(((?:19|20)\d{2})\))?$/) || [];
          result.title = title || seriesName;
          result.year = result.year || titleYear || '';
        }

        if (seriesId) {
          const episodesResponse = await (firstEpisodes || tvdbFetchEpisodes(seriesId, token, preferredLanguage));
          let episodes = episodesResponse.episodes;
          const tvdbDebug = {
            seriesId,
            primary: episodesResponse.debug,
            fallback: null
          };
          if (preferredLanguage && episodes.length === 0) {
            const fallbackResponse = await tvdbFetchEpisodes(seriesId, token, '');
            episodes = fallbackResponse.episodes;
            tvdbDebug.fallback = fallbackResponse.debug;
          }
          result.episodes = episodes;
          result.tvdbEpisodesInfo = tvdbDebug;
        }
      }
    } catch (error) {
      // Se il token non vale più, la prossima ricerca ne chiede uno nuovo.
      forgetTvdbToken();
      result.warnings.push(String(error));
    }

    if (result.tvdbAttempted && result.episodes.length === 0) {
      if (tmdbKey && tmdbTvId && seasonHint) {
        try {
          const firstSeasonData = await fetchTmdbTvSeason(tmdbTvId, seasonHint, tmdbKey, preferredLanguage);
          let seasonEpisodes = Array.isArray(firstSeasonData?.episodes) ? firstSeasonData.episodes : [];
          if (!seasonEpisodes.length && preferredLanguage && preferredLanguage !== 'en-US') {
            const fallbackSeasonData = await fetchTmdbTvSeason(tmdbTvId, seasonHint, tmdbKey, 'en-US');
            seasonEpisodes = Array.isArray(fallbackSeasonData?.episodes) ? fallbackSeasonData.episodes : [];
          }
          result.episodes = seasonEpisodes.map((ep) => ({
            season: seasonHint,
            episode: ep.episode_number,
            name: ep.name || ''
          }));
          if (result.episodes.length) {
            result.tmdbFallback = true;
          }
          if (!result.tmdbId) {
            result.tmdbId = tmdbTvId;
            result.tmdbType = 'tv';
          }
        } catch (error) {
          result.warnings.push(`TMDb fallback errore: ${error}`);
        }
      }
    }

    if (result.tvdbAttempted && result.episodes.length === 0) {
      result.warnings.push('TVDB: nessun episodio trovato.');
    }

    try {
      await enrichTmdbMetadata(result, tmdbKey, preferredLanguage, typeHint, payload.filename, loadTmdb);
    } catch (error) {
      result.warnings.push(String(error));
    }

    const needsEpisodeFallback =
      result.isAnime &&
      Array.isArray(result.episodes) &&
      result.episodes.some((ep) => hasCjkChars(ep?.name || ''));

    if (needsEpisodeFallback) {
      let fallbackMap = new Map();
      const seasonTarget = String(seasonHint || '').trim();
      if (tmdbKey && (tmdbTvId || result.tmdbId) && seasonTarget) {
        try {
          const tmdbSeason = await fetchTmdbTvSeason(tmdbTvId || result.tmdbId, seasonTarget, tmdbKey, 'en-US');
          const tmdbEpisodes = Array.isArray(tmdbSeason?.episodes) ? tmdbSeason.episodes : [];
          fallbackMap = buildEpisodeFallbackMap(tmdbEpisodes, seasonTarget);
        } catch (error) {
          result.warnings.push(`Anime fallback TMDb episodi: ${error}`);
        }
      }

      if (!fallbackMap.size && tvdbKey && result.tvdbSeriesId) {
        try {
          const token = await getTvdbToken(tvdbKey);
          const fallbackResponse = await tvdbFetchEpisodes(result.tvdbSeriesId, token, '');
          fallbackMap = buildEpisodeFallbackMap(fallbackResponse.episodes, seasonTarget);
        } catch (error) {
          result.warnings.push(`Anime fallback TVDB episodi: ${error}`);
        }
      }

      if (fallbackMap.size) {
        result.episodes = result.episodes.map((ep) => {
          const key = toEpisodeKey(ep?.season ?? ep?.season_number ?? seasonTarget, ep?.episode ?? ep?.episode_number ?? 0);
          if (!key) {
            return ep;
          }
          const fallbackName = fallbackMap.get(key);
          if (fallbackName && hasCjkChars(ep?.name || '') && !hasCjkChars(fallbackName)) {
            return { ...ep, name: fallbackName };
          }
          return ep;
        });
      }
    }

    return result;
  }

  // Titoli fra cui scegliere. Di un seguito si cerca anche senza il numero:
  // "Film 2" su TMDB può chiamarsi "Film - Il ritorno".
  async function searchTitles(rawPayload) {
    const { title, year, typeHint, preferredLanguage } = cleanPayload(rawPayload);
    const apiKey = getSecret('tmdbKey');
    if (!apiKey || !title) {
      return { ok: true, candidates: [] };
    }
    const type = /^(?:tv|anime)/.test(typeHint) ? 'tv' : 'movie';
    const base = title.replace(/\s+(?:\d|[IVX]+)$/, '');
    const found = await Promise.all([...new Set([title, base])].flatMap((query) =>
      [...new Set([year, ''])].map((searchYear) =>
        fetchTmdbSearch(query, type, apiKey, preferredLanguage, searchYear).then((data) => data?.results || [], () => []))));
    const byId = new Map(found.flat().map((item) => [item.id, toCandidate(item, type)]));
    const distance = (candidate) => (year && candidate.year ? Math.min(Math.abs(year - candidate.year), 2) : 2);
    const candidates = [...byId.values()].filter((item) => item.title).sort((a, b) => distance(a) - distance(b)).slice(0, 8);
    return { ok: true, candidates };
  }

  // null = da ritentare (manca la chiave o TMDB non risponde), url '' = nessuna locandina.
  async function fetchPoster({ type, id }) {
    const apiKey = getSecret('tmdbKey');
    if (!apiKey) {
      return null;
    }
    try {
      const details = await fetchTmdbDetails(type, id, apiKey, 'it-IT');
      return {
        url: tmdbImage('w154', details.poster_path),
        year: String(extractYear(details.release_date || details.first_air_date) || '')
      };
    } catch (error) {
      return /^HTTP 404\b/.test(error.message) ? { url: '', year: '' } : null;
    }
  }

  return { fetchMetadata, fetchPoster, searchTitles };
}

module.exports = { createMetadata, verifyMetadataKey };
