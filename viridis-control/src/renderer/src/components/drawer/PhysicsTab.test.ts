import { describe, expect, it } from 'vitest';
import { cs } from '@shared/i18n/cs';
import { DEFAULT_SIM_PARAMS } from '@shared/sim/params';
import { PHYSICS_FIELDS } from './PhysicsTab';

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
});
