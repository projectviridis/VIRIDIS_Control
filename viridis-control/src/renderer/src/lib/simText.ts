import type { MsgKey, Translator } from '@shared/i18n';
import { ROBO2027, type CourseElementId } from '@shared/sim/course';
import type { RunEndReason, SimEvent } from '@shared/sim/types';

export const OWNER_KEYS: Record<CourseElementId, MsgKey> = {
  startGate: 'sim.owner.startGate',
  slalom: 'sim.owner.slalom',
  tunnel: 'sim.owner.tunnel',
  objects: 'sim.owner.objects',
  plate: 'sim.owner.plate',
  puck: 'sim.owner.puck',
  dock: 'sim.owner.dock',
  pool: 'sim.owner.pool',
};

export const END_KEYS: Record<RunEndReason, MsgKey> = {
  docked: 'sim.end.docked',
  timeout: 'sim.end.timeout',
  stopped: 'sim.end.stopped',
  reset: 'sim.end.reset',
};

/** Text události trati pro toast a pro časovou osu v rozboru; null = nezobrazuje se. */
export function simEventText(t: Translator, ev: SimEvent): string | null {
  switch (ev.type) {
    case 'contact':
      return t('sim.toast.contact', { what: t(OWNER_KEYS[ev.owner]), penalty: ROBO2027.rules.contactPenalty });
    case 'progress':
      switch (ev.item) {
        case 'startGate':
          return t('sim.toast.startGate');
        case 'slalomEntry':
          return t('sim.toast.slalomEntry');
        case 'slalomPole':
          return t('sim.toast.slalomPole', { n: (ev.index ?? 0) + 1, total: 3 });
        case 'slalomExit':
          return t('sim.toast.slalomExit');
        case 'slalom':
          return t('sim.toast.slalom');
        case 'tunnel':
          return t('sim.toast.tunnel');
        case 'object':
          return t('sim.toast.object', { n: (ev.index ?? 0) + 1 });
        case 'dock':
          return t('sim.toast.dock');
      }
      return null;
    case 'run':
      if (ev.phase === 'running') return t('sim.toast.runStart');
      if (ev.phase === 'finished') return ev.reason ? t(END_KEYS[ev.reason]) : t('sim.phase.finished');
      return null;
  }
}

/** mm:ss */
export function fmtRunClock(s: number): string {
  const total = Math.max(0, Math.floor(s));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}
