/* ==========================================================================
   sim_orientamento.js - simulazione fisica di giocatore + telefono + spada.

   Si inietta in index.html (gia' caricata) dalla console o dal browser pane:

     await import('./test/sim_orientamento.js?t=' + Date.now());
     await SIM.run();          // flusso reale: calibrazione, countdown, gioco

   Niente scorciatoie nella catena da verificare: la testa arriva al Trainer
   come DeviceOrientationEvent veri (alpha/beta/gamma ricavati invertendo la
   sua stessa formula), la spada arriva come notifiche BLE v2 da 52 byte,
   codificate come le codifica il firmware (ble.h) ed entrate dallo stesso
   ingresso di quelle vere, SaberBLE._ble.iniettaIMU: quaternione di bordo in
   un mondo Z-up con yaw arbitrario, accelerometro = gravita' nel frame del
   corpo, gyro per i movimenti. Solo il trasporto BLE e' finto. Per questo
   una sessione registrata durante la simulazione si puo' rigiocare.

   Il confronto e' con la FISICA, non con il codice: la direzione attesa della
   lama e' quella vera vista dagli occhi, R(testa)^-1 * lama_mondo.
   Mondo della simulazione: convenzione three.js, Y in alto, -Z = davanti al
   giocatore all'inizio, X a destra.
   ========================================================================== */
const T = window.THREE, F = SaberBLE._fusion, B = SaberBLE._ble;
const D = Math.PI / 180;
const V = (x, y, z) => new T.Vector3(x, y, z);
const UP = V(0, 1, 0);

/* Offset arbitrari dei due "nord": la spada non ha magnetometro e il suo yaw
   parte da dove capita; alpha del telefono pure. Valori volutamente storti. */
const PSI_SPADA = 57 * D;
const PSI_TELEFONO = -23 * D;

/* three (Y su) -> mondo del firmware (Z su), piu' il suo yaw arbitrario. */
const qT = new T.Quaternion().setFromAxisAngle(V(0, 0, 1), PSI_SPADA)
  .multiply(new T.Quaternion().setFromAxisAngle(V(1, 0, 0), Math.PI / 2));

/* --- pose ---------------------------------------------------------------
   Presa naturale: con la lama in avanti l'asse "alto della presa" (+Z del
   sensore) punta in alto. Una posa e' yaw (rispetto al mondo, positivo = a
   destra) + elevazione della lama; alzando la punta la presa ruota con lei,
   come in una mano vera. */
function dirOrizz(yaw) { return V(Math.sin(yaw), 0, -Math.cos(yaw)); }

function posaSpada(yawDeg, elevDeg) {
  const h = dirOrizz(yawDeg * D), e = elevDeg * D;
  const b = h.clone().multiplyScalar(Math.cos(e)).addScaledVector(UP, Math.sin(e));
  const u = h.clone().multiplyScalar(-Math.sin(e)).addScaledVector(UP, Math.cos(e));
  const x = b.clone().cross(u);
  const m = new T.Matrix4().makeBasis(x, b, u);           /* colonne: X, Y=lama, Z=presa */
  return { q: new T.Quaternion().setFromRotationMatrix(m), lama: b };
}

/* Spada appoggiata a terra per lo step 1: orizzontale verso destra. */
const A_TERRA = () => posaSpada(90, 0);

function testa(yawDeg, pitchDeg) {
  return new T.Quaternion().setFromAxisAngle(UP, -yawDeg * D)
    .multiply(new T.Quaternion().setFromAxisAngle(V(1, 0, 0), pitchDeg * D));
}

/* --- telefono: DeviceOrientationEvent veri ------------------------------
   Il Trainer fa q = E(beta, alpha, -gamma, 'YXZ') * Rx(-90) * Rz(-o): qui si
   inverte la stessa formula, cosi' l'evento produce ESATTAMENTE la testa
   voluta (lo si controlla a ogni invio). */
const qMeno90 = new T.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
function inviaTesta(qVera) {
  const qScena = new T.Quaternion().setFromAxisAngle(UP, PSI_TELEFONO).multiply(qVera);
  const o = S.scrAngle * D;
  const E = qScena.clone()
    .multiply(new T.Quaternion().setFromAxisAngle(V(0, 0, 1), o))
    .multiply(qMeno90.clone().invert());
  const eu = new T.Euler().setFromQuaternion(E, 'YXZ');
  window.dispatchEvent(new DeviceOrientationEvent('deviceorientation',
    { alpha: eu.y / D, beta: eu.x / D, gamma: -eu.z / D }));
  updateHead(performance.now() / 1000);
  const err = head.quaternion.angleTo(qScena) / D;
  if (err > 0.01) throw new Error('inversione del telefono sbagliata: ' + err.toFixed(3) + ' gradi');
}

/* --- spada: flusso di pacchetti v2 --------------------------------------- */
/* gx/gz: giroscopio LATERALE (un fendente); gyro e' quello attorno alla lama
   (il roll e il "movimento" degli step). flags: numero o funzione, per il
   firmware simulato di test/sim_battaglia.js. */
const sim = { posa: A_TERRA(), gyro: 0, gx: 0, gz: 0, flags: 0, seq: 0, tUs: 0, timer: null,
              /* bias residuo del giroscopio (dps, nel corpo) e la deriva dello
                 yaw che produce sul quaternione di bordo, come sulla spada vera */
              bias: { x: 0, y: 0, z: 0 }, derivaYaw: 0,
              /* dps di tremore della mano (rumore sul solo giroscopio): con 0
                 la spada e' "appoggiata" e il countdown non fa il re-zero */
              tremore: 0 };

/* Layout v2 (ble.h, little endian): 7 float gyro/accel/intensita', uint32
   t_us, uint16 seq, uint16 flags, 4 float quaternione w,x,y,z. */
function pacchetto() {
  const qS = sim.posa.q;
  let qBW = qT.clone().multiply(qS);                       /* corpo -> mondo firmware */
  /* Bias: la spada integra il giroscopio con il bias dentro; beccheggio e
     rollio li rimette a posto l'accelerometro, lo yaw no. La deriva e' la
     componente verticale (Z del mondo di bordo) del bias ruotato nel mondo. */
  /* Orologio della spada = tempo vero: con un passo fisso di 10 ms per
     pacchetto, un generatore che ne manda uno ogni 11-12 ms reali farebbe
     integrare alla pagina una rotazione diversa da quella della posa. */
  const tNow = Math.round(performance.now() * 1000);
  const dtS = sim.tUs ? Math.max(0, (tNow - sim.tUs) / 1e6) : 0.01;
  const b = sim.bias;
  if (b.x || b.y || b.z) {
    const bW = V(b.x, b.y, b.z).applyQuaternion(qBW);
    sim.derivaYaw += bW.z * D * dtS;
  }
  if (sim.derivaYaw) qBW = new T.Quaternion().setFromAxisAngle(V(0, 0, 1), sim.derivaYaw).multiply(qBW);
  const acc = UP.clone().applyQuaternion(qS.clone().invert());   /* gravita' nel corpo */
  sim.seq++; sim.tUs = tNow;
  const dv = new DataView(new ArrayBuffer(52));
  const tr = () => sim.tremore ? (Math.random() - 0.5) * 2 * sim.tremore * 1.73 : 0;
  [sim.gx + b.x + tr(), sim.gyro + b.y + tr(), sim.gz + b.z + tr(), acc.x, acc.y, acc.z, 0].forEach((v, i) => dv.setFloat32(i * 4, v, true));
  dv.setUint32(28, sim.tUs >>> 0, true);
  dv.setUint16(32, sim.seq & 0xffff, true);
  dv.setUint16(34, (typeof sim.flags === 'function' ? sim.flags() : sim.flags) & 0xffff, true);
  [qBW.w, qBW.x, qBW.y, qBW.z].forEach((v, i) => dv.setFloat32(36 + i * 4, v, true));
  return dv;
}

const pausa = ms => new Promise(r => setTimeout(r, ms));

async function muovi(posa, ms = 400) {
  sim.gyro = 120;                    /* il "movimento" che ogni step richiede */
  await pausa(ms / 2);
  sim.posa = posa;
  await pausa(ms / 2);
  sim.gyro = 0;
}

async function aspettaStato(nome, maxMs = (window.SIM_ATTESA_MS || 20000)) {
  const t0 = performance.now();
  while (SaberBLE.stato() !== nome) {
    if (performance.now() - t0 > maxMs) throw new Error('stato ' + nome + ' mai raggiunto (fermo in ' + SaberBLE.stato() + ')');
    await pausa(50);
  }
}

/* --- misura --------------------------------------------------------------
   Attesa = direzione vera della lama vista dagli occhi. Mostrata = +Y del
   modello ruotato da saber.quaternion (saber e' figlia di head). Si
   aspettano alcuni pacchetti e si fa girare UN ciclo del Trainer, come a
   ogni fotogramma. */
function ora(d) {
  if (Math.hypot(d.x, d.y) < 0.15) return d.z < 0 ? 'davanti' : 'DIETRO';
  let o = Math.atan2(d.x, d.y) / D / 30;
  if (o <= 0) o += 12;
  return o.toFixed(1);
}

async function misura(nome, qTesta, posa) {
  sim.posa = posa;
  inviaTesta(qTesta);
  await pausa(80);
  fotogramma(performance.now());
  const attesa = posa.lama.clone().applyQuaternion(qTesta.clone().invert());
  const mostrata = V(0, 1, 0).applyQuaternion(saber.quaternion);
  return {
    caso: nome,
    errore_gradi: +(attesa.angleTo(mostrata) / D).toFixed(1),
    ora_attesa: ora(attesa),
    ora_mostrata: ora(mostrata),
    x_attesa: +attesa.x.toFixed(2),
    x_mostrata: +mostrata.x.toFixed(2)
  };
}

/* --- flusso completo ----------------------------------------------------- */
async function avvia() {
  if (!S.cfg) throw new Error('config non ancora letta');
  if (S.pollT) { clearInterval(S.pollT); S.pollT = null; }   /* niente rilettura a meta' prova */
  /* Via applyConfig e non scrivendo in S.cfg: cosi' la modifica finisce anche
     nella registrazione di sessione, e il replay usa le stesse soglie. */
  applyConfig(Object.assign({}, S.cfg, {
    lightsaber_calib_still_hold_ms: 500,
    lightsaber_calib_acq_sec: 3,
    lightsaber_calib_fade_sec: 0,
    lightsaber_calib_advance_delay_ms: 0,
    lightsaber_connect_ok_delay_ms: 0,
    lightsaber_visor_countdown_sec: 1,
    lightsaber_fusion_smoothing: 0,
    lightsaber_recenter_hold_sec: 0,           /* il gesto si prova a parte */
    lightsaber_orientation_source: 'firmware',
    refresh_poll_sec: 0
  }));

  /* Nome e id nuovi ad ogni prova: le calibrazioni si salvano anche per nome,
     e una vecchia farebbe saltare la calibrazione (popup AVANTI/RICALIBRA). */
  const id = 'SIM' + Date.now();
  const dev = { id: id, name: 'SpadaSimulata-' + id };
  B.supportato = () => true; B.contestoSicuro = () => true;
  B.requestDevice = () => Promise.resolve(dev);
  B.connect = () => Promise.resolve();
  B.disconnect = () => {};

  sim.posa = A_TERRA();
  /* Si trasmette solo da connessi, come la spada vera: prima di connetti()
     in ble.js non c'e' ancora nessun destinatario dei pacchetti. */
  sim.timer = setInterval(() => { if (SaberBLE.stato() !== 'idle') B.iniettaIMU(pacchetto()); }, 10);

  document.querySelector('#sb-start-host button').click();

  /* Step 1: a terra, ferma. */
  await aspettaStato('calib_front');
  /* Step 2: in piedi, rivolto verso -Z, lama avanti. */
  await muovi(posaSpada(0, 0));
  await aspettaStato('calib_right');
  await muovi(posaSpada(90, 0));
  await aspettaStato('calib_up');
  await muovi(posaSpada(0, 90));

  await aspettaStato('enter_vr');
  document.querySelector('.sb-popup-tap').click();          /* entraVR del Trainer */
  inviaTesta(testa(0, 0));
  /* Countdown: spada verticale con la presa naturale, sguardo in avanti. */
  sim.posa = posaSpada(0, 90);
  await aspettaStato('live');
  await pausa(100);
}

async function scenari(etichetta) {
  const r = [];
  const P = posaSpada;
  /* A. Subito dopo il countdown: corpo e testa verso -Z. */
  r.push(await misura(etichetta + 'A avanti, 20 gradi su', testa(0, 0), P(0, 20)));
  r.push(await misura(etichetta + 'A ore 3', testa(0, 0), P(90, 0)));
  r.push(await misura(etichetta + 'A ore 9', testa(0, 0), P(-90, 0)));
  r.push(await misura(etichetta + 'A in alto', testa(0, 0), P(0, 90)));
  /* B. Giocatore girato di 30 e di 90 gradi a destra (corpo e testa), spada
     puntata "davanti a se'" e a ore 3 rispetto al corpo. */
  for (const g of [30, 90]) {
    r.push(await misura(etichetta + 'B girato ' + g + ', avanti 20 su', testa(g, 0), P(g, 20)));
    r.push(await misura(etichetta + 'B girato ' + g + ', ore 3', testa(g, 0), P(g + 90, 0)));
  }
  /* C. Solo la testa gira di 30 gradi, spada ferma in avanti. */
  r.push(await misura(etichetta + 'C solo testa 30 a dx', testa(30, 0), P(0, 20)));
  /* D. Solo la testa guarda in basso di 30 gradi. */
  r.push(await misura(etichetta + 'D testa 30 in basso', testa(0, -30), P(0, 20)));
  return r;
}

/* Fendente orizzontale da sinistra a destra (rispetto al corpo) con il
   giocatore girato di `g` gradi: il segno di x_mostrata deve crescere come
   quello di x_attesa. */
async function fendente(g) {
  const r = [];
  for (const rel of [-40, -20, 0, 20, 40]) {
    const m = await misura('girato ' + g + ', lama a ' + rel, testa(g, 0), posaSpada(g + rel, 15));
    r.push({ rel, x_attesa: m.x_attesa, x_mostrata: m.x_mostrata, errore_gradi: m.errore_gradi });
  }
  return r;
}

function stop() { clearInterval(sim.timer); sim.timer = null; }

window.SIM = { run: avvia, scenari, fendente, misura, posaSpada, testa, inviaTesta, sim, stop, muovi, pausa, pacchetto };
