# Lightsaber 3D Trainer

**Virtual reality training with a real lightsaber.** The EVA01 saber connects to your phone over Bluetooth, the phone goes into a cardboard headset, and inside the headset the blade moves exactly like the one in your hand: enemies come from every direction and must be struck, deflected or swept away with a shockwave.

The app runs **entirely on the phone**, with no server and no install step: it is a web page that installs as an app and also works offline.

**Try it:** https://vr3dsaber.fabrizio-benatti.it

---

## How it works

```
 EVA01 saber                     Phone (browser)                            Headset
┌─────────────┐   Bluetooth LE    ┌──────────────────────────────────────┐   ┌───────────┐
│ 6-axis IMU  │ ───────────────▶ │ Web Bluetooth → sensor fusion →      │ ─▶│ stereo    │
│ (gyro+acc)  │                   │ calibration → 3D scene (three.js)    │   │ view      │
│ firmware    │ ◀─────────────── │ → game, audio, HUD                   │   │ cardboard │
└─────────────┘     commands     └──────────────────────────────────────┘   └───────────┘
```

1. **Connection** – the page uses **Web Bluetooth** to connect to the saber and continuously receive motion sensor data (gyroscope and accelerometer) together with the orientation already computed on board.
2. **Orientation** – the data is fused in the browser to track the blade's attitude in real time, compensating for gyroscope drift, temperature effects and scale errors.
3. **Guided calibration** – before playing, a short button-free procedure asks you to hold the saber in a few poses (on the ground, forward, right, up) and aligns the virtual blade with the real one. Wrist rolls, which vary from player to player, can be calibrated too.
4. **Virtual reality** – the scene is rendered with **three.js** in stereoscopic view for the headset (or in single view, phone in hand); the head is tracked with the phone's own sensors.
5. **Game** – six levels of increasing difficulty: enemies approaching from ever wider sectors, shooters whose bolts must be deflected, armored enemies, rhythm waves in the final level. A quick roll of the saber unleashes the shockwave. Voices, music and sound effects accompany the match.

## Main features

- **Installable app (PWA)** – in Chrome for Android: *menu → Install app*. After the first visit, pages, scripts, audio and the 3D engine stay on the phone and the app starts even without a network.
- **Configurator** – over a hundred settings (3D view, blade position, difficulty, sensors, audio…) editable from a dedicated page, validated and saved in the browser; they can be exported and imported.
- **Recordings** – sessions can be recorded on the phone, downloaded or shared.
- **Review** – a recorded match can be watched again like a movie, from several viewpoints, with a level-by-level analysis.
- **Verify** – replays the raw data of a session to check how the code behaves after a change.

## Requirements

- An **EVA01** saber running the EVA01_CORE firmware.
- An Android phone with **Chrome** (Web Bluetooth and an HTTPS connection are required).
- A cardboard headset, for VR mode.

> On iPhone, Safari does not support Web Bluetooth: use a browser that does, such as Bluefy.

> The app's interface is in Italian.

## Project structure

| Path | Contents |
|---|---|
| `index.html` | the Trainer: 3D scene, game and the schema of every setting |
| `js/saber-ble/` | Bluetooth link, saber protocol, sensor fusion, calibrations, UI |
| `js/game/` | levels, enemies, effects, audio and game logic |
| `js/web/` | in-browser storage for configuration and recordings |
| `config_gui.html` | settings configurator |
| `logs.html`, `rivedi.html` | recordings and match review |
| `config.txt` | default configuration values |
| `mp3/` | music, voices and sound effects |
| `sw.js`, `manifest.webmanifest` | offline support and app installation |
| `docs/BLE_API.md` | description of the saber's Bluetooth interface (Italian) |

## Deployment

The site is static: every push to `main` is deployed automatically to Cloudflare Workers. After a change, bump the `VERSIONE` constant in `sw.js` so that phones with the app installed fetch the new version the next time they open it online.

## Related projects

- **[Saber Lite](https://eva01.fabrizio-benatti.it)** – the companion app to control the saber from your phone: colors, sounds and firmware updates.

---

© Fabrizio Benatti · [fabrizio-benatti.it](https://fabrizio-benatti.it)
