/* ==========================================================================
   game.js - la partita: stati, punteggio, colpi, onda d'urto, freccia, HUD.

   Flusso (parte a fine countdown del visore, se game_enabled=1):
     ready       "READY?" per 2 s, lama nell'elsa
     roll        "ROLL TO START!": la spada e' armata, il prossimo roll la
                 accende (lo rileva la SPADA e lo dice nei flag del pacchetto)
     accensione  la lama esce dall'elsa in 600 ms, con scintille
     rito        "PUNTA LA SPADA DAVANTI A TE": lama orizzontale e ferma per
                 1 s = ricentraggio vero. Si fa prima di ogni livello: e' il
                 momento in cui la deriva accumulata si azzera
     intro       "LIVELLO n" per 3 s, senza nemici
     gioco       nascono i nemici; distrutti quelli del livello si passa oltre
     livello_ok  "LIVELLO COMPLETATO", poi di nuovo il rito
     gameover    vite finite: la lama si spegne, poi ROLL TO START riparte
                 dallo stesso livello
     vittoria    livello 5 completato: la lama si spegne, poi ROLL TO START
                 per una partita nuova
     pausa       spada disconnessa a meta': tutto fermo finche' non torna

   Chi decide il colpo e' la pagina, che vede la lama VIRTUALE attraversare
   il nemico: alla spada arrivano solo 'battle clash N' e 'battle graze'.
   ========================================================================== */
(function () {
'use strict';

var T = window.THREE;
var DEG = Math.PI / 180;

/* --- costanti di gioco ----------------------------------------------------- */
var CLASH_DPS = 400;          /* sopra: colpo pieno. Sotto: sfioramento */
var CLASH_FULL_DPS = 1400;    /* intensita' 100 */
var FINESTRA_GYRO_MS = 90;    /* picco della velocita' della lama fra due fotogrammi */
var VITE = 5;
var SPAWN_MIN = 4.5, SPAWN_MAX = 5.5;   /* m */
var SPAWN_DIETRO_EXTRA = 1.5;           /* m in piu' per chi nasce alle spalle */
/* Quota dei nemici rispetto agli occhi. Era -0.55..+0.35: nella partita
   delle 19:02 i fendenti mirati mancavano i nemici alti passando SOTTO di
   8-43 cm (il fendente orizzontale parte dalla mano, sotto gli occhi). */
var H_MIN = -0.45, H_MAX = 0.15;
var T_READY = 2.0, T_ACCENSIONE = 0.6, T_INTRO = 3.0, T_LIVELLO_OK = 2.5;
var T_VITTORIA = 6.0;
/* Game over: CONTINUE? con conto alla rovescia (chiesto dall'utente). */
var T_CONTINUA = 9.0;         /* s di conto alla rovescia, 9..8..7.. */
var GO_ELEV_BASSO = -60;      /* gradi: lama puntata in basso = esci */
/* 1.5 s e non meno: morto il giocatore, la lama abbassata e' anche la posa
   di riposo piu' naturale, e non deve chiudere la partita per un attimo. */
var GO_TENUTA_BASSO = 1.5;    /* s di lama in basso per uscire */
/* Fine partita (2026-09-28, chiesto dall'utente): niente continue o lama in
   basso -> RIEPILOGO in stereo con punteggio e statistiche; dopo
   T_RIEPILOGO s compare "RIMUOVI IL VISORE", dopo altri T_RIMUOVI si esce
   allo splash (mono). */
var T_RIEPILOGO = 10.0, T_RIMUOVI = 5.0;
var RITO_TENUTA = 1.0;        /* s di lama ferma, se punta dove si guarda */
var RITO_TENUTA_LUNGA = 5.0;
/* lama lontana dallo sguardo ma riferimento affidabile: e' deriva grande
   vera, non una lama a riposo di lato (2026-09-29, era 5 s anche qui) */
var RITO_TENUTA_MEDIA = 3.0;  /* s di lama ferma, se no (vedi aggiornaRito) */
/* gradi dallo sguardo per la tenuta breve. Era 60: sulla spada vera un rito
   ha accettato in 1 s una lama a 57 gradi, forse a riposo di lato. */
var RITO_SCARTO_MAX = 40;
var RITO_AIUTO = 8;           /* s: poi la schermata dice cosa non va */
var RITO_GYRO_MAX = 30;       /* dps */
var RITO_ELEV_MAX = 25;       /* gradi */
var CMD_MIN_MS = 110;         /* distanza minima fra due comandi di colpo */
/* Correzione morbida della deriva, a lama ferma (vedi correggiDeriva).
   0 in CORREZIONE_K la spegne. */
var CORREZIONE_K = 0.06;      /* frazione dello scarto tolta al secondo */
var CORREZIONE_MAX_SCARTO = 15;
var CORREZIONE_ELEV_MAX = 30;
var CORREZIONE_GYRO_MAX = 30; /* dps */
var CORREZIONE_FERMO_S = 0.6;

/* Ricentraggio sul momento, in partita: lama puntata all'ORIZZONTE, ferma, a
   testa dritta (chiesto dall'utente 2026-09-26: "la lama rimane orientata in
   un verso mentre nella realta' e' verticale"). Le soglie sono piu' strette
   di quelle del rito perche' qui il gesto deve essere voluto: si sta
   giocando, e una guardia che passa per caso non deve ricentrare. */
/* Soglie rivedute sulla partita vera del 2026-09-26, dove il gesto non e'
   MAI scattato: lama tenuta a +9..+11 gradi (il limite era 10), testa che nel
   visore guarda di solito un po' in basso (mediana -11, spesso sotto -15), e
   tremore della mano con mediana 4-8 dps ma picchi a 30-34 (il limite era 20
   sul singolo campione: ogni picco azzerava il timer). Una tenuta di 4,2 s
   ferma e dritta davanti era stata scartata per questo. */
var ORIZ_ELEV = 15;           /* gradi di lama dall'orizzonte */
var ORIZ_GYRO = 25;           /* dps, MEDIA sugli ultimi ORIZ_GYRO_MS */
var ORIZ_GYRO_MS = 200;
var ORIZ_TESTA_GIU = 25;      /* gradi di testa sotto l'orizzonte */
var ORIZ_TESTA_SU = 15;       /* gradi di testa sopra l'orizzonte */
var CONFERMA_S = 0.8;         /* durata dell'animazione "ALLINEATA" */
var ORIZ_TENUTA = 1.5;        /* s, con la lama gia' vicina allo sguardo */
var ORIZ_TENUTA_LUNGA = 3.0;  /* s, altrimenti */
var ORIZ_VICINO = 45;         /* gradi */
var ORIZ_PAUSA_MS = 3000;     /* dopo un ricentraggio, prima del successivo */
var ORIZ_MOSTRA = 0.12;       /* l'anello compare da questa frazione in poi */

/* Freccia di rotazione: sparisce quando il bersaglio entra entro +-25 gradi
   dal centro della vista, ricompare solo se esce oltre +-35. Il margine evita
   che si accenda e si spenga mentre ci si assesta o si da' un fendente. */
var FRECCIA_NASCONDI = 25;
var FRECCIA_MOSTRA = 35;
var FRECCIA_CAMBIO_MS = 500;  /* dopo la scomparsa, attesa prima di un nuovo bersaglio */
var FRECCIA_DIETRO = 160;     /* oltre questo |angolo| il verso non si inverte */
var FRECCIA_URGENTE = 1.5;    /* s al colpo: la freccia diventa un avviso di pericolo */

/* Una vita in piu' a ogni livello completato, fino al massimo (chiesto
   dall'utente 2026-09-26: si arrivava al livello 3, il primo a 360 gradi con
   i corazzati, con 2 vite). */
var VITA_PER_LIVELLO = 1;
/* Promemoria "roll now" a energia carica: ogni game_blast_reminder_sec, al
   massimo RICORDA_ROLL_MAX volte per carica (2026-10-04, l'utente lo sentiva
   troppo spesso: prima ogni 8 s senza limite). */
var RICORDA_ROLL_MAX = 2;

/* ONDATE (2026-09-27, dal livello 3): finita un'ondata il campo resta vuoto
   e c'e' una pausa con "punta la spada davanti a te". Con
   game_wave_recenter_required=1 la pausa dura finche' non si ricentra, se
   no al massimo game_wave_pause_s secondi. Mai meno di ONDATA_MIN_S: e'
   anche il momento per respirare. */
var ONDATA_MIN_S = 2.0;
var ONDATA_BONUS = 300;       /* punti per un'ondata finita senza danni */

/* CARICA FUORI VISTA (2026-09-27): nella partita delle 18:29 i danni sono
   arrivati a coppie, a 2 s uno dall'altro, da lati opposti: mentre si
   combatteva alle spalle quello davanti colpiva. Chi comincia a caricare
   fuori dalla vista ci mette di piu', e se il colpo precedente e' appena
   finito aspetta di piu' prima di cominciare: il tempo di girarsi, con
   freccia e voce che dicono dove. */
/* gradi dal centro della vista. Era 40: un corazzato a 38 gradi ha caricato
   "in vista" (1.2 s) senza essere mai visto - nel visore e' gia' il bordo. */
var FUORI_VISTA = 30;
var DAVANTI_PRIMI = 2, DAVANTI_ARCO = 60;

/* TIRATORI (2026-09-28): al livello misto 9 danni su 13 venivano dai
   proiettili, anche da tiratori alle spalle 2.7 s dopo la nascita, e fino a
   5 colpi in 5 s. Ora un tiratore spara solo se e' entro TIRO_VISTA gradi
   dallo sguardo, e il suo colpo e' un attacco come la carica: uno alla
   volta con gli altri (un proiettile in volo blocca le cariche e viceversa).
   Fuori vista troppo a lungo rinuncia al colpo, se no non si avvicinerebbe
   mai piu'. */
var TIRO_VISTA = 60;
var RITMO_DPS_MIN = 250;      /* livello a ritmo: sotto, la lama non distrugge */

/* RIALLINEAMENTO FORZATO (2026-09-28, idea dell'utente). Partita delle
   22:01: il roll dell'onda d'urto ha SATURATO il giroscopio (2295 dps e' il
   fondo scala del sensore) e la lama disegnata e' finita a 90 gradi da
   quella vera; per 15 s fendenti a vuoto e 3 danni, finche' il gesto
   "punta l'orizzonte" non ha rimesso tutto a posto. Ora, se succede, i
   nemici si fermano e il gioco chiede di puntare la spada davanti.
   Due inneschi (game_auto_recenter=1):
     saturazione  un campione del giroscopio oltre SAT_DPS: causa certa;
                  si aspetta la fine dell'onda d'urto, che quel roll lancia
     mancati      MANCATI_N fendenti forti a vuoto entro MANCATI_S secondi su
                  un nemico A PORTATA e IN VISTA, passati ad almeno
                  MANCATI_CM: il sintomo. Sui log: scatta al secondo fendente
                  del caso delle 22:01, nessun falso allarme nel resto. */
var SAT_DPS = 2250;
var MANCATI_N = 2, MANCATI_S = 5, MANCATI_CM = 30, MANCATI_VISTA = 25;
/* DERIVA APPRESA (2026-09-28). Partita delle 22:28: 9 ricentraggi su 10
   con scarto dello stesso segno (+6..+40 gradi, 0.2-1.4 gradi/s). Ogni
   ricentraggio affidabile dice di quanto la lama e' girata da sola in quanto
   tempo; la parte costante di quella velocita' si impara e si toglie in
   continuo (game_drift_learning). Sui log la deriva segue poco sia il tempo
   sia il movimento: rigiocando quella partita lo scarto medio scende solo da
   10.7 a 9.2 gradi. Guadagno basso apposta, per non inseguire le variazioni.
   SPENTA di default dal 2026-09-29: nella partita vinta ha dimezzato la
   deriva ai livelli 2-4, poi al livello 5 (dove ci si muove meno) la deriva
   vera si e' quasi fermata e la compensazione ha portato la lama a -48 e
   -60 gradi. Media della partita: 15.6 gradi con, 13.8 senza. */
var DERIVA_GAIN = 0.3, DERIVA_MAX = 1.5;       /* gradi/s */
var DERIVA_MIN_S = 8, DERIVA_MAX_S = 120;      /* intervallo utile fra due ricentraggi */

var RIALLINEA_MIN_S = 1.0, RIALLINEA_PAUSA_MS = 8000;   /* tregua, solo per i mancati */
var TIRO_RINUNCIA_MS = 2500;
var T_CARICA_FUORI = 2.0;     /* s di carica (in vista: NEM.T_CARICA, 1.2) */
var GAP_CARICA_FUORI_MS = 1500;   /* energia carica e inutilizzata: "roll now!" */

var ctx = null;               /* aganci al Trainer, da init() */
var LIV = null;
var NEM = null, FX = null;

var G = nuovoStato();

function nuovoStato() {
  return {
    stato: 'spento', t: 0, livello: 1, vite: VITE, punti: 0, puntiInizioLivello: 0,
    uccisi: 0, nemici: [], colpi: [], prossimaNascita: 0, caricaFinitaA: 0,
    energia: 0, combo: 0, perfetto: true,
    A0: 0, lamaExt: 1,
    freccia: { visibile: false, lato: 1, bersaglio: null, nascostaDa: -1e9, d: 0 },
    messaggi: [], danno: 0,
    rito: { da: 0, prog: 0 },
    deriva: { rate: 0, t0: performance.now(), corr: 0, n: 0 },
    nuovaPartita: true,
    onda: null,
    ultimoCmd: 0,
    lamaPrec: { a: new T.Vector3(), b: new T.Vector3(), valida: false },
    correzioni: 0, correzioneTot: 0,
    record: leggiRecord(), nuovoRecord: false,
    stat: nuoveStat(),
    rollLocale: 0
  };
}

/* Statistiche di combattimento dell'intera partita (continue compresi):
   le mostra il riepilogo finale. */
function nuoveStat() {
  return { t0: performance.now(), pieni: 0, sfiorati: 0, onda: 0, mancati: 0, maxDps: 0, maxCombo: 0,
           onde: 0, deviati: 0, danni: 0, continua: 0, livelloMax: 1 };
}

function P(k, def) { var c = ctx && ctx.cfg(); return (c && c[k] !== undefined) ? c[k] : def; }
function B() { return window.SaberBLE && SaberBLE.battaglia; }
function ora() { return performance.now(); }
function wrapDeg(d) { while (d > 180) d -= 360; while (d <= -180) d += 360; return d; }
function evento(nome, dati) { if (ctx && ctx.evento) ctx.evento('gioco_' + nome, dati || {}); }
/* Voci ed esplosioni (audio.js). prio: 3 urgente, 2 stato, 1 lode. */
function voce(nome, prio) { if (window.GIOCO_AUDIO) GIOCO_AUDIO.voce(nome, prio); }
function suono(nome, vol) { if (window.GIOCO_AUDIO) GIOCO_AUDIO.suono(nome, vol); }

function leggiRecord() {
  try { return parseInt(localStorage.getItem('vr3dsaber.record') || '0', 10) || 0; } catch (e) { return 0; }
}
function scriviRecord(n) { try { localStorage.setItem('vr3dsaber.record', String(n)); } catch (e) {} }

/* --- velocita' della lama dai pacchetti ----------------------------------
   La velocita' laterale (attorno agli assi perpendicolari alla lama) e' quella
   che fa un fendente. Il pacchetto arriva a 100 Hz, il fotogramma a ~60: si
   tiene il PICCO degli ultimi 90 ms, se no un colpo veloce cade fra due
   fotogrammi e viene letto come sfioramento. */
var gyroBuf = [];
/* Ultimo istante con la lama che fendeva: velocita' laterale (attorno agli
   assi diversi da quello della lama) da colpo pieno in su. Lo usa onRoll. */
var ultimoFendente = 0;

/* DIAGNOSI DEI ROLL (2026-10-02). Il roll lo riconosce il FIRMWARE (soglia =
   picco del roll della calibrazione della spada x 0.35 x durezza): l'app vede
   solo il contatore nei pacchetti. Nella partita del 2026-10-01 un roll
   pulito di ~856 dps non e' stato contato, e dall'app non c'era modo di
   accorgersene. Qui ogni TENTATIVO di roll visto nei pacchetti (rotazione
   sull'asse della lama sopra ROLL_TENTATIVO_DPS e dominante su quella
   laterale) viene confrontato con quello che dice la spada: se entro
   ROLL_ATTESA_MS dalla fine non arriva un roll (o l'accensione, per quello di
   partenza) e' 'roll_non_riconosciuto', altrimenti 'roll_riconosciuto'.
   RIVEDI li mostra e stima la soglia della spada. I picchi sono quelli dei
   pacchetti a 100 Hz: il firmware campiona a 1 kHz e puo' vedere un po' di piu'. */
var ROLL_TENTATIVO_DPS = 500, ROLL_FINE_DPS = 250, ROLL_FINE_MS = 250, ROLL_ATTESA_MS = 400;
var tentRoll = null, ultimoRollSpada = 0;

/* ROLL DECISO DALL'APP (game_blast_roll_source = app, 2026-10-03). Il firmware
   usa una soglia sola, il massimo dei due versi della sua calibrazione: nelle
   partite vere i roll in un verso arrivavano a 1200-2300 dps e passavano 10
   su 22, quelli nell'altro a 520-920 e passavano 4 su 13. Qui la soglia e'
   per verso, dalla calibrazione dei roll (lightsaber_roll_calib, rollcal.js):
   frazione game_blast_roll_factor del picco tipico. Il roll scatta appena
   supera la soglia (dominante sulla rotazione laterale, come in calibrazione)
   e non si conta di nuovo finche' la lama non torna calma. Senza calibrazione
   dei roll per questa spada decide la spada, come prima. */
var ROLL_DOMINANZA = 1.5;
var rollApp = null, ultimoRollApp = 0, soglieCache = null, soglieT = -1e9;

function soglieRoll() {
  var t = ora();
  if (t - soglieT > 1000) {          /* legge localStorage: non a ogni pacchetto */
    soglieT = t;
    soglieCache = (SaberBLE.sogliaRoll && SaberBLE.sogliaRoll()) || null;
  }
  return soglieCache;
}
function fonteRoll() {
  return P('game_blast_roll_source', 'spada') === 'app' && soglieRoll() ? 'app' : 'spada';
}

function rollDaApp(t, gy, lat) {
  if (rollApp) {
    if (Math.abs(gy) < ROLL_FINE_DPS) {
      if (!rollApp.calmo) rollApp.calmo = t;
      if (t - rollApp.calmo > ROLL_FINE_MS) rollApp = null;
    } else rollApp.calmo = 0;
    return;
  }
  if (fonteRoll() !== 'app') return;
  var s = soglieCache, v = gy < 0 ? 'orario' : 'antiorario';
  if (Math.abs(gy) >= s[v] && Math.abs(gy) >= ROLL_DOMINANZA * lat) {
    rollApp = { calmo: 0 };
    ultimoRollApp = t;
    onRoll();
  }
}

function osservaRoll(t, gy, lat) {
  /* con le soglie dell'app si guarda anche sotto 500, fin poco sotto la soglia piu' bassa */
  var da = ROLL_TENTATIVO_DPS;
  if (fonteRoll() === 'app') da = Math.min(da, 0.8 * Math.min(soglieCache.orario, soglieCache.antiorario));
  var forte = Math.abs(gy) >= da && Math.abs(gy) >= 1.5 * lat;
  if (forte) {
    if (!tentRoll || tentRoll.fine) {
      /* energia presa all'INIZIO: se il roll fa partire l'onda, alla fine e' gia' spesa */
      tentRoll = { t0: t, picco: 0, lat: 0, ultimoForte: t, fine: 0,
                   energia: Math.round(G.energia || 0), carica: (G.energia || 0) >= P('game_blast_kills', 12) };
    }
    tentRoll.ultimoForte = t;
    if (Math.abs(gy) > tentRoll.picco) { tentRoll.picco = Math.abs(gy); tentRoll.segno = gy; }
  }
  if (!tentRoll) return;
  if (!tentRoll.fine && lat > tentRoll.lat && t - tentRoll.t0 < 600) tentRoll.lat = lat;
  if (!tentRoll.fine && Math.abs(gy) < ROLL_FINE_DPS && t - tentRoll.ultimoForte > ROLL_FINE_MS) tentRoll.fine = t;
  if (tentRoll.fine && t - tentRoll.fine > ROLL_ATTESA_MS) {
    var fonte = fonteRoll();
    var visto = (fonte === 'app' ? ultimoRollApp : ultimoRollSpada) >= tentRoll.t0 - 100;
    var soglie = fonte === 'app' ? soglieCache : null, v = tentRoll.segno < 0 ? 'orario' : 'antiorario';
    /* solo quando la spada e' in battaglia e un roll serve a qualcosa */
    if (G.stato !== 'spento' && G.stato !== 'pausa') {
      evento(visto ? 'roll_riconosciuto' : 'roll_non_riconosciuto',
             { dps: Math.round(tentRoll.picco), laterale: Math.round(tentRoll.lat),
               ms: Math.round(tentRoll.ultimoForte - tentRoll.t0), stato: G.stato,
               energia: tentRoll.energia, carica: tentRoll.carica,
               verso: v, fonte: fonte, soglia: soglie ? soglie[v] : undefined });
    }
    tentRoll = null;
  }
}

function registraPacchetto(p) {
  var t = ora();
  if (Math.abs(p.gx) >= SAT_DPS || Math.abs(p.gy) >= SAT_DPS || Math.abs(p.gz) >= SAT_DPS) {
    if (G.stato === 'gioco' && !G.saturaA) G.saturaA = t;
  }
  var lat = Math.sqrt(p.gx * p.gx + p.gz * p.gz);
  gyroBuf.push({ t: t, lat: lat, gy: p.gy });
  if (lat >= CLASH_DPS) ultimoFendente = t;
  rollDaApp(t, p.gy, lat);
  osservaRoll(t, p.gy, lat);
  while (gyroBuf.length && t - gyroBuf[0].t > 400) gyroBuf.shift();
  /* Ripiego per un firmware senza modalita' battaglia: il roll lo si vede
     da qui. Due campioni di fila con gyroY dominante e sopra 400 dps. */
  var g = gyroBuf[gyroBuf.length - 1];
  if (Math.abs(g.gy) > 400 && Math.abs(g.gy) > 2 * g.lat) G.rollLocale++;
  else G.rollLocale = 0;
}
function gyroLatPicco() {
  var t = ora(), m = 0;
  for (var i = gyroBuf.length - 1; i >= 0; i--) {
    if (t - gyroBuf[i].t > FINESTRA_GYRO_MS) break;
    if (gyroBuf[i].lat > m) m = gyroBuf[i].lat;
  }
  return m;
}
function gyroTotUltimo() {
  var g = gyroBuf[gyroBuf.length - 1];
  return g ? Math.sqrt(g.lat * g.lat + g.gy * g.gy) : 0;
}
/* Velocita' angolare MEDIA degli ultimi ms: per dire "ferma" in mano, dove
   il tremore fa picchi isolati che non vogliono dire movimento. */
function gyroTotMedio(ms) {
  var t = ora(), s = 0, n = 0;
  for (var i = gyroBuf.length - 1; i >= 0; i--) {
    if (t - gyroBuf[i].t > ms) break;
    var g = gyroBuf[i];
    s += Math.sqrt(g.lat * g.lat + g.gy * g.gy); n++;
  }
  return n ? s / n : gyroTotUltimo();
}

/* --- stati ----------------------------------------------------------------- */
function vai(s) {
  G.stato = s; G.t = 0;
  evento('stato', { stato: s, livello: G.livello, punti: G.punti, vite: G.vite });
  vociStato(s);
}

function vociStato(s) {
  switch (s) {
    case 'ready': voce('ready', 2); break;
    case 'roll': voce('roll_to_start', 2); break;
    case 'rito': voce('point_to_target', 2); break;
    case 'intro':
      if (G.livello >= LIV.length) voce('final_level', 2);
      if (G.livello <= 5) voce('level' + G.livello, 2);    /* voci level1..level5 */
      break;
    case 'livello_ok': voce('level_clear', 2); break;
    case 'gameover':
      voce('game_over', 2);
      if (G.nuovoRecord) voce('new_record', 2);
      voce('continue', 2);
      break;
    case 'vittoria':
      voce('you_win', 2);
      if (G.perfetto) voce('perfect', 2);
      if (G.nuovoRecord) voce('new_record', 2);
      break;
  }
}

function avvia() {
  if (!ctx || P('game_enabled', 1) !== 1) return;
  if (G.stato !== 'spento') return;
  G = nuovoStato();
  G.lamaExt = 0;
  /* L'avanti del countdown e' affidabile solo se fatto sulla lama tenuta
     davanti; se fatto sull'impugnatura (o fallito) il primo rito non puo'
     usarlo come controllo. */
  G.riferimentoOk = SaberBLE.riferimentoCountdown() === 'lama';
  SaberBLE.sospendiGestoRicentro(true);
  ctx.impostaLama(0);
  if (B()) B().attiva(true);
  if (window.GIOCO_AUDIO) GIOCO_AUDIO.musica(true);
  vai('ready');
}

function ferma() {
  if (G.stato === 'spento') return;
  pulisciCampo(false);
  if (B()) B().disarma();
  if (window.GIOCO_AUDIO) { GIOCO_AUDIO.musica(false); GIOCO_AUDIO.zitti(); }
  SaberBLE.sospendiGestoRicentro(false);
  G.stato = 'spento';
  G.lamaExt = 1;
  ctx.impostaLama(1);
  pulisciHud();
  evento('stato', { stato: 'spento' });
}

function livelloCorrente() { return LIV[Math.min(LIV.length, G.livello) - 1]; }

function preparaRoll() {
  vai('roll');
  if (B()) B().arma();
}

function accendi(fonte) {
  /* Dal game over il roll vuol dire "continua": stesso livello. */
  if (G.stato === 'gameover') G.nuovaPartita = false;
  else if (G.stato !== 'roll') return;
  evento('accesa', { fonte: fonte });
  if (G.nuovaPartita) {
    G.livello = 1; G.punti = 0; G.perfetto = true; G.nuovoRecord = false;
    G.stat = nuoveStat();
  } else {
    if (G.stato === 'gameover') G.stat.continua++;
    G.punti = G.puntiInizioLivello;
  }
  G.vite = VITE; G.energia = 0; G.combo = 0;
  vai('accensione');
}

/* Eventi della spada ---------------------------------------------------------- */
function onAccesa() { accendi('spada'); }

/* BLOCCO DOPO UN FENDENTE (game_blast_swing_lockout_ms, 2026-10-01). La spada
   scambiava per roll la torsione del polso dentro un fendente: nella partita
   del 2026-09-29 su 5 onde d'urto 3 non erano volute, e tutte e 3 arrivavano
   entro 1 s da un fendente (943, 129 e 2 ms), mentre quelle volute dopo 1.4-1.5
   s di lama tranquilla. Un roll entro il blocco si ignora e si registra
   (gioco_onda_bloccata), cosi' in RIVEDI si vede quante volte e' servito.
   La soglia del fendente e' CLASH_DPS (400): durante un roll voluto la
   velocita' laterale e' arrivata al massimo a ~310 dps. */
function onRoll() {
  if (G.stato !== 'gioco' || G.onda) return;
  if (P('game_blast_enabled', 1) !== 1) return;
  if (G.energia < P('game_blast_kills', 12)) return;
  var blocco = P('game_blast_swing_lockout_ms', 1000), da = ora() - ultimoFendente;
  if (blocco > 0 && ultimoFendente && da < blocco) {
    evento('onda_bloccata', { ms_dal_fendente: Math.round(da), blocco_ms: blocco });
    return;
  }
  ondaUrto();
}

function onBattaglia(e) {
  var d = e.detail || {};
  var inCorso = ['accensione', 'rito', 'intro', 'gioco', 'ondata', 'riallinea', 'livello_ok'].indexOf(G.stato) >= 0;
  if (d.persa && inCorso) {
    G.statoPrimaPausa = G.stato;
    vai('pausa');
    return;
  }
  /* La lama si e' spenta senza che la spegnessimo noi (per esempio la spada
     e' uscita dalla battaglia): la partita non puo' continuare accesa. */
  if (!d.persa && d.on === false && inCorso) {
    G.nuovaPartita = false;
    pulisciCampo(false);
    preparaRoll();
  }
}

/* --- ciclo ------------------------------------------------------------------ */
function aggiorna(nowMs, dt) {
  if (!ctx || G.stato === 'spento') return;
  if (dt > 0.1) dt = 0.1;             /* scheda tornata in primo piano: niente salti */
  G.t += dt;
  if (G.danno > 0) G.danno = Math.max(0, G.danno - dt * 1.6);

  var L = livelloCorrente();
  switch (G.stato) {
    case 'ready':
      if (G.t >= T_READY) preparaRoll();
      break;
    case 'roll':
      G.lamaExt = Math.max(0, G.lamaExt - dt / 0.5);
      /* Senza modalita' battaglia nei flag (firmware vecchio) il roll lo
         riconosce la pagina, dopo 3 s di attesa. */
      var bt = B() && B().stato();
      if ((!bt || !bt.on) && G.t > 3 && G.rollLocale >= 2) accendi('pagina');
      break;
    case 'accensione':
      var k = Math.min(1, G.t / T_ACCENSIONE);
      G.lamaExt = 1 - (1 - k) * (1 - k);          /* ease-out: schizza fuori e rallenta */
      if (ctx.lamaSegmento(va, vb, G.lamaExt)) {
        for (var s = 0; s < 3; s++) FX.scintilla(vb);
      }
      if (G.t >= T_ACCENSIONE) { G.lamaExt = 1; vai('rito'); }
      break;
    case 'rito':
      G.lamaExt = 1;
      aggiornaRito(dt);
      break;
    case 'intro':
      if (G.t >= T_INTRO) {
        G.uccisi = 0; G.nati = 0; G.prossimaNascita = 0.6;
        G.ondata = 0; G.viteOndata = G.vite; G.natiOndata = 0;
        G.puntiInizioLivello = G.punti;
        vai('gioco');
      }
      break;
    case 'gioco':
      G.lamaExt = 1;       /* a lama accesa e' sempre tutta fuori, da qualunque stato si arrivi */
      aggiornaPortata();
      aggiornaNascite(dt, L);
      aggiornaCampo(dt);
      correggiDeriva(dt);
      gestoOrizzonte();
      /* energia carica da un po' e nessun roll: lo si ricorda a voce */
      var ricorda = P('game_blast_reminder_sec', 20) * 1000;
      if (ricorda > 0 && G.energiaPiena && G.energia >= P('game_blast_kills', 12) &&
          (G.ricordiRoll || 0) < RICORDA_ROLL_MAX && ora() - G.energiaPiena > ricorda) {
        voce('roll_now', 2);
        G.energiaPiena = ora();
        G.ricordiRoll = (G.ricordiRoll || 0) + 1;
      }
      controllaRiallineamento();
      if (G.stato === 'riallinea') break;
      if (G.stato === 'gioco' && G.uccisi < L.nemici && G.uccisi >= fineOndata(L) && !G.nemici.length) {
        iniziaPausaOndata(L);
      } else if (G.stato === 'gioco' && G.uccisi >= L.nemici) {
        messaggio('LIVELLO COMPLETATO', '#7dffb0', 0);
        if (G.vite < VITE) {
          G.vite = Math.min(VITE, G.vite + VITA_PER_LIVELLO);
          messaggio('+1 VITA', '#7dffb0', 2.0, 1);
        }
        chiudiOnda();
        pulisciCampo(true);
        vai('livello_ok');
      }
      break;
    case 'riallinea':
      /* nemici e proiettili fermi (aggiornaCampo con fermo), niente nascite */
      G.lamaExt = 1;
      aggiornaCampo(dt, true);
      aggiornaRito(dt);
      if (G.ondataRicentrata && G.t >= RIALLINEA_MIN_S) {
        G.ondataRicentrata = false;
        G.riallineaFineA = ora();
        evento('riallinea_fine', { durata_s: +G.t.toFixed(1) });
        vai('gioco');
      }
      break;
    case 'ondata':
      G.lamaExt = 1;
      aggiornaCampo(dt);
      aggiornaRito(dt);
      /* obbligatoria da config, e sempre nel livello a ritmo */
      var obbl = P('game_wave_recenter_required', 0) === 1 || !!livelloCorrente().ritmo;
      /* facoltativa: allo scadere si riparte, ma NON se si sta tenendo la
         lama per ricentrare (2026-09-29: con la lama a 50 gradi la tenuta era
         lunga quanto la pausa, e si ripartiva sempre storti) */
      var tenendo = !!G.rito.da;
      if (G.t >= ONDATA_MIN_S && (G.ondataRicentrata || (!obbl && !tenendo && G.t >= P('game_wave_pause_s', 4)))) {
        chiudiPausaOndata();
      }
      break;
    case 'livello_ok':
      aggiornaCampo(dt);
      if (G.t >= T_LIVELLO_OK) {
        G.livello++;
        /* ULTIMO LIVELLO a vite piene (2026-09-28: entrato al 6 con 2 vite,
           durato 24 s): e' il finale, lo si deve poter giocare */
        if (G.livello === LIV.length && G.vite < VITE) {
          G.vite = VITE;
          messaggio('VITE RICARICATE', '#7dffb0', 2.5, 1);
          evento('vite_ricaricate', {});
        }
        if (G.livello > G.stat.livelloMax) G.stat.livelloMax = Math.min(G.livello, LIV.length);
        if (G.livello > LIV.length) finePartita(true);
        else vai('rito');
      }
      break;
    case 'gameover':
      /* CONTINUE? 9..8..7..: roll = si continua dallo stesso livello (lo
         gestisce accendi(), la spada e' gia' armata da finePartita()); lama
         puntata in basso, o tempo scaduto = partita finita, splash con la
         spada spenta e scollegata. */
      aggiornaCampo(dt);
      G.lamaExt = Math.max(0, G.lamaExt - dt / 0.6);
      var elevGo = SaberBLE.isLive() ? SaberBLE._fusion.elevazioneLamaGradi() : null;
      if (elevGo !== null && elevGo <= GO_ELEV_BASSO) G.giuDa += dt; else G.giuDa = 0;
      if (G.giuDa >= GO_TENUTA_BASSO) vaiRiepilogo('lama in basso');
      else if (G.t >= T_CONTINUA) vaiRiepilogo('tempo scaduto');
      break;
    case 'riepilogo':
      G.lamaExt = Math.max(0, G.lamaExt - dt / 0.6);
      if (G.t >= T_RIEPILOGO + T_RIMUOVI) esci(G.riepilogoMotivo);
      break;
    case 'vittoria':
      aggiornaCampo(dt);
      G.lamaExt = Math.max(0, G.lamaExt - dt / 0.6);
      /* poi il riepilogo, come dopo un game over (2026-09-29) */
      if (G.t >= T_VITTORIA) vaiRiepilogo('vittoria');
      break;
    case 'pausa':
      aggiornaCampo(dt, true);
      var b2 = B() && B().stato();
      if (b2 && b2.on && !b2.accesa) {
        /* La spada e' tornata, ma spenta: si riparte dal livello, con le
           vite che si avevano. */
        G.nuovaPartita = false;
        pulisciCampo(false);
        preparaRoll();
      }
      break;
  }

  compensaDeriva(dt);
  ctx.impostaLama(G.lamaExt);
  FX.aggiorna(dt);
  aggiornaFreccia();
  G.messaggi = G.messaggi.filter(function (m) { m.t += dt; return m.t < m.durata; });
}

function finePartita(vinta) {
  pulisciCampo(true);
  if (G.punti > G.record) { G.record = G.punti; G.nuovoRecord = true; scriviRecord(G.punti); }
  if (B()) B().spegni();
  evento('fine', { vinta: vinta, punti: G.punti, livello: G.livello, perfetto: G.perfetto });
  vai(vinta ? 'vittoria' : 'gameover');
  if (!vinta) {
    /* Subito armata: il roll per continuare va accettato gia' durante il
       conto alla rovescia. La spada lo sara' appena finito lo spegnimento e
       rientrata in battaglia (ci pensa il riconciliatore di api.js). */
    G.giuDa = 0;
    if (B()) B().arma();
  }
}

/* Fine della partita per scelta (lama in basso) o per tempo scaduto al game
   over: si torna allo splash, e l'uscita dalla VR scollega la spada, che
   perdendo il BLE esce da sola dalla battaglia e torna in attesa. */
function vaiRiepilogo(motivo) {
  G.riepilogoMotivo = motivo;
  pulisciCampo(false);
  if (B()) B().disarma();             /* il roll non fa piu' ripartire */
  var s = G.stat;
  s.tFine = ora();
  evento('riepilogo', { motivo: motivo, punti: G.punti, livello: G.livello, record: G.nuovoRecord,
    durata_s: Math.round((s.tFine - s.t0) / 1000), pieni: s.pieni, sfiorati: s.sfiorati, onda: s.onda,
    mancati: s.mancati, maxDps: Math.round(s.maxDps), maxCombo: s.maxCombo, onde: s.onde,
    deviati: s.deviati, danni: s.danni, continua: s.continua });
  vai('riepilogo');
  /* ringraziamento sul punteggio finale: prima si zittisce quello che era
     ancora in coda dal game over (il "continue?" non vale piu') */
  /* dopo la vittoria "you win / perfect / new record" si lasciano finire */
  if (motivo !== 'vittoria' && window.GIOCO_AUDIO) GIOCO_AUDIO.zitti();
  voce('thank_you_for_play', 2);
}

function esci(motivo) {
  evento('esci', { motivo: motivo, punti: G.punti, livello: G.livello });
  if (B()) B().disarma();
  if (ctx.esci) ctx.esci();
  else ferma();
}

/* --- rito di ricentraggio ---------------------------------------------------- */
/* Condizioni: lama ORIZZONTALE e FERMA, e in piu' un controllo di
   plausibilita' sulla direzione, che dipende da quanto ci si puo' fidare
   dell'"avanti" attuale.

   Due errori visti sulla spada vera (2026-09-26), uno per verso:
   1. con un controllo di +-40 gradi il rito non si chiudeva mai, perche' il
      re-zero del countdown sulla lama VERTICALE (letto dall'impugnatura)
      aveva sbagliato l'avanti di 135-165 gradi;
   2. senza controllo, finito un livello ha preso per "davanti" la lama
      appoggiata sul fianco a 105 gradi, e il livello dopo si e' giocato con
      la lama disegnata a 100-120 gradi da quella vera.
   Ora il countdown fa il re-zero sulla lama tenuta DAVANTI (affidabile), e
   da li' la deriva vera in un livello e' di pochi gradi: il rito accetta
   entro RITO_SCARTO_MAX dallo sguardo. Fuori da quel cono, o se il
   riferimento non e' affidabile (re-zero fallito o fatto sull'impugnatura),
   serve una tenuta continua di RITO_TENUTA_LUNGA secondi: una lama a riposo
   sul fianco non ci resta ferma cosi' a lungo per caso, e la via d'uscita
   c'e' sempre, anche con una deriva grande vera. */
function aggiornaRito(dt) {
  var F = SaberBLE._fusion;
  var viva = SaberBLE.isLive();
  var ok = false, vicino = false;
  if ((G.stato === 'ondata' || G.stato === 'riallinea') && G.ondataRicentrata) return;
  if (viva) {
    var elev = F.elevazioneLamaGradi();
    var fermo = gyroTotUltimo() <= RITO_GYRO_MAX;
    var oriz = elev !== null && Math.abs(elev) <= RITO_ELEV_MAX;
    var scartoOra = ctx.azimutLamaVista();
    vicino = G.riferimentoOk && scartoOra !== null && Math.abs(scartoOra) <= RITO_SCARTO_MAX;
    ok = oriz && fermo;
    G.rito.motivo = !oriz ? (elev > 0 ? 'abbassa la punta' : 'alza la punta')
                  : (!fermo ? 'tienila ferma'
                  : (!vicino ? 'davanti a te, non di lato: tienila ferma' : ''));
  } else {
    G.rito.motivo = 'spada non collegata';
  }
  var tenuta = vicino ? RITO_TENUTA : (G.riferimentoOk ? RITO_TENUTA_MEDIA : RITO_TENUTA_LUNGA);
  if (ok) {
    if (!G.rito.da) G.rito.da = ora();
    G.rito.prog = Math.min(1, (ora() - G.rito.da) / (tenuta * 1000));
  } else {
    G.rito.da = 0; G.rito.prog = 0;
  }
  G.rito.lunga = ok && !vicino;
  if (G.rito.prog >= 1) {
    var scarto = ctx.azimutLamaVista();
    var riuscito = SaberBLE.recenter();
    /* affidabile: tenuta breve (lama vicina allo sguardo, riferimento buono)
       e non un riallineamento forzato, dove l'errore non e' deriva */
    osservaDeriva(scarto, riuscito && tenuta === RITO_TENUTA && G.stato !== 'riallinea');
    evento('deriva', { gradi: scarto === null ? null : +scarto.toFixed(1), ricentrato: !!riuscito,
                       tenuta: tenuta, riferimento: G.riferimentoOk ? 'affidabile' : 'no' });
    if (riuscito) { messaggio('ALLINEATA', '#7dffb0', 0); G.riferimentoOk = true; voce('aligned', 2); }
    if (G.stato === 'ondata' || G.stato === 'riallinea') {
      /* ricentrato: la pausa finisce appena passato il minimo */
      G.ondataRicentrata = true;
      G.rito.da = 0; G.rito.prog = 1;
    } else chiudiRito();
  }
  /* Nessuna uscita a tempo: partire con l'avanti sbagliato significa giocare
     tutto il livello con la spada di lato. Dopo RITO_AIUTO secondi la
     schermata dice cosa manca (vedi occhio()). */
}

/* --- ondate --------------------------------------------------------------------- */
/* Quanti nemici in tutto alla fine dell'ondata in corso. Le ondate si
   dividono i nemici del livello, il resto va alle ultime (25 -> 8, 8, 9). */
function fineOndata(L) {
  if (L.ritmo) {
    var k0 = Math.min(L.ritmo.length - 1, G.ondata || 0), f0 = 0;
    for (var j = 0; j <= k0; j++) f0 += L.ritmo[j].n;
    return f0;
  }
  var n = L.ondate || 1;
  if (n <= 1) return L.nemici;
  var k = Math.min(n - 1, G.ondata || 0);
  var fine = 0;
  for (var i = 0; i <= k; i++) fine += Math.floor(L.nemici / n) + (i >= n - (L.nemici % n) ? 1 : 0);
  return fine;
}

function controllaRiallineamento() {
  if (G.stato !== 'gioco') return;
  if (P('game_auto_recenter', 1) !== 1) { G.saturaA = 0; G.riallineaChiesto = null; return; }
  var t = ora();
  var motivo = G.riallineaChiesto;
  /* saturazione: dopo la fine dell'onda d'urto (e' il suo roll a saturare) */
  if (!motivo && G.saturaA && !G.onda && t - G.saturaA > 500) motivo = 'saturazione';
  if (!motivo) return;
  G.saturaA = 0; G.riallineaChiesto = null; G.mancatiSospetti = [];
  /* Tregua dopo un riallineamento SOLO per il sintomo: appena ripartiti i
     nemici sono gia' a portata e due fendenti affrettati a vuoto non vogliono
     dire lama storta. La saturazione invece e' una causa certa: la rotazione
     persa c'e' comunque, si riallinea sempre. */
  if (motivo === 'mancati' && t - (G.riallineaFineA || 0) < RIALLINEA_PAUSA_MS) return;
  /* chi stava caricando torna in attesa: fermo, il suo tempo non conta */
  G.nemici.forEach(function (n) { if (n.stato === 'carica') { n.stato = 'attesa'; n.tStato = 0; } });
  G.ondataRicentrata = false;
  G.rito.da = 0; G.rito.prog = 0;
  G.riallineaMotivo = motivo;
  evento('riallinea', { motivo: motivo, nemici: G.nemici.length });
  vai('riallinea');
  voce('point_to_target', 3);
}

function iniziaPausaOndata(L) {
  chiudiOnda();
  pulisciCampo(true);                  /* eventuali colpi dei tiratori ancora in volo */
  var pulita = G.vite >= G.viteOndata;
  if (pulita) { aggiungiPunti(ONDATA_BONUS, false); messaggio('ONDATA PULITA +' + ONDATA_BONUS, '#7dffb0', 1.8, 1); }
  G.ondataRicentrata = false;
  G.rito.da = 0; G.rito.prog = 0;
  evento('ondata_fine', { ondata: (G.ondata || 0) + 1, di: L.ondate, pulita: pulita });
  vai('ondata');
  voce('point_to_target', 2);
}

function chiudiPausaOndata() {
  G.ondata = (G.ondata || 0) + 1;
  G.viteOndata = G.vite;
  G.rito.da = 0; G.rito.prog = 0;
  /* la nuova ondata nasce attorno a dove si guarda ADESSO */
  G.A0 = ctx.azimutTesta();
  G.prossimaNascita = 0.6;
  G.natiOndata = 0;
  evento('ondata_via', { ondata: G.ondata + 1, ricentrata: !!G.ondataRicentrata });
  vai('gioco');
  var Lr = livelloCorrente();
  if (Lr.ritmo) {
    var dir = Lr.ritmo[Math.min(Lr.ritmo.length - 1, G.ondata)].dir;
    if (Math.abs(dir) > 135) voce('behind_you', 3);
    else if (dir > 45) voce('right', 3);
    else if (dir < -45) voce('left', 3);
  }
}

function chiudiRito() {
  G.rito.da = 0; G.rito.prog = 0;
  G.A0 = ctx.azimutTesta();          /* i nemici nascono attorno a dove si guarda ora */
  vai('intro');
}

/* --- nemici ---------------------------------------------------------------- */
/* Il nemico si ferma a caricare dove la lama arriva di sicuro: distanza
   orizzontale del perno piu' il 70% della lama. Senza, con uno zoom o uno
   schermo diversi la lama puo' fermarsi prima del nemico e il danno diventa
   inevitabile. Ma mai a meno di 45 cm dal perno: piu' vicino, la BASE della
   lama lo tocca in qualunque direzione la si tenga (visto in simulazione con
   una lama corta: nemico ucciso da una lama tenuta dritta in alto, corazzato
   senza scudo mai piu' colpibile perche' la lama non usciva dal suo raggio). */
var PORTATA_FRAZ = 0.7, PORTATA_MIN = 0.45;
/* Frazione della lama entro cui il nemico si dice "a portata" (mirino
   bianco). Non 1: alla punta basta un'imprecisione per mancarlo. */
var PORTATA_SEGNALE = 0.9;
function aggiornaPortata() {
  if (!ctx.lamaSegmento(va, vb, 1)) return;
  var perno = Math.hypot(va.x, va.z);
  var lama = va.distanceTo(vb);
  NEM.impostaAttacco(perno + Math.max(PORTATA_MIN, PORTATA_FRAZ * lama));
  /* "a portata": da qui un fendente orizzontale lo prende (vedi enemies.js) */
  NEM.impostaPortata(perno + PORTATA_SEGNALE * lama);
}

function sorteggiaTipo(pesi) {
  var tot = 0, k;
  for (k in pesi) tot += pesi[k];
  var x = Math.random() * tot;
  for (k in pesi) { x -= pesi[k]; if (x <= 0) return k; }
  return Object.keys(pesi)[0];
}

function aggiornaNascite(dt, L) {
  G.prossimaNascita -= dt;
  var vivi = G.nemici.length;
  if (G.prossimaNascita > 0 || vivi >= L.insieme) return;
  if (G.uccisi + vivi >= L.nemici) return;      /* ne nascono esattamente quanti servono */
  if (G.uccisi + vivi >= fineOndata(L)) return; /* e non oltre l'ondata in corso */
  if (L.ritmo) {
    /* livello a ritmo: tutti dalla direzione dell'ondata, in fila */
    var R = L.ritmo[Math.min(L.ritmo.length - 1, G.ondata || 0)];
    var nd = nasci(L, R.dir + (Math.random() * 2 - 1) * L.arco, 'base', R.velocita);
    /* alla Guitar Hero: non si ferma a caricare, passa nella zona colpibile
       e se non lo si prende colpisce arrivando addosso */
    nd.diretto = true;
    G.prossimaNascita = R.intervallo;
    return;
  }
  nasci(L);
  G.prossimaNascita = L.intervallo;
}

/* NASCITE DEL REPLAY (2026-09-28). Le nascite sono l'unico caso del gioco
   che conta per la partita (tipo, direzione, distanza, altezza e fase
   dell'oscillazione): nel replay di una sessione, con nemici nati altrove, i
   fendenti registrati non li prendevano piu', arrivava un game over che
   nella partita vera non c'era, e da li' il replay non diceva piu' niente.
   test/replay_sessione.js installa qui una funzione che da' i parametri del
   prossimo nemico REGISTRATO ('gioco_nemico', nell'ordine); null = a caso.
   Le nascite con direzione o tipo imposti (prove) non la usano. */
var nascitaForzata = null;

/* Numero progressivo dei nemici (2026-10-01): compare negli eventi nemico,
   colpo, mancato e danno e nell'istantanea di ogni fotogramma, cosi'
   rivedi.html sa QUALE nemico e' stato colpito o ha colpito. */
var idNemico = 0;

function nasci(L, relForzato, tipoForzato, velForzata) {
  var f = (relForzato === undefined && !tipoForzato && nascitaForzata) ? nascitaForzata() : null;
  var tipo = tipoForzato || (f && f.tipo) || sorteggiaTipo(L.tipi);
  /* I primi DAVANTI_PRIMI nemici di ogni ondata (e di ogni livello) nascono
     entro +-DAVANTI_ARCO da dove si guarda: al livello 4 la prima ondata
     partiva con due nemici a -144 gradi, 3 danni in 15 s. */
  var arco = (G.natiOndata || 0) < DAVANTI_PRIMI ? Math.min(L.arco, DAVANTI_ARCO) : L.arco;
  var rel = relForzato !== undefined ? relForzato : f ? f.rel : (Math.random() * 2 - 1) * arco;
  var r = f ? f.r : SPAWN_MIN + Math.random() * (SPAWN_MAX - SPAWN_MIN);
  if (!f && Math.abs(rel) > 120 && !L.ritmo) r += SPAWN_DIETRO_EXTRA;   /* alle spalle: piu' tempo per girarsi (nel registrato c'e' gia') */
  var h = f ? f.h : H_MIN + Math.random() * (H_MAX - H_MIN);
  /* i primi L.lenti nemici del livello arrivano piano (addestramento) */
  var vel = velForzata || ((L.lenti && (G.nati || 0) < L.lenti) ? L.velocitaLenti : L.velocita);
  var n = new NEM.Nemico(tipo, G.A0 + rel * DEG, r, h, vel, ctx.scene);
  if (f && typeof f.fase === 'number') n.fase = f.fase;
  n.id = ++idNemico;
  G.nemici.push(n);
  G.nati = (G.nati || 0) + 1;
  G.natiOndata = (G.natiOndata || 0) + 1;
  if (tipo === 'corazzato' && !G.vistoCorazzato) { G.vistoCorazzato = true; voce('armored_enemy', 2); }
  /* 3-4 decimali e la fase: quanto serve al replay per rifare lo stesso nemico */
  evento('nemico', { id: n.id, tipo: tipo, rel: +rel.toFixed(3), r: +r.toFixed(4), h: +h.toFixed(4), fase: +n.fase.toFixed(4) });
  return n;
}

var va = new T.Vector3(), vb = new T.Vector3();
var sa = new T.Vector3(), sb = new T.Vector3(), tmp = new T.Vector3(), tmp2 = new T.Vector3();

/* Distanza punto-segmento. ky < 1 schiaccia la verticale: la zona di colpo
   diventa un ellissoide piu' alto che largo (aiuto verticale). */
var eP = new T.Vector3(), eA = new T.Vector3(), eB = new T.Vector3();
function distSegmento(p, a, b, ky) {
  if (ky && ky !== 1) {
    p = eP.set(p.x, p.y * ky, p.z); a = eA.set(a.x, a.y * ky, a.z); b = eB.set(b.x, b.y * ky, b.z);
  }
  tmp.copy(b).sub(a);
  var l2 = tmp.lengthSq();
  var u = l2 > 0 ? Math.max(0, Math.min(1, tmp2.copy(p).sub(a).dot(tmp) / l2)) : 0;
  return tmp2.copy(a).addScaledVector(tmp, u).distanceTo(p);
}

/* La lama si muove anche di 20 gradi fra due fotogrammi: si controllano
   anche le posizioni intermedie, se no un fendente veloce ci passa attraverso. */
var PASSI_SPAZZATA = 4;
var SALTO_MAX_COS = Math.cos(60 * DEG);
var dPrec = new T.Vector3(), dOra = new T.Vector3();
function toccaLama(pos, raggio, allunga, raggioV) {
  var P0 = G.lamaPrec;
  allunga = allunga || 1;
  var ky = raggioV && raggioV > raggio ? raggio / raggioV : 1;
  /* Oltre 60 gradi fra due fotogrammi non e' un fendente, e' un buco nello
     stream: interpolare gli estremi traccerebbe una corda che passa vicino
     all'impugnatura e toccherebbe nemici mai attraversati dalla lama. */
  var salto = P0.valida &&
    dPrec.copy(P0.b).sub(P0.a).normalize().dot(dOra.copy(vb).sub(va).normalize()) < SALTO_MAX_COS;
  if (!P0.valida || salto) {
    sb.copy(vb).sub(va).multiplyScalar(allunga).add(va);
    return distSegmento(pos, va, sb, ky) <= raggio;
  }
  for (var i = 0; i <= PASSI_SPAZZATA; i++) {
    var k = i / PASSI_SPAZZATA;
    sa.copy(P0.a).lerp(va, k); sb.copy(P0.b).lerp(vb, k);
    if (allunga !== 1) sb.sub(sa).multiplyScalar(allunga).add(sa);
    if (distSegmento(pos, sa, sb, ky) <= raggio) return true;
  }
  return false;
}

/* AIUTO AL COLPO (chiesto 2026-09-27 dopo le prove con altri giocatori): un
   fendente deciso che passa VICINO al nemico - lama un filo corta, o mira
   imprecisa - lo deve prendere, senza il "colpetto" di correzione che
   rende l'azione finta. Cresce con la velocita' della lama: nulla sotto
   ASSIST_DPS_MIN (a lama lenta si tocca solo toccando davvero, se no
   basterebbe avvicinarla), piena da ASSIST_DPS_PIENO. Due modi insieme:
     game_hit_assist_m       margine in piu' attorno al nemico (metri)
     game_hit_assist_reach   lama piu' lunga di questa frazione (0.25 = +25%)
     game_hit_assist_vert_m  margine in VERTICALE (metri), piu' largo: i
                             fendenti mirati mancavano sopra/sotto, non di lato
   La lama DISEGNATA non cambia: e' solo tolleranza. */
var ASSIST_DPS_MIN = 250, ASSIST_DPS_PIENO = 700;
function aiutoColpo(dps) {
  var k = Math.max(0, Math.min(1, (dps - ASSIST_DPS_MIN) / (ASSIST_DPS_PIENO - ASSIST_DPS_MIN)));
  return { margine: k * P('game_hit_assist_m', 0.15), margineV: k * P('game_hit_assist_vert_m', 0.25),
           allunga: 1 + k * P('game_hit_assist_reach', 0.25) };
}

/* --- registro dei fendenti a vuoto e dei danni ------------------------------
   Chiesto 2026-09-27: nella partita delle 18:29 al livello 3 13 fendenti
   forti su 27 non hanno preso niente, e dal log non si capiva perche'.
   Per ogni fendente sopra FENDENTE_DPS che finisce senza colpire nulla si
   scrive 'gioco_mancato' con il nemico passato PIU' VICINO alla lama:
     d_cm      distanza fra lama e bordo del nemico (0 = sfiorato)
     oltre_cm  >0 se il nemico era OLTRE la punta (lama corta / troppo presto)
     sopra_cm  quota del nemico rispetto alla lama nel punto piu' vicino
               (+ sopra, - sotto)
     aPortata  se era gia' entro la portata della lama (mirino acceso)
     vista     gradi fra il nemico e il centro della vista
   E ogni danno dice chi l'ha fatto (datiNemico), cosi' si vede se il
   giocatore lo stava guardando e quanto la lama gli e' passata vicino. */
var FENDENTE_DPS = 600, FENDENTE_FINE_DPS = 300;
var fend = null;
var vOff = new T.Vector3(), vAsse = new T.Vector3();

function misuraLama(n) {
  vAsse.copy(vb).sub(va);
  var L2 = vAsse.lengthSq();
  var u = L2 > 0 ? vOff.copy(n.pos).sub(va).dot(vAsse) / L2 : 0;
  var uc = Math.max(0, Math.min(1, u));
  vOff.copy(va).addScaledVector(vAsse, uc);            /* punto della lama piu' vicino */
  var raggio = n.raggio * n.def.scala;
  return {
    d: Math.max(0, vOff.distanceTo(n.pos) - raggio),
    oltre: u > 1 ? n.pos.distanceTo(vb) - raggio : 0,
    sopra: n.pos.y - vOff.y
  };
}

function osservaFendente(dps) {
  if (!fend && dps >= FENDENTE_DPS) fend = { t0: ora(), picco: dps, colpi: G.colpiTot || 0, best: null };
  if (!fend) return;
  if (dps > fend.picco) fend.picco = dps;
  for (var i = 0; i < G.nemici.length; i++) {
    var n = G.nemici[i];
    var m = misuraLama(n);
    if (!fend.best || m.d < fend.best.d) {
      fend.best = { d: m.d, oltre: m.oltre, sopra: m.sopra, n: n,
                    stato: n.stato, r: n.r, aPortata: !!n.aPortata, vista: relTesta(n) };
    }
    /* per i danni: quanto la lama e' passata vicino da quando e' a portata */
    if (n.aPortata && (n.minLama === undefined || m.d < n.minLama)) n.minLama = m.d;
  }
  if (dps >= FENDENTE_FINE_DPS) return;
  var colpito = (G.colpiTot || 0) !== fend.colpi;
  if (!colpito && fend.best && G.stato === 'gioco') {
    var b = fend.best;
    b.n.fendentiMancati = (b.n.fendentiMancati || 0) + 1;
    G.stat.mancati++;
    if (b.aPortata && Math.abs(b.vista) <= MANCATI_VISTA && b.d * 100 >= MANCATI_CM) {
      var tm = ora();
      G.mancatiSospetti = (G.mancatiSospetti || []).filter(function (x) { return tm - x <= MANCATI_S * 1000; });
      G.mancatiSospetti.push(tm);
      if (G.mancatiSospetti.length >= MANCATI_N) G.riallineaChiesto = 'mancati';
    }
    evento('mancato', { id: b.n.id, dps: Math.round(fend.picco), ms: Math.round(ora() - fend.t0), tipo: b.n.tipo,
      d_cm: Math.round(b.d * 100), oltre_cm: Math.round(b.oltre * 100), sopra_cm: Math.round(b.sopra * 100),
      stato: b.stato, r: +b.r.toFixed(2), attacco: +NEM.attacco().toFixed(2),
      aPortata: b.aPortata, vista: Math.round(b.vista) });
  }
  fend = null;
}

function datiNemico(n) {
  return { id: n.id, tipo: n.tipo, rel: Math.round(wrapDeg((n.az - G.A0) / DEG)), vista: Math.round(relTesta(n)),
           h: +n.h.toFixed(2),
           aPortata_s: n.tPortata ? +((ora() - n.tPortata) / 1000).toFixed(1) : null,
           minLama_cm: n.minLama === undefined ? null : Math.round(n.minLama * 100),
           mancati: n.fendentiMancati || 0 };
}

/* UN NEMICO ALLA VOLTA carica il colpo (2026-09-27: due danni a un secondo
   di distanza da lati opposti, impossibili da parare entrambi). Chi arriva a
   distanza d'attacco resta 'attesa'; il turno va a chi aspetta da piu'
   tempo, quando nessuno sta caricando e da GAP_CARICA_MS dopo l'ultima
   carica finita (colpo andato a segno o nemico distrutto). */
var GAP_CARICA_MS = 800;
function turnoCarica() {
  var inCarica = false, primo = null;
  for (var i = 0; i < G.nemici.length; i++) {
    var n = G.nemici[i];
    if (n.stato === 'carica') inCarica = true;
    else if (n.stato === 'attesa' && (!primo || n.tStato > primo.tStato)) primo = n;
  }
  if (!inCarica && primo && !proiettileInVolo()) {
    var fuori = Math.abs(relTesta(primo)) > FUORI_VISTA;
    var gap = fuori ? GAP_CARICA_FUORI_MS : GAP_CARICA_MS;
    if (ora() < (G.caricaFinitaA || 0) + gap) return;
    primo.stato = 'carica';
    primo.tStato = 0;
    primo.tCarica = fuori ? T_CARICA_FUORI : NEM.T_CARICA;
  }
}

function proiettileInVolo() {
  for (var i = 0; i < G.colpi.length; i++) if (G.colpi[i].vivo && !G.colpi[i].deviato) return true;
  return false;
}

function turnoTiro() {
  var inCarica = false, i, n;
  for (i = 0; i < G.nemici.length; i++) if (G.nemici[i].stato === 'carica') { inCarica = true; break; }
  var libero = !inCarica && !proiettileInVolo() && ora() >= (G.caricaFinitaA || 0) + GAP_CARICA_MS;
  var scelto = null;
  for (i = 0; i < G.nemici.length; i++) {
    n = G.nemici[i];
    if (n.stato !== 'tiro' || !n.pronto) continue;
    var inVista = Math.abs(relTesta(n)) <= TIRO_VISTA;
    if (!inVista) {
      if (ora() - n.prontoDa > TIRO_RINUNCIA_MS) n.spara();     /* colpo perso */
      continue;
    }
    if (libero && (!scelto || n.prontoDa < scelto.prontoDa)) scelto = n;
  }
  if (!scelto) return;
  scelto.spara();
  G.colpi.push(new NEM.Colpo(scelto.pos, ctx.scene));
  if (G.tiroLivello !== G.livello) { G.tiroLivello = G.livello; voce('incoming_fire', 2); }
  evento('tiro', { rel: Math.round(relTesta(scelto)), tiri: scelto.tiri });
}

function aggiornaCampo(dt, fermo) {
  var lamaOk = G.stato === 'gioco' && G.lamaExt >= 1 && ctx.lamaSegmento(va, vb, 1);
  var dps = gyroLatPicco();
  var aiuto = aiutoColpo(dps);
  /* LIVELLO A RITMO: i nemici arrivano tutti dalla stessa direzione, e con
     la lama tenuta ferma verso di loro si distruggevano da soli sbattendoci
     contro (simulazione 2026-09-29: 61 uccisioni su 102 senza fendenti).
     Qui conta solo un fendente vero. */
  var lamaFermaRitmo = !!livelloCorrente().ritmo && dps < RITMO_DPS_MIN;
  if (!fermo && G.stato === 'gioco') { turnoCarica(); turnoTiro(); }
  if (lamaOk) osservaFendente(dps);

  /* onda d'urto: i nemici esplodono quando il fronte li raggiunge */
  if (G.onda) aggiornaOnda();

  for (var i = G.nemici.length - 1; i >= 0; i--) {
    var n = G.nemici[i];
    var ev = n.aggiorna(dt, fermo);
    /* A PORTATA: oltre al lampo bianco e al mirino (enemies.js) un "tick",
       una volta sola per nemico (chiesto 2026-09-27). */
    if (n.aPortata && !n.tickSuonato && G.stato === 'gioco') { n.tickSuonato = true; suono('tick', 0.9); }
    var rCol = n.raggio * n.def.scala + 0.06;
    var tocca = lamaOk && !n.immune && !lamaFermaRitmo &&
      toccaLama(n.pos, rCol + aiuto.margine, aiuto.allunga, rCol + aiuto.margineV);
    if (ev === 'danno' && tocca) {
      /* PAREGGIO: la lama arriva nel fotogramma in cui finisce la carica
         (partita delle 19:02, danno delle 291.6 con la lama a 0 cm). Vince
         la lama. Se il nemico sopravvive (scudo del corazzato), ricomincia
         ad aspettare il suo turno invece di colpire. */
      colpisci(i, dps);
      if (G.nemici[i] === n) { n.stato = 'attesa'; n.tStato = 0; G.caricaFinitaA = ora(); }
      continue;
    }
    if (ev === 'danno') {
      /* Prima fuori dalla lista, poi il danno: l'ultimo danno chiude la
         partita e pulisciCampo() svuota le liste mentre le si sta scorrendo. */
      var dove = n.pos.clone();
      var chi = datiNemico(n);
      rimuoviNemico(i, true);
      subisciDanno(dove, chi);
      if (G.stato !== 'gioco') return;
      continue;
    }
    if (!lamaOk) continue;
    /* L'immunita' dopo lo scudo si misura sul raggio che lo scudo AVEVA: il
       nemico senza scudo e' piu' piccolo, e con il raggio nuovo la lama ne
       risulterebbe uscita per un fotogramma e subito rientrata. */
    if (n.immune) {
      if (!toccaLama(n.pos, n.raggioImmune + 0.06)) n.immune = false;
      continue;
    }
    if (tocca) colpisci(i, dps);
  }
  for (var j = G.colpi.length - 1; j >= 0; j--) {
    var c = G.colpi[j];
    if (c.aggiorna(dt, fermo) === 'danno') {
      c.rimuovi(ctx.scene); G.colpi.splice(j, 1);
      G.caricaFinitaA = ora();
      subisciDanno(c.pos, { tipo: 'proiettile' });
      if (G.stato !== 'gioco') return;
      continue;
    }
    if (lamaOk && !c.deviato && c.vivo && toccaLama(c.pos, c.raggio + 0.05 + aiuto.margine, aiuto.allunga, c.raggio + 0.05 + aiuto.margineV)) {
      c.devia();
      G.caricaFinitaA = ora();
      G.colpiTot = (G.colpiTot || 0) + 1;
      manda('clash', 55);
      aggiungiPunti(50, false);
      messaggio('DEVIATO', '#9ff3ff', 0.8);
      G.stat.deviati++;
      suono('explosion-lite', 0.5);
      voce('deflected', 1);
      evento('deviato', {});
    }
    if (!c.vivo) { c.rimuovi(ctx.scene); G.colpi.splice(j, 1); }
  }

  if (lamaOk) { G.lamaPrec.a.copy(va); G.lamaPrec.b.copy(vb); G.lamaPrec.valida = true; }
  else G.lamaPrec.valida = false;
}

function colpisci(i, dps) {
  var n = G.nemici[i];
  G.colpiTot = (G.colpiTot || 0) + 1;
  var pieno = dps >= CLASH_DPS;
  var colore = n.def.colore;

  if (n.scudo && !pieno) {
    /* Corazzato sfiorato: salta solo lo scudo. Finche' la lama non esce da
       lui non si puo' colpire di nuovo: senza, lo stesso fendente lo
       finirebbe al fotogramma dopo. Un rovescio subito dopo invece vale. */
    n.raggioImmune = n.raggio * n.def.scala;
    n.togliScudo();
    n.immune = true;
    FX.esplodi(n.pos, 0x7fb8ff, 0.45);
    manda('graze');
    aggiungiPunti(25, false);
    messaggio('SCUDO ROTTO', '#7fb8ff', 0.8);
    suono('explosion-lite', 0.7);
    voce('shield_down', 1);
    evento('scudo', {});
    return;
  }

  var intensita = 0;
  if (pieno) {
    intensita = Math.max(1, Math.min(100, Math.round(dps / CLASH_FULL_DPS * 100)));
    /* Piu' forte il fendente, piu' grande l'esplosione e piu' scintille:
       i colpi forti devono essere piu' belli di quelli lenti (2026-09-27). */
    FX.esplodi(n.pos, colore, n.def.scala * (1 + 0.6 * intensita / 100));
    for (var sc = Math.round(intensita / 6); sc > 0; sc--) FX.scintilla(n.pos);
    suono(intensita >= 50 ? 'explosion-strong' : 'explosion-lite', 0.6 + 0.4 * intensita / 100);
    if (intensita >= 80) voce('great', 1);
    manda('clash', intensita);
    aggiungiPunti(100 * (1 + intensita / 50), true);
  } else {
    /* Il taglio e' perpendicolare alla lama, nel piano che la contiene. */
    tmp.copy(vb).sub(va).normalize();
    var asse = new T.Vector3().crossVectors(tmp, n.pos.clone().normalize());
    if (asse.lengthSq() < 1e-6) asse.set(0, 1, 0);
    FX.taglia(n.pos, colore, n.raggio * n.def.scala, asse.normalize());
    suono('explosion-lite', 0.6);
    manda('graze');
    aggiungiPunti(50, true);
  }
  G.combo++;
  if (pieno) G.stat.pieni++; else G.stat.sfiorati++;
  if (dps > G.stat.maxDps) G.stat.maxDps = dps;
  if (G.combo > G.stat.maxCombo) G.stat.maxCombo = G.combo;
  if (G.combo >= 5 && G.combo % 5 === 0) {
    messaggio(G.combo + ' HIT COMBO', '#ffd23c', 1.2);
    if (G.combo === 5) messaggio('EXCELLENT!', '#ffd23c', 1.2, 1);
    if (G.combo === 10) messaggio('UNSTOPPABLE!', '#ff9a3c', 1.2, 1);
    voce(G.combo === 5 ? 'excellent' : (G.combo === 10 ? 'unstoppable' : 'hitcombo'), 1);
  }
  G.uccisi++;
  if (P('game_blast_enabled', 1) === 1 && G.energia < P('game_blast_kills', 12)) {
    G.energia++;
    if (G.energia === P('game_blast_kills', 12)) {
      messaggio('ENERGY FULL - ROLL!', '#bff6ff', 1.5);
      voce('energy_full', 2);
      G.energiaPiena = ora();
      G.ricordiRoll = 0;
    }
  }
  evento('colpo', { id: n.id, tipo: n.tipo, pieno: pieno, dps: Math.round(dps), intensita: intensita,
                    combo: G.combo, uccisi: G.uccisi });
  rimuoviNemico(i, false);
}

/* Correzione morbida della deriva, fra un colpo e l'altro.
   NON si misura al momento del colpo: li' la lama DISEGNATA tocca il nemico
   che il giocatore ha davanti agli occhi, quindi lo scarto dal centro della
   vista vale zero per costruzione e non dice niente della deriva (verificato
   in simulazione: 12,6 gradi di deriva, correzione nulla).
   Si misura invece quando la lama e' FERMA, quasi orizzontale e gia' vicina
   al centro della vista: in guardia davanti a se' il giocatore la tiene dove
   guarda, e quello che resta e' deriva. Se ne toglie una piccola frazione al
   secondo. Il limite di +-15 gradi lascia stare una guardia tenuta di lato
   apposta; il prezzo e' che una guardia tenuta a 10 gradi per molti secondi
   viene lentamente tirata verso il centro. */
function correggiDeriva(dt) {
  if (CORREZIONE_K <= 0 || !SaberBLE.isLive()) { G.fermoDa = 0; return; }
  var F = SaberBLE._fusion;
  var elev = F.elevazioneLamaGradi();
  var scarto = ctx.azimutLamaVista();
  var ok = gyroTotUltimo() <= CORREZIONE_GYRO_MAX && elev !== null &&
           Math.abs(elev) <= CORREZIONE_ELEV_MAX &&
           scarto !== null && Math.abs(scarto) <= CORREZIONE_MAX_SCARTO;
  if (!ok) { G.fermoDa = 0; return; }
  G.fermoDa = (G.fermoDa || 0) + dt;
  if (G.fermoDa < CORREZIONE_FERMO_S) return;
  var delta = CORREZIONE_K * scarto * dt;
  F.ruotaAvanti(delta);
  G.correzioneTot += delta;
  G.deriva.corr += delta;
  /* Nel log una riga al secondo, non una per fotogramma. */
  G.correzioneLog = (G.correzioneLog || 0) + delta;
  if (ora() - (G.correzioneT || 0) > 1000) {
    G.correzioni++;
    evento('correzione', { scarto: +scarto.toFixed(1), gradi: +G.correzioneLog.toFixed(2) });
    G.correzioneLog = 0; G.correzioneT = ora();
  }
}

/* Gesto "punta l'orizzonte": vedi le costanti ORIZ_*. Nessun controllo di
   direzione obbligatorio, per lo stesso motivo del rito: serve proprio
   quando la lama disegnata e' finita lontano da quella vera. Lontano dallo
   sguardo chiede solo piu' tempo, e l'anello visibile permette di annullare
   muovendo la lama. */
function gestoOrizzonte() {
  var O = G.oriz || (G.oriz = { da: 0, prog: 0, lunga: false, pausaFino: 0 });
  var t = ora();
  var ok = false, vicino = false;
  /* game_horizon_recenter=0: gesto spento (2026-10-04, chiesto dall'utente) */
  if (P('game_horizon_recenter', 1) === 1 && SaberBLE.isLive() && t >= O.pausaFino) {
    var elev = SaberBLE._fusion.elevazioneLamaGradi();
    var pt = ctx.pitchTesta ? ctx.pitchTesta() : 0;
    var d = ctx.azimutLamaVista();
    vicino = d !== null && Math.abs(d) <= ORIZ_VICINO;
    ok = elev !== null && Math.abs(elev) <= ORIZ_ELEV &&
         gyroTotMedio(ORIZ_GYRO_MS) <= ORIZ_GYRO &&
         pt >= -ORIZ_TESTA_GIU && pt <= ORIZ_TESTA_SU;
  }
  if (!ok) { O.da = 0; O.prog = 0; return; }
  var tenuta = vicino ? ORIZ_TENUTA : ORIZ_TENUTA_LUNGA;
  if (!O.da) O.da = t;
  O.lunga = !vicino;
  O.prog = Math.min(1, (t - O.da) / (tenuta * 1000));
  if (O.prog < 1) return;
  var scarto = ctx.azimutLamaVista();
  var riuscito = SaberBLE.recenter();
  osservaDeriva(scarto, riuscito && vicino);
  evento('orizzonte', { gradi: scarto === null ? null : +scarto.toFixed(1), tenuta: tenuta, ricentrato: !!riuscito });
  if (riuscito) {
    /* Conferma che si vede e si sente: anello verde che si allarga e
       "ALLINEATA" grande al centro, piu' una vibrazione del telefono. Il
       messaggio piccolo di prima, sopra la mischia, passava inosservato. */
    G.conferma = ora();
    voce('aligned', 2);
    if (navigator.vibrate) { try { navigator.vibrate([60, 40, 60]); } catch (e) {} }
  }
  O.da = 0; O.prog = 0; O.pausaFino = t + ORIZ_PAUSA_MS;
}

function compensaDeriva(dt) {
  var d = G.deriva;
  if (!d.rate || P('game_drift_learning', 0) !== 1 || !SaberBLE.isLive()) return;
  SaberBLE._fusion.ruotaAvanti(d.rate * dt);
}

/* scarto: gradi fra lama e sguardo al momento del ricentraggio. Le
   correzioni morbide fatte nel frattempo ne hanno gia' tolta una parte:
   si rimettono nel conto (d.corr). */
function osservaDeriva(scarto, affidabile) {
  var d = G.deriva, t = ora(), dt = (t - d.t0) / 1000;
  if (affidabile && scarto !== null && dt >= DERIVA_MIN_S && dt <= DERIVA_MAX_S &&
      P('game_drift_learning', 0) === 1) {
    var oss = (scarto + d.corr) / dt;
    d.rate = Math.max(-DERIVA_MAX, Math.min(DERIVA_MAX, d.rate + DERIVA_GAIN * oss));
    d.n++;
    evento('deriva_appresa', { residuo: +(scarto + d.corr).toFixed(1), dt: +dt.toFixed(1),
                               rate: +d.rate.toFixed(3), n: d.n });
  }
  d.t0 = t; d.corr = 0;
  /* ricentrato: il gesto "punta l'orizzonte" non riscatta subito (partita
     delle 22:28: 7 volte, 1.5 s dopo ogni ricentraggio di pausa) */
  var O = G.oriz || (G.oriz = { da: 0, prog: 0, lunga: false, pausaFino: 0 });
  O.da = 0; O.prog = 0; O.pausaFino = Math.max(O.pausaFino, t + ORIZ_PAUSA_MS);
}

function subisciDanno(pos, chi) {
  if (G.stato !== 'gioco') return;
  G.vite--; G.combo = 0; G.perfetto = false; G.danno = 1;
  G.stat.danni++;
  FX.esplodi(pos, 0xff2a2a, 0.6);
  suono('explosion-strong', 1);
  voce('ugh', 3);
  if (G.vite === 2) voce('danger', 3);
  else if (G.vite === 1) voce('last_life', 3);
  evento('danno', { vite: G.vite, da: chi || null });
  if (G.vite <= 0) finePartita(false);
}

function rimuoviNemico(i, esplodi) {
  var n = G.nemici[i];
  /* finita una carica (a segno o no): il prossimo aspetta un attimo */
  if (n.stato === 'carica') G.caricaFinitaA = ora();
  if (esplodi) FX.esplodi(n.pos, n.def.colore, 0.8);
  n.rimuovi(ctx.scene);
  G.nemici.splice(i, 1);
  if (G.freccia.bersaglio === n) G.freccia.bersaglio = null;
}

function pulisciCampo(esplodi) {
  for (var i = G.nemici.length - 1; i >= 0; i--) rimuoviNemico(i, esplodi);
  G.colpi.forEach(function (c) { c.rimuovi(ctx.scene); });
  G.colpi = [];
  G.onda = null;
  G.freccia.visibile = false; G.freccia.bersaglio = null;
  if (!esplodi) FX.spegniTutto();
}

function aggiungiPunti(base, conCombo) {
  var molt = conCombo ? Math.min(3, 1 + Math.floor(G.combo / 5) * 0.5) : 1;
  G.punti += Math.round(base * molt);
}

function manda(tipo, n) {
  var t = ora();
  /* La spada esegue un comando per giro e la coda e' corta: due colpi a
     pochi millisecondi suonerebbero comunque sovrapposti. Si manda il primo. */
  if (t - G.ultimoCmd < CMD_MIN_MS || !B()) return;
  G.ultimoCmd = t;
  if (tipo === 'clash') B().clash(n);
  else if (tipo === 'graze') B().graze();
  else if (tipo === 'blast') B().blast();
}

/* --- onda d'urto ------------------------------------------------------------- */
function ondaUrto() {
  G.onda = { colpiti: 0 };
  G.energia = 0; G.energiaPiena = 0;
  G.stat.onde++;
  FX.lanciaOnda();
  G.ultimoCmd = 0;
  manda('blast');
  messaggio('SHOCKWAVE!', '#bff6ff', 1.2);
  suono(Math.random() < 0.5 ? 'shockwavesound' : 'shockwavesound2', 1);
  voce('shock_wave', 3);
  evento('onda', { nemici: G.nemici.length, fonte: fonteRoll() });
}

/* Bonus di raffica dell'onda. Separato da aggiornaOnda() perche' va dato
   anche quando l'onda si interrompe: se distrugge l'ultimo nemico del
   livello, pulisciCampo() la cancella prima che il fronte arrivi in fondo, e
   il bonus andava perso (visto nella partita del 2026-09-26). */
function chiudiOnda() {
  if (!G.onda) return;
  var n = G.onda.colpiti;
  if (n > 1) aggiungiPunti(80 * (n - 1) * n / 2, false);
  if (n > 0) messaggio('ONDA x' + n, '#bff6ff', 1.2);
  evento('onda_fine', { colpiti: n });
  G.onda = null;
}

function aggiornaOnda() {
  var r = FX.raggioOnda();
  if (r < 0) { chiudiOnda(); return; }
  for (var i = G.nemici.length - 1; i >= 0; i--) {
    var n2 = G.nemici[i];
    if (n2.pos.length() <= r) {
      FX.esplodi(n2.pos, n2.def.colore, n2.def.scala);
      suono('explosion-lite', 0.7);
      aggiungiPunti(120, false);
      G.onda.colpiti++;
      G.stat.onda++;
      G.uccisi++;
      rimuoviNemico(i, false);
    }
  }
  for (var j = G.colpi.length - 1; j >= 0; j--) {
    if (G.colpi[j].pos.length() <= r) { G.colpi[j].rimuovi(ctx.scene); G.colpi.splice(j, 1); }
  }
}

/* --- freccia di rotazione ---------------------------------------------------- */
function relTesta(n) { return wrapDeg((n.az - ctx.azimutTesta()) / DEG); }

function aggiornaFreccia() {
  var F = G.freccia;
  var L = livelloCorrente();
  if (G.stato !== 'gioco' || !L.freccia || (!G.nemici.length && !proiettileInVolo())) {
    F.visibile = false; F.bersaglio = null;
    return;
  }
  var t = ora();
  /* Bersaglio distrutto: la freccia sparisce con lui, e un eventuale altro
     nemico fuori campo viene indicato dopo la solita pausa. */
  if (F.bersaglio && G.nemici.indexOf(F.bersaglio) < 0 &&
      !(G.colpi.indexOf(F.bersaglio) >= 0 && F.bersaglio.vivo && !F.bersaglio.deviato)) {
    F.bersaglio = null;
    if (F.visibile) { F.visibile = false; F.nascostaDa = t; }
  }
  if (!F.bersaglio) F.visibile = false;

  if (F.bersaglio) {
    var d = relTesta(F.bersaglio);
    if (F.visibile && Math.abs(d) <= FRECCIA_NASCONDI) { F.visibile = false; F.nascostaDa = t; }
    else if (!F.visibile && Math.abs(d) > FRECCIA_MOSTRA) F.visibile = true;
  }

  /* PERICOLO: un nemico fuori campo sta per colpire (ultimi FRECCIA_URGENTE
     secondi). Prende la freccia subito, anche se ne indicava un altro e
     senza la pausa di mezzo secondo: nella partita del 2026-09-26 tutti i
     danni sono arrivati cosi', da un lato mentre si combatteva dall'altro. */
  var urgente = null, ttaU = FRECCIA_URGENTE;
  /* anche un proiettile in arrivo da fuori vista */
  var minacce = G.nemici.concat(G.colpi.filter(function (c) { return c.vivo && !c.deviato; }));
  for (var u = 0; u < minacce.length; u++) {
    var nu = minacce[u];
    if (Math.abs(relTesta(nu)) <= FRECCIA_MOSTRA) continue;
    var xu = nu.tempoAlDanno();
    if (xu <= ttaU) { ttaU = xu; urgente = nu; }
  }
  if (urgente && (urgente !== F.bersaglio || !F.visibile)) {
    /* e lo si dice: da che parte girarsi */
    var du = relTesta(urgente);
    if (urgente instanceof NEM.Colpo) voce('incoming_fire', 3);
    else voce(Math.abs(du) > 135 ? 'behind_you' : (du > 0 ? 'right' : 'left'), 3);
    if (urgente !== F.bersaglio) F.lato = 0;
    F.bersaglio = urgente; F.visibile = true;
  }

  /* Nessun bersaglio fuori campo da indicare: si cerca il piu' URGENTE fra
     quelli fuori campo, non il piu' vicino in angolo. */
  if (!F.visibile && t - F.nascostaDa >= FRECCIA_CAMBIO_MS) {
    var migliore = null, tta = Infinity;
    for (var i = 0; i < G.nemici.length; i++) {
      var n = G.nemici[i];
      if (Math.abs(relTesta(n)) <= FRECCIA_MOSTRA) continue;
      var x = n.tempoAlDanno();
      if (!migliore || x < tta) { tta = x; migliore = n; }
    }
    if (migliore) {
      if (migliore !== F.bersaglio) F.lato = 0;     /* verso da ricalcolare */
      F.bersaglio = migliore; F.visibile = true;
    }
  }

  if (F.visibile && F.bersaglio) {
    var dd = relTesta(F.bersaglio);
    F.d = dd;
    /* Vicino a ore 6 il verso resta quello gia' mostrato: con la testa che
       oscilla di pochi gradi la freccia non deve saltare da un lato all'altro. */
    if (!F.lato || Math.abs(dd) < FRECCIA_DIETRO) F.lato = dd >= 0 ? 1 : -1;
    F.tta = F.bersaglio.tempoAlDanno();
  }
}

/* --- messaggi ------------------------------------------------------------------ */
function messaggio(testo, colore, durata, riga) {
  G.messaggi.push({ testo: testo, colore: colore, durata: durata || 1.6, t: 0, riga: riga || 0 });
}

/* =============================================================================
   HUD: un canvas sopra la scena, disegnato in entrambe le meta' dello schermo
   in stereo (stesso spostamento stereo_shift_px/2 di countdown e avvisi).
   ============================================================================= */
var cv = null, c2 = null, hudPulito = true;

function pulisciHud() {
  if (!c2) return;
  c2.setTransform(1, 0, 0, 1, 0, 0);
  c2.clearRect(0, 0, cv.width, cv.height);
  hudPulito = true;
}

function disegna() {
  if (!cv || !ctx) return;
  if (G.stato === 'spento') { if (!hudPulito) pulisciHud(); return; }
  var dim = ctx.dimensioni();
  var dpr = dim.dpr || Math.min(window.devicePixelRatio || 1, 2);
  var w = Math.max(1, Math.floor(dim.W * dpr)), h = Math.max(1, Math.floor(dim.H * dpr));
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  if (dpr !== imgDpr) { imgCache.clear(); imgDpr = dpr; }   /* immagini alla nuova risoluzione */
  c2.setTransform(dpr, 0, 0, dpr, 0, 0);
  c2.clearRect(0, 0, dim.W, dim.H);
  hudPulito = false;

  if (dim.stereo) {
    var meta = dim.W / 2, dx = dim.shift / 2;
    occhio(0, meta, meta / 2 - dx, dim.H);
    occhio(meta, meta, meta + meta / 2 + dx, dim.H);
  } else {
    occhio(0, dim.W, dim.W / 2, dim.H);
  }
}

/* Riepilogo di fine partita: punteggio grande e statistiche su due colonne,
   poi "RIMUOVI IL VISORE" con il conto alla rovescia dell'uscita. */
function durataTxt(ms) {
  var s = Math.round(ms / 1000);
  return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
}
function disegnaRiepilogo(cx, cy, larg, base, big, med, small, t) {
  var s = G.stat;
  var rimuovi = G.t >= T_RIEPILOGO;
  var a = rimuovi ? 0.3 : Math.min(1, G.t / 0.6);          /* entra in dissolvenza, poi si abbassa */
  var lama = s.pieni + s.sfiorati;
  var precisione = lama + s.mancati > 0 ? Math.round(100 * lama / (lama + s.mancati)) : 0;
  /* pannello scuro: sugli scenari chiari e sopra la griglia del Trainer le
     scritte piccole non si leggevano */
  var pw = larg * 0.88, ph = base * 0.92;
  c2.globalAlpha = 0.72 * Math.min(1, G.t / 0.6);
  c2.fillStyle = '#020a14';
  c2.beginPath();
  if (c2.roundRect) c2.roundRect(cx - pw / 2, cy - ph / 2, pw, ph, base * 0.04);
  else c2.rect(cx - pw / 2, cy - ph / 2, pw, ph);
  c2.fill();
  c2.globalAlpha = 1;
  var vinta = G.riepilogoMotivo === 'vittoria';
  var titolo = vinta ? (G.perfetto ? 'PERFECT!' : 'VITTORIA!') : (G.nuovoRecord ? 'NUOVO RECORD!' : 'PARTITA FINITA');
  testo(titolo, cx, cy - base * 0.36, med, vinta ? '#7dffb0' : (G.nuovoRecord ? '#ffd23c' : '#5be9ff'), a);
  if (vinta && G.nuovoRecord) testo('NUOVO RECORD!', cx, cy - base * 0.29, small * 0.9, '#ffd23c', a);
  testo(String(G.punti), cx, cy - base * 0.2, big * 1.35, '#ffd23c', a);
  testo('record ' + Math.max(G.record, G.punti), cx, cy - base * 0.075, small * 0.9, '#8fc9e0', a);
  var righe = [
    ['LIVELLO', G.livello + ' / ' + LIV.length],   ['TEMPO', durataTxt((s.tFine || ora()) - s.t0)],
    ['NEMICI', String(lama + s.onda)],               ['COLPI PIENI', lama ? Math.round(100 * s.pieni / lama) + '%' : '-'],
    ['PRECISIONE', precisione + '%'],                ['FENDENTE MAX', Math.round(s.maxDps) + '°/s'],
    ['COMBO MAX', String(s.maxCombo)],               ['ONDE D\'URTO', String(s.onde)],
    ['DEVIATI', String(s.deviati)],                  ['DANNI', s.danni + (s.continua ? '  (' + s.continua + ' continue)' : '')]
  ];
  var px = small * 0.95, passo = px * 1.45, y0 = cy + base * 0.03;
  for (var i = 0; i < righe.length; i++) {
    var col = i % 2, riga = Math.floor(i / 2);
    var x = cx + (col ? 1 : -1) * larg * 0.22, y = y0 + riga * passo;
    testo(righe[i][0], x, y - px * 0.1, px * 0.7, '#8fc9e0', a);
    testo(righe[i][1], x, y + px * 0.62, px, '#ffffff', a);
    if (col) y0 += px * 0.35;
  }
  if (rimuovi) {
    var puls = 0.8 + 0.2 * Math.sin(t * 5);
    var resta = Math.max(1, Math.ceil(T_RIEPILOGO + T_RIMUOVI - G.t));
    /* la scritta deve stare nella meta' schermo di un occhio. Pulsa con la
       trasformazione e non con la dimensione del font: una dimensione diversa
       a ogni fotogramma sarebbe un'immagine nuova a ogni fotogramma. */
    c2.save(); c2.translate(cx, cy - base * 0.02); c2.scale(puls, puls);
    testo('RIMUOVI IL VISORE', 0, 0, Math.min(big, larg * 0.075), '#7dffb0');
    c2.restore();
    testo('uscita tra ' + resta, cx, cy + big * 0.9, small, '#8fc9e0');
  }
}

/* Cache delle immagini dell'HUD (2026-09-30). Contorno, due riempimenti e
   soprattutto il bagliore (shadowBlur, la cosa piu' cara del canvas 2D)
   costavano a OGNI fotogramma, per ogni scritta, due volte in stereo. Ora una
   scritta si disegna una volta sola in un canvas fuori schermo, alla
   risoluzione dell'HUD, e poi si copia con drawImage: stessa immagine, costo
   di una copia. La chiave e' tutto quello che cambia l'aspetto (testo,
   dimensione, colore); l'alfa no, si applica alla copia. Si svuota quando
   cambia la risoluzione (dpr) e oltre IMG_MAX voci si butta la meno usata di
   recente: punteggi e conti alla rovescia creano voci nuove di continuo. */
var IMG_MAX = 120;
var imgCache = new Map(), imgDpr = 0;

function immagine(chiave, w, h, disegnaFn) {
  var im = imgCache.get(chiave);
  if (im) { imgCache.delete(chiave); imgCache.set(chiave, im); return im; }   /* in fondo = usata ora */
  var k = document.createElement('canvas');
  k.width = Math.max(1, Math.ceil(w * imgDpr));
  k.height = Math.max(1, Math.ceil(h * imgDpr));
  var g = k.getContext('2d');
  g.setTransform(imgDpr, 0, 0, imgDpr, 0, 0);
  g.translate(w / 2, h / 2);             /* si disegna con l'origine al centro */
  disegnaFn(g);
  im = { c: k, w: w, h: h };
  imgCache.set(chiave, im);
  if (imgCache.size > IMG_MAX) imgCache.delete(imgCache.keys().next().value);
  return im;
}

function copia(im, x, y, alfa) {
  if (alfa <= 0) return;
  c2.globalAlpha = alfa;
  c2.drawImage(im.c, x - im.w / 2, y - im.h / 2, im.w, im.h);
  c2.globalAlpha = 1;
}

function fontTesto(px) { return '700 ' + px + 'px "Trebuchet MS",Verdana,sans-serif'; }

function testo(s, x, y, px, colore, alfa) {
  px = Math.round(px);
  if (px < 1) return;
  var im = imgCache.get('t|' + s + '|' + px + '|' + colore);
  if (!im) {
    c2.font = fontTesto(px);
    var lw = Math.max(2, px * 0.14);
    var bagliore = px >= 26;
    /* margine per contorno e bagliore, che escono dalle lettere */
    var pad = Math.ceil(lw + (bagliore ? px * 0.7 : 2));
    im = immagine('t|' + s + '|' + px + '|' + colore,
                  Math.ceil(c2.measureText(s).width) + pad * 2, Math.ceil(px * 1.3) + pad * 2, function (g) {
      g.font = fontTesto(px);
      g.textAlign = 'center'; g.textBaseline = 'middle';
      /* Bordo scuro: alcuni scenari hanno il pavimento quasi bianco, e una
         scritta chiara con il solo bagliore li' sparisce. */
      g.lineJoin = 'round';
      g.lineWidth = lw;
      g.strokeStyle = 'rgba(0,8,16,0.75)';
      g.strokeText(s, 0, 0);
      /* bagliore solo sulle scritte grandi: su quelle piccole impasta */
      g.shadowColor = colore; g.shadowBlur = bagliore ? px * 0.5 : 0;   /* shadowBlur ignora la trasformazione: pixel reali, come prima */
      g.fillStyle = '#ffffff';
      g.fillText(s, 0, 0);
      g.shadowBlur = bagliore ? px * 0.15 : 0;
      g.fillStyle = colore;
      g.globalAlpha = 0.55;
      g.fillText(s, 0, 0);
    });
  }
  copia(im, x, y, alfa === undefined ? 1 : alfa);
}

function occhio(x0, larg, cx, H) {
  var c = c2;
  var base = Math.min(larg, H);
  var cy = H / 2;
  c.save();
  c.beginPath(); c.rect(x0, 0, larg, H); c.clip();

  /* danno: vignetta rossa ai bordi */
  if (G.danno > 0) {
    var gr = c.createRadialGradient(cx, cy, base * 0.25, cx, cy, base * 0.75);
    gr.addColorStop(0, 'rgba(255,0,0,0)');
    gr.addColorStop(1, 'rgba(255,20,10,' + (0.65 * G.danno).toFixed(3) + ')');
    c.fillStyle = gr; c.fillRect(x0, 0, larg, H);
  }

  var big = base * 0.105, med = base * 0.06, small = base * 0.042;
  var t = ora() / 1000;
  var L = livelloCorrente();
  var inGioco = ['gioco', 'ondata', 'riallinea', 'livello_ok', 'intro', 'rito', 'accensione', 'pausa'].indexOf(G.stato) >= 0;

  /* punteggio, livello, vite, energia: solo durante la partita */
  if (inGioco || G.stato === 'gameover' || G.stato === 'vittoria') {
    testo('PUNTI ' + G.punti, cx - larg * 0.24, H * 0.16, small, '#5be9ff');
    testo('LIV ' + G.livello + '  ' + Math.min(G.uccisi, L.nemici) + '/' + L.nemici,
          cx + larg * 0.24, H * 0.16, small, '#5be9ff');
    var pip = base * 0.032, gap = pip * 0.7, n = VITE;
    var x = cx - (n * pip + (n - 1) * gap) / 2, y = H * 0.80;
    var poche = G.vite <= 2 && G.stato === 'gioco';
    for (var i = 0; i < n; i++) {
      var piena = i < G.vite;
      var a = piena ? (poche && Math.sin(t * 10) < 0 ? 0.35 : 1) : 0.25;
      c.globalAlpha = a;
      c.fillStyle = piena ? (poche ? '#ff4a3c' : '#7dffb0') : '#2a4a5e';
      c.fillRect(x + i * (pip + gap), y - pip / 2, pip, pip);
    }
    c.globalAlpha = 1;
    if (P('game_blast_enabled', 1) === 1) {
      var bw = larg * 0.30, bh = base * 0.018, bx = cx - bw / 2, by = H * 0.80 + pip;
      var k = Math.min(1, G.energia / P('game_blast_kills', 12));
      c.fillStyle = 'rgba(20,50,70,.6)'; c.fillRect(bx, by, bw, bh);
      var carica = k >= 1;
      c.globalAlpha = carica ? 0.6 + 0.4 * Math.abs(Math.sin(t * 6)) : 1;
      c.fillStyle = carica ? '#ffffff' : '#bff6ff';
      c.fillRect(bx, by, bw * k, bh);
      c.globalAlpha = 1;
      if (carica && G.stato === 'gioco') testo('ROLL!', cx, by + bh * 3, small, '#bff6ff', 0.6 + 0.4 * Math.abs(Math.sin(t * 6)));
    }
  }

  /* scritta centrale dello stato */
  var pulsa = 0.85 + 0.15 * Math.sin(t * 5);
  switch (G.stato) {
    case 'ready':
      testo('READY?', cx, cy, big, '#5be9ff');
      break;
    case 'roll':
      /* Pulsa, non lampeggia: un testo che sparisce del tutto si legge come
         un errore. */
      c.save(); c.translate(cx, cy); c.scale(pulsa, pulsa);
      testo('ROLL TO START!', 0, 0, big, '#ffd23c');
      c.restore();
      testo(G.nuovaPartita ? 'ruota la spada sul suo asse' : 'riparti dal livello ' + G.livello,
            cx, cy + big * 1.1, small, '#8fc9e0');
      break;
    case 'rito':
      bersaglio(cx, cy, base * 0.07, G.rito.prog);
      testo('PUNTA LA SPADA DAVANTI A TE', cx, cy - base * 0.17, med * 0.8, '#7dffb0');
      /* Dopo qualche secondo senza riuscirci si dice COSA manca. */
      /* Lama ferma ma lontana dallo sguardo: lo si dice subito, e' proprio
         il caso della lama a riposo sul fianco. */
      var aiuto = ((G.t >= RITO_AIUTO || G.rito.lunga) && G.rito.motivo) ? G.rito.motivo : 'orizzontale e ferma';
      testo(aiuto, cx, cy + base * 0.15, small, aiuto === 'orizzontale e ferma' ? '#8fc9e0' : '#ffd23c');
      break;
    case 'riallinea':
      testo('RIALLINEA LA SPADA', cx, cy - base * 0.27, med, '#ffd23c');
      bersaglio(cx, cy, base * 0.07, G.rito.prog);
      if (G.ondataRicentrata) testo('PRONTI...', cx, cy - base * 0.15, med * 0.8, '#7dffb0');
      else {
        testo('PUNTA LA SPADA DAVANTI A TE', cx, cy - base * 0.15, med * 0.7, '#7dffb0');
        testo(G.rito.motivo || 'orizzontale e ferma', cx, cy + base * 0.15, small, '#8fc9e0');
      }
      break;
    case 'ondata':
      var tot = L.ondate || 1;
      testo('ONDATA ' + ((G.ondata || 0) + 2) + '/' + tot, cx, cy - base * 0.27, med, '#5be9ff');
      bersaglio(cx, cy, base * 0.07, G.rito.prog);
      if (G.ondataRicentrata) {
        testo('PRONTI...', cx, cy - base * 0.15, med * 0.8, '#7dffb0');
      } else {
        testo('PUNTA LA SPADA DAVANTI A TE', cx, cy - base * 0.15, med * 0.7, '#7dffb0');
        var obblH = P('game_wave_recenter_required', 0) === 1 || !!L.ritmo;
        var sotto = (obblH || G.rito.da) ? (G.rito.motivo || 'orizzontale e ferma')
                          : 'si riparte tra ' + Math.max(0, Math.ceil(P('game_wave_pause_s', 4) - G.t)) + ' s';
        testo(sotto, cx, cy + base * 0.15, small, '#8fc9e0');
      }
      /* livello a ritmo: da dove arriva la prossima ondata */
      if (L.ritmo) {
        var dirP = L.ritmo[Math.min(L.ritmo.length - 1, (G.ondata || 0) + 1)].dir;
        var daDove = Math.abs(dirP) > 135 ? 'DA DIETRO' : dirP > 45 ? 'DA DESTRA (ORE 3)' : dirP < -45 ? 'DA SINISTRA (ORE 9)' : 'DAVANTI';
        testo('PROSSIMA ONDATA: ' + daDove, cx, cy + base * 0.25, small, '#ffd23c');
      }
      break;
    case 'intro':
      testo('LIVELLO ' + G.livello, cx, cy - med * 0.4, big, '#5be9ff');
      testo(L.nome, cx, cy + big * 0.8, small * 1.2, '#8fc9e0');
      break;
    case 'gameover':
      var resta = Math.max(0, Math.ceil(T_CONTINUA - G.t));
      testo('GAME OVER', cx, cy - big * 1.15, big, '#ff4a3c');
      testo('PUNTI ' + G.punti + (G.nuovoRecord ? '  NUOVO RECORD!' : ''), cx, cy - big * 0.35, small * 1.2, '#ffd23c');
      testo('CONTINUE? ' + resta, cx, cy + big * 0.55, big * 0.9, '#5be9ff');
      testo('ROLL: continua   ·   lama in basso: esci', cx, cy + big * 1.35, small, '#8fc9e0');
      /* la lama in basso si sta contando: lo si fa vedere */
      if (G.giuDa > 0.1) {
        testo('USCITA...', cx, cy + big * 1.9, small, '#ff8b6b', Math.min(1, G.giuDa / GO_TENUTA_BASSO));
      }
      break;
    case 'riepilogo':
      disegnaRiepilogo(cx, cy, larg, base, big, med, small, t);
      break;
    case 'vittoria':
      testo(G.perfetto ? 'PERFECT!' : 'VITTORIA!', cx, cy, big, '#7dffb0');
      testo('PUNTI ' + G.punti + (G.nuovoRecord ? '  NUOVO RECORD!' : ''), cx, cy + big, small * 1.2, '#ffd23c');
      break;
    case 'pausa':
      testo('SPADA DISCONNESSA', cx, cy, med, '#ff8b6b');
      testo('in attesa di riconnessione', cx, cy + med, small, '#8fc9e0');
      break;
  }

  /* messaggi transitori */
  G.messaggi.forEach(function (m) {
    var a = m.t < 0.15 ? m.t / 0.15 : Math.max(0, 1 - (m.t - m.durata * 0.6) / (m.durata * 0.4));
    testo(m.testo, cx, H * (0.30 + 0.07 * m.riga) - m.t * base * 0.03, med * 0.85, m.colore, Math.min(1, a));
  });

  if (G.freccia.visibile) freccia(cx, cy, larg, base, t);

  /* Gesto "punta l'orizzonte" in corso: anello che si riempie al centro. */
  if (G.stato === 'gioco' && G.oriz && G.oriz.prog >= ORIZ_MOSTRA) {
    bersaglio(cx, cy, base * 0.05, G.oriz.prog);
    testo(G.oriz.lunga ? 'RICENTRO... tienila ferma' : 'RICENTRO', cx, cy + base * 0.10, small, '#7dffb0');
  }
  /* ...e appena eseguito: anello pieno che si allarga e svanisce. */
  if (G.conferma) {
    var kc = (ora() - G.conferma) / 1000 / CONFERMA_S;
    if (kc >= 1) G.conferma = 0;
    else {
      c.save();
      c.globalAlpha = 1 - kc;
      c.lineWidth = Math.max(3, base * 0.012);
      c.strokeStyle = '#7dffb0'; c.shadowColor = '#7dffb0'; c.shadowBlur = base * 0.03;
      c.beginPath(); c.arc(cx, cy, base * (0.05 + 0.25 * kc), 0, 6.2832); c.stroke();
      c.restore();
      testo('ALLINEATA', cx, cy - base * 0.12, med, '#7dffb0', 1 - kc * kc);
    }
  }

  c.restore();
}

/* Bersaglio del rito: anelli concentrici e un arco che si riempie. */
function bersaglio(cx, cy, R, prog) {
  var c = c2;
  c.lineWidth = Math.max(2, R * 0.08);
  c.strokeStyle = 'rgba(125,255,176,.55)';
  c.beginPath(); c.arc(cx, cy, R, 0, 6.2832); c.stroke();
  c.beginPath(); c.arc(cx, cy, R * 0.45, 0, 6.2832); c.stroke();
  c.strokeStyle = '#7dffb0';
  c.shadowColor = '#7dffb0'; c.shadowBlur = R * 0.3;
  c.beginPath(); c.arc(cx, cy, R * 1.25, -Math.PI / 2, -Math.PI / 2 + prog * 6.2832); c.stroke();
  c.shadowBlur = 0;
}

/* Freccia: chevron lampeggianti accanto al centro della vista, dal lato verso
   cui girarsi. Piu' chevron = piu' angolo da girare; piu' veloce il lampeggio
   = nemico piu' vicino a colpire. Negli ultimi FRECCIA_URGENTE secondi prima
   del colpo diventa ROSSA, piu' grande e lampeggia a 6 Hz: e' un pericolo,
   non piu' un'indicazione. */
function freccia(cx, cy, larg, base, t) {
  var F = G.freccia;
  var pericolo = (F.tta !== undefined && F.tta <= FRECCIA_URGENTE);
  var urg = 1 - Math.max(0, Math.min(1, ((F.tta || 8) - 1.5) / 6.5));
  var hz = pericolo ? 6 : 2 + 2 * urg;
  if (Math.floor(t * hz * 2) % 2 === 1) return;       /* 50% acceso */
  var n = Math.abs(F.d) < 70 ? 1 : (Math.abs(F.d) < 120 ? 2 : 3);
  var s = base * (pericolo ? 0.085 : 0.06), passo = s * 0.8;
  var x0 = cx + F.lato * larg * 0.20;
  /* dalla cache come le scritte: il bagliore dei chevron costava a ogni
     fotogramma, e la freccia e' accesa per buona parte della partita */
  s = Math.round(s); passo = s * 0.8;
  var lato = F.lato;
  var lw = Math.max(3, s * (pericolo ? 0.34 : 0.28));
  var pad = Math.ceil(lw + s * 0.9);
  var larghezza = (n - 1) * passo + s * 0.9;
  var im = immagine('f|' + n + '|' + (pericolo ? 1 : 0) + '|' + lato + '|' + s,
                    Math.ceil(larghezza) + pad * 2, s * 2 + pad * 2, function (g) {
    g.lineWidth = lw;
    g.lineCap = 'round'; g.lineJoin = 'round';
    g.strokeStyle = pericolo ? '#ff1a1a' : '#ff6a3c';
    g.shadowColor = pericolo ? '#ff0000' : '#ff3a1a'; g.shadowBlur = s * (pericolo ? 0.9 : 0.6);
    for (var i = 0; i < n; i++) {
      var x = lato * (i * passo - (n - 1) * passo / 2);   /* centrati nell'immagine */
      g.beginPath();
      g.moveTo(x - lato * s * 0.45, -s);
      g.lineTo(x + lato * s * 0.45, 0);
      g.lineTo(x - lato * s * 0.45, s);
      g.stroke();
    }
  });
  copia(im, x0 + lato * (n - 1) * passo / 2, cy, 1);
}

/* --- per il quadrante di orientamento: azimut dei nemici vivi -------------- */
function azimutNemici() {
  if (G.stato !== 'gioco') return [];
  return G.nemici.map(function (n) { return n.az; });
}

/* --- init ------------------------------------------------------------------- */
function init(c) {
  ctx = c;
  LIV = window.GIOCO_LIVELLI;
  NEM = window.GIOCO_NEMICI;
  FX = window.GIOCO_FX;
  FX.init(ctx.scene);
  NEM.init();
  cv = ctx.canvas;
  c2 = cv.getContext('2d');

  if (window.GIOCO_AUDIO) GIOCO_AUDIO.init(ctx.cfg);
  SaberBLE.addEventListener('battle-ignited', onAccesa);
  /* con game_blast_roll_source = app i roll della spada non fanno l'onda */
  SaberBLE.addEventListener('battle-roll', function () { if (fonteRoll() === 'spada') onRoll(); });
  /* per la diagnosi dei roll: la spada ne ha contato uno (o ha acceso) */
  SaberBLE.addEventListener('battle-roll', function () { ultimoRollSpada = ora(); });
  SaberBLE.addEventListener('battle-ignited', function () { ultimoRollSpada = ora(); });
  SaberBLE.addEventListener('battle', onBattaglia);
  SaberBLE.onPacket(registraPacchetto);
}

/* ISTANTANEA del campo per la registrazione di sessione (record 'frame',
   campo gi), letta da rivedi.html per rivedere la partita. Compatta, perche'
   va in ogni fotogramma: posizioni in cm interi.
     n: [id, x, y, z, stato, scudo, aPortata]   stato: 0 avvicina, 1 attesa,
                                                 2 carica, 3 tiro, 4 morto
     c: [x, y, z, deviato]                       colpi dei tiratori
     g: [livello, vite, punti, energia, combo, statoGioco] */
var CODICE_STATO = { avvicina: 0, attesa: 1, carica: 2, tiro: 3, morto: 4 };
function cm(v) { return Math.round(v * 100); }
function istantanea() {
  if (G.stato === 'spento') return null;
  var n = [], c = [], i, k;
  for (i = 0; i < G.nemici.length; i++) {
    k = G.nemici[i];
    n.push([k.id || 0, cm(k.pos.x), cm(k.pos.y), cm(k.pos.z),
            CODICE_STATO[k.stato] !== undefined ? CODICE_STATO[k.stato] : 9,
            k.scudo ? 1 : 0, k.aPortata ? 1 : 0]);
  }
  for (i = 0; i < G.colpi.length; i++) {
    k = G.colpi[i];
    if (k.vivo === false) continue;
    c.push([cm(k.pos.x), cm(k.pos.y), cm(k.pos.z), k.deviato ? 1 : 0]);
  }
  return { n: n, c: c, g: [G.livello, G.vite, G.punti, Math.round(G.energia || 0), G.combo || 0, G.stato] };
}

window.GIOCO = {
  init: init, avvia: avvia, ferma: ferma, aggiorna: aggiorna, disegna: disegna,
  azimutNemici: azimutNemici,
  stato: function () { return G.stato; },
  /* per le prove: accesso diretto allo stato e agli aiuti */
  _G: function () { return G; },
  _nasci: function (rel, tipo) { return nasci(livelloCorrente(), rel, tipo); },
  /* per il replay: fn() -> {tipo, rel, r, h, fase} del prossimo nemico, o null */
  _nascitaForzata: function (fn) { nascitaForzata = fn || null; },
  /* per la registrazione di sessione (rivedi.html) */
  istantanea: istantanea,
  _vai: vai,
  _costanti: { CLASH_DPS: CLASH_DPS, FRECCIA_NASCONDI: FRECCIA_NASCONDI, FRECCIA_MOSTRA: FRECCIA_MOSTRA }
};

})();
