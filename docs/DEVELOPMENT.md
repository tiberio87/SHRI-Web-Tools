# Sviluppo di SHRI-Web-Tools

Guida rapida al codice. Vincoli, architettura e regole di sicurezza stanno in `CLAUDE.md`; uso e configurazione nel `README.md`; regole di naming in `docs/RULES.txt`.

## Avvio in locale

Serve Node.js 22.12 o successivo. FFmpeg, MKVToolNix, mkbrr e BDInfo sono necessari solo per le funzioni che li usano.

```bash
npm ci
```

```bash
SHRI_PASSWORD=password-locale SHRI_MEDIA_DIRS=/percorso/media SHRI_DATA_DIR=/percorso/dati npm start
```

L'interfaccia è su `http://localhost:8080`. Non c'è compilazione: per l'interfaccia basta ricaricare la pagina, per il server si riavvia.

## Test

```bash
npm test
```

I test creano da soli file temporanei. Tracker, host immagini e client torrent sono finti: nessun test deve uscire in rete (`tests/helpers/fake-net.js`) né toccare media reali. Senza FFmpeg o MKVToolNix i test che li usano vengono saltati.

## Percorso di una richiesta

```
app/renderer/*.js -> window.api (app/web-api.js) -> server/routes/api.js -> server/services/*.js
```

- Le rotte validano e chiamano i servizi, che non conoscono HTTP.
- I lavori lunghi (`server/tasks.js`) rispondono subito con un id; il browser chiede l'esito a intervalli. L'avanzamento arriva con gli eventi (`server/events.js`).
- I percorsi mandati dal browser passano sempre da `server/paths.js`.

## Dove si trova cosa

| Funzione | Interfaccia (`app/renderer/`) | Server (`server/services/`) |
|---|---|---|
| Sezioni e pagina Impostazioni | `navigation.js`, `settings-tools.js`, `settings-search.js` | `../settings.js` |
| Esploratore | `file-browser.js` | `files.js` |
| Lettura di nomi e MediaInfo | `parsing-tools.js`, `media-utils.js`, `auto-detect.js` | `media.js`, `bdinfo.js` |
| Titoli e regole | `rename.js`, `rules-check.js` | |
| Rinomina | `rename-flow.js` | `rename.js` |
| Tag MKV | `mkv-tagger.js`, `mkv-titles.js` | `mkv.js` |
| Metadata | `metadata.js` | `metadata.js`, `api-keys.js`, `remembered-ids.js` |
| Release Scene | `scene-manager.js` | `scene.js`, `scene-lookup.js` |
| Screenshot | `upload-kit.js`, `image-hosts.js` | `screenshots.js`, `frame.js`, `overlays.js`, `dvd-menus.js`, `image-hosts.js` |
| Descrizione BBCode | `bbcode.js` | |
| Torrent | `upload-kit.js` | `torrents.js`, `torrent-worker.js` |
| Duplicati, analisi, upload | `dupe-check.js`, `tracker-analysis.js`, `avinaptic.js`, `upload-kit.js`, `upload-options.js`, `upload-summary.js`, `release-card.js`, `flags.js`, `client-category.js` | `tracker.js` |
| Radarr e Sonarr | `arr-tools.js` | `arr.js`, `arr-corrections.js` |
| Client torrent | `upload-kit.js` | `torrent-clients.js`, `qbittorrent-api.js` |
| Storico | `upload-history.js` | `upload-history.js` |
| Upload programmati | `scheduled-uploads.js` | `schedule.js` |
| Notifiche | `notification-tools.js` | `notifications.js` |
| Statistiche | `stats.js`, `stats-tools.js`, `charts.js` | `stats.js`, `upload-profile.js`, `outbound.js`, `../usage.js` |

`app/renderer.js` collega i moduli. Costanti e ID del tracker sono in `app/renderer/constants.js` (`SHRI_TYPE_ID`), i servizi streaming in `app/services.json`, i valori predefiniti delle impostazioni in `server/settings.js`. Gli stili della versione web vanno in `app/web.css`, quelli di Statistiche in `app/stats.css`.

I conteggi delle statistiche si fanno solo in `server/usage.js`, che avvolge i servizi: un servizio nuovo si aggiunge lì. In `stats.json` non devono finire titoli, percorsi o ID.

I campi delle impostazioni con `data-setting="nome"` in `index.html` si leggono e si salvano da soli: per aggiungerne uno bastano il campo e il suo valore predefinito.

## Prima di pubblicare

1. `npm test`.
2. Prova nel browser di ciò che è cambiato, anche con il tema chiaro e a larghezza di telefono.
3. Un push su `master` esegue test e build per amd64 e arm64. L'immagine si pubblica solo con il workflow *Nuova versione*.

Un upload vero si fa solo di proposito: il tracker non ha un ambiente di prova.
