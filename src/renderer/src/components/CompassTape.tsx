import { useMemo, useRef } from 'react';
import { useRafSmooth } from '../lib/hooks';
import { cardinal16, cardinal8, DASH, fmtHeading } from '../lib/format';
import { useT } from '../lib/i18n';
import { useSession } from '../store/session';

const W = 600;
const H = 46;
const PX_PER_DEG = 4;

/** A-01 KOMPAS: páska s ticky po 5°, čísly po 15° a světovými stranami; kurz se vyhlazuje (telemetrie chodí 2×/s). */
export function CompassTape() {
  const t = useT();
  const heading = useSession((s) => s.telemetry?.headingDeg ?? null);
  const stripRef = useRef<SVGGElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);

  useRafSmooth(
    heading,
    (v) => {
      const d = ((v % 360) + 360) % 360;
      stripRef.current?.setAttribute('transform', `translate(${W / 2 - d * PX_PER_DEG} 0)`);
      if (labelRef.current) {
        labelRef.current.textContent = `${fmtHeading(d)}° ${cardinal16(d)}`;
      }
    },
    { angular: true, rate: 7 },
  );

  const ticks = useMemo(() => {
    const out: { deg: number; kind: 'minor' | 'major' | 'cardinal' }[] = [];
    for (let deg = -90; deg <= 450; deg += 5) {
      const n = ((deg % 360) + 360) % 360;
      out.push({ deg, kind: n % 45 === 0 ? 'cardinal' : n % 15 === 0 ? 'major' : 'minor' });
    }
    return out;
  }, []);

  return (
    <div className="compass" role="img" aria-label={t('compass.label')}>
      <svg viewBox={`0 0 ${W} ${H}`} className="compass__tape">
        <defs>
          <linearGradient id="compass-fade" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="#fff" stopOpacity="0" />
            <stop offset="0.14" stopColor="#fff" stopOpacity="1" />
            <stop offset="0.86" stopColor="#fff" stopOpacity="1" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
          <mask id="compass-mask">
            <rect width={W} height={H} fill="url(#compass-fade)" />
          </mask>
        </defs>
        <g mask="url(#compass-mask)">
          <line x1="0" y1="0.5" x2={W} y2="0.5" className="compass__rule" />
          <line x1="0" y1={H - 0.5} x2={W} y2={H - 0.5} className="compass__rule" />
          <g ref={stripRef}>
            {heading !== null &&
              ticks.map(({ deg, kind }) => {
                const x = deg * PX_PER_DEG;
                const n = ((deg % 360) + 360) % 360;
                const len = kind === 'minor' ? 6 : kind === 'major' ? 10 : 14;
                return (
                  <g key={deg}>
                    <line x1={x} y1={H - 1} x2={x} y2={H - 1 - len} className={`compass__tick compass__tick--${kind}`} />
                    {kind === 'major' && (
                      <text x={x} y={H - 18} textAnchor="middle" className="compass__num">
                        {n}
                      </text>
                    )}
                    {kind === 'cardinal' && (
                      <text x={x} y={H - 20} textAnchor="middle" className="compass__card">
                        {cardinal8(n)}
                      </text>
                    )}
                  </g>
                );
              })}
          </g>
        </g>
        <path d={`M ${W / 2 - 6} 2 L ${W / 2 + 6} 2 L ${W / 2} 11 Z`} className="compass__cursor" />
      </svg>
      <div className="compass__readout">
        {heading === null ? <span className="compass__value">{DASH} {DASH}</span> : <span ref={labelRef} className="compass__value" />}
      </div>
    </div>
  );
}
