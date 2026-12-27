// Upload wizard/integrated mode: build payloads, BBCode, and Unit3D upload flow.
import { ui } from './dom.js';
import { state, debugState } from './state.js';
import {
  UNIT3D_CATEGORY_ID,
  SHRI_TYPE_ID,
  UNIT3D_RESOLUTION_ID
} from './constants.js';
import { renderBbcodePreview } from './bbcode.js';
import { cleanEpisodeName } from './name-tags.js';
import { applyPathMappings } from './path-utils.js';
import { getParentPath } from './path-utils.js';
import { getBdInfoBlocker, isDiscStructure } from './parsing-tools.js';
import { MIN_SCREENSHOTS, findStreamFile, getDescriptionBlocker, getScreenshotsBlocker, pickDvdVob } from './screens-source.js';
import {
  formatLangName,
  getBdInfoAudioLang,
  isForeignRelease,
  getAudioTracks,
  getGeneralTrack,
  getTrackChannels,
  getTrackLang,
  getTrackValue,
  getVideoTrack,
  pickBestItalianAudioTrack,
  mapAudioCodec,
  mapVideoCodec
} from './media-utils.js';

export function createUploadKit(deps) {
  const {
    buildMediaInfoShort,
    computeBaseName,
    copyToClipboard,
    getFormState,
    getAudioOverrides,
    getTorrentNameSuggestion,
    getMissingRenameRequirements,
    getPathBaseName,
    uploadOptions,
    metadataTools,
    logDebug,
    getDupeResult,
    onChecksChange,
    showUploadSection,
    openConfirmModal,
    setHint,
    showToast,
    updateFfmpegHint,
    onUploadTitleChange,
    resetSource,
    closeUploadWizard
  } = deps;

  // Le opzioni scelte per questo file prevalgono sulle impostazioni.
  const loadSettings = () => uploadOptions.applyTo(deps.loadSettings());

  let uploadMiMode = 'short';
  let lastArrService = '';
  let lastArrCategory = '';
  let lastUsualCategory = '';
  let uploadMiShortCache = '';
  let uploadMiFullCache = '';
  let uploadMiCopyLabel = 'MediaInfo copiato.';
  let uploadIdsText = '';
  let screensProgressUnsub = null;
  let screensProgressRequestId = '';
  let screensBusy = false;
  let screensGenerationSeq = 0;
  let screensOptions = '|||'; // opzioni con cui sono stati fatti gli screenshot attuali
  // Descrizione scritta a mano: '' = si usa quella generata.
  let manualDescription = '';
  let screensSourcePath = '';
  let manualProbe = null;
  let manualProbePath = '';
  let manualPreviewSeq = 0;
  let manualPreviewTimer = null;
  let manualBusy = false;
  let uploadTitleOverride = '';
  let uploadTitleBase = '';
  let uploadTitleFallback = false;
  let uploadTitleSourcePath = '';
  let isSeasonRepack = false;
  let repackFolderName = '';
  let repackAskedForPath = '';
  let lastUploadDownloadUrl = '';
  let lastTorrentPageUrl = '';
  let lastTrackerTorrentPath = '';
  let lastJobDir = '';
  let sentToClient = false;
  let appVersion = '';
  window.api?.getAppVersion?.().then((v) => { appVersion = v || ''; }).catch(() => {});

  function getHdrLabelFromForm(form) {
    return (form.hdrTokens || []).join(' ');
  }

  function isFullDisc(form) {
    return form?.format === 'Full Disc';
  }

  function isDvdDisc(form) {
    if (!isFullDisc(form)) {
      return false;
    }
    const source = String(form.source || '').toUpperCase();
    if (!source) {
      return false;
    }
    if (source.includes('BLURAY') || source.includes('UHD')) {
      return false;
    }
    return source.includes('DVD') || source.includes('HDDVD') || source.includes('HD DVD');
  }

  function shouldUseBdInfo(form) {
    return isFullDisc(form) && !isDvdDisc(form);
  }

  function extractBdInfoSummary(rawText) {
    const text = String(rawText || '').trim();
    if (!text) {
      return '';
    }
    const quickIndex = text.toLowerCase().indexOf('quick summary');
    if (quickIndex === -1) {
      return text;
    }
    const after = text.slice(quickIndex);
    const lines = after.split(/\r?\n/);
    let startIndex = -1;
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].toLowerCase().includes('quick summary')) {
        startIndex = i + 1;
        break;
      }
    }
    if (startIndex === -1) {
      return text;
    }
    const out = [];
    for (let i = startIndex; i < lines.length; i += 1) {
      const line = lines[i];
      const trimmed = line.trim();
      if (/^\*{5,}/.test(trimmed) || /^files?:/i.test(trimmed) || /^chapters?:/i.test(trimmed)) {
        break;
      }
      out.push(line);
    }
    const summary = out.join('\n').replace(/ +/g, ' ').trim();
    return summary || text;
  }

  function parseBdInfoFiles(rawText, targetPlaylist = '') {
    const text = String(rawText || '');
    if (!text) {
      return [];
    }
    const lines = text.split(/\r?\n/);
    const files = [];
    let inFiles = false;
    const sectionEnd = (line) =>
      /^(chapters?|video|audio|subtitles?|playlist|quick summary|stream diagnostics)\s*:/i.test(line.trim());
    const normalizedPlaylist = String(targetPlaylist || '').trim().toUpperCase();
    const playlistToken = normalizedPlaylist && !normalizedPlaylist.endsWith('.MPLS')
      ? `${normalizedPlaylist}.MPLS`
      : normalizedPlaylist;
    let startIndex = 0;
    if (playlistToken) {
      for (let i = 0; i < lines.length; i += 1) {
        const raw = lines[i] || '';
        if (new RegExp(`^\\s*PLAYLIST:\\s*${playlistToken}\\b`, 'i').test(raw)) {
          startIndex = i;
          break;
        }
        if (new RegExp(`^\\s*Name:\\s*${playlistToken}\\b`, 'i').test(raw)) {
          startIndex = i;
          break;
        }
      }
    }
    for (let i = startIndex; i < lines.length; i += 1) {
      const rawLine = lines[i];
      const line = String(rawLine || '');
      if (!inFiles && /^files\s*:/i.test(line.trim())) {
        inFiles = true;
        continue;
      }
      if (!inFiles) {
        continue;
      }
      if (playlistToken && new RegExp(`^\\s*PLAYLIST:\\s*\\d{5}\\.MPLS`, 'i').test(line) && !line.toUpperCase().includes(playlistToken)) {
        break;
      }
      if (!line.trim()) {
        if (files.length) {
          break;
        }
        continue;
      }
      if (sectionEnd(line)) {
        break;
      }
      if (/^name\s+/i.test(line) || /^-+/.test(line.trim())) {
        continue;
      }
      const parts = line.trim().split(/\s+/);
      if (parts.length < 4) {
        continue;
      }
      let fileName = parts[0];
      let offset = 0;
      if (parts[1] && parts[1].startsWith('(') && parts[1].endsWith(')')) {
        fileName = `${parts[0]} ${parts[1]}`;
        offset = 1;
      }
      if (!/\.m2ts$/i.test(fileName)) {
        const fileMatch = line.match(/([0-9]{5}\.M2TS)/i);
        if (!fileMatch) {
          continue;
        }
        fileName = fileMatch[1];
      }
      const lengthRaw = parts[2 + offset] || '';
      const length = lengthRaw.split('.').shift() || '';
      const seconds = length
        ? length
          .split(':')
          .map((part) => Number.parseInt(part, 10))
          .reduce((acc, part) => (Number.isNaN(part) ? acc : acc * 60 + part), 0)
        : 0;
      const sizeRaw = parts[3 + offset] || '';
      const size = Number.parseInt(sizeRaw.replace(/[^\d]/g, ''), 10) || 0;
      files.push({
        file: fileName.toUpperCase(),
        length: lengthRaw || '',
        seconds,
        size
      });
    }
    return files;
  }

  function detectBdInfoSkipFrame(rawText) {
    const text = String(rawText || '');
    if (!text) {
      return '';
    }
    if (/VC-1/i.test(text)) {
      return 'nokey';
    }
    if (/Dolby Vision/i.test(text) || /\bDV\b/i.test(text)) {
      return 'nokey';
    }
    return '';
  }

  function getBdInfoSummaryText() {
    if (state.bdInfoError) {
      return '';
    }
    return extractBdInfoSummary(state.bdInfoRaw || '');
  }

  function buildUploadInfoLine(form) {
    const parts = [];
    if (form.resolution) {
      parts.push(form.resolution);
    }
    let source = String(form.source || '');
    if (!source && (form.format === 'WEB-DL' || form.format === 'WEBRip')) {
      source = form.format;
    }
    if (source) {
      parts.push(isFullDisc(form) ? source.replace('BluRay', 'Blu-ray') : source.replace('Blu-ray', 'BluRay').replace('Web', 'WEB-DL'));
    }

    let videoCodec = String(form.videoCodec || '');
    if (!videoCodec && state.mediaInfo) {
      const video = getVideoTrack(state.mediaInfo) || {};
      videoCodec = mapVideoCodec(video, form.format);
    }
    // Come nel titolo: H.264 per i WEB-DL, AVC per Remux e dischi, x264 per gli encode.
    if (videoCodec) {
      parts.push(videoCodec);
    }

    const hdrLabel = getHdrLabelFromForm(form);
    if (hdrLabel) {
      parts.push(hdrLabel);
    }

    // Gli stessi valori del titolo: nei Blu-ray l'audio viene da BDInfo, nel resto da MediaInfo.
    const audio = { ...form, ...getAudioOverrides() };
    parts.push(audio.audioCodec, audio.audioChannels, audio.audioMeta);

    const bdAudioLines = isFullDisc(form) ? state.bdInfoParsed?.audioLines || [] : [];
    const audioLangs = (bdAudioLines.length
      ? bdAudioLines.map(getBdInfoAudioLang)
      : getAudioTracks(state.mediaInfo).map(getTrackLang)
    ).map(formatLangName).filter(Boolean);
    if (audioLangs.includes('Italiano')) {
      parts.push('Italiano');
    } else if (audioLangs.includes('Inglese')) {
      parts.push('Inglese');
    } else if (audioLangs.length) {
      parts.push(audioLangs[0]);
    } else if (form.languageTag) {
      if (/ITA/i.test(form.languageTag)) {
        parts.push('Italiano');
      } else if (/ENG/i.test(form.languageTag)) {
        parts.push('Inglese');
      }
    }

    return parts.filter(Boolean).join(' ');
  }

  function buildUploadTitleBase() {
    const baseForm = getFormState();
    const settings = loadSettings?.() || {};
    const metaTitle = state.metadata?.title ? String(state.metadata.title).trim() : '';
    const title = metaTitle || baseForm.title;
    const fallback = !metaTitle && Boolean(baseForm.title);
    let tag = baseForm.tag || '';
    if (!tag && settings.autoNoGroupTag !== false) {
      // Disc structures keep the group tag in the folder name, not in the
      // internal m2ts file referenced by state.mainVideo.
      const path = isDiscStructure()
        ? (state.targetPath || state.mainVideo || '')
        : (state.mainVideo || state.targetPath || '');
      tag = metadataTools?.extractGroupTagFromName?.(path, [], { allowNoGroup: true }) || '';
    }
    // Guida ai tag: un 10-bit senza HDR si dichiara, nel posto dell'HDR.
    const isTenBit = String(getTrackValue(getVideoTrack(state.mediaInfo), ['BitDepth', 'Bit_depth']) || '').startsWith('10');
    const form = {
      ...baseForm,
      // "El Camino: A Breaking Bad Movie" sul tracker è "El Camino - A Breaking Bad Movie".
      title: String(title || '').replace(/\s*:\s+/g, ' - '),
      hdrTokens: baseForm.hdrTokens.length || !isTenBit ? baseForm.hdrTokens : ['10-bit'],
      tag: uploadOptions.value('noTag') ? '' : tag,
      ...(uploadOptions.value('noYear') && { year: '' }),
      ...(uploadOptions.value('noSeason') && { season: '' }),
      ...(uploadOptions.value('noEdition') && { edition: '' }),
      episodeTitle: uploadOptions.value('noEpisodeTitle') ? '' : cleanEpisodeName(baseForm.episodeTitle)
    };
    const isDir = state.kind === 'dir';
    const seasonType = baseForm.type.includes('anime') ? 'anime-season' : 'tv-season';
    const type = isDir && baseForm.type !== 'movie' ? seasonType : baseForm.type;
    // Un file con due episodi: S01E01E02, senza titolo.
    const episodeEnd = baseForm.multiEpisode && !isDir && state.mainVideo
      ? metadataTools.parseSeasonEpisodeRange(getPathBaseName(state.mainVideo)).episodeEnd || ''
      : '';
    const audioOverrides = typeof getAudioOverrides === 'function' ? getAudioOverrides() : {};
    const baseName = computeBaseName(form, {
      type,
      separatorStyle: 'spaces',
      episodeEnd,
      allowNoGroupTag: settings.autoNoGroupTag !== false,
      tokenStyle: 'title',
      ...audioOverrides
    });
    return { title: baseName, fallback };
  }

  function buildUploadTitle() {
    const { title, fallback } = buildUploadTitleBase();
    const baseTitle = title || '';
    const overridden = Boolean(uploadTitleOverride);
    return {
      title: overridden ? uploadTitleOverride : baseTitle,
      baseTitle,
      fallback,
      overridden
    };
  }

  function updateUploadTitleHint() {
    if (!ui.uploadTitleHint) {
      return;
    }
    if (uploadTitleOverride) {
      ui.uploadTitleHint.textContent = 'Titolo modificato manualmente.';
      return;
    }
    ui.uploadTitleHint.textContent = uploadTitleFallback
      ? 'Titolo API non disponibile: uso fallback dal file.'
      : '';
  }

  function syncUploadTitleOverride(value) {
    const nextValue = String(value || '').trim();
    if (!nextValue || nextValue === uploadTitleBase) {
      uploadTitleOverride = '';
      if (ui.uploadTitleInput) {
        ui.uploadTitleInput.value = uploadTitleBase || '-';
      }
    } else {
      uploadTitleOverride = nextValue;
    }
    updateUploadTitleHint();
  }

  function normalizeNumericId(value) {
    if (value === undefined || value === null || value === '') {
      return '0';
    }
    const raw = String(value).trim();
    if (!raw) {
      return '0';
    }
    const numeric = raw.replace(/[^\d]/g, '');
    if (!numeric) {
      return '0';
    }
    const parsed = Number.parseInt(numeric, 10);
    if (!Number.isFinite(parsed) || parsed === 0) {
      return '0';
    }
    return String(parsed);
  }

  // IMDb ids are stored without "tt" in tracker payload/inputs.
  function normalizeImdbValue(value) {
    if (value === undefined || value === null || value === '') {
      return '0';
    }
    let raw = String(value).trim().toLowerCase();
    if (!raw) {
      return '0';
    }
    if (raw.startsWith('tt')) {
      raw = raw.slice(2);
    }
    const numeric = raw.replace(/[^\d]/g, '');
    if (!numeric) {
      return '0';
    }
    const parsed = Number.parseInt(numeric, 10);
    if (!Number.isFinite(parsed) || parsed === 0) {
      return '0';
    }
    return String(parsed).padStart(7, '0');
  }

  function normalizeKeywords(value) {
    if (!value) {
      return '';
    }
    if (Array.isArray(value)) {
      return value
        .map((entry) => String(entry || '').replace(/,/g, ' ').trim())
        .filter(Boolean)
        .join(', ');
    }
    return String(value).replace(/\s+/g, ' ').trim();
  }

  function buildTrackerTorrentFilename(savedTitle) {
    const title = String(savedTitle || ui.uploadTitleInput?.value || '').trim();
    if (!title) {
      return 'tracker.torrent';
    }
    const safe = title
      .replace(/[\\/:*?"<>|]+/g, '')
      .replace(/\s+/g, '.')
      .replace(/\.+$/g, '');
    return safe ? `${safe}.torrent` : 'tracker.torrent';
  }

  function getClientMappings(settings, useTransmission) {
    const list = useTransmission ? settings?.transmissionPathMappings : settings?.qbitPathMappings;
    if (Array.isArray(list) && list.length) {
      return list
        .map((item) => ({
          local: String(item?.local || '').trim(),
          remote: String(item?.remote || '').trim()
        }))
        .filter((item) => item.local && item.remote);
    }
    // Fallback per configurazioni non ancora migrate (vecchio formato a campo singolo).
    const local = String(
      (useTransmission ? settings?.transmissionPathMapLocal : settings?.qbitPathMapLocal) || ''
    ).trim();
    const remote = String(
      (useTransmission ? settings?.transmissionPathMapRemote : settings?.qbitPathMapRemote) || ''
    ).trim();
    if (local && remote) {
      return [{ local, remote }];
    }
    return [];
  }

  function resolveClientSavePath(settings, client) {
    const useTransmission = client === 'transmission';
    let basePath = '';
    const explicitSavePath = useTransmission ? settings?.transmissionSavePath : settings?.qbitSavePath;
    const hasExplicitSavePath = Boolean(explicitSavePath);
    if (explicitSavePath) {
      basePath = String(explicitSavePath).trim();
    } else if (state.kind === 'dir') {
      basePath = getParentPath(state.targetPath);
    } else {
      basePath = getParentPath(state.mainVideo || state.targetPath);
    }
    if (!basePath) {
      return '';
    }
    if (hasExplicitSavePath) {
      return basePath;
    }
    const mappings = getClientMappings(settings, useTransmission);
    if (mappings.length) {
      return applyPathMappings(basePath, mappings);
    }
    return basePath;
  }

  function extractDownloadUrl(result) {
    const data = result?.data;
    const candidates = [
      data?.data,
      data?.download_url,
      data?.downloadUrl,
      data?.url
    ];
    for (const item of candidates) {
      if (typeof item === 'string' && item.trim()) {
        return item.trim();
      }
    }
    return '';
  }

  function extractTorrentPageUrl(result, baseUrl) {
    const data = result?.data;

    // 1. Campo esplicito nella risposta
    const explicit = data?.page_url || data?.permalink || data?.torrent_url || '';
    if (explicit && /^https?:\/\//i.test(explicit)) {
      return explicit.trim();
    }

    // 2. ID nella risposta → {baseUrl}/torrents/{id}
    const id = data?.id;
    if (id && baseUrl) {
      const base = String(baseUrl).replace(/\/+$/, '');
      return `${base}/torrents/${id}`;
    }

    // 3. Estrai l'ID dall'URL di download (es. /torrent/download/108229.apikey o /torrents/download/108229/key)
    const downloadUrl = extractDownloadUrl(result);
    if (downloadUrl && baseUrl) {
      const match = downloadUrl.match(/\/torrents?\/download\/(\d+)/);
      if (match) {
        const base = String(baseUrl).replace(/\/+$/, '');
        return `${base}/torrents/${match[1]}`;
      }
    }

    return '';
  }

  function setTorrentPageLink(url) {
    if (ui.postUploadTorrentLink) {
      ui.postUploadTorrentLink.classList.toggle('hidden', !url);
    }
    if (ui.postUploadTorrentLinkAnchor) {
      ui.postUploadTorrentLinkAnchor.dataset.href = url || '';
    }
  }

  function setPostUploadHint(message) {
    if (!ui.postUploadHint) {
      return;
    }
    ui.postUploadHint.textContent = message || '';
  }

  function isClientConfigured(settings) {
    if (settings?.torrentClient === 'transmission') {
      return Boolean(settings.transmissionHost);
    }
    return Boolean(settings?.qbitHost && settings?.qbitUsername && settings?.qbitPassword);
  }

  const isClientSkipped = () => uploadOptions.value('noClient');

  function updatePostUploadButtons(busy = false) {
    const canDownload = Boolean(lastUploadDownloadUrl && lastJobDir);
    ui.sendToClientBtn.disabled = busy || sentToClient || isClientSkipped() || !canDownload || !isClientConfigured(loadSettings());
    ui.sendToClientBtn.textContent = sentToClient ? 'Inviato al client ✓' : 'Invia al client torrent';
    ui.saveTrackerTorrentBtn.disabled = busy || !canDownload;
  }

  function parseQbitCategories(settings) {
    return String(settings?.qbitCategories || settings?.qbitCategory || '')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  // Sceglie la categoria qBittorrent più adatta in base alla categoria upload (TV/MOVIE).
  function pickQbitCategoryForUpload(cats, uploadCategory) {
    const key = String(uploadCategory || '').toUpperCase();
    if (key !== 'TV' && key !== 'MOVIE') {
      return '';
    }
    const keywords = key === 'TV'
      ? ['tv', 'serie', 'series', 'show', 'episod', 'anime']
      : ['movie', 'film'];
    return cats.find((cat) => {
      const c = cat.toLowerCase();
      return keywords.some((k) => c.includes(k));
    }) || '';
  }

  const getArrService = (uploadCategory) => (String(uploadCategory || '').toUpperCase() === 'TV' ? 'sonarr' : 'radarr');

  function populateQbitCategorySelect(settings, uploadCategory) {
    const categoryRow = document.getElementById('qbitCategoryRow');
    const select = ui.qbitCategorySelect;
    const cats = parseQbitCategories(settings);
    const service = getArrService(uploadCategory);
    const preferArr = uploadOptions.value('arrAfterUpload');
    lastArrCategory = '';
    if (settings.torrentClient !== 'transmission' && (preferArr || settings[`${service}Url`])) {
      lastArrCategory = settings[`${service}Category`] || '';
    }
    lastArrService = service;
    const usual = pickQbitCategoryForUpload(cats, uploadCategory) || cats[0] || '';
    select.replaceChildren();
    // Senza categorie configurate resta possibile non usarne nessuna.
    for (const category of cats.length ? cats : ['']) {
      select.append(new Option(category || 'Nessuna', category));
    }
    if (lastArrCategory && !cats.includes(lastArrCategory)) {
      select.append(new Option(`${lastArrCategory} (importa in ${service === 'sonarr' ? 'Sonarr' : 'Radarr'})`, lastArrCategory));
    }
    select.value = preferArr && lastArrCategory ? lastArrCategory : usual;
    lastUsualCategory = usual === lastArrCategory ? cats.find((category) => category !== lastArrCategory) || '' : usual;
    categoryRow.classList.toggle('hidden', settings.torrentClient === 'transmission' || select.options.length <= 1);
  }

  // Un file già importato non va rimandato: resterebbe bloccato nella loro coda.
  async function chooseClientCategory(settings) {
    const category = ui.qbitCategorySelect.value;
    if (!category || category !== lastArrCategory || !settings[`${lastArrService}Url`]) {
      return { category };
    }
    const meta = state.metadata || {};
    const preview = await window.api.arrPreview({ service: lastArrService, path: state.targetPath, tmdbId: meta.tmdbId, tvdbId: lastArrService === 'sonarr' ? meta.tvdbSeriesId : '' });
    return preview?.inLibrary
      ? { category: lastUsualCategory, note: ` È già in ${lastArrService === 'sonarr' ? 'Sonarr' : 'Radarr'}: categoria ${lastUsualCategory || 'non usata'}.` }
      : { category };
  }

  function getJobFileTitle() {
    // Il campo del wizard puo' contenere ancora il nome del torrent precedente.
    // Accettalo solo se era stato compilato per la sorgente corrente.
    const isCurrentInput = Boolean(state.targetPath) &&
      ui.torrentNameInput?.dataset.sourcePath === state.targetPath;
    let raw = isCurrentInput ? String(ui.torrentNameInput?.value || '').trim() : '';
    if (!raw) {
      // Durante Rules Check il campo non e' ancora popolato per il nuovo file.
      raw = String(getTorrentNameSuggestion?.() || '').trim();
    }
    return raw
      .replace(/[\\/:*?"<>|']+/g, '')
      .replace(/\s+/g, '.')
      .replace(/\.+$/g, '') || 'job';
  }

  function buildTrackerOutputDir(settings, title) {
    const baseDir = String(settings?.torrentOutputDir || '').trim();
    if (!baseDir) {
      return '';
    }
    const safeTitle = String(title || 'job')
      .replace(/[\\/:*?"<>|']+/g, '')
      .replace(/\s+/g, '.')
      .replace(/\.+$/g, '') || 'job';
    const separator = baseDir.includes('\\') ? '\\' : '/';
    const trimmed = baseDir.replace(/[\\/]+$/, '');
    return `${trimmed}${separator}${safeTitle}`;
  }

  function openPostUploadModal(result, settings, uploadCategory) {
    if (!ui.postUploadModal) {
      return;
    }
    lastUploadDownloadUrl = extractDownloadUrl(result);
    const baseUrl = settings?.unit3dBaseUrl || '';
    lastTorrentPageUrl = extractTorrentPageUrl(result, baseUrl);
    setTorrentPageLink(lastTorrentPageUrl);
    const outputDir = buildTrackerOutputDir(settings, getJobFileTitle());
    lastJobDir = outputDir;
    lastTrackerTorrentPath = '';
    sentToClient = false;
    updatePostUploadButtons();
    populateQbitCategorySelect(settings, uploadCategory);
    if (!lastUploadDownloadUrl) {
      setPostUploadHint('Il tracker non ha indicato da dove scaricare il .torrent: aprilo dalla sua pagina.');
    } else if (isClientSkipped()) {
      setPostUploadHint('Invio al client disattivato nelle opzioni di questo upload. Puoi salvare il .torrent.');
    } else if (!isClientConfigured(settings)) {
      setPostUploadHint('Nessun client configurato: impostalo in Impostazioni → Client torrent, oppure salva il file.');
    } else {
      setPostUploadHint('');
    }
    ui.postUploadModal.classList.remove('hidden');
  }

  function closePostUploadModal() {
    ui.postUploadModal?.classList.add('hidden');
    // Dopo l'upload si torna alla schermata iniziale: altrimenti il vecchio
    // file resterebbe scelto.
    closeUploadWizard?.();
    resetSource?.();
  }

  // Il .torrent del tracker serve sia al client sia al salvataggio: si scarica una volta sola.
  async function ensureTrackerTorrent() {
    if (lastTrackerTorrentPath) {
      return;
    }
    const result = await window.api.unit3dDownloadTorrent({
      downloadUrl: lastUploadDownloadUrl,
      outputDir: lastJobDir,
      fileName: buildTrackerTorrentFilename()
    });
    if (!result?.ok || !result.outputPath) {
      throw new Error(result?.error || 'Errore nel download del .torrent.');
    }
    lastTrackerTorrentPath = result.outputPath;
  }

  async function runPostUploadAction(message, action) {
    updatePostUploadButtons(true);
    setPostUploadHint(message);
    try {
      await action();
    } catch (error) {
      showToast(error.message, 'error');
      setPostUploadHint(error.message);
    } finally {
      updatePostUploadButtons();
    }
  }

  function saveTrackerTorrent() {
    return runPostUploadAction('Scarico il .torrent dal tracker…', async () => {
      await ensureTrackerTorrent();
      window.api.downloadTorrentFile(lastTrackerTorrentPath);
      setPostUploadHint('');
    });
  }

  // Un solo clic: scarica il .torrent dal tracker e lo passa al client.
  function sendToTorrentClient() {
    const settings = loadSettings();
    const client = settings?.torrentClient || 'qbit';
    const isTransmission = client === 'transmission';
    const clientMappings = isTransmission ? settings.transmissionPathMappings : settings.qbitPathMappings;
    const hasPartialMapping = Array.isArray(clientMappings)
      && clientMappings.some((m) => (m?.local && !m?.remote) || (!m?.local && m?.remote));
    const hasSavePathSetting = Boolean(
      isTransmission ? settings.transmissionSavePath : settings.qbitSavePath
    );
    if (!hasSavePathSetting && hasPartialMapping) {
      showToast('Completa il mapping locale/remoto (entrambi i campi).', 'warning');
      return;
    }
    const savePath = resolveClientSavePath(settings, client);
    if (!savePath) {
      showToast('Percorso dati non valido.', 'error');
      return;
    }
    runPostUploadAction('Scarico il .torrent e lo invio al client…', async () => {
      await ensureTrackerTorrent();
      const { category, note = '' } = isTransmission ? { category: '' } : await chooseClientCategory(settings);
      const payload = { torrentPath: lastTrackerTorrentPath, savePath, category, tag: isTransmission ? '' : uploadOptions.value('qbitTag') };
      const result = await window.api.clientAddTorrent(payload);
      logDebug?.('client add', { client, ...payload, result });
      if (!result?.ok) {
        throw new Error(result?.error || 'Errore invio al client.');
      }
      showToast('Torrent inviato al client.', 'success');
      setPostUploadHint(`Inviato al client: ${result.message || 'OK'}${note}`);
      sentToClient = true;
    });
  }

  function normalizeIntValue(value) {
    if (value === undefined || value === null || value === '') {
      return null;
    }
    const parsed = Number.parseInt(String(value).trim(), 10);
    return Number.isFinite(parsed) ? parsed : null;
  }

  function parseOverrideMap(raw, normalizeKey) {
    const map = {};
    const lines = String(raw || '').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.includes('=')) {
        continue;
      }
      const parts = trimmed.split('=');
      const keyRaw = parts.shift()?.trim();
      const value = parts.join('=').trim();
      if (!keyRaw || !value) {
        continue;
      }
      const key = normalizeKey ? normalizeKey(keyRaw) : keyRaw;
      if (!key) {
        continue;
      }
      map[key] = value;
    }
    return map;
  }

  function getUploadMapping(form, settings) {
    const resolvedSettings = settings || loadSettings();
    const isTv = form.type.includes('tv') || form.type.includes('anime');
    const categoryOverrides = parseOverrideMap(
      resolvedSettings.unit3dCategoryOverrides,
      (key) => key.trim().toUpperCase()
    );
    const categoryMap = { ...UNIT3D_CATEGORY_ID, ...categoryOverrides };
    const categoryKey = isTv ? 'TV' : isForeignRelease(form, state.audioLangs) && categoryMap.FOREIGN ? 'FOREIGN' : 'MOVIE';
    const categoryId = categoryMap[categoryKey] || '';
    const typeKey = form.format === 'WEB-DL'
      ? 'WEBDL'
      : form.format === 'WEBRip'
        ? 'WEBRIP'
        : form.format === 'Remux'
          ? 'REMUX'
          : form.format === 'Full Disc'
            ? 'DISC'
            : form.format === 'Encode'
              ? 'ENCODE'
              : '';
    const typeOverrides = parseOverrideMap(
      resolvedSettings.unit3dTypeOverrides,
      (key) => key.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
    );
    // Local mapping + settings overrides to match tracker typeId.
    const typeMap = { ...SHRI_TYPE_ID, ...typeOverrides };
    const typeId = typeKey ? typeMap[typeKey] : '';
    const resolutionOverrides = parseOverrideMap(
      resolvedSettings.unit3dResolutionOverrides,
      (key) => key.trim().toLowerCase()
    );
    const resolutionMap = { ...UNIT3D_RESOLUTION_ID, ...resolutionOverrides };
    const resolutionId = form.resolution ? resolutionMap[form.resolution] || '' : '';
    const isSd = ['480p', '480i', '576p', '576i'].includes(form.resolution);
    return {
      isTv,
      categoryKey,
      categoryId,
      typeKey,
      typeId,
      resolutionId,
      isSd
    };
  }

  function buildUploadIds() {
    const form = getFormState();
    const settings = loadSettings();
    const mapping = getUploadMapping(form, settings);

    const parts = [];
    if (state.metadata?.tmdbId && state.metadata.tmdbType) {
      parts.push({
        label: 'TMDB',
        value: state.metadata.tmdbId,
        link: `https://www.themoviedb.org/${state.metadata.tmdbType}/${state.metadata.tmdbId}`
      });
    }
    if (state.metadata?.imdbId) {
      const imdbValue = normalizeImdbValue(state.metadata.imdbId);
      if (imdbValue && imdbValue !== '0') {
      parts.push({
        label: 'IMDb',
        value: imdbValue,
        link: `https://www.imdb.com/title/tt${imdbValue}/`
      });
      }
    }
    if (state.metadata?.tvdbSeriesId) {
      const slug = state.metadata.tvdbSeriesSlug;
      const link = slug
        ? `https://thetvdb.com/series/${slug}`
        : `https://thetvdb.com/?tab=series&id=${state.metadata.tvdbSeriesId}`;
      parts.push({
        label: 'TVDB',
        value: state.metadata.tvdbSeriesId,
        link
      });
    }
    const malValue = normalizeNumericId(state.metadata?.malId || state.metadata?.mal);
    if (malValue && malValue !== '0') {
      parts.push({
        label: 'MAL',
        value: malValue,
        link: `https://myanimelist.net/anime/${malValue}`
      });
    }
    return parts;
  }

  function buildScreensGridBbcode() {
    if (!state.screenshots.length) {
      return '[center]Nessuno screenshot disponibile[/center]';
    }
    return buildImageRows(state.screenshots.filter((shot) => !shot.menu)) || '[center]Nessuno screenshot disponibile[/center]';
  }

  // Due immagini per riga, tutte.
  function buildImageRows(shots) {
    const items = shots
      .filter((shot) => shot.ok && shot.displayUrl)
      .map((shot) => {
        if (shot.viewerUrl) {
          return `[url=${shot.viewerUrl}][img=350]${shot.displayUrl}[/img][/url]`;
        }
        return `[img=350]${shot.displayUrl}[/img]`;
      });
    const rows = items.flatMap((_, index) => (index % 2 ? [] : [`${items.slice(index, index + 2).join(' ')} \n`]));
    return rows.length ? `[center]${rows.join('')}[/center]` : '';
  }

  function buildMenusSection() {
    const rows = buildImageRows(state.screenshots.filter((shot) => shot.menu));
    return rows ? `\n[center][size=13][b][color=#e8024b]--- MENU ---[/color][/b][/size][/center]\n${rows}` : '';
  }

  function buildExtraTextSection() {
    const text = uploadOptions.value('extraText');
    return text ? `\n\n[size=13][b][color=#e8024b]--- NOTE AGGIUNTIVE ---[/color][/b][/size]\n${text}` : '';
  }

  function formatSize(bytes) {
    return bytes < 0.1 * 1024 ** 3 ? `${Math.max(1, Math.round(bytes / 1024 ** 2))} MiB` : `${(bytes / 1024 ** 3).toFixed(1)} GiB`;
  }

  function formatBitrate(raw) {
    const value = Number(raw);
    if (Number.isFinite(value)) {
      return value > 0 ? `${(value / 1000000).toFixed(1)} Mb/s` : 'N/D';
    }
    return String(raw);
  }

  function buildSyntheticMediaInfo(form) {
    if (!state.mediaInfo) {
      return null;
    }
    const general = getGeneralTrack(state.mediaInfo) || {};
    const video = getVideoTrack(state.mediaInfo) || {};
    const audioTracks = getAudioTracks(state.mediaInfo);
    const textTracks = (state.mediaInfo?.media?.track || []).filter((track) => track['@type'] === 'Text');

    const bestAudio = pickBestItalianAudioTrack(state.mediaInfo) || (audioTracks.length ? audioTracks[0] : null);

    // Un DVD è una cartella: nome e dimensione dell'IFO non dicono nulla del disco.
    const isDvd = isDvdDisc(form);
    const fileName = isDvd && state.kind === 'dir' ? getPathBaseName(state.targetPath) : state.mainVideo ? getPathBaseName(state.mainVideo) : String(general.FileName || 'file.mkv');
    const fileSizeRaw = getTrackValue(general, ['FileSize', 'FileSize/String', 'FileSize_String']);
    const fileSizeNum = isDvd && state.totalSize ? state.totalSize : Number(fileSizeRaw);
    const fileSize = Number.isFinite(fileSizeNum) ? formatSize(fileSizeNum) : String(fileSizeRaw || '');
    const durationRaw = getTrackValue(general, ['Duration']);
    const durationSec = Number(durationRaw) || 0;
    const hours = Math.floor(durationSec / 3600);
    const minutes = Math.floor((durationSec % 3600) / 60);
    const duration = !durationSec ? 'N/D' : hours > 0 ? `${hours} h ${minutes} min` : `${minutes} min`;
    const totalBitrateRaw = getTrackValue(general, ['OverallBitRate', 'OverallBitRate/String', 'OverallBitRate_String']);
    const totalBitrate = formatBitrate(totalBitrateRaw);
    const chapterRaw = getTrackValue(general, ['MenuCount', 'Menu_Count', 'CountOfElements', 'Chapters']);
    const chapters = Number(chapterRaw) > 0 ? 'Si' : 'No';

    const videoFormat = getTrackValue(video, ['Format', 'Format_String', 'Format/Info']) || 'N/A';
    const videoCodec = form?.videoCodec || mapVideoCodec(video, form?.format) || videoFormat;
    const bitDepthValue = getTrackValue(video, ['BitDepth', 'Bit_depth']);
    const bitDepth = bitDepthValue ? `${bitDepthValue} bits` : 'N/D';
    const videoBitrate = formatBitrate(getTrackValue(video, ['BitRate', 'BitRate/String', 'BitRate_Nominal', 'BitRate_Maximum']));
    const resolution = form?.resolution || 'N/A';
    const aspectRaw = getTrackValue(video, ['DisplayAspectRatio', 'DisplayAspectRatio/String']);
    const aspectFloat = Number(aspectRaw) || 0;
    let aspect = 'N/A';
    if (aspectFloat) {
      if (aspectFloat >= 1.77 && aspectFloat <= 1.79) {
        aspect = '16:9';
      } else if (aspectFloat >= 1.32 && aspectFloat <= 1.34) {
        aspect = '4:3';
      } else if (aspectFloat >= 2.35 && aspectFloat <= 2.45) {
        aspect = '2.39:1';
      } else {
        aspect = `${aspectFloat.toFixed(2)}:1`;
      }
    }

    const audioFormat = bestAudio ? getTrackValue(bestAudio, ['Format']) : 'N/A';
    let audioName = bestAudio ? getTrackValue(bestAudio, ['Format_Commercial_IfAny', 'Title']) : '';
    if (!audioName && bestAudio) {
      const audioMap = {
        'E-AC-3': 'Dolby Digital Plus',
        'AC-3': 'Dolby Digital',
        TrueHD: 'Dolby TrueHD',
        'MLP FBA': 'Dolby TrueHD',
        'DTS-HD MA': 'DTS-HD Master Audio',
        AAC: 'Advanced Audio Codec'
      };
      audioName = audioMap[String(bestAudio.Format || '')] || String(bestAudio.Format || '');
    }
    const audioChannels = (bestAudio && getTrackChannels(bestAudio)) || 'N/D';
    const audioBitrateRaw = bestAudio ? getTrackValue(bestAudio, ['BitRate', 'BitRate/String']) : '';
    const audioBitrateNum = Number(audioBitrateRaw);
    const audioBitrate = audioBitrateNum > 0 ? `${Math.round(audioBitrateNum / 1000)} kb/s` : 'N/D';
    const audioLang = bestAudio ? formatLangName(getTrackLang(bestAudio)) || 'N/D' : 'N/D';

    let subs = 'Assenti';
    if (textTracks.length) {
      const subLangs = new Set();
      textTracks.forEach((track) => {
        const name = formatLangName(getTrackLang(track));
        if (name) {
          subLangs.add(name);
        }
      });
      subs = subLangs.size ? [...subLangs].sort().join(', ') : 'Presenti, lingua non indicata';
    }

    return {
      fn: fileName,
      size: fileSize,
      dur: duration,
      totalBr: totalBitrate,
      chap: chapters,
      vidFormat: videoFormat,
      codec: videoCodec,
      depth: bitDepth,
      vidBr: videoBitrate,
      res: resolution,
      asp: aspect,
      audFormat: audioFormat,
      audName: audioName,
      ch: audioChannels,
      audBr: audioBitrate,
      lang: audioLang,
      subs
    };
  }

  function buildLinksSection(form) {
    const imdbId = state.metadata?.imdbId || '';
    const tmdbId = state.metadata?.tmdbId || '';
    if (!imdbId && !tmdbId && !state.metadata?.tvdbSeriesId) {
      return '';
    }
    const type = state.metadata?.tmdbType || (form.type.startsWith('tv') || form.type.startsWith('anime') ? 'tv' : 'movie');
    const imdbSlug = imdbId ? (imdbId.startsWith('tt') ? imdbId : `tt${String(imdbId).padStart(7, '0')}`) : '';
    let lines = '\n[size=13][b][color=#e8024b]--- LINKS ---[/color][/b][/size]\n';
    if (imdbSlug) {
      lines += `[size=11][color=#FFFFFF]IMDb: https://www.imdb.com/title/${imdbSlug}/[/color][/size]\n`;
    }
    if (tmdbId) {
      lines += `[size=11][color=#FFFFFF]TMDb: https://www.themoviedb.org/${type}/${tmdbId}[/color][/size]\n`;
    }
    const tvdbSeriesId = state.metadata?.tvdbSeriesId || '';
    if (type === 'tv' && tvdbSeriesId) {
      const tvdbSlug = state.metadata?.tvdbSeriesSlug;
      const tvdbLink = tvdbSlug
        ? `https://www.thetvdb.com/series/${tvdbSlug}`
        : `https://www.thetvdb.com/?tab=series&id=${tvdbSeriesId}`;
      lines += `[size=11][color=#FFFFFF]TheTVDB: ${tvdbLink}[/color][/size]\n`;
    }
    lines += '\n';
    return lines;
  }

  function buildReleaseNotesSection(form) {
    const tag = (form.tag || '').replace(/^-/, '').trim();
    const tonemapNote = state.screenshotsMeta?.tonemapped
      ? 'Screenshot tonemappati (HDR -> SDR).'
      : '';
    const manualNotes = ui.uploadReleaseNotesInput?.value.trim();
    const isIsland = tag.toLowerCase() === 'island';
    const isSeasonType = form.type === 'tv-season' || form.type === 'anime-season';
    const isSeasonDir = state.kind === 'dir' && isSeasonType;
    // Nota repack stagione TV (solo se non ci sono note manuali)
    if (isSeasonRepack && isSeasonDir && !manualNotes) {
      const folderName = repackFolderName || 'NOME CARTELLA';
      const repackNote = `Questo è il RE-PACK della stagione completa, se avete scaricato le puntate singole vi basterà creare una cartella nominarla "${folderName}" inserire al suo interno le puntate che avete, a questo punto scaricate il file torrent e fategli riconoscere la cartella appena creata, il client farà il re-check e cosi facendovi riemetterete in seed senza dover riscaricare nulla.`;
      const islandNote = isIsland
        ? 'Release Shareisland 🏴‍☠️\nFalla girare, condividila e contribuisci a mantenerla viva restando in seed il più possibile.\nGrazie per il supporto!'
        : '';
      const parts = [repackNote, islandNote, tonemapNote].filter(Boolean);
      return `[size=13][b][color=#e8024b]--- RELEASE NOTES ---[/color][/b][/size]\n[size=11][color=#FFFFFF]${parts.join('\n')}[/color][/size]`;
    }
    const baseNotes = manualNotes || (isIsland
      ? 'Release Shareisland 🏴‍☠️\nFalla girare, condividila e contribuisci a mantenerla viva restando in seed il più possibile.\nGrazie per il supporto!'
      : 'Nulla da aggiungere.');
    let notes = baseNotes;
    if (isIsland) {
      if (tonemapNote) {
        notes = `${baseNotes}\n${tonemapNote}`;
      }
    } else if (tonemapNote) {
      notes = manualNotes ? `${manualNotes}\n${tonemapNote}` : tonemapNote;
    }
    return `[size=13][b][color=#e8024b]--- RELEASE NOTES ---[/color][/b][/size]\n[size=11][color=#FFFFFF]${notes}[/color][/size]`;
  }

  function buildShoutouts(form) {
    const tag = (form.tag || '').replace(/^-/, '').trim();
    if (tag && !['nogroup', 'nogrp', 'unknown', 'unk'].includes(tag.toLowerCase())) {
      return `SHOUTOUTS : ${tag}`;
    }
    const shouts = [
      'The Scene never dies',
      'Arrr! Powered by Rum & Bandwidth',
      'Seed or walk the plank!',
      'Released by Nobody — claimed by Everybody',
      'From the depths of the digital seas',
      'Where bits are free and rum flows endlessly',
      "Pirates don't ask, they share",
      'For the glory of the Scene!',
      'Scene is the paradise'
    ];
    return `SHOUTOUTS : ${shouts[Math.floor(Math.random() * shouts.length)]}`;
  }

  function buildCategoryHeader(form) {
    if (form.type.startsWith('tv') || form.type.startsWith('anime')) {
      return form.type.includes('season')
        ? '--- SERIE TV (STAGIONE) ---'
        : '--- SERIE TV (EPISODIO) ---';
    }
    return '--- FILM ---';
  }

  function isEncodeRelease(form) {
    return String(form?.format || '').toLowerCase() === 'encode';
  }

  function buildEncodeExtrasSection(form) {
    if (!isEncodeRelease(form)) {
      return '';
    }
    const blocks = [];
    const source = ui.uploadIncludeSourceToggle?.checked
      ? (ui.uploadSourceInput?.value.trim() || '')
      : '';
    if (source) {
      blocks.push(
        `[size=13][b][color=#e8024b]--- SORGENTE ---[/color][/b][/size]\n[size=11][color=#FFFFFF]Sorgente...: ${source}[/color][/size]`
      );
    }
    const comparison = ui.uploadIncludeComparisonToggle?.checked
      ? (ui.uploadComparisonInput?.value.trim() || '')
      : '';
    if (comparison) {
      const tag = (form.tag || '').replace(/^-/, '').trim() || 'iSlaNd';
      blocks.push(
        `[size=13][b][color=#e8024b]--- COMPARAZIONE ---[/color][/b][/size]\n[size=11][color=#FFFFFF]Source vs ${tag}: ${comparison}[/color][/size]`
      );
    }
    const encodeLog = ui.uploadIncludeEncodeLogToggle?.checked
      ? (ui.uploadEncodeLogInput?.value.trim() || '')
      : '';
    if (encodeLog) {
      blocks.push(
        `[size=13][b][color=#e8024b]--- ENCODE NOTES ---[/color][/b][/size]\n[size=11][color=#FFFFFF]${encodeLog}[/color][/size]`
      );
    }
    if (!blocks.length) {
      return '';
    }
    return `\n\n${blocks.join('\n\n')}`;
  }

  function buildUploadDescription(form, opts = {}) {
    const title = state.metadata?.title || form.title || 'Unknown';
    const rawSummary = state.metadata?.tmdbOverview || '';
    const summary = rawSummary.trim()
      ? rawSummary.replace(/\s+/g, ' ')
      : 'Riassunto non disponibile.';
    const infoLine = buildUploadInfoLine(form);
    const screens = buildScreensGridBbcode();
    const logoUrl = state.metadata?.tmdbLogoUrl || '';
    const logoSection = logoUrl ? `[center][img=250]${logoUrl}[/img][/center]\n` : '';
    const linksSection = buildLinksSection(form);
    const releaseNotesSection = buildReleaseNotesSection(form);
    const encodeExtrasSection = buildEncodeExtrasSection(form);
    const shoutouts = buildShoutouts(form);
    const categoryHeader = buildCategoryHeader(form);

    const useBdInfo = shouldUseBdInfo(form);
    const bdinfoSummary = useBdInfo ? getBdInfoSummaryText() : '';
    const synthetic = useBdInfo ? null : buildSyntheticMediaInfo(form);
    const mediainfoSection = synthetic
      ? `[size=13][b][color=#da8d49]INFO GENERALI[/color][/b][/size]
[size=11][color=#FFFFFF]Nome File       : ${synthetic.fn}[/color][/size]
[size=11][color=#FFFFFF]Dimensioni File : ${synthetic.size}[/color][/size]
[size=11][color=#FFFFFF]Durata          : ${synthetic.dur}[/color][/size]
[size=11][color=#FFFFFF]Bitrate Totale  : ${synthetic.totalBr}[/color][/size]
[size=11][color=#FFFFFF]Capitoli        : ${synthetic.chap}[/color][/size]

[size=13][b][color=#da8d49]VIDEO[/color][/b][/size]
[size=11][color=#FFFFFF]Formato         : ${synthetic.vidFormat}[/color][/size]
[size=11][color=#FFFFFF]Compressore     : ${synthetic.codec}[/color][/size]
[size=11][color=#FFFFFF]Profondità Bit  : ${synthetic.depth}[/color][/size]
[size=11][color=#FFFFFF]Bitrate         : ${synthetic.vidBr}[/color][/size]
[size=11][color=#FFFFFF]Risoluzione     : ${synthetic.res}[/color][/size]
[size=11][color=#FFFFFF]Rapporto        : ${synthetic.asp}[/color][/size]

[size=13][b][color=#da8d49]AUDIO[/color][/b][/size]
[size=11][color=#FFFFFF]Formato         : ${synthetic.audFormat}[/color][/size]
[size=11][color=#FFFFFF]Nome            : ${synthetic.audName}[/color][/size]
[size=11][color=#FFFFFF]Canali          : ${synthetic.ch}[/color][/size]
[size=11][color=#FFFFFF]Bitrate         : ${synthetic.audBr}[/color][/size]
[size=11][color=#FFFFFF]Lingua          : ${synthetic.lang}[/color][/size]

[size=13][b][color=#da8d49]SOTTOTITOLI[/color][/b][/size]
[size=11][color=#FFFFFF]${synthetic.subs}[/color][/size]

`
      : '';
    const bdinfoSection = useBdInfo
      ? `[size=13][b][color=#da8d49]BDINFO[/color][/b][/size]
[size=11][color=#FFFFFF]${bdinfoSummary || 'BDInfo non disponibile.'}[/color][/size]

`
      : '';

    return `[code]
${logoSection}[center][size=13][b][color=#e8024b]${categoryHeader}[/color][/b][/size][/center]
[center][size=13][b][color=#ffffff]${title}[/color][/b][/size][/center]
[center][size=13][color=#ffffff]${infoLine}[/color][/size][/center]

[center][size=13][b][color=#e8024b]--- RIASSUNTO ---[/color][/b][/size][/center]
${summary}

[center][size=13][b][color=#e8024b]--- SCREENS ---[/color][/b][/size][/center]
${screens}${buildMenusSection()}
${linksSection}${useBdInfo ? bdinfoSection : mediainfoSection}${releaseNotesSection}${encodeExtrasSection}${buildExtraTextSection()}

[size=13][b][color=#e8024b]--- SHOUTOUTS ---[/color][/b][/size]
[size=11][color=#FFFFFF]${shoutouts}[/color][/size]

[size=13][color=#0592a3][size=16][b]BUON DOWNLOAD![/b][/size][/color][/size]

[right][size=8]${opts.edited ? 'Edited' : 'Generated'} by SHRI-Tools${appVersion ? ` v${appVersion}` : ''}[/size][/right]
[/code]`;
  }

  function buildUploadWarnings(form, settings) {
    const warnings = [];
    const mapping = getUploadMapping(form, settings);
    const useBdInfo = shouldUseBdInfo(form);
    if (useBdInfo && !getBdInfoSummaryText()) {
      warnings.push('BDInfo mancante: necessario per Full Disc.');
    }
    if (isFullDisc(form) && !form.region) {
      warnings.push('Regione obbligatoria per Full Disc.');
    }
    if (!state.metadata?.title) {
      warnings.push('Titolo non trovato via API: uso fallback dal file.');
    }
    if (!state.metadata?.tmdbId) {
      warnings.push('TMDB ID mancante (richiesto per upload).');
    }
    if (form.type.includes('tv') && !form.season) {
      warnings.push('Stagione mancante per contenuto TV.');
    }
    if (form.type.includes('episode') && !form.episode) {
      warnings.push('Episodio mancante per contenuto TV.');
    }
    if (!form.resolution) {
      warnings.push('Risoluzione mancante.');
    } else if (!mapping.resolutionId) {
      warnings.push('Risoluzione non mappata per UNIT3D.');
    }
    if (!mapping.categoryId) {
      warnings.push('Category ID non disponibile per UNIT3D.');
    }
    if (!mapping.typeId) {
      warnings.push('Type ID non disponibile per UNIT3D.');
    }
    warnings.push(...getMissingRenameRequirements(form));
    const removed = [['noYear', 'anno'], ['noSeason', 'stagione'], ['noEpisodeTitle', 'titolo dell’episodio'], ['noEdition', 'edizione'], ['noTag', 'tag']]
      .filter(([id]) => uploadOptions.value(id))
      .map(([, label]) => label);
    if (removed.length) {
      warnings.push(`Tolti dal titolo: ${removed.join(', ')}. Controlla che le regole di naming lo permettano.`);
    }

    if (!settings.ffmpegPath) {
      warnings.push('FFmpeg non configurato: screenshots non disponibili.');
    }
    if (!settings.imgbbKey && !settings.ptscreensKey) {
      warnings.push('API key immagini mancanti (imgBB/PTScreens).');
    } else {
      if (settings.imageHostPrimary === 'imgbb' && !settings.imgbbKey) {
        warnings.push('Host immagini preferito: chiave imgBB mancante.');
      }
      if (settings.imageHostPrimary === 'ptscreens' && !settings.ptscreensKey) {
        warnings.push('Host immagini preferito: chiave PTScreens mancante.');
      }
    }
    return warnings;
  }

  async function ensureUploadMiFullCache() {
    if (!state.mainVideo) {
      return '';
    }
    if (uploadMiFullCache && uploadMiFullCache !== 'Caricamento...') {
      return uploadMiFullCache;
    }
    uploadMiFullCache = 'Caricamento...';
    if (ui.uploadMiText && uploadMiMode === 'full') {
      ui.uploadMiText.textContent = uploadMiFullCache;
    }
    const result = await window.api.getMediaInfoText(state.mainVideo);
    uploadMiFullCache = result?.text || result?.error || 'Nessun output disponibile.';
    if (ui.uploadMiText && uploadMiMode === 'full') {
      ui.uploadMiText.textContent = uploadMiFullCache;
    }
    const settings = loadSettings();
    const jobDir = buildTrackerOutputDir(settings, getJobFileTitle());
    if (jobDir && uploadMiFullCache && uploadMiFullCache !== 'Nessun output disponibile.') {
      const sep = jobDir.includes('\\') ? '\\' : '/';
      try { await window.api?.saveFileDirect({ filePath: `${jobDir}${sep}MEDIAINFO.txt`, content: uploadMiFullCache }); } catch {}
    }
    if (jobDir && state.sceneInfo?.scene && state.sceneInfo?.nfoPath) {
      try {
        const res = await window.api?.saveNfoToJob({
          nfoPath: state.sceneInfo.nfoPath,
          jobDir,
          fileName: state.sceneInfo.sceneName || getJobFileTitle()
        });
        if (res?.ok && res.path) {
          state.sceneInfo.nfoJobPath = res.path;
        }
      } catch {}
    }
    return uploadMiFullCache;
  }

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getRuleNotes(form, mapping) {
    const notes = [];
    if (isForeignRelease(form, state.audioLangs)) {
      notes.push(mapping.categoryKey === 'FOREIGN'
        ? 'Manca l’audio italiano: servono i sottotitoli italiani ufficiali (2.5).'
        : 'Manca l’audio italiano: servono la categoria Foreign Movie (aggiungi FOREIGN=ID nelle Impostazioni, Categorie) e i sottotitoli italiani ufficiali (2.5).');
    }
    if (!isFullDisc(form) && state.mainVideo && !/\.mkv$/i.test(state.mainVideo)) {
      notes.push('Il contenitore richiesto è MKV (6).');
    }
    return notes.join(' ');
  }

  function buildUploadSummaryData(form, settings) {
    const mapping = getUploadMapping(form, settings);
    const { title } = buildUploadTitle();
    const tmdb = state.metadata?.tmdbId ? `TMDB ${state.metadata.tmdbId}` : 'TMDB -';
    const imdb = state.metadata?.imdbId ? `IMDb ${state.metadata.imdbId}` : 'IMDb -';
    const tvdb = state.metadata?.tvdbSeriesId ? `TVDB ${state.metadata.tvdbSeriesId}` : 'TVDB -';
    const torrentLabel = state.lastTorrentPath ? state.lastTorrentPath : 'Nessun .torrent';
    const isTv = mapping.isTv;
    const isSeasonPack = isTv && form.type.includes('season');
    const fullDisc = isFullDisc(form);
    const dvdDisc = isDvdDisc(form);
    const needsRegion = fullDisc;
    const region = form.region || '';
    const dupes = getDupeResult();
    return {
      dupes: { ok: 'Nessuno', dupe: `${dupes.count} possibili sul tracker` }[dupes.status] || 'Non verificati',
      warnDupes: dupes.status !== 'ok',
      ruleNotes: getRuleNotes(form, mapping),
      title: title || '-',
      category: mapping.categoryKey || '-',
      type: mapping.typeKey || '-',
      resolution: form.resolution || '-',
      ids: [tmdb, imdb, tvdb].join(' | '),
      torrent: torrentLabel,
      isTv,
      season: form.season || '',
      episode: isSeasonPack ? '0' : (form.episode || ''),
      isSeasonPack,
      fullDisc,
      needsRegion,
      region,
      warnRegion: fullDisc && !needsRegion && !region
    };
  }

  const FREE_PERCENT_OPTIONS = [0, 25, 50, 75, 100];

  function normalizeFreePercent(value) {
    if (value === true) {
      return 100;
    }
    const num = Math.round(Number(value));
    if (!Number.isFinite(num) || num <= 0) {
      return 0;
    }
    if (num >= 100) {
      return 100;
    }
    return FREE_PERCENT_OPTIONS.reduce(
      (closest, opt) => (Math.abs(opt - num) < Math.abs(closest - num) ? opt : closest),
      0
    );
  }

  function buildUploadSummaryHtml(summary, settings) {
    const others = uploadOptions.describeActive();
    const anonymousChecked = settings.unit3dAnonymous ? 'checked' : '';
    const personalChecked = settings.unit3dPersonalRelease ? 'checked' : '';
    const modQueueChecked = settings.unit3dModQueue ? 'checked' : '';
    const internalChecked = settings.unit3dInternal ? 'checked' : '';
    const refundableChecked = settings.unit3dRefundable ? 'checked' : '';
    const freeDefault = normalizeFreePercent(settings.unit3dFree);
    const freeOptions = FREE_PERCENT_OPTIONS
      .map((pct) => `<option value="${pct}"${pct === freeDefault ? ' selected' : ''}>${pct}%</option>`)
      .join('');
    const doubleupChecked = settings.unit3dDoubleup ? 'checked' : '';
    const tvInfo = summary.isTv
      ? `
        <div class="confirm-row">
          <span class="confirm-label">Stagione:</span>
          <span class="confirm-value">${escapeHtml(summary.season || '-')}</span>
        </div>
        <div class="confirm-row">
          <span class="confirm-label">Episodio:</span>
          <span class="confirm-value">${escapeHtml(summary.episode || '-')}${summary.isSeasonPack ? ' / INTERA STAGIONE' : ''}</span>
        </div>`
      : '';
    const regionRow = summary.needsRegion && !summary.region
      ? `
        <div class="confirm-row confirm-row-input">
          <label class="confirm-label" for="confirmRegionInput">Regione:</label>
          <input id="confirmRegionInput" class="confirm-input" type="text" placeholder="EUR / USA / ITA / SPA / GER" />
        </div>
        <div class="confirm-row confirm-row-hint">
          <span class="confirm-hint">Regione obbligatoria per Full Disc.</span>
        </div>`
      : summary.fullDisc
        ? `
        <div class="confirm-row">
          <span class="confirm-label">Regione:</span>
          <span class="confirm-value ${summary.warnRegion ? 'warning' : ''}">${escapeHtml(summary.region || 'Non impostata')}</span>
        </div>`
        : '';
    return `
      <div class="confirm-summary">
        <div class="confirm-intro">Confermi l'upload con questi dati?</div>
        <div class="confirm-row">
          <span class="confirm-label">Titolo:</span>
          <span class="confirm-value highlight-title">${escapeHtml(summary.title)}</span>
        </div>
        <div class="confirm-row">
          <span class="confirm-label">Categoria:</span>
          <span class="confirm-value highlight-category">${escapeHtml(summary.category)}</span>
        </div>
        <div class="confirm-row">
          <span class="confirm-label">Tipo:</span>
          <span class="confirm-value highlight-type">${escapeHtml(summary.type)}</span>
        </div>
        ${tvInfo}
        <div class="confirm-row">
          <span class="confirm-label">Risoluzione:</span>
          <span class="confirm-value">${escapeHtml(summary.resolution)}</span>
        </div>
        <div class="confirm-row">
          <span class="confirm-label">ID:</span>
          <span class="confirm-value">${escapeHtml(summary.ids)}</span>
        </div>
        <div class="confirm-row">
          <span class="confirm-label">Torrent:</span>
          <span class="confirm-value">${escapeHtml(summary.torrent)}</span>
        </div>
        <div class="confirm-row">
          <span class="confirm-label">Duplicati:</span>
          <span class="confirm-value ${summary.warnDupes ? 'warning' : ''}">${escapeHtml(summary.dupes)}</span>
        </div>
        ${summary.ruleNotes ? `
        <div class="confirm-row">
          <span class="confirm-label">Regolamento:</span>
          <span class="confirm-value warning">${escapeHtml(summary.ruleNotes)}</span>
        </div>` : ''}
        ${regionRow}
        <div class="confirm-flags">
          <div class="confirm-flags-title">Opzioni upload</div>
          <div class="confirm-flags-row">
            <label class="checkbox inline">
              <input id="confirmFlagAnonymous" type="checkbox" ${anonymousChecked} />
              Anonimo
            </label>
            <label class="checkbox inline">
              <input id="confirmFlagPersonal" type="checkbox" ${personalChecked} />
              Personal release
            </label>
            <label class="checkbox inline">
              <input id="confirmFlagModQueue" type="checkbox" ${modQueueChecked} />
              Coda moderazione
            </label>
            <label class="checkbox inline">
              <input id="confirmFlagInternal" type="checkbox" ${internalChecked} />
              Internal
            </label>
            <label class="checkbox inline">
              <input id="confirmFlagRefundable" type="checkbox" ${refundableChecked} />
              Refundable
            </label>
            <label class="checkbox inline confirm-flag-free">
              Free
              <select id="confirmFlagFree">${freeOptions}</select>
            </label>
            <label class="checkbox inline">
              <input id="confirmFlagDoubleup" type="checkbox" ${doubleupChecked} />
              Double Upload
            </label>
          </div>
          ${others.length ? `<div class="confirm-others"><strong>Altre opzioni</strong>${others.map((text) => `<span>${escapeHtml(text)}</span>`).join('')}</div>` : ''}
        </div>
      </div>
    `;
  }

  function readUploadConfirmFlags(settings) {
    const anonymous = document.getElementById('confirmFlagAnonymous');
    const personal = document.getElementById('confirmFlagPersonal');
    const modQueue = document.getElementById('confirmFlagModQueue');
    const internal = document.getElementById('confirmFlagInternal');
    const refundable = document.getElementById('confirmFlagRefundable');
    const free = document.getElementById('confirmFlagFree');
    const doubleup = document.getElementById('confirmFlagDoubleup');
    return {
      anonymous: anonymous ? anonymous.checked : settings.unit3dAnonymous,
      personal: personal ? personal.checked : settings.unit3dPersonalRelease,
      modQueue: modQueue ? modQueue.checked : settings.unit3dModQueue,
      internal: internal ? internal.checked : Boolean(settings.unit3dInternal),
      refundable: refundable ? refundable.checked : Boolean(settings.unit3dRefundable),
      free: free ? normalizeFreePercent(free.value) : normalizeFreePercent(settings.unit3dFree),
      doubleup: doubleup ? doubleup.checked : Boolean(settings.unit3dDoubleup)
    };
  }

  async function buildUnit3dPayload(form, settings, flagOverrides = {}) {
    const mapping = getUploadMapping(form, settings);
    const { title } = buildUploadTitle();
    const useBdInfo = shouldUseBdInfo(form);
    const bdinfoSummary = useBdInfo ? getBdInfoSummaryText() : '';
    const mediainfo = useBdInfo ? '' : await ensureUploadMiFullCache();
    const description = manualDescription || buildUploadDescription(form);
    const tmdb = normalizeNumericId(state.metadata?.tmdbId || state.metadata?.tmdb);
    const imdb = normalizeImdbValue(state.metadata?.imdbId || state.metadata?.imdb);
    const tvdbSource = mapping.isTv ? (state.metadata?.tvdbSeriesId || state.metadata?.tvdbId) : '';
    const tvdb = normalizeNumericId(tvdbSource);
    const mal = normalizeNumericId(state.metadata?.malId || state.metadata?.mal);
    const keywords = normalizeKeywords(state.metadata?.keywords || '');
    const isSeasonPack = mapping.isTv && form.type.includes('season');
    const seasonNumber = mapping.isTv ? normalizeIntValue(form.season) : null;
    let episodeNumber = mapping.isTv ? normalizeIntValue(form.episode) : null;
    if (isSeasonPack) {
      episodeNumber = 0;
    }
    const categoryId = normalizeIntValue(mapping.categoryId);
    const typeId = normalizeIntValue(mapping.typeId);
    const resolutionId = normalizeIntValue(mapping.resolutionId);

    const useAnonymous = flagOverrides.anonymous ?? settings.unit3dAnonymous;
    const usePersonal = flagOverrides.personal ?? settings.unit3dPersonalRelease;
    const useModQueue = flagOverrides.modQueue ?? settings.unit3dModQueue;
    const useInternal = flagOverrides.internal ?? Boolean(settings.unit3dInternal);
    const useRefundable = flagOverrides.refundable ?? Boolean(settings.unit3dRefundable);
    const useFree = normalizeFreePercent(flagOverrides.free ?? settings.unit3dFree);
    const useDoubleup = flagOverrides.doubleup ?? Boolean(settings.unit3dDoubleup);

    const payload = {
      name: title || '',
      description,
      mediainfo,
      bdinfo: useBdInfo ? bdinfoSummary : '',
      tmdb,
      imdb,
      tvdb,
      mal: mal || '0',
      igdb: '0',
      anonymous: useAnonymous ? '1' : '0',
      personal_release: usePersonal ? '1' : '0',
      mod_queue_opt_in: useModQueue ? '1' : '0',
      stream: '0',
      sd: mapping.isSd ? '1' : '0',
      keywords: keywords || '',
      internal: useInternal ? '1' : '0',
      refundable: useRefundable ? '1' : '0',
      featured: uploadOptions.value('featured') ? '1' : '0',
      free: String(useFree),
      doubleup: useDoubleup ? '1' : '0',
      sticky: uploadOptions.value('sticky') ? '1' : '0'
    };
    if (useFree && uploadOptions.value('freeDays')) {
      payload.fl_until = uploadOptions.value('freeDays');
    }
    if (useDoubleup && uploadOptions.value('doubleDays')) {
      payload.du_until = uploadOptions.value('doubleDays');
    }
    if (categoryId !== null) {
      payload.category_id = categoryId;
    }
    if (typeId !== null) {
      payload.type_id = typeId;
    }
    if (resolutionId !== null) {
      payload.resolution_id = resolutionId;
    }
    if (seasonNumber !== null) {
      payload.season_number = seasonNumber;
    }
    if (episodeNumber !== null) {
      payload.episode_number = episodeNumber;
    }
    return payload;
  }

  // Il tracker spiega il rifiuto campo per campo: { name: ['già usato'] }.
  function getUploadErrorDetails(result) {
    const fields = result?.data?.data || result?.data?.errors;
    return result?.details || (fields && typeof fields === 'object' ? Object.values(fields).flat().join('\n') : '');
  }

  // Anche gli upload falliti restano nello storico, con la risposta del tracker.
  function saveHistoryEntry({ result, data, summary, settings, flagOverrides, form }) {
    const ok = Boolean(result?.ok);
    let tracker = settings.unit3dBaseUrl || '';
    try {
      tracker = new URL(tracker).host;
    } catch {
      // Resta l'indirizzo com'è.
    }
    window.api.addUploadHistory({
      title: data.name || summary.title || '',
      sourceName: getPathBaseName(state.targetPath || ''),
      trackerBaseUrl: settings.unit3dBaseUrl || '',
      tracker,
      status: ok ? 'success' : 'error',
      statusText: ok
        ? result.message || 'Upload completato.'
        : [result?.error || result?.message || 'Errore upload.', getUploadErrorDetails(result)].filter(Boolean).join('\n').slice(0, 2000),
      moderation: Boolean(flagOverrides.modQueue),
      torrentPageUrl: ok ? extractTorrentPageUrl(result, settings.unit3dBaseUrl || '') : '',
      downloadUrl: ok ? extractDownloadUrl(result) : '',
      category: summary.category || '',
      type: summary.type || '',
      resolution: summary.resolution || '',
      year: form.year || '',
      season: summary.isTv ? summary.season : '',
      episode: summary.isTv ? summary.episode : '',
      size: result?.size || 0,
      ids: { tmdb: data.tmdb, imdb: data.imdb, tvdb: data.tvdb, mal: data.mal },
      bbcode: data.description || '',
      mediainfo: data.mediainfo || data.bdinfo || '',
      isBdInfo: Boolean(data.bdinfo && !data.mediainfo),
      screenshots: (state.screenshots || [])
        .filter((shot) => shot.ok && shot.displayUrl)
        .map((shot) => ({ displayUrl: shot.displayUrl, viewerUrl: shot.viewerUrl || '', host: shot.host || '' }))
    }).then((saved) => {
      if (saved?.ok === false) {
        showToast(`Storico non aggiornato: ${saved.error}`, 'warning');
      }
    });
  }

  async function submitUnit3dUpload() {
    if (!state.lastTorrentPath) {
      showToast('Genera prima il .torrent.', 'warning');
      showUploadSection('torrent');
      return;
    }
    const settings = loadSettings();
    const baseUrl = settings.unit3dBaseUrl || '';
    const apiKey = settings.unit3dApiKey || '';
    if (!baseUrl || !apiKey) {
      showToast('Imposta Base URL e API key UNIT3D nelle impostazioni.', 'warning');
      return;
    }
    if (!window.api?.unit3dUpload) {
      showToast('Upload UNIT3D non disponibile.', 'error');
      return;
    }
    let form = getFormState();
    const useBdInfo = shouldUseBdInfo(form);
    const bdInfoBlocker = getBdInfoBlocker();
    if (bdInfoBlocker) {
      showToast(bdInfoBlocker, 'warning');
      return;
    }
    if (useBdInfo && !getBdInfoSummaryText()) {
      showToast('Per i Full Disc serve il BDInfo: seleziona una playlist e avvia la scansione.', 'warning');
      return;
    }
    const screensBlocker =
      getScreenshotsBlocker(state.screenshots, screensBusy) ||
      (manualDescription ? getDescriptionBlocker(manualDescription, state.screenshots) : '');
    if (screensBlocker) {
      showToast(screensBlocker, 'warning');
      showUploadSection(getScreenshotsBlocker(state.screenshots, screensBusy) ? 'screens' : 'description');
      return;
    }
    if (isFullDisc(form) && !form.region) {
      showToast('Regione obbligatoria per Full Disc: imposta la regione prima di procedere.', 'error');
      if (ui.regionInput) {
        ui.regionInput.focus();
      }
      return;
    }
    const summary = buildUploadSummaryData(form, settings);
    const summaryHtml = buildUploadSummaryHtml(summary, uploadOptions.read());
    const confirmed = await openConfirmModal(
      summaryHtml,
      {
        html: true,
        onOpen: () => {
          const regionInput = document.getElementById('confirmRegionInput');
          if (!regionInput || !ui.confirmOkBtn) {
            if (ui.confirmOkBtn) {
              ui.confirmOkBtn.disabled = false;
            }
            return;
          }
          const updateState = () => {
            const value = regionInput.value.trim();
            ui.confirmOkBtn.disabled = !value;
          };
          updateState();
          regionInput.addEventListener('input', updateState);
          regionInput.focus();
        }
      }
    );
    if (!confirmed) {
      return;
    }
    const regionInput = document.getElementById('confirmRegionInput');
    if (regionInput) {
      const value = regionInput.value.trim();
      if (!value) {
        showToast('Inserisci la regione per completare l\'upload.', 'warning');
        return;
      }
      if (ui.regionInput) {
        ui.regionInput.value = value;
      }
      form = { ...form, region: value };
    }
    const flagOverrides = readUploadConfirmFlags(settings);
    // Le correzioni fatte nel riepilogo tornano nel pannello.
    uploadOptions.apply({
      unit3dAnonymous: flagOverrides.anonymous,
      unit3dPersonalRelease: flagOverrides.personal,
      unit3dModQueue: flagOverrides.modQueue,
      unit3dInternal: flagOverrides.internal,
      unit3dRefundable: flagOverrides.refundable,
      unit3dFree: flagOverrides.free,
      unit3dDoubleup: flagOverrides.doubleup
    });
    if (ui.uploadToUnit3dBtn) {
      ui.uploadToUnit3dBtn.disabled = true;
    }
    try {
      const data = await buildUnit3dPayload(form, settings, flagOverrides);
      logDebug?.('unit3d upload payload', {
        name: data.name || '(vuoto)',
        category_id: data.category_id,
        type_id: data.type_id,
        resolution_id: data.resolution_id,
        season_number: data.season_number,
        episode_number: data.episode_number,
        tmdb: data.tmdb,
        imdb: data.imdb,
        tvdb: data.tvdb,
        mal: data.mal,
        keywords: data.keywords || '(vuoto)',
        anonymous: data.anonymous,
        personal_release: data.personal_release,
        mod_queue_opt_in: data.mod_queue_opt_in,
        internal: data.internal,
        refundable: data.refundable,
        free: data.free,
        doubleup: data.doubleup,
        sd: data.sd,
        description_len: (data.description || '').length,
        mediainfo_len: (data.mediainfo || '').length,
        bdinfo_len: (data.bdinfo || '').length,
        torrent_path: state.lastTorrentPath || '(vuoto)'
      });
      setHint(ui.uploadTitleHint, 'Upload in corso...');
      const result = await window.api.unit3dUpload({
        targetPath: state.targetPath,
        torrentPath: state.lastTorrentPath,
        nfoPath: state.sceneInfo?.nfoJobPath || state.sceneInfo?.nfoPath || '',
        data
      });
      logDebug?.('unit3d upload response', {
        ok: result?.ok,
        error: result?.error || '',
        details: result?.details || '',
        status: result?.status || '',
        data: result?.data ? JSON.stringify(result.data).slice(0, 500) : '',
        raw: result?.raw ? String(result.raw).slice(0, 2000) : ''
      });
      if (result?.ok) {
        showToast(result?.message || 'Upload completato.', 'success');
        setHint(ui.uploadTitleHint, 'Upload completato.');
        openPostUploadModal(result, settings, summary.category);
        saveHistoryEntry({ result, data, summary, settings, flagOverrides, form });
      } else {
        const error = result?.error || result?.message || 'Errore upload.';
        const reasons = getUploadErrorDetails(result);
        const details = reasons ? `\n${reasons}` : '';
        const followup = reasons || result?.raw ? '' : '\nApri il log per dettagli.';
        showToast(error, 'error');
        setHint(ui.uploadTitleHint, `${error}${details}${followup}`);
        saveHistoryEntry({ result, data, summary, settings, flagOverrides, form });
      }
    } finally {
      if (ui.uploadToUnit3dBtn) {
        ui.uploadToUnit3dBtn.disabled = false;
      }
    }
  }

  function renderUploadIds(list) {
    if (!ui.uploadIdsList) {
      return;
    }
    ui.uploadIdsList.innerHTML = '';
    if (!list.length) {
      ui.uploadIdsList.textContent = 'Nessun ID rilevato.';
      return;
    }
    list.forEach((item) => {
      const badge = document.createElement(item.link ? 'button' : 'span');
      badge.className = `upload-id-badge${item.link ? ' clickable' : ''}`;
      if (item.link) {
        badge.type = 'button';
        badge.addEventListener('click', () => {
          copyToClipboard(item.value, `${item.label} copiato.`);
        });
      }
      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = item.label;
      const value = document.createElement('span');
      value.textContent = item.value;
      badge.appendChild(label);
      badge.appendChild(value);
      ui.uploadIdsList.appendChild(badge);
    });
  }

  function renderUploadWarnings(list) {
    if (!ui.uploadWarnings) {
      return;
    }
    ui.uploadWarnings.innerHTML = '';
    if (!list.length) {
      const ok = document.createElement('div');
      ok.className = 'plan-item empty success';
      ok.textContent = 'Nessun warning.';
      ui.uploadWarnings.appendChild(ok);
      return;
    }
    list.forEach((warning) => {
      const item = document.createElement('div');
      item.className = 'warning-item';
      item.textContent = warning;
      ui.uploadWarnings.appendChild(item);
    });
  }

  function renderScreensList() {
    if (!ui.screensList) {
      return;
    }
    onChecksChange?.();
    ui.screensList.innerHTML = '';
    if (!state.screenshots.length) {
      ui.screensList.textContent = 'Nessuno screenshot generato.';
      return;
    }
    state.screenshots.forEach((shot, index) => {
      const row = document.createElement('div');
      row.className = `screens-item ${shot.ok ? 'ok' : 'error'}`;
      const label = document.createElement('div');
      label.className = 'screens-label';
      const base = shot.ok ? `Screenshot ${index + 1}` : `Screenshot ${index + 1} (errore)`;
      label.textContent = shot.manual ? `${base} · manuale` : shot.menu ? `${base} · menu` : base;
      const status = document.createElement('div');
      status.className = 'status';
      status.textContent = shot.ok ? shot.host.toUpperCase() : 'Errore';
      const url = document.createElement('div');
      url.className = 'screens-url';
      url.textContent = shot.ok ? (shot.displayUrl || '') : (shot.error || '');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'screens-remove';
      remove.textContent = '✕';
      remove.title = 'Elimina screenshot';
      remove.setAttribute('aria-label', 'Elimina screenshot');
      remove.addEventListener('click', (event) => {
        event.stopPropagation();
        deleteScreenshot(index);
      });
      row.appendChild(label);
      row.appendChild(url);
      row.appendChild(status);
      row.appendChild(remove);
      if (shot.ok && shot.viewerUrl) {
        row.setAttribute('data-external', shot.viewerUrl);
        row.classList.add('fetch-link');
      }
      ui.screensList.appendChild(row);
    });
  }

  // Persiste gli screenshot correnti su image_data.json per il ripristino job.
  function persistScreenshotsData() {
    const settings = loadSettings();
    const jobDir = buildTrackerOutputDir(settings, getJobFileTitle());
    if (!jobDir) {
      return;
    }
    const sep = jobDir.includes('\\') ? '\\' : '/';
    const screensJson = JSON.stringify({ screenshots: state.screenshots, meta: state.screenshotsMeta });
    try { window.api?.saveFileDirect({ filePath: `${jobDir}${sep}image_data.json`, content: screensJson }); } catch {}
  }

  function updateScreensHintCount() {
    if (!ui.screensHint) {
      return;
    }
    if (!state.screenshots.length) {
      ui.screensHint.textContent = '';
      return;
    }
    const okCount = state.screenshots.filter((s) => s.ok).length;
    ui.screensHint.textContent = `Screenshot disponibili: ${okCount}/${state.screenshots.length}`;
  }

  function deleteScreenshot(index) {
    if (index < 0 || index >= state.screenshots.length) {
      return;
    }
    const [removed] = state.screenshots.splice(index, 1);
    const localPath = String(removed?.filePath || '').trim();
    if (localPath) {
      window.api.deleteFile(localPath).catch(() => {});
    }
    renderScreensList();
    refreshUploadDescription();
    updateScreensHintCount();
    persistScreenshotsData();
  }

  // Rete di sicurezza: risolve con errore se una chiamata IPC non risponde.
  function withTimeout(promise, ms, label) {
    return Promise.race([
      promise,
      new Promise((resolve) => setTimeout(() => resolve({ ok: false, error: `Timeout ${label} (${ms / 1000}s). Riprova o riavvia l'app.` }), ms))
    ]);
  }

  function formatHms(totalSeconds) {
    const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(h)}:${pad(m)}:${pad(s)}`;
  }

  function updateManualTimeLabel() {
    if (!ui.manualCaptureTime || !ui.manualCaptureSlider) {
      return;
    }
    const current = Number(ui.manualCaptureSlider.value) || 0;
    const total = manualProbe?.duration || 0;
    ui.manualCaptureTime.textContent = `${formatHms(current)} / ${formatHms(total)}`;
  }

  async function toggleManualCapture() {
    if (!ui.manualCapturePanel) {
      return;
    }
    const willOpen = ui.manualCapturePanel.classList.contains('hidden');
    ui.manualCapturePanel.classList.toggle('hidden', !willOpen);
    if (willOpen) {
      await initManualCapture();
    }
  }

  async function initManualCapture() {
    const settings = loadSettings();
    const form = getFormState();
    const source = resolveScreensSource(form);
    if (!source.videoPath) {
      if (ui.screensHint) ui.screensHint.textContent = 'Nessun file video disponibile per la cattura manuale.';
      return;
    }
    if (!settings.ffmpegPath) {
      if (ui.screensHint) ui.screensHint.textContent = 'FFmpeg non configurato.';
      return;
    }
    // Riusa la sonda esistente se la sorgente non è cambiata.
    if (manualProbe && manualProbePath === source.videoPath) {
      updateManualTimeLabel();
      return;
    }
    if (ui.manualCaptureLoading) ui.manualCaptureLoading.classList.remove('hidden');
    let probe = null;
    try {
      probe = await withTimeout(window.api.probeVideo({
        videoPath: source.videoPath,
        ffmpegPath: settings.ffmpegPath
      }), 40000, 'analisi video');
    } catch (err) {
      probe = { ok: false, error: `Handler non disponibile (riavvia l'app): ${err?.message || err}` };
    }
    if (!probe?.ok) {
      if (ui.manualCaptureLoading) ui.manualCaptureLoading.classList.add('hidden');
      if (ui.screensHint) ui.screensHint.textContent = probe?.error || 'Impossibile analizzare il video.';
      logDebug?.('manual-capture: probe error', { error: probe?.error || 'unknown' });
      return;
    }
    manualProbe = { ...probe, ...source };
    manualProbePath = source.videoPath;
    if (ui.manualCaptureSlider) {
      ui.manualCaptureSlider.min = '0';
      ui.manualCaptureSlider.max = String(Math.max(1, Math.floor(probe.duration)));
      ui.manualCaptureSlider.step = '1';
      ui.manualCaptureSlider.value = String(Math.floor(probe.duration * 0.1));
    }
    updateManualTimeLabel();
    await loadManualPreview(Number(ui.manualCaptureSlider?.value) || 0);
  }

  function scheduleManualPreview(timeSec) {
    if (manualPreviewTimer) {
      clearTimeout(manualPreviewTimer);
    }
    manualPreviewTimer = setTimeout(() => {
      loadManualPreview(timeSec);
    }, 220);
  }

  async function loadManualPreview(timeSec) {
    if (!manualProbe) {
      return;
    }
    const settings = loadSettings();
    if (!settings.ffmpegPath) {
      return;
    }
    const seq = ++manualPreviewSeq;
    if (ui.manualCaptureLoading) {
      ui.manualCaptureLoading.textContent = 'Caricamento frame...';
      ui.manualCaptureLoading.classList.remove('hidden');
    }
    let result = null;
    try {
      result = await withTimeout(window.api.previewFrame({
        videoPath: manualProbe.videoPath,
        ffmpegPath: settings.ffmpegPath,
        timeSec,
        tonemap: manualProbe.isHdr && settings.screenshotTonemap !== false,
        dvProfile5: Boolean(manualProbe.dvProfile5),
        libplacebo: settings.screenshotLibplacebo === true,
        skipFrame: manualProbe.skipFrame || '',
        previewWidth: 720
      }), 40000, 'anteprima frame');
    } catch (err) {
      result = { ok: false, error: `Handler non disponibile (riavvia l'app): ${err?.message || err}` };
    }
    // Ignora risposte obsolete (scrubbing rapido).
    if (seq !== manualPreviewSeq) {
      return;
    }
    if (result?.ok && result.dataUrl && ui.manualCaptureImg) {
      ui.manualCaptureImg.onload = () => {
        if (ui.manualCaptureLoading) ui.manualCaptureLoading.classList.add('hidden');
      };
      ui.manualCaptureImg.onerror = () => {
        if (ui.manualCaptureLoading) {
          ui.manualCaptureLoading.classList.remove('hidden');
          ui.manualCaptureLoading.textContent = 'Immagine non renderizzata.';
        }
      };
      ui.manualCaptureImg.src = result.dataUrl;
    } else {
      const msg = result?.error || 'Anteprima frame non disponibile.';
      console.error('[manual-capture] preview error:', msg);
      logDebug?.('manual-capture: preview error', { timeSec, error: msg });
      // Mostra l'errore dentro il riquadro anteprima invece di lasciarlo nero.
      if (ui.manualCaptureLoading) {
        ui.manualCaptureLoading.classList.remove('hidden');
        ui.manualCaptureLoading.textContent = `Errore anteprima: ${msg}`;
      }
      if (ui.screensHint) ui.screensHint.textContent = msg;
    }
  }

  async function captureManualFrame() {
    if (manualBusy || !manualProbe) {
      return;
    }
    const settings = loadSettings();
    if (!settings.ffmpegPath) {
      return;
    }    const primaryHost = settings.imageHostPrimary || 'imgbb';
    const primaryKey = primaryHost === 'imgbb' ? settings.imgbbKey : settings.ptscreensKey;
    if (!primaryKey) {
      showToast?.('Host immagini non configurato.', 'warning');
      return;
    }
    const timeSec = Number(ui.manualCaptureSlider?.value) || 0;
    manualBusy = true;
    if (ui.manualCaptureShotBtn) ui.manualCaptureShotBtn.disabled = true;
    if (ui.screensHint) ui.screensHint.textContent = `Cattura frame a ${formatHms(timeSec)}...`;
    try {
      const result = await window.api.captureFrame({
        videoPath: manualProbe.videoPath,
        ffmpegPath: settings.ffmpegPath,
        timeSec,
        tonemap: manualProbe.isHdr && settings.screenshotTonemap !== false,
        dvProfile5: Boolean(manualProbe.dvProfile5),
        libplacebo: settings.screenshotLibplacebo === true,
        skipFrame: manualProbe.skipFrame || '',
        seekMode: 'fast',
        scaleWidth: manualProbe.scaledWidth || 0,
        scaleHeight: manualProbe.scaledHeight || 0,
        primaryHost,
        imgbbKey: settings.imgbbKey || '',
        ptscreensKey: settings.ptscreensKey || '',
        screensOutputDir: buildTrackerOutputDir(settings, getJobFileTitle()),
        screensJobTitle: getJobFileTitle()
      });
      if (result?.ok && result.image) {
        state.screenshots.push(result.image);
        if (!state.screenshotsMeta) {
          state.screenshotsMeta = { tonemapped: false };
        }
        renderScreensList();
        refreshUploadDescription();
        updateScreensHintCount();
        persistScreenshotsData();
        showToast?.(`Frame catturato (${formatHms(timeSec)}).`, 'success');
      } else {
        if (ui.screensHint) ui.screensHint.textContent = result?.error || 'Cattura frame non riuscita.';
        showToast?.('Cattura frame non riuscita.', 'error');
      }
    } finally {
      manualBusy = false;
      if (ui.manualCaptureShotBtn) ui.manualCaptureShotBtn.disabled = false;
    }
  }

  function buildScreensBbcode() {
    return buildScreensGridBbcode();
  }

  function setUploadKitCollapsed(sectionId, collapsed) {
    const section = document.getElementById(sectionId);
    if (!section) {
      return;
    }
    section.classList.toggle('collapsed', collapsed);
    section.setAttribute('aria-expanded', String(!collapsed));
  }

  function resetScreensProgress() {
    if (ui.screensProgressRow) {
      ui.screensProgressRow.classList.add('hidden');
    }
    if (ui.screensProgressFill) {
      ui.screensProgressFill.style.width = '0%';
    }
    if (ui.screensProgressText) {
      ui.screensProgressText.textContent = '0%';
    }
    if (ui.screensProgressStage) {
      ui.screensProgressStage.classList.add('hidden');
      ui.screensProgressStage.classList.remove('done');
    }
    if (ui.screensProgressStageText) {
      ui.screensProgressStageText.textContent = 'Preparazione...';
    }
  }

  function setScreensProgress(value) {
    if (!ui.screensProgressRow || !ui.screensProgressFill || !ui.screensProgressText) {
      return;
    }
    const progress = Math.max(0, Math.min(1, Number(value) || 0));
    ui.screensProgressRow.classList.remove('hidden');
    ui.screensProgressFill.style.width = `${Math.round(progress * 100)}%`;
    ui.screensProgressText.textContent = `${Math.round(progress * 100)}%`;
  }

  function setScreensStage(stage, payload = {}) {
    if (!ui.screensProgressStage || !ui.screensProgressStageText) {
      return;
    }
    ui.screensProgressStage.classList.remove('hidden');
    ui.screensProgressStage.classList.remove('done');
    let text = 'Preparazione...';
    if (stage === 'extract') {
      text = `Estrazione frame ${payload.current || 0}/${payload.total || 0}`;
    } else if (stage === 'upload') {
      text = `Upload ${payload.current || 0}/${payload.total || 0}`;
    } else if (stage === 'done') {
      text = 'Completato';
      ui.screensProgressStage.classList.add('done');
    } else if (stage === 'error') {
      text = payload.error ? `Errore: ${payload.error}` : 'Errore durante la generazione.';
    } else if (stage === 'start') {
      text = 'Preparazione...';
    }
    ui.screensProgressStageText.textContent = text;
  }

  // La generazione precedente puo' terminare dopo il cambio sorgente:
  // invalida i callback e sblocca subito il pulsante per il nuovo file.
  function resetScreensForSource() {
    screensGenerationSeq += 1;
    manualDescription = '';
    lockUploadDescription();
    updateDescriptionHint();
    screensBusy = false;
    screensSourcePath = '';
    screensOptions = '|||';
    screensProgressRequestId = '';
    state.screenshots = [];
    state.screenshotsMeta = null;
    if (ui.generateScreensBtn) {
      ui.generateScreensBtn.disabled = false;
    }
    if (ui.screensHint) {
      ui.screensHint.textContent = '';
    }
    resetScreensProgress();
    renderScreensList();
  }

  async function prepareUploadKitStep() {
    if (!state.targetPath) {
      showToast('Scegli prima un file o una cartella.', 'warning');
      return;
    }
    const settings = loadSettings();
    const form = getFormState();
    const useBdInfo = shouldUseBdInfo(form);
    const bdinfoSummary = useBdInfo ? getBdInfoSummaryText() : '';
    if (state.targetPath !== uploadTitleSourcePath) {
      uploadTitleOverride = '';
      uploadTitleSourcePath = state.targetPath;
      lastUploadDownloadUrl = '';
      lastTrackerTorrentPath = '';
      // Mantieni gli screenshot già generati in background per questa stessa sorgente.
      if (screensSourcePath !== state.targetPath) {
        state.screenshots = [];
        state.screenshotsMeta = null;
      }
      // Reset del selettore frame manuale per la nuova sorgente.
      manualProbe = null;
      manualProbePath = '';
      if (ui.manualCapturePanel) {
        ui.manualCapturePanel.classList.add('hidden');
      }
      if (ui.manualCaptureImg) {
        ui.manualCaptureImg.removeAttribute('src');
      }
    }
    // Popup repack solo per stagioni TV/anime (chiedi solo alla prima apertura per ogni cartella)
    const isTvSeasonDir = state.kind === 'dir' && (form.type === 'tv-season' || form.type === 'anime-season');
    if (!isTvSeasonDir) {
      isSeasonRepack = false;
      repackFolderName = '';
    }
    if (isTvSeasonDir && state.targetPath !== repackAskedForPath) {
      repackAskedForPath = state.targetPath;
      isSeasonRepack = false;
      repackFolderName = '';
      const confirmed = await openConfirmModal(
        '<div class="confirm-intro">Questa stagione è un <strong>RE-PACK</strong> di episodi già caricati singolarmente?</div>' +
        '<div style="margin-top:8px;font-size:12px;opacity:0.75;">Se sì, verrà aggiunta una nota nelle Release Notes per guidare gli utenti nel re-seed senza dover riscaricare.</div>',
        {
          html: true,
          title: 'Controllo RE-PACK',
          centerTitle: true,
          okLabel: 'Si',
          cancelLabel: 'No e procedi'
        }
      );
      if (confirmed) {
        isSeasonRepack = true;
        repackFolderName = getPathBaseName(state.targetPath) || '';
      }
    }
    const { title, fallback, baseTitle, overridden } = buildUploadTitle();
    uploadTitleBase = baseTitle || '';
    uploadTitleFallback = fallback;
    if (ui.uploadTitleInput) {
      ui.uploadTitleInput.value = title || '-';
      ui.uploadTitleInput.readOnly = true;
      ui.uploadTitleInput.dataset.editing = 'false';
      ui.uploadTitleInput.classList.remove('editing');
    }
    if (ui.editUploadTitleBtn) {
      ui.editUploadTitleBtn.classList.remove('editing');
      ui.editUploadTitleBtn.setAttribute('aria-label', 'Modifica titolo upload');
      ui.editUploadTitleBtn.title = 'Modifica titolo';
    }
    updateUploadTitleHint(fallback, overridden);

    const ids = buildUploadIds();
    renderUploadIds(ids);
    uploadIdsText = ids.length
      ? ids.map((item) => `${item.label}: ${item.value}`).join('\n')
      : '';

    if (ui.uploadMiSection) {
      const titleNode = ui.uploadMiSection.querySelector('.section-header h3');
      if (titleNode) {
        titleNode.textContent = useBdInfo ? 'BDInfo' : 'MediaInfo';
      }
    }
    if (ui.uploadMiShortBtn) {
      ui.uploadMiShortBtn.classList.toggle('hidden', useBdInfo);
    }
    if (ui.uploadMiFullBtn) {
      ui.uploadMiFullBtn.classList.toggle('hidden', useBdInfo);
    }
    uploadMiMode = 'full';
    uploadMiCopyLabel = useBdInfo ? 'BDInfo copiato.' : 'MediaInfo copiato.';
    if (useBdInfo) {
      uploadMiShortCache = bdinfoSummary || 'BDInfo non disponibile.';
      uploadMiFullCache = uploadMiShortCache;
      if (ui.uploadMiText) {
        ui.uploadMiText.textContent = uploadMiFullCache || '-';
      }
    } else {
      uploadMiShortCache = buildMediaInfoShort();
      uploadMiFullCache = 'Caricamento...';
      if (ui.uploadMiFullBtn) {
        ui.uploadMiFullBtn.classList.add('active');
      }
      if (ui.uploadMiShortBtn) {
        ui.uploadMiShortBtn.classList.remove('active');
      }
      if (ui.uploadMiText) {
        ui.uploadMiText.textContent = uploadMiFullCache || '-';
      }
      if (state.mainVideo) {
        const result = await window.api.getMediaInfoText(state.mainVideo);
        uploadMiFullCache = result?.text || result?.error || 'Nessun output disponibile.';
        if (uploadMiMode === 'full' && ui.uploadMiText) {
          ui.uploadMiText.textContent = uploadMiFullCache;
        }
      }
    }

    renderUploadWarnings(buildUploadWarnings(form, settings));
    updateFfmpegHint(settings);
    // Riaperta mentre gli screenshot sono in corso: l'avanzamento resta.
    if (!screensBusy) {
      ui.screensHint.textContent = settings.ffmpegPath
        ? ''
        : 'FFmpeg non configurato.';
      resetScreensProgress();
    }
    await restoreJobStateIfNeeded();
    renderScreensList();
    if (state.screenshots.length && !screensBusy) {
      const okCount = state.screenshots.filter((s) => s.ok).length;
      ui.screensHint.textContent = `Screenshot ripristinati: ${okCount}/${state.screenshots.length}`;
    }

    refreshUploadDescription();

    if (ui.uploadEncodeExtrasSection) {
      ui.uploadEncodeExtrasSection.classList.toggle('hidden', !isEncodeRelease(form));
    }

    setUploadKitCollapsed('uploadMiSection', true);
    setUploadKitCollapsed('uploadDescSection', true);
    return true;
  }

  async function restoreJobStateIfNeeded() {
    if (!state.targetPath) return;
    const requestedPath = state.targetPath;
    const requestedSeq = screensGenerationSeq;
    const isCurrentSource = () => state.targetPath === requestedPath && screensGenerationSeq === requestedSeq;
    const settings = loadSettings();
    const jobDir = buildTrackerOutputDir(settings, getJobFileTitle());
    if (!jobDir) return;
    const sep = jobDir.includes('\\') ? '\\' : '/';
    const fileTitle = getJobFileTitle() || 'job';

    // Ripristina .torrent dalla cartella job
    if (!state.lastTorrentPath) {
      const { torrentPath } = await window.api.findTorrent({ dir: jobDir, targetPath: requestedPath });
      if (!isCurrentSource()) return;
      if (torrentPath) {
        state.lastTorrentPath = torrentPath;
        logDebug?.('restoreJobState: torrent ripristinato', state.lastTorrentPath);
      }
    }

    // Ripristina screenshots dal JSON salvato
    if (!state.screenshots.length) {
      const jsonPath = `${jobDir}${sep}image_data.json`;
      const res = await window.api?.readFileText?.(jsonPath).catch(() => null);
      if (!isCurrentSource()) return;
      if (res?.ok && res.content) {
        try {
          const saved = JSON.parse(res.content);
          if (Array.isArray(saved?.screenshots) && saved.screenshots.length) {
            state.screenshots = saved.screenshots;
            state.screenshotsMeta = saved.meta || null;
            screensSourcePath = state.targetPath || '';
            logDebug?.('restoreJobState: screenshots ripristinati', state.screenshots.length);
          }
        } catch {}
      }
    }
  }

  function buildDebugFileContent(buffer, jobTitle) {
    const now = new Date();
    const bar  = '═'.repeat(64);
    const thin = '─'.repeat(64);
    const dateStr = now.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric' });
    const timeStr = now.toLocaleTimeString('it-IT');
    const header = [
      bar,
      '  SHRI-Tools  ·  Debug Log',
      `  Job   : ${jobTitle || 'n/a'}`,
      `  Data  : ${dateStr}  ${timeStr}`,
      bar,
      ''
    ].join('\n');

    const SECTION_LABELS = {
      screens:         '[ SCREENSHOTS ]',
      unit3d:          '[ UPLOAD UNIT3D ]',
      restoreJobState: '[ RIPRISTINO JOB ]',
      transmission:    '[ TORRENT CLIENT — Transmission ]',
      qbit:            '[ TORRENT CLIENT — qBittorrent ]',
      services:        '[ SERVIZI ]'
    };

    function detectSection(line) {
      // "[HH:MM:SS] [screens:init] ..."
      const m1 = line.match(/^\[\d{2}:\d{2}:\d{2}\] \[(\w+):/);
      if (m1) return m1[1];
      // "[HH:MM:SS] unit3d upload ..."
      const m2 = line.match(/^\[\d{2}:\d{2}:\d{2}\] (\w+)[\s:]/);
      if (m2) return m2[1];
      return '';
    }

    // Parses "key=value key2=value2 ..." respecting quoted strings and [...] arrays.
    function parseKvPairs(kvStr) {
      const pairs = [];
      let cur = '';
      let depth = 0;
      let inQuote = false;
      for (const ch of kvStr) {
        if (ch === '"' && depth === 0) { inQuote = !inQuote; cur += ch; continue; }
        if (!inQuote && ch === '[') { depth++; cur += ch; continue; }
        if (!inQuote && ch === ']') { depth--; cur += ch; continue; }
        if (!inQuote && depth === 0 && ch === ' ') {
          if (cur) { pairs.push(cur); cur = ''; }
          continue;
        }
        cur += ch;
      }
      if (cur) pairs.push(cur);
      return pairs;
    }

    let prevSection = '';
    const out = [];

    for (const rawLine of buffer) {
      const section = detectSection(rawLine);

      // Section header on change
      if (section && section !== prevSection) {
        if (out.length) out.push('');
        const label = SECTION_LABELS[section];
        if (label) {
          out.push(thin);
          out.push(`  ${label}`);
          out.push(thin);
        }
        prevSection = section;
      }

      // Try to find and pretty-print a trailing JSON object or array.
      // Find the last occurrence of ' {' or ' [' that starts valid JSON.
      const jsonMatch = rawLine.match(/^(.+?) (\{[\s\S]*\}|\[[\s\S]*\])$/);
      if (jsonMatch) {
        try {
          const parsed = JSON.parse(jsonMatch[2]);
          const pretty = JSON.stringify(parsed, null, 2);
          out.push(jsonMatch[1]);
          for (const jLine of pretty.split('\n')) {
            out.push(`    ${jLine}`);
          }
          continue;
        } catch { /* not JSON – fall through */ }
      }

      // For [screens:tag] lines with many key=value pairs, indent each pair.
      const kvLineMatch = rawLine.match(/^(\[\d{2}:\d{2}:\d{2}\] \[\w+(?::\w+)+\]) (.+)$/);
      if (kvLineMatch) {
        const linePrefix = kvLineMatch[1];
        const pairs = parseKvPairs(kvLineMatch[2]);
        if (pairs.length > 3) {
          out.push(linePrefix);
          for (const pair of pairs) {
            out.push(`    ${pair}`);
          }
          continue;
        }
      }

      out.push(rawLine);
    }

    return header + out.join('\n');
  }

  // Risolve il file video sorgente e lo skipFrame per gli screenshot,
  // gestendo il caso Full Disc (playlist BDInfo più lunga). Riusato da
  // generazione automatica e cattura manuale.
  function resolveScreensSource(form) {
    let videoPath = state.mainVideo || state.videoFiles[0] || '';
    let skipFrame = '';
    if (/\.ifo$/i.test(videoPath)) {
      videoPath = pickDvdVob(state.videoFiles, videoPath) || videoPath;
    }
    const seekMode = 'fast';
    if (isFullDisc(form) && state.bdInfoRaw) {
      const files = parseBdInfoFiles(state.bdInfoRaw, state.bdInfoSelectedPlaylist);
      if (files.length) {
        const hasDuration = files.some((item) => item.seconds > 0);
        const longest = files
          .slice()
          .sort((a, b) => {
            if (hasDuration) {
              return (b.seconds || 0) - (a.seconds || 0);
            }
            return (b.size || 0) - (a.size || 0);
          })[0];
        const candidate = findStreamFile(state.videoFiles, longest.file);
        if (candidate) {
          videoPath = candidate;
          logDebug('screens: source', {
            mode: 'bdinfo',
            file: longest.file,
            length: longest.length || '',
            seconds: longest.seconds || 0,
            size: longest.size || 0,
            playlist: state.bdInfoSelectedPlaylist || '',
            path: candidate
          });
        }
      }
      skipFrame = detectBdInfoSkipFrame(state.bdInfoRaw);
    }
    return { videoPath, skipFrame, seekMode };
  }

  async function runScreenshots(options = {}) {
    const { auto = false } = options;
    if (screensBusy) {
      return;
    }
    const settings = loadSettings();
    const form = getFormState();
    const source = resolveScreensSource(form);
    const videoPath = source.videoPath;
    if (!videoPath) {
      if (!auto) {
        ui.screensHint.textContent = 'Nessun file video disponibile.';
      }
      return;
    }
    if (!settings.ffmpegPath) {
      if (auto) {
        showToast?.('FFmpeg non configurato: screenshot automatici non generati.', 'warning');
      } else {
        ui.screensHint.textContent = 'FFmpeg non configurato.';
      }
      return;
    }
    if (auto) {
      const primaryHost = settings.imageHostPrimary || 'imgbb';
      const primaryKey = primaryHost === 'imgbb' ? settings.imgbbKey : settings.ptscreensKey;
      if (!primaryKey) {
        showToast?.('Host immagini non configurato: screenshot automatici non generati.', 'warning');
        return;
      }
    }

    screensBusy = true;
    onChecksChange?.();
    const runSeq = ++screensGenerationSeq;
    const runSourcePath = state.targetPath;
    const isCurrentRun = () => runSeq === screensGenerationSeq && runSourcePath === state.targetPath;
    try {
      if (ui.generateScreensBtn) {
        ui.generateScreensBtn.disabled = true;
      }
      screensProgressRequestId = `${Date.now()}-${runSeq}`;
      resetScreensProgress();
      setScreensProgress(0);
      setScreensStage('start');
      ui.screensHint.textContent = 'Generazione screenshot in corso...';
      showToast?.('Generazione screenshot iniziata...', 'info');
      const skipFrame = source.skipFrame;
      const seekMode = source.seekMode;

      const payload = {
        videoPath,
        ffmpegPath: settings.ffmpegPath,
        count: settings.screenshotsCount >= MIN_SCREENSHOTS ? settings.screenshotsCount : 6,
        tonemap: settings.screenshotTonemap !== false,
        libplacebo: settings.screenshotLibplacebo === true,
        frames: uploadOptions.value('frames'),
        menusDir: uploadOptions.value('menusDir'),
        primaryHost: settings.imageHostPrimary || 'imgbb',
        fallbackHost: settings.imageHostFallback || 'ptscreens',
        imgbbKey: settings.imgbbKey || '',
        ptscreensKey: settings.ptscreensKey || '',
        requestId: screensProgressRequestId,
        category: form.type || 'Movie',
        seekMode,
        skipFrame,
        screensOutputDir: buildTrackerOutputDir(settings, getJobFileTitle()),
        screensJobTitle: getJobFileTitle()
      };
      const usedOptions = getScreensOptions();
      const result = await window.api.generateScreenshots(payload);
      if (!isCurrentRun()) return;
      if (result?.ok) {
        screensOptions = usedOptions;
        state.screenshots = result.images || [];
        state.screenshotsMeta = { tonemapped: Boolean(result.tonemapped) };
        screensSourcePath = state.targetPath || '';

        // Offer fallback host if any upload failed and fallback is configured.
        const failedCount = state.screenshots.filter((s) => !s.ok).length;
        const fallbackHost = settings.imageHostFallback;
        const fallbackKey = fallbackHost === 'imgbb' ? settings.imgbbKey : settings.ptscreensKey;
        if (!auto && failedCount > 0 && fallbackHost && fallbackKey && fallbackHost !== (settings.imageHostPrimary || 'imgbb')) {
          const primaryLabel = (settings.imageHostPrimary || 'imgbb').toUpperCase();
          const fallbackLabel = fallbackHost.toUpperCase();
          const switchConfirmed = await openConfirmModal(
            `${failedCount} screenshot non caricati su ${primaryLabel}.\nVuoi caricare tutti gli screenshot su ${fallbackLabel}?`,
            { html: false }
          );
          if (!isCurrentRun()) return;
          if (switchConfirmed) {
            setScreensStage('uploading');
            const reuploadResult = await window.api.reuploadScreenshots({
              images: state.screenshots,
              host: fallbackHost,
              imgbbKey: settings.imgbbKey || '',
              ptscreensKey: settings.ptscreensKey || ''
            });
            if (!isCurrentRun()) return;
            if (reuploadResult?.images?.length) {
              state.screenshots = reuploadResult.images;
              logDebug?.('screens: reupload result', {
                host: fallbackHost,
                ok: reuploadResult.images.filter((s) => s.ok).length,
                total: reuploadResult.images.length
              });
            }
          }
        }

        const okImages = state.screenshots.filter((s) => s.ok);
        logDebug?.('screens: result', {
          total: state.screenshots.length,
          ok: okImages.length,
          tonemapped: result.tonemapped || false,
          images: state.screenshots.map((s, i) => ({
            n: i + 1,
            ok: s.ok,
            host: s.host || '',
            url: s.displayUrl || s.rawUrl || '',
            error: s.error || ''
          }))
        });
        ui.screensHint.textContent = `Screenshot caricati: ${okImages.length}/${state.screenshots.length}`;
        const failedShot = state.screenshots.find((s) => !s.ok);
        showToast?.(
          failedShot
            ? `Screenshot caricati solo in parte: ${okImages.length}/${state.screenshots.length}. ${failedShot.error || ''}`
            : `Generazione screenshot completata: ${okImages.length}/${state.screenshots.length}`,
          failedShot ? 'warning' : 'success'
        );
        refreshUploadDescription();
        setScreensProgress(1);
        setScreensStage('done');
        // auto-save log nella cartella job
        const settingsForLog = loadSettings();
        const jobDirLog = buildTrackerOutputDir(settingsForLog, getJobFileTitle());
        if (jobDirLog && debugState.buffer.length) {
          const safeTitleLog = getJobFileTitle();
          const sepLog = jobDirLog.includes('\\') ? '\\' : '/';
          const debugContent = buildDebugFileContent(debugState.buffer, safeTitleLog);
          try { await window.api?.saveFileDirect({ filePath: `${jobDirLog}${sepLog}DEBUG.txt`, content: debugContent }); } catch {}
        }
        if (!isCurrentRun()) return;
        // salva metadata screenshots per ripristino automatico
        if (jobDirLog && state.screenshots.length) {
          const sepScreens = jobDirLog.includes('\\') ? '\\' : '/';
          const screensJson = JSON.stringify({ screenshots: state.screenshots, meta: state.screenshotsMeta });
          try { await window.api?.saveFileDirect({ filePath: `${jobDirLog}${sepScreens}image_data.json`, content: screensJson }); } catch {}
        }
      } else {
        logDebug?.('screens: error', { error: result?.error || 'unknown' });
        ui.screensHint.textContent = result?.error || 'Errore durante la generazione.';
        setScreensStage('error', { error: result?.error });
        showToast?.(`Screenshot non riusciti: ${result?.error || 'errore sconosciuto'}`, 'error');
      }
      if (!isCurrentRun()) return;
      renderScreensList();
    } catch (err) {
      if (isCurrentRun()) {
        logDebug?.('screens: exception', { error: err?.message || String(err) });
        ui.screensHint.textContent = err?.message || 'Errore durante la generazione.';
        setScreensStage('error', { error: err?.message || String(err) });
        showToast?.('Errore durante la generazione degli screenshot.', 'error');
      }
    } finally {
      // Una richiesta vecchia non deve sbloccare una generazione successiva. Il
      // percorso non conta: può cambiare per una rinomina mentre si genera.
      if (runSeq === screensGenerationSeq) {
        screensBusy = false;
        screensProgressRequestId = '';
        onChecksChange?.();
        if (ui.generateScreensBtn) {
          ui.generateScreensBtn.disabled = false;
        }
      }
    }
  }

  async function generateScreenshots() {
    if (screensBusy) {
      showToast?.('Generazione screenshot già in corso...', 'info');
      return;
    }
    const okCount = state.screenshots.filter((s) => s.ok).length;
    if (okCount > 0) {
      const regenerate = await openConfirmModal(
        `Sono già disponibili ${okCount} screenshot generati per questo file.\nVuoi rigenerarli da capo?`,
        { html: false, okLabel: 'Rigenera', cancelLabel: 'Mantieni' }
      );
      if (!regenerate) {
        renderScreensList();
        refreshUploadDescription();
        if (ui.screensHint) {
          ui.screensHint.textContent = `Screenshot disponibili: ${okCount}/${state.screenshots.length}`;
        }
        setScreensProgress(1);
        setScreensStage('done');
        return;
      }
    }
    await runScreenshots({ auto: false });
  }

  const getScreensOptions = () => ['screens', 'frames', 'imageHost', 'menusDir'].map((id) => uploadOptions.value(id)).join('|');

  // Gli screenshot già pronti non si rifanno da soli: sono già caricati sull'host.
  function warnOutdatedScreens() {
    if (getScreensOptions() !== screensOptions) {
      showToast('Screenshot già pronti: per applicare le nuove opzioni premi "Genera & Carica".', 'warning');
    }
  }

  async function autoGenerateScreens() {
    if (screensBusy) {
      return;
    }
    if (state.screenshots && state.screenshots.some((s) => s.ok)) {
      warnOutdatedScreens();
      return;
    }
    // Riusa gli screenshot già generati in un workflow precedente (image_data.json).
    const sourcePath = state.targetPath;
    const sourceSeq = screensGenerationSeq;
    await restoreJobStateIfNeeded();
    if (state.targetPath !== sourcePath || screensGenerationSeq !== sourceSeq) return;
    if (state.screenshots && state.screenshots.some((s) => s.ok)) {
      renderScreensList();
      refreshUploadDescription();
      updateScreensHintCount();
      warnOutdatedScreens();
      logDebug?.('screens: riuso screenshot esistenti', { count: state.screenshots.length });
      return;
    }
    logDebug?.('screens: auto-generazione avviata', { targetPath: state.targetPath });
    await runScreenshots({ auto: true });
  }

  function getContentChecks() {
    return {
      screensBusy,
      screensReady: state.screenshots.filter((shot) => shot.ok && shot.displayUrl).length,
      screensBlocker: getScreenshotsBlocker(state.screenshots, screensBusy),
      descriptionManual: Boolean(manualDescription),
      descriptionBlocker: manualDescription ? getDescriptionBlocker(manualDescription, state.screenshots) : ''
    };
  }

  function updateDescriptionHint() {
    ui.uploadDescHint?.classList.toggle('hidden', !manualDescription);
  }

  function lockUploadDescription() {
    if (!ui.uploadDescText) {
      return;
    }
    ui.uploadDescText.setAttribute('readonly', '');
    ui.uploadDescText.dataset.editing = 'false';
    ui.editUploadDescBtn?.classList.remove('editing');
    ui.editUploadDescBtn?.setAttribute('aria-label', 'Modifica BBCode');
    if (ui.editUploadDescBtn) {
      ui.editUploadDescBtn.title = 'Modifica BBCode';
    }
  }

  function refreshUploadDescription() {
    if (!ui.uploadDescText) {
      return;
    }
    if (ui.uploadDescText.dataset.editing === 'true') {
      return;
    }
    onChecksChange?.();
    const content = manualDescription || buildUploadDescription(getFormState());
    ui.uploadDescText.value = content || '-';
    updateDescriptionHint();
    const settings = loadSettings();
    const jobDir = buildTrackerOutputDir(settings, getJobFileTitle());
    if (jobDir && content && content !== '-') {
      const sep = jobDir.includes('\\') ? '\\' : '/';
      try { window.api?.saveFileDirect({ filePath: `${jobDir}${sep}[SHRI]DESCRIPTION.txt`, content }); } catch {}
    }
  }

  function initUploadKitEvents() {
    if (ui.uploadToUnit3dBtn) {
      ui.uploadToUnit3dBtn.addEventListener('click', submitUnit3dUpload);
    }

    if (ui.copyUploadTitleBtn) {
      ui.copyUploadTitleBtn.addEventListener('click', () => {
        copyToClipboard(ui.uploadTitleInput?.value || '', 'Titolo copiato.');
      });
    }

    if (ui.editUploadTitleBtn && ui.uploadTitleInput) {
      ui.editUploadTitleBtn.addEventListener('click', () => {
        const isEditing = ui.uploadTitleInput.dataset.editing === 'true';
        if (!isEditing) {
          ui.uploadTitleInput.readOnly = false;
          ui.uploadTitleInput.dataset.editing = 'true';
          ui.uploadTitleInput.classList.add('editing');
          ui.editUploadTitleBtn.classList.add('editing');
          ui.editUploadTitleBtn.setAttribute('aria-label', 'Blocca titolo upload');
          ui.editUploadTitleBtn.title = 'Blocca titolo';
          ui.uploadTitleInput.focus();
          ui.uploadTitleInput.select();
          return;
        }
        ui.uploadTitleInput.readOnly = true;
        ui.uploadTitleInput.dataset.editing = 'false';
        ui.uploadTitleInput.classList.remove('editing');
        ui.editUploadTitleBtn.classList.remove('editing');
        ui.editUploadTitleBtn.setAttribute('aria-label', 'Modifica titolo upload');
        ui.editUploadTitleBtn.title = 'Modifica titolo';
        syncUploadTitleOverride(ui.uploadTitleInput.value);
        onUploadTitleChange?.();
      });
    }

    if (ui.uploadTitleInput) {
      ui.uploadTitleInput.addEventListener('input', () => {
        if (ui.uploadTitleInput.readOnly) {
          return;
        }
        syncUploadTitleOverride(ui.uploadTitleInput.value);
        onUploadTitleChange?.();
      });
    }

    if (ui.copyUploadIdsBtn) {
      ui.copyUploadIdsBtn.addEventListener('click', () => {
        if (!uploadIdsText) {
          showToast?.('Nessun ID disponibile.', 'warning');
          return;
        }
        copyToClipboard(uploadIdsText, 'ID copiati.');
      });
    }

    if (ui.uploadMiShortBtn) {
      ui.uploadMiShortBtn.addEventListener('click', () => {
        uploadMiMode = 'short';
        ui.uploadMiShortBtn.classList.add('active');
        ui.uploadMiFullBtn.classList.remove('active');
        ui.uploadMiText.textContent = uploadMiShortCache || '-';
      });
    }
    if (ui.uploadMiFullBtn) {
      ui.uploadMiFullBtn.addEventListener('click', () => {
        uploadMiMode = 'full';
        ui.uploadMiFullBtn.classList.add('active');
        ui.uploadMiShortBtn.classList.remove('active');
        ui.uploadMiText.textContent = uploadMiFullCache || '-';
      });
    }
    if (ui.copyUploadMiBtn) {
      ui.copyUploadMiBtn.addEventListener('click', () => {
        const text = uploadMiMode === 'full' ? uploadMiFullCache : uploadMiShortCache;
        copyToClipboard(text, uploadMiCopyLabel);
      });
    }

    if (ui.copyUploadDescBtn) {
      ui.copyUploadDescBtn.addEventListener('click', () => {
        copyToClipboard(ui.uploadDescText.value, 'Descrizione copiata.');
      });
    }
    if (ui.editUploadDescBtn && ui.uploadDescText) {
      ui.editUploadDescBtn.addEventListener('click', () => {
        const isEditing = ui.uploadDescText.dataset.editing === 'true';
        if (!isEditing) {
          ui.uploadDescText.removeAttribute('readonly');
          ui.uploadDescText.dataset.editing = 'true';
          ui.editUploadDescBtn.classList.add('editing');
          ui.editUploadDescBtn.setAttribute('aria-label', 'Blocca BBCode');
          ui.editUploadDescBtn.title = 'Blocca BBCode';
          ui.uploadDescText.focus();
        } else {
          lockUploadDescription();
          refreshUploadDescription();
        }
      });
      ui.uploadDescText.addEventListener('input', () => {
        manualDescription = ui.uploadDescText.value.trim() ? ui.uploadDescText.value : '';
        updateDescriptionHint();
      });
    }
    if (ui.uploadReleaseNotesInput) {
      ui.uploadReleaseNotesInput.addEventListener('input', () => {
        refreshUploadDescription();
      });
    }
    [
      ui.uploadIncludeSourceToggle,
      ui.uploadSourceInput,
      ui.uploadIncludeComparisonToggle,
      ui.uploadComparisonInput,
      ui.uploadIncludeEncodeLogToggle,
      ui.uploadEncodeLogInput
    ].forEach((el) => {
      if (!el) {
        return;
      }
      const evt = el.type === 'checkbox' ? 'change' : 'input';
      el.addEventListener(evt, () => {
        refreshUploadDescription();
      });
    });
    if (ui.previewUploadDescBtn) {
      ui.previewUploadDescBtn.addEventListener('click', () => {
        if (!ui.bbcodePreviewModal || !ui.bbcodePreviewContent) {
          return;
        }
        ui.bbcodePreviewContent.innerHTML = renderBbcodePreview(ui.uploadDescText.value);
        ui.bbcodePreviewModal.classList.remove('hidden');
      });
    }
    if (ui.bbcodePreviewModal) {
      ui.bbcodePreviewModal.addEventListener('click', (event) => {
        if (event.target?.classList.contains('modal-backdrop')) {
          ui.bbcodePreviewModal.classList.add('hidden');
        }
      });
    }
    if (ui.bbcodePreviewContent) {
      ui.bbcodePreviewContent.addEventListener('click', (event) => {
        const target = event.target;
        if (target?.dataset?.external) {
          window.api.openExternal(target.dataset.external);
        }
      });
    }

    if (ui.saveTrackerTorrentBtn) {
      ui.saveTrackerTorrentBtn.addEventListener('click', saveTrackerTorrent);
    }
    if (ui.sendToClientBtn) {
      ui.sendToClientBtn.addEventListener('click', sendToTorrentClient);
    }
    if (ui.closePostUploadBtn) {
      ui.closePostUploadBtn.addEventListener('click', () => {
        closePostUploadModal();
      });
    }
    if (ui.postUploadTorrentLinkAnchor) {
      ui.postUploadTorrentLinkAnchor.addEventListener('click', (e) => {
        e.preventDefault();
        const url = ui.postUploadTorrentLinkAnchor.dataset.href || '';
        if (url) window.api.openExternal(url);
      });
    }
    if (ui.postUploadModal) {
      ui.postUploadModal.addEventListener('click', (event) => {
        if (event.target?.classList.contains('modal-backdrop')) {
          closePostUploadModal();
        }
      });
    }
    if (ui.generateScreensBtn) {
      ui.generateScreensBtn.addEventListener('click', generateScreenshots);
    }
    if (ui.manualCaptureBtn) {
      ui.manualCaptureBtn.addEventListener('click', () => {
        toggleManualCapture();
      });
    }
    if (ui.manualCaptureSlider) {
      ui.manualCaptureSlider.addEventListener('input', () => {
        updateManualTimeLabel();
        scheduleManualPreview(Number(ui.manualCaptureSlider.value) || 0);
      });
    }
    if (ui.manualCaptureShotBtn) {
      ui.manualCaptureShotBtn.addEventListener('click', () => {
        captureManualFrame();
      });
    }
    if (ui.manualCapturePanel) {
      ui.manualCapturePanel.querySelectorAll('.manual-capture-steps button[data-seek]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (!ui.manualCaptureSlider) {
            return;
          }
          const delta = Number(btn.dataset.seek) || 0;
          const max = Number(ui.manualCaptureSlider.max) || 0;
          const next = Math.max(0, Math.min(max, (Number(ui.manualCaptureSlider.value) || 0) + delta));
          ui.manualCaptureSlider.value = String(next);
          updateManualTimeLabel();
          scheduleManualPreview(next);
        });
      });
    }
    if (ui.copyScreensBbcodeBtn) {
      ui.copyScreensBbcodeBtn.addEventListener('click', () => {
        if (!state.screenshots.length) {
          showToast?.('Nessuno screenshot disponibile.', 'warning');
          return;
        }
        const bbcode = buildScreensBbcode();
        if (!bbcode) {
          return;
        }
        copyToClipboard(bbcode, 'BBCode screenshots copiato.');
      });
    }

    if (window.api?.onScreensProgress && !screensProgressUnsub) {
      screensProgressUnsub = window.api.onScreensProgress((data) => {
        if (!data) {
          return;
        }
        if (!screensProgressRequestId || data.requestId !== screensProgressRequestId) {
          return;
        }
        if (data.stage === 'debug' && data.message) {
          logDebug?.(data.message);
        }
        if (typeof data.progress === 'number') {
          setScreensProgress(data.progress);
        }
        if (data.stage) {
          setScreensStage(data.stage, data);
        }
      });
    }

    document.querySelectorAll('.upload-section.collapsible').forEach((section) => {
      const sectionId = section.getAttribute('id');
      if (!sectionId) {
        return;
      }
      setUploadKitCollapsed(sectionId, section.classList.contains('collapsed'));
      section.addEventListener('click', (event) => {
        if (
          event.target?.closest('.section-actions') ||
          event.target?.closest('button') ||
          event.target?.closest('.collapsible-body')
        ) {
          return;
        }
        const isCollapsed = section.classList.contains('collapsed');
        setUploadKitCollapsed(sectionId, !isCollapsed);
      });
    });

    if (ui.closeBbcodePreviewBtn) {
      ui.closeBbcodePreviewBtn.addEventListener('click', () => {
        ui.bbcodePreviewModal?.classList.add('hidden');
      });
    }

  }

  async function saveMediaInfoToJobDir() {
    if (!state.mainVideo) return;
    const settings = loadSettings();
    const jobDir = buildTrackerOutputDir(settings, getJobFileTitle());
    if (!jobDir) return;
    const mi = await ensureUploadMiFullCache();
    if (!mi || mi === 'Caricamento...' || mi === 'Nessun output disponibile.') return;
    const sep = jobDir.includes('\\') ? '\\' : '/';
    try { await window.api?.saveFileDirect({ filePath: `${jobDir}${sep}MEDIAINFO.txt`, content: mi }); } catch {}
  }

  return {
    buildScreensBbcode,
    buildUploadDescription,
    buildUploadWarnings,
    buildUploadTitle,
    generateScreenshots,
    autoGenerateScreens,
    resetScreensForSource,
    initUploadKitEvents,
    getContentChecks,
    getJobDir: (title) => buildTrackerOutputDir(loadSettings(), title),
    prepareUploadKitStep,
    refreshUploadDescription,
    renderScreensList,
    restoreJobStateIfNeeded,
    saveMediaInfoToJobDir,
    showBbcodePreview(content) {
      if (!ui.bbcodePreviewModal || !ui.bbcodePreviewContent) return;
      ui.bbcodePreviewContent.innerHTML = renderBbcodePreview(String(content || ''));
      ui.bbcodePreviewModal.classList.remove('hidden');
    },
    syncUploadTitleOverride,
    resetUploadTitleState() {
      uploadTitleOverride = '';
      uploadTitleBase = '';
      uploadTitleFallback = false;
      uploadTitleSourcePath = '';
    }
  };
}
