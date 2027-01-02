## Correzioni

- **Seguiti con il sottotitolo**: un film chiamato "Film 2" sul tracker o nel nome del file viene riconosciuto anche se su TMDB si intitola "Film - Il sottotitolo". Vale in Upload e in Analisi.
- **Scelta del titolo anche in Analisi**: se gli ID del torrent non corrispondono al titolo, si apre la finestra in cui scegliere quello giusto.
- **Scelta del titolo in Upload**: la finestra compare anche quando TMDB non trova il titolo, o quando nessuno dei film di quell'anno gli somiglia.
- **Dischi in Analisi**: senza MediaInfo la sorgente si ricava dalla risoluzione; codec video, audio e canali si leggono dal BDInfo del torrent o da quello incollato.
- I menu di formato, risoluzione e codec mostrano il valore rilevato, e su iPad e iPhone la freccia accanto agli ID non è più un'emoji.

## Aggiornare

L'immagine è `ghcr.io/tiberio87/shri-web-tools:7.3.1`, oppure `latest`. Non c'è niente da cambiare. Chi arriva dalla 6.4.0 o precedenti deve riattivare l'invio a Radarr e Sonarr nelle impostazioni.
