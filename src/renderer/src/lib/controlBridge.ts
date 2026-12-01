import { useEffect } from 'react';
import { PROFILES } from '@shared/protocol';
import { useSession } from '../store/session';
import { useSettings } from '../store/settings';
import { useUi } from '../store/ui';
import { actionForKey, normalizeKey } from './keys';

const HEARTBEAT_MS = 100;

/** Ve snímkovém režimu okno nemusí mít fokus, klávesy se proto při blur neuvolňují. */
let ignoreBlur = false;
export const setIgnoreBlur = (v: boolean) => {
  ignoreBlur = v;
};

const isTextTarget = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');

/** Pošle hlavnímu procesu aktuální stav ovládání (heartbeat – TX smyčka běží v main). */
export function pushControlState(): void {
  const { pressed } = useSession.getState();
  const { motorPwm, pumpLimit } = useSettings.getState().settings;
  window.viridis.sendControl({ pressed, motorPwm, pumpLimit });
}

/**
 * Klávesnice a heartbeat pro obrazovku PONOR. Klávesy ovládají jen akce, které profil nabízí.
 * Při ztrátě fokusu se všechno uvolní (bezpečnost) a zapne se alarm.
 */
export function useControlBridge(): void {
  useEffect(() => {
    const session = useSession;
    const ui = useUi;
    const currentActions = () => PROFILES[session.getState().kind ?? 'V4'].controlActions;

    const onKeyDown = (e: KeyboardEvent) => {
      if (ui.getState().capturingKey) return;
      const key = normalizeKey(e.key);
      const inField = isTextTarget(e.target);

      if (key === 'escape') {
        if (ui.getState().helpOpen) ui.getState().setHelp(false);
        else if (ui.getState().drawerOpen) ui.getState().closeDrawer();
        return;
      }
      if (key === '?' && !inField) {
        e.preventDefault();
        ui.getState().setHelp(!ui.getState().helpOpen);
        return;
      }
      if (key === 'tab' && !inField) {
        e.preventDefault();
        ui.getState().toggleDrawer();
        return;
      }
      if (inField || e.ctrlKey || e.altKey || e.metaKey) return;
      const action = actionForKey(key, useSettings.getState().settings.bindings, currentActions());
      if (!action) return;
      e.preventDefault();
      if (!e.repeat) session.getState().press(action);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const action = actionForKey(normalizeKey(e.key), useSettings.getState().settings.bindings, currentActions());
      if (action) session.getState().release(action);
    };

    const onBlur = () => {
      if (!ignoreBlur) session.getState().releaseAll(true);
    };
    const onVisibility = () => {
      if (document.hidden) onBlur();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);
    const offFocus = window.viridis.onWindowFocus((focused) => {
      if (!focused) onBlur();
    });

    pushControlState();
    const beat = setInterval(pushControlState, HEARTBEAT_MS);
    // změna stisknutých kláves jde ven okamžitě, ne až s dalším heartbeatem
    const unsub = session.subscribe((s, prev) => {
      if (s.pressed !== prev.pressed) pushControlState();
    });

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
      offFocus();
      clearInterval(beat);
      unsub();
      session.getState().releaseAll();
    };
  }, []);
}
