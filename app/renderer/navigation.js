// Viste dell'app. La vista sta nell'indirizzo (#upload, #mkv, #storico): il
// tasto indietro e il ricaricamento della pagina la mantengono.
const DEFAULT_VIEW = 'upload';

export function initNavigation({ onOpen = {} } = {}) {
  const app = document.querySelector('.app');
  const links = [...document.querySelectorAll('.rail-link[data-view]')];

  function show() {
    const requested = window.location.hash.slice(1);
    const link = links.find((item) => item.dataset.view === requested) || links.find((item) => item.dataset.view === DEFAULT_VIEW);
    const { view } = link.dataset;
    app.dataset.view = view;
    document.getElementById('viewTitle').textContent = link.dataset.title;
    document.getElementById('viewSubtitle').textContent = link.dataset.subtitle;
    for (const item of links) {
      if (item === link) {
        item.setAttribute('aria-current', 'page');
      } else {
        item.removeAttribute('aria-current');
      }
    }
    onOpen[view]?.();
  }

  window.addEventListener('hashchange', show);
  show();
}
