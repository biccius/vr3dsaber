/* ==========================================================================
   sw.js - service worker di vr3dsaber_web.

   Tiene nel telefono tutto quello che serve a giocare: pagine, js, mp3,
   icone e three.js dalla CDN. Dopo la prima apertura online l'app parte
   anche senza rete (in palestra, in cantina, in aereo).

   Strategie:
     - mp3, png, three.js (non cambiano): prima la cache, rete solo se manca;
     - tutto il resto (html, js, config.txt, json): prima la rete, con un
       tempo massimo, e la cache come riserva. Cosi' una nuova versione
       pubblicata arriva alla prima apertura online, e offline si usa
       l'ultima vista.
   Le query string (?t=... anti-cache delle pagine, ?replay=...) non fanno
   copie diverse: la chiave in cache e' l'indirizzo senza query.

   Pubblicando una nuova versione basta cambiare VERSIONE: il browser vede il
   file diverso, installa il nuovo worker e butta la cache vecchia.
   ========================================================================== */
'use strict';

var VERSIONE = '2026-12-05a';
var CACHE = 'vr3dsaber_web-' + VERSIONE;
var ATTESA_RETE_MS = 3500;

var FILE = [
  './',
  'index.html', 'config_gui.html', 'gui_lightsaber_config.html', 'logs.html', 'rivedi.html',
  'config.txt', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png',
  'js/web/store.js',
  'js/saber-ble/protocol.js', 'js/saber-ble/config.js', 'js/saber-ble/ble.js',
  'js/saber-ble/fusion.js', 'js/saber-ble/calibration.js', 'js/saber-ble/thermal.js',
  'js/saber-ble/scale.js', 'js/saber-ble/rollcal.js', 'js/saber-ble/ui.js', 'js/saber-ble/api.js',
  'js/game/levels.js', 'js/game/fx.js', 'js/game/enemies.js', 'js/game/audio.js', 'js/game/game.js',
  'test/replay_sessione.js',
  'riferimenti/prova_termica_2026-09-26.json',
  'mp3/music/background.mp3',
  'mp3/sounds/explosion-lite.mp3', 'mp3/sounds/explosion-strong.mp3', 'mp3/sounds/tick.mp3',
  'mp3/sounds/shockwavesound.mp3', 'mp3/sounds/shockwavesound2.mp3', 'mp3/sounds/coin.mp3',
  'mp3/voices/above.mp3', 'mp3/voices/aligned.mp3', 'mp3/voices/armored_enemy.mp3',
  'mp3/voices/behind_you.mp3', 'mp3/voices/calibraion.mp3', 'mp3/voices/calibration_complete.mp3',
  'mp3/voices/continue.mp3', 'mp3/voices/danger.mp3', 'mp3/voices/deflected.mp3',
  'mp3/voices/energy_full.mp3', 'mp3/voices/excellent.mp3', 'mp3/voices/final_level.mp3',
  'mp3/voices/game_over.mp3', 'mp3/voices/get_ready_warrior.mp3', 'mp3/voices/good.mp3',
  'mp3/voices/great.mp3', 'mp3/voices/hitcombo.mp3', 'mp3/voices/hold_still.mp3',
  'mp3/voices/incoming_fire.mp3', 'mp3/voices/last_life.mp3', 'mp3/voices/left.mp3',
  'mp3/voices/level1.mp3', 'mp3/voices/level2.mp3', 'mp3/voices/level3.mp3',
  'mp3/voices/level4.mp3', 'mp3/voices/level5.mp3', 'mp3/voices/level_clear.mp3',
  'mp3/voices/new_record.mp3', 'mp3/voices/perfect.mp3', 'mp3/voices/point_to_target.mp3',
  'mp3/voices/put_on_your_visor.mp3', 'mp3/voices/ready.mp3', 'mp3/voices/right.mp3',
  'mp3/voices/roll_now.mp3', 'mp3/voices/roll_to_start.mp3', 'mp3/voices/saber_connected.mp3',
  'mp3/voices/shield_down.mp3', 'mp3/voices/shock_wave.mp3', 'mp3/voices/ugh.mp3',
  'mp3/voices/unstoppable.mp3', 'mp3/voices/you_win.mp3', 'mp3/voices/thank_you_for_play.mp3'
];
var CDN = [
  'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js'
];

function chiave(url) {
  var u = new URL(url);
  return u.origin + u.pathname;
}

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    /* Un file per volta e senza far fallire tutto: un mp3 mancante non deve
       impedire di installare l'app. */
    return Promise.all(FILE.concat(CDN).map(function (f) {
      var url = new URL(f, self.registration.scope).href;
      return fetch(url, { cache: 'no-store' }).then(function (r) {
        if (r.ok) {
          /* Cloudflare rimanda le pagine .html all'indirizzo senza estensione
             (index.html -> /, logs.html -> /logs): una risposta "redirected"
             non si puo' dare a una navigazione, quindi se ne salva una copia
             pulita, che offline funziona anche con il vecchio indirizzo. */
          if (r.redirected) r = new Response(r.body, { status: r.status, statusText: r.statusText, headers: r.headers });
          return c.put(chiave(url), r);
        }
        console.warn('[sw] non in cache: ' + f + ' (HTTP ' + r.status + ')');
      }).catch(function (err) { console.warn('[sw] non in cache: ' + f + ' (' + err + ')'); });
    }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (nomi) {
    return Promise.all(nomi.map(function (n) {
      if (n.indexOf('vr3dsaber_web-') === 0 && n !== CACHE) return caches.delete(n);
    }));
  }).then(function () { return self.clients.claim(); }));
});

function dallaCache(req) {
  return caches.open(CACHE).then(function (c) { return c.match(chiave(req.url)); });
}

function salva(req, r) {
  if (r && r.ok && (r.type === 'basic' || r.type === 'cors')) {
    var copia = r.clone();
    caches.open(CACHE).then(function (c) { c.put(chiave(req.url), copia); });
  }
  return r;
}

function primaCache(req) {
  return dallaCache(req).then(function (hit) {
    return hit || fetch(req).then(function (r) { return salva(req, r); });
  });
}

function primaRete(req) {
  return new Promise(function (ok, ko) {
    var fatto = false;
    var timer = setTimeout(function () {
      dallaCache(req).then(function (hit) { if (hit && !fatto) { fatto = true; ok(hit); } });
    }, ATTESA_RETE_MS);
    fetch(req).then(function (r) {
      clearTimeout(timer);
      salva(req, r);
      if (!fatto) { fatto = true; ok(r); }
    }).catch(function (err) {
      clearTimeout(timer);
      dallaCache(req).then(function (hit) {
        if (fatto) return;
        fatto = true;
        if (hit) ok(hit); else ko(err);
      });
    });
  });
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var u = new URL(req.url);
  var mio = u.origin === self.location.origin;
  if (!mio && CDN.indexOf(u.origin + u.pathname) < 0 && u.hostname !== 'cdn.jsdelivr.net') return;
  if (!mio || /\.(mp3|png)$/i.test(u.pathname)) { e.respondWith(primaCache(req)); return; }
  e.respondWith(primaRete(req));
});
