I file con un nome incompleto arrivano a Radarr e Sonarr con i dati giusti.

## Novità

- **Invia a Radarr** e **Invia a Sonarr** usano i dati della scheda, comprese le tue modifiche: gruppo, qualità, lingue, REPACK, servizio e, per Radarr, edizione. La finestra mostra cosa cambia prima di importare.
- **Correggi**: se il file è già in libreria con dati sbagliati, per esempio HDTV e senza gruppo, li sistema e lo fa rinominare lì. L'originale mantiene il suo nome e il seed non si interrompe.
- Con **Usa le correzioni di SHRI Web Tools** disattivato decidono Radarr e Sonarr, come prima.
- Un file singolo senza `S01E01` nel nome usa stagione ed episodio della scheda.

## Correzioni

- Se una cartella contiene episodi di più serie, quelli delle altre restano fuori: prima potevano finire al posto di episodi con lo stesso numero.

## Da sapere

- Codec, audio e HDR li leggono sempre Radarr e Sonarr dal file, e il nome finale segue il loro schema.
- Il servizio compare solo se in Radarr o Sonarr c'è un Custom Format che lo riconosce.

I dettagli sono nella [guida](https://github.com/tiberio87/SHRI-Web-Tools/blob/master/docs/GUIDA.md#radarr-e-sonarr).

## Aggiornare

L'immagine è `ghcr.io/tiberio87/shri-web-tools:6.4.0`, oppure `latest`. Impostazioni e storico restano validi.
