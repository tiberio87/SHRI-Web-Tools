# SHRI-Web-Tools

[![Test e immagine Docker](https://github.com/tiberio87/SHRI-Web-Tools/actions/workflows/docker.yml/badge.svg)](https://github.com/tiberio87/SHRI-Web-Tools/actions/workflows/docker.yml) [![License: SHRITPL v1.0](https://img.shields.io/badge/License-SHRITPL%20v1.0-blue.svg)](LICENSE)

Applicazione web self-hosted per preparare le release per **ShareIsland**: rinomina di file e cartelle secondo le rules, tag MKV, metadata, screenshot, descrizione BBCode, torrent e upload. Gira in Docker e si usa dal browser.

> **Versione web in prova (6.0.0-beta.4).** La versione desktop resta in [SHRI-Tools](https://github.com/tiberio87/SHRI-Tools), di cui questo progetto è una versione modificata.

---

## Avvio con Docker

```bash
git clone https://github.com/tiberio87/SHRI-Web-Tools.git
cd SHRI-Web-Tools
cp docker-compose.override.yml.example docker-compose.override.yml
```

1. In `docker-compose.override.yml` indica le cartelle dei media e il tuo `PUID`/`PGID` (comandi `id -u` e `id -g`).
2. Crea un file `.env` con la password di accesso, almeno 8 caratteri:

   ```
   SHRI_PASSWORD=una-password-lunga
   ```

3. Avvia:

   ```bash
   docker compose pull
   docker compose up -d
   ```

4. Apri `http://localhost:8080`. Il nome utente predefinito è `admin`.

Per aggiornare: `git pull`, poi di nuovo i due comandi. Per usare una versione precisa scrivi `SHRI_VERSION=6.0.0-beta.4` nel file `.env`. Per costruire l'immagine dai sorgenti: `docker compose up -d --build`.

L'immagine contiene già FFmpeg, MKVToolNix, mkbrr e BDInfo: non serve installare altro. Funziona sia su processori Intel/AMD sia su ARM, compresi i Mac Apple Silicon.

### Versioni e aggiornamenti

- **mkbrr e BDInfo** hanno versione e impronta SHA-256 fissate in `docker/tools/`: un file diverso da quello atteso blocca la build. Ogni lunedì *Aggiorna programmi* controlla se ne è uscita una nuova e apre una pull request, dopo la quale partono test e build su entrambe le architetture.
- **FFmpeg e MKVToolNix** arrivano da Debian e si aggiornano a ogni versione pubblicata.
- **Nuova versione dell'app**: Actions -> *Nuova versione* -> Run workflow, con il numero (es. `6.0.0`). Aggiorna `package.json`, crea il tag, pubblica l'immagine e infine la release.

### Variabili

| Variabile | Predefinito | Uso |
|---|---|---|
| `SHRI_PASSWORD` | obbligatoria | Password di accesso. In alternativa `SHRI_PASSWORD_FILE` indica un file che la contiene |
| `SHRI_USERNAME` | `admin` | Nome utente |
| `SHRI_MEDIA_DIRS` | `/media` | Cartelle visibili, separate da `:` (percorsi nel container) |
| `PUID`, `PGID` | `1000` | Utente con cui l'app legge e scrive i media |
| `TZ` | `Etc/UTC` | Fuso orario |
| `SHRI_OUTPUT_DIR` | `/data/jobs` | Cartelle di lavoro con `.torrent`, screenshot e descrizioni. Se la cambi, deve essere scrivibile da `PUID` |
| `SHRI_TRUST_PROXY` | vuota | `1` solo dietro un reverse proxy |
| `SHRI_TOOLS_SECRET_KEY` | vuota | Chiave di cifratura dei segreti. Se manca viene generata in `/data` |

### Sicurezza

- L'app non fornisce HTTPS. Fuori dalla rete locale mettila dietro un reverse proxy con HTTPS e imposta `SHRI_TRUST_PROXY=1`.
- L'esploratore vede solo le cartelle configurate. I collegamenti che portano fuori sono mostrati ma non si possono aprire.
- API key e password restano sul server, cifrate in `/data`. Il browser sa solo se sono impostate.
- **Upload**: parte solo dopo la conferma nel riepilogo e non viene mai ritentato da solo. Senza risposta dal tracker, controlla sul sito prima di riprovare.
- **Screenshot**: quando apri l'*Upload Wizard* vengono creati e caricati subito sull'host immagini scelto, se la sua chiave è impostata. Senza chiave non parte nulla. L'upload si sblocca solo con almeno 3 screenshot pronti, come chiedono le regole del tracker.
- Verificare una chiave imgBB o PTScreens carica un'immagine di prova di un pixel: gli host non offrono altro modo.
- Riavviando il container bisogna rifare il login.

### Passare dalla versione Electron

Usando la stessa cartella `./data`, API key e password salvate con la cifratura interna vengono importate al primo avvio. Le altre impostazioni vanno reinserite, perché erano nel profilo del browser di Electron.

---

## Interfaccia

- **A sinistra** le sezioni: Upload, Tag MKV, Analisi, Storico; in basso Impostazioni, Tema, Esci.
- **Accanto** i file del server, comuni a Upload e Tag MKV: il file scelto resta selezionato passando dall'una all'altra. Un clic sul nome di una cartella la apre; **Usa** la sceglie come sorgente (stagione o disco), e lo stesso fa **Usa questa cartella** quando ci sei dentro. Per un disco puoi scegliere anche `BDMV` o `VIDEO_TS`: si usa la cartella che li contiene.
- **Al centro** i controlli della sezione aperta.
- **A destra**, in Upload, le opzioni: Anonimo, Personal release, Coda moderazione, Internal, Refundable, Double Upload, Free. Valgono finché non le cambi; **Salva come predefinite** le ripropone a ogni apertura. Restano modificabili anche nel riepilogo prima dell'upload.
- **Impostazioni** è una pagina divisa per categorie. Le modifiche valgono dopo **Salva impostazioni**; un punto sull'icona segnala quelle non salvate.

---

## Torrent e client

- Il `.torrent` vale finché i file non cambiano. Se li rinomini o ne modifichi i tag dopo averlo creato, l'app chiede di rigenerarlo prima dell'upload.
- mkbrr è il generatore predefinito; se fallisce si usa quello interno, più lento.
- qBittorrent o Transmission possono stare su un altro server. In **Mapping percorsi** indica a sinistra la cartella come la vede questa app (per esempio `/film`) e a destra come la vede il client (per esempio `/mnt/nas/film`).
- Se il client gira sul computer che ospita il container, come host usa il suo indirizzo IP oppure `host.docker.internal` (Docker Desktop): `127.0.0.1` è il container stesso.

---

## Tag MKV

Scegli un file `.mkv` o la cartella di una stagione (**Usa**), poi **Carica tracce**. Per ogni file vedi il titolo attuale, quello nuovo e l'esito.

- Il titolo accetta `{episodio}` (`S01E02`) e `{nome}` (nome del file).
- Le modifiche alle tracce valgono per i file con la stessa struttura; gli altri ricevono solo titolo e ID e vengono segnalati.
- I tag esistenti vengono sostituiti, comprese le statistiche delle tracce scritte da mkvmerge.
- **I tag cambiano il contenuto del file:** se è in seed, il torrent non è più valido. Né i tag né le rinomine si possono annullare dall'interfaccia: controlla l'anteprima.

---

## Funzioni principali

### 1. Rinomina file/cartelle
- Auto-detect di titolo, anno, stagione, episodio dal nome file e dai metadata.
- Parsing MediaInfo/BDInfo per codec, audio, HDR e sorgente.
- Rilevamento automatico del tag servizio streaming dal nome originale (NF, AMZN, HMAX, ATVP, DSNP, Paramount+, TIMvision, Rakuten TV, Pluto TV, MUBI, ecc.) — il tag viene sempre preservato nel nome rinominato anche se non selezionato manualmente.
- **Popup disambiguazione formato**: quando il formato non è rilevabile dal nome file o da MediaInfo, compare un popup che chiede di selezionare il formato corretto (WEB-DL, WEBRip, Encode, Remux, Full Disc). Se si seleziona Encode viene chiesta anche la sorgente (BluRay, UHD BluRay, WEBRip, DVD, HDTV). Il popup compare anche per contenuti rilevati come Encode che potrebbero essere WEB-DL (es. NF/HMAX).
- **Full Disc Blu-ray/DVD**: naming dedicato, regione obbligatoria, gestione della traccia audio italiana e rilevamento del tag gruppo dal nome cartella. Distinzione automatica della sorgente **DVD5/DVD9**. Per i Blu-ray l'Upload Wizard si apre solo dopo la scansione BDInfo della playlist selezionata.
- **Tag UHD** applicato nel titolo solo per i formati da disco in 2160p.
- **Ordinamento dei tag lingua audio** in base alla qualità della traccia.
- **Rinomina automatica dei singoli episodi** all'interno delle cartelle di stagioni serie TV.
- **Rilevamento release Scene** (srrDB e predb.net): riconosce le release Scene dal nome esatto e recupera l'NFO da srrDB.
- Correzione automatica di titolo/anno quando il titolo inizia con un anno.
- Gestione multi-episode (es. S01E01-E02).
- Anteprima del piano di rinomina prima di applicare.
- Regole di naming allineate al tracker (vedi `docs/RULES.txt`).

### 2. Modalita` Integrata (Upload Wizard)
- Workflow guidato a step con suggerimento titolo automatico.
- Generazione BBCode per la descrizione del torrent con footer `Generated by SHRI-Tools vX.X.X`.
- Creazione `.torrent` (tramite create-torrent o mkbrr).
- Dupe check automatico sul tracker con filtri dedicati.
- Upload diretto al tracker + invio al client torrent (qBittorrent / Transmission).
- Compatibile con **qBittorrent 5.2.0+** (gestione cookie `QBT_SID_<porta>`, header CSRF, risposta HTTP 204).
- **Seed immediato**: SHRI-Tools rileva la versione WebAPI di qBittorrent e usa `skip_checking` fino alla WebAPI 2.15.x oppure `seedMode` dalla WebAPI 2.16.0 (qBittorrent 5.3+). In questo modo i torrent creati da file già presenti possono partire in seeding senza un nuovo controllo hash.
- **Flag upload avanzati** nella schermata di conferma: Upload anonimo, Personal release, Coda moderazione, Internal, Refundable, Free (%), Double Upload.
- **Mapping percorsi multipli** locale/remoto quando il client gira su un'altra macchina.
- **BBCode con link tracker**: la sezione LINKS include IMDb, TMDb e — per le serie TV — TheTVDB.
- **Sezioni Extra Encode**: per le release **Encode** (x264/x265) il wizard chiede se inserire nel BBCode la **sorgente** (`--- SORGENTE ---`), la **comparazione screen** (`--- COMPARAZIONE ---`, es. link slow.pics) e il **log dell'encode** (`--- ENCODE NOTES ---`). Le sezioni compaiono tra RELEASE NOTES e SHOUTOUTS solo quando compilate.
- La sezione BBCode resta aperta durante la modifica della descrizione.
- **Cartella job**: al termine del flusso viene creata automaticamente una cartella `<OutputDir>/<Titolo>/` con file a nome fisso:
  - `BASE.torrent` — torrent generato localmente, con `BASE.json` per accorgersi se i file cambiano
  - `MEDIAINFO.txt` — output MediaInfo completo
  - `DEBUG.txt` — log diagnostico
  - `[SHRI]DESCRIPTION.txt` — BBCode della descrizione
  - `image_data.json` — dati screenshot per ripristino automatico
  - `image_urls.txt` — URL degli screenshot caricati, uno per riga

### 3. Analisi Tracker
- Inserisci un link Unit3D e ottieni:
  - titolo suggerito secondo le rules,
  - MediaInfo sintetico,
  - badge ID meta copiabili,
  - segnalazione mismatch ID,
  - **BBCode generato automaticamente** dai metadati del torrent analizzato.
- Al termine dell'analisi si apre il **modal BBCode** con i tasti:
  - **Modifica** — abilita la modifica diretta del testo
  - **Anteprima** — rendering visivo del BBCode
  - **Copia** — copia negli appunti
- Il footer del BBCode generato da analisi riporta `Edited by SHRI-Tools vX.X.X` per distinguerlo da una descrizione creata ex novo.
- Il **pulsante Anteprima BBCode** nell'area azioni principali apre lo stesso modal in qualsiasi momento, anche senza passare dall'analisi tracker.

### 4. Generazione Screenshot
- Cattura automatica dei frame tramite FFmpeg con tempi ottimizzati.
- **Generazione automatica in background** alla selezione del file/cartella, senza attendere l'ultimo step del wizard.
- Supporto HDR con **tonemapping HDR → SDR** (abilitabile/disabilitabile dalle Impostazioni) e fallback senza tonemap se necessario.
- Upload su imgBB o PTScreens con fallback automatico.
- I file screenshot vengono nominati automaticamente con il titolo e l'anno del contenuto (es. `Cast_Away_1996_01.png`, `The_Flash_2022_01.png`).
- **Pannello log diagnostico** (Impostazioni -> Generale -> Log diagnostico) per analizzare ogni fase: durata rilevata, calcolo tempi, esito cattura e upload per ogni screen.

---

## Modalita` operative

| Modalita` | Descrizione |
|---|---|
| **File/Cartella** | Analisi locale e rinomina |
| **Upload Wizard Integrata** | Upload completo gestito da SHRI-Tools |
| **Analisi Tracker** | Analisi torrent gia` presenti sul tracker |

---

## Impostazioni (panoramica)

Dalla versione 5.0 le impostazioni sono riorganizzate in sezioni tematiche che seguono il flusso di lavoro.

### Generale
- **Lingua preferita**: influenza titoli/descrizioni recuperate (es. `it-IT`).

### Tracker & Upload (Shareisland / Unit3D)
- **PID announce**: passkey per la generazione del `.torrent`.
- **API key**: necessaria per upload, analisi e dupe check.
- **Upload anonimo** / **Personal release** / **Coda moderazione**: flag upload.

### Metadata API
- **TMDb key**: auto-matching e metadata film/serie.
- **TVDb key**: auto-matching per serie/episodi.
- **OMDb key**: fallback metadata via IMDb.

### Impostazioni di rinomina
- **Lingua nei nomi cartella / file**: include o omette il tag lingua.
- **Ometti NoGroup in file/cartelle**: non scrive NoGroup nei nomi (resta valido nei titoli).

### Screenshot & Image Host
- **Numero screenshot**: quanti frame catturare.
- **Tonemapping screenshot HDR → SDR**: abilita/disabilita la conversione tonemap sugli screen HDR.
- **Host immagini primario / fallback**: imgBB o PTScreens.
- **imgBB key** / **PTScreens key**: API key per l'upload degli screenshot.

### Creazione torrent
- **mkbrr workers**: parallelismo per l'hashing.

### Client torrent
**qBittorrent**
- Host / Porta / HTTPS, Username / Password.
- Save path, Categoria (supporto **categorie multiple** separate da virgola), Auto-start.
- **Salta controllo hash (seed immediato)**: attivo di default; la compatibilità fra `skip_checking` e `seedMode` è automatica. Da usare solo quando i file sono già presenti e corrispondono esattamente al torrent (save path e nomi corretti).
- Mapping percorsi **multipli** locale/remoto (quando il client e` su altra macchina).

**Transmission**
- Host / Porta / HTTPS, Username / Password.
- Save path, Auto-start.
- Mapping percorsi multipli locale/remoto.

### Gruppi, servizi e ID personalizzati
- **Lista servizi**: elenco personalizzato servizi streaming per il dropdown.
- **Lista tag gruppo**: elenco personalizzato tag gruppo.
- **Auto-detect tag gruppo** / **Auto-NoGroup** / **Auto-apply suggerimenti**.
- **Override ID Unit3D** (category/type/resolution) se l'istanza ha ID diversi dagli standard SHRI.
- Dettagli path mapping client remoto.

---

## Sviluppo

Servono Node.js 22.12+, [MKVToolNix](https://mkvtoolnix.download) per i tag MKV, FFmpeg per gli screenshot, BDInfo per i Blu-ray e, facoltativo, mkbrr per i torrent.

```bash
npm install
```

```bash
SHRI_PASSWORD=password-di-prova SHRI_MEDIA_DIRS="$PWD/media" SHRI_DATA_DIR="$PWD/data" npm start
```

```bash
npm test
```

I test usano solo file temporanei. Quelli sui tag e sugli screenshot vengono saltati se mancano `ffmpeg` o MKVToolNix. Tracker, client torrent e API esterne sono sempre finti.

---

## Diagnostica

In caso di problemi aprire **Impostazioni -> Generale -> Log diagnostico** per visualizzare il pannello di debug.

---

## Licenza

Questo progetto e` distribuito sotto la **SHRI - Tools Public License (SHRITPL) v1.0**.

Testo completo: [LICENSE](LICENSE)
Per gli screenshot, il log riporta in dettaglio: durata video, framerate, calcolo tempi, esito FFmpeg per ogni frame, host e URL di upload.

---

## Documentazione tecnica

- `docs/DEVELOPMENT.md` — architettura, flussi e note sviluppo.
- `docs/RULES.txt` — regole di naming del tracker.

---

## Note

- Impostazioni, segreti, storico degli upload e registro delle rinomine stanno in `/data`.
- La qualita` dei suggerimenti dipende dalla qualita` dei nomi file e dei metadata disponibili.

---

## Ringraziamenti

SHRI-Web-Tools deriva da [SHRI-Tools di @tiberio87](https://github.com/tiberio87/SHRI-Tools), a sua volta fork di **[SHRI-Tools](https://github.com/exus85/SHRI-Tools)** creato da [@exus85](https://github.com/exus85).
Grazie per aver sviluppato e condiviso il progetto originale su cui si basa tutto il lavoro qui presente.
