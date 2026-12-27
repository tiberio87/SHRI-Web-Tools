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
  if (file.replaces) {
    item.append(element('div', 'arr-warning', `Sostituisce il file in libreria: ${file.replaces}`));
  }
  const notes = file.problem ? [file.problem] : file.warnings;
  item.append(...notes.map((note) => element('div', file.problem ? 'arr-meta' : 'arr-warning', note)));
  return item;
}

export function createArrTools({ ui, loadSettings, getSettings, getFormState, isFullDisc, setHint, showToast }) {
  let service = 'radarr';
  let request = null;
  let importing = false;

  const isConfigured = (settings, name) => Boolean(settings[`${name}Url`] && settings[`${name}ApiKey`]);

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

  async function open() {
    const { metadata, targetPath } = state;
    if (!targetPath) {
      return;
    }
    const current = {
      service,
      path: targetPath,
      tmdbId: metadata?.tmdbId || '',
      tvdbId: service === 'sonarr' ? metadata?.tvdbSeriesId || '' : ''
    };
    request = current;
    ui.arrTitle.textContent = `Invia a ${NAMES[service]}`;
    ui.arrList.replaceChildren();
    ui.arrImportBtn.disabled = true;
    ui.arrImportBtn.textContent = 'Importa';
    setHint(ui.arrHint, `Chiedo a ${NAMES[service]} come riconosce i file…`);
    ui.arrModal.classList.remove('hidden');
    ui.arrCloseBtn.focus();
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
    ui.arrImportBtn.textContent = ready > 1 ? `Importa ${ready} file` : 'Importa';
    const how = result.hardlinks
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
    setHint(ui.arrHint, `${name} sta importando… Puoi chiudere: ti avviso alla fine.`);
    const result = await window.api.arrImport(current);
    importing = false;
    const message = result?.ok
      ? `${result.imported === 1 ? '1 file importato' : `${result.imported} file importati`} in ${name}.`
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
