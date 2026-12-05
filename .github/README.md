# Lightsaber 3D Trainer

**Allenamento in realtà virtuale con una spada laser vera.** La spada EVA01 si collega al telefono via Bluetooth, il telefono va in un visore cardboard e nel visore la lama si muove esattamente come quella che hai in mano: i nemici arrivano da tutte le direzioni e vanno colpiti, deviati o spazzati via con un'onda d'urto.

L'app gira **interamente nel telefono**, senza server e senza installazioni: è una pagina web che si installa come app e funziona anche offline.

**Prova:** https://vr3dsaber.fabrizio-benatti.it

---

## Come funziona

```
 Spada EVA01                     Telefono (browser)                         Visore
┌─────────────┐   Bluetooth LE   ┌──────────────────────────────────────┐   ┌───────────┐
│ IMU 6 assi  │ ───────────────▶ │ Web Bluetooth → fusione sensori →    │ ─▶│ vista     │
│ (gyro+acc)  │   pacchetti IMU  │ calibrazione → scena 3D (three.js)   │   │ stereo    │
│ firmware    │ ◀─────────────── │ → gioco, audio, HUD                  │   │ cardboard │
└─────────────┘     comandi      └──────────────────────────────────────┘   └───────────┘
```

1. **Collegamento** – la pagina usa **Web Bluetooth** per connettersi alla spada e ricevere in continuo i dati del sensore di movimento (giroscopio e accelerometro) insieme all'orientamento già calcolato a bordo.
2. **Orientamento** – i dati vengono fusi nel browser per ottenere l'assetto della lama in tempo reale, compensando derive del giroscopio, effetti della temperatura ed errori di scala.
3. **Calibrazione guidata** – prima di giocare una breve procedura, senza pulsanti, chiede di tenere la spada in alcune pose (a terra, avanti, a destra, in alto) e allinea la lama virtuale a quella reale. Si possono calibrare anche i movimenti di rotazione del polso, che variano da giocatore a giocatore.
4. **Realtà virtuale** – la scena è disegnata con **three.js** in vista stereoscopica per il visore (oppure in vista singola, con il telefono in mano); la testa si orienta con i sensori del telefono.
5. **Gioco** – sei livelli di difficoltà crescente: nemici che si avvicinano da settori sempre più ampi, tiratori i cui colpi vanno deviati, nemici corazzati, ondate a ritmo nel livello finale. Un rapido roll della spada scatena l'onda d'urto. Voci, musica ed effetti sonori accompagnano la partita.

## Funzioni principali

- **App installabile (PWA)** – da Chrome per Android: *menu → Installa app*. Dopo la prima apertura pagine, script, audio e motore 3D restano nel telefono e l'app parte anche senza rete.
- **Configuratore** – oltre cento parametri (vista 3D, posizione della lama, difficoltà, sensori, audio…) modificabili da una pagina dedicata, validati e salvati nel browser; si possono esportare e importare.
- **Registrazioni** – le sessioni possono essere registrate nel telefono, scaricate o condivise.
- **Rivedi** – una partita registrata si riguarda come un filmato, da più punti di vista, con l'analisi livello per livello.
- **Verifica** – riproduce i dati grezzi di una sessione per controllare il comportamento del codice dopo una modifica.

## Requisiti

- Spada **EVA01** con il firmware EVA01_CORE.
- Telefono Android con **Chrome** (serve Web Bluetooth e una connessione HTTPS).
- Un visore cardboard, per la modalità VR.

> Su iPhone Safari non supporta Web Bluetooth: serve un browser che lo supporti, come Bluefy.

## Struttura del progetto

| Percorso | Contenuto |
|---|---|
| `index.html` | il Trainer: scena 3D, gioco e schema di tutti i parametri |
| `js/saber-ble/` | collegamento Bluetooth, protocollo della spada, fusione dei sensori, calibrazioni, interfaccia |
| `js/game/` | livelli, nemici, effetti, audio e logica di gioco |
| `js/web/` | salvataggio di configurazione e registrazioni nel browser |
| `config_gui.html` | configuratore dei parametri |
| `logs.html`, `rivedi.html` | registrazioni e rivisitazione delle partite |
| `config.txt` | valori predefiniti della configurazione |
| `mp3/` | musica, voci ed effetti sonori |
| `sw.js`, `manifest.webmanifest` | funzionamento offline e installazione come app |
| `docs/BLE_API.md` | descrizione dell'interfaccia Bluetooth della spada |

## Pubblicazione

Il sito è statico: ogni push su `main` viene pubblicato automaticamente su Cloudflare Workers. Dopo una modifica va aggiornata la costante `VERSIONE` in `sw.js`, così i telefoni con l'app installata scaricano la nuova versione alla prima apertura online.

## Progetti collegati

- **[Saber Lite](https://eva01.fabrizio-benatti.it)** – l'app per controllare la spada dal telefono: colori, suoni e aggiornamento del firmware.

---

© Fabrizio Benatti · [fabrizio-benatti.it](https://fabrizio-benatti.it)
