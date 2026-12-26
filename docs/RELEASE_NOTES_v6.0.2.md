Upload più rapido: meno passaggi, controlli tutti insieme.

## Novità

- **Una sola pagina di controllo** al posto dei tre passi. Nomi, duplicati, torrent, screenshot e descrizione hanno ognuno il suo stato, e in basso è scritto cosa manca.
- **Invio al client con un clic**: a fine upload l'app scarica il .torrent dal tracker e lo passa a qBittorrent o Transmission.
- **Duplicati controllati subito**, appena il film è riconosciuto. Il risultato compare sotto il titolo e nel riepilogo finale.
- **Pulsante Upload** giallo, al centro in basso. Compare solo dopo aver scelto un file.
- Il riassunto **MediaInfo** è dentro MediaInfo & Dettagli.
- Tolto **Riapri ultimo upload**.

## Correzioni

- **Duplicati non segnalati**: con gli ID IMDb che iniziano per zero (come `tt0111161`) un duplicato vero poteva risultare assente.
- **UHD** si spunta solo per i 2160p da disco (Remux, Full Disc, Encode da BluRay), come dicono le regole, e compare anche nei titoli delle serie.

## Aggiornare

L'immagine è `ghcr.io/tiberio87/shri-web-tools:6.0.2`, oppure `latest`. Le impostazioni restano valide.
