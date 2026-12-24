import { describe, expect, it } from 'vitest';
import { cs } from '@shared/i18n/cs';
import { DEFAULT_SIM_PARAMS } from '@shared/sim/params';
import { sanitizeSimParams } from '@shared/sim/paramsMerge';
import { assignThrusterMotor, hasRejectedParams, PHYSICS_FIELDS } from './PhysicsTab';

describe('karta Fyzika', () => {
  it('každé pole má popisek a nápovědu v překladech', () => {
    for (const f of PHYSICS_FIELDS) {
      expect(cs, f.id).toHaveProperty(`phys.f.${f.id}`);
      expect(cs, f.id).toHaveProperty(`phys.h.${f.id}`);
    }
  });

  it('get a set jsou vzájemně konzistentní a nemění ostatní parametry', () => {
    const p = structuredClone(DEFAULT_SIM_PARAMS.V4);
    for (const f of PHYSICS_FIELDS) {
      const vals = f.get(p);
      const patch = f.set(p, vals);
      const merged = { ...p, ...patch };
      expect(f.get(merged), f.id).toEqual(vals);
    }
  });

  it('pozná hodnoty, které by simulace zahodila', () => {
    for (const kind of ['V4', 'V6'] as const) {
      const p = DEFAULT_SIM_PARAMS[kind];
      expect(hasRejectedParams(p)).toBe(false);
      expect(hasRejectedParams({ ...p, dryMass: 99 })).toBe(true);
      expect(hasRejectedParams({ ...p, ballast: { ...p.ballast, holeAreaMm2: 0 } })).toBe(true);
      expect(hasRejectedParams({ ...p, thrusters: p.thrusters.map((th, i) => (i === 0 ? { ...th, dir: [0, 0, 0] } : th)) })).toBe(true);
    }
  });

  it('přiřazení obsazeného motoru trysky vymění, takže je simulace přijme', () => {
    const { thrusters } = DEFAULT_SIM_PARAMS.V4;
    const next = assignThrusterMotor(thrusters, 0, thrusters[1].motor);
    expect(next[0].motor).toBe(thrusters[1].motor);
    expect(next[1].motor).toBe(thrusters[0].motor);
    expect(next.slice(2)).toEqual(thrusters.slice(2));
    expect(sanitizeSimParams({ thrusters: next }).thrusters).toHaveLength(thrusters.length);
    expect(assignThrusterMotor(thrusters, 0, 3).map((th) => th.motor)).toEqual([3, 6, 2, 5]);
  });
});
