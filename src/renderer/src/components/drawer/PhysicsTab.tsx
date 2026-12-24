import { useCallback, useEffect, useRef, useState } from 'react';
import type { MsgKey } from '@shared/i18n';
import type { MotorId } from '@shared/protocol';
import type { Vec3 } from '@shared/sim/course';
import { DEFAULT_SIM_PARAMS, type SimParams, type ThrusterSpec } from '@shared/sim/params';
import { sanitizeSimParams } from '@shared/sim/paramsMerge';
import { localizeDecimal } from '../../lib/format';
import { useProfile } from '../../lib/hooks';
import { useT } from '../../lib/i18n';

type Group = 'mass' | 'ballast' | 'thrusters' | 'drag' | 'env';
const GROUPS: { id: Group; label: MsgKey }[] = [
  { id: 'mass', label: 'phys.group.mass' },
  { id: 'ballast', label: 'phys.group.ballast' },
  { id: 'thrusters', label: 'phys.group.thrusters' },
  { id: 'drag', label: 'phys.group.drag' },
  { id: 'env', label: 'phys.group.env' },
];

/** Jedno číslo nebo vektor (X, Y, Z). `scale` převádí hodnotu v parametrech na zobrazenou (m → mm). */
interface FieldDef {
  id: string;
  group: Group;
  unit: string;
  step: number;
  scale?: number;
  vec?: boolean;
  get(p: SimParams): number[];
  set(p: SimParams, v: number[]): Partial<SimParams>;
}

const scalar = (id: string, group: Group, unit: string, step: number, get: (p: SimParams) => number, set: (p: SimParams, v: number) => Partial<SimParams>, scale?: number): FieldDef => ({
  id,
  group,
  unit,
  step,
  scale,
  get: (p) => [get(p)],
  set: (p, v) => set(p, v[0]),
});
const vector = (id: string, group: Group, unit: string, step: number, key: 'cgOffset' | 'cbOffset' | 'envelope' | 'dragCd' | 'linearDamping' | 'addedMassFactor' | 'rotDragQuad' | 'rotDampLin', scale?: number): FieldDef => ({
  id,
  group,
  unit,
  step,
  scale,
  vec: true,
  get: (p) => [...p[key]],
  set: (_p, v) => ({ [key]: [v[0], v[1], v[2]] as Vec3 }),
});

export const PHYSICS_FIELDS: FieldDef[] = [
  scalar('dryMass', 'mass', 'kg', 0.05, (p) => p.dryMass, (_p, v) => ({ dryMass: v })),
  scalar('displacedVolume', 'mass', 'l', 0.01, (p) => p.displacedVolume, (_p, v) => ({ displacedVolume: v }), 1000),
  vector('envelope', 'mass', 'mm', 5, 'envelope', 1000),
  vector('cgOffset', 'mass', 'mm', 0.5, 'cgOffset', 1000),
  vector('cbOffset', 'mass', 'mm', 0.5, 'cbOffset', 1000),

  scalar('initialBallastMl', 'ballast', 'ml', 5, (p) => p.initialBallastMl, (_p, v) => ({ initialBallastMl: v })),
  scalar('ballastCapacityMl', 'ballast', 'ml', 5, (p) => p.ballast.capacityMl, (p, v) => ({ ballast: { ...p.ballast, capacityMl: v } })),
  scalar('pumpMlPerMin', 'ballast', 'ml/min', 1, (p) => p.pumpMlPerMin, (_p, v) => ({ pumpMlPerMin: v })),
  scalar('ballastHoleAreaMm2', 'ballast', 'mm²', 0.25, (p) => p.ballast.holeAreaMm2, (p, v) => ({ ballast: { ...p.ballast, holeAreaMm2: v } })),

  scalar('thrustMaxN', 'thrusters', 'N', 0.01, (p) => p.thrustMaxN, (_p, v) => ({ thrustMaxN: v })),
  scalar('thrustDeadband', 'thrusters', '%', 1, (p) => p.thrustDeadband, (_p, v) => ({ thrustDeadband: v }), 100),
  scalar('motorTauS', 'thrusters', 's', 0.05, (p) => p.motorTauS, (_p, v) => ({ motorTauS: v })),

  vector('dragCd', 'drag', '', 0.05, 'dragCd'),
  vector('linearDamping', 'drag', 'N·s/m', 0.05, 'linearDamping'),
  vector('addedMassFactor', 'drag', '× ρV', 0.05, 'addedMassFactor'),
  vector('rotDragQuad', 'drag', 'N·m·s²', 0.001, 'rotDragQuad'),
  vector('rotDampLin', 'drag', 'N·m·s', 0.005, 'rotDampLin'),
  scalar('addedInertiaFactor', 'drag', '×', 0.05, (p) => p.addedInertiaFactor, (_p, v) => ({ addedInertiaFactor: v })),

  scalar('currentMps', 'env', 'm/s', 0.01, (p) => p.currentMps, (_p, v) => ({ currentMps: v })),
  scalar('sensorNoise', 'env', '×', 0.1, (p) => p.sensorNoise, (_p, v) => ({ sensorNoise: v })),
];

const DEBOUNCE_MS = 300;

const show = (v: number, scale = 1): string => localizeDecimal(String(Number((v * scale).toPrecision(6))));

/** Číselné pole s vlastním rozepsaným textem (jde psát „0,“ nebo „-“); hodnotu předá, jakmile je platná. */
function NumInput({ value, scale = 1, step, onCommit, label }: { value: number; scale?: number; step: number; onCommit(v: number): void; label?: string }) {
  const [text, setText] = useState(() => show(value, scale));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(show(value, scale));
  }, [value, scale]);
  return (
    <input
      className="input input--num phys__num"
      type="text"
      inputMode="decimal"
      aria-label={label}
      data-step={step}
      value={text}
      onFocus={() => (focused.current = true)}
      onBlur={() => {
        focused.current = false;
        setText(show(value, scale));
      }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        const cur = Number(text.replace(',', '.'));
        const next = (Number.isFinite(cur) ? cur : value * scale) + (e.key === 'ArrowUp' ? step : -step);
        const rounded = Number(next.toPrecision(6));
        setText(localizeDecimal(String(rounded)));
        onCommit(rounded / scale);
      }}
      onChange={(e) => {
        setText(e.target.value);
        const v = Number(e.target.value.trim().replace(',', '.'));
        if (e.target.value.trim() !== '' && Number.isFinite(v)) onCommit(v / scale);
      }}
    />
  );
}

const normalize = (d: Vec3): Vec3 => {
  const l = Math.hypot(d[0], d[1], d[2]);
  return l > 1e-6 ? [d[0] / l, d[1] / l, d[2] / l] : d;
};

/** Některou hodnotu by simulace zahodila (mimo rozsah, nulový směr trysky) a dál počítala s předchozí. */
export function hasRejectedParams(p: SimParams): boolean {
  const clean = sanitizeSimParams(p);
  return (
    (Object.keys(p) as (keyof SimParams)[]).some((k) => clean[k] === undefined) ||
    Object.keys(clean.ballast ?? {}).length < Object.keys(p.ballast).length
  );
}

/** Přiřadí trysce motor; pokud ho už má jiná tryska, vymění si je (dvě trysky na jednom motoru simulace odmítne). */
export function assignThrusterMotor(thrusters: readonly ThrusterSpec[], index: number, motor: MotorId): ThrusterSpec[] {
  const previous = thrusters[index].motor;
  return thrusters.map((th, k) => (k === index ? { ...th, motor } : th.motor === motor ? { ...th, motor: previous } : th));
}

/** E-07 FYZIKA (jen simulátor): parametry fyziky ponorky; změna se po 300 ms pošle do simulace. */
export function PhysicsTab() {
  const t = useT();
  const profile = useProfile();
  const [params, setParams] = useState<SimParams | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const pending = useRef<Partial<SimParams>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let alive = true;
    window.viridis.sim
      .getParams()
      .then((p) => {
        if (!alive) return;
        if (p) {
          setParams(p);
          setState('ready');
        } else setState('unavailable');
      })
      .catch(() => alive && setState('unavailable'));
    return () => {
      alive = false;
    };
  }, []);

  const flush = useCallback(() => {
    timer.current = null;
    const patch = pending.current;
    pending.current = {};
    if (Object.keys(patch).length === 0) return;
    setStatus('saving');
    window.viridis.sim
      .setParams(patch)
      .then(() => setStatus('saved'))
      .catch(() => setStatus('error'));
  }, []);

  // zavření panelu do 300 ms od poslední změny: změnu ještě odeslat, ne zahodit
  useEffect(
    () => () => {
      if (!timer.current) return;
      clearTimeout(timer.current);
      flush();
    },
    [flush],
  );

  const edit = useCallback(
    (patch: Partial<SimParams>) => {
      setParams((p) => (p ? { ...p, ...patch } : p));
      pending.current = { ...pending.current, ...patch };
      setStatus('saving');
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, DEBOUNCE_MS);
    },
    [flush],
  );

  const restore = async () => {
    const defaults = structuredClone(DEFAULT_SIM_PARAMS[profile.kind]);
    pending.current = {};
    if (timer.current) clearTimeout(timer.current);
    setParams(defaults);
    setStatus('saving');
    try {
      const res = await window.viridis.sim.setParams(defaults);
      if (res) setParams(res);
      setStatus('saved');
    } catch {
      setStatus('error');
    }
  };

  const editThruster = (i: number, patch: Partial<Omit<ThrusterSpec, 'motor'>>) => {
    if (!params) return;
    editThrusters(params.thrusters.map((th, k) => (k === i ? { ...th, ...patch } : th)));
  };

  const editThrusters = (thrusters: ThrusterSpec[]) => {
    // směr síly se do simulace posílá jednotkový; zobrazená hodnota zůstává tak, jak ji uživatel napsal
    edit({ thrusters: thrusters.map((th) => ({ ...th, dir: normalize(th.dir) })) });
    setParams((p) => (p ? { ...p, thrusters } : p));
  };

  const rejected = params !== null && hasRejectedParams(params);

  const how: { measure: MsgKey; how: MsgKey; param: string }[] = [
    { measure: 'phys.how.mass', how: 'phys.how.mass.how', param: 'dryMass' },
    { measure: 'phys.how.volume', how: 'phys.how.volume.how', param: 'displacedVolume' },
    { measure: 'phys.how.thrust', how: 'phys.how.thrust.how', param: 'thrustMaxN' },
    { measure: 'phys.how.speed', how: 'phys.how.speed.how', param: 'dragCd[2]' },
    { measure: 'phys.how.turn', how: 'phys.how.turn.how', param: 'rotDragQuad[1]' },
    { measure: 'phys.how.climb', how: 'phys.how.climb.how', param: 'dragCd[1], ballast.capacityMl' },
    { measure: 'phys.how.tilt', how: 'phys.how.tilt.how', param: 'cgOffset[1], ballast.holeAreaMm2' },
    { measure: 'phys.how.qe', how: 'phys.how.qe.how', param: 'thrusters[].dir' },
  ];

  return (
    <div className="stack phys">
      <section className="drawer__section">
        <p className="hint phys__note">{t('phys.note')}</p>
        <details className="phys__how">
          <summary className="label">{t('phys.how.title')}</summary>
          <table className="phys__table">
            <tbody>
              {how.map((r) => (
                <tr key={r.param}>
                  <th scope="row">{t(r.measure)}</th>
                  <td>{t(r.how)}</td>
                  <td className="mono">{r.param}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
        <div className="row">
          <button className="btn btn--ghost" onClick={() => void restore()} disabled={state !== 'ready'}>
            {t('phys.restore')}
          </button>
          <span className={`hint phys__status${status === 'error' || rejected ? ' is-err' : ''}`}>
            {rejected && t('phys.rejected')}
            {!rejected && status === 'saving' && t('phys.saving')}
            {!rejected && status === 'saved' && t('phys.saved')}
            {!rejected && status === 'error' && t('phys.error')}
          </span>
        </div>
      </section>

      {state === 'loading' && <p className="hint">{t('phys.loading')}</p>}
      {state === 'unavailable' && <p className="msg msg--warn">{t('phys.unavailable')}</p>}

      {params &&
        GROUPS.map((g) => (
          <section className="drawer__section" key={g.id}>
            <h3 className="label">{t(g.label)}</h3>
            {PHYSICS_FIELDS.filter((f) => f.group === g.id).map((f) => {
              const vals = f.get(params);
              return (
                <div className="phys__field" key={f.id}>
                  <div className="phys__line">
                    <span className="phys__name">{t(`phys.f.${f.id}` as MsgKey)}</span>
                    <span className="phys__inputs">
                      {vals.map((v, i) => (
                        <NumInput
                          key={i}
                          value={v}
                          scale={f.scale}
                          step={f.step}
                          label={`${t(`phys.f.${f.id}` as MsgKey)}${f.vec ? ' ' + 'XYZ'[i] : ''}`}
                          onCommit={(nv) => {
                            const next = [...f.get(params)];
                            next[i] = nv;
                            edit(f.set(params, next));
                          }}
                        />
                      ))}
                      {f.unit && <span className="phys__unit">{f.unit}</span>}
                    </span>
                  </div>
                  <p className="phys__help">{t(`phys.h.${f.id}` as MsgKey)}</p>
                </div>
              );
            })}

            {g.id === 'thrusters' && (
              <div className="phys__thrusters">
                <p className="phys__help">{t('phys.thrusters.help')}</p>
                {params.thrusters.map((th, i) => (
                  <div className="phys__thruster" key={i}>
                    <div className="phys__line">
                      <span className="phys__name">{t('phys.thruster.motor')}</span>
                      <select className="input" value={th.motor} aria-label={t('phys.thruster.motor')} onChange={(e) => editThrusters(assignThrusterMotor(params.thrusters, i, Number(e.target.value) as MotorId))}>
                        {([1, 2, 3, 4, 5, 6] as MotorId[]).map((m) => (
                          <option key={m} value={m}>
                            M{m} · {t(`motorRole.${m}`)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="phys__line">
                      <span className="phys__name">{t('phys.thruster.pos')}</span>
                      <span className="phys__inputs">
                        {th.pos.map((v, k) => (
                          <NumInput key={k} value={v} scale={1000} step={1} label={`${t('phys.thruster.pos')} ${'XYZ'[k]}`} onCommit={(nv) => editThruster(i, { pos: th.pos.map((x, j) => (j === k ? nv : x)) as Vec3 })} />
                        ))}
                        <span className="phys__unit">mm</span>
                      </span>
                    </div>
                    <div className="phys__line">
                      <span className="phys__name">{t('phys.thruster.dir')}</span>
                      <span className="phys__inputs">
                        {th.dir.map((v, k) => (
                          <NumInput key={k} value={v} step={0.1} label={`${t('phys.thruster.dir')} ${'XYZ'[k]}`} onCommit={(nv) => editThruster(i, { dir: th.dir.map((x, j) => (j === k ? nv : x)) as Vec3 })} />
                        ))}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        ))}
    </div>
  );
}
