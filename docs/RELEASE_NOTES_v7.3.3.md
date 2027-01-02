# SHRI Web Tools 7.3.3

- **WEB-DL di Netflix riconosciuti**: le tracce H.264 di Netflix contengono i parametri x264, e l'app le scambiava per ricodifiche (`WEBRip x264`). Ora se i parametri sono quelli di Netflix e il titolo è nel suo catalogo diventano sempre `NF WEB-DL … H.264`, in Upload e in Analisi e modifica, per film e serie.
- Se TMDB non conferma che il titolo è su Netflix, un `WEB-DL` scritto nel nome resta tale; il servizio si sceglie a mano.
- In Analisi e modifica la riga **Tipo** spiega perché il valore sul tracker va corretto.

La presenza su Netflix arriva da TMDB, con dati JustWatch.

## Aggiornare

Scarica la nuova immagine e riavvia il contenitore. Impostazioni e cronologia restano. Chi arriva dalla 6.4.0 o precedente deve riattivare Radarr e Sonarr nelle Impostazioni.
