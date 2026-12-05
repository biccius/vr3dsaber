/* ==========================================================================
   replay_sessione.js - rigioca una sessione registrata con session_log=1.

     index.html?replay=logs/session_AAAAMMGG_HHMMSS.jsonl

   Cosa rientra, e da dove:
   - le notifiche IMU GREZZE (record "ble") entrano da SaberBLE._ble
     .iniettaIMU, lo stesso ingresso delle notifiche vere: decodifica,
     conteggio dei persi, fusione, calibrazione e gesto di ricentraggio
     girano sul codice reale;
   - gli eventi del telefono (record "ori") diventano DeviceOrientationEvent
     veri, assoluti o relativi come erano;
   - le azioni dell'utente si ricavano dagli stati registrati: CONNETTI,
     AVANTI o RICALIBRA, il tocco per entrare, INIZIA, l'uscita.

   Tutto a velocita' 1x: la calibrazione e il gesto di ricentraggio misurano
   il tempo con performance.now(), quindi un replay accelerato darebbe
   risultati diversi dall'originale.

   ATTESA DELL'APP (2026-09-28). Quando la registrazione dice che l'app e'
   passata a uno stato (calib_front, rotate_phone, live...) e l'app del
   replay non c'e' ancora arrivata, la linea del tempo si FERMA finche' non
   ci arriva, e intanto la spada resta ferma: si rimandano a ciclo gli ultimi
   0,5 s di notifiche registrate, con seq e t_us che avanzano. Le notifiche
   registrate successive vengono spostate dello stesso numero di seq e di
   microsecondi, cosi' lo stream non torna mai indietro. Prima non c'era:
   una sessione della simulazione chiude ogni passo nel primo istante
   possibile, e qualche millisecondo di ritardo dell'app bastava perche' i
   pacchetti passassero gia' alla posa dopo; la calibrazione vedeva la spada
   muoversi, ricominciava l'acquisizione e restava in calib_ground per
   sempre. Nel punto in cui la registrazione cambia passo la spada era ferma
   (e' la condizione per chiuderlo), quindi ripetere quei pacchetti non
   inventa niente. stato().pause dice quante attese ci sono state e quanto
   sono durate; un'attesa che scade e' una divergenza vera.

   Le stesse attese, piu' corte (ATTESA_GIOCO_MS), valgono per i
   RICENTRAGGI (gesto, doppio tap, riallineamento forzato: misurano una
   tenuta con performance.now(), come la calibrazione) e per gli STATI DEL
   GIOCO (rito, intro, gioco, ondata...). Per il gioco si contano le entrate
   in ogni stato: un'app gia' piu' avanti non conta come in ritardo.

   NEMICI. Il gioco li fa nascere a caso; qui nascono con tipo, direzione,
   distanza, altezza e fase dei 'gioco_nemico' registrati, nell'ordine
   (GIOCO._nascitaForzata). Senza, in una partita vera i fendenti
   registrati colpivano l'aria, arrivava un game over che non c'era stato e
   il resto del replay non valeva piu' niente. Le sessioni registrate prima
   del 2026-09-28 non hanno la fase: li' l'oscillazione resta casuale.

   SCHERMO (2026-09-29). La lama si configura in PIXEL
   (lightsaber_blade_length_px) e diventa metri secondo lo schermo: con 170 px
   era lunga 0,83 m sul telefono (891x411) e 0,38 m nella finestra del PC
   (822x884). Nel replay della partita del 2026-09-28 i fendenti restavano
   corti di 52 cm, il giocatore perdeva vite che non aveva perso e la partita
   finiva al livello 1. Qui la pagina legge le dimensioni REGISTRATE (meta e
   record 'resize'): innerWidth/innerHeight ridefiniti durante il replay e
   ripristinati alla fine. Il disegno a schermo esce deformato, i conti no.

   FOTOGRAMMI E PREDIZIONE (2026-09-29). La lama disegnata e' portata avanti
   fino a 50 ms oltre l'ultimo campione, e quanto avanti dipende dall'istante
   del fotogramma e dalla stima dell'orologio della spada (fusion.js,
   tCampione). Nel replay entrambi cambiano: sopra 300 dps la lama si
   scostava di circa 37 gradi, i colpi arrivavano qualche decimo prima o
   dopo e la partita divergeva. Le sessioni registrate da oggi hanno nei
   'frame' il campo pa (anticipo in ms): con quelle il gioco avanza SOLO sui
   fotogrammi registrati (quelli della pagina vengono ignorati) e ognuno
   rifa' la stessa predizione (S.tPredizione = tCampione + pa). Stessi dt,
   stessa lama, stesso gioco. Le sessioni piu' vecchie restano come prima.

   OROLOGIO. Con la scheda nascosta Chrome rallenta setInterval a circa uno
   al secondo e ferma requestAnimationFrame: le notifiche arrivavano a
   raffiche e la calibrazione misurava tempi sbagliati. Il passo del replay
   e i fotogrammi (quando rAF non gira) li scandisce un Worker, i cui timer
   non vengono rallentati, come in test/sim_battaglia.js.

   Il confronto: ad ogni record "frame" si misura l'angolo fra la lama
   disegnata ADESSO e quella disegnata nella registrazione. Con lo stesso
   codice deve restare vicino a zero; dopo una correzione dice di quanto e
   dove la correzione cambia quello che il giocatore ha visto.
   ========================================================================== */
const T = window.THREE, B = SaberBLE._ble;
const D = Math.PI / 180;

const R = {
  righe: [], i: 0, t0: 0, avvio: 0, durata: 0, timer: null, orologio: null,
  angolo: 0, statoRec: null, finito: false,
  scarto: { n: 0, somma: 0, max: 0, tMax: 0, ultimo: null },
  errori: 0, el: null,
  attesa: null, pause: [], spostaSeq: 0, spostaT: 0, ultimiBle: [],
  ricentriRec: 0, ricentriApp: 0, giocoRec: {}, giocoApp: {}, giocoUltimo: null,
  nascite: [], nascitePrese: 0
};

/* Stati dell'app nell'ordine in cui si attraversano. Un'attesa finisce
   quando l'app e' nello stato registrato o OLTRE; gli stati fuori elenco
   (disconnected, calib_scala, calib_termica) non si aspettano. */
const ORDINE = ['idle', 'scanning', 'connecting', 'calib_choice', 'calib_ground', 'calib_front',
                'calib_right', 'calib_up', 'rotate_phone', 'enter_vr', 'countdown', 'live'];
const ATTESA_MAX_MS = 20000;   /* stati di SaberBLE: oltre, si prosegue e si segna la divergenza */
const ATTESA_GIOCO_MS = 3000;  /* ricentraggi e stati del gioco */
const TENUTA_MS = 10;          /* una notifica ogni 10 ms durante l'attesa, 100 Hz */
const TENUTA_N = 50;           /* si ripetono le ultime 50 notifiche: 0,5 s */

function leggi(testo) {
  const righe = [];
  testo.split('\n').forEach((s, n) => {
    if (!s.trim()) return;
    try { righe.push(JSON.parse(s)); } catch (e) { R.errori++; console.warn('[replay] riga ' + (n + 1) + ' illeggibile'); }
  });
  righe.sort((a, b) => a.t - b.t);
  return righe;
}

function daHex(x) {
  const b = new Uint8Array(x.length / 2);
  for (let i = 0; i < b.length; i++) b[i] = parseInt(x.substr(i * 2, 2), 16);
  return b;
}

/* Notifica verso ble.js con seq e t_us spostati di quanto le attese hanno
   aggiunto. Record v2 da 52 byte: t_us a +28 (32 bit), seq a +32 (16 bit),
   come in protocol.js. Le v1 (senza coda) passano com'erano. */
function inietta(byte) {
  const b = byte.slice();
  const dv = new DataView(b.buffer);
  if ((R.spostaSeq || R.spostaT) && b.length >= 52 && b.length % 52 === 0) {
    for (let off = 0; off < b.length; off += 52) {
      dv.setUint32(off + 28, (dv.getUint32(off + 28, true) + R.spostaT) >>> 0, true);
      dv.setUint16(off + 32, (dv.getUint16(off + 32, true) + R.spostaSeq) & 0xFFFF, true);
    }
  }
  B.iniettaIMU(dv);
}

/* --- attesa dell'app -------------------------------------------------------- */
function raggiunto(s) {
  const b = ORDINE.indexOf(s);
  return b < 0 || ORDINE.indexOf(SaberBLE.stato()) >= b;
}

/* Ferma la linea del tempo finche' ok() non e' vera (al massimo maxMs). */
function aspetta(cosa, ok, maxMs) {
  if (ok()) return;
  const t = performance.now();
  R.attesa = { stato: cosa, ok: ok, max: maxMs, t0: t, ultimaTenuta: t, tenute: 0,
               a_s: (R.righe[R.i].t - R.t0) / 1000 };
}

/* Dimensioni dello schermo del telefono, lette dalla pagina al posto di
   quelle della finestra. */
let finestraOrig = null;
function schermoRegistrato(W, H) {
  if (!W || !H) return;
  if (!finestraOrig) {
    finestraOrig = {
      w: Object.getOwnPropertyDescriptor(window, 'innerWidth'),
      h: Object.getOwnPropertyDescriptor(window, 'innerHeight')
    };
  }
  if (R.W === W && R.H === H) return;
  R.W = W; R.H = H;
  Object.defineProperty(window, 'innerWidth', { get: () => R.W, configurable: true });
  Object.defineProperty(window, 'innerHeight', { get: () => R.H, configurable: true });
  resize();
}
function schermoVero() {
  if (!finestraOrig) return;
  if (finestraOrig.w) Object.defineProperty(window, 'innerWidth', finestraOrig.w); else delete window.innerWidth;
  if (finestraOrig.h) Object.defineProperty(window, 'innerHeight', finestraOrig.h); else delete window.innerHeight;
  finestraOrig = null; R.W = R.H = 0;
  resize();
}

/* Entrate dell'app negli stati del gioco, contate a ogni tic. */
function osservaGioco() {
  const g = window.GIOCO && GIOCO.stato();
  if (g && g !== R.giocoUltimo) { R.giocoUltimo = g; R.giocoApp[g] = (R.giocoApp[g] || 0) + 1; }
}

/* Spada ferma: la prossima delle ultime notifiche registrate, a ciclo, come
   se arrivasse adesso (seq +1, t_us +10 ms). */
function tieni() {
  const A = R.attesa, L = R.ultimiBle;
  if (!L.length) return;
  R.spostaSeq += 1;
  R.spostaT += TENUTA_MS * 1000;
  inietta(L[A.tenute % L.length]);
  A.tenute++;
}

function clic(sel, testo) {
  const els = [...document.querySelectorAll(sel)];
  const el = testo ? els.find(e => e.textContent.indexOf(testo) >= 0) : els[0];
  if (el) el.click();
  return !!el;
}

/* --- azioni dell'utente, ricavate dagli stati registrati ----------------- */
function statoRegistrato(s) {
  const ora = SaberBLE.stato();
  if ((s === 'scanning' || s === 'connecting') && ora === 'idle') clic('#sb-start-host button');
  if (ora === 'calib_choice') {
    if (s === 'calib_ground') clic('#sb-modal button', 'RICALIBRA');
    if (s === 'rotate_phone') clic('#sb-modal button', 'AVANTI');
  }
  if (s === 'countdown') clic('.sb-popup-tap');
  R.statoRec = s;
  aspetta(s, () => raggiunto(s), ATTESA_MAX_MS);
}

function evento(r) {
  switch (r.e) {
    case 'state': statoRegistrato(r.stato); break;
    /* il re-zero del countdown lo aspetta gia' lo stato 'live' */
    case 'recentered':
      /* Con i fotogrammi registrati il gesto usa gli stessi pacchetti e gli
         stessi fotogrammi di allora e arriva da solo: aspettarlo faceva solo
         danni (le notifiche ripetute durante l'attesa aggiungevano secondi
         di spada ferma e gesti in piu', 12 invece di 9). */
      if (r.fonte === 'rezero' || R.frameReg) break;
      R.ricentriRec++;
      aspetta('ricentro ' + r.fonte, () => R.ricentriApp >= R.ricentriRec, ATTESA_GIOCO_MS);
      break;
    case 'gioco_stato': {
      const g = r.stato;
      R.giocoRec[g] = (R.giocoRec[g] || 0) + 1;
      const n = R.giocoRec[g];
      osservaGioco();
      /* Con i fotogrammi registrati NO: il cambio di stato e' scritto DENTRO
         un fotogramma, prima del suo record 'frame'. Aspettarlo fermava la
         linea del tempo, quindi anche i fotogrammi, quindi il gioco: blocco
         di 3 s, con le notifiche ripetute che intanto sporcavano la fusione. */
      if (!R.frameReg) aspetta('gioco ' + g, () => (R.giocoApp[g] || 0) >= n, ATTESA_GIOCO_MS);
      break;
    }
    case 'entra_vr':
      /* Entrata con INIZIA, senza spada. Con la spada ci pensa il tocco. */
      if (!S.inVR && SaberBLE.stato() === 'idle') clic('#go');
      break;
    case 'esci_vr': if (S.inVR) clic('#bLogout'); break;
    case 'resize': R.angolo = r.angolo; S.scrAngle = r.angolo; schermoRegistrato(r.W, r.H); break;
    /* Config cambiata durante la sessione (REFRESH, poll, GUI): si rimette
       quella di allora, sempre senza registrare e senza poll. */
    case 'config':
      if (r.cfg) applyConfig(Object.assign({}, r.cfg, { session_log: 0, refresh_poll_sec: 0 }));
      break;
  }
}

/* --- confronto con quello che si vedeva ---------------------------------- */
function confronta(r) {
  if (R.frameReg) {
    /* il fotogramma registrato, adesso, con la predizione di allora: e'
       l'unico che fa avanzare il gioco (vedi FOTOGRAMMI E PREDIZIONE) */
    /* L'istante REGISTRATO del fotogramma, sull'orologio del replay, non
       quello in cui il replay ci arriva: con un ritardo del ciclo due
       fotogrammi finivano quasi insieme, il salto dopo superava i 100 ms che
       il gioco taglia (game.js) e il tempo di gioco restava indietro (visto:
       intro di 3 s finita 442 ms tardi). */
    const t = R.avvio + (r.t - R.t0);
    S.tPredizione = typeof r.pa === 'number' ? SaberBLE._fusion.stato.tCampione + r.pa : 0;
    R.daReplay = true;
    try { fotogramma(t); } finally { R.daReplay = false; S.tPredizione = 0; }
    misura(r);
    return;
  }
  if (document.hidden) fotogramma(performance.now());   /* senza rAF (scheda nascosta) il fotogramma lo si fa qui */
  /* Si ricalcolano testa e spada ADESSO, con tutto quello che e' entrato fino
     a questo record: l'ultimo fotogramma di rAF puo' precedere di qualche ms
     l'ultimo pacchetto iniettato, e un cambio di posa brusco diventava uno
     scarto finto (visto: 180 gradi su un salto ore 3 -> ore 9 simulato). */
  /* Con nowMs, come nel fotogramma registrato: la lama che si vedeva era
     PREDETTA all'istante del fotogramma (getQuaternionAdesso). Senza, si
     confrontava la lama predetta di allora con quella non predetta di
     adesso, e in una partita vera ogni fendente dava gradi di scarto finti
     (2-9 gradi di media, picchi di 50), mentre la simulazione, a spada
     ferma, dava zero. */
  if (S.inVR) { const t = performance.now(); updateHead(t / 1000); aggiornaSpada(t); }
  misura(r);
}

function misura(r) {
  if (!r.viva || !SaberBLE.isLive() || !r.lama) return;
  const allora = new T.Vector3(r.lama[0], r.lama[1], r.lama[2]);
  const adesso = new T.Vector3(0, 1, 0).applyQuaternion(saber.quaternion);
  const g = allora.angleTo(adesso) / D;
  const s = R.scarto;
  s.n++; s.somma += g; s.ultimo = g;
  if (g > s.max) { s.max = g; s.tMax = (r.t - R.t0) / 1000; }
}

function esegui(r) {
  switch (r.k) {
    case 'ble': {
      const b = daHex(r.x);
      R.ultimiBle.push(b);
      if (R.ultimiBle.length > TENUTA_N) R.ultimiBle.shift();
      inietta(b);
      break;
    }
    case 'ori': {
      const tipo = r.abs ? 'deviceorientationabsolute' : 'deviceorientation';
      window.dispatchEvent(new DeviceOrientationEvent(tipo,
        { alpha: r.a, beta: r.b, gamma: r.g, absolute: !!r.abs }));
      break;
    }
    case 'evt': evento(r); break;
    case 'frame':
      if (typeof r.o === 'number') { R.angolo = r.o; S.scrAngle = r.o; }
      confronta(r);
      break;
  }
}

function passo() {
  if (R.finito) return;
  const ora = performance.now();
  osservaGioco();
  if (R.attesa) {
    const A = R.attesa;
    const ok = A.ok();
    if (!ok && ora - A.t0 <= A.max) {
      /* niente raffiche: se il passo e' arrivato tardi, si recupera fino a
         10 notifiche, non tutte quelle perse */
      for (let k = 0; k < 10 && ora - A.ultimaTenuta >= TENUTA_MS; k++) {
        tieni();
        A.ultimaTenuta += TENUTA_MS;
      }
      mostra(A.t0 - R.avvio);
      return;
    }
    const ms = ora - A.t0;
    R.avvio += ms;                      /* la registrazione riparte da dove era */
    R.pause.push({ stato: A.stato, a_s: +A.a_s.toFixed(2), ms: Math.round(ms), ok: ok });
    if (!ok) console.warn('[replay] ' + A.stato + ' non raggiunto in ' + A.max + ' ms (app in ' +
                          SaberBLE.stato() + ', gioco ' + (window.GIOCO && GIOCO.stato()) +
                          '): si prosegue, da qui il replay puo\' divergere');
    R.attesa = null;
  }
  const trascorso = ora - R.avvio;
  while (!R.attesa && R.i < R.righe.length && R.righe[R.i].t - R.t0 <= trascorso) {
    try { esegui(R.righe[R.i]); } catch (e) { R.errori++; console.warn('[replay] ' + e); }
    R.i++;
  }
  mostra(trascorso);
  if (!R.attesa && R.i >= R.righe.length) ferma('fine');
}

/* Passo del replay ogni 4 ms e fotogrammi a 60 Hz quando rAF e' fermo. */
let ultimoRaf = 0, ultimoFrame = 0;
(function battito() { ultimoRaf = performance.now(); requestAnimationFrame(battito); })();
function avviaOrologio() {
  const tic = () => {
    passo();
    const t = performance.now();
    if (!R.finito && t - ultimoRaf > 100 && t - ultimoFrame >= 16) { ultimoFrame = t; fotogramma(t); }
  };
  try {
    const w = new Worker(URL.createObjectURL(new Blob(
      ['setInterval(function(){postMessage(0)},4)'], { type: 'text/javascript' })));
    w.onmessage = tic;
    R.orologio = w;
  } catch (e) {
    console.warn('[replay] Worker non disponibile (' + e + '): orologio normale, rallentato a scheda nascosta');
    R.timer = setInterval(tic, 4);
  }
}

/* --- pannello ------------------------------------------------------------- */
function pannello() {
  const el = document.createElement('div');
  el.id = 'replay-pannello';
  el.style.cssText = 'position:fixed;z-index:60;left:50%;bottom:8px;transform:translateX(-50%);' +
    'font:11px/1.4 ui-monospace,Consolas,monospace;color:#ffd9b0;background:rgba(20,10,0,.8);' +
    'border:1px solid #ffb46b;border-radius:4px;padding:4px 8px;white-space:pre;display:flex;gap:10px;align-items:center';
  el.innerHTML = '<span></span><button style="font:inherit;color:inherit;background:none;border:1px solid #ffb46b;border-radius:3px;cursor:pointer">STOP</button>';
  el.querySelector('button').addEventListener('click', () => ferma('stop'));
  document.body.appendChild(el);
  return el;
}

function mostra(trascorso) {
  const s = R.scarto;
  R.el.firstChild.textContent =
    'REPLAY ' + (trascorso / 1000).toFixed(1) + ' / ' + (R.durata / 1000).toFixed(1) + ' s' +
    '   stato ' + SaberBLE.stato() + ' (reg. ' + (R.statoRec || '-') + ')' +
    (R.attesa ? '   ATTENDO ' + R.attesa.stato : '') +
    (s.n ? '   scarto lama ' + s.ultimo.toFixed(1) + ' gradi, medio ' + (s.somma / s.n).toFixed(1) +
           ', max ' + s.max.toFixed(1) + ' a ' + s.tMax.toFixed(1) + ' s' : '') +
    (R.finito ? '   FINITO' : '');
}

function ferma(motivo) {
  if (R.timer) { clearInterval(R.timer); R.timer = null; }
  if (R.orologio) { R.orologio.terminate(); R.orologio = null; }
  if (R.fotoVero) { window.fotogramma = R.fotoVero; R.fotoVero = null; }
  if (window.GIOCO && GIOCO._nascitaForzata) GIOCO._nascitaForzata(null);
  schermoVero();
  R.finito = true;
  mostra(performance.now() - R.avvio);
  console.log('[replay] ' + motivo + ': ' + JSON.stringify(stato()));
}

function stato() {
  const s = R.scarto;
  return {
    record: R.righe.length, eseguiti: R.i, errori: R.errori, finito: R.finito,
    stato_app: SaberBLE.stato(), stato_registrato: R.statoRec,
    scarto_medio_gradi: s.n ? +(s.somma / s.n).toFixed(2) : null,
    scarto_max_gradi: +s.max.toFixed(2), scarto_max_a_s: +s.tMax.toFixed(2), fotogrammi_confrontati: s.n,
    pause: R.pause.length, pausa_totale_ms: R.pause.reduce((a, x) => a + x.ms, 0),
    pause_scadute: R.pause.filter(x => !x.ok).map(x => x.stato + ' a ' + x.a_s + ' s'),
    nemici_registrati: R.nascite.length, nemici_rifatti: R.nascitePrese,
    fotogrammi_registrati: !!R.frameReg
  };
}

/* --- avvio ---------------------------------------------------------------- */
async function avvia(url) {
  /* Rilanciabile senza ricaricare: prima si ferma e si azzera il precedente,
     e l'APP torna a idle. Senza, al secondo giro la spada era ancora 'live':
     niente connessione ne' calibrazione, ogni stato gia' "raggiunto", e un
     replay che sembrava perfetto senza aver rifatto niente. */
  if (R.orologio || R.timer) ferma('riavvio');
  if (R.el) { R.el.remove(); R.el = null; }
  if (SaberBLE.stato() !== 'idle') {
    if (S.inVR) esciVR(); else SaberBLE.disconnect();
    const t = performance.now();
    while (SaberBLE.stato() !== 'idle' && performance.now() - t < 5000) await new Promise(r => setTimeout(r, 50));
    if (SaberBLE.stato() !== 'idle') throw new Error('app non tornata a idle (' + SaberBLE.stato() + ')');
  }
  Object.assign(R, { righe: [], i: 0, finito: false, errori: 0, statoRec: null,
                     scarto: { n: 0, somma: 0, max: 0, tMax: 0, ultimo: null },
                     attesa: null, pause: [], spostaSeq: 0, spostaT: 0, ultimiBle: [],
                     ricentriRec: 0, ricentriApp: 0, giocoRec: {}, giocoApp: {}, giocoUltimo: null,
                     nascite: [], nascitePrese: 0 });
  /* vr3dsaber_web: "idb:<sid>" e' una registrazione fatta sul telefono (o un
     file importato) che sta in IndexedDB; il resto e' un url come prima. */
  const testo = url.indexOf('idb:') === 0
    ? await WebStore.testo(url.slice(4))
    : await fetch(url + (url.indexOf('?') < 0 ? '?' : '&') + 't=' + Date.now(), { cache: 'no-store' })
      .then(r => { if (!r.ok) throw new Error(url + ': HTTP ' + r.status); return r.text(); });
  R.righe = leggi(testo);
  if (!R.righe.length) throw new Error('sessione vuota');
  const meta = R.righe.find(r => r.k === 'meta') || {};

  /* La config dell'epoca, non quella di adesso: con soglie diverse la
     calibrazione potrebbe chiudersi in un altro istante. La registrazione
     resta spenta, e il poll anche: una rilettura a meta' la sovrascriverebbe. */
  if (S.pollT) { clearInterval(S.pollT); S.pollT = null; }
  if (meta.cfg) applyConfig(Object.assign({}, S.cfg, meta.cfg, { session_log: 0, refresh_poll_sec: 0 }));

  /* L'angolo dello schermo del telefono: sul PC vale 0, e con quello
     sbagliato gli stessi alpha/beta/gamma darebbero un'altra testa. */
  R.angolo = (meta.schermo && meta.schermo.angolo) || 0;
  window.aggiornaAngoloSchermo = function () { S.scrAngle = R.angolo; };
  S.scrAngle = R.angolo;
  if (meta.schermo) schermoRegistrato(meta.schermo.W, meta.schermo.H);

  /* BLE finto: solo il trasporto. Id nuovo ogni volta, cosi' nessuna
     calibrazione salvata sul PC si intromette; se nella sessione si era
     scelto AVANTI, si salva per questo id quella che si usava allora. */
  const id = 'REPLAY' + Date.now();
  const dev = { id: id, name: 'replay-' + id };
  const cal = R.righe.find(r => r.k === 'evt' && r.e === 'calibrated');
  if (cal && cal.fonte === 'salvata' && cal.cal) SaberBLE._calib.salva(dev, Object.assign({}, cal.cal));
  B.supportato = () => true;
  B.contestoSicuro = () => true;
  B.requestDevice = () => Promise.resolve(dev);
  B.connect = () => Promise.resolve();
  B.disconnect = () => {};
  B.sendCommand = () => Promise.resolve();

  /* Ricentraggi dell'app (non il re-zero), per le attese; un ascoltatore
     per istanza del modulo, anche se avvia() si rilancia. */
  if (!R.ascolta) {
    R.ascolta = true;
    SaberBLE.addEventListener('recentered', (e) => { if (e.detail.fonte !== 'rezero') R.ricentriApp++; });
  }

  /* Nemici registrati, nell'ordine in cui sono nati. */
  R.nascite = R.righe.filter(r => r.k === 'evt' && r.e === 'gioco_nemico' && typeof r.rel === 'number')
    .map(r => ({ tipo: r.tipo, rel: r.rel, r: r.r, h: r.h, fase: r.fase }));
  if (window.GIOCO && GIOCO._nascitaForzata) {
    GIOCO._nascitaForzata(() => R.nascitePrese < R.nascite.length ? R.nascite[R.nascitePrese++] : null);
  }

  R.t0 = R.righe[0].t;
  R.durata = R.righe[R.righe.length - 1].t - R.t0;
  R.el = pannello();
  /* Sessione con l'anticipo della predizione: solo fotogrammi registrati. */
  R.frameReg = R.righe.some(r => r.k === 'frame' && typeof r.pa === 'number');
  if (R.frameReg && !R.fotoVero) {
    R.fotoVero = window.fotogramma;
    const vero = R.fotoVero;
    window.fotogramma = function () { if (R.daReplay) return vero.apply(this, arguments); };
  }

  R.avvio = performance.now();
  avviaOrologio();
  console.log('[replay] ' + R.righe.length + ' record, ' + (R.durata / 1000).toFixed(1) + ' s' +
              (R.errori ? ', ' + R.errori + ' righe illeggibili' : ''));
}

window.REPLAY = { avvia, ferma, stato, R };
