/* ==========================================================================
   sim_ritmo.js - giocabilita' del livello a ritmo (livello 7) con un
   giocatore AUTOMATICO dai limiti umani.

     await import('./test/sim_battaglia.js?t=' + Date.now());
     await import('./test/sim_ritmo.js?t=' + Date.now());
     await BATT.calibrazione(); await BATT.partenza(); await BATT.rito();
     const r = await RITMO.prova({ reazioneMs: 300, giroDps: 220 });

   Il giocatore:
   - si accorge di un nemico solo reazioneMs dopo la sua nascita (anche di
     quelli alle spalle: nel gioco vero li annunciano freccia e voce);
   - gira la testa verso il piu' urgente a giroDps al massimo;
   - quando il nemico e' A PORTATA ed entro 15 gradi dallo sguardo da' un
     fendente di 80 gradi attraverso di lui, all'altezza giusta, in
     fendenteMs, poi recupera per recuperoMs;
   - nelle pause tiene la lama davanti, orizzontale e ferma (ricentraggio).
   Vite infinite: si contano i danni, non si perde.
   ========================================================================== */
const DEG = Math.PI / 180;
const pausa = BATT.pausa;

function wrap(d) { while (d > 180) d -= 360; while (d <= -180) d += 360; return d; }
function azTestaGradi() { return azimutTesta() / DEG; }

async function prova(opt) {
  const o = Object.assign({ reazioneMs: 300, giroDps: 220, fendenteMs: 130, recuperoMs: 180, erroreGradi: 0, maxS: 150 }, opt || {});
  const G = GIOCO._G();
  const L = GIOCO_LIVELLI[GIOCO_LIVELLI.length - 1];
  /* dritti al livello a ritmo */
  G.nemici.slice().forEach(n => n.rimuovi(scene)); G.nemici.length = 0;
  G.livello = GIOCO_LIVELLI.length; G.vite = 999; G.uccisi = 0; G.ondata = 0; G.natiOndata = 0; G.nati = 0;
  G.riferimentoOk = true; G.stat.danni = 0; G.stat.pieni = 0; G.stat.sfiorati = 0;
  let yaw = 0;
  SIM.inviaTesta(SIM.testa(yaw, 0));
  SIM.sim.posa = SIM.posaSpada(yaw, 0);
  await pausa(200);
  /* il gioco misura la testa in un suo riferimento: si ricava lo scarto fra
     l'imbardata data alla testa simulata e l'azimut che il gioco ne legge */
  SIM.inviaTesta(SIM.testa(90, 0)); await pausa(250);
  const a90 = azTestaGradi();
  SIM.inviaTesta(SIM.testa(0, 0)); await pausa(250);
  const a0 = azTestaGradi();
  const scala = wrap(a90 - a0) / 90;
  const daGioco = az => wrap(az - a0) / scala;          /* azimut del gioco -> imbardata simulata */
  G.A0 = azimutTesta();
  G.prossimaNascita = 0.6;
  GIOCO._vai('gioco');

  const visto = new Map();
  const ondate = [];
  let corrente = { ondata: 1, t0: performance.now(), danni0: G.stat.danni, uccisi0: G.uccisi, fendenti: 0, colpiti: 0 };
  let pausaDa = null;
  let occupatoFino = 0;
  const t0 = performance.now();
  let ultimo = performance.now();

  while (performance.now() - t0 < o.maxS * 1000) {
    const stato = GIOCO.stato();
    const ora = performance.now(), dt = (ora - ultimo) / 1000; ultimo = ora;
    if (stato === 'livello_ok' || stato === 'vittoria' || stato === 'riepilogo') break;

    if (stato === 'ondata' || stato === 'riallinea') {
      /* pausa: chiude i conti dell'ondata e ricentra */
      if (!pausaDa) {
        pausaDa = ora;
        corrente.durata_s = +((ora - corrente.t0) / 1000).toFixed(1);
        corrente.danni = G.stat.danni - corrente.danni0;
        corrente.uccisi = G.uccisi - corrente.uccisi0;
        ondate.push(corrente);
      }
      SIM.sim.gz = 0; SIM.sim.gx = 0;
      SIM.sim.posa = SIM.posaSpada(yaw, 0);
      await pausa(20);
      continue;
    }
    if (pausaDa && stato === 'gioco') {
      corrente = { ondata: G.ondata + 1, t0: ora, danni0: G.stat.danni, uccisi0: G.uccisi, fendenti: 0, colpiti: 0,
                   pausa_s: +((ora - pausaDa) / 1000).toFixed(1) };
      pausaDa = null;
    }

    /* nemici che il giocatore "conosce" */
    let bersaglio = null, tta = Infinity;
    for (const n of G.nemici) {
      if (!visto.has(n)) visto.set(n, ora);
      if (ora - visto.get(n) < o.reazioneMs) continue;
      const x = n.tempoAlDanno();
      if (x < tta) { tta = x; bersaglio = n; }
    }
    if (bersaglio) {
      const az = daGioco(bersaglio.az / DEG);
      const diff = wrap(az - yaw);
      const passo = o.giroDps * dt;
      yaw = Math.abs(diff) <= passo ? az : yaw + Math.sign(diff) * passo;
      SIM.inviaTesta(SIM.testa(yaw, 0));
      const inVista = Math.abs(wrap(az - yaw)) <= 15;
      if (ora >= occupatoFino && inVista && bersaglio.aPortata) {
        /* fendente di 80 gradi attraverso il nemico, alla sua altezza */
        const err = () => (Math.random() * 2 - 1) * o.erroreGradi;
        const pitch = Math.atan2(bersaglio.h + 0.09, bersaglio.r) / DEG + err();
        const azF = az + err();
        const verso = corrente.fendenti % 2 ? -1 : 1;
        const passi = Math.max(4, Math.round(o.fendenteMs / 16));
        const dps = 80 / (o.fendenteMs / 1000);
        const prima = G.uccisi;
        for (let i = 0; i <= passi; i++) {
          SIM.sim.gz = -verso * Math.max(dps, 650);
          SIM.sim.posa = SIM.posaSpada(azF - verso * 40 + verso * 80 * i / passi, pitch);
          await pausa(16);
        }
        SIM.sim.gz = 0;
        corrente.fendenti++;
        await pausa(40);
        if (G.uccisi > prima) corrente.colpiti++;
        occupatoFino = performance.now() + o.recuperoMs;
        continue;
      }
      /* in guardia: lama davanti, leggermente alzata */
      SIM.sim.posa = SIM.posaSpada(yaw, 20);
    } else {
      SIM.sim.posa = SIM.posaSpada(yaw, 20);
    }
    await pausa(20);
  }
  /* ultima ondata */
  if (!pausaDa) {
    corrente.durata_s = +((performance.now() - corrente.t0) / 1000).toFixed(1);
    corrente.danni = G.stat.danni - corrente.danni0;
    corrente.uccisi = G.uccisi - corrente.uccisi0;
    ondate.push(corrente);
  }
  SIM.sim.gz = 0;
  return {
    opt: o, mappa: { a0: +a0.toFixed(1), scala: +scala.toFixed(3) }, stato: GIOCO.stato(), durata_s: +((performance.now() - t0) / 1000).toFixed(1),
    uccisi: G.uccisi, danni: G.stat.danni, pieni: G.stat.pieni, sfiorati: G.stat.sfiorati,
    ondate: ondate.map(w => ({ ondata: w.ondata, dir: (L.ritmo[w.ondata - 1] || {}).dir, uccisi: w.uccisi, danni: w.danni,
                               fendenti: w.fendenti, colpiti: w.colpiti, durata_s: w.durata_s, pausaPrima_s: w.pausa_s }))
  };
}

window.RITMO = { prova };
