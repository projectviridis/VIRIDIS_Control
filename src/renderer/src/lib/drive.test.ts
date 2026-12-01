import { describe, expect, it } from 'vitest';
import { PROFILES, type ControlAction } from '@shared/protocol';
import { DEFAULT_BINDINGS } from '@shared/settings';
import { motorDrive, motorForNode, nodeGlow } from './drive';
import { actionForKey, duplicateActions, findConflict } from './keys';

const pwm = [200, 100, 50, 25, 254, 0];
const press = (...a: ControlAction[]) => new Set(a);

describe('intenzita trysek podle kláves a PWM', () => {
  it('vpřed rozsvítí M1 a M6 podle jejich PWM', () => {
    const { intensity } = motorDrive(PROFILES.V6, press('w'), pwm);
    expect(intensity[0]).toBeCloseTo(200 / 254);
    expect(intensity[5]).toBe(0); // PWM 0
    expect(intensity[1]).toBe(0);
  });

  it('V4 nikdy nerozsvítí motory 3 a 4 (q/e nejsou v profilu)', () => {
    const { intensity } = motorDrive(PROFILES.V4, press('q', 'e', 'w'), pwm);
    expect(intensity[2]).toBe(0);
    expect(intensity[3]).toBe(0);
  });

  it('směr čerpadla', () => {
    expect(motorDrive(PROFILES.V4, press('i'), pwm).pump).toBe('out');
    expect(motorDrive(PROFILES.V4, press('k'), pwm).pump).toBe('in');
    expect(motorDrive(PROFILES.V4, press('i', 'k'), pwm).pump).toBe('off');
  });

  it('přenos na uzly modelu podle přiřazení', () => {
    const map = PROFILES.V4.model.thrusterNodeByMotor;
    const glow = nodeGlow(map, [1, 0.5, 0, 0, 0.25, 0.75]);
    expect(glow).toEqual({ thruster_1: 1, thruster_2: 0.5, thruster_4: 0.25, thruster_3: 0.75 });
    expect(motorForNode(map, 'thruster_4')).toBe(5);
    expect(motorForNode(map, 'hull')).toBeNull();
  });
});

describe('klávesy', () => {
  it('najde akci jen mezi nabízenými akcemi profilu', () => {
    expect(actionForKey('W', DEFAULT_BINDINGS, PROFILES.V4.controlActions)).toBe('w');
    expect(actionForKey('q', DEFAULT_BINDINGS, PROFILES.V4.controlActions)).toBeNull();
    expect(actionForKey('q', DEFAULT_BINDINGS, PROFILES.V6.controlActions)).toBe('q');
  });

  it('detekce konfliktů a duplicit', () => {
    expect(findConflict('s', DEFAULT_BINDINGS, PROFILES.V4.controlActions, 'w')).toBe('s');
    expect(findConflict('x', DEFAULT_BINDINGS, PROFILES.V4.controlActions, 'w')).toBeNull();
    expect(findConflict('w', DEFAULT_BINDINGS, PROFILES.V4.controlActions, 'w')).toBeNull();
    expect(duplicateActions({ ...DEFAULT_BINDINGS, a: 'w' }, PROFILES.V4.controlActions).sort()).toEqual(['a', 'w']);
  });
});
