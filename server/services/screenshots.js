'use strict';

// Screenshot con FFmpeg: serie automatica, anteprima e cattura di un fotogramma.
const fs = require('fs/promises');
const path = require('path');
const { AppError } = require('../errors');
const { runTool } = require('./process');
const { analyzeMedia } = require('./media');
const { HOSTS, uploadImage } = require('./image-hosts');
const {
  LIBPLACEBO_TONEMAP,
  buildScreenshotFilters,
  buildScreenshotTimes,
  deriveSar,
  deriveScreenshotBase,
  detectHdr,
  getVideoTrack,
  mergeScreenshotTimes,
  parseFrameList,
  isDolbyVisionProfile5,
  parseFrameRate,
  parseNumber,
  parseRatio
} = require('./frame');

const CAPTURE_TIMEOUT_MS = 5 * 60 * 1000;
const PREVIEW_TIMEOUT_MS = 60 * 1000;
const MAX_MENU_IMAGES = 20;

function lastLines(text, count = 3) {
  return text.trim().split(/\r?\n/).slice(-count).join(' ');
}

const NO_FRAME = 'Nessun fotogramma in questo punto del video.';

function friendlyError(message) {
  // Oltre la fine del video alcune versioni di FFmpeg danno errore, altre un risultato vuoto.
  if (/nothing was written into output file|received no packets/i.test(message)) {
    return NO_FRAME;
  }
  const codec = message.match(/no decoder found for:\s*(\S+)/i)?.[1];
  return codec ? `Codec non supportato da FFmpeg: ${codec.toUpperCase()}.` : message;
}

function createScreenshots({ resolveVideo, guard, jobs, tools, getSecret, onProgress = () => {}, run = runTool, upload = uploadImage }) {
  // ── Validazione ───────────────────────────────────────────────────────────

  function parseHost(value) {
    if (!HOSTS.includes(value)) {
      throw new AppError(400, 'Host immagini non supportato.');
    }
    return value;
  }

  const parseCaptureOptions = (payload) => ({
    libplacebo: payload.libplacebo === true,
    skipFrame: payload.skipFrame === 'nokey' ? 'nokey' : '',
    accurate: payload.seekMode === 'accurate'
  });

  // ── FFmpeg ────────────────────────────────────────────────────────────────

  function requireTools() {
    if (!tools.ffmpeg || !tools.ffprobe) {
      throw new AppError(501, 'FFmpeg non è installato sul server.');
    }
  }

  async function runFfmpeg(args, timeoutMs, options = {}) {
    requireTools();
    const result = await run(tools.ffmpeg, ['-hide_banner', '-nostdin', '-y', ...args], {
      ...options,
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (result.code !== 0) {
      throw new AppError(422, friendlyError(lastLines(result.stderr) || `FFmpeg: codice ${result.code}`));
    }
    return result.stdout;
  }

  function inputArgs(videoPath, time, { tonemap, libplacebo, skipFrame, accurate }) {
    const seek = ['-ss', String(time)];
    return [
      ...(tonemap && libplacebo ? ['-init_hw_device', 'vulkan'] : []),
      ...(skipFrame ? ['-skip_frame', skipFrame] : []),
      ...(accurate ? [] : seek),
      '-i', videoPath,
      ...(accurate ? seek : []),
      '-map', '0:v:0', '-an', '-sn', '-frames:v', '1'
    ];
  }

  async function captureTo(filePath, videoPath, time, options) {
    await fs.rm(filePath, { force: true });
    await runFfmpeg(
      [
        ...inputArgs(videoPath, time, options),
        '-vf', buildScreenshotFilters(options),
        '-compression_level', '3', '-pred', 'mixed', '-update', '1',
        filePath
      ],
      CAPTURE_TIMEOUT_MS
    );
    if (!(await fs.stat(filePath).catch(() => null))?.size) {
      throw new AppError(422, NO_FRAME);
    }
  }

  // Se la conversione HDR non riesce, meglio un'immagine non convertita che nessuna.
  async function withTonemapFallback(tonemap, capture) {
    if (!tonemap) {
      return { value: await capture(false), tonemapped: false };
    }
    try {
      return { value: await capture(true), tonemapped: true };
    } catch (error) {
      return { value: await capture(false), tonemapped: false, tonemapError: error.message };
    }
  }

  async function probeFile(videoPath) {
    requireTools();
    const { code, stdout, stderr } = await run(
      tools.ffprobe,
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', videoPath],
      { signal: AbortSignal.timeout(PREVIEW_TIMEOUT_MS) }
    );
    const duration = parseFloat(stdout);
    if (code !== 0 || !Number.isFinite(duration)) {
      throw new AppError(422, lastLines(stderr) || 'Durata del video non rilevata.');
    }
    const mediaInfo = await analyzeMedia(videoPath).catch(() => null);
    const track = getVideoTrack(mediaInfo);
    const width = parseNumber(track?.Width, 1920);
    const height = parseNumber(track?.Height, 1080);
    const { wSar, hSar } = deriveSar(
      width,
      height,
      parseNumber(track?.PixelAspectRatio, 1),
      parseRatio(track?.DisplayAspectRatio, width / height)
    );
    const scaledWidth = Math.round(width * wSar);
    const scaledHeight = Math.round(height * hSar);
    const needsScale = scaledWidth !== width || scaledHeight !== height;
    return {
      duration,
      frameRate: parseFrameRate(track, 24),
      scaleWidth: needsScale ? scaledWidth : 0,
      scaleHeight: needsScale ? scaledHeight : 0,
      isHdr: detectHdr(mediaInfo),
      dvProfile5: isDolbyVisionProfile5(mediaInfo)
    };
  }

  // ── Operazioni ────────────────────────────────────────────────────────────

  // Immagini dei menu del disco, già pronte in una cartella.
  async function listMenuImages(input) {
    if (!input) {
      return [];
    }
    const dir = await guard.resolveExisting(input);
    const names = await fs.readdir(dir).catch(() => {
      throw new AppError(400, 'La cartella dei menu non è leggibile.');
    });
    const images = names.filter((name) => !name.startsWith('.') && /\.(png|jpe?g)$/i.test(name)).sort();
    if (!images.length) {
      throw new AppError(400, 'Nella cartella dei menu non ci sono immagini PNG o JPG.');
    }
    if (images.length > MAX_MENU_IMAGES) {
      throw new AppError(400, `Nella cartella dei menu ci sono troppe immagini: al massimo ${MAX_MENU_IMAGES}.`);
    }
    return Promise.all(images.map((name) => guard.resolveExisting(path.join(dir, name))));
  }

  async function parseGenerate(payload) {
    return {
      videoPath: await resolveVideo(payload.videoPath),
      dir: await jobs.resolveDir(payload.screensOutputDir, { create: true }),
      host: parseHost(payload.primaryHost),
      title: String(payload.screensJobTitle || ''),
      count: Math.max(2, Math.min(12, Math.round(Number(payload.count) || 6))),
      tonemap: payload.tonemap !== false,
      category: String(payload.category || ''),
      requestId: String(payload.requestId || ''),
      frames: parseFrameList(payload.frames),
      menuImages: await listMenuImages(payload.menusDir),
      options: parseCaptureOptions(payload)
    };
  }

  async function generate({ videoPath, dir, host, title, count, tonemap, category, requestId, frames, menuImages, options }) {
    const progress = (data) => onProgress({ requestId, ...data });
    const debug = (message) => progress({ stage: 'debug', message });
    try {
      const video = await probeFile(videoPath);
      const automatic = buildScreenshotTimes(video.duration, count, category);
      const times = frames.length ? mergeScreenshotTimes(frames, automatic, { ...video, count }) : automatic;
      if (!times.length) {
        throw new AppError(422, 'Durata del video non rilevata.');
      }
      debug(
        `[screens:init] host=${host} durata=${video.duration.toFixed(3)}s fps=${video.frameRate} hdr=${video.isHdr} ` +
          `dvP5=${video.dvProfile5} scala=${video.scaleWidth}x${video.scaleHeight} tempi=[${times.map((time) => time.toFixed(3)).join(', ')}]`
      );
      progress({ progress: 0, stage: 'start', current: 0, total: times.length });

      const images = [];
      let useTonemap = video.isHdr && tonemap;
      let tonemapped = false;
      let captureError = null;
      for (const [index, time] of times.entries()) {
        const number = index + 1;
        const filePath = path.join(dir, `${deriveScreenshotBase(title)}_${String(number).padStart(2, '0')}.png`);
        let shot;
        try {
          shot = await withTonemapFallback(useTonemap, (withTonemap) =>
            captureTo(filePath, videoPath, time, { ...video, ...options, tonemap: withTonemap })
          );
        } catch (error) {
          // Un punto illeggibile non deve far perdere gli altri screenshot.
          debug(`[screens:extract:fail] #${number} ${error.message}`);
          captureError = error;
          continue;
        }
        if (shot.tonemapError) {
          debug(`[screens:tonemap:fail] #${number} ${shot.tonemapError}`);
          useTonemap = false;
        }
        tonemapped ||= shot.tonemapped;
        progress({ progress: (index * 2 + 1) / (times.length * 2), stage: 'extract', current: number, total: times.length });

        const image = { ...(await upload(filePath, host, getSecret)), filePath };
        debug(image.ok ? `[screens:upload:ok] #${number} ${image.displayUrl}` : `[screens:upload:fail] #${number} ${image.error}`);
        images.push(image);
        progress({ progress: number / times.length, stage: 'upload', current: number, total: times.length, host });
      }

      if (!images.length && captureError) {
        throw captureError;
      }

      for (const [index, source] of menuImages.entries()) {
        // Si lavora su una copia: gli originali non si toccano mai.
        const filePath = path.join(dir, `${deriveScreenshotBase(title)}_menu_${String(index + 1).padStart(2, '0')}${path.extname(source).toLowerCase()}`);
        await fs.copyFile(source, filePath);
        progress({ progress: 0.99, stage: 'upload', current: index + 1, total: menuImages.length, host });
        images.push({ ...(await upload(filePath, host, getSecret)), filePath, menu: true });
      }

      const urls = images
        .filter((image) => image.ok)
        .map((image, index) => `[${index + 1}] ${image.displayUrl || image.rawUrl}${image.viewerUrl ? `  viewer: ${image.viewerUrl}` : ''}`);
      if (urls.length) {
        await fs.writeFile(path.join(dir, 'image_urls.txt'), urls.join('\n'));
      }
      progress({ progress: 1, stage: 'done', current: times.length, total: times.length });
      return { ok: true, outputDir: dir, images, tonemapped };
    } catch (error) {
      progress({ stage: 'error', error: error.message });
      return { ok: false, error: error.message };
    }
  }

  // Dati per la cattura manuale: durata, scala e HDR.
  async function probe(payload) {
    const { scaleWidth, scaleHeight, frameRate, ...video } = await probeFile(await resolveVideo(payload.videoPath));
    return { ok: true, ...video, scaledWidth: scaleWidth, scaledHeight: scaleHeight };
  }

  function parseTime(value) {
    const time = Number(value);
    if (!Number.isFinite(time) || time < 0) {
      throw new AppError(400, 'Posizione nel video non valida.');
    }
    return time;
  }

  async function preview(payload) {
    const videoPath = await resolveVideo(payload.videoPath);
    const time = parseTime(payload.timeSec);
    const width = Math.max(160, Math.min(1280, Math.round(Number(payload.previewWidth) || 720)));
    const options = { ...parseCaptureOptions(payload), accurate: false };
    const toLinear = payload.dvProfile5 === true ? 'zscale=min=2020_ncl:transfer=linear' : 'zscale=transfer=linear';
    const { value: image } = await withTonemapFallback(payload.tonemap === true, async (tonemap) => {
      const tonemapFilters = options.libplacebo
        ? [LIBPLACEBO_TONEMAP]
        : [toLinear, 'tonemap=tonemap=hable:desat=0', 'zscale=transfer=bt709'];
      const output = await runFfmpeg(
        [
          ...inputArgs(videoPath, time, { ...options, tonemap }),
          '-vf', [...(tonemap ? tonemapFilters : []), `scale=${width}:-2`].join(','),
          '-q:v', '4', '-c:v', 'mjpeg', '-f', 'image2pipe', 'pipe:1'
        ],
        PREVIEW_TIMEOUT_MS,
        { binary: true }
      );
      if (!output.length) {
        throw new AppError(422, NO_FRAME);
      }
      return output;
    });
    return { ok: true, dataUrl: `data:image/jpeg;base64,${image.toString('base64')}` };
  }

  async function capture(payload) {
    const videoPath = await resolveVideo(payload.videoPath);
    const host = parseHost(payload.primaryHost);
    const timeSec = parseTime(payload.timeSec);
    const dir = await jobs.resolveDir(payload.screensOutputDir, { create: true });
    const filePath = path.join(dir, `${deriveScreenshotBase(payload.screensJobTitle)}_manual_${Date.now()}.png`);
    const video = await probeFile(videoPath);
    await withTonemapFallback(video.isHdr && payload.tonemap === true, (tonemap) =>
      captureTo(filePath, videoPath, timeSec, { ...video, ...parseCaptureOptions(payload), tonemap })
    );
    const image = { ...(await upload(filePath, host, getSecret)), filePath, manual: true, timeSec };
    return { ok: image.ok, error: image.error, image };
  }

  async function parseReupload({ images, host }) {
    if (!Array.isArray(images) || images.length > 50) {
      throw new AppError(400, 'Elenco screenshot non valido.');
    }
    const filePaths = await Promise.all(images.map((image) => jobs.resolveScreenshot(image?.filePath)));
    return { host: parseHost(host), images: images.map((image, index) => ({ ...image, filePath: filePaths[index] })) };
  }

  async function reupload({ host, images }) {
    const results = [];
    for (const image of images) {
      results.push({ ...image, ...(await upload(image.filePath, host, getSecret)) });
    }
    return { ok: results.some((image) => image.ok), images: results };
  }

  return { parseGenerate, generate, probe, preview, capture, parseReupload, reupload };
}

module.exports = { createScreenshots };
