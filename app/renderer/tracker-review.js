// Revisione di un torrent già caricato: cosa è sbagliato sul tracker, cosa manca
// secondo il regolamento e cosa riprendere dalla vecchia descrizione.
import { createIdLink } from './id-link.js';
import { inferRelease, normalizeFormat } from './parsing-tools.js';
import { getVideoTrack } from './media-utils.js';
import { MIN_SCREENSHOTS } from './screens-source.js';

const HEADINGS = 'FILM|SERIE TV \\((?:STAGIONE|EPISODIO)\\)|RIASSUNTO|SCREENS|MENU|LINKS|RELEASE NOTES|SORGENTE|COMPARAZIONE|ENCODE NOTES|NOTE AGGIUNTIVE|SHOUTOUTS';
const HEADING_PATTERN = new RegExp(`^.*--- (${HEADINGS}) ---.*$`, 'gm');
const SHOT_PATTERN = /(?:\[url=([^\]\s]+)\]\s*)?\[img(?:=[^\]]*)?\]\s*(https?:\/\/[^\s[]+)\s*\[\/img\]/gi;
// Loghi, locandine e distintivi non sono screenshot.
const ARTWORK_PATTERN = /^https?:\/\/(?:[^/]*\.)?(?:tmdb\.org|themoviedb\.org|thetvdb\.com|media-amazon\.com|fanart\.tv|shields\.io)\//i;
const ENCODE_SECTIONS = ['SORGENTE', 'COMPARAZIONE', 'ENCODE NOTES'];

function getShots(text, menu = false) {
  return [...text.matchAll(SHOT_PATTERN)]
    .filter(([, , displayUrl]) => !ARTWORK_PATTERN.test(displayUrl))
    .map(([, link, displayUrl]) => ({ ok: true, displayUrl, viewerUrl: /^https?:\/\//i.test(link || '') ? link : '', ...(menu ? { menu } : {}) }));
}

const unwrapText = (text) => /^\[size=11\]\[color=#FFFFFF\]([\s\S]*)\[\/color\]\[\/size\]$/i.exec(text)?.[1].trim() ?? text;

// Screenshot e note già scritti nella descrizione. Fuori dal nostro modello si
// riconoscono solo le immagini: il resto del testo va guardato a mano.
export function parseDescription(raw) {
  const text = String(raw || '').replace(/\r\n?/g, '\n').trim();
  const found = [...text.matchAll(HEADING_PATTERN)];
  const sections = Object.fromEntries(found.map((match, index) =>
    [match[1], text.slice(match.index + match[0].length, found[index + 1]?.index).trim()]));
  const isTemplate = 'SCREENS' in sections;
  const notes = unwrapText(sections['RELEASE NOTES'] || '');
  const leftover = text.replace(/\[img[^\]]*\][\s\S]*?\[\/img\]/gi, '').replace(/\[[^\]]*\]/g, '').trim();
  return {
    isEmpty: !text,
    shots: isTemplate ? [...getShots(sections.SCREENS), ...getShots(sections.MENU || '', true)] : getShots(text),
    notes: notes === 'Nulla da aggiungere.' ? '' : notes,
    extraText: sections['NOTE AGGIUNTIVE'] || '',
    encodeExtras: ENCODE_SECTIONS.filter((name) => sections[name])
      .map((name) => `[size=13][b][color=#e8024b]--- ${name} ---[/color][/b][/size]\n${sections[name]}`),
    lacksPlot: isTemplate && /^(?:Riassunto non disponibile\.)?$/.test(sections.RIASSUNTO || ''),
    hasOtherText: !isTemplate && Boolean(leftover)
  };
}

const CATEGORY_LABELS = { MOVIE: 'Film', TV: 'Serie TV', FOREIGN: 'Foreign Movie' };
const numericId = (value) => Number(String(value || '').replace(/\D/g, '')) || 0;

// Una riga per campo, nell'ordine in cui si compilano sul tracker.
// status: ok, wrong (da correggere), missing (vuoto sul tracker), check (da guardare a mano).
export function compareFields({ attrs, name, fileName = '', title, form, mapping, ids, mismatch, verified, video = null, netflix = null }) {
  const rows = [];
  const add = (row) => rows.push({ note: '', ...row, current: String(row.current ?? '') });

  add({ key: 'title', label: 'Titolo', current: name, expected: title, status: !title ? 'check' : name.trim() === title.trim() ? 'ok' : 'wrong' });

  const categoryId = String(attrs.category_id || '');
  const sameCategory = categoryId ? categoryId === String(mapping.categoryId) : /tv|serie|anime/i.test(attrs.category || '') === mapping.isTv;
  const isKnownCategory = !categoryId || mapping.categoryIds.includes(categoryId);
  const namesSeason = /\bS\d{1,3}(?:E\d+|\b)/i.test(`${name} ${fileName}`);
  if (!mapping.isTv && namesSeason) {
    add({ key: 'category', label: 'Categoria', current: attrs.category, expected: CATEGORY_LABELS.TV, status: 'wrong' });
  } else {
    const isSure = isKnownCategory && mapping.categoryId && (!mapping.isTv || namesSeason);
    add({
      key: 'category',
      label: 'Categoria',
      current: attrs.category,
      expected: CATEGORY_LABELS[mapping.categoryKey],
      status: sameCategory ? 'ok' : isSure ? 'wrong' : 'check',
      note: !sameCategory && !isSure ? 'Potrebbe andare bene così: scegli in base al contenuto.' : ''
    });
  }

  const type = normalizeFormat(attrs.type);
  const typeDiffers = Boolean(form.format) && type !== form.format;
  const fileFormat = /\.(?:mkv|mp4|avi)$/i.test(fileName) ? inferRelease({ names: [fileName], video, preferNames: true }).format : '';
  const fileDiffers = Boolean(fileFormat) && fileFormat !== type;
  add({
    key: 'type',
    label: 'Tipo',
    current: type,
    expected: typeDiffers ? form.format : fileDiffers ? fileFormat : type,
    status: typeDiffers ? 'wrong' : fileDiffers || !type ? 'check' : 'ok',
    note: netflix?.isListed && form.format === 'WEB-DL' && typeDiffers
      ? 'I parametri video sono quelli di Netflix e il titolo è nel suo catalogo: non è una ricodifica.'
      : netflix && !netflix.isListed && form.format !== 'WEB-DL'
        ? 'I parametri video sono quelli di Netflix, ma TMDB non lo dà nel suo catalogo: potrebbe essere un WEB-DL.'
        : !typeDiffers && fileDiffers ? 'Lo suggerisce il nome del file.' : ''
  });

  const resolutionId = String(attrs.resolution_id || '');
  const sameResolution = resolutionId && mapping.resolutionId ? resolutionId === String(mapping.resolutionId) : attrs.resolution === form.resolution;
  add({
    key: 'resolution',
    label: 'Risoluzione',
    current: attrs.resolution,
    expected: form.resolution,
    status: !form.resolution ? 'check' : sameResolution ? 'ok' : 'wrong'
  });

  if (mapping.isTv) {
    const isPack = form.type.includes('season');
    for (const [key, label, expected, current] of [
      ['season', 'Stagione', form.season, attrs.season_number],
      ['episode', 'Episodio', isPack ? '0' : form.episode, attrs.episode_number]
    ]) {
      const isUnknown = current === undefined || current === null;
      const number = String(expected || '') && String(Number.parseInt(expected, 10) || 0);
      add({
        key,
        label,
        current,
        expected: number,
        status: isUnknown || !number ? 'check' : Number(current) === Number(number) ? 'ok' : 'wrong',
        note: isUnknown ? 'Il tracker non comunica questo valore: controllalo nel modulo.' : ''
      });
    }
  }

  const anime = form.type.startsWith('anime');
  for (const { label, key, value, link, currentLink } of ids) {
    const current = numericId(attrs[key]);
    const expected = numericId(value);
    const isRelevant = key === 'tvdb_id' ? mapping.isTv : key === 'mal_id' ? anime : true;
    if (!current && (!isRelevant || (!expected && key !== 'tmdb_id'))) {
      continue;
    }
    const isSame = current === expected;
    const isSuspect = Boolean(mismatch?.active && mismatch.reasons?.length);
    const status = !current ? 'missing' : !expected || !isSame ? 'wrong' : isSuspect || !verified ? 'check' : 'ok';
    add({
      key,
      label,
      current: current ? attrs[key] : '',
      expected: value,
      link,
      currentLink: current ? currentLink : '',
      status,
      note: !expected
        ? 'Non trovato: cercalo a mano.'
        : status === 'check'
          ? isSuspect ? 'Titolo o anno non coincidono del tutto con il torrent.' : 'Non verificato: nessun dato da TMDB.'
          : status === 'wrong' ? 'Sul tracker è di un altro titolo.' : ''
    });
  }
  return rows;
}

// Cosa manca oltre ai campi, in base al regolamento.
export function getReviewNotes({ attrs, isItalian = false, newMediaInfo = '', description, screenshots, needsMediaInfo, form, overview, hasBdInfo, video, ruleNotes = '', titleNotes = [] }) {
  const notes = [];
  const add = (status, text) => notes.push({ status, text });
  const shots = screenshots.filter((shot) => !shot.menu);
  const ready = shots.filter((shot) => shot.ok).length;
  const broken = screenshots.filter((shot) => !shot.ok).length;

  if (description.isEmpty) {
    add('wrong', 'La descrizione è vuota (11).');
  }
  if (broken) {
    add('wrong', broken === 1
      ? 'Uno screenshot non si apre più: è rimasto fuori dal nuovo BBCode.'
      : `${broken} screenshot non si aprono più: sono rimasti fuori dal nuovo BBCode.`);
  }
  if (ready < MIN_SCREENSHOTS) {
    add('wrong', `Screenshot: ${ready}, ne servono almeno ${MIN_SCREENSHOTS} (11.1.4).`);
  }
  if (hasBdInfo && !attrs.bd_info) {
    add('wrong', 'Manca il BDInfo nel suo campo (11.2.2).');
  } else if (newMediaInfo) {
    add('wrong', 'Il MediaInfo sul tracker va sostituito: copia quello nuovo dalla sezione MediaInfo (11.1.5).');
  } else if (!hasBdInfo && !attrs.media_info) {
    add('wrong', needsMediaInfo
      ? 'Manca il MediaInfo (11.1.5): incollalo nel riquadro qui sopra.'
      : 'Manca il MediaInfo (11.1.5).');
  } else if (form.format === 'Encode' && /x26[45]/i.test(video?.Encoded_Library || video?.Writing_library || form.videoCodec || '')
    && attrs.media_info && !/^\s*(?:Encoding settings|Impostazioni compressione)\s*:/im.test(attrs.media_info)) {
    add('check', 'Nel MediaInfo manca "Encoding settings", obbligatorio per gli Encode (11.2.5).');
  }
  if (isItalian && !newMediaInfo) {
    add('check', 'Il MediaInfo è in italiano: nella sezione MediaInfo trovi la versione in inglese da copiare.');
  }
  if (description.lacksPlot && overview) {
    add('check', 'Nella descrizione manca la trama: il nuovo BBCode la contiene.');
  }
  if (description.hasOtherText) {
    add('check', 'La descrizione non segue il nostro modello: sono stati ripresi solo gli screenshot. Controlla se c’è altro testo da tenere.');
  }
  for (const text of [...titleNotes, ruleNotes].filter(Boolean)) {
    add('check', text);
  }
  return notes;
}

const count = (amount, one, many) => (amount === 1 ? one : `${amount} ${many}`);

export function describeOutcome(items) {
  const fixes = items.filter(({ status }) => status === 'wrong' || status === 'missing').length;
  const checks = items.filter(({ status }) => status === 'check').length;
  const parts = [
    fixes && count(fixes, 'Una cosa da correggere', 'cose da correggere'),
    checks && count(checks, fixes ? 'una da controllare' : 'Una cosa da controllare', fixes ? 'da controllare' : 'cose da controllare')
  ].filter(Boolean);
  return { status: fixes ? 'wrong' : checks ? 'check' : 'ok', text: parts.join(', ') || 'Tutto in regola' };
}

export function describeKept(description, screenshots) {
  const ready = screenshots.filter((shot) => shot.ok).length;
  return [
    ready && count(ready, 'uno screenshot', 'screenshot'),
    description.notes && 'note di rilascio',
    description.extraText && 'note aggiuntive',
    description.encodeExtras.length && 'dati dell’encode'
  ].filter(Boolean).join(', ');
}

// Solo un errore certo esclude l'immagine: un host lento resta valido.
export async function checkImages(screenshots, timeout = 6000) {
  await Promise.all(screenshots.filter(({ displayUrl }) => displayUrl.startsWith('https:')).map((shot) => new Promise((resolve) => {
    const image = new Image();
    const timer = setTimeout(resolve, timeout);
    const finish = () => {
      clearTimeout(timer);
      resolve();
    };
    image.onload = finish;
    image.onerror = () => {
      shot.ok = false;
      finish();
    };
    image.src = shot.displayUrl;
  })));
}

const ICONS = { ok: '✓', wrong: '✕', missing: '✕', check: '!' };

function element(tag, className = '', ...content) {
  const node = document.createElement(tag);
  node.className = className;
  node.append(...content);
  return node;
}

export function createTrackerReview({ container, copy, showDescription }) {
  const done = new Set();
  let showOk = false;

  function buildRow(row, torrentId) {
    const id = `${torrentId}:${row.key}:${row.expected}`;
    const needsWork = row.status !== 'ok';
    const line = element('div', `review-row ${row.status}`);
    line.classList.toggle('is-done', done.has(id));
    if (needsWork) {
      const box = element('input', 'review-done');
      box.type = 'checkbox';
      box.checked = done.has(id);
      box.setAttribute('aria-label', `${row.label}: fatto`);
      box.addEventListener('change', () => {
        done[box.checked ? 'add' : 'delete'](id);
        line.classList.toggle('is-done', box.checked);
      });
      line.append(box);
    } else {
      line.append(element('span', 'review-icon', ICONS.ok));
    }
    const values = element('div', 'review-values');
    if (needsWork && row.current !== row.expected) {
      const current = element(row.currentLink ? 'a' : 'span', 'review-current', row.current || (row.status === 'check' ? '' : 'vuoto'));
      if (row.currentLink) {
        Object.assign(current, { href: row.currentLink, target: '_blank', rel: 'noopener noreferrer' });
      }
      if (current.textContent) {
        values.append(current);
      }
    }
    if (row.expected) {
      const className = 'review-expected';
      if (row.link) {
        values.append(createIdLink({ label: row.label, value: row.expected, link: row.link, className }, copy));
      } else {
        const button = element('button', className, row.expected);
        button.type = 'button';
        button.title = `Copia ${row.label}`;
        button.addEventListener('click', () => copy(row.expected, `${row.label}: copiato.`));
        values.append(button);
      }
    }
    if (row.note) {
      values.append(element('small', '', row.note));
    }
    line.append(element('span', 'review-label', row.label), values);
    return line;
  }

  function render({ torrentId, rows, notes, kept, currentDescription }) {
    const outcome = describeOutcome([...rows, ...notes]);
    const open = rows.filter(({ status }) => status !== 'ok');
    const fine = rows.filter(({ status }) => status === 'ok');
    const nodes = [element('div', `review-outcome ${outcome.status}`, element('span', 'review-icon', ICONS[outcome.status]), outcome.text)];
    if (open.length) {
      nodes.push(
        element('div', 'hint', 'Tocca un valore per copiarlo e spunta ciò che hai già corretto sul tracker.'),
        element('div', 'review-rows', ...open.map((row) => buildRow(row, torrentId)))
      );
    }
    if (notes.length) {
      nodes.push(element('ul', 'review-notes', ...notes.map(({ status, text }) =>
        element('li', status, element('span', 'review-icon', ICONS[status]), text))));
    }
    if (fine.length) {
      const details = element('details', 'review-fine',
        element('summary', '', count(fine.length, 'Un campo già corretto', 'campi già corretti')),
        element('div', 'review-rows', ...fine.map((row) => buildRow(row, torrentId))));
      details.open = showOk;
      details.addEventListener('toggle', () => { showOk = details.open; });
      nodes.push(details);
    }
    if (currentDescription) {
      const button = element('button', 'summary-link', 'Vedi la descrizione attuale');
      button.type = 'button';
      button.addEventListener('click', () => showDescription(currentDescription));
      nodes.push(element('div', 'review-kept', kept ? `Ripresi nel nuovo BBCode: ${kept}. ` : '', button));
    }
    container.append(...nodes);
  }

  return { render };
}
