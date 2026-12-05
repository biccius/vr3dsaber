/* ==========================================================================
   store.js - quello che in vr3dsaber faceva server/server.py, qui dentro al
   browser. E' il cuore della versione "solo client": nessun server scrive
   piu' niente, la pagina puo' stare su un hosting statico qualsiasi (GitHub
   Pages, Netlify, una cartella https) o girare installata come app (PWA) sul
   telefono, anche offline.

   COSA SOSTITUISCE

     server.py                         qui
     ---------------------------------------------------------------------
     GET  config.txt (sempre fresco)   testoConfig(): la copia MODIFICATA
                                       sul telefono (localStorage) se c'e',
                                       altrimenti il config.txt pubblicato
                                       accanto alla pagina (i default)
     POST /save_config, /api/config    salvaConfig(): stessa validazione
                                       contro #param-schema, stessa
                                       riscrittura riga per riga che conserva
                                       commenti, ordine e chiavi sconosciute
     POST /log_accel, /log_imu,        accoda(): righe in IndexedDB, un
          /log_session                 "file" per sid; si scaricano da
                                       logs.html con gli stessi nomi e le
                                       stesse intestazioni di logs/
     GET  /ca.crt                      niente: l'https lo da' l'hosting

   Script classico, non modulo: lo caricano index.html, i due configuratori e
   logs.html PRIMA dei loro script, e lo legge anche test/replay_sessione.js.
   ========================================================================== */
(function () {
'use strict';

var CHIAVE_CFG = 'vr3dsaber_web.config.txt';
var CHIAVE_CFG_T = 'vr3dsaber_web.config.salvato';

var INTESTAZIONE = {
  log_accel:   'timestamp_ms,alpha,beta,gamma,quat_w,quat_x,quat_y,quat_z\n',
  log_imu:     'timestamp_ms,seq,t_us,gx_dps,gy_dps,gz_dps,ax_g,ay_g,az_g,intensity,flags,quat_w,quat_x,quat_y,quat_z\n',
  log_session: ''                       /* JSONL: il primo record e' il "meta" */
};
var PREFISSO = { log_accel: 'accel_log', log_imu: 'imu_log', log_session: 'session' };
var ESTENSIONE = { log_accel: 'csv', log_imu: 'csv', log_session: 'jsonl' };

var RIGA_CHIAVE = /^(\s*)([A-Za-z_][A-Za-z0-9_]*)(\s*)=(.*)$/;
var CHIAVE_VALIDA = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

function lsLeggi(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function lsScrivi(k, v) {
  try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); return true; }
  catch (e) { console.warn('[store] localStorage non scrivibile: ' + e); return false; }
}

/* ==========================================================================
   LETTURA DEI FILE ACCANTO ALLA PAGINA
   Servita via http(s) e' una fetch normale. Aperta con doppio click
   (file://) Chrome rifiuta la fetch ("Failed to fetch"): allora si carica
   js/web/dati_offline.js, che ha una copia dei file di testo e che, essendo
   uno <script>, da file:// si carica. La copia la rigenera
   crea_dati_offline.py.
   ========================================================================== */
var datiOfflineP = null;
function datiOffline() {
  if (datiOfflineP) return datiOfflineP;
  datiOfflineP = new Promise(function (ok, ko) {
    if (window.VR3DSABER_FILE) { ok(window.VR3DSABER_FILE); return; }
    var s = document.createElement('script');
    s.src = 'js/web/dati_offline.js';
    s.onload = function () {
      if (window.VR3DSABER_FILE) ok(window.VR3DSABER_FILE);
      else ko(new Error('dati_offline.js senza dati'));
    };
    s.onerror = function () { ko(new Error('js/web/dati_offline.js non trovato')); };
    document.head.appendChild(s);
  });
  datiOfflineP.catch(function () { datiOfflineP = null; });
  return datiOfflineP;
}

var daCopia = false;                    /* almeno un file letto dalla copia */

/* Testo di un file accanto alla pagina (nome relativo, senza query). */
function leggiFile(nome) {
  return fetch(nome + '?t=' + Date.now(), { cache: 'no-store' })
    .then(function (r) { if (!r.ok) throw new Error(nome + ': HTTP ' + r.status); return r.text(); })
    .catch(function (e) {
      /* Solo da file://: via http un 404 e' un errore vero e va detto. */
      if (location.protocol !== 'file:') throw e;
      return datiOffline().then(function (d) {
        if (typeof d[nome] !== 'string') throw new Error(nome + ": non c'e' nella copia offline");
        daCopia = true;
        console.warn('[store] ' + nome + ' letto dalla copia di dati_offline.js (' +
                     (window.VR3DSABER_FILE_DATA || '?') + ')');
        return d[nome];
      });
    });
}

/* Per gli avvisi delle pagine: null se tutto e' stato letto davvero. */
function copiaOffline() { return daCopia ? (window.VR3DSABER_FILE_DATA || 'data ignota') : null; }

/* ==========================================================================
   CONFIG
   ========================================================================== */

/* Il config.txt pubblicato: e' il file dei DEFAULT. Aperta da file:// la
   fetch fallisce (niente server), e allora si parte dallo schema. */
function testoPubblicato() {
  return leggiFile('config.txt');
}

/* Testo di config.txt come lo vede l'app: la copia del telefono vince. */
function testoConfig() {
  var locale = lsLeggi(CHIAVE_CFG);
  if (locale !== null) return Promise.resolve(locale);
  return testoPubblicato();
}

function configLocale() { return lsLeggi(CHIAVE_CFG) !== null; }
function configSalvataIl() { return lsLeggi(CHIAVE_CFG_T); }

function impostaTesto(testo) {
  if (!lsScrivi(CHIAVE_CFG, testo)) throw new Error('memoria del browser piena o bloccata');
  lsScrivi(CHIAVE_CFG_T, new Date().toISOString());
  notifica();
}

/* Toglie la copia del telefono: si torna al config.txt pubblicato. */
function ripristinaConfig() {
  lsScrivi(CHIAVE_CFG, null);
  lsScrivi(CHIAVE_CFG_T, null);
  notifica();
}

function importaConfig(testo) {
  if (typeof testo !== 'string') throw new Error('serve il testo di un config.txt');
  impostaTesto(testo.replace(/^﻿/, ''));
}

function esportaConfig() {
  return testoConfig().then(function (t) { scaricaTesto('config.txt', t, 'text/plain'); });
}

/* --- schema (#param-schema di index.html) -------------------------------
   Il server lo rileggeva con una regex; qui lo si prende dal DOM se la
   pagina E' index.html, altrimenti lo si scarica e lo si analizza. */
var schemaCache = null;
function schema() {
  if (schemaCache) return Promise.resolve(schemaCache);
  var el = document.getElementById('param-schema');
  if (el) {
    try { schemaCache = JSON.parse(el.textContent); } catch (e) { schemaCache = {}; }
    return Promise.resolve(schemaCache);
  }
  return leggiFile('index.html')
    .then(function (html) {
      var d = new DOMParser().parseFromString(html, 'text/html');
      var s = d.getElementById('param-schema');
      schemaCache = s ? JSON.parse(s.textContent) : {};
      return schemaCache;
    })
    .catch(function (e) {
      console.warn('[store] schema non letto (' + e.message + '): salvataggio senza validazione');
      return {};
    });
}

/* Porting 1:1 di valida() di server.py: ritorna il valore NORMALIZZATO o
   lancia. Le chiavi che lo schema non conosce passano (sono del Trainer). */
function valida(sch, chiave, valore) {
  var sp = sch[chiave];
  if (!sp) return valore;
  var tipo = sp.type || 'str';
  var v = String(valore).trim();

  if (tipo === 'b01') {
    if (v !== '0' && v !== '1') throw new Error(chiave + ': ammessi solo 0 o 1');
    return v;
  }
  if (tipo === 'hex') {
    if (!/^#?[0-9a-fA-F]{6}$/.test(v)) throw new Error(chiave + ': serve un colore #rrggbb');
    return v.charAt(0) === '#' ? v : '#' + v;
  }
  if (tipo === 'enum') {
    var ammessi = sp.values || [];
    if (ammessi.indexOf(v) < 0) throw new Error(chiave + ': ammessi ' + ammessi.join(', '));
    return v;
  }
  if (tipo === 'int' || tipo === 'num') {
    var n = tipo === 'int' ? (/^[+-]?\d+$/.test(v) ? parseInt(v, 10) : NaN) : Number(v);
    if (v === '' || !isFinite(n)) throw new Error(chiave + ": '" + v + "' non e' un numero");
    var lo = sp.min, hi = sp.max;
    if (lo !== undefined && hi !== undefined && !(lo <= n && n <= hi)) {
      if (sp.clamp) n = Math.max(lo, Math.min(hi, n));
      else throw new Error(chiave + ': ' + n + ' fuori da [' + lo + ',' + hi + ']');
    }
    return String(n);
  }
  return v;
}

/* Porting di scrivi_config(): si cambia SOLO quello che sta dopo l'uguale,
   commenti, ordine, righe vuote e CRLF restano come sono. Le chiavi che nel
   file non ci sono finiscono in fondo, in una sezione loro. */
function riscrivi(testo, puliti) {
  var righe = testo.replace(/^﻿/, '').split('\n');
  var rimasti = Object.assign({}, puliti);
  var aggiornati = 0, aggiunti = 0;

  righe.forEach(function (riga, i) {
    var fine = riga.slice(-1) === '\r' ? '\r' : '';
    var nuda = fine ? riga.slice(0, -1) : riga;
    if (nuda.replace(/^\s+/, '').charAt(0) === '#') return;
    var m = RIGA_CHIAVE.exec(nuda);
    if (!m) return;
    var k = m[2];
    if (Object.prototype.hasOwnProperty.call(rimasti, k)) {
      righe[i] = m[1] + k + m[3] + '=' + rimasti[k] + fine;
      delete rimasti[k];
      aggiornati++;
    }
  });

  var mancanti = Object.keys(rimasti).sort();
  if (mancanti.length) {
    if (righe.length && righe[righe.length - 1].trim() !== '') righe.push('');
    righe.push('# --- aggiunti dalla GUI di configurazione ---');
    mancanti.forEach(function (k) { righe.push(k + '=' + rimasti[k]); aggiunti++; });
  }
  if (righe.length && righe[righe.length - 1] !== '') righe.push('');
  return { testo: righe.join('\n'), aggiornati: aggiornati, aggiunti: aggiunti };
}

/* Stessa risposta di POST /save_config: {aggiornati, aggiunti}. Rifiuta
   (promise respinta, file intatto) se anche un solo valore non e' valido. */
function salvaConfig(nuovi) {
  return Promise.all([schema(), testoConfig().catch(function () { return ''; })])
    .then(function (r) {
      var sch = r[0], testo = r[1];
      var puliti = {};
      Object.keys(nuovi || {}).forEach(function (k) {
        if (!CHIAVE_VALIDA.test(k)) throw new Error('nome di parametro non valido: ' + k);
        var v = nuovi[k];
        if (v === null || v === undefined) v = '';
        if (typeof v !== 'string' && typeof v !== 'number') throw new Error('valore non valido per ' + k);
        v = String(v).trim();
        if (/[\r\n]/.test(v)) throw new Error('il valore di ' + k + " occupa piu' di una riga");
        if (v.length > 512) throw new Error('il valore di ' + k + " e' troppo lungo");
        puliti[k] = valida(sch, k, v);
      });
      var es = riscrivi(testo, puliti);
      impostaTesto(es.testo);
      return { aggiornati: es.aggiornati, aggiunti: es.aggiunti };
    });
}

/* --- avviso di config cambiata ------------------------------------------
   L'evento 'storage' arriva alle ALTRE schede della stessa origine (GUI in
   una scheda, Trainer in un'altra): il Trainer rilegge subito, senza
   aspettare il poll. BroadcastChannel copre le finestre dell'app installata. */
var ascoltatori = [];
var canale = null;
try { canale = new BroadcastChannel('vr3dsaber_web'); } catch (e) { canale = null; }
if (canale) canale.onmessage = function (e) { if (e.data === 'config') chiama(); };
window.addEventListener('storage', function (e) { if (e.key === CHIAVE_CFG) chiama(); });

var chiamaT = null;
function chiama() {                     /* storage + canale: una sola rilettura */
  clearTimeout(chiamaT);
  chiamaT = setTimeout(function () { ascoltatori.forEach(function (fn) { try { fn(); } catch (e) { console.warn(e); } }); }, 50);
}
function notifica() { if (canale) try { canale.postMessage('config'); } catch (e) {} }
function onConfigCambiata(fn) { ascoltatori.push(fn); }

/* ==========================================================================
   LOG IN INDEXEDDB
   Un record per "file" (store 'file', chiave sid) e le righe a pezzi (store
   'pezzi'), cosi' una sessione da 2 MB al minuto non si riscrive tutta a
   ogni secondo. localStorage non basterebbe: ha 5 MB in tutto.
   ========================================================================== */
var DB_NOME = 'vr3dsaber_web', DB_VER = 1;
var dbP = null;

function db() {
  if (dbP) return dbP;
  dbP = new Promise(function (ok, ko) {
    if (!window.indexedDB) { ko(new Error('IndexedDB non disponibile')); return; }
    var req = indexedDB.open(DB_NOME, DB_VER);
    req.onupgradeneeded = function () {
      var d = req.result;
      if (!d.objectStoreNames.contains('file')) d.createObjectStore('file', { keyPath: 'sid' });
      if (!d.objectStoreNames.contains('pezzi')) {
        var p = d.createObjectStore('pezzi', { keyPath: 'id', autoIncrement: true });
        p.createIndex('sid', 'sid');
      }
    };
    req.onsuccess = function () { ok(req.result); };
    req.onerror = function () { ko(req.error); };
  });
  dbP.catch(function () { dbP = null; });
  return dbP;
}

function fine(tx) {
  return new Promise(function (ok, ko) {
    tx.oncomplete = function () { ok(); };
    tx.onerror = tx.onabort = function () { ko(tx.error || new Error('transazione annullata')); };
  });
}

function stampo(d) {
  function z(n) { return (n < 10 ? '0' : '') + n; }
  return d.getFullYear() + z(d.getMonth() + 1) + z(d.getDate()) + '_' +
         z(d.getHours()) + z(d.getMinutes()) + z(d.getSeconds());
}

/* Una coda sola: due flush di seguito devono finire nell'ordine giusto,
   come faceva la coda di sessFlush() verso il server. */
var coda = Promise.resolve();
var persistenzaChiesta = false;

/* tipo: 'log_accel' | 'log_imu' | 'log_session' (i vecchi endpoint). */
function accoda(tipo, sid, corpo) {
  if (!PREFISSO[tipo]) return Promise.reject(new Error('tipo di log sconosciuto: ' + tipo));
  var righe = String(corpo || '').split(/\r?\n/).filter(function (r) { return r.trim(); });
  if (!righe.length) return Promise.resolve(0);
  var testo = righe.join('\n') + '\n';

  if (!persistenzaChiesta && navigator.storage && navigator.storage.persist) {
    persistenzaChiesta = true;          /* niente sfratto dei log se il telefono ha poco spazio */
    navigator.storage.persist().catch(function () {});
  }

  coda = coda.then(function () { return db(); }).then(function (d) {
    var tx = d.transaction(['file', 'pezzi'], 'readwrite');
    var sf = tx.objectStore('file');
    var g = sf.get(sid);
    g.onsuccess = function () {
      var f = g.result;
      if (!f) {
        var ora = new Date();
        f = { sid: sid, tipo: tipo, nome: PREFISSO[tipo] + '_' + stampo(ora) + '.' + ESTENSIONE[tipo],
              creato: ora.getTime(), righe: 0, byte: INTESTAZIONE[tipo].length };
        console.log('[store] nuovo file di log: ' + f.nome);
      }
      f.righe += righe.length;
      f.byte += testo.length;
      f.aggiornato = Date.now();
      sf.put(f);
      tx.objectStore('pezzi').add({ sid: sid, testo: testo });
    };
    return fine(tx).then(function () { return righe.length; });
  }).catch(function (e) {
    console.warn('[store] log non salvato (' + tipo + '): ' + ((e && e.message) || e));
    return 0;
  });
  return coda;
}

function elenco() {
  return db().then(function (d) {
    return new Promise(function (ok, ko) {
      var r = d.transaction('file').objectStore('file').getAll();
      r.onsuccess = function () { ok(r.result.sort(function (a, b) { return b.creato - a.creato; })); };
      r.onerror = function () { ko(r.error); };
    });
  });
}

function info(sid) {
  return db().then(function (d) {
    return new Promise(function (ok, ko) {
      var r = d.transaction('file').objectStore('file').get(sid);
      r.onsuccess = function () { ok(r.result || null); };
      r.onerror = function () { ko(r.error); };
    });
  });
}

/* Il file ricomposto: intestazione (per i CSV) + pezzi in ordine d'arrivo. */
function testo(sid) {
  return coda.then(function () { return db(); }).then(function (d) {
    return new Promise(function (ok, ko) {
      var tx = d.transaction(['file', 'pezzi']);
      var f = null, parti = [];
      tx.objectStore('file').get(sid).onsuccess = function (e) { f = e.target.result; };
      tx.objectStore('pezzi').index('sid').openCursor(IDBKeyRange.only(sid)).onsuccess = function (e) {
        var c = e.target.result;
        if (c) { parti.push(c.value); c.continue(); }
      };
      tx.oncomplete = function () {
        if (!f) { ko(new Error('registrazione ' + sid + ' non trovata')); return; }
        parti.sort(function (a, b) { return a.id - b.id; });
        ok((INTESTAZIONE[f.tipo] || '') + parti.map(function (p) { return p.testo; }).join(''));
      };
      tx.onerror = function () { ko(tx.error); };
    });
  });
}

/* Campi in piu' sul record di un file (per esempio il riassunto della
   partita che calcola logs.html, cosi' non lo si ricalcola a ogni apertura). */
function aggiornaInfo(sid, campi) {
  return coda.then(function () { return db(); }).then(function (d) {
    var tx = d.transaction('file', 'readwrite');
    var st = tx.objectStore('file');
    var g = st.get(sid);
    g.onsuccess = function () { if (g.result) st.put(Object.assign(g.result, campi)); };
    return fine(tx);
  });
}

function cancella(sid) {
  return coda.then(function () { return db(); }).then(function (d) {
    var tx = d.transaction(['file', 'pezzi'], 'readwrite');
    tx.objectStore('file').delete(sid);
    tx.objectStore('pezzi').index('sid').openKeyCursor(IDBKeyRange.only(sid)).onsuccess = function (e) {
      var c = e.target.result;
      if (c) { tx.objectStore('pezzi').delete(c.primaryKey); c.continue(); }
    };
    return fine(tx);
  });
}

function cancellaTutto() {
  return coda.then(function () { return db(); }).then(function (d) {
    var tx = d.transaction(['file', 'pezzi'], 'readwrite');
    tx.objectStore('file').clear();
    tx.objectStore('pezzi').clear();
    return fine(tx);
  });
}

/* Un file .jsonl scelto dal telefono o dal PC, messo fra le registrazioni
   per poterlo rigiocare con index.html?replay=idb:<sid>. */
function importaSessione(nome, contenuto) {
  var sid = 'F' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
  return db().then(function (d) {
    var tx = d.transaction(['file', 'pezzi'], 'readwrite');
    tx.objectStore('file').put({ sid: sid, tipo: 'log_session', nome: nome, creato: Date.now(),
                                 righe: contenuto.split('\n').filter(function (r) { return r.trim(); }).length,
                                 byte: contenuto.length, importato: true });
    tx.objectStore('pezzi').add({ sid: sid, testo: contenuto.replace(/\n?$/, '\n') });
    return fine(tx).then(function () { return sid; });
  });
}

function scaricaTesto(nome, contenuto, tipo) {
  var b = new Blob([contenuto], { type: (tipo || 'text/plain') + ';charset=utf-8' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(b);
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

function scarica(sid) {
  return Promise.all([info(sid), testo(sid)]).then(function (r) {
    scaricaTesto(r[0].nome, r[1], r[0].tipo === 'log_session' ? 'application/x-ndjson' : 'text/csv');
  });
}

function spazio() {
  if (!navigator.storage || !navigator.storage.estimate) return Promise.resolve(null);
  return navigator.storage.estimate();
}

window.WebStore = {
  leggiFile: leggiFile, copiaOffline: copiaOffline,
  /* config */
  testoConfig: testoConfig, testoPubblicato: testoPubblicato, configLocale: configLocale,
  configSalvataIl: configSalvataIl, salvaConfig: salvaConfig, ripristinaConfig: ripristinaConfig,
  importaConfig: importaConfig, esportaConfig: esportaConfig, onConfigCambiata: onConfigCambiata,
  schema: schema, _riscrivi: riscrivi, _valida: valida,
  /* log */
  accoda: accoda, elenco: elenco, info: info, testo: testo, cancella: cancella, aggiornaInfo: aggiornaInfo,
  cancellaTutto: cancellaTutto, importaSessione: importaSessione, scarica: scarica,
  scaricaTesto: scaricaTesto, spazio: spazio
};
})();
