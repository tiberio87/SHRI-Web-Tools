# Guida all'uso

Dettagli su ogni funzione di SHRI-Web-Tools. Per installarlo e fare il primo upload parti dal [README](../README.md).

## Interfaccia

- **A sinistra** le sezioni: Upload, Tag MKV, Analisi, Storico, Statistiche; in basso Impostazioni, Tema, Esci.
- **Accanto** i file del server, comuni a Upload e Tag MKV: il file scelto resta selezionato passando dall'una all'altra. Un clic sul nome di una cartella la apre; la casella accanto la sceglie come sorgente (stagione o disco). Il pulsante con le frecce **allarga** l'elenco in una finestra: lì scegli e confermi con **Usa**. La ricerca guarda in tutte le cartelle configurate, oppure solo in quella aperta, e l'elenco si ordina per nome, data o dimensione. Per un disco puoi scegliere anche `BDMV` o `VIDEO_TS`: si usa la cartella che li contiene.
- **In alto** il nome del file scelto. **Chiudi file** lo toglie dall'app senza toccarlo.
- **Al centro** i dati del file scelto: compaiono solo dopo la scelta.
- **Su telefono e tablet stretti** le sezioni sono schede in alto. In basso una barra passa tra **File**, **Upload**, **Opzioni** e **Scheda**: scelto un file si va da soli a Upload. Nelle Impostazioni il pulsante in alto a sinistra apre il menu delle categorie, con la ricerca.
- **A destra**, in Upload, le [opzioni](#opzioni-upload) di questo upload. Il riepilogo finale elenca quelle attive, e **Modifica** riporta qui. Premendo **Upload** al loro posto compare la [scheda](#scheda-del-titolo); le linguette in alto passano dall'una all'altra.
- **Impostazioni** è una pagina divisa per categorie. Le modifiche valgono dopo **Salva impostazioni**; un punto sull'icona segnala quelle non salvate.

## Opzioni upload

Le opzioni sono divise in gruppi: un clic sul titolo apre o chiude il gruppo. Puoi cercarle per nome o sigla, filtrarle per Film, Serie TV o Disco e portare in cima le preferite con la stella. Il pulsante con le frecce allarga il pannello.

- **Tracker**: oltre alle opzioni già presenti, durata in giorni di Free e Double Upload, In evidenza e In cima. Tutte queste, con Internal, Free, Double Upload e Refundable, sono riservate a staff e internal: agli altri il tracker le ignora senza dare errore.
- **Titolo**: tag del gruppo; togliere anno, stagione, titolo dell’episodio, edizione o tag dal titolo sul tracker. Non cambia i nomi dei file.
- **Screenshot**: numero, fotogrammi scelti (`1250` oppure `0:12:30`), host immagini e cartella con le immagini dei menu del disco. I menu si aggiungono agli screenshot, non li sostituiscono.
- **Descrizione**: testo aggiuntivo, anche preso da un `.txt` o `.nfo`.
- **Torrent e client**: dimensione massima dei pezzi, tag in qBittorrent, categoria di Radarr o Sonarr.

**Salva come predefinite** conserva le opzioni valide per ogni upload: quelle del tracker (tranne durate, In evidenza e In cima), la dimensione dei pezzi e il tag di qBittorrent. Le altre valgono solo per il file scelto e si azzerano quando ne scegli un altro.

## Scheda del titolo

Durante l'upload la colonna destra mostra che cosa stai caricando: locandina, ID con i link, generi, trama, lingue di audio e sottotitoli, dati del file, uscita, cast e paese. L'interruttore accanto ad Audio e Sottotitoli elenca le singole tracce. Locandina, trama e cast vengono da TMDB e servono la sua API key. Su telefono e tablet stretti si apre con **Scheda**, nella barra in basso.

## Torrent e client

- **Categoria di qBittorrent**: se la sorgente è in una cartella con il nome di una tua categoria, per esempio `/data/torrents/radarr`, viene proposta quella. Altrimenti si sceglie in base a film o serie. Nel riepilogo puoi sempre cambiarla.

- Il `.torrent` vale finché i file non cambiano. Se li rinomini o ne modifichi i tag dopo averlo creato, l'app chiede di rigenerarlo prima dell'upload.
- mkbrr è il generatore predefinito; se fallisce si usa quello interno, più lento.
- qBittorrent o Transmission possono stare su un altro server. In **Mapping percorsi** indica a sinistra la cartella come la vede questa app (per esempio `/film`) e a destra come la vede il client (per esempio `/mnt/nas/film`).
- Se il client gira sul computer che ospita il container, come host usa il suo indirizzo IP oppure `host.docker.internal` (Docker Desktop): `127.0.0.1` è il container stesso.

## Radarr e Sonarr

L'invio è spento finché non lo attivi. Si configurano in **Impostazioni → Radarr e Sonarr**: interruttore, indirizzo, API key e, se vedono i file con un percorso diverso, il mapping. Il film o la serie deve essere già nella loro libreria.

- **Senza condividere**: accanto a **Upload** c'è **Invia a Radarr** per i film o **Invia a Sonarr** per serie e anime. Una finestra mostra a quale film o episodio va ogni file e avvisa se ne sostituisce uno già in libreria; dopo **Importa** ci pensano loro. Non serve un torrent.
- **Nomi incompleti**: gruppo, qualità, lingue, REPACK, edizione (Radarr) e servizio arrivano dalla scheda, comprese le tue modifiche. La finestra mostra cosa cambia; togli **Usa le correzioni di SHRI Web Tools** per lasciar decidere a Radarr e Sonarr. Codec, audio e HDR li leggono sempre dal file.
- **Già importato male?** Apri lo stesso file, sistema la scheda e premi di nuovo **Invia a…**: il pulsante diventa **Correggi** e cambiano solo i dati e il nome nella libreria.
- **Cartelle con più serie**: i file che sembrano di un'altra serie restano fuori.
- **L'originale non si sposta mai**. Se in Radarr o Sonarr gli hardlink sono attivi e i file stanno sullo stesso disco, non si occupa altro spazio.
- **Dopo l'upload**: nella finestra finale puoi scegliere per qBittorrent la categoria di Radarr o Sonarr, così importano da soli il torrent vero. L'opzione **Categoria di Radarr o Sonarr** la propone sempre. Se il file è già nella loro libreria si usa una categoria che nessuno dei due importa, o nessuna.
- Per l'import dopo l'upload Radarr e Sonarr devono avere qBittorrent fra i loro client, con la stessa categoria. Se lì è attiva la rimozione dei download completati, a fine seed possono togliere il torrent.
- I dischi interi (`BDMV`, `VIDEO_TS`) non si possono importare.
- Con un hardlink libreria e originale sono lo stesso file: i tag MKV scritti su uno cambiano anche l'altro.

## Tag MKV

Scegli un file `.mkv` o la cartella di una stagione (**Usa**): le tracce si leggono da sole. Per ogni file vedi il titolo attuale, quello nuovo e l'esito.

- Il titolo accetta `{episodio}` (`S01E02`) e `{nome}` (nome del file).
- Le modifiche alle tracce valgono per i file con la stessa struttura; gli altri ricevono solo titolo e ID e vengono segnalati.
- **Predefinita** e **Forzata** dicono al lettore quali tracce far partire.
- **Proponi correzioni** compila la tabella senza toccare il file: audio italiano predefinito, una sola traccia predefinita per tipo, sottotitoli forced riconosciuti e segnati, nomi `Regolari`, `SDH` e `Forced` al posto di quelli generici. I forced si riconoscono dal nome o dal numero di battute, molto più basso delle altre tracce nella stessa lingua. Sotto la tabella leggi che cosa cambia, traccia per traccia; **Annulla modifiche** torna ai valori del file.
- **Avvisi**: lingua mancante, tracce indistinguibili, DTS doppione di un DTS-HD MA, audio oltre a italiano e originale (2.3), più predefinite, audio predefinito non italiano.
- In una stagione, un episodio con i sottotitoli in un altro ordine non riceve le modifiche alle tracce.
- I tag esistenti vengono sostituiti, comprese le statistiche delle tracce scritte da mkvmerge.
- **I tag cambiano il contenuto del file:** se è in seed, il torrent non è più valido. Né i tag né le rinomine si possono annullare dall'interfaccia: controlla l'anteprima.

## Upload a un orario

Nel riepilogo finale attiva **Carica a un orario**, scegli giorno e ora e premi **Programma l’upload**. L'ora è quella del dispositivo che stai usando. Da lì in poi ci pensa il server: il browser può restare chiuso.

- All'ora scelta il server verifica che i file siano gli stessi e ripete la ricerca dei duplicati. Se ne è comparso uno nuovo, o il tracker non risponde, **non carica** e ti avvisa.
- Se era attivo l'invio al client, scarica anche il `.torrent` e lo manda a qBittorrent o Transmission.
- Gli upload in attesa sono in cima allo **Storico**, con **Carica ora** e **Annulla**. **Carica ora** e **Riprova ora** non ripetono la ricerca dei duplicati.
- Se all'ora scelta il server era spento, parte entro un'ora di ritardo; oltre, aspetta una tua decisione. Se si spegne a metà di un upload non riprova: controlla prima sul sito.
- Si può programmare fino a 60 giorni prima.

## Notifiche

In **Impostazioni → Notifiche** compila uno o più servizi e premi **Invia prova**, poi salva. Ogni upload, anche programmato, manda un messaggio quando riesce o fallisce.

- **Telegram**: crea un bot con @BotFather, copia il token e scrivigli un messaggio. L'ID della chat te lo dice per esempio @userinfobot.
- **Discord**: nel canale, Modifica canale → Integrazioni → Webhook → Copia URL.
- **ntfy**: scegli un argomento difficile da indovinare e iscriviti nell'app. Il token serve solo se il server richiede l'accesso.
- **Pushover**: chiave utente e token di una tua applicazione.

Nel messaggio ci sono il titolo del torrent e l'esito. Se un avviso non parte, l'upload non ne risente e il motivo è nel log del container.

## Storico

Ogni upload resta qui, anche quando il tracker lo rifiuta: in quel caso vedi il motivo.

- **Cerca** per titolo, file, gruppo o ID (`tt0111161`, `tmdb:278`, `tvdb:…`, `mal:…`) e filtra per categoria, tipo, risoluzione, date ed esito.
- Un clic su una voce ne apre i dettagli: pagina del torrent, `.torrent`, ID, screenshot, descrizione e MediaInfo.
- **CSV** e **JSON** scaricano le voci mostrate in quel momento.
- Le locandine arrivano da TMDB: serve la sua API key nelle Impostazioni.
- **Elimina voce** e **Svuota storico** non toccano i torrent sul tracker.

## Statistiche

Numeri e grafici su ciò che fa l'app: caricamenti, esiti, dati, profilo dei file, tempo di ogni passaggio, host immagini e servizi esterni.

- **Periodo**: da Oggi a Tutto, oppure date a scelta. Le frecce verdi e rosse confrontano il periodo precedente di uguale durata.
- **Torta, barre o tabella**: le icone in alto a destra di ogni riquadro. Passando sopra un grafico, o toccandolo, vedi i valori; sotto le linee, un clic su un nome la nasconde.
- **Mostra** sceglie i riquadri visibili. Queste scelte restano nel browser.
- **Menu ⋯**: esporta in CSV o JSON, ripristina la vista, azzera le statistiche.

Al primo avvio della 7.0 i caricamenti si ricavano dallo Storico. Tempi, chiamate ai servizi, torrent, screenshot e release personali si contano invece solo da quel momento. Un caricamento in moderazione conta come riuscito.

Le statistiche sono separate dallo Storico: svuotarlo non le cambia, e azzerarle non tocca lo Storico. In `/data/stats.json` ci sono solo numeri e categorie, mai titoli, file o ID. La durata di una stagione è stimata dal peso, perché il MediaInfo riguarda un solo episodio.

## Funzioni principali

### 1. Rinomina file/cartelle
- Auto-detect di titolo, anno, stagione, episodio dal nome file e dai metadata.
- Il titolo si riconosce, in quest'ordine, da: ID scritti da te, ID ricordati, tag del file MKV, Radarr o Sonarr (se attivi), ricerca su TMDB. Titolo, anno e IMDb vengono sempre da TMDB; OMDb si usa solo se TMDB non trova nulla.
- Fra film con lo stesso titolo decide la durata; se resta un dubbio si apre la finestra di scelta. ID che portano a un titolo e a un anno diversi da quelli del file vengono ignorati.
- Parsing MediaInfo/BDInfo per codec, audio, HDR e sorgente.
- Rilevamento automatico del tag servizio streaming dal nome originale (NF, AMZN, HMAX, ATVP, DSNP, Paramount+, TIMvision, Rakuten TV, Pluto TV, MUBI, ecc.) — il tag viene sempre preservato nel nome rinominato anche se non selezionato manualmente.
- **Popup disambiguazione formato**: quando il formato non è rilevabile dal nome file o da MediaInfo, compare un popup che chiede di selezionare il formato corretto (WEB-DL, WEBRip, Encode, Remux, Full Disc). Se si seleziona Encode viene chiesta anche la sorgente (BluRay, UHD BluRay, WEBRip, DVD, HDTV). Il popup compare anche per contenuti rilevati come Encode che potrebbero essere WEB-DL (es. NF/HMAX).
- **Full Disc Blu-ray/DVD**: naming dedicato, regione obbligatoria, gestione della traccia audio italiana e rilevamento del tag gruppo dal nome cartella. Distinzione automatica della sorgente **DVD5/DVD9**. Per i Blu-ray l'upload si apre solo dopo la scansione BDInfo della playlist selezionata.
- **Tag UHD** applicato nel titolo solo per i formati da disco in 2160p.
- **Titolo sul tracker secondo le regole di ShareIsland** (`docs/RULES.txt`, punto 9):
  - lingua `ITA`, `ITA - ENG`, `ENG - ITA` o `ITA - MULTI`: con due lingue va prima quella con l'audio migliore, a parità l'italiano;
  - i due punti del titolo diventano un trattino: `El Camino - A Breaking Bad Movie`;
  - `NF WEB-DL` quando i parametri video sono quelli di Netflix e il titolo è nel suo catalogo (TMDB, dati JustWatch): `crf=` nel MediaInfo in quel caso non indica una ricodifica. Se il catalogo non lo conferma, un WEB-DL scritto nel nome resta tale e il servizio va scelto a mano;
  - l'anno sempre, anche nelle serie: è quello della prima stagione (si toglie con **Includi anno**);
  - titolo dell'episodio dopo `S01E01`;
  - edizione, distributore (Criterion, Masters of Cinema, Warner Archive), `HYBRID`, `3D` e `REPACK` letti dal nome del file o della cartella. `PROPER` e `RERIP` restano nel file ma non vanno nel titolo;
  - `1080i`, `576i` e `480i` per i video interlacciati, `HDR` anche per HLG, `10-bit` per i video a 10 bit senza HDR;
  - `UHD` automatico solo per i 2160p da disco; nei WEB puoi spuntarlo a mano;
  - DVD come `PAL DVD5`, `NTSC DVD9` o `PAL DVD` per gli encode, e regione (`EUR`, `USA`, `ITA`, `GER`...) solo per i Full Disc.
- **Film senza audio italiano**: la regola 2.5 chiede la categoria Foreign Movie. Aggiungi `FOREIGN=ID` in **Impostazioni → Categorie** e verrà usata da sola.
- **Rinomina automatica dei singoli episodi** all'interno delle cartelle di stagioni serie TV.
- **Rilevamento release Scene** (srrDB e predb.net): riconosce le release Scene dal nome esatto e recupera l'NFO da srrDB.
- Correzione automatica di titolo/anno quando il titolo inizia con un anno.
- Gestione multi-episode (es. S01E01-E02).
- **Finestra di rinomina**: si apre dal pulsante **Rinomina** accanto al titolo, dove un numero dice quanti nomi cambierebbero. Mostra i nomi attuali e quelli proposti, e lascia scegliere tra cartella e file. Si apre anche quando premi **Upload**, se i nomi non seguono le regole; per non riceverla più togli la spunta in fondo alla finestra.
- Regole di naming allineate al tracker (vedi [RULES.txt](RULES.txt)).

### 2. Upload guidato
- **Una sola pagina di controllo**: nomi, duplicati, torrent, screenshot e descrizione, ognuno con il suo stato. In basso è scritto cosa manca. Nomi e duplicati avvisano soltanto; torrent, screenshot e descrizione devono essere pronti.
- Generazione BBCode per la descrizione del torrent con footer `Generated by SHRI-Tools vX.X.X`.
- Creazione `.torrent` (tramite create-torrent o mkbrr).
- **Duplicati controllati subito**: la ricerca sul tracker parte appena il film è riconosciuto e il risultato compare sotto il titolo. Si ripete se cambi formato, risoluzione o ID, ed è anche nel riepilogo finale.
- **Riepilogo finale**: titolo, dati, controlli e opzioni attive, prima di un upload che non si può annullare da qui. Con **Invia a qBittorrent dopo l’upload** (o Transmission) il .torrent del tracker viene scaricato e passato al client da solo, nella categoria scelta. L'interruttore ricorda l'ultima scelta e compare se il client è configurato.
- **Esito nella stessa finestra**: ogni passaggio con il suo stato. Se il client non risponde l'upload resta valido e si ripete solo l'invio; con l'interruttore spento si può inviare o salvare il .torrent anche dopo.
- Compatibile con **qBittorrent 5.2.0+** (gestione cookie `QBT_SID_<porta>`, header CSRF, risposta HTTP 204).
- **Seed immediato**: SHRI-Tools rileva la versione WebAPI di qBittorrent e usa `skip_checking` fino alla WebAPI 2.15.x oppure `seedMode` dalla WebAPI 2.16.0 (qBittorrent 5.3+). In questo modo i torrent creati da file già presenti possono partire in seeding senza un nuovo controllo hash.
- **Flag upload avanzati** nelle opzioni: Upload anonimo, Personal release, Coda moderazione, Internal, Refundable, Free (%), Double Upload.
- **Canali audio nei nomi dei file**: attaccati per DDP, DD e AAC (`DDP5.1.Atmos`), separati per gli altri (`TrueHD.7.1.Atmos`, `DTS-HD.MA.5.1`). Il titolo sul tracker segue invece le regole: `DD+ 5.1 Atmos`.
- **Mapping percorsi multipli** locale/remoto quando il client gira su un'altra macchina.
- **BBCode con link tracker**: la sezione LINKS include IMDb, TMDb e — per le serie TV — TheTVDB.
- **Sezioni Extra Encode**: per le release **Encode** (x264/x265) la finestra chiede se inserire nel BBCode la **sorgente** (`--- SORGENTE ---`), la **comparazione screen** (`--- COMPARAZIONE ---`, es. link slow.pics) e il **log dell'encode** (`--- ENCODE NOTES ---`). Le sezioni compaiono tra RELEASE NOTES e SHOUTOUTS solo quando compilate.
- **Descrizione modificabile**: il testo cambiato a mano va sul tracker così com'è; svuotandolo torna quello automatico. Deve contenere almeno 3 screenshot. Il riepilogo avvisa se supera 65.535 byte, lo spazio previsto dal tracker.
- **Cartella job**: al termine del flusso viene creata automaticamente una cartella `<OutputDir>/<Titolo>/` con file a nome fisso:
  - `BASE.torrent` — torrent generato localmente, con `BASE.json` per accorgersi se i file cambiano
  - `MEDIAINFO.txt` — output MediaInfo completo
  - `DEBUG.txt` — log diagnostico
  - `[SHRI]DESCRIPTION.txt` — BBCode della descrizione
  - `image_data.json` — dati screenshot per ripristino automatico
  - `image_urls.txt` — URL degli screenshot caricati, uno per riga

### 3. Analisi Tracker
- Incolla il link di un torrent già caricato. In cima al risultato leggi subito quante cose vanno corrette e quante controllate.
- **Confronto campo per campo** fra il tracker e i valori giusti: titolo, categoria, tipo, risoluzione, stagione, episodio e ID. Un tocco su un valore lo copia, la freccia ↗ apre la pagina dell'ID, la casella segna ciò che hai già corretto. I campi a posto stanno chiusi in fondo.
  - Il tracker non comunica stagione ed episodio: l'app indica il valore atteso, da controllare nel modulo.
  - Il tipo scelto sul tracker viene messo in dubbio se il nome del file dice altro.
  - `BD Untouched` e `VU` nel nome del file o del torrent indicano un Remux da BluRay (UHD BluRay in 2160p), come da regolamento, a meno che i file siano quelli di un disco (BDMV, ISO).
  - Fra gli ID vale il TMDB, e da lì si ricava l'IMDb. Se il TMDB è di un altro titolo si usa l'IMDb.
- **Controllo delle regole**: almeno 3 screenshot che si aprono ancora, MediaInfo o BDInfo presente, "Encoding settings" negli Encode, audio italiano, contenitore MKV, trama.
- **Vecchia descrizione**: screenshot, menu del disco, note di rilascio, note aggiuntive e dati dell'encode passano nel nuovo BBCode. Le immagini che non si aprono più restano fuori. Se la descrizione non segue il nostro modello si riprendono solo gli screenshot; **Vedi la descrizione attuale** mostra il testo originale.
- Le correzioni si riportano a mano sul tracker.
- Se gli ID del torrent non corrispondono al titolo si apre una finestra in cui **scegliere il film o la serie giusta**.
- Di un **disco** si legge il BDInfo del torrent; se manca si può incollare nella sezione MediaInfo.
- Al termine dell'analisi si apre il **modal BBCode** con i tasti:
  - **Modifica** — abilita la modifica diretta del testo
  - **Anteprima** — rendering visivo del BBCode
  - **Copia** — copia negli appunti
- **Sezione MediaInfo**: riassunto, **Apri** per il testo completo, **Copia** e **Sostituisci**. Con Sostituisci incolli un altro MediaInfo, un rapporto AVInaptic o un BDInfo e titolo, tipo, dettagli e BBCode si aggiornano; il risultato ricorda di cambiarlo anche sul tracker. Per tornare a quello del torrent premi di nuovo **Analizza**.
- **MediaInfo in italiano**: viene tradotto in inglese da solo, anche quando lo incolli, e **Copia** copia la versione tradotta. Cambiano voci, unità, numeri e lingue; titoli, nomi dei file e impostazioni di compressione restano identici.
- **Torrent senza MediaInfo**: la sezione passa in cima, già aperta. Il testo incollato ha la precedenza su tipo e categoria scelti sul tracker. Vanno bene anche i rapporti AVInaptic copiati senza parentesi e due punti. Lingue, sottotitoli e capitoli ci sono se il rapporto li riporta; se non dice la lingua, come negli AVI, la prima traccia audio è indicata come italiana; il resto che manca resta fuori, e l'ultima riga ricorda da dove viene.
- **Azzera** chiude il torrent e svuota i campi, senza toccare il tracker. Chiede conferma solo se hai modificato qualcosa a mano.
- **Titolo dei vecchi AVI**: BDRip diventa `BluRay`, DVDRip `PAL DVD` o `NTSC DVD` secondo il framerate, HDTV, SATRip, DTTRip e simili restano come sono. Codec XviD o DivX, risoluzione 360p fino a 640x360.
- Il footer del BBCode generato da analisi riporta `Edited by SHRI-Tools vX.X.X` per distinguerlo da una descrizione creata ex novo.
- **Anteprima BBCode** riapre la stessa finestra finché il torrent è aperto.

### 4. Generazione Screenshot
- Cattura automatica dei frame tramite FFmpeg con tempi ottimizzati.
- **Generazione automatica in background** quando si apre la finestra Upload.
- Supporto HDR con **tonemapping HDR → SDR** (abilitabile/disabilitabile dalle Impostazioni) e fallback senza tonemap se necessario.
- Upload sugli host immagini scelti, passando da solo al successivo se uno non riesce.
- I file screenshot vengono nominati automaticamente con il titolo e l'anno del contenuto (es. `Cast_Away_1996_01.png`, `The_Flash_2022_01.png`).
- **Pannello log diagnostico** (Impostazioni -> Generale -> Log diagnostico) per analizzare ogni fase: durata rilevata, calcolo tempi, esito cattura e upload per ogni screen.

## Impostazioni (panoramica)

**Cerca**, in cima al menu, trova una voce per nome o spiegazione e ti porta lì.

### Generale
- **Lingua preferita**: influenza titoli/descrizioni recuperate (es. `it-IT`).

### Tracker & Upload (Shareisland / Unit3D)
- **PID announce**: passkey per la generazione del `.torrent`.
- **API key**: necessaria per upload, analisi e dupe check.
- **Upload anonimo** / **Personal release** / **Coda moderazione**: flag upload.

### Metadata API
- **TMDb key**: auto-matching e metadata film/serie.
- **TVDb key**: auto-matching per serie/episodi.
- **OMDb key**: fallback metadata via IMDb.
- **ID ricordati**: gli ID corretti a mano, scelti fra titoli omonimi o usati per un upload restano legati al file o alla cartella, anche se li rinomini da qui. Alla riapertura compare **ID ricordati**; **Cerca di nuovo** li dimentica e ripete la ricerca automatica.

### Impostazioni di rinomina
- **Lingua nei nomi cartella / file**: include o omette il tag lingua.
- **Ometti NoGroup in file/cartelle**: non scrive NoGroup nei nomi (resta valido nei titoli).

### Screenshot
- **Cattura**: numero di screenshot (almeno 3, li chiede il tracker), da quanti già pronti si riusano, correzione delle proporzioni per i video normali e per i DVD.
- **FFmpeg**: limite alla CPU, catture contemporanee, compressione PNG da 0 a 9 e tempo massimo per i DVD.
- **Conversione HDR**: con libplacebo o, se il server non lo supporta, con la conversione normale. **Algoritmo** e **Desaturazione** valgono solo per quella normale.
- **Scritte sugli screenshot**: numero e tipo di fotogramma, tempo, avviso di conversione HDR. **Anteprima** le mostra prima di salvare.
- **Menu dei DVD**: si catturano da soli e finiscono nella descrizione. Per i Blu-ray indica una cartella di immagini nelle Opzioni di upload.

### Host immagini
- **Host 1-4**: PTScreens, imgBB, OnlyImage e imgbox, in ordine di priorità. Se con uno riescono meno immagini del **minimo riuscito**, le mancanti passano al successivo.
- **Chiavi API**: una per host. imgbox non ne ha bisogno, ma rifiuta le immagini oltre 10 MB, facili da superare in 4K.
- **Caricamento**: quanti insieme (0 = automatico) e quanti secondi fra uno e l'altro.

### Creazione torrent
- **mkbrr workers**: parallelismo per l'hashing.

### Client torrent
**qBittorrent**
- Host / Porta / HTTPS, Username / Password.
- Save path, Categoria (una per riga), Auto-start.
- **Salta controllo hash (seed immediato)**: attivo di default; la compatibilità fra `skip_checking` e `seedMode` è automatica. Da usare solo quando i file sono già presenti e corrispondono esattamente al torrent (save path e nomi corretti).
- Mapping percorsi **multipli** locale/remoto (quando il client è su altra macchina).

**Transmission**
- Host / Porta / HTTPS, Username / Password.
- Save path, Auto-start.
- Mapping percorsi multipli locale/remoto.

### Gruppi, servizi e ID personalizzati
- **Lista servizi**: elenco personalizzato servizi streaming per il dropdown.
- **Lista tag gruppo**: elenco personalizzato tag gruppo.
- **Auto-detect tag gruppo** / **Auto-NoGroup** / **Auto-apply suggerimenti**.
- **Override ID Unit3D** (category/type/resolution) se l'istanza ha ID diversi dagli standard SHRI.
- Dettagli path mapping client remoto.

## Diagnostica

**Impostazioni -> Generale -> Log diagnostico** mostra ogni fase. Per gli screenshot riporta durata del video, framerate, calcolo dei tempi, esito di FFmpeg per ogni frame, host e indirizzi delle immagini.

## Passare dalla versione desktop

Usando la stessa cartella `./data`, API key e password salvate con la cifratura interna vengono importate al primo avvio. Le altre impostazioni vanno reinserite, perché erano nel profilo del browser di Electron.
