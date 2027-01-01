// Pagina Statistiche: periodo, riquadri e grafici. I conti stanno in stats-tools.js.
import { createBars, createDonut, createFlow, createHeatmap, createLines, createTable, emptyNote, h } from './charts.js';
import {
  CATEGORIES, OUTCOMES, PERIODS, SERVICES, STAGES, buildFlow, buildHeatmap, buildMatrix, buildTimeline, change, collect, distribute,
  firstActivity, formatBytes, formatCompact, formatNumber, formatPercent, formatTime, resolvePeriod, timelineToCsv
} from './stats-tools.js';

const STORAGE_KEY = 'shri-stats-view';
const DEFAULT_VIEW = { period: '30d', from: '', to: '', trend: 'count', off: ['calls'], hidden: [], charts: {}, category: '' };
const OUTCOME_COLORS = { success: 'var(--chart-3)', moderation: 'var(--chart-4)', error: 'var(--chart-2)' };
const SERIES = {
  count: [
    { key: 'attempts', label: 'Tentativi', color: 'var(--chart-1)', format: formatNumber },
    { key: 'success', label: 'Caricati', color: 'var(--chart-3)', format: formatNumber },
    { key: 'error', label: 'Falliti', color: 'var(--chart-2)', format: formatNumber },
    { key: 'calls', label: 'Chiamate ai servizi', color: 'var(--chart-4)', format: formatNumber }
  ],
  volume: [
    { key: 'bytes', label: 'Dati caricati', color: 'var(--chart-3)', format: formatBytes },
    { key: 'hashed', label: 'Letti per creare i torrent', color: 'var(--chart-7)', format: formatBytes }
  ]
};
const TRENDS = [['count', 'Numero'], ['volume', 'Volume'], ['both', 'Entrambi']];
const MODES = [
  ['donut', 'Torta', 'M12 3v9h9A9 9 0 0 0 12 3zM9 5.5A8 8 0 1 0 18.5 15H9z'],
  ['bars', 'Barre', 'M4 6h12M4 12h16M4 18h8'],
  ['table', 'Tabella', 'M4 5h16v14H4zM4 10h16M10 5v14']
];
const PROFILE = [
  ['resolution', 'Risoluzione'],
  ['type', 'Tipo di release'],
  ['video', 'Codec video'],
  ['audio', 'Audio principale'],
  ['hdr', 'HDR']
];

const categoryOf = ({ category }) => CATEGORIES[category] || category || 'Altro';
const plural = (count, one, many) => `${formatNumber(count)} ${count === 1 ? one : many}`;

function loadView() {
  try {
    return { ...DEFAULT_VIEW, ...JSON.parse(localStorage.getItem(STORAGE_KEY)) };
  } catch {
    return { ...DEFAULT_VIEW };
  }
}

export function createStats({ root, showToast, openConfirmModal }) {
  let data = { uploads: [], hours: {} };
  let colors = new Map();
  let view = loadView();
  let width = 0;
  let observer = null;

  function setView(patch) {
    view = { ...view, ...patch };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(view));
    render();
  }

  // Il colore segue la voce in tutti i periodi: conta la classifica complessiva.
  function paint(name, rows, read) {
    if (!colors.has(name)) {
      colors.set(name, new Map(distribute(data.uploads, read).map(({ label }, index) => [label, index])));
    }
    const ranks = colors.get(name);
    return rows.map((row) => {
      const rank = ranks.get(row.label) ?? 7;
      return { ...row, color: rank < 7 ? `var(--chart-${rank + 1})` : 'var(--chart-8)' };
    });
  }

  // ----- Elementi -----

  const icon = (path) => {
    const box = h('span', { class: 'stats-icon' });
    box.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${path}"/></svg>`; // solo i disegni di questo file
    return box;
  };

  function segmented(options, current, label, onSelect, { icons = false } = {}) {
    return h('div', { class: `stats-segment${icons ? ' icons' : ''}`, role: 'group', 'aria-label': label }, options.map(([id, name, path]) =>
      h('button', { type: 'button', 'aria-pressed': String(id === current), ...(icons && { title: name, 'aria-label': name }), onclick: () => onSelect(id) },
        icons ? icon(path) : name)));
  }

  function card(id, title, subtitle, content, { wide = false, tools = null } = {}) {
    return { id, title, node: () => h('section', { class: `stats-card${wide ? ' wide' : ''}`, 'data-block': id },
      h('header', {}, h('div', {}, h('h2', {}, title), subtitle && h('p', {}, subtitle)), typeof tools === 'function' ? tools() : tools), content()) };
  }

  const modeTools = (id, fallback, modes = MODES) => () =>
    segmented(modes, view.charts[id] || fallback, 'Tipo di grafico', (mode) => setView({ charts: { ...view.charts, [id]: mode } }), { icons: true });

  // Torta, barre o tabella con gli stessi dati.
  function distribution(id, rows, { fallback = 'donut', format = formatNumber, unit = 'caricamenti', columns, formatTotal, empty } = {}) {
    if (!rows.length) {
      return emptyNote(empty);
    }
    const mode = view.charts[id] || fallback;
    const sum = rows.reduce((all, { value }) => all + value, 0);
    if (mode === 'table') {
      return createTable(columns || [
        ['Voce', (row) => row.label, true],
        [unit[0].toUpperCase() + unit.slice(1), (row) => format(row.value)],
        ['Quota', (row) => formatPercent((100 * row.value) / sum)],
        ['Dati', (row) => formatBytes(row.bytes)]
      ], rows);
    }
    return mode === 'bars' ? createBars(rows, { format, unit }) : createDonut(rows, { format, unit, formatTotal });
  }

  const split = (id, title, subtitle, rows, options = {}) =>
    card(id, title, subtitle, () => distribution(id, rows, options), { tools: modeTools(id, options.fallback || 'donut') });

  function metric(path, label, value, detail, delta = null) {
    const up = delta >= 0;
    return h('div', { class: 'stats-metric' },
      h('div', { class: 'stats-metric-head' }, icon(path), h('span', {}, label)),
      h('strong', {}, value),
      h('p', {}, delta !== null && h('em', { class: up ? 'up' : 'down' }, `${up ? '▲' : '▼'} ${formatPercent(Math.abs(delta))} `), detail));
  }

  const group = (id, title, metrics) => ({
    id, title, node: () => h('section', { class: 'stats-group', 'data-block': id }, h('h2', {}, title), h('div', {}, metrics()))
  });

  // ----- Sezioni -----

  function summary(now, before) {
    const delta = (read) => (before ? change(read(now), read(before)) : null);
    const waiting = now.done.filter(({ outcome }) => outcome === 'moderation').length;
    return [
      group('caricamenti', 'Caricamenti', () => [
        metric('M12 16V4M7 9l5-5 5 5M4 16v4h16v-4', 'Caricati', formatNumber(now.successes), `su ${plural(now.attempts, 'tentativo', 'tentativi')}${waiting ? `, ${formatNumber(waiting)} in moderazione` : ''}`, delta(({ successes }) => successes)),
        metric('M5 13l4 4L19 7', 'Riusciti', formatPercent(now.successRate), now.attempts ? plural(now.attempts - now.successes, 'fallito', 'falliti') : 'nessun tentativo'),
        metric('M4 7c0-4 16-4 16 0v10c0 4-16 4-16 0zM4 7c0 4 16 4 16 0M4 12c0 4 16 4 16 0', 'Dati caricati', formatBytes(now.bytes), 'solo upload riusciti', delta(({ bytes }) => bytes)),
        metric('M4 20V10M10 20V4M16 20v-7M21 20H3', 'Peso medio', formatBytes(now.averageBytes), 'per caricamento')
      ]),
      group('efficienza', 'Efficienza', () => [
        metric('M8 8h12v12H8zM16 8V4H4v12h4', 'Duplicati trovati', formatNumber(now.dupes), `su ${plural(now.checked, 'file controllato', 'file controllati')}`),
        metric('M12 3l2.5 6 6.5.5-5 4.3 1.5 6.2-5.5-3.4-5.5 3.4L8 13.8 3 9.5l6.500-.5z', 'Novità', formatPercent(now.newRate), 'file non ancora sul tracker'),
        metric('M4 12a8 8 0 1 1 3 6M4 20v-5h5', 'Lettura evitata', formatBytes(now.avoided), now.savedSeconds >= 1 ? `circa ${formatTime(now.savedSeconds)} risparmiati` : 'riusando torrent già creati'),
        metric('M12 13l4-5M4 18a9 9 0 1 1 16 0', 'Velocità di hashing', now.speed ? `${formatBytes(now.speed)}/s` : '–', `${formatBytes(now.hashed)} letti`)
      ]),
      group('servizi', 'Servizi', () => [
        metric('M4 9h13l-4-4M20 15H7l4 4', 'Chiamate esterne', formatNumber(now.calls), 'metadata, tracker e immagini', delta(({ calls }) => calls)),
        metric('M5 13l4 4L19 7', 'Risposte riuscite', formatPercent(now.callRate), plural(now.services.reduce((all, { errors }) => all + errors, 0), 'errore', 'errori')),
        metric('M13 3L5 14h6l-1 7 8-11h-6z', 'Cache Scene', formatPercent(now.cache.rate), `${formatNumber(now.cache.hits)} dalla cache, ${formatNumber(now.cache.misses)} cercati`),
        metric('M12 3a9 9 0 1 0 .1 0M12 7v5l3.5 2', 'Ore di video', formatTime(now.seconds), 'caricate sul tracker')
      ]),
      group('creati', 'Lavoro svolto', () => [
        metric('M6 3h8l4 4v14H6zM14 3v4h4', 'Torrent', formatNumber(now.created), `${formatNumber(now.reused)} riusati`),
        metric('M4 6h16v13H4zM4 16l5-5 4 4 3-3 4 4', 'Screenshot', formatNumber(now.shots), `${formatNumber(now.get('shots|manual').times)} scelti a mano`),
        metric('M4 20h4L19 9l-4-4L4 16z', 'Nomi corretti', formatNumber(now.get('prepare|rename').times), 'file e cartelle'),
        metric('M3 11V4h8l10 10-7 7z', 'Tag MKV scritti', formatNumber(now.get('prepare|tags').times), 'file')
      ])
    ];
  }

  function trend(range) {
    const timeline = buildTimeline(data, range);
    const dateOf = (date, options) => date.toLocaleDateString('it-IT', options);
    const formatDate = (row, short) => {
      if (timeline.unit === 'month') {
        return dateOf(row.start, { month: short ? 'short' : 'long', year: 'numeric' });
      }
      const day = dateOf(row.start, short ? { day: 'numeric', month: 'short' } : { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
      return timeline.unit === 'week' && !short ? `Settimana dal ${dateOf(row.start, { day: 'numeric', month: 'long', year: 'numeric' })}` : day;
    };
    const kinds = view.trend === 'both' ? ['count', 'volume'] : [view.trend];
    const toggle = ({ key, label, color }) => h('button', {
      type: 'button', 'aria-pressed': String(!view.off.includes(key)),
      onclick: () => setView({ off: view.off.includes(key) ? view.off.filter((item) => item !== key) : [...view.off, key] })
    }, h('i', { style: { background: color } }), label);
    const subtitle = { day: 'Giorno per giorno.', week: 'Settimana per settimana.', month: 'Mese per mese.' }[timeline.unit];
    const isEmpty = timeline.rows.every(({ attempts, calls, hashed }) => !attempts && !calls && !hashed);
    return card('attivita', 'Attività', subtitle, () => isEmpty ? emptyNote() : h('div', { class: 'stats-trend' },
      kinds.map((kind) => {
        const series = SERIES[kind].filter(({ key }) => !view.off.includes(key));
        return h('div', {},
          series.length
            ? createLines(timeline.rows, series, {
              width: Math.max(260, width - 34), isBytes: kind === 'volume', formatTick: kind === 'volume' ? formatBytes : formatCompact, formatDate,
              label: kind === 'volume' ? 'Dati nel tempo' : 'Caricamenti nel tempo'
            })
            : emptyNote('Scegli almeno una linea.'),
          h('div', { class: 'stats-series' }, SERIES[kind].map(toggle)));
      })), { wide: true, tools: () => segmented(TRENDS, view.trend, 'Misura', (mode) => setView({ trend: mode })) });
  }

  function flow(now) {
    const outcomes = Object.fromEntries(Object.entries(OUTCOMES).map(([id, label]) => [id, { label, color: OUTCOME_COLORS[id] }]));
    return card('percorso', 'Percorso dei caricamenti', 'Dalla categoria all’esito.', () => now.attempts
      ? h('div', { class: 'stats-scroll' }, createFlow(buildFlow(now.uploads), outcomes, { width: Math.max(480, width - 34), root: 'Tentativi' }))
      : emptyNote(), { wide: true });
  }

  function calendar() {
    const heatmap = buildHeatmap(data);
    const formatDay = (date) => date.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    return card('calendario', 'Calendario', 'I caricamenti dell’ultimo anno, anche quelli falliti. Non dipende dal periodo scelto.', () => h('div', {},
      h('div', { class: 'stats-scroll', 'data-scroll-end': true }, createHeatmap(heatmap, { formatDay })),
      h('div', { class: 'stats-heat-foot' },
        h('span', {}, `Serie più lunga: ${plural(heatmap.longest, 'giorno', 'giorni')} · ${plural(heatmap.active, 'giorno attivo', 'giorni attivi')}`),
        h('span', { class: 'stats-scale', 'aria-hidden': 'true' }, 'Meno', [0, 1, 2, 3, 4].map((level) => h('i', { 'data-level': String(level) })), 'Più'))), { wide: true });
  }

  function profile(now) {
    const categories = distribute(now.done, categoryOf).map(({ label }) => label);
    const selected = categories.includes(view.category) ? view.category : '';
    const uploads = selected ? now.done.filter((upload) => categoryOf(upload) === selected) : now.done;
    const matrix = buildMatrix(uploads);
    return card('profilo', 'Profilo dei file', 'Solo caricamenti riusciti.', () => now.done.length
      ? h('div', {},
        h('div', { class: 'stats-profile' }, PROFILE.map(([key, title]) => {
          const id = `profilo-${key}`;
          const rows = paint(key, distribute(uploads, (upload) => upload[key]), (upload) => upload[key]);
          return h('div', { class: 'stats-inset' }, h('header', {}, h('h3', {}, title), modeTools(id, 'donut')()), distribution(id, rows));
        })),
        matrix.rows.length > 0 && h('div', { class: 'stats-inset stats-matrix' },
          h('h3', {}, 'Risoluzione × codec e HDR'),
          h('div', { class: 'stats-table' }, h('table', {},
            h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Risoluzione'), matrix.profiles.map((name) => h('th', { class: 'num', scope: 'col' }, name)))),
            h('tbody', {}, matrix.rows.map(({ resolution, values }) => h('tr', {}, h('th', { scope: 'row' }, resolution),
              values.map((value) => h('td', { class: 'num', 'data-level': value ? String(Math.ceil((4 * value) / matrix.maximum)) : null }, value ? formatNumber(value) : '·')))))))))
      : emptyNote(), {
      wide: true,
      tools: () => categories.length > 1 && h('select', { 'aria-label': 'Categoria', onchange: (event) => setView({ category: event.target.value }) },
        h('option', { value: '' }, 'Tutte le categorie'), categories.map((name) => h('option', { value: name, selected: name === selected }, name)))
    });
  }

  function operations(id, title, subtitle, rows, { unit, extra = [], empty, byTime = false, withTime = true }) {
    const modes = MODES.slice(1);
    return card(id, title, subtitle, () => {
      if (!rows.length) {
        return emptyNote(empty);
      }
      return (view.charts[id] || 'bars') === 'table'
        ? createTable([
          ['Voce', (row) => row.label, true], [unit, (row) => formatNumber(row.times)], ['Errori', (row) => formatNumber(row.errors)],
          ['Riuscite', (row) => formatPercent((100 * row.ok) / row.times)],
          ...(withTime ? [['Tempo medio', (row) => formatTime(row.average / 1000)]] : []), ...extra
        ], rows)
        : createBars(rows.map((row) => ({ ...row, value: byTime ? row.average / 1000 : row.times })), {
          format: byTime ? formatTime : formatNumber,
          unit: byTime ? 'in media' : unit.toLowerCase(),
          details: (row) => [
            { value: formatNumber(row.errors), label: row.errors === 1 ? 'errore' : 'errori' },
            byTime ? { value: formatNumber(row.times), label: row.times === 1 ? 'volta' : 'volte' } : withTime && { value: formatTime(row.average / 1000), label: 'in media' }
          ].filter(Boolean)
        });
    }, { tools: modeTools(id, 'bars', modes) });
  }

  function sections(now, before, range) {
    const images = now.family('image', SERVICES);
    const stages = Object.keys(STAGES).map((id) => now.family('stage', STAGES).find((row) => row.id === id)).filter(Boolean);
    const service = (upload) => (/web/i.test(upload.type) ? upload.service || 'Non indicato' : '');
    const owner = ({ personal }) => (personal === undefined ? '' : personal ? 'Personali' : 'Altre');
    const counted = (items) => items.map(([label, value], index) => ({ label, value, color: `var(--chart-${index + 1})` })).filter(({ value }) => value > 0);
    const plain = [['Voce', (row) => row.label, true], ['File', (row) => formatNumber(row.value)]];
    const later = 'Nessun dato in questo periodo. Si conta da quando hai installato la versione 7.0.';
    const after = now.family('after', { client: 'Inviati al client torrent', radarr: 'File importati in Radarr', sonarr: 'File importati in Sonarr' });
    return [
      ...summary(now, before),
      trend(range),
      flow(now),
      calendar(),
      split('esiti', 'Esiti', 'Com’è finito ogni tentativo.', distribute(now.uploads, ({ outcome }) => OUTCOMES[outcome])
        .map((row) => ({ ...row, color: OUTCOME_COLORS[Object.keys(OUTCOMES).find((id) => OUTCOMES[id] === row.label)] }))),
      split('categorie', 'Categorie', 'Caricamenti riusciti.', paint('categoria', distribute(now.done, categoryOf), categoryOf)),
      split('ore', 'Ore di video', 'Durata dei caricamenti riusciti. Per le stagioni è una stima.', paint('categoria', distribute(now.done, categoryOf, ({ seconds }) => seconds), categoryOf),
        { format: formatTime, formatTotal: (seconds) => (seconds < 36000 ? formatTime(seconds) : `${formatNumber(seconds / 3600)} h`), unit: 'durata' }),
      split('file', 'File creati', 'Torrent e immagini prodotti dall’app.', counted([
        ['Torrent creati', now.created], ['Torrent riusati', now.reused], ['Screenshot automatici', now.get('shots|auto').times],
        ['Screenshot scelti a mano', now.get('shots|manual').times], ['Menu dei DVD', now.get('shots|menu').times]
      ]), { unit: 'file', columns: plain, empty: later }),
      profile(now),
      split('streaming', 'Servizi streaming', 'Solo WEB-DL e WEBRip riusciti.', paint('servizio', distribute(now.done, service), service)),
      split('personali', 'Release personali', 'Caricamenti riusciti dalla versione 7.0.', paint('personali', distribute(now.done, owner), owner), { empty: later }),
      operations('fasi', 'Tempo per fase', 'Durata media di ogni passaggio.', stages, { unit: 'Volte', byTime: true, empty: later }),
      split('problemi', 'Motivi degli errori', 'Ricavati dalla risposta del tracker.', distribute(now.uploads, ({ reason }) => reason).map((row) => ({ ...row, color: 'var(--chart-2)' })), { fallback: 'bars', empty: 'Nessun upload fallito in questo periodo.' }),
      operations('immagini', 'Host immagini', 'Caricamenti degli screenshot, tentativi falliti compresi.', images, {
        unit: 'Immagini', extra: [['Dati', (row) => formatBytes(row.bytes)]], empty: later
      }),
      operations('chiamate', 'Servizi esterni', 'Chiamate a metadata, tracker e archivi Scene.', now.family('api', SERVICES), { unit: 'Chiamate', empty: later }),
      split('cache', 'Ricerche Scene', 'Nomi già noti, senza chiedere di nuovo a srrDB.', counted([['Dalla cache', now.cache.hits], ['Cercati online', now.cache.misses]]),
        { unit: 'ricerche', columns: [plain[0], ['Ricerche', plain[1][1]]], empty: later }),
      operations('dopo', 'Dopo l’upload', 'Invii al client torrent e importazioni nelle librerie.', after, { unit: 'Volte', withTime: false, empty: later })
    ];
  }

  // ----- Barra in alto -----

  const closeMenus = (except) => root.querySelectorAll('details.stats-menu[open]').forEach((menu) => menu !== except && menu.removeAttribute('open'));

  function exportAs(extension, content) {
    window.api.saveFile({ defaultName: `statistiche-${new Date().toLocaleDateString('sv-SE')}.${extension}`, content });
  }

  async function reset() {
    const confirmed = await openConfirmModal('Tutte le statistiche ripartono da zero. Lo storico degli upload e le impostazioni restano.', {
      title: 'Azzera statistiche', okLabel: 'Azzera'
    });
    if (!confirmed) {
      return;
    }
    try {
      await window.api.resetStats();
      showToast('Statistiche azzerate.', 'success');
      await open();
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  function toolbar(blocks, range) {
    const select = h('select', { class: 'stats-period-select', 'aria-label': 'Periodo', onchange: (event) => setPeriod(event.target.value) },
      PERIODS.map(([id, name]) => h('option', { value: id, selected: id === view.period }, name)));
    const day = (name, label) => h('label', {}, label, h('input', { type: 'date', value: view[name], onchange: (event) => setView({ [name]: event.target.value }) }));
    const item = (label, run, cls = '') => h('button', { type: 'button', class: cls, onclick: () => { closeMenus(); run(); } }, label);
    return h('div', { class: 'stats-toolbar' },
      segmented(PERIODS, view.period, 'Periodo', setPeriod),
      select,
      h('div', { class: 'stats-menus' },
        h('details', { class: 'stats-menu', 'data-menu': 'mostra' }, h('summary', {}, 'Mostra'),
          h('div', { class: 'stats-menu-list' }, blocks.map(({ id, title }) => h('label', {},
            h('input', { type: 'checkbox', checked: !view.hidden.includes(id), onchange: (event) =>
              setView({ hidden: event.target.checked ? view.hidden.filter((name) => name !== id) : [...view.hidden, id] }) }), title)))),
        h('details', { class: 'stats-menu', 'data-menu': 'azioni' }, h('summary', { 'aria-label': 'Altre azioni' }, '⋯'),
          h('div', { class: 'stats-menu-list' },
            item('Esporta CSV', () => exportAs('csv', timelineToCsv(buildTimeline(data, range)))),
            item('Esporta JSON', () => exportAs('json', JSON.stringify(data, null, 2))),
            item('Azzera statistiche', reset, 'danger')))),
      view.period === 'custom' && h('div', { class: 'stats-dates' }, day('from', 'Dal'), day('to', 'Al')));
  }

  function setPeriod(period) {
    const today = new Date().toLocaleDateString('sv-SE');
    setView({ period, ...(period === 'custom' && { from: view.from || today, to: view.to || today }) });
  }

  // ----- Disegno -----

  function render() {
    const openMenu = root.querySelector('details.stats-menu[open]')?.dataset.menu;
    const menuScroll = root.querySelector('details.stats-menu[open] .stats-menu-list')?.scrollTop || 0;
    const focused = root.contains(document.activeElement) ? [...root.querySelectorAll('button, select, input, summary')].indexOf(document.activeElement) : -1;
    const range = resolvePeriod(view.period, { from: view.from, to: view.to, first: firstActivity(data) });
    const now = collect(data, range);
    const before = range.previous && collect(data, range.previous);
    width = root.clientWidth;
    const blocks = sections(now, before, range);
    const shown = blocks.filter(({ id }) => !view.hidden.includes(id));
    const groups = shown.slice(0, shown.filter(({ id }) => ['caricamenti', 'efficienza', 'servizi', 'creati'].includes(id)).length);
    const date = (value) => value.toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
    const last = new Date(range.end.getFullYear(), range.end.getMonth(), range.end.getDate() - 1);
    root.replaceChildren(
      toolbar(blocks, range),
      h('p', { class: 'stats-range' }, date(range.start) === date(last) ? date(last) : `${date(range.start)} – ${date(last)}`,
        before && ' · le variazioni confrontano il periodo precedente di uguale durata'),
      groups.length ? h('div', { class: 'stats-groups' }, groups.map(({ node }) => node())) : '',
      h('div', { class: 'stats-cards' }, shown.slice(groups.length).map(({ node }) => node())));
    root.querySelectorAll('[data-scroll-end]').forEach((box) => { box.scrollLeft = box.scrollWidth; });
    if (openMenu) {
      const menu = root.querySelector(`[data-menu="${openMenu}"]`);
      menu.setAttribute('open', '');
      menu.querySelector('.stats-menu-list').scrollTop = menuScroll;
    }
    if (focused >= 0) {
      root.querySelectorAll('button, select, input, summary')[focused]?.focus({ preventScroll: true });
    }
  }

  async function open() {
    const response = await window.api.getStats();
    if (response?.ok === false) {
      showToast(response.error || 'Statistiche non leggibili.', 'error');
    }
    data = { since: response.since, uploads: response.uploads || [], hours: response.hours || {} };
    colors = new Map();
    render();
    if (!observer) {
      observer = new ResizeObserver(() => {
        if (root.clientWidth && Math.abs(root.clientWidth - width) > 1) {
          requestAnimationFrame(render);
        }
      });
      observer.observe(root);
      document.addEventListener('click', (event) => closeMenus(event.target.closest?.('details.stats-menu')));
      document.addEventListener('keydown', (event) => event.key === 'Escape' && closeMenus());
    }
  }

  return { open };
}
