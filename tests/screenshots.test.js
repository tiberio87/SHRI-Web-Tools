'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { createJobs } = require('../server/services/jobs');
const { createScreenshots } = require('../server/services/screenshots');
const { parseHosts, uploadImage, uploadImages, verifyImageHostKey } = require('../server/services/image-hosts');
const { buildOverlayFilters, formatTime } = require('../server/services/overlays');
const { pickMenus } = require('../server/services/dvd-menus');
const { createSettings } = require('../server/settings');
const { fakeNet } = require('./helpers/fake-net');
const { hasTools, tempDir, tree, write } = require('./helpers/temp');

const skip = !hasTools('ffmpeg') && 'ffmpeg non disponibile';
const tools = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' };

function setup(t, options = {}) {
  const outputDir = tempDir(t, 'jobs');
  const video = path.join(outputDir, '..', 'video.mkv');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=10:d=20', '-c:v', 'libx264', '-preset', 'ultrafast', video]);
  const uploads = [];
  const screenshots = createScreenshots({
    resolveVideo: async (input) => input,
    jobs: createJobs({ outputDir }),
    tools,
    getSecret: () => 'chiave',
    upload: async (filePath, host) => {
      uploads.push({ name: path.basename(filePath), host, png: fs.readFileSync(filePath).subarray(1, 4).toString() });
      return { ok: true, host, displayUrl: `https://img.test/${uploads.length}.png`, viewerUrl: '', rawUrl: '', error: '' };
    },
    ...options
  });
  return { outputDir, video, uploads, screenshots, dir: path.join(outputDir, 'Film.2020') };
}

test('screenshot: serie completa su un host finto', { skip }, async (t) => {
  const progress = [];
  const { screenshots, uploads, video, dir, outputDir } = setup(t, { onProgress: (data) => progress.push(data) });
  const job = await screenshots.parseGenerate({
    videoPath: video, screensOutputDir: dir, screensJobTitle: 'Film.2020', primaryHost: 'imgbb', count: 3, requestId: 'r1'
  });
  const result = await screenshots.generate(job);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.images.length, 3);
  assert.deepEqual(uploads.map((item) => [item.host, item.png]), Array(3).fill(['imgbb', 'PNG']));
  assert.equal(tree(outputDir).filter((name) => name.endsWith('.png')).length, 3);
  assert.match(fs.readFileSync(path.join(dir, 'image_urls.txt'), 'utf8'), /\[3\] https:\/\/img\.test\/3\.png/);
  assert.deepEqual({ ...progress.at(-1) }, { requestId: 'r1', progress: 1, stage: 'done', current: 3, total: 3 });
});

test('screenshot: un fotogramma illeggibile non fa perdere gli altri', { skip }, async (t) => {
  const { runTool } = require('../server/services/process');
  let broken = (args) => args.at(-1).endsWith('_02.png');
  const { screenshots, video, dir } = setup(t, {
    run: (command, args, options) =>
      broken(args) ? Promise.resolve({ code: 1, stdout: '', stderr: 'settore illeggibile' }) : runTool(command, args, options)
  });
  const payload = { videoPath: video, screensOutputDir: dir, screensJobTitle: 'Film', primaryHost: 'imgbb', count: 4 };
  const partial = await screenshots.generate(await screenshots.parseGenerate(payload));
  assert.equal(partial.ok, true);
  assert.equal(partial.images.length, 3);
  broken = (args) => args.at(-1).endsWith('.png');
  assert.deepEqual(await screenshots.generate(await screenshots.parseGenerate(payload)), { ok: false, error: 'settore illeggibile' });
});

test('screenshot: analisi, anteprima e cattura manuale', { skip }, async (t) => {
  const { screenshots, uploads, video, dir } = setup(t);
  const probe = await screenshots.probe({ videoPath: video });
  assert.ok(Math.abs(probe.duration - 20) < 0.5);
  assert.equal(probe.isHdr, false);
  const preview = await screenshots.preview({ videoPath: video, timeSec: 5, previewWidth: 200 });
  assert.match(preview.dataUrl, /^data:image\/jpeg;base64,\/9j\//);
  assert.equal(uploads.length, 0, "l'anteprima non carica nulla");
  const shot = await screenshots.capture({ videoPath: video, timeSec: 5, primaryHost: 'ptscreens', screensOutputDir: dir, screensJobTitle: 'Film' });
  assert.equal(shot.image.host, 'ptscreens');
  assert.ok(fs.existsSync(shot.image.filePath));
  await assert.rejects(screenshots.preview({ videoPath: video, timeSec: 500 }), /Nessun fotogramma/);
});

test('screenshot: se la conversione HDR fallisce salva comunque il fotogramma', { skip }, async (t) => {
  const { screenshots, video } = setup(t);
  const calls = [];
  const { runTool } = require('../server/services/process');
  const failing = createScreenshots({
    resolveVideo: async (input) => input,
    tools,
    getSettings: () => ({ screenshotLibplacebo: false }),
    run: async (command, args, options) => {
      calls.push(args.join(' '));
      return args.join(' ').includes('tonemap') ? { code: 1, stdout: Buffer.alloc(0), stderr: 'tonemap rotto' } : runTool(command, args, options);
    }
  });
  assert.equal((await failing.preview({ videoPath: video, timeSec: 1, tonemap: true })).ok, true);
  assert.equal(calls.length, 2);
  assert.equal((await screenshots.preview({ videoPath: video, timeSec: 1 })).ok, true);
});

test('screenshot: riconosce e converte i video HDR anche senza metadati HDR10', { skip }, async (t) => {
  const { screenshots, video, dir } = setup(t);
  execFileSync('ffmpeg', [
    '-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=10:d=4',
    '-vf', 'format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc:range=tv',
    '-c:v', 'libx265', '-preset', 'ultrafast',
    '-x265-params', 'log-level=none:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc', video
  ]);
  const job = await screenshots.parseGenerate({ videoPath: video, screensOutputDir: dir, primaryHost: 'imgbb', count: 2 });
  const result = await screenshots.generate(job);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.tonemapped, true);
});

test('screenshot: percorsi e host imposti dal browser vengono rifiutati', { skip }, async (t) => {
  const { screenshots, video, dir, outputDir } = setup(t);
  const base = { videoPath: video, screensOutputDir: dir, primaryHost: 'imgbb' };
  await assert.rejects(screenshots.parseGenerate({ ...base, screensOutputDir: path.dirname(outputDir) }), { status: 403 });
  await assert.rejects(screenshots.parseGenerate({ ...base, primaryHost: 'https://altrove.test' }), { status: 400 });
  const { screenshots: noHost, dir: otherDir } = setup(t, { getSettings: () => ({ imageHosts: '' }) });
  await assert.rejects(noHost.parseGenerate({ ...base, screensOutputDir: otherDir, primaryHost: '' }), /host immagini/);
});

test('host immagini: formato delle richieste e chiave assente dagli errori', async (t) => {
  const file = path.join(tempDir(t), 'a.png');
  fs.writeFileSync(file, 'finta');
  let status = 200;
  const calls = fakeNet(t, {
    'api.imgbb.com': () =>
      new Response(JSON.stringify({ success: status === 200, data: { url: 'https://i.test/raw.png', display_url: 'https://i.test/d.png', url_viewer: 'https://i.test/v' } }), { status })
  });
  const ok = await uploadImage(file, 'imgbb', () => 'segreta');
  assert.equal(ok.ok, true, ok.error);
  assert.equal(ok.viewerUrl, 'https://i.test/v');
  assert.ok(calls[0].options.body instanceof FormData);
  status = 400;
  const failed = await uploadImage(file, 'imgbb', () => 'segreta');
  assert.equal(failed.ok, false);
  assert.ok(!failed.error.includes('segreta'));
});

test('cartelle di lavoro: solo un livello, nomi previsti e nessun symlink', async (t) => {
  const outputDir = tempDir(t, 'jobs');
  const outside = path.join(outputDir, '..', 'fuori');
  write(outside, { 'image_data.json': 'segreto' });
  const jobs = createJobs({ outputDir });
  const inJob = (name) => path.join(outputDir, 'Film', name);
  await jobs.write({ filePath: inJob('image_data.json'), content: '{"a":1}' });
  assert.equal((await jobs.read({ filePath: inJob('image_data.json') })).content, '{"a":1}');
  assert.deepEqual(tree(outputDir), ['Film/image_data.json']);
  assert.equal((await jobs.read({ filePath: inJob('DEBUG.txt') })).ok, false);

  await assert.rejects(jobs.write({ filePath: inJob('script.sh'), content: 'x' }), { status: 403 });
  await assert.rejects(jobs.write({ filePath: path.join(outputDir, 'DEBUG.txt'), content: 'x' }), { status: 403 });
  await assert.rejects(jobs.read({ filePath: `${outputDir}/Film/../../fuori/image_data.json` }), { status: 403 });
  await assert.rejects(jobs.removeScreenshot({ filePath: inJob('image_data.json') }), { status: 403 });
  fs.symlinkSync(outside, path.join(outputDir, 'Link'));
  await assert.rejects(jobs.read({ filePath: path.join(outputDir, 'Link', 'image_data.json') }), { status: 403 });
  fs.symlinkSync(path.join(outside, 'image_data.json'), inJob('MEDIAINFO.txt'));
  await assert.rejects(jobs.write({ filePath: inJob('MEDIAINFO.txt'), content: 'x' }), { status: 403 });
  assert.equal(fs.readFileSync(path.join(outside, 'image_data.json'), 'utf8'), 'segreto');
});

test('screenshot: fotogrammi scelti a mano e menu del disco', { skip }, async (t) => {
  const { parseFrameList, mergeScreenshotTimes } = require('../server/services/frame');
  const { createPathGuard } = require('../server/paths');
  const at = (text, count = 3) => mergeScreenshotTimes(parseFrameList(text), [2, 6, 10, 14], { duration: 20, frameRate: 10, count });
  assert.deepEqual(at('50, 0:08', 2), [5, 8]);
  assert.equal(at('60', 4).length, 4, 'gli altri li sceglie da solo');
  assert.throws(() => parseFrameList('12, abc'), /"abc"/);
  assert.throws(() => at('500'), /oltre la fine/);

  const root = tempDir(t);
  write(root, { 'menu/1.png': 'uno', 'menu/2.JPG': 'due', 'menu/note.txt': 'x', 'vuota/x.txt': 'x' });
  const { screenshots, uploads, video, dir } = setup(t, { guard: createPathGuard([root]) });
  const payload = { videoPath: video, screensOutputDir: dir, screensJobTitle: 'Film', primaryHost: 'imgbb', count: 3, frames: '10, 0:05', menusDir: path.join(root, 'menu') };
  const result = await screenshots.generate(await screenshots.parseGenerate(payload));
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.images.map((image) => Boolean(image.menu)), [false, false, false, true, true]);
  assert.deepEqual(uploads.slice(3).map(({ name }) => name), ['Film_menu_01.png', 'Film_menu_02.jpg']);
  assert.equal(fs.readFileSync(path.join(root, 'menu/1.png'), 'utf8'), 'uno');
  await assert.rejects(screenshots.parseGenerate({ ...payload, menusDir: path.join(root, 'vuota') }), /PNG o JPG/);
  await assert.rejects(screenshots.parseGenerate({ ...payload, menusDir: path.dirname(root) }));
});

test('host immagini: OnlyImage e imgbox, con una sola galleria per serie', async (t) => {
  const dir = tempDir(t);
  const files = ['a.png', 'b.png', 'grande.png'].map((name) => path.join(dir, name));
  files.forEach((file) => fs.writeFileSync(file, Buffer.alloc(file.includes('grande') ? 11 * 1024 * 1024 : 9)));
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
  const calls = fakeNet(t, {
    'onlyimage.org': () => json({ file: { url: 'https://o.test/raw.png' }, display: { url: 'https://o.test/d.png' }, url_viewer: 'https://o.test/v' }),
    'imgbox.com': (url) => {
      if (String(url).endsWith('/upload/process')) {
        return json({ files: [{ original_url: 'https://i.test/o.png', thumbnail_url: 'https://i.test/t.png', url: 'https://imgbox.com/x' }] });
      }
      return String(url).includes('token')
        ? json({ token_id: 5, token_secret: 's', gallery_id: 'g', gallery_secret: 'gs' })
        : new Response('<head><meta content="CSRF1" name="csrf-token" /></head>', { headers: { 'set-cookie': 'sess=abc; path=/' } });
    }
  });
  const only = await uploadImage(files[0], 'onlyimage', () => 'segreta');
  assert.deepEqual([only.ok, only.displayUrl, only.viewerUrl], [true, 'https://o.test/d.png', 'https://o.test/v'], only.error);
  assert.equal(calls[0].options.headers['X-API-Key'], 'segreta');
  assert.equal(calls[0].options.body.get('file').name, 'a.png');

  calls.length = 0;
  const results = await uploadImages(files.map((filePath) => ({ filePath })), { hosts: ['imgbox'], getSecret: () => '', minimum: 3 });
  assert.deepEqual(results.map(({ ok }) => ok), [true, true, false]);
  assert.equal(results[0].viewerUrl, 'https://imgbox.com/x');
  assert.match(results[2].error, /imgbox: immagine di 11\.0 MB/);
  assert.equal(calls.length, 4, 'pagina, galleria e due immagini');
  const sent = calls.at(-1).options;
  assert.equal(sent.headers['X-CSRF-Token'], 'CSRF1');
  assert.equal(sent.headers.cookie, 'sess=abc');
  assert.equal(sent.body.get('token_id'), '5');
  assert.equal(verifyImageHostKey.imgbox, undefined, 'niente chiave, niente verifica');
});

test('host immagini: ordine, riserva solo per le immagini mancanti, minimo e contemporaneità', async () => {
  assert.deepEqual(parseHosts('imgbox, altro,imgbb,imgbox'), ['imgbox', 'imgbb']);
  const run = async (minimum, broken, concurrency = 2) => {
    const calls = [];
    let active = 0;
    let peak = 0;
    const upload = async (filePath, host) => {
      calls.push(`${host}:${filePath}`);
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return host === 'ptscreens' && broken.includes(filePath) ? { ok: false, host, error: `${host}: no` } : { ok: true, host, displayUrl: 'u', error: '' };
    };
    const images = await uploadImages(['1', '2', '3', '4'].map((filePath) => ({ filePath })), { hosts: ['ptscreens', 'imgbox'], getSecret: () => '', minimum, concurrency, upload });
    return { calls, peak, images };
  };
  const all = await run(4, ['2']);
  assert.deepEqual(all.images.map(({ host }) => host), ['ptscreens', 'imgbox', 'ptscreens', 'ptscreens']);
  assert.equal(all.calls.length, 5);
  assert.equal(all.peak, 2);
  const enough = await run(3, ['2'], 1);
  assert.deepEqual([enough.calls.length, enough.peak, enough.images[1].ok], [4, 1, false]);
});

test('scritte sugli screenshot: contenuto, posizione e immagine vera', { skip }, async (t) => {
  const base = { overlayEnabled: true, overlayTextSize: 18, overlayAlign: 'right', overlayLayout: 'stacked', overlayFrameNumber: true, overlayTimestamp: true, overlayTonemapped: true };
  const info = { time: 62.5, frameRate: 24, height: 2160, tonemapped: false };
  assert.equal(formatTime(3661.0004), '1:01:01.000');
  const stacked = buildOverlayFilters(base, info);
  assert.equal(stacked.length, 2, "l'avviso HDR solo se convertito");
  assert.match(stacked[0], /Fotogramma 1500.*fontsize=36.*x=w-tw-36/);
  assert.equal(buildOverlayFilters({ ...base, overlayLayout: 'inline' }, { ...info, tonemapped: true }).length, 1);
  assert.deepEqual(buildOverlayFilters({ ...base, overlayEnabled: false }, info), []);

  const settings = { ...base, overlayFrameType: true };
  const plain = setup(t);
  const written = setup(t, { getSettings: () => settings });
  const shoot = async ({ screenshots, video, dir }) => fs.readFileSync((await screenshots.capture({ videoPath: video, timeSec: 5, screensOutputDir: dir, screensJobTitle: 'F' })).image.filePath);
  assert.notDeepEqual(await shoot(written), await shoot(plain));
  assert.match((await plain.screenshots.overlayPreview(settings)).dataUrl, /^data:image\/jpeg;base64,\/9j\//);
  await assert.rejects(plain.screenshots.overlayPreview({}), /almeno una scritta/);
});

test('screenshot: senza Vulkan usa la conversione software, con le impostazioni scelte', { skip }, async (t) => {
  const { runTool } = require('../server/services/process');
  const calls = [];
  const { screenshots, video } = setup(t, {
    getSettings: () => ({ screenshotAlgorithm: 'hable', screenshotDesat: 3, screenshotFfmpegLimit: true }),
    run: (command, args, options) => {
      calls.push(args.join(' '));
      return args.includes('vulkan') ? Promise.resolve({ code: 1, stdout: '', stderr: 'no vulkan' }) : runTool(command, args, options);
    }
  });
  await screenshots.preview({ videoPath: video, timeSec: 1, tonemap: true });
  await screenshots.preview({ videoPath: video, timeSec: 2, tonemap: true });
  assert.equal(calls.filter((call) => call.includes('vulkan')).length, 1, 'il controllo si fa una volta sola');
  assert.match(calls[1], /-threads 1 .*tonemap=tonemap=hable:desat=3/);
});

test('DVD: menu catturati da soli, senza pagine nere, e proporzioni corrette', { skip }, async (t) => {
  assert.deepEqual(pickMenus([['a1', 'a2', 'a3'], ['b1']], 3), ['a1', 'a2', 'b1']);
  const { createPathGuard } = require('../server/paths');
  const root = tempDir(t);
  const { screenshots, uploads, dir } = setup(t, { guard: createPathGuard([root]) });
  const disc = path.join(root, 'VIDEO_TS');
  fs.mkdirSync(disc);
  const make = (name, inputs, sources = inputs.map((input) => `${input}s=720x576:r=25:d=2`)) => execFileSync('ffmpeg', [
    '-v', 'error', ...sources.flatMap((source) => ['-f', 'lavfi', '-i', source]),
    '-filter_complex', `${inputs.map((_, index) => `[${index}]`).join('')}concat=n=${inputs.length},setsar=64/45`,
    '-c:v', 'mpeg2video', '-b:v', '4M', '-f', 'dvd', path.join(disc, name)
  ]);
  make('VIDEO_TS.VOB', ['color=black:', 'color=blue:', 'smptebars=']);
  make('VTS_01_1.VOB', ['testsrc2=']);
  const payload = { videoPath: path.join(disc, 'VTS_01_1.VOB'), screensOutputDir: dir, screensJobTitle: 'Film', count: 3 };
  const result = await screenshots.generate(await screenshots.parseGenerate(payload));
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.images.map(({ menu }) => Boolean(menu)), [false, false, false, true, true]);
  assert.equal(uploads[0].host, 'ptscreens', "l'host predefinito");
  const size = (file) => { const png = fs.readFileSync(file); return [png.readUInt32BE(16), png.readUInt32BE(20)]; };
  assert.deepEqual(size(result.images[0].filePath), [1024, 576]);
  assert.deepEqual(size(result.images[4].filePath), [1024, 576]);
  assert.deepEqual(tree(disc), ['VIDEO_TS.VOB', 'VTS_01_1.VOB'], 'il disco non si tocca');
});

test('impostazioni: i due host della 6.4 diventano un elenco, Radarr e Sonarr partono spenti', (t) => {
  const dataDir = tempDir(t);
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ imageHostPrimary: 'imgbb', imageHostFallback: 'ptscreens', radarrUrl: 'http://radarr:7878' }));
  const settings = createSettings({ dataDir });
  const values = settings.getPublic();
  assert.equal(values.imageHosts, 'imgbb,ptscreens');
  assert.deepEqual([values.radarrEnabled, values.sonarrEnabled, values.radarrUrl], [false, false, 'http://radarr:7878']);
  settings.update({ imageHosts: '' });
  assert.equal(createSettings({ dataDir }).getPublic().imageHosts, '', 'una scelta vuota non torna indietro');
  assert.equal(createSettings({ dataDir: tempDir(t) }).getPublic().imageHosts, 'ptscreens');
});

test('la conversione con libplacebo tiene spento il recupero del contrasto, che lascia barre', () => {
  const { buildScreenshotFilters } = require('../server/services/frame');
  assert.match(buildScreenshotFilters({ tonemap: true, libplacebo: true }), /^libplacebo=[^,]*:contrast_recovery=0:/);
});
