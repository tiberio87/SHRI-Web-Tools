In Analisi il rapporto AVInaptic ha la precedenza sui dati del tracker.

## Correzioni

- Con **Crea MediaInfo** formato, sorgente, risoluzione, codec e lingua vengono dal rapporto. Tipo e categoria scelti sul tracker valgono solo se lì manca il dato.
- Un XviD classificato sul tracker come disco completo non produce più un titolo con `Blu-ray` e senza lingua, né la sezione BDINFO nel BBCode.
- Se il nome del file nel rapporto indica un episodio, titolo e metadata lo seguono anche quando il torrent è classificato come film.
- Nel MediaInfo creato la prima traccia audio è indicata come italiana, e la riga sulla provenienza è in inglese.

## Da sapere

- **Crea MediaInfo** sostituisce anche i valori cambiati a mano in quei campi: le correzioni vanno fatte dopo.
- Se la prima traccia non è italiana, la lingua va corretta a mano.

I dettagli sono nella [guida](https://github.com/tiberio87/SHRI-Web-Tools/blob/master/docs/GUIDA.md).

## Aggiornare

L'immagine è `ghcr.io/tiberio87/shri-web-tools:6.5.1`, oppure `latest`. Impostazioni e storico restano validi. Chi arriva dalla 6.4.0 o precedenti deve riattivare l'invio a Radarr e Sonarr nelle impostazioni.
