import { useEffect } from 'react';
import { useT } from '../../lib/i18n';
import { useCamera } from '../../store/camera';
import { useSettings } from '../../store/settings';

export function CameraTab() {
  const t = useT();
  const { stream, devices, error, starting, refresh, start, stop } = useCamera();
  const deviceId = useSettings((s) => s.settings.cameraDeviceId);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const selected = deviceId && devices.some((d) => d.deviceId === deviceId) ? deviceId : (devices[0]?.deviceId ?? '');

  return (
    <div className="stack">
      <section className="drawer__section">
        <h3 className="label">{t('camera.heading')}</h3>
        <p className="hint">{t('camera.hint')}</p>
        <label className="field field--col">
          <span className="label">{t('camera.device')}</span>
          <select
            className="input"
            value={selected}
            disabled={devices.length === 0}
            onChange={(e) => {
              useSettings.getState().update({ cameraDeviceId: e.target.value });
              if (stream) void start(e.target.value);
            }}
          >
            {devices.length === 0 && <option value="">{t('camera.none')}</option>}
            {devices.map((d, i) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || t('camera.numbered', { n: i + 1 })}
              </option>
            ))}
          </select>
        </label>
        <div className="row">
          {stream ? (
            <button className="btn" onClick={stop}>
              {t('camera.stop')}
            </button>
          ) : (
            <button className="btn btn--primary" onClick={() => void start(selected || null)} disabled={starting}>
              {starting ? t('camera.starting') : t('camera.start')}
            </button>
          )}
          <button className="btn btn--ghost" onClick={() => void refresh()}>
            {t('camera.refresh')}
          </button>
        </div>
        {error && <p className="msg msg--err">{'key' in error ? t(error.key) : error.text}</p>}
      </section>
    </div>
  );
}
