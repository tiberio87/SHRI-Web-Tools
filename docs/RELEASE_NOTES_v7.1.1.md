## Correzioni

- **Analisi, ID sbagliati sul tracker**: se l'IMDb scritto sul tracker non è del film (per esempio ripete il numero di TMDB), ora si parte dall'ID TMDB e si suggerisce l'IMDb giusto, segnalando quello errato. Prima veniva riproposto quello sbagliato e mancavano trama e dati.
- **ID di nuovo copiabili ovunque**: un tocco copia, la freccia ↗ accanto apre la pagina. Di IMDb si copiano solo le cifre, come chiede il modulo del tracker.

## Aggiornare

L'immagine è `ghcr.io/tiberio87/shri-web-tools:7.1.1`, oppure `latest`. Non c'è niente da cambiare. Chi arriva dalla 6.4.0 o precedenti deve riattivare l'invio a Radarr e Sonarr nelle impostazioni.
