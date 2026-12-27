// Da un rapporto AVInaptic a un testo in formato MediaInfo.
// Si scrive solo ciò che il rapporto dice o che si calcola da lì: il resto manca.
// Unica eccezione la lingua, che AVInaptic non riporta: la prima traccia è italiana
// per scelta del proprietario.

// Alcuni siti sostituiscono di nascosto delle lettere con quelle cirilliche ("dаta").
const LOOKALIKES = { а: 'a', е: 'e', о: 'o', с: 'c', р: 'p', х: 'x', і: 'i' };

const VIDEO_FORMATS = [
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

const LAYOUTS = {
  '1/0/0': 'C', '2/0/0': 'L R', '2/0/1': 'L R LFE', '3/0/0': 'L R C', '3/0/1': 'L R C LFE',
  '2/2/0': 'L R Ls Rs', '2/2/1': 'L R LFE Ls Rs', '3/2/0': 'L R C Ls Rs', '3/2/1': 'L R C LFE Ls Rs'
};

function readSections(text) {
  const sections = [];
  for (const raw of String(text || '').replace(/[аеосрхі]/g, (letter) => LOOKALIKES[letter]).split(/\r?\n/)) {
    const line = raw.trim();
    const title = line.match(/^\[\s*([^\]]+?)\s*\]$/)?.[1];
    if (title) {
      sections.push({ title: title.toLowerCase(), fields: new Map() });
      continue;
    }
    const field = line.match(/^([^:]+?)\s*:\s*(.+)$/);
    if (field && sections.length && !sections.at(-1).fields.has(field[1].toLowerCase())) {
      sections.at(-1).fields.set(field[1].toLowerCase(), field[2].trim());
    }
  }
  return sections;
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
  const known = [[16 / 9, '16:9'], [4 / 3, '4:3'], [2.35, '2.35:1'], [2.4, '2.40:1']].find(([value]) => Math.abs(value - ratio) < 0.012);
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

  const totalSize = bytes(get(file, /^(dimensione|size|filesize)$/));
  const duration = seconds(get(generic, /^(durata|play duration|duration)$/));
  const container = get(generic, /^(contenitore|container)/);
  const share = (size) => (size ? `${formatSize(size)}${totalSize ? ` (${Math.round((size / totalSize) * 100)}%)` : ''}` : '');

  const general = writeSection('General', [
    ['Complete name', get(file, /^(nome|name)/)],
    ['Format', container.split(' ')[0]],
    ['Format/Info', /^avi\b/i.test(container) && 'Audio Video Interleave'],
    ['Format profile', /opendml/i.test(container) && 'OpenDML'],
    ['File size', totalSize && formatSize(totalSize)],
    ['Duration', duration && formatDuration(duration)],
    ['Overall bit rate', totalSize && duration && formatRate((totalSize * 8) / duration / 1000)],
    ['Writing application', get(generic, /^isft$/)],
    ['Writing library', get(generic, /^junk$/)]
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
  const bVops = get(stream, /^max b-vops consecutivi$|^max consecutive b-vops$/);
  const matrix = get(stream, /^quant type$/);
  const interlaced = get(stream, /^(interlacciamento|interlaced)$/);
  const library = get(stream, /^user data$/).replace(/^(xvid|divx)0*(?=\w)/i, (all, name) => `${name} `);
  const setting = (value) => (isYes(value) ? 'Yes' : isNo(value) ? 'No' : '');

  const videoText = writeSection('Video', [
    ['ID', '0'],
    ['Format', videoFormat],
    ['Format/Info', videoInfo],
    ['Format settings, BVOP', isVisual && (bVops === '0' ? 'No' : bVops)],
    ['Format settings, QPel', setting(get(stream, /^qpel$/))],
    ['Format settings, GMC', isNo(get(stream, /^gmc$/)) ? 'No warppoints' : setting(get(stream, /^gmc$/))],
    ['Format settings, Matrix', matrix && `Default (${matrix})`],
    ['Muxing mode', isYes(get(stream, /^packed bitstream$/)) && 'Packed bitstream'],
    ['Codec ID', fourCc],
    ['Codec ID/Hint', /^xvid$/i.test(fourCc) && 'XviD'],
    ['Duration', (frames && fps && formatDuration(frames / fps)) || (duration && formatDuration(duration))],
    ['Bit rate', formatRate(number(get(video, /^bitrate$/)))],
    ['Width', width && `${group(width)} pixels`],
    ['Height', height && `${group(height)} pixels`],
    ['Display aspect ratio', aspect && formatAspect(aspect)],
    ['Frame rate', fps && `${fps.toFixed(3)} FPS`],
    // XviD e DivX (MPEG-4 Visual) sono sempre 4:2:0 a 8 bit.
    ['Color space', isVisual && 'YUV'],
    ['Chroma subsampling', isVisual && '4:2:0'],
    ['Bit depth', isVisual && '8 bits'],
    ['Scan type', isNo(interlaced) ? 'Progressive' : isYes(interlaced) && 'Interlaced'],
    ['Compression mode', videoFormat && 'Lossy'],
    ['Bits/(Pixel*Frame)', number(get(video, /^qf$/)) && number(get(video, /^qf$/)).toFixed(3)],
    ['Stream size', share(bytes(get(video, /^(dimensione stream|stream size)/)))],
    ['Writing library', library]
  ]);

  const audioTexts = audios.map((audio, index) => {
    const tag = get(audio, /^audio tag$|^codec id$/);
    const type = `${get(audio, /^(tipo di bitstream|bitstream type)/)} ${tag}`;
    const known = AUDIO_FORMATS.find(([pattern]) => pattern.test(type))?.[1] || { format: tag };
    const rate = get(audio, /^bitrate \(bs\)$/) || get(audio, /^bitrate/);
    const counts = get(audio, /^(modo|mode)/).match(/(\d) front(?:, (\d) rear)?(?:, (\d) lfe)?/i);
    const channels = number(get(audio, /^(canali|channels)$/)) || (counts ? counts.slice(1).reduce((sum, count) => sum + Number(count || 0), 0) : 0);
    const time = seconds(get(audio, /^(durata|duration)/)) || duration;
    const sampling = number(get(audio, /^(freq\. campionamento|sampling freq)/));
    const preload = number(get(audio, /^preload$/));
    return writeSection(audios.length > 1 ? `Audio #${index + 1}` : 'Audio', [
      ['ID', String(index + 1)],
      ['Format', known.format],
      ['Format/Info', known.info],
      ['Commercial name', known.commercial],
      ['Format profile', known.profile],
      ['Codec ID', tag.match(/^0x([0-9a-f]+)/i)?.[1] || tag.split(' ')[0]],
      ['Duration', time && formatDuration(time)],
      ['Bit rate mode', /\bvbr\b/i.test(rate) ? 'Variable' : /\bcbr\b/i.test(rate) && 'Constant'],
      ['Bit rate', formatRate(number(rate))],
      ['Channel(s)', channels && `${channels} channel${channels > 1 ? 's' : ''}`],
      ['Channel layout', counts && LAYOUTS[[counts[1], counts[2] || 0, counts[3] || 0].join('/')]],
      ['Sampling rate', sampling && `${(sampling / 1000).toFixed(1)} kHz`],
      ['Compression mode', known.lossless ? 'Lossless' : 'Lossy'],
      ['Stream size', share(bytes(get(audio, /^(dimensione stream|stream size)/)))],
      ['Interleave, preload duration', preload && `${preload} ms`],
      ['Language', !index && 'Italian']
    ]);
  });

  // La provenienza resta scritta, come fa MediaInfo con la propria riga ReportBy.
  const version = String(text).match(/AVInaptic\s*\(([^)]+)\)/i)?.[1];
  const origin = `${'ReportBy'.padEnd(41)}: AVInaptic${version ? ` (${version})` : ''}, converted by SHRI Web Tools`;
  return [general, videoText, ...audioTexts, origin].join('\n\n');
}
