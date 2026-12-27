Film e serie direttamente in Radarr e Sonarr, con o senza upload.

## Senza condividere

- **Invia a Radarr** e **Invia a Sonarr**, accanto a Upload, importano il file scelto senza passare da un torrent.
- L'anteprima mostra a quale film o episodio va ogni file e avvisa se ne sostituisce uno già in libreria.
- L'originale non viene mai spostato. Con gli hardlink attivi e lo stesso disco non si occupa altro spazio.

## Dopo l'upload

- Per qBittorrent puoi scegliere la categoria di Radarr o Sonarr, che importano da soli il torrent vero. L'opzione **Categoria di Radarr o Sonarr** la propone sempre.
- Se il file è già in libreria si usa la categoria normale.

## Da fare

Configura indirizzo e API key in **Impostazioni → Radarr e Sonarr**. Il film o la serie deve essere già nella loro libreria; i dischi interi non si possono importare. I dettagli sono nella [guida](https://github.com/tiberio87/SHRI-Web-Tools/blob/master/docs/GUIDA.md#radarr-e-sonarr).

## Aggiornare

L'immagine è `ghcr.io/tiberio87/shri-web-tools:6.3.0`, oppure `latest`. Impostazioni e storico restano validi.
