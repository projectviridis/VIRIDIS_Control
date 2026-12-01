import { CompassTape } from '../components/CompassTape';
import { DepthGauge } from '../components/DepthGauge';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { BottomBar } from '../components/BottomBar';
import { AlarmStack, HelpOverlay } from '../components/Overlays';
import { AttitudePanel, PowerPanel, TemperaturePanel } from '../components/Readouts';
import { WaterBackground } from '../components/WaterBackground';
import { Drawer } from '../components/drawer/Drawer';
import { TwinPanel } from '../components/twin/TwinPanel';
import { fmtDepthCode } from '../lib/format';
import { PoolScene } from '../components/sim/PoolScene';
import { RunResults, SimToasts, TrainingPanel } from '../components/sim/TrainingPanel';
import { useSimKeys } from '../components/sim/useSimKeys';
import { useControlBridge } from '../lib/controlBridge';
import { useProfile } from '../lib/hooks';
import { useT } from '../lib/i18n';
import { useEffect } from 'react';
import { useRecording } from '../store/recording';
import { useSession } from '../store/session';
import { startSimFeed } from '../store/sim';
import { useUi } from '../store/ui';

/** Hlavička: ponorka, mise, hloubka, REC, tlačítko Hladina (vlastní komponenta kvůli ErrorBoundary). */
function DiveHeader() {
  const t = useT();
  const profile = useProfile();
  const mission = useSession((s) => s.mission);
  const depth = useSession((s) => s.ext?.depthM ?? null);
  const disconnect = useSession((s) => s.disconnect);
  const videoActive = useRecording((s) => s.videoActive);
  return (
    <header className="dive__title">
      <div className="dive__brand">
        {profile.displayName}
        {mission && <span className="dive__mission"> · {mission}</span>}
      </div>
      <div className="dive__code">
        <span>{t('dive.code')}</span>
        <span className="dive__depth">{fmtDepthCode(profile.supportsExternalPressure ? depth : null)}</span>
        {videoActive && (
          <span className="dive__rec" title={t('dive.recTitle')}>
            <i aria-hidden="true" />
            {t('dive.rec')}
          </span>
        )}
      </div>
      <button className="btn btn--sm btn--ghost dive__surface" onClick={() => void disconnect()} tabIndex={-1}>
        {t('dive.surface')}
      </button>
    </header>
  );
}

/** Obrazovka 01 — PONOR: HUD přes vodu nebo video. */
export function DiveScreen() {
  useControlBridge();
  const t = useT();
  const drawerOpen = useUi((s) => s.drawerOpen);
  const disconnect = useSession((s) => s.disconnect);
  const simulated = useSession((s) => s.link.simulated);
  useSimKeys(simulated);
  // stavy simulátoru z hlavního procesu se odebírají jen v simulátoru
  useEffect(() => (simulated ? startSimFeed() : undefined), [simulated]);

  return (
    <div className="dive" data-drawer={drawerOpen ? 'open' : 'closed'} data-sim={simulated ? 'on' : undefined}>
      {/* Každý panel má vlastní ErrorBoundary: chyba v jednom nesmí shodit video ani ovládání
          (heartbeat řídicí smyčky běží v DiveScreen, který zůstane). */}
      <ErrorBoundary name={simulated ? 'pool3d' : 'video'} className="crash-panel--center">
        {simulated ? <PoolScene /> : <WaterBackground />}
      </ErrorBoundary>

      <ErrorBoundary
        name="header"
        fallback={() => (
          <header className="dive__title">
            <button className="btn btn--sm btn--ghost dive__surface" onClick={() => void disconnect()} tabIndex={-1}>
              {t('dive.surface')}
            </button>
          </header>
        )}
      >
        <DiveHeader />
      </ErrorBoundary>

      <ErrorBoundary name="compass" className="compass">
        <CompassTape />
      </ErrorBoundary>
      {simulated && (
        <ErrorBoundary name="training" className="train">
          <TrainingPanel />
        </ErrorBoundary>
      )}
      <ErrorBoundary name="alarms" className="alarms">
        <AlarmStack />
      </ErrorBoundary>
      <ErrorBoundary name="depth" className="gauge">
        <DepthGauge />
      </ErrorBoundary>

      <div className="dive__right">
        <ErrorBoundary name="twin">
          <TwinPanel />
        </ErrorBoundary>
        <ErrorBoundary name="attitude">
          <AttitudePanel />
        </ErrorBoundary>
        <div className="dive__pair">
          <ErrorBoundary name="temperature">
            <TemperaturePanel />
          </ErrorBoundary>
          <ErrorBoundary name="power">
            <PowerPanel />
          </ErrorBoundary>
        </div>
      </div>

      {/* oznámení a nápověda: při chybě raději nic než překážka přes obraz */}
      {simulated && (
        <ErrorBoundary name="toasts" fallback={() => null}>
          <SimToasts />
        </ErrorBoundary>
      )}
      {simulated && (
        <ErrorBoundary name="results" fallback={() => null}>
          <RunResults />
        </ErrorBoundary>
      )}
      <ErrorBoundary name="bottombar" className="bottombar">
        <BottomBar />
      </ErrorBoundary>
      <Drawer />
      <ErrorBoundary name="help" fallback={() => null}>
        <HelpOverlay />
      </ErrorBoundary>
    </div>
  );
}
