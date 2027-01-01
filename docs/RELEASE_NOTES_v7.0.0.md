Arriva la pagina **Statistiche**: numeri e grafici su tutto ciò che fa l'app.

## Novità

- **Statistiche**, nuova voce nel menu a sinistra, su computer, tablet e telefono e con entrambi i temi:
  - caricamenti, riusciti, dati, peso medio e ore di video, con la variazione rispetto al periodo precedente;
  - andamento nel tempo, percorso dalla categoria all'esito e calendario dell'ultimo anno;
  - profilo dei file: risoluzione, tipo, codec video e audio, HDR, servizi streaming e release personali;
  - durata di ogni passaggio, motivi degli errori, host immagini, servizi esterni, ricerche Scene e operazioni dopo l'upload.
- **Periodo** a scelta, da Oggi a tutto l'archivio o con date libere.
- Ogni riquadro si legge come **torta, barre o tabella** e si può nascondere con **Mostra**.
- **Esportazione** in CSV e JSON, e azzeramento.

I caricamenti già fatti si ricavano dallo Storico al primo avvio. Tempi, chiamate ai servizi, torrent, screenshot e release personali si contano da questa versione in poi.

Le statistiche restano sul tuo server, in `/data`, e contengono solo numeri e categorie: niente titoli, file o ID. Svuotare lo Storico non le cancella.

I dettagli sono nella [guida](https://github.com/tiberio87/SHRI-Web-Tools/blob/master/docs/GUIDA.md#statistiche).

## Aggiornare

L'immagine è `ghcr.io/tiberio87/shri-web-tools:7.0.0`, oppure `latest`. Non c'è niente da cambiare: impostazioni e storico restano validi. Chi arriva dalla 6.4.0 o precedenti deve riattivare l'invio a Radarr e Sonarr nelle impostazioni.
