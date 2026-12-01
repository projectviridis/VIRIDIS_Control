import { isLang, type Lang } from '../shared/i18n';
import type { BootConfig } from '../shared/ipc';

export interface MainBootOptions extends BootConfig {
  snapshotPath: string | null;
  snapshotDelayMs: number;
  simDepthM: number | null;
  /** Jazyk UI vynucený jen pro snímkový režim (VIRIDIS_LANG=cs|en), jinak null. */
  lang: Lang | null;
  /** Velikost okna a snímku (VIRIDIS_SNAPSHOT_SIZE=1280x720), výchozí 1600×1000. */
  snapshotSize: { width: number; height: number } | null;
  /** Souřadnice myši (VIRIDIS_SNAPSHOT_HOVER=x,y) před snímkem: ukáže tooltip nad grafem. */
  snapshotHover: { x: number; y: number } | null;
  /** Souřadnice kliknutí (VIRIDIS_SNAPSHOT_CLICK=x,y) před snímkem: ověří posun kurzoru kliknutím do grafu. */
  snapshotClick: { x: number; y: number } | null;
}

/** Čte proměnné prostředí pro snímkový režim a ladění (viz README). */
export function parseBootEnv(env: Record<string, string | undefined>): MainBootOptions {
  const auto = env.VIRIDIS_AUTOSTART ?? '';
  let autostart: BootConfig['autostart'] = null;
  if (auto === 'home') autostart = 'home';
  else if (auto === 'sim:V4') autostart = { kind: 'V4' };
  else if (auto === 'sim:V6') autostart = { kind: 'V6' };

  const twin = env.VIRIDIS_SNAPSHOT_TWIN;
  const depth = env.VIRIDIS_SIM_DEPTH !== undefined ? Number(env.VIRIDIS_SIM_DEPTH) : NaN;
  const delay = env.VIRIDIS_SNAPSHOT_DELAY !== undefined ? Number(env.VIRIDIS_SNAPSHOT_DELAY) : NaN;
  const snapshotPath = env.VIRIDIS_SNAPSHOT || null;
  const size = /^([0-9]{3,4})x([0-9]{3,4})$/.exec(env.VIRIDIS_SNAPSHOT_SIZE ?? '');
  const hover = /^([0-9]{1,4}),([0-9]{1,4})$/.exec(env.VIRIDIS_SNAPSHOT_HOVER ?? '');
  const click = /^([0-9]{1,4}),([0-9]{1,4})$/.exec(env.VIRIDIS_SNAPSHOT_CLICK ?? '');
  const recordMs = env.VIRIDIS_REVIEW_RECORD_MS !== undefined ? Number(env.VIRIDIS_REVIEW_RECORD_MS) : NaN;
  return {
    autostart,
    snapshot: snapshotPath !== null,
    snapshotPath,
    snapshotKeys: (env.VIRIDIS_SNAPSHOT_KEYS ?? '').toLowerCase(),
    twin: twin === 'plan' || twin === '3d' ? twin : null,
    drawer: env.VIRIDIS_SNAPSHOT_DRAWER || null,
    mission: env.VIRIDIS_MISSION || null,
    review:
      env.VIRIDIS_REVIEW === 'latest' || env.VIRIDIS_REVIEW === 'home'
        ? { recordMs: Number.isFinite(recordMs) && recordMs >= 1000 ? recordMs : 14000, open: env.VIRIDIS_REVIEW === 'latest' }
        : null,
    camera: env.VIRIDIS_SNAPSHOT_CAMERA === '1',
    snapshotClick: click ? { x: Number(click[1]), y: Number(click[2]) } : null,
    snapshotHover: hover ? { x: Number(hover[1]), y: Number(hover[2]) } : null,
    snapshotSize: size ? { width: Number(size[1]), height: Number(size[2]) } : null,
    snapshotDelayMs: Number.isFinite(delay) && delay >= 0 ? delay : 5000,
    simDepthM: Number.isFinite(depth) ? depth : null,
    lang: isLang(env.VIRIDIS_LANG) ? env.VIRIDIS_LANG : null,
  };
}
