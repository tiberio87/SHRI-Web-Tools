'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { createJobs } = require('../server/services/jobs');
const { createScreenshots } = require('../server/services/screenshots');
const { uploadImage } = require('../server/services/image-hosts');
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
  await assert.rejects(screenshots.parseReupload({ host: 'imgbb', images: [{ filePath: video }] }), { status: 403 });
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
