// ===== Imports =====
import { ui } from './renderer/dom.js';
import { state, debugState } from './renderer/state.js';
import {
  THEME_STORAGE_KEY,
  DEFAULT_GROUP_TAGS,
  LANG_MAP,
  RULES_SECTIONS
} from './renderer/constants.js';
import {
  normalizeLangTag,
  getAudioTracks,
  getTrackLang,
  getVideoTrack,
  hasNetflixEncode
} from './renderer/media-utils.js';
import {
  detectFormatFromName,
  detectSourceFromName,
  detectFormatFromMediaInfo,
  isDiscStructure,
  isBdmvStructure,
  getBdInfoBlocker,
  getBdInfoCandidates,
  getDvdSource
} from './renderer/parsing-tools.js';
import { createUploadKit } from './renderer/upload-kit.js';
import { createArrTools } from './renderer/arr-tools.js';
import { createScheduledUploads } from './renderer/scheduled-uploads.js';
import { createSettingsSearch } from './renderer/settings-search.js';
import { initNotificationTools } from './renderer/notification-tools.js';
import { createUploadHistory } from './renderer/upload-history.js';
import { createStats } from './renderer/stats.js';
import { createMetadataTools, hasCjkChars } from './renderer/metadata.js';
import { detectNameTags, detectService } from './renderer/name-tags.js';
import { createRenameTools, isUhdRelease } from './renderer/rename.js';
import { getParentPath, getPathBaseName, stripExtension } from './renderer/path-utils.js';
import { createLogger } from './renderer/logger.js';
import { createThemeTools } from './renderer/theme.js';
import { createFeedbackTools } from './renderer/feedback.js';
import { createServiceTagTools } from './renderer/service-tags.js';
import { createSettingsTools } from './renderer/settings-tools.js';
import { createRulesCheckTools } from './renderer/rules-check.js';
import { createFileBrowser } from './renderer/file-browser.js';
import { createRenameFlow } from './renderer/rename-flow.js';
import { createAutoDetectFlow } from './renderer/auto-detect.js';
import { createSceneManager } from './renderer/scene-manager.js';
import { createTrackerAnalysis } from './renderer/tracker-analysis.js';
import { createDupeCheckTools } from './renderer/dupe-check.js';
import { createMkvTagger } from './renderer/mkv-tagger.js';
import { initNavigation, showSettingsPage } from './renderer/navigation.js';
import { createUploadOptions } from './renderer/upload-options.js';
import { compareFields, createTrackerReview, describeKept, getReviewNotes } from './renderer/tracker-review.js';
import { isItalianMediaInfo } from './renderer/mediainfo-english.js';
import { createIdLink } from './renderer/id-link.js';
import { createReleaseCard } from './renderer/release-card.js';
import { pickPath } from './renderer/file-picker.js';
import { getUploadChecks, summarizeUploadChecks } from './renderer/upload-checks.js';

// ===== Module state & runtime flags =====
let currentTorrentRequestId = null;
let settingsSnapshot = '';
let settingsDirty = false;
let torrentGenerator = 'node';
let sourceAskedForPath = '';
let formatAskedForPath = '';
let refreshPreview = async () => {};
let schedulePreview = () => {};
let showMediaInfoReport = async () => {};
let autoDetectFromPath = async () => {};
let fetchMetadataAuto = async () => {};
let updateAutoDetectControls = () => {};
let manualDetectFromInputs = async () => {};
let mkvTagger = null;
const torrentLogLines = [];

// ===== Core services (logger/theme/feedback) =====
const LANGUAGE_CODES_PATTERN = Array.from(new Set([...Object.values(LANG_MAP), 'MULTI']))
  .filter(Boolean)
  .map((value) => String(value).toUpperCase())
  .join('|');
const { logDebug, updateDebugLogView } = createLogger({ debugState, ui });
const { applyTheme, loadTheme, saveTheme } = createThemeTools({
  ui,
  storageKey: THEME_STORAGE_KEY
});
const { showToast, copyToClipboard, openConfirmModal, openChoiceModal, bindConfirmHandlers } =
  createFeedbackTools({ ui });

// ===== UI helper functions =====
function setMediaInfoBadgeVisible(isVisible) {
  ui.mediaInfoBadge.textContent = isBdmvStructure() ? 'Apri BDInfo' : 'Apri MediaInfo';
  ui.mediaInfoBadge.classList.toggle('hidden', !isVisible);
  ui.mediaInfoBadge.classList.toggle('clickable', isVisible);
}

// Ultimo piano calcolato: è quello mostrato nella finestra di rinomina.
let renamePlan = null;

function updateRenameBadge(plan) {
  renamePlan = state.targetPath && state.kind !== 'tracker' ? plan : null;
  const count = renamePlan?.ops?.length || 0;
  const isBlocked = Boolean(renamePlan?.blocked);
  ui.renameBadge.textContent = isBlocked ? '!' : String(count);
  ui.renameBadge.classList.toggle('hidden', !count && !isBlocked);
  ui.applyRenameBtn.disabled = !count || isBlocked;
}

function setHint(target, text) {
  target.textContent = text || '';
}

// Si aggiorna da sola quando cambiano formato, sorgente o risoluzione. A parità
// di questi resta come l'ha messa l'utente.
let uhdFlagKey = '';
function updateUhdFlag() {
  const { format, source, resolution } = getFormState();
  const key = [state.targetPath, format, source, resolution].join('|');
  if (key !== uhdFlagKey) {
    uhdFlagKey = key;
    ui.uhdCheckbox.checked = isUhdRelease({ format, source, resolution });
  }
}

function updateVideoCodecMenu() {
  if (!ui.videoCodecDropdownMenu) {
    return;
  }
  const isRemuxOrDisc = /^(Remux|Full Disc)$/i.test(ui.formatSelect?.value || '');
  ui.videoCodecDropdownMenu
    .querySelectorAll('[data-conditional="avc-remux"]')
    .forEach((option) => option.classList.toggle('hidden', !isRemuxOrDisc));
  if (!isRemuxOrDisc && ui.videoCodecInput?.value === 'AVC') {
    logDebug?.('video codec cleared (menu)', {
      format: ui.formatSelect?.value || '',
      prev: 'AVC'
    });
    ui.videoCodecInput.value = '';
    if (ui.videoCodecSelectBtn) {
      ui.videoCodecSelectBtn.textContent = 'Seleziona codec';
    }
  }
}


function formatMasked(value) {
  const text = String(value || '').trim();
  if (!text) {
    return '';
  }
  if (text.length <= 6) {
    return `${text[0]}***`;
  }
  return `${text.slice(0, 2)}***${text.slice(-3)}`;
}

// Sugli schermi stretti l'elenco dei file si chiude dopo la scelta (web.css).
function setBrowserOpen(isOpen) {
  document.querySelector('.app').classList.toggle('browser-open', isOpen);
  ui.changeSourceBtn.setAttribute('aria-expanded', String(isOpen));
  ui.changeSourceBtn.textContent = isOpen ? 'Annulla' : 'Cambia';
}

function setSelectedPath(pathValue) {
  document.querySelector('.app').dataset.source = pathValue ? state.kind : '';
  if (!ui.selectedPath) {
    return;
  }
  ui.selectedPath.textContent = state.kind === 'tracker' ? '' : getPathBaseName(pathValue || '');
  ui.selectedPath.title = pathValue || '';
  setBrowserOpen(false);
}

function setScanHint(label, value) {
  if (!ui.scanHintLabel || !ui.scanHintValue) {
    setHint(ui.scanHint, label ? `${label} ${value || ''}` : value || '');
    return;
  }
  ui.scanHintLabel.textContent = label || '';
  ui.scanHintLabel.classList.toggle('hidden', !label);
  ui.scanHintValue.textContent = value || '';
  ui.scanHintValue.classList.toggle('hidden', !value);
}

function setAutoFieldState(input, active) {
  if (!input) {
    return;
  }
  const field = input.closest('.field');
  if (!field) {
    return;
  }
  field.classList.toggle('auto-field', Boolean(active));
}

function setFetchBadge(mode, label) {
  ui.fetchBadge.classList.remove('auto', 'manual', 'error', 'hidden');
  if (mode === 'manual') {
    ui.fetchBadge.classList.add('manual');
  } else if (mode === 'error') {
    ui.fetchBadge.classList.add('error');
  } else {
    ui.fetchBadge.classList.add('auto');
  }
  ui.fetchBadge.textContent = label;
}

function resetDropdown(input, trigger, label) {
  if (!input || !trigger) {
    return;
  }
  input.value = '';
  input.dataset.manual = 'false';
  input.dataset.auto = 'false';
  trigger.textContent = label;
  setAutoFieldState(input, false);
}

function resetMetadataInputs() {
  [
    ui.imdbInput,
    ui.tvdbInput,
    ui.malInput,
    ui.titleInput,
    ui.yearInput,
    ui.seasonInput,
    ui.episodeInput,
    ui.episodeTitleInput,
    ui.partInput
  ].forEach((input) => {
    if (!input) {
      return;
    }
    input.value = '';
    input.dataset.manual = 'false';
  });

  if (ui.typeSelect) {
    ui.typeSelect.dataset.manual = 'false';
  }

  if (ui.fetchBadge) {
    ui.fetchBadge.classList.add('hidden');
  }
  setHint(ui.fetchStatus, '');

  resetDropdown(ui.tagInput, ui.tagInputBtn, 'Seleziona tag gruppo');
}

function resetAllInputs(options = {}) {
  state.hasUserEdits = false;
  resetMetadataInputs();

  if (ui.typeSelect) {
    ui.typeSelect.value = 'movie';
    ui.typeSelect.dataset.manual = 'false';
  }
  if (ui.formatSelect) {
    ui.formatSelect.value = '';
    ui.formatSelect.dataset.manual = 'false';
    ui.formatSelect.dataset.auto = 'false';
    if (ui.formatSelectBtn) {
      ui.formatSelectBtn.textContent = 'Seleziona formato';
    }
  }

  if (ui.includeYear) {
    ui.includeYear.checked = true;
    ui.includeYear.dataset.manual = 'false';
  }
  [
    ui.resolutionInput,
    ui.videoCodecInput,
    ui.originalLanguageInput,
    ui.languageTagInput,
    ui.audioCodecInput,
    ui.audioChannelsInput,
    ui.audioMetaInput,
    ui.editionInput,
    ui.regionInput,
    ui.tagInput
  ].forEach((input) => {
    if (!input) {
      return;
    }
    input.value = '';
    input.dataset.manual = 'false';
    input.dataset.auto = 'false';
    setAutoFieldState(input, false);
  });

  [
    ui.uhdCheckbox,
    ui.hdrCheckbox,
    ui.hdr10plusCheckbox,
    ui.dvCheckbox,
    ui.threeDCheckbox,
    ui.hybridCheckbox
  ].forEach((checkbox) => {
    if (checkbox) {
      checkbox.checked = false;
      checkbox.dataset.manual = 'false';
    }
  });

  resetDropdown(ui.serviceInput, ui.serviceInputBtn, 'Seleziona servizio');
  resetDropdown(ui.repackSelect, ui.repackSelectBtn, 'Nessuno');
  resetDropdown(ui.sourceInput, ui.sourceInputBtn, 'Seleziona sorgente');
  resetDropdown(ui.tagInput, ui.tagInputBtn, 'Seleziona tag gruppo');
  resetDropdown(ui.resolutionInput, ui.resolutionSelectBtn, 'Seleziona risoluzione');
  resetDropdown(ui.videoCodecInput, ui.videoCodecSelectBtn, 'Seleziona codec');
  resetDropdown(ui.audioCodecInput, ui.audioCodecSelectBtn, 'Seleziona codec');
  resetDropdown(ui.audioChannelsInput, ui.audioChannelsSelectBtn, 'Seleziona canali');

  if (ui.audioLangHint) {
    ui.audioLangHint.textContent = 'Lingue audio rilevate: -';
  }

  if (ui.renameFileCheckbox) {
    ui.renameFileCheckbox.checked = false;
    ui.renameFileCheckbox.disabled = false;
  }
  if (ui.renameFolderCheckbox) {
    ui.renameFolderCheckbox.checked = false;
    ui.renameFolderCheckbox.disabled = true;
  }
  if (ui.openUploadWizardBtn) {
    ui.openUploadWizardBtn.disabled = false;
  }
  // Non usare il titolo del torrent del job precedente durante Rules Check:
  // getJobFileTitle lo userebbe per ripristinare gli screenshot sbagliati.
  if (ui.torrentNameInput) {
    ui.torrentNameInput.value = '';
    ui.torrentNameInput.dataset.sourcePath = '';
  }

  if (ui.renameHint) {
    setHint(ui.renameHint, '');
  }
  ui.mediaReportSection.classList.add('hidden');
  if (ui.renamePlanList) {
    ui.renamePlanList.innerHTML = '';
  }
  if (ui.warningList) {
    ui.warningList.innerHTML = '';
  }

  if (ui.mediaInfoBadge) {
    setMediaInfoBadgeVisible(false);
  }
  updateRenameBadge(null);
  closeRenameModal();

  // Ripristina lo stato del titolo upload: se era in modifica manuale, lo
  // stato "editing" bloccherebbe l'aggiornamento della preview (regione,
  // tag, ecc.) anche dopo il caricamento di una nuova sorgente.
  if (ui.mainUploadTitleInput) {
    ui.mainUploadTitleInput.readOnly = true;
    ui.mainUploadTitleInput.dataset.editing = 'false';
    ui.mainUploadTitleInput.classList.remove('editing');
  }
  if (ui.editMainUploadTitleBtn) {
    ui.editMainUploadTitleBtn.classList.remove('editing');
    ui.editMainUploadTitleBtn.setAttribute('aria-label', 'Modifica titolo upload');
    ui.editMainUploadTitleBtn.title = 'Modifica titolo';
  }
  uploadKit?.resetUploadTitleState?.();

  updateAutoDetectControls();
  updateVisibility();
  mkvTagger?.reset();
  if (!options.skipPreview) {
    refreshPreview();
  }
}

function resetSource() {
  releaseCard.show('opzioni');
  uploadOptions.resetFile();
  uploadKit?.resetScreensForSource?.();
  dupeCheck.reset();
  fileBrowser.clear();
  state.targetPath = null;
  state.kind = null;
  state.videoFiles = [];
  state.mainVideo = null;
  state.mediaInfo = null;
  state.totalSize = 0;
  state.bdInfoRaw = '';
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
  state.mainExtension = '';
  state.audioLangs = [];
  state.episodeMap = {};
  state.metadata = null;
  state.sceneInfo = null;
  if (ui.sceneIndicator) {
    ui.sceneIndicator.classList.add('hidden');
  }
  state.tagSuggestion = '';
  state.autoDetectRunning = false;
  state.isIdentifying = false;
  state.lastAutoSuggestKey = '';
  formatAskedForPath = '';
  sourceAskedForPath = '';
  state.lastTorrentPath = '';
  state.screenshots = [];
  state.screenshotsMeta = null;
  state.trackerId = '';
  state.trackerName = '';
  state.trackerData = null;
  state.trackerMediaInfoText = '';
  state.trackerMediaInfoReplaced = false;
  state.trackerNeedsReport = false;

  setSelectedPath('');
  setScanHint('', '');
  ui.resetSourceBtn.classList.add('hidden');
  resetAllInputs();
  updateTagOptions(loadSettings());
}

function mapTypeLabel(value) {
  const normalized = String(value || '').toLowerCase();
  if (!normalized) {
    return '';
  }
  if (normalized.includes('anime')) {
    return 'Anime';
  }
  if (normalized.includes('movie')) {
    return 'Film';
  }
  if (normalized.includes('tv') || normalized.includes('anime')) {
    return 'Serie TV';
  }
  return '';
}


function renderFetchStatus(payload, data) {
  const targetLabel = state.kind === 'dir' ? mapTypeLabel(ui.typeSelect.value) : 'File';
  const parts = [];
  const title = data.title || payload.title;
  const year = data.year || payload.year;
  const typeLabel = data?.isAnime
    ? 'Anime'
    : mapTypeLabel(data.type || payload.typeHint || ui.typeSelect.value);
  const formatToken = (value) => {
    if (!value) {
      return '';
    }
    const trimmed = String(value).trim();
    if (!trimmed) {
      return '';
    }
    return /^\d+$/.test(trimmed) ? trimmed.padStart(2, '0') : trimmed;
  };

  if (title) {
    parts.push({ label: 'Titolo', value: title, highlight: true });
  }
  if (year) {
    parts.push({ label: 'Anno', value: year });
  }
  if (typeLabel) {
    parts.push({ label: 'Tipo', value: typeLabel });
  }
  const seasonValue = formatToken(payload.season || ui.seasonInput.value);
  const episodeValue = formatToken(payload.episode || ui.episodeInput.value);
  if (seasonValue) {
    parts.push({ label: 'Stagione', value: seasonValue });
  }
  if (episodeValue) {
    parts.push({ label: 'Episodio', value: episodeValue });
  }
  if (data.originalLanguage) {
    parts.push({ label: 'Lingua originale', value: normalizeLangTag(data.originalLanguage) });
  }
  if (data.tvdbSeriesId) {
    const slug = data.tvdbSeriesSlug;
    const link = slug
      ? `https://thetvdb.com/series/${slug}`
      : `https://thetvdb.com/?tab=series&id=${data.tvdbSeriesId}`;
    parts.push({ label: 'TVDB ID', value: data.tvdbSeriesId, link });
  }

  if (data.imdbId) {
    parts.push({
      label: 'IMDb',
      value: data.imdbId,
      link: `https://www.imdb.com/title/${data.imdbId}/`
    });
  }

  if (data.tmdbId && data.tmdbType) {
    parts.push({
      label: 'TMDb',
      value: data.tmdbId,
      link: `https://www.themoviedb.org/${data.tmdbType}/${data.tmdbId}`
    });
  }
  if (data.malId) {
    parts.push({
      label: 'MAL',
      value: data.malId,
      link: `https://myanimelist.net/anime/${data.malId}`
    });
  }
  ui.fetchStatus.innerHTML = '';
  if (!parts.length) {
    setHint(ui.fetchStatus, `Rilevato ${targetLabel}: Nessun dato rilevato.`);
    return;
  }

  const prefix = document.createElement('span');
  prefix.textContent = `Rilevato ${targetLabel}: `;
  ui.fetchStatus.appendChild(prefix);

  parts.forEach((part, index) => {
    if (index > 0) {
      ui.fetchStatus.appendChild(document.createTextNode(' | '));
    }
    const label = document.createElement('span');
    label.textContent = `${part.label}: `;
    ui.fetchStatus.appendChild(label);

    let valueNode;
    if (part.link) {
      valueNode = createIdLink({ ...part, className: 'id-copy fetch-value' }, copyToClipboard);
    } else {
      const value = document.createElement('span');
      value.textContent = part.value;
      value.classList.add('fetch-value');
      if (part.highlight) {
        value.classList.add('fetch-title');
      }
      valueNode = value;
    }
    ui.fetchStatus.appendChild(valueNode);
  });

  const visibleWarnings = getAutoMatchWarnings(payload, data);
  if (visibleWarnings.length) {
    ui.fetchStatus.appendChild(document.createTextNode(' | '));
    visibleWarnings.forEach((warning, index) => {
      if (index > 0) {
        ui.fetchStatus.appendChild(document.createTextNode(' | '));
      }
      const warningNode = document.createElement('span');
      warningNode.textContent = warning;
      if (/movie not found/i.test(warning)) {
        warningNode.classList.add('fetch-warning');
      }
      ui.fetchStatus.appendChild(warningNode);
    });
  }
}

function getAutoMatchWarnings(payload, data) {
  const warnings = Array.isArray(data?.warnings) ? data.warnings : [];
  if (!warnings.length) {
    return [];
  }
  const hasTitle = Boolean(data?.title);
  const hasIds = Boolean(data?.tmdbId || data?.imdbId || data?.tvdbSeriesId || data?.malId);
  const typeHint = payload?.typeHint || '';
  const isTv = typeHint.startsWith('tv') || typeHint.startsWith('anime');
  const hasEpisodes = Array.isArray(data?.episodes) && data.episodes.length > 0;

  if (!hasTitle && !hasIds) {
    return warnings;
  }
  if (isTv && !hasEpisodes) {
    return warnings;
  }
  return [];
}

function refreshSettingsSnapshot() {
  settingsSnapshot = JSON.stringify(getSettings());
  updateSettingsDirtyFlag();
}

// Le modifiche restano nei campi finché non si salvano, anche cambiando sezione.
function updateSettingsDirtyFlag() {
  settingsDirty = JSON.stringify(getSettings()) !== settingsSnapshot;
  ui.saveSettingsBtn.disabled = !settingsDirty;
  document.querySelector('.rail-link[data-view="impostazioni"]').classList.toggle('has-changes', settingsDirty);
}

// Riempie la finestra Upload: una pagina sola, dal controllo dei nomi all'invio.
async function prepareUploadPage() {
  const sourcePath = state.targetPath;
  updateWizardRulesCheck(getFormState());
  dupeCheck.runWizardDupeCheck({ retry: true });
  prepareTorrentStep();
  refreshUploadChecks();
  await uploadKit.prepareUploadKitStep();
  // Gli screenshot partono qui e non alla selezione del file: FFmpeg lo terrebbe
  // occupato durante la rinomina. Per i Blu-ray il BDInfo c'è già, quindi si sa
  // da quale file prenderli.
  if (state.mainVideo && state.targetPath === sourcePath) {
    uploadKit.autoGenerateScreens().catch((err) => {
      logDebug('screens: auto-generazione fallita', { error: err?.message || String(err) });
    });
  }
}

const CHECK_ICONS = { ok: '✓', warn: '!', missing: '✕', loading: '…' };

function readUploadChecks() {
  return getUploadChecks({
    badNames: ui.uploadWizardModal.querySelectorAll('.wizard-rules-block:not(.hidden) .wizard-rule-badge.bad').length,
    dupes: dupeCheck.getResult(),
    torrentReady: Boolean(state.lastTorrentPath),
    torrentBusy: ui.generateTorrentBtn.disabled,
    ...uploadKit.getContentChecks()
  });
}

function refreshUploadChecks() {
  if (ui.uploadWizardModal.classList.contains('hidden')) {
    return;
  }
  const checks = readUploadChecks();
  ui.uploadChecks.replaceChildren(...checks.map((check) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `upload-check ${check.status}`;
    chip.dataset.target = check.id;
    const icon = document.createElement('span');
    icon.className = 'upload-check-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = CHECK_ICONS[check.status];
    const text = document.createElement('small');
    text.textContent = check.text;
    chip.append(icon, check.label, text);
    return chip;
  }));
  ui.uploadChecksSummary.textContent = summarizeUploadChecks(checks);
}

function showUploadSection(id) {
  ui.uploadWizardModal.querySelector(`[data-check="${id}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

// Se manca la scansione BDInfo lo dice e porta al pulsante per avviarla.
function showBdInfoBlocker() {
  const blocker = getBdInfoBlocker();
  if (blocker) {
    showToast(blocker, 'warning');
    ui.mediaReportSection.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  return Boolean(blocker);
}

function canOpenUploadWizard() {
  if (!state.targetPath) {
    showToast('Carica un file o una cartella per fare l’upload.', 'warning');
    return false;
  }
  if (showBdInfoBlocker()) {
    return false;
  }
  const form = getFormState();
  if (form?.format === 'Full Disc' && !form.region) {
    showToast('Regione obbligatoria per Full Disc: imposta la regione prima di procedere.', 'error');
    ui.regionInput?.focus();
    return false;
  }
  return true;
}

function openUploadWizard() {
  if (!canOpenUploadWizard()) {
    return;
  }
  ui.uploadWizardModal.classList.remove('hidden');
  releaseCard.show('scheda');
  prepareUploadPage();
}

// ===== Finestra di rinomina =====
let continueToWizard = false;
let renameAskedForPath = '';

function openRenameModal({ beforeWizard = false } = {}) {
  continueToWizard = beforeWizard;
  document.getElementById('renameTitle').textContent = beforeWizard ? 'Vuoi rinominare prima dell’upload?' : 'Rinomina';
  ui.applyRenameBtn.textContent = beforeWizard ? 'Rinomina e continua' : 'Rinomina';
  ui.skipRenameBtn.classList.toggle('hidden', !beforeWizard);
  ui.askRenameCheckbox.checked = loadSettings().askRename !== false;
  setHint(ui.renameHint, renameTools.getMissingRenameRequirements(getFormState()).join(' '));
  ui.renameModal.classList.remove('hidden');
}

function closeRenameModal() {
  continueToWizard = false;
  ui.renameModal.classList.add('hidden');
}

// Dopo la creazione del torrent i nomi non si possono più cambiare: si chiede prima.
async function startUploadWizard() {
  if (!canOpenUploadWizard()) {
    return;
  }
  if (loadSettings().askRename !== false && renameAskedForPath !== state.targetPath) {
    await refreshPreview();
    if (renamePlan?.ops?.length || renamePlan?.blocked) {
      openRenameModal({ beforeWizard: true });
      return;
    }
  }
  openUploadWizard();
}

function closeUploadWizard() {
  if (!ui.uploadWizardModal) {
    return;
  }
  ui.uploadWizardModal.classList.add('hidden');
  releaseCard.show('opzioni');
}

function openMediaInfoModal() {
  ui.mediaInfoModal.classList.remove('hidden');
}

function closeMediaInfoModal() {
  ui.mediaInfoModal.classList.add('hidden');
}

function openDebugModal() {
  updateDebugLogView();
  ui.debugModal.classList.remove('hidden');
}

function closeDebugModal() {
  ui.debugModal.classList.add('hidden');
}

function setSecretVisibility(input, button, visible) {
  input.type = visible ? 'text' : 'password';
  button.classList.toggle('active', visible);
  const label = button.getAttribute('aria-label') || 'Mostra chiave';
  button.setAttribute('aria-label', visible ? label.replace('Mostra', 'Nascondi') : label.replace('Nascondi', 'Mostra'));
  button.setAttribute('aria-pressed', visible ? 'true' : 'false');
}

function setKeyVerifyState(button, state, message) {
  button.classList.remove('success', 'error', 'loading');
  if (state) {
    button.classList.add(state);
  }
  if (message) {
    button.title = message;
  } else {
    button.removeAttribute('title');
  }
}

async function verifyApiKey(button) {
  const service = button.dataset.service;
  const inputId = button.dataset.input;
  const baseId = button.dataset.base;
  const input = document.getElementById(inputId);
  const apiKey = input ? input.value.trim() : '';
  const baseInput = baseId ? document.getElementById(baseId) : null;
  const baseUrl = baseInput ? baseInput.value.trim() : '';

  if (!apiKey) {
    setKeyVerifyState(button, 'error', 'Inserisci una chiave.');
    return;
  }

  setKeyVerifyState(button, 'loading', 'Verifica in corso...');
  button.disabled = true;
  const result = await window.api.verifyApiKey({ service, apiKey, baseUrl });
  button.disabled = false;

  if (result?.ok) {
    setKeyVerifyState(button, 'success', 'Chiave valida.');
  } else {
    setKeyVerifyState(button, 'error', result?.error || 'Chiave non valida.');
  }
}

function openRulesModal() {
  renderRulesContent();
  ui.rulesModal.classList.remove('hidden');
}

async function updateAppVersionLabel() {
  if (!ui.appVersion || !window.api?.getAppVersion) {
    return;
  }
  const version = await window.api.getAppVersion();
  if (version) {
    ui.appVersion.textContent = `v${version}`;
  }
}

async function checkForAppUpdate() {
  if (!window.api?.checkUpdate) {
    console.warn('[update] window.api.checkUpdate non disponibile');
    return;
  }
  try {
    const result = await window.api.checkUpdate();
    console.log('[update] risultato check:', JSON.stringify(result));
    if (!result?.hasUpdate) return;
    const banner = document.getElementById('updateBanner');
    if (!banner) {
      console.warn('[update] elemento #updateBanner non trovato');
      return;
    }
    const text = document.getElementById('updateBannerText');
    const dlBtn = document.getElementById('updateBannerDownload');
    const dismissBtn = document.getElementById('updateBannerDismiss');
    if (text) text.textContent = `Nuova versione ${result.latestVersion} disponibile`;
    if (dlBtn && result.releaseUrl) {
      dlBtn.addEventListener('click', () => window.api.openExternal(result.releaseUrl));
    }
    if (dismissBtn) {
      dismissBtn.addEventListener('click', () => banner.classList.add('hidden'));
    }
    banner.classList.remove('hidden');
  } catch (err) {
    console.error('[update] errore:', err);
  }
}

function closeRulesModal() {
  ui.rulesModal.classList.add('hidden');
}

function openGroupDefaultsModal() {
  renderGroupDefaults();
  ui.groupDefaultsModal.classList.remove('hidden');
}

function closeGroupDefaultsModal() {
  ui.groupDefaultsModal.classList.add('hidden');
}

function renderTorrentWarnings(list) {
  if (!ui.torrentWarnings) {
    return;
  }
  ui.torrentWarnings.innerHTML = '';
  const warnings = Array.isArray(list) ? list : [];
  if (!warnings.length) {
    return;
  }
  for (const warning of warnings) {
    const item = document.createElement('div');
    item.className = 'warning-item';
    item.textContent = warning;
    ui.torrentWarnings.appendChild(item);
  }
}

function prepareTorrentStep() {
  if (!state.targetPath) {
    setHint(ui.torrentHint, 'Seleziona un file o una cartella.');
    return;
  }

  const settings = loadSettings();
  const useMkbrr = Boolean(settings.torrentMkbrrPath);
  if (ui.torrentOutputInput) {
    ui.torrentOutputInput.value = settings.torrentOutputDir || '';
  }
  if (ui.torrentNameInput) {
    ui.torrentNameInput.value = renameTools.getTorrentNameSuggestion() || '';
    ui.torrentNameInput.dataset.sourcePath = state.targetPath;
  }
  if (ui.torrentRootName) {
    const rootName = state.kind === 'dir'
      ? getPathBaseName(state.targetPath)
      : getPathBaseName(state.mainVideo || state.targetPath);
    ui.torrentRootName.textContent = rootName || '-';
  }

  // Riaperta mentre il torrent si sta creando: l'avanzamento resta.
  if (!ui.generateTorrentBtn.disabled) {
    setHint(ui.torrentHint, '');
    setTorrentGeneratorHint(useMkbrr ? 'mkbrr' : 'node');
    resetTorrentProgress();
  }

  // Ripristina automaticamente torrent dalla cartella job se già generato
  uploadKit?.restoreJobStateIfNeeded?.().then(() => {
    if (state.lastTorrentPath && ui.torrentHint && !ui.torrentHint.textContent) {
      const name = state.lastTorrentPath.replace(/\\/g, '/').split('/').pop();
      setHint(ui.torrentHint, `Torrent trovato: ${name}`);
    }
    refreshUploadChecks();
  }).catch(() => {});
}

function setTorrentProgress(value) {
  if (!ui.torrentProgressRow || !ui.torrentProgressFill || !ui.torrentProgressText) {
    return;
  }
  const progress = Math.max(0, Math.min(1, Number(value) || 0));
  ui.torrentProgressRow.classList.remove('hidden');
  ui.torrentProgressFill.style.width = `${Math.round(progress * 100)}%`;
  ui.torrentProgressText.textContent = `${Math.round(progress * 100)}%`;
}

function setTorrentStage(stage) {
  if (!ui.torrentProgressStage || !ui.torrentProgressStageText) {
    return;
  }
  const map = {
    hashing: 'Hashing in corso...',
    encoding: 'Creazione buffer...',
    writing: 'Salvataggio file...',
    done: 'Completato'
  };
  const label = map[stage] || 'Generazione in corso...';
  ui.torrentProgressStageText.textContent = label;
  ui.torrentProgressStage.classList.toggle('done', stage === 'done');
  ui.torrentProgressStage.classList.remove('hidden');
}

function updateBdInfoProgressUi() {
  const row = document.getElementById('bdinfoProgressRow');
  const fill = document.getElementById('bdinfoProgressFill');
  const text = document.getElementById('bdinfoProgressText');
  const stageRow = document.getElementById('bdinfoProgressStage');
  const stageText = document.getElementById('bdinfoProgressStageText');
  const cancelBtn = document.getElementById('bdinfoCancelButton');

  if (!stageRow || !stageText) {
    schedulePreview();
    return;
  }

  if (row && fill && text) {
    const progress = Number.isFinite(state.bdInfoProgress) ? state.bdInfoProgress : 0;
    const hasTotal = Number.isFinite(state.bdInfoProgressTotal) && state.bdInfoProgressTotal > 0;
    const showProgress = state.bdInfoLoading ? hasTotal || progress > 0 : progress > 0;
    row.classList.toggle('hidden', !showProgress);
    fill.style.width = `${Math.round(progress * 100)}%`;
    text.textContent = `${Math.round(progress * 100)}%`;
  } else if (row) {
    row.classList.add('hidden');
  }

  const showStage = state.bdInfoLoading || Boolean(state.bdInfoStageText);
  stageRow.classList.toggle('hidden', !showStage);
  stageRow.classList.toggle('done', state.bdInfoStage === 'done');
  stageText.textContent = state.bdInfoStageText || (state.bdInfoLoading ? 'BDInfo in corso...' : '');

  if (cancelBtn) {
    cancelBtn.classList.toggle('hidden', !state.bdInfoLoading);
  }
}

async function cancelBdInfo() {
  if (!state.bdInfoLoading || !state.bdInfoRequestId) {
    return;
  }
  try {
    await window.api.cancelBdInfo?.({ requestId: state.bdInfoRequestId });
  } catch (error) {
    // ignore cancel errors
  }
  state.bdInfoLoading = false;
  state.bdInfoError = 'Operazione annullata.';
  state.bdInfoStage = 'cancelled';
  state.bdInfoStageText = 'Operazione annullata';
  updateBdInfoProgressUi();
  schedulePreview();
}

function setTorrentGeneratorHint(generator) {
  if (!ui.torrentGeneratorHint) {
    return;
  }
  ui.torrentGeneratorHint.innerHTML = '';
  ui.torrentGeneratorHint.classList.toggle('hidden', !generator);
  torrentGenerator = generator || 'node';
  if (!generator) {
    return;
  }

  if (generator === 'mkbrr') {
    ui.torrentGeneratorHint.textContent = 'Generatore .torrent utilizzato: mkbrr (Veloce).';
    return;
  }

  ui.torrentGeneratorHint.textContent = 'Generatore .torrent utilizzato: interno (più lento di mkbrr).';
}

function resetTorrentLog() {
  torrentLogLines.length = 0;
  if (ui.torrentLog) {
    ui.torrentLog.textContent = '';
    ui.torrentLog.classList.add('hidden');
  }
}

function appendTorrentLog(line) {
  if (!ui.torrentLog || !line) {
    return;
  }
  if (line.startsWith('Hashing pieces') && torrentLogLines.length) {
    const lastIndex = torrentLogLines.length - 1;
    if (torrentLogLines[lastIndex].startsWith('Hashing pieces')) {
      torrentLogLines[lastIndex] = line;
    } else {
      torrentLogLines.push(line);
    }
  } else {
    torrentLogLines.push(line);
  }
  while (torrentLogLines.length > 8) {
    torrentLogLines.shift();
  }
  ui.torrentLog.textContent = torrentLogLines.join('\n');
  ui.torrentLog.classList.remove('hidden');
}

function resetTorrentProgress() {
  if (!ui.torrentProgressRow || !ui.torrentProgressFill || !ui.torrentProgressText) {
    return;
  }
  ui.torrentProgressRow.classList.add('hidden');
  ui.torrentProgressFill.style.width = '0%';
  ui.torrentProgressText.textContent = '0%';
  if (ui.torrentProgressStage) {
    ui.torrentProgressStage.classList.remove('done');
    ui.torrentProgressStage.classList.add('hidden');
  }
  resetTorrentLog();
}

function renderRulesContent() {
  if (!ui.rulesContent) {
    return;
  }
  ui.rulesContent.innerHTML = '';
  for (const section of RULES_SECTIONS) {
    const wrapper = document.createElement('section');
    wrapper.className = 'rules-section';

    const title = document.createElement('h3');
    title.textContent = section.title;
    wrapper.appendChild(title);

    const list = document.createElement('div');
    list.className = 'rules-list';

    for (const item of section.items) {
      const entry = document.createElement('div');
      entry.className = 'rules-item';

      const label = document.createElement('div');
      label.className = 'rules-label';
      label.textContent = item.label;

      const pattern = document.createElement('div');
      pattern.className = 'rules-pattern';
      pattern.textContent = item.pattern;

      entry.appendChild(label);
      entry.appendChild(pattern);
      list.appendChild(entry);
    }

    wrapper.appendChild(list);
    ui.rulesContent.appendChild(wrapper);
  }
}

function renderGroupDefaults() {
  if (!ui.groupDefaultsList) {
    return;
  }
  ui.groupDefaultsList.innerHTML = '';
  const currentList = parseSimpleList(ui.tagListInput.value || '');
  const currentSet = new Set(currentList.map((tag) => tag.trim().toUpperCase()));
  const unique = [...new Set(DEFAULT_GROUP_TAGS)]
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  for (const tag of unique) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'group-chip';
    chip.textContent = tag;
    if (currentSet.has(tag.toUpperCase())) {
      chip.classList.add('active');
    }
    chip.addEventListener('click', () => {
      const list = parseSimpleList(ui.tagListInput.value || '');
      const key = tag.toUpperCase();
      const index = list.findIndex((item) => item.trim().toUpperCase() === key);
      if (index >= 0) {
        list.splice(index, 1);
        chip.classList.remove('active');
      } else {
        list.push(tag);
        chip.classList.add('active');
      }
      ui.tagListInput.value = list.join('\n');
      const settings = getSettings();
      updateTagSuggestion(settings);
      updateTagOptions(settings);
      schedulePreview();
    });
    ui.groupDefaultsList.appendChild(chip);
  }
}

function closeAllDropdowns(except) {
  document.querySelectorAll('.dropdown.open').forEach((dropdown) => {
    if (dropdown !== except) {
      dropdown.classList.remove('open');
    }
  });
}

function setDropdownValue(input, trigger, value, label) {
  input.value = value;
  trigger.textContent = label;
  input.dataset.manual = 'true';
  input.dataset.auto = 'false';
  setAutoFieldState(input, false);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function setDropdownAuto(input, trigger, value, label) {
  if (!input || !trigger || !value) {
    return;
  }
  const manual = input.dataset.manual === 'true';
  if (manual && input.value) {
    return;
  }
  input.value = value;
  input.dataset.manual = 'false';
  input.dataset.auto = 'true';
  trigger.textContent = `Rilevato: ${label || value}`;
  setAutoFieldState(input, true);
}

function setInputAuto(input, value) {
  if (!input || !value) {
    return;
  }
  const manual = input.dataset.manual === 'true';
  if (manual && input.value) {
    return;
  }
  input.value = value;
  input.dataset.manual = 'false';
  input.dataset.auto = 'true';
  // Nei menu il valore sta in un campo nascosto: va mostrato sul pulsante.
  const trigger = input.closest('.dropdown')?.querySelector('.dropdown-trigger');
  if (trigger) {
    trigger.textContent = `Rilevato: ${value}`;
  }
  setAutoFieldState(input, true);
}

// ===== Dropdown utilities =====
function setupDropdown(dropdown, trigger, input, menu) {
  if (!dropdown || !trigger || !input || !menu) {
    return;
  }

  trigger.addEventListener('click', () => {
    const isOpen = dropdown.classList.contains('open');
    closeAllDropdowns(dropdown);
    dropdown.classList.toggle('open', !isOpen);
  });

  menu.addEventListener('click', (event) => {
    const target = event.target.closest('.dropdown-item');
    if (!target) {
      return;
    }
    if (target.dataset.disabled === 'true' || target.classList.contains('disabled')) {
      return;
    }
    const value = target.dataset.value || '';
    const label = target.textContent || '';
    setDropdownValue(input, trigger, value, label);
    dropdown.classList.remove('open');
  });
}

function applyFormatSuggestion(suggested) {
  const select = ui.formatSelect;
  const trigger = ui.formatSelectBtn;
  if (!select || !trigger) {
    return;
  }
  const manual = select.dataset.manual === 'true';
  if (manual || !suggested) {
    return;
  }
  setDropdownAuto(select, trigger, suggested, suggested);
}


function applyNameSuggestions(format, service, source, repack, settingsOverride) {
  const settings = settingsOverride || getSettings();
  const serviceOptions = buildServiceOptions(settings);
  logDebug?.('applyNameSuggestions start', {
    format: format || '',
    service: service || '',
    source: source || '',
    repack: repack || '',
    prevVideoCodec: ui.videoCodecInput?.value || ''
  });

  if (format) {
    setDropdownValue(ui.formatSelect, ui.formatSelectBtn, format, format);
  }
  if (source) {
    setDropdownValue(ui.sourceInput, ui.sourceInputBtn, source, source);
  }
  if (service) {
    const option = serviceOptions.find((item) => item.code === service);
    if (option) {
      setDropdownValue(ui.serviceInput, ui.serviceInputBtn, service, `${option.label} (${option.code})`);
    }
  }
  if (repack) {
    setDropdownValue(ui.repackSelect, ui.repackSelectBtn, repack, repack);
  }
  logDebug?.('applyNameSuggestions end', {
    format: ui.formatSelect?.value || '',
    videoCodec: ui.videoCodecInput?.value || ''
  });
  schedulePreview();
}

// Edizione, Hybrid e 3D dal nome della cartella o del file, senza toccare ciò che ha scelto l'utente.
function applyNameTags(names) {
  const file = state.mainVideo && !isDiscStructure() ? stripExtension(getPathBaseName(state.mainVideo)) : '';
  const folder = state.kind === 'dir' ? getPathBaseName(state.targetPath) : '';
  const found = (names || [folder, file]).map(detectNameTags);
  if (ui.editionInput.dataset.manual !== 'true') {
    setInputAuto(ui.editionInput, found.map(({ edition }) => edition).find(Boolean) || '');
  }
  setIfAuto(ui.hybridCheckbox, found.some(({ hybrid }) => hybrid));
  setIfAuto(ui.threeDCheckbox, found.some(({ is3d }) => is3d));
}

function updateFormatServiceSuggest() {
  if (!ui.formatSuggestRow || !ui.formatSuggestText) {
    return;
  }
  const settings = getSettings();
  if (ui.applyNameSuggestBtn) {
    ui.applyNameSuggestBtn.removeAttribute('data-tooltip');
  }
  if (!state.targetPath) {
    ui.formatSuggestRow.classList.remove('is-empty');
    const emptyText = 'Suggerimento nome/MediaInfo: Nessun suggerimento specifico disponibile.';
    if (ui.formatSuggestText.dataset.lastHtml !== emptyText) {
      ui.formatSuggestText.textContent = emptyText;
      ui.formatSuggestText.dataset.lastHtml = emptyText;
    }
    return;
  }
  const basePath = state.mainVideo || state.videoFiles?.[0] || state.targetPath;
  // In un disco i file si chiamano 00001.m2ts: il nome utile è quello della cartella.
  const isDisc = isDiscStructure();
  const baseName = isDisc ? getPathBaseName(state.targetPath) : basePath ? stripExtension(getPathBaseName(basePath)) : '';
  if (!baseName) {
    ui.formatSuggestRow.classList.add('is-empty');
    if (ui.formatSuggestText.dataset.lastHtml !== '') {
      ui.formatSuggestText.textContent = '';
      ui.formatSuggestText.dataset.lastHtml = '';
    }
    return;
  }
  const nameFormat = isDisc ? 'Full Disc' : detectFormatFromName(baseName);
  const serviceOptions = buildServiceOptions(settings);
  const serviceCodes = serviceOptions.map((item) => item.code);
  let service = isDisc ? '' : detectService(baseName, serviceCodes);
  // Parametri di Netflix e titolo nel suo catalogo: è la traccia originale, non una ricodifica.
  const isNetflixEncode = !isDisc && (!service || service === 'NF') && !detectSourceFromName(baseName) && hasNetflixEncode(state.mediaInfo);
  const isNetflixWebDl = isNetflixEncode && Boolean(state.metadata?.isOnNetflix);
  if (isNetflixWebDl) {
    service = 'NF';
  }
  if (service && ui.serviceInput && ui.serviceInputBtn) {
    const serviceOpt = serviceOptions.find((item) => item.code === service);
    if (serviceOpt) {
      setDropdownAuto(ui.serviceInput, ui.serviceInputBtn, service, `${serviceOpt.label} (${serviceOpt.code})`);
    }
  }
  const sourceFromName = detectSourceFromName(baseName);
  let source = sourceFromName;
  const { repack } = detectNameTags(baseName);
  const mediaInfoFormat = detectFormatFromMediaInfo(state.mediaInfo, baseName, { service, source });
  let format = mediaInfoFormat.value || nameFormat;
  let formatReason = mediaInfoFormat.value
    ? mediaInfoFormat.reason
    : format
      ? 'Rilevato da parsing del nome file: token formato'
      : '';
  let sourceReason = '';
  if (mediaInfoFormat.source && (!source || (isDisc && source !== 'HD DVD'))) {
    source = mediaInfoFormat.source;
    sourceReason = mediaInfoFormat.sourceReason;
  } else if (source) {
    sourceReason = 'Rilevato da parsing del nome file: token sorgente';
  }
  if (!format && source) {
    format = 'Encode';
    formatReason = 'Rilevato da parsing del nome file: sorgente rilevata (fallback Encode)';
  }
  if ((format === 'Remux' || format === 'Encode') && source === 'DVD') {
    source = getDvdSource('DVD', getVideoTrack(state.mediaInfo));
  }
  // Se il formato suggerito è Remux ma il nome contiene x264/x265, potrebbe essere un GPU encode
  const nameHasEncodeMarker = /\bx264\b|\bx265\b/i.test(baseName);
  const isRemuxWithEncodeMarker = format === 'Remux' && nameHasEncodeMarker;
  if (isRemuxWithEncodeMarker) {
    format = 'Encode';
    formatReason = 'Attenzione: il nome file contiene x264/x265 ma MediaInfo non mostra firme encoder (possibile GPU encode). Suggerito Encode — verifica manualmente se si tratta di un REMUX.';
  }
  if (format === 'Encode' && !isRemuxWithEncodeMarker) {
    const webHint =
      nameFormat === 'WEBRip' ||
      nameFormat === 'WEB-DL' ||
      Boolean(service) ||
      Boolean(mediaInfoFormat.value && mediaInfoFormat.value !== 'Encode');
    if (webHint) {
      const webFormat = mediaInfoFormat.value && mediaInfoFormat.value !== 'Encode' ? mediaInfoFormat.value : 'WEBRip';
      format = webFormat;
      formatReason = mediaInfoFormat.reason
        ? `${mediaInfoFormat.reason} (fallback WEB)`
        : 'Rilevato da parsing del nome file: token WEB/servizio';
    }
  }
  // Senza MediaInfo, o con un vecchio XviD, decide l'analisi del torrent: niente domande.
  const trackerRelease = state.kind === 'tracker' ? state.trackerRelease : null;
  if (trackerRelease) {
    ({ format, source } = trackerRelease);
    formatReason = 'Rilevato dal torrent e dal suo nome';
    sourceReason = formatReason;
  }
  if (isNetflixWebDl) {
    format = 'WEB-DL';
    formatReason = 'Parametri video di Netflix e titolo nel suo catalogo (TMDB, dati JustWatch)';
  } else if (isNetflixEncode && [baseName, state.kind === 'tracker' ? state.trackerName : ''].some((name) => detectFormatFromName(name) === 'WEB-DL')) {
    // TMDB non lo conferma, per esempio perché è appena uscito: resta quello che dice il nome.
    format = 'WEB-DL';
    formatReason = 'Parametri video di Netflix e WEB-DL nel nome';
  }
  // "Encode sicuro": MediaInfo mostra una firma encoder reale (es. libreria x264/x265
  // o encoding settings) e la sorgente è un supporto fisico (BluRay/UHD/DVD) senza
  // marker streaming (servizio o token WEB nel nome). In questo caso il formato Encode
  // è certo e non serve il popup di disambiguazione (che esiste per i casi ambigui
  // tipo WEB-DL da NF/HMAX).
  const miSignals = mediaInfoFormat.debug || {};
  const hasRealEncoderSignature = Boolean(
    miSignals.hasEncoderTool || miSignals.hasEncodeSignature || miSignals.hasEncodingSettings
  );
  const nameHasWebMarker =
    nameFormat === 'WEB-DL' || nameFormat === 'WEBRip' || /\bWEB\b/i.test(baseName);
  const sourceIsPhysical = /\b(?:blu[-\s.]?ray|uhd|dvd)\b/i.test(String(source || ''));
  const isConfidentEncode = Boolean(trackerRelease?.format) ||
    format === 'Encode' &&
    !isRemuxWithEncodeMarker &&
    hasRealEncoderSignature &&
    sourceIsPhysical &&
    !service &&
    !nameHasWebMarker;
  logDebug('suggest: decision', {
    baseName,
    nameFormat,
    mediaInfoFormat,
    mediaInfoSignals: mediaInfoFormat.debug || {},
    serviceFromName: service,
    sourceFromName,
    repack,
    finalFormat: format || '',
    formatReason,
    finalSource: source || '',
    sourceReason,
    isConfidentEncode
  });

  // Se formato sconosciuto o rilevato come Encode (potrebbe essere WEB-DL da NF/HMAX), chiedi all'utente.
  // Eccezione: un Encode "sicuro" (firma encoder reale + sorgente fisica) non viene messo in dubbio.
  // In Analisi si aspetta il rapporto da incollare: la risposta può essere lì.
  const isAwaitingReport = (state.kind === 'tracker' && state.trackerNeedsReport && !state.mediaInfo)
    || (isNetflixEncode && !isNetflixWebDl && (state.isIdentifying || state.autoDetectRunning));
  const refreshOpenBbcode = () => {
    if (state.kind === 'tracker' && !ui.bbcodeModal.classList.contains('hidden')) {
      showBbcodeModal(uploadKit.buildUploadDescription(getFormState(), { edited: true }));
    }
  };
  if (!isAwaitingReport && (!format || (format === 'Encode' && !isConfidentEncode)) && state.targetPath !== formatAskedForPath) {
    const askFormatKey = `ask-format:${state.targetPath}`;
    if (state.lastAutoSuggestKey !== askFormatKey) {
      state.lastAutoSuggestKey = askFormatKey;
      formatAskedForPath = state.targetPath;
      sourceAskedForPath = state.targetPath; // previeni doppio ask sorgente dal blocco autoKey
      (async () => {
        const chosenFormat = await openChoiceModal(
          'Formato non rilevato',
          'Non è stato possibile determinare il formato dal nome file o da MediaInfo.<br>Seleziona il formato corretto:',
          [
            { value: 'WEB-DL', label: 'WEB-DL' },
            { value: 'WEBRip', label: 'WEBRip' },
            { value: 'Encode', label: 'Encode' },
            { value: 'Remux', label: 'Remux' },
            { value: 'Full Disc', label: 'Full Disc' }
          ]
        );
        if (!chosenFormat) return;
        let chosenSource = source;
        if (chosenFormat === 'Encode' && !chosenSource) {
          const picked = await openChoiceModal(
            'Sorgente non rilevata',
            'Il formato è <b>Encode</b> ma la sorgente non è determinabile dal nome file o da MediaInfo.<br>Seleziona la sorgente corretta:',
            [
              { value: 'BluRay', label: 'BluRay' },
              { value: 'UHD BluRay', label: 'UHD BluRay' },
              { value: 'WEBRip', label: 'WEBRip' },
              { value: 'DVDRip', label: 'DVDRip' },
              { value: 'HDTV', label: 'HDTV' }
            ]
          );
          if (picked) chosenSource = picked;
        }
        applyNameSuggestions(chosenFormat, service, chosenSource, repack, settings);
        refreshOpenBbcode();
      })();
    }
  }

  if (!format && !service && !source && !repack) {
    ui.formatSuggestRow.classList.remove('is-empty');
    const emptyText = 'Suggerimento nome/MediaInfo: Nessun suggerimento specifico disponibile.';
    if (ui.formatSuggestText.dataset.lastHtml !== emptyText) {
      ui.formatSuggestText.textContent = emptyText;
      ui.formatSuggestText.dataset.lastHtml = emptyText;
    }
    if (ui.applyNameSuggestBtn) {
      ui.applyNameSuggestBtn.disabled = true;
      ui.applyNameSuggestBtn.dataset.format = '';
      ui.applyNameSuggestBtn.dataset.service = '';
      ui.applyNameSuggestBtn.dataset.source = '';
      ui.applyNameSuggestBtn.dataset.repack = '';
    }
    return;
  }
  const parts = [];
  if (format) {
    parts.push({ label: 'Formato:', value: format, reason: formatReason });
  }
  const serviceSourceParts = [];
  if (service) {
    serviceSourceParts.push({
      value: service,
      reason: 'Rilevato da parsing del nome file: codice servizio'
    });
  }
  if (source) {
    const sourceLabel = source === 'HDTV' ? 'HDTV (obsoleta)' : source;
    serviceSourceParts.push({
      value: sourceLabel,
      reason: sourceReason || 'Rilevato da parsing del nome file: token sorgente'
    });
  }
  if (serviceSourceParts.length) {
    parts.push({
      label: 'Servizio/Sorgente:',
      value: serviceSourceParts.map((item) => item.value).join(' / '),
      reason: serviceSourceParts.map((item) => item.reason).join(' | ')
    });
  }
  if (repack) {
    parts.push({
      label: 'Repack:',
      value: repack,
      reason: 'Rilevato da parsing del nome file: token repack'
    });
  }
  if (!parts.length) {
    ui.formatSuggestRow.classList.remove('is-empty');
    const emptyText = 'Suggerimento nome/MediaInfo: Nessun suggerimento specifico disponibile.';
    if (ui.formatSuggestText.dataset.lastHtml !== emptyText) {
      ui.formatSuggestText.textContent = emptyText;
      ui.formatSuggestText.dataset.lastHtml = emptyText;
    }
    if (ui.applyNameSuggestBtn) {
      ui.applyNameSuggestBtn.disabled = true;
      ui.applyNameSuggestBtn.dataset.format = '';
      ui.applyNameSuggestBtn.dataset.service = '';
      ui.applyNameSuggestBtn.dataset.source = '';
      ui.applyNameSuggestBtn.dataset.repack = '';
    }
    return;
  }
  const html = parts
    .map((part) => {
      const title = part.reason ? ` data-tooltip="${part.reason}"` : '';
      return `<span class="suggest-label">${part.label}</span> <span class="suggest-value"${title}>${part.value}</span>`;
    })
    .join(' · ');
  const fullHtml = `Suggerimento nome/MediaInfo: ${html}`;
  if (ui.formatSuggestText.dataset.lastHtml !== fullHtml) {
    ui.formatSuggestText.innerHTML = fullHtml;
    ui.formatSuggestText.dataset.lastHtml = fullHtml;
  }
  ui.formatSuggestRow.classList.remove('is-empty');
  if (ui.applyNameSuggestBtn) {
    ui.applyNameSuggestBtn.disabled = false;
    ui.applyNameSuggestBtn.dataset.format = format || '';
    ui.applyNameSuggestBtn.dataset.service = service || '';
    ui.applyNameSuggestBtn.dataset.source = source || '';
    ui.applyNameSuggestBtn.dataset.repack = repack || '';
  }
  {
    const autoKey = JSON.stringify({
      target: state.targetPath || '',
      format,
      service,
      source,
      repack
    });
    if (!isAwaitingReport && state.lastAutoSuggestKey !== autoKey) {
      state.lastAutoSuggestKey = autoKey;
      (async () => {
        let resolvedSource = source;
        if (format === 'Encode' && !resolvedSource && state.targetPath !== sourceAskedForPath) {
          sourceAskedForPath = state.targetPath;
          logDebug('suggest: source unknown, showing choice modal');
          const chosen = await openChoiceModal(
            'Sorgente non rilevata',
            'Il formato rilevato è <b>Encode</b> ma la sorgente non è determinabile dal nome file o da MediaInfo.<br>Seleziona la sorgente corretta:',
            [
              { value: 'BluRay', label: 'BluRay' },
              { value: 'UHD BluRay', label: 'UHD BluRay' },
              { value: 'WEBRip', label: 'WEBRip' },
              { value: 'DVDRip', label: 'DVDRip' },
              { value: 'HDTV', label: 'HDTV' }
            ]
          );
          if (chosen) {
            resolvedSource = chosen;
            logDebug('suggest: source chosen from modal', resolvedSource);
          }
        }
        logDebug('suggest: auto-apply', {
          format: format || '',
          service: service || '',
          source: resolvedSource || '',
          repack: repack || '',
          autoKey
        });
        applyNameSuggestions(format, service, resolvedSource, repack, settings);
        if (resolvedSource !== source || isNetflixWebDl) {
          refreshOpenBbcode();
        }
        // Se era un GPU encode rilevato dal nome, correggi anche il video codec
        if (isRemuxWithEncodeMarker && ui.videoCodecInput && ui.videoCodecSelectBtn) {
          const codecFromName = /\bx265\b/i.test(baseName) ? 'x265' : /\bx264\b/i.test(baseName) ? 'x264' : '';
          if (codecFromName) {
            ui.videoCodecInput.dataset.manual = 'false';
            setDropdownAuto(ui.videoCodecInput, ui.videoCodecSelectBtn, codecFromName, codecFromName);
          }
        }
      })();
    }
  }
}

const metadataTools = createMetadataTools({
  state,
  ui,
  logDebug,
  setDropdownAuto,
  setInputAuto,
  applyFormatSuggestion
});
const {
  parseSimpleList,
  loadServiceDefaults,
  buildServiceOptions,
  updateServiceOptions,
  updateTagOptions,
  updateTagSuggestion
} = createServiceTagTools({ ui, state, logDebug, metadataTools });
const {
  getAnnounceUrlFromSettings,
  loadSettings,
  saveSettings,
  updateAppHealthStatus,
  updateFfmpegHint,
  updateQbitMappingHint,
  initPathMapUi,
  updateClientSections,
  applySettingsToUI,
  getSettings,
  openHealthCheckModal
} = createSettingsTools({
  ui,
  updateTagSuggestion,
  updateTagOptions,
  loadServiceDefaults,
  updateServiceOptions,
  schedulePreview: () => schedulePreview()
});
const {
  clearWizardRulesCheck,
  updateWizardRulesCheck,
  updateRulesCheckForTargets
} = createRulesCheckTools({
  ui,
  state,
  metadataTools,
  buildServiceOptions,
  loadSettings
});
const dupeCheck = createDupeCheckTools({
  ui,
  state,
  loadSettings,
  getFormState,
  showToast,
  logDebug,
  onChange: refreshUploadChecks
});

mkvTagger = createMkvTagger({
  ui,
  loadSettings,
  saveSettings,
  openConfirmModal,
  showToast,
  guessEpisode: (filePath) => {
    const name = getPathBaseName(filePath);
    const guess = metadataTools.guessMetadataFromName(filePath) || {};
    return { ...guess, episodeEnd: guess.episodeEnd || metadataTools.parseSeasonEpisodeRange(name).episodeEnd };
  }
});

function setIfAuto(input, value) {
  const isCheckbox = input.type === 'checkbox';
  if (!isCheckbox && !value) {
    return;
  }
  if (isCheckbox && typeof value !== 'boolean') {
    return;
  }
  if (!input.dataset.manual || input.dataset.manual === 'false' || (!isCheckbox && !input.value)) {
    if (isCheckbox) {
      input.checked = value;
    } else {
      input.value = value;
    }
    input.dataset.manual = 'false';
    input.dataset.auto = 'false';
  }
}

function updateVisibility() {
  const type = ui.typeSelect.value;
  const format = ui.formatSelect.value;
  const isEpisode = type === 'tv-episode' || type === 'anime-episode';
  const isSeason = type === 'tv-season' || type === 'anime-season';

  ui.seasonEpisodeGroup.style.display = isSeason || isEpisode ? 'grid' : 'none';
  ui.episodeTitleGroup.style.display = isEpisode ? 'grid' : 'none';
  if (ui.multiEpisodeToggleWrap) {
    ui.multiEpisodeToggleWrap.classList.toggle('hidden', !isSeason);
  }
  if (ui.metadataRow) {
    ui.metadataRow.classList.toggle('with-multi', isSeason);
  }

  const showService = format === 'WEB-DL' || format === 'WEBRip';
  const showSource = format === 'Encode' || format === 'Remux' || format === 'Full Disc';
  const showRegion = format === 'Full Disc';

  ui.serviceGroup.style.display = showService ? 'block' : 'none';
  ui.sourceGroup.style.display = showSource ? 'block' : 'none';
  ui.regionWrapper.style.display = showRegion ? 'block' : 'none';
  if (ui.formatRow) {
    ui.formatRow.classList.toggle('no-source', !showSource);
    ui.formatRow.classList.toggle('no-service', !showService);
    ui.formatRow.classList.toggle('with-region', showRegion);
  }
  ui.threeDWrapper.style.display = format === 'Remux' || format === 'Full Disc' ? 'inline-flex' : 'none';
  ui.languageTagInput.disabled = format === 'Full Disc';
}

function getFormState() {
  const hdrTokens = [];
  if (ui.dvCheckbox.checked) {
    hdrTokens.push('DV');
  }
  if (ui.hdr10plusCheckbox.checked) {
    hdrTokens.push('HDR10+');
  } else if (ui.hdrCheckbox.checked) {
    hdrTokens.push('HDR');
  }
  const settings = loadSettings();
  const languageTagInFolders = settings.renameLangInFolders !== false;
  const languageTagInFiles = settings.renameLangInFiles !== false;
  const allowNoGroupTag = settings.autoNoGroupTag !== false;

  const type = ui.typeSelect.value;

  return {
    type,
    format: ui.formatSelect.value,
    title: ui.titleInput.value.trim(),
    year: ui.yearInput.value.trim(),
    includeYear: ui.includeYear.checked,
    season: ui.seasonInput.value,
    episode: ui.episodeInput.value,
    episodeTitle: ui.episodeTitleInput.value.trim(),
    multiEpisode: Boolean(ui.multiEpisodeToggle?.checked),
    part: ui.partInput.value.trim(),
    languageTag: ui.languageTagInput.value.trim(),
    languageTagInFolders,
    languageTagInFiles,
    edition: ui.editionInput.value.trim(),
    hybrid: ui.hybridCheckbox.checked,
    repack: ui.repackSelect.value,
    resolution: ui.resolutionInput.value.trim(),
    region: ui.regionInput.value.trim(),
    uhd: ui.uhdCheckbox.checked,
    service: ui.serviceInput.value.trim(),
    source: ui.sourceInput.value.trim(),
    audioCodec: ui.audioCodecInput.value.trim(),
    audioChannels: ui.audioChannelsInput.value.trim(),
    audioMeta: ui.audioMetaInput.value.trim(),
    hdrTokens,
    videoCodec: ui.videoCodecInput.value.trim(),
    is3d: ui.threeDCheckbox.checked,
    tag: getResolvedTag(),
    allowNoGroupTag
  };
}

function getResolvedTag() {
  const value = ui.tagInput.value.trim();
  if (value) {
    return value;
  }
  const manual = ui.tagInput.dataset.manual === 'true';
  const settings = loadSettings();
  const resolved = manual || settings.autoTagDetect === false
    ? ''
    : (state.tagSuggestion || '');
  const key = `${value}|${manual}|${settings.autoTagDetect}|${state.tagSuggestion}|${resolved}`;
  if (key !== state.lastTagResolveKey) {
    logDebug('tag resolve', {
      value,
      manual,
      autoDetect: settings.autoTagDetect !== false,
      suggestion: state.tagSuggestion,
      resolved
    });
    state.lastTagResolveKey = key;
  }
  return resolved;
}

// ===== Flow factories (rename / auto-detect / tracker) =====
const renameTools = createRenameTools({
  state,
  ui,
  getFormState,
  guessMetadataFromName: metadataTools.guessMetadataFromName,
  parseSeasonEpisodeRange: metadataTools.parseSeasonEpisodeRange,
  episodeKey: metadataTools.episodeKey,
  setHint,
  languageCodesPattern: LANGUAGE_CODES_PATTERN,
  getServiceCodes: () => buildServiceOptions(getSettings()).map((item) => item.code)
});

const trackerReview = createTrackerReview({
  container: ui.trackerResult,
  copy: copyToClipboard,
  showDescription: (text) => showBbcodeModal(text)
});

function renderTrackerReview({ form, title, ids }) {
  const attrs = state.trackerData.attributes || {};
  const mapping = uploadKit.getUploadMapping(form);
  const video = getVideoTrack(state.mediaInfo);
  const description = state.trackerDescription;
  trackerReview.render({
    torrentId: state.trackerId,
    rows: compareFields({
      attrs,
      name: state.trackerName,
      fileName: state.trackerFileName,
      title,
      form,
      mapping,
      ids,
      mismatch: state.trackerIdMismatch,
      verified: Boolean(state.metadata?.tmdbId && state.metadata.title),
      video,
      netflix: hasNetflixEncode(state.mediaInfo) ? { isListed: Boolean(state.metadata?.isOnNetflix) } : null
    }),
    notes: getReviewNotes({
      attrs,
      isItalian: isItalianMediaInfo(attrs.media_info),
      description,
      screenshots: state.screenshots,
      needsMediaInfo: state.trackerNeedsReport,
      newMediaInfo: state.trackerMediaInfoReplaced ? state.trackerMediaInfoText : '',
      form,
      overview: state.metadata?.tmdbOverview,
      hasBdInfo: uploadKit.shouldUseBdInfo(form),
      video,
      ruleNotes: uploadKit.getRuleNotes(form, mapping),
      titleNotes: renameTools.getMissingRenameRequirements(form)
    }),
    kept: describeKept(description, state.screenshots),
    currentDescription: attrs.description
  });
}

const renameFlow = createRenameFlow({
  ui,
  state,
  renameTools,
  parseSeasonEpisodeRange: metadataTools.parseSeasonEpisodeRange,
  buildBdInfoShort: metadataTools.buildBdInfoShort,
  buildMediaInfoShort: metadataTools.buildMediaInfoShort,
  getFormState,
  logDebug,
  updateRenameBadge,
  clearWizardRulesCheck,
  updateWizardRulesCheck,
  getPathBaseName,
  isDiscStructure,
  isBdmvStructure,
  showToast,
  openMediaInfoModal,
  showBdInfoBlocker,
  cancelBdInfo,
  scanBdInfoPlaylist: () => scanSelectedBdInfoPlaylist(),
  updateVisibility,
  updateFormatServiceSuggest: () => {
    updateFormatServiceSuggest();
    updateUhdFlag();
    dupeCheck.schedule();
  },
  getMediaInfoText: (path) => window.api.getMediaInfoText(path),
  previewRename: (payload) => window.api.previewRename(payload),
  refreshMainUploadTitle: () => refreshMainUploadTitle(),
  renderTrackerReview
});

({ refreshPreview, schedulePreview, showMediaInfoReport } = renameFlow);
const { setReportFormOpen } = renameFlow;

function openDisambiguationModal(candidates, { intro = 'Sono stati trovati più titoli su TMDB. Seleziona quello corretto:', cancel = 'Usa il primo trovato' } = {}) {
  const modal = document.getElementById('disambiguationModal');
  const list = document.getElementById('disambiguationList');
  const cancelBtn = document.getElementById('disambiguationCancelBtn');
  if (!modal || !list || !candidates?.length) return Promise.resolve(null);

  list.innerHTML = '';
  modal.querySelector('.disambiguation-intro').textContent = intro;
  cancelBtn.textContent = cancel;
  return new Promise((resolve) => {
    let settled = false;
    function close(value) {
      if (settled) return;
      settled = true;
      modal.classList.add('hidden');
      resolve(value);
    }

    candidates.forEach((c) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'disambiguation-item';

      const poster = document.createElement('div');
      poster.className = 'disambiguation-item-poster';
      if (c.posterUrl) {
        const img = document.createElement('img');
        img.src = c.posterUrl;
        img.alt = '';
        poster.appendChild(img);
      }
      item.appendChild(poster);

      const info = document.createElement('div');
      info.className = 'disambiguation-item-info';
      const title = document.createElement('div');
      title.className = 'disambiguation-item-title';
      title.textContent = c.title || '-';
      const year = document.createElement('div');
      year.className = 'disambiguation-item-year';
      year.textContent = [c.year || 'Anno sconosciuto', c.note].filter(Boolean).join(' · ');
      info.appendChild(title);
      info.appendChild(year);
      item.appendChild(info);

      item.addEventListener('click', () => close(c));
      list.appendChild(item);
    });

    if (cancelBtn) {
      const handler = () => close(null);
      cancelBtn.addEventListener('click', handler, { once: true });
    }
    modal.addEventListener('click', (e) => {
      if (e.target === modal || e.target.classList.contains('modal-backdrop')) {
        close(null);
      }
    }, { once: true });

    modal.classList.remove('hidden');
  });
}

const autoDetectFlow = createAutoDetectFlow({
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
  applyNameTags,
  updateVisibility,
  schedulePreview,
  renderFetchStatus,
  getPathBaseName,
  getParentPath,
  isDiscStructure,
  fetchMetadata: (payload) => window.api.fetchMetadata(payload),
  onAmbiguity: openDisambiguationModal,
  showToast
});

({ fetchMetadataAuto, autoDetectFromPath, updateAutoDetectControls, manualDetectFromInputs } = autoDetectFlow);

{
  const _origFetchMetadataAuto = fetchMetadataAuto;
  fetchMetadataAuto = async (...args) => {
    const result = await _origFetchMetadataAuto(...args);
    mkvTagger?.syncMetadata();
    mkvTagger?.syncTitle();
    return result;
  };
  const _origManualDetect = manualDetectFromInputs;
  manualDetectFromInputs = async (...args) => {
    await _origManualDetect(...args);
    mkvTagger?.syncMetadata();
    mkvTagger?.syncTitle();
  };
}

function showBbcodeModal(content) {
  if (!ui.bbcodeModal || !ui.bbcodeTextarea) return;
  ui.bbcodeTextarea.value = content || '';
  ui.bbcodeTextarea.readOnly = true;
  if (ui.bbcodeEditBtn) ui.bbcodeEditBtn.textContent = 'Modifica';
  ui.bbcodeModal.classList.remove('hidden');
}

function closeBbcodeModal() {
  if (!ui.bbcodeModal) return;
  ui.bbcodeModal.classList.add('hidden');
}

if (ui.bbcodeCloseBtn) ui.bbcodeCloseBtn.addEventListener('click', closeBbcodeModal);
ui.bbcodeModal?.querySelector('.modal-backdrop')?.addEventListener('click', closeBbcodeModal);

if (ui.bbcodePreviewBtn) {
  ui.bbcodePreviewBtn.addEventListener('click', () => {
    showBbcodeModal(uploadKit.buildUploadDescription(getFormState()));
  });
}

ui.trackerCopyMediaInfoBtn.addEventListener('click', () => {
  copyToClipboard(state.trackerMediaInfoText || state.bdInfoRaw, `${state.trackerMediaInfoText ? 'MediaInfo' : 'BDInfo'} copiato.`);
});

ui.trackerOpenMediaInfoBtn.addEventListener('click', () => showMediaInfoReport());

ui.trackerReplaceBtn.addEventListener('click', () => {
  const isOpen = ui.trackerReportForm.classList.contains('hidden');
  setReportFormOpen(isOpen);
  ui.trackerReportInput.value = '';
  if (isOpen) {
    ui.trackerReportInput.focus();
  }
});

// data-manual lo mettono anche i valori rilevati: qui contano solo le scelte dell'utente.
const noteUserEdit = (event) => {
  if (event.isTrusted && state.kind === 'tracker' && event.target.closest(event.type === 'click' ? '.dropdown-item' : '[data-in="upload analisi"]')) {
    state.hasUserEdits = true;
  }
};
document.querySelector('.workspace-body').addEventListener('input', noteUserEdit);
document.querySelector('.workspace-body').addEventListener('click', noteUserEdit, true);

// Chiede conferma solo se andrebbe perso qualcosa scritto a mano.
ui.trackerResetBtn.addEventListener('click', async () => {
  const hasEdits = state.trackerMediaInfoReplaced || ui.trackerReportInput.value.trim() || uploadKit.hasUploadTitleOverride()
    || state.hasUserEdits;
  if (hasEdits && !(await openConfirmModal('Le modifiche fatte a mano in questa analisi vanno perse. Sul tracker non cambia nulla.', { title: 'Azzerare l’analisi?', okLabel: 'Azzera' }))) {
    return;
  }
  ui.trackerUrlInput.value = '';
  ui.trackerReportInput.value = '';
  resetSource();
  window.scrollTo(0, 0);
  ui.trackerUrlInput.focus();
});

if (ui.bbcodeDirectCopyBtn) {
  ui.bbcodeDirectCopyBtn.addEventListener('click', () => {
    copyToClipboard(uploadKit.buildUploadDescription(getFormState()), 'BBCode copiato.');
  });
}

if (ui.bbcodeEditBtn) {
  ui.bbcodeEditBtn.addEventListener('click', () => {
    if (!ui.bbcodeTextarea) return;
    const isEditing = !ui.bbcodeTextarea.readOnly;
    ui.bbcodeTextarea.readOnly = isEditing;
    ui.bbcodeEditBtn.textContent = isEditing ? 'Modifica' : 'Blocca';
    if (!isEditing) ui.bbcodeTextarea.focus();
  });
}

if (ui.bbcodeCopyBtn) {
  ui.bbcodeCopyBtn.addEventListener('click', () => {
    copyToClipboard(ui.bbcodeTextarea?.value || '', 'BBCode copiato.');
  });
}

if (ui.bbcodeRenderPreviewBtn) {
  ui.bbcodeRenderPreviewBtn.addEventListener('click', () => {
    uploadKit.showBbcodePreview(ui.bbcodeTextarea?.value || '');
  });
}

const trackerAnalysis = createTrackerAnalysis({
  ui,
  setReportFormOpen,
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
  chooseTitle: openDisambiguationModal,
  setIfAuto,
  setInputAuto,
  refreshUploadDescription: () => showBbcodeModal(uploadKit.buildUploadDescription(getFormState(), { edited: true }))
});
trackerAnalysis.init();

// ===== BDInfo handling =====
function getDiscRootPath(targetPath, mainVideo) {
  const candidate = String(mainVideo || targetPath || '');
  const match = candidate.match(/^(.*?)[\\/](BDMV|VIDEO_TS)[\\/]/i);
  return match ? match[1] : targetPath;
}

async function loadBdInfoPlaylists(targetPath) {
  const settings = loadSettings();
  const bdinfoPath = String(settings.bdinfoPath || '').trim();
  state.bdInfoRaw = '';
  state.bdInfoParsed = null;
  state.bdInfoError = '';
  state.bdInfoLoading = true;
  state.bdInfoTarget = targetPath;
  state.bdInfoProgress = 0;
  state.bdInfoProgressTotal = 0;
  state.bdInfoProgressDone = 0;
  state.bdInfoShowAllPlaylists = false;
  state.bdInfoStage = 'list';
  state.bdInfoStageText = 'Lettura playlist BDInfo...';
  if (state.bdInfoRequestId) {
    await window.api.cancelBdInfo?.({ requestId: state.bdInfoRequestId });
  }
  state.bdInfoRequestId = `bdinfo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  updateBdInfoProgressUi();

  if (!bdinfoPath) {
    state.bdInfoLoading = false;
    state.bdInfoError = 'BDInfo non è installato sul server.';
    state.bdInfoStage = 'error';
    state.bdInfoStageText = 'BDInfo non disponibile';
    schedulePreview();
    return;
  }

  const discRoot = getDiscRootPath(targetPath, state.mainVideo);
  state.bdInfoTarget = discRoot;
  const result = await window.api.getBdInfoText?.({
    path: discRoot,
    bdinfoPath,
    requestId: state.bdInfoRequestId,
    listOnly: true
  });
  if (state.targetPath !== targetPath) {
    return;
  }
  state.bdInfoPlaylists = Array.isArray(result?.playlists) ? result.playlists : [];
  const selected = state.bdInfoSelectedPlaylist;
  const listHasSelected = selected && state.bdInfoPlaylists.some((item) => item.playlist === selected);
  if (!state.bdInfoPlaylists.length) {
    state.bdInfoSelectedPlaylist = '';
    state.bdInfoScannedPlaylist = '';
  } else if (!listHasSelected) {
    state.bdInfoSelectedPlaylist = getBdInfoCandidates()[0]?.playlist || '';
  }
  if (!result?.ok) {
    state.bdInfoError = result?.error || 'Errore BDInfo.';
    state.bdInfoStage = 'error';
    state.bdInfoStageText = state.bdInfoError;
  } else {
    state.bdInfoError = '';
    state.bdInfoStage = '';
    state.bdInfoStageText = '';
  }
  state.bdInfoLoading = false;
  updateBdInfoProgressUi();
  logDebug('bdinfo playlists', {
    ok: Boolean(result?.ok),
    error: result?.error || '',
    count: state.bdInfoPlaylists.length,
    path: discRoot,
    requestId: state.bdInfoRequestId || ''
  });
  schedulePreview();
}

async function fetchBdInfo(targetPath, playlistOverride = '') {
  const settings = loadSettings();
  const bdinfoPath = String(settings.bdinfoPath || '').trim();
  state.bdInfoRaw = '';
  state.bdInfoParsed = null;
  state.bdInfoError = '';
  state.bdInfoLoading = true;
  state.bdInfoTarget = targetPath;
  state.bdInfoProgress = 0;
  state.bdInfoProgressTotal = 0;
  state.bdInfoProgressDone = 0;
  state.bdInfoStage = 'start';
  state.bdInfoStageText = 'Avvio BDInfo...';
  if (state.bdInfoRequestId) {
    await window.api.cancelBdInfo?.({ requestId: state.bdInfoRequestId });
  }
  state.bdInfoRequestId = `bdinfo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  updateBdInfoProgressUi();

  if (!bdinfoPath) {
    state.bdInfoLoading = false;
    state.bdInfoError = 'BDInfo non è installato sul server.';
    state.bdInfoStage = 'error';
    state.bdInfoStageText = 'BDInfo non disponibile';
    schedulePreview();
    return;
  }

  const discRoot = getDiscRootPath(targetPath, state.mainVideo);
  state.bdInfoTarget = discRoot;
  const result = await window.api.getBdInfoText?.({
    path: discRoot,
    bdinfoPath,
    requestId: state.bdInfoRequestId,
    playlist: playlistOverride
  });
  if (state.targetPath !== targetPath) {
    return;
  }
  if (Array.isArray(result?.playlists) && result.playlists.length) {
    state.bdInfoPlaylists = result.playlists;
  }
  if (result?.playlist) {
    state.bdInfoSelectedPlaylist = result.playlist;
  } else if (playlistOverride) {
    state.bdInfoSelectedPlaylist = playlistOverride;
  }
  if (!result?.ok) {
    state.bdInfoError = result?.error || 'Errore BDInfo.';
    state.bdInfoRaw = result?.text || '';
    state.bdInfoParsed = null;
    state.bdInfoStage = 'error';
    state.bdInfoStageText = state.bdInfoError;
  } else {
    state.bdInfoRaw = result?.text || '';
    state.bdInfoScannedPlaylist = state.bdInfoSelectedPlaylist;
    state.bdInfoError = '';
    state.bdInfoParsed = null;
    state.bdInfoProgress = 1;
    state.bdInfoStage = 'done';
    state.bdInfoStageText = 'Completato';
    metadataTools.fillFromBdInfo?.();
  }
  state.bdInfoLoading = false;
  updateBdInfoProgressUi();
  logDebug('bdinfo result', {
    ok: Boolean(result?.ok),
    error: result?.error || '',
    bytes: state.bdInfoRaw ? state.bdInfoRaw.length : 0,
    path: discRoot,
    playlist: result?.playlist || playlistOverride || '',
    requestId: state.bdInfoRequestId || ''
  });
  schedulePreview();
}

async function scanSelectedBdInfoPlaylist() {
  if (!state.targetPath || !state.bdInfoSelectedPlaylist || state.bdInfoLoading) {
    return;
  }
  await fetchBdInfo(state.targetPath, state.bdInfoSelectedPlaylist);
}

// ===== Source scanning & load =====
async function loadPath(targetPath) {
  const app = document.querySelector('.app');
  app.classList.add('is-reading');
  let scan;
  try {
    scan = await window.api.scanPath(targetPath);
  } finally {
    app.classList.remove('is-reading');
  }
  if (!scan) {
    return targetPath;
  }
  // Il server può risalire alla cartella del disco.
  targetPath = scan.targetPath;

  uploadOptions.resetFile();
  uploadKit?.resetScreensForSource?.();
  dupeCheck.reset();
  resetAllInputs({ skipPreview: true });
  clearWizardRulesCheck();

  state.lastAutoSuggestKey = '';
  formatAskedForPath = '';
  sourceAskedForPath = '';
  state.targetPath = scan.targetPath;
  state.kind = scan.kind;
  state.videoFiles = scan.videoFiles || [];
  state.mainVideo = scan.mainVideo;
  state.mediaInfo = scan.mediaInfo;
  state.audioLangs = [];
  state.totalSize = scan.totalSize || 0;
  state.bdInfoRaw = '';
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
  state.metadata = null;
  state.sceneInfo = null;
  state.screenshots = [];
  state.screenshotsMeta = null;
  state.lastTorrentPath = '';
  state.episodeMap = {};
  state.lastTagSuggestion = '';
  state.trackerId = '';
  state.trackerName = '';
  state.trackerData = null;
  state.trackerMediaInfoText = '';
  state.trackerMediaInfoReplaced = false;
  state.trackerNeedsReport = false;
  logDebug('scanPath result', {
    kind: scan.kind,
    mainVideo: scan.mainVideo,
    videoCount: state.videoFiles.length,
    mediaInfoError: scan.mediaInfo?.error || ''
  });

  if (scan.mainVideo) {
    const lastDot = scan.mainVideo.lastIndexOf('.');
    state.mainExtension = lastDot !== -1 ? scan.mainVideo.slice(lastDot) : '';
  } else {
    state.mainExtension = '';
  }

  setSelectedPath(targetPath);
  window.scrollTo(0, 0);
  ui.resetSourceBtn.classList.remove('hidden');
  if (scan.kind === 'file' && scan.mainVideo) {
    setScanHint('', '');
  } else if (scan.mainVideo) {
    setScanHint('File analizzato:', getPathBaseName(scan.mainVideo));
  } else if (scan.kind === 'dir') {
    setScanHint('Cartella analizzata:', getPathBaseName(targetPath));
  } else {
    setScanHint('Nessun file analizzato.', '');
  }

  const settings = loadSettings();
  updateTagSuggestion(settings);
  updateTagOptions(settings);

  if (scan.mediaInfo?.error) {
    setMediaInfoBadgeVisible(isBdmvStructure());
    setScanHint('Errore MediaInfo:', scan.mediaInfo.error);
  } else {
    setMediaInfoBadgeVisible(Boolean(scan.mainVideo));
  }

  // Si propone tutto: nulla cambia sul disco finché non si conferma nella finestra.
  const hasFolder = scan.kind === 'dir';
  const hasFiles = !hasFolder || !isDiscStructure();
  ui.renameFolderCheckbox.disabled = !hasFolder;
  ui.renameFolderCheckbox.checked = hasFolder;
  ui.renameFileCheckbox.disabled = !hasFiles;
  ui.renameFileCheckbox.checked = hasFiles;

  // Solo le strutture Blu-ray (BDMV) usano lo scan BDInfo.
  // I DVD (VIDEO_TS) non hanno struttura BD: si affidano a MediaInfo.
  if (scan.kind === 'dir' && isBdmvStructure()) {
    loadBdInfoPlaylists(targetPath);
  }

  if (scan.kind === 'dir') {
    ui.typeSelect.value = metadataTools.guessFolder(targetPath, state.videoFiles, isDiscStructure()).typeHint;
  }

  metadataTools.fillFromMediaInfo();
  // Gli archivi Scene possono metterci secondi: la risposta aggiorna il titolo quando arriva.
  sceneManager.runSceneDetection().then(schedulePreview);
  mkvTagger.openView();
  await autoDetectFromPath();
  sceneManager.applySceneImdb();
  mkvTagger?.syncMetadata();
  mkvTagger?.syncTitle();
  arrTools.update();
  // Finalizza il piano di rinomina (format/source/nome) prima di eventuali
  // operazioni successive.
  await refreshPreview();
  schedulePreview();
  return targetPath;
}

// ===== Upload wizard integration =====
const pickFromSource = (options) =>
  pickPath({
    ...options,
    start: state.kind === 'dir' ? state.targetPath : String(state.targetPath || '').replace(/\/[^/]*$/, ''),
    listFiles: (path) => window.api.listFiles(path),
    showToast
  });
const uploadOptions = createUploadOptions({
  loadSettings,
  saveSettings,
  showToast,
  pickFolder: () => pickFromSource({ title: 'Cartella con le immagini dei menu' }),
  pickTextFile: async () => {
    const path = await pickFromSource({ title: 'Testo per la descrizione', extensions: ['.txt', '.nfo'] });
    return path ? (await window.api.readTextFile(path)).text : '';
  },
  onTitleChange: () => {
    if (uploadKit.buildUploadTitle().overridden) {
      showToast('Il titolo è stato modificato a mano: l’opzione non lo cambia.', 'warning');
    }
    refreshMainUploadTitle();
  },
  onDescriptionChange: () => {
    if (state.targetPath) {
      uploadKit.refreshUploadDescription();
    }
  }
});
const releaseCard = createReleaseCard({
  copyToClipboard,
  getData: () => ({
    metadata: state.metadata,
    form: getFormState(),
    mediaInfo: state.mediaInfo,
    bdInfo: state.bdInfoParsed,
    sourcePath: state.targetPath,
    totalSize: state.totalSize,
    fileCount: state.videoFiles.length,
    ids: uploadKit.buildUploadIds()
  })
});
const uploadKit = createUploadKit({
  uploadOptions,
  buildMediaInfoShort: metadataTools.buildMediaInfoShort,
  computeBaseName: renameTools.computeBaseName,
  getAudioOverrides: renameTools.getAudioOverrides,
  getTorrentNameSuggestion: renameTools.getTorrentNameSuggestion,
  copyToClipboard,
  getFormState,
  getMissingRenameRequirements: renameTools.getMissingRenameRequirements,
  getPathBaseName,
  loadSettings,
  metadataTools,
  logDebug,
  getDupeResult: () => dupeCheck.getResult(),
  getDuplicateQuery: () => dupeCheck.getQuery(),
  rememberIds: () => autoDetectFlow.rememberIds(),
  onChecksChange: refreshUploadChecks,
  getChecks: readUploadChecks,
  saveSettings,
  showUploadOptions: () => {
    releaseCard.show('opzioni');
    uploadOptions.show();
  },
  showUploadSection,
  openConfirmModal,
  setHint,
  showToast,
  updateFfmpegHint,
  onUploadTitleChange: () => refreshMainUploadTitle(),
  resetSource,
  closeUploadWizard
});
uploadKit.initUploadKitEvents();

const arrTools = createArrTools({
  ui,
  loadSettings,
  getSettings,
  getFormState,
  getReleaseName: () => {
    const form = getFormState();
    const series = form.type !== 'movie' && state.kind === 'dir';
    return renameTools.computeBaseName(form, {
      ...(series && { type: 'tv-season', season: form.season || '1' }),
      separatorStyle: 'dots',
      tag: /^nogroup$/i.test(form.tag) ? '' : form.tag,
      ...renameTools.getAudioOverrides()
    });
  },
  isFullDisc: () => ui.formatSelect.value === 'Full Disc',
  setHint,
  showToast
});

// ===== Storico upload =====
const uploadHistory = createUploadHistory({
  ui,
  showToast,
  copyToClipboard,
  openConfirmModal,
  getJobDir: uploadKit.getJobDir,
  logDebug
});
uploadHistory.init();
const scheduledUploads = createScheduledUploads({ showToast, openConfirmModal, onDone: uploadHistory.open });
createSettingsSearch();
initNotificationTools({ getSettings, setHint });
const stats = createStats({ root: document.getElementById('statsView'), showToast, openConfirmModal });
initNavigation({
  onOpen: {
    storico: () => {
      scheduledUploads.load();
      uploadHistory.open();
    },
    statistiche: stats.open,
    mkv: () => mkvTagger.openView(),
    impostazioni: showSettingsPage
  },
  onLeave: {
    impostazioni: () => {
      if (settingsDirty) {
        showToast('Hai modifiche alle impostazioni non salvate.', 'warning');
      }
    }
  }
});


// ===== Scene detection (srrdb + predb) =====
const sceneManager = createSceneManager({
  ui,
  logDebug,
  showToast,
  loadSettings,
  isDiscStructure,
  refreshMainUploadTitle: () => refreshMainUploadTitle()
});
sceneManager.initSceneEvents();

// ===== Titolo Upload (pagina principale) =====
function refreshMainUploadTitle() {
  if (!ui.mainUploadTitleInput) {
    return;
  }
  releaseCard.render();
  const { title, overridden } = uploadKit.buildUploadTitle();
  // Non sovrascrivere se l'utente sta editando direttamente il campo
  if (ui.mainUploadTitleInput.dataset.editing === 'true') {
    return;
  }
  ui.mainUploadTitleInput.value = title || '-';
  mkvTagger?.syncTitle();
  arrTools.update();
  if (ui.mainUploadTitleHint) {
    ui.mainUploadTitleHint.textContent = overridden ? 'Titolo modificato manualmente.' : '';
  }
}

if (ui.copyMainUploadTitleBtn) {
  ui.copyMainUploadTitleBtn.addEventListener('click', () => {
    copyToClipboard(ui.mainUploadTitleInput?.value || '', 'Titolo copiato.');
  });
}

if (ui.editMainUploadTitleBtn && ui.mainUploadTitleInput) {
  ui.editMainUploadTitleBtn.addEventListener('click', () => {
    const isEditing = ui.mainUploadTitleInput.dataset.editing === 'true';
    if (!isEditing) {
      ui.mainUploadTitleInput.readOnly = false;
      ui.mainUploadTitleInput.dataset.editing = 'true';
      ui.mainUploadTitleInput.classList.add('editing');
      ui.editMainUploadTitleBtn.classList.add('editing');
      ui.editMainUploadTitleBtn.setAttribute('aria-label', 'Blocca titolo upload');
      ui.editMainUploadTitleBtn.title = 'Blocca titolo';
      ui.mainUploadTitleInput.focus();
      ui.mainUploadTitleInput.select();
      return;
    }
    ui.mainUploadTitleInput.readOnly = true;
    ui.mainUploadTitleInput.dataset.editing = 'false';
    ui.mainUploadTitleInput.classList.remove('editing');
    ui.editMainUploadTitleBtn.classList.remove('editing');
    ui.editMainUploadTitleBtn.setAttribute('aria-label', 'Modifica titolo upload');
    ui.editMainUploadTitleBtn.title = 'Modifica titolo';
    // Sincronizza override nell'upload-kit e aggiorna anche il campo nel wizard
    uploadKit.syncUploadTitleOverride(ui.mainUploadTitleInput.value);
    refreshMainUploadTitle();
  });
}

if (ui.mainUploadTitleInput) {
  ui.mainUploadTitleInput.addEventListener('input', () => {
    if (ui.mainUploadTitleInput.readOnly) {
      return;
    }
    // È un'area di testo solo per andare a capo da sola: il titolo resta su una riga.
    ui.mainUploadTitleInput.value = ui.mainUploadTitleInput.value.replace(/[\r\n]+/g, ' ');
    uploadKit.syncUploadTitleOverride(ui.mainUploadTitleInput.value);
    if (ui.mainUploadTitleHint) {
      ui.mainUploadTitleHint.textContent = 'Titolo modificato manualmente.';
    }
  });
}

// ===== Event bindings =====
ui.resetSourceBtn.addEventListener('click', () => {
  resetSource();
});

ui.changeSourceBtn.addEventListener('click', () => {
  setBrowserOpen(!document.querySelector('.app').classList.contains('browser-open'));
});

const fileBrowser = createFileBrowser({
  container: document.getElementById('fileBrowser'),
  listFiles: (path) => window.api.listFiles(path),
  searchFiles: (request) => window.api.searchFiles(request),
  onSelect: loadPath,
  showToast
});


document.getElementById('logoutBtn').addEventListener('click', async () => {
  await window.api.logout().catch(() => {});
  window.location.assign('/login');
});


if (ui.applyNameSuggestBtn) {
  ui.applyNameSuggestBtn.addEventListener('click', () => {
    // Reset flag manual su tutti i campi rilevabili automaticamente
    [
      ui.resolutionInput,
      ui.videoCodecInput,
      ui.audioCodecInput,
      ui.audioChannelsInput,
      ui.audioMetaInput,
      ui.languageTagInput,
      ui.formatSelect,
      ui.sourceInput,
      ui.serviceInput,
      ui.repackSelect,
      ui.hdrCheckbox,
      ui.hdr10plusCheckbox,
      ui.dvCheckbox
    ].forEach((input) => {
      if (input) {
        input.dataset.manual = 'false';
        input.dataset.auto = 'false';
      }
    });
    // Re-applica i dati MediaInfo (codec, risoluzione, audio, lingua)
    metadataTools.fillFromMediaInfo();
    // Forza re-apply suggerimenti formato/servizio/sorgente azzerando la chiave cache
    state.lastAutoSuggestKey = null;
    updateFormatServiceSuggest();
  });
}

ui.autoDetectBtn.addEventListener('click', async () => {
  await manualDetectFromInputs();
});

ui.autoDetectToggle.addEventListener('change', async () => {
  updateAutoDetectControls();
  if (ui.autoDetectToggle.checked) {
    await autoDetectFromPath();
    mkvTagger?.syncMetadata();
    mkvTagger?.syncTitle();
  }
});

ui.openRenameBtn.addEventListener('click', async () => {
  await refreshPreview();
  openRenameModal();
});
ui.closeRenameBtn.addEventListener('click', closeRenameModal);
ui.renameModal.querySelector('.modal-backdrop').addEventListener('click', closeRenameModal);
ui.skipRenameBtn.addEventListener('click', () => {
  renameAskedForPath = state.targetPath;
  closeRenameModal();
  openUploadWizard();
});
ui.askRenameCheckbox.addEventListener('change', () => {
  saveSettings({ askRename: ui.askRenameCheckbox.checked }).catch((error) => showToast(error.message, 'error'));
});

ui.applyRenameBtn.addEventListener('click', async () => {
  const shownPlanId = renamePlan?.planId;
  const { folderName, fileRenames } = renameTools.buildRenameTargets();
  const payload = {
    targetPath: state.targetPath,
    renameFiles: ui.renameFileCheckbox.checked && !isDiscStructure(),
    renameFolder: state.kind === 'dir' && ui.renameFolderCheckbox.checked,
    folderName: state.kind === 'dir' ? folderName : '',
    fileRenames
  };
  // Si applica solo il piano che si vede nella finestra: planId lo identifica.
  const plan = await window.api.previewRename(payload);
  if (plan.blocked || !plan.ops.length || plan.planId !== shownPlanId) {
    setHint(ui.renameHint, 'I nomi proposti sono cambiati: ricontrollali e conferma di nuovo.');
    await refreshPreview();
    return;
  }
  payload.planId = plan.planId;

  ui.applyRenameBtn.disabled = true;
  const result = await window.api.applyRename(payload);
  logDebug('applyRename result', result);
  if (!result.ok) {
    // Il server applica tutto o niente: i percorsi restano quelli di prima.
    const warning = result.warnings.join(' ') || 'Errore nella rinomina.';
    setHint(ui.renameHint, warning);
    showToast(warning, 'error');
    await refreshPreview();
    await fileBrowser.refresh(state.targetPath);
    return;
  }
  const openWizard = continueToWizard;
  closeRenameModal();
  showToast('Rinomina completata.', 'success');
  renameTools.applyRenameResults(result, payload);
  renameAskedForPath = state.targetPath;
  await mkvTagger.refreshPaths();
  await refreshPreview();
  await fileBrowser.refresh(state.targetPath);
  if (openWizard) {
    openUploadWizard();
  }
});

if (ui.generateTorrentBtn) {
  ui.generateTorrentBtn.addEventListener('click', async () => {
    if (!state.targetPath) {
      setHint(ui.torrentHint, 'Seleziona un file o una cartella.');
      return;
    }

    const settings = loadSettings();
    const baseOutputDir = ui.torrentOutputInput?.value.trim() || '';
    const outputName = ui.torrentNameInput?.value.trim() || '';
    const announce = getAnnounceUrlFromSettings(settings);
    let outputDir = '';
    if (baseOutputDir) {
      const safeTitle = outputName
        .replace(/[\\/:*?"<>|']+/g, '')
        .replace(/\s+/g, '.')
        .replace(/\.+$/g, '') || 'job';
      const separator = baseOutputDir.includes('\\') ? '\\' : '/';
      const trimmed = baseOutputDir.replace(/[\\/]+$/, '');
      outputDir = `${trimmed}${separator}${safeTitle}`;
    }

    if (!announce) {
      setHint(ui.torrentHint, 'Imposta il PID/announce nelle Impostazioni.');
      return;
    }
    if (!baseOutputDir) {
      setHint(ui.torrentHint, 'Seleziona la cartella di output.');
      return;
    }
    if (!outputName) {
      setHint(ui.torrentHint, 'Inserisci un nome per il file .torrent.');
      return;
    }

    setHint(ui.torrentHint, 'Generazione in corso...');
    currentTorrentRequestId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    resetTorrentLog();
    setTorrentGeneratorHint(settings.torrentMkbrrPath ? 'mkbrr' : 'node');
    setTorrentProgress(0);
    setTorrentStage('hashing');
    const payload = {
      targetPath: state.targetPath,
      outputDir,
      requestId: currentTorrentRequestId,
      mkbrrWorkers: settings.torrentMkbrrWorkers,
      maxPieceMiB: uploadOptions.value('maxPiece')
    };
    ui.generateTorrentBtn.disabled = true;
    state.lastTorrentPath = '';
    refreshUploadChecks();
    ui.cancelTorrentBtn.classList.remove('hidden');
    const result = await window.api.createTorrent(payload);
    ui.generateTorrentBtn.disabled = false;
    ui.cancelTorrentBtn.classList.add('hidden');
    refreshUploadChecks();
    if (state.targetPath !== payload.targetPath) {
      // Nel frattempo è stata scelta un'altra sorgente.
      showToast(result?.ok ? 'Torrent creato per la sorgente precedente.' : result?.error || 'Errore nella generazione.', 'info');
      return;
    }
    logDebug('createTorrent result', result);
    if (result?.ok) {
      state.lastTorrentPath = result.outputPath || '';
      refreshUploadChecks();
      const toastMessage = result.warning
        ? `Torrent creato. ${result.warning}`
        : 'Torrent creato.';
      showToast(toastMessage, result.warning ? 'warning' : 'success');
      setHint(ui.torrentHint, `Creato: ${result.outputPath}`);
      setTorrentGeneratorHint(result.generator || (settings.torrentMkbrrPath ? 'mkbrr' : 'node'));
      setTorrentProgress(1);
      setTorrentStage('done');
      uploadKit.saveMediaInfoToJobDir?.();
    } else {
      setHint(ui.torrentHint, result?.error || 'Errore nella generazione.');
      resetTorrentProgress();
      // Se quello di prima è ancora buono si riprende.
      await uploadKit.restoreJobStateIfNeeded();
      refreshUploadChecks();
    }
  });
}

ui.cancelTorrentBtn.addEventListener('click', () => window.api.cancelTorrent(currentTorrentRequestId));

// Health Check modal
ui.appHealth.addEventListener('click', () => openHealthCheckModal());
if (ui.closeHealthCheckBtn) {
  ui.closeHealthCheckBtn.addEventListener('click', () => {
    ui.healthCheckModal?.classList.add('hidden');
  });
}
if (ui.healthCheckModal) {
  ui.healthCheckModal.addEventListener('click', (event) => {
    if (event.target.classList.contains('modal-backdrop')) {
      ui.healthCheckModal.classList.add('hidden');
    }
  });
}

for (const type of ['input', 'change', 'click']) {
  ui.settingsPage.addEventListener(type, updateSettingsDirtyFlag);
}
window.addEventListener('beforeunload', (event) => {
  if (settingsDirty) {
    event.preventDefault();
  }
});

if (ui.openUploadWizardBtn) {
  ui.openUploadWizardBtn.addEventListener('click', startUploadWizard);
}
ui.uploadChecks.addEventListener('click', (event) => {
  const chip = event.target.closest('[data-target]');
  if (chip) {
    showUploadSection(chip.dataset.target);
  }
});
if (ui.closeUploadWizardBtn) {
  ui.closeUploadWizardBtn.addEventListener('click', closeUploadWizard);
}
if (ui.uploadWizardModal) {
  ui.uploadWizardModal.addEventListener('click', (event) => {
    if (event.target.classList.contains('modal-backdrop')) {
      closeUploadWizard();
    }
  });
}
if (ui.themeToggle) {
  ui.themeToggle.addEventListener('click', () => {
    const nextTheme = document.body.classList.contains('light') ? 'dark' : 'light';
    applyTheme(nextTheme);
    saveTheme(nextTheme);
  });
}


ui.mediaInfoBadge.addEventListener('click', async () => {
  if (!ui.mediaInfoBadge.classList.contains('clickable')) {
    return;
  }
  await showMediaInfoReport();
});

ui.closeMediaInfoBtn.addEventListener('click', closeMediaInfoModal);

bindConfirmHandlers();
mkvTagger.bind();

if (window.api?.onTorrentProgress) {
  window.api.onTorrentProgress((data) => {
    if (!data) {
      return;
    }
    if (currentTorrentRequestId && data.requestId !== currentTorrentRequestId) {
      return;
    }
    if (typeof data.progress === 'number') {
      setTorrentProgress(data.progress);
    }
    if (data.stage) {
      setTorrentStage(data.stage);
    }
    if (data.generator) {
      setTorrentGeneratorHint(data.generator);
    }
    if (data.logLine) {
      appendTorrentLog(data.logLine);
    }
  });
}

if (window.api?.onBdInfoProgress) {
  window.api.onBdInfoProgress((data) => {
    if (!data) {
      return;
    }
    if (data.requestId && state.bdInfoRequestId && data.requestId !== state.bdInfoRequestId) {
      return;
    }
    if (state.bdInfoTarget && data.targetPath && data.targetPath !== state.bdInfoTarget) {
      return;
    }
    if (typeof data.totalM2ts === 'number') {
      state.bdInfoProgressTotal = Math.max(0, data.totalM2ts);
    }
    if (typeof data.processedM2ts === 'number') {
      state.bdInfoProgressDone = Math.max(0, data.processedM2ts);
    }
    if (typeof data.progress === 'number') {
      state.bdInfoProgress = Math.max(0, Math.min(1, data.progress));
    } else if (state.bdInfoProgressTotal > 0 && Number.isFinite(state.bdInfoProgressDone)) {
      state.bdInfoProgress = Math.max(
        0,
        Math.min(1, state.bdInfoProgressDone / state.bdInfoProgressTotal)
      );
    }
    if (data.stage) {
      state.bdInfoStage = data.stage;
    }
    if (data.text) {
      state.bdInfoStageText = data.text;
    }
    updateBdInfoProgressUi();
  });
}
ui.mediaInfoModal.addEventListener('click', (event) => {
  if (event.target.classList.contains('modal-backdrop')) {
    closeMediaInfoModal();
  }
});

document.querySelectorAll('.icon-button[data-target]').forEach((button) => {
  const targetId = button.dataset.target;
  const input = document.getElementById(targetId);
  if (!input) {
    return;
  }
  setSecretVisibility(input, button, false);
  // Un segreto già salvato è solo un segnaposto: al focus si seleziona per sostituirlo.
  input.addEventListener('focus', () => {
    if (input.value.includes('•')) {
      input.select();
    }
  });
  button.addEventListener('click', () => {
    const visible = input.type === 'password';
    setSecretVisibility(input, button, visible);
  });
});

document.querySelectorAll('.key-verify').forEach((button) => {
  button.addEventListener('click', () => {
    verifyApiKey(button);
  });
});

['omdbKeyInput', 'tmdbKeyInput', 'tvdbKeyInput'].forEach((id) => {
  const input = document.getElementById(id);
  if (!input) {
    return;
  }
  input.addEventListener('input', () => {
    const button = document.querySelector(`.key-verify[data-input="${id}"]`);
    if (button) {
      setKeyVerifyState(button, '', '');
    }
  });
});

ui.openDebugBtn.addEventListener('click', openDebugModal);
ui.closeDebugBtn.addEventListener('click', closeDebugModal);
ui.clearDebugBtn.addEventListener('click', () => {
  debugState.buffer = [];
  updateDebugLogView();
});
if (ui.saveDebugBtn) {
  ui.saveDebugBtn.addEventListener('click', async () => {
    const content = debugState.buffer.length ? debugState.buffer.join('\n') : '';
    if (!content) return;
    const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-');
    await window.api?.saveFile({ defaultName: `shri-log-${stamp}.txt`, content });
  });
}
ui.debugModal.addEventListener('click', (event) => {
  if (event.target.classList.contains('modal-backdrop')) {
    closeDebugModal();
  }
});

ui.openRulesBtn.addEventListener('click', openRulesModal);
ui.closeRulesBtn.addEventListener('click', closeRulesModal);
ui.rulesModal.addEventListener('click', (event) => {
  if (event.target.classList.contains('modal-backdrop')) {
    closeRulesModal();
  }
});

if (ui.openGroupDefaultsBtn) {
  ui.openGroupDefaultsBtn.addEventListener('click', openGroupDefaultsModal);
}
if (ui.closeGroupDefaultsBtn) {
  ui.closeGroupDefaultsBtn.addEventListener('click', closeGroupDefaultsModal);
}
if (ui.groupDefaultsModal) {
  ui.groupDefaultsModal.addEventListener('click', (event) => {
    if (event.target.classList.contains('modal-backdrop')) {
      closeGroupDefaultsModal();
    }
  });
}

setupDropdown(ui.serviceDropdown, ui.serviceInputBtn, ui.serviceInput, ui.serviceDropdownMenu);
setupDropdown(ui.formatDropdown, ui.formatSelectBtn, ui.formatSelect, ui.formatDropdownMenu);
setupDropdown(
  ui.repackDropdown,
  ui.repackSelectBtn,
  ui.repackSelect,
  ui.repackDropdown.querySelector('.dropdown-menu')
);
setupDropdown(ui.sourceDropdown, ui.sourceInputBtn, ui.sourceInput, ui.sourceDropdownMenu);
setupDropdown(ui.resolutionDropdown, ui.resolutionSelectBtn, ui.resolutionInput, ui.resolutionDropdownMenu);
setupDropdown(ui.videoCodecDropdown, ui.videoCodecSelectBtn, ui.videoCodecInput, ui.videoCodecDropdownMenu);
setupDropdown(ui.audioCodecDropdown, ui.audioCodecSelectBtn, ui.audioCodecInput, ui.audioCodecDropdownMenu);
setupDropdown(ui.audioChannelsDropdown, ui.audioChannelsSelectBtn, ui.audioChannelsInput, ui.audioChannelsDropdownMenu);
ui.optionGroupTag.addEventListener('change', () => {
  // Il trattino lo aggiunge già il nome. Campo vuoto: torna il tag rilevato.
  const tag = ui.optionGroupTag.value.trim().replace(/^[-\s]+/, '').replace(/\s+/g, '');
  setDropdownValue(ui.tagInput, ui.tagInputBtn, tag, tag || 'Seleziona tag gruppo');
  if (!tag) {
    ui.tagInput.dataset.manual = 'false';
  }
  updateTagOptions(loadSettings());
});
ui.tagInput.addEventListener('input', () => {
  ui.optionGroupTag.value = ui.tagInput.value;
});
setupDropdown(ui.tagDropdown, ui.tagInputBtn, ui.tagInput, ui.tagDropdownMenu);
updateVideoCodecMenu();

document.addEventListener('click', (event) => {
  const external = event.target.closest('[data-external]');
  if (external) {
    event.preventDefault();
    const url = external.getAttribute('data-external') || external.getAttribute('href') || '';
    if (url) {
      window.api.openExternal(url);
    }
    return;
  }
  if (!event.target.closest('.dropdown')) {
    closeAllDropdowns();
  }
});

ui.saveSettingsBtn.addEventListener('click', async () => {
  try {
    await saveSettings(getSettings());
  } catch (error) {
    showToast(error.message, 'error');
    return;
  }
  applySettingsToUI(loadSettings());
  arrTools.update();
  showToast('Impostazioni salvate.', 'success');
  refreshSettingsSnapshot();
});

if (ui.qbitTestBtn) {
  ui.qbitTestBtn.addEventListener('click', async () => {
    const settings = getSettings();
    if (!settings.qbitHost || !settings.qbitUsername || !settings.qbitPassword) {
      setHint(ui.qbitTestHint, 'Completa host, username e password.');
      showToast('Configura qBittorrent prima del test.', 'warning');
      return;
    }
    if (!window.api?.qbitTest) {
      showToast('Test qBittorrent non disponibile.', 'warning');
      return;
    }
    ui.qbitTestBtn.disabled = true;
    setHint(ui.qbitTestHint, 'Verifica in corso...');
    try {
      const result = await window.api.qbitTest({
        host: settings.qbitHost,
        port: settings.qbitPort,
        https: settings.qbitHttps,
        username: settings.qbitUsername,
        password: settings.qbitPassword,
        allowInsecure: settings.qbitAllowSelfSigned === true
      });
      if (result?.ok) {
        const version = result.version ? ` (v${result.version})` : '';
        setHint(ui.qbitTestHint, `Connessione OK${version}.`);
        showToast(`qBittorrent OK${version}`, 'success');
      } else {
        const error = result?.error || 'Errore connessione.';
        setHint(ui.qbitTestHint, error);
        showToast(error, 'error');
      }
    } finally {
      ui.qbitTestBtn.disabled = false;
    }
  });
}

if (ui.transmissionTestBtn) {
  ui.transmissionTestBtn.addEventListener('click', async () => {
    const settings = getSettings();
    if (!settings.transmissionHost) {
      setHint(ui.transmissionTestHint, 'Completa host e porta.');
      showToast('Configura Transmission prima del test.', 'warning');
      return;
    }
    if (!window.api?.transmissionTest) {
      showToast('Test Transmission non disponibile.', 'warning');
      return;
    }
    ui.transmissionTestBtn.disabled = true;
    setHint(ui.transmissionTestHint, 'Verifica in corso...');
    try {
      const result = await window.api.transmissionTest({
        host: settings.transmissionHost,
        port: settings.transmissionPort,
        https: settings.transmissionHttps,
        username: settings.transmissionUsername,
        password: settings.transmissionPassword
      });
      if (result?.ok) {
        const version = result.version ? ` (v${result.version})` : '';
        setHint(ui.transmissionTestHint, `Connessione OK${version}.`);
        showToast(`Transmission OK${version}`, 'success');
      } else {
        const error = result?.error || 'Errore connessione.';
        setHint(ui.transmissionTestHint, error);
        showToast(error, 'error');
      }
    } finally {
      ui.transmissionTestBtn.disabled = false;
    }
  });
}

ui.languageTagInput.addEventListener('input', () => {
  ui.languageTagInput.dataset.manual = 'true';
});

ui.originalLanguageInput.addEventListener('input', () => {
  if (!ui.languageTagInput.dataset.manual || ui.languageTagInput.dataset.manual === 'false') {
    ui.languageTagInput.value = metadataTools.buildLanguageTag(state.audioLangs, ui.originalLanguageInput.value);
  }
  schedulePreview();
});

if (ui.qbitSavePathInput) {
  ui.qbitSavePathInput.addEventListener('input', () => {
    updateQbitMappingHint({ qbitSavePath: ui.qbitSavePathInput.value.trim() });
  });
}

if (ui.transmissionSavePathInput) {
  ui.transmissionSavePathInput.addEventListener('input', () => {
    updateQbitMappingHint({ torrentClient: 'transmission', transmissionSavePath: ui.transmissionSavePathInput.value.trim() });
  });
}

initPathMapUi();

if (ui.multiEpisodeToggle) {
  ui.multiEpisodeToggle.addEventListener('change', () => {
    if (ui.multiEpisodeToggle.checked) {
      if (!ui.episodeTitleInput.dataset.manual || ui.episodeTitleInput.dataset.manual === 'false') {
        setInputAuto(ui.episodeTitleInput, '');
      }
    }
  });
}

if (ui.torrentClientSelect) {
  ui.torrentClientSelect.addEventListener('change', () => {
    const settings = getSettings();
    updateClientSections(settings);
    updateQbitMappingHint(settings);
  });
}

[
  ui.typeSelect,
  ui.formatSelect,
  ui.titleInput,
  ui.yearInput,
  ui.includeYear,
  ui.seasonInput,
  ui.episodeInput,
  ui.episodeTitleInput,
  ui.partInput,
  ui.originalLanguageInput,
  ui.languageTagInput,
  ui.audioCodecInput,
  ui.audioChannelsInput,
  ui.audioMetaInput,
  ui.resolutionInput,
  ui.videoCodecInput,
  ui.uhdCheckbox,
  ui.hdrCheckbox,
  ui.hdr10plusCheckbox,
  ui.dvCheckbox,
  ui.threeDCheckbox,
  ui.editionInput,
  ui.hybridCheckbox,
  ui.repackSelect,
  ui.serviceInput,
  ui.sourceInput,
  ui.regionInput,
  ui.tagInput,
  ui.renameFileCheckbox,
  ui.renameFolderCheckbox,
  ui.multiEpisodeToggle,
  ui.imdbInput,
  ui.tvdbInput,
  ui.malInput
].forEach((element) => {
  element.addEventListener('input', () => {
    if (element.dataset.auto === 'true') {
      element.dataset.auto = 'false';
    } else {
      element.dataset.manual = 'true';
    }
    setAutoFieldState(element, false);
    schedulePreview();
  });
  element.addEventListener('change', () => {
    if (element === ui.formatSelect && state.mediaInfo) {
      logDebug?.('format change: reset video codec', {
        format: ui.formatSelect.value || '',
        prevVideoCodec: ui.videoCodecInput?.value || ''
      });
      resetDropdown(ui.videoCodecInput, ui.videoCodecSelectBtn, 'Seleziona codec');
      metadataTools.fillFromMediaInfo();
      if (
        state.kind === 'tracker' &&
        state.trackerVideoCodecFallback &&
        !ui.videoCodecInput.value
      ) {
        if (ui.videoCodecSelectBtn) {
          setDropdownAuto(
            ui.videoCodecInput,
            ui.videoCodecSelectBtn,
            state.trackerVideoCodecFallback,
            state.trackerVideoCodecFallback
          );
        } else {
          setInputAuto(ui.videoCodecInput, state.trackerVideoCodecFallback);
        }
      }
      logDebug?.('format change: after MediaInfo fill', {
        videoCodec: ui.videoCodecInput?.value || ''
      });
    }
    if (element === ui.formatSelect) {
      updateVideoCodecMenu();
    }
    schedulePreview();
  });
});

// ===== App bootstrap =====
const initialSettings = loadSettings();
applySettingsToUI(initialSettings);
refreshSettingsSnapshot();
applyTheme(loadTheme());
updateAutoDetectControls();
updateVisibility();
updateVideoCodecMenu();
refreshPreview();
updateAppVersionLabel();
checkForAppUpdate();

logDebug('Renderer loaded');
