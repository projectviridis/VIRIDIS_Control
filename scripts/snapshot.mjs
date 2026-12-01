// Snímky obrazovek pro vizuální kontrolu: spustí sestavenou aplikaci (out/) ve snímkovém režimu.
// Použití: npm run snapshot            (všechny snímky)
//          node scripts/snapshot.mjs dive-v6 home   (jen vybrané)
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'snapshots');
const electron = createRequire(import.meta.url)('electron');

const REVIEW = {
  VIRIDIS_REVIEW: 'latest',
  VIRIDIS_SNAPSHOT_KEYS: 'wk|wkd|wk|wa|k|ws|i|',
  VIRIDIS_SIM_DEPTH: '0.6',
  VIRIDIS_SNAPSHOT_CAMERA: '1',
  VIRIDIS_REVIEW_RECORD_MS: '14000',
  VIRIDIS_SNAPSHOT_DELAY: '24000',
};

const SHOTS = {
  home: { VIRIDIS_AUTOSTART: 'home' },
  'dive-v4': { VIRIDIS_AUTOSTART: 'sim:V4', VIRIDIS_SNAPSHOT_KEYS: 'wk', VIRIDIS_SIM_DEPTH: '1.8' },
  'dive-v6': { VIRIDIS_AUTOSTART: 'sim:V6', VIRIDIS_SNAPSHOT_KEYS: 'dq' },
  'dive-v4-plan': { VIRIDIS_AUTOSTART: 'sim:V4', VIRIDIS_SNAPSHOT_KEYS: 'wk', VIRIDIS_SIM_DEPTH: '1.8', VIRIDIS_SNAPSHOT_TWIN: 'plan' },
  'drawer-mixer-v6': { VIRIDIS_AUTOSTART: 'sim:V6', VIRIDIS_SNAPSHOT_KEYS: 'dq', VIRIDIS_SNAPSHOT_DRAWER: 'mixer' },
  // anglická verze (VIRIDIS_LANG=en přepíše jazyk jen ve snímkovém režimu)
  'home-en': { VIRIDIS_AUTOSTART: 'home', VIRIDIS_LANG: 'en' },
  'dive-v6-en': { VIRIDIS_AUTOSTART: 'sim:V6', VIRIDIS_SNAPSHOT_KEYS: 'dq', VIRIDIS_LANG: 'en' },
  // záznam a rozbor mise: krátký simulovaný ponor (klávesy po fázích oddělených „|“) s falešnou kamerou,
  // odpojení a otevření uloženého záznamu; střední čas snímku = nahrávání + načtení modelu a videa
  review: { ...REVIEW, VIRIDIS_AUTOSTART: 'sim:V4' },
  'review-en': { ...REVIEW, VIRIDIS_AUTOSTART: 'sim:V4', VIRIDIS_LANG: 'en' },
  'review-v6': { ...REVIEW, VIRIDIS_AUTOSTART: 'sim:V6', VIRIDIS_SNAPSHOT_KEYS: 'w|wd|wdq|wa|e|', VIRIDIS_SNAPSHOT_CAMERA: '0' },
  // úvodní obrazovka se seznamem záznamů (právě uložená mise je zvýrazněná)
  'home-recordings': { ...REVIEW, VIRIDIS_AUTOSTART: 'sim:V4', VIRIDIS_REVIEW: 'home', VIRIDIS_REVIEW_RECORD_MS: '5000', VIRIDIS_SNAPSHOT_DELAY: '14000' },
  // tooltip nad grafem a kurzor myši na časové ose
  // (klik do grafu posune kurzor na ~80 % mise a video přeskočí; myš pak zůstane nad grafem a ukáže tooltip)
  'review-hover': { ...REVIEW, VIRIDIS_AUTOSTART: 'sim:V4', VIRIDIS_SNAPSHOT_CLICK: '1300,700', VIRIDIS_SNAPSHOT_HOVER: '1300,700' },
  // kontrolka REC v titulku ponoru (falešná kamera, video se nahrává)
  'dive-v4-rec': { VIRIDIS_AUTOSTART: 'sim:V4', VIRIDIS_SNAPSHOT_KEYS: 'wk', VIRIDIS_SIM_DEPTH: '1.8', VIRIDIS_SNAPSHOT_CAMERA: '1', VIRIDIS_SNAPSHOT_DELAY: '7000' },
  // tréninkový simulátor: 3D bazén s tratí (pohled na konci VIRIDIS_SNAPSHOT_KEYS za „@“: onboard / chase / top)
  // a karta Fyzika; bez stavů z hlavního procesu se dosadí statický stav na startu (viz store/sim.ts)
  'sim-onboard': { VIRIDIS_AUTOSTART: 'sim:V4', VIRIDIS_SNAPSHOT_KEYS: '@onboard', VIRIDIS_SNAPSHOT_DELAY: '6000' },
  'sim-chase': { VIRIDIS_AUTOSTART: 'sim:V4', VIRIDIS_SNAPSHOT_KEYS: '@chase', VIRIDIS_SNAPSHOT_DELAY: '6000' },
  'sim-top': { VIRIDIS_AUTOSTART: 'sim:V4', VIRIDIS_SNAPSHOT_KEYS: '@top', VIRIDIS_SNAPSHOT_DELAY: '6000' },
  'sim-drawer-physics': { VIRIDIS_AUTOSTART: 'sim:V4', VIRIDIS_SNAPSHOT_KEYS: '@onboard', VIRIDIS_SNAPSHOT_DRAWER: 'physics', VIRIDIS_SNAPSHOT_DELAY: '6000' },
  'sim-v6-onboard': { VIRIDIS_AUTOSTART: 'sim:V6', VIRIDIS_SNAPSHOT_KEYS: '@onboard', VIRIDIS_SNAPSHOT_DELAY: '6000' },
  'sim-v6-chase': { VIRIDIS_AUTOSTART: 'sim:V6', VIRIDIS_SNAPSHOT_KEYS: '@chase', VIRIDIS_SNAPSHOT_DELAY: '6000' },
  'sim-small-v4': { VIRIDIS_AUTOSTART: 'sim:V4', VIRIDIS_SNAPSHOT_KEYS: '@onboard', VIRIDIS_SNAPSHOT_SIZE: '1280x720', VIRIDIS_SNAPSHOT_DELAY: '6000' },
  'sim-small-v6': { VIRIDIS_AUTOSTART: 'sim:V6', VIRIDIS_SNAPSHOT_KEYS: '@chase', VIRIDIS_SNAPSHOT_SIZE: '1280x720', VIRIDIS_SNAPSHOT_DELAY: '6000' },
  // rozjetá / dokončená jízda a toasty: skutečné stavy se nahradí syntetickým (~running, ~finished, ~toast)
  'sim-run': { VIRIDIS_AUTOSTART: 'sim:V4', VIRIDIS_SNAPSHOT_KEYS: '@onboard~running', VIRIDIS_SNAPSHOT_DELAY: '6000' },
  'sim-finished': { VIRIDIS_AUTOSTART: 'sim:V4', VIRIDIS_SNAPSHOT_KEYS: '@chase~finished', VIRIDIS_SNAPSHOT_DELAY: '6000' },
  'sim-toast': { VIRIDIS_AUTOSTART: 'sim:V4', VIRIDIS_SNAPSHOT_KEYS: '@onboard~toast', VIRIDIS_SNAPSHOT_DELAY: '6500' },
  'sim-en': { VIRIDIS_AUTOSTART: 'sim:V4', VIRIDIS_SNAPSHOT_KEYS: '@onboard', VIRIDIS_LANG: 'en', VIRIDIS_SNAPSHOT_DELAY: '6000' },
  // anglické varianty pro README
  'sim-top-en': { VIRIDIS_AUTOSTART: 'sim:V4', VIRIDIS_SNAPSHOT_KEYS: '@top', VIRIDIS_LANG: 'en', VIRIDIS_SNAPSHOT_DELAY: '6000' },
  'sim-finished-en': { VIRIDIS_AUTOSTART: 'sim:V4', VIRIDIS_SNAPSHOT_KEYS: '@chase~finished', VIRIDIS_LANG: 'en', VIRIDIS_SNAPSHOT_DELAY: '6000' },
  'drawer-mixer-v6-en': { VIRIDIS_AUTOSTART: 'sim:V6', VIRIDIS_SNAPSHOT_KEYS: 'dq', VIRIDIS_SNAPSHOT_DRAWER: 'mixer', VIRIDIS_LANG: 'en' },
  'sim-drawer-physics-en': { VIRIDIS_AUTOSTART: 'sim:V4', VIRIDIS_SNAPSHOT_KEYS: '@onboard', VIRIDIS_SNAPSHOT_DRAWER: 'physics', VIRIDIS_LANG: 'en', VIRIDIS_SNAPSHOT_DELAY: '6000' },
  // menší okno (1280×720): rozložení rozboru musí zůstat čitelné
  'review-small': { ...REVIEW, VIRIDIS_AUTOSTART: 'sim:V4', VIRIDIS_SNAPSHOT_SIZE: '1280x720' },
};

const wanted = process.argv.slice(2);
const names = wanted.length > 0 ? wanted : Object.keys(SHOTS);
mkdirSync(outDir, { recursive: true });

function run(name) {
  const preset = SHOTS[name];
  if (!preset) return Promise.reject(new Error(`Neznámý snímek: ${name} (${Object.keys(SHOTS).join(', ')})`));
  const file = join(outDir, `${name}.png`);
  return new Promise((res, rej) => {
    const child = spawn(electron, ['.'], {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, ELECTRON_RENDERER_URL: '', VIRIDIS_SNAPSHOT: file, VIRIDIS_LANG: 'cs', ...preset },
    });
    child.on('exit', (code) => (code === 0 ? res(file) : rej(new Error(`${name}: electron skončil kódem ${code}`))));
  });
}

for (const name of names) {
  const file = await run(name);
  console.log(`snapshot: ${file}`);
}
