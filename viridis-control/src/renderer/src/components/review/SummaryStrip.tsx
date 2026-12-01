import { DASH, fmt, fmtClock } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { useReplay } from '../../store/replay';

function Item({ label, value, tone }: { label: string; value: string; tone?: 'warn' }) {
  return (
    <div className="sum__item">
      <span className="label label--dim">{label}</span>
      <span className={`sum__value${tone ? ` is-${tone}` : ''}`}>{value}</span>
    </div>
  );
}

/** Souhrn mise: délka, max. hloubka, teploty, rámce, chyby CRC, výpadky linky, video. */
export function SummaryStrip() {
  const t = useT();
  const loaded = useReplay((s) => s.loaded);
  if (!loaded) return null;
  const { meta, durationMs, index } = loaded;
  const s = meta.summary;
  const frames = s ? s.tlmFrames + s.extFrames : 0;
  const crcPct = s && frames + s.crcErrors > 0 ? (s.crcErrors / (frames + s.crcErrors)) * 100 : 0;
  const hasVideo = meta.video.length > 0;
  return (
    <div className="sum">
      <Item label={t('sum.duration')} value={fmtClock(durationMs)} />
      {index.profile.supportsExternalPressure && <Item label={t('sum.maxDepth')} value={s?.maxDepthM != null ? `${fmt(s.maxDepthM, 2)} m` : DASH} />}
      <Item
        label={t('sum.temp')}
        value={s?.minTempC != null && s.maxTempC != null ? `${fmt(s.minTempC, 1)}–${fmt(s.maxTempC, 1)} °C` : DASH}
      />
      <Item label={t('sum.frames')} value={s ? String(frames) : DASH} />
      <Item label={t('sum.crc')} value={s ? `${s.crcErrors} (${fmt(crcPct, 1)} %)` : DASH} tone={s && crcPct > 5 ? 'warn' : undefined} />
      <Item label={t('sum.drops')} value={s ? String(s.linkDrops) : DASH} tone={s && s.linkDrops > 0 ? 'warn' : undefined} />
      <Item label={t('sum.video')} value={hasVideo ? t('sum.yes') : t('sum.no')} />
    </div>
  );
}
