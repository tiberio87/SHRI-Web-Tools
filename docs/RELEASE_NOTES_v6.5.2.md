In Analisi si convertono anche i rapporti AVInaptic dei file MKV e quelli copiati senza parentesi.

## Correzioni

- Un rapporto senza parentesi quadre e due punti non viene più rifiutato per la "Traccia video" mancante. Il nome del file viene ricomposto anche se va a capo.
- Nel MediaInfo creato entrano lingue e titoli delle tracce, sottotitoli, capitoli, versione e opzioni di x264.
- Se il rapporto indica la lingua dell'audio vale quella; altrimenti la prima traccia resta italiana.
- Un file codificato con x264 o x265 è Encode anche se sul tracker è classificato come Remux o disco completo.
- Se la sorgente non è nota l'app la chiede dopo il rapporto, non prima, e il BBCode aperto si aggiorna con la scelta.

I dettagli sono nella [guida](https://github.com/tiberio87/SHRI-Web-Tools/blob/master/docs/GUIDA.md).

## Aggiornare

L'immagine è `ghcr.io/tiberio87/shri-web-tools:6.5.2`, oppure `latest`. Impostazioni e storico restano validi. Chi arriva dalla 6.4.0 o precedenti deve riattivare l'invio a Radarr e Sonarr nelle impostazioni.
