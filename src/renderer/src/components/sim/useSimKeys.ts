import { useEffect } from 'react';
import { useSettings } from '../../store/settings';
import { useSim } from '../../store/sim';
import { useUi } from '../../store/ui';

const isTextTarget = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');

/** Klávesa C přepíná pohled kamery simulátoru (ignoruje se, když je C přiřazené akci ovládání nebo se píše do pole). */
export function useSimKeys(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'c' || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
      if (isTextTarget(e.target) || useUi.getState().capturingKey) return;
      if (Object.values(useSettings.getState().settings.bindings).includes('c')) return;
      useSim.getState().cycleView();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);
}
