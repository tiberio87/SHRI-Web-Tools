Un solo riepilogo prima dell'upload, con l'invio al client torrent nella stessa finestra.

## Novità

- **Riepilogo finale**: titolo, dati, controlli e opzioni attive. Le caselle che erano già nelle opzioni non ci sono più, e **Modifica** riporta lì.
- **Invia a qBittorrent dopo l'upload** (o Transmission): un interruttore, con categoria e cartella di destinazione. È spento la prima volta, poi ricorda la scelta. Compare se il client è configurato.
- **Esito nella stessa finestra**: caricato, torrent scaricato, aggiunto al client. Se il client non risponde l'upload resta valido e si ripete solo l'invio. Se il tracker rifiuta, si legge il motivo e si torna all'upload.
- Con l'interruttore spento si può inviare al client o salvare il `.torrent` anche dopo.

## Cambiamenti

- L'opzione **Non inviare al client** non c'è più: la sostituisce l'interruttore.

I dettagli sono nella [guida](https://github.com/tiberio87/SHRI-Web-Tools/blob/master/docs/GUIDA.md).

## Aggiornare

L'immagine è `ghcr.io/tiberio87/shri-web-tools:6.6.0`, oppure `latest`. Impostazioni e storico restano validi. Chi arriva dalla 6.4.0 o precedenti deve riattivare l'invio a Radarr e Sonarr nelle impostazioni.
