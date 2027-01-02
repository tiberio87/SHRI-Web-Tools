// Viste dell'app. La vista sta nell'indirizzo (#upload, #mkv, #impostazioni/client…):
// il tasto indietro e il ricaricamento della pagina la mantengono.
const DEFAULT_VIEW = 'upload';
const DEFAULT_SETTINGS_PAGE = 'generale';

function setTitle({ title, subtitle }, short = title) {
  document.getElementById('viewTitle').textContent = title;
  document.getElementById('viewSubtitle').textContent = subtitle;
  document.getElementById('barTitle').textContent = short;
}

function markCurrent(links, current) {
  for (const link of links) {
    if (link === current) {
      link.setAttribute('aria-current', 'page');
      link.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } else {
      link.removeAttribute('aria-current');
    }
  }
}

export function initNavigation({ onOpen = {}, onLeave = {} } = {}) {
  const app = document.querySelector('.app');
  const links = [...document.querySelectorAll('.rail-link[data-view]')];
  let current = '';

  function show() {
    const [requested, detail] = window.location.hash.slice(1).split('/');
    const link = links.find((item) => item.dataset.view === requested) || links.find((item) => item.dataset.view === DEFAULT_VIEW);
    const { view } = link.dataset;
    if (current && current !== view) {
      onLeave[current]?.();
    }
    current = view;
    app.dataset.view = view;
    markCurrent(links, link);
    setTitle(link.dataset, link.textContent.trim());
    // Su schermi stretti scorre la pagina, altrimenti la colonna centrale.
    document.querySelector('.workspace-body').scrollTop = 0;
    window.scrollTo(0, 0);
    onOpen[view]?.(detail);
  }

  window.addEventListener('hashchange', show);
  show();
}

export function showSettingsPage(requested) {
  const links = [...document.querySelectorAll('.settings-nav [data-page-link]')];
  const link = links.find((item) => item.dataset.pageLink === requested)
    || links.find((item) => item.dataset.pageLink === DEFAULT_SETTINGS_PAGE);
  markCurrent(links, link);
  setTitle(link.dataset);
  for (const card of document.querySelectorAll('.settings-card')) {
    card.classList.toggle('off-page', card.dataset.page !== link.dataset.pageLink);
  }
}
