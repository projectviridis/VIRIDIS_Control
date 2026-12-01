import { useCallback, useEffect, useMemo, useState } from 'react';
import { lightStrength, waterColor } from '@shared/water';
import { alarmsAt } from '@shared/replay';
import { alarmText } from '../components/Overlays';
import { ReviewCourse, ReviewTwin, ReviewValues } from '../components/review/ReviewSide';
import { ReviewVideo } from '../components/review/ReviewVideo';
import { SummaryStrip } from '../components/review/SummaryStrip';
import { Timeline } from '../components/review/Timeline';
import { Transport, usePlaybackClock, useReviewKeys } from '../components/review/Transport';
import { fmtDateTime } from '../lib/format';
import { useT } from '../lib/i18n';
import { useReplay } from '../store/replay';
import { useUi } from '../store/ui';

/** Voda pod videem: barva podle hloubky v čase kurzoru (u V6 hladina). */
function ReviewWater() {
  const depth = useReplay((s) => Math.round((s.state?.ext?.depthM ?? 0) * 2) / 2);
  return (
    <div className="water" style={{ backgroundColor: waterColor(depth) }} aria-hidden="true">
      <div className="water__dots" />
      <div className="water__light" style={{ opacity: lightStrength(depth) }} />
    </div>
  );
}

/** Alarmy, které by v čase kurzoru svítily v živém HUD (stejná funkce `computeAlarms`). */
function ReviewAlarms() {
  const t = useT();
  const loaded = useReplay((s) => s.loaded);
  const slot = useReplay((s) => Math.floor(s.t / 250));
  const alarms = useMemo(() => (loaded ? alarmsAt(loaded.index, slot * 250) : []), [loaded, slot]);
  if (alarms.length === 0) return null;
  return (
    <div className="alarms rv-alarms" role="status" aria-label={t('review.alarmsAtCursor')}>
      {alarms.slice(0, 3).map((a) => (
        <div key={a.id} className={`alarm alarm--${a.level}`}>
          <span className="alarm__title">{t(a.title)}</span>
          {a.detail && <span className="alarm__detail">{alarmText(t, a.detail)}</span>}
        </div>
      ))}
    </div>
  );
}

/** Obrazovka 02 — ROZBOR: video, digitální dvojče a grafy synchronizované s jedním kurzorem. */
export function ReviewScreen() {
  const t = useT();
  const reviewId = useUi((s) => s.reviewId);
  const loaded = useReplay((s) => s.loaded);
  const loading = useReplay((s) => s.loading);
  const error = useReplay((s) => s.error);
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (reviewId && useReplay.getState().loaded?.meta.id !== reviewId) void useReplay.getState().load(reviewId);
    return () => useReplay.getState().unload();
  }, [reviewId]);

  const back = useCallback(() => useUi.getState().closeReview(), []);
  usePlaybackClock();
  useReviewKeys(back);

  const api = window.viridis;
  const exportCsv = async () => {
    if (!reviewId) return;
    const res = await api.exportMissionCsv(reviewId);
    if (res.ok) setMessage({ text: t('review.exported', { path: res.path }), tone: 'ok' });
    else if (!res.canceled) setMessage({ text: t('review.exportFailed', { message: res.error }), tone: 'err' });
  };
  const openFolder = async () => {
    if (!reviewId) return;
    const res = await api.openMissionFolder(reviewId);
    if (!res.ok) setMessage({ text: t('review.actionFailed', { message: res.error }), tone: 'err' });
  };
  const remove = async () => {
    if (!reviewId) return;
    const res = await api.deleteMission(reviewId);
    if (res.ok) back();
    else {
      setConfirmDelete(false);
      setMessage({ text: t('review.actionFailed', { message: res.error }), tone: 'err' });
    }
  };

  const meta = loaded?.meta;
  return (
    <div
      className="review"
      // po kliknutí tlačítko pustí fokus, ať mezerník dál jen přehrává / pauzuje (a znovu neaktivuje tlačítko)
      onClick={(e) => (e.target as HTMLElement).closest('button')?.blur()}
    >
      <ReviewWater />
      <div className="review__stage">
        <div className="review__center">
          <ReviewVideo />
          <header className="review__title">
            <div className="dive__brand">
              {meta ? `VIRIDIS ${meta.kind}` : 'VIRIDIS'}
              {meta?.name && <span className="dive__mission"> · {meta.name}</span>}
            </div>
            <div className="dive__code">
              <span>{t('review.code')}</span>
              {meta && <span className="dive__depth">{fmtDateTime(meta.startedAt)}</span>}
            </div>
            <div className="review__actions">
              <button className="btn btn--sm btn--ghost" onClick={back}>
                {t('review.back')}
              </button>
              <button className="btn btn--sm btn--ghost" onClick={() => void exportCsv()} disabled={!loaded}>
                {t('review.exportCsv')}
              </button>
              <button className="btn btn--sm btn--ghost" onClick={() => void openFolder()} disabled={!loaded}>
                {t('review.openFolder')}
              </button>
              {confirmDelete ? (
                <span className="review__confirm">
                  <span>{t('review.deleteConfirm')}</span>
                  <button className="btn btn--sm btn--danger" onClick={() => void remove()}>
                    {t('review.deleteYes')}
                  </button>
                  <button className="btn btn--sm btn--ghost" onClick={() => setConfirmDelete(false)}>
                    {t('review.deleteNo')}
                  </button>
                </span>
              ) : (
                <button className="btn btn--sm btn--ghost" onClick={() => setConfirmDelete(true)} disabled={!loaded}>
                  {t('review.delete')}
                </button>
              )}
            </div>
            {message && <p className={`review__msg msg ${message.tone === 'err' ? 'msg--err' : ''}`}>{message.text}</p>}
            {loaded && meta && meta.endedAt === null && <p className="review__msg msg msg--warn">{t('review.crashed')}</p>}
            {loaded && loaded.droppedLines > 0 && <p className="review__msg msg msg--warn">{t('review.dropped', { n: loaded.droppedLines })}</p>}
          </header>
          {loading && <div className="review__note">{t('review.loading')}</div>}
          {error && <div className="review__note review__note--err">{t('review.loadError', { message: error })}</div>}
          <ReviewAlarms />
        </div>
        {loaded && (
          <aside className="review__right">
            <ReviewTwin />
            <ReviewCourse />
            <ReviewValues />
          </aside>
        )}
      </div>
      {loaded && (
        <footer className="review__bottom">
          <SummaryStrip />
          <Transport />
          <Timeline />
        </footer>
      )}
    </div>
  );
}
