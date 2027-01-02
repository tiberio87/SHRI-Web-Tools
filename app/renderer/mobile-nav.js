// Schermi stretti (web.css, 1200px): una zona alla volta con la barra in basso,
// e le categorie delle impostazioni in un menu laterale.
const SIDES = ['opzioni', 'scheda'];

// Zone di Upload e Tag MKV: file, schede, opzioni, scheda del film.
export function createPanes({ onSide }) {
  const app = document.querySelector('.app');
  const buttons = [...document.querySelectorAll('#paneNav [data-pane]')];
  const scrolls = new Map();
  let hasFile = false;

  function render() {
    for (const button of buttons) {
      const { pane } = button.dataset;
      // Senza un file non c'è niente da mostrare; le opzioni invece si preparano anche prima.
      button.disabled = !hasFile && ['principale', 'scheda'].includes(pane);
      button.setAttribute('aria-pressed', String(pane === app.dataset.pane));
    }
  }

  function set(pane) {
    const previous = app.dataset.pane;
    if (pane !== previous) {
      scrolls.set(previous, window.scrollY);
      app.dataset.pane = pane;
      window.scrollTo(0, scrolls.get(pane) || 0);
    }
    render();
  }

  const home = () => (hasFile ? 'principale' : 'file');

  for (const button of buttons) {
    button.addEventListener('click', () => {
      const { pane } = button.dataset;
      if (SIDES.includes(pane)) {
        onSide(pane);
      }
      set(pane);
    });
  }
  render();

  return {
    // Scelto o chiuso un file: si riparte dall'inizio.
    setFile(value) {
      hasFile = value;
      scrolls.clear();
      set(home());
    },
    // La colonna di destra è passata da sola a Opzioni o Scheda.
    syncSide(side) {
      if (SIDES.includes(app.dataset.pane)) {
        set(side);
      }
    },
    // Opzioni e Scheda esistono solo in Upload.
    leaveSides() {
      scrolls.clear();
      if (SIDES.includes(app.dataset.pane)) {
        set(home());
      }
    }
  };
}

export function initSettingsMenu() {
  const nav = document.getElementById('settingsNav');
  const openButton = document.getElementById('settingsMenuBtn');
  const backdrop = document.getElementById('settingsBackdrop');
  const isOpen = () => nav.classList.contains('open');

  function toggle(open) {
    nav.classList.toggle('open', open);
    backdrop.hidden = !open;
    openButton.setAttribute('aria-expanded', String(open));
  }

  function dismiss() {
    toggle(false);
    openButton.focus({ preventScroll: true });
  }

  openButton.addEventListener('click', () => {
    toggle(true);
    document.getElementById('settingsMenuClose').focus({ preventScroll: true });
  });
  document.getElementById('settingsMenuClose').addEventListener('click', dismiss);
  backdrop.addEventListener('click', dismiss);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen() && !nav.classList.contains('searching')) {
      dismiss();
    }
  });
  // Scelta una pagina, anche quella già aperta, il menu si chiude.
  nav.addEventListener('click', (event) => {
    if (event.target.closest('a')) {
      toggle(false);
    }
  });
  window.addEventListener('hashchange', () => toggle(false));
  return { close: () => toggle(false) };
}

// Stato e Salva stanno nell'intestazione in alto, che su computer non c'è.
export function placeHeaderActions() {
  const narrow = window.matchMedia('(max-width: 1200px)');
  const items = ['appHealth', 'saveSettingsBtn'].map((id) => document.getElementById(id));
  const wide = document.querySelector('.workspace-actions');
  const bar = document.querySelector('.rail-bottom');
  const place = () => (narrow.matches ? bar.prepend(...items) : wide.append(...items));
  narrow.addEventListener('change', place);
  place();
}
