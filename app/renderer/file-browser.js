// Esploratore delle cartelle del server: sostituisce i dialog di sistema.
const ICONS = { dir: '📁', file: '📄', video: '🎬', blocked: '🚫' };

function formatSize(bytes) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toLocaleString('it-IT', { maximumFractionDigits: unit > 2 ? 1 : 0 })} ${units[unit]}`;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

export function createFileBrowser({ container, listFiles, onSelect, showToast }) {
  const pathLabel = container.querySelector('#browserPath');
  const upButton = container.querySelector('#browserUp');
  const refreshButton = container.querySelector('#browserRefresh');
  const useButton = container.querySelector('#browserUse');
  const filterInput = container.querySelector('#browserFilter');
  const list = container.querySelector('#browserList');

  let current = { path: '', parent: null, entries: [] };
  let selected = '';
  let requestId = 0;
  let busy = false;
  let onlyRoot = ''; // con una sola cartella configurata è il livello più alto

  function render() {
    const query = filterInput.value.trim().toLowerCase();
    const entries = current.entries.filter((entry) => entry.name.toLowerCase().includes(query));
    pathLabel.textContent = current.path || 'Cartelle configurate';
    pathLabel.title = current.path;
    upButton.disabled = current.parent === null;
    // Le cartelle configurate contengono più release: si usano solo quelle al loro interno.
    useButton.hidden = !current.path || current.path === current.root;
    useButton.disabled = busy;
    useButton.textContent = busy ? 'Analisi in corso…' : 'Usa questa cartella';
    list.replaceChildren(
      ...(entries.length
        ? entries.map(renderEntry)
        : [element('li', 'browser-empty', query ? 'Nessun risultato.' : 'Cartella vuota.')])
    );
  }

  function renderEntry(entry) {
    const item = element('li', 'browser-item');
    const open = element('button', 'browser-name');
    open.type = 'button';
    open.append(
      element('span', 'browser-icon', ICONS[entry.video ? 'video' : entry.kind]),
      element('span', 'browser-label', entry.name)
    );
    open.title = entry.name;
    item.append(open);
    item.classList.toggle('selected', Boolean(entry.path) && entry.path === selected);

    if (entry.kind === 'dir') {
      open.addEventListener('click', () => navigate(entry.path));
      if (!entry.root) {
        const analyze = element('button', 'secondary small', 'Usa');
        analyze.type = 'button';
        analyze.title = `Usa la cartella "${entry.name}" come sorgente`;
        analyze.setAttribute('aria-label', analyze.title);
        analyze.addEventListener('click', () => select(entry.path));
        item.append(analyze);
      }
    } else if (entry.video) {
      open.addEventListener('click', () => select(entry.path));
      item.append(element('span', 'browser-size', formatSize(entry.size)));
    } else {
      open.disabled = true;
      if (entry.kind === 'blocked') {
        open.title = `${entry.name}: collegamento non valido o fuori dalle cartelle configurate`;
      }
    }
    return item;
  }

  async function navigate(path, { keepFilter = false } = {}) {
    const id = ++requestId;
    try {
      const result = await listFiles(path);
      if (id !== requestId) {
        return; // superata da una navigazione più recente
      }
      // Con una sola cartella configurata si entra direttamente.
      if (!result.path && result.entries.length === 1) {
        onlyRoot = result.entries[0].path;
        await navigate(onlyRoot, { keepFilter });
        return;
      }
      current = result;
      if (current.path === onlyRoot) {
        current.parent = null;
      }
      if (!keepFilter) {
        filterInput.value = '';
      }
      render();
    } catch (error) {
      if (id === requestId) {
        showToast(error.message, 'error');
      }
    }
  }

  async function select(path) {
    if (busy) {
      return;
    }
    busy = true;
    container.classList.add('busy');
    render();
    try {
      selected = (await onSelect(path)) || path;
    } catch (error) {
      showToast(error.message, 'error');
    } finally {
      busy = false;
      container.classList.remove('busy');
      render();
    }
  }

  // Dopo una rinomina la cartella aperta può non esistere più: si torna all'inizio.
  async function refresh(selectedPath = selected) {
    selected = selectedPath;
    const id = requestId;
    try {
      await listFiles(current.path);
    } catch {
      if (id === requestId) {
        await navigate('');
      }
      return;
    }
    if (id === requestId) {
      await navigate(current.path, { keepFilter: true });
    }
  }

  upButton.addEventListener('click', () => navigate(current.parent));
  useButton.addEventListener('click', () => select(current.path));
  refreshButton.addEventListener('click', () => refresh());
  filterInput.addEventListener('input', render);
  navigate('');

  return { refresh, select };
}
