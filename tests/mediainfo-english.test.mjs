import test from 'node:test';
import assert from 'node:assert/strict';
import { isItalianMediaInfo, toEnglishMediaInfo } from '../app/renderer/mediainfo-english.js';
import { parseMediaInfoText } from '../app/renderer/tracker-analysis.js';

const ITALIAN = `document:
Generale 
ID univoco : 1657336999 (0x7CAF2649) 
Nome completo : D:\\Film\\Ritorno.2017.iTA.GER.1080p.BluRay.x264-GRP.mkv 
Formato : Matroska 
Versione formato : Version 4 
Dimensione : 9,58 GiB 
Durata : 1 o 50 min 
Bitrate totale : 12,5 Mb/s 
Film : ~ Durata 1,5 ~ 
Data codifica : UTC 2020-01-13 23:06:17 
Creato con : mkvmerge v42.0.0 ('Overtime') 64-bit 
Compressore : libebml v1.3.10 + libmatroska v1.5.2 

Video 
ID : 1 
Formato : AVC 
Formato/Informazioni : Advanced Video Codec 
Profilo formato : High@L4.1 
Impostazioni formato : CABAC / 5 Ref Frames 
Impostazioni formato, CABAC : Si 
Impostazioni formato, RefFrames : 5 frame 
ID codec : V_MPEG4/ISO/AVC 
Bitrate : 9.859 kb/s 
Larghezza : 1.920 pixel 
Altezza : 808 pixel 
Rapporto aspetto visualizzazione : 2,40:1 
Modalità frame rate : Costante 
Frame rate : 24,000 FPS 
Spazio colore : YUV 
Croma subsampling : 4:2:0 
Profondità bit : 8 bit 
Tipo scansione : Progressivo 
Bit/(pixel*frame) : 0.265 
Dimensione della traccia : 7,58 GiB (79%) 
Titolo : Costante 1,5 pixel 
Compressore : x264 core 157 r2969 d4099dd 
Impostazioni compressione : cabac=1 / ref=5 / deadzone=21,11 / bitrate=9859 
Lingua : Tedesco 
Default : Si 
Forced : No 

Audio #1 
Formato : AC-3 
Nome commereciale : Dolby Digital 
Modalità bitrate : Costante 
Canali : 6 canali 
Channel layout : L R C LFE Ls Rs 
Frequenza campionamento : 48,0 kHz 
Frame rate : 31,250 FPS (1536 SPF) 
Modo compressione : Con perdita 
Dimensione della traccia : 353MiB (4%) 
Lingua : Italiano 
Service kind : Complete Main 

Testo #1 
ID codec/Informazioni : UTF-8 Plain Text 
Durata : 48 min 51s 
Bitrate : 0 b/s 
Count of elements : 4 
Dimensione della traccia : 84,0 Byte (0%) 
Lingua : Inglese (Stati Uniti) 
Voce sconosciuta : 1,5 pixel 

Menu 
00:00:00.000 : en:00:00:00.000 
00:06:00.000 : it:Durata`;

const ENGLISH = `General
Unique ID|1657336999 (0x7CAF2649)
Complete name|D:\\Film\\Ritorno.2017.iTA.GER.1080p.BluRay.x264-GRP.mkv
Format|Matroska
Format version|Version 4
File size|9.58 GiB
Duration|1 h 50 min
Overall bit rate|12.5 Mb/s
Movie name|~ Durata 1,5 ~
Encoded date|UTC 2020-01-13 23:06:17
Writing application|mkvmerge v42.0.0 ('Overtime') 64-bit
Writing library|libebml v1.3.10 + libmatroska v1.5.2

Video
ID|1
Format|AVC
Format/Info|Advanced Video Codec
Format profile|High@L4.1
Format settings|CABAC / 5 Ref Frames
Format settings, CABAC|Yes
Format settings, Reference frames|5 frames
Codec ID|V_MPEG4/ISO/AVC
Bit rate|9 859 kb/s
Width|1 920 pixels
Height|808 pixels
Display aspect ratio|2.40:1
Frame rate mode|Constant
Frame rate|24.000 FPS
Color space|YUV
Chroma subsampling|4:2:0
Bit depth|8 bits
Scan type|Progressive
Bits/(Pixel*Frame)|0.265
Stream size|7.58 GiB (79%)
Title|Costante 1,5 pixel
Writing library|x264 core 157 r2969 d4099dd
Encoding settings|cabac=1 / ref=5 / deadzone=21,11 / bitrate=9859
Language|German
Default|Yes
Forced|No

Audio #1
Format|AC-3
Commercial name|Dolby Digital
Bit rate mode|Constant
Channel(s)|6 channels
Channel layout|L R C LFE Ls Rs
Sampling rate|48.0 kHz
Frame rate|31.250 FPS (1536 SPF)
Compression mode|Lossy
Stream size|353 MiB (4%)
Language|Italian
Service kind|Complete Main

Text #1
Codec ID/Info|UTF-8 Plain Text
Duration|48 min 51 s
Bit rate|0 b/s
Count of elements|4
Stream size|84.0 Bytes (0%)
Language|English (US)
Voce sconosciuta|1,5 pixel

Menu
00:00:00.000|en:00:00:00.000
00:06:00.000|it:Durata`.replace(/^(.+?)\|/gm, (_all, label) => `${label.padEnd(41)}: `);

test('MediaInfo italiano: etichette, numeri, unità e lingue come in inglese', () => {
  assert.equal(toEnglishMediaInfo(ITALIAN), ENGLISH);
  assert.equal(toEnglishMediaInfo(ITALIAN.replace(/\n/g, '\r\n')), ENGLISH);
});

test('MediaInfo in inglese o testo qualunque: nessuna modifica', () => {
  for (const text of [ENGLISH, '', 'Formato : bello', null]) {
    assert.equal(isItalianMediaInfo(text), false);
    assert.equal(toEnglishMediaInfo(text), text);
  }
});

test('MediaInfo italiano: voci delle versioni recenti e HDR', () => {
  const convert = (lines) => toEnglishMediaInfo(`Generale\nFormato : Matroska\nDurata : 1 ora 2 min\n${lines}`).split('\n').slice(3).map((line) => line.replace(/\s+: /, '|'));
  assert.deepEqual(convert('Dimensione file : 1,20 GiB\nFrequenza fotogrammi : 23,976 (24000/1001) fps\nBitrate : 1 509 Kbps\nIntervallo colore : Limitato\nLuminanza display mastering : min: 0,0001 cd/m2, max: 1000 cd/m2\nImpostazioni formato, fotogrammi di riferimento : 1 fotogramma\nLingua : Portoghese (Brasile)\nLingua : Italiano / Giapponese\nDimensione traccia : 10 MiB'), [
    'File size|1.20 GiB', 'Frame rate|23.976 (24000/1001) FPS', 'Bit rate|1 509 kb/s', 'Color range|Limited', 'Mastering display luminance|min: 0.0001 cd/m2, max: 1000 cd/m2',
    'Format settings, Reference frames|1 frame', 'Language|Portuguese (BR)', 'Language|Italian / Japanese', 'Stream size|10 MiB'
  ]);
});

test('MediaInfo italiano: la conversione si legge come un MediaInfo normale', () => {
  const tracks = parseMediaInfoText(toEnglishMediaInfo(ITALIAN)).media.track;
  const [general, video, audio] = tracks;
  assert.deepEqual(tracks.map((track) => track['@type']), ['General', 'Video', 'Audio', 'Text', 'Menu']);
  assert.deepEqual([general.Duration, general.OverallBitRate, video.BitRate, video.Width, video.FrameRate, video.BitDepth, audio.Language], [6600, 12500000, 9859000, '1 920 pixels', 24, 8, 'Italian']);
});
