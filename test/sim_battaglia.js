/* ==========================================================================
   sim_battaglia.js - prova della modalita' battaglia e del gioco con una
   spada e un firmware SIMULATI.

     await import('./test/sim_battaglia.js?t=' + Date.now());
     const r = await BATT.tutto();       // oppure i singoli passi, vedi in fondo

   Sopra sim_orientamento.js (spada e telefono finti, pacchetti BLE veri da
   52 byte) aggiunge un FIRMWARE finto: intercetta i comandi che la pagina
   manda con SaberBLE._ble.sendCommand e si comporta come statemachine.cpp -
   'battle on' accettato solo da WAIT, 'led' solo a lama spenta, 'arm' e poi
   un roll che accende, contatore dei roll nei flag, 'off' con la coda dello
   spegnimento durante la quale la spada e' ancora in battaglia. Lo stato
   torna alla pagina SOLO attraverso i flag del pacchetto, come quella vera.
   ========================================================================== */
await import('./sim_orientamento.js?t=' + Date.now());

const B = SaberBLE._ble, F = SaberBLE._fusion;

/* OROLOGIO DELLA PROVA. Con il pannello del browser nascosto Chrome rallenta
   i timer della pagina a circa uno al secondo e ferma requestAnimationFrame:
   la spada simulata manderebbe un pacchetto al secondo e un fendente
   arriverebbe senza velocita'. I timer di un Worker non vengono rallentati:
   e' lui a scandire pacchetti (100 Hz), fotogrammi (60 Hz, solo a scheda
   nascosta: visibile ci pensa rAF) e le attese di questa prova. */
const attese = [];
let ultimoFrame = 0, ultimoPkt = 0, ultimoRaf = 0;
/* Il pannello puo' anche dirsi 'visible' e avere rAF fermo: si guarda se
   rAF gira davvero, non document.hidden. */
(function battito() { ultimoRaf = performance.now(); requestAnimationFrame(battito); })();
const orologio = new Worker(URL.createObjectURL(new Blob(
  ['setInterval(function(){postMessage(0)},5)'], { type: 'text/javascript' })));
orologio.onmessage = () => {
  const t = performance.now();
  if (SaberBLE.stato() !== 'idle' && t - ultimoPkt >= 10) { ultimoPkt = t; B.iniettaIMU(SIM.pacchetto()); }
  if ((document.hidden || t - ultimoRaf > 100) && t - ultimoFrame >= 16) { ultimoFrame = t; fotogramma(t); }
  for (let i = attese.length - 1; i >= 0; i--) {
    if (t >= attese[i].t) { const r = attese[i].r; attese.splice(i, 1); r(); }
  }
};
const pausa = ms => new Promise(r => attese.push({ t: performance.now() + ms, r }));
/* SIM.run() usa le sue attese con setTimeout: le si rimpiazza con queste. */
SIM.pausa = pausa;

const FW = {
  stato: 'WAIT', on: false, armata: false, accesa: false, roll: 0,
  hs: 1, hb: 1, led: null, cmd: [], errori: [], temp: 31.5
};

function flags() {
  if (!FW.on) return 0;
  return 0x2 | (FW.armata ? 0x4 : 0) | (FW.accesa ? 0x8 : 0) | ((FW.roll & 15) << 8);
}

function esegui(txt) {
  const p = txt.trim().split(/\s+/);
  FW.cmd.push({ t: Math.round(performance.now()), txt: txt });
  if (p[0] === 'temp') {
    /* come commandregistration.cpp: la risposta arriva sulla RESP */
    const riga = '[TEMP] IMU die: ' + FW.temp.toFixed(1) + ' C\n';
    B.iniettaResp(new DataView(new TextEncoder().encode(riga).buffer));
    return;
  }
  if (p[0] !== 'battle') return;
  const sub = p[1];
  if (sub === 'on') {
    if (FW.on) return FW.errori.push('gia\' in battaglia');
    if (FW.stato !== 'WAIT') return FW.errori.push('on rifiutato da ' + FW.stato);
    FW.on = true; FW.stato = 'BATTLE'; FW.armata = false; FW.accesa = false;
    FW.hs = parseFloat(p[2]); FW.hb = parseFloat(p[3]);
  } else if (sub === 'arm') {
    if (!FW.on || FW.accesa) return FW.errori.push('arm rifiutato');
    FW.armata = true; FW.led = null;
  } else if (sub === 'led') {
    if (!FW.on || FW.accesa) return FW.errori.push('led rifiutato');
    FW.led = p.slice(2).join(' ');
  } else if (sub === 'ignite') {
    accendi();
  } else if (sub === 'off') {
    if (!FW.on) return;
    const eraAccesa = FW.accesa;
    FW.armata = false; FW.accesa = false; FW.led = null;
    /* Come battleExit(): con la lama accesa lo stato resta BLE_BATTLE finche'
       non finisce il wav di spegnimento, poi INIT, poi WAIT. Mai accesa:
       dritta in WAIT. */
    if (!eraAccesa) { FW.on = false; FW.stato = 'WAIT'; return; }
    /* battleExiting: nei flag e' gia' fuori, e rifiuta tutto finche' il
       wav di spegnimento non e' finito */
    FW.on = false; FW.stato = 'USCITA';
    setTimeout(() => { FW.stato = 'INIT'; }, 800);
    setTimeout(() => { FW.stato = 'WAIT'; }, 1100);
  }
}

function accendi() { if (FW.on && !FW.accesa) { FW.accesa = true; FW.armata = false; FW.led = null; } }

/* Un roll della spada vera, in qualunque verso. */
function roll() {
  if (!FW.on) return 'ignorato (WAIT)';
  if (FW.accesa) { FW.roll = (FW.roll + 1) & 15; return 'roll#' + FW.roll; }
  if (FW.armata) { accendi(); return 'acceso'; }
  return 'ignorato (non armata)';
}

function installa() {
  /* Una scrittura BLE vera torna dopo qualche millisecondo, e ble.js aspetta
     120 ms fra un comando e l'altro: qui basta non essere sincroni. */
  B.sendCommand = (txt) => new Promise(r => setTimeout(() => { esegui(txt); r(); }, 15));
  SIM.sim.flags = flags;
  /* Gli stati del gioco nell'ordine in cui sono passati. */
  FW.stati = [];
  (async function osserva() {
    for (;;) { const s = GIOCO.stato(); if (FW.stati[FW.stati.length - 1] !== s) FW.stati.push(s); await pausa(20); }
  })();
}

async function aspetta(cond, maxMs, cosa) {
  const t0 = performance.now();
  while (!cond()) {
    if (performance.now() - t0 > maxMs) throw new Error('timeout: ' + cosa);
    await pausa(40);
  }
}

/* --- 1. calibrazione con colori, prep e countdown ------------------------ */
async function calibrazione() {
  installa();
  /* test scala e prova termica spenti qui, qualunque cosa dica config.txt:
     hanno le loro prove (scala, termica) */
  applyConfig(Object.assign({}, S.cfg, { lightsaber_calib_ground_prep_sec: 2, game_enabled: 1,
                                         lightsaber_thermal_test: 0, lightsaber_gyro_scale_test: 0 }));
  const t0 = performance.now();
  /* Durante la prep la spada e' ancora in mano: non deve partire la misura. */
  const prepVista = { fase: null };
  const guarda = setInterval(() => {
    const st = SaberBLE._calib.stato();
    if (st && st.step && st.step.fase === 'prep' && prepVista.fase === null) prepVista.fase = 'prep';
  }, 30);
  /* Allo scadere del countdown la spada va tenuta DAVANTI, orizzontale:
     SIM.run() la mette verticale subito dopo il tocco, qui la si abbassa
     appena parte il countdown (re-zero sulla lama, non sull'impugnatura). */
  const davanti = (async () => {
    await aspetta(() => SaberBLE.stato() === 'countdown', 30000, 'countdown');
    await pausa(150);
    SIM.sim.posa = SIM.posaSpada(0, 0);
    SIM.sim.tremore = 1.5;              /* in mano: altrimenti "appoggiata" */
  })();
  await SIM.run();
  await davanti;
  SIM.sim.tremore = 0;
  clearInterval(guarda);
  /* Da qui i pacchetti li manda solo l'orologio del worker. */
  clearInterval(SIM.sim.timer);
  const led = FW.cmd.filter(c => /battle (on|led)/.test(c.txt)).map(c => ({ t: c.t - Math.round(t0), txt: c.txt }));
  return { prepVista: prepVista.fase, fw: { on: FW.on, stato: FW.stato }, comandi: led, errori: FW.errori.slice(),
           rezeroCountdown: SaberBLE.riferimentoCountdown() };
}

/* --- 2. READY? -> ROLL TO START -> accensione -> rito ---------------------- */
async function partenza() {
  await aspetta(() => GIOCO.stato() === 'ready' || GIOCO.stato() === 'roll', 3000, 'ready');
  const ready = FW.stati.slice();
  await aspetta(() => GIOCO.stato() === 'roll', 4000, 'roll');
  await aspetta(() => FW.armata, 4000, 'spada armata');
  const lamaPrima = S.lamaExt;
  const r = roll();
  await aspetta(() => GIOCO.stato() === 'accensione' || GIOCO.stato() === 'rito', 2000, 'accensione');
  const acc = GIOCO.stato();
  await pausa(200);
  const lamaMeta = S.lamaExt;
  const scint = GIOCO_FX.contaAttivi().scintille;
  await aspetta(() => GIOCO.stato() === 'rito', 2000, 'rito');
  return { ready, lamaPrima, roll: r, statoDopoRoll: acc, lamaDopo200ms: +lamaMeta.toFixed(2),
           scintilleVive: scint, lamaFinale: S.lamaExt };
}

/* --- 3. rito --------------------------------------------------------------
   A. deriva piccola (20 gradi), lama davanti: si chiude in 1 s.
   B. la lama A RIPOSO SUL FIANCO (105 gradi, il caso visto sulla spada
      vera): non deve chiudersi in 1 s, ma solo dopo 5 s di tenuta.
   C. deriva grande vera (150 gradi) con la lama davanti: stessa via d'uscita,
      5 s, e l'avanti torna giusto. */
async function tempoRito(posa) {
  GIOCO._vai('rito');
  SIM.sim.posa = posa;
  const t0 = performance.now();
  let lungaVista = false, motivo = '';
  await aspetta(() => {
    const R = GIOCO._G().rito;
    if (R.lunga) { lungaVista = true; motivo = R.motivo; }
    return GIOCO.stato() !== 'rito';
  }, 9000, 'fine rito');
  return { s: +((performance.now() - t0) / 1000).toFixed(1), lunga: lungaVista, motivo };
}

async function rito() {
  SIM.inviaTesta(SIM.testa(0, 0));
  SIM.sim.gx = SIM.sim.gz = 0; SIM.sim.gyro = 0;
  const out = { riferimento: GIOCO._G().riferimentoOk };
  /* A */
  SIM.sim.posa = SIM.posaSpada(0, 0);
  await aspetta(() => GIOCO.stato() === 'intro', 5000, 'primo rito');   /* quello della partenza */
  F.ruotaAvanti(-20);
  await pausa(100);
  out.A_prima = +azimutLamaVista().toFixed(1);
  out.A = await tempoRito(SIM.posaSpada(0, 0));
  out.A_dopo = +azimutLamaVista().toFixed(1);
  /* B */
  out.B = await tempoRito(SIM.posaSpada(105, 5));
  /* C: ora l'avanti e' sul fianco, la lama davanti risulta a -105: 5 s */
  out.C = await tempoRito(SIM.posaSpada(0, 0));
  await pausa(50);
  out.C_dopo = +azimutLamaVista().toFixed(1);
  await aspetta(() => GIOCO.stato() === 'gioco', 5000, 'gioco');
  return out;
}

/* --- 3b. il gesto a 3 s della pagina non deve scattare in partita --------- */
async function gesto() {
  applyConfig(Object.assign({}, S.cfg, { lightsaber_recenter_hold_sec: 3 }));
  let n = 0;
  const conta = e => { if (e.detail.fonte === 'gesto') n++; };
  SaberBLE.addEventListener('recentered', conta);
  GIOCO._G().prossimaNascita = 1e9;
  /* Testa abbassata: il gesto dell'orizzonte del gioco (voluto) non scatta,
     e si vede solo se quello a 3 s della pagina e' davvero spento. */
  SIM.inviaTesta(SIM.testa(0, -30));
  SIM.sim.posa = SIM.posaSpada(10, 0);
  await pausa(4500);
  SIM.inviaTesta(SIM.testa(0, 0));
  SaberBLE.removeEventListener('recentered', conta);
  applyConfig(Object.assign({}, S.cfg, { lightsaber_recenter_hold_sec: 0 }));
  return { stato: GIOCO.stato(), ricentraggiDaGesto: n };
}

/* --- 4. colpo pieno e sfioramento ------------------------------------------ */
function nemicoDavanti(rel, tipo) {
  const G = GIOCO._G();
  const n = GIOCO._nasci(rel || 0, tipo || 'base');
  /* fermo dove i nemici si fermano a caricare, all'altezza del perno */
  n.r = GIOCO_NEMICI.attacco() + 0.05; n.h = -0.09; n.v = 0;
  n.aggiornaPosa(0);
  return n;
}

async function fendente(dps, daYaw, aYaw) {
  const passi = 12;
  for (let i = 0; i <= passi; i++) {
    /* Il giroscopio deve girare nel verso del movimento, come su una spada
       vera: la lama si disegna anche PREDETTA con quella velocita'. Lama
       orizzontale: verso destra = orario visto dall'alto = gz negativo. */
    SIM.sim.gx = 0; SIM.sim.gz = aYaw > daYaw ? -dps : dps;
    SIM.sim.posa = SIM.posaSpada(daYaw + (aYaw - daYaw) * i / passi, 0);
    /* Con la scheda in secondo piano il timer dei pacchetti viene rallentato
       dal browser: il pacchetto di questo istante lo si inietta qui. */
    B.iniettaIMU(SIM.pacchetto());
    await pausa(20);
    fotogramma(performance.now());
  }
  SIM.sim.gz = 0;
}

async function colpi() {
  await aspetta(() => GIOCO.stato() === 'gioco', 5000, 'gioco');
  const G = GIOCO._G();
  /* Niente nascite spontanee durante la prova. */
  G.prossimaNascita = 1e9;
  SIM.inviaTesta(SIM.testa(0, 0));
  const out = {};

  FW.cmd.length = 0;
  let n = nemicoDavanti(0, 'base');
  await fendente(800, -45, 45);
  out.pieno = { distrutto: G.nemici.indexOf(n) < 0, comandi: FW.cmd.map(c => c.txt), punti: G.punti };

  await pausa(150);
  FW.cmd.length = 0;
  n = nemicoDavanti(0, 'base');
  await fendente(150, -45, 45);
  out.sfiorato = { distrutto: G.nemici.indexOf(n) < 0, comandi: FW.cmd.map(c => c.txt), punti: G.punti };

  /* lama fuori dal campo prima che nasca: e' da li' che parte il fendente */
  SIM.sim.posa = SIM.posaSpada(-60, 0);
  await pausa(150);
  FW.cmd.length = 0;
  n = nemicoDavanti(0, 'corazzato');
  await fendente(150, -45, 45);
  const scudoVia = !n.scudo && G.nemici.indexOf(n) >= 0;
  await pausa(150);
  await fendente(900, 45, -45);
  out.corazzato = { scudoTolto: scudoVia, distruttoDopoPieno: G.nemici.indexOf(n) < 0, comandi: FW.cmd.map(c => c.txt) };

  /* lama ferma lontana: nessun colpo. Prima si alza la lama e si aspetta
     che sia ferma: alzandola dopo, la lama disegnata attraversava il nemico
     con il fendente di un attimo prima ancora nel buffer (colpo legittimo). */
  SIM.sim.posa = SIM.posaSpada(0, 80);
  await pausa(400);
  FW.cmd.length = 0;
  n = nemicoDavanti(0, 'base');
  for (let i = 0; i < 10; i++) { await pausa(20); fotogramma(performance.now()); }
  out.lamaLontana = { vivo: G.nemici.indexOf(n) >= 0, comandi: FW.cmd.length };
  G.nemici.slice().forEach(() => {});
  return out;
}

/* --- 5. onda d'urto: parametro a 1 e a 0 ------------------------------------- */
async function onda() {
  const G = GIOCO._G();
  const out = {};
  for (const abil of [1, 0]) {
    applyConfig(Object.assign({}, S.cfg, { game_blast_enabled: abil, game_blast_kills: 5 }));
    /* campo con 4 nemici a distanze diverse */
    [0, 60, -90, 170].forEach((rel, i) => { const n = GIOCO._nasci(rel, 'base'); n.r = 2 + i; n.v = 0; n.aggiornaPosa(0); });
    const prima = G.nemici.length;
    G.energia = 5;
    FW.cmd.length = 0;
    const r = roll();
    await pausa(1600);
    out['blast_enabled=' + abil] = {
      roll: r, nemiciPrima: prima, nemiciDopo: G.nemici.length,
      comandi: FW.cmd.map(c => c.txt), energiaDopo: G.energia
    };
    G.nemici.slice().forEach(n => { n.rimuovi(S.scn ? scene : scene); });
    G.nemici.length = 0;
  }
  applyConfig(Object.assign({}, S.cfg, { game_blast_enabled: 1, game_blast_kills: 12 }));
  return out;
}

/* --- 6. freccia di rotazione -------------------------------------------------- */
async function giraTesta(yaw) {
  SIM.inviaTesta(SIM.testa(yaw, 0));
  await pausa(30);
  fotogramma(performance.now());
  const f = GIOCO._G().freccia;
  return { testa: yaw, visibile: f.visibile, lato: f.lato, d: +f.d.toFixed(0) };
}

async function freccia() {
  const G = GIOCO._G();
  const out = {};
  SIM.sim.posa = SIM.posaSpada(0, 80);   /* lama in alto: non tocca niente */

  /* livello 1: mai */
  G.livello = 1;
  let n = GIOCO._nasci(90, 'base'); n.v = 0;
  out.livello1 = [await giraTesta(0), await giraTesta(40)];
  n.rimuovi(scene); G.nemici.splice(G.nemici.indexOf(n), 1);

  /* livello 2: nemico a +90 (ore 3) */
  G.livello = 2;
  n = GIOCO._nasci(90, 'base'); n.v = 0;
  const seq = [0, 20, 70, 60, 58, 50, 45, 0];
  const passi = [];
  for (const y of seq) { passi.push(await giraTesta(y)); await pausa(G.freccia.visibile ? 0 : 20); }
  out.livello2 = passi;
  n.rimuovi(scene); G.nemici.splice(G.nemici.indexOf(n), 1);

  /* nemico alle spalle, testa che oscilla di +-10: il verso non cambia */
  n = GIOCO._nasci(180, 'base'); n.v = 0;
  await pausa(600);
  const lati = [];
  for (const y of [0, 10, -10, 8, -8, 10, -10]) lati.push((await giraTesta(y)).lato);
  out.alleSpalle = lati;
  n.rimuovi(scene); G.nemici.splice(G.nemici.indexOf(n), 1);

  /* lampeggio: frequenza con nemico lontano e vicino */
  n = GIOCO._nasci(-120, 'base'); n.v = 0;
  await pausa(600);                     /* nuovo bersaglio: 0,5 s dopo la scomparsa del vecchio */
  await giraTesta(0);
  const lontano = G.freccia.tta;
  n.stato = 'carica'; n.tStato = 0.4;
  await giraTesta(0);
  out.urgenza = { ttaLontano: +lontano.toFixed(1), ttaVicino: +G.freccia.tta.toFixed(2), lato: G.freccia.lato };
  n.rimuovi(scene); G.nemici.splice(G.nemici.indexOf(n), 1);
  G.livello = 1;
  await giraTesta(0);
  return out;
}

/* --- 7. danno e game over, poi ripartenza dallo stesso livello -------------- */
async function gameover() {
  const G = GIOCO._G();
  G.livello = 3; G.vite = 1; G.uccisi = 0; G.ondata = 0;   /* niente pausa d'ondata a meta' prova */
  SIM.inviaTesta(SIM.testa(0, 0));
  SIM.sim.posa = SIM.posaSpada(0, 80);
  await pausa(150);                     /* lama gia' alzata prima che il nemico nasca */
  FW.cmd.length = 0;
  const n = GIOCO._nasci(0, 'base');
  n.r = GIOCO_NEMICI.attacco() + 0.05; n.v = 1; n.aggiornaPosa(0);
  await aspetta(() => GIOCO.stato() === 'gameover', 4000, 'gameover');
  const cmdOff = FW.cmd.map(c => c.txt);
  /* CONTINUE? 9..: la spada si riarma durante il conto alla rovescia, e un
     roll prima dello zero fa continuare dallo stesso livello. */
  await aspetta(() => FW.on && FW.armata, 8000, 'spada di nuovo armata');
  const armataDopo = +GIOCO._G().t.toFixed(1);
  const statoPrimaDelRoll = GIOCO.stato();
  roll();
  await aspetta(() => GIOCO.stato() === 'rito', 3000, 'rito dopo ripartenza');
  const cont = { nuovaPartita: G.nuovaPartita, livello: G.livello };
  return { comandiAlGameOver: cmdOff, armataDopo_s: armataDopo, statoPrimaDelRoll, ripartenza: cont,
           vite: G.vite, comandiDopo: FW.cmd.map(c => c.txt), errori: FW.errori.slice() };
}

/* --- 8. soft correction: il segno della correzione --------------------------- */
async function correzione() {
  const G = GIOCO._G();
  if (GIOCO.stato() !== 'gioco') { GIOCO._vai('gioco'); G.prossimaNascita = 1e9; }
  SIM.inviaTesta(SIM.testa(0, 0));
  G.nemici.slice().forEach(n => n.rimuovi(scene)); G.nemici.length = 0;
  SIM.sim.gx = SIM.sim.gz = SIM.sim.gyro = 0;

  /* A. deriva di 10 gradi, lama ferma in guardia davanti: deve scendere */
  SIM.sim.posa = SIM.posaSpada(0, 0);
  await pausa(100);
  F.ruotaAvanti(-10);                 /* lama disegnata 10 gradi a destra dello sguardo */
  await pausa(50);
  const a0 = azimutLamaVista();
  await pausa(5000);
  const a1 = azimutLamaVista();

  /* B. guardia tenuta di lato a 25 gradi: oltre il limite, non si tocca */
  SIM.sim.posa = SIM.posaSpada(25, 0);
  await pausa(300);
  const b0 = azimutLamaVista();
  await pausa(3000);
  const b1 = azimutLamaVista();

  /* C. fendente: in movimento la correzione non lavora */
  SIM.sim.posa = SIM.posaSpada(0, 0);
  await pausa(200);
  const c0 = azimutLamaVista();
  for (let i = 0; i < 20; i++) { SIM.sim.gz = 600; SIM.sim.posa = SIM.posaSpada(i % 2 ? 10 : -10, 0); await pausa(50); }
  SIM.sim.gz = 0; SIM.sim.posa = SIM.posaSpada(0, 0);
  await pausa(30);
  const c1 = azimutLamaVista();
  return {
    davanti: { prima: +a0.toFixed(1), dopo5s: +a1.toFixed(1) },
    diLato25: { prima: +b0.toFixed(1), dopo3s: +b1.toFixed(1) },
    inMovimento1s: { prima: +c0.toFixed(1), dopo: +c1.toFixed(1) },
    righeLog: G.correzioni
  };
}

/* --- 9. tiratore: si ferma, spara, il colpo si devia con la lama ------------ */
async function tiratore() {
  const G = GIOCO._G();
  if (GIOCO.stato() !== 'gioco') { GIOCO._vai('gioco'); }
  G.prossimaNascita = 1e9; G.livello = 5; G.vite = 5; G.uccisi = 0; G.ondata = 0;
  G.nemici.slice().forEach(n => n.rimuovi(scene)); G.nemici.length = 0;
  SIM.inviaTesta(SIM.testa(0, 0));
  SIM.sim.posa = SIM.posaSpada(0, 80);
  await pausa(150);
  FW.cmd.length = 0;
  const n = GIOCO._nasci(0, 'tiratore');
  n.r = 4.4; n.h = -0.1; n.aggiornaPosa(0);
  await aspetta(() => n.stato === 'tiro', 3000, 'tiratore fermo');
  const fermoA = +n.r.toFixed(2);
  await aspetta(() => G.colpi.length > 0, 3000, 'primo colpo');
  const c = G.colpi[0];
  /* Fendenti continui davanti a se' finche' il colpo non arriva. */
  let deviato = false;
  for (let i = 0; i < 120 && !deviato && c.vivo; i++) {
    SIM.sim.gz = 700;
    SIM.sim.posa = SIM.posaSpada((i % 8 < 4 ? -1 : 1) * 25 + (i % 4) * 5, -5);
    B.iniettaIMU(SIM.pacchetto());
    await pausa(25);
    deviato = c.deviato;
  }
  SIM.sim.gz = 0; SIM.sim.posa = SIM.posaSpada(0, 80);
  await pausa(150);                     /* il comando arriva al firmware dopo la scrittura */
  const r = { tiratoreFermoA: fermoA, statoTiratore: n.stato, colpoDeviato: deviato, vite: G.vite,
              comandi: FW.cmd.map(x => x.txt) };
  G.nemici.slice().forEach(m => m.rimuovi(scene)); G.nemici.length = 0;
  G.colpi.forEach(x => x.rimuovi(scene)); G.colpi.length = 0;
  return r;
}

/* --- 10. passaggio di livello e vittoria ------------------------------------ */
async function uccidiUltimo() {
  const n = nemicoDavanti(0, 'base');
  await fendente(900, -40, 40);
  return GIOCO._G().nemici.indexOf(n) < 0;
}

async function livelli() {
  const G = GIOCO._G();
  const out = {};
  GIOCO._vai('gioco');
  G.prossimaNascita = 1e9; G.livello = 1; G.vite = 5;
  G.nemici.slice().forEach(n => n.rimuovi(scene)); G.nemici.length = 0;
  G.uccisi = GIOCO_LIVELLI[0].nemici - 1;
  SIM.inviaTesta(SIM.testa(0, 0));
  out.ultimoL1 = await uccidiUltimo();
  await aspetta(() => GIOCO.stato() === 'livello_ok', 3000, 'livello_ok');
  await aspetta(() => GIOCO.stato() === 'rito', 6000, 'rito dopo livello');
  out.dopoL1 = { stato: GIOCO.stato(), livello: G.livello };

  /* ultimo nemico dell'ultimo livello -> vittoria -> riepilogo -> splash */
  GIOCO._vai('gioco');
  const Lult = GIOCO_LIVELLI[GIOCO_LIVELLI.length - 1];
  G.prossimaNascita = 1e9; G.livello = GIOCO_LIVELLI.length; G.perfetto = true;
  G.ondata = (Lult.ondate || 1) - 1;   /* ultima ondata */
  G.uccisi = Lult.nemici - 1;
  SIM.sim.posa = SIM.posaSpada(0, 80);
  await pausa(100);
  FW.cmd.length = 0;
  out.ultimoL5 = await uccidiUltimo();
  await aspetta(() => GIOCO.stato() === 'vittoria', 6000, 'vittoria');
  out.vittoria = { perfetto: G.perfetto, punti: G.punti };
  await aspetta(() => GIOCO.stato() === 'riepilogo', 10000, 'riepilogo dopo vittoria');
  out.riepilogoDopoVittoria = G.riepilogoMotivo;
  await aspetta(() => GIOCO.stato() === 'spento', 20000, 'uscita dopo vittoria');
  out.splash = document.getElementById('splash').classList.contains('on');
  return out;
}

/* --- 11. deriva dello yaw di bordo: con e senza compensazione -------------
   Bias volutamente grande (5 dps sull'asse X del corpo) per vedere la deriva
   in 4 s invece che in un minuto. La pagina "conosce" il bias come dopo la
   calibrazione a terra. */
async function deriva() {
  const G = GIOCO._G();
  const out = {};
  G.nemici.slice().forEach(n => n.rimuovi(scene)); G.nemici.length = 0;
  /* In pausa: in partita la correzione a lama ferma e il gesto dell'orizzonte
     lavorerebbero proprio contro la deriva che si vuole misurare. */
  GIOCO._vai('pausa');
  SIM.inviaTesta(SIM.testa(0, 0));
  SIM.sim.gx = SIM.sim.gz = SIM.sim.gyro = 0;
  SIM.sim.posa = SIM.posaSpada(0, 0);
  /* Il bias e' base + termico + auto: si impostano le parti, non la somma,
     se no il primo aggiornamento da fermi la ricalcolerebbe. */
  const primaBase = Object.assign({}, F.stato.biasBase), primaAuto = Object.assign({}, F.stato.biasAuto);
  const metti = b => { F.stato.biasBase = b; F.stato.biasAuto = { x: 0, y: 0, z: 0 };
                       F.stato.biasTerm = { x: 0, y: 0, z: 0 }; F.stato.bias = Object.assign({}, b); };
  for (const comp of [0, 1]) {
    applyConfig(Object.assign({}, S.cfg, { lightsaber_firmware_yaw_bias_comp: comp }));
    /* sull'asse della presa, che con la lama orizzontale e' verticale: e'
       la componente che fa derivare lo yaw */
    SIM.sim.bias = { x: 0, y: 0, z: -5 };
    metti({ x: 0, y: 0, z: -5 });
    await pausa(200);
    SaberBLE.recenter();
    await pausa(100);
    const a0 = azimutLamaVista();
    await pausa(4000);
    const a1 = azimutLamaVista();
    out['comp=' + comp] = { deriva4s: +(a1 - a0).toFixed(1), prevista_dps: +F.stato.biasYawDps.toFixed(2) };
    SIM.sim.bias = { x: 0, y: 0, z: 0 };
    SIM.sim.derivaYaw = 0;
  }
  metti(primaBase); F.stato.biasAuto = primaAuto;
  F.stato.bias = { x: primaBase.x + primaAuto.x, y: primaBase.y + primaAuto.y, z: primaBase.z + primaAuto.z };
  await pausa(200);
  SaberBLE.recenter();
  GIOCO._vai('gioco');
  G.prossimaNascita = 1e9;
  return out;
}

/* --- 12. predizione: la lama gira a 300 dps, si guarda 10 ms dopo il
   pacchetto e si confronta con il pacchetto successivo (la verita'). */
async function predizione() {
  const out = {};
  SIM.inviaTesta(SIM.testa(0, 0));
  applyConfig(Object.assign({}, S.cfg, { lightsaber_fusion_smoothing: 0 }));
  for (const maxMs of [0, 50]) {
    applyConfig(Object.assign({}, S.cfg, { lightsaber_prediction_max_ms: maxMs }));
    const err = [];
    let yaw = -30;
    for (let i = 0; i < 20; i++) {
      /* a mano, senza l'orologio del worker in mezzo: posa e gyro coerenti */
      /* yaw verso destra = rotazione ORARIA vista dall'alto attorno all'asse
         della presa (verticale): gz negativo per la regola della mano destra */
      SIM.sim.gz = -300; SIM.sim.posa = SIM.posaSpada(yaw, 0);
      B.iniettaIMU(SIM.pacchetto());
      const tc = F.stato.tCampione;
      const qPred = new THREE.Quaternion().copy(SaberBLE.getQuaternionAdesso(tc + 10));
      yaw += 3;                                   /* 300 dps x 10 ms */
      SIM.sim.posa = SIM.posaSpada(yaw, 0);
      B.iniettaIMU(SIM.pacchetto());
      const qVero = new THREE.Quaternion().copy(SaberBLE.getQuaternion());
      err.push(qPred.angleTo(qVero) * 180 / Math.PI);
    }
    SIM.sim.gz = 0;
    out['max_ms=' + maxMs] = { erroreMedio_gradi: +(err.reduce((a, b) => a + b, 0) / err.length).toFixed(2) };
  }
  applyConfig(Object.assign({}, S.cfg, { lightsaber_fusion_smoothing: 0.3, lightsaber_prediction_max_ms: 50 }));
  SIM.sim.posa = SIM.posaSpada(0, 0);
  await pausa(200);
  return out;
}

/* --- 13. gesto "punta l'orizzonte" in partita -------------------------------- */
async function orizzonte() {
  const G = GIOCO._G();
  if (GIOCO.stato() !== 'gioco') GIOCO._vai('gioco');
  G.prossimaNascita = 1e9;
  G.nemici.slice().forEach(n => n.rimuovi(scene)); G.nemici.length = 0;
  SIM.sim.gx = SIM.sim.gz = SIM.sim.gyro = 0;
  const out = {};
  let n = 0;
  const conta = e => { n++; };
  SaberBLE.addEventListener('recentered', conta);
  async function prova(nome, posa, pitch, ms) {
    SIM.inviaTesta(SIM.testa(0, pitch));
    SIM.sim.posa = posa;
    G.oriz && (G.oriz.pausaFino = 0);
    const n0 = n, t0 = performance.now();
    while (n === n0 && performance.now() - t0 < ms) await pausa(50);
    out[nome] = n > n0 ? +((performance.now() - t0) / 1000).toFixed(1) + ' s' : 'no (' + ms / 1000 + ' s)';
    SIM.sim.posa = SIM.posaSpada(0, 60);          /* via dal gesto */
    await pausa(300);
  }
  await prova('davanti_livello', SIM.posaSpada(0, 0), 0, 4000);
  await prova('di_lato_90', SIM.posaSpada(90, 0), 0, 4500);
  await prova('davanti_ricentra', SIM.posaSpada(0, 0), 0, 4500);     /* rimette l'avanti */
  await prova('lama_alzata_20', SIM.posaSpada(0, 20), 0, 3000);
  await prova('testa_in_basso_30', SIM.posaSpada(0, 0), -30, 3000);
  SaberBLE.removeEventListener('recentered', conta);
  SIM.inviaTesta(SIM.testa(0, 0));
  return out;
}

/* --- 14. game over e lama in basso: fine partita, splash, spada scollegata.
   Per ultima: scollega la spada simulata. */
async function uscita() {
  const G = GIOCO._G();
  GIOCO._vai('gioco');
  /* uccisi a zero: dalla prova precedente il livello risulterebbe gia' finito */
  G.uccisi = 0; G.prossimaNascita = 1e9; G.vite = 1;
  G.nemici.slice().forEach(n => n.rimuovi(scene)); G.nemici.length = 0;
  SIM.inviaTesta(SIM.testa(0, 0));
  SIM.sim.posa = SIM.posaSpada(0, 80);
  await pausa(150);
  const n = GIOCO._nasci(0, 'base'); n.r = GIOCO_NEMICI.attacco() + 0.05; n.v = 1; n.aggiornaPosa(0);
  await aspetta(() => GIOCO.stato() === 'gameover', 4000, 'gameover');
  /* un attimo di lama in basso (0,5 s) non basta */
  SIM.sim.posa = SIM.posaSpada(0, -80);
  await pausa(500);
  SIM.sim.posa = SIM.posaSpada(0, 0);
  await pausa(300);
  const dopoMezzoSecondo = GIOCO.stato();
  /* tenuta 1,5 s: fine partita -> riepilogo, poi "rimuovi il visore",
     poi splash */
  const t0 = performance.now();
  SIM.sim.posa = SIM.posaSpada(0, -80);
  await aspetta(() => GIOCO.stato() === 'riepilogo', 4000, 'riepilogo');
  const riepilogoDopo = +((performance.now() - t0) / 1000).toFixed(1);
  await aspetta(() => GIOCO.stato() === 'spento', 20000, 'uscita');
  const dopo = +((performance.now() - t0) / 1000).toFixed(1);
  await pausa(200);
  return {
    dopoMezzoSecondoInBasso: dopoMezzoSecondo, riepilogoDopo_s: riepilogoDopo, uscitaDopo_s: dopo,
    splash: document.getElementById('splash').classList.contains('on'),
    inVR: S.inVR, statoSpada: SaberBLE.stato(),
    battagliaVoluta: SaberBLE.battaglia.stato()
  };
}

/* --- 15. prova termica prima della calibrazione ----------------------------
   Da lanciare DA SOLA a pagina appena caricata (fa lei la connessione).
   Temperatura simulata che sale di 0.1 C/s e bias sull'asse Z del corpo che
   ne dipende con pendenza nota (+0.2 dps/C); a meta' uno scossone di 1 s, le
   cui finestre vanno scartate. Deve uscire k(gz) ~ 0.2 e k(gx), k(gy) ~ 0, e
   poi deve partire la calibrazione normale. */
async function termica() {
  installa();
  window.SIM_ATTESA_MS = 90000;
  applyConfig(Object.assign({}, S.cfg, { lightsaber_thermal_test: 1, lightsaber_thermal_test_min: 0.5,
                                         lightsaber_calib_ground_prep_sec: 2, game_enabled: 0 }));
  let ris = null;
  SaberBLE.addEventListener('prova_termica', e => { ris = e.detail; });
  const K = 0.2, T0 = 31.5;
  let vai = true;
  (async function rampa() {
    while (vai) {
      FW.temp += 0.1;
      SIM.sim.bias = { x: 0, y: 0, z: -1 + K * (FW.temp - T0) };
      await pausa(1000);
    }
  })();
  (async function scossone() {
    await aspetta(() => SaberBLE.stato() === 'calib_termica', 20000, 'prova termica');
    await pausa(15000);
    SIM.sim.gyro = 200; await pausa(1000); SIM.sim.gyro = 0;
  })();
  const run = SIM.run();
  await aspetta(() => ris !== null, 60000, 'fine prova termica');
  vai = false;
  SIM.sim.bias = { x: 0, y: 0, z: 0 };
  await aspetta(() => /^calib_ground|^calib_front/.test(SaberBLE.stato()), 20000, 'calibrazione dopo la prova');
  const statoDopo = SaberBLE.stato();
  const a = ris.analisi;
  run.catch(() => {});
  return {
    campioni: ris.campioni.length, scartati: ris.scartati,
    T: [a.Tmin, a.Tmax].map(x => +x.toFixed(1)),
    k: { gx: a.assi.gx.k && +a.assi.gx.k.toFixed(3), gy: a.assi.gy.k && +a.assi.gy.k.toFixed(3),
         gz: a.assi.gz.k && +a.assi.gz.k.toFixed(3) },
    r2gz: +a.assi.gz.r2.toFixed(3),
    statoDopo, csvRighe: SaberBLE._termica.csv(ris).split('\n').length - 2
  };
}

/* --- 16. test scala + compensazioni -----------------------------------------
   Da lanciare DA SOLA a pagina appena caricata. Il giroscopio della spada
   simulata sbaglia la scala: +1.2% in orario, -0.5% in antiorario (l'assetto
   di bordo gira di 1800 x 1.012 quando la spada fa 5 giri veri), e ha un
   bias sulla verticale che la fa derivare di 1 grado/s da ferma. */
const S_OR = 1.012, S_AN = 0.995;

async function giri(verso, n, vel) {
  /* posaSpada: yaw crescente = verso destra = ORARIO visto dall'alto, con
     gz negativo; la posa riporta la rotazione come la vede la spada (con
     l'errore di scala), il giroscopio pure */
  const s = verso > 0 ? S_OR : S_AN;
  const tot = n * 360 * s;
  /* posa dal tempo VERO: un passo fisso per attesa farebbe girare la posa
     piu' piano di quanto dichiara il giroscopio (le attese durano di piu') */
  const t0 = performance.now();
  let fatti = 0;
  SIM.sim.gz = -verso * vel * s;
  while (fatti < tot) {
    fatti = Math.min(tot, vel * s * (performance.now() - t0) / 1000);
    SIM.sim.posa = SIM.posaSpada(SIM.sim.yaw0 + verso * fatti, 0);
    await pausa(5);
  }
  SIM.sim.yaw0 += verso * tot;
  SIM.sim.gz = 0;
}

async function scala() {
  installa();
  window.SIM_ATTESA_MS = 120000;
  applyConfig(Object.assign({}, S.cfg, { lightsaber_gyro_scale_test: 1, lightsaber_thermal_test: 0,
                                         lightsaber_calib_ground_prep_sec: 2, game_enabled: 0 }));
  let ris = null;
  SaberBLE.addEventListener('test_scala', e => { ris = e.detail; });
  SIM.sim.yaw0 = 90;                          /* A_TERRA: a terra verso destra */
  SIM.sim.bias = { x: 0, y: 0, z: -1 };       /* deriva da ferma */
  const run = SIM.run();
  await aspetta(() => SaberBLE._scala.stato() && SaberBLE._scala.stato().fase === 'orario', 30000, 'fase orario');
  await giri(+1, 5, 180);
  await aspetta(() => SaberBLE._scala.stato().fase === 'antiorario', 5000, 'fase antiorario');
  await pausa(500);
  await giri(-1, 5, 180);
  await aspetta(() => ris !== null, 5000, 'fine test scala');
  SIM.sim.bias = { x: 0, y: 0, z: 0 };
  SIM.sim.posa = SIM.posaSpada(90, 0);
  const out = { orario: ris.orario, antiorario: ris.antiorario, deriva_da_ferma: ris.deriva_da_ferma_dps,
                scalaApplicata: Object.assign({}, F.stato.scala) };
  await aspetta(() => /^calib_ground/.test(SaberBLE.stato()), 15000, 'calibrazione dopo il test');
  out.statoDopo = SaberBLE.stato();
  await run;
  return out;
}

/* Dopo scala(): 5 giri in gioco con e senza la correzione di scala. */
async function compScala() {
  GIOCO._vai('pausa');
  SIM.inviaTesta(SIM.testa(0, 0));
  const out = {};
  for (const comp of [0, 1]) {
    applyConfig(Object.assign({}, S.cfg, { lightsaber_gyro_scale_comp: comp }));
    SIM.sim.yaw0 = 0;
    SIM.sim.posa = SIM.posaSpada(0, 0);
    await pausa(300);
    SaberBLE.recenter();
    await pausa(100);
    const a0 = azimutLamaVista();
    await giri(+1, 5, 180);
    await pausa(300);
    out['comp=' + comp] = { scarto_dopo_5_giri: +(azimutLamaVista() - a0).toFixed(1) };
  }
  return out;
}

/* Rotazione lenta e costante tenuta "ferma": non deve entrare nel bias. */
async function salti() {
  GIOCO._vai('pausa');
  applyConfig(Object.assign({}, S.cfg, { lightsaber_bias_autoupdate_still_sec: 1 }));
  const b0 = Object.assign({}, F.stato.bias), rif0 = F.stato.biasRifiutati;
  let yaw = 0;
  const t0 = performance.now();
  while (performance.now() - t0 < 4000) {
    yaw += 6 * 0.02;                     /* 6 gradi/s verso destra */
    SIM.sim.gz = -6; SIM.sim.posa = SIM.posaSpada(yaw, 0);
    await pausa(20);
  }
  SIM.sim.gz = 0;
  const b1 = F.stato.bias;
  return { rifiutati: F.stato.biasRifiutati - rif0,
           spostamentoBias: +Math.max(Math.abs(b1.x - b0.x), Math.abs(b1.y - b0.y), Math.abs(b1.z - b0.z)).toFixed(3) };
}

/* Compensazione termica: modello finto (0.2 dps/C su gz) e 5 gradi in piu'. */
async function compTermica() {
  const id = SaberBLE.device().id;
  localStorage.setItem('saberble.termica:' + id, JSON.stringify([{ analisi: { n: 50, Tmin: 28, Tmax: 42,
    assi: { gx: { k: 0.01, r2: 0.3 }, gy: { k: -0.02, r2: 0.9 }, gz: { k: 0.2, r2: 0.95 } } } }]));
  const m = SaberBLE.ricaricaModelli();
  const Tcal = SaberBLE.calibrazione().temperatura;
  const bz0 = F.stato.bias.z;
  FW.temp = Tcal + 5;
  const t0 = performance.now();
  while (Math.abs(F.stato.biasTerm.z - 1.0) > 0.01 && performance.now() - t0 < 15000) await pausa(200);
  return { modello: m.termico, Tcal, Tora: FW.temp,
           biasTerm: { x: +F.stato.biasTerm.x.toFixed(3), y: +F.stato.biasTerm.y.toFixed(3), z: +F.stato.biasTerm.z.toFixed(3) },
           spostamentoBiasZ: +(F.stato.bias.z - bz0).toFixed(3) };
}

/* --- aiuto al colpo: nemico mancato di 10 cm, oltre la punta o sopra la lama -- */
async function aiuto() {
  const G = GIOCO._G();
  if (GIOCO.stato() !== 'gioco') GIOCO._vai('gioco');
  G.prossimaNascita = 1e9; G.vite = 99; G.livello = 1; G.uccisi = 0; G.ondata = 0;
  SIM.inviaTesta(SIM.testa(0, 0));
  G.nemici.slice().forEach(n => n.rimuovi(scene)); G.nemici.length = 0;
  SIM.sim.posa = SIM.posaSpada(0, 0);
  for (let i = 0; i < 6; i++) { await pausa(20); fotogramma(performance.now()); }
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  lamaSegmento(a, b, 1);
  const punta = Math.hypot(b.x, b.z), quota = b.y;
  const MANCA = 0.10, R = 0.2 + 0.06;
  const cfg0 = S.cfg;
  async function prova(dove, dps, conAiuto) {
    applyConfig(Object.assign({}, cfg0, conAiuto ? {} : { game_hit_assist_m: 0, game_hit_assist_reach: 0, game_hit_assist_vert_m: 0 }));
    SIM.sim.posa = SIM.posaSpada(-60, 0);
    for (let i = 0; i < 6; i++) { await pausa(20); fotogramma(performance.now()); }
    const n = GIOCO._nasci(0, 'base'); n.v = 0;
    if (dove === 'corta') { n.r = punta + R + MANCA; n.h = quota; }
    else { n.r = punta * 0.8; n.h = quota + R + MANCA; }
    n.aggiornaPosa(0);
    await fendente(dps, -45, 45);
    const preso = G.nemici.indexOf(n) < 0;
    if (!preso) { n.rimuovi(scene); G.nemici.splice(G.nemici.indexOf(n), 1); }
    await pausa(150);
    return preso;
  }
  const out = {};
  for (const dove of ['corta', 'sopra']) {
    out[dove] = { lento: await prova(dove, 150, true), veloceSenzaAiuto: await prova(dove, 800, false),
                  veloceConAiuto: await prova(dove, 800, true) };
  }
  applyConfig(cfg0);
  return out;
}

/* --- riallineamento forzato: saturazione del giroscopio e fendenti a vuoto ---- */
async function riallinea() {
  const G = GIOCO._G();
  const out = {};
  async function prepara() {
    if (GIOCO.stato() !== 'gioco') GIOCO._vai('gioco');
    G.prossimaNascita = 1e9; G.livello = 1; G.vite = 99; G.uccisi = 0; G.ondata = 0;
    G.riallineaFineA = 0; G.saturaA = 0; G.mancatiSospetti = []; G.riferimentoOk = true;
    G.nemici.slice().forEach(n => n.rimuovi(scene)); G.nemici.length = 0;
    SIM.inviaTesta(SIM.testa(0, 0));
    SIM.sim.posa = SIM.posaSpada(0, 70);
    for (let i = 0; i < 5; i++) { await pausa(20); fotogramma(performance.now()); }
  }
  /* A. roll che satura il giroscopio */
  await prepara();
  const n = GIOCO._nasci(20, 'base'); n.r = 3; n.v = 0.5;
  SIM.sim.gyro = 2295;
  for (let i = 0; i < 3; i++) { B.iniettaIMU(SIM.pacchetto()); await pausa(10); }
  SIM.sim.gyro = 0;
  await aspetta(() => GIOCO.stato() === 'riallinea', 3000, 'riallinea da saturazione');
  const r0 = n.r;
  await pausa(1500);
  out.saturazione = { stato: GIOCO.stato(), nemicoFermo: Math.abs(n.r - r0) < 0.001 };
  SIM.sim.posa = SIM.posaSpada(0, 0);             /* lama davanti, orizzontale, ferma */
  await aspetta(() => GIOCO.stato() === 'gioco', 8000, 'ripartenza dopo riallinea');
  await pausa(500);
  out.saturazione.riparte = GIOCO.stato() === 'gioco';
  out.saturazione.nemicoRiparte = n.r < r0;
  /* B. due fendenti forti che passano 40 cm sopra un nemico a portata */
  await prepara();
  G.riallineaFineA = 0;
  const m = GIOCO._nasci(0, 'base'); m.v = 0; m.r = GIOCO_NEMICI.attacco(); m.stato = 'attesa';
  m.h = -0.09 + 0.2 + 0.45; m.aggiornaPosa(0);
  const tieni = setInterval(() => { if (m.stato === 'carica') { m.stato = 'attesa'; m.tStato = 0; } }, 20);
  await fendente(900, -45, 45);
  const dopoUno = GIOCO.stato();
  await pausa(300);
  await fendente(900, 45, -45);
  await aspetta(() => GIOCO.stato() === 'riallinea', 2000, 'riallinea da mancati');
  clearInterval(tieni);
  out.mancati = { dopoUnFendente: dopoUno, dopoDue: GIOCO.stato() };
  SIM.sim.posa = SIM.posaSpada(0, 0);
  await aspetta(() => GIOCO.stato() === 'gioco', 8000, 'ripartenza B');
  G.nemici.slice().forEach(x => x.rimuovi(scene)); G.nemici.length = 0;
  return out;
}

/* --- deriva appresa: deriva costante di 0.8 gradi/s, ricentraggi ogni ~12 s ----- */
async function derivaAppresa() {
  const G = GIOCO._G();
  if (GIOCO.stato() !== 'gioco') GIOCO._vai('gioco');
  G.prossimaNascita = 1e9; G.livello = 1; G.vite = 99; G.uccisi = 0; G.ondata = 0; G.riferimentoOk = true;
  G.nemici.slice().forEach(n => n.rimuovi(scene)); G.nemici.length = 0;
  G.deriva = { rate: 0, t0: performance.now(), corr: 0, n: 0 };
  SIM.inviaTesta(SIM.testa(0, 0));
  const VEL = 0.8 * Math.PI / 180;                 /* rad/s */
  let tPrec = performance.now();
  const giro = setInterval(() => { const t = performance.now(); SIM.sim.derivaYaw += VEL * (t - tPrec) / 1000; tPrec = t; }, 20);
  const scarti = [];
  for (let k = 0; k < 5; k++) {
    SIM.sim.posa = SIM.posaSpada(0, 60);            /* guardia alta: niente correzione morbida */
    GIOCO._vai('gioco'); G.prossimaNascita = 1e9;
    await pausa(12000);
    SIM.sim.posa = SIM.posaSpada(0, 0);
    GIOCO._vai('rito');
    await aspetta(() => GIOCO.stato() !== 'rito', 9000, 'rito ' + k);
    scarti.push(+(G.deriva.n ? G.deriva.rate : 0).toFixed(2));
  }
  clearInterval(giro);
  SIM.sim.derivaYaw = 0;
  return { rateDopoOgniRicentraggio: scarti, osservazioni: G.deriva.n };
}

/* --- tregua dopo un riallineamento: vale per i mancati, non per la saturazione -- */
async function tregua() {
  const G = GIOCO._G();
  if (GIOCO.stato() !== 'gioco') GIOCO._vai('gioco');
  G.prossimaNascita = 1e9; G.livello = 1; G.vite = 99; G.uccisi = 0; G.ondata = 0; G.riferimentoOk = true;
  G.nemici.slice().forEach(n => n.rimuovi(scene)); G.nemici.length = 0;
  SIM.inviaTesta(SIM.testa(0, 0));
  /* appena finito un riallineamento */
  G.riallineaFineA = performance.now(); G.saturaA = 0; G.mancatiSospetti = [];
  /* sintomo dentro la tregua: niente */
  G.riallineaChiesto = 'mancati';
  await pausa(300);
  const conMancati = GIOCO.stato();
  /* saturazione dentro la tregua: riallinea */
  SIM.sim.gyro = 2295;
  for (let i = 0; i < 3; i++) { B.iniettaIMU(SIM.pacchetto()); await pausa(10); }
  SIM.sim.gyro = 0;
  await aspetta(() => GIOCO.stato() === 'riallinea', 3000, 'riallinea da saturazione in tregua');
  const conSaturazione = GIOCO.stato();
  SIM.sim.posa = SIM.posaSpada(0, 0);
  await aspetta(() => GIOCO.stato() === 'gioco', 8000, 'ripartenza');
  return { mancatiInTregua: conMancati, saturazioneInTregua: conSaturazione };
}

/* --- tiratore fuori vista: non spara, poi rinuncia; in vista spara ------------- */
async function tiratoreVista() {
  const G = GIOCO._G();
  if (GIOCO.stato() !== 'gioco') GIOCO._vai('gioco');
  G.prossimaNascita = 1e9; G.livello = 5; G.vite = 99; G.uccisi = 0; G.ondata = 0; G.caricaFinitaA = 0;
  G.nemici.slice().forEach(n => n.rimuovi(scene)); G.nemici.length = 0;
  G.colpi.forEach(x => x.rimuovi(scene)); G.colpi.length = 0;
  SIM.inviaTesta(SIM.testa(0, 0));
  const n = GIOCO._nasci(120, 'tiratore'); n.r = 4.3;
  await aspetta(() => n.stato === 'tiro' && n.pronto, 4000, 'tiratore pronto');
  await pausa(1500);
  const colpiFuori = G.colpi.length;
  await aspetta(() => n.tiri >= 1, 4000, 'rinuncia');
  const colpiDopoRinuncia = G.colpi.length;
  /* ci si gira verso di lui */
  SIM.inviaTesta(SIM.testa(120, 0));
  await aspetta(() => G.colpi.length > 0, 4000, 'colpo in vista');
  const r = { colpiFuoriVista: colpiFuori, colpiDopoRinuncia, tiriDopoRinuncia: 1, sparaInVista: G.colpi.length > 0,
              scia: G.colpi[0].scia.length, raggio: G.colpi[0].raggio };
  G.nemici.slice().forEach(m => m.rimuovi(scene)); G.nemici.length = 0;
  G.colpi.forEach(x => x.rimuovi(scene)); G.colpi.length = 0;
  SIM.inviaTesta(SIM.testa(0, 0));
  return r;
}

/* --- pareggio: la carica finisce nel fotogramma in cui la lama tocca ----------- */
async function pareggio() {
  const G = GIOCO._G();
  if (GIOCO.stato() !== 'gioco') GIOCO._vai('gioco');
  G.prossimaNascita = 1e9; G.vite = 5; G.livello = 1; G.uccisi = 0; G.ondata = 0;
  G.nemici.slice().forEach(n => n.rimuovi(scene)); G.nemici.length = 0;
  SIM.inviaTesta(SIM.testa(0, 0));
  /* lama gia' sul nemico: carica e contatto nello STESSO fotogramma (tutto
     sincrono, nessun altro fotogramma puo' passare in mezzo) */
  SIM.sim.posa = SIM.posaSpada(0, 0);
  for (let i = 0; i < 5; i++) { await pausa(20); fotogramma(performance.now()); }
  const vite0 = G.vite;
  const n = nemicoDavanti(0, 'base');
  n.stato = 'carica'; n.tCarica = 1.2; n.tStato = 1.2;
  fotogramma(performance.now());
  return { distrutto: G.nemici.indexOf(n) < 0, viteperse: vite0 - G.vite };
}

/* --- i primi 2 nemici di un'ondata nascono davanti ------------------------------ */
function nasciteDavanti() {
  const G = GIOCO._G();
  const out = [];
  for (let prova = 0; prova < 20; prova++) {
    G.livello = 4; G.natiOndata = 0;
    const rel = [];
    for (let k = 0; k < 4; k++) {
      const n = GIOCO._nasci(undefined, 'base');
      rel.push(Math.round(((n.az - G.A0) / Math.PI * 180 + 540) % 360 - 180));
      n.rimuovi(scene); G.nemici.splice(G.nemici.indexOf(n), 1);
    }
    out.push(rel);
  }
  const primi = out.flatMap(r => r.slice(0, 2)), dopo = out.flatMap(r => r.slice(2));
  return { maxPrimi: Math.max(...primi.map(Math.abs)), maxDopo: Math.max(...dopo.map(Math.abs)) };
}

/* --- ondate dal livello 3: pausa facoltativa e obbligatoria --------------------- */
async function ondate() {
  const G = GIOCO._G();
  const cfg0 = S.cfg;
  const out = {};
  async function fineOndata1(obbl) {
    applyConfig(Object.assign({}, cfg0, { game_wave_recenter_required: obbl }));
    GIOCO._vai('gioco');
    G.livello = 3; G.vite = 5; G.viteOndata = 5; G.ondata = 0; G.ondataRicentrata = false;
    G.prossimaNascita = 1e9; G.riferimentoOk = true;
    G.nemici.slice().forEach(n => n.rimuovi(scene)); G.nemici.length = 0;
    G.uccisi = 7;
    SIM.inviaTesta(SIM.testa(0, 0));
    await uccidiUltimo();
    await aspetta(() => GIOCO.stato() === 'ondata', 2000, 'pausa ondata');
    const t0 = performance.now();
    /* lama in guardia alta: niente ricentraggio */
    SIM.sim.posa = SIM.posaSpada(0, 70);
    return t0;
  }
  let t0 = await fineOndata1(0);
  await aspetta(() => GIOCO.stato() === 'gioco', 8000, 'ripartenza facoltativa');
  out.facoltativa = { pausa_s: +((performance.now() - t0) / 1000).toFixed(1), ondata: G.ondata,
                      prossimaFine: G.uccisi + ' -> nascono fino a 16' };
  t0 = await fineOndata1(1);
  await pausa(6500);
  const ancoraFermo = GIOCO.stato() === 'ondata';
  SIM.sim.posa = SIM.posaSpada(0, 0);                 /* lama davanti, orizzontale */
  await aspetta(() => GIOCO.stato() === 'gioco', 8000, 'ripartenza obbligatoria');
  out.obbligatoria = { fermoDopo6s: ancoraFermo, pausa_s: +((performance.now() - t0) / 1000).toFixed(1),
                       ondata: G.ondata };
  applyConfig(cfg0);
  return out;
}

/* --- un nemico alla volta carica il colpo ------------------------------------ */
async function turno() {
  const G = GIOCO._G();
  if (GIOCO.stato() !== 'gioco') GIOCO._vai('gioco');
  G.prossimaNascita = 1e9; G.vite = 99; G.livello = 1; G.uccisi = 0; G.ondata = 0;
  SIM.inviaTesta(SIM.testa(0, 0));
  G.nemici.slice().forEach(n => n.rimuovi(scene)); G.nemici.length = 0;
  const a = GIOCO._nasci(120, 'base'), b = GIOCO._nasci(-120, 'base');
  [a, b].forEach(n => { n.r = GIOCO_NEMICI.attacco() + 0.02; n.v = 1; n.aggiornaPosa(0); });
  const t0 = performance.now(), ev = [];
  let maxInsieme = 0, prec = '';
  while (performance.now() - t0 < 4500) {
    const s = [a, b].map(n => G.nemici.includes(n) ? n.stato : 'via').join('/');
    maxInsieme = Math.max(maxInsieme, [a, b].filter(n => n.stato === 'carica').length);
    if (s !== prec) { ev.push({ ms: Math.round(performance.now() - t0), s }); prec = s; }
    await pausa(20);
  }
  G.nemici.slice().forEach(n => n.rimuovi(scene)); G.nemici.length = 0;
  return { maxInsieme, eventi: ev, vite: G.vite };
}

async function tutto() {
  const r = {};
  r.calibrazione = await calibrazione();
  r.partenza = await partenza();
  r.rito = await rito();
  r.colpi = await colpi();
  r.onda = await onda();
  r.freccia = await freccia();
  r.correzione = await correzione();
  r.gameover = await gameover();
  return r;
}

window.BATT = { FW, roll, installa, calibrazione, partenza, rito, gesto, colpi, onda, freccia,
                gameover, correzione, tiratore, livelli, deriva, predizione, orizzonte, uscita, termica, scala, compScala, salti, compTermica, turno, aiuto, ondate, pareggio, nasciteDavanti, tiratoreVista, riallinea, tregua, derivaAppresa, tutto, nemicoDavanti, fendente, pausa };
