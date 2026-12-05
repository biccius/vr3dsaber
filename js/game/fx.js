/* ==========================================================================
   fx.js - esplosioni, sfioramenti, onda d'urto, scintille dell'accensione.

   Tutto in POOL creati una volta sola: durante una partita non si alloca
   niente, e sul telefono il garbage collector che parte a meta' ondata e'
   uno scatto che si vede. La scena si disegna due volte (un occhio ciascuno),
   quindi i conteggi di particelle restano bassi.

   Fusione additiva e depthWrite spento su tutto quello che brilla: i bagliori
   si sommano invece di coprirsi, e non tagliano i nemici che stanno dietro.
   ========================================================================== */
(function () {
'use strict';

var T = window.THREE;

var N_ESPL = 8;           /* esplosioni contemporanee al massimo */
var N_PART = 60;          /* particelle per esplosione */
var N_SCHEGGE = 7;
var VITA_FUOCO = 0.6;     /* s */
var VITA_SCHEGGE = 0.75;
var VITA_FLASH = 0.23;
var VITA_ANELLO = 0.3;
var VITA_META = 0.75;     /* le due meta' dello sfioramento */
var GRAVITA = -6;         /* m/s^2: piu' leggera di quella vera, cadono meglio */

var scene = null;
var texBagliore = null;

/* Bagliore radiale su canvas: la stessa texture per lampi, nemici e scintille. */
function texturaBagliore() {
  if (texBagliore) return texBagliore;
  var c = document.createElement('canvas');
  c.width = c.height = 64;
  var g = c.getContext('2d');
  var r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.25, 'rgba(255,255,255,0.75)');
  r.addColorStop(0.6, 'rgba(255,255,255,0.18)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  texBagliore = new T.CanvasTexture(c);
  return texBagliore;
}

function matAdditivo(col, opac) {
  return new T.MeshBasicMaterial({ color: col, transparent: true, opacity: opac === undefined ? 1 : opac,
    blending: T.AdditiveBlending, depthWrite: false, fog: false, side: T.DoubleSide });
}

/* --- particelle di un'esplosione ----------------------------------------- */
function SistemaParticelle(n, dimensione) {
  this.n = n;
  this.pos = new Float32Array(n * 3);
  this.col = new Float32Array(n * 3);
  this.vel = new Float32Array(n * 3);
  this.vita = new Float32Array(n);
  this.geo = new T.BufferGeometry();
  this.geo.setAttribute('position', new T.BufferAttribute(this.pos, 3));
  this.geo.setAttribute('color', new T.BufferAttribute(this.col, 3));
  this.mat = new T.PointsMaterial({ size: dimensione, map: texturaBagliore(), vertexColors: true,
    transparent: true, blending: T.AdditiveBlending, depthWrite: false, fog: false, sizeAttenuation: true });
  this.punti = new T.Points(this.geo, this.mat);
  this.punti.frustumCulled = false;
  this.punti.visible = false;
  this.t = 0; this.durata = 1; this.attivo = false;
  this.caldo = true;                       /* bianco -> ambra -> rosso */
  this.tinta = new T.Color(1, 1, 1);
}

SistemaParticelle.prototype.lancia = function (centro, vMin, vMax, durata, caldo, tinta) {
  for (var i = 0; i < this.n; i++) {
    /* direzione uniforme sulla sfera */
    var u = Math.random() * 2 - 1, a = Math.random() * 6.2832, s = Math.sqrt(1 - u * u);
    var v = vMin + Math.random() * (vMax - vMin);
    this.vel[i * 3] = s * Math.cos(a) * v;
    this.vel[i * 3 + 1] = u * v;
    this.vel[i * 3 + 2] = s * Math.sin(a) * v;
    this.pos[i * 3] = centro.x; this.pos[i * 3 + 1] = centro.y; this.pos[i * 3 + 2] = centro.z;
    this.vita[i] = durata * (0.55 + Math.random() * 0.45);
  }
  this.t = 0; this.durata = durata; this.attivo = true; this.caldo = caldo;
  if (tinta) this.tinta.copy(tinta); else this.tinta.setRGB(1, 1, 1);
  this.punti.visible = true;
  this.aggiornaColori();
  this.geo.attributes.position.needsUpdate = true;
};

SistemaParticelle.prototype.aggiornaColori = function () {
  for (var i = 0; i < this.n; i++) {
    var k = Math.min(1, this.t / this.vita[i]);     /* 0 appena nata, 1 spenta */
    var luce = Math.max(0, 1 - k);
    var r, g, b;
    if (this.caldo) {
      /* Una favilla vera: bianca, poi ambra, poi rossa mentre si spegne. */
      r = 1;
      g = k < 0.35 ? 1 - k * 0.8 : Math.max(0.15, 0.72 - (k - 0.35) * 1.2);
      b = k < 0.2 ? 1 - k * 4 : 0.05;
    } else {
      r = this.tinta.r; g = this.tinta.g; b = this.tinta.b;
    }
    this.col[i * 3] = r * luce; this.col[i * 3 + 1] = g * luce; this.col[i * 3 + 2] = b * luce;
  }
  this.geo.attributes.color.needsUpdate = true;
};

SistemaParticelle.prototype.aggiorna = function (dt) {
  if (!this.attivo) return;
  this.t += dt;
  /* Attrito: si spengono frenando, non in linea retta. 0.94 per fotogramma
     da 16 ms, riportato al dt reale. */
  var attr = Math.pow(0.94, dt * 60);
  for (var i = 0; i < this.n; i++) {
    var j = i * 3;
    this.vel[j] *= attr; this.vel[j + 1] = this.vel[j + 1] * attr + GRAVITA * 0.25 * dt; this.vel[j + 2] *= attr;
    this.pos[j] += this.vel[j] * dt; this.pos[j + 1] += this.vel[j + 1] * dt; this.pos[j + 2] += this.vel[j + 2] * dt;
  }
  this.geo.attributes.position.needsUpdate = true;
  this.aggiornaColori();
  if (this.t >= this.durata) { this.attivo = false; this.punti.visible = false; }
};

/* --- un'esplosione completa: particelle, lampo, schegge, anello ---------- */
function Esplosione() {
  this.part = new SistemaParticelle(N_PART, 0.11);
  this.flash = new T.Sprite(new T.SpriteMaterial({ map: texturaBagliore(), color: 0xffffff,
    transparent: true, blending: T.AdditiveBlending, depthWrite: false, fog: false }));
  this.flash.visible = false;
  this.anello = new T.Mesh(Esplosione.geoAnello, matAdditivo(0xffe2a0, 1));
  this.anello.visible = false;
  this.schegge = [];
  for (var i = 0; i < N_SCHEGGE; i++) {
    var m = new T.Mesh(Esplosione.geoScheggia, new T.MeshBasicMaterial({ color: 0xffb060, transparent: true, fog: false }));
    m.visible = false;
    this.schegge.push({ m: m, v: new T.Vector3(), rot: new T.Vector3() });
  }
  this.t = 0; this.attivo = false; this.scala = 1;
}
Esplosione.geoAnello = null;
Esplosione.geoScheggia = null;

Esplosione.prototype.aggiungiA = function (sc) {
  sc.add(this.part.punti); sc.add(this.flash); sc.add(this.anello);
  this.schegge.forEach(function (s) { sc.add(s.m); });
};

Esplosione.prototype.lancia = function (pos, colore, scala) {
  this.scala = scala || 1;
  this.part.lancia(pos, 0.8 * this.scala, 3.2 * this.scala, VITA_FUOCO, true);
  this.flash.position.copy(pos);
  this.flash.material.color.set(0xffffff);
  this.flash.visible = true;
  this.anello.position.copy(pos);
  this.anello.lookAt(0, 0, 0);                   /* sempre di faccia al giocatore */
  this.anello.material.color.set(colore || 0xffe2a0);
  this.anello.visible = true;
  for (var i = 0; i < this.schegge.length; i++) {
    var s = this.schegge[i];
    s.m.position.copy(pos);
    s.v.set(Math.random() * 2 - 1, Math.random() * 1.4 - 0.2, Math.random() * 2 - 1).normalize()
      .multiplyScalar((1.2 + Math.random() * 2.2) * this.scala);
    s.rot.set(Math.random() * 12 - 6, Math.random() * 12 - 6, Math.random() * 12 - 6);
    s.m.material.color.set(colore || 0xffb060);
    s.m.material.opacity = 1;
    s.m.scale.setScalar(this.scala);
    s.m.visible = true;
  }
  this.t = 0; this.attivo = true;
};

Esplosione.prototype.aggiorna = function (dt) {
  if (!this.attivo) return;
  this.t += dt;
  var t = this.t;
  this.part.aggiorna(dt);

  /* lampo: si gonfia in 80 ms, poi si spegne */
  if (t < VITA_FLASH) {
    var kf = t < 0.08 ? t / 0.08 : 1 - (t - 0.08) / (VITA_FLASH - 0.08);
    this.flash.scale.setScalar((0.4 + 1.4 * Math.min(1, t / 0.08)) * this.scala);
    this.flash.material.opacity = Math.max(0, kf);
  } else this.flash.visible = false;

  if (t < VITA_ANELLO) {
    var ka = t / VITA_ANELLO;
    this.anello.scale.setScalar((0.2 + 1.3 * ka) * this.scala);
    this.anello.material.opacity = 1 - ka;
  } else this.anello.visible = false;

  var vivo = this.part.attivo || t < VITA_ANELLO || t < VITA_FLASH;
  for (var i = 0; i < this.schegge.length; i++) {
    var s = this.schegge[i];
    if (!s.m.visible) continue;
    s.v.y += GRAVITA * dt;
    s.m.position.addScaledVector(s.v, dt);
    s.m.rotation.x += s.rot.x * dt; s.m.rotation.y += s.rot.y * dt; s.m.rotation.z += s.rot.z * dt;
    var ks = t / VITA_SCHEGGE;
    s.m.material.opacity = Math.max(0, 1 - ks * ks);
    if (ks >= 1) s.m.visible = false; else vivo = true;
  }
  if (!vivo) this.attivo = false;
};

/* --- sfioramento: il drone si apre in due meta' che cadono ---------------- */
function DueMeta() {
  this.a = new T.Mesh(DueMeta.geo, new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, fog: false }));
  this.b = new T.Mesh(DueMeta.geo, new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, fog: false }));
  this.a.visible = this.b.visible = false;
  this.va = new T.Vector3(); this.vb = new T.Vector3();
  this.scintille = new SistemaParticelle(22, 0.07);
  this.t = 0; this.attivo = false;
}
DueMeta.geo = null;

DueMeta.prototype.aggiungiA = function (sc) { sc.add(this.a); sc.add(this.b); sc.add(this.scintille.punti); };

DueMeta.prototype.lancia = function (pos, colore, raggio, asseTaglio) {
  var s = raggio / 0.16;
  [this.a, this.b].forEach(function (m) {
    m.position.copy(pos); m.scale.setScalar(s);
    m.material.color.set(colore); m.material.opacity = 1; m.visible = true;
  });
  /* Le due meta' si separano perpendicolarmente al taglio. */
  this.a.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), asseTaglio);
  this.b.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), asseTaglio.clone().negate());
  this.va.copy(asseTaglio).multiplyScalar(0.9);
  this.vb.copy(asseTaglio).multiplyScalar(-0.9);
  this.scintille.lancia(pos, 0.6, 2.0, 0.45, false, new T.Color(1, 0.85, 0.3));
  this.t = 0; this.attivo = true;
};

DueMeta.prototype.aggiorna = function (dt) {
  if (!this.attivo) return;
  this.t += dt;
  this.scintille.aggiorna(dt);
  this.va.y += GRAVITA * dt; this.vb.y += GRAVITA * dt;
  this.a.position.addScaledVector(this.va, dt);
  this.b.position.addScaledVector(this.vb, dt);
  this.a.rotation.z += 3 * dt; this.b.rotation.z -= 3 * dt;
  var k = this.t / VITA_META;
  this.a.material.opacity = this.b.material.opacity = Math.max(0, 1 - k);
  if (k >= 1) { this.a.visible = this.b.visible = false; this.attivo = false; }
};

/* --- onda d'urto: una sfera che si allarga dal giocatore ----------------- */
function Onda() {
  this.m = new T.Mesh(new T.SphereGeometry(1, 32, 16),
    new T.MeshBasicMaterial({ color: 0xbff6ff, transparent: true, opacity: 0.5, wireframe: true,
      blending: T.AdditiveBlending, depthWrite: false, fog: false, side: T.BackSide }));
  this.m.visible = false;
  this.t = 0; this.attivo = false; this.raggio = 0;
}
Onda.VEL = 11;            /* m/s */
Onda.RAGGIO_MAX = 12;

Onda.prototype.lancia = function () { this.t = 0; this.raggio = 0.3; this.attivo = true; this.m.visible = true; };
Onda.prototype.aggiorna = function (dt) {
  if (!this.attivo) return;
  this.t += dt;
  this.raggio = 0.3 + Onda.VEL * this.t;
  this.m.scale.setScalar(this.raggio);
  this.m.rotation.y += dt * 0.8;
  this.m.material.opacity = 0.55 * Math.max(0, 1 - this.raggio / Onda.RAGGIO_MAX);
  if (this.raggio >= Onda.RAGGIO_MAX) { this.attivo = false; this.m.visible = false; }
};

/* --- modulo ---------------------------------------------------------------- */
var esplosioni = [], meta = [], onda = null, scintille = null;
var iEsp = 0, iMeta = 0;

function init(sc) {
  scene = sc;
  Esplosione.geoAnello = new T.RingGeometry(0.85, 1.0, 40);
  Esplosione.geoScheggia = new T.TetrahedronGeometry(0.035);
  DueMeta.geo = new T.SphereGeometry(0.16, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  for (var i = 0; i < N_ESPL; i++) { var e = new Esplosione(); e.aggiungiA(sc); esplosioni.push(e); }
  for (var j = 0; j < 4; j++) { var m = new DueMeta(); m.aggiungiA(sc); meta.push(m); }
  onda = new Onda(); sc.add(onda.m);
  /* scintille dell'accensione: un sistema solo, riempito a getto continuo */
  scintille = new SistemaParticelle(80, 0.05);
  scintille.continuo = 0;
  sc.add(scintille.punti);
}

function esplodi(pos, colore, scala) {
  var e = esplosioni[iEsp]; iEsp = (iEsp + 1) % esplosioni.length;
  e.lancia(pos, colore, scala);
}

function taglia(pos, colore, raggio, asse) {
  var m = meta[iMeta]; iMeta = (iMeta + 1) % meta.length;
  m.lancia(pos, colore, raggio, asse);
}

function lanciaOnda() { onda.lancia(); }
function raggioOnda() { return onda.attivo ? onda.raggio : -1; }

/* Scintille sulla punta mentre la lama esce dall'elsa: tre per fotogramma,
   in un buffer circolare. Vivono nel mondo, non attaccate alla lama. */
var iScint = 0;
function scintilla(pos) {
  var s = scintille, i = iScint; iScint = (iScint + 1) % s.n;
  s.pos[i * 3] = pos.x; s.pos[i * 3 + 1] = pos.y; s.pos[i * 3 + 2] = pos.z;
  var a = Math.random() * 6.2832, u = Math.random() * 2 - 1, r = Math.sqrt(1 - u * u), v = 0.5 + Math.random() * 1.6;
  s.vel[i * 3] = r * Math.cos(a) * v; s.vel[i * 3 + 1] = u * v; s.vel[i * 3 + 2] = r * Math.sin(a) * v;
  s.vita[i] = 0.3 + Math.random() * 0.25;
  s.eta = s.eta || new Float32Array(s.n);
  s.eta[i] = 0;
  s.punti.visible = true;
}

function aggiornaScintille(dt) {
  var s = scintille;
  if (!s.punti.visible || !s.eta) return;
  var attr = Math.pow(0.94, dt * 60), vive = 0;
  for (var i = 0; i < s.n; i++) {
    var j = i * 3;
    s.eta[i] += dt;
    var k = s.vita[i] > 0 ? s.eta[i] / s.vita[i] : 1;
    if (k >= 1) { s.col[j] = s.col[j + 1] = s.col[j + 2] = 0; continue; }
    vive++;
    s.vel[j] *= attr; s.vel[j + 1] *= attr; s.vel[j + 2] *= attr;
    s.pos[j] += s.vel[j] * dt; s.pos[j + 1] += s.vel[j + 1] * dt; s.pos[j + 2] += s.vel[j + 2] * dt;
    /* bianco da giovane, ambra da vecchia */
    s.col[j] = 1 - k * 0.1; s.col[j + 1] = 1 - k * 0.45; s.col[j + 2] = Math.max(0, 1 - k * 1.6);
  }
  s.geo.attributes.position.needsUpdate = true;
  s.geo.attributes.color.needsUpdate = true;
  if (!vive) s.punti.visible = false;
  s.vive = vive;
}

function aggiorna(dt) {
  if (!scene) return;
  for (var i = 0; i < esplosioni.length; i++) esplosioni[i].aggiorna(dt);
  for (var j = 0; j < meta.length; j++) meta[j].aggiorna(dt);
  onda.aggiorna(dt);
  aggiornaScintille(dt);
}

/* Per le verifiche: quante cose stanno brillando in questo momento. */
function contaAttivi() {
  var n = 0;
  esplosioni.forEach(function (e) { if (e.attivo) n++; });
  meta.forEach(function (m) { if (m.attivo) n++; });
  return { esplosioni: n, onda: onda.attivo, scintille: scintille.vive || 0 };
}

function spegniTutto() {
  esplosioni.forEach(function (e) {
    e.attivo = false; e.part.attivo = false; e.part.punti.visible = false;
    e.flash.visible = false; e.anello.visible = false;
    e.schegge.forEach(function (s) { s.m.visible = false; });
  });
  meta.forEach(function (m) { m.attivo = false; m.a.visible = m.b.visible = false; m.scintille.punti.visible = false; });
  onda.attivo = false; onda.m.visible = false;
}

window.GIOCO_FX = {
  init: init, aggiorna: aggiorna, esplodi: esplodi, taglia: taglia,
  lanciaOnda: lanciaOnda, raggioOnda: raggioOnda, scintilla: scintilla,
  texturaBagliore: texturaBagliore, contaAttivi: contaAttivi, spegniTutto: spegniTutto
};

})();
