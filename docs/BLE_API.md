# BLE API della spada EVA01_CORE

Ricavato leggendo il firmware, non la documentazione: `ble.h`, `ble.cpp`,
`statemachine.cpp` (`updateBLEIMUStream`, `runStateMachine`),
`lsm6ds3.cpp/.h` (fusione assetto), `clashsensor.h`,
`commandregistration.cpp` (comandi), `config.cpp` + `config/config.txt`
(parametri), `initialization.cpp` (avvio BLE).

Tutto quello che c'e' qui e' **verificato nel codice**. Le parti che il
firmware **non** ha sono raccolte in fondo, in "Cosa manca per l'app".

---

## 1. Advertising e nome del device

| Voce | Valore | Dove |
|---|---|---|
| Nome annunciato | `globalSettings.ble` (chiave `ble=` di `config.txt`) | `initialization.cpp:495`, `ble.h:84` |
| Nome di fallback | `LIGHTSABER` (costruttore) | `EVA01_CORE.ino:103` |
| Default in `config.cpp` | `deviceName` | `config.cpp:419` |
| Valore nel `config/config.txt` del repo | `deviceName` | `config/config.txt:4` |
| Pacchetto principale (31 B) | FLAGS (`DISC_GEN` + `BREDR_UNSUP`) + **nome completo** | `ble.cpp:307-320` |
| Scan response (31 B) | **UUID di servizio a 128 bit**, completo | `ble.cpp:322-329` |
| Intervallo di advertising | 20-30 ms (`setMinInterval(32)`, `setMaxInterval(48)`) | `ble.cpp:349-350` |
| Appearance | `0x0000` (generic) | `ble.cpp:268` |
| Potenza TX | `ESP_PWR_LVL_P9` | `ble.cpp:180` |
| Manufacturer data | **assente**, rimosso di proposito | `ble.cpp:270-305` |

**Conseguenza per `requestDevice()`**: il nome sta nel pacchetto principale,
l'UUID di servizio nella **scan response**. Chrome fa scansione attiva, quindi
entrambi i filtri funzionano, ma l'UUID richiede il secondo scambio.

> ATTENZIONE: **il prefisso `Light` non e' garantito.** Il default di
> configurazione e' la stringa letterale `deviceName`, e il `config.txt`
> presente nel repository ha proprio `ble=deviceName`. Solo il fallback del
> costruttore e' `LIGHTSABER`. Vedi "Cosa manca per l'app", punto 1.
>
> E anche quel fallback non basterebbe: `namePrefix` di Web Bluetooth
> distingue maiuscole e minuscole, quindi `"Light"` **non** corrisponde a
> `"LIGHTSABER"`. Un altro motivo per filtrare sull'UUID di servizio.

### Manufacturer data: NON esiste

Circola l'informazione che l'advertising porti `"Lightsaber v1.0"` e la scan
response `"FW:1.0.0 HW:S3"`. **Nel firmware attuale non c'e' niente del
genere**: `grep -n "setManufacturerData" ble.cpp ble.h` non trova nulla, e il
commento a `ble.cpp:270-305` spiega che i dati di produttore sono stati
**rimossi di proposito** - erano una stringa senza il codice azienda a due
byte che lo standard richiede, ed erano quelli che facevano traboccare il
pacchetto da 31 byte.

Probabilmente e' il ricordo di una versione precedente. In ogni caso non
cambia niente per l'app: i dati di produttore non vanno letti comunque.

---

## 2. GATT: servizio e caratteristiche

Servizio unico, tutto a 128 bit (`ble.h:36-39`).

| Ruolo | UUID | Proprieta' | Descrittori |
|---|---|---|---|
| **Servizio** | `12345678-1234-5678-1234-56789abcdef0` | - | - |
| **IMU** (dati) | `12345678-1234-1234-1234-1234567890ac` | READ, NOTIFY | CCCD (0x2902, creato da NimBLE) |
| **CMD** (comandi) | `12345678-1234-1234-1234-1234567890ad` | WRITE, WRITE_NR | - |
| **RESP** (risposte) | `12345678-1234-1234-1234-1234567890ae` | READ, NOTIFY | CCCD |

Nessun descrittore utente (`0x2901`), nessun altro servizio applicativo.

### Sottoscrizione IMU obbligatoria

`updateBLEIMUStream()` trasmette **solo** se il client ha scritto il CCCD della
characteristic IMU (`ble.h:239-254` `StreamCallbacks`, `statemachine.cpp:99`).
Senza `startNotifications()` sulla IMU non arriva nessun pacchetto. E'
deliberato: `NimBLECharacteristic::notify(buf,len)` manda a **tutti** i peer
connessi, sottoscritti o no, e un client che usa solo la console comandi si
prendeva 100 pacchetti/s non richiesti.

---

## 3. Pacchetto IMU - formato v2, 52 byte, little endian

`ble.h:52-70` (layout), `ble.cpp:435-447` (serializzazione).

| Off | Tipo | Campo | Unita' / scala |
|---:|---|---|---|
| 0 | float32 | `gyroX` | dps, offset di calibrazione **gia' sottratto** |
| 4 | float32 | `gyroY` | dps |
| 8 | float32 | `gyroZ` | dps |
| 12 | float32 | `accX` | g, offset **gia' sottratto** |
| 16 | float32 | `accY` | g |
| 20 | float32 | `accZ` | g |
| 24 | float32 | `intensity` | 0..100, **!= 0 solo nel campione del clash** |
| 28 | uint32 | `t_us` | `micros()` del campione di assetto, orologio della spada |
| 32 | uint16 | `seq` | progressivo, +1 ad ogni pacchetto **emesso** |
| 34 | uint16 | `flags` | bit0 = `IMU_FLAG_CLASH`; bit1 = in `STATE_BLE_BATTLE`; bit2 = battaglia armata; bit3 = lama accesa in battaglia; bit8..11 = contatore dei roll a lama accesa (modulo 16) |
| 36 | float32 | `qw` | quaternione body->world |
| 40 | float32 | `qx` | |
| 44 | float32 | `qy` | |
| 48 | float32 | `qz` | |

I primi 28 byte sono identici al formato v1: un client vecchio continua a
funzionare ignorando la coda.

**Stato della battaglia nei flag (2026-09).** Le righe di log della spada
arrivano sulla RESP **solo mentre esegue un comando del client**
(`ble::processPendingCommands()` sposta il logger su BLE e poi lo rimette):
un roll rilevato dal loop non lo vedrebbe nessuno. Per questo lo stato della
battaglia viaggia nel pacchetto IMU, 100 volte al secondo. Il roll e' un
**contatore**, non un bit d'impulso: perdere quel singolo pacchetto non fa
perdere l'onda d'urto, il client vede comunque che il numero e' cambiato.

### Frequenza e perdite

- Nominale **100 Hz** (`BLE_IMU_STREAM_HZ` in `ble.h:44`), hard-coded, non
  modificabile via BLE.
- Il rate reale dipende dal main loop e dall'intervallo di connessione: la
  spada chiede 7.5-15 ms, latency 0, supervision 4 s
  (`updateConnParams(handle, 6, 12, 0, 400)`, `ble.h:186-205`), ma **il central
  puo' rifiutare**: Windows/Chrome tende a 30-50 ms, che porta lo stream a
  20-33 pacchetti/s.
- `seq` avanza **anche quando la notify fallisce**: il buco nella numerazione e'
  l'unico modo che il client ha di accorgersi della perdita
  (`statemachine.cpp:140-144`). Il rate di arrivo non lo dice, perche' le notify
  si accodano e poi arrivano a raffica.
- Un giro viene saltato (e `seq` non avanza) se la fusione non e' ancora
  partita: `getOrientation()` torna false (`statemachine.cpp:122-126`).

### Unita' e segni - dettagli che contano

- **`accX/Y/Z` contengono la gravita'.** Sono `raw - offset` di calibrazione
  (`clashsensor.cpp:320-322`), non accelerazione dinamica. A riposo
  `|a| ~ 1 g`: il controllo di coerenza della FASE 2 e' valido. (Il commento
  `// Accel Z dinamica (senza gravita' statica)` su `getAccelZ()` in
  `clashsensor.h:202` e' **obsoleto e fuorviante** - vedi anomalie.)
- Gli offset accel nel `calib.cfg` del repo sono 0, quelli gyro no
  (`offsetGx=4.36`, `offsetGy=0.33`, `offsetGz=-11.01` dps): il bias del
  giroscopio e' **gia' compensato a bordo**, ma solo con i valori dell'ultima
  calibrazione, e deriva con la temperatura. La calibrazione della FASE 3
  misura quindi il **bias residuo**, tipicamente piccolo.
- **Assi logici != assi del chip.** Il task IMU applica un rimappaggio
  configurabile (`imu_axis_remap_index_*` / `_sign_*`). Nel `config.txt` del
  repo: X<-raw1 con segno **-1**, Y<-raw0, Z<-raw2.
- **L'asse della lama e' Y, non Z** (`clashsensor.h:316`:
  `_bladeAxisIndex: 0=X, 1=Y (default EVA01), 2=Z`; `clash_blade_axis_sign=1`).
  Il presupposto "Z allineato alla lama" del prompt **e' sbagliato per questa
  spada**: e' Y, ed e' la stessa convenzione gia' usata da `trainer.html` e
  `saber3d.html`.

### IMU fisico (hard-coded all'init, `lsm6ds3.cpp:185-250`)

| | Valore | Nota |
|---|---|---|
| Accel ODR | 1.66 kHz | `CTRL1_XL = 0x84` |
| Accel fondo scala | +/-16 g | `ACCEL_SCALE_FACTOR = 0.000488 g/LSB` |
| Gyro ODR | 416 Hz | `CTRL2_G = 0x6C` |
| Gyro fondo scala | 2000 dps | `0.06103515625 dps/LSB` |

**Nessun comando BLE per ODR o fondo scala.** I parametri
`lightsaber_imu_odr_hz`, `lightsaber_accel_range_g`, `lightsaber_gyro_range_dps`
previsti dalla FASE 6 non hanno un comando corrispondente: vanno omessi o resi
di sola lettura informativa.

### Quaternione gia' fuso a bordo

`lsm6ds3::_updateFusion()` (`lsm6ds3.cpp:714-830`) e' un **Mahony** con:

- correzione dalla gravita' pesata su quanto `|a|` somiglia a 1 g
  (`FUSION_ACC_TOL_G`);
- integrale (stima del bias gyro) aggiornato **solo da fermi**
  (`FUSION_STILL_G`, `FUSION_STILL_DPS`), con rimozione della componente
  parallela alla gravita' per non accumulare deriva di yaw;
- seed iniziale dall'accelerometro (arco minimo che porta la gravita' misurata
  su **+Z del mondo**), quindi **mondo Z-up** e **yaw arbitrario**;
- pubblicazione seqlock (`getOrientation` ritorna false se il campione non e'
  ancora coerente o non esiste).

Convenzione: `q = [w, x, y, z]`, ruota **body -> world**, mondo Z-up, **nessun
magnetometro quindi lo yaw deriva** e il suo zero e' quello del seed.

> Questo cambia la FASE 5: la spada **offre gia'** un assetto fuso. Vedi "Cosa
> manca per l'app", punto 4.

---

## 4. Caratteristica CMD - comandi

- Si scrive **testo ASCII**, una riga per write, senza terminatore obbligatorio
  (`cmd.trim()` lato firmware). Max **512 byte** (`CMD_MAX_LEN`).
- Coda di **5** comandi (`CMD_QUEUE_LEN`); se piena il comando e' **scartato in
  silenzio** dal punto di vista del client (il firmware logga "Command queue
  full").
- Esecuzione: **un comando per giro di loop** (`ble.cpp:750-771`), sul task
  della state machine. `handleBLECommand()` aggiunge un `vTaskDelay(50 ms)` per
  comando (`commandregistration.cpp:1117`): **non mandare raffiche**.
- Funziona solo con `ble_enabled=1` (`statemachine.cpp:236`).
- Nessun ACK strutturato, nessun codice di errore: la risposta e' **testo
  libero** sulla RESP characteristic. Gli errori iniziano per `[ERROR]`, le
  risposte per `[TAG]` (convenzione di logging del progetto).

### Comandi utili a questa app

| Comando | Effetto | Adatto? |
|---|---|---|
| `imustat` | Stato dello stream: connesso, MTU, rate nominale/reale, pacchetti inviati/persi, gap massimo, quaternione corrente | si', diagnostica |
| `imustat reset` | Azzera i contatori | si' |
| `imustat rezero` | `clashSensor.resetOrientation()`: **riparte dall'assetto dell'accelerometro e azzera lo yaw** | si', **re-zero della FASE 5** |
| `colorw 0xRRGGBBWW` | Colore RGBW esatto sul driver LED | si', lampeggio giallo |
| `color 0xRRGGBB [white]` | Colore **quantizzato** su una palette (`hexToColor`) | meno preciso di `colorw` |
| `ledoff` / `ledon` | Spegne / accende tutti i LED | si', meta' del lampeggio |
| `led <red\|green\|blue\|white> <0-100>` | Intensita' di un canale | si', fade progressivo |
| `battle on [hs] [hb]` | Entra in `STATE_BLE_BATTLE` **solo da WAIT** (altrimenti `[BATTLE] ERROR: not allowed`): lama spenta, nessun suono, gesti ignorati. `hs`/`hb` = durezza del roll di partenza e dell'onda d'urto, 1.0..3.0, moltiplicano la soglia di `detectRoll()` e valgono solo in battaglia (in RAM, niente SD) | si', **mandato alla connessione, prima della calibrazione** |
| `battle led off\|solid HEX\|blink HEX [ms]\|pulse [ms]` | Luce della lama finche' non e' accesa. `HEX` = RRGGBBWW e deve essere un colore della palette. `blink` parte da acceso, 50%; `pulse` = bianco del solo LED W, 0->100->0 % | si', colori delle pose e pulsazione del countdown |
| `battle arm` | Il prossimo roll, in qualunque verso, accende la lama (bit3 dei flag) | si', ROLL TO START |
| `battle ignite` | Accende subito, senza roll | prove |
| `battle clash N` / `graze` / `blast` | Colpo pieno (1..100), sfioramento, onda d'urto: luce e suono a bordo | si', li decide il gioco |
| `battle off` | Esce: con la lama accesa poweroff e poi INIT -> WAIT; mai accesa, dritta in WAIT | si' |
| `battle status` | Stato, profilo, colori, armata/accesa, durezze | si' |
| `calib print` | Stampa offset e soglie correnti | si', sola lettura |
| `calib calibrate` | Calibrazione offset orientation-free **a bordo**, ~30 s, spada ferma in qualsiasi posa | **blocca il loop**, vedi sotto |
| `offset <accel\|gyro> <x\|y\|z> <v>` | Scrive un singolo offset | modifica lo stato del sensore |
| `calib save` / `calib load` | Persiste / ricarica `calib.cfg` su SD | scrive su SD |
| `reboot` | Riavvia | - |
| `help` | Elenco comandi (~60 righe, ~0.6 s di notify) | si', utile come probe |

### Comandi da NON usare da questa app

- **`imu_stream <hz>`**: forza `STATO_LIGHTSABER = STATE_DEBUG`
  (`commandregistration.cpp:147-152`) e da li' si esce **solo con `reboot`**.
  E' il percorso CSV alternativo, molto piu' pesante in banda. Lo stream binario
  non ne ha bisogno.
- **`calib scan`**: stesso effetto, entra in `STATE_DEBUG`.
- **`debug`**: sospende la state machine.
- **`calib calibrate`**: gira in linea nel loop per `calibOrientFreeDurationMs`
  (30 s nel `calib.cfg` del repo). Durante quel tempo lo stream IMU si ferma e i
  comandi non vengono serviti. Utilizzabile, ma va gestito come operazione
  bloccante con un avviso all'utente.

### La calibrazione del firmware NON ha pose

Domanda ricorrente: *la calibrazione "orizzontale, lama verso destra" non e'
gia' fatta dal firmware?* **No, e nessun'altra posa lo e'.**

`clashsensor::calibrateOrientationFree()` (`clashsensor.cpp:1103-1210`) e'
l'unica calibrazione rimasta - la vecchia `calibrate()` che assumeva Z-up e'
stata rimossa. Il suo messaggio e' letteralmente *"Keep the saber still in ANY
position"*, e quello che fa e':

| | |
|---|---|
| **bias del giroscopio** | media di 30 s: a riposo la velocita' angolare vera e' zero, quindi quello che si legge e' tutto bias |
| **offset accelerometro** | forzati a `0, 0, 0`, sempre. Senza conoscere l'orientamento non si puo' separare gravita' da bias, quindi non ci si prova |
| **controllo di sanita'** | avvisa se `|g|` esce da [0.85, 1.15] |
| **quiete** | **non viene verificata**: campiona per 30 s e si fida |

Non c'e' nessuna nozione di "lama orizzontale", "lama in alto" o "verso
destra". `calib scan` non c'entra: e' una scansione delle zone morte del
rilevamento clash, si fa a colpi.

**Conseguenza per questa app.** Lo step 1 della calibrazione guidata misura
**la stessa grandezza** che misura `calib calibrate` (il bias del giroscopio),
solo lato client e sul residuo - il firmware ha gia' sottratto i suoi offset.
Gli step 2, 3 e 4 misurano invece cose che **il firmware non conosce affatto**:
l'asse reale della lama nel frame del sensore, il riferimento della presa e il
controllo dei segni. Quelli non hanno alcun equivalente a bordo.

La posa "a terra, orizzontale, lama a destra" dello step 1 serve quindi a
questa app, non al firmware: mette la spada in una condizione ripetibile e
sicuramente immobile, e da' un secondo vettore di gravita' da incrociare con
quello dello step 4.

---

## 5. Caratteristica RESP - risposte

- Notify **testuali**, una **riga per notify**: il task TX accumula i caratteri
  fino al `\n` e manda la riga intera (`ble.cpp:601-690`).
- Cadenza: **una riga ogni 10 ms** (`DELAY_BETWEEN_CHUNKS_MS`), quindi ~100
  righe/s al massimo.
- Ritentativo automatico se il pool di mbuf e' pieno: la riga resta in attesa e
  viene rimandata al giro dopo, **senza perdita e senza fondersi con la riga
  successiva**.
- Il client deve comunque **bufferizzare e tagliare sui `\n`**: "una notify =
  una riga" e' un dettaglio implementativo del firmware, non una garanzia del
  trasporto.

---

## 6. MTU e limiti di pacchetto

| Voce | Valore |
|---|---|
| MTU richiesto | **247** (`NimBLEDevice::setMTU(247)`, `ble.cpp:181`) |
| MTU iniziale prima della negoziazione | 23 |
| Payload utile per notify | MTU - 3 |
| Minimo richiesto dallo stream IMU | **55** (52 + 3) |

Se `MTU - 3 < 52` la spada **disabilita lo stream** e logga una volta
`[ERROR] ATT MTU %d too small...` (`ble.cpp:424-433`): meglio non mandare niente
che far troncare il pacchetto in silenzio dallo stack. Chrome su Android negozia
tipicamente 517, Windows 247: entrambi vanno bene.

Una riga di risposta piu' lunga di MTU - 3 **viene troncata in silenzio** - vedi
anomalie.

---

## 7. Ciclo di vita della connessione

- Alla disconnessione l'advertising **riparte da solo**
  (`ServerCallbacks::onDisconnect`, `ble.h:211-222`).
- La sottoscrizione e' **per-connessione**: dopo una riconnessione il client
  deve **riscrivere il CCCD** (`onConnect` azzera `imuSubscribed`, `ble.h:176`).
  Rilevante per la riconnessione automatica della FASE 1.
- `end()` e' uno shutdown cooperativo; avviene entrando in **USB MODE**
  (pulsante tenuto premuto), da cui si esce solo con un riavvio.
- **Il BLE non viene piu' spento entrando in low power.** Il commento in
  `statemachine.cpp:376-380` e' esplicito: in `STATE_WAIT` il BLE resta su. (La
  vecchia trappola `low_power_wait_enabled=1` -> spada invisibile **non vale
  piu'**.)
- `updateBLEIMUStream()` e' chiamata **prima** del dispatch di stato
  (`statemachine.cpp:239`): lo stream funziona in `WAIT`, `RUNNING`,
  `BLE_BATTLE` e `DEBUG` allo stesso modo.
- **`ble_enabled=0` nel `config/config.txt` del repo**: con quel file la spada
  non fa proprio partire il BLE (`initialization.cpp:491`). Da verificare sulla
  SD reale.

---

## 7bis. Domande puntuali, con la riga di codice che risponde

| Domanda | Risposta | Dove |
|---|---|---|
| Nome annunciato esatto | `globalSettings.ble`; fallback del costruttore **`"LIGHTSABER"`** (maiuscolo) | `EVA01_CORE.ino:103` |
| Lo streaming parte da solo? | **Si'.** Nessun comando da mandare: basta `ble_enabled=1`, una connessione e il CCCD scritto | `statemachine.cpp:239` |
| `seq` avanza anche sui pacchetti falliti? | **Si'**, e' voluto: `seq++` e' passato come argomento a `sendIMUData()`, che puo' fallire dopo. Il buco nella numerazione e' l'unico segnale di perdita | `statemachine.cpp:140-144` |
| Il quaternione e' sempre valido? | **Si', nei pacchetti che arrivano.** Se la fusione non e' pronta `getOrientation()` torna false e il pacchetto **non viene emesso affatto** - non viene emesso con un quaternione finto | `statemachine.cpp:122-126` |
| Il bias del gyro e' compensato a bordo? | **Si'.** `clashsensor::update()` ripassa gli offset al task IMU ad ogni giro (`setFusionGyroBias`), quindi la fusione di bordo lavora gia' corretta. Lato client la calibrazione misura il **residuo** | `clashsensor.cpp:331` |
| Lo yaw parte da zero e deriva? | Parte **arbitrario** (il seed dall'accelerometro fissa solo la verticale) e **deriva**: nessun magnetometro | `lsm6ds3.cpp:723-745` |
| Terna destrorsa? | **Si'.** Il rimappaggio del `config.txt` reale (X<-raw1 segno -1, Y<-raw0, Z<-raw2) e' una permutazione dispari per un segno negativo: determinante +1 | `config/config.txt:22-27` |
| +Y punta alla punta o al pomo? | **Alla punta**, con `clash_blade_axis_sign=1`: il commento e' esplicito, "+1 se l'asse positivo della lama punta dall'elsa verso la punta" | `clashsensor.h:316-318` |
| Dove puntano X e Z rispetto all'elsa? | **Non determinato nel codice.** L'unica cosa scritta e' "Y = asse lama/roll, X/Z = piano laterale/swing". Il loro orientamento attorno alla lama si ricava solo per misura, ed e' quello che fa lo step 2 della calibrazione con il riferimento della presa | `lsm6ds3.h:123-125` |
| Unita' | gyro **dps**, accel **g**, con gli offset di calibrazione gia' sottratti e la gravita' inclusa | `statemachine.cpp:75-77` |
| Terminatore di riga sulla RESP | **`\r\n`**: `ble::println()` fa `print(str)` seguito da `print("\r\n")` | `ble.cpp:519-523` |
| Righe di log non sollecitate? | **Si', se `serial_output` vale 4, 5, 6 o 7** (`OUTPUT_BLE`, `SERIAL_BLE`, `USB_BLE`, `ALL`). Il default e' 2 = `OUTPUT_BOTH`, che il BLE non lo tocca | `logging.h:23-32`, `config.cpp:394` |
| Pulsanti dell'elsa via BLE | **No**, vedi sezione 9.3 | `button.h`, `statemachine.cpp:240` |

## 8. Anomalie e ambiguita' trovate nel codice BLE

Segnalate, non corrette.

1. **Commento obsoleto su `getAccelZ()`** - `clashsensor.h:202` dice
   `// Accel Z dinamica (senza gravita' statica)`, ma `clashsensor.cpp:320-322`
   fa solo `raw - offset`: la gravita' c'e'. Il commento induce a credere che
   `|a| ~ 1 g` a riposo non valga.
2. **Riga di risposta piu' lunga di MTU - 3: troncata in silenzio.** `bleTask`
   controlla il valore di ritorno di `notify()` (bene) ma non la lunghezza della
   riga. Con MTU 247 il limite e' 244 byte: nessun comando attuale ci arriva, ma
   non e' garantito.
3. **Doppia gestione del canale di log.** `processPendingCommands()`
   (`ble.cpp:763-770`) salva e ripristina `getOutputType()`, ma
   `handleBLECommand()` (`commandregistration.cpp:1104-1120`) lo forza a
   `OUTPUT_SERIAL` alla fine. Il ripristino esterno rimette poi il valore giusto,
   quindi oggi non si vede: resta una doppia responsabilita' fragile, con in piu'
   un `vTaskDelay(50)` dentro il loop principale.
4. **Coda comandi piena = comando perso senza feedback al client.** Il firmware
   logga, ma il log va sul canale BLE solo *durante* l'esecuzione di un comando:
   il client non riceve nulla.
5. **`sendIMUData()` non controlla `imuSubscribed`**, si fida del chiamante.
   Oggi c'e' un solo chiamante e la guardia c'e', ma la funzione e' pubblica.
6. **`t_us` e `seq` sono a 32/16 bit**: `micros()` va in overflow ogni ~71
   minuti, `seq` ogni 655 s a 100 Hz. Entrambi sono pensati per differenze, che
   restano corrette, ma il client deve usare aritmetica modulare.
7. **`config.txt` del repo e default del firmware non coincidono** sul nome
   (`deviceName`) e hanno `ble_enabled=0`: la configurazione "di fabbrica" non e'
   utilizzabile da questa app.

---

## 9. Cosa manca per l'app - proposte di modifica al firmware

Nessuna di queste modifiche e' stata applicata. Tutte sono facoltative: l'app
puo' funzionare senza, con le rinunce indicate.

### 1. Nome che inizia per `Light` (impatto: filtro di scansione)

Il `namePrefix: "Light"` della FASE 1 funziona solo se `ble=` lo rispetta. Tre
opzioni, in ordine di invasivita':

- **Nessuna modifica al firmware**: scrivere `ble=Lightsaber` in
  `config/config.txt` (e sulla SD) e mettere `ble_enabled=1`.
- **Nessuna modifica, lato app**: filtrare per **service UUID** invece che per
  nome - e' l'unico dato che non dipende dalla configurazione. La FASE 1 ammette
  `filters: [{namePrefix}, {services:[UUID]}]` in OR; il default di
  `lightsaber_ble_name_prefix` andrebbe reso vuoto/disattivabile.
- **Modifica minima al firmware** (1 riga, `config.cpp:419`): default
  `"Lightsaber"` invece di `"deviceName"`.

**Raccomandazione:** filtro per service UUID come filtro primario, nome come
rete di sicurezza. E' la stessa scelta gia' fatta da `blecalib.html` e
`trainer.html`.

### 2. Colore della lama durante la calibrazione (impatto: FASE 3)

Il controllo colore **esiste** (`colorw`, `ledon`, `ledoff`, `led`), ma:

- fuori da `STATE_RUNNING` / `STATE_BLE_BATTLE` la state machine puo' riscrivere
  il colore al giro successivo;
- il lampeggio a 500 ms significa **2 comandi/s** sulla CMD characteristic,
  ciascuno con il suo `vTaskDelay(50)`: sostenibile, ma non gratis.

**Sequenza consigliata, senza toccare il firmware:** `battle on` ->
`battle ignite` -> alternare `colorw 0xFFD40000` / `ledoff` -> a fine
calibrazione `battle off`.

**Superato (2026-09):** il lampeggio ora e' a bordo, `battle led blink HEX ms`,
un comando per cambio di fase invece che per ogni accensione. Vedi la
tabella dei comandi.

### 3. Pulsante fisico notificato via BLE (impatto: FASE 5, re-centering)

**Non esiste.** `button.update()` e' polling locale in `runStateMachine`
(`statemachine.cpp:240`) e le azioni sono cablate: hold -> USB MODE, doppio
click -> WIFI MODE. Nessuna characteristic lo notifica.

Conseguenza: il re-centering dentro il visore resta affidato al **gesto con la
spada** (`lightsaber_recenter_hold_sec`) e al doppio tap. Il punto "pulsante
fisico dell'elsa" della FASE 5 va **omesso**.

Modifica minima se lo si volesse: una characteristic NOTIFY `...90af` con un
byte di evento, oppure - meno invasivo - riusare la RESP characteristic
emettendo una riga `[BUTTON] click`. **Da concordare, non inclusa.**

### 4. Assetto: usare quello di bordo o rifarlo nel browser? (impatto: FASE 5)

Il firmware **manda gia'** un quaternione Mahony fuso sul task IMU, con bias
stimato da fermi e dt uniforme - condizioni che il browser non ha (rate
irregolare, pacchetti persi).

La FASE 5 chiede invece Madgwick/Mahony **lato client** su gyro+accel. Entrambe
le strade sono percorribili e i dati per tutte e due sono nel pacchetto.
Proposta: implementare la fusione client come da specifica (e' quella che i
parametri `lightsaber_fusion_*` descrivono) **e** tenere il quaternione di bordo
come sorgente alternativa selezionabile, visto che arriva gratis. Serve una
chiave in piu', es. `lightsaber_orientation_source = onboard|client`. **Da
confermare.**

### 5. ODR e fondo scala IMU (impatto: FASE 6)

Non configurabili via BLE, sono scritti nei registri all'init. I tre parametri
`lightsaber_imu_odr_hz`, `lightsaber_accel_range_g`, `lightsaber_gyro_range_dps`
vanno **omessi** dallo schema, oppure inseriti come sola lettura con i valori
fissi 1660 Hz / 16 g / 2000 dps a titolo informativo.

### 6. Rate dello stream (impatto: FASE 6)

`BLE_IMU_STREAM_HZ` e' una `#define` (100 Hz), non un parametro. Nessun comando
lo cambia. Il rate reale si legge con `imustat`.

---

## 10. Riepilogo delle costanti per `protocol.js`

```
SERVICE_UUID   = '12345678-1234-5678-1234-56789abcdef0'
IMU_CHAR_UUID  = '12345678-1234-1234-1234-1234567890ac'  // READ + NOTIFY
CMD_CHAR_UUID  = '12345678-1234-1234-1234-1234567890ad'  // WRITE + WRITE_NR
RESP_CHAR_UUID = '12345678-1234-1234-1234-1234567890ae'  // READ + NOTIFY

IMU_PACKET_LEN_V1 = 28
IMU_PACKET_LEN_V2 = 52
IMU_FLAG_CLASH    = 0x0001
IMU_STREAM_HZ_NOM = 100
MTU_MIN_FOR_IMU   = 55        // 52 + 3

BLADE_AXIS = 'Y'              // asse lama nel frame del sensore (clash_blade_axis_sign = +1)
ACC_UNIT   = 'g'              // gravita' inclusa
GYRO_UNIT  = 'dps'
QUAT_ORDER = [w, x, y, z]     // body -> world, mondo Z-up, yaw arbitrario
```
