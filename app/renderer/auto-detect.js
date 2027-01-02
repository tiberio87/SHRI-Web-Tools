// Auto-detect flow: parse names, set inputs, and fetch metadata when possible.
import { extractRegionFromName } from './parsing-tools.js';
import { areTitlesSimilar } from './title-match.js';

const getGeneral = (mediaInfo) => mediaInfo?.media?.track?.find?.((track) => track['@type'] === 'General') || {};

// Gli ID scritti nei tag del file, per esempio da questa stessa app.
// Di una serie non si usa l'IMDb: può essere quello del singolo episodio.
export function readTagIds(mediaInfo, isTv) {
  const tags = Object.fromEntries(Object.entries(getGeneral(mediaInfo).extra || {}).map(([name, value]) => [name.toUpperCase(), String(value)]));
  const [, tmdbType = '', tmdb = ''] = (tags.TMDB || '').trim().match(/^(?:(movie|tv)\/)?(\d{1,10})$/i) || [];
  const type = isTv ? 'tv' : 'movie';
  const isOtherType = tmdbType && tmdbType.toLowerCase() !== type;
  const ids = {
    tmdb: isOtherType ? '' : tmdb,
    imdb: isTv ? '' : tags.IMDB?.match(/tt\d{7,10}/)?.[0] || '',
    tvdb: isTv ? (tags.TVDB2 || tags.TVDB)?.match(/^(?:series\/)?(\d{1,10})$/)?.[1] || '' : ''
  };
  return ids.tmdb || ids.imdb || ids.tvdb ? { ...ids, type, from: 'tag MKV' } : null;
}

// Minuti, da secondi ("5640.12") o da testo ("1 h 34 min").
export function getRuntimeMinutes(mediaInfo) {
  const text = String(getGeneral(mediaInfo).Duration || '');
  const [hours, minutes] = [/(\d+)\s*h/, /(\d+)\s*min/].map((pattern) => Number(text.match(pattern)?.[1] || 0));
  return Math.round(Number(text) / 60 || hours * 60 + minutes) || 0;
}

// Anno e titolo entrambi diversi dal nome: quegli ID sono di un'altra opera.
export function isSameWork(guess, data) {
  if (!data?.tmdbId && !data?.title) {
    return false;
  }
  const isNear = !guess.year || !data.year || Math.abs(guess.year - data.year) <= 1;
  return isNear || !guess.title || [data.title, data.originalTitle].some((name) => name && areTitlesSimilar(guess.title, name));
}
export function createAutoDetectFlow({
  ui,
  state,
  metadataTools,
  hasCjkChars,
  normalizeLangTag,
  loadSettings,
  logDebug,
  setHint,
  setFetchBadge,
  setIfAuto,
  setInputAuto,
  updateVisibility,
  schedulePreview,
  renderFetchStatus,
  getPathBaseName,
  getParentPath,
  isDiscStructure,
  applyNameTags,
  fetchMetadata,
  onAmbiguity,
  showToast
}) {
  async function fetchMetadataAuto(guess) {
    if (state.autoDetectRunning) {
      return { hasMatch: false, data: null };
    }
    const settings = loadSettings();
    if (!settings.omdbKey && !settings.tmdbKey && !settings.tvdbKey) {
      setHint(ui.fetchStatus, 'Imposta le API key nelle impostazioni.');
      logDebug('fetchMetadata: nessuna API key disponibile');
      ui.fetchBadge.classList.add('hidden');
      return { hasMatch: false, data: null };
    }

    state.autoDetectRunning = true;
    setHint(ui.fetchStatus, 'Ricerca in corso...');
    ui.fetchBadge.classList.remove('error');

    try {
      const typeHint = guess.typeHint || ui.typeSelect.value;
      const isTvType = typeHint.startsWith('tv') || typeHint.startsWith('anime');
      const filenameHint = state.mainVideo
        ? getPathBaseName(state.mainVideo)
        : getPathBaseName(state.targetPath || '');
      const buildPayload = (known) => ({
        imdbId: ui.imdbInput.value.trim() || known.imdb || '',
        tvdbId: isTvType ? ui.tvdbInput.value.trim() || known.tvdb || '' : '',
        malId: ui.malInput.value.trim() || known.mal || '',
        forceTmdbId: known.tmdb || guess.tmdbId || '',
        forceTmdbType: known.type || (isTvType ? 'tv' : 'movie'),
        title: guess.title || ui.titleInput.value.trim(),
        year: guess.year || ui.yearInput.value.trim(),
        season: isTvType ? (guess.season || ui.seasonInput.value.trim()) : '',
        episode: isTvType ? (guess.episode || ui.episodeInput.value.trim()) : '',
        typeHint,
        filename: filenameHint,
        runtime: isTvType ? '' : String(getRuntimeMinutes(state.mediaInfo) || ''),
        omdbKey: settings.omdbKey,
        tmdbKey: settings.tmdbKey,
        tvdbKey: settings.tvdbKey,
        preferredLanguage: Object.prototype.hasOwnProperty.call(settings, 'preferredLanguage')
          ? settings.preferredLanguage
          : 'it-IT'
      });
      let payload = buildPayload(guess.known || guess.found || {});

      let data = await fetchMetadata(payload);
      if (guess.found && !isSameWork(guess, data)) {
        logDebug('fetchMetadata: ID scartati, sono di un altro titolo', { found: guess.found, title: data?.title, year: data?.year });
        guess = { ...guess, found: null };
        payload = buildPayload({});
        data = await fetchMetadata(payload);
      }
      logDebug('fetchMetadata payload', payload);
      logDebug('fetchMetadata result', data);
      let finalData = data;
      // Scelti a mano: la prossima volta che si apre il file si riparte da qui.
      let confirmed = [ui.imdbInput, ui.tvdbInput, ui.malInput].some((input) => input.dataset.manual === 'true' && input.value.trim());

      // Disambiguazione: se ci sono più candidati con anni diversi, chiedi all'utente
      // Senza un primo risultato da usare si chiede anche per un solo candidato.
      const hasFirst = Boolean(data?.tmdbId);
      const asked = data?.candidates?.length > (hasFirst ? 1 : 0);
      if (asked) {
        logDebug('fetchMetadata: ambiguità rilevata', { candidates: data.candidates });
        const chosen = await onAmbiguity(data.candidates, hasFirst ? {} : {
          intro: `TMDB non conosce "${payload.title}"${payload.year ? ` (${payload.year})` : ''}. Scegli il titolo giusto fra quelli simili:`,
          cancel: 'Nessuno di questi'
        });
        if (chosen) {
          const disambPayload = { ...payload, forceTmdbId: String(chosen.id), forceTmdbType: chosen.type };
          logDebug('fetchMetadata: disambiguazione', { chosen });
          const disambData = await fetchMetadata(disambPayload);
          logDebug('fetchMetadata: risultato disambiguato', disambData);
          finalData = disambData;
          confirmed = true;
        }
      }

      const hasMatch = Boolean(
        finalData?.title || finalData?.tmdbId || finalData?.imdbId || finalData?.tvdbSeriesId
      );
      if (!hasMatch && payload.title) {
        const cleanedTitle = metadataTools.cleanSearchTitle(payload.title);
        if (cleanedTitle && cleanedTitle !== payload.title) {
          const retryPayload = { ...payload, title: cleanedTitle };
          logDebug('fetchMetadata retry (clean title)', retryPayload);
          const retryData = await fetchMetadata(retryPayload);
          logDebug('fetchMetadata retry result', retryData);
          const retryHasMatch = Boolean(
            retryData?.title || retryData?.tmdbId || retryData?.imdbId || retryData?.tvdbSeriesId
          );
          if (retryHasMatch) {
            finalData = retryData;
          }
        }
      }
      state.metadata = finalData;
      if (finalData?.isAnime) {
        const currentType = ui.typeSelect.value;
        if (currentType === 'tv-episode') {
          setIfAuto(ui.typeSelect, 'anime-episode');
        } else if (currentType === 'tv-season') {
          setIfAuto(ui.typeSelect, 'anime-season');
        }
      }
      const animeRomaji = finalData?.animeRomaji || '';
      let resolvedTitle = finalData.title || '';
      if (finalData?.isAnime && animeRomaji && hasCjkChars(resolvedTitle)) {
        resolvedTitle = animeRomaji;
      }
      if (resolvedTitle) {
        setIfAuto(ui.titleInput, resolvedTitle);
      }
      if (finalData.year) {
        setIfAuto(ui.yearInput, finalData.year);
      }
      if (finalData.imdbId) {
        setIfAuto(ui.imdbInput, finalData.imdbId);
      }
      const resolvedTvdbId = finalData.tvdbSeriesId || finalData.tvdbId || '';
      if (resolvedTvdbId) {
        setIfAuto(ui.tvdbInput, String(resolvedTvdbId));
      }
      if (finalData.malId) {
        setIfAuto(ui.malInput, String(finalData.malId));
      }
      if (finalData.originalLanguage) {
        const normalizedOriginal = normalizeLangTag(finalData.originalLanguage);
        setInputAuto(ui.originalLanguageInput, normalizedOriginal);
        if (!ui.languageTagInput.dataset.manual || ui.languageTagInput.dataset.manual === 'false') {
          const recomputed = metadataTools.buildLanguageTag(state.audioLangs, normalizedOriginal);
          if (recomputed) {
            setInputAuto(ui.languageTagInput, recomputed);
          }
        }
      }
      if (Array.isArray(finalData.episodes)) {
        const map = {};
        finalData.episodes.forEach((ep) => {
          const key = metadataTools.episodeKey(ep.season, ep.episode);
          if (key && ep.name) {
            map[key] = ep.name;
          }
        });
        state.episodeMap = map;
      }

      if (state.kind !== 'dir') {
        const season = ui.seasonInput.value;
        const episode = ui.episodeInput.value;
        const key = metadataTools.episodeKey(season, episode);
        if (key && state.episodeMap[key]) {
          setIfAuto(ui.episodeTitleInput, state.episodeMap[key]);
        }
      }

      const finalHasMatch = Boolean(
        finalData?.title ||
          finalData?.tmdbId ||
          finalData?.imdbId ||
          finalData?.tvdbSeriesId ||
          finalData?.malId
      );
      if (isTvType && finalHasMatch && !resolvedTvdbId && !payload.tvdbId && typeof showToast === 'function') {
        showToast('ID TVDB non trovato automaticamente. Inseriscilo manualmente se richiesto dal tracker.', 'warning');
      }
      if (!finalHasMatch) {
        setFetchBadge('error', 'Auto matching fallito');
      } else {
        const usedManualId = Boolean(guess.tmdbId || payload.imdbId || payload.tvdbId || payload.malId);
        const modeLabel = guess.known ? 'ID ricordati' : guess.found ? `ID da ${guess.found.from}` : usedManualId ? 'Matching manuale' : 'Auto Matching';
        setFetchBadge(guess.known || (usedManualId && !guess.found) ? 'manual' : 'auto', modeLabel);
        if (confirmed) {
          rememberIds();
        }
      }
      ui.forgetIdsBtn.classList.toggle('hidden', !guess.known);
      renderFetchStatus(payload, finalData);
      return { hasMatch: finalHasMatch, data: finalData, asked };
    } catch (error) {
      ui.fetchBadge.classList.add('hidden');
      setHint(ui.fetchStatus, `Errore: ${error.message || error}`);
      return { hasMatch: false, data: null, error };
    } finally {
      state.autoDetectRunning = false;
      schedulePreview();
    }
  }

  // Gli ID di questo file, per quando verrà riaperto.
  function rememberIds() {
    const { tmdbId, tmdbType, imdbId, tvdbSeriesId, malId } = state.metadata || {};
    if (state.targetPath && state.kind !== 'tracker') {
      window.api.saveRememberedIds(state.targetPath, { tmdb: tmdbId, type: tmdbType, imdb: imdbId, tvdb: tvdbSeriesId, mal: malId });
    }
  }

  async function forgetIds() {
    await window.api.saveRememberedIds(state.targetPath, {});
    for (const input of [ui.imdbInput, ui.tvdbInput, ui.malInput]) {
      input.value = '';
      input.dataset.manual = 'false';
      input.dataset.auto = 'false';
    }
    await autoDetectFromPath();
  }

  // Finché il titolo non è noto non si chiede il formato: può dirlo Netflix.
  async function autoDetectFromPath() {
    if (!ui.autoDetectToggle.checked || !state.targetPath) {
      return;
    }
    const openedPath = state.targetPath;
    state.isIdentifying = true;
    try {
      await detectFromPath(openedPath);
    } finally {
      if (state.targetPath === openedPath) {
        state.isIdentifying = false;
        schedulePreview();
      }
    }
  }

  async function detectFromPath(openedPath) {

    logDebug('autoDetect: start', { targetPath: state.targetPath });
    let guess = { title: '', year: '', season: '', episode: '', typeHint: '' };

    if (state.kind === 'dir') {
      guess = metadataTools.guessFolder(state.targetPath, state.videoFiles, isDiscStructure());

      setIfAuto(ui.typeSelect, guess.typeHint);
      setIfAuto(ui.titleInput, guess.title);
      setIfAuto(ui.yearInput, guess.year);
      if (guess.season && guess.typeHint === 'tv-season') {
        setIfAuto(ui.seasonInput, guess.season);
      }
      // Auto-detect multi-episode season packs by scanning file names.
      if (ui.multiEpisodeToggle && guess.typeHint === 'tv-season' && state.videoFiles.length) {
        const hasMulti = state.videoFiles.some((filePath) => {
          const range = metadataTools.parseSeasonEpisodeRange(getPathBaseName(filePath));
          return Boolean(range.episodeEnd);
        });
        setIfAuto(ui.multiEpisodeToggle, hasMulti);
      }
    } else if (state.mainVideo) {
      const fileGuess = metadataTools.guessMetadataFromName(state.mainVideo);
      guess = {
        ...guess,
        ...fileGuess,
        typeHint: fileGuess.season && fileGuess.episode ? 'tv-episode' : 'movie'
      };

      if (guess.typeHint === 'tv-episode') {
        setIfAuto(ui.typeSelect, 'tv-episode');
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
      } else {
        setIfAuto(ui.typeSelect, 'movie');
      }

      setIfAuto(ui.titleInput, guess.title);
      setIfAuto(ui.yearInput, guess.year);
    }

    logDebug('autoDetect: guess', guess);
    updateVisibility();

    applyNameTags();

    // Auto-fill region from folder/file name for Blu-ray Full Disc releases.
    if (!ui.regionInput?.value?.trim() || ui.regionInput?.dataset?.manual !== 'true') {
      const nameForRegion = state.kind === 'dir'
        ? getPathBaseName(state.targetPath)
        : getPathBaseName(state.mainVideo || state.targetPath || '');
      const inferredRegion = extractRegionFromName(nameForRegion);
      if (inferredRegion) {
        setInputAuto(ui.regionInput, inferredRegion);
        logDebug('autoDetect: region from name', { region: inferredRegion, name: nameForRegion });
      }
    }

    // Il titolo ricavato dal file si vede subito, prima dei dati dalla rete.
    schedulePreview();
    const isTv = /^(tv|anime)/.test(guess.typeHint);
    const isTyped = [ui.imdbInput, ui.tvdbInput, ui.malInput].some((input) => input.dataset.manual === 'true' && input.value.trim());
    const tagIds = isTyped ? null : readTagIds(state.mediaInfo, isTv);
    const [{ ids }, arr] = await Promise.all([
      window.api.getRememberedIds(openedPath),
      tagIds || isTyped ? { ids: null } : window.api.findArrIds({ service: isTv ? 'sonarr' : 'radarr', name: getPathBaseName(openedPath) })
    ]);
    if (state.targetPath !== openedPath) {
      return;
    }
    if (ids) {
      guess.known = ids;
    } else {
      guess.found = tagIds || arr.ids;
    }

    const result = await fetchMetadataAuto(guess);
    if (!result?.hasMatch && state.kind !== 'dir' && state.mainVideo) {
      const parentPath = getParentPath(state.mainVideo);
      const parentName = parentPath ? getPathBaseName(parentPath) : '';
      const parentGuess = parentName ? metadataTools.guessMetadataFromName(parentName) : {};
      const fallbackTitle = parentGuess.title || '';
      const fallbackYear = parentGuess.year || '';
      const fallbackSeason = parentGuess.season || guess.season;
      const isEpisodeGuess = guess.typeHint === 'tv-episode' || guess.typeHint === 'anime-episode';
      const shouldRetry = isEpisodeGuess && fallbackTitle && fallbackTitle !== guess.title;

      if (shouldRetry) {
        const fallback = {
          ...guess,
          title: fallbackTitle,
          year: fallbackYear || guess.year,
          season: fallbackSeason,
          typeHint: 'tv-episode'
        };
        logDebug('autoDetect: fallback', { title: fallback.title, year: fallback.year, season: fallback.season });
        await fetchMetadataAuto(fallback);
      }
    }
  }

  function updateAutoDetectControls() {
    const isAuto = ui.autoDetectToggle.checked;
    ui.autoDetectBtn.disabled = isAuto;
  }

  async function manualDetectFromInputs() {
    const guess = {
      title: ui.titleInput.value.trim(),
      year: ui.yearInput.value.trim(),
      season: ui.seasonInput.value.trim(),
      episode: ui.episodeInput.value.trim(),
      typeHint: ui.typeSelect.value
    };
    await fetchMetadataAuto(guess);
  }

  ui.forgetIdsBtn.addEventListener('click', forgetIds);

  return {
    rememberIds,
    fetchMetadataAuto,
    autoDetectFromPath,
    updateAutoDetectControls,
    manualDetectFromInputs
  };
}
