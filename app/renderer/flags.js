// Bandierine disegnate qui: Windows non mostra le emoji delle bandiere.
// v = fasce verticali, h = fasce orizzontali, c = croce nordica.
const FLAGS = {
  ITA: ['v', '#009246', '#fff', '#ce2b37'],
  FRA: ['v', '#0055a4', '#fff', '#ef4135'],
  RUM: ['v', '#002b7f', '#fcd116', '#ce1126'],
  GER: ['h', '#1a1a1a', '#dd0000', '#ffce00'],
  RUS: ['h', '#fff', '#0039a6', '#d52b1e'],
  NLD: ['h', '#ae1c28', '#fff', '#21468b'],
  DUT: ['h', '#ae1c28', '#fff', '#21468b'],
  HUN: ['h', '#cd2a3e', '#fff', '#436f4d'],
  BUL: ['h', '#fff', '#00966e', '#d62612'],
  EST: ['h', '#0072ce', '#1a1a1a', '#fff'],
  LIT: ['h', '#fdb913', '#006a44', '#c1272d'],
  UKR: ['h', '#0057b7', '#ffd700'],
  POL: ['h', '#fff', '#dc143c'],
  IND: ['h', '#ce1126', '#fff'],
  SPA: ['h', '#aa151b', '#f1bf00', '#f1bf00', '#aa151b'],
  THA: ['h', '#a51931', '#f4f5f8', '#2d2a4a', '#2d2a4a', '#f4f5f8', '#a51931'],
  SWE: ['c', '#006aa7', '#fecc00'],
  FIN: ['c', '#fff', '#003580'],
  DAN: ['c', '#c8102e', '#fff'],
  NOR: ['c', '#ba0c2f', '#fff', '#00205b'],
  ICE: ['c', '#02529c', '#fff', '#dc1e35']
};

const DRAWN = {
  ENG: '<path fill="#012169" d="M0 0h24v16H0z"/><path stroke="#fff" stroke-width="3.2" d="M0 0l24 16M24 0L0 16"/><path stroke="#c8102e" stroke-width="1.3" d="M0 0l24 16M24 0L0 16"/><path stroke="#fff" stroke-width="5.2" d="M12 0v16M0 8h24"/><path stroke="#c8102e" stroke-width="3" d="M12 0v16M0 8h24"/>',
  JPN: '<path fill="#fff" d="M0 0h24v16H0z"/><circle cx="12" cy="8" r="4.8" fill="#bc002d"/>',
  KOR: '<path fill="#fff" d="M0 0h24v16H0z"/><path fill="#cd2e3a" d="M8 8a4 4 0 0 1 8 0z"/><path fill="#0047a0" d="M8 8a4 4 0 0 0 8 0z"/><path stroke="#1a1a1a" stroke-width="1.4" d="M3.5 4.5l2-2.5M20.5 4.5l-2-2.5M3.5 11.5l2 2.5M20.5 11.5l-2 2.5"/>',
  CHI: '<path fill="#de2910" d="M0 0h24v16H0z"/><path fill="#ffde00" d="M5.5 2.2l.9 2.6h2.8L7 6.4l.8 2.7-2.3-1.6-2.3 1.6L4 6.4 1.8 4.8h2.8z"/>',
  POR: '<path fill="#da291c" d="M0 0h24v16H0z"/><path fill="#046a38" d="M0 0h9.6v16H0z"/><circle cx="9.6" cy="8" r="3" fill="#ffe900"/>',
  CZE: '<path fill="#fff" d="M0 0h24v8H0z"/><path fill="#d7141a" d="M0 8h24v8H0z"/><path fill="#11457e" d="M0 0l12 8L0 16z"/>',
  TUR: '<path fill="#e30a17" d="M0 0h24v16H0z"/><circle cx="9" cy="8" r="4" fill="#fff"/><circle cx="10" cy="8" r="3.2" fill="#e30a17"/><circle cx="14.4" cy="8" r="1.3" fill="#fff"/>'
};

function drawFlag([kind, ...colors]) {
  if (kind === 'c') {
    const [ground, cross, inner] = colors;
    const line = (color, width) => `<path stroke="${color}" stroke-width="${width}" d="M8.5 0v16M0 8h24"/>`;
    return `<path fill="${ground}" d="M0 0h24v16H0z"/>${line(cross, inner ? 4.4 : 3)}${inner ? line(inner, 2.1) : ''}`;
  }
  const step = (kind === 'v' ? 24 : 16) / colors.length;
  return colors
    .map((color, index) => (kind === 'v'
      ? `<rect x="${index * step}" width="${step}" height="16" fill="${color}"/>`
      : `<rect y="${index * step}" width="24" height="${step}" fill="${color}"/>`))
    .join('');
}

// SVG della lingua ("ITA", "ENG"...), vuoto se non c'è: allora si mostra la sigla.
export function getFlagSvg(lang) {
  const body = Object.hasOwn(DRAWN, lang) ? DRAWN[lang] : Object.hasOwn(FLAGS, lang) ? drawFlag(FLAGS[lang]) : '';
  return body && `<svg viewBox="0 0 24 16" aria-hidden="true" focusable="false">${body}</svg>`;
}
