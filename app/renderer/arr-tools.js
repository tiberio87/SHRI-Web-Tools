// "Invia a Radarr/Sonarr": anteprima di cosa importerebbero, poi importazione
// diretta. Il server chiede sempre una copia, quindi l'originale non si sposta.
import { state } from './state.js';
import { formatBytes } from './media-utils.js';

const NAMES = { radarr: 'Radarr', sonarr: 'Sonarr' };

// I film vanno a Radarr, serie e anime a Sonarr.
export function pickArrService(type) {
  return /^(tv|anime)-/.test(String(type || '')) ? 'sonarr' : 'radarr';
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function createItem(file) {
  const item = element('div', `arr-item${file.problem ? ' is-skipped' : ''}`, '');
  item.append(element('strong', '', file.target || 'Non importato'), element('div', 'arr-file', file.name));
  item.append(element('div', 'arr-meta', [file.quality, file.languages.join(', '), formatBytes(file.size)].filter(Boolean).join(' · ')));
  if (file.changes?.length) {
    const list = element('ul', 'arr-changes', '');
    list.append(...file.changes.map(({ label, from, to }) => {
      const row = element('li', '', `${label}: ${from || 'nessuno'} → `);
      row.append(element('strong', '', to));
      return row;
    }));
    item.append(list);
  }
  if (file.update) {
    item.append(element('div', 'arr-meta', 'È già in libreria: si correggono solo i dati e il nome.'));
  }
  if (file.replaces) {
    item.append(element('div', 'arr-warning', `Sostituisce il file in libreria: ${file.replaces}`));
  }
  const notes = file.problem ? [file.problem] : file.warnings;
  item.append(...notes.map((note) => element('div', file.problem ? 'arr-meta' : 'arr-warning', note)));
  return item;
}

// "Importa 3 file", "Correggi", "Importa 2 e correggi 1"
export function getActionLabel(files) {
  const updates = files.filter(({ update, problem }) => update && !problem).length;
  const imports = files.filter(({ update, problem }) => !update && !problem).length;
  if (updates && imports) {
    return `Importa ${imports} e correggi ${updates}`;
  }
  const count = updates || imports;
  return `${updates ? 'Correggi' : 'Importa'}${count > 1 ? ` ${count} file` : ''}`;
}

export function createArrTools({ ui, loadSettings, getSettings, getFormState, getReleaseName, isFullDisc, setHint, showToast }) {
  let service = 'radarr';
  let request = null;
  let importing = false;

  const isConfigured = (settings, name) => Boolean(settings[`${name}Enabled`] && settings[`${name}Url`] && settings[`${name}ApiKey`]);

  function update() {
    const settings = loadSettings();
    service = pickArrService(getFormState().type);
    ui.arrSendBtn.hidden = !isConfigured(settings, service) || isFullDisc();
    ui.arrSendBtn.textContent = `Invia a ${NAMES[service]}`;
  }

  function close() {
    ui.arrModal.classList.add('hidden');
    request = null;
  }

  function getFix() {
    const form = getFormState();
    return {
      title: form.title,
      group: form.tag,
      format: form.format,
      source: form.source,
      resolution: form.resolution,
      languages: state.audioLangs || [],
      repack: form.repack,
      edition: form.edition,
      service: /^WEB/.test(form.format) ? form.service : '',
      releaseName: getReleaseName(),
      season: form.season,
      episode: form.episode
    };
  }

  function open() {
    if (!state.targetPath) {
      return;
    }
    ui.arrFixToggle.checked = true;
    load();
    ui.arrCloseBtn.focus();
  }

  async function load() {
    const { metadata, targetPath } = state;
    if (!targetPath) {
      return;
    }
    const current = {
      service,
      path: targetPath,
      tmdbId: metadata?.tmdbId || '',
      tvdbId: service === 'sonarr' ? metadata?.tvdbSeriesId || '' : '',
      ...(ui.arrFixToggle.checked && { fix: getFix() })
    };
    request = current;
    ui.arrTitle.textContent = `Invia a ${NAMES[service]}`;
    ui.arrList.replaceChildren();
    ui.arrImportBtn.disabled = true;
    ui.arrImportBtn.textContent = 'Importa';
    setHint(ui.arrHint, `Chiedo a ${NAMES[service]} come riconosce i file…`);
    ui.arrModal.classList.remove('hidden');
    const result = await window.api.arrPreview(current);
    if (request !== current) {
      return;
    }
    if (!result?.ok) {
      setHint(ui.arrHint, result?.error || 'Anteprima non riuscita.');
      return;
    }
    current.plan = result.plan;
    const ready = result.files.filter(({ problem }) => !problem).length;
    ui.arrList.replaceChildren(...result.files.map(createItem));
    ui.arrImportBtn.disabled = !ready || importing;
    ui.arrImportBtn.textContent = getActionLabel(result.files);
    const onlyUpdates = result.files.every(({ update, problem }) => update || problem);
    const how = onlyUpdates
      ? 'Cambiano solo i dati e il nome nella libreria: l’originale, anche se in seed, non viene toccato.'
      : result.hardlinks
      ? 'L’originale resta dov’è. Se la libreria è sullo stesso disco si crea un hardlink, che non occupa altro spazio.'
      : `L’originale resta dov’è, ma in ${NAMES[current.service]} gli hardlink sono disattivati: la copia occupa altro spazio.`;
    setHint(ui.arrHint, ready ? how : 'Non c’è nulla da importare.');
  }

  async function run() {
    const current = request;
    if (!current?.plan || importing) {
      return;
    }
    importing = true;
    ui.arrImportBtn.disabled = true;
    const name = NAMES[current.service];
    setHint(ui.arrHint, `${name} sta lavorando… Puoi chiudere: ti avviso alla fine.`);
    const result = await window.api.arrImport(current);
    importing = false;
    const message = result?.ok
      ? `${[
        result.imported && (result.imported === 1 ? '1 file importato' : `${result.imported} file importati`),
        result.updated && (result.updated === 1 ? '1 file corretto' : `${result.updated} file corretti`)
      ].filter(Boolean).join(' e ')} in ${name}.`
      : result?.error || 'Importazione non riuscita.';
    showToast(message, result?.ok ? 'success' : 'error');
    if (request === current) {
      delete current.plan;
      setHint(ui.arrHint, message);
    }
  }

  async function test(name) {
    const settings = getSettings();
    const button = ui[`${name}TestBtn`];
    const hint = ui[`${name}TestHint`];
    button.disabled = true;
    setHint(hint, 'Verifica in corso…');
    const result = await window.api.arrTest({ service: name, url: settings[`${name}Url`], apiKey: settings[`${name}ApiKey`] });
    setHint(hint, result?.ok ? `Connessione OK (v${result.version}).` : result?.error || 'Errore di connessione.');
    button.disabled = false;
  }

  ui.arrSendBtn.addEventListener('click', open);
  ui.arrImportBtn.addEventListener('click', run);
  ui.arrFixToggle.addEventListener('change', load);
  ui.arrCloseBtn.addEventListener('click', close);
  ui.arrModal.addEventListener('click', (event) => {
    if (event.target.classList.contains('modal-backdrop')) {
      close();
    }
  });
  for (const name of Object.keys(NAMES)) {
    ui[`${name}TestBtn`].addEventListener('click', () => test(name));
  }

  return { update };
}
