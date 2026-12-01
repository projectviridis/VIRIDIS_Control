import { useEffect, useRef, useState } from 'react';
import { videoSegmentAt } from '@shared/replay';
import { useT } from '../../lib/i18n';
import { useReplay } from '../../store/replay';

/** Nejmenší odchylka videa od kurzoru [s], při které se při přehrávání znovu skáče (jinak by video bojovalo s hodinami). */
const DRIFT_SEEK_S = 0.3;
/** Při tažení kurzoru (pauza) se video přesouvá přesně. */
const PAUSED_SEEK_S = 0.04;
/** Odstup mezi dvěma skoky při přehrávání [ms]. */
const SEEK_COOLDOWN_MS = 400;

const mediaUrl = (id: string, file: string) => `viridis-media://mission/${id}/${file}`;

/** Video synchronizované s kurzorem časové osy; mimo nahraný úsek hláška „bez videa“. */
export function ReviewVideo() {
  const t = useT();
  const loaded = useReplay((s) => s.loaded);
  const ref = useRef<HTMLVideoElement>(null);
  const lastSeek = useRef(0);
  const [file, setFile] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    if (!loaded) return;
    const { meta, durationMs } = loaded;
    const sync = () => {
      const { t: now, playing, speed } = useReplay.getState();
      const seg = videoSegmentAt(meta.video, now, durationMs);
      setFile(seg?.file ?? null);
      const v = ref.current;
      if (!v || !seg) return;
      const segLen = ((seg.endT ?? durationMs) - seg.startT) / 1000;
      const target = Math.max(0, Math.min((now - seg.startT) / 1000, Math.max(0, segLen - 0.05)));
      const drift = Math.abs(v.currentTime - target);
      if (playing) {
        const rate = Math.min(16, speed);
        if (v.playbackRate !== rate) v.playbackRate = rate;
        const nowMs = performance.now();
        if (drift > DRIFT_SEEK_S && nowMs - lastSeek.current > SEEK_COOLDOWN_MS) {
          lastSeek.current = nowMs;
          v.currentTime = target;
        }
        if (v.paused) void v.play().catch(() => undefined);
      } else {
        if (!v.paused) v.pause();
        if (drift > PAUSED_SEEK_S) v.currentTime = target;
      }
    };
    sync();
    return useReplay.subscribe(sync);
  }, [loaded]);

  if (!loaded) return null;
  const hasAny = loaded.meta.video.length > 0;
  return (
    <div className="rv-video">
      {file && failed !== file ? (
        <video
          key={file}
          ref={ref}
          className="rv-video__el"
          src={mediaUrl(loaded.meta.id, file)}
          muted
          playsInline
          preload="auto"
          onError={() => setFailed(file)}
          onLoadedMetadata={() => {
            // po otevření segmentu (nebo skoku mezi segmenty) se ihned srovná na kurzor
            const { t: now } = useReplay.getState();
            const seg = videoSegmentAt(loaded.meta.video, now, loaded.durationMs);
            if (seg && ref.current) ref.current.currentTime = Math.max(0, (now - seg.startT) / 1000);
          }}
        />
      ) : (
        <div className="rv-video__none">{hasAny ? t('review.noVideo') : t('review.noVideoAtAll')}</div>
      )}
    </div>
  );
}
