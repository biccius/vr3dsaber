/* ==========================================================================
   rollcal.js - calibrazione dei roll (lightsaber_roll_calib).

   Il roll dell'onda d'urto lo riconosce il firmware con UNA soglia, ricavata
   dal piu' forte dei due versi della sua calibrazione. Nelle partite vere
   (2026-09-29 e 2026-10-01) i roll in un verso arrivavano a 1200-2300 dps e
   quelli nell'altro a 520-920: con la soglia unica i secondi passavano 4 volte
   su 13. Qui l'app impara come rolla QUESTO giocatore in ciascun verso: tre
   roll in un verso e tre nell'altro, a spada tenuta come in gioco. Il gioco
   (game_blast_roll_source = app) usa poi una soglia per verso.

   Il firmware non si tocca: il roll di PARTENZA resta suo, e la spada e' in
   battaglia non armata, quindi qui i roll non accendono niente.

   Convenzione dei versi: quella del firmware, gyroY < 0 = orario. La prima
   serie accetta il verso che il giocatore sceglie, la seconda pretende
   l'altro: cosi' non si sbaglia per come si guarda la spada.
   ========================================================================== */
(function () {
'use strict';

var NS = window.SaberBLE = window.SaberBLE || {};
var C = NS._config;

var PER_VERSO = 3;
var PREP_MS = 3000;
var INIZIO_DPS = 300;       /* un roll comincia qui (sotto la soglia del gioco) */
var DOMINANZA = 1.5;        /* gyroY almeno 1.5 volte la rotazione laterale */
var FINE_DPS = 150, FINE_MS = 200;
var TEMPO_MAX_MS = 45000;   /* per serie: poi si chiude con quello che c'e' */
var UI_MS = 150;

function P(k, def) { var c = C.cfg(); return (c && c[k] !== undefined) ? c[k] : def; }
function verso(gy) { return gy < 0 ? 'orario' : 'antiorario'; }
function altro(v) { return v === 'orario' ? 'antiorario' : 'orario'; }

var st = null, hooks = {};

function start(h) {
  hooks = h || {};
  var ora = performance.now();
  st = {
    fase: 'prep', prepFine: ora + PREP_MS,
    serie: 0, versoSerie: null, serieT0: 0,
    roll: null,               /* roll in corso */
    rolls: { orario: [], antiorario: [] },
    ultimo: null, sbagliato: false, gy: 0,
    msg: '', uiT: 0, finito: false, perVerso: PER_VERSO
  };
  notifica(true);
  return st;
}

function push(p) {
  if (!st || st.finito) return;
  var ora = performance.now();
  var gy = p.gy, lat = Math.sqrt(p.gx * p.gx + p.gz * p.gz);
  st.gy = gy;

  if (st.fase === 'prep') {
    st.msg = 'Prendi la spada in mano come in gioco';
    if (ora >= st.prepFine) { st.fase = 'serie'; st.serie = 1; st.serieT0 = ora; }
    notifica(false);
    return;
  }

  /* --- un roll: da |gy| >= INIZIO_DPS e dominante, fino alla calma ------ */
  if (!st.roll) {
    if (Math.abs(gy) >= INIZIO_DPS && Math.abs(gy) >= DOMINANZA * lat) {
      st.roll = { t0: ora, picco: gy, lat: lat, calmoDa: 0 };
    }
  } else {
    var r = st.roll;
    if (Math.abs(gy) > Math.abs(r.picco) && Math.abs(gy) >= DOMINANZA * lat) r.picco = gy;
    if (ora - r.t0 < 600 && lat > r.lat) r.lat = lat;
    if (Math.abs(gy) < FINE_DPS) {
      if (!r.calmoDa) r.calmoDa = ora;
      if (ora - r.calmoDa >= FINE_MS) { chiudiRoll(r, ora); st.roll = null; }
    } else {
      r.calmoDa = 0;
    }
  }

  if (st.fase === 'serie') {
    var v = st.versoSerie;
    var n = v ? st.rolls[v].length : 0;
    if (st.sbagliato) st.msg = 'Verso sbagliato: ora nell\'altro verso';
    else if (!v) st.msg = 'Fai ' + PER_VERSO + ' roll decisi in un verso, come per l\'onda d\'urto';
    else st.msg = 'Roll ' + (v === 'orario' ? 'ORARI' : 'ANTIORARI') + ': ' + n + ' / ' + PER_VERSO;
    if (ora - st.serieT0 > TEMPO_MAX_MS) prossimaSerie(ora);
  }
  notifica(false);
}

function chiudiRoll(r, ora) {
  var v = verso(r.picco);
  var x = { dps: Math.round(Math.abs(r.picco)), laterale: Math.round(r.lat),
            ms: Math.round((r.calmoDa || ora) - r.t0) };
  /* la prima serie sceglie il verso, la seconda vuole l'altro */
  if (!st.versoSerie) st.versoSerie = v;
  if (v !== st.versoSerie) { st.sbagliato = true; st.ultimo = { verso: v, scartato: true, dps: x.dps }; return; }
  st.sbagliato = false;
  st.rolls[v].push(x);
  st.ultimo = { verso: v, dps: x.dps };
  if (hooks.roll) hooks.roll(v, x);
  if (st.rolls[v].length >= PER_VERSO) prossimaSerie(ora);
}

function prossimaSerie(ora) {
  if (st.serie >= 2) { termina('completo'); return; }
  var primo = st.versoSerie;
  st.serie = 2;
  st.serieT0 = ora;
  st.sbagliato = false;
  /* se nella prima serie non e' arrivato niente si chiude: senza roll non c'e' niente da imparare */
  if (!primo) { termina('nessun roll'); return; }
  st.versoSerie = altro(primo);
  notifica(true);
}

function mediana(a) {
  if (!a.length) return null;
  var s = a.slice().sort(function (x, y) { return x - y; });
  var m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function riassunto(lista) {
  if (!lista.length) return null;
  var dps = lista.map(function (x) { return x.dps; });
  return { n: lista.length, rolls: lista, picco_tipico: Math.round(mediana(dps)),
           minimo: Math.min.apply(null, dps),
           laterale_max: Math.max.apply(null, lista.map(function (x) { return x.laterale; })) };
}

function termina(motivo) {
  if (!st || st.finito) return;
  st.finito = true;
  st.fase = 'fine';
  var ris = { data: new Date().toISOString(), motivo: motivo,
              orario: riassunto(st.rolls.orario), antiorario: riassunto(st.rolls.antiorario) };
  st.risultato = ris;
  notifica(true);
  if (hooks.fine) hooks.fine(ris);
}

function notifica(forza) {
  var t = performance.now();
  if (!forza && t - st.uiT < UI_MS) return;
  st.uiT = t;
  if (hooks.update) hooks.update(st);
}

/* Soglie da usare in gioco: frazione del picco tipico di ogni verso, mai
   sotto il minimo. Un verso non misurato prende la soglia dell'altro. */
var SOGLIA_MIN_DPS = 350;
function soglie(ris, fattore) {
  if (!ris || (!ris.orario && !ris.antiorario)) return null;
  function s(x) { return x ? Math.max(SOGLIA_MIN_DPS, Math.round(x.picco_tipico * fattore)) : null; }
  var o = s(ris.orario), a = s(ris.antiorario);
  return { orario: o || a, antiorario: a || o };
}

NS._rollcal = {
  start: start,
  push: push,
  termina: function () { termina('utente'); },
  annulla: function () { st = null; },
  inCorso: function () { return !!st && !st.finito; },
  stato: function () { return st; },
  soglie: soglie,
  verso: verso
};

})();
