import { jitterCourse, ROBO2027, type Course } from '@shared/sim/course';

const cache = new Map<number, Course>();

/** Trať s posunem překážek podle seedu (null = přesně podle výkresu); poslední seedy se pamatují. */
export function courseFor(seed: number | null): Course {
  if (seed === null) return ROBO2027;
  let c = cache.get(seed);
  if (!c) {
    c = jitterCourse(ROBO2027, seed);
    if (cache.size >= 8) cache.delete(cache.keys().next().value as number);
    cache.set(seed, c);
  }
  return c;
}
