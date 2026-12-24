<div align="center">

<img src="resources/icon.png" width="112" alt="VIRIDIS Control" />

# VIRIDIS Control

**Ground control station for the VIRIDIS student submarine**: piloting, telemetry, mission recording and a training simulator for the ROBO 2027 competition.

[![CI](https://github.com/projectviridis/VIRIDIS_Firmware/actions/workflows/ci.yml/badge.svg)](https://github.com/projectviridis/VIRIDIS_Firmware/actions/workflows/ci.yml)
[![release](https://img.shields.io/github/v/release/projectviridis/VIRIDIS_Firmware?style=flat-square&labelColor=04101c&color=4bff9a&label=release)](https://github.com/projectviridis/VIRIDIS_Firmware/releases/latest)
![platforms](https://img.shields.io/badge/Windows%20·%20macOS%20·%20Linux-0e5a63?style=flat-square&labelColor=04101c)
![Electron](https://img.shields.io/badge/Electron-38-4e9fd4?style=flat-square&labelColor=04101c&logo=electron&logoColor=white)
![React](https://img.shields.io/badge/React-19-4e9fd4?style=flat-square&labelColor=04101c&logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-4e9fd4?style=flat-square&labelColor=04101c&logo=typescript&logoColor=white)
![tests](https://img.shields.io/badge/tests-275%20✓-4bff9a?style=flat-square&labelColor=04101c)
[![license](https://img.shields.io/badge/license-MIT-4e9fd4?style=flat-square&labelColor=04101c)](LICENSE)

**English** · [Čeština](README.cs.md)

[Installation](#installation) · [First dive](#first-dive) · [Controls](#controls) · [Simulator](#robo-2027-training-simulator) · [Mission review](#mission-recording-and-review) · [Troubleshooting](#troubleshooting) · [For developers](#for-developers)

<img src="docs/screenshots/sim-onboard-en.jpg" alt="DIVE screen in the training simulator" width="100%" />

</div>

---

## What it is

VIRIDIS Control is the desktop application used to pilot the **VIRIDIS V4** submarine (4 thrusters, external depth sensor) and the **VIRIDIS V6** (6 thrusters). It talks to the vehicle over USB / serial using the same binary protocol as the firmware. The camera image fills the whole screen with the instruments drawn on top of it, and every dive is recorded, video included. Without a vehicle you can train in a **3D simulator of the competition pool**, with water physics and scoring according to the rules.

The interface is available in **English and Czech**, and its look follows [projectviridis.dev](https://www.projectviridis.dev/). Colour is reserved for states that need attention (*dark cockpit* principle): when everything is fine, the screen stays calm.

### Highlights

| | |
|---|---|
| 🎮 **Piloting** | W A S D (plus Q E on V6), ballast I / K, motor PWM and pump limit sliders. All keys can be remapped. |
| 🧭 **HUD over video** | Compass tape, depth gauge with zeroing, attitude, temperature, ballast. The water behind the instruments darkens with depth. |
| 🛰️ **Digital twin** | A true-scale 3D model of the vehicle that tilts with the accelerometer, with thrusters lit by the commands. Switch to **PLAN** for a technical top-down drawing. |
| 🚨 **Alarms** | Only when something is wrong: link loss, CRC errors, depth not zeroed, accelerometer not calibrated, recording stopped… |
| 🎛️ **Service** | Motor mixer, ballast PID, BMI160 calibration, camera selection, link rate. All in the side drawer. |
| ⏺️ **Mission recording** | Every dive is saved automatically (telemetry, commands, events, video), and the recording survives an app crash. |
| 🔍 **Review** | Mission playback: video, digital twin and charts on one timeline, alarms over time, CSV export. |
| 🏊 **ROBO 2027 simulator** | A 25 × 12.5 m pool with the course from the rules, 6-DOF physics, ballast taken from the CAD model, firmware emulation and scoring. |
| 🛟 **Resilience** | The vehicle is stopped when the window loses focus or the UI stops responding. A failed panel does not take down the video or the controls, and errors are written to a log. |

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/home-en.jpg" alt="Home screen" /><br /><sub><b>00 SURFACE</b>: choose the vehicle (V4 / V6), port or simulator, mission name, list of recordings</sub></td>
    <td width="50%"><img src="docs/screenshots/dive-en.jpg" alt="V6 dive screen" /><br /><sub><b>01 DIVE</b>: HUD, digital twin and the keys for the selected vehicle (here V6 with diagonal Q / E)</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/review-en.jpg" alt="Mission review" /><br /><sub><b>02 REVIEW</b>: video, course map, values and charts, all synchronised to one cursor</sub></td>
    <td><img src="docs/screenshots/sim-top-en.jpg" alt="Simulator top view" /><br /><sub><b>Simulator</b>: top view of the competition course (slalom, tunnel, object plate, dock)</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/mixer-en.jpg" alt="Mixer" /><br /><sub><b>Side drawer</b>: motor mixer and mapping of thrusters to the 3D model</sub></td>
    <td><img src="docs/screenshots/physics-en.jpg" alt="Simulator physics" /><br /><sub><b>Physics</b>: every simulation parameter can be tuned to pool measurements</sub></td>
  </tr>
</table>

---

## Installation

### Windows

Download one of these files from **[Releases](https://github.com/projectviridis/VIRIDIS_Firmware/releases/latest)** (checksums are in `SHA256SUMS.txt`):

| File | When to use it |
|---|---|
| `VIRIDIS-Control-Setup-0.2.0.exe` | **Installer.** Installs the app for the current user (no administrator rights needed) and creates desktop and Start menu shortcuts. Uninstall it like any other app. |
| `VIRIDIS-Control-0.2.0-portable.exe` | **Portable version.** Nothing is installed; just run it, for example from a USB stick on the competition laptop. |

> [!NOTE]
> The app is not digitally signed yet, so Windows SmartScreen shows a warning on first launch: *"Windows protected your PC"*. Click **More info → Run anyway**. How to enable signing is described in [docs/RELEASING.md](docs/RELEASING.md) (in Czech).

**USB adapter driver:** the vehicle connects through a USB-to-serial adapter (CH340, CP210x or FTDI, depending on the board). If no COM port appears in the app, install the driver from the adapter's manufacturer.

### macOS and Linux

The configuration for `.dmg`, `.AppImage` and `.deb` is ready in `electron-builder.yml`, but these builds have not been built or tested yet. See [For developers](#for-developers) for how to build them. On Linux, the user must be in the `dialout` group to access the serial port.

### Firmware requirements

The app expects the current firmware (`ponorka_4x_v2.ino` for V4, `ponorla_v6.ino` for V6) from December 2026:

- the same key bit order on V4 and V6,
- manual ballast pumping (I / K) overrides the PID on **both** versions,
- the V6 minimum pump PWM is no longer lost on connect.

With older V4 firmware, the Q key runs the pump, and with the PID enabled I / K do not pump at all. **Reflash the boards before the first run.**

---

## First dive

### Without a vehicle (simulator)

1. Start **VIRIDIS Control**.
2. Choose **VIRIDIS V4** or **V6**, select **Simulator** under Link and click **Dive**.
3. The vehicle floats at the surface by the pool edge with an empty ballast tank, just like when the team puts it in the water. Hold **K**: the pump fills the ballast and the vehicle starts to sink (at about 15 ml).
4. Drive with **W** and turn with **A / D**. Press **C** to switch the camera view (onboard → chase → top).
5. In the **Training** panel, start a scored run with **Start run**. The clock starts with the first movement.

### With the vehicle

1. Connect the vehicle with a USB cable and switch it on.
2. In the **Link** panel, choose the port (e.g. `COM6`) and the baud rate (default **9600 Bd**). **Refresh** updates the port list.
3. Enter a **mission name** (e.g. "Reservoir 03"); it is how you find the mission later in the recordings. Then click **Dive**.
4. Before the vehicle goes into the water, check:
   - **BMI160 calibration** (side drawer → Calibration): the vehicle must lie still,
   - **Depth zeroing** (V4 only): the vehicle must be at the surface. Until the depth is zeroed, the NOT TARED label stays on,
   - **Camera** (side drawer → Camera): choose the USB grabber and the image fills the screen.
5. After the dive, click **← Surface**. The vehicle is stopped, the link is closed and the mission is saved. It appears at the top of the **Recordings** list.

---

## Controls

| Key | Action | Note |
|:---:|---|---|
| **W** | forward | V4: M1 + M6, V6: rear thrusters |
| **S** | backward | |
| **A** / **D** | turn left / right | |
| **Q** / **E** | diagonal thrusters | **V6** only |
| **K** | ballast: water **in** (dive) | peristaltic pump, ~39 ml/min |
| **I** | ballast: water **out** (surface) | |
| **Tab** / **☰** | side drawer (mixer, PID, calibration, controls, camera, link) | |
| **?** | controls overview | |
| **C** | simulator camera view (onboard / chase / top) | simulator only |
| **Esc** | close the drawer or the overview | |

All driving keys can be remapped in the side drawer, on the **Controls** tab. The app warns about conflicts, i.e. two actions on the same key.

> [!IMPORTANT]
> **Control safety:** the main process sends commands 10 times per second. If the window loses focus, or the interface does not respond for more than 500 ms or crashes, pressed keys are ignored and the vehicle receives a zero command. If commands stop arriving altogether, the firmware stops the motors on its own (V4 after 1 s, V6 after 2 s).

**Mission review:** Space play / pause, ← / → ±5 s (±1 s with Shift), Home / End, Esc back.

---

## ROBO 2027 training simulator

The simulator lets you practise the course of **ROBO-VEHICLE PILSEN 2027 (ROV category)** without hardware. It is not a separate game: it receives **the same binary frames** as the real vehicle and answers with the same telemetry, so you train with exactly the interface you will use at the competition.

**Course:** a 25 × 12.5 × 2.2 m pool with a start gate, a slalom (3 poles, alternating sides), a 580 × 580 × 2000 mm tunnel, a plate with three objects and a Ø 300 mm target, and a 600 × 600 mm dock. Optionally, the obstacles are shifted at random by ±100 mm, as the rules allow the organiser to do.

**Scoring according to the rules:**

| Task | Points |
|---|---|
| Start gate (must come first, with the whole vehicle) | 10 |
| Slalom: entry gate → 3 poles on alternating sides → exit gate | 10 |
| Tunnel: pass through the full cross-section | 10 |
| Objects: each fully inside the Ø 300 target | 3 × 10 |
| Dock (holding position): 30 s still and at a constant depth | 15 |
| Compactness: 15 × (500 − Dmax) / 500, for 195 mm | 9.2 |
| Touching an obstacle (the bottom, the object plate and the objects do not count) | −2 |

**Physics:**
- **Motion:** a 6-DOF rigid body with a 2 ms step. It models buoyancy and gravity with a moving centre of mass, quadratic and linear water drag, added mass and contacts with obstacles.
- **Thrusters:** placed as in the 3D model, with a dead band and spin-up time.
- **Ballast from CAD:** 48 vertical cells in the double hull wall (166 ml), connected by Ø 2.2 mm holes. Water moves between them slowly when the vehicle tilts. If an obstacle holds the vehicle tilted for a while, the tilt then persists for tens of seconds, just like on the real vehicle.
- **Firmware:** the simulator does what the firmware does: motor mixing, failsafe, ballast PID (different for V4 and V6), and the water estimate that counts a fixed 40 ml/min.

All physical parameters are on the **Physics** tab of the side drawer, together with how to measure them in the pool (thruster force, speed, recovery from a tilt…).

<img src="docs/screenshots/sim-results-en.jpg" alt="Run result" width="100%" />

---

## Mission recording and review

Every dive is **recorded automatically**, in the simulator and with the real vehicle. Recording runs in the main process and never delays the controls. If writing fails (disk full), the dive continues and the HUD shows a warning.

| File | Contents |
|---|---|
| `mission.json` | metadata: vehicle, port, settings, video segments, summary (duration, max depth, CRC errors, link drop-outs…) |
| `events.ndjson` | every telemetry frame, the commands **actually sent**, link status and events (calibration, zeroing, focus…), one JSON per line |
| `video-N.webm` | camera video (VP9); in the simulator, a recording of the 3D scene |

Data is only ever appended, so after an app crash the recording stays readable up to the last line written.

**Review** (screen 02) includes:
- video synchronised with charts of depth, heading, attitude, temperature, ballast and thrusters,
- the digital twin and the values at the cursor time,
- the alarms that would have been on in the HUD at that moment,
- for the simulator, a course map with the trajectory and points,
- **CSV** export.

---

## Troubleshooting

- **A single panel fails** (compass, digital twin…): it is replaced by *"Panel failed · Try again"*. The video, the other instruments and the controls keep working.
- **The whole interface fails:** an error screen appears with **Try again**, **Reload** and **Open logs**. If the window process itself crashes, the app reloads it automatically (at most 3 times per minute). The vehicle is stopped in the meantime.
- **Logs:** errors, connects and disconnects are written to `viridis-YYYY-MM-DD.log`. Logs are kept for 14 days, at most 5 MB per day. Send them to the developers together with the mission name.
- **Cannot connect:** check the port and baud rate (9600 Bd), whether another program holds the port (Arduino IDE, a serial terminal), and the adapter driver.
- **The vehicle does not react to I / K:** on V4 with old firmware and the PID enabled, I / K do not run the pump; flash the current firmware. Also check the **pump limit** (slider at the bottom) and the **minimum pump PWM** (V6, PID tab).

### Where the data lives

| | Windows | macOS | Linux |
|---|---|---|---|
| Missions | `%APPDATA%\VIRIDIS Control\missions` | `~/Library/Application Support/VIRIDIS Control/missions` | `~/.config/VIRIDIS Control/missions` |
| Logs | `%APPDATA%\VIRIDIS Control\logs` | `…/VIRIDIS Control/logs` | `…/VIRIDIS Control/logs` |
| Settings | `%APPDATA%\VIRIDIS Control\settings.json` | `…/VIRIDIS Control/settings.json` | `…/VIRIDIS Control/settings.json` |

---

## For developers

### Quick start

You need **Node.js 20+** (developed on Node 21) and Git.

```bash
git clone https://github.com/projectviridis/VIRIDIS_Firmware.git
cd VIRIDIS_Firmware
npm install        # dependencies + builds the native serialport module for Electron
npm run dev        # development mode with hot reload
```

| Command | What it does |
|---|---|
| `npm run dev` | development mode (electron-vite, hot reload) |
| `npm run build` | production build into `out/` |
| `npm start` | runs the built app |
| `npm test` | 275 tests (vitest): protocol, simulator and physics, scoring, mission recording, review, settings, logs… |
| `npm run typecheck` | type check of the main process and the UI (TypeScript strict) |
| `npm run snapshot` | builds the app and saves screenshots of all screens into `snapshots/` (visual check) |
| `npm run dist` | installer into `dist/`: on Windows a `Setup.exe` and a portable `.exe` |

### Architecture

```
┌─────────────────── Electron MAIN (Node) ───────────────────┐        ┌────────── RENDERER (React 19) ──────────┐
│ LinkSession                                                │  IPC   │ Zustand: telemetry, link, keys,         │
│  ├─ TX loop 10 Hz from the latest control state ◄──────────┼────────┤   alarms, settings, simulator           │
│  │   (UI heartbeat every 100 ms, otherwise stop)           │        │ HUD (SVG), side drawer, ErrorBoundary   │
│  ├─ RX → FrameParser → telemetry / pressure / PID ─────────┼───────►│ digital twin (three.js + R3F)           │
│ Link = SerialLink (serialport) │ SimLink (physics+firmware)│        │ simulator 3D pool, camera (getUserMedia)│
│ MissionRecorder → missions/<id>/  (NDJSON + WebM)          │        │ Review: playback, charts, CSV           │
│ CrashLog → logs/   SettingsStore → settings.json           │        └─────────────────────────────────────────┘
└────────────────────────────────────────────────────────────┘
            src/shared: protocol, simulator, physics, scoring, alarms, i18n — plain TypeScript, no Electron, tested
```

```
src/
├── main/            main process: window, IPC, LinkSession (TX loop, safety), links, mission recording, logs
├── preload/         typed window.viridis API via contextBridge
├── renderer/src/    React: screens/ (Surface, Dive, Review), components/ (HUD, twin/, drawer/, sim/, review/), store/, lib/
└── shared/
    ├── protocol/    CRC, frames, parser, V4/V6 profiles, byte-level vehicle simulator
    ├── sim/         ROBO 2027 course, 6-DOF physics, ballast from CAD, firmware emulation, scoring
    ├── i18n/        Czech (source of keys) and English (completeness checked by the type system)
    └── …            alarms, water colour, top-down plan, settings, recording format, review reconstruction
```

### Protocol at a glance

| Direction | Frame | Contents |
|---|---|---|
| PC → vehicle | `0xBB` control | keys (bit field), PWM of 6 motors, pump limit, CRC |
| PC → vehicle | `0xBD` / `0xBE` | set / read ballast PID |
| PC → vehicle | `0xBF` | minimum pump PWM (V6 only) |
| vehicle → PC | `0xAA 0x01` | telemetry: heading, temperature, hull pressure, ballast, accelerometer, gyroscope, magnetometer |
| vehicle → PC | `0xAA 0x02` | external pressure sensor: depth (V4 only) |

The implementation and its tests are in `src/shared/protocol/`. The V4 and V6 profiles (bit maps, failsafe, minimum send rate) are in `profiles.ts`.

### Principles

- **Electron security:** `contextIsolation`, `sandbox` and disabled `nodeIntegration`, a strict CSP, no navigation away from the app. The main process always validates data coming from the UI (mission ids, paths, physics parameters, error reports).
- **Control never waits for anything else:** recording, logging and the simulator run inside `try/catch`, so their errors never stop the controls.
- **Pure logic lives in `src/shared/`** and is tested. The UI only displays.
- **Texts** are in `src/shared/i18n/cs.ts` and `en.ts`. The English dictionary is type-checked against the Czech one, so a missing translation fails to compile. Code comments are in Czech.

### Snapshot mode

<details>
<summary>Environment variables for automatic screenshots (visual checks, README images)</summary>

| Variable | Meaning |
|---|---|
| `VIRIDIS_SNAPSHOT=path.png` | after loading, saves a screenshot of the window and exits |
| `VIRIDIS_AUTOSTART=sim:V4` / `sim:V6` / `home` | go straight to the simulator or to the home screen |
| `VIRIDIS_SNAPSHOT_KEYS=wk@chase~running` | pressed keys, simulator `@view` (`onboard`, `chase`, `top`), run `~state` |
| `VIRIDIS_SNAPSHOT_DRAWER=mixer` | open side drawer tab |
| `VIRIDIS_SNAPSHOT_TWIN=plan` | digital twin in PLAN mode |
| `VIRIDIS_SNAPSHOT_DELAY=5000` | wait before the screenshot [ms] |
| `VIRIDIS_SNAPSHOT_SIZE=1280x720` | window size |
| `VIRIDIS_SNAPSHOT_CAMERA=1` | Chromium fake camera (test pattern) |
| `VIRIDIS_REVIEW=latest` | a short simulated dive, then opens its review |
| `VIRIDIS_LANG=en` | screenshot language |
| `VIRIDIS_SIM_DEPTH=1.8` | initial simulator depth [m] |

In snapshot mode, settings, missions and logs are stored in a temporary folder, so the user's real data is never touched.
</details>

### CI and releases

Every push and pull request runs the type check, tests and build in GitHub Actions. To release a **new version**, bump the version in `package.json` and push a `vX.Y.Z` tag. CI then builds the installers (signing them if certificate credentials are configured) and publishes a Release. Details: [docs/RELEASING.md](docs/RELEASING.md) (in Czech).

### Building the installer manually

```bash
npm run dist
# dist/VIRIDIS-Control-Setup-0.2.0.exe      installer (NSIS, per user)
# dist/VIRIDIS-Control-0.2.0-portable.exe   portable version
```

The macOS installer (`.dmg`) is built on a Mac and the Linux packages (`.AppImage`, `.deb`) on Linux, with the same command. `python scripts/make-icon.py` regenerates the icon (requires Pillow).

---

## License

VIRIDIS Control is open source under the [MIT License](LICENSE): you may use, modify and distribute it, including commercially, as long as you keep the copyright and license notice. The software comes without any warranty.

Third-party libraries and fonts (for example IBM Plex, SIL OFL 1.1) keep their own licenses.

---

<div align="center">
<sub>Made by the <b>VIRIDIS</b> team · <a href="https://www.projectviridis.dev/">projectviridis.dev</a></sub>
</div>
