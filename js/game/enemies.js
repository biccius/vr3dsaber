/* ==========================================================================
   enemies.js - i nemici e i colpi dei tiratori.

   Coordinate: quelle della scena del Trainer. La testa sta nell'origine, Y in
   alto, e la vista ruota ma non trasla (chi si allena gira su se stesso).
   Un nemico vive quindi in coordinate CILINDRICHE attorno al giocatore:
     az   azimut in radianti, 0 = -Z, positivo verso destra (+X)
     r    distanza orizzontale dalla testa, in metri
     h    quota rispetto agli occhi (negativo = piu' in basso)
   E' lo stesso azimut di azimutLamaVista() nel Trainer: atan2(x, -z).

   Tipi:
     base       un colpo qualunque lo distrugge
     veloce     piu' piccolo, arriva con una traiettoria a serpentina
     corazzato  lo sfioramento gli toglie solo lo scudo, serve un colpo pieno
     tiratore   si ferma lontano e spara colpi lenti da deviare con la lama;
                dopo tre colpi riprende ad avvicinarsi
   ========================================================================== */
(function () {
'use strict';

var T = window.THREE;

/* m: da qui il nemico carica il colpo. NON e' una costante: la lama e'
   disegnata davanti agli occhi, a una distanza e con una lunghezza che
   dipendono da zoom, FOV e dimensioni dello schermo. Il gioco la ricalcola
   (impostaAttacco) perche' il nemico si fermi sempre DENTRO la portata della
   lama; 1.35 e' il valore sul telefono di prova. */
var R_ATTACCO = 1.35;
/* m: entro questa distanza la lama lo raggiunge: si accende il mirino "a
   portata". Anche questa la ricalcola il gioco (impostaPortata). */
var R_PORTATA = 1.6;
var T_LAMPO_PORTATA = 0.35;
/* DIRETTO (livello a ritmo): non si ferma a caricare, tira dritto; se arriva
   a R_DANNO_DIRETTO senza essere distrutto colpisce, come una nota mancata. */
var R_DANNO_DIRETTO = 0.7;  /* s del lampo bianco all'ingresso in portata */
var T_CARICA = 1.2;         /* s di carica prima di colpire */
var R_TIRATORE = 4.2;       /* m: il tiratore si ferma qui e spara */
var TIRI_MAX = 3;
var T_FRA_TIRI = 2.2;       /* s */
var V_COLPO = 2.6;          /* m/s dei colpi dei tiratori */
var R_COLPO_DANNO = 0.55;   /* m: un colpo arrivato qui ha colpito il giocatore */
var VELOCE_MOLT = 1.15;     /* velocita' del "veloce" rispetto agli altri (era 1.35) */
var VELOCE_SERPENTINA = 16; /* gradi di ondeggiamento da lontano (erano 22) */
/* Pericolo visibile (2026-09-27): colore e bagliore del nemico virano al
   rosso man mano che si avvicina il suo colpo. Da PERICOLO_S secondi al danno
   comincia a scaldarsi; in carica e' rosso pieno e pulsa sempre piu' in fretta. */
var PERICOLO_S = 5;
var C_ROSSO = new T.Color(0xff1a0a), C_BIANCO = new T.Color(0xffffff);
var SPENTO = 0.5;            /* luce del nemico lontano, frazione di quella piena */

var TIPI = {
  base:      { colore: 0xff5a3c, raggio: 0.20, scala: 1.0,  scudo: false, nome: 'drone' },
  veloce:    { colore: 0xffd23c, raggio: 0.15, scala: 0.72, scudo: false, nome: 'veloce' },
  corazzato: { colore: 0xb05cff, raggio: 0.30, scala: 1.0,  scudo: true,  nome: 'corazzato' },
  tiratore:  { colore: 0x4cff7a, raggio: 0.20, scala: 1.0,  scudo: false, nome: 'tiratore' }
};

var geoNucleo = null, geoAnello = null, geoScudo = null, geoColpo = null, geoMirino = null;
var matNucleo = {}, matAnello = {};
var matScudo = null, matColpo = null, matColpoDeviato = null;

function init() {
  geoNucleo = new T.SphereGeometry(0.16, 16, 12);
  geoAnello = new T.TorusGeometry(0.25, 0.022, 8, 36);
  geoScudo = new T.IcosahedronGeometry(0.30, 1);
  geoColpo = new T.SphereGeometry(0.085, 10, 8);     /* era 0.06: si vedeva appena */
  geoMirino = new T.TorusGeometry(0.36, 0.012, 6, 48);
  Object.keys(TIPI).forEach(function (k) {
    var c = TIPI[k].colore;
    matNucleo[k] = new T.MeshBasicMaterial({ color: new T.Color(c).lerp(new T.Color(0xffffff), 0.45), fog: false });
    matAnello[k] = new T.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.9,
      blending: T.AdditiveBlending, depthWrite: false, fog: false });
  });
  matScudo = new T.MeshBasicMaterial({ color: 0x7fb8ff, wireframe: true, transparent: true, opacity: 0.55,
    blending: T.AdditiveBlending, depthWrite: false, fog: false });
  matColpo = new T.MeshBasicMaterial({ color: 0xff3a2a, fog: false });
  matColpoDeviato = new T.MeshBasicMaterial({ color: 0x9ff3ff, fog: false });
}

function posDa(az, r, h, out) {
  return out.set(Math.sin(az) * r, h, -Math.cos(az) * r);
}

/* --- nemico ---------------------------------------------------------------- */
function Nemico(tipo, az, r, h, velocita, scena) {
  var def = TIPI[tipo];
  this.tipo = tipo; this.def = def;
  this.az0 = az; this.az = az; this.r = r; this.h = h;
  /* veloce: era 1.35 volte gli altri; abbassato il 2026-09-27 perche' il
     livello 2, dove compaiono, costava sempre 4 vite */
  this.v = velocita * (tipo === 'veloce' ? VELOCE_MOLT : 1);
  this.raggio = def.raggio;
  this.scudo = def.scudo;
  this.stato = 'avvicina';            /* avvicina | tiro | carica | morto */
  this.tStato = 0; this.eta = 0;
  this.tiri = 0; this.prossimoTiro = 0.8;
  this.tCarica = T_CARICA;            /* il gioco lo allunga se parte fuori vista */
  this.fase = Math.random() * 6.2832;
  this.pos = new T.Vector3();

  var g = new T.Group();
  /* materiali PROPRI: il colore dipende dal pericolo di questo nemico */
  this.matNucleo = matNucleo[tipo].clone();
  this.matAnello = matAnello[tipo].clone();
  this.cNucleo = matNucleo[tipo].color.clone();
  this.cAnello = new T.Color(def.colore);
  this.nucleo = new T.Mesh(geoNucleo, this.matNucleo);
  g.add(this.nucleo);
  this.anello = new T.Mesh(geoAnello, this.matAnello);
  g.add(this.anello);
  /* bagliore: materiale proprio, perche' durante la carica diventa rosso */
  this.bagliore = new T.Sprite(new T.SpriteMaterial({ map: GIOCO_FX.texturaBagliore(), color: def.colore,
    transparent: true, opacity: 0.85, blending: T.AdditiveBlending, depthWrite: false, fog: false }));
  this.bagliore.scale.setScalar(0.95);
  g.add(this.bagliore);
  if (this.scudo) { this.mScudo = new T.Mesh(geoScudo, matScudo); g.add(this.mScudo); }
  /* mirino "a portata": anello sottile bianco rivolto al giocatore */
  this.matMirino = new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0,
    blending: T.AdditiveBlending, depthWrite: false, fog: false });
  this.mirino = new T.Mesh(geoMirino, this.matMirino);
  this.mirino.visible = false;
  g.add(this.mirino);
  g.scale.setScalar(def.scala);
  this.g = g;
  scena.add(g);
  this.aggiornaPosa(0);
}

Nemico.prototype.aggiornaPosa = function (dt) {
  var az = this.az0;
  if (this.tipo === 'veloce') {
    /* Serpentina che si stringe avvicinandosi: da lontano ondeggia di +-22
       gradi, all'arrivo va dritto (altrimenti diventa impossibile da
       prendere proprio quando conta). */
    var amp = VELOCE_SERPENTINA * Math.PI / 180 * Math.min(1, Math.max(0, (this.r - R_ATTACCO) / 3));
    az += Math.sin(this.eta * 2.4 + this.fase) * amp;
  }
  this.az = az;
  posDa(az, this.r, this.h + Math.sin(this.eta * 1.7 + this.fase) * 0.05, this.pos);
  this.g.position.copy(this.pos);
  var giri = 1 + 3 * (this.pericolo || 0);          /* pericoloso = anello che gira svelto */
  this.anello.rotation.x += dt * 1.8 * giri;
  this.anello.rotation.y += dt * 2.6 * giri;
  if (this.mScudo) this.mScudo.rotation.y -= dt * 0.9;
};

/* Ritorna un evento quando serve al gioco: 'danno' (ha colpito il giocatore)
   (quando sparare lo decide il gioco: vedi turnoTiro in game.js). */
Nemico.prototype.aggiorna = function (dt, fermo) {
  this.eta += dt;
  this.tStato += dt;
  var ev = null;
  if (!fermo) {
    if (this.stato === 'avvicina') {
      this.r -= this.v * dt;
      if (this.tipo === 'tiratore' && this.tiri < TIRI_MAX && this.r <= R_TIRATORE) {
        this.r = R_TIRATORE; this.stato = 'tiro'; this.tStato = 0;
      } else if (this.diretto) {
        if (this.r <= R_DANNO_DIRETTO) ev = 'danno';
      } else if (this.r <= R_ATTACCO) {
        /* Arrivato: aspetta il suo turno. A farlo passare in 'carica' e'
           il gioco, un nemico alla volta (vedi turnoCarica in game.js). */
        this.r = R_ATTACCO; this.stato = 'attesa'; this.tStato = 0;
      }
    } else if (this.stato === 'tiro') {
      /* Pronto a sparare: SPARA LO DECIDE IL GIOCO (turnoTiro in game.js),
         come la carica: uno alla volta e solo davanti al giocatore. */
      this.prossimoTiro -= dt;
      if (this.prossimoTiro <= 0 && !this.pronto) { this.pronto = true; this.prontoDa = performance.now(); }
    } else if (this.stato === 'carica') {
      if (this.tStato >= this.tCarica) ev = 'danno';
    }
  }
  /* A PORTATA DI LAMA (2026-09-27): nel cartone la profondita' si legge
     poco e si colpiva quando il nemico "sembrava vicino" ma la lama non ci
     arrivava ancora. Entrato in portata: lampo bianco e mirino fisso. */
  if (!this.aPortata && this.r <= R_PORTATA && this.stato !== 'tiro') {
    this.aPortata = true; this.tPortata = performance.now();
  }
  this.aggiornaPericolo();
  this.aggiornaPosa(dt);
  this.aggiornaMirino();
  return ev;
};

/* Secondi prima che il nemico faccia danno: e' il criterio con cui la
   freccia sceglie chi indicare (il piu' urgente, non il piu' vicino in angolo). */
Nemico.prototype.tempoAlDanno = function () {
  if (this.stato === 'carica') return Math.max(0, this.tCarica - this.tStato);
  /* in attesa del turno: colpira' dopo una carica intera, e non prima */
  if (this.stato === 'attesa') return this.tCarica + 0.5;
  if (this.diretto) return Math.max(0, (this.r - R_DANNO_DIRETTO) / this.v);
  var extra = (this.tipo === 'tiratore' && this.tiri < TIRI_MAX)
    ? (TIRI_MAX - this.tiri) * T_FRA_TIRI : 0;
  var viaggio = this.v > 0 ? Math.max(0, (this.r - R_ATTACCO) / this.v) : 1e6;
  return viaggio + this.tCarica + extra;
};

/* Colore dal pericolo: 0 = colore del tipo, 1 = rosso pieno che sta per
   colpire. Il nucleo si scalda verso il bianco, anello e bagliore verso il
   rosso; il bagliore cresce. In carica pulsa, sempre piu' in fretta. */
Nemico.prototype.aggiornaPericolo = function () {
  var d = Math.max(0, Math.min(1, 1 - this.tempoAlDanno() / PERICOLO_S));
  d = d * d;                                       /* si scalda soprattutto alla fine */
  var puls = 0;
  if (this.stato === 'carica') {
    var k = Math.min(1, this.tStato / this.tCarica);
    d = Math.max(d, 0.75 + 0.25 * k);
    puls = Math.abs(Math.sin(this.tStato * (6 + 14 * k)));
  }
  this.pericolo = d;
  /* Non basta virare al rosso: il drone base e' gia' arancio-rosso. Da
     lontano il nemico e' SPENTO (colore del tipo a SPENTO della luce), poi
     si accende: la luce stessa dice quanto manca al colpo. */
  var luce = SPENTO + (1 - SPENTO) * d;
  this.matAnello.color.copy(this.cAnello).lerp(C_ROSSO, d).multiplyScalar(luce);
  this.matNucleo.color.copy(this.cNucleo).lerp(C_ROSSO, d * 0.7).multiplyScalar(luce).lerp(C_BIANCO, d * puls * 0.5);
  this.bagliore.material.color.copy(this.cAnello).lerp(C_ROSSO, d).multiplyScalar(luce);
  this.bagliore.material.opacity = 0.6 + 0.4 * d;
  this.bagliore.scale.setScalar(0.95 + 0.55 * d + 0.35 * puls);
  this.anello.scale.setScalar(1 + 0.25 * d);
};

Nemico.prototype.aggiornaMirino = function () {
  if (!this.aPortata) return;
  var s = (performance.now() - this.tPortata) / 1000;
  var lampo = Math.max(0, 1 - s / T_LAMPO_PORTATA);
  this.mirino.visible = true;
  this.mirino.lookAt(0, 0, 0);                  /* il giocatore sta nell'origine */
  this.matMirino.opacity = 0.45 + 0.55 * lampo;
  this.mirino.scale.setScalar((1 + 0.6 * lampo) / this.def.scala);
  /* lampo: anche anello e nucleo vanno verso il bianco per un attimo */
  if (lampo > 0) {
    this.matAnello.color.lerp(C_BIANCO, lampo);
    this.matNucleo.color.lerp(C_BIANCO, lampo);
  }
};

/* Il gioco gli da' il permesso: spara (o, con sparato=false, rinuncia al
   colpo perche' e' rimasto troppo a lungo fuori vista). Dopo TIRI_MAX colpi
   riprende ad avvicinarsi e combatte corpo a corpo. */
Nemico.prototype.spara = function () {
  this.pronto = false;
  this.tiri++; this.prossimoTiro = T_FRA_TIRI;
  if (this.tiri >= TIRI_MAX) { this.stato = 'avvicina'; this.tStato = 0; }
};

Nemico.prototype.togliScudo = function () {
  if (!this.scudo) return false;
  this.scudo = false;
  this.raggio = 0.2;
  if (this.mScudo) { this.g.remove(this.mScudo); this.mScudo = null; }
  return true;
};

Nemico.prototype.rimuovi = function (scena) {
  this.stato = 'morto';
  scena.remove(this.g);
  this.bagliore.material.dispose();
  this.matNucleo.dispose();
  this.matAnello.dispose();
  this.matMirino.dispose();
};

/* --- colpo di un tiratore --------------------------------------------------- */
var BERSAGLIO = new T.Vector3(0, -0.15, 0);

/* Scia del proiettile: SCIA_COLPO bagliori sempre piu' piccoli nelle
   posizioni passate, cosi' si vede da dove arriva. */
var SCIA_COLPO = 6;

function Colpo(da, scena) {
  this.pos = da.clone();
  this.vel = BERSAGLIO.clone().sub(da).normalize().multiplyScalar(V_COLPO);
  this.m = new T.Mesh(geoColpo, matColpo);
  this.alone = new T.Sprite(new T.SpriteMaterial({ map: GIOCO_FX.texturaBagliore(), color: 0xff4030,
    transparent: true, opacity: 0.9, blending: T.AdditiveBlending, depthWrite: false, fog: false }));
  this.alone.scale.setScalar(0.6);
  this.m.add(this.alone);
  this.m.position.copy(this.pos);
  this.matScia = new T.SpriteMaterial({ map: GIOCO_FX.texturaBagliore(), color: 0xff5a30,
    transparent: true, opacity: 0.55, blending: T.AdditiveBlending, depthWrite: false, fog: false });
  this.scia = [];
  this.storia = [];
  for (var i = 0; i < SCIA_COLPO; i++) {
    var sp = new T.Sprite(this.matScia);
    sp.scale.setScalar(0.34 * (1 - i / SCIA_COLPO));
    sp.position.copy(this.pos);
    scena.add(sp);
    this.scia.push(sp);
  }
  this.scena = scena;
  this.az = Math.atan2(this.pos.x, -this.pos.z);
  this.raggio = 0.16;                  /* era 0.12: deviarlo era difficile */
  this.deviato = false; this.tDeviato = 0;
  this.vivo = true;
  scena.add(this.m);
}

/* Ritorna 'danno' se ha raggiunto il giocatore. */
Colpo.prototype.aggiorna = function (dt, fermo) {
  if (!fermo) this.pos.addScaledVector(this.vel, dt);
  this.m.position.copy(this.pos);
  this.az = Math.atan2(this.pos.x, -this.pos.z);
  this.storia.unshift(this.pos.clone());
  if (this.storia.length > SCIA_COLPO * 2) this.storia.length = SCIA_COLPO * 2;
  for (var i = 0; i < this.scia.length; i++) {
    var p = this.storia[Math.min(this.storia.length - 1, (i + 1) * 2)];
    if (p) this.scia[i].position.copy(p);
  }
  if (this.deviato) {
    this.tDeviato += dt;
    this.alone.material.opacity = Math.max(0, 0.9 - this.tDeviato);
    if (this.tDeviato > 1) this.vivo = false;
    return null;
  }
  if (this.pos.distanceTo(BERSAGLIO) < R_COLPO_DANNO) { this.vivo = false; return 'danno'; }
  return null;
};

/* Per la freccia: quanto manca prima che arrivi addosso. */
Colpo.prototype.tempoAlDanno = function () {
  if (this.deviato || !this.vivo) return 1e6;
  return Math.max(0, (this.pos.distanceTo(BERSAGLIO) - R_COLPO_DANNO) / V_COLPO);
};

Colpo.prototype.devia = function () {
  this.deviato = true;
  /* Rimbalza indietro, piu' veloce, con un po' di dispersione. */
  this.vel.negate().multiplyScalar(1.6);
  this.vel.x += (Math.random() - 0.5) * 2; this.vel.y += Math.random() * 1.5;
  this.m.material = matColpoDeviato;
  this.alone.material.color.set(0x9ff3ff);
  this.matScia.color.set(0x9ff3ff);
};

Colpo.prototype.rimuovi = function (scena) {
  scena.remove(this.m);
  this.alone.material.dispose();
  for (var i = 0; i < this.scia.length; i++) scena.remove(this.scia[i]);
  this.matScia.dispose();
};

/* Campioni per il preriscaldamento (index.html, preriscalda): un nemico per
   tipo e un colpo, deviato compreso, da disegnare una volta fuori schermo
   all'avvio, cosi' shader, geometrie e texture sono gia' sulla GPU al primo
   nemico vero. Tolti dalla scena ma MAI dispose: i loro materiali tengono vivi
   i programmi shader, che altrimenti three.js butterebbe quando muore l'ultimo
   nemico di un tipo, per ricompilarli (scatto) alla nascita successiva. */
var campioniVivi = [];
function campioni(scena) {
  var tutti = [];
  Object.keys(TIPI).forEach(function (k) {
    var n = new Nemico(k, 0, 3, 0, 1, scena);
    n.mirino.visible = true;
    tutti.push(n.g);
  });
  var c = new Colpo(new T.Vector3(0, 0, -3), scena);
  var dev = new T.Mesh(geoColpo, matColpoDeviato);
  scena.add(dev);
  tutti.push(c.m, dev);
  tutti = tutti.concat(c.scia);
  campioniVivi.push(tutti);
  return function togli() { tutti.forEach(function (o) { scena.remove(o); }); };
}

window.GIOCO_NEMICI = {
  init: init, Nemico: Nemico, Colpo: Colpo, TIPI: TIPI, campioni: campioni,
  T_CARICA: T_CARICA, posDa: posDa,
  attacco: function () { return R_ATTACCO; },
  impostaAttacco: function (r) { if (isFinite(r) && r > 0.3) R_ATTACCO = r; },
  impostaPortata: function (r) { if (isFinite(r) && r > 0.3) R_PORTATA = Math.max(r, R_ATTACCO); }
};

})();
