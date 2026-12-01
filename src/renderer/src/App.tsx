import { useEffect, useState } from 'react';
import { setIgnoreBlur } from './lib/controlBridge';
import { DiveScreen } from './screens/DiveScreen';
import { HomeScreen } from './screens/HomeScreen';
import { ReviewScreen } from './screens/ReviewScreen';
import { initVideoRecorder } from './lib/videoRecorder';
import { useCamera } from './store/camera';
import { useRecording } from './store/recording';
import { useReplay } from './store/replay';
import { useSession } from './store/session';
import { useSettings } from './store/settings';
import { SIM_VIEWS, startSnapshotFallback, useSim, type SimView } from './store/sim';
import { DRAWER_TABS, useUi, type DrawerTab } from './store/ui';
import { actionForKey } from './lib/keys';
import { PROFILES } from '@shared/protocol';
import { translate } from '@shared/i18n';
import { useLang } from './lib/i18n';

let booted = false;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Automatické spuštění pro snímkový režim (proměnné prostředí VIRIDIS_*). */
async function applyBootConfig(): Promise<void> {
  if (booted) return;
  booted = true;
  const boot = await window.viridis.getBootConfig();
  if (boot.snapshot) setIgnoreBlur(true);
  const settings = useSettings.getState();
  if (boot.twin) settings.update({ twinMode: boot.twin });
  if (!boot.autostart || boot.autostart === 'home') return;

  const { kind } = boot.autostart;
  // falešná kamera ve snímkovém režimu: video se nahrává od začátku mise
  if (boot.camera) await useCamera.getState().start(null);
  const ok = await useSession.getState().connect(kind, { type: 'sim' }, boot.mission ?? translate(useSettings.getState().settings.language, 'home.sampleMission'));
  if (!ok) return;
  // snímkový režim: „@top“ na konci VIRIDIS_SNAPSHOT_KEYS vybere pohled kamery simulátoru
  const viewMatch = /@([a-z]+)(?:~([a-z]+))?$/.exec(boot.snapshotKeys);
  const keysSpec = boot.snapshotKeys.replace(/@[a-z]+(?:~[a-z]+)?$/, '');
  const variant = (['running', 'finished', 'toast'] as const).find((v) => v === viewMatch?.[2]) ?? null;
  const view = SIM_VIEWS.find((v) => v === viewMatch?.[1]) as SimView | undefined;
  if (view) useSim.getState().setView(view);
  // SNÍMKOVÝ REŠERŽ: bez stavů z hlavního procesu dosadí statický stav (odstranit spolu se sekcí v store/sim.ts)
  if (boot.snapshot) startSnapshotFallback(kind, variant);
  const bindings = useSettings.getState().settings.bindings;
  const pressKeys = (keys: string) => {
    useSession.getState().releaseAll();
    for (const ch of keys) {
      const action = actionForKey(ch, bindings, PROFILES[kind].controlActions);
      if (action) useSession.getState().press(action);
    }
  };

  if (boot.review) {
    // krátký ponor s měnícími se klávesami (fáze oddělené „|“), odpojení a otevření uloženého záznamu v rozboru
    const phases = keysSpec.split('|');
    for (const keys of phases) {
      pressKeys(keys);
      await sleep(boot.review.recordMs / phases.length);
    }
    await useSession.getState().disconnect();
    if (!boot.review.open) return;
    const latest = (await window.viridis.listMissions())[0];
    if (latest && (await useReplay.getState().load(latest.id))) {
      const replay = useReplay.getState();
      replay.seek((replay.loaded?.durationMs ?? 0) * 0.42);
      useUi.getState().openReview(latest.id);
    }
    return;
  }

  pressKeys(keysSpec);
  const tab = DRAWER_TABS.find((t) => t.id === boot.drawer)?.id as DrawerTab | undefined;
  if (tab) useUi.getState().openDrawer(tab);
}

export function App() {
  const screen = useUi((s) => s.screen);
  const lang = useLang();
  const [ready, setReady] = useState(false);

  // čtečky a překladače v prohlížeči se řídí atributem lang kořenového prvku
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    const api = window.viridis;
    const offFrame = api.onFrame((f) => useSession.getState().ingestFrame(f));
    const offLink = api.onLinkStatus((s) => useSession.getState().setLink(s));
    const offRecording = api.onRecording((s) => useRecording.getState().setStatus(s));
    const offVideo = initVideoRecorder();
    void useSettings
      .getState()
      .load()
      .then(() => setReady(true))
      .then(applyBootConfig);
    return () => {
      offFrame();
      offLink();
      offRecording();
      offVideo();
    };
  }, []);

  if (!ready) return <div className="boot" />;
  if (screen === 'dive') return <DiveScreen />;
  return screen === 'review' ? <ReviewScreen /> : <HomeScreen />;
}
