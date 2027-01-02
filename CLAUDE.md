# SHRI-Web-Tools

Versione web self-hosted (Docker) di SHRI-Tools, nata dall'app Electron
`tiberio87/SHRI-Tools`. Il lavoro sulla versione web si fa solo in questo repo.

> **Stato: versione 6.0 stabile, tutte le funzioni completate.**

## Vincoli (decisi dal proprietario)

- Niente Electron né VNC: server Node.js + interfaccia nel browser.
- Unico tracker: ShareIsland. Tutte le funzioni attuali vanno mantenute.
- Riusare la logica esistente: handler `ipcMain` di `main.js` (ora rimosso) → API HTTP;
  `window.api` di `preload.js` → client che le chiama.
- Login obbligatorio. API key e password restano solo lato server.
- Esploratore file limitato alle cartelle configurate; bloccare path traversal
  e symlink che escono.
- Non copiare codice da Upload-Assistant o upbrr: l'esperienza d'uso può
  ispirarsi, codice, markup, CSS e testi no. Rispettare `LICENSE`: conservare
  testo, header e attribuzioni; nessuna chiave offuscata va estratta o riusata.
- Test per rinomina, titoli e tag, solo con file temporanei generati dal test.
- **Mai upload veri senza chiederlo prima**, e mai toccare media reali. Nei test
  tracker, host immagini e client torrent sono server finti locali.

## Architettura

```
app/                 interfaccia, riusata (moduli ES, nessun bundler)
  renderer/          logica di titoli, parsing e regole: resta qui, condivisa coi test
  web-api.js         window.api sopra fetch + SSE; boot.js lo avvia prima di renderer.js
  web.css            stili della versione web, sopra style.css
  login.html
server/              CommonJS
  index.js           avvio; app.js crea l'app senza metterla in ascolto (per i test)
  config.js          variabili d'ambiente, validate all'avvio
  auth.js            login, sessioni, limite ai tentativi, controllo Origin
  paths.js           UNICO punto che trasforma un percorso del client in uno reale
  settings.js        settings.json + segreti cifrati
  events.js          SSE: sostituisce webContents.send
  tasks.js           lavori lunghi: risposta con un id, esito chiesto a intervalli
  routes/            sottili: validano e chiamano services/
  services/          logica, senza HTTP
tests/
```

- **Express 5** come unica nuova dipendenza runtime; crittografia con
  `node:crypto`; test con `node --test`. Nessun framework né bundler nel frontend.
- Disposizione voluta dal proprietario: sezioni a sinistra, accanto i file, al
  centro i controlli, a destra le opzioni di upload. Le viste sono nell'indirizzo
  (`#upload`, `#mkv`, `#analisi`, `#storico`, `#statistiche`, `#impostazioni/<pagina>`); `data-in` nel markup dice in quali viste un
  blocco è visibile.
- Sotto i 1200px una zona alla volta: `data-pane` su `.app` (`app/renderer/mobile-nav.js`), menu laterale
  nelle impostazioni. Colori solo dalle variabili in cima a `app/style.css`.
- Le risposte mantengono la forma attuale (`{ ok, error, ... }`), così i moduli
  in `app/renderer/` cambiano il meno possibile.

## Regole di sicurezza

- Ogni rotta richiede la sessione, tranne login, file della pagina di login e
  `/healthz`. Senza password configurata il server non parte.
- Password: hash scrypt in memoria, confronto a tempo costante. Cookie
  `HttpOnly`, `SameSite=Strict`. Scritture solo JSON e con `Origin` valido.
- Nessun percorso del client arriva a `fs` o a un processo senza `paths.js`:
  `realpath`, poi confronto con le radici reali. Per una destinazione che non
  esiste ancora si verifica la cartella padre. Ricontrollare subito prima di
  scrivere.
- Un nuovo nome è un solo componente: rifiutare `/`, `\`, `..`, NUL, nome vuoto
  o oltre 255 byte. Le radici non si rinominano.
- Il client **non** sceglie mai eseguibili, URL del tracker o chiavi: vengono
  da ambiente e impostazioni del server, e se presenti nel payload si ignorano.
- I segreti non tornano mai al browser. Il server manda un segnaposto fisso per
  quelli impostati: segnaposto ricevuto = invariato, vuoto = cancella, altro =
  nuovo valore. Mai nei log.

- File prodotti dall'app: solo in `<SHRI_OUTPUT_DIR>/<titolo>/` e con i nomi
  previsti da `services/jobs.js`.
- Gli errori delle API non devono contenere l'URL chiamato: spesso ha la chiave.

## Torrent e upload

- Riconoscimento: ID scritti dall'utente, ID ricordati, tag del MKV, Radarr/Sonarr (se
  attivi), ricerca su TMDB (`server/services/title-search.js`). Titolo, anno e IMDb vengono
  dalla stessa scheda TMDB; OMDb solo se TMDB non trova nulla, e solo se l'opera corrisponde.
- Nel titolo l'anno va **sempre**, anche nelle serie: lo ha deciso il proprietario, il
  regolamento (9.5.3) su questo punto è sbagliato.
- L'announce lo compone il server con il PID salvato. `BASE.json` registra i
  file del torrent: se il disco cambia l'upload è rifiutato (409).
- Un upload parte solo dopo la conferma nell'interfaccia, mai due insieme, e
  non si ritenta mai da solo.
- Gli upload programmati (`schedule.js`) partono dal server: ricontrollano file e
  duplicati (con `findDuplicates` di `app/renderer/dupe-check.js`) e nel dubbio non
  caricano. Interrotti da un riavvio diventano `uncertain`, mai ripetuti.
- Le notifiche (`notifications.js`) non fermano mai un upload; nel log mai l'indirizzo,
  che per Telegram e Discord contiene la chiave.
- I link di download di ShareIsland contengono la chiave RSS: `tracker.js` la
  toglie da ogni risposta e la conserva cifrata in `tracker-downloads.json`.
- I client torrent ricevono host e credenziali solo dalle impostazioni salvate;
  il mapping dei percorsi lo applica l'interfaccia (`path-utils.js`).

## Rinomina

- Anteprima calcolata dal server, con impronta del piano; l'applicazione
  ricalcola il piano e rifiuta (409) se il disco è cambiato.
- **Mai sovrascrivere.** Destinazioni esistenti *o duplicate nel piano* bloccano
  tutto. La versione Electron avvisa soltanto sui duplicati: tre episodi con lo
  stesso nome calcolato diventano un file solo e gli altri si perdono.
- Se un'operazione fallisce si annullano quelle già fatte.
- L'interfaccia non mostra più le rinomine passate (scelta del proprietario): il
  registro e `/api/rename/undo` restano solo lato server.
- Ogni rinomina finisce in un registro persistente in `/data` prima di toccare
  il disco. L'annullamento verifica che i file siano gli stessi e che il nome
  originale sia libero.
- I percorsi su Linux distinguono maiuscole e minuscole.

## Radarr e Sonarr

- Importazione diretta con il loro comando `ManualImport`, sempre `importMode: copy`:
  `auto` e `move` sposterebbero l'originale, che può essere in seed.
- Quel comando ignora i motivi di rifiuto e sostituisce il file in libreria:
  l'anteprima li mostra e l'importazione ricontrolla il piano (409 se è cambiato).
- Le correzioni della scheda (`arr-corrections.js`) viaggiano nei campi del comando;
  `folderName` diventa il nome della release, che leggono i Custom Format. Il file
  originale non si rinomina mai. In Sonarr le lingue di un file già in libreria si
  salvano solo con `episodefile/editor`.
- Dopo l'upload vero basta la loro categoria in qBittorrent: niente torrent finti.

## Tag MKV

- `mkvmerge -J` per leggere, `mkvpropedit` per scrivere; codice d'uscita 1 =
  riuscito con avvisi, 2 = errore.
- Stagioni: anteprima per file, elaborazione in sequenza, avanzamento via SSE,
  interruzione tra un file e l'altro, esito per ogni file.
- Le modifiche alle tracce si applicano in blocco solo ai file con la stessa
  struttura di tracce; gli altri vengono segnalati. Vale anche per chi ha forced
  e completi in posizioni diverse.
- Le correzioni proposte (`mkv-tracks.js`) riempiono solo la tabella: a scrivere
  è sempre l'utente.
- I tag cambiano il contenuto del file: avvisare se ha più hardlink (potrebbe
  essere in seed). L'annullamento copre le rinomine, non i tag.

## Comandi

- Test: `npm test` (quelli sui tag richiedono `ffmpeg` e `mkvtoolnix`, altrimenti
  sono saltati)
- Avvio locale: `SHRI_PASSWORD=... SHRI_MEDIA_DIRS=/percorso SHRI_DATA_DIR=/percorso npm start`
- Docker: `docker compose up -d --build` (password in `.env`)
- Programmi dell'immagine: `docker/tools/*.json` (versione e SHA-256), aggiornati
  dalle PR di `update-tools.yml`: `node docker/update-tool.js mkbrr`. Versione
  nuova dell'app: solo il proprietario avvia `release.yml`.

## Note sul repo

- `.gitignore` ignora tutto tranne una whitelist: ogni nuova cartella o file in
  radice va aggiunto lì, altrimenti non viene committato.
- Ramo principale: `master`. Un push esegue test e build; l'immagine
  `ghcr.io/tiberio87/shri-web-tools` si pubblica solo con un tag `vX.Y.Z`,
  per amd64 e arm64.
- `scene-detect.js` e `screenshot-times.js`, di origine incerta, sono stati
  sostituiti da codice scritto da zero (`scene-lookup.js` e
  `buildScreenshotTimes` in `frame.js`): non recuperarli dalla cronologia.
- Regole di naming ufficiali: `docs/RULES.txt`. Mappa del codice:
  `docs/DEVELOPMENT.md`.
- Interfaccia, messaggi e documentazione in italiano.

## Avanzamento

- [x] Fase 1: server, login, esploratore, rinomina con anteprima e annullamento, tag MKV
- [x] Fase 2: metadata, MediaInfo/BDInfo, screenshot, descrizione BBCode
- [x] Fase 3: torrent, duplicati, upload, qBittorrent/Transmission, analisi tracker, cronologia
- [x] Chiusura: upload vero, seed in qBittorrent e BDInfo su un Blu-ray provati dal
  proprietario con le beta; poi la 6.0.0 stabile. Non ancora provati con file
  veri: un film HDR e una stagione intera

Le note di una versione stanno in `docs/RELEASE_NOTES_vX.Y.Z.md`: se il file c'è,
la release usa quelle, altrimenti le genera GitHub.
