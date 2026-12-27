// Da un rapporto AVInaptic a un testo in formato MediaInfo.
// Si scrive solo ciò che il rapporto dice o che si calcola da lì: il resto manca.
// Unica eccezione la lingua: se il rapporto non la dice (come negli AVI), la prima
// traccia audio è italiana per scelta del proprietario.

// Alcuni siti sostituiscono di nascosto delle lettere con quelle cirilliche ("dаta").
const LOOKALIKES = { а: 'a', е: 'e', о: 'o', с: 'c', р: 'p', х: 'x', і: 'i' };

const VIDEO_FORMATS = [
  [/hevc|h\.?265/i, 'HEVC', 'High Efficiency Video Coding'],
  [/part 10|h\.?264|avc/i, 'AVC', 'Advanced Video Codec'],
  [/part 2|visual|xvid|divx/i, 'MPEG-4 Visual', ''],
  [/mpeg-?[12]\b/i, 'MPEG Video', '']
];

const AUDIO_FORMATS = [
  [/e-?ac-?3/i, { format: 'E-AC-3', info: 'Enhanced AC-3', commercial: 'Dolby Digital Plus' }],
  [/ac-?3/i, { format: 'AC-3', info: 'Audio Coding 3', commercial: 'Dolby Digital' }],
  [/dts/i, { format: 'DTS', info: 'Digital Theater Systems' }],
  [/mp3|layer (iii|3)\b/i, { format: 'MPEG Audio', profile: 'Layer 3' }],
  [/mp2|layer (ii|2)\b/i, { format: 'MPEG Audio', profile: 'Layer 2' }],
  [/aac/i, { format: 'AAC', info: 'Advanced Audio Codec' }],
  [/vorbis/i, { format: 'Vorbis' }],
  [/flac/i, { format: 'FLAC', info: 'Free Lossless Audio Codec', lossless: true }],
  [/pcm/i, { format: 'PCM', lossless: true }]
];

const TEXT_FORMATS = [[/utf-?8/i, 'UTF-8'], [/\bssa$/i, 'SSA'], [/\bass$/i, 'ASS'], [/vobsub/i, 'VobSub'], [/pgs/i, 'PGS']];

const LAYOUTS = {
  '1/0/0': 'C', '2/0/0': 'L R', '2/0/1': 'L R LFE', '3/0/0': 'L R C', '3/0/1': 'L R C LFE',
  '2/2/0': 'L R Ls Rs', '2/2/1': 'L R LFE Ls Rs', '3/2/0': 'L R C Ls Rs', '3/2/1': 'L R C LFE Ls Rs'
};

// Certi siti tolgono parentesi quadre e due punti: allora titoli e campi si riconoscono dal nome.
const PLAIN_TITLE = /^(info sul file|about file|magic|info generiche|generic infos?|dati rilevanti|relevant data|traccia (?:video|audio)(?: nr\. \d+)?|(?:video|audio) track(?: nr\. \d+)?|bitstream video|video bitstream|analisi drf|drf analysis|conformità al profilo|profile complian\w+|file allegato|attached file|edition entry)\s*:?$/i;
const PLAIN_FIELDS = [
  'nome', 'name', 'data', 'date', 'dimensione', 'size', 'filesize', 'durata', 'play duration', 'duration',
  'contenitore', 'container type', 'container', 'isft', 'junk', 'muxing library', 'writing application', 'fourcc', 'codec id', 'risoluzione',
  'resolution', 'display aspect ratio', 'framerate', 'totale frames', 'total frames', 'number of frames',
  'dimensione stream', 'stream size', 'bitrate (bs)', 'bitrate', 'qf', 'audio tag', 'canali', 'channels',
  'freq. campionamento (bs)', 'freq. campionamento', 'sampling frequency (bs)', 'sampling frequency',
  'dimensione campioni', 'sample size', 'tipo di bitstream (bs)', 'tipo di bitstream', 'bitstream type (bs)',
  'bitstream type', 'modo (bs)', 'mode (bs)', 'preload', 'user data', 'packed bitstream', 'qpel', 'gmc',
  'interlacciamento', 'interlaced', 'quant type', 'max b-vops consecutivi', 'max consecutive b-vops',
  'profile', 'num ref frames', 'chroma format'
].sort((left, right) => right.length - left.length);

const TRACK_LINE = /^(?:traccia|track)\s+n\w*\.\s*(\d+)\s*:?\s*(video|audio|subtitles?|sottotitol\w+)(?:\s+\(([^)]*)\))?(?:\s+\[(.*)\])?(?:\s+\{(\w+)\})?$/i;
const CHAPTER_LINE = /^(\d{2}:\d{2}:\d{2})[.,](\d{3})\s*-\s*\d{2}:\d{2}:\d{2}[.,]\d{3}\s*(.*?)\s*(?:\{(\w+)\})?$/;
const MEDIA_FILE = /\.(?:avi|divx|ogm|mkv|mp4|m4v|mpe?g|ts|mov|wmv)$/i;

function readPlainField(line) {
  const lower = line.toLowerCase();
  const name = PLAIN_FIELDS.find((field) => lower.startsWith(field) && /^\s*:|^\s+\S/.test(line.slice(field.length)));
  return name && ['', name, line.slice(name.length).replace(/^\s*:?\s*/, '')];
}

function readSections(text) {
  const lines = String(text || '').replace(/[аеосрхі]/g, (letter) => LOOKALIKES[letter]).split(/\r?\n/).map((line) => line.trim());
  const bracketTitle = (line) => line.match(/^\[\s*([^\]]+?)\s*\]$/)?.[1];
  const isPlain = !lines.some(bracketTitle);
  const sections = [];
  let openName = '';
  for (const line of lines) {
    const title = isPlain ? line.match(PLAIN_TITLE)?.[1] : bracketTitle(line);
    if (title) {
      sections.push({ title: title.toLowerCase(), fields: new Map(), userData: [], tracks: [], chapters: [] });
      openName = '';
      continue;
    }
    const section = sections.at(-1);
    if (!line || !section) {
      continue;
    }
    const track = line.match(TRACK_LINE);
    if (track) {
      const [, id, kind, codec = '', name = '', language = ''] = track;
      section.tracks.push({ id, kind: kind.toLowerCase(), codec, name, language: languageName(language) });
      continue;
    }
    const chapter = line.match(CHAPTER_LINE);
    if (chapter) {
      section.chapters.push({ time: `${chapter[1]}.${chapter[2]}`, name: chapter[3] });
      continue;
    }
    const field = isPlain ? readPlainField(line) : line.match(/^([^:]+?)\s*:\s*(.+)$/);
    if (!field) {
      // Un nome lungo può andare a capo: continua finché non arriva l'estensione.
      if (openName) {
        const start = section.fields.get(openName);
        section.fields.set(openName, `${start}${/\s/.test(start) && !/[.\-_]$/.test(start) ? ' ' : ''}${line}`);
        openName = MEDIA_FILE.test(line) ? '' : openName;
      }
      continue;
    }
    const name = field[1].toLowerCase();
    const value = field[2].trim();
    openName = /^(nome|name)$/.test(name) && !section.fields.has(name) && !MEDIA_FILE.test(value) ? name : '';
    if (name === 'user data') {
      section.userData.push(value);
    }
    if (!section.fields.has(name)) {
      section.fields.set(name, value);
    }
  }
  return sections;
}

// Codici ISO 639-2 bibliografici, che Intl non riconosce.
const LANGUAGE_CODES = {
  ger: 'de', fre: 'fr', dut: 'nl', gre: 'el', chi: 'zh', cze: 'cs', rum: 'ro', slo: 'sk', per: 'fa', ice: 'is', alb: 'sq', mac: 'mk', may: 'ms'
};

function languageName(raw) {
  const code = raw.toLowerCase();
  if (!/^[a-z]{2,3}$/.test(code) || code === 'und') {
    return '';
  }
  return new Intl.DisplayNames('en', { type: 'language', fallback: 'none' }).of(LANGUAGE_CODES[code] || code) || '';
}

// Primo campo che corrisponde, in italiano o in inglese.
function get(section, pattern) {
  return [...(section?.fields || [])].find(([name]) => pattern.test(name))?.[1] || '';
}

const number = (text) => Number.parseFloat(String(text).replace(/,(?=\d{3})/g, '').replace(',', '.')) || 0;
const bytes = (text) => Number((text.match(/^([\d.,\s]+)\s*bytes?/i)?.[1] || '').replace(/\D/g, '')) || 0;
const isYes = (text) => /^(s[iì]|yes)\b/i.test(text);
const isNo = (text) => /^no\b/i.test(text);
const group = (value) => String(value).replace(/\B(?=(\d{3})+$)/g, ' ');

function seconds(text) {
  const exact = text.match(/\(\s*([\d.,]+)\s*s/)?.[1];
  const clock = text.match(/^(\d+):(\d+):(\d+)/);
  return exact ? number(exact) : clock ? clock[1] * 3600 + clock[2] * 60 + Number(clock[3]) : 0;
}

function formatSize(value) {
  const units = ['Bytes', 'KiB', 'MiB', 'GiB'];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < 3) {
    size /= 1024;
    unit += 1;
  }
  return `${size >= 100 || !unit ? Math.round(size) : size.toPrecision(3)} ${units[unit]}`;
}

function formatDuration(value) {
  const total = Math.floor(value);
  const [hours, minutes, rest] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
  return hours ? `${hours} h ${minutes} min` : minutes ? `${minutes} min ${rest} s` : `${rest} s`;
}

function formatAspect(ratio) {
  const known = [[16 / 9, '16:9'], [4 / 3, '4:3'], [1.85, '1.85:1'], [2.35, '2.35:1'], [2.4, '2.40:1']].find(([value]) => Math.abs(value - ratio) < 0.012);
  return known ? known[1] : ratio.toFixed(3);
}

const formatRate = (kbps) => (kbps ? `${group(Math.round(kbps))} kb/s` : '');

function writeSection(title, rows) {
  const lines = rows.filter(([, value]) => value).map(([name, value]) => `${name.padEnd(41)}: ${value}`);
  return [title, ...lines].join('\n');
}

export const isAvinapticReport = (text) => readSections(text).some(({ title }) => /^(traccia video|video track)/.test(title));

export function convertAvinapticReport(text) {
  const sections = readSections(text);
  const find = (pattern) => sections.find(({ title }) => pattern.test(title));
  const file = find(/file\b/);
  const generic = find(/generic|generali/);
  const video = find(/^(traccia video|video track)/);
  const audios = sections.filter(({ title }) => /^(traccia audio|audio track)/.test(title));
  const stream = find(/^(bitstream video|video bitstream)/);
  if (!video) {
    return '';
  }

  const tracks = sections.flatMap((section) => section.tracks);
  const videoTrack = tracks.find(({ kind }) => kind === 'video');
  const audioTracks = tracks.filter(({ kind }) => kind === 'audio');
  const textTracks = tracks.filter(({ kind }) => kind !== 'video' && kind !== 'audio');
  const chapters = sections.flatMap((section) => section.chapters);

  const totalSize = bytes(get(file, /^(dimensione|size|filesize)$/));
  const duration = seconds(get(generic, /^(durata|play duration|duration)$/));
  const container = get(generic, /^(contenitore|container)/);
  const share = (size) => (size ? `${formatSize(size)}${totalSize ? ` (${Math.round((size / totalSize) * 100)}%)` : ''}` : '');

  const general = writeSection('General', [
    ['Complete name', get(file, /^(nome|name)/)],
    ['Format', container.split(' ')[0].replace(/^matroska$/i, 'Matroska')],
    ['Format/Info', /^avi\b/i.test(container) && 'Audio Video Interleave'],
    ['Format profile', /opendml/i.test(container) && 'OpenDML'],
    ['File size', totalSize && formatSize(totalSize)],
    ['Duration', duration && formatDuration(duration)],
    ['Overall bit rate', totalSize && duration && formatRate((totalSize * 8) / duration / 1000)],
    ['Writing application', get(generic, /^(isft|writing application)$/)],
    ['Writing library', get(generic, /^(junk|muxing library)$/)]
  ]);

  const codecId = get(video, /^(fourcc|codec id)$/).split('/').filter(Boolean);
  const fourCc = /^V_/i.test(codecId[0] || '') ? codecId.join('/') : codecId.at(-1) || '';
  const bitstream = get(stream, /^(tipo di bitstream|bitstream type)/);
  const [, videoFormat, videoInfo] = VIDEO_FORMATS.find(([pattern]) => pattern.test(bitstream || fourCc)) || ['', bitstream || fourCc, ''];
  const isVisual = videoFormat === 'MPEG-4 Visual';
  const [width, height] = (get(video, /^(risoluzione|resolution)$/).match(/\d+/g) || []).map(Number);
  const aspect = number(get(video, /^display aspect ratio$/).split('=').at(-1));
  const fps = number(get(video, /^framerate$/));
  const frames = number(get(video, /^(totale frames|number of frames|total frames)$/));
  const videoDuration = (frames && fps && frames / fps) || seconds(get(video, /^(durata|duration)$/)) || duration;
  const bVops = get(stream, /^max b-vops consecutivi$|^max consecutive b-vops$/);
  const matrix = get(stream, /^quant type$/);
  const interlaced = get(stream, /^(interlacciamento|interlaced)$/);
  // x264 e x265 scrivono versione e opzioni su più righe "User data", separate da "|".
  const userData = (stream?.userData || []).join(' | ');
  const encoder = userData.match(/^(x26[45])\W+(core \w+[^|]*?)\s*(?:\||$)/i);
  const options = userData.match(/\boptions:\s*(.*)$/i)?.[1].match(/[\w-]+=[^\s|]+/g) || [];
  const option = (name) => options.find((item) => item.startsWith(`${name}=`))?.slice(name.length + 1) || '';
  const library = encoder
    ? `${encoder[1]} ${encoder[2]}`
    : get(stream, /^user data$/).replace(/^(xvid|divx)0*(?=\w)/i, (all, name) => `${name} `);
  const profile = get(stream, /^profile$/);
  const chroma = get(stream, /^chroma format$/).match(/^(\S+)\s+(\d:\d:\d)$/) || [];
  const references = number(get(stream, /^num ref frames$/));
  const isEightBit = isVisual || /^((constrained )?baseline|main|extended|high)@/i.test(profile);
  const setting = (value) => (isYes(value) ? 'Yes' : isNo(value) ? 'No' : '');

  const videoText = writeSection('Video', [
    ['ID', videoTrack?.id || '0'],
    ['Format', videoFormat],
    ['Format/Info', videoInfo],
    ['Format profile', !isVisual && profile],
    ['Format settings, CABAC', option('cabac') && (option('cabac') === '0' ? 'No' : 'Yes')],
    ['Format settings, Reference frames', references && `${references} frame${references > 1 ? 's' : ''}`],
    ['Format settings, BVOP', isVisual && (bVops === '0' ? 'No' : bVops)],
    ['Format settings, QPel', setting(get(stream, /^qpel$/))],
    ['Format settings, GMC', isNo(get(stream, /^gmc$/)) ? 'No warppoints' : setting(get(stream, /^gmc$/))],
    ['Format settings, Matrix', matrix && `Default (${matrix})`],
    ['Muxing mode', isYes(get(stream, /^packed bitstream$/)) && 'Packed bitstream'],
    ['Codec ID', fourCc],
    ['Codec ID/Hint', /^xvid$/i.test(fourCc) && 'XviD'],
    ['Duration', videoDuration && formatDuration(videoDuration)],
    ['Bit rate', formatRate(number(get(video, /^bitrate( \(bs\))?$/)))],
    ['Width', width && `${group(width)} pixels`],
    ['Height', height && `${group(height)} pixels`],
    ['Display aspect ratio', aspect && formatAspect(aspect)],
    ['Frame rate', fps && `${fps.toFixed(3)} FPS`],
    // XviD e DivX (MPEG-4 Visual) sono sempre 4:2:0 a 8 bit.
    ['Color space', isVisual ? 'YUV' : chroma[1]],
    ['Chroma subsampling', isVisual ? '4:2:0' : chroma[2]],
    ['Bit depth', isEightBit && '8 bits'],
    ['Scan type', isNo(interlaced) || option('interlaced') === '0' ? 'Progressive' : isYes(interlaced) && 'Interlaced'],
    ['Compression mode', videoFormat && 'Lossy'],
    ['Bits/(Pixel*Frame)', number(get(video, /^qf$/)) && number(get(video, /^qf$/)).toFixed(3)],
    ['Stream size', share(bytes(get(video, /^(dimensione stream|stream size)/)))],
    ['Title', videoTrack?.name],
    ['Writing library', library],
    ['Encoding settings', options.join(' / ')],
    ['Language', videoTrack?.language]
  ]);

  const audioTexts = audios.map((audio, index) => {
    const tag = get(audio, /^audio tag$|^codec id$/);
    const type = `${get(audio, /^(tipo di bitstream|bitstream type)/)} ${tag}`;
    const known = AUDIO_FORMATS.find(([pattern]) => pattern.test(type))?.[1] || { format: tag };
    const rate = get(audio, /^bitrate \(bs\)$/) || get(audio, /^bitrate/);
    const mode = get(audio, /^(modo|mode)/);
    const isDtsSurround = known.format === 'DTS' && /^C\s*\+\s*L\s*\+\s*R\s*\+\s*SL\s*\+\s*SR$/i.test(mode);
    const counts = mode.match(/(\d) front(?:, (\d) rear)?(?:, (\d) lfe)?/i);
    const channels = number(get(audio, /^(canali|channels)$/)) || (counts ? counts.slice(1).reduce((sum, count) => sum + Number(count || 0), 0) : 0);
    const time = seconds(get(audio, /^(durata|duration)/)) || duration;
    const sampling = number(get(audio, /^(freq\. campionamento|sampling freq)/));
    const preload = number(get(audio, /^preload$/));
    return writeSection(audios.length > 1 ? `Audio #${index + 1}` : 'Audio', [
      ['ID', audioTracks[index]?.id || String(index + 1)],
      ['Format', known.format],
      ['Format/Info', known.info],
      ['Commercial name', known.commercial],
      ['Format profile', known.profile],
      ['Codec ID', tag.match(/^0x([0-9a-f]+)/i)?.[1] || tag.split(' ')[0]],
      ['Duration', time && formatDuration(time)],
      ['Bit rate mode', /\bvbr\b/i.test(rate) ? 'Variable' : /\bcbr\b/i.test(rate) && 'Constant'],
      ['Bit rate', formatRate(number(rate))],
      ['Channel(s)', channels && `${channels} channel${channels > 1 ? 's' : ''}`],
      ['Channel layout', counts ? LAYOUTS[[counts[1], counts[2] || 0, counts[3] || 0].join('/')] : isDtsSurround && `C L R Ls Rs${channels === 6 ? ' LFE' : ''}`],
      ['Sampling rate', sampling && `${(sampling / 1000).toFixed(1)} kHz`],
      ['Bit depth', number(get(audio, /^(dimensione campioni|sample size)$/)) && `${number(get(audio, /^(dimensione campioni|sample size)$/))} bits`],
      ['Compression mode', known.lossless ? 'Lossless' : 'Lossy'],
      ['Stream size', share(bytes(get(audio, /^(dimensione stream|stream size)/)))],
      ['Interleave, preload duration', preload && `${preload} ms`],
      ['Title', audioTracks[index]?.name],
      ['Language', audioTracks[index]?.language || (!index && 'Italian')]
    ]);
  });

  const texts = textTracks.map((track, index) => writeSection(textTracks.length > 1 ? `Text #${index + 1}` : 'Text', [
    ['ID', track.id],
    ['Format', TEXT_FORMATS.find(([pattern]) => pattern.test(track.codec))?.[1] || track.codec],
    ['Codec ID', track.codec],
    ['Title', track.name],
    ['Language', track.language]
  ]));
  const menu = chapters.length ? [writeSection('Menu', chapters.map(({ time, name }) => [time, name || time]))] : [];

  // La provenienza resta scritta, come fa MediaInfo con la propria riga ReportBy.
  const version = String(text).match(/AVInaptic\s*\(([^)]+)\)/i)?.[1];
  const origin = `${'ReportBy'.padEnd(41)}: AVInaptic${version ? ` (${version})` : ''}, converted by SHRI Web Tools`;
  return [general, videoText, ...audioTexts, ...texts, ...menu, origin].join('\n\n');
}
