// Esploratore dei file del server: albero di cartelle, ricerca, ordinamento e finestra allargata.
// Si sceglie una sorgente per volta: nel pannello si apre subito, nella finestra con "Usa".
const SORT_KEY = 'shri-browser-sort';
const SEARCH_DELAY_MS = 350;

const ICONS = {
  dir: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v8.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/>',
  open: '<path d="M3 17V6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h7A1.5 1.5 0 0 1 19.5 9v2M3 17l3-6h16l-3 7a1.5 1.5 0 0 1-1.4 1H4.5A1.5 1.5 0 0 1 3 17z"/>',
  video: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M10 9l5 3-5 3z"/>',
  file: '<path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6"/>',
  blocked: '<circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/>'
};

const collator = new Intl.Collator('it', { numeric: true, sensitivity: 'base' });
const byName = (a, b) => collator.compare(a.name, b.name);
const SORTS = {
  'name-asc': byName,
  'name-desc': (a, b) => byName(b, a),
  'date-desc': (a, b) => (b.mtime || 0) - (a.mtime || 0),
  'date-asc': (a, b) => (a.mtime || 0) - (b.mtime || 0),
  'size-desc': (a, b) => (b.size || 0) - (a.size || 0),
  'size-asc': (a, b) => (a.size || 0) - (b.size || 0)
};

// Le cartelle restano sempre sopra i file.
export function sortEntries(entries, order) {
  const compare = SORTS[order] || byName;
  const rank = (entry) => (entry.kind === 'dir' ? 0 : 1);
  return [...entries].sort((a, b) => rank(a) - rank(b) || compare(a, b) || byName(a, b));
}

export function formatSize(bytes) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = Number(bytes) || 0;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toLocaleString('it-IT', { maximumFractionDigits: unit > 2 ? 1 : 0 })} ${units[unit]}`;
}

const formatDate = (value) => new Date(value).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' });
const baseName = (path) => path.split('/').filter(Boolean).at(-1) || path;
const parentOf = (path) => path.slice(0, path.lastIndexOf('/')) || '/';

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function icon(name) {
  const node = element('span', `browser-icon is-${name}`);
  node.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[name]}</svg>`;
  return node;
}

export function createFileBrowser({ container, listFiles, searchFiles, onSelect, showToast }) {
  const find = (id) => container.querySelector(`#${id}`);
  const panel = find('browserPanel');
  const list = find('browserList');
  const searchInput = find('browserSearch');
  const scopeInput = find('browserScope');
  const scopeLabel = find('browserScopeLabel');
  const sortSelect = find('browserSort');
  const expandButton = find('browserExpand');
  const choice = find('browserChoice');
  const useButton = find('browserUse');

  let roots = [];
  let results = null; // null = albero, altrimenti esito della ricerca
  let selected = '';
  let pending = ''; // scelta non ancora confermata nella finestra
  let folder = ''; // ultima cartella aperta: ambito di "Solo in questa cartella"
  let busy = false;
  let searchId = 0;
  let searchTimer = 0;

  const isExpanded = () => container.classList.contains('expanded');
  const toNode = (entry) => ({ entry, open: false, children: null, item: null });

  // ----- Righe -----

  function describe(entry, location) {
    const details = [];
    if (entry.mtime) {
      details.push(formatDate(entry.mtime));
    }
    if (entry.kind === 'file') {
      details.push(formatSize(entry.size));
    }
    if (entry.kind === 'blocked') {
      details.push('Collegamento non valido o fuori dalle cartelle configurate');
    }
    if (location) {
      details.push(location);
    }
    return details.join(' • ');
  }

  function renderRow(entry, { open = false, location = '', onOpen }) {
    const row = element('div', 'browser-item');
    // Le cartelle configurate contengono più release: si usano solo quelle al loro interno.
    const usable = Boolean(entry.path) && !entry.root && (entry.kind === 'dir' || entry.video);
    const radio = element('input', 'browser-check');
    radio.type = 'radio';
    radio.name = 'browserSource';
    radio.value = entry.path || '';
    radio.disabled = !usable;
    radio.checked = usable && entry.path === (isExpanded() ? pending : selected);
    radio.setAttribute('aria-label', `Usa "${entry.name}"`);
    radio.addEventListener('change', () => choose(entry.path));

    const button = element('button', 'browser-name');
    button.type = 'button';
    button.title = entry.path || entry.name;
    const text = element('span', 'browser-label', entry.root ? baseName(entry.name) : entry.name);
    text.append(element('small', 'browser-meta', describe(entry, location)));
    button.append(icon(entry.kind === 'dir' ? (open ? 'open' : 'dir') : entry.video ? 'video' : entry.kind), text);
    button.disabled = entry.kind !== 'dir' && !usable;
    if (entry.kind === 'dir') {
      button.setAttribute('aria-expanded', String(open));
    }
    button.addEventListener('click', () => (entry.kind === 'dir' ? onOpen() : choose(entry.path)));
    row.append(radio, button);
    return row;
  }

  function renderNode(node) {
    const item = element('li', 'browser-node');
    item.append(renderRow(node.entry, { open: node.open, onOpen: () => toggle(node) }));
    if (node.open && node.children) {
      const children = element('ul', 'browser-children');
      children.append(
        ...(node.children.length
          ? sortNodes(node.children).map(renderNode)
          : [element('li', 'browser-empty', 'Cartella vuota.')])
      );
      item.append(children);
    }
    node.item = item;
    return item;
  }

  function sortNodes(nodes) {
    const order = new Map(nodes.map((node) => [node.entry, node]));
    return sortEntries([...order.keys()], sortSelect.value).map((entry) => order.get(entry));
  }

  function renderResults() {
    const { entries, truncated } = results;
    const rows = sortEntries(entries, sortSelect.value).map((entry) => {
      const item = element('li', 'browser-node');
      item.append(renderRow(entry, { location: parentOf(entry.path), onOpen: () => reveal(entry.path) }));
      return item;
    });
    if (!rows.length) {
      rows.push(element('li', 'browser-empty', 'Nessun risultato.'));
    }
    if (truncated) {
      rows.push(element('li', 'browser-empty', 'Elenco parziale: scrivi un nome più preciso o cerca in una sola cartella.'));
    }
    return rows;
  }

  function render() {
    if (results) {
      list.replaceChildren(...renderResults());
    } else {
      list.replaceChildren(...sortNodes(roots).map(renderNode));
    }
    renderChoice();
  }

  function renderChoice() {
    for (const radio of list.querySelectorAll('.browser-check')) {
      radio.checked = !radio.disabled && radio.value === (busy || isExpanded() ? pending : selected);
      radio.parentElement.classList.toggle('is-loading', busy && radio.checked);
    }
    choice.textContent = pending ? baseName(pending) : 'Nessun file scelto';
    choice.title = pending;
    useButton.disabled = !pending || busy;
    useButton.textContent = busy ? 'Analisi in corso…' : 'Usa';
    scopeLabel.textContent = folder ? `Solo in "${baseName(folder)}"` : 'Solo nella cartella aperta';
    container.classList.toggle('busy', busy);
  }

  // ----- Albero -----

  async function loadChildren(node) {
    const { entries } = await listFiles(node.entry.path);
    const known = new Map((node.children || []).map((child) => [child.entry.path, child]));
    node.children = entries.map((entry) => {
      const previous = entry.path && known.get(entry.path);
      return previous ? Object.assign(previous, { entry }) : toNode(entry);
    });
    await Promise.all(
      node.children.filter((child) => child.open).map((child) =>
        loadChildren(child).catch(() => {
          child.open = false;
        })
      )
    );
  }

  async function open(node) {
    await loadChildren(node);
    node.open = true;
    folder = node.entry.path;
  }

  async function toggle(node) {
    try {
      if (node.open) {
        node.open = false;
        if (folder === node.entry.path) {
          folder = node.entry.root ? '' : parentOf(node.entry.path);
        }
      } else {
        await open(node);
      }
    } catch (error) {
      showToast(error.message, 'error');
      return;
    }
    const previous = node.item;
    if (!previous?.isConnected) {
      return;
    }
    const focused = previous.contains(document.activeElement);
    previous.replaceWith(renderNode(node));
    if (focused) {
      node.item.querySelector('.browser-name').focus();
    }
    renderChoice();
  }

  // Dai risultati si torna all'albero, aperto sulla cartella scelta.
  async function reveal(path) {
    clearSearch();
    let nodes = roots;
    let last = null;
    try {
      for (;;) {
        const node = nodes.find(({ entry }) => entry.kind === 'dir' && (path === entry.path || path.startsWith(`${entry.path}/`)));
        if (!node) {
          break;
        }
        await open(node);
        last = node;
        if (node.entry.path === path) {
          break;
        }
        nodes = node.children;
      }
    } catch (error) {
      showToast(error.message, 'error');
    }
    render();
    last?.item?.scrollIntoView({ block: 'start' });
    last?.item?.querySelector('.browser-name').focus({ preventScroll: true });
  }

  function collapseAll() {
    clearSearch();
    const close = (nodes) => nodes?.forEach((node) => {
      node.open = false;
      close(node.children);
    });
    close(roots);
    folder = '';
    render();
    list.scrollTop = 0;
  }

  async function load() {
    const top = { entry: { path: '' }, children: roots };
    await loadChildren(top);
    const first = !roots.length;
    roots = top.children;
    // Con una sola cartella configurata si entra direttamente.
    if (first && roots.length === 1) {
      await open(roots[0]);
    }
  }

  // Dopo una rinomina alcune cartelle aperte possono non esistere più: si chiudono.
  async function refresh(selectedPath = selected) {
    selected = selectedPath || '';
    pending = selected;
    try {
      await load();
      if (results) {
        await search();
        return;
      }
    } catch (error) {
      showToast(error.message, 'error');
    }
    render();
  }

  // ----- Ricerca -----

  function clearSearch() {
    clearTimeout(searchTimer);
    searchId += 1;
    searchInput.value = '';
    results = null;
  }

  async function search() {
    const id = ++searchId;
    const query = searchInput.value.trim();
    if (query.length < 2) {
      results = null;
      render();
      return;
    }
    if (scopeInput.checked && !folder) {
      showToast('Apri prima la cartella in cui cercare.', 'warning');
      scopeInput.checked = false;
    }
    list.replaceChildren(element('li', 'browser-empty', 'Ricerca in corso…'));
    try {
      const found = await searchFiles({ query, path: scopeInput.checked ? folder : '' });
      if (id === searchId) {
        results = found;
        render();
      }
    } catch (error) {
      if (id === searchId) {
        results = null;
        render();
        showToast(error.message, 'error');
      }
    }
  }

  // ----- Scelta e finestra -----

  function choose(path) {
    if (busy) {
      renderChoice();
      return;
    }
    pending = path;
    if (isExpanded()) {
      renderChoice();
    } else {
      select(path);
    }
  }

  async function select(path) {
    if (busy) {
      return;
    }
    busy = true;
    pending = path;
    renderChoice();
    try {
      // Il server può risalire alla cartella del disco.
      selected = (await onSelect(path)) || path;
    } catch (error) {
      showToast(error.message, 'error');
    } finally {
      busy = false;
      pending = selected;
      renderChoice();
    }
  }

  function setExpanded(expanded) {
    if (expanded === isExpanded()) {
      return;
    }
    container.classList.toggle('expanded', expanded);
    pending = selected;
    const label = expanded ? 'Riduci' : 'Allarga';
    expandButton.title = label;
    expandButton.setAttribute('aria-label', label);
    if (expanded) {
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');
      searchInput.focus({ preventScroll: true });
    } else {
      panel.removeAttribute('role');
      panel.removeAttribute('aria-modal');
      expandButton.focus({ preventScroll: true });
    }
    renderChoice();
  }

  expandButton.addEventListener('click', () => setExpanded(!isExpanded()));
  find('browserClose').addEventListener('click', () => setExpanded(false));
  find('browserCollapse').addEventListener('click', collapseAll);
  find('browserRefresh').addEventListener('click', () => refresh());
  useButton.addEventListener('click', () => {
    const path = pending;
    setExpanded(false);
    select(path);
  });
  container.addEventListener('click', (event) => {
    if (event.target === container) {
      setExpanded(false);
    }
  });
  container.addEventListener('keydown', (event) => {
    if (!isExpanded()) {
      return;
    }
    if (event.key === 'Escape') {
      setExpanded(false);
    } else if (event.key === 'Tab') {
      // Il fuoco resta nella finestra.
      const items = [...panel.querySelectorAll('button, input, select')].filter((item) => !item.disabled && item.offsetParent);
      const edge = event.shiftKey ? items[0] : items.at(-1);
      if (document.activeElement === edge) {
        event.preventDefault();
        (event.shiftKey ? items.at(-1) : items[0]).focus();
      }
    }
  });
  window.addEventListener('hashchange', () => setExpanded(false));

  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchId += 1;
    searchTimer = setTimeout(search, SEARCH_DELAY_MS);
  });
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      clearTimeout(searchTimer);
      search();
    }
  });
  scopeInput.addEventListener('change', () => {
    if (searchInput.value.trim() || scopeInput.checked) {
      search();
    }
  });
  sortSelect.addEventListener('change', () => {
    try {
      localStorage.setItem(SORT_KEY, sortSelect.value);
    } catch {
      // Navigazione privata: la scelta vale solo per questa pagina.
    }
    render();
  });
  try {
    const saved = localStorage.getItem(SORT_KEY);
    sortSelect.value = SORTS[saved] ? saved : 'name-asc';
  } catch {
    // Vale l'ordine predefinito.
  }
  refresh();

  function clear() {
    selected = '';
    pending = '';
    renderChoice();
  }

  return { refresh, select, clear };
}
