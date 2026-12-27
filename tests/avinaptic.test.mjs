import test from 'node:test';
import assert from 'node:assert/strict';
import { convertAvinapticReport, isAvinapticReport } from '../app/renderer/avinaptic.js';
import { getTrackChannels, mapAudioCodec, mapVideoCodec } from '../app/renderer/media-utils.js';
import { inferRelease } from '../app/renderer/parsing-tools.js';
import { createRenameTools } from '../app/renderer/rename.js';
import { parseMediaInfoText } from '../app/renderer/tracker-analysis.js';

// "dаta" ha una "а" cirillica, come nei rapporti copiati da certi siti.
const ITALIAN = `[ Info sul file ]

Nome: Film.Prova.2019.iTALiAN.BDRip.XviD-GRP.avi
dаta: Tue, 31 Mar 2020 11:24:42 +0200
Dimensione: 1,467,673,936 bytes (1399.682938 MiB)

[ Info generiche ]

Durata: 01:42:50 (6169.544545 s)
Contenitore: AVI OpenDML
ISFT: Lavf58.29.100

[ Traccia video ]

FourCC: XVID/XVID
Risoluzione: 640 x 320
Display aspect ratio: 2:1 = 2
Framerate: 23.976 fps
Totale frames: 147,921
Dimensione stream: 966,926,934 bytes (922.133383 MiB)
Bitrate: 1253.806568 kbps
Qf: 0.255343

[ Traccia audio ]

Audio tag: 0x2000 (AC3)
Canali: 6
Dimensione stream: 493,562,880 bytes (470.698242 MiB)
Tipo di bitstream (bs): AC3
Durata: 01:42:50 (6169.536 s)
Bitrate (bs): 640 kbps CBR
Freq. campionamento (bs): 48000 Hz
Modo (bs): 3 front, 2 rear, 1 LFE

[ Bitstream video ]

Tipo di bitstream: MPEG-4 Part 2
User dаta: XviD0067
Packed bitstream: No
QPel: No
GMC: No
Interlacciamento: No
Quant type: MPEG
Max B-VOPs consecutivi: 1

Rapporto creato da AVInaptic (18-12-2011) in data 31-03-2020 11:26:09`;

const ENGLISH = `[ About file ]
Name: Serie.S01E02.avi
Filesize: 366,968,832 bytes (349.969 MiB)
[ Generic infos ]
Play duration: 00:42:05 (2525.44 s)
Container type: AVI
[ Video track ]
FourCC: DX50/divx
Resolution: 624 x 352
Framerate: 25 fps
Bitrate: 1025.12 kbps
[ Audio track ]
Audio tag: 0x55 (MP3)
Channels: 2
Bitstream type (bs): MPEG-1 Layer III
Bitrate (bs): 128 kbps VBR
[ Audio track ]
Audio tag: 0x2000 (AC3)
Bitrate (bs): 192 kbps CBR
Mode (bs): 2 front, 0 rear, 0 LFE
[ Video bitstream ]
Bitstream type: MPEG-4 Part 2
User data: DivX503b1393p
Interlaced: No`;

// Così copiano il rapporto certi siti: senza parentesi né due punti, e con i nomi lunghi a capo.
const PLAIN_MKV = `Info sul file

Nome Film.Prova.2018.FULL.HD.1080p.DTS+AC3.ITA.ENG.
SUB.GRP.mkv
Data Mon, 05 Nov 2018 23:51:54 +0100
Dimensione 16,612,864,172 bytes (15843.261883 MiB)

Info generiche

Durata 02:01:31 (7291.136 s)
Contenitore matroska
Totale tracce 5
Traccia n. 1 video (V_MPEG4/ISO/AVC) [1080p] {eng}
Traccia n. 2 audio (A_DTS) [DTS ITA] {ita}
Traccia n. 3 audio (A_AC3) {ger}
Traccia n. 4 subtitle (S_TEXT/UTF8) [SUB ITA [forced]] {ita}
Traccia n. 5 subtitle (S_VOBSUB) {und}
Muxing library libebml v1.3.6 + libmatroska v1.4.9
Writing application mkvmerge v28.0.0 ('Voice In My Head') 64-bit

Dati rilevanti

Risoluzione 1920 x 1036

Traccia video

Codec ID V_MPEG4/ISO/AVC
Risoluzione 1920 x 1036
Display aspect ratio 480:259 = 1.853282 (~1.85:1)
Framerate 24 fps
Dimensione stream 11,337,957,105 bytes (10812.718492 MiB)
Durata 02:01:31 (7291.04155 s)
Bitrate (bs) 12440.425174 kbps

Traccia audio nr. 1

Codec ID A_DTS
Freq. campionamento 48000 Hz
Canali 6
Dimensione campioni 16-bit
Tipo di bitstream (bs) DTS
Bitrate (bs) 1536 kbps CBR
Modo (bs) C + L + R+ SL+SR

Traccia audio nr. 2

Codec ID A_AC3
Canali 6
Tipo di bitstream (bs) AC3
Bitrate (bs) 640 kbps CBR
Modo (bs) 3 front, 2 rear, 1 LFE

Bitstream video

Tipo di bitstream MPEG-4 Part 10
User data x264 | core 157 r2935 545de2f | H.264/MPEG-4 AVC codec
User data options: | cabac=0 | ref=1 | deblock=0:0:0
User data interlaced=0 | rc=2pass
Profile Baseline@L4.1
Num ref frames 1
Chroma format YUV 4:2:0

File allegato

Nome file ..png
Dimensione 80,440 bytes

Edition entry

Capitoli
00:00:00,000-00:10:11,125 00:00:00.000 {und}
00:10:11,125-02:01:31,136 Finale {ita}

Rapporto creato da AVInaptic (18-12-2011) in data 5-11-2018 23:56:58`;

const track = (text, type) => parseMediaInfoText(text).media.track.filter((item) => item['@type'] === type);

test('AVInaptic: il rapporto diventa un MediaInfo che il resto dell’app capisce', () => {
  assert.ok(isAvinapticReport(ITALIAN) && !isAvinapticReport('General\nComplete name : x.mkv'));
  assert.equal(convertAvinapticReport('testo qualsiasi'), '');
  const text = convertAvinapticReport(ITALIAN);
  for (const line of ['File size : 1.37 GiB', 'Overall bit rate : 1 903 kb/s', 'Format settings, Matrix : Default (MPEG)', 'Writing library : XviD 67', 'Stream size : 922 MiB (66%)', 'Bit rate mode : Constant', 'ReportBy : AVInaptic (18-12-2011), converted by SHRI Web Tools']) {
    assert.ok(text.replace(/ +/g, ' ').includes(line), line);
  }
  const [general] = track(text, 'General');
  const [video] = track(text, 'Video');
  const [audio] = track(text, 'Audio');
  assert.equal(general.Complete_name, 'Film.Prova.2019.iTALiAN.BDRip.XviD-GRP.avi');
  assert.deepEqual([video.BitRate, video.BitDepth, video.DisplayAspectRatio, video.FrameRate], [1254000, 8, 2, 23.976]);
  assert.equal(general.Duration, 6120);
  assert.deepEqual([mapVideoCodec(video, 'Encode'), mapAudioCodec(audio), getTrackChannels(audio), audio.BitRate], ['XviD', 'DD', '5.1', 640000]);
});

test('AVInaptic: rapporto inglese, DivX e due tracce audio; ciò che manca non si inventa', () => {
  const text = convertAvinapticReport(ENGLISH);
  const [video] = track(text, 'Video');
  const audio = track(text, 'Audio');
  assert.equal(mapVideoCodec(video, 'Encode'), 'DivX');
  assert.deepEqual(audio.map(mapAudioCodec), ['MP3', 'DD']);
  assert.deepEqual(audio.map(getTrackChannels), ['2.0', '2.0']);
  assert.match(text, /Audio #2/);
  assert.deepEqual(audio.map(({ Language }) => Language), ['Italian', undefined], 'solo la prima traccia');
  assert.doesNotMatch(text, /undefined|NaN|Sampling rate|Display aspect/);
});

test('AVInaptic: rapporto senza parentesi e due punti di un MKV, con lingue, sottotitoli e capitoli', () => {
  assert.ok(isAvinapticReport(PLAIN_MKV));
  const text = convertAvinapticReport(PLAIN_MKV);
  const flat = text.replace(/ +/g, ' ');
  for (const line of ['Format : Matroska', 'File size : 15.5 GiB', 'Bit rate : 12 440 kb/s', 'Display aspect ratio : 1.85:1', 'Writing library : x264 core 157 r2935 545de2f', 'Encoding settings : cabac=0 / ref=1 / deblock=0:0:0 / interlaced=0 / rc=2pass', 'Scan type : Progressive', 'Channel layout : C L R Ls Rs LFE', 'Title : SUB ITA [forced]', '00:10:11.125 : Finale']) {
    assert.ok(flat.includes(line), line);
  }
  const [general] = track(text, 'General');
  const [video] = track(text, 'Video');
  assert.equal(general.Complete_name, 'Film.Prova.2018.FULL.HD.1080p.DTS+AC3.ITA.ENG.SUB.GRP.mkv');
  assert.equal(general.MenuCount, 1);
  assert.equal(mapVideoCodec(video, 'Encode'), 'x264');
  assert.deepEqual(track(text, 'Audio').map((item) => [mapAudioCodec(item), getTrackChannels(item), item.Language]), [['DTS', '5.1', 'Italian'], ['DD', '5.1', 'German']]);
  assert.deepEqual(track(text, 'Text').map(({ Language }) => Language), ['Italian', undefined]);
  const remux = inferRelease({ type: 'Remux', names: [general.Complete_name, 'Film BluRay'], video, preferNames: true });
  assert.deepEqual(remux, { format: 'Encode', source: 'BluRay' }, 'la firma x264 smentisce il Remux');
});

test('titolo di un AVI: formato e sorgente secondo il regolamento', () => {
  const xvid = (rate) => ({ CodecID: 'XVID', FrameRate: rate });
  const infer = (type, name, video = xvid(25)) => Object.values(inferRelease({ type, names: [name], video })).join(' | ');
  assert.equal(infer('Encode', 'Film.BDRip.XviD-GRP'), 'Encode | BluRay');
  assert.equal(infer('Altro', 'Film BRRip XviD-GRP'), 'Encode | BluRay');
  assert.equal(infer('Encode', 'Film.DVDRip.XviD-GRP'), 'Encode | PAL DVD');
  assert.equal(infer('Encode', 'Film.DVDRip.XviD-GRP', xvid(29.97)), 'Encode | NTSC DVD');
  assert.equal(infer('Encode', 'Film.DVDRip.XviD-GRP', null), 'Encode | DVD');
  assert.equal(infer('Full Disc', 'Film.BDRip.XviD-GRP'), 'Encode | BluRay', 'un XviD non è un disco');
  assert.equal(infer('Full Disc', 'Film.Blu-ray.avi', null), 'Encode | BluRay');
  assert.equal(infer('Full Disc', 'Film 1080p Blu-ray AVC-GRP', null), 'Full Disc | BluRay');
  assert.equal(infer('HDTV', 'Serie.S01E01.HDTV.XviD-GRP'), 'HDTV | HDTV');
  const report = inferRelease({ type: 'HDTV', names: ['Film.BDRip.XviD.avi', 'Film HDTV'], video: xvid(25), preferNames: true });
  assert.deepEqual(report, { format: 'Encode', source: 'BluRay' }, 'il rapporto vince sul tracker');
  assert.equal(infer('', 'Serie.S01E01.HDTVRip.XviD-GRP'), 'Encode | HDTV');
  assert.equal(infer('', 'Serie.S01E01.SATRip.XviD-GRP'), 'Encode | SATRip');
  assert.equal(infer('', 'Serie.S01E01.DTTRip.XviD-GRP'), 'Encode | DTTRip');
  assert.equal(infer('WEB-DL', 'Film.WEB-DLRip.XviD-GRP'), 'WEBRip | ');
  assert.equal(infer('WEB-DL', 'Film.1080p.WEB-DL.H.264-GRP', { CodecID: 'V_MPEG4/ISO/AVC' }), 'WEB-DL | ');
  assert.equal(infer('Remux', 'Film.BluRay.REMUX.AVC-GRP', null), 'Remux | BluRay');

  const tools = createRenameTools({ state: { videoFiles: [] }, ui: {}, getFormState: () => ({}), getServiceCodes: () => [] });
  const title = (type, name) => tools.computeBaseName({
    type: 'movie', title: 'Film', year: '2019', includeYear: true, languageTag: 'ITA', resolution: '360p', hdrTokens: [],
    audioCodec: 'DD', audioChannels: '5.1', videoCodec: 'XviD', tag: 'GRP', ...inferRelease({ type, names: [name], video: xvid(25) })
  }, { tokenStyle: 'title' });
  assert.equal(title('Encode', 'Film.BDRip.XviD'), 'Film 2019 ITA 360p BluRay DD 5.1 XviD-GRP');
  assert.equal(title('HDTV', 'Film.HDTV.XviD'), 'Film 2019 ITA 360p HDTV DD 5.1 XviD-GRP');
  assert.equal(title('Encode', 'Film.DVDRip.XviD'), 'Film 2019 ITA 360p PAL DVD DD 5.1 XviD-GRP');
});
