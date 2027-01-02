// Ricerca nelle impostazioni: per nome, spiegazione e pagina, anche fra quelle nascoste.
const MAX_RESULTS = 12;
const HIGHLIGHT_MS = 2400;

const simplify = (text) => String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, ' ');

// Ogni parola cercata deve comparire; prima le voci che l'hanno nel nome.
export function searchSettings(items, query) {
  const words = simplify(query).split(/\s+/).filter(Boolean);
  if (!words.length) {
    return [];
  }
  const hits = (text) => words.filter((word) => simplify(text).includes(word)).length;
  return items
    .filter(({ label, page, card, hint }) => hits(`${label} ${page} ${card} ${hint}`) === words.length)
    .map((item) => ({ item, score: hits(item.label) }))
    .sort((a, b) => b.score - a.score)
    .map(({ item }) => item)
    .slice(0, MAX_RESULTS);
}

function readItems() {
  return [...document.querySelectorAll('.settings-card .setting')].map((setting) => {
    const card = setting.closest('.settings-card');
    const pageId = card.dataset.page;
    const placeholders = [...setting.querySelectorAll('[placeholder]')].map((field) => field.placeholder);
    return {
      setting,
      pageId,
      label: setting.querySelector('label, .setting-label')?.textContent.trim() || '',
      hint: [setting.querySelector('.info-tip')?.dataset.tip, setting.querySelector('.hint')?.textContent, ...placeholders].filter(Boolean).join(' '),
      card: card.querySelector('h2').textContent.trim(),
      page: document.querySelector(`[data-page-link="${pageId}"]`).dataset.title
    };
  }).filter(({ label }) => label);
}

export function createSettingsSearch({ onOpen = () => {} } = {}) {
  const input = document.getElementById('settingsSearch');
  const list = document.getElementById('settingsResults');
  const nav = input.closest('.settings-nav');
  let results = [];

  function render() {
    const searching = Boolean(input.value.trim());
    nav.classList.toggle('searching', searching);
    results = searching ? searchSettings(readItems(), input.value) : [];
    list.replaceChildren(...results.map(({ label, page, card }, index) => {
      const row = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.index = index;
      const where = document.createElement('small');
      where.textContent = card === page ? page : `${page} › ${card}`;
      button.append(label, where);
      row.append(button);
      return row;
    }));
    if (searching && !results.length) {
      const empty = document.createElement('li');
      empty.className = 'settings-results-empty';
      empty.textContent = 'Nessuna impostazione trovata.';
      list.append(empty);
    }
  }

  function open({ setting, pageId }) {
    onOpen();
    input.value = '';
    render();
    const reveal = () => {
      // Se la sezione è nascosta (per esempio il client non in uso) resta la pagina.
      if (!setting.offsetParent) {
        return;
      }
      setting.scrollIntoView({ block: 'center' });
      setting.querySelector('input, select, textarea, button:not(.info-tip)')?.focus({ preventScroll: true });
      setting.classList.add('found');
      setTimeout(() => setting.classList.remove('found'), HIGHLIGHT_MS);
    };
    const target = `#impostazioni/${pageId}`;
    if (window.location.hash === target) {
      reveal();
    } else {
      window.addEventListener('hashchange', () => requestAnimationFrame(reveal), { once: true });
      window.location.hash = target;
    }
  }

  input.addEventListener('input', render);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && results.length) {
      open(results[0]);
    } else if (event.key === 'Escape') {
      input.value = '';
      render();
    }
  });
  list.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (button) {
      open(results[button.dataset.index]);
    }
  });
}
