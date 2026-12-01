import { useProfile } from '../../lib/hooks';
import { DASH } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { useSession } from '../../store/session';
import { useSettings } from '../../store/settings';

export function LinkTab() {
  const t = useT();
  const profile = useProfile();
  const link = useSession((s) => s.link);
  const disconnect = useSession((s) => s.disconnect);
  const rate = useSettings((s) => s.settings.sendRateHz);
  const update = useSettings((s) => s.update);

  const setRate = async (hz: number) => {
    const applied = await window.viridis.setSendRate(hz);
    update({ sendRateHz: applied });
  };
  const shown = Math.min(profile.maxSendRateHz, Math.max(profile.minSendRateHz, rate));

  return (
    <div className="stack">
      <section className="drawer__section">
        <h3 className="label">{t('link.heading')}</h3>
        <dl className="kv">
          <dt>{t('link.port')}</dt>
          <dd>{link.simulated ? t('common.simulator') : (link.port ?? DASH)}</dd>
          <dt>{t('link.baud')}</dt>
          <dd>{link.baud ? `${link.baud} Bd` : DASH}</dd>
          <dt>{t('link.sent')}</dt>
          <dd>{t('link.sentValue', { n: link.commandsSent, hz: link.txHz })}</dd>
          <dt>{t('link.received')}</dt>
          <dd>{t('link.receivedValue', { n: link.rxFrames })}</dd>
          <dt>{t('link.crcErrors')}</dt>
          <dd>{link.checksumErrors}</dd>
          <dt>{t('link.dropped')}</dt>
          <dd>{link.droppedBytes} B</dd>
        </dl>
        {link.linkError && <p className="msg msg--err">{link.linkError}</p>}
      </section>

      <section className="drawer__section">
        <h3 className="label">{t('link.sendRate')}</h3>
        <div className="mixrow">
          <div className="mixrow__name">
            <b>{shown} Hz</b>
            <span>
              {t('link.sendRateRange', { min: profile.minSendRateHz, max: profile.maxSendRateHz, ms: profile.failsafeTimeoutMs })}
            </span>
          </div>
          <input type="range" min={profile.minSendRateHz} max={profile.maxSendRateHz} step={1} value={shown} onChange={(e) => void setRate(Number(e.target.value))} />
          <span />
        </div>
      </section>

      <section className="drawer__section">
        <div className="row">
          <button className="btn btn--primary" onClick={() => void disconnect()}>
            {t('link.disconnect')}
          </button>
        </div>
        <p className="hint">{t('link.disconnectHint')}</p>
      </section>
    </div>
  );
}
