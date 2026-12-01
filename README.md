<div align="center">

<img src="resources/icon.png" width="112" alt="VIRIDIS Control" />

# VIRIDIS Control

**Řídicí stanice pro studentskou ponorku VIRIDIS**: pilotování, telemetrie, záznam misí a tréninkový simulátor soutěže ROBO 2027.

[![CI](https://github.com/projectviridis/VIRIDIS_Firmware/actions/workflows/ci.yml/badge.svg)](https://github.com/projectviridis/VIRIDIS_Firmware/actions/workflows/ci.yml)
[![vydání](https://img.shields.io/github/v/release/projectviridis/VIRIDIS_Firmware?style=flat-square&labelColor=04101c&color=4bff9a&label=vydání)](https://github.com/projectviridis/VIRIDIS_Firmware/releases/latest)
![platformy](https://img.shields.io/badge/Windows%20·%20macOS%20·%20Linux-0e5a63?style=flat-square&labelColor=04101c)
![Electron](https://img.shields.io/badge/Electron-38-4e9fd4?style=flat-square&labelColor=04101c&logo=electron&logoColor=white)
![React](https://img.shields.io/badge/React-19-4e9fd4?style=flat-square&labelColor=04101c&logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-4e9fd4?style=flat-square&labelColor=04101c&logo=typescript&logoColor=white)
![testy](https://img.shields.io/badge/testy-268%20✓-4bff9a?style=flat-square&labelColor=04101c)

[Instalace](#instalace) · [První ponor](#první-ponor) · [Ovládání](#ovládání) · [Simulátor](#tréninkový-simulátor-robo-2027) · [Rozbor mise](#záznam-a-rozbor-mise) · [Když se něco pokazí](#když-se-něco-pokazí) · [Pro vývojáře](#pro-vývojáře)

<img src="docs/screenshots/sim-onboard.jpg" alt="Obrazovka PONOR v tréninkovém simulátoru" width="100%" />

</div>

---

## Co to je

VIRIDIS Control je desktopová aplikace, ze které se pilotuje ponorka **VIRIDIS V4** (4 trysky, externí hloubkoměr) a **VIRIDIS V6** (6 trysek). Komunikuje s ponorkou po USB / sériové lince stejným binárním protokolem jako firmware. Obraz z kamery ukazuje přes celou obrazovku a přes něj kreslí přístroje. Každý ponor nahraje, včetně videa. Bez ponorky se v ní dá trénovat v **3D simulátoru soutěžního bazénu**, který má fyziku vody a hodnotí jízdu podle pravidel.

Rozhraní je **česky i anglicky** a vzhled vychází z webu [projectviridis.dev](https://www.projectviridis.dev/). Barva je jen pro stavy, které vyžadují pozornost (zásada *dark cockpit*): když je všechno v pořádku, obrazovka je klidná.

### Hlavní funkce

| | |
|---|---|
| 🎮 **Pilotování** | Klávesy W A S D (Q E u V6), balast I / K, PWM motorů a limit čerpadla posuvníky. Klávesy jdou přemapovat. |
| 🧭 **HUD přes video** | Kompasová páska, hloubkoměr s nulováním, náklon, teplota, balast. Voda za přístroji tmavne s hloubkou. |
| 🛰️ **Digitální dvojče** | 3D model ponorky ve skutečném měřítku, naklání se podle akcelerometru a trysky svítí podle příkazů. Přepnutím na **PLÁN** se ukáže technický půdorys. |
| 🚨 **Alarmy** | Jen když je problém: výpadek linky, chyby CRC, nevynulovaná hloubka, nekalibrovaný akcelerometr, zastavený záznam… |
| 🎛️ **Servis** | Mixer motorů, PID balastu, kalibrace BMI160, výběr kamery, rychlost linky. Všechno v bočním panelu. |
| ⏺️ **Záznam mise** | Každý ponor se ukládá automaticky (telemetrie, příkazy, události, video) a přežije i pád aplikace. |
| 🔍 **Rozbor** | Přehrávání mise: video, dvojče a grafy na jedné časové ose, alarmy v čase, export do CSV. |
| 🏊 **Simulátor ROBO 2027** | Bazén 25 × 12,5 m s tratí z pravidel, 6DOF fyzika, balast z CAD modelu, emulace firmwaru a bodování. |
| 🛟 **Odolnost** | Při ztrátě fokusu nebo výpadku UI dostane ponorka stop. Spadlý panel neshodí video ani ovládání a chyby se zapisují do logu. |

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/home.jpg" alt="Úvodní obrazovka" /><br /><sub><b>00 HLADINA</b>: výběr ponorky (V4 / V6), port nebo simulátor, název mise, seznam záznamů</sub></td>
    <td width="50%"><img src="docs/screenshots/dive.jpg" alt="Obrazovka ponoru V6" /><br /><sub><b>01 PONOR</b>: HUD, digitální dvojče a klávesy podle profilu (tady V6 s diagonálními Q / E)</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/review.jpg" alt="Rozbor mise" /><br /><sub><b>02 ROZBOR</b>: video, mapa trati, hodnoty a grafy synchronizované s jedním kurzorem</sub></td>
    <td><img src="docs/screenshots/sim-top.jpg" alt="Simulátor shora" /><br /><sub><b>Simulátor</b>: pohled shora na soutěžní trať (slalom, tunel, deska s objekty, dok)</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/mixer.jpg" alt="Mixer" /><br /><sub><b>Boční panel</b>: mixer motorů a přiřazení trysek k 3D modelu</sub></td>
    <td><img src="docs/screenshots/physics.jpg" alt="Fyzika simulátoru" /><br /><sub><b>Fyzika</b>: všechny parametry simulace jdou upravit podle měření v bazénu</sub></td>
  </tr>
</table>

---

## Instalace

### Windows

Stáhni z **[Releases](https://github.com/projectviridis/VIRIDIS_Firmware/releases/latest)** jeden z těchto souborů (kontrolní součty jsou v `SHA256SUMS.txt`):

| Soubor | Kdy ho použít |
|---|---|
| `VIRIDIS-Control-Setup-0.2.0.exe` | **Instalátor.** Nainstaluje aplikaci pro aktuálního uživatele (bez administrátorských práv), vytvoří zástupce na ploše a v nabídce Start. Odinstaluje se jako každá jiná aplikace. |
| `VIRIDIS-Control-0.2.0-portable.exe` | **Přenosná verze.** Nic se neinstaluje, stačí ji spustit, třeba z flashky na soutěžním notebooku. |

> [!NOTE]
> Dokud instalátor není digitálně podepsaný, Windows SmartScreen při prvním spuštění ukáže varování *„Systém Windows ochránil váš počítač“*. Klikni na **Další informace → Přesto spustit**. Jak podpis zapnout, popisuje [docs/RELEASING.md](docs/RELEASING.md).

**Ovladač USB převodníku:** ponorka se připojuje přes USB-sériový převodník (CH340, CP210x nebo FTDI podle desky). Pokud se v aplikaci neobjeví žádný port COM, nainstaluj ovladač od výrobce převodníku.

### macOS a Linux

Konfigurace pro `.dmg`, `.AppImage` a `.deb` je připravená v `electron-builder.yml`, ale zatím se nesestavovala ani nezkoušela. Sestavení je popsané v části [Pro vývojáře](#pro-vývojáře). Na Linuxu musí být uživatel ve skupině `dialout`, jinak k sériovému portu nemá přístup.

### Požadavky na firmware

Aplikace počítá s aktuálními firmwary (`ponorka_4x_v2.ino` pro V4, `ponorla_v6.ino` pro V6) z prosince 2026:

- sjednocené pořadí bitů kláves (V4 = V6),
- ruční čerpání balastu (I / K) má přednost před PID u **obou** verzí,
- minimum čerpadla V6 se při připojení neztrácí.

Se starším firmwarem na V4 dělá klávesa Q čerpadlo a s PID zapnutým I / K vůbec nečerpají. **Před první jízdou desky přeflashuj.**

---

## První ponor

### Bez ponorky (simulátor)

1. Spusť **VIRIDIS Control**.
2. Vyber **VIRIDIS V4** nebo **V6**, ve spojení zvol **Simulátor** a klikni na **Ponořit se**.
3. Ponorka plave na hladině u kraje bazénu s prázdným balastem, stejně jako když ji tým vloží do vody. Podrž **K**: čerpadlo napustí balast a ponorka se začne potápět (při ~15 ml).
4. Jeď **W**, zatáčej **A / D**. Pohled kamery se přepíná klávesou **C** (pilot → za ponorkou → shora).
5. V panelu **Trénink** spusť hodnocenou jízdu tlačítkem **Start jízdy**. Hodiny se rozběhnou prvním pohybem.

### S ponorkou

1. Připoj ponorku USB kabelem a zapni ji.
2. V panelu **Spojení** vyber port (např. `COM6`) a rychlost (výchozí **9600 Bd**). Seznam portů obnovíš tlačítkem **Obnovit**.
3. Napiš **název mise** (třeba „Přehrada 03“), podle něj ji později najdeš v záznamech. Pak klikni na **Ponořit se**.
4. Než ponorku pustíš do vody, zkontroluj:
   - **Kalibrace BMI160** (boční panel → Kalibrace), ponorka musí ležet v klidu,
   - **Vynulování hloubky** (jen V4), ponorka musí být na hladině. Dokud hloubka není vynulovaná, svítí štítek NEVYNULOVÁNO,
   - **Kamera** (boční panel → Kamera): vyber USB grabber a obraz se roztáhne přes celou obrazovku.
5. Po ponoru klikni na **← Hladina**. Ponorka dostane stop, linka se zavře a mise se uloží. Najdeš ji nahoře v seznamu **Záznamy**.

---

## Ovládání

| Klávesa | Akce | Poznámka |
|:---:|---|---|
| **W** | vpřed | V4: M1 + M6, V6: zadní trysky |
| **S** | vzad | |
| **A** / **D** | otáčení vlevo / vpravo | |
| **Q** / **E** | diagonální trysky | jen **V6** |
| **K** | balast: voda **dovnitř** (potápění) | peristaltické čerpadlo, ~39 ml/min |
| **I** | balast: voda **ven** (stoupání) | |
| **Tab** / **☰** | boční panel (mixer, PID, kalibrace, ovládání, kamera, spojení) | |
| **?** | přehled ovládání | |
| **C** | pohled kamery v simulátoru (pilot / za / shora) | jen simulátor |
| **Esc** | zavřít panel nebo přehled | |

Všechny klávesy pro jízdu jdou přemapovat v bočním panelu na záložce **Ovládání**. Aplikace hlídá konflikty, tedy dvě akce na jedné klávese.

> [!IMPORTANT]
> **Bezpečnost řízení:** příkazy odesílá hlavní proces 10× za sekundu. Když okno ztratí fokus, rozhraní se neozve déle než 500 ms nebo spadne, stisknuté klávesy se ignorují a ponorka dostane nulový příkaz. Když přestanou chodit příkazy úplně, firmware sám zastaví motory (V4 po 1 s, V6 po 2 s).

**Rozbor mise:** mezerník přehrát / pauza, ← / → ±5 s (s Shiftem ±1 s), Home / End, Esc zpět.

---

## Tréninkový simulátor ROBO 2027

Simulátor dovoluje trénovat průjezd soutěžní tratí **ROBO-VEHICLE PILSEN 2027 (kategorie ROV)** bez hardwaru. Nejde o hru postavenou vedle aplikace. Simulátor přijímá **stejné binární rámce** jako skutečná ponorka a odpovídá stejnou telemetrií, takže se trénuje s přesně tím rozhraním, se kterým se jede na soutěži.

**Trať:** bazén 25 × 12,5 × 2,2 m se startovní bránou, slalomem (3 sloupky střídavě), tunelem 580 × 580 × 2000 mm, deskou se třemi objekty a cílem Ø 300 mm a dokem 600 × 600 mm. Volitelně se překážky náhodně posunou o ±100 mm, jak to pravidla povolují pořadateli.

**Bodování podle pravidel:**

| Úkol | Body |
|---|---|
| Startovní brána (musí být první, celou ponorkou) | 10 |
| Slalom: vstupní brána → 3 sloupky střídavě → koncová brána | 10 |
| Tunel: průjezd celým průřezem | 10 |
| Objekty: každý celý uvnitř cíle Ø 300 | 3 × 10 |
| Dok (holding position): 30 s v klidu a ve stálé hloubce | 15 |
| Kompaktnost: 15 × (500 − Dmax) / 500, pro 195 mm | 9,2 |
| Dotyk překážky (dno, deska s objekty a objekty se nepočítají) | −2 |

**Fyzika:**
- **Pohyb:** 6DOF tuhé těleso s krokem 2 ms. Počítá vztlak a tíhu s posunem těžiště, kvadratický i lineární odpor vody, přidanou hmotnost a kontakty s překážkami.
- **Trysky:** jsou umístěné podle 3D modelu a mají mrtvé pásmo i čas rozběhu.
- **Balast z CAD:** 48 svislých komor ve dvojité stěně trupu (166 ml), mezi nimi otvory Ø 2,2 mm. Voda se při náklonu přelévá pomalu. Když překážka ponorku delší dobu drží nakloněnou, náklon pak ještě desítky sekund vydrží, stejně jako u skutečné ponorky.
- **Firmware:** simulátor dělá totéž co firmware: mix motorů, failsafe, PID balastu (rozdílně pro V4 a V6) i odhad vody, který počítá pevných 40 ml/min.

Všechny fyzikální parametry jsou v bočním panelu na záložce **Fyzika**, včetně postupu, jak je změřit v bazénu (tah trysky, rychlost, návrat z náklonu…). Tvar balastu se přepočítá z CAD skriptem `scripts/ballast-from-cad.mjs`.

<img src="docs/screenshots/sim-results.jpg" alt="Výsledek jízdy" width="100%" />

---

## Záznam a rozbor mise

Každý ponor se **nahrává automaticky**, se simulátorem i se skutečnou ponorkou. Záznam běží v hlavním procesu a nikdy nezdrží ovládání. Když selže zápis (plný disk), ponor pokračuje a HUD ukáže varování.

| Soubor | Obsah |
|---|---|
| `mission.json` | metadata: ponorka, port, nastavení, video segmenty, souhrn (délka, max. hloubka, chyby CRC, výpadky linky…) |
| `events.ndjson` | každý rámec telemetrie, **skutečně odeslané** příkazy, stav linky a události (kalibrace, nulování, fokus…), jeden JSON na řádek |
| `video-N.webm` | video z kamery (VP9), v simulátoru záznam 3D scény |

Data se jen připisují na konec souboru, takže po pádu aplikace zůstane záznam čitelný až po poslední zapsaný řádek.

**Rozbor** (obrazovka 02) obsahuje:
- video synchronizované s grafy hloubky, kurzu, náklonu, teploty, balastu a trysek,
- digitální dvojče a hodnoty v čase kurzoru,
- alarmy, které by v tu chvíli svítily v HUD,
- u simulátoru mapu trati s trajektorií a body,
- export do **CSV**.

---

## Když se něco pokazí

- **Spadne jeden panel** (kompas, dvojče…): na jeho místě se ukáže *„Panel selhal · Zkusit znovu“*. Video, ostatní přístroje i ovládání běží dál.
- **Spadne celé rozhraní:** zobrazí se chybová obrazovka s tlačítky **Zkusit znovu**, **Znovu načíst** a **Otevřít logy**. Když spadne celý proces okna, aplikace ho sama načte znovu (nejvýš 3× za minutu). Ponorka mezitím dostane stop.
- **Logy:** chyby, připojení a odpojení se zapisují do `viridis-RRRR-MM-DD.log`. Uchovává se 14 dní, nejvýš 5 MB denně. Pošli je vývojářům i s názvem mise.
- **Nejde se připojit:** zkontroluj port a rychlost (9600 Bd), jestli port nedrží jiný program (Arduino IDE, terminál) a ovladač převodníku.
- **Ponorka nereaguje na I / K:** na V4 se starým firmwarem s PID zapnutým čerpadlo na I / K nejede, nahraj aktuální firmware. Zkontroluj taky **limit čerpadla** (posuvník dole) a **minimum čerpadla** (V6, záložka PID).

### Kde jsou data

| | Windows | macOS | Linux |
|---|---|---|---|
| Mise | `%APPDATA%\VIRIDIS Control\missions` | `~/Library/Application Support/VIRIDIS Control/missions` | `~/.config/VIRIDIS Control/missions` |
| Logy | `%APPDATA%\VIRIDIS Control\logs` | `…/VIRIDIS Control/logs` | `…/VIRIDIS Control/logs` |
| Nastavení | `%APPDATA%\VIRIDIS Control\settings.json` | `…/VIRIDIS Control/settings.json` | `…/VIRIDIS Control/settings.json` |

---

## Pro vývojáře

### Rychlý start

Potřebuješ **Node.js 20+** (vyvíjeno na Node 21) a Git.

```bash
git clone https://github.com/projectviridis/VIRIDIS_Firmware.git
cd VIRIDIS_Firmware
npm install        # závislosti + přeložení nativního modulu serialport pro Electron
npm run dev        # vývojový režim s hot reloadem
```

| Příkaz | Co dělá |
|---|---|
| `npm run dev` | vývojový režim (electron-vite, hot reload) |
| `npm run build` | produkční sestavení do `out/` |
| `npm start` | spustí sestavenou aplikaci |
| `npm test` | 268 testů (vitest): protokol, simulátor a fyzika, bodování, záznam misí, rozbor, nastavení, logy… |
| `npm run typecheck` | kontrola typů hlavního procesu i UI (TypeScript strict) |
| `npm run snapshot` | sestaví aplikaci a uloží snímky všech obrazovek do `snapshots/` (vizuální kontrola) |
| `npm run dist` | instalátor do `dist/`: na Windows `Setup.exe` a přenosné `.exe` |

### Architektura

```
┌─────────────────── Electron MAIN (Node) ───────────────────┐        ┌────────── RENDERER (React 19) ──────────┐
│ LinkSession                                                │  IPC   │ Zustand: telemetrie, linka, klávesy,    │
│  ├─ TX smyčka 10 Hz z posledního stavu ovládání ◄──────────┼────────┤   alarmy, nastavení, simulátor          │
│  │   (heartbeat z UI každých 100 ms, jinak stop)           │        │ HUD (SVG), boční panel, ErrorBoundary   │
│  ├─ RX → FrameParser → telemetrie / tlak / PID ────────────┼───────►│ digitální dvojče (three.js + R3F)       │
│ Link = SerialLink (serialport) │ SimLink (fyzika + firmware)│        │ 3D bazén simulátoru, kamera (getUserMedia)│
│ MissionRecorder → missions/<id>/  (NDJSON + WebM)          │        │ Rozbor: přehrávání, grafy, CSV          │
│ CrashLog → logs/   SettingsStore → settings.json           │        └─────────────────────────────────────────┘
└────────────────────────────────────────────────────────────┘
            src/shared: protokol, simulátor, fyzika, bodování, alarmy, i18n — čisté TypeScript, bez Electronu, s testy
```

```
src/
├── main/            hlavní proces: okno, IPC, LinkSession (TX smyčka, bezpečnost), linky, záznam misí, logy
├── preload/         typované API window.viridis přes contextBridge
├── renderer/src/    React: screens/ (Hladina, Ponor, Rozbor), components/ (HUD, twin/, drawer/, sim/, review/), store/, lib/
└── shared/
    ├── protocol/    CRC, rámce, parser, profily V4/V6, simulátor ponorky na úrovni bajtů
    ├── sim/         trať ROBO 2027, 6DOF fyzika, balast z CAD, emulace firmwaru, bodování
    ├── i18n/        čeština (zdroj klíčů) a angličtina (typově kontrolovaná úplnost)
    └── …            alarmy, barva vody, půdorys, nastavení, formát záznamu, rekonstrukce pro rozbor
```

### Protokol v kostce

| Směr | Rámec | Obsah |
|---|---|---|
| PC → ponorka | `0xBB` řízení | klávesy (bitové pole), PWM 6 motorů, limit čerpadla, CRC |
| PC → ponorka | `0xBD` / `0xBE` | nastavení / čtení PID balastu |
| PC → ponorka | `0xBF` | minimum PWM čerpadla (jen V6) |
| ponorka → PC | `0xAA 0x01` | telemetrie: kurz, teplota, tlak v trupu, balast, akcelerometr, gyroskop, magnetometr |
| ponorka → PC | `0xAA 0x02` | externí tlakoměr: hloubka (jen V4) |

Implementace a testy jsou v `src/shared/protocol/`. Profily V4 a V6 (bitové mapy, failsafe, minimální frekvence odesílání) jsou v `profiles.ts`.

### Zásady

- **Bezpečnost Electronu:** `contextIsolation`, `sandbox` a vypnutý `nodeIntegration`, přísná CSP, žádná navigace mimo aplikaci. Data z UI se v hlavním procesu vždy ověřují (id mise, cesty, parametry fyziky, hlášení chyb).
- **Řízení nesmí čekat na nic jiného:** záznam, logy i simulátor jsou v `try/catch` a jejich chyba ovládání nezastaví.
- **Čistá logika patří do `src/shared/`** a má testy. UI jen zobrazuje.
- **Texty** jsou v `src/shared/i18n/cs.ts` a `en.ts`. Anglický slovník je typově svázaný s českým, takže chybějící překlad neprojde kompilací. Komentáře v kódu jsou česky.

### Snímkový režim

<details>
<summary>Proměnné prostředí pro automatické snímky obrazovky (vizuální kontrola, screenshoty do README)</summary>

| Proměnná | Význam |
|---|---|
| `VIRIDIS_SNAPSHOT=cesta.png` | po načtení uloží snímek okna a skončí |
| `VIRIDIS_AUTOSTART=sim:V4` / `sim:V6` / `home` | rovnou do simulátoru nebo na úvodní obrazovku |
| `VIRIDIS_SNAPSHOT_KEYS=wk@chase~running` | stisknuté klávesy, `@pohled` simulátoru (`onboard`, `chase`, `top`), `~stav` jízdy |
| `VIRIDIS_SNAPSHOT_DRAWER=mixer` | otevřená záložka bočního panelu |
| `VIRIDIS_SNAPSHOT_TWIN=plan` | dvojče v režimu PLÁN |
| `VIRIDIS_SNAPSHOT_DELAY=5000` | čekání před snímkem [ms] |
| `VIRIDIS_SNAPSHOT_SIZE=1280x720` | velikost okna |
| `VIRIDIS_SNAPSHOT_CAMERA=1` | falešná kamera Chromia (testovací obraz) |
| `VIRIDIS_REVIEW=latest` | krátký simulovaný ponor a otevření jeho rozboru |
| `VIRIDIS_LANG=en` | jazyk snímku |
| `VIRIDIS_SIM_DEPTH=1.8` | počáteční hloubka simulátoru [m] |

Ve snímkovém režimu se nastavení, mise i logy ukládají do dočasné složky, skutečná data uživatele zůstanou nedotčená.
</details>

### CI a vydání

Každý push a pull request projde v GitHub Actions typecheckem, testy a buildem. **Nová verze** se vydá tak, že zvedneš verzi v `package.json` a pushneš tag `vX.Y.Z`. CI pak sestaví instalátory (a podepíše je, pokud jsou nastavené údaje k certifikátu) a založí Release. Podrobnosti: [docs/RELEASING.md](docs/RELEASING.md).

### Sestavení instalátoru ručně

```bash
npm run dist
# dist/VIRIDIS-Control-Setup-0.2.0.exe      instalátor (NSIS, pro aktuálního uživatele)
# dist/VIRIDIS-Control-0.2.0-portable.exe   přenosná verze
```

Instalátor pro macOS (`.dmg`) se sestavuje na Macu a pro Linux (`.AppImage`, `.deb`) na Linuxu, stejným příkazem. Ikonu vygeneruje `python scripts/make-icon.py` (potřebuje Pillow).

### Geometrie balastu z CAD

```bash
npm i --no-save occt-import-js
node --max-old-space-size=8192 scripts/ballast-from-cad.mjs "../3Dmodels/VIRIDIS V4.step"
```

Skript zvoxeluje trup, najde komory dvojité stěny, otvory mezi nimi i přívod od čerpadla a vygeneruje `src/shared/sim/ballastGeometry.ts`. Bez STEP použije zjednodušený GLB z aplikace.

---

## Co ještě chybí

- [ ] ověření celé aplikace na skutečné V4 a V6 (osy akcelerometru, přiřazení trysek k modelu, zpoždění videa)
- [ ] rozsah tlakového senzoru V4 (`EXT_P_FULL_SCALE_PA`) ze štítku senzoru
- [ ] kalibrace simulátoru měřením v bazénu (tah, rychlost, výška těžiště, propojení zadních komor balastu)
- [ ] gamepad (plynulé ovládání s mrtvou zónou)
- [ ] checklist PŘÍPRAVA před ponorem
- [x] CI (testy při každém pushi, instalátory a Release při každém tagu)
- [ ] certifikát pro podepisování instalátoru (CI je připravené, viz [docs/RELEASING.md](docs/RELEASING.md))
- [ ] značky (Cues) ve videu pro rychlé přeskakování v hodinových záznamech
- [ ] export a import misí, převod záznamů ze staré aplikace

---

<div align="center">
<sub>Vyrobil tým <b>VIRIDIS</b> · <a href="https://www.projectviridis.dev/">projectviridis.dev</a></sub>
</div>
