import { mixMotors, type ControlAction, type MotorId, type PumpDirection, type SubmarineProfile } from '@shared/protocol';

export const PWM_MAX = 254;

/**
 * Intenzita jednotlivých motorů 0..1 (index 0 = motor 1): motor běží, když ho firmware podle
 * stisknutých kláves sepne, a výkon odpovídá nastavenému PWM.
 */
export function motorDrive(
  profile: SubmarineProfile,
  pressed: ReadonlySet<ControlAction>,
  motorPwm: readonly number[],
): { intensity: number[]; pump: PumpDirection } {
  const mix = mixMotors(profile, pressed);
  const intensity = mix.on.map((on, i) => (on ? Math.min(1, Math.max(0, (motorPwm[i] ?? 0) / PWM_MAX)) : 0));
  return { intensity, pump: mix.pump };
}

/** Převede intenzity motorů na intenzity uzlů 3D modelu podle přiřazení motor → uzel. */
export function nodeGlow(
  nodeByMotor: Partial<Record<MotorId, string>>,
  intensity: readonly number[],
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [m, node] of Object.entries(nodeByMotor)) {
    if (node) out[node] = intensity[Number(m) - 1] ?? 0;
  }
  return out;
}

/** Opačné přiřazení uzel → motor (pro popisky při najetí myší). */
export function motorForNode(nodeByMotor: Partial<Record<MotorId, string>>, node: string): MotorId | null {
  for (const [m, n] of Object.entries(nodeByMotor)) if (n === node) return Number(m) as MotorId;
  return null;
}
