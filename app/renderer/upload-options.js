// Pannello "Opzioni": i parametri dell'upload, in gruppi, con ricerca, filtri e preferiti.
//   saved  nome dell'impostazione che ne conserva il valore predefinito
//   file   vale solo per la sorgente scelta: si azzera quando ne scegli un'altra
//   media  dove serve: film, tv, disco (assente = sempre)
import { IMAGE_HOSTS, getChosenHosts } from './image-hosts.js';

const STAFF = 'Solo staff e internal: agli altri il tracker la ignora.';

export const GROUPS = [
  { id: 'preferiti', label: 'Preferiti' },
  { id: 'tracker', label: 'Tracker' },
  { id: 'titolo', label: 'Titolo' },
  { id: 'screenshot', label: 'Screenshot' },
  { id: 'descrizione', label: 'Descrizione' },
  { id: 'torrent', label: 'Torrent e client' }
];

export const OPTIONS = [
  { id: 'anonymous', input: 'optionAnonymous', group: 'tracker', saved: 'unit3dAnonymous', label: 'Anonimo', flag: '--anon', help: 'Il tuo nome non compare nella pagina del torrent.' },
  { id: 'personal', input: 'optionPersonal', group: 'tracker', saved: 'unit3dPersonalRelease', label: 'Personal release', flag: '--personalrelease', help: 'La release è stata creata da te.' },
  { id: 'modQueue', input: 'optionModQueue', group: 'tracker', saved: 'unit3dModQueue', label: 'Coda moderazione', flag: '--modq', help: 'Chiede allo staff di controllarla prima.' },
  { id: 'internal', input: 'optionInternal', group: 'tracker', saved: 'unit3dInternal', label: 'Internal', help: `Release di un gruppo interno del tracker. ${STAFF}` },
  { id: 'free', input: 'optionFree', group: 'tracker', saved: 'unit3dFree', label: 'Free', flag: '--freeleech', type: 'select', number: true, choices: [[0, '0%'], [25, '25%'], [50, '50%'], [75, '75%'], [100, '100%']], help: `Sconto sul download conteggiato. ${STAFF}` },
  { id: 'freeDays', group: 'tracker', file: true, label: 'Durata del Free', flag: '--freeleech-until', type: 'number', min: 1, max: 365, placeholder: 'giorni', help: 'Giorni di sconto. Vuoto: senza scadenza. Serve un Free sopra lo 0%.' },
  { id: 'doubleup', input: 'optionDoubleup', group: 'tracker', saved: 'unit3dDoubleup', label: 'Double Upload', flag: '--double-upload', help: `Raddoppia l’upload conteggiato. ${STAFF}` },
  { id: 'doubleDays', group: 'tracker', file: true, label: 'Durata del Double Upload', flag: '--double-upload-until', type: 'number', min: 1, max: 365, placeholder: 'giorni', help: 'Giorni di durata. Vuoto: senza scadenza. Serve Double Upload attivo.' },
  { id: 'refundable', input: 'optionRefundable', group: 'tracker', saved: 'unit3dRefundable', label: 'Refundable', flag: '--refundable', help: `Download rimborsabile secondo le regole del tracker. ${STAFF}` },
  { id: 'featured', group: 'tracker', file: true, label: 'In evidenza', flag: '--featured', help: `Mette il torrent fra quelli in primo piano. ${STAFF}` },
  { id: 'sticky', group: 'tracker', file: true, label: 'In cima', flag: '--sticky', help: `Lo tiene in testa all’elenco. ${STAFF}` },

  { id: 'groupTag', group: 'titolo', type: 'static', label: 'Tag gruppo', flag: '--tag', help: 'Va in fondo al nome. Vuoto: quello rilevato dal file.' },
  { id: 'noYear', group: 'titolo', file: true, label: 'Togli l’anno', flag: '--no-year', help: 'Solo dal titolo sul tracker. Per i film l’anno è previsto dalle regole.' },
  { id: 'noSeason', group: 'titolo', file: true, media: ['tv'], label: 'Togli la stagione', flag: '--no-season', help: 'Solo dal titolo sul tracker. Le regole la prevedono.' },
  { id: 'noEpisodeTitle', group: 'titolo', file: true, media: ['tv'], label: 'Togli il titolo dell’episodio', flag: '--no-episode-title', help: 'Solo dal titolo sul tracker. Le regole lo prevedono.' },
  { id: 'noEdition', group: 'titolo', file: true, label: 'Togli l’edizione', flag: '--no-edition', help: 'Solo dal titolo sul tracker.' },
  { id: 'noTag', group: 'titolo', file: true, label: 'Togli il tag', flag: '--no-tag', help: 'Solo dal titolo sul tracker.' },

  { id: 'screens', group: 'screenshot', file: true, label: 'Numero di screenshot', flag: '--screens', type: 'number', min: 3, max: 12, placeholder: 'come nelle Impostazioni', help: 'Da 3 a 12.' },
  { id: 'frames', group: 'screenshot', file: true, label: 'Fotogrammi scelti', flag: '--manual_frames', type: 'text', placeholder: '1250, 0:12:30', help: 'Numeri o tempi, separati da virgola. Gli altri, fino al numero richiesto, li sceglie l’app.' },
  { id: 'imageHost', group: 'screenshot', file: true, label: 'Host immagini', flag: '--imghost', type: 'select', choices: [['', 'Come nelle Impostazioni'], ...IMAGE_HOSTS.map(({ id, label }) => [id, label])], help: 'Si prova per primo. Tranne imgbox, serve la sua API key nelle Impostazioni.' },
  { id: 'menusDir', group: 'screenshot', file: true, media: ['disco'], label: 'Menu del disco', flag: '--disc-menus', type: 'path', placeholder: 'nessuna cartella', help: 'Cartella con le immagini PNG o JPG dei menu: finiscono nella descrizione.' },

  { id: 'extraText', group: 'descrizione', file: true, label: 'Testo aggiuntivo', flag: '--description', type: 'textarea', placeholder: 'Testo o BBCode', help: 'Si aggiunge alla descrizione automatica.' },
  { id: 'descFile', group: 'descrizione', type: 'action', label: 'Testo da file', flag: '--descfile', action: 'Scegli file…', help: 'Copia un .txt o .nfo nel testo aggiuntivo.' },

  { id: 'maxPiece', group: 'torrent', saved: 'torrentMaxPieceMiB', label: 'Dimensione massima dei pezzi', flag: '--max-piece-size', type: 'select', number: true, choices: [[0, 'Automatica'], ...[1, 2, 4, 8, 16, 32, 64, 128].map((size) => [size, `${size} MiB`])], help: 'Vale per il prossimo .torrent che generi.' },
  { id: 'qbitTag', group: 'torrent', saved: 'qbitTag', label: 'Tag in qBittorrent', flag: '--qbit-tag', type: 'text', placeholder: 'nessuno', help: 'Più tag separati da virgola. Transmission non lo usa.' },
  { id: 'arrAfterUpload', group: 'torrent', saved: 'arrAfterUpload', label: 'Categoria di Radarr o Sonarr', flag: '--arr', help: 'Dopo l’upload il torrent va in qBittorrent con la loro categoria, così lo importano da soli. Serve l’invio attivo nelle Impostazioni. Transmission non la usa.' },
  { id: 'noClient', group: 'torrent', file: true, label: 'Non inviare al client', flag: '--no-seed', help: 'Dopo l’upload disattiva l’invio al client torrent.' }
];

const inputId = (option) => option.input || `option${option.id[0].toUpperCase()}${option.id.slice(1)}`;
const isCheckbox = (option) => !option.type;
const emptyValue = (option) => (isCheckbox(option) ? false : option.number ? 0 : '');
const normalize = (text) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/’/g, "'");

// Voci da mostrare. Una voce attiva si vede sempre: un filtro non deve nasconderla.
export function filterOptions(options, { query = '', media = '', isActive = () => false }) {
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  return options.filter((option) => {
    if (terms.length) {
      const text = normalize(`${option.label} ${option.flag || ''} ${option.help}`);
      return terms.every((term) => text.includes(term));
    }
    return !media || !option.media || option.media.includes(media) || isActive(option);
  });
}

// Impostazioni valide per questo upload: numero di screenshot e host possono cambiare solo per il file scelto.
export function overrideSettings(settings, { screens, imageHost }) {
  const result = { ...settings };
  if (Number(screens)) {
    result.screenshotsCount = Math.min(12, Math.max(3, Math.round(Number(screens))));
  }
  if (imageHost) {
    // Gli altri restano come riserva, nel loro ordine.
    result.imageHosts = [imageHost, ...getChosenHosts(settings).map(({ id }) => id).filter((id) => id !== imageHost)].join(',');
  }
  return result;
}

const VIEW_KEY = 'shri-options-view';
const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3.8l2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8z"/></svg>';

function readView() {
  try {
    const view = JSON.parse(localStorage.getItem(VIEW_KEY)) || {};
    return { favorites: Array.isArray(view.favorites) ? view.favorites : [], closed: Array.isArray(view.closed) ? view.closed : null, media: String(view.media || '') };
  } catch {
    return { favorites: [], closed: null, media: '' };
  }
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

export function createUploadOptions({ loadSettings, saveSettings, showToast, pickFolder, pickTextFile, onTitleChange, onDescriptionChange }) {
  const find = (id) => document.getElementById(id);
  const container = find('uploadOptionsPanel');
  const panel = find('optionsPanelInner');
  const saveButton = find('saveUploadOptionsBtn');
  const searchInput = find('optionsSearch');
  const expandButton = find('optionsExpand');
  const mediaButtons = [...panel.querySelectorAll('[data-media]')];
  const view = readView();
  // Sul telefono il pannello è in fondo alla pagina: i gruppi partono chiusi.
  const closed = new Set(view.closed || (window.matchMedia('(max-width: 1200px)').matches ? GROUPS.map(({ id }) => id) : []));
  const favorites = new Set(view.favorites);
  let media = mediaButtons.some((button) => button.dataset.media === view.media) ? view.media : '';
  const rows = new Map();
  const groups = new Map();

  const byId = new Map(OPTIONS.map((option) => [option.id, option]));
  const field = (id) => find(inputId(byId.get(id)));

  function value(id) {
    const option = byId.get(id);
    const input = field(id);
    if (isCheckbox(option)) {
      return input.checked;
    }
    const text = input.value.trim();
    if (option.type === 'number') {
      const number = Math.round(Number(text));
      return text && Number.isFinite(number) ? Math.min(option.max, Math.max(option.min, number)) : '';
    }
    return option.number ? Number(text) || 0 : text;
  }

  function setValue(id, next) {
    const option = byId.get(id);
    if (isCheckbox(option)) {
      field(id).checked = next === true;
    } else {
      field(id).value = String(next ?? emptyValue(option));
    }
  }

  const isActive = (option) => !['static', 'action'].includes(option.type) && value(option.id) !== emptyValue(option);

  // ----- Costruzione -----

  function createInput(option) {
    const tag = { select: 'select', textarea: 'textarea' }[option.type] || 'input';
    const input = document.createElement(tag);
    input.id = inputId(option);
    if (option.type === 'select') {
      input.append(...option.choices.map(([key, label]) => new Option(label, key)));
    } else if (isCheckbox(option)) {
      input.type = 'checkbox';
    } else if (option.type === 'number') {
      Object.assign(input, { type: 'number', min: option.min, max: option.max, step: 1, inputMode: 'numeric' });
    } else if (option.type !== 'textarea') {
      Object.assign(input, { type: 'text', autocomplete: 'off', spellcheck: false });
    }
    if (option.placeholder) {
      input.placeholder = option.placeholder;
    }
    if (option.type === 'path') {
      input.readOnly = true;
    }
    return input;
  }

  function createRow(option) {
    const row = element('div', `option-row${option.type ? '' : ' is-toggle'}`);
    row.dataset.option = option.id;
    const star = element('button', 'option-star');
    star.type = 'button';
    star.innerHTML = STAR;
    star.addEventListener('click', () => toggleFavorite(option.id));
    const label = element(option.type === 'action' ? 'span' : 'label', 'option-label');
    const name = element('span', 'option-name', option.label);
    if (option.flag) {
      name.append(element('code', '', option.flag));
    }
    const help = element('small', 'option-help', option.help);
    help.id = `${inputId(option)}Help`;
    row.append(star, label);

    if (option.type === 'static') {
      const control = find('optionGroupTag');
      label.htmlFor = control.id;
      label.append(name);
      row.append(control, help);
      control.setAttribute('aria-describedby', help.id);
      return row;
    }
    if (option.type === 'action') {
      label.append(name);
      const button = element('button', 'secondary small option-action', option.action);
      button.type = 'button';
      button.addEventListener('click', loadDescriptionFile);
      row.append(button, help);
      return row;
    }
    const input = createInput(option);
    input.setAttribute('aria-describedby', help.id);
    label.htmlFor = input.id;
    if (isCheckbox(option)) {
      label.append(input, name);
      row.append(help);
      return row;
    }
    label.append(name);
    if (option.type === 'path') {
      const line = element('div', 'option-path');
      const pick = element('button', 'secondary small', 'Scegli…');
      const clear = element('button', 'secondary small', 'Togli');
      pick.type = 'button';
      clear.type = 'button';
      const set = (next) => {
        input.value = next;
        input.title = next;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      };
      pick.addEventListener('click', async () => {
        const next = await pickFolder();
        if (next) {
          set(next);
        }
      });
      clear.addEventListener('click', () => set(''));
      line.append(input, pick, clear);
      row.append(line, help);
      return row;
    }
    row.append(input, help);
    return row;
  }

  function createGroup({ id, label }) {
    const section = element('section', 'option-group');
    const head = element('button', 'option-group-head');
    head.type = 'button';
    head.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6"/></svg>';
    const count = element('span', 'option-count');
    const active = element('span', 'option-active');
    head.append(element('span', '', label), count, active);
    const body = element('div', 'option-group-body');
    head.addEventListener('click', () => {
      if (closed.has(id)) {
        closed.delete(id);
      } else {
        closed.add(id);
      }
      render();
    });
    section.append(head, body);
    groups.set(id, { section, head, body, count, active });
    return section;
  }

  // ----- Stato visibile -----

  function saveView() {
    try {
      localStorage.setItem(VIEW_KEY, JSON.stringify({ favorites: [...favorites], closed: [...closed], media }));
    } catch {
      // Navigazione privata: vale solo per questa pagina.
    }
  }

  function toggleFavorite(id) {
    if (favorites.has(id)) {
      favorites.delete(id);
    } else {
      favorites.add(id);
      closed.delete('preferiti');
    }
    place();
    render();
    rows.get(id).querySelector('.option-star').focus();
  }

  // Un preferito si sposta in cima, non si duplica.
  function place() {
    for (const option of OPTIONS) {
      groups.get(favorites.has(option.id) ? 'preferiti' : option.group).body.append(rows.get(option.id));
      const star = rows.get(option.id).querySelector('.option-star');
      const favorite = favorites.has(option.id);
      star.setAttribute('aria-pressed', String(favorite));
      star.setAttribute('aria-label', `${favorite ? 'Togli dai preferiti' : 'Aggiungi ai preferiti'}: ${option.label}`);
      star.title = favorite ? 'Togli dai preferiti' : 'Aggiungi ai preferiti';
    }
  }

  function render() {
    const query = searchInput.value.trim();
    const shown = new Set(filterOptions(OPTIONS, { query, media, isActive }).map(({ id }) => id));
    for (const option of OPTIONS) {
      const row = rows.get(option.id);
      row.hidden = !shown.has(option.id);
      row.classList.toggle('is-active', isActive(option));
    }
    for (const [id, group] of groups) {
      const options = OPTIONS.filter((option) => (favorites.has(option.id) ? 'preferiti' : option.group) === id && shown.has(option.id));
      const active = options.filter(isActive).length;
      const open = Boolean(query) || !closed.has(id);
      group.section.hidden = !options.length;
      group.body.hidden = !open;
      group.head.setAttribute('aria-expanded', String(open));
      group.count.textContent = options.length;
      group.active.textContent = active ? `${active} ${active === 1 ? 'attiva' : 'attive'}` : '';
    }
    find('optionsEmpty').hidden = shown.size > 0;
    for (const button of mediaButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.media === media));
    }
    saveView();
    updateSaveButton();
  }

  function setExpanded(expanded) {
    if (expanded === container.classList.contains('expanded')) {
      return;
    }
    container.classList.toggle('expanded', expanded);
    const label = expanded ? 'Riduci' : 'Allarga';
    expandButton.title = label;
    expandButton.setAttribute('aria-label', label);
    if (expanded) {
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');
    } else {
      panel.removeAttribute('role');
      panel.removeAttribute('aria-modal');
    }
    (expanded ? searchInput : expandButton).focus({ preventScroll: true });
  }

  // ----- Valori -----

  const savedOptions = OPTIONS.filter((option) => option.saved);

  function updateSaveButton() {
    const saved = loadSettings();
    saveButton.disabled = savedOptions.every((option) => value(option.id) === (saved[option.saved] ?? emptyValue(option)));
  }

  // I valori con il nome delle impostazioni: li usano riepilogo e upload.
  const read = () => Object.fromEntries(savedOptions.map((option) => [option.saved, value(option.id)]));

  function apply(values) {
    for (const option of savedOptions) {
      if (option.saved in values) {
        setValue(option.id, values[option.saved]);
      }
    }
    render();
  }

  function resetFile() {
    OPTIONS.filter((option) => option.file).forEach((option) => setValue(option.id, emptyValue(option)));
    render();
  }

  async function saveDefaults() {
    saveButton.disabled = true;
    try {
      await saveSettings(read());
      showToast('Opzioni predefinite salvate.', 'success');
    } catch (error) {
      showToast(error.message, 'error');
    }
    updateSaveButton();
  }

  async function loadDescriptionFile() {
    try {
      const text = await pickTextFile();
      if (text) {
        setValue('extraText', [value('extraText'), text].filter(Boolean).join('\n\n'));
        field('extraText').dispatchEvent(new Event('change', { bubbles: true }));
      }
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  // Voci attive che nel riepilogo non hanno già una casella.
  function describeActive() {
    const inSummary = new Set(['anonymous', 'personal', 'modQueue', 'internal', 'refundable', 'free', 'doubleup', 'maxPiece']);
    // Una durata senza il suo sconto non viene inviata.
    const unused = { freeDays: !value('free'), doubleDays: !value('doubleup') };
    return OPTIONS.filter((option) => !inSummary.has(option.id) && !unused[option.id] && isActive(option)).map((option) => {
      const current = value(option.id);
      const text = option.type === 'select' ? option.choices.find(([key]) => key === current)?.[1] : String(current);
      return isCheckbox(option) || option.type === 'textarea' ? option.label : `${option.label}: ${text}`;
    });
  }

  // ----- Avvio -----

  find('optionsGroups').append(...GROUPS.map(createGroup));
  for (const option of OPTIONS) {
    rows.set(option.id, createRow(option));
  }
  place();

  panel.addEventListener('change', (event) => {
    const option = byId.get(event.target.closest('.option-row')?.dataset.option);
    if (!option) {
      return;
    }
    if (option.type === 'number') {
      setValue(option.id, value(option.id));
    }
    render();
    if (option.group === 'titolo' && option.id !== 'groupTag') {
      onTitleChange();
    } else if (option.id === 'extraText') {
      onDescriptionChange();
    }
  });
  searchInput.addEventListener('input', render);
  for (const button of mediaButtons) {
    button.addEventListener('click', () => {
      media = button.dataset.media;
      render();
    });
  }
  find('optionsCollapse').addEventListener('click', () => {
    GROUPS.forEach(({ id }) => closed.add(id));
    searchInput.value = '';
    render();
  });
  find('optionsOpenAll').addEventListener('click', () => {
    closed.clear();
    render();
  });
  expandButton.addEventListener('click', () => setExpanded(!container.classList.contains('expanded')));
  find('optionsClose').addEventListener('click', () => setExpanded(false));
  container.addEventListener('click', (event) => {
    if (event.target === container) {
      setExpanded(false);
    }
  });
  container.addEventListener('keydown', (event) => {
    if (!container.classList.contains('expanded')) {
      return;
    }
    if (event.key === 'Escape') {
      setExpanded(false);
    } else if (event.key === 'Tab') {
      // Il fuoco resta nella finestra.
      const items = [...panel.querySelectorAll('button, input, select, textarea')].filter((item) => !item.disabled && item.offsetParent);
      const edge = event.shiftKey ? items[0] : items.at(-1);
      if (document.activeElement === edge) {
        event.preventDefault();
        (event.shiftKey ? items.at(-1) : items[0]).focus();
      }
    }
  });
  window.addEventListener('hashchange', () => setExpanded(false));
  saveButton.addEventListener('click', saveDefaults);
  apply(loadSettings());

  return {
    read,
    apply,
    value,
    resetFile,
    describeActive,
    applyTo: (settings) => overrideSettings(settings, { screens: value('screens'), imageHost: value('imageHost') })
  };
}
