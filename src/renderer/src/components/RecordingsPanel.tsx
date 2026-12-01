import { useCallback, useEffect, useState } from 'react';
import type { MissionListItem } from '@shared/missions';
import { DASH, fmt, fmtBytes, fmtClock, fmtDateTime, MINUS } from '../lib/format';
import { useT } from '../lib/i18n';
import { useRecording } from '../store/recording';
import { useUi } from '../store/ui';
import { Panel } from './Panel';

function VideoIcon() {
  return (
    <svg className="rec__video" viewBox="0 0 20 20" aria-hidden="true">
      <rect x="2" y="5" width="11" height="10" rx="1.5" />
      <path d="M13 9l5-3v8l-5-3z" />
    </svg>
  );
}

function Row({ item, fresh, onChanged }: { item: MissionListItem; fresh: boolean; onChanged(): void }) {
  const t = useT();
  const openReview = useUi((s) => s.openReview);
  const { meta } = item;

  if (!meta) {
    return (
      <div className="rec rec--broken">
        <span className="rec__name">{item.id}</span>
        <span className="rec__note">{t('rec.broken')}</span>
        <span className="rec__size">{fmtBytes(item.sizeBytes)}</span>
        <button
          className="btn btn--sm btn--ghost"
          onClick={() => {
            void window.viridis.deleteMission(item.id).then(onChanged);
          }}
        >
          {t('rec.delete')}
        </button>
      </div>
    );
  }
  return (
    <div className={`rec${fresh ? ' is-fresh' : ''}`}>
      <button type="button" className="rec__main" onClick={() => openReview(item.id)}>
        <span className="rec__name">
          {meta.name || t('rec.unnamed')}
          {meta.simulated && (
            <span className="rec__sim" title={t('rec.simTitle')}>
              {t('rec.sim')}
            </span>
          )}
          {fresh && <span className="rec__fresh">{t('rec.fresh')}</span>}
        </span>
        <span className="rec__kind">{meta.kind}</span>
        <span className="rec__date">{fmtDateTime(meta.startedAt)}</span>
        <span className="rec__dur">{fmtClock(item.durationMs)}</span>
        <span className="rec__depth">{meta.kind === 'V4' && item.maxDepthM !== null ? `${MINUS}${fmt(item.maxDepthM, 1)} m` : DASH}</span>
        <span className="rec__vid" title={item.hasVideo ? t('rec.videoTitle') : undefined}>
          {item.hasVideo && <VideoIcon />}
        </span>
        <span className="rec__size">{fmtBytes(item.sizeBytes)}</span>
      </button>
      {fresh && (
        <button className="btn btn--sm btn--primary rec__open" onClick={() => openReview(item.id)}>
          {t('rec.open')}
        </button>
      )}
    </div>
  );
}

/** A-04 ZÁZNAMY: uložené mise (nejnovější nahoře); právě dokončená je zvýrazněná s tlačítkem „Otevřít rozbor“. */
export function RecordingsPanel() {
  const t = useT();
  const lastMissionId = useRecording((s) => s.lastMissionId);
  const [items, setItems] = useState<MissionListItem[] | null>(null);

  const refresh = useCallback(async () => {
    try {
      setItems(await window.viridis.listMissions());
    } catch {
      setItems([]);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <Panel
      code="A-04"
      title={t('rec.title')}
      className="recs"
      actions={
        <button className="btn btn--sm btn--ghost" onClick={() => void refresh()}>
          {t('rec.refresh')}
        </button>
      }
    >
      <div className="recs__list">
        {items === null && <p className="hint">{t('rec.loading')}</p>}
        {items?.length === 0 && <p className="hint">{t('rec.empty')}</p>}
        {items?.map((item) => (
          <Row key={item.id} item={item} fresh={item.id === lastMissionId} onChanged={() => void refresh()} />
        ))}
      </div>
    </Panel>
  );
}
