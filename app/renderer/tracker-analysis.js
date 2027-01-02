import { LANG_MAP } from './constants.js';
import { getVideoTrack, normalizeLangTag, getTrackChannels, getTrackLang, mapAudioCodec, mapVideoCodec, scoreAudioTrack, orderAudioLangsByQuality } from './media-utils.js';
import { convertAvinapticReport, isAvinapticReport } from './avinaptic.js';
import { toEnglishMediaInfo } from './mediainfo-english.js';
import { checkImages, parseDescription } from './tracker-review.js';
import { extractRegionFromName, inferRelease, isUntouchedName } from './parsing-tools.js';
import { areTitlesSimilar } from './title-match.js';

// Tracker analysis (Unit3D): fetch payload, parse MediaInfo, and build title suggestion.
const SECTION_HEADER_PATTERN = /^(general|video|audio|text|menu)(\s+#\d+)?$/i;

function parseTorrentId(value) {
  const raw = String(value || '').trim();
  if (!raw) {
    return '';
  }
  try {
    const url = new URL(raw);
    const match = url.pathname.match(/\/torrents\/(\d+)/i) || url.pathname.match(/\/api\/torrents\/(\d+)/i);
    return match ? match[1] : '';
  } catch {
    const match = raw.match(/\/torrents\/(\d+)/i) || raw.match(/\/api\/torrents\/(\d+)/i);
    return match ? match[1] : '';
  }
}

// "1 h 42 min 50 s" → secondi, "1 903 kb/s" → bit al secondo, "16:9" → 1.778:
// come i valori del MediaInfo letto dai file, così la descrizione li usa allo stesso modo.
const UNITS = { h: 3600, min: 60, mn: 60, s: 1, ms: 0.001, 'b/s': 1, 'kb/s': 1e3, 'mb/s': 1e6 };

function toNumber(text) {
  const parts = [...text.toLowerCase().replace(/(\d)\s+(?=\d{3}\b)/g, '$1').matchAll(/(\d+(?:\.\d+)?)\s*([a-z/]+)/g)];
  return parts.length && parts.every(([, , unit]) => unit in UNITS)
    ? parts.reduce((sum, [, value, unit]) => sum + Number(value) * UNITS[unit], 0)
    : 0;
}

function toRatio(text) {
  const [width, height = 1] = text.split(':').map(Number);
  return width / height || 0;
}

function mapKeyValue(track, key, value) {
  if (!key) {
    return;
  }
  const trimmedValue = String(value || '').trim();
  if (!trimmedValue) {
    return;
  }
  const normalizedKey = key.replace(/\s+/g, '_');
  track[key] = trimmedValue;
  track[normalizedKey] = trimmedValue;

  const keyLower = key.toLowerCase();
  if (keyLower === 'file size') {
    track['FileSize/String'] = trimmedValue;
    track.FileSize = trimmedValue;
  } else if (keyLower === 'overall bit rate') {
    track['OverallBitRate/String'] = trimmedValue;
    track.OverallBitRate = toNumber(trimmedValue) || trimmedValue;
  } else if (keyLower === 'duration') {
    track['Duration/String'] = trimmedValue;
    track.Duration = toNumber(trimmedValue) || trimmedValue;
  } else if (keyLower === 'format profile') {
    track.Format_Profile = trimmedValue;
    track['Format_Profile/String'] = trimmedValue;
    const [profile, level] = trimmedValue.split('@').map((part) => part.trim());
    if (profile) {
      track.Format_Profile = profile;
    }
    if (level) {
      track.Format_Level = level.replace(/^L/i, '');
      track['Format_Level/String'] = track.Format_Level;
    }
  } else if (keyLower === 'commercial name') {
    track.Format_Commercial = trimmedValue;
    track.Format_Commercial_IfAny = trimmedValue;
  } else if (keyLower === 'writing library') {
    track.Writing_library = trimmedValue;
    track.Encoded_Library = trimmedValue;
  } else if (keyLower === 'encoding settings') {
    track.Encoding_Settings = trimmedValue;
    track['Encoding_Settings/String'] = trimmedValue;
  } else if (keyLower === 'bit rate') {
    track['BitRate/String'] = trimmedValue;
    track.BitRate = toNumber(trimmedValue) || trimmedValue;
  } else if (keyLower === 'bit depth') {
    track.BitDepth = Number.parseInt(trimmedValue, 10) || '';
  } else if (keyLower === 'display aspect ratio') {
    track.DisplayAspectRatio = toRatio(trimmedValue) || '';
  } else if (keyLower === 'codec id') {
    track.CodecID = trimmedValue;
  } else if (keyLower === 'frame rate') {
    track.FrameRate = Number.parseFloat(trimmedValue) || '';
  } else if (keyLower === 'channel(s)') {
    track.Channels = trimmedValue;
  } else if (keyLower === 'hdr format') {
    track.HDR_Format = trimmedValue;
    track['HDR format'] = trimmedValue;
  } else if (keyLower === 'hdr format compatibility') {
    track.HDR_Format_Compatibility = trimmedValue;
    track['HDR format compatibility'] = trimmedValue;
  } else if (keyLower === 'hdr format string') {
    track.HDR_Format_String = trimmedValue;
    track['HDR format string'] = trimmedValue;
  } else if (keyLower === 'original source medium') {
    track.OriginalSourceMedium = trimmedValue;
    track['Original source medium'] = trimmedValue;
  }
}

export function parseMediaInfoText(text) {
  const raw = String(text || '').trim();
  if (!raw) {
    return null;
  }
  const tracks = [];
  let current = null;

  const pushCurrent = () => {
    if (current && current['@type']) {
      tracks.push(current);
    }
  };

  raw.split(/\r?\n/).forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return;
    }
    if (SECTION_HEADER_PATTERN.test(trimmed)) {
      pushCurrent();
      const type = trimmed.split(/\s+/)[0];
      current = { '@type': type.charAt(0).toUpperCase() + type.slice(1).toLowerCase() };
      return;
    }
    if (!current) {
      return;
    }
    const parts = trimmed.split(/\s*:\s*/);
    if (parts.length < 2) {
      return;
    }
    const key = parts.shift();
    const value = parts.join(':');
    mapKeyValue(current, key, value);
  });

  pushCurrent();
  const general = tracks.find((track) => track['@type'] === 'General');
  if (general && tracks.some((track) => track['@type'] === 'Menu')) {
    general.MenuCount = 1;
  }
  return tracks.length ? { media: { track: tracks } } : null;
}

function formatImdbId(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) {
    return '';
  }
  const padded = digits.length < 7 ? digits.padStart(7, '0') : digits;
  return `tt${padded}`;
}

function deriveTypeHint(category, guess) {
  const categoryText = String(category || '').toLowerCase();
  if (categoryText.includes('movie')) {
    return 'movie';
  }
  if (categoryText.includes('tv') || categoryText.includes('serie') || categoryText.includes('series')) {
    if (guess?.season && guess?.episode) {
      return 'tv-episode';
    }
    return 'tv-season';
  }
  if (guess?.season && guess?.episode) {
    return 'tv-episode';
  }
  if (guess?.season) {
    return 'tv-season';
  }
  return 'movie';
}

function extractVideoCodecFromName(name, releaseFormat) {
  const upper = String(name || '').toUpperCase();
  if (!upper) {
    return '';
  }
  const isWebDl = releaseFormat === 'WEB-DL';
  const isWebRip = releaseFormat === 'WEBRip';
  const isEncode = releaseFormat === 'Encode';
  if (upper.includes('X265') || upper.includes('H.265') || upper.includes('HEVC')) {
    if (isEncode) {
      return 'x265';
    }
    if (isWebDl) {
      return 'H.265';
    }
    if (isWebRip) {
      return 'x265';
    }
    return 'HEVC';
  }
  if (upper.includes('X264') || upper.includes('H.264') || upper.includes('AVC')) {
    if (isEncode) {
      return 'x264';
    }
    if (isWebDl) {
      return 'H.264';
    }
    if (isWebRip) {
      return 'x264';
    }
    return 'AVC';
  }
  if (upper.includes('AV1')) {
    return 'AV1';
  }
  if (/XVID/.test(upper)) {
    return 'XviD';
  }
  if (/DIVX/.test(upper)) {
    return 'DivX';
  }
  return '';
}

const LANGUAGE_VALUES = new Set(Object.values(LANG_MAP));
const LANGUAGE_KEYS = new Set(Object.keys(LANG_MAP));

function extractLangsFromName(name) {
  const raw = String(name || '').toLowerCase();
  if (!raw) {
    return [];
  }
  const tokens = raw.split(/[^a-z]+/).filter(Boolean);
  const langs = [];
  for (const token of tokens) {
    if (LANGUAGE_KEYS.has(token)) {
      langs.push(normalizeLangTag(token));
      continue;
    }
    if (token.length <= 3) {
      const upper = token.toUpperCase();
      if (LANGUAGE_VALUES.has(upper)) {
        langs.push(upper);
      }
    }
  }
  return [...new Set(langs.filter(Boolean))];
}

function extractAudioFromName(name) {
  const upper = String(name || '').toUpperCase();
  if (!upper) {
    return { codec: '', channels: '' };
  }
  let codec = '';
  if (/DTS[\s._-]*HD[\s._-]*MA/.test(upper)) {
    codec = 'DTS-HD MA';
  } else if (/TRUEHD/.test(upper)) {
    codec = 'TrueHD';
  } else if (/(DDP|DD\+|E-?AC-?3)/.test(upper)) {
    codec = 'DD+';
  } else if (/\bDD\b/.test(upper)) {
    codec = 'DD';
  } else if (/\bAC3\b/.test(upper)) {
    codec = 'AC3';
  } else if (/\bDTS\b/.test(upper)) {
    codec = 'DTS';
  } else if (/\bAAC\b/.test(upper)) {
    codec = 'AAC';
  } else if (/\bFLAC\b/.test(upper)) {
    codec = 'FLAC';
  }
  const channelMatch = upper.match(/\b(7\.1|5\.1|2\.0|1\.0)\b/);
  return { codec, channels: channelMatch ? channelMatch[1] : '' };
}

export function createTrackerAnalysis({
  ui,
  state,
  metadataTools,
  loadSettings,
  logDebug,
  showToast,
  resetAllInputs,
  applyNameTags,
  setSelectedPath,
  setScanHint,
  updateTagSuggestion,
  updateTagOptions,
  setMediaInfoBadgeVisible,
  updateVisibility,
  schedulePreview,
  fetchMetadataAuto,
  chooseTitle,
  setIfAuto,
  setInputAuto,
  refreshUploadDescription,
  setReportFormOpen
}) {
  const openModal = () => {
    if (!ui.trackerModal) {
      return;
    }
    ui.trackerModal.classList.remove('hidden');
    if (ui.trackerUrlInput) {
      ui.trackerUrlInput.focus();
    }
  };

  const closeModal = () => {
    if (!ui.trackerModal) {
      return;
    }
    ui.trackerModal.classList.add('hidden');
  };

  const setAnalyzeLoading = (isLoading) => {
    if (!ui.trackerAnalyzeBtn) {
      return;
    }
    ui.trackerAnalyzeBtn.disabled = isLoading;
    ui.trackerResetBtn.disabled = isLoading;
    ui.trackerAnalyzeBtn.textContent = isLoading ? 'Analisi…' : 'Analizza';
  };

  // Un AVI non dice la lingua dell'unica traccia: se è scritta nel nome vale quella.
  function setMediaInfoText(original, name) {
    const text = toEnglishMediaInfo(original);
    const mediaInfo = parseMediaInfoText(text);
    const audio = (mediaInfo?.media.track || []).filter((track) => track['@type'] === 'Audio');
    const langs = extractLangsFromName(name);
    if (audio.length === 1 && !getTrackLang(audio[0]) && langs.length === 1) {
      audio[0].Language = langs[0];
    }
    state.mediaInfo = mediaInfo;
    state.trackerMediaInfoText = mediaInfo ? text : '';
    setMediaInfoBadgeVisible(Boolean(mediaInfo));
  }

  // Il MediaInfo può precisare la sorgente, per esempio da DVD a PAL DVD.
  function applyRelease(names, preferNames = false) {
    const { type, resolution, files } = state.trackerData?.attributes || {};
    const fileNames = Array.isArray(files) ? files.map((file) => String(file?.name || '')) : [];
    const release = inferRelease({ type, resolution, names, files: fileNames, video: getVideoTrack(state.mediaInfo), preferNames });
    // Una sorgente già scelta nella finestra resta, se nessun nome la dice.
    release.source ||= preferNames ? ui.sourceInput.value : '';
    const isOldEncode = /xvid|divx/i.test([mapVideoCodec(getVideoTrack(state.mediaInfo)), ...names].join(' '));
    const isUntouched = release.format === 'Remux' && names.some(isUntouchedName);
    state.trackerRelease = isOldEncode || isUntouched || state.trackerNeedsReport || release.format === 'Full Disc' ? release : null;
    setInputAuto(ui.formatSelect, release.format);
    setInputAuto(ui.sourceInput, release.source);
    return release;
  }

  function finishReport() {
    state.trackerMediaInfoReplaced = true;
    state.lastAutoSuggestKey = '';
    ui.trackerReportInput.value = '';
    setReportFormOpen(false);
  }

  // Il rapporto descrive il file vero: vince su tipo, categoria e nome scelti sul tracker,
  // e anche su quanto già scritto nei campi che riempie.
  async function handleReport() {
    const text = ui.trackerReportInput.value.trim();
    // Di un disco si incolla il BDInfo.
    if (/^\s*(?:\*\s*)?(?:Disc (?:Title|Label|Size)|Playlist)\s*:/im.test(text)) {
      setMediaInfoText('', '');
      state.bdInfoRaw = text;
      state.bdInfoParsed = null;
      finishReport();
      metadataTools.fillFromTrackerBdInfo();
      updateVisibility();
      schedulePreview();
      refreshUploadDescription?.();
      showToast('BDInfo letto.', 'success');
      return;
    }
    const mediaInfoText = isAvinapticReport(text) ? convertAvinapticReport(text) : toEnglishMediaInfo(text);
    const tracks = parseMediaInfoText(mediaInfoText)?.media.track || [];
    if (!tracks.some((track) => track['@type'] === 'Video')) {
      showToast('Testo non riconosciuto: serve un MediaInfo o un rapporto AVInaptic con la traccia video.', 'warning');
      return;
    }
    const reportName = tracks.find((track) => track['@type'] === 'General')?.Complete_name || '';
    const names = [reportName, state.trackerFileName, state.trackerName].filter(Boolean);
    for (const input of [ui.formatSelect, ui.sourceInput, ui.resolutionInput, ui.videoCodecInput, ui.audioCodecInput, ui.audioChannelsInput, ui.languageTagInput]) {
      input.dataset.manual = 'false';
    }
    ui.languageTagInput.value = '';
    setMediaInfoText(mediaInfoText, reportName);
    finishReport();
    applyRelease(names, true);
    applyNameTags(names);
    metadataTools.fillFromMediaInfo();
    // Se di qualche traccia manca la lingua, può dirla solo il nome.
    const nameLangs = extractLangsFromName(reportName);
    if (nameLangs.length > 1 && tracks.some((track) => track['@type'] === 'Audio' && !track.Language)) {
      ui.languageTagInput.value = metadataTools.buildLanguageTag(nameLangs, ui.originalLanguageInput.value);
    }

    const guess = metadataTools.guessMetadataFromName(reportName);
    const typeHint = guess.episode ? 'tv-episode' : 'tv-season';
    const isAnime = ui.typeSelect.value.startsWith('anime');
    if (guess.season && !state.trackerIsPack && !isAnime && ui.typeSelect.value !== typeHint) {
      ui.typeSelect.value = typeHint;
      ui.seasonInput.value = guess.season;
      ui.episodeInput.value = guess.episode || '';
      ui.trackerReportBtn.disabled = true;
      await fetchMetadataAuto({ title: guess.title, year: guess.year, season: guess.season, episode: guess.episode, typeHint });
      ui.trackerReportBtn.disabled = false;
    }
    updateVisibility();
    schedulePreview();
    refreshUploadDescription?.();
    showToast('Analisi aggiornata con il nuovo MediaInfo.', 'success');
  }

  async function applyTrackerData(link, payload) {
    resetAllInputs({ skipPreview: true });

    const attrs = payload?.attributes || {};
    const name = attrs.name || '';
    const fileName = Array.isArray(attrs.files) ? attrs.files[0]?.name || '' : '';
    const mediaInfoText = attrs.media_info || '';
    const fileCount = Number.parseInt(attrs.num_file || attrs.files_count || '', 10);
    const hasMultipleFiles = Number.isFinite(fileCount)
      ? fileCount > 1
      : Array.isArray(attrs.files) && attrs.files.length > 1;
    const fileHasEpisode = Boolean(fileName && /S\d{1,2}E\d{1,2}/i.test(fileName));
    const nameForGuess = !hasMultipleFiles && fileHasEpisode ? fileName : name;
    const guess = metadataTools.guessMetadataFromName(nameForGuess || name);
    const typeHint = hasMultipleFiles
      ? 'tv-season'
      : deriveTypeHint(attrs.category, guess);

    state.targetPath = link;
    state.kind = 'tracker';
    state.videoFiles = [];
    state.mainVideo = fileName || name;
    state.trackerFileName = fileName;
    state.trackerIsPack = hasMultipleFiles;
    setMediaInfoText(mediaInfoText, nameForGuess || name);
    const { mediaInfo } = state;
    // Un disco ha il BDInfo al posto del MediaInfo.
    state.trackerNeedsReport = !mediaInfo && !attrs.bd_info;
    state.trackerMediaInfoReplaced = false;
    ui.trackerReportInput.value = '';
    setReportFormOpen(state.trackerNeedsReport);
    state.trackerData = payload;
    state.trackerId = payload?.id || '';
    state.trackerName = name;
    state.trackerVideoCodecFallback = '';
    state.trackerIdMismatch = null;
    state.metadata = null;
    state.bdInfoRaw = attrs.bd_info || '';
    state.bdInfoParsed = null;
    state.bdInfoError = '';
    state.bdInfoLoading = false;
    state.bdInfoTarget = '';
    state.bdInfoProgress = 0;
    state.bdInfoStage = '';
    state.bdInfoStageText = '';
    state.bdInfoRequestId = '';
    state.bdInfoPlaylists = [];
    state.bdInfoSelectedPlaylist = '';
    state.bdInfoScannedPlaylist = '';
    state.bdInfoProgressTotal = 0;
    state.bdInfoProgressDone = 0;
    state.bdInfoShowAllPlaylists = false;
    state.episodeMap = {};
    // Screenshot e note della descrizione attuale passano in quella nuova.
    state.trackerDescription = parseDescription(attrs.description);
    state.screenshots = state.trackerDescription.shots;
    state.screenshotsMeta = null;
    const imagesChecked = checkImages(state.screenshots);
    state.lastTorrentPath = '';

    setSelectedPath(link);
    setScanHint('Torrent:', name || `ID ${state.trackerId || ''}`.trim());
    if (ui.resetSourceBtn) {
      ui.resetSourceBtn.classList.remove('hidden');
    }

    if (ui.renameFileCheckbox) {
      ui.renameFileCheckbox.checked = false;
      ui.renameFileCheckbox.disabled = true;
    }
    if (ui.renameFolderCheckbox) {
      ui.renameFolderCheckbox.checked = false;
      ui.renameFolderCheckbox.disabled = true;
    }
    if (ui.openUploadAssistantBtn) {
      ui.openUploadAssistantBtn.disabled = true;
    }
    if (ui.openUploadWizardBtn) {
      ui.openUploadWizardBtn.disabled = true;
    }

    if (typeHint) {
      setIfAuto(ui.typeSelect, typeHint);
    }
    const trackerFormat = attrs.type ? String(attrs.type) : '';
    const inferredSource = applyRelease([nameForGuess, name, fileName].filter(Boolean)).source;
    if (attrs.resolution) {
      setInputAuto(ui.resolutionInput, String(attrs.resolution));
    }
    if (guess.title) {
      setIfAuto(ui.titleInput, guess.title);
    }
    if (attrs.release_year) {
      setIfAuto(ui.yearInput, String(attrs.release_year));
    } else if (guess.year) {
      setIfAuto(ui.yearInput, guess.year);
    }
    if (guess.season) {
      setIfAuto(ui.seasonInput, guess.season);
    }
    if (guess.episode) {
      setIfAuto(ui.episodeInput, guess.episode);
    }
    if (guess.episodeTitle) {
      setIfAuto(ui.episodeTitleInput, guess.episodeTitle);
    }
    if (ui.multiEpisodeToggle && Object.prototype.hasOwnProperty.call(guess, 'episodeEnd')) {
      const isMulti = Boolean(guess.episodeEnd);
      setIfAuto(ui.multiEpisodeToggle, isMulti);
      if (isMulti) {
        setIfAuto(ui.episodeTitleInput, '');
      }
    }

    const imdbId = formatImdbId(attrs.imdb_id);
    if (attrs.tvdb_id) {
      setInputAuto(ui.tvdbInput, String(attrs.tvdb_id));
    }
    if (attrs.mal_id) {
      setInputAuto(ui.malInput, String(attrs.mal_id));
    }

    updateTagSuggestion(loadSettings());
    updateTagOptions(loadSettings());

    if (mediaInfo) {
      metadataTools.fillFromMediaInfo();
    }
    metadataTools.fillFromTrackerBdInfo();

    const inferredVideo = extractVideoCodecFromName(nameForGuess || name, trackerFormat);
    if (inferredVideo && !ui.videoCodecInput.value.trim()) {
      setInputAuto(ui.videoCodecInput, inferredVideo);
      state.trackerVideoCodecFallback = inferredVideo;
      logDebug?.('tracker codec fallback', {
        inferred: inferredVideo,
        applied: ui.videoCodecInput.value || ''
      });
    }

    applyNameTags([nameForGuess || name]);

    // Auto-fill region from name for Blu-ray Full Disc releases.
    if (inferredSource && (inferredSource === 'BluRay' || inferredSource === 'UHD BluRay')) {
      const inferredRegion = extractRegionFromName(nameForGuess || name);
      if (inferredRegion && !ui.regionInput?.value?.trim()) {
        setInputAuto(ui.regionInput, inferredRegion);
      }
    }

    const audioTracks = Array.isArray(mediaInfo?.media?.track)
      ? mediaInfo.media.track.filter((track) => track['@type'] === 'Audio')
      : [];
    const orderedAudioLangs = orderAudioLangsByQuality(audioTracks);
    const nameLangs = extractLangsFromName(nameForGuess || name || fileName);
    const finalLangs = orderedAudioLangs.length ? orderedAudioLangs : nameLangs;
    if (finalLangs.length && (!ui.languageTagInput.dataset.manual || ui.languageTagInput.dataset.manual === 'false')) {
      const computedLang = metadataTools.buildLanguageTag(finalLangs, ui.originalLanguageInput.value);
      if (computedLang) {
        setInputAuto(ui.languageTagInput, computedLang);
      }
    }

    let inferredAudioCodec = '';
    let inferredAudioChannels = '';
    if (audioTracks.length) {
      const preferred = audioTracks.filter((track) => normalizeLangTag(getTrackLang(track)) === 'ITA');
      const selectionPool = preferred.length ? preferred : audioTracks;
      const best = selectionPool.reduce((bestTrack, track) => {
        if (!bestTrack) {
          return track;
        }
        return scoreAudioTrack(track) > scoreAudioTrack(bestTrack) ? track : bestTrack;
      }, null);
      if (best) {
        inferredAudioCodec = mapAudioCodec(best);
        inferredAudioChannels = getTrackChannels(best);
      }
    }
    if (!inferredAudioCodec || !inferredAudioChannels) {
      const fromName = extractAudioFromName(nameForGuess || name);
      inferredAudioCodec = inferredAudioCodec || fromName.codec;
      inferredAudioChannels = inferredAudioChannels || fromName.channels;
    }
    if (inferredAudioCodec && !ui.audioCodecInput.value.trim()) {
      setInputAuto(ui.audioCodecInput, inferredAudioCodec);
    }
    if (inferredAudioChannels && !ui.audioChannelsInput.value.trim()) {
      setInputAuto(ui.audioChannelsInput, inferredAudioChannels);
    }

    updateVisibility();
    const expectedYear = String(attrs.release_year || guess.year || '').trim();
    const trackerTitle = String(nameForGuess || name || '').trim();
    const isTvType = typeHint.startsWith('tv') || typeHint.startsWith('anime');
    const titleLooksSimilar = (a, b) => areTitlesSimilar(a, b, metadataTools.cleanSearchTitle);
    const titleBasis = guess.title || trackerTitle;
    let asked = false;
    const lookup = async (tmdbId) => {
      const result = await fetchMetadataAuto({ title: guess.title, year: guess.year, season: guess.season, episode: guess.episode, typeHint, tmdbId });
      asked ||= Boolean(result.asked);
    };
    const isPlausible = ({ title, year, tmdbId: found } = state.metadata || {}) =>
      Boolean(found) && titleLooksSimilar(titleBasis, title) && !(expectedYear && year && Math.abs(expectedYear - year) > 1);

    // Comanda l'ID TMDB, e da lì arriva l'IMDb: sul sito i due campi a volte non
    // parlano dello stesso titolo.
    const tmdbId = Number(attrs.tmdb_id) > 0 ? String(attrs.tmdb_id) : '';
    const wrongIds = {};
    if (tmdbId) {
      await lookup(tmdbId);
    }
    const isSame = (id) => String(id || '') === imdbId;
    // Chi carica a volte scrive l'ID TMDB anche nel campo IMDb: come IMDb non vale.
    const isTmdbCopy = Boolean(tmdbId && imdbId) && Number(imdbId.slice(2)) === Number(tmdbId);
    if (!tmdbId || (!isPlausible() && imdbId && !isTmdbCopy && !isSame(state.metadata?.imdbId))) {
      if (imdbId) {
        setInputAuto(ui.imdbInput, imdbId);
      }
      await lookup('');
      if (tmdbId && isPlausible()) {
        wrongIds.tmdb = tmdbId;
      }
    } else if (imdbId && state.metadata?.imdbId && !isSame(state.metadata.imdbId)) {
      wrongIds.imdb = imdbId;
    } else if (imdbId && state.metadata?.tmdbId && !state.metadata.imdbId && !isTmdbCopy) {
      // TMDB non conosce l'IMDb: resta quello del sito.
      state.metadata.imdbId = imdbId;
      setInputAuto(ui.imdbInput, imdbId);
    }
    if (Object.keys(wrongIds).length) {
      state.trackerIdMismatch = {
        active: true,
        reasons: [],
        provided: wrongIds,
        usedFallback: true,
        note: 'Sul tracker questo ID è di un altro titolo: usa quelli suggeriti.'
      };
    }

    // Il titolo trovato non è quello del nome: se fra i risultati uno solo corrisponde
    // si usa, altrimenti si sceglie. Una serie può avere l'anno della stagione.
    const found = state.metadata || {};
    const isSeasonYear = isTvType && Boolean(found.tmdbId) && titleLooksSimilar(titleBasis, found.title);
    if (state.metadata && !asked && !isPlausible() && !isSeasonYear) {
      const candidates = found.tmdbId
        ? [{ id: found.tmdbId, title: found.title, year: found.year, posterUrl: found.tmdbCard?.poster, note: String(found.tmdbId) === tmdbId ? 'ID del torrent' : '' }]
        : [];
      const { preferredLanguage = 'it-IT' } = loadSettings();
      const search = await window.api.searchTitles({ title: titleBasis, year: expectedYear, typeHint, preferredLanguage });
      candidates.push(...(search?.candidates || []).filter(({ id }) => String(id) !== String(found.tmdbId)));
      const matching = candidates.filter(({ id, title, year }) => isPlausible({ tmdbId: id, title, year }));
      const chosen = matching.length === 1 ? matching[0] : candidates.length ? await chooseTitle(candidates, {
        intro: `Gli ID del torrent non bastano a riconoscere "${titleBasis}"${expectedYear ? ` (${expectedYear})` : ''}. Scegli il titolo giusto:`,
        cancel: 'Nessuno di questi'
      }) : null;
      ui.imdbInput.value = '';
      ui.imdbInput.dataset.manual = 'false';
      if (chosen) {
        await lookup(String(chosen.id));
        const { imdbId: rightImdb } = state.metadata || {};
        const provided = {
          ...(tmdbId && tmdbId !== String(chosen.id) && { tmdb: tmdbId }),
          ...(imdbId && rightImdb && !isSame(rightImdb) && { imdb: imdbId })
        };
        state.trackerIdMismatch = Object.keys(provided).length
          ? { active: true, reasons: [], provided, usedFallback: true, note: 'Sul tracker questo ID è di un altro titolo: usa quelli suggeriti.' }
          : null;
      } else {
        // Nessun titolo sicuro: resta quello del nome, senza ID.
        state.trackerIdMismatch = tmdbId || imdbId
          ? { active: true, reasons: ['title'], provided: { imdb: attrs.imdb_id || '', tmdb: attrs.tmdb_id || '' }, usedFallback: false }
          : null;
        setInputAuto(ui.titleInput, titleBasis);
        setInputAuto(ui.yearInput, expectedYear);
        Object.assign(state.metadata, { title: titleBasis, year: expectedYear, imdbId: '', tmdbId: '', tvdbSeriesId: '', tvdbId: '', malId: '', tmdbOverview: '', tmdbLogoUrl: '', tmdbLogoPath: '', tmdbCard: null });
      }
    }

    logDebug?.('tracker title suggestion inputs', {
      trackerId: state.trackerId || '',
      name,
      fileName,
      usedForGuess: nameForGuess || name,
      typeHint,
      trackerType: attrs.type || '',
      trackerResolution: attrs.resolution || '',
      trackerYear: attrs.release_year || '',
      trackerIds: {
        imdb: attrs.imdb_id || '',
        tmdb: attrs.tmdb_id || '',
        tvdb: attrs.tvdb_id || '',
        mal: attrs.mal_id || ''
      },
      guess,
      resolved: {
        title: ui.titleInput.value.trim(),
        year: ui.yearInput.value.trim(),
        season: ui.seasonInput.value.trim(),
        episode: ui.episodeInput.value.trim(),
        format: ui.formatSelect.value,
        resolution: ui.resolutionInput.value.trim(),
        videoCodec: ui.videoCodecInput.value.trim(),
        source: ui.sourceInput.value.trim()
      }
    });

    await imagesChecked;
    if (state.trackerData !== payload) {
      return;
    }
    schedulePreview();
    // Se manca il MediaInfo prima si incolla il rapporto: la finestra lo coprirebbe.
    if (!state.trackerNeedsReport) {
      refreshUploadDescription?.();
    }
  }

  async function handleAnalyze() {
    const link = String(ui.trackerUrlInput?.value || '').trim();
    const torrentId = parseTorrentId(link);
    if (!link || !torrentId) {
      showToast('Inserisci un link torrent valido (es. /torrents/123).');
      return;
    }
    const settings = loadSettings();
    const baseUrl = String(settings?.unit3dBaseUrl || '').trim();
    const apiKey = String(settings?.unit3dApiKey || '').trim();
    if (!baseUrl || !apiKey) {
      showToast('Configura base URL e API key Unit3D nelle impostazioni.');
      return;
    }

    setAnalyzeLoading(true);
    try {
      const result = await window.api.unit3dFetchTorrent({
        torrentId
      });
      logDebug?.('unit3d torrent fetch', {
        ok: Boolean(result?.ok),
        status: result?.status || 0,
        id: torrentId
      });
      if (!result?.ok || !result?.data) {
        throw new Error(result?.error || 'Risposta tracker non valida.');
      }
      await applyTrackerData(link, result.data);
      closeModal();
    } catch (error) {
      showToast(`Errore analisi tracker: ${error.message || error}`);
    } finally {
      setAnalyzeLoading(false);
    }
  }

  function init() {
    if (!ui.trackerAnalyzeBtn && !ui.trackerUrlInput) {
      return;
    }
    ui.trackerAnalyzeBtn?.addEventListener('click', handleAnalyze);
    ui.trackerReportBtn.addEventListener('click', handleReport);
    ui.trackerUrlInput?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        handleAnalyze();
      }
    });
  }

  return { init };
}
