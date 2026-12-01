import { useEffect } from 'react';
import { DASH, fmt, fmtClock } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { SPEEDS, useReplay } from '../../store/replay';

const STEP_MS = 5000;
const STEP_FINE_MS = 1000;

/** Hodiny přehrávání: kurzor se posouvá podle `requestAnimationFrame` a zvolené rychlosti. */
export function usePlaybackClock(): void {
  const playing = useReplay((s) => s.playing);
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(250, now - last);
      last = now;
      const s = useReplay.getState();
      const end = s.loaded?.durationMs ?? 0;
      const next = s.t + dt * s.speed;
      if (next >= end) {
        s.seek(end);
        s.setPlaying(false);
        return;
      }
      s.seek(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
}

/** Klávesy rozboru: mezerník, ←/→ ±5 s (Shift ±1 s), Home / End. */
export function useReviewKeys(onBack: () => void): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target;
      if (el instanceof HTMLElement && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const s = useReplay.getState();
      if (!s.loaded) return;
      const step = e.shiftKey ? STEP_FINE_MS : STEP_MS;
      switch (e.key) {
        case ' ':
          e.preventDefault();
          if (!e.repeat) s.togglePlay();
          break;
        case 'ArrowLeft':
          e.preventDefault();
          s.seek(s.t - step);
          break;
        case 'ArrowRight':
          e.preventDefault();
          s.seek(s.t + step);
          break;
        case 'Home':
          e.preventDefault();
          s.seek(0);
          break;
        case 'End':
          e.preventDefault();
          s.seek(s.loaded.durationMs);
          break;
        case 'Escape':
          onBack();
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack]);
}

function TimeReadout() {
  const t = useReplay((s) => s.t);
  const duration = useReplay((s) => s.loaded?.durationMs ?? null);
  return (
    <span className="tp__time">
      <b>{fmtClock(t)}</b>
      <span className="tp__sep"> / </span>
      {duration === null ? DASH : fmtClock(duration)}
    </span>
  );
}

/** Přehrát / pauza, rychlost, čas. */
export function Transport() {
  const t = useT();
  const playing = useReplay((s) => s.playing);
  const speed = useReplay((s) => s.speed);
  const toggle = useReplay((s) => s.togglePlay);
  const setSpeed = useReplay((s) => s.setSpeed);
  return (
    <div className="tp">
      <button className={`iconbtn tp__play${playing ? ' is-on' : ''}`} onClick={toggle} title={playing ? t('review.pause') : t('review.play')} aria-label={playing ? t('review.pause') : t('review.play')}>
        {playing ? (
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M6 4v12M14 4v12" />
          </svg>
        ) : (
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M6 3.5l10 6.5-10 6.5z" />
          </svg>
        )}
      </button>
      <TimeReadout />
      <div className="seg tp__speed" role="group" aria-label={t('review.speed')}>
        {SPEEDS.map((s) => (
          <button key={s} className={speed === s ? 'is-on' : ''} onClick={() => setSpeed(s)}>
            {fmt(s, s < 1 ? 1 : 0)}×
          </button>
        ))}
      </div>
      <span className="tp__keys label label--dim">{t('review.keys')}</span>
    </div>
  );
}
