import { ErrorBoundary } from '../ErrorBoundary';
import { useT } from '../../lib/i18n';
import { useSession } from '../../store/session';
import { DRAWER_TABS, useUi } from '../../store/ui';
import { CalibrationTab } from './CalibrationTab';
import { CameraTab } from './CameraTab';
import { ControlsTab } from './ControlsTab';
import { LinkTab } from './LinkTab';
import { MixerTab } from './MixerTab';
import { PhysicsTab } from './PhysicsTab';
import { PidTab } from './PidTab';

const TAB_CODES = { mixer: 'E-01', pid: 'E-02', calibration: 'E-03', controls: 'E-04', camera: 'E-05', link: 'E-06', physics: 'E-07' } as const;

/** Boční panel (Tab / ☰): mixer, PID, kalibrace, ovládání, kamera, spojení. Video zůstává vidět – žádné modální okno. */
export function Drawer() {
  const t = useT();
  const open = useUi((s) => s.drawerOpen);
  const tab = useUi((s) => s.drawerTab);
  const setTab = useUi((s) => s.setTab);
  const close = useUi((s) => s.closeDrawer);
  const simulated = useSession((s) => s.link.simulated);
  const tabs = DRAWER_TABS.filter((d) => !d.simOnly || simulated);
  // karta Fyzika zmizí s ukončením simulátoru; panel se vrátí na první kartu
  const shown = tabs.some((d) => d.id === tab) ? tab : tabs[0].id;
  return (
    <aside className={`drawer${open ? ' is-open' : ''}`} aria-hidden={!open}>
      <div className={`drawer__tabs${tabs.length > 6 ? ' drawer__tabs--dense' : ''}`} role="tablist">
        {tabs.map((tabDef) => (
          <button key={tabDef.id} role="tab" aria-selected={shown === tabDef.id} className={shown === tabDef.id ? 'is-on' : ''} onClick={() => setTab(tabDef.id)} tabIndex={open ? 0 : -1}>
            {t(tabDef.label)}
          </button>
        ))}
      </div>
      <div className="drawer__head">
        <span className="panel__code">{TAB_CODES[shown]}</span>
        <span className="panel__title">{t(tabs.find((d) => d.id === shown)?.label ?? 'tab.mixer')}</span>
        <button className="drawer__close" onClick={close} tabIndex={open ? 0 : -1}>
          {t('drawer.close')} <kbd>Esc</kbd>
        </button>
      </div>
      <div className="drawer__body">
        {/* chyba v jedné kartě shodí jen tu kartu; přepnutí karty ji resetuje */}
        <ErrorBoundary name={`drawer:${shown}`} key={shown}>
          {shown === 'mixer' && <MixerTab />}
          {shown === 'pid' && <PidTab />}
          {shown === 'calibration' && <CalibrationTab />}
          {shown === 'controls' && <ControlsTab />}
          {shown === 'camera' && <CameraTab />}
          {shown === 'link' && <LinkTab />}
          {shown === 'physics' && <PhysicsTab />}
        </ErrorBoundary>
      </div>
    </aside>
  );
}
