Nuove impostazioni per screenshot e host immagini, e un MediaInfo anche per i vecchi AVI.

## Novità

- **Host immagini**: fino a quattro in ordine di priorità, con **OnlyImage** e **imgbox** accanto a PTScreens e imgBB. Se con uno riescono troppe poche immagini, le mancanti passano da sole al successivo. Si regolano anche caricamenti contemporanei e pausa.
- **Screenshot**: proporzioni, limite alla CPU, catture contemporanee, compressione, algoritmo HDR e scritte sulle immagini con anteprima. I menu dei DVD si catturano da soli.
- **Analisi**: se il torrent non ha MediaInfo si incolla il rapporto AVInaptic. Diventa un MediaInfo da copiare e completa titolo e BBCode.
- **Titoli dei vecchi AVI**: codec XviD e DivX, sorgente da BDRip, DVDRip, HDTV, SATRip e simili.

## Cambiamenti

- **L'invio a Radarr e Sonarr è spento di base**: dopo l'aggiornamento va riattivato in **Impostazioni → Radarr e Sonarr**. Indirizzi e chiavi restano salvati.
- I video fino a 640x360 hanno risoluzione `360p`, come da regolamento, e non più `480p`.
- Le proporzioni dei video con pixel non quadrati si correggono di base solo per i DVD. Per gli altri si attiva in **Impostazioni → Screenshot**.

## Correzioni

- In Analisi, durata, bitrate audio e proporzioni nel BBCode potevano uscire come N/D.

## Da sapere

- imgbox non richiede una chiave, ma rifiuta le immagini oltre 10 MB, facili da superare in 4K.

I dettagli sono nella [guida](https://github.com/tiberio87/SHRI-Web-Tools/blob/master/docs/GUIDA.md).

## Aggiornare

L'immagine è `ghcr.io/tiberio87/shri-web-tools:6.5.0`, oppure `latest`. Impostazioni e storico restano validi.
