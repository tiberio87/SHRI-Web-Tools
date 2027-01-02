// MediaInfo helpers: normalize codec/lang and choose best audio track for naming.
import { AUDIO_CODEC_SCORE, EXTRA_LANG_MAP, LANG_MAP } from './constants.js';

export function normalizeLangTag(raw) {
  if (!raw) {
    return '';
  }
  const cleaned = String(raw).trim().toLowerCase();
  const token = cleaned.split(/[\s/,(]+/)[0];
  const key = token.replace(/[^a-z]/g, '');
  if (LANG_MAP[key]) {
    return LANG_MAP[key];
  }
  if (Object.hasOwn(EXTRA_LANG_MAP, key)) {
    return EXTRA_LANG_MAP[key];
  }
  if (token.length === 2 || token.length === 3) {
    return token.toUpperCase();
  }
  return token.toUpperCase().slice(0, 3);
}

export function getTrackLang(track) {
  return (
    track?.Language ||
    track?.['Language/String'] ||
    track?.Language_String ||
    track?.['Language_String'] ||
    track?.['Language/String3'] ||
    track?.Language_String3 ||
    ''
  );
}

export function parseChannels(value) {
  const match = String(value || '').match(/\d+/);
  if (!match) {
    return '';
  }
  const channels = parseInt(match[0], 10);
  const map = {
    1: '1.0',
    2: '2.0',
    3: '3.0',
    4: '4.0',
    5: '5.0',
    6: '5.1',
    7: '6.1',
    8: '7.1'
  };
  return map[channels] || `${channels}.0`;
}

// Con un canale LFE i canali sono 2.1, 3.1 e 4.1, non 3.0, 4.0 e 5.0.
export function getTrackChannels(track) {
  const channels = parseChannels(track?.Channels || track?.['Channel(s)'] || '');
  const layout = `${track?.ChannelLayout || ''} ${track?.ChannelPositions || ''}`;
  return /\bLFE\b/i.test(layout) ? { '3.0': '2.1', '4.0': '3.1', '5.0': '4.1' }[channels] || channels : channels;
}

export function mapAudioCodec(track) {
  const formatRaw = String(track?.Format || '').toUpperCase();
  const commercialRaw = String(track?.Format_Commercial || track?.Format_Commercial_IfAny || '').toUpperCase();
  const combined = `${commercialRaw} ${formatRaw}`;
  const features = String(track?.Format_AdditionalFeatures || '').toUpperCase().split(/\s+/);

  if (combined.includes('DTS')) {
    // DTS:X in versione IMAX Enhanced non ha "DTS:X" nel nome: lo dice solo la "X".
    if (combined.includes('DTS:X') || features.includes('X')) {
      return 'DTS:X';
    }
    if (combined.includes('MASTER') || features.includes('XLL')) {
      return 'DTS-HD MA';
    }
    if (combined.includes('HIGH') || features.includes('XBR')) {
      return 'DTS-HD HR';
    }
    return combined.includes('DTS-ES') || features.includes('ES') ? 'DTS-ES' : 'DTS';
  }
  if (combined.includes('TRUEHD') || combined.includes('MLP')) {
    return 'TrueHD';
  }
  if (combined.includes('LPCM') || combined.includes('PCM')) {
    return 'LPCM';
  }
  if (combined.includes('E-AC-3') || combined.includes('EAC3') || combined.includes('DD+') || combined.includes('DIGITAL PLUS')) {
    return 'DD+';
  }
  if (combined.includes('AC-3') || combined.includes('AC3') || combined.includes('DD')) {
    return combined.includes('DIGITAL EX') || features.includes('EX') ? 'DD-EX' : 'DD';
  }
  if (combined.includes('FLAC')) {
    return 'FLAC';
  }
  if (combined.includes('AAC')) {
    return 'AAC';
  }
  if (combined.includes('VORBIS')) {
    return 'VORBIS';
  }
  if (combined.includes('OPUS')) {
    return 'OPUS';
  }
  if (combined.includes('MPEG AUDIO')) {
    return /layer 2/i.test(track?.Format_Profile || '') ? 'MP2' : 'MP3';
  }
  return String(track?.Format || track?.Format_Commercial || '').trim();
}

export function detectAudioMeta(track) {
  const extra = `${track?.Format_AdditionalFeatures || ''} ${track?.Format_Commercial || track?.Format_Commercial_IfAny || ''} ${track?.Title || ''}`
    .toLowerCase();
  if (extra.includes('atmos') || extra.includes('joc')) {
    return 'Atmos';
  }
  if (/auro[ -]?3d/.test(extra)) {
    return 'Auro3D';
  }
  return '';
}

export function scoreAudioTrack(track) {
  const codec = mapAudioCodec(track);
  const scoreBase = AUDIO_CODEC_SCORE[codec] || 40;
  const channels = getTrackChannels(track);
  const channelsValue = parseFloat(channels) || 0;
  const bitrateMatch = String(track?.BitRate || '').match(/\d+/);
  const bitrateValue = bitrateMatch ? parseInt(bitrateMatch[0], 10) : 0;
  return scoreBase * 1000 + channelsValue * 10 + bitrateValue / 1000000;
}

// Order unique audio language tags with the best-quality track first (for naming).
export function orderAudioLangsByQuality(tracks) {
  const bestScore = new Map();
  for (const track of tracks || []) {
    const lang = normalizeLangTag(getTrackLang(track));
    if (!lang) {
      continue;
    }
    const score = scoreAudioTrack(track);
    if (!bestScore.has(lang) || score > bestScore.get(lang)) {
      bestScore.set(lang, score);
    }
  }
  // A parità di qualità prima l'italiano.
  return [...bestScore.keys()].sort((a, b) => bestScore.get(b) - bestScore.get(a) || (b === 'ITA') - (a === 'ITA'));
}

// Regola 2.5: un film senza audio italiano va nella categoria Foreign Movie.
export function isForeignRelease(form, audioLangs) {
  return form.type === 'movie'
    && !/\bITA\b/.test(form.languageTag || '')
    && audioLangs?.length > 0
    && !audioLangs.includes('ITA');
}

function getChannelCount(track) {
  const match = String(track?.Channels || track?.['Channel(s)'] || '').match(/\d+/);
  return match ? parseInt(match[0], 10) : 0;
}

function getBitrateValue(track) {
  const raw = track?.BitRate || track?.['BitRate/String'] || track?.BitRate_String || '';
  const match = String(raw || '').match(/\d+/);
  return match ? parseInt(match[0], 10) : 0;
}

function isLosslessAudio(track) {
  const compression = String(track?.Compression_Mode || '').toLowerCase();
  if (compression === 'lossless') {
    return true;
  }
  const formatCombined = `${track?.Format || ''} ${track?.Format_Commercial || track?.Format_Commercial_IfAny || ''}`.toUpperCase();
  return /TRUEHD|DTS-HD MA|FLAC|PCM|LPCM/.test(formatCombined);
}

// Audio track selection is rule-driven: prefer ITA, then lossless, then channels/Atmos/bitrate.
export function pickBestItalianAudioTrack(mediaInfo) {
  const audioTracks = getAudioTracks(mediaInfo);
  if (!audioTracks.length) {
    return null;
  }
  const cleanTracks = audioTracks.filter((track) => {
    const title = String(track?.Title || track?.title || '').toLowerCase();
    return !title.includes('commentary');
  });
  if (!cleanTracks.length) {
    return null;
  }
  const italianTracks = cleanTracks.filter((track) => normalizeLangTag(getTrackLang(track)) === 'ITA');
  const pool = italianTracks.length ? italianTracks : cleanTracks;

  return pool.reduce((best, track) => {
    if (!best) {
      return track;
    }
    const bestKey = [
      isLosslessAudio(best) ? 1 : 0,
      getChannelCount(best),
      detectAudioMeta(best) === 'Atmos' ? 1 : 0,
      getBitrateValue(best)
    ];
    const trackKey = [
      isLosslessAudio(track) ? 1 : 0,
      getChannelCount(track),
      detectAudioMeta(track) === 'Atmos' ? 1 : 0,
      getBitrateValue(track)
    ];
    for (let i = 0; i < trackKey.length; i += 1) {
      if (trackKey[i] !== bestKey[i]) {
        return trackKey[i] > bestKey[i] ? track : best;
      }
    }
    return best;
  }, null);
}

export function getVideoTrack(mediaInfo) {
  const tracks = mediaInfo?.media?.track || [];
  return tracks.find((track) => track['@type'] === 'Video');
}

export function getAudioTracks(mediaInfo) {
  const tracks = mediaInfo?.media?.track || [];
  return tracks.filter((track) => track['@type'] === 'Audio');
}

export function getGeneralTrack(mediaInfo) {
  const tracks = mediaInfo?.media?.track || [];
  return tracks.find((track) => track['@type'] === 'General');
}

export function hasEncodingSignature(track) {
  if (!track) {
    return false;
  }
  const encoderPattern = /(x264|x265|libx264|libx265|ffmpeg|handbrake|staxrip|megui|nvenc|nvencc|qsv|svt|av1|ripbot)/i;
  const muxerOnlyPattern = /(libebml|libmatroska|mkvmerge|lavf)/i;
  const getValue = (key) => String(track[key] || '').trim();
  const hasAny = (keys) => keys.some((key) => getValue(key));
  const firstValue = (keys) => {
    for (const key of keys) {
      const value = getValue(key);
      if (value) {
        return value;
      }
    }
    return '';
  };
  const isGeneral = track['@type'] === 'General';
  const libraryKeys = ['Encoded_Library', 'Encoded_Library_Name', 'Encoded_Library/String', 'Encoded_Library_Name/String'];
  const settingsKeys = ['Encoded_Library_Settings', 'Encoding_Settings', 'Encoded_Library_Settings/String', 'Encoding_Settings/String'];
  const directKeys = [
    'Encoded_Library',
    'Encoded_Library_Name',
    'Encoded_Library_Settings',
    'Encoding_Settings',
    'Encoded_Library/String',
    'Encoded_Library_Name/String',
    'Encoded_Library_Settings/String',
    'Encoding_Settings/String'
  ];

  if (isGeneral) {
    if (hasAny(settingsKeys)) {
      return true;
    }
    const libraryValue = firstValue(libraryKeys);
    if (libraryValue) {
      if (encoderPattern.test(libraryValue)) {
        return true;
      }
      if (muxerOnlyPattern.test(libraryValue)) {
        return false;
      }
      return true;
    }
  }

  if (!isGeneral && hasAny(directKeys)) {
    return true;
  }

  const writingKeys = ['Writing_library', 'Writing_Application', 'Writing library', 'Writing application'];
  return writingKeys.some((key) => encoderPattern.test(getValue(key)));
}

// Parametri x264 delle tracce H.264 di Netflix. GOP, thread e limiti di bitrate restano
// fuori: cambiano con frame rate e risoluzione.
const NETFLIX_ENCODE = {
  analyse: '0x3:0x111', me: 'umh', subme: '10', psy_rd: '1.00:0.00', me_range: '120', trellis: '2', stitchable: '1', bframes: '16',
  b_adapt: '2', direct: '3', scenecut: '0', rc: 'crf', crf: '16.0', qcomp: '0.50', nal_hrd: 'vbr', ip_ratio: '1.40', aq: '1:0.80'
};

export function hasNetflixEncode(mediaInfo) {
  const video = getVideoTrack(mediaInfo);
  const text = String(video?.Encoded_Library_Settings || video?.Encoding_Settings || '');
  const settings = Object.fromEntries(text.split(' / ').map((entry) => entry.trim().split('=')));
  return Object.entries(NETFLIX_ENCODE).every(([name, value]) => settings[name] === value);
}

export function suggestFormatFromMediaInfo(mediaInfo) {
  if (!mediaInfo || mediaInfo.error) {
    return '';
  }
  const videoTrack = getVideoTrack(mediaInfo);
  const generalTrack = getGeneralTrack(mediaInfo);
  const hasEncode = hasEncodingSignature(videoTrack) || hasEncodingSignature(generalTrack);
  return hasEncode ? 'Encode' : 'WEB-DL';
}

export function mapVideoCodec(videoTrack, releaseFormat) {
  const formatRaw = String(videoTrack?.Format || '').toUpperCase();
  if (!formatRaw) {
    return '';
  }

  if (releaseFormat === 'Encode') {
    if (formatRaw.includes('HEVC') || formatRaw.includes('H.265')) {
      return 'x265';
    }
    if (formatRaw.includes('AVC') || formatRaw.includes('H.264')) {
      return 'x264';
    }
    if (formatRaw.includes('AV1')) {
      return 'AV1';
    }
  }

  if (releaseFormat === 'WEB-DL') {
    if (formatRaw.includes('HEVC') || formatRaw.includes('H.265')) {
      return 'H.265';
    }
    if (formatRaw.includes('AVC') || formatRaw.includes('H.264')) {
      return 'H.264';
    }
    if (formatRaw.includes('AV1')) {
      return 'AV1';
    }
  }
  if (releaseFormat === 'WEBRip') {
    if (formatRaw.includes('HEVC') || formatRaw.includes('H.265')) {
      return 'x265';
    }
    if (formatRaw.includes('AVC') || formatRaw.includes('H.264')) {
      return 'x264';
    }
    if (formatRaw.includes('AV1')) {
      return 'AV1';
    }
  }

  if (formatRaw.includes('HEVC') || formatRaw.includes('H.265')) {
    return 'HEVC';
  }
  if (formatRaw.includes('AVC') || formatRaw.includes('H.264')) {
    return 'AVC';
  }
  if (formatRaw.includes('AV1')) {
    return 'AV1';
  }
  if (formatRaw.includes('VC-1')) {
    return 'VC-1';
  }
  if (formatRaw.includes('MPEG-4')) {
    // Non è fra i codec della regola 9.5.13, ma di certo non è MPEG-2.
    const encoder = `${videoTrack?.Encoded_Library || ''} ${videoTrack?.CodecID || ''}`;
    return /xvid/i.test(encoder) ? 'XviD' : /divx|dx50|div3/i.test(encoder) ? 'DivX' : 'MPEG-4';
  }
  if (formatRaw.includes('MPEG')) {
    return 'MPEG-2';
  }
  return String(videoTrack?.Format || '').trim();
}

export function getTrackValue(track, keys) {
  if (!track) {
    return '';
  }
  for (const key of keys) {
    const value = track[key];
    if (value !== undefined && value !== null && value !== '') {
      return value;
    }
  }
  return '';
}

export function formatBytes(raw) {
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    return String(raw || '');
  }
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let size = value;
  let unitIndex = 0;
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }
  return `${size.toFixed(unitIndex === 0 ? 0 : 2)} ${units[unitIndex]}`;
}

export function formatDuration(raw) {
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    return String(raw || '');
  }
  const seconds = value > 10000 ? value / 1000 : value;
  const total = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs) {
    return `${hrs} h ${String(mins).padStart(2, '0')} min`;
  }
  if (mins) {
    return `${mins} min ${String(secs).padStart(2, '0')} s`;
  }
  return `${secs} s`;
}

export function formatBitrate(raw) {
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    return String(raw || '');
  }
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(2)} Mb/s`;
  }
  if (value >= 1_000) {
    return `${Math.round(value / 1_000)} kb/s`;
  }
  return `${value} b/s`;
}

export function formatLangName(tag) {
  const normalized = normalizeLangTag(tag);
  const map = {
    ITA: 'Italiano',
    ENG: 'Inglese',
    JPN: 'Giapponese',
    SPA: 'Spagnolo',
    FRA: 'Francese',
    GER: 'Tedesco',
    POR: 'Portoghese',
    KOR: 'Coreano',
    RUS: 'Russo',
    CHI: 'Cinese'
  };
  if (map[normalized] || !normalized) {
    return map[normalized] || '';
  }
  const code = { CZE: 'cs', GRE: 'el', DUT: 'nl', PER: 'fa', ICE: 'is', RUM: 'ro', SLO: 'sk' }[normalized] || normalized.toLowerCase();
  const name = /^[a-z]{2,3}$/.test(code) ? new Intl.DisplayNames('it', { type: 'language' }).of(code) : normalized;
  return name === code ? normalized : name[0].toUpperCase() + name.slice(1);
}

// BDInfo audio-line helpers: parse and rank audio tracks from BDInfo text output.
function mapBdInfoCodecName(name) {
  const n = String(name || '').toUpperCase();
  if (n.includes('TRUEHD')) return 'TrueHD';
  if (n.includes('DTS:X')) return 'DTS:X';
  if (n.includes('DTS-HD') && n.includes('MASTER')) return 'DTS-HD MA';
  if (n.includes('DTS-HD') && n.includes('HIGH')) return 'DTS-HD HR';
  if (n.includes('DTS-ES')) return 'DTS-ES';
  if (n.includes('DTS')) return 'DTS';
  if (n.includes('DIGITAL PLUS') || n.includes('DD PLUS') || n.includes('E-AC')) return 'DD+';
  if (n.includes('DIGITAL EX')) return 'DD-EX';
  if (n.includes('DOLBY DIGITAL') || n.includes('AC-3') || n.includes('AC3')) return 'DD';
  if (n.includes('LPCM') || n.includes('PCM')) return 'LPCM';
  if (n.includes('FLAC')) return 'FLAC';
  if (n.includes('AAC')) return 'AAC';
  return '';
}

function parseBdInfoAudioLine(line) {
  const cols = String(line || '').trim().split(/\s{2,}/).map((s) => s.trim()).filter(Boolean);
  if (cols.length < 2) return null;
  const codecName = cols[0];
  const language = cols[1];
  const chanStr = cols[3] || '';
  const bitrateStr = cols[2] || '';

  const codec = mapBdInfoCodecName(codecName);
  const chanMatch = chanStr.match(/(\d+\.\d+)/);
  const channels = chanMatch ? chanMatch[1] : '';
  const bitrateMatch = bitrateStr.match(/(\d+)/);
  const bitrate = bitrateMatch ? parseInt(bitrateMatch[1], 10) : 0;
  const isItalian = /\b(italian|italiano|ita)\b/i.test(language);
  const isLossless = ['TrueHD', 'DTS-HD MA', 'DTS-HD HR', 'DTS:X', 'LPCM', 'FLAC'].includes(codec);
  const isAtmos = /atmos/i.test(codecName);

  return { codec, channels, bitrate, isItalian, isLossless, isAtmos };
}

const BDINFO_CODEC_SCORE = {
  TrueHD: 100, 'DTS-HD MA': 90, 'DTS:X': 88, LPCM: 85, FLAC: 85,
  'DTS-HD HR': 80, 'DD+': 60, 'DTS-ES': 52, DTS: 50, 'DD-EX': 42, DD: 40, AAC: 30
};

export function getBdInfoAudioLang(line) {
  return String(line || '').trim().split(/\s{2,}/)[1]?.trim() || '';
}

export function pickBestItalianAudioFromBdInfo(audioLines) {
  if (!Array.isArray(audioLines) || !audioLines.length) return null;
  const parsed = audioLines.map(parseBdInfoAudioLine).filter(Boolean);
  if (!parsed.length) return null;

  const italianTracks = parsed.filter((t) => t.isItalian);
  const pool = italianTracks.length ? italianTracks : parsed;

  return pool.reduce((best, track) => {
    if (!best) return track;
    const key = (t) => [
      t.isLossless ? 1 : 0,
      parseFloat(t.channels) || 0,
      t.isAtmos ? 1 : 0,
      BDINFO_CODEC_SCORE[t.codec] || 0,
      t.bitrate
    ];
    const bk = key(best);
    const tk = key(track);
    for (let i = 0; i < tk.length; i += 1) {
      if (tk[i] !== bk[i]) return tk[i] > bk[i] ? track : best;
    }
    return best;
  }, null);
}
