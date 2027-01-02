import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window ??= {};
globalThis.document ??= { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
const { areTitlesSimilar } = await import('../app/renderer/title-match.js');
const { inferRelease } = await import('../app/renderer/parsing-tools.js');

test('titoli: un seguito numerato e il suo sottotitolo sono lo stesso film', () => {
  assert.equal(areTitlesSimilar('Come un gatto in Tangenziale 2', 'Come un gatto in tangenziale - Ritorno a Coccia di Morto'), true);
  assert.equal(areTitlesSimilar('Perché no', 'Perche no'), true);
  assert.equal(areTitlesSimilar('Tutto il mio folle amore', 'Altro titolo'), false);
  assert.equal(areTitlesSimilar('Gatti', 'Il ritorno dei gatti'), false);
  assert.equal(areTitlesSimilar('Dune', 'Dune - Parte due'), true);
  assert.equal(areTitlesSimilar('Il gatto nero', 'Il padrino parte seconda'), false);
});

test('disco senza MediaInfo: la sorgente si ricava dalla risoluzione', () => {
  const infer = (resolution, name = 'Film 2021 FULL DISC') => inferRelease({ type: 'Full Disc', resolution, names: [name] });
  assert.deepEqual(infer('1080p'), { format: 'Full Disc', source: 'BluRay' });
  assert.equal(infer('1080i').source, 'BluRay');
  assert.equal(infer('2160p').source, 'UHD BluRay');
  assert.equal(infer('576i').source, '');
  assert.equal(inferRelease({ type: 'Encode', resolution: '1080p', names: ['Film 2021'] }).source, '');
});

test('BD Untouched e VU sono Remux anche se sul tracker il tipo è Full Disc', async () => {
  const { detectFormatFromName } = await import('../app/renderer/parsing-tools.js');
  const infer = (name, values = {}) => inferRelease({ type: 'Full Disc', resolution: '1080p', names: [name], ...values });
  for (const name of ['Film 2010 BD Untouched 1080p AVC DTS-HD-GRP', 'Film.2010.BluRay.1080p.VU.AVC-GRP', 'Film.2010.VU1080.mkv', 'Film_2010_BD_UNTOUCHED.m2ts']) {
    assert.deepEqual(infer(name), { format: 'Remux', source: 'BluRay' }, name);
    assert.equal(detectFormatFromName(name), 'Remux', name);
  }
  assert.equal(infer('Film BD Untouched', { type: 'Encode' }).format, 'Remux');
  assert.equal(infer('Film 2010 1080p', { type: 'REMUX' }).format, 'Remux', 'tipo del tracker in maiuscolo');
  assert.equal(infer('Film VU', { resolution: '' }).source, 'BluRay', 'sorgente anche senza risoluzione');
  assert.equal(infer('Film 2160p VU', { resolution: '' }).source, 'UHD BluRay');
  // Un disco vero si vede dai file.
  assert.equal(infer('Film BD Untouched', { files: ['Film/BDMV/STREAM/00001.m2ts'] }).format, 'Full Disc');
  assert.equal(infer('Film BD Untouched', { files: ['Film.iso'] }).format, 'Full Disc');
  assert.equal(infer('Film Untouched FULL DISC').format, 'Full Disc');
  // Non tutti i VU sono Video Untouched.
  assert.equal(infer('Deja Vu 2006 1080p Blu-ray AVC').format, 'Full Disc');
  assert.equal(infer('DEJA VU 2006 1080p Blu-ray AVC').format, 'Full Disc');
  assert.equal(infer('Serie S01 1080p WEB-DL Untouched', { type: 'WEB-DL' }).format, 'WEB-DL');
});

test('Netflix: riconosce i parametri x264 delle tracce originali', async () => {
  const { hasNetflixEncode } = await import('../app/renderer/media-utils.js');
  const settings = 'cabac=1 / ref=4 / deblock=1:0:0 / analyse=0x3:0x111 / me=umh / subme=10 / psy=1 / psy_rd=1.00:0.00 / mixed_ref=1 / me_range=120 / chroma_me=1 / trellis=2 / 8x8dct=1 / cqm=0 / deadzone=21,11 / fast_pskip=1 / chroma_qp_offset=-2 / threads=12 / lookahead_threads=3 / sliced_threads=0 / nr=0 / decimate=1 / interlaced=0 / bluray_compat=0 / stitchable=1 / constrained_intra=0 / bframes=16 / b_pyramid=2 / b_adapt=2 / b_bias=0 / direct=3 / weightb=1 / open_gop=0 / weightp=2 / keyint=250 / keyint_min=126 / scenecut=0 / intra_refresh=0 / rc_lookahead=250 / rc=crf / mbtree=1 / crf=16.0 / qcomp=0.50 / qpmin=6 / qpmax=51 / qpstep=4 / vbv_maxrate=20000 / vbv_bufsize=25000 / crf_max=0.0 / nal_hrd=vbr / filler=0 / ip_ratio=1.40 / aq=1:0.80';
  const info = (text, key = 'Encoded_Library_Settings') => ({ media: { track: [{ '@type': 'Video', Format: 'AVC', [key]: text }] } });
  assert.equal(hasNetflixEncode(info(settings)), true);
  assert.equal(hasNetflixEncode(info(settings, 'Encoding_Settings')), true, 'MediaInfo del tracker');
  assert.equal(hasNetflixEncode(info(settings.replace('keyint=250 / keyint_min=126', 'keyint=240 / keyint_min=121'))), true, 'altro frame rate');
  for (const [from, to] of [['crf=16.0', 'crf=18.0'], ['stitchable=1', 'stitchable=0'], ['nal_hrd=vbr', 'nal_hrd=none']]) {
    assert.equal(hasNetflixEncode(info(settings.replace(from, to))), false, to);
  }
  assert.equal(hasNetflixEncode(info('')), false);
  assert.equal(hasNetflixEncode(null), false);
});
