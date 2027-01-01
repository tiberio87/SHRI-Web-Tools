// Grafici SVG senza librerie. Tutti i testi passano da textContent; i colori sono
// le variabili --chart-* di stats.css, così seguono il tema.
import { formatCompact, formatNumber, formatPercent } from './stats-tools.js';

export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith('on')) {
      node.addEventListener(name.slice(2), value);
    } else if (name === 'style') {
      Object.entries(value).forEach(([key, item]) => node.style.setProperty(key, item));
    } else if (value !== undefined && value !== null && value !== false) {
      node.setAttribute(name, value === true ? '' : value);
    }
  }
  node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}

function s(tag, props = {}, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(props)) {
    if (value !== undefined) {
      node.setAttribute(name, value);
    }
  }
  node.append(...children.flat().filter(Boolean));
  return node;
}

// ----- Riquadro con i valori -----

let tip = null;

function hideTip() {
  tip?.remove();
  tip = null;
}

// rows: [{ color, value, label }]
function showTip({ x, y }, title, rows) {
  tip ??= document.body.appendChild(h('div', { class: 'chart-tip', role: 'status' }));
  tip.replaceChildren(
    h('p', {}, title),
    ...rows.map(({ color, value, label }) => h('div', {}, h('i', { style: color ? { background: color } : {} }), h('strong', {}, value), h('span', {}, label)))
  );
  const { width, height } = tip.getBoundingClientRect();
  tip.style.left = `${Math.max(8, Math.min(window.innerWidth - width - 8, x + 14))}px`;
  tip.style.top = `${y - height - 12 < 8 ? y + 18 : y - height - 12}px`;
}

const isMouse = (event) => event.pointerType !== 'touch';

// Lo stesso riquadro con mouse, dito e tastiera.
function withTip(node, title, rows) {
  const atPointer = (event) => showTip({ x: event.clientX, y: event.clientY }, title, rows);
  node.setAttribute('tabindex', '0');
  node.setAttribute('role', 'img');
  node.setAttribute('aria-label', `${title}: ${rows.map(({ value, label }) => `${value} ${label}`).join(', ')}`);
  node.addEventListener('pointermove', atPointer);
  node.addEventListener('pointerdown', atPointer);
  node.addEventListener('pointerleave', (event) => isMouse(event) && hideTip());
  node.addEventListener('focus', () => {
    if (node.matches(':focus-visible')) {
      const box = node.getBoundingClientRect();
      showTip({ x: box.x + box.width / 2, y: box.y }, title, rows);
    }
  });
  node.addEventListener('blur', hideTip);
  return node;
}

window.addEventListener('scroll', hideTip, { capture: true, passive: true });
// Col dito i valori restano dopo il tocco, fino a quello successivo.
window.addEventListener('pointerdown', hideTip, { capture: true, passive: true });

export const emptyNote = (text = 'Nessun dato in questo periodo.') => h('p', { class: 'stats-empty' }, text);

// ----- Torta e barre -----

// Oltre sette voci il resto diventa "Altro": un ottavo colore non si distinguerebbe.
function fold(rows) {
  if (rows.length <= 8) {
    return rows;
  }
  const rest = rows.slice(7);
  return [...rows.slice(0, 7), { label: 'Altro', value: rest.reduce((sum, { value }) => sum + value, 0), color: 'var(--chart-other)' }];
}

const point = (radius, turn) => [50 + radius * Math.sin(turn * 2 * Math.PI), 50 - radius * Math.cos(turn * 2 * Math.PI)].map((value) => value.toFixed(3)).join(' ');

function ringPath(from, to) {
  const end = Math.min(to, from + 0.9999);
  const large = end - from > 0.5 ? 1 : 0;
  return `M${point(46, from)}A46 46 0 ${large} 1 ${point(46, end)}L${point(31, end)}A31 31 0 ${large} 0 ${point(31, from)}Z`;
}

export function createDonut(rows, { format = formatNumber, unit = '', formatTotal = format } = {}) {
  const items = fold(rows);
  const total = items.reduce((sum, { value }) => sum + value, 0);
  let turn = 0;
  const parts = items.map((item) => {
    const from = turn;
    turn += item.value / total;
    return withTip(s('path', { d: ringPath(from, turn), fill: item.color, class: 'chart-part' }), item.label, [
      { color: item.color, value: format(item.value), label: [unit, formatPercent((100 * item.value) / total)].filter(Boolean).join(' · ') }
    ]);
  });
  return h('div', { class: 'chart-donut' },
    h('div', { class: 'chart-ring' },
      s('svg', { viewBox: '0 0 100 100' }, parts),
      h('div', {}, h('strong', {}, formatTotal(total)), h('span', {}, 'Totale'))),
    h('ul', { class: 'chart-legend' }, items.map((item) =>
      h('li', {}, h('i', { style: { background: item.color } }), h('span', {}, item.label), h('strong', {}, format(item.value)),
        h('small', {}, formatPercent((100 * item.value) / total))))));
}

export function createBars(rows, { format = formatNumber, unit = '', details = () => [] } = {}) {
  const maximum = Math.max(...rows.map(({ value }) => value));
  return h('div', { class: 'chart-bars' }, rows.map((item) => {
    const color = item.color || 'var(--chart-1)';
    const bar = h('div', { class: 'chart-bar' },
      h('span', { class: 'chart-bar-label' }, item.label),
      h('span', { class: 'chart-bar-track' }, h('i', { style: { width: `${Math.max(0.5, (100 * item.value) / maximum)}%`, background: color } })),
      h('strong', {}, format(item.value)));
    return withTip(bar, item.label, [{ color, value: format(item.value), label: unit }, ...details(item)]);
  }));
}

// columns: [[nome, valore(riga), numerico]]
export function createTable(columns, rows) {
  return h('div', { class: 'stats-table' },
    h('table', {},
      h('thead', {}, h('tr', {}, columns.map(([name, , isText]) => h('th', { class: isText ? null : 'num', scope: 'col' }, name)))),
      h('tbody', {}, rows.map((row) => h('tr', {}, columns.map(([, read, isText]) => h('td', { class: isText ? null : 'num' }, String(read(row)))))))));
}

// ----- Linee -----

function niceTicks(maximum, isBytes) {
  if (!maximum) {
    return [0, 1];
  }
  const base = isBytes ? 1024 ** Math.floor(Math.log(maximum) / Math.log(1024)) : 1;
  const rough = maximum / base / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  let step = [1, 2, 5, 10].map((factor) => factor * power).find((value) => value >= rough);
  if (!isBytes) {
    step = Math.max(1, step);
  }
  return Array.from({ length: Math.ceil(maximum / base / step - 1e-9) + 1 }, (_, index) => index * step * base);
}

// series: [{ key, label, color, format }]. Ogni grafico ha una sola scala.
export function createLines(rows, series, { width, height = 220, isBytes = false, formatTick, formatDate, label }) {
  const plot = { left: isBytes ? 62 : 44, right: 12, top: 12, bottom: 28 };
  const right = width - plot.right;
  const bottom = height - plot.bottom;
  const ticks = niceTicks(Math.max(0, ...rows.flatMap((row) => series.map(({ key }) => row[key]))), isBytes);
  const x = (index) => (rows.length < 2 ? (plot.left + right) / 2 : plot.left + (index * (right - plot.left)) / (rows.length - 1));
  const y = (value) => bottom - (value / ticks.at(-1)) * (bottom - plot.top);
  const labels = Math.min(rows.length, Math.max(2, Math.floor(width / 110)));
  const marks = [...new Set(Array.from({ length: labels }, (_, index) => (labels < 2 ? 0 : Math.round((index * (rows.length - 1)) / (labels - 1)))))];
  const cross = s('line', { y1: plot.top, y2: bottom, class: 'chart-cross', visibility: 'hidden' });
  const dots = series.map(({ color }) => s('circle', { r: 4, fill: color, class: 'chart-dot', visibility: 'hidden' }));
  const svg = s('svg', { viewBox: `0 0 ${width} ${height}`, width, height, class: 'chart-lines' },
    ticks.map((tick) => [
      s('line', { x1: plot.left, x2: right, y1: y(tick), y2: y(tick), class: tick ? 'chart-grid' : 'chart-axis' }),
      s('text', { x: plot.left - 8, y: y(tick) + 4, 'text-anchor': 'end' }, document.createTextNode((formatTick || formatCompact)(tick)))
    ]).flat(),
    marks.map((index, place) => s('text', {
      x: x(index), y: height - 8, 'text-anchor': marks.length < 2 ? 'middle' : place === 0 ? 'start' : place === marks.length - 1 ? 'end' : 'middle'
    }, document.createTextNode(formatDate(rows[index], true)))),
    series.map(({ key, color }) => rows.length < 2
      ? s('circle', { cx: x(0), cy: y(rows[0][key]), r: 4, fill: color })
      : s('path', { d: rows.map((row, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)} ${y(row[key]).toFixed(1)}`).join(''), stroke: color, class: 'chart-line' })),
    cross, dots);
  let active = -1;
  const select = (index, at) => {
    active = Math.max(0, Math.min(rows.length - 1, index));
    const row = rows[active];
    [cross, ...dots].forEach((node) => node.setAttribute('visibility', 'visible'));
    cross.setAttribute('x1', x(active));
    cross.setAttribute('x2', x(active));
    dots.forEach((dot, place) => {
      dot.setAttribute('cx', x(active));
      dot.setAttribute('cy', y(row[series[place].key]));
    });
    const box = svg.getBoundingClientRect();
    showTip(at || { x: box.x + x(active), y: box.y + plot.top + 40 }, formatDate(row), series.map(({ key, color, label: name, format }) => ({ color, value: format(row[key]), label: name })));
  };
  const clear = () => {
    [cross, ...dots].forEach((node) => node.setAttribute('visibility', 'hidden'));
    active = -1;
    hideTip();
  };
  const follow = (event) => {
    const position = event.clientX - svg.getBoundingClientRect().x;
    select(Math.round(((position - plot.left) / Math.max(1, right - plot.left)) * (rows.length - 1)), { x: event.clientX, y: event.clientY });
  };
  svg.setAttribute('tabindex', '0');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `${label}. Frecce sinistra e destra per scorrere i valori.`);
  svg.addEventListener('pointermove', follow);
  svg.addEventListener('pointerdown', follow);
  svg.addEventListener('pointerleave', (event) => isMouse(event) && clear());
  svg.addEventListener('blur', clear);
  svg.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (step) {
      event.preventDefault();
      select(active < 0 ? (step > 0 ? 0 : rows.length - 1) : active + step);
    }
  });
  return svg;
}

// ----- Calendario -----

export function createHeatmap({ cells, maximum }, { formatDay }) {
  const size = 11;
  const step = 14;
  const left = 30;
  const top = 18;
  const columns = Math.ceil(cells.length / 7);
  const months = [];
  cells.forEach(({ date }, index) => {
    const column = Math.floor(index / 7);
    if (date.getDate() <= 7 && date.getDay() === 1 && column < columns - 1) {
      months.push(s('text', { x: left + column * step, y: 11 }, document.createTextNode(date.toLocaleDateString('it-IT', { month: 'short' }))));
    }
  });
  const svg = s('svg', { viewBox: `0 0 ${left + columns * step} ${top + 7 * step}`, class: 'chart-heat', role: 'img', 'aria-label': 'Caricamenti per giorno nell’ultimo anno' },
    months,
    [['lun', 0], ['mer', 2], ['ven', 4]].map(([name, row]) => s('text', { x: 0, y: top + row * step + 9 }, document.createTextNode(name))),
    cells.map(({ count }, index) => s('rect', {
      x: left + Math.floor(index / 7) * step, y: top + (index % 7) * step, width: size, height: size, rx: 2.5, 'data-index': index,
      'data-level': count ? Math.max(1, Math.ceil((4 * count) / maximum)) : 0
    })));
  const show = (event) => {
    const cell = cells[event.target.dataset?.index];
    if (cell) {
      showTip({ x: event.clientX, y: event.clientY }, formatDay(cell.date), [{ value: formatNumber(cell.count), label: cell.count === 1 ? 'caricamento' : 'caricamenti' }]);
    } else {
      hideTip();
    }
  };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerdown', show);
  svg.addEventListener('pointerleave', (event) => isMouse(event) && hideTip());
  return svg;
}

// ----- Flusso -----

// links: [{ from, to, value }]; outcomes: { id: { label, color } }
export function createFlow(links, outcomes, { width, root }) {
  const total = links.reduce((sum, { value }) => sum + value, 0);
  const totalOf = (key, id) => links.filter((link) => link[key] === id).reduce((sum, { value }) => sum + value, 0);
  const sources = [...new Set(links.map(({ from }) => from))].map((id) => ({ id, label: id, value: totalOf('from', id), color: 'var(--chart-7)' }))
    .sort((a, b) => b.value - a.value);
  const targets = Object.entries(outcomes).map(([id, { label, color }]) => ({ id, label, color, value: totalOf('to', id) })).filter(({ value }) => value);
  const height = 220;
  const gap = 34;
  const bar = 10;
  const top = 22;
  const scale = (height - top - gap * (Math.max(sources.length, targets.length) - 1)) / total;
  const size = (value) => Math.max(1.5, value * scale);
  const place = (nodes, x) => {
    const used = nodes.reduce((sum, { value }) => sum + size(value), 0) + gap * (nodes.length - 1);
    let y = top + (height - top - used) / 2;
    for (const node of nodes) {
      Object.assign(node, { x, y, into: y, out: y });
      y += size(node.value) + gap;
    }
  };
  const start = { label: root, value: total, color: 'var(--chart-7)' };
  place([start], 0);
  place(sources, (width - bar) / 2);
  place(targets, width - bar);
  const ribbon = (from, to, value, color) => {
    const thick = size(value);
    const [x1, x2] = [from.x + bar, to.x];
    const middle = (x1 + x2) / 2;
    const [y1, y2] = [from.out, to.into];
    from.out += thick;
    to.into += thick;
    const d = `M${x1} ${y1}C${middle} ${y1} ${middle} ${y2} ${x2} ${y2}V${y2 + thick}C${middle} ${y2 + thick} ${middle} ${y1 + thick} ${x1} ${y1 + thick}Z`;
    return withTip(s('path', { d, fill: color, class: 'chart-ribbon' }), `${from.label} → ${to.label}`, [
      { color, value: formatNumber(value), label: formatPercent((100 * value) / total) }
    ]);
  };
  const ribbons = [
    ...sources.map((node) => ribbon(start, node, node.value, node.color)),
    ...sources.flatMap((from) => targets.map((to) => {
      const link = links.find((item) => item.from === from.id && item.to === to.id);
      return link && ribbon(from, to, link.value, to.color);
    }))
  ];
  const node = (item, anchor) => [
    s('rect', { x: item.x, y: item.y, width: bar, height: size(item.value), rx: 3, fill: item.color }),
    s('text', { x: anchor === 'end' ? item.x + bar : anchor === 'middle' ? item.x + bar / 2 : item.x, y: item.y - 7, 'text-anchor': anchor },
      document.createTextNode(`${item.label} · ${formatNumber(item.value)}`))
  ];
  return s('svg', { viewBox: `0 0 ${width} ${height + 8}`, width, height: height + 8, class: 'chart-flow' },
    ribbons, node(start, 'start'), sources.flatMap((item) => node(item, 'middle')), targets.flatMap((item) => node(item, 'end')));
}
