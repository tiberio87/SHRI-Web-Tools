// Rename flow: build rename plan, preview, and apply for file/folder or tracker analysis.
import { cleanEpisodeName } from './name-tags.js';
import { getBdInfoCandidates } from './parsing-tools.js';

export function createRenameFlow({
  ui,
  state,
  renameTools,
  parseSeasonEpisodeRange,
  buildBdInfoShort,
  buildMediaInfoShort,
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
  scanBdInfoPlaylist,
  updateVisibility,
  updateFormatServiceSuggest,
  getMediaInfoText,
  previewRename,
  refreshMainUploadTitle,
  renderTrackerReview
}) {
  let previewTimer = null;

  async function showMediaInfoReport() {
    // Per i Blu-ray il MediaInfo del singolo flusso non descrive il disco.
    const isBdmv = isBdmvStructure();
    ui.mediaInfoTitle.textContent = isBdmv ? 'BDInfo' : 'MediaInfo';
    if (isBdmv) {
      if (!showBdInfoBlocker()) {
        ui.mediaInfoText.textContent = state.bdInfoRaw;
        ui.mediaInfoPath.textContent = `Playlist: ${state.bdInfoScannedPlaylist}`;
        openMediaInfoModal();
      }
      return;
    }
    if (state.kind === 'tracker') {
      ui.mediaInfoText.textContent = state.trackerMediaInfoText || state.bdInfoRaw || 'MediaInfo non disponibile.';
      ui.mediaInfoTitle.textContent = state.trackerMediaInfoText ? 'MediaInfo' : 'BDInfo';
      ui.mediaInfoPath.textContent = `Tracker: ${state.targetPath || ''}`;
      openMediaInfoModal();
      return;
    }
    if (!state.mainVideo || state.mediaInfo?.error) {
      return;
    }
    ui.mediaInfoText.textContent = 'Caricamento...';
    ui.mediaInfoPath.textContent = `File: ${state.mainVideo}`;
    openMediaInfoModal();
    const result = await getMediaInfoText(state.mainVideo);
    if (result?.error) {
      ui.mediaInfoText.textContent = `Errore MediaInfo: ${result.error}`;
    } else {
      ui.mediaInfoText.textContent = result?.text || 'Nessun output disponibile.';
    }
  }

  // Per i Blu-ray la scheda BDInfo, in alto perché la scansione è obbligatoria.
  // Per file singoli e DVD il riassunto MediaInfo, in fondo ai dettagli.
  function updateMediaReport() {
    const isBdmv = isBdmvStructure();
    const isDisc = state.kind === 'dir' && isDiscStructure();
    const isVisible = Boolean(state.targetPath && (isBdmv || (state.mainVideo && (state.kind === 'file' || isDisc))));
    ui.mediaReportSection.classList.toggle('hidden', !isVisible || !isBdmv);
    ui.mediaInfoSummary.replaceChildren();
    ui.mediaReportActions.replaceChildren();
    ui.mediaReport.replaceChildren();
    if (!isVisible) {
      return;
    }

    if (isBdmv) {
      const scanBtn = document.createElement('button');
      scanBtn.id = 'bdinfoScanButton';
      scanBtn.className = 'primary small bdinfo-scan';
      scanBtn.textContent = 'Scansiona playlist selezionata';

      const cancelBtn = document.createElement('button');
      cancelBtn.id = 'bdinfoCancelButton';
      cancelBtn.className = 'secondary small bdinfo-cancel';
      cancelBtn.textContent = 'Interrompi';
      cancelBtn.classList.toggle('hidden', !state.bdInfoLoading);
      cancelBtn.addEventListener('click', () => {
        cancelBdInfo?.();
      });
      scanBtn.addEventListener('click', () => {
        scanBdInfoPlaylist?.();
      });

      const hasPlaylists = Array.isArray(state.bdInfoPlaylists) && state.bdInfoPlaylists.length > 0;
      scanBtn.disabled = !hasPlaylists || !state.bdInfoSelectedPlaylist || state.bdInfoLoading;
      scanBtn.classList.toggle('hidden', !hasPlaylists);

      ui.mediaReportActions.appendChild(scanBtn);
      ui.mediaReportActions.appendChild(cancelBtn);

      const stageRow = document.createElement('div');
      stageRow.id = 'bdinfoProgressStage';
      stageRow.className = 'progress-stage bdinfo-progress-stage';
      const showStage = state.bdInfoLoading || Boolean(state.bdInfoStageText);
      stageRow.classList.toggle('hidden', !showStage);
      stageRow.classList.toggle('done', state.bdInfoStage === 'done');

      const spinner = document.createElement('div');
      spinner.className = 'spinner';
      const check = document.createElement('div');
      check.className = 'progress-check';
      check.setAttribute('aria-hidden', 'true');
      check.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 12l4 4 10-10"></path></svg>';

      const stageText = document.createElement('div');
      stageText.id = 'bdinfoProgressStageText';
      stageText.className = 'progress-stage-text';
      stageText.textContent = state.bdInfoStageText || (state.bdInfoLoading ? 'BDInfo in corso...' : '');

      stageRow.appendChild(spinner);
      stageRow.appendChild(check);
      stageRow.appendChild(stageText);
      ui.mediaReport.appendChild(stageRow);

      const extractBdInfoSummary = (rawText) => {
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
      };

      const info = document.createElement('pre');
      info.className = 'plan-mediainfo bdinfo-report';
      const rawReport = String(state.bdInfoRaw || '').trim();
      const summary = extractBdInfoSummary(rawReport);
      info.textContent = summary || buildBdInfoShort();
      ui.mediaReport.appendChild(info);

      if (hasPlaylists) {
        const playlistWrap = document.createElement('div');
        playlistWrap.className = 'bdinfo-playlist-table';

        const headerRow = document.createElement('div');
        headerRow.className = 'bdinfo-playlist-row header';
        const headerPlaylist = document.createElement('div');
        headerPlaylist.className = 'bdinfo-playlist-cell';
        headerPlaylist.textContent = 'Playlist';
        const headerDuration = document.createElement('div');
        headerDuration.className = 'bdinfo-playlist-cell';
        headerDuration.textContent = 'Durata';
        const headerComment = document.createElement('div');
        headerComment.className = 'bdinfo-playlist-cell';
        headerComment.textContent = 'Commento';
        headerRow.appendChild(headerPlaylist);
        headerRow.appendChild(headerDuration);
        headerRow.appendChild(headerComment);
        playlistWrap.appendChild(headerRow);

        const listBody = document.createElement('div');
        listBody.className = 'bdinfo-playlist-body';
        const sorted = getBdInfoCandidates();
        const showAll = Boolean(state.bdInfoShowAllPlaylists);
        const visible = showAll ? sorted : sorted.slice(0, 5);
        const parsed = state.bdInfoParsed;
        visible.forEach((item) => {
          const row = document.createElement('div');
          row.className = 'bdinfo-playlist-row';
          const isSelected = item.playlist === state.bdInfoSelectedPlaylist;
          row.classList.toggle('selected', isSelected);
          row.addEventListener('click', () => {
            const nextPlaylist = item.playlist || '';
            state.bdInfoSelectedPlaylist = nextPlaylist;
            state.bdInfoShowAllPlaylists = showAll;
            updateMediaReport();
          });

          const playlistCell = document.createElement('div');
          playlistCell.className = 'bdinfo-playlist-cell';
          playlistCell.textContent = item.playlist || '';

          const durationCell = document.createElement('div');
          durationCell.className = 'bdinfo-playlist-cell';
          durationCell.textContent = item.duration || '';

          const commentCell = document.createElement('div');
          commentCell.className = 'bdinfo-playlist-cell';
          const comment =
            item.comment ||
            item.label ||
            (isSelected ? parsed?.playlistLabel : '') ||
            '';
          commentCell.textContent = comment || '—';

          row.appendChild(playlistCell);
          row.appendChild(durationCell);
          row.appendChild(commentCell);
          listBody.appendChild(row);
        });
        playlistWrap.appendChild(listBody);

        if (sorted.length > 5) {
          const toggle = document.createElement('button');
          toggle.type = 'button';
          toggle.className = 'bdinfo-playlist-more';
          toggle.textContent = showAll
            ? 'Mostra meno'
            : `Mostra altre (${sorted.length - 5})`;
          toggle.addEventListener('click', () => {
            state.bdInfoShowAllPlaylists = !showAll;
            updateMediaReport();
          });
          playlistWrap.appendChild(toggle);
        }

        ui.mediaReport.appendChild(playlistWrap);
      }
    } else {
      const info = document.createElement('pre');
      info.className = 'plan-mediainfo';
      info.textContent = buildMediaInfoShort();
      ui.mediaInfoSummary.appendChild(info);
    }
  }

  function setReportFormOpen(isOpen) {
    ui.trackerReportForm.classList.toggle('hidden', !isOpen);
    ui.trackerReplaceBtn.textContent = isOpen ? 'Annulla' : 'Sostituisci';
    ui.trackerReplaceBtn.setAttribute('aria-expanded', String(isOpen));
  }

  // Un disco ha il BDInfo al posto del MediaInfo.
  function updateTrackerMediaInfo(isTracker) {
    const isBdInfo = !state.mediaInfo && Boolean(state.bdInfoRaw);
    const isMissing = isTracker && !state.mediaInfo && !isBdInfo;
    if (ui.trackerMediaInfoSection.classList.contains('is-needed') !== isMissing) {
      ui.trackerMediaInfoSection.classList.toggle('is-needed', isMissing);
      setReportFormOpen(isMissing);
    }
    ui.trackerMediaInfoTitle.textContent = isMissing ? 'MediaInfo mancante' : isBdInfo ? 'BDInfo' : 'MediaInfo';
    ui.trackerMediaInfoSummary.textContent = !isTracker || isMissing ? '' : isBdInfo ? buildBdInfoShort() : buildMediaInfoShort();
  }

  async function updateRenamePlan() {
    const isTracker = Boolean(state.targetPath) && state.kind === 'tracker';
    updateTrackerMediaInfo(isTracker);
    if (!state.targetPath) {
      updateMediaReport();
      ui.renamePlanList.innerHTML = '';
      ui.trackerResult.innerHTML = '';
      ui.warningList.innerHTML = '';
      updateRenameBadge(null);
      clearWizardRulesCheck();
      return;
    }
    if (state.kind === 'tracker') {
      updateMediaReport();
      // Tracker analysis is preview-only: disable rename actions and show suggested name.
      const form = getFormState();
      logDebug?.('form state', form);
      const audioOverrides = renameTools.getAudioOverrides ? renameTools.getAudioOverrides() : {};
      const baseName = renameTools.computeBaseName(form, {
        tokenStyle: 'title',
        separatorStyle: 'spaces',
        episodeTitle: cleanEpisodeName(form.episodeTitle),
        ...audioOverrides
      });
      if (ui.renameFileCheckbox) {
        ui.renameFileCheckbox.checked = false;
        ui.renameFileCheckbox.disabled = true;
      }
      if (ui.renameFolderCheckbox) {
        ui.renameFolderCheckbox.checked = false;
        ui.renameFolderCheckbox.disabled = true;
      }
      if (ui.applyRenameBtn) {
        ui.applyRenameBtn.disabled = true;
      }
      ui.renamePlanList.innerHTML = '';
      ui.trackerResult.innerHTML = '';
      ui.warningList.innerHTML = '';
      updateRenameBadge(null);
      clearWizardRulesCheck();

      const normalizeImdbId = (value) => {
        if (!value) {
          return '';
        }
        let raw = String(value).trim().toLowerCase();
        if (raw.startsWith('tt')) {
          raw = raw.slice(2);
        }
        const digits = raw.replace(/[^\d]/g, '');
        if (!digits) {
          return '';
        }
        const parsed = Number.parseInt(digits, 10);
        if (!Number.isFinite(parsed) || parsed === 0) {
          return '';
        }
        return String(parsed).padStart(7, '0');
      };

      const attrs = state.trackerData?.attributes || {};
      const allowTrackerIds = !(state.trackerIdMismatch?.active && !state.trackerIdMismatch?.usedFallback);
      const tmdbId = String(state.metadata?.tmdbId || (allowTrackerIds ? attrs.tmdb_id : '') || '').trim();
      const imdbId = normalizeImdbId(state.metadata?.imdbId || (allowTrackerIds ? attrs.imdb_id : '') || '');
      const tvdbId = String(state.metadata?.tvdbSeriesId || state.metadata?.tvdbId || (allowTrackerIds ? attrs.tvdb_id : '') || '').trim();
      const malId = String(state.metadata?.malId || (allowTrackerIds ? attrs.mal_id : '') || '').trim().replace(/[^\d]/g, '');
      const isTvType = form.type.startsWith('tv') || form.type.startsWith('anime');
      const tmdbType = state.metadata?.tmdbType || (isTvType ? 'tv' : 'movie');
      const tvdbSlug = state.metadata?.tvdbSeriesSlug;
      const idLinks = {
        tmdb_id: (id) => `https://www.themoviedb.org/${tmdbType}/${id}`,
        imdb_id: (id) => `https://www.imdb.com/title/tt${normalizeImdbId(id)}/`,
        tvdb_id: (id) => (tvdbSlug && String(id) === tvdbId ? `https://thetvdb.com/series/${tvdbSlug}` : `https://thetvdb.com/?tab=series&id=${id}`),
        mal_id: (id) => `https://myanimelist.net/anime/${id}`
      };
      const ids = [['TMDB', 'tmdb_id', tmdbId], ['IMDb', 'imdb_id', imdbId], ['TVDB', 'tvdb_id', tvdbId], ['MAL', 'mal_id', malId]]
        .map(([label, key, value]) => ({ label, key, value, link: idLinks[key](value), currentLink: idLinks[key](attrs[key]) }));
      renderTrackerReview({ form, title: baseName, ids });

      return;
    }

    const form = getFormState();
    const { folderName, fileRenames, warnings } = renameTools.buildRenameTargets();
    const discStructure = isDiscStructure();
    const plan = await previewRename({
      targetPath: state.targetPath,
      renameFiles: ui.renameFileCheckbox.checked && !discStructure,
      renameFolder: state.kind === 'dir' && ui.renameFolderCheckbox.checked,
      folderName: state.kind === 'dir' ? folderName : '',
      fileRenames
    });
    updateRenameBadge(plan);

    ui.renamePlanList.innerHTML = '';
    ui.warningList.innerHTML = '';
    const planWarnings = plan.warnings || [];
    const hasWarnings = warnings.length > 0 || planWarnings.length > 0;

    let folderOp = null;
    let filteredOps = plan.ops || [];
    if (state.kind === 'dir') {
      const targetFolder = state.targetPath;
      folderOp = filteredOps.find((op) => op.from === targetFolder) || null;
      if (folderOp) {
        filteredOps = filteredOps.filter((op) => op !== folderOp);
      }
    }

    if (state.kind === 'dir') {
      const infoPath = state.targetPath;
      const infoName = folderName || getPathBaseName(state.targetPath);
      if (infoName || folderOp) {
        const folderLabel = document.createElement('div');
        folderLabel.className = 'plan-label';
        folderLabel.textContent = 'Cartella';
        ui.renamePlanList.appendChild(folderLabel);

        const info = document.createElement('div');
        info.className = 'plan-info';
        if (folderOp) {
          const fromLine = document.createElement('div');
          fromLine.className = 'plan-text old';
          fromLine.textContent = getPathBaseName(folderOp.from);
          const toLine = document.createElement('div');
          toLine.className = 'plan-text new';
          toLine.textContent = getPathBaseName(folderOp.to);
          info.appendChild(fromLine);
          info.appendChild(toLine);
        } else {
          info.textContent = `Cartella: ${infoName}`;
        }
        if (infoPath) {
          info.title = infoPath;
        }
        ui.renamePlanList.appendChild(info);
      }
    }

    // I file interni di un disco non si rinominano mai.
    if (!discStructure) {
      const filesLabel = document.createElement('div');
      filesLabel.className = 'plan-label';
      filesLabel.textContent = 'File';
      ui.renamePlanList.appendChild(filesLabel);
    }

    const itemsContainer = document.createElement('div');
    itemsContainer.className = 'plan-items';
    ui.renamePlanList.appendChild(itemsContainer);

    if (filteredOps.length) {
      for (const op of filteredOps) {
        const item = document.createElement('div');
        item.className = 'plan-item rename';

        const fromRow = document.createElement('div');
        fromRow.className = 'plan-row';

        const fromLine = document.createElement('div');
        fromLine.className = 'plan-text old';
        fromLine.textContent = getPathBaseName(op.from);

        const fromRange = parseSeasonEpisodeRange
          ? parseSeasonEpisodeRange(getPathBaseName(op.from))
          : { episodeEnd: '' };
        const toRange = parseSeasonEpisodeRange
          ? parseSeasonEpisodeRange(getPathBaseName(op.to))
          : { episodeEnd: '' };
        if (fromRange?.episodeEnd || toRange?.episodeEnd) {
          const badge = document.createElement('span');
          badge.className = 'badge plan-badge multi-episode';
          badge.textContent = 'Multi-episode';
          fromRow.appendChild(fromLine);
          fromRow.appendChild(badge);
        } else {
          fromRow.appendChild(fromLine);
        }

        const toLine = document.createElement('div');
        toLine.className = 'plan-text new';
        toLine.textContent = getPathBaseName(op.to);

        item.appendChild(fromRow);
        item.appendChild(toLine);
        itemsContainer.appendChild(item);
      }
    } else if (!folderOp && !ui.renameFileCheckbox.checked && !ui.renameFolderCheckbox.checked) {
      const off = document.createElement('div');
      off.className = 'plan-item empty';
      off.textContent = 'Spunta cosa vuoi rinominare.';
      itemsContainer.appendChild(off);
    } else if (!folderOp || !discStructure) {
      const empty = document.createElement('div');
      empty.className = `plan-item empty${hasWarnings ? '' : ' success'}`;
      empty.textContent = hasWarnings
        ? 'Nessuna operazione pronta.'
        : 'I nomi sono già corretti.';
      itemsContainer.appendChild(empty);
    }

    updateMediaReport();

    const allWarnings = [...warnings, ...planWarnings];
    if (allWarnings.length) {
      for (const warning of allWarnings) {
        const item = document.createElement('div');
        item.className = 'warning-item';
        item.textContent = warning;
        ui.warningList.appendChild(item);
      }
    }

    updateWizardRulesCheck(form);
  }

  async function refreshPreview() {
    updateVisibility();
    updateFormatServiceSuggest();
    refreshMainUploadTitle?.();
    await updateRenamePlan();
  }

  function schedulePreview() {
    if (previewTimer) {
      clearTimeout(previewTimer);
    }
    previewTimer = setTimeout(() => {
      refreshPreview();
    }, 120);
  }

  return {
    updateRenamePlan,
    refreshPreview,
    schedulePreview,
    showMediaInfoReport,
    setReportFormOpen
  };
}
