<div align="center">
  <img src="assets/icons/app.png" alt="" width="120" height="120" />
  <h1>SHRI-Web-Tools</h1>
  <p>Dal file sul server al torrent su ShareIsland, tutto dal browser.</p>

  [![Versione](https://img.shields.io/github/v/release/tiberio87/SHRI-Web-Tools?label=versione&color=f0a950)](https://github.com/tiberio87/SHRI-Web-Tools/releases/latest) [![Test e immagine Docker](https://github.com/tiberio87/SHRI-Web-Tools/actions/workflows/docker.yml/badge.svg)](https://github.com/tiberio87/SHRI-Web-Tools/actions/workflows/docker.yml) ![Node.js 24](https://img.shields.io/badge/Node.js-24-5fa04e?logo=nodedotjs&logoColor=white) ![Docker amd64 e arm64](https://img.shields.io/badge/Docker-amd64%20%7C%20arm64-2496ed?logo=docker&logoColor=white) [![Licenza SHRITPL v1.0](https://img.shields.io/badge/licenza-SHRITPL%20v1.0-blue)](LICENSE)
</div>

SHRI-Web-Tools prepara e carica le release su **ShareIsland**. Rinomina file e cartelle secondo le regole del tracker, recupera i metadata, crea screenshot, descrizione BBCode e torrent, controlla i duplicati, carica e mette in seed. Gira in un container Docker accanto ai tuoi file e si usa da computer, tablet o telefono.

<img src="docs/images/upload.png" alt="Pagina Upload: file del server, titolo, metadata e opzioni" width="1920" />

<p align="center">
  <img src="docs/images/telefono.png" alt="Su telefono: scelta del file, dati rilevati e menu delle impostazioni" width="900" />
</p>

---

**Prima volta qui?** Vai a [Installazione](#installazione).

> [!IMPORTANT]
> Questa è una versione modificata di [SHRI-Tools](https://github.com/tiberio87/SHRI-Tools), l'app desktop, a sua volta derivata dal progetto originale di [@exus85](https://github.com/exus85/SHRI-Tools). Non è la versione ufficiale di SHRI-Tools e non è affiliata né approvata da exus85.

## Indice

- [Cosa fa](#cosa-fa)
- [Cosa serve](#cosa-serve)
- [Installazione](#installazione)
- [Il primo upload](#il-primo-upload)
- [Problemi comuni](#problemi-comuni)
- [Aggiornamento](#aggiornamento)
- [Configurazione](#configurazione)
- [Sicurezza](#sicurezza)
- [Guide](#guide)
- [Sviluppo](#sviluppo)
- [Assistenza](#assistenza)
- [Licenza e ringraziamenti](#licenza-e-ringraziamenti)

## Cosa fa

| Sezione | A cosa serve |
|---|---|
| **Upload** | Dal file al torrent in seed: nomi, titolo, metadata, screenshot, descrizione, duplicati e invio |
| **Tag MKV** | Titolo, ID e tracce di un file o di una stagione intera |
| **Analisi** | Dal link di un torrent già caricato: cosa correggere sul tracker |
| **Storico** | Gli upload fatti da questa app, anche falliti |
| **Statistiche** | Caricamenti, esiti, tempi e servizi, con periodo a scelta ed esportazione |

Gestisce film, serie, anime, stagioni complete, vecchi AVI e Full Disc Blu-ray e DVD. FFmpeg, MKVToolNix, mkbrr e BDInfo sono già nell'immagine.

### Upload

- **Nomi e titolo secondo le regole** di ShareIsland, con anteprima prima di rinominare.
- **Riconoscimento automatico** di film e serie su TMDb, TVDB e IMDb. Se l'abbinamento è dubbio scegli tu, e gli ID corretti a mano vengono ricordati.
- **Formato letto dal file**: un episodio con i parametri video di Netflix, presente nel suo catalogo, resta WEB-DL; BD Untouched e VU diventano Remux.
- **Screenshot e descrizione BBCode** pronti da soli, con HDR convertito in SDR e più host immagini: se uno non risponde si passa al successivo.
- **Opzioni per ogni upload**: anonimo, personal release, free, fotogrammi scelti, note, categoria del client e altre, con ricerca e preferiti.
- **Riepilogo finale** con locandina, trama e tracce. Carichi subito o **a un orario**, anche a browser chiuso: prima di partire il server ripete la ricerca dei duplicati.
- **qBittorrent o Transmission**: il torrent va in seed con un tocco, nella categoria della sua cartella.
- **Radarr e Sonarr**: importano il file con i dati corretti nell'app, anche senza caricarlo.
- **Notifiche** su Telegram, Discord, ntfy e Pushover.

### Tag MKV

- Legge le tracce da solo e segnala lingue mancanti, doppioni e tracce predefinite sbagliate.
- **Proponi correzioni** sistema audio italiano, sottotitoli forced e nomi delle tracce: vedi ogni modifica prima di applicarla.
- Su una stagione lavora un file alla volta e salta gli episodi con tracce diverse.

<img src="docs/images/mkv.png" alt="Pagina Tag MKV: correzioni proposte per le tracce di una stagione" width="1920" />

### Analisi

- Confronta campo per campo il torrent con i valori giusti, pronti da copiare.
- Controlla le regole: screenshot, MediaInfo, lingua italiana, contenitore e descrizione.
- Recupera screenshot e note dalla vecchia descrizione e prepara il nuovo BBCode.
- Traduce in inglese un **MediaInfo in italiano** e ricava un MediaInfo dai rapporti **AVInaptic**.

<img src="docs/images/analisi.png" alt="Pagina Analisi: cosa correggere in un torrent già caricato" width="1920" />

### Telefono e tablet

Le stesse funzioni del computer: sezioni in alto, una barra in basso per passare tra file, upload, opzioni e scheda, menu laterale nelle impostazioni. Tema scuro e chiaro.

## Cosa serve

- **Docker con Compose**, su un computer Intel/AMD o ARM che veda le cartelle dei media.
- **ShareIsland**: API key e PID del tuo account.
- **TMDb**: una API key gratuita, per titoli e ID.
- **Un host immagini** per gli screenshot: PTScreens, imgBB o OnlyImage con la loro API key, oppure imgbox senza chiave.
- **Facoltativi**, anche su un altro server: qBittorrent o Transmission per il seed, Radarr e Sonarr per la libreria.

## Installazione

### 1. Crea i file

In una cartella nuova salva questo come `docker-compose.yml`, mettendo al posto di `/percorso/media` la tua cartella:

```yaml
services:
  shri-web-tools:
    image: ghcr.io/tiberio87/shri-web-tools:latest
    container_name: shri-web-tools
    ports:
      - "8080:8080"
    volumes:
      - ./data:/data
      - /percorso/media:/media
    environment:
      - PUID=1000
      - PGID=1000
      - TZ=Europe/Rome
      - SHRI_PASSWORD=${SHRI_PASSWORD:?imposta SHRI_PASSWORD nel file .env}
    security_opt:
      - no-new-privileges:true
    restart: unless-stopped
```

`PUID` e `PGID` sono quelli del proprietario dei file: li trovi con `id -u` e `id -g`.

Accanto crea un file `.env` con la password di accesso, almeno 8 caratteri:

```text
SHRI_PASSWORD=una-password-lunga
```

### 2. Avvia

```bash
docker compose up -d
```

**Verifica:** `docker compose ps` mostra `shri-web-tools` in esecuzione.

### 3. Entra

Apri `http://indirizzo-del-server:8080`. Il nome utente è `admin`.

**Verifica:** nella colonna **File** vedi le tue cartelle.

### 4. Inserisci le chiavi

In **Impostazioni** compila almeno ShareIsland, Metadata e Host immagini, poi premi **Salva impostazioni**.

**Verifica:** **Health Check**, in alto a destra, elenca cosa è pronto e cosa manca.

<details>
<summary><strong>Più cartelle di media</strong></summary>

Monta ogni cartella ed elencale in `SHRI_MEDIA_DIRS`, separate da `:`

```yaml
    volumes:
      - ./data:/data
      - /mnt/nas/film:/film
      - /mnt/nas/serie:/serie
    environment:
      - SHRI_MEDIA_DIRS=/film:/serie
```

</details>

<details>
<summary><strong>Kubernetes</strong></summary>

Serve una sola replica, con un volume persistente su `/data` e i media montati in scrittura. La porta è `8080` e `/healthz` risponde senza login, adatto alle probe. Metti la password in un Secret e, dietro un Ingress, imposta `SHRI_TRUST_PROXY=1`.

</details>

<details>
<summary><strong>Costruire l'immagine dai sorgenti</strong></summary>

```bash
git clone https://github.com/tiberio87/SHRI-Web-Tools.git
```

Poi, dentro la cartella `SHRI-Web-Tools`, crea il file `.env` come sopra e avvia:

```bash
docker compose up -d --build
```

</details>

## Il primo upload

1. In **Upload** scegli un file. Per una stagione o un disco spunta la cartella.
2. Solo per i Blu-ray: in **BDInfo** seleziona la playlist del film e avvia la scansione.
3. Controlla **Titolo Upload**, **Metadata** e i dettagli. Correggi ciò che non torna.
4. Scegli le opzioni (a destra, o con **Opzioni** nella barra in basso su telefono) e premi **Upload**.
5. Se i nomi non seguono le regole, l'app chiede se vuoi rinominare: puoi farlo o continuare così. Poi partono gli screenshot, che vengono caricati sull'host immagini.
6. In alto vedi cosa è pronto e cosa manca: nomi, duplicati, torrent, screenshot e descrizione. Premi **Genera .torrent**, poi **Carica sul tracker**.
7. Leggi il riepilogo e conferma. L'upload parte **solo dopo la conferma**.
8. Premi **Invia al client torrent**: l'app scarica il .torrent dal tracker e lo mette in seed.

## Problemi comuni

| Problema | Cosa controllare |
|---|---|
| Nessuna cartella nell'elenco | I volumi montati e `SHRI_MEDIA_DIRS`: i percorsi sono quelli dentro il container |
| Permesso negato su rinomina o tag | `PUID` e `PGID` devono poter scrivere nei media |
| **Upload** non va avanti con un Blu-ray | Manca la scansione BDInfo della playlist selezionata |
| L'upload resta bloccato sugli screenshot | Ne servono almeno 3 pronti: controlla la chiave dell'host immagini |
| Titolo o anno sbagliati | Scrivi l'ID IMDb in **Metadata** e premi **Rileva** |
| Il client torrent non risponde | Dentro un container `127.0.0.1` è il container stesso: usa l'IP del server |
| Il client non trova i file | **Mapping percorsi** nelle impostazioni del client |
| Login rifiutato dietro un proxy | Il proxy deve passare l'host originale; imposta anche `SHRI_TRUST_PROXY=1` |

Se non basta, apri **Impostazioni -> Generale -> Log diagnostico**.

## Aggiornamento

L'app avvisa quando esce una versione nuova. Per installarla:

```bash
docker compose pull
```

```bash
docker compose up -d
```

Impostazioni e storico restano in `/data`. Per fermarti a una versione precisa usa il suo numero al posto di `latest`, per esempio `7.6.0`. Le novità sono nelle [release](https://github.com/tiberio87/SHRI-Web-Tools/releases).

## Configurazione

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

## Sicurezza

- L'app non fornisce HTTPS. Fuori dalla rete locale mettila dietro un reverse proxy con HTTPS e imposta `SHRI_TRUST_PROXY=1`.
- L'esploratore vede solo le cartelle configurate. I collegamenti che portano fuori sono mostrati ma non si possono aprire.
- API key e password restano sul server, cifrate in `/data`. Il browser sa solo se sono impostate.
- Un upload non viene mai ritentato da solo. Senza risposta dal tracker, controlla sul sito prima di riprovare.
- La rinomina non sovrascrive mai un file esistente.
- **I tag MKV cambiano il contenuto del file**: se è in seed, il torrent non è più valido.
- Verificare la chiave di un host immagini carica un'immagine di prova di un pixel: gli host non offrono altro modo.
- Riavviando il container bisogna rifare il login.

## Guide

| Voglio... | Leggi |
|---|---|
| Capire l'interfaccia | [Interfaccia](docs/GUIDA.md#interfaccia) |
| Collegare un client su un altro server | [Torrent e client](docs/GUIDA.md#torrent-e-client) |
| Mandare un file a Radarr o Sonarr | [Radarr e Sonarr](docs/GUIDA.md#radarr-e-sonarr) |
| Sistemare i tag di una stagione | [Tag MKV](docs/GUIDA.md#tag-mkv) |
| Programmare un upload | [Upload a un orario](docs/GUIDA.md#upload-a-un-orario) |
| Ricevere un avviso a ogni upload | [Notifiche](docs/GUIDA.md#notifiche) |
| Correggere un torrent già caricato | [Analisi](docs/GUIDA.md#3-analisi-tracker) |
| Conoscere ogni funzione nel dettaglio | [Funzioni principali](docs/GUIDA.md#funzioni-principali) |
| Sapere a cosa serve un'impostazione | [Impostazioni](docs/GUIDA.md#impostazioni-panoramica) |
| Portare i dati dall'app desktop | [Passare dalla versione desktop](docs/GUIDA.md#passare-dalla-versione-desktop) |
| Consultare le regole sui nomi | [RULES.txt](docs/RULES.txt) |
| Lavorare sul codice | [DEVELOPMENT.md](docs/DEVELOPMENT.md) |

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

### Versioni e aggiornamenti

- **mkbrr e BDInfo** hanno versione e impronta SHA-256 fissate in `docker/tools/`: un file diverso da quello atteso blocca la build. Ogni lunedì *Aggiorna programmi* controlla se ne è uscita una nuova e apre una pull request, dopo la quale partono test e build su entrambe le architetture.
- **FFmpeg e MKVToolNix** arrivano da Debian e si aggiornano a ogni versione pubblicata.
- **Nuova versione dell'app**: Actions -> *Nuova versione* -> Run workflow, con il numero (es. `7.6.0`). Aggiorna `package.json`, crea il tag, pubblica l'immagine e infine la release.

## Assistenza

Per un problema o una proposta apri una [issue](https://github.com/tiberio87/SHRI-Web-Tools/issues). Indica versione, tipo di sorgente e, se c'è, il messaggio di errore. Prima di allegare un log togli chiavi, PID e percorsi privati.

## Licenza e ringraziamenti

Distribuito con la **SHRI - Tools Public License (SHRITPL) v1.0**: il testo completo è in [LICENSE](LICENSE).

SHRI-Web-Tools deriva da [SHRI-Tools di @tiberio87](https://github.com/tiberio87/SHRI-Tools), a sua volta fork di **[SHRI-Tools](https://github.com/exus85/SHRI-Tools)** creato da [@exus85](https://github.com/exus85).
Grazie per aver sviluppato e condiviso il progetto originale su cui si basa tutto il lavoro qui presente.

L'immagine include [FFmpeg](https://ffmpeg.org), [MKVToolNix](https://mkvtoolnix.download), [mkbrr](https://github.com/autobrr/mkbrr) e BDInfo.
