// Storico upload: ricerca, filtri, conteggi, locandine e dettagli di ogni caricamento.
import { renderBbcodePreview } from './bbcode.js';
import { formatSize } from './file-browser.js';
import { CATEGORY_LABELS, RESULTS, countResults, filterEntries, formatEpisode, getResult, toCsv } from './history-tools.js';

const PAGE_SIZE = 50;
const POSTER_HOST = 'https://image.tmdb.org/';

function escapeHtml(input) {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(value) {
  return Number(value) > 0 ? new Date(value).toLocaleString('it-IT', { dateStyle: 'medium', timeStyle: 'short' }) : '';
}

export function createUploadHistory({ ui, showToast, copyToClipboard, openConfirmModal, getJobDir, logDebug }) {
  let entries = [];
  let result = 'all';
  let openId = '';
  let limit = PAGE_SIZE;

  const fields = {
    query: ui.historySearch,
    category: ui.historyCategory,
    type: ui.historyType,
    resolution: ui.historyResolution,
    from: ui.historyFrom,
    to: ui.historyTo
  };
  const readFilters = () => Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, field.value]));
  const filtered = () => filterEntries(entries, readFilters());
  const visible = () => filtered().filter((entry) => result === 'all' || getResult(entry) === result);

  // ----- Elenco -----

  function fillSelect(select, key, allLabel, labels = {}) {
    const current = select.value;
    const values = [...new Set(entries.map((entry) => entry[key]).filter((value) => value && value !== '-'))].sort();
    select.replaceChildren(new Option(allLabel, ''), ...values.map((value) => new Option(labels[value] || value, value)));
    select.value = values.includes(current) ? current : '';
  }

  function renderPoster(entry) {
    const url = String(entry.poster || '');
    return url.startsWith(POSTER_HOST)
      ? `<img class="history-poster" src="${escapeHtml(url)}" alt="" loading="lazy" />`
      : '<span class="history-poster" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M10 9l5 3-5 3z"/></svg></span>';
  }

  function renderEntry(entry) {
    const { label, cls } = RESULTS[getResult(entry)];
    const isOpen = entry.id === openId;
    const facts = [
      formatDate(entry.createdAt),
      CATEGORY_LABELS[entry.category] || entry.category,
      entry.year,
      formatEpisode(entry),
      entry.resolution,
      entry.type,
      entry.size ? formatSize(entry.size) : ''
    ].filter((value) => value && value !== '-');
    return `
      <li class="history-entry${isOpen ? ' open' : ''}" data-id="${escapeHtml(entry.id)}">
        <button type="button" class="history-row" aria-expanded="${isOpen}">
          ${renderPoster(entry)}
          <span class="history-summary">
            <span class="history-title">${escapeHtml(entry.title || '(senza titolo)')}</span>
            <span class="history-badge ${cls}">${label}</span>
            <span class="history-facts">${facts.map(escapeHtml).join(' · ')}</span>
            ${cls === 'error' && entry.statusText ? `<span class="history-error">${escapeHtml(entry.statusText)}</span>` : ''}
          </span>
          <svg class="history-chevron" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 5l7 7-7 7"/></svg>
        </button>
        ${isOpen ? renderDetail(entry) : ''}
      </li>`;
  }

  function render() {
    const counts = countResults(filtered());
    for (const tab of ui.historyTabs.querySelectorAll('[data-result]')) {
      tab.setAttribute('aria-pressed', String(tab.dataset.result === result));
      tab.querySelector('span').textContent = counts[tab.dataset.result];
    }
    const list = visible();
    const hasFilters = result !== 'all' || Object.values(readFilters()).some(Boolean);
    ui.historyReset.hidden = !hasFilters;
    for (const button of [ui.historyCsvBtn, ui.historyJsonBtn]) {
      button.disabled = !list.length;
    }
    ui.clearHistoryBtn.disabled = !entries.length;
    ui.historyList.innerHTML = list.length
      ? list.slice(0, limit).map(renderEntry).join('')
      : `<li class="history-empty">${entries.length ? 'Nessun upload con questi filtri.' : 'Ancora nessun upload. I prossimi compariranno qui.'}</li>`;
    ui.historyMore.hidden = list.length <= limit;
    ui.historyMore.textContent = `Mostra altri (${list.length - limit})`;
  }

  // ----- Dettagli -----

  function renderDetail(entry) {
    const section = (title, content) => `<section class="history-section"><h3>${title}</h3>${content}</section>`;
    const muted = (text) => `<p class="history-muted">${text}</p>`;
    const button = (label, action, cls = '') => `<button type="button" class="secondary small ${cls}" data-action="${action}">${label}</button>`;
    const text = (label, value) => `<details class="history-collapse"><summary>${label}</summary><pre>${escapeHtml(value)}</pre></details>`;
    const ids = Object.entries({ TMDB: 'tmdb', IMDb: 'imdb', TVDB: 'tvdb', MAL: 'mal' })
      .filter(([, key]) => Number(entry.ids?.[key]) || /^tt\d+$/.test(entry.ids?.[key]))
      .map(([label, key]) => `${label} ${escapeHtml(entry.ids[key])}`);
    const shots = (Array.isArray(entry.screenshots) ? entry.screenshots : []).filter((shot) => /^https:\/\//i.test(shot?.displayUrl));
    const media = entry.isBdInfo ? 'BDInfo' : 'MediaInfo';
    return `
      <div class="history-detail">
        <div class="history-actions">
          ${entry.torrentPageUrl ? button('Pagina del torrent', 'page') : ''}
          ${entry.downloadUrl ? button('Salva .torrent', 'torrent') : ''}
          ${button('Elimina voce', 'delete', 'danger-outline')}
        </div>
        ${entry.sourceName ? section('File', `<p>${escapeHtml(entry.sourceName)}</p>`) : ''}
        ${entry.statusText ? section('Risposta del tracker', `<p>${escapeHtml(entry.statusText)}</p>`) : ''}
        ${section('ID', ids.length ? `<p>${ids.join(' · ')}</p>` : muted('Nessun ID.'))}
        ${section('Screenshot', shots.length
          ? `<div class="history-shots">${shots.map((shot, index) => `<button type="button" data-action="shot" data-index="${index}" aria-label="Apri lo screenshot ${index + 1}"><img src="${escapeHtml(shot.displayUrl)}" loading="lazy" alt="" /></button>`).join('')}</div>`
          : muted('Nessuno screenshot.'))}
        ${section('Descrizione', entry.bbcode
          ? `<div class="history-actions">${button('Copia BBCode', 'copy')}${button('Anteprima', 'preview')}</div>${text('Mostra BBCode', entry.bbcode)}`
          : muted('Nessuna descrizione salvata.'))}
        ${section(media, entry.mediainfo ? text(`Mostra ${media}`, entry.mediainfo) : muted(`Nessun ${media} salvato.`))}
      </div>`;
  }

  async function saveTorrent(entry) {
    showToast('Scarico il .torrent dal tracker…', 'info');
    const response = await window.api.unit3dDownloadTorrent({
      downloadUrl: entry.downloadUrl,
      outputDir: getJobDir(entry.title),
      fileName: entry.title
    });
    if (!response?.ok || !response.outputPath) {
      throw new Error(response?.error || 'Errore nel download del .torrent.');
    }
    window.api.downloadTorrentFile(response.outputPath);
  }

  async function deleteEntry(entry) {
    const confirmed = await openConfirmModal(`Togliere "${entry.title}" dallo storico?\nIl torrent sul tracker non cambia.`, {
      title: 'Elimina voce',
      okLabel: 'Elimina'
    });
    if (confirmed) {
      await window.api.deleteUploadHistory(entry.id);
      entries = entries.filter((item) => item !== entry);
      render();
      showToast('Voce eliminata dallo storico.', 'success');
    }
  }

  async function clearAll() {
    const confirmed = await openConfirmModal(
      `Eliminare tutte le ${entries.length} voci dello storico, anche quelle nascoste dai filtri?\nNon si può annullare. I torrent sul tracker non cambiano.`,
      { title: 'Svuota storico', okLabel: 'Svuota' }
    );
    if (confirmed) {
      await window.api.clearUploadHistory();
      entries = [];
      render();
      showToast('Storico svuotato.', 'success');
    }
  }

  const actions = {
    page: (entry) => window.api.openExternal(entry.torrentPageUrl),
    torrent: saveTorrent,
    delete: deleteEntry,
    shot: (entry, { index }) => {
      const shot = entry.screenshots.filter((item) => /^https:\/\//i.test(item?.displayUrl))[index];
      window.api.openExternal(shot.viewerUrl || shot.displayUrl);
    },
    copy: (entry) => {
      copyToClipboard(entry.bbcode);
      showToast('BBCode copiato.', 'success');
    },
    preview: (entry) => {
      ui.bbcodePreviewContent.innerHTML = renderBbcodePreview(entry.bbcode);
      ui.bbcodePreviewModal.classList.remove('hidden');
    }
  };

  async function run(action) {
    try {
      await action();
    } catch (error) {
      logDebug?.('upload-history', String(error?.message || error));
      showToast(error.message, 'error');
    }
  }

  // ----- Apertura ed eventi -----

  function exportAs(extension, content) {
    const date = new Date().toLocaleDateString('sv-SE');
    window.api.saveFile({ defaultName: `storico-upload-${date}.${extension}`, content });
  }

  async function open() {
    const response = await window.api.getUploadHistory();
    entries = Array.isArray(response?.entries) ? response.entries : [];
    if (response?.ok === false) {
      showToast(response.error || 'Storico non leggibile.', 'error');
    }
    limit = PAGE_SIZE;
    fillSelect(ui.historyCategory, 'category', 'Tutte le categorie', CATEGORY_LABELS);
    fillSelect(ui.historyType, 'type', 'Tutti i tipi');
    fillSelect(ui.historyResolution, 'resolution', 'Tutte le risoluzioni');
    render();
    // Le locandine mancanti arrivano dopo: senza rete lo storico si legge lo stesso.
    const found = await window.api.fillHistoryPosters();
    const posters = new Map((found?.entries || []).map((item) => [item.id, item]));
    if (posters.size) {
      entries = entries.map((entry) => ({ ...entry, ...posters.get(entry.id) }));
      render();
    }
  }

  function init() {
    const update = () => {
      limit = PAGE_SIZE;
      render();
    };
    Object.values(fields).forEach((field) => field.addEventListener('input', update));
    ui.historyTabs.addEventListener('click', (event) => {
      const tab = event.target.closest('[data-result]');
      if (tab) {
        result = tab.dataset.result;
        update();
      }
    });
    ui.historyReset.addEventListener('click', () => {
      Object.values(fields).forEach((field) => {
        field.value = '';
      });
      result = 'all';
      update();
    });
    ui.historyMore.addEventListener('click', () => {
      limit += PAGE_SIZE;
      render();
    });
    ui.historyCsvBtn.addEventListener('click', () => exportAs('csv', toCsv(visible())));
    ui.historyJsonBtn.addEventListener('click', () => exportAs('json', JSON.stringify(visible(), null, 2)));
    ui.clearHistoryBtn.addEventListener('click', () => run(clearAll));
    ui.historyList.addEventListener('click', (event) => {
      const item = event.target.closest('.history-entry');
      const entry = entries.find(({ id }) => id === item?.dataset.id);
      const action = event.target.closest('[data-action]');
      if (!entry) {
        return;
      }
      if (action) {
        run(() => actions[action.dataset.action](entry, action.dataset));
      } else if (event.target.closest('.history-row')) {
        openId = openId === entry.id ? '' : entry.id;
        render();
        ui.historyList.querySelector(`[data-id="${CSS.escape(entry.id)}"] .history-row`)?.focus({ preventScroll: true });
      }
    });
  }

  return { init, open };
}
