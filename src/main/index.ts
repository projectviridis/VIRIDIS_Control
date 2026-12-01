import { app, BrowserWindow, dialog, ipcMain, session, shell } from 'electron';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DEFAULT_LANG, makeTranslator } from '../shared/i18n';
import { IPC, type CommandResult, type ConnectRequest, type ControlState, type ExportResult } from '../shared/ipc';
import { buildCsv, type EvtName } from '../shared/missions';
import type { PidValues } from '../shared/protocol';
import { DEFAULT_SIM_PARAMS, type SimParams } from '../shared/sim/params';
import { mergeOverrides, mergeSimParams, sanitizeSimParams } from '../shared/sim/paramsMerge';
import { SIM_IPC } from '../shared/sim/types';
import { clampSendRate, resolveNodeMap, type Settings } from '../shared/settings';
import { parseBootEnv } from './bootConfig';
import { CrashLog, sanitizeRendererReport } from './crashLog';
import type { Link } from './link/Link';
import { listSerialPorts, serialAvailability, SerialLink } from './link/SerialLink';
import { SimLink } from './link/SimLink';
import { MissionRecorder } from './recorder/MissionRecorder';
import { registerMediaProtocol, registerMediaScheme } from './recorder/mediaProtocol';
import { deleteMission, listMissions, loadMission, missionDir } from './recorder/missionStore';
import { LinkSession } from './session';
import { SettingsStore } from './settingsStore';

const boot = parseBootEnv(process.env);
const isDev = !app.isPackaged && process.env.ELECTRON_RENDERER_URL !== undefined;

// Ve snímkovém režimu se nesahá na skutečné nastavení uživatele.
if (boot.snapshot) app.setPath('userData', join(tmpdir(), `viridis-control-snapshot-${process.pid}`));

// Log chyb do souboru: zakládá se co nejdřív, aby zachytil i chyby při startu.
const log = new CrashLog(join(app.getPath('userData'), 'logs'));
log.info('app', `start ${app.getVersion()} (electron ${process.versions.electron}, ${process.platform} ${process.arch})${app.isPackaged ? '' : ' [vývoj]'}`);
// Nezachycená výjimka v hlavním procesu: zapsat a běžet dál (Electron by jinak ukázal dialog
// uprostřed ponoru). Řídicí smyčka má vlastní ochranu: firmware bez příkazů do 1–2 s zastaví motory.
process.on('uncaughtException', (err) => log.error('main', err, 'nezachycená výjimka'));
process.on('unhandledRejection', (reason) => log.error('main', reason, 'nezachycený promise'));
app.on('child-process-gone', (_e, d) => {
  if (d.reason !== 'clean-exit') log.warn('child', `${d.type} skončil: ${d.reason} (kód ${d.exitCode})${d.name ? ` ${d.name}` : ''}`);
});

// protokol videa ze záznamu misí se musí zaregistrovat před `ready`
registerMediaScheme();
// snímkový režim s videem: Chromium nabídne falešnou kameru (testovací obraz) bez dotazu na oprávnění
if (boot.camera) {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
}

let win: BrowserWindow | null = null;
let activeSession: LinkSession | null = null;
/** Záznam právě probíhající mise (null = bez záznamu). */
let activeRecorder: MissionRecorder | null = null;
/** Linka simulátoru právě otevřené relace (null = není simulovaná relace). */
let activeSimLink: SimLink | null = null;
let settings: SettingsStore;
/** Hlášky pro renderer v jazyce z nastavení (čte se při každém volání, přepnutí jazyka se projeví hned). */
const t = makeTranslator(() => settings?.get().language ?? DEFAULT_LANG);
let quitting = false;
/** Časy automatických obnovení spadlého UI (ochrana proti smyčce). */
let uiRestarts: number[] = [];

const missionsRoot = () => join(app.getPath('userData'), 'missions');
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function stopSession(): Promise<void> {
  const s = activeSession;
  const r = activeRecorder;
  activeSession = null;
  activeRecorder = null;
  activeSimLink = null;
  if (s) await s.stop(); // stop rámec se zapíše do záznamu ještě před jeho uzavřením
  if (r) {
    await r.stop().catch(() => undefined);
    sendToRenderer(IPC.recording, { active: false, missionId: r.id, error: null });
  }
}

/** Zapíše do záznamu událost s výsledkem příkazu a vrátí výsledek beze změny. */
function logged<T extends CommandResult>(name: EvtName, res: T, detail?: string): T {
  activeRecorder?.event(name, res.ok, res.ok ? detail : res.error);
  return res;
}

function sendToRenderer(channel: string, payload: unknown): void {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, payload);
}

function createLink(req: ConnectRequest, rec: MissionRecorder | null): Link {
  if (req.target.type === 'sim') {
    return new SimLink(req.kind, { depthM: boot.simDepthM ?? undefined }, t, {
      params: settings.get().simParams[req.kind],
      onState: (state, info) => {
        sendToRenderer(SIM_IPC.state, state);
        rec?.simState(state, info);
      },
    });
  }
  return new SerialLink(req.target.path, req.target.baud, t);
}

function validRequest(req: ConnectRequest): boolean {
  if (req?.kind !== 'V4' && req?.kind !== 'V6') return false;
  if (req.target?.type === 'sim') return true;
  return req.target?.type === 'serial' && typeof req.target.path === 'string' && req.target.path.length > 0 && Number.isFinite(req.target.baud);
}

async function connect(req: ConnectRequest): Promise<CommandResult> {
  if (!validRequest(req)) return { ok: false, error: t('err.invalidConnect') };
  await stopSession();
  log.info('link', `připojení ${req.kind} ${req.target.type === 'sim' ? 'simulátor' : `${req.target.path} @ ${req.target.baud}`}`);

  // Záznam mise: když se nepodaří založit, ponor běží dál a HUD ukáže varování.
  const cur = settings.get();
  let rec: MissionRecorder | null = null;
  try {
    rec = MissionRecorder.start({
      root: missionsRoot(),
      name: typeof req.mission === 'string' ? req.mission.trim().slice(0, 80) : '',
      kind: req.kind,
      simulated: req.target.type === 'sim',
      port: req.target.type === 'serial' ? req.target.path : null,
      baud: req.target.type === 'serial' ? req.target.baud : null,
      appVersion: app.getVersion(),
      settings: {
        motorPwm: cur.motorPwm,
        pumpLimit: cur.pumpLimit,
        sendRateHz: clampSendRate(req.kind, req.sendRateHz),
        nodeMap: resolveNodeMap(req.kind, cur.nodeOverrides),
      },
      onStatus: (status) => sendToRenderer(IPC.recording, status),
    });
  } catch (e) {
    log.error('rec', e, 'záznam mise se nepodařilo založit');
    sendToRenderer(IPC.recording, { active: false, missionId: null, error: errText(e) });
  }

  const link = createLink(req, rec);
  const session = new LinkSession(
    { kind: req.kind, link, sendRateHz: req.sendRateHz, pumpMin: req.pumpMin, ignoreFocus: boot.snapshot, t },
    {
      onFrame: (frame) => {
        sendToRenderer(IPC.frame, frame);
        rec?.frame(frame);
      },
      onStatus: (status) => {
        sendToRenderer(IPC.linkStatus, status);
        rec?.status(status);
      },
      onCommand: (cmd) => rec?.command(cmd),
    },
  );
  activeRecorder = rec;
  try {
    await session.start();
  } catch (e) {
    log.error('link', e, 'připojení selhalo');
    await session.stop().catch(() => undefined);
    activeRecorder = null;
    await rec?.discard().catch(() => undefined);
    sendToRenderer(IPC.recording, { active: false, missionId: null, error: null });
    return { ok: false, error: errText(e) };
  }
  activeSession = session;
  activeSimLink = link instanceof SimLink ? link : null;
  if (rec) sendToRenderer(IPC.recording, { active: true, missionId: rec.id, error: null });
  return { ok: true };
}

const noSession = (): CommandResult => ({ ok: false, error: t('err.notConnected') });

function registerIpc(): void {
  ipcMain.handle(IPC.listPorts, async () => {
    const availability = serialAvailability();
    if (!availability.available) return { availability, ports: [] };
    try {
      return { availability, ports: await listSerialPorts() };
    } catch (e) {
      return { availability: { available: false, reason: e instanceof Error ? e.message : String(e) }, ports: [] };
    }
  });
  ipcMain.handle(IPC.connect, (_e, req: ConnectRequest) => connect(req));
  ipcMain.handle(IPC.disconnect, () => {
    log.info('link', 'odpojení');
    return stopSession();
  });
  // chyby z rendereru (ErrorBoundary, window.onerror) – tvar se ověří, nic jiného se nepustí dál
  ipcMain.on(IPC.logError, (_e, raw: unknown) => {
    const r = sanitizeRendererReport(raw);
    if (!r) return;
    const stack = [r.stack, r.componentStack && `komponenty:\n${r.componentStack}`].filter(Boolean).join('\n');
    log.write('error', `ui:${r.where}`, r.message, stack || undefined);
  });
  ipcMain.handle(IPC.openLogs, async (): Promise<CommandResult> => {
    const err = await shell.openPath(log.dir);
    return err ? { ok: false, error: err } : { ok: true };
  });
  ipcMain.on(IPC.control, (_e, state: ControlState) => activeSession?.setControl(state));
  ipcMain.handle(IPC.setSendRate, (_e, hz: number) => {
    const applied = activeSession?.setSendRate(hz) ?? hz;
    activeRecorder?.event('setSendRate', true, `${applied} Hz`);
    return applied;
  });
  ipcMain.handle(IPC.setPid, async (_e, pid: PidValues) =>
    logged('setPid', await (activeSession?.setPid(pid) ?? noSession()), `kp ${pid?.kp} ki ${pid?.ki} kd ${pid?.kd} ${pid?.enabled ? 'on' : 'off'}`),
  );
  ipcMain.handle(IPC.readPid, async () => logged('readPid', await (activeSession?.readPid() ?? noSession())));
  ipcMain.handle(IPC.setPumpMin, async (_e, v: number) => logged('setPumpMin', await (activeSession?.setPumpMin(v) ?? noSession()), String(v)));
  ipcMain.handle(IPC.calibrateBmi, async () => logged('calibrateBmi', await (activeSession?.calibrateBmi() ?? noSession())));
  ipcMain.handle(IPC.tareDepth, async () => logged('tareDepth', await (activeSession?.tareDepth() ?? noSession())));
  ipcMain.handle(IPC.getSettings, () => settings.get());
  ipcMain.handle(IPC.saveSettings, (_e, patch: Partial<Settings>) => settings.save(patch));
  ipcMain.handle(IPC.bootConfig, () => ({
    autostart: boot.autostart,
    snapshot: boot.snapshot,
    snapshotKeys: boot.snapshotKeys,
    twin: boot.twin,
    drawer: boot.drawer,
    mission: boot.mission,
    review: boot.review,
    camera: boot.camera,
  }));

  // ---- simulátor bazénu (bez simulované relace jsou příkazy bez účinku) ----
  ipcMain.handle(SIM_IPC.startRun, () => {
    activeSimLink?.simulator?.startRun();
  });
  ipcMain.handle(SIM_IPC.stopRun, () => {
    activeSimLink?.simulator?.stopRun();
  });
  ipcMain.handle(SIM_IPC.reset, () => {
    activeSimLink?.simulator?.reset();
  });
  ipcMain.handle(SIM_IPC.setJitter, (_e, seed: unknown) => {
    if (seed === null) activeSimLink?.simulator?.setJitter(null);
    else if (typeof seed === 'number' && Number.isFinite(seed)) activeSimLink?.simulator?.setJitter(Math.trunc(seed));
  });
  ipcMain.handle(SIM_IPC.setParams, async (_e, patch: unknown): Promise<SimParams> => {
    const sim = activeSimLink?.simulator ?? null;
    const kind = sim?.profile.kind ?? settings.get().lastKind;
    const cur = settings.get();
    const merged = mergeOverrides(cur.simParams[kind] ?? {}, sanitizeSimParams(patch));
    await settings.save({ simParams: { ...cur.simParams, [kind]: merged } });
    return sim ? sim.setParams(sanitizeSimParams(patch)) : mergeSimParams(DEFAULT_SIM_PARAMS[kind], merged);
  });
  ipcMain.handle(SIM_IPC.getParams, (): SimParams | null => activeSimLink?.simulator?.currentParams ?? null);

  // ---- záznamy misí ----
  ipcMain.handle(IPC.listMissions, () => listMissions(missionsRoot()));
  ipcMain.handle(IPC.loadMission, async (_e, id: unknown) => {
    const res = await loadMission(missionsRoot(), id);
    return res.ok ? res : { ok: false, error: t(res.error) };
  });
  ipcMain.handle(IPC.deleteMission, async (_e, id: unknown): Promise<CommandResult> => {
    if (activeRecorder && id === activeRecorder.id) return { ok: false, error: t('err.missionActive') };
    const res = await deleteMission(missionsRoot(), id);
    return res.ok ? res : { ok: false, error: t(res.error) };
  });
  ipcMain.handle(IPC.openMissionFolder, async (_e, id: unknown): Promise<CommandResult> => {
    const dir = missionDir(missionsRoot(), id);
    if (!dir) return { ok: false, error: t('err.invalidMission') };
    const err = await shell.openPath(dir);
    return err ? { ok: false, error: err } : { ok: true };
  });
  ipcMain.handle(IPC.exportMissionCsv, async (_e, id: unknown): Promise<ExportResult> => {
    const res = await loadMission(missionsRoot(), id);
    if (!res.ok) return { ok: false, error: t(res.error) };
    const options = {
      title: t('dialog.exportCsv'),
      defaultPath: join(app.getPath('documents'), `${res.data.meta.id}.csv`),
      filters: [{ name: t('dialog.csvFilter'), extensions: ['csv'] }],
    };
    const pick = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (pick.canceled || !pick.filePath) return { ok: false, error: '', canceled: true };
    try {
      await fs.writeFile(pick.filePath, buildCsv(res.data.events), 'utf8');
      return { ok: true, path: pick.filePath };
    } catch (e) {
      return { ok: false, error: errText(e) };
    }
  });

  // ---- video z rendereru do záznamu ----
  ipcMain.handle(IPC.recVideoStart, () => activeRecorder?.videoStart() ?? { ok: false, error: t('err.notRecording') });
  ipcMain.on(IPC.recVideoChunk, (_e, file: unknown, data: unknown) => {
    if (typeof file === 'string') activeRecorder?.videoChunk(file, data);
  });
  ipcMain.handle(IPC.recVideoStop, (_e, file: unknown): CommandResult =>
    typeof file === 'string' ? (activeRecorder?.videoStop(file) ?? { ok: false, error: t('err.notRecording') }) : { ok: false, error: t('err.notRecording') },
  );
}

function installSecurity(): void {
  // Kamera pro video na pozadí; všechno ostatní se zamítá.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'media'));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'media');

  if (!isDev) {
    const csp = [
      "default-src 'self'",
      "script-src 'self' 'wasm-unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "media-src 'self' blob: mediastream: viridis-media:",
      "font-src 'self' data:",
      "connect-src 'self' blob: data:",
      "worker-src 'self' blob:",
    ].join('; ');
    session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
      cb({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] } });
    });
  }
}

async function captureSnapshot(window: BrowserWindow): Promise<void> {
  const target = boot.snapshotPath!;
  await new Promise((r) => setTimeout(r, boot.snapshotDelayMs));
  if (boot.snapshotClick) {
    const { x, y } = boot.snapshotClick;
    window.webContents.sendInputEvent({ type: 'mouseMove', x, y });
    window.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    window.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    await new Promise((r) => setTimeout(r, 800));
  }
  if (boot.snapshotHover) {
    window.webContents.sendInputEvent({ type: 'mouseMove', x: boot.snapshotHover.x, y: boot.snapshotHover.y });
    await new Promise((r) => setTimeout(r, 400));
  }
  const image = await window.webContents.capturePage();
  const size = image.getSize();
  const want = boot.snapshotSize ?? { width: 1600, height: 1000 };
  const out = size.width === want.width && size.height === want.height ? image : image.resize({ ...want, quality: 'best' });
  await fs.mkdir(dirname(target), { recursive: true });
  await fs.writeFile(target, out.toPNG());
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1600,
    height: 1000,
    minWidth: 1100,
    minHeight: 700,
    useContentSize: true,
    backgroundColor: '#04101c',
    title: 'VIRIDIS Control',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // řídicí smyčka běží v main, ale UI (klávesy, heartbeat) nesmí být přiškrcené na pozadí
      backgroundThrottling: false,
    },
  });
  const w = win;
  w.once('ready-to-show', () => {
    if (boot.snapshot) w.setContentSize(boot.snapshotSize?.width ?? 1600, boot.snapshotSize?.height ?? 1000);
    w.show();
  });
  w.on('focus', () => {
    activeSession?.setFocused(true);
    activeRecorder?.event('focusRegained');
    sendToRenderer(IPC.windowFocus, true);
  });
  w.on('blur', () => {
    activeSession?.setFocused(false);
    activeRecorder?.event('focusLost');
    sendToRenderer(IPC.windowFocus, false);
  });
  // reload / pád rendereru: zastavit ponorku a zavřít linku
  w.webContents.on('did-start-loading', () => void stopSession());
  w.webContents.on('render-process-gone', (_e, d) => {
    log.warn('ui', `proces UI skončil: ${d.reason} (kód ${d.exitCode})`);
    void stopSession();
    // spadlé UI = bílé okno; načíst znovu, ať pilot zase vidí (nejvýš 3× za minutu – žádná smyčka)
    if (d.reason === 'clean-exit' || quitting) return;
    const now = Date.now();
    uiRestarts = uiRestarts.filter((t0) => now - t0 < 60_000);
    if (uiRestarts.length >= 3) {
      log.error('ui', 'UI padá opakovaně, další obnovení se nezkouší');
      return;
    }
    uiRestarts.push(now);
    setTimeout(() => {
      if (!w.isDestroyed()) w.webContents.reload();
    }, 500);
  });
  w.on('unresponsive', () => log.warn('ui', 'okno nereaguje'));
  w.on('responsive', () => log.info('ui', 'okno zase reaguje'));
  w.webContents.on('preload-error', (_e, path, err) => log.error('ui', err, `preload ${path}`));
  w.on('closed', () => {
    win = null;
  });

  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file:') && !url.startsWith(process.env.ELECTRON_RENDERER_URL ?? 'about:blank')) e.preventDefault();
  });

  if (process.env.ELECTRON_RENDERER_URL) void w.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void w.loadFile(join(__dirname, '../renderer/index.html'));

  if (boot.snapshot) {
    // chyby rendereru jdou do konzole, ať je ve snímkovém režimu vidět, proč je snímek prázdný
    w.webContents.on('console-message', (e) => {
      if (e.level === 'error' || e.level === 'warning') console.log(`[renderer ${e.level}] ${e.message}`);
    });
    w.webContents.once('did-finish-load', () => {
      captureSnapshot(w)
        .then(() => app.exit(0))
        .catch((e: unknown) => {
          console.error('Snímek se nepodařil:', e);
          app.exit(1);
        });
    });
  }
}

const gotLock = boot.snapshot ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(async () => {
    settings = SettingsStore.at(app.getPath('userData'));
    await settings.load();
    // snímkový režim: jazyk z VIRIDIS_LANG (nastavení je v dočasné složce, skutečné se nemění)
    if (boot.snapshot && boot.lang) await settings.save({ language: boot.lang });
    registerIpc();
    registerMediaProtocol(missionsRoot());
    installSecurity();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => app.quit());

  // Před ukončením pošli ponorce stop a zavři port.
  app.on('before-quit', (e) => {
    if (quitting || !activeSession) return;
    e.preventDefault();
    quitting = true;
    void stopSession().finally(() => app.quit());
  });
}
