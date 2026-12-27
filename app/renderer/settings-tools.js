// Interfaccia delle impostazioni. I valori stanno sul server (server/settings.js):
// i segreti già salvati arrivano solo come segnaposto.
import { getChosenHosts, getHostProblem, isHostReady } from './image-hosts.js';
import { ANNOUNCE_BASE } from './constants.js';

// Normalizza i mapping di percorso in un array di { local, remote }.
function normalizePathMappings(value) {
  return (Array.isArray(value) ? value : [])
    .map((item) => ({
      local: String(item?.local || '').trim(),
      remote: String(item?.remote || '').trim()
    }))
    .filter((item) => item.local || item.remote);
}

export function createSettingsTools({
  ui,
  updateTagSuggestion,
  updateTagOptions,
  loadServiceDefaults,
  updateServiceOptions,
  schedulePreview
}) {
  function extractPasskeyFromAnnounce(url) {
    if (!url) {
      return '';
    }
    const base = ANNOUNCE_BASE.toLowerCase();
    const normalized = String(url).trim();
    if (normalized.toLowerCase().startsWith(base)) {
      return normalized.slice(base.length);
    }
    return '';
  }

  function resolveAnnounceInput(value) {
    const cleaned = String(value || '').trim();
    if (!cleaned) {
      return { announceUrl: '', passkey: '' };
    }
    if (/^https?:\/\//i.test(cleaned)) {
      const passkey = extractPasskeyFromAnnounce(cleaned);
      return { announceUrl: cleaned, passkey };
    }
    return { announceUrl: `${ANNOUNCE_BASE}${cleaned}`, passkey: cleaned };
  }

  function getAnnounceUrlFromSettings(settings) {
    if (settings?.torrentPasskey) {
      return `${ANNOUNCE_BASE}${settings.torrentPasskey}`;
    }
    if (settings?.torrentAnnounceUrl) {
      return settings.torrentAnnounceUrl;
    }
    return '';
  }

  function loadSettings() {
    const settings = window.api.getSettings();
    settings.qbitPathMappings = normalizePathMappings(settings.qbitPathMappings);
    settings.transmissionPathMappings = normalizePathMappings(settings.transmissionPathMappings);
    settings.radarrPathMappings = normalizePathMappings(settings.radarrPathMappings);
    settings.sonarrPathMappings = normalizePathMappings(settings.sonarrPathMappings);
    return settings;
  }

  function saveSettings(settings) {
    return window.api.saveSettings(settings);
  }

  function updateFfmpegHint(settings) {
    if (!ui.ffmpegHint) {
      return;
    }
    const hasPath = Boolean(settings?.ffmpegPath);
    const prefix = hasPath ? '' : 'FFmpeg non configurato. ';
    ui.ffmpegHint.innerHTML = `${prefix}Puoi scaricarlo <a href="https://github.com/BtbN/FFmpeg-Builds/releases" data-external="https://github.com/BtbN/FFmpeg-Builds/releases">QUI</a>.`;
  }

  function pathMapContainer(client) {
    return ui[`${client}PathMapList`];
  }

  function createPathMapRow(client, local = '', remote = '') {
    const row = document.createElement('div');
    row.className = 'path-map-row';

    const localInput = document.createElement('input');
    localInput.type = 'text';
    localInput.className = 'path-map-local';
    localInput.placeholder = 'Percorso qui (es. /serie)';
    localInput.value = local;

    const arrow = document.createElement('span');
    arrow.className = 'path-map-arrow';
    arrow.textContent = '\u2192';
    arrow.setAttribute('aria-hidden', 'true');

    const remoteInput = document.createElement('input');
    remoteInput.type = 'text';
    remoteInput.className = 'path-map-remote';
    remoteInput.placeholder = `Percorso ${{ radarr: 'in Radarr', sonarr: 'in Sonarr' }[client] || 'sul client'} (es. /mnt/media/serie)`;
    remoteInput.value = remote;

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'secondary small path-map-remove';
    removeBtn.textContent = '\u2212';
    removeBtn.setAttribute('aria-label', 'Rimuovi mapping');
    removeBtn.addEventListener('click', () => {
      const container = pathMapContainer(client);
      row.remove();
      if (container) {
        container.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });

    row.append(localInput, arrow, remoteInput, removeBtn);
    return row;
  }

  function renderPathMapRows(client, mappings) {
    const container = pathMapContainer(client);
    if (!container) {
      return;
    }
    container.replaceChildren();
    const list = Array.isArray(mappings) ? mappings : [];
    if (!list.length) {
      container.appendChild(createPathMapRow(client));
      return;
    }
    list.forEach((item) => {
      container.appendChild(createPathMapRow(client, item?.local || '', item?.remote || ''));
    });
  }

  function readPathMapRows(client) {
    const container = pathMapContainer(client);
    if (!container) {
      return [];
    }
    const result = [];
    container.querySelectorAll('.path-map-row').forEach((row) => {
      const local = row.querySelector('.path-map-local')?.value.trim() || '';
      const remote = row.querySelector('.path-map-remote')?.value.trim() || '';
      if (local || remote) {
        result.push({ local, remote });
      }
    });
    return result;
  }

  function addPathMapRow(client) {
    const container = pathMapContainer(client);
    if (!container) {
      return;
    }
    const row = createPathMapRow(client);
    container.appendChild(row);
    row.querySelector('.path-map-local')?.focus();
    container.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function initPathMapUi() {
    for (const client of ['qbit', 'transmission', 'radarr', 'sonarr']) {
      ui[`${client}PathMapAddBtn`].addEventListener('click', () => addPathMapRow(client));
    }
  }

  function updateQbitMappingHint(settings) {
    const client = settings?.torrentClient || 'qbit';
    const isTransmission = client === 'transmission';
    const savePath = isTransmission
      ? String(settings?.transmissionSavePath || '').trim()
      : String(settings?.qbitSavePath || '').trim();
    const disableMapping = Boolean(savePath);
    if (ui.qbitMappingHint) {
      ui.qbitMappingHint.textContent = disableMapping
        ? 'Mapping ignorato quando Save path è impostato.'
        : "Serve se il client vede i file con un percorso diverso, per esempio su un altro server.";
    }
    if (ui.transmissionMappingHint) {
      ui.transmissionMappingHint.textContent = disableMapping
        ? 'Mapping ignorato quando Save path è impostato.'
        : "Serve se il client vede i file con un percorso diverso, per esempio su un altro server.";
    }
  }

  function updateClientSections(settings) {
    const client = settings?.torrentClient || 'qbit';
    if (ui.torrentClientSelect) {
      ui.torrentClientSelect.value = client;
    }
    if (ui.qbitSettingsSection) {
      ui.qbitSettingsSection.classList.toggle('hidden', client !== 'qbit');
    }
    if (ui.transmissionSettingsSection) {
      ui.transmissionSettingsSection.classList.toggle('hidden', client !== 'transmission');
    }
    if (ui.qbitTestBtn) ui.qbitTestBtn.classList.toggle('hidden', client !== 'qbit');
    if (ui.qbitTestHint) ui.qbitTestHint.classList.toggle('hidden', client !== 'qbit');
    if (ui.transmissionTestBtn) ui.transmissionTestBtn.classList.toggle('hidden', client !== 'transmission');
    if (ui.transmissionTestHint) ui.transmissionTestHint.classList.toggle('hidden', client !== 'transmission');
  }

  function buildIntegratedHealthStatus(settings) {
    const rows = [];
    const notes = [];

    // API Metadata
    const tmdbOk = Boolean(settings.tmdbKey);
    const tvdbOk = Boolean(settings.tvdbKey);
    const omdbOk = Boolean(settings.omdbKey);
    const metadataCount = [tmdbOk, tvdbOk, omdbOk].filter(Boolean).length;
    rows.push({ section: 'api', label: 'TMDb Key', ok: tmdbOk, optional: false, detail: tmdbOk ? 'Configurata.' : 'Auto-matching film/serie non disponibile.' });
    rows.push({ section: 'api', label: 'TVDb Key', ok: tvdbOk, optional: true, detail: tvdbOk ? 'Configurata.' : 'Auto-matching serie TV tramite TVDb non disponibile (opzionale).' });
    rows.push({ section: 'api', label: 'OMDb Key', ok: omdbOk, optional: true, detail: omdbOk ? 'Configurata.' : 'Fallback metadata via IMDb non disponibile (opzionale).' });
    if (metadataCount > 0 && metadataCount < 3) {
      notes.push(`Hai ${metadataCount}/3 chiavi metadata. L'auto-matching potrebbe essere meno efficace.`);
    }

    // API Upload/Immagini
    const unit3dOk = Boolean(settings.unit3dBaseUrl && settings.unit3dApiKey);
    rows.push({ section: 'api', label: 'UNIT3D URL + API Key', ok: unit3dOk, optional: false, detail: unit3dOk ? 'Configurati.' : 'Upload automatico, dupe check e analisi tracker non disponibili.' });
    const imageProblem = getHostProblem(settings);
    getChosenHosts(settings).forEach((host, index) => {
      const ready = isHostReady(host, settings);
      rows.push({ section: 'api', label: `Host immagini ${index + 1}: ${host.label}`, ok: ready, optional: true, detail: ready ? 'Pronto.' : 'Chiave API mancante.' });
    });
    if (imageProblem) {
      notes.push(`${imageProblem} Gli screenshot non potranno essere caricati.`);
    }

    // Eseguibili
    const ffmpegOk = Boolean(settings.ffmpegPath);
    const bdinfoOk = Boolean(settings.bdinfoPath);
    const mkbrrOk = Boolean(settings.torrentMkbrrPath);
    rows.push({ section: 'exe', label: 'FFmpeg', ok: ffmpegOk, optional: false, detail: ffmpegOk ? settings.ffmpegPath : 'Generazione screenshot non disponibile.' });
    rows.push({ section: 'exe', label: 'mkbrr', ok: mkbrrOk, optional: true, detail: mkbrrOk ? settings.torrentMkbrrPath : 'Creazione .torrent tramite mkbrr non disponibile (opzionale).' });
    rows.push({ section: 'exe', label: 'BDInfo', ok: bdinfoOk, optional: true, detail: bdinfoOk ? settings.bdinfoPath : 'Analisi Blu-ray (Full Disc) non disponibile (opzionale).' });

    // Configurazione torrent/upload
    const announceOk = Boolean(getAnnounceUrlFromSettings(settings));
    const outputDirOk = Boolean(settings.torrentOutputDir);
    const torrentClientOk = Boolean(
      (settings.torrentClient === 'qbit' && settings.qbitHost && settings.qbitPort) ||
      (settings.torrentClient === 'transmission' && settings.transmissionHost && settings.transmissionPort)
    );
    rows.push({ section: 'config', label: 'Announce URL / Passkey', ok: announceOk, optional: false, detail: announceOk ? 'Configurato.' : 'Necessario per generare il .torrent.' });
    rows.push({ section: 'config', label: 'Cartella output .torrent', ok: outputDirOk, optional: false, detail: outputDirOk ? settings.torrentOutputDir : 'Necessaria per salvare .torrent, BBCode e MediaInfo.' });
    rows.push({ section: 'config', label: 'Client torrent', ok: torrentClientOk, optional: true, detail: torrentClientOk ? `${settings.torrentClient === 'transmission' ? 'Transmission' : 'qBittorrent'} configurato.` : 'Invio automatico .torrent al client non disponibile (opzionale).' });

    const criticalFail = rows.filter((r) => !r.ok && !r.optional);
    const warnFail = rows.filter((r) => !r.ok && r.optional);
    const status = criticalFail.length ? 'red' : warnFail.length ? 'yellow' : 'green';
    return { status, rows, notes };
  }

  function buildAppHealthStatus(settings) {
    return buildIntegratedHealthStatus(settings);
  }

  function renderHealthCheckModal(settings = loadSettings()) {
    if (!ui.healthCheckBody) return;
    const report = buildIntegratedHealthStatus(settings);
    const body = ui.healthCheckBody;
    body.innerHTML = '';

    // Summary
    const summary = document.createElement('div');
    summary.className = 'hc-summary';
    summary.dataset.status = report.status;
    const dot = document.createElement('span');
    dot.className = 'hc-summary-dot';
    const label = document.createElement('span');
    label.textContent = report.status === 'green'
      ? 'Tutto configurato: pronto per rinomina, torrent, screenshot e upload.'
      : report.status === 'yellow'
        ? 'Configurazione parziale: alcune funzionalità opzionali non disponibili.'
        : 'Configurazione incompleta: alcune funzionalità essenziali mancanti.';
    summary.appendChild(dot);
    summary.appendChild(label);
    body.appendChild(summary);

    // Sezioni
    const sections = [
      { key: 'api', title: 'API Key' },
      { key: 'exe', title: 'Eseguibili' },
      { key: 'config', title: 'Configurazione' }
    ];

    for (const sec of sections) {
      const secRows = report.rows.filter((r) => r.section === sec.key);
      if (!secRows.length) continue;
      const secEl = document.createElement('div');
      secEl.className = 'hc-section';
      const title = document.createElement('div');
      title.className = 'hc-section-title';
      title.textContent = sec.title;
      secEl.appendChild(title);
      for (const row of secRows) {
        const rowEl = document.createElement('div');
        rowEl.className = 'hc-row';
        const icon = document.createElement('div');
        icon.className = `hc-row-icon ${row.ok ? 'ok' : row.optional ? 'optional' : 'error'}`;
        icon.textContent = row.ok ? '✓' : row.optional ? '−' : '✕';
        const info = document.createElement('div');
        info.className = 'hc-row-info';
        const lbl = document.createElement('div');
        lbl.className = 'hc-row-label';
        lbl.textContent = row.label;
        const detail = document.createElement('div');
        detail.className = 'hc-row-detail';
        detail.textContent = row.detail;
        info.appendChild(lbl);
        info.appendChild(detail);
        rowEl.appendChild(icon);
        rowEl.appendChild(info);
        secEl.appendChild(rowEl);
      }
      body.appendChild(secEl);
    }

    if (report.notes.length) {
      const notes = document.createElement('div');
      notes.className = 'hc-notes';
      notes.textContent = report.notes.join(' ');
      body.appendChild(notes);
    }
  }

  function openHealthCheckModal() {
    if (!ui.healthCheckModal) return;
    renderHealthCheckModal();
    ui.healthCheckModal.classList.remove('hidden');
  }

  function updateAppHealthStatus(settings = loadSettings()) {
    if (!ui.appHealth) {
      return;
    }
    const report = buildAppHealthStatus(settings);
    ui.appHealth.dataset.status = report.status;

    if (ui.appHealthTooltip) {
      const tooltip = ui.appHealthTooltip;
      tooltip.innerHTML = '';
      if (report.status === 'green') {
        const item = document.createElement('div');
        item.className = 'item';
        item.textContent = 'Tutto configurato. Clicca per i dettagli.';
        tooltip.appendChild(item);
      } else {
        const failRows = report.rows.filter((r) => !r.ok && !r.optional);
        const warnRows = report.rows.filter((r) => !r.ok && r.optional);
        [...failRows, ...warnRows].slice(0, 4).forEach((row) => {
          const item = document.createElement('div');
          item.className = 'item';
          item.innerHTML = `<strong>${row.label}</strong>: ${row.detail}`;
          tooltip.appendChild(item);
        });
        if (failRows.length + warnRows.length > 4) {
          const more = document.createElement('div');
          more.className = 'note';
          more.textContent = 'Clicca per vedere tutti i dettagli.';
          tooltip.appendChild(more);
        }
      }
      if (report.notes.length) {
        const note = document.createElement('div');
        note.className = 'note';
        note.textContent = report.notes.join(' ');
        tooltip.appendChild(note);
      }
    }

    ui.appHealth.setAttribute('aria-label', `Stato app: ${report.status}`);
  }

  // I campi con data-setting si leggono e si scrivono da soli, in base al loro tipo.
  const autoFields = () => [...document.querySelectorAll('[data-setting]')];
  const hostSlots = () => [...document.querySelectorAll('[data-host-slot]')];

  function applyAutoFields(settings) {
    for (const field of autoFields()) {
      const value = settings[field.dataset.setting];
      if (field.type === 'checkbox') {
        field.checked = value === true;
      } else {
        field.value = value ?? '';
      }
    }
    const hosts = getChosenHosts(settings);
    hostSlots().forEach((slot, index) => { slot.value = hosts[index]?.id || ''; });
    updateHostSlots();
  }

  function readAutoFields(stored) {
    const values = {};
    for (const field of autoFields()) {
      const name = field.dataset.setting;
      if (field.type === 'checkbox') {
        values[name] = field.checked;
      } else if (field.type === 'number') {
        const number = field.value.trim() === '' ? NaN : Number(field.value);
        values[name] = Number.isFinite(number) ? Math.min(Number(field.max), Math.max(Number(field.min), number)) : stored[name];
      } else {
        values[name] = field.value.trim();
      }
    }
    return { ...values, imageHosts: hostSlots().map(({ value }) => value).filter(Boolean).join(',') };
  }

  // Ogni host si sceglie una volta sola.
  function updateHostSlots() {
    const slots = hostSlots();
    for (const slot of slots) {
      for (const option of slot.options) {
        option.disabled = Boolean(option.value) && slots.some((other) => other !== slot && other.value === option.value);
      }
    }
  }

  async function previewOverlays() {
    const button = document.getElementById('overlayPreviewBtn');
    const hint = document.getElementById('overlayPreviewHint');
    const image = document.getElementById('overlayPreviewImg');
    button.disabled = true;
    hint.textContent = 'Creo l’anteprima…';
    const result = await window.api.previewOverlays(readAutoFields(loadSettings()));
    button.disabled = false;
    hint.textContent = result?.ok ? '' : result?.error || 'Anteprima non riuscita.';
    image.hidden = !result?.ok;
    if (result?.ok) {
      image.src = result.dataUrl;
    }
  }

  hostSlots().forEach((slot) => slot.addEventListener('change', updateHostSlots));
  document.getElementById('overlayPreviewBtn').addEventListener('click', previewOverlays);

  function applySettingsToUI(settings) {
    applyAutoFields(settings);
    const preferredLanguage = Object.prototype.hasOwnProperty.call(settings, 'preferredLanguage')
      ? settings.preferredLanguage
      : 'it-IT';
    ui.omdbKeyInput.value = settings.omdbKey || '';
    ui.tmdbKeyInput.value = settings.tmdbKey || '';
    ui.tvdbKeyInput.value = settings.tvdbKey || '';
    ui.preferredLanguageSelect.value = preferredLanguage;
    if (ui.renameLangFoldersToggle) {
      ui.renameLangFoldersToggle.checked = settings.renameLangInFolders !== false;
    }
    if (ui.renameLangFilesToggle) {
      ui.renameLangFilesToggle.checked = settings.renameLangInFiles !== false;
    }
    if (ui.renameOmitNoGroupToggle) {
      ui.renameOmitNoGroupToggle.checked = settings.renameOmitNoGroupInPaths === true;
    }

    ui.serviceListInput.value = settings.serviceList || '';
    ui.tagListInput.value = settings.tagList || '';
    if (ui.ffmpegPathInput) {
      ui.ffmpegPathInput.value = settings.ffmpegPath || '';
    }
    if (ui.unit3dBaseUrlInput) {
      ui.unit3dBaseUrlInput.value = settings.unit3dBaseUrl || 'https://shareisland.org';
    }
    if (ui.unit3dApiKeyInput) {
      ui.unit3dApiKeyInput.value = settings.unit3dApiKey || '';
    }
    if (ui.unit3dCategoryOverridesInput) {
      ui.unit3dCategoryOverridesInput.value = settings.unit3dCategoryOverrides || '';
    }
    if (ui.unit3dTypeOverridesInput) {
      ui.unit3dTypeOverridesInput.value = settings.unit3dTypeOverrides || '';
    }
    if (ui.unit3dResolutionOverridesInput) {
      ui.unit3dResolutionOverridesInput.value = settings.unit3dResolutionOverrides || '';
    }
    if (ui.torrentClientSelect) {
      ui.torrentClientSelect.value = settings.torrentClient || 'qbit';
    }
    updateClientSections(settings);
    if (ui.qbitHostInput) {
      ui.qbitHostInput.value = settings.qbitHost || '';
    }
    if (ui.qbitPortInput) {
      ui.qbitPortInput.value = settings.qbitPort || '';
    }
    if (ui.qbitUsernameInput) {
      ui.qbitUsernameInput.value = settings.qbitUsername || '';
    }
    if (ui.qbitPasswordInput) {
      ui.qbitPasswordInput.value = settings.qbitPassword || '';
    }
    if (ui.qbitHttpsToggle) {
      ui.qbitHttpsToggle.checked = settings.qbitHttps === true;
    }
    if (ui.qbitAllowSelfSignedToggle) {
      ui.qbitAllowSelfSignedToggle.checked = settings.qbitAllowSelfSigned === true;
    }
    if (ui.qbitSavePathInput) {
      ui.qbitSavePathInput.value = settings.qbitSavePath || '';
    }
    if (ui.qbitCategoriesInput) {
      ui.qbitCategoriesInput.value = settings.qbitCategories || settings.qbitCategory || '';
    }
    if (ui.qbitAutoStartToggle) {
      ui.qbitAutoStartToggle.checked = settings.qbitAutoStart !== false;
    }
    if (ui.qbitSkipCheckingToggle) {
      ui.qbitSkipCheckingToggle.checked = settings.qbitSkipChecking !== false;
    }
    renderPathMapRows('qbit', settings.qbitPathMappings);
    if (ui.transmissionHostInput) {
      ui.transmissionHostInput.value = settings.transmissionHost || '';
    }
    if (ui.transmissionPortInput) {
      ui.transmissionPortInput.value = settings.transmissionPort || '';
    }
    if (ui.transmissionUsernameInput) {
      ui.transmissionUsernameInput.value = settings.transmissionUsername || '';
    }
    if (ui.transmissionPasswordInput) {
      ui.transmissionPasswordInput.value = settings.transmissionPassword || '';
    }
    if (ui.transmissionHttpsToggle) {
      ui.transmissionHttpsToggle.checked = settings.transmissionHttps === true;
    }
    if (ui.transmissionSavePathInput) {
      ui.transmissionSavePathInput.value = settings.transmissionSavePath || '';
    }
    if (ui.transmissionAutoStartToggle) {
      ui.transmissionAutoStartToggle.checked = settings.transmissionAutoStart !== false;
    }
    renderPathMapRows('transmission', settings.transmissionPathMappings);
    for (const service of ['radarr', 'sonarr']) {
      ui[`${service}UrlInput`].value = settings[`${service}Url`] || '';
      ui[`${service}ApiKeyInput`].value = settings[`${service}ApiKey`] || '';
      ui[`${service}CategoryInput`].value = settings[`${service}Category`] || '';
      renderPathMapRows(service, settings[`${service}PathMappings`]);
    }
    updateQbitMappingHint(settings);
    if (ui.settingsAnnounceInput) {
      const passkey = settings.torrentPasskey || '';
      const announceUrl = settings.torrentAnnounceUrl || '';
      const fallback = extractPasskeyFromAnnounce(announceUrl);
      ui.settingsAnnounceInput.value = passkey || fallback || announceUrl || '';
    }
    if (ui.settingsMkbrrPathInput) {
      ui.settingsMkbrrPathInput.value = settings.torrentMkbrrPath || '';
    }
    if (ui.settingsMkbrrWorkersInput) {
      const workers = Number.isFinite(settings.torrentMkbrrWorkers)
        ? settings.torrentMkbrrWorkers
        : 1;
      ui.settingsMkbrrWorkersInput.value = String(workers);
    }
    if (ui.settingsBdinfoPathInput) {
      ui.settingsBdinfoPathInput.value = settings.bdinfoPath || '';
    }
    if (ui.autoTagDetectToggle) {
      ui.autoTagDetectToggle.checked = settings.autoTagDetect !== false;
    }
    if (ui.autoNoGroupTagToggle) {
      ui.autoNoGroupTagToggle.checked = settings.autoNoGroupTag !== false;
    }
    updateFfmpegHint(settings);
    updateTagSuggestion(settings);
    loadServiceDefaults().then(() => updateServiceOptions(settings));
    updateTagOptions(settings);
    updateAppHealthStatus(settings);
    schedulePreview();
  }

  function getSettings() {
    const stored = loadSettings();
    const announceInput = ui.settingsAnnounceInput?.value.trim() || '';
    const announceResolved = resolveAnnounceInput(announceInput);
    const passkey = announceResolved.passkey || '';
    const announceUrl = passkey ? '' : announceResolved.announceUrl || '';
    const mkbrrWorkersRaw = ui.settingsMkbrrWorkersInput?.value.trim() || '';
    let mkbrrWorkers = Number.parseInt(mkbrrWorkersRaw, 10);
    if (!mkbrrWorkersRaw) {
      mkbrrWorkers = Number.isFinite(stored.torrentMkbrrWorkers)
        ? stored.torrentMkbrrWorkers
        : 1;
    }
    if (!Number.isFinite(mkbrrWorkers) || mkbrrWorkers < 0) {
      mkbrrWorkers = 1;
    }

    return {
      ...readAutoFields(stored),
      omdbKey: ui.omdbKeyInput.value.trim(),
      tmdbKey: ui.tmdbKeyInput.value.trim(),
      tvdbKey: ui.tvdbKeyInput.value.trim(),
      preferredLanguage: ui.preferredLanguageSelect.value,
      renameLangInFolders: Boolean(ui.renameLangFoldersToggle?.checked),
      renameLangInFiles: Boolean(ui.renameLangFilesToggle?.checked),
      renameOmitNoGroupInPaths: Boolean(ui.renameOmitNoGroupToggle?.checked),

      bdinfoPath: ui.settingsBdinfoPathInput?.value.trim() || '',
      serviceList: ui.serviceListInput.value.trim(),
      tagList: ui.tagListInput.value.trim(),
      autoTagDetect: Boolean(ui.autoTagDetectToggle?.checked),
      autoNoGroupTag: Boolean(ui.autoNoGroupTagToggle?.checked),
      ffmpegPath: ui.ffmpegPathInput?.value.trim() || '',
      unit3dBaseUrl: ui.unit3dBaseUrlInput?.value.trim() || 'https://shareisland.org',
      unit3dApiKey: ui.unit3dApiKeyInput?.value.trim() || '',
      unit3dCategoryOverrides: ui.unit3dCategoryOverridesInput?.value.trim() || '',
      unit3dTypeOverrides: ui.unit3dTypeOverridesInput?.value.trim() || '',
      unit3dResolutionOverrides: ui.unit3dResolutionOverridesInput?.value.trim() || '',
      torrentClient: ui.torrentClientSelect?.value || 'qbit',
      qbitHost: ui.qbitHostInput?.value.trim() || '',
      qbitPort: ui.qbitPortInput?.value.trim() || '',
      qbitUsername: ui.qbitUsernameInput?.value.trim() || '',
      qbitPassword: ui.qbitPasswordInput?.value.trim() || '',
      qbitHttps: Boolean(ui.qbitHttpsToggle?.checked),
      qbitAllowSelfSigned: Boolean(ui.qbitAllowSelfSignedToggle?.checked),
      qbitSavePath: ui.qbitSavePathInput?.value.trim() || '',
      qbitCategories: ui.qbitCategoriesInput?.value.trim() || '',
      qbitAutoStart: Boolean(ui.qbitAutoStartToggle?.checked),
      qbitSkipChecking: Boolean(ui.qbitSkipCheckingToggle?.checked),
      qbitPathMappings: readPathMapRows('qbit'),
      transmissionHost: ui.transmissionHostInput?.value.trim() || '',
      transmissionPort: ui.transmissionPortInput?.value.trim() || '',
      transmissionUsername: ui.transmissionUsernameInput?.value.trim() || '',
      transmissionPassword: ui.transmissionPasswordInput?.value.trim() || '',
      transmissionHttps: Boolean(ui.transmissionHttpsToggle?.checked),
      transmissionSavePath: ui.transmissionSavePathInput?.value.trim() || '',
      transmissionAutoStart: Boolean(ui.transmissionAutoStartToggle?.checked),
      transmissionPathMappings: readPathMapRows('transmission'),
      ...Object.fromEntries(['radarr', 'sonarr'].flatMap((service) => [
        [`${service}Url`, ui[`${service}UrlInput`].value.trim()],
        [`${service}ApiKey`, ui[`${service}ApiKeyInput`].value.trim()],
        [`${service}Category`, ui[`${service}CategoryInput`].value.trim()],
        [`${service}PathMappings`, readPathMapRows(service)]
      ])),
      torrentPasskey: passkey,
      torrentAnnounceUrl: announceUrl,
      torrentMkbrrPath: ui.settingsMkbrrPathInput?.value.trim() || '',
      torrentMkbrrWorkers: mkbrrWorkers,
    };
  }

  return {
    extractPasskeyFromAnnounce,
    resolveAnnounceInput,
    getAnnounceUrlFromSettings,
    loadSettings,
    saveSettings,
    updateFfmpegHint,
    updateQbitMappingHint,
    initPathMapUi,
    updateClientSections,
    buildAppHealthStatus,
    updateAppHealthStatus,
    openHealthCheckModal,
    applySettingsToUI,
    getSettings
  };
}
