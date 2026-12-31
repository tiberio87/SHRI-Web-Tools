La scheda del titolo durante l'upload, la categoria giusta in qBittorrent e screenshot HDR senza barre.

## Novità

- **Scheda del titolo**: premendo **Upload**, la colonna destra mostra locandina, ID con i link, generi, trama, lingue di audio e sottotitoli, dati del file, uscita, cast e paese. Un interruttore elenca le singole tracce. Le linguette **Opzioni** e **Scheda** passano dall'una all'altra. Serve la API key di TMDB.
- **Categoria di qBittorrent dalla cartella di origine**: un file in una cartella `radarr` propone la categoria `radarr`, uno in `sonarr` propone `sonarr`. Se nessuna cartella ha il nome di una categoria, si sceglie in base a film o serie.

## Correzioni

- **Barre negli screenshot HDR**: sui server senza scheda grafica la conversione con libplacebo poteva lasciare una griglia di strisce chiare. Gli screenshot già caricati vanno rigenerati.
- Per i film veniva proposta la prima categoria dell'elenco, per esempio `sonarr`.
- Un file già nella libreria di Radarr o Sonarr non finisce più nella categoria dell'altro.

I dettagli sono nella [guida](https://github.com/tiberio87/SHRI-Web-Tools/blob/master/docs/GUIDA.md).

## Aggiornare

L'immagine è `ghcr.io/tiberio87/shri-web-tools:6.7.0`, oppure `latest`. Impostazioni e storico restano validi. Chi arriva dalla 6.4.0 o precedenti deve riattivare l'invio a Radarr e Sonarr nelle impostazioni.
