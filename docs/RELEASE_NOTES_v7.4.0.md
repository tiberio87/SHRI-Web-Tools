# SHRI Web Tools 7.4.0

Analisi e modifica è più ordinata.

- **Azzera**: chiude il torrent analizzato e svuota i campi, senza toccare il tracker. Chiede conferma solo se hai modificato qualcosa a mano.
- **Una sola sezione MediaInfo**, visibile con un torrent aperto: riassunto, Apri, Copia e Sostituisci.
- **Sostituisci**: incolli un altro MediaInfo, anche in italiano, un rapporto AVInaptic o un BDInfo, e titolo, tipo, dettagli e BBCode si aggiornano. Il risultato ricorda di cambiarlo anche sul tracker.
- Se il torrent non ha il MediaInfo, la sezione passa in cima già aperta.
- I pulsanti BBCode compaiono solo con un torrent aperto.
- **Tolto "Converti un MediaInfo"** senza torrent: la traduzione in inglese avviene da sola nell'analisi.

**Corretto**: i torrent con `BD Untouched` o `VU` nel nome del file o del torrent tornano `Remux` anche se sul tracker il tipo è Full Disc (errore introdotto con la 7.3.1). La sorgente diventa da sola BluRay, o UHD BluRay in 2160p, anche in Upload. Restano Full Disc quelli che contengono davvero un disco. "Déjà Vu" non viene più scambiato per un `VU`.

## Aggiornare

Scarica la nuova immagine e riavvia il contenitore. Impostazioni e cronologia restano. Chi arriva dalla 6.4.0 o precedente deve riattivare Radarr e Sonarr nelle Impostazioni.
