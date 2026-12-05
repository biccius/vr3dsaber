/* ==========================================================================
   levels.js - i sei livelli della partita.

   Una riga per livello, niente logica: si tarano qui senza toccare il gioco.
     arco        semiampiezza in gradi del settore da cui nascono i nemici,
                 attorno all'"avanti" fissato dall'ultimo ricentraggio.
                 180 = tutto intorno.
     insieme     nemici vivi contemporaneamente, al massimo
     intervallo  secondi fra una nascita e la successiva
     velocita    m/s di avvicinamento
     tipi        pesi relativi dei tipi di nemico che possono nascere
     freccia     freccia lampeggiante verso il nemico fuori campo. Serve solo
                 dove l'arco e' piu' largo del campo visivo: al livello 1
                 (+-40 gradi) i nemici sono sempre in vista.
     nemici      nemici da distruggere per passare al livello dopo
     lenti       (facoltativo) i primi N nemici del livello arrivano a
                 velocitaLenti invece che a velocita
     ritmo       (facoltativo) ondate a direzione fissa, ognuna con i suoi
                 n, velocita e intervallo (livello finale)
     ondate      (facoltativo) il livello e' diviso in tante ondate: finita
                 una, pausa con ricentraggio (game_wave_*) prima della dopo.
                 Solo dal livello 3: i primi due sono gia' lenti
   ========================================================================== */
(function () {
'use strict';

window.GIOCO_LIVELLI = [
  /* 2026-09-27, prove con altri giocatori: "addestramento troppo lento e
     lungo". I primi 3 restano a 0.6 m/s per imparare, poi 1.0, e le nascite
     piu' ravvicinate (era 3.0 s, tutti a 0.6). */
  { n: 1, nome: 'ADDESTRAMENTO',  arco: 40,  insieme: 1, intervallo: 2.0, velocita: 1.0,
    lenti: 3, velocitaLenti: 0.6,
    tipi: { base: 1 },                                             freccia: false, nemici: 15 },
  { n: 2, nome: 'ACCERCHIAMENTO', arco: 90,  insieme: 2, intervallo: 2.4, velocita: 0.8,
    tipi: { base: 3, veloce: 1 },                                  freccia: true,  nemici: 20 },
  /* Addolcito il 2026-09-26 (era 3 insieme ogni 2.0 s): e' il salto piu'
     brusco, primo livello quasi a 360 gradi e con i corazzati. */
  { n: 3, nome: 'CORAZZATI',      arco: 150, insieme: 2, intervallo: 2.4, velocita: 1.0, ondate: 3,
    tipi: { base: 3, veloce: 1.5, corazzato: 1 },                  freccia: true,  nemici: 25 },
  { n: 4, nome: 'TUTTO INTORNO',  arco: 180, insieme: 4, intervallo: 1.6, velocita: 1.2, ondate: 3,
    tipi: { base: 3, veloce: 2, corazzato: 1.5 },                  freccia: true,  nemici: 25 },
  /* 2026-09-28: al vecchio livello 5 (misto con i tiratori) 9 danni su 13
     venivano dai proiettili, mai visti prima. Il 5 ora PRESENTA i tiratori
     da soli, davanti; il misto diventa il 6. */
  { n: 5, nome: 'TIRATORI',       arco: 90,  insieme: 2, intervallo: 2.5, velocita: 1.2, ondate: 2,
    tipi: { tiratore: 1 },                                         freccia: true,  nemici: 10 },
  { n: 6, nome: 'FUOCO NEMICO',   arco: 180, insieme: 5, intervallo: 1.3, velocita: 1.4, ondate: 3,
    tipi: { base: 2, veloce: 2, corazzato: 1.5, tiratore: 1.2 },   freccia: true,  nemici: 30 },
  /* 2026-09-29, chiesto dall'utente: finale "alla Guitar Hero". Solo droni
     base, in fila da UNA direzione per ondata, rapidi e ravvicinati; ogni
     ondata piu' veloce della precedente, e fra un'ondata e l'altra il
     ricentraggio e' sempre obbligatorio. dir in gradi rispetto all'avanti
     fissato dal ricentraggio (90 = ore 3, -90 = ore 9); arco = dispersione
     di ogni nemico attorno a dir. */
  { n: 7, nome: 'RITMO FINALE',   arco: 12,  insieme: 6, intervallo: 1.0, velocita: 2.0, ondate: 4,
    /* Tarato con il giocatore simulato (test/sim_ritmo.js): con 2.0-3.2 m/s
       anche il profilo "principiante" finiva senza danni. */
    ritmo: [ { dir: 0,   n: 8, velocita: 2.2, intervallo: 1.00 },
             { dir: 180, n: 9, velocita: 2.8, intervallo: 0.85 },
             { dir: 90,  n: 9, velocita: 3.4, intervallo: 0.70 },
             { dir: -90, n: 8, velocita: 4.0, intervallo: 0.55 } ],
    tipi: { base: 1 },                                             freccia: true,  nemici: 34 }
];

})();
