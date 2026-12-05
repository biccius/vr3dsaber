/* ==========================================================================
   audio.js - musica, voci ed esplosioni della partita (cartella mp3/).

     mp3/music/background.mp3     sottofondo, in loop dall'inizio della partita
     mp3/voices/<frase>.mp3       voci (ElevenLabs), il nome e' la frase
     mp3/sounds/explosion-*.mp3   esplosione leggera e forte
     mp3/sounds/tick.mp3          nemico entrato a portata di lama
     mp3/sounds/coin.mp3          pressione di un pulsante dei menu
     mp3/sounds/shockwavesound*.mp3  onda d'urto (uno dei due a caso)

   Web Audio e non <audio>: le voci e le esplosioni devono partire nel
   fotogramma del colpo, e sul telefono un elemento <audio> ci mette anche
   100-300 ms. Il contesto audio si puo' avviare solo dentro un gesto
   dell'utente: lo si crea al primo tocco sulla pagina (il tap su INIZIA), e
   da li' si decodificano tutti i file, scaricati gia' all'apertura.

   Voci: una alla volta, mai sovrapposte. Ognuna ha una PRIORITA'
     3  urgente   (danno, ultima vita, nemico alle spalle...): interrompe
                  la voce in corso se meno importante
     2  stato     (livelli, ready, game over...): aspetta in coda
     1  lode      (great, excellent...): in coda, ma scade presto - una lode
                  detta due secondi dopo il colpo non vuol dire piu' niente
   e un tempo minimo prima di ripetere la stessa frase. Mentre parla una voce
   la musica si abbassa.
   ========================================================================== */
(function () {
'use strict';

var DIR_VOCI = 'mp3/voices/', DIR_SUONI = 'mp3/sounds/';
var VOCI = ['above', 'aligned', 'armored_enemy', 'behind_you', 'calibraion',
  'calibration_complete', 'continue', 'danger', 'deflected', 'energy_full',
  'excellent', 'final_level', 'game_over', 'get_ready_warrior', 'good', 'great',
  'hitcombo', 'hold_still', 'incoming_fire', 'last_life', 'left', 'level1',
  'level2', 'level3', 'level4', 'level5', 'level_clear', 'new_record', 'perfect',
  'point_to_target', 'put_on_your_visor', 'ready', 'right', 'roll_now',
  'roll_to_start', 'saber_connected', 'shield_down', 'shock_wave', 'ugh',
  'unstoppable', 'you_win', 'thank_you_for_play'];
/* coin per primo: e' il suono dei pulsanti, anche del tocco che accende l'audio */
var SUONI = ['coin', 'explosion-lite', 'explosion-strong', 'tick', 'shockwavesound', 'shockwavesound2'];

var SCADENZA_MS = { 1: 1200, 2: 5000, 3: 2500 };   /* in coda al massimo per */
var RIPETI_MS = 2500;         /* stessa frase non prima di */
var CODA_MAX = 4;
var DUCK = 0.35;              /* musica sotto una voce: frazione del volume */
var SFX_MAX = 5;              /* esplosioni contemporanee */

var cfgFn = null;
var ac = null, master = null, gMusica = null, gVoci = null, gSfx = null;
var buf = {};                 /* nome -> AudioBuffer (voci: 'v:x', suoni: 's:x', musica: 'm') */
var musicaSrc = null, musicaVoluta = false, musicaPath = '';
var voceSrc = null, voceCorrente = null, coda = [], ultimaVolta = {};
var sfxAttivi = 0;

function P(k, def) { var c = cfgFn && cfgFn(); return (c && c[k] !== undefined) ? c[k] : def; }
function attivo() { return P('game_audio_enabled', 1) === 1; }
function ora() { return performance.now(); }
function log(m) { var c = cfgFn && cfgFn(); if (c && c.show_debug_info === 1) console.warn('[AUDIO] ' + m); }

/* --- avvio al primo gesto ------------------------------------------------- */
function sblocca() {
  if (!attivo()) return;
  if (!ac) {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { log('Web Audio not available'); return; }
    try { ac = new AC(); } catch (e) { log('AudioContext: ' + e); return; }
    master = ac.createGain(); master.connect(ac.destination);
    gMusica = ac.createGain(); gMusica.connect(master);
    gVoci = ac.createGain(); gVoci.connect(master);
    gSfx = ac.createGain(); gSfx.connect(master);
    applicaVolumi();
    /* iOS: un buffer muto fatto partire DENTRO il gesto sblocca l'uscita */
    try { var s = ac.createBufferSource(); s.buffer = ac.createBuffer(1, 1, 22050); s.connect(ac.destination); s.start(0); } catch (e) {}
    caricaTutto();
  }
  if (ac.state === 'suspended') ac.resume().catch(function () {});
}

var coinInAttesa = 0;
var PULSANTI = 'button, .sb-btn, [role="button"]';

/* Pressione di un pulsante dei menu: coin. */
function clic(e) {
  var t = e.target;
  if (!t || !t.closest || !t.closest(PULSANTI)) return;
  suono('coin', 0.8);
}

/* Byte degli mp3 scaricati in anticipo, all'apertura della pagina (init):
   decodificarli vuole il contesto audio, che nasce solo al primo tocco, ma
   scaricarli no. Al tocco resta solo la decodifica, e il coin di quel primo
   tocco fa in tempo a suonare. url -> Promise<ArrayBuffer>, usata una volta. */
var anticipati = {};

function scarica(url) {
  return fetch(url).then(function (r) {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.arrayBuffer();
  });
}

function anticipa() {
  if (!attivo() || !window.fetch) return;
  SUONI.forEach(function (n) { var u = DIR_SUONI + n + '.mp3'; anticipati[u] = scarica(u); });
  VOCI.forEach(function (n) { var u = DIR_VOCI + n + '.mp3'; anticipati[u] = scarica(u); });
  var m = P('game_music_path', 'mp3/music/background.mp3');
  if (m) anticipati[m] = scarica(m);
  /* un download fallito non deve finire in console come promise non gestita:
     carica() ci riprova */
  Object.keys(anticipati).forEach(function (u) { anticipati[u].catch(function () {}); });
}

function carica(chiave, url) {
  var p = anticipati[url];
  delete anticipati[url];
  p = p ? p.catch(function () { return scarica(url); }) : scarica(url);
  return p.then(function (ab) {
    /* decodeAudioData a callback: Safari vecchi non ritornano una Promise */
    return new Promise(function (ok, ko) { ac.decodeAudioData(ab, ok, ko); });
  }).then(function (b) {
    buf[chiave] = b;
    if (chiave === 's:coin' && coinInAttesa && performance.now() - coinInAttesa < 600) { coinInAttesa = 0; suono('coin', 0.8); }
    return b;
  })
    .catch(function (e) { log('not loaded: ' + url + ' (' + ((e && e.message) || e) + ')'); });
}

function caricaTutto() {
  /* prima i suoni e le voci (piccoli), poi la musica */
  SUONI.forEach(function (n) { carica('s:' + n, DIR_SUONI + n + '.mp3'); });
  VOCI.forEach(function (n) { carica('v:' + n, DIR_VOCI + n + '.mp3'); });
  caricaMusica();
  anticipati = {};   /* se la config ha cambiato musica, quella anticipata non serve */
}

function caricaMusica() {
  var p = P('game_music_path', 'mp3/music/background.mp3');
  if (!p || p === musicaPath) return;
  musicaPath = p; delete buf.m;
  carica('m', p).then(function () { if (musicaVoluta && !musicaSrc) avviaMusica(); });
}

function applicaVolumi() {
  if (!ac) return;
  var t = ac.currentTime;
  gVoci.gain.setTargetAtTime(P('game_voice_volume', 100) / 100, t, 0.05);
  gSfx.gain.setTargetAtTime(P('game_sfx_volume', 80) / 100, t, 0.05);
  gMusica.gain.setTargetAtTime(volMusica(), t, 0.05);
}
function volMusica() { return P('game_music_volume', 60) / 100 * (voceSrc ? DUCK : 1); }

/* --- musica ---------------------------------------------------------------- */
function avviaMusica() {
  if (!ac || !buf.m || musicaSrc) return;
  var s = ac.createBufferSource();
  s.buffer = buf.m; s.loop = true;
  var g = ac.createGain();                     /* dissolvenza in entrata */
  g.gain.setValueAtTime(0, ac.currentTime);
  g.gain.linearRampToValueAtTime(1, ac.currentTime + 1.5);
  s.connect(g); g.connect(gMusica);
  s.start();
  musicaSrc = { s: s, g: g };
}

function musica(on) {
  musicaVoluta = !!on && attivo();
  if (musicaVoluta) {
    if (!ac) return;                           /* partira' al caricamento */
    if (ac.state === 'suspended') ac.resume().catch(function () {});
    caricaMusica();
    avviaMusica();
  } else if (musicaSrc) {
    var m = musicaSrc; musicaSrc = null;
    var t = ac.currentTime;
    m.g.gain.cancelScheduledValues(t);
    m.g.gain.setValueAtTime(m.g.gain.value, t);
    m.g.gain.linearRampToValueAtTime(0, t + 0.8);
    try { m.s.stop(t + 0.85); } catch (e) {}
  }
}

/* --- voci ------------------------------------------------------------------- */
function voce(nome, prio) {
  if (!ac || !attivo() || !buf['v:' + nome]) return;
  prio = prio || 2;
  var t = ora();
  if (ultimaVolta[nome] && t - ultimaVolta[nome] < RIPETI_MS) return;
  if (voceCorrente && voceCorrente.nome === nome) return;
  if (coda.some(function (v) { return v.nome === nome; })) return;
  var v = { nome: nome, prio: prio, t: t };
  if (!voceSrc) { suonaVoce(v); return; }
  if (prio === 3 && voceCorrente.prio < 3) { fermaVoce(); suonaVoce(v); return; }
  coda.push(v);
  coda.sort(function (a, b) { return b.prio - a.prio || a.t - b.t; });
  if (coda.length > CODA_MAX) coda.length = CODA_MAX;
}

function suonaVoce(v) {
  var s = ac.createBufferSource();
  s.buffer = buf['v:' + v.nome];
  s.connect(gVoci);
  s.onended = function () {
    if (voceSrc !== s) return;
    voceSrc = null; voceCorrente = null;
    prossima();
  };
  voceSrc = s; voceCorrente = v;
  ultimaVolta[v.nome] = ora();
  gMusica.gain.setTargetAtTime(volMusica(), ac.currentTime, 0.08);
  s.start();
}

function fermaVoce() {
  if (!voceSrc) return;
  var s = voceSrc; voceSrc = null; voceCorrente = null;
  try { s.stop(); } catch (e) {}
}

function prossima() {
  var t = ora();
  while (coda.length) {
    var v = coda.shift();
    if (t - v.t <= SCADENZA_MS[v.prio]) { suonaVoce(v); return; }
  }
  gMusica.gain.setTargetAtTime(volMusica(), ac.currentTime, 0.25);   /* la musica risale */
}

function zitti() { coda.length = 0; fermaVoce(); if (ac) gMusica.gain.setTargetAtTime(volMusica(), ac.currentTime, 0.25); }

/* --- esplosioni --------------------------------------------------------------- */
function suono(nome, vol) {
  if (!ac || !attivo() || sfxAttivi >= SFX_MAX) return;
  if (!buf['s:' + nome]) {
    /* il primo tocco (INIZIA) crea l'audio e fa partire i download: il coin
       di quel tocco suona appena decodificato, se arriva in tempo */
    if (nome === 'coin') coinInAttesa = performance.now();
    return;
  }
  var s = ac.createBufferSource();
  s.buffer = buf['s:' + nome];
  /* un filo di variazione: dieci esplosioni identiche suonano finte */
  s.playbackRate.value = 0.92 + Math.random() * 0.16;
  var g = ac.createGain();
  g.gain.value = vol === undefined ? 1 : vol;
  s.connect(g); g.connect(gSfx);
  sfxAttivi++;
  s.onended = function () { sfxAttivi--; };
  s.start();
}

/* --- voci fuori dalla partita: connessione, calibrazione, visore -------------- */
var inCalib = false, tGetReady = null;
function agganciaSaber() {
  if (!window.SaberBLE || !SaberBLE.addEventListener) return;
  SaberBLE.addEventListener('connected', function (e) {
    if (!(e.detail && e.detail.riconnessa)) voce('saber_connected', 2);
  });
  SaberBLE.addEventListener('state', function (e) {
    var s = e.detail.stato || '';
    var calib = s.indexOf('calib_') === 0;
    if (calib && !inCalib) voce('calibraion', 2);
    if (s === 'calib_roll') voce('roll_now', 2);
    inCalib = calib;
    if (tGetReady) { clearTimeout(tGetReady); tGetReady = null; }
    if (s === 'countdown') {
      voce('put_on_your_visor', 2);
      var sec = P('lightsaber_visor_countdown_sec', 12);
      if (sec > 4) tGetReady = setTimeout(function () { tGetReady = null; voce('get_ready_warrior', 2); }, (sec - 3) * 1000);
    }
  });
  SaberBLE.addEventListener('calibrated', function (e) {
    if (e.detail && e.detail.fonte === 'nuova') voce('calibration_complete', 2);
  });
  /* dal ciclo della calibrazione (calibration.js, hook 'evento') */
  SaberBLE.addEventListener('calib_posa', function () { voce('hold_still', 2); });
  SaberBLE.addEventListener('calib_ok', function () { voce('good', 2); });
}

function init(cfg) {
  cfgFn = cfg;
  ['pointerdown', 'touchend', 'click', 'keydown'].forEach(function (t) {
    document.addEventListener(t, sblocca, true);
  });
  document.addEventListener('click', clic, true);
  agganciaSaber();
  anticipa();
}

window.GIOCO_AUDIO = {
  init: init, sblocca: sblocca, musica: musica, voce: voce, suono: suono, zitti: zitti,
  applicaVolumi: function () { applicaVolumi(); if (ac) caricaMusica(); },
  stato: function () {
    return { ctx: ac ? ac.state : 'none', caricati: Object.keys(buf).length,
             musica: !!musicaSrc, voce: voceCorrente && voceCorrente.nome, coda: coda.map(function (v) { return v.nome; }) };
  }
};

})();
