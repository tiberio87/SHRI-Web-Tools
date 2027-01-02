// Parsing helpers: detect format/source/repack from names and MediaInfo/structure.
import { state } from './state.js';
import {
  getAudioTracks,
  getTrackValue,
  getVideoTrack,
  getGeneralTrack,
  hasEncodingSignature
} from './media-utils.js';

function isDiscStructure() {
  if (state.kind !== 'dir' || !Array.isArray(state.videoFiles) || !state.videoFiles.length) {
    return false;
  }
  return state.videoFiles.some((filePath) =>
    /[\\\/](BDMV[\\\/]+STREAM|VIDEO_TS)[\\\/]/i.test(filePath || '')
  );
}

// Rileva SOLO le strutture Blu-ray (BDMV/STREAM), escludendo i DVD (VIDEO_TS).
// Serve per avviare lo scan BDInfo unicamente sui Blu-ray: i DVD non hanno una
// struttura BD e vanno analizzati con MediaInfo.
function isBdmvStructure() {
  if (state.kind !== 'dir' || !Array.isArray(state.videoFiles) || !state.videoFiles.length) {
    return false;
  }
  return state.videoFiles.some((filePath) =>
    /[\\\/]BDMV[\\\/]+STREAM[\\\/]/i.test(filePath || '')
  );
}

// Playlist da proporre, dalla più lunga. Quelle brevi (menu, trailer) si
// nascondono, a meno che il disco contenga solo quelle.
function getBdInfoCandidates() {
  const all = (state.bdInfoPlaylists || [])
    .slice()
    .sort((a, b) => (b.durationSeconds || 0) - (a.durationSeconds || 0));
  const long = all.filter((item) => !Number.isFinite(item?.durationSeconds) || item.durationSeconds >= 600);
  return long.length ? long : all;
}

// Motivo per cui un Blu-ray non può ancora proseguire verso l'upload, oppure ''.
function getBdInfoBlocker() {
  if (!isBdmvStructure()) {
    return '';
  }
  if (state.bdInfoLoading) {
    return 'BDInfo in corso: attendi la fine della scansione.';
  }
  if (state.bdInfoError) {
    return `BDInfo non riuscito: ${state.bdInfoError}`;
  }
  if (!String(state.bdInfoRaw || '').trim()) {
    return 'Full Disc: scansiona prima la playlist principale con BDInfo.';
  }
  if (state.bdInfoSelectedPlaylist !== state.bdInfoScannedPlaylist) {
    return `Hai selezionato ${state.bdInfoSelectedPlaylist} ma il BDInfo è di ${state.bdInfoScannedPlaylist}: scansiona la playlist selezionata.`;
  }
  return '';
}

// PAL o NTSC, richiesti dalla regola 9.5.10 per i DVD.
function getDvdSource(source, videoTrack) {
  const height = normalizeNumber(videoTrack?.Height);
  const standard = String(videoTrack?.Standard || '').toUpperCase();
  const rate = parseFloat(videoTrack?.FrameRate) || 0;
  const prefix = /PAL|NTSC/.exec(standard)?.[0]
    || (rate === 25 || rate === 50 ? 'PAL' : '')
    || (rate > 23 && rate < 24 || rate > 29 && rate < 30 ? 'NTSC' : '')
    || { 576: 'PAL', 288: 'PAL', 480: 'NTSC', 240: 'NTSC' }[height];
  return prefix ? `${prefix} ${source}` : source;
}

function getDiscSourceHint(width, height, videoTrack) {
  const files = Array.isArray(state.videoFiles) ? state.videoFiles : [];
  const hasVideoTs = files.some((filePath) => /[\\\/]VIDEO_TS[\\\/]/i.test(filePath || ''));
  if (hasVideoTs) {
    // DVD5 (single layer) fino a ~4.7 GB, oltre è DVD9 (dual layer).
    const DVD5_MAX_BYTES = 4700000000;
    const totalSize = Number(state.totalSize) || 0;
    const layer = totalSize > DVD5_MAX_BYTES ? 'DVD9' : 'DVD5';
    const sizeGb = totalSize ? ` (${(totalSize / 1e9).toFixed(2)} GB)` : '';
    return {
      source: getDvdSource(layer, videoTrack),
      sourceReason: `Rilevato da struttura disco VIDEO_TS: ${layer}${sizeGb}`
    };
  }
  const isUhd = width >= 3800 || height >= 2100;
  const isHd = width >= 1800 || height >= 1000;
  if (isUhd) {
    return {
      source: 'UHD BluRay',
      sourceReason: 'Rilevato da struttura disco: BDMV + risoluzione UHD'
    };
  }
  if (isHd) {
    return {
      source: 'BluRay',
      sourceReason: 'Rilevato da struttura disco: BDMV + risoluzione HD'
    };
  }
  return { source: '', sourceReason: '' };
}

// "BD Untouched" e "VU" sono Remux, non dischi (regolamento, definizione di REMUX).
// VU solo maiuscolo: "Déjà Vu" è un titolo.
function isUntouchedName(name) {
  const text = String(name || '').replace(/_/g, ' ');
  return (/\b(?:UNTOUCHED|VU1080|VU720)\b/i.test(text) || /(?<!D[EÉ]J[AÀ]\W?)\bVU\b/.test(text))
    && !/\b(?:WEB|HDTV|DVD[59]?)\b/i.test(text);
}

// Token priority matters: earlier matches win (e.g., WEB-DL vs WEBRip).
function detectFormatFromName(name) {
  const upper = String(name || '').toUpperCase();
  if (/\bDVD[-.\s]?RIP\b/.test(upper) || /\bDVDRIP\b/.test(upper)) {
    return 'Encode';
  }
  if (/\b(?:BD|BR)[-.]?RIP\b|\bBD[-.]?MUX\b/.test(upper)) {
    return 'Encode';
  }
  if (/\bWEB[-.\s]?DL\b|\b(?:DL|WEB)[-.]?MUX\b/.test(upper)) {
    return 'WEB-DL';
  }
  if (/\bWEB[-.\s]?RIP\b/.test(upper) || /\bWEBRIP\b/.test(upper)) {
    return 'WEBRip';
  }
  if (/\b(?:BD)?REMUX\b/.test(upper)) {
    return 'Remux';
  }
  if (/\bFULL\s*DISC\b/.test(upper) || /\bBDMV\b/.test(upper) || /\bBDISO\b/.test(upper)) {
    return 'Full Disc';
  }
  if (isUntouchedName(name)) {
    return 'Remux';
  }
  if (/\bBLU[-.\s]?RAY\b/.test(upper) || /\bBLURAY\b/.test(upper) || /\bUHD\b/.test(upper)) {
    return 'Encode';
  }
  return '';
}

function detectSourceFromName(name) {
  const upper = String(name || '').toUpperCase();
  if (/\bHDTV\b/.test(upper)) {
    return 'HDTV';
  }
  if (/\bDVD[-.\s]?RIP\b/.test(upper) || /\bDVDRIP\b/.test(upper)) {
    return 'DVD';
  }
  if (/\bUHD\b/.test(upper) && /(\bBLU[-.\s]?RAY\b|\bBLURAY\b)/.test(upper)) {
    return 'UHD BluRay';
  }
  if (/\bBLU[-.\s]?RAY\b/.test(upper) || /\bBLURAY\b/.test(upper)) {
    return 'BluRay';
  }
  if (/\b(?:BD|BR)[-.]?RIP\b|\bBD[-.]?(?:RE)?MUX\b/.test(upper)) {
    return 'BluRay';
  }
  if (/\bHD[-.\s]?DVD\b/.test(upper)) {
    return 'HD DVD';
  }
  const dvd = upper.match(/\b(?:(PAL|NTSC)[-.\s]+)?(DVD[59]?)\b/);
  if (dvd) {
    return [dvd[1], dvd[2]].filter(Boolean).join(' ');
  }
  return '';
}

// Sorgenti delle vecchie release, con le diciture del regolamento.
const RIP_SOURCES = [
  [/\bHDTV(?:[-.\s]?RIP)?\b/i, 'HDTV'],
  [/\bSAT[-.\s]?RIP\b/i, 'SATRip'],
  [/\bDTT[-.\s]?(?:RIP|V)\b/i, 'DTTRip'],
  [/\bDVB[-.\s]?RIP\b/i, 'DVBRip'],
  [/\bPDTV\b/i, 'PDTV'],
  [/\bTV[-.\s]?RIP\b/i, 'TVRip'],
  [/\bVHS[-.\s]?RIP\b/i, 'VHSRip']
];
const RELEASE_FORMATS = ['WEB-DL', 'WEBRip', 'Encode', 'Remux', 'Full Disc', 'HDTV'];

// Il tracker può scrivere lo stesso tipo in altro modo: "REMUX", "WEB DL".
function normalizeFormat(type) {
  const key = (value) => String(value || '').toLowerCase().replace(/[^a-z]/g, '');
  return RELEASE_FORMATS.find((format) => key(format) === key(type)) || String(type || '');
}

// Formato e sorgente di un torrent già caricato: dal tipo scelto sul tracker, dai nomi
// (il primo che lo dice) e dal MediaInfo.
// Con `preferNames` il tipo del tracker vale solo se i nomi non dicono nulla.
function inferRelease({ type: trackerType = '', resolution = '', names = [], files = [], video = null, preferNames = false }) {
  const type = normalizeFormat(trackerType);
  const first = (detect) => names.map(detect).find(Boolean) || '';
  // XviD e DivX sono sempre ricodifiche: mai un WEB-DL o un Remux.
  const isOldEncode = /xvid|divx|dx50/i.test([video?.CodecID, video?.Encoded_Library, ...names].join(' '));
  // Un singolo file, e a maggior ragione un XviD, non è un disco: sul tracker il tipo può essere sbagliato.
  const isFile = isOldEncode || names.some((name) => /\.(?:avi|divx|ogm|mkv|mp4)$/i.test(name));
  const isWebRip = names.some((name) => /\b(?:WEB[-.\s]?)?(?:DL|WEB)[-.\s]?RIP\b/i.test(name));

  let source = first((name) => RIP_SOURCES.find(([pattern]) => pattern.test(name))?.[1] || detectSourceFromName(name));
  if (/^DVD/.test(source)) {
    source = getDvdSource(source, video);
  }
  const isUntouched = names.some(isUntouchedName) && !isOldEncode && !names.some((name) => /\bx26[45]\b|\bFULL[-.\s]*DISC\b/i.test(name))
    && !files.some((file) => /\bBDMV\b|\.(?:iso|ifo|vob)$|(?:^|\/)\d{5}\.m2ts$/i.test(file));
  const isValidType = !(isUntouched && !/^(?:WEB|HDTV)/.test(type)) && RELEASE_FORMATS.includes(type) && !(isFile && type === 'Full Disc');
  const nameFormat = (isUntouched && 'Remux') || first(detectFormatFromName) || (source && isOldEncode ? 'Encode' : '');
  let format = isValidType && !(preferNames && nameFormat) ? type : nameFormat;
  if (isFile && format === 'Full Disc') {
    format = 'Encode';
  }
  // Nel rapporto la firma di x264 o x265 smentisce un Remux scelto sul tracker.
  if (preferNames && ['', 'Remux'].includes(format) && /^x26[45]\b/i.test(video?.Encoded_Library || '')) {
    format = 'Encode';
  }
  if (isWebRip && (!format || isOldEncode)) {
    format = 'WEBRip';
  } else if (isOldEncode && ['', 'WEB-DL', 'Remux'].includes(format)) {
    format = format === 'WEB-DL' ? 'WEBRip' : 'Encode';
  }
  // Un disco in alta definizione è un Blu-ray anche se il nome non lo dice.
  if (isUntouched && format === 'Remux' && !source) {
    source = /^2160/.test(resolution) || names.some((name) => /\b(?:2160p|UHD)\b/i.test(name)) ? 'UHD BluRay' : 'BluRay';
  }
  if (format === 'Full Disc' && !source) {
    source = /^2160/.test(resolution) ? 'UHD BluRay' : /^(?:1080|720)/.test(resolution) ? 'BluRay' : '';
  }
  return { format: format || (source ? 'Encode' : type), source };
}

function detectOriginalSourceMedium(mediaInfo, { width = 0, height = 0 } = {}) {
  const sourceKeys = [
    'Original source medium',
    'Original source medium/String',
    'Original_source_medium',
    'Original_source_medium/String',
    'OriginalSourceMedium',
    'Original_Source_Medium',
    'Original_Source_Medium/String'
  ];
  const resolveSource = (raw) => {
    if (!raw) {
      return '';
    }
    const upper = String(raw).toUpperCase();
    if (upper.includes('BLU-RAY') || upper.includes('BLURAY')) {
      if (width >= 3800 || height >= 2100) {
        return 'UHD BluRay';
      }
      return 'BluRay';
    }
    if (upper.includes('HD DVD') || upper.includes('HDDVD')) {
      return 'HD DVD';
    }
    if (upper.includes('DVD')) {
      return 'DVD';
    }
    return '';
  };

  const audioTracks = getAudioTracks(mediaInfo);
  for (const track of audioTracks) {
    const raw =
      getTrackValue(track, sourceKeys) ||
      getTrackValue(track?.extra || {}, sourceKeys);
    const resolved = resolveSource(raw);
    if (resolved) {
      return resolved;
    }
  }

  const textTracks = (mediaInfo?.media?.track || []).filter((track) => track['@type'] === 'Text');
  for (const track of textTracks) {
    const raw =
      getTrackValue(track, sourceKeys) ||
      getTrackValue(track?.extra || {}, sourceKeys);
    const resolved = resolveSource(raw);
    if (resolved) {
      return resolved;
    }
  }
  return '';
}

function normalizeNumber(raw) {
  const cleaned = String(raw || '').replace(/[^0-9]/g, '');
  if (!cleaned) {
    return 0;
  }
  return Number.parseInt(cleaned, 10) || 0;
}

function shortenDebugValue(value, limit = 220) {
  if (!value) {
    return '';
  }
  const text = String(value);
  if (text.length <= limit) {
    return text;
  }
  return `${text.slice(0, limit)}…`;
}

function hasLosslessAudio(mediaInfo) {
  const audioTracks = getAudioTracks(mediaInfo);
  const losslessPattern = /\b(TRUEHD|MLP\s*FBA|DTS[-\s]?HD\s*MA|DTS:X|FLAC|PCM|LPCM)\b/i;
  return audioTracks.some((track) => {
    const combined = `${track?.Format || ''} ${track?.Format_Commercial_IfAny || ''} ${track?.Title || ''}`.trim();
    return losslessPattern.test(combined);
  });
}

function detectFormatFromMediaInfo(mediaInfo, baseName, { service, source } = {}) {
  if (!mediaInfo || mediaInfo.error) {
    return {
      value: '',
      reason: '',
      source: '',
      sourceReason: '',
      debug: { error: 'mediaInfo missing or error' }
    };
  }
  const videoTrack = getVideoTrack(mediaInfo);
  const generalTrack = getGeneralTrack(mediaInfo);
  if (!videoTrack && !generalTrack) {
    return {
      value: '',
      reason: '',
      source: '',
      sourceReason: '',
      debug: { error: 'no video/general tracks' }
    };
  }

  const width = normalizeNumber(getTrackValue(videoTrack, ['Width', 'Width/String', 'Width_Original', 'Width_Original/String']));
  const height = normalizeNumber(
    getTrackValue(videoTrack, ['Height', 'Height/String', 'Height_Original', 'Height_Original/String'])
  );
  const isUhd = width >= 3800 || height >= 2100;
  const isHd = width >= 1800 || height >= 1000;
  const sourceGuess = isUhd ? 'UHD BluRay' : isHd ? 'BluRay' : '';
  const originalSource = detectOriginalSourceMedium(mediaInfo, { width, height });
  const sourceHint = originalSource || sourceGuess;
  const sourceHintReason = originalSource
    ? 'Rilevato dal parsing MediaInfo: original source medium'
    : (sourceGuess ? 'Rilevato dal parsing MediaInfo: risoluzione disco' : '');

  const debugInfo = {
    width,
    height,
    isUhd,
    isHd,
    isDiscStructure: isDiscStructure(),
    sourceGuess,
    originalSource,
    sourceHint,
    sourceHintReason,
    service: String(service || ''),
    source: String(source || '')
  };
  const withDebug = (result) => ({ ...result, debug: debugInfo });

  if (isDiscStructure()) {
    const discHint = getDiscSourceHint(width, height, videoTrack);
    return withDebug({
      value: 'Full Disc',
      reason: 'Rilevato da struttura disco: BDMV/VIDEO_TS',
      source: discHint.source || sourceGuess,
      sourceReason: discHint.sourceReason || (sourceGuess ? 'Rilevato da struttura disco: risoluzione' : '')
    });
  }

  if (isUntouchedName(baseName)) {
    return withDebug({
      value: 'Remux',
      reason: 'Rilevato da parsing del nome file: marker UNTOUCHED/VU',
      source: isUhd || /\b(?:2160p|UHD)\b/i.test(baseName) ? 'UHD BluRay' : 'BluRay',
      sourceReason: 'BD Untouched e VU vengono da un Blu-ray'
    });
  }

  const encodingSettings = String(
    getTrackValue(videoTrack, [
      'Encoded_Library_Settings',
      'Encoded_Library_Settings/String',
      'Encoding_Settings',
      'Encoding_Settings/String'
    ]) || ''
  ).toLowerCase();
  const encodedLibrary = String(
    getTrackValue(videoTrack, [
      'Encoded_Library',
      'Encoded_Library/String',
      'Encoded_Library_Name',
      'Encoded_Library_Name/String'
    ]) || ''
  ).toLowerCase();
  const generalApp = String(
    getTrackValue(generalTrack, ['Encoded_Application', 'Writing_Application', 'Writing application']) || ''
  ).toLowerCase();
  const generalLibrary = String(
    getTrackValue(generalTrack, ['Encoded_Library', 'Writing_Library', 'Writing library']) || ''
  ).toLowerCase();
  const generalFrontend = String(generalTrack?.extra?.Writing_frontend || '').toLowerCase();
  const toolString = `${generalApp} ${generalFrontend}`.trim();
  const encoderSignature = `${encodingSettings} ${encodedLibrary} ${generalApp} ${generalFrontend} ${generalLibrary}`.trim();
  const fingerprintLibrary = `${encodedLibrary} ${generalLibrary}`.trim();
  const hasEncodingTools = /(handbrake|staxrip|megui|megatagger|x264|x265)/.test(toolString);
  const hasEncoderTool = /(x264|x265|libx264|libx265|nvenc|nvencc|qsv|svt|av1|ffmpeg|handbrake|staxrip|megui)/.test(
    encoderSignature
  );
  const hasEncodingSettings = Boolean(encodingSettings);
  const hasEncodeSignature =
    hasEncodingSignature(videoTrack) || hasEncodingSignature(generalTrack);
  const hasEncode = hasEncodingSettings || hasEncodingTools || hasEncodeSignature;
  const isHandbrake = toolString.includes('handbrake') || generalApp.includes('handbrake') || generalLibrary.includes('handbrake');

  if ((generalApp.includes('makemkv') || generalLibrary.includes('makemkv')) && !hasEncodingSettings) {
    return withDebug({
      value: 'Remux',
      reason: 'Rilevato dal parsing MediaInfo: MakeMKV senza encoding',
      source: '',
      sourceReason: ''
    });
  }

  const hdrProfile = String(videoTrack?.HDR_Format_Profile || '').toLowerCase();
  const hasStreamingDv = hdrProfile.includes('dvhe.05') || hdrProfile.includes('dvhe.08');

  const upperName = String(baseName || '').toUpperCase();
  const nameHasWeb = /\bWEB\b/.test(upperName);
  // Distingue WEB-DL esplicito da generico WEB/WEBRip: i servizi streaming (HMAX, NF, ecc.)
  // codificano alla fonte, quindi i loro file sono WEB-DL puri anche se MediaInfo mostra x264.
  const nameHasWebDL = /\bWEB[-.\s]?DL\b/.test(upperName);
  const serviceUpper = String(service || '').toUpperCase();
  const sourceUpper = String(source || '').toUpperCase();
  const sourceIsBluRay = sourceUpper.includes('BLURAY') || sourceUpper.includes('BLU-RAY');
  const losslessAudio = hasLosslessAudio(mediaInfo);
  const videoFormatRaw = String(videoTrack?.Format || '').toUpperCase();
  const isHevc = videoFormatRaw.includes('HEVC') || videoFormatRaw.includes('H.265') || videoFormatRaw.includes('X265');

  Object.assign(debugInfo, {
    nameHasWeb,
    nameHasWebDL,
    serviceUpper,
    sourceUpper,
    sourceIsBluRay,
    losslessAudio,
    hasEncodingSettings,
    hasEncodingTools,
    hasEncoderTool,
    hasEncodeSignature,
    hasEncode,
    isHandbrake,
    hasStreamingDv,
    hdrProfile: hdrProfile || '',
    isHevc,
    encodedLibrary: shortenDebugValue(encodedLibrary),
    generalLibrary: shortenDebugValue(generalLibrary),
    generalApp: shortenDebugValue(generalApp),
    generalFrontend: shortenDebugValue(generalFrontend),
    encodingSettings: shortenDebugValue(encodingSettings),
    encodingSettingsLength: encodingSettings.length,
    fingerprintLibrary: shortenDebugValue(fingerprintLibrary)
  });

  if (/\bREMUX\b/.test(upperName) && sourceIsBluRay && losslessAudio) {
    return withDebug({
      value: 'Remux',
      reason: 'Rilevato dal parsing del nome file: REMUX con audio lossless',
      source: '',
      sourceReason: ''
    });
  }

  if (!serviceUpper && !nameHasWeb && !sourceIsBluRay && sourceHint && losslessAudio) {
    if (!isUhd && isHevc) {
      return withDebug({
        value: 'Encode',
        reason: 'Rilevato dal parsing MediaInfo: HEVC 1080p senza marker disco',
        source: '',
        sourceReason: ''
      });
    }
    if (hasEncoderTool) {
      return withDebug({
        value: 'Encode',
        reason: 'Rilevato dal parsing MediaInfo: audio lossless con encoding',
        source: sourceHint,
        sourceReason: sourceHintReason
      });
    }
    return withDebug({
      value: 'Remux',
      reason: 'Rilevato dal parsing MediaInfo: audio lossless senza encoding',
      source: sourceHint,
      sourceReason: sourceHintReason
    });
  }

  if (hasStreamingDv && !hasEncodingTools && !hasEncodingSettings && !sourceIsBluRay) {
    return withDebug({
      value: 'WEB-DL',
      reason: 'Rilevato dal parsing MediaInfo: DV streaming profile',
      source: '',
      sourceReason: ''
    });
  }
  if (encodingSettings.includes('crf=')) {
    if (nameHasWebDL && serviceUpper) {
      return withDebug({
        value: 'WEB-DL',
        reason: 'Rilevato dal parsing del nome file: WEB-DL + servizio streaming (CRF alla fonte)',
        source: '',
        sourceReason: ''
      });
    }
    return withDebug({
      value: nameHasWeb || serviceUpper ? 'WEBRip' : 'Encode',
      reason: 'Rilevato dal parsing MediaInfo: CRF rilevato',
      source: '',
      sourceReason: ''
    });
  }
  if (serviceUpper === 'CR') {
    if (nameHasWebDL) {
      return withDebug({
        value: 'WEB-DL',
        reason: 'Rilevato dal parsing del nome file: WEB-DL esplicito (Crunchyroll streaming source)',
        source: '',
        sourceReason: ''
      });
    }
    if (fingerprintLibrary.includes('core 142')) {
      return withDebug({
        value: 'WEB-DL',
        reason: 'Rilevato dal parsing MediaInfo: fingerprint Crunchyroll (core 142)',
        source: '',
        sourceReason: ''
      });
    }
    const coreMatch = fingerprintLibrary.match(/core\s+(\d+)/);
    if (coreMatch && Number(coreMatch[1]) >= 152) {
      return withDebug({
        value: 'WEBRip',
        reason: 'Rilevato dal parsing MediaInfo: fingerprint Crunchyroll (core >= 152)',
        source: '',
        sourceReason: ''
      });
    }
    if (encodingSettings.includes('bitrate=')) {
      return withDebug({
        value: 'WEB-DL',
        reason: 'Rilevato dal parsing MediaInfo: Crunchyroll bitrate=',
        source: '',
        sourceReason: ''
      });
    }
  }
  const formatProfile = String(videoTrack?.Format_Profile || '');
  if (
    formatProfile.includes('Main@L4.0') &&
    encodingSettings.includes('rc=2pass') &&
    (fingerprintLibrary.includes('core 118') || fingerprintLibrary.includes('core 148'))
  ) {
    return withDebug({
      value: 'WEB-DL',
      reason: 'Rilevato dal parsing MediaInfo: fingerprint Netflix',
      source: '',
      sourceReason: ''
    });
  }
  if (nameHasWeb) {
    // Se il filename ha sia WEB-DL che un codice servizio (NF, HMAX, CR, ecc.) → WEB-DL definitivo.
    // Il servizio nel nome è il discriminatore: i file senza servizio seguono la logica normale.
    if (nameHasWebDL && serviceUpper) {
      return withDebug({
        value: 'WEB-DL',
        reason: 'Rilevato dal parsing del nome file: WEB-DL + servizio streaming',
        source: '',
        sourceReason: ''
      });
    }
    if (hasEncodingTools) {
      return withDebug({
        value: 'WEBRip',
        reason: 'Rilevato dal parsing MediaInfo: tool encoding su sorgente WEB',
        source: '',
        sourceReason: ''
      });
    }
    if (!hasEncode) {
      return withDebug({
        value: 'WEB-DL',
        reason: 'Rilevato dal parsing MediaInfo: WEB senza encoding',
        source: '',
        sourceReason: ''
      });
    }
  }
  if (serviceUpper && (!hasEncode || !hasEncodingTools)) {
    return withDebug({
      value: 'WEB-DL',
      reason: 'Rilevato dal parsing MediaInfo: servizio streaming senza tool di encoding',
      source: '',
      sourceReason: ''
    });
  }
  if (originalSource && !nameHasWeb && !serviceUpper && !sourceIsBluRay) {
    return withDebug({
      value: hasEncode ? 'Encode' : 'Remux',
      reason: hasEncode
        ? 'Rilevato dal parsing MediaInfo: encoding rilevato'
        : 'Rilevato dal parsing MediaInfo: source disco senza encoding',
      source: originalSource,
      sourceReason: sourceHintReason
    });
  }
  if (isHandbrake && !nameHasWeb && !serviceUpper && !sourceIsBluRay) {
    return withDebug({
      value: 'Encode',
      reason: 'Rilevato dal parsing MediaInfo: HandBrake indica encode',
      source: '',
      sourceReason: ''
    });
  }
  if (sourceIsBluRay) {
    return withDebug({
      value: hasEncode ? 'Encode' : 'Remux',
      reason: hasEncode
        ? 'Rilevato dal parsing MediaInfo: BluRay con encoding'
        : 'Rilevato dal parsing MediaInfo: BluRay senza encoding',
      source: '',
      sourceReason: ''
    });
  }
  return withDebug({ value: '', reason: '', source: '', sourceReason: '' });
}

function extractTokensPresent(name, tokens) {
  const matches = [];
  const safeName = String(name || '');
  for (const token of tokens) {
    if (!token) {
      continue;
    }
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`\\b${escaped}\\b`, 'i');
    if (regex.test(safeName)) {
      matches.push(token);
    }
  }
  return matches;
}

// Regola 9.5.2. Le sigle che indicano anche una lingua valgono solo dopo la
// risoluzione, dove la regola 9.1 mette la regione: prima sono la lingua.
const REGION_CODES = new Set([
  'USA', 'EUR', 'GBR', 'NOR', 'DNK', 'AUS', 'NZL', 'TWN', 'HKG', 'CHN', 'CAN', 'BRA', 'ARG', 'MEX', 'CZE', 'PRT',
  'BEL', 'CHE', 'AUT', 'TUR'
]);
const REGION_CODES_AFTER_RESOLUTION = new Set([
  'ITA', 'SPA', 'GER', 'FRA', 'JPN', 'NLD', 'SWE', 'FIN', 'KOR', 'RUS', 'POL', 'HUN'
]);
const REGION_ALIASES = { IT: 'ITA', JP: 'JPN', UK: 'GBR', US: 'USA', FR: 'FRA', DE: 'GER', DEU: 'GER', ES: 'SPA', ESP: 'SPA' };

function extractRegionFromName(name) {
  // Strip group tag (trailing -TAG) then tokenize.
  const tokens = String(name || '').replace(/[-][^.\s-]+$/, '').toUpperCase().split(/[.\s_-]+/);
  const resolution = tokens.findIndex((token) => /^\d{3,4}[PI]$/.test(token));
  const next = resolution >= 0 ? tokens[resolution + 1] : '';
  if (REGION_ALIASES[next] || REGION_CODES_AFTER_RESOLUTION.has(next)) {
    return REGION_ALIASES[next] || next;
  }
  return tokens.slice(1).find((token) => REGION_CODES.has(token)) || '';
}

export {
  detectFormatFromName,
  detectSourceFromName,
  inferRelease,
  isUntouchedName,
  normalizeFormat,
  detectFormatFromMediaInfo,
  extractRegionFromName,
  extractTokensPresent,
  isDiscStructure,
  isBdmvStructure,
  getBdInfoBlocker,
  getBdInfoCandidates,
  getDiscSourceHint,
  getDvdSource
};
