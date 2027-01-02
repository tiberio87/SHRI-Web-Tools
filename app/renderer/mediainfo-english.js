// Un MediaInfo esportato in italiano riscritto come lo esporta MediaInfo in inglese:
// etichette, unità, numeri, valori fissi e lingue. Titoli, nomi e impostazioni di
// compressione restano identici, e così le voci che non si riconoscono.
const SECTIONS = { generale: 'General', general: 'General', video: 'Video', audio: 'Audio', testo: 'Text', sottotitoli: 'Text', sottotitolo: 'Text', text: 'Text', menu: 'Menu', immagine: 'Image', altro: 'Other', altri: 'Other' };

// Più grafie per voce: cambiano da una versione all'altra di MediaInfo.
const LABELS = {
  'Unique ID': 'id univoco',
  'Complete name': 'nome completo',
  Format: 'formato',
  'Format/Info': 'formato/informazioni|formato/info',
  'Format version': 'versione formato',
  'Format profile': 'profilo formato',
  'Format level': 'livello formato',
  'Format tier': 'tier formato',
  'Format settings': 'impostazioni formato',
  'Format settings, CABAC': 'impostazioni formato, cabac',
  'Format settings, Reference frames': 'impostazioni formato, refframes|impostazioni formato, reframes|impostazioni formato, fotogrammi riferimento|impostazioni formato, frame riferimento',
  'Format settings, BVOP': 'impostazioni formato, bvop',
  'Format settings, QPel': 'impostazioni formato, qpel',
  'Format settings, GMC': 'impostazioni formato, gmc',
  'Format settings, GOP': 'impostazioni formato, gop',
  'Format settings, Matrix': 'impostazioni formato, matrice|impostazioni formato, matrix',
  'Format settings, Endianness': 'impostazioni formato, endianness',
  'Format settings, Sign': 'impostazioni formato, segno|impostazioni formato, sign',
  'Format settings, Slice count': 'impostazione numero segmenti',
  'Commercial name': 'nome commerciale|nome commereciale',
  'Muxing mode': 'modo muxing|modalita muxing',
  'Codec ID': 'id codec|codice id',
  'Codec ID/Info': 'id codec/informazioni|id codec/info',
  'Codec ID/Hint': 'id codec/suggerimento',
  'HDR format': 'formato hdr',
  'File size': 'dimensione|dimensione file',
  Duration: 'durata',
  'Source duration': 'durata sorgente',
  'Overall bit rate mode': 'modo bitrate generale|modo bitrate totale|modalita bitrate totale|modalita bitrate generale',
  'Overall bit rate': 'bitrate totale|bitrate generale',
  'Maximum Overall bit rate': 'bitrate massimo generale|bitrate massimo totale',
  'Movie name': 'film|nome film|titolo film',
  'Track name': 'traccia|nome traccia',
  Album: 'album',
  Performer: 'esecutore',
  Director: 'regista',
  Genre: 'genere',
  Comment: 'commento',
  Description: 'descrizione',
  Cover: 'copertina',
  Attachments: 'allegati',
  'Released date': 'data pubblicazione|data rilascio',
  'Recorded date': 'data registrazione',
  'Encoded date': 'data codifica',
  'Tagged date': 'data tag|data aggiunta tag|data',
  'Encoded by': 'compresso da|codificato da',
  'Writing application': 'creato con|applicazione creazione',
  'Writing library': 'compressore|libreria compressione|libreria codifica',
  'Encoding settings': 'impostazioni compressione|impostazioni codifica',
  'Bit rate mode': 'modalita bitrate|modo bitrate',
  'Bit rate': 'bitrate',
  'Maximum bit rate': 'bitrate massimo',
  'Minimum bit rate': 'bitrate minimo',
  'Nominal bit rate': 'bitrate nominale',
  Width: 'larghezza',
  Height: 'altezza',
  'Original width': 'larghezza originale',
  'Original height': 'altezza originale',
  'Display aspect ratio': 'rapporto aspetto visualizzazione|rapporto aspetto|rapporto d\'aspetto',
  'Original display aspect ratio': 'rapporto aspetto originale',
  'Pixel aspect ratio': 'rapporto aspetto pixel',
  'Active width': 'larghezza attiva',
  'Active height': 'altezza attiva',
  'Active display aspect ratio': 'rapporto aspetto visualizzazione attivo',
  'Frame rate mode': 'modalita frame rate|modo frame rate|modalita frequenza fotogrammi',
  'Frame rate': 'frame rate|frequenza fotogrammi',
  'Original frame rate': 'frequenza fotogrammi originale|frame rate originale',
  'Minimum frame rate': 'frame rate minimo',
  'Maximum frame rate': 'frame rate massimo',
  'Frame count': 'numero fotogrammi',
  Standard: 'standard',
  'Color space': 'spazio colore',
  'Chroma subsampling': 'croma subsampling|sottocampionamento croma',
  'Bit depth': 'profondita bit',
  'Scan type': 'tipo scansione',
  'Scan type, store method': 'tipo scansione, metodo memorizzazione',
  'Scan order': 'ordine scansione',
  'Compression mode': 'modo compressione|modalita compressione',
  'Bits/(Pixel*Frame)': 'bit/(pixel*frame)|bits/(pixel*frame)',
  'Stream size': 'dimensione traccia',
  'Time code of first frame': 'timecode primo fotogramma',
  'Time code source': 'timecode sorgente',
  Title: 'titolo',
  Language: 'lingua',
  'Service kind': 'tipo servizio',
  Default: 'default|predefinito',
  Forced: 'forced|forzato',
  'Alternate group': 'gruppo alternativo',
  'Color range': 'intervallo colore|gamma colore',
  'Color primaries': 'colori primari',
  'Transfer characteristics': 'caratteristiche trasferimento',
  'Matrix coefficients': 'coefficienti matrici|coefficienti matrice',
  'Mastering display color primaries': 'colori primari display mastering',
  'Mastering display luminance': 'luminanza display mastering',
  'Maximum Content Light Level': 'livello luce contenuto max',
  'Maximum Frame-Average Light Level': 'livello luce media fotogramma max',
  'Original source medium': 'supporto originale',
  'Channel(s)': 'canali',
  'Original channel(s)': 'canali originali',
  'Channel positions': 'posizione canali',
  'Channel layout': 'channel layout|layout canale|layout canali',
  'Sampling rate': 'frequenza campionamento',
  'Delay relative to video': 'ritardo video|ritardo relativo video',
  'Interleave, duration': 'durata intervallo|intervallo frame video',
  'Interleave, preload duration': 'intervallo pre-caricamento',
  'Dialog Normalization': 'normalizzazione dialoghi',
  'Complexity index': 'indice complessita',
  'Number of dynamic objects': 'numero oggetti dinamici',
  'Bed channel count': 'numero canali bed',
  'Bed channel configuration': 'configurazione canali bed',
  'Count of elements': 'numero elementi|conteggio elementi'
};

const normalize = (text) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\bbit rate\b/g, 'bitrate').replace(/\b(?:di|del|della|dei|delle|al|alla)\s+/g, '').replace(/\s+/g, ' ').trim();
const LABEL_BY_ITALIAN = new Map(Object.entries(LABELS).flatMap(([english, names]) => names.split('|').map((name) => [name, english])));

// Testo scritto da chi ha creato il file: non si tocca.
const FREE_TEXT = new Set(['Complete name', 'Movie name', 'Track name', 'Album', 'Performer', 'Director', 'Genre', 'Comment', 'Description', 'Cover', 'Attachments', 'Encoded by', 'Writing application', 'Writing library', 'Encoding settings', 'Title']);

const VALUES = {
  si: 'Yes', no: 'No', costante: 'Constant', variabile: 'Variable', progressivo: 'Progressive', interlacciato: 'Interlaced',
  'con perdita': 'Lossy', 'senza perdita': 'Lossless', predefinito: 'Default', personalizzato: 'Custom',
  limitato: 'Limited', limitata: 'Limited', completo: 'Full', completa: 'Full', contenitore: 'Container',
  'prima campo superiore': 'Top Field First', 'prima campo inferiore': 'Bottom Field First'
};

function translateValue(value) {
  const fixed = VALUES[normalize(value)];
  if (fixed) {
    return fixed;
  }
  return value
    .replace(/^Versione\b/, 'Version')
    .replace(/\b([KMGT]?)bps\b/gi, (all, scale) => `${scale === 'K' ? 'k' : scale}b/s`)
    // In italiano il punto separa le migliaia e la virgola i decimali.
    .replace(/(\d)\.(?=\d{3}(?:\.\d{3})*\s*(?:[kM]?b\/s|pixel))/g, '$1 ')
    .replace(/(\d),(?=\d)/g, '$1.')
    .replace(/(\d)\s*(?:o|ora|ore)(?=\s|$)/g, '$1 h')
    .replace(/(\d)\s*(s|ms|min)(?=\s|$)/g, '$1 $2')
    .replace(/(\d)\s*([KMGT]iB)\b/g, '$1 $2')
    .replace(/(\d)\s+pixel\b/g, '$1 pixels')
    .replace(/(\d)\s+canali\b/g, '$1 channels')
    .replace(/(\d)\s+canale\b/g, '$1 channel')
    .replace(/\b(\d+)\s+(?:frame|fotogramm[ai])\b/g, (all, count) => `${count} frame${count === '1' ? '' : 's'}`)
    .replace(/(\d)\s+bit\b(?!\/)/g, '$1 bits')
    .replace(/(\d)\s+Byte\b/g, '$1 Bytes')
    .replace(/\bfps\b/g, 'FPS')
    .replace(/\bKHz\b/g, 'kHz');
}

const EXTRA_LANGUAGES = { mandarino: 'Mandarin', cantonese: 'Cantonese', fiammingo: 'Flemish', finnico: 'Finnish', azero: 'Azerbaijani', moldavo: 'Moldavian', bengali: 'Bengali', tagalog: 'Tagalog', farsi: 'Persian' };
const VARIANTS = {
  americano: 'US', 'stati uniti': 'US', 'gran bretagna': 'GB', 'regno unito': 'GB', brasile: 'BR', portogallo: 'PT', spagna: 'ES', 'america latina': 'Latin America',
  canada: 'CA', francia: 'FR', italia: 'IT', germania: 'DE', messico: 'MX', cina: 'CN', taiwan: 'TW', semplificato: 'Simplified', tradizionale: 'Traditional'
};
let languages = null;

function translateLanguage(value) {
  if (!languages) {
    languages = new Map(Object.entries(EXTRA_LANGUAGES));
    const [italian, english] = ['it', 'en'].map((locale) => new Intl.DisplayNames(locale, { type: 'language', fallback: 'none' }));
    const letters = [...'abcdefghijklmnopqrstuvwxyz'];
    for (const code of letters.flatMap((first) => letters.map((second) => first + second))) {
      const name = italian.of(code);
      if (name && !languages.has(normalize(name))) {
        languages.set(normalize(name), english.of(code));
      }
    }
  }
  return value.split(' / ').map((part) => {
    const [, name, variant] = part.match(/^(.*?)(?:\s*\(([^)]*)\))?$/);
    return `${languages.get(normalize(name)) || name}${variant ? ` (${VARIANTS[normalize(variant)] || variant})` : ''}`;
  }).join(' / ');
}

function readLine(line) {
  const section = line.match(/^(\p{L}+)(\s+(?:#|n\.\s*)\d+)?$/u);
  if (section && SECTIONS[section[1].toLowerCase()]) {
    return { section: `${SECTIONS[section[1].toLowerCase()]}${section[2] ? ` #${section[2].match(/\d+/)[0]}` : ''}` };
  }
  const [, label, value] = line.match(/^(.+?)\s*:\s+(\S.*)$/) || line.match(/^([^:]+?)\s*:\s*(\S.*)$/) || [];
  return label ? { label, value } : {};
}

export function isItalianMediaInfo(text) {
  const labels = new Set(String(text || '').split(/\r?\n/).map((line) => normalize(readLine(line.trim()).label || '')));
  return labels.has('formato') && ['durata', 'larghezza', 'dimensione', 'dimensione file', 'nome completo', 'canali'].some((label) => labels.has(label));
}

// Un testo che non è in italiano torna com'è.
export function toEnglishMediaInfo(text) {
  if (!isItalianMediaInfo(text)) {
    return text;
  }
  const lines = String(text).split(/\r?\n/).map((line) => line.trim());
  // Prima di "Generale" può esserci testo della pagina da cui è stato copiato.
  const start = lines.findIndex((line) => readLine(line).section === 'General');
  const output = [];
  for (const line of lines.slice(Math.max(start, 0))) {
    const { section, label, value } = readLine(line);
    if (section) {
      output.push(...(output.length ? ['', section] : [section]));
    } else if (label) {
      const english = LABEL_BY_ITALIAN.get(normalize(label)) || label;
      const isKnown = english !== label || Object.hasOwn(LABELS, label);
      const translated = english === 'Language' ? translateLanguage(value) : isKnown && !FREE_TEXT.has(english) ? translateValue(value) : value;
      output.push(`${english.padEnd(41)}: ${translated}`);
    } else if (line && !line.endsWith(':')) {
      output.push(line);
    }
  }
  return output.join('\n');
}
