'use strict';

// Screenshot con FFmpeg: serie automatica, anteprima e cattura di un fotogramma.
const fs = require('fs/promises');
const path = require('path');
const { AppError } = require('../errors');
const { runTool } = require('./process');
const { analyzeMedia } = require('./media');
const { DEFAULT_SETTINGS } = require('../settings');
const { buildMenuFilters, findMenuVobs, isDvdVideo, pickMenus } = require('./dvd-menus');
const { HOSTS, parseHosts, runPool, uploadImage, uploadImages } = require('./image-hosts');
const { buildOverlayFilters } = require('./overlays');
const {
  buildScreenshotFilters,
  buildScreenshotTimes,
  buildTonemapFilters,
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
const MENUS_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_MENU_IMAGES = 20;

const clamp = (value, min, max, fallback) => (Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback);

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

function createScreenshots({ resolveVideo, guard, jobs, tools, getSecret, getSettings = () => ({}), onProgress = () => {}, run = runTool, upload = uploadImage }) {
  // ── Validazione ───────────────────────────────────────────────────────────

  // L'host scelto per questo upload, se c'è, e poi quelli delle impostazioni.
  function parseHostList(chosen, settings) {
    if (chosen && !HOSTS.includes(chosen)) {
      throw new AppError(400, 'Host immagini non supportato.');
    }
    const hosts = parseHosts([chosen, settings.imageHosts].filter(Boolean).join(','));
    if (!hosts.length) {
      throw new AppError(400, 'Scegli almeno un host immagini nelle Impostazioni.');
    }
    return hosts;
  }

  const readSettings = () => ({ ...DEFAULT_SETTINGS, ...getSettings() });

  // Come catturare: tutto dalle impostazioni del server, dal browser solo il tipo di ricerca.
  const parseCaptureOptions = (payload, settings, videoPath) => ({
    settings,
    libplacebo: settings.screenshotLibplacebo,
    algorithm: settings.screenshotAlgorithm,
    desat: settings.screenshotDesat,
    limited: settings.screenshotFfmpegLimit,
    compression: Math.round(clamp(settings.screenshotCompression, 0, 9, 6)),
    timeoutMs: isDvdVideo(videoPath) ? clamp(settings.screenshotDvdTimeout, 30, 7200, 1800) * 1000 : CAPTURE_TIMEOUT_MS,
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

  // libplacebo vuole Vulkan: si prova una volta e, se manca, si usa la conversione software.
  let libplaceboWorks = null;
  async function resolveLibplacebo(options, tonemap) {
    if (!tonemap || !options.libplacebo || options.settings.screenshotFfmpegIsGood) {
      return options;
    }
    libplaceboWorks ||= runFfmpeg(
      ['-init_hw_device', 'vulkan', '-f', 'lavfi', '-i', 'color=s=64x64', '-frames:v', '1', '-vf', 'libplacebo=format=yuv420p', '-f', 'null', '-'],
      PREVIEW_TIMEOUT_MS
    ).then(() => true, () => false);
    return { ...options, libplacebo: await libplaceboWorks };
  }

  function inputArgs(videoPath, time, { tonemap, libplacebo, skipFrame, accurate, limited }) {
    const seek = ['-ss', String(time)];
    return [
      ...(limited ? ['-threads', '1', '-filter_threads', '1'] : []),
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
        '-vf', buildScreenshotFilters({ ...options, overlays: buildOverlayFilters(options.settings, { ...options, time, tonemapped: options.tonemap }) }),
        '-compression_level', String(options.compression), '-pred', 'mixed', '-update', '1',
        filePath
      ],
      options.timeoutMs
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

  async function probeFile(videoPath, settings) {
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
    const wantsScale = isDvdVideo(videoPath) ? settings.screenshotScaleDvd : settings.screenshotScalePar;
    const needsScale = wantsScale && (scaledWidth !== width || scaledHeight !== height);
    return {
      duration,
      frameRate: parseFrameRate(track, 24),
      height: needsScale ? scaledHeight : height,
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

  // I menu del DVD catturati da soli. Se non riesce, gli screenshot restano validi.
  async function captureDvdMenus({ videoPath, dir, title, settings, options }) {
    const max = Math.round(clamp(settings.dvdMenusMax, 1, MAX_MENU_IMAGES, 6));
    const prefix = `${deriveScreenshotBase(title)}_menu_`;
    for (const name of await fs.readdir(dir)) {
      if (name.startsWith(prefix) && /\.png$/i.test(name)) {
        await fs.rm(path.join(dir, name), { force: true });
      }
    }
    const groups = [];
    for (const [index, found] of (await findMenuVobs(videoPath)).entries()) {
      const vob = await guard.resolveExisting(found);
      const video = await probeFile(vob, settings).catch(() => null);
      if (!video) {
        continue;
      }
      const scale = settings.screenshotScaleDvd && video.scaleWidth ? `scale=${video.scaleWidth}:${video.scaleHeight}` : '';
      const base = `${prefix}${String(index + 1).padStart(2, '0')}_`;
      await runFfmpeg(
        [
          ...(options.limited ? ['-threads', '1', '-filter_threads', '1'] : []),
          '-skip_frame', 'nokey', '-i', vob, '-map', '0:v:0', '-an', '-sn', '-vf', buildMenuFilters(scale),
          '-fps_mode', 'passthrough', '-frames:v', String(max), '-compression_level', String(options.compression), path.join(dir, `${base}%02d.png`)
        ],
        MENUS_TIMEOUT_MS
      ).catch(() => {});
      groups.push((await fs.readdir(dir)).filter((name) => name.startsWith(base)).sort().map((name) => path.join(dir, name)));
    }
    const chosen = pickMenus(groups, max);
    await Promise.all(groups.flat().filter((file) => !chosen.includes(file)).map((file) => fs.rm(file, { force: true })));
    return chosen;
  }

  async function parseGenerate(payload) {
    const settings = readSettings();
    const videoPath = await resolveVideo(payload.videoPath);
    return {
      settings,
      videoPath,
      dir: await jobs.resolveDir(payload.screensOutputDir, { create: true }),
      hosts: parseHostList(payload.primaryHost, settings),
      title: String(payload.screensJobTitle || ''),
      count: Math.max(2, Math.min(12, Math.round(Number(payload.count) || 6))),
      tonemap: settings.screenshotTonemap,
      category: String(payload.category || ''),
      requestId: String(payload.requestId || ''),
      frames: parseFrameList(payload.frames),
      menuImages: await listMenuImages(payload.menusDir),
      options: parseCaptureOptions(payload, settings, videoPath)
    };
  }

  async function generate(job) {
    const { videoPath, dir, hosts, title, count, tonemap, category, requestId, frames, menuImages, settings } = job;
    const progress = (data) => onProgress({ requestId, ...data });
    const debug = (message) => progress({ stage: 'debug', message });
    try {
      const video = await probeFile(videoPath, settings);
      const automatic = buildScreenshotTimes(video.duration, count, category);
      const times = frames.length ? mergeScreenshotTimes(frames, automatic, { ...video, count }) : automatic;
      if (!times.length) {
        throw new AppError(422, 'Durata del video non rilevata.');
      }
      let useTonemap = video.isHdr && tonemap;
      const options = await resolveLibplacebo(job.options, useTonemap);
      debug(
        `[screens:init] host=${hosts.join('>')} durata=${video.duration.toFixed(3)}s fps=${video.frameRate} hdr=${video.isHdr} ` +
          `dvP5=${video.dvProfile5} libplacebo=${useTonemap && options.libplacebo} scala=${video.scaleWidth}x${video.scaleHeight} tempi=[${times.map((time) => time.toFixed(3)).join(', ')}]`
      );
      progress({ progress: 0, stage: 'start', current: 0, total: times.length });

      if (useTonemap && options.libplacebo && settings.screenshotFfmpegWarmup) {
        // Il primo uso prepara la GPU: farlo a vuoto evita che scada il tempo della prima cattura.
        await captureTo(path.join(dir, 'warmup.png'), videoPath, times[0], { ...video, ...options, tonemap: true }).catch(() => {});
        await fs.rm(path.join(dir, 'warmup.png'), { force: true });
      }

      const shots = [];
      let captured = 0;
      let captureError = null;
      await runPool([...times.entries()], clamp(settings.screenshotProcesses, 1, 8, 1), async ([index, time]) => {
        const number = index + 1;
        const filePath = path.join(dir, `${deriveScreenshotBase(title)}_${String(number).padStart(2, '0')}.png`);
        try {
          const shot = await withTonemapFallback(useTonemap, (withTonemap) =>
            captureTo(filePath, videoPath, time, { ...video, ...options, tonemap: withTonemap })
          );
          if (shot.tonemapError) {
            debug(`[screens:tonemap:fail] #${number} ${shot.tonemapError}`);
            useTonemap = false;
          }
          shots[index] = { filePath, tonemapped: shot.tonemapped };
        } catch (error) {
          // Un punto illeggibile non deve far perdere gli altri screenshot.
          debug(`[screens:extract:fail] #${number} ${error.message}`);
          captureError = error;
        }
        captured += 1;
        progress({ progress: captured / (times.length * 2), stage: 'extract', current: captured, total: times.length });
      });
      const ready = shots.filter(Boolean);
      if (!ready.length && captureError) {
        throw captureError;
      }

      const menus = [];
      for (const [index, source] of menuImages.entries()) {
        // Si lavora su una copia: gli originali non si toccano mai.
        const filePath = path.join(dir, `${deriveScreenshotBase(title)}_menu_${String(index + 1).padStart(2, '0')}${path.extname(source).toLowerCase()}`);
        await fs.copyFile(source, filePath);
        menus.push(filePath);
      }
      if (!menus.length && settings.dvdMenusAuto && isDvdVideo(videoPath)) {
        menus.push(...await captureDvdMenus({ videoPath, dir, title, settings, options }).catch((error) => {
          debug(`[screens:menu:fail] ${error.message}`);
          return [];
        }));
        debug(`[screens:menu] trovati ${menus.length}`);
      }

      const queue = [...ready.map(({ filePath }) => ({ filePath })), ...menus.map((filePath) => ({ filePath, menu: true }))];
      const images = await uploadImages(queue, {
        hosts, getSecret, upload,
        concurrency: Math.round(clamp(settings.imageUploadConcurrency, 0, 10, 0)),
        delayMs: clamp(settings.imageUploadDelay, 0, 60, 0) * 1000,
        minimum: Math.round(clamp(settings.imageUploadMin, 1, 12, 3)),
        onUploaded: (image, done) => {
          debug(image.ok ? `[screens:upload:ok] ${path.basename(image.filePath)} ${image.displayUrl}` : `[screens:upload:fail] ${path.basename(image.filePath)} ${image.error}`);
          progress({ progress: 0.5 + done / (queue.length * 2), stage: 'upload', current: done, total: queue.length, host: image.host });
        }
      });
      const tonemapped = ready.some((shot) => shot.tonemapped);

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
    const { scaleWidth, scaleHeight, frameRate, height, ...video } = await probeFile(await resolveVideo(payload.videoPath), readSettings());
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
    const settings = readSettings();
    const wantsTonemap = payload.tonemap === true;
    const options = await resolveLibplacebo({ ...parseCaptureOptions(payload, settings, videoPath), accurate: false }, wantsTonemap);
    const { value: image } = await withTonemapFallback(wantsTonemap, async (tonemap) => {
      const tonemapFilters = buildTonemapFilters({ ...options, dvProfile5: payload.dvProfile5 === true });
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
    const settings = readSettings();
    const videoPath = await resolveVideo(payload.videoPath);
    const hosts = parseHostList(payload.primaryHost, settings);
    const timeSec = parseTime(payload.timeSec);
    const dir = await jobs.resolveDir(payload.screensOutputDir, { create: true });
    const filePath = path.join(dir, `${deriveScreenshotBase(payload.screensJobTitle)}_manual_${Date.now()}.png`);
    const video = await probeFile(videoPath, settings);
    const wantsTonemap = video.isHdr && payload.tonemap === true;
    const options = await resolveLibplacebo(parseCaptureOptions(payload, settings, videoPath), wantsTonemap);
    await withTonemapFallback(wantsTonemap, (tonemap) => captureTo(filePath, videoPath, timeSec, { ...video, ...options, tonemap }));
    const [image] = await uploadImages([{ filePath }], { hosts, getSecret, upload, minimum: 1 });
    return { ok: image.ok, error: image.error, image: { ...image, manual: true, timeSec } };
  }

  // Come verranno le scritte, con i valori del modulo anche se non ancora salvati.
  async function overlayPreview(payload) {
    const options = {
      overlayEnabled: true,
      overlayTextSize: clamp(Number(payload.overlayTextSize), 1, 100, DEFAULT_SETTINGS.overlayTextSize),
      overlayAlign: payload.overlayAlign,
      overlayLayout: payload.overlayLayout,
      overlayFrameNumber: payload.overlayFrameNumber === true,
      overlayFrameType: payload.overlayFrameType === true,
      overlayTimestamp: payload.overlayTimestamp === true,
      overlayTonemapped: payload.overlayTonemapped === true
    };
    const overlays = buildOverlayFilters(options, { time: 754.5, frameRate: 24, height: 720, tonemapped: true });
    if (!overlays.length) {
      throw new AppError(400, 'Attiva almeno una scritta.');
    }
    const image = await runFfmpeg(
      ['-f', 'lavfi', '-i', 'gradients=s=1280x720:c0=0x24344d:c1=0x8a6a4a:x0=0:y0=0:x1=1280:y1=720:n=2', '-frames:v', '1',
        '-vf', overlays.join(','), '-q:v', '3', '-c:v', 'mjpeg', '-f', 'image2pipe', 'pipe:1'],
      PREVIEW_TIMEOUT_MS,
      { binary: true }
    );
    return { ok: true, dataUrl: `data:image/jpeg;base64,${image.toString('base64')}` };
  }

  return { parseGenerate, generate, probe, preview, capture, overlayPreview };
}

module.exports = { createScreenshots };
