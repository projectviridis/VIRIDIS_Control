/**
 * Validace a skládání fyzikálních parametrů simulátoru (uložené v nastavení, přicházejí z panelu „Fyzika“).
 * Přísně: neplatné nebo nesmyslné pole se zahodí (nepřepíše výchozí hodnotu), nic se tiše neořezává.
 */
import type { MotorId } from '../protocol';
import type { Vec3 } from './course';
import type { BallastCavity, SimParams, ThrusterSpec } from './params';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const inRange = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

function vec3(v: unknown, min: number, max: number): Vec3 | undefined {
  if (!Array.isArray(v) || v.length !== 3 || !v.every((x) => inRange(x, min, max))) return undefined;
  return [v[0], v[1], v[2]];
}

function ballast(v: unknown): Partial<BallastCavity> | undefined {
  if (!isObj(v)) return undefined;
  const out: Partial<BallastCavity> = {};
  if (inRange(v.capacityMl, 1, 2000)) out.capacityMl = v.capacityMl;
  if (inRange(v.holeAreaMm2, 0.01, 200)) out.holeAreaMm2 = v.holeAreaMm2;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Tvar pole trysek je buď celý platný (1–6 trysek, unikátní motory, jednotkový směr), nebo se zahodí celé. */
function thrusters(v: unknown): ThrusterSpec[] | undefined {
  if (!Array.isArray(v) || v.length < 1 || v.length > 6) return undefined;
  const out: ThrusterSpec[] = [];
  const seen = new Set<number>();
  for (const t of v) {
    if (!isObj(t)) return undefined;
    const motor = t.motor;
    if (typeof motor !== 'number' || !Number.isInteger(motor) || motor < 1 || motor > 6 || seen.has(motor)) return undefined;
    const pos = vec3(t.pos, -0.5, 0.5);
    const dir = vec3(t.dir, -1e3, 1e3);
    if (!pos || !dir) return undefined;
    const l = Math.hypot(dir[0], dir[1], dir[2]);
    if (l < 1e-6) return undefined;
    seen.add(motor);
    out.push({ motor: motor as MotorId, pos, dir: [dir[0] / l, dir[1] / l, dir[2] / l] });
  }
  return out;
}

/** Vybere z neznámého vstupu platná pole `SimParams`. Neznámá pole a neplatné hodnoty zahodí. */
export function sanitizeSimParams(raw: unknown): Partial<SimParams> {
  if (!isObj(raw)) return {};
  const out: Partial<SimParams> = {};
  const num = <K extends keyof SimParams>(key: K, min: number, max: number) => {
    const v = raw[key];
    if (inRange(v, min, max)) (out as Record<string, unknown>)[key] = v;
  };
  const v3 = <K extends keyof SimParams>(key: K, min: number, max: number) => {
    const v = vec3(raw[key], min, max);
    if (v) (out as Record<string, unknown>)[key] = v;
  };
  num('displacedVolume', 1e-4, 0.05);
  num('dryMass', 0.1, 30);
  v3('cgOffset', -0.2, 0.2);
  v3('cbOffset', -0.2, 0.2);
  const b = ballast(raw.ballast);
  if (b) out.ballast = b as BallastCavity; // částečné; plné hodnoty doplní `mergeSimParams`
  num('initialBallastMl', 0, 2000);
  num('pumpMlPerMin', 1, 500);
  num('thrustMaxN', 0.001, 50);
  num('thrustDeadband', 0, 0.9);
  num('motorTauS', 0.01, 5);
  const th = thrusters(raw.thrusters);
  if (th) out.thrusters = th;
  v3('envelope', 0.02, 1);
  v3('dragCd', 0, 10);
  v3('linearDamping', 0, 100);
  v3('addedMassFactor', 0, 5);
  v3('rotDragQuad', 0, 1);
  v3('rotDampLin', 0, 1);
  num('addedInertiaFactor', 0, 5);
  num('currentMps', 0, 2);
  num('sensorNoise', 0, 10);
  return out;
}

/** Přepíše výchozí hodnoty platnými poli; `ballast` se slučuje po polích. Vstup se nemění. */
export function mergeSimParams(base: SimParams, patch: Partial<SimParams>): SimParams {
  const clean = sanitizeSimParams(patch);
  return {
    ...structuredClone(base),
    ...structuredClone(clean),
    ballast: { ...base.ballast, ...(clean.ballast ?? {}) },
  };
}

/** Složí dvě sady změn (`b` přepíše `a`); `ballast` po polích. Obě se čistí `sanitizeSimParams`. */
export function mergeOverrides(a: Partial<SimParams>, b: Partial<SimParams>): Partial<SimParams> {
  const ca = sanitizeSimParams(a);
  const cb = sanitizeSimParams(b);
  const out: Partial<SimParams> = { ...ca, ...cb };
  if (ca.ballast || cb.ballast) out.ballast = { ...ca.ballast, ...cb.ballast } as SimParams['ballast'];
  return out;
}
