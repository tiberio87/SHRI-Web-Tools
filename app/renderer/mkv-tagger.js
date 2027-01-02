// Tag MKV per un file o per un'intera stagione, con anteprima per ogni file.
import { state } from './state.js';
import { getPathBaseName } from './path-utils.js';
import { buildMkvTitle, collectFileEdits, collectTrackEdits, pickReferenceLayout } from './mkv-titles.js';
import { getSubtitleKinds, getTrackWarnings, suggestTracks } from './mkv-tracks.js';

export function createMkvTagger({ ui, loadSettings, saveSettings, openConfirmModal, showToast, guessEpisode }) {
  let files = []; // risposta di mkvInspect, più selected/outcome
  let referenceLayout = null;
  let originalTracks = [];
  let tracks = [];
  let runningJobId = '';
  let loadedPath = '';
  let isSuggested = false; // correzioni proposte: valgono anche per gli altri episodi

  const isMulti = () => files.length > 1;
  const sameLayout = (file) => file.layout === referenceLayout;
  // Stesse tracce ma forced e completi scambiati: le modifiche finirebbero su quelle sbagliate.
  const kindsOf = (items) => getSubtitleKinds(items).join('|');
  const canEditTracks = (file) => sameLayout(file) && kindsOf(file.tracks) === kindsOf(originalTracks);
  const editsFor = (file) => (canEditTracks(file) ? collectFileEdits(file.tracks, originalTracks, tracks, { alignFlags: isSuggested }) : []);
  const hasTrackEdits = () => isSuggested || collectTrackEdits(originalTracks, tracks).length > 0;
  const selectedFiles = () => files.filter((file) => file.selected && !file.error);

  function setLog(message, isError = false) {
    ui.mkvTagsLog.textContent = message;
    ui.mkvTagsLog.className = isError ? 'mkv-log mkv-log-error' : 'mkv-log';
    ui.mkvTagsLog.classList.toggle('hidden', !message);
  }

  function cell(content, className = '') {
    const td = document.createElement('td');
    td.className = className;
    td.append(content);
    return td;
  }

  function emptyRow(body, columns, text) {
    const row = document.createElement('tr');
    const td = cell(text, 'mkv-tracks-empty');
    td.colSpan = columns;
    row.append(td);
    body.replaceChildren(row);
  }

  // ── Titolo e ID dal modulo principale ─────────────────────────────────────

  function syncTitle() {
    if (ui.mkvTagsMkvTitle.dataset.manual !== 'true') {
      const title = ui.titleInput.value.trim();
      const year = ui.yearInput.value.trim();
      const base = title && year && ui.includeYear.checked ? `${title} (${year})` : title;
      const isSeason = state.kind === 'dir' && ui.typeSelect.value.includes('season');
      ui.mkvTagsMkvTitle.value = base && isSeason ? `${base} - {episodio}` : base;
    }
    renderFiles();
  }

  function syncMetadata() {
    const meta = state.metadata;
    if (!meta) {
      return;
    }
    const setAuto = (input, value) => {
      if (input.dataset.manual !== 'true') {
        input.value = value;
      }
    };
    setAuto(ui.mkvTagsImdb, meta.imdbId || '');
    setAuto(ui.mkvTagsTmdb, meta.tmdbId ? `${meta.tmdbType || 'movie'}/${meta.tmdbId}` : '');
    setAuto(ui.mkvTagsTvdb, meta.tvdbSeriesId ? String(meta.tvdbSeriesId) : '');
    renderTrackNotes(); // ora si conosce la lingua originale
  }

  const titleFor = (file) => buildMkvTitle(ui.mkvTagsMkvTitle.value, file.path, guessEpisode(file.path));

  // ── Tabelle ───────────────────────────────────────────────────────────────

  function renderTracks() {
    if (!tracks.length) {
      emptyRow(ui.mkvTagsTracksBody, 8, 'Nessuna traccia caricata.');
      renderTrackNotes();
      return;
    }
    ui.mkvTagsTracksBody.replaceChildren(
      ...tracks.map((track) => {
        const row = document.createElement('tr');
        const input = (field, label, placeholder) => {
          const node = document.createElement('input');
          node.type = 'text';
          node.className = 'mkv-track-input';
          node.value = track[field];
          node.placeholder = placeholder;
          node.setAttribute('aria-label', `${label}, traccia ${track.number}`);
          node.addEventListener('input', () => {
            track[field] = node.value;
            renderTrackNotes();
            renderFiles();
          });
          return node;
        };
        const flag = (field, label) => {
          const node = document.createElement('input');
          node.type = 'checkbox';
          node.checked = track[field];
          node.setAttribute('aria-label', `${label}, traccia ${track.number}`);
          node.addEventListener('change', () => {
            track[field] = node.checked;
            renderTrackNotes();
            renderFiles();
          });
          return node;
        };
        row.append(
          cell(String(track.number)),
          cell(track.type),
          cell(track.codec),
          cell(input('language', 'Lingua', 'ita')),
          cell(input('name', 'Titolo', 'Titolo traccia')),
          cell(flag('default', 'Predefinita'), 'mkv-flag'),
          cell(track.type === 'subtitles' || track.forced ? flag('forced', 'Forzata') : '', 'mkv-flag'),
          cell(input('source', 'Source', 'BluRay / WEB-DL…'))
        );
        return row;
      })
    );
    renderTrackNotes();
  }

  const LABELS = { language: 'lingua', name: 'titolo', default: 'predefinita', forced: 'forzata', source: 'source' };
  const show = (value) => (typeof value === 'boolean' ? (value ? 'sì' : 'no') : value || 'vuoto');

  // Avvisi e modifiche in attesa: si vede cosa cambia prima di applicare.
  function renderTrackNotes() {
    const edits = collectTrackEdits(originalTracks, tracks);
    const item = (text, className) => {
      const node = document.createElement('li');
      node.className = className;
      node.textContent = text;
      return node;
    };
    const warnings = getTrackWarnings(tracks, { originalLanguage: ui.originalLanguageInput.value, isRemux: ui.formatSelect.value === 'Remux' });
    const changes = edits.map(({ number, ...fields }) => {
      const before = originalTracks[tracks.findIndex((track) => track.number === number)];
      return `Traccia ${number}: ${Object.entries(fields).map(([field, value]) => `${LABELS[field]} ${show(before[field])} → ${show(value)}`).join(', ')}`;
    });
    ui.mkvTrackNotes.replaceChildren(...warnings.map((text) => item(text, 'is-warning')), ...changes.map((text) => item(text, 'is-change')));
    ui.suggestMkvTracksBtn.disabled = !tracks.length || Boolean(runningJobId);
    ui.undoMkvTracksBtn.disabled = !hasTrackEdits() || Boolean(runningJobId);
  }

  function describeStatus(file, titleInfo) {
    if (file.outcome) {
      return file.outcome.ok
        ? { text: file.outcome.warning ? `Fatto, con avvisi: ${file.outcome.warning}` : 'Fatto', type: 'ok' }
        : { text: file.outcome.error, type: 'error' };
    }
    if (file.error) {
      return { text: file.error, type: 'error' };
    }
    const notes = [];
    const info = [];
    if (titleInfo.missingEpisode) {
      notes.push('episodio non riconosciuto');
    }
    if (hasTrackEdits()) {
      const count = editsFor(file).length;
      if (!canEditTracks(file)) {
        notes.push('tracce diverse: riceve solo titolo e ID');
      } else if (count && isMulti()) {
        info.push(count === 1 ? '1 traccia da modificare' : `${count} tracce da modificare`);
      }
    }
    if (file.hardlinks > 1) {
      notes.push('ha altri hardlink');
    }
    return { text: [...notes, ...info].join(' · '), type: notes.length ? 'warning' : '' };
  }

  function renderFiles() {
    ui.mkvFilesWrapper.classList.toggle('hidden', !files.length);
    ui.mkvFilesBody.replaceChildren(
      ...files.map((file) => {
        const row = document.createElement('tr');
        const check = document.createElement('input');
        check.type = 'checkbox';
        check.checked = file.selected && !file.error;
        check.disabled = Boolean(file.error) || Boolean(runningJobId);
        check.setAttribute('aria-label', `Includi ${file.name}`);
        check.addEventListener('change', () => {
          file.selected = check.checked;
        });
        const titleInfo = titleFor(file);
        const status = describeStatus(file, titleInfo);
        row.append(
          cell(check),
          cell(file.name),
          cell(file.title || '—'),
          cell(titleInfo.title || '(invariato)', 'mkv-new-title'),
          cell(status.text, `mkv-status ${status.type}`)
        );
        return row;
      })
    );
  }

  // ── Lettura ───────────────────────────────────────────────────────────────

  async function loadTracks({ quiet = false, keepOutcomes = false } = {}) {
    const target = state.targetPath;
    if (!target || state.kind === 'tracker') {
      setLog('Seleziona prima un file .mkv o la cartella di una stagione.', true);
      return;
    }
    loadedPath = target;
    syncTitle();
    syncMetadata();
    ui.loadMkvTracksBtn.disabled = true;
    try {
      const result = await window.api.mkvInspect(target);
      if (state.targetPath !== target) {
        return; // nel frattempo è cambiata la sorgente
      }
      const previous = new Map(files.map((file) => [file.path, file]));
      files = result.files.map((file) => {
        const old = keepOutcomes ? previous.get(file.path) : null;
        return { ...file, selected: old?.selected ?? true, outcome: old?.outcome || null };
      });
      isSuggested = false;
      referenceLayout = pickReferenceLayout(files);
      const reference = files.find((file) => !file.error && sameLayout(file));
      originalTracks = reference?.tracks || [];
      tracks = originalTracks.map((track) => ({ ...track, source: '' }));
      renderTracks();
      renderFiles();
      if (!quiet) {
        const different = files.filter((file) => !file.error && !canEditTracks(file)).length;
        setLog(
          `${files.length} file, ${tracks.length} tracce.${
            different ? ` In ${different} le tracce sono diverse: per modificarle apri quei file uno alla volta.` : ''
          }`
        );
      }
    } catch (error) {
      setLog(error.message, true);
    } finally {
      ui.loadMkvTracksBtn.disabled = false;
    }
  }

  // ── Scrittura ─────────────────────────────────────────────────────────────

  async function start(action) {
    if (!files.length) {
      await loadTracks({ quiet: true });
    }
    const chosen = selectedFiles();
    if (!chosen.length) {
      if (files.length) {
        setLog('Seleziona almeno un file.', true);
      }
      return;
    }

    const edited = chosen.filter((file) => editsFor(file).length).length;
    const linked = chosen.filter((file) => file.hardlinks > 1).length;
    const unknown = action === 'apply' ? chosen.filter((file) => titleFor(file).missingEpisode).length : 0;
    const lines = [
      action === 'clear'
        ? `Rimuovere tutti i tag e il titolo da ${chosen.length} file?`
        : `Scrivere i tag in ${chosen.length} file?`,
      'I tag precedenti vengono sostituiti e l’operazione non è annullabile.'
    ];
    if (action === 'apply' && edited) {
      lines.push(`Tracce modificate in ${edited} file.`);
    }
    if (unknown) {
      lines.push(`In ${unknown} file l’episodio non è riconosciuto: il titolo sarà senza numero.`);
    }
    lines.push(
      linked
        ? `Attenzione: ${linked} file hanno altri hardlink. Se sono in seed, il torrent non sarà più valido.`
        : 'Se i file sono in seed, il torrent non sarà più valido.'
    );
    if (!(await openConfirmModal(lines.join('\n')))) {
      return;
    }

    files.forEach((file) => {
      file.outcome = null;
    });
    const payload = {
      action,
      files: chosen.map((file) => ({
        path: file.path,
        title: action === 'apply' ? titleFor(file).title : '',
        tracks: action === 'apply' ? editsFor(file) : []
      })),
      tags: {
        imdb: ui.mkvTagsImdb.value,
        tmdb: ui.mkvTagsTmdb.value,
        tvdb: ui.mkvTagsTvdb.value,
        encoder: ui.mkvTagsEncoder.value.trim() || 'SHRI'
      }
    };
    try {
      setRunning('in avvio');
      const { id } = await window.api.mkvRun(payload);
      if (runningJobId === 'in avvio') {
        setRunning(id);
      }
    } catch (error) {
      setRunning('');
      setLog(error.message, true);
    }
  }

  function setRunning(id) {
    runningJobId = id;
    const active = Boolean(id);
    ui.applyMkvTagsBtn.disabled = active;
    ui.clearMkvTagsBtn.disabled = active;
    ui.loadMkvTracksBtn.disabled = active;
    ui.cancelMkvTagsBtn.classList.toggle('hidden', !active);
    ui.cancelMkvTagsBtn.disabled = false;
    renderTrackNotes();
    renderFiles();
  }

  // Arriva anche ricaricando la pagina durante un lavoro.
  function onProgress(job) {
    const wasRunning = Boolean(runningJobId);
    if (job.running !== wasRunning || (job.running && job.id !== runningJobId)) {
      setRunning(job.running ? job.id : '');
    }
    if (!job.running && !wasRunning) {
      return; // esito di un lavoro già concluso
    }
    for (const outcome of job.results) {
      const file = files.find((item) => item.path === outcome.path);
      if (file) {
        file.outcome = outcome;
      }
    }
    renderFiles();
    const failed = job.results.filter((item) => !item.ok).length;
    if (job.running) {
      setLog(`${job.results.length + 1} di ${job.total}: ${job.current}`);
      return;
    }
    const done = job.results.length - failed;
    const stopped = job.results.length < job.total ? ` Interrotto: ${job.total - job.results.length} non elaborati.` : '';
    const summary = `${done} di ${job.total} file completati.${failed ? ` ${failed} con errori.` : ''}${stopped}`;
    const firstError = job.results.find((item) => !item.ok);
    setLog(firstError && !isMulti() ? firstError.error : summary, failed > 0);
    // Le tracce appena scritte diventano il nuovo punto di partenza.
    if (done) {
      loadTracks({ quiet: true, keepOutcomes: true });
    }
    showToast(summary, failed ? 'error' : stopped ? 'warning' : 'success');
  }

  async function cancel() {
    ui.cancelMkvTagsBtn.disabled = true;
    const result = await window.api.mkvCancel().catch((error) => ({ ok: false, error: error.message }));
    setLog(result.ok ? 'Interruzione dopo il file in corso…' : result.error, !result.ok);
  }

  // ── Eventi ────────────────────────────────────────────────────────────────

  function bind() {
    ui.clearMkvTagsBtn.addEventListener('click', () => start('clear'));
    ui.applyMkvTagsBtn.addEventListener('click', () => start('apply'));
    ui.loadMkvTracksBtn.addEventListener('click', () => loadTracks());
    ui.cancelMkvTagsBtn.addEventListener('click', cancel);
    ui.suggestMkvTracksBtn.addEventListener('click', () => {
      tracks = suggestTracks(tracks);
      isSuggested = files.some((file) => !file.error && canEditTracks(file) && collectFileEdits(file.tracks, originalTracks, tracks, { alignFlags: true }).length);
      renderTracks();
      renderFiles();
      setLog(isSuggested ? 'Controlla le modifiche proposte, poi premi Applica Tag MKV.' : 'Le tracce sono già a posto.');
    });
    ui.undoMkvTracksBtn.addEventListener('click', () => {
      tracks = originalTracks.map((track) => ({ ...track, source: '' }));
      isSuggested = false;
      renderTracks();
      renderFiles();
      setLog('');
    });
    window.api.onMkvProgress(onProgress);

    [ui.mkvTagsMkvTitle, ui.mkvTagsImdb, ui.mkvTagsTmdb, ui.mkvTagsTvdb].forEach((input) => {
      input.addEventListener('input', () => {
        input.dataset.manual = 'true';
      });
    });
    ui.mkvTagsMkvTitle.addEventListener('input', renderFiles);

    ui.mkvTagsEncoder.value = loadSettings().mkvTaggerEncoder || 'SHRI';
    ui.mkvTagsEncoder.addEventListener('change', () => {
      saveSettings({ mkvTaggerEncoder: ui.mkvTagsEncoder.value.trim() || 'SHRI' }).catch((error) =>
        showToast(error.message, 'error')
      );
    });

    [ui.titleInput, ui.yearInput, ui.includeYear, ui.typeSelect].forEach((input) => {
      input.addEventListener('input', syncTitle);
      input.addEventListener('change', syncTitle);
    });
    syncTitle();
    syncMetadata();
    renderTracks();
  }

  function reset() {
    files = [];
    referenceLayout = null;
    originalTracks = [];
    tracks = [];
    loadedPath = '';
    isSuggested = false;
    [ui.mkvTagsMkvTitle, ui.mkvTagsImdb, ui.mkvTagsTmdb, ui.mkvTagsTvdb].forEach((input) => {
      input.value = '';
      input.dataset.manual = 'false';
    });
    renderTracks();
    renderFiles();
    setLog('');
  }

  // Dopo una rinomina i percorsi già letti non valgono più.
  async function refreshPaths() {
    if (files.length) {
      await loadTracks({ quiet: true });
      setLog(`Percorsi aggiornati dopo la rinomina di ${getPathBaseName(state.targetPath)}.`);
    }
  }

  // Aprendo la scheda, o un file mentre è aperta, le tracce si leggono da sole.
  function openView() {
    const isOpen = document.querySelector('.app').dataset.view === 'mkv';
    if (isOpen && state.targetPath && ['file', 'dir'].includes(state.kind) && loadedPath !== state.targetPath && !runningJobId) {
      loadTracks();
    }
  }

  return { openView, bind, syncTitle, syncMetadata, loadTracks, refreshPaths, reset };
}
