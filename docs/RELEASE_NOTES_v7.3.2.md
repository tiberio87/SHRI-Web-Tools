# SHRI Web Tools 7.3.2

## Riconoscimento dei titoli

- **Anno e IMDb giusti**: titolo, anno e IMDb vengono sempre dalla stessa scheda TMDB. Prima l'anno e l'IMDb potevano arrivare da un omonimo su OMDb. OMDb ora si usa solo se TMDB non trova nulla, e solo se tipo, titolo e anno corrispondono.
- **ID nei tag del MKV**: un file che ha già gli ID TMDB, IMDb o TVDB nei tag viene riconosciuto senza cercare.
- **ID da Radarr e Sonarr**: se sono attivi e il titolo è nella loro libreria, l'ID arriva da lì.
- **Omonimi**: fra film con lo stesso titolo decide la durata. Se resta un dubbio si apre la finestra di scelta.
- **Ricerca più robusta**: prova anche numeri romani e arabi, i due titoli di un nome con AKA e il titolo senza le ultime parole.
- Gli ID scritti da te e quelli ricordati hanno sempre la precedenza.

## Serie TV

- **L'anno c'è sempre nel titolo**, in Upload e in Analisi e modifica: è quello della prima stagione. Si toglie con **Includi anno**.

## Aggiornare

Scarica la nuova immagine e riavvia il contenitore. Impostazioni e cronologia restano. Chi arriva dalla 6.4.0 o precedente deve riattivare Radarr e Sonarr nelle Impostazioni.
