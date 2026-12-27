Pannello delle opzioni di upload e titoli allineati ai regolamenti ShareIsland aggiornati.

## Opzioni di upload

- **Un pannello a gruppi**: tracker, titolo, screenshot, descrizione e torrent, valide per il file aperto. Alcune si possono salvare come predefinite.
- Durata di Free e Double Upload, numero di screenshot, fotogrammi scelti, menu del disco, testo aggiuntivo e altro.

## Titolo sul tracker

- **Lingua**: con due lingue va prima quella con l'audio migliore; il francese è `FRA`.
- **Serie**: titolo dell'episodio compreso, anno solo se fa parte del titolo su TVDB (serve la chiave TVDB).
- **Edizione, HYBRID, 3D e REPACK** letti dal nome del file. `PROPER` e `RERIP` non vanno nel titolo.
- **Audio**: `DTS-HD HR`, `LPCM`, canali `2.1`, `3.1` e `4.1`.
- **Video**: `1080i`, `576i` e `480i`, `10-bit` senza HDR, HLG, Dolby Vision dei Blu-ray UHD.
- **DVD** con `PAL` o `NTSC`, e regioni `ITA`, `GER`, `SPA`, `JPN`.
- I due punti diventano un trattino: `El Camino - A Breaking Bad Movie`.

## Descrizione e upload

- La descrizione non contiene più trama e link a TMDB e IMDb: il tracker li mostra già.
- Per i DVD il MediaInfo del VOB va in uno spoiler.
- Il riepilogo segnala i film senza audio italiano e i file che non sono MKV.

## Da fare

Per i film senza audio italiano aggiungi `FOREIGN=numero della categoria` in **Impostazioni → Categorie**.

## Aggiornare

L'immagine è `ghcr.io/tiberio87/shri-web-tools:6.2.0`, oppure `latest`. Impostazioni e storico restano validi. I nomi proposti per i file possono cambiare: controlla l'anteprima.
