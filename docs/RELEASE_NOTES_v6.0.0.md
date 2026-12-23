Prima versione stabile di SHRI-Web-Tools: le funzioni di SHRI-Tools in un'app web da tenere in Docker accanto ai propri file.

## Cosa c'è

- **Upload** guidato: nomi e titolo secondo le regole, metadata, screenshot, BBCode, torrent, duplicati, upload e seed in qBittorrent o Transmission.
- **Tag MKV** per un file o una stagione intera, con anteprima.
- **Analisi** dei torrent già caricati e **Storico** degli upload.
- **Full Disc** Blu-ray e DVD, con scansione BDInfo delle playlist.
- **Login obbligatorio**, chiavi cifrate sul server, accesso limitato alle cartelle configurate.
- Immagine per **amd64 e arm64** con FFmpeg, MKVToolNix, mkbrr e BDInfo già inclusi.

## Rispetto alla 6.0.0-beta.5

- La descrizione BBCode modificata a mano viene inviata al tracker così com'è. Prima partiva sempre quella automatica.
- Se la descrizione modificata non contiene almeno 3 screenshot, l'upload si ferma e lo segnala.
- README nuovo e [guida all'uso](https://github.com/tiberio87/SHRI-Web-Tools/blob/v6.0.0/docs/GUIDA.md) separata.

## Aggiornare

L'immagine è `ghcr.io/tiberio87/shri-web-tools:6.0.0`, oppure `latest`. Le impostazioni in `/data` restano valide.
