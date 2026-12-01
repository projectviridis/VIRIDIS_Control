import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PortInfo, SerialAvailability } from '@shared/ipc';
import { PROFILES, type SubmarineKind } from '@shared/protocol';
import { BAUD_RATES } from '@shared/settings';
import { LangSwitch } from '../components/LangSwitch';
import { RecordingsPanel } from '../components/RecordingsPanel';
import { Rov3D } from '../components/twin/Rov3D';
import { Panel } from '../components/Panel';
import { useT } from '../lib/i18n';
import { useRovAsset } from '../lib/rovModel';
import { useSession } from '../store/session';
import { useSettings } from '../store/settings';
import { WaterBackdrop } from '../components/WaterBackdrop';

const SIM = 'sim';

function ModelCard({ kind, selected, onSelect }: { kind: SubmarineKind; selected: boolean; onSelect(): void }) {
  const profile = PROFILES[kind];
  const state = useRovAsset(profile.model.file, 'mobile');
  const t = useT();
  // Trysky jsou uvnitř trupu – v rentgenovém pohledu s rozsvícenými tryskami je hned vidět 4 vs. 6.
  const glow = useMemo(
    () => (state.status === 'ready' ? Object.fromEntries(state.asset.thrusterNodes.map((n) => [n, 0.8])) : {}),
    [state],
  );
  return (
    <button type="button" role="radio" aria-checked={selected} className={`vcard${selected ? ' is-selected' : ''}`} onClick={onSelect}>
      <div className="vcard__stage">
        {state.status === 'ready' && <Rov3D asset={state.asset} glow={glow} spin xray />}
        {state.status === 'loading' && <span className="vcard__note">{t('home.modelLoading')}</span>}
        {state.status === 'error' && <span className="vcard__note vcard__note--err">{t('home.modelError')}</span>}
      </div>
      <div className="vcard__meta">
        <span className="vcard__title">{t(`home.card.${kind}.title`)}</span>
        <span className="vcard__lines">{[t(`home.card.${kind}.line1`), t(`home.card.${kind}.line2`)].join(' · ')}</span>
      </div>
    </button>
  );
}

export function HomeScreen() {
  const t = useT();
  const settings = useSettings((s) => s.settings);
  const update = useSettings((s) => s.update);
  const connect = useSession((s) => s.connect);
  const connecting = useSession((s) => s.connecting);
  const connectError = useSession((s) => s.connectError);

  const [kind, setKind] = useState<SubmarineKind>(settings.lastKind);
  const [target, setTarget] = useState<string>(settings.lastPort ?? SIM);
  const [baud, setBaud] = useState<number>(settings.lastBaud);
  const [mission, setMission] = useState<string>(settings.lastMission);
  const [ports, setPorts] = useState<PortInfo[]>([]);
  const [availability, setAvailability] = useState<SerialAvailability>({ available: true });
  const [listing, setListing] = useState(false);

  const refresh = useCallback(async () => {
    setListing(true);
    try {
      const res = await window.viridis.listPorts();
      setPorts(res.ports);
      setAvailability(res.availability);
      setTarget((t) => (t === SIM || res.ports.some((p) => p.path === t) ? t : SIM));
    } finally {
      setListing(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const dive = async () => {
    const name = mission.trim();
    update({ lastKind: kind, lastPort: target, lastBaud: baud, lastMission: name });
    await connect(kind, target === SIM ? { type: 'sim' } : { type: 'serial', path: target, baud }, name);
  };

  return (
    <div className="home">
      <WaterBackdrop />
      <header className="home__top">
        <div className="home__brand">
          VIRIDIS <span>control</span>
        </div>
        <div className="home__tools">
          <LangSwitch />
          <div className="home__code">
            {t('home.code')} <span className="mono">−000 m</span>
          </div>
        </div>
      </header>

      <main className="home__main">
        <section className="home__vehicles">
          <Panel code="A-01" title={t('home.selectVehicle')}>
            <div className="vcards" role="radiogroup" aria-label={t('home.vehicleType')}>
              <ModelCard kind="V4" selected={kind === 'V4'} onSelect={() => setKind('V4')} />
              <ModelCard kind="V6" selected={kind === 'V6'} onSelect={() => setKind('V6')} />
            </div>
          </Panel>
          <RecordingsPanel />
        </section>

        <aside className="home__side">
          <Panel
            code="A-02"
            title={t('home.link')}
            actions={
              <button className="btn btn--sm btn--ghost" onClick={() => void refresh()} disabled={listing}>
                {listing ? t('home.scanning') : t('home.refresh')}
              </button>
            }
          >
            <div className="ports" role="radiogroup" aria-label={t('home.port')}>
              {ports.map((p) => (
                <PortRow key={p.path} id={p.path} selected={target === p.path} onSelect={setTarget} label={p.path} sub={p.label} />
              ))}
              <PortRow id={SIM} selected={target === SIM} onSelect={setTarget} label={t('common.simulator')} sub={t('home.simulatorSub')} />
            </div>
            {!availability.available && (
              <p className="msg msg--warn">{t('home.serialUnavailable', { reason: availability.reason ?? '' })}</p>
            )}
            {availability.available && ports.length === 0 && <p className="hint">{t('home.noPorts')}</p>}
            <label className="field">
              <span className="label">{t('home.baud')}</span>
              <select className="input" value={baud} onChange={(e) => setBaud(Number(e.target.value))} disabled={target === SIM}>
                {BAUD_RATES.map((b) => (
                  <option key={b} value={b}>
                    {b} Bd
                  </option>
                ))}
              </select>
            </label>
          </Panel>

          <Panel code="A-03" title={t('home.mission')}>
            <label className="field field--col">
              <span className="label">{t('home.missionName')}</span>
              <input
                className="input"
                type="text"
                value={mission}
                placeholder={t('home.missionPlaceholder')}
                maxLength={80}
                onChange={(e) => setMission(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !connecting) void dive();
                }}
              />
            </label>
            <button className="btn btn--primary btn--lg" onClick={() => void dive()} disabled={connecting}>
              {connecting ? t('home.connecting') : t('home.dive')}
            </button>
            {connectError && <p className="msg msg--err">{connectError}</p>}
          </Panel>
        </aside>
      </main>
    </div>
  );
}

function PortRow(props: { id: string; selected: boolean; onSelect(id: string): void; label: string; sub?: string }) {
  return (
    <button type="button" role="radio" aria-checked={props.selected} className={`port${props.selected ? ' is-selected' : ''}`} onClick={() => props.onSelect(props.id)}>
      <span className="port__dot" />
      <span className="port__label">{props.label}</span>
      {props.sub && <span className="port__sub">{props.sub}</span>}
    </button>
  );
}
