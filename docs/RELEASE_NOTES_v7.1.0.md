Upload programmati, notifiche, ID ricordati e ricerca nelle impostazioni.

## Novità

- **Carica a un orario**: nel riepilogo finale scegli giorno e ora e chiudi pure il browser. All'ora scelta il server ricontrolla file e duplicati, carica e, se vuoi, manda il torrent al client. Se qualcosa non torna non carica e ti avvisa. Gli upload in attesa sono in cima allo Storico, da dove si annullano o si fanno partire subito.
- **Notifiche** su Telegram, Discord, ntfy e Pushover quando un upload riesce o fallisce, con **Invia prova** nelle impostazioni.
- **ID ricordati**: gli ID corretti, scelti o usati per un upload restano legati al file, anche se lo rinomini dall'app. Alla riapertura non serve cercarli di nuovo.
- **Cerca nelle impostazioni**: trova una voce e ti porta lì.

## Correzioni

- **Titolo italiano da IMDb**: IMDb rifiutava la richiesta e, se TMDB non aveva il titolo italiano, restava quello originale.
- **Tracce fantasma nei DVD**: alcuni dischi dichiarano audio e sottotitoli che non contengono; ora non finiscono più nelle lingue.
- **Descrizione troppo lunga**: il riepilogo avvisa se supera lo spazio del tracker (65.535 byte).

Il modello della descrizione BBCode non cambia. I dettagli sono nella [guida](https://github.com/tiberio87/SHRI-Web-Tools/blob/master/docs/GUIDA.md#upload-a-un-orario).

## Aggiornare

L'immagine è `ghcr.io/tiberio87/shri-web-tools:7.1.0`, oppure `latest`. Non c'è niente da cambiare: impostazioni e storico restano validi. Chi arriva dalla 6.4.0 o precedenti deve riattivare l'invio a Radarr e Sonarr nelle impostazioni.
