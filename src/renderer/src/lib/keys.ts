import type { Translator } from '@shared/i18n';
import type { ControlAction } from '@shared/protocol';

/** Klávesy s pevným významem v aplikaci – nejdou přiřadit k akci. */
export const RESERVED_KEYS = new Set(['tab', 'escape', '?']);

/** Normalizuje `KeyboardEvent.key` na tvar uložený v nastavení (malá písmena). */
export function normalizeKey(key: string): string {
  return key.toLowerCase();
}

const KEY_LABELS: Record<string, string> = {
  arrowup: '↑',
  arrowdown: '↓',
  arrowleft: '←',
  arrowright: '→',
  shift: 'Shift',
  control: 'Ctrl',
  enter: 'Enter',
};

/** Popisek klávesy na „čepičce“. */
export function keyLabel(key: string, t: Translator): string {
  if (key === ' ') return t('key.space');
  return KEY_LABELS[key] ?? (key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1));
}

/** Najde akci přiřazenou stisknuté klávese (jen mezi nabízenými akcemi). */
export function actionForKey(
  key: string,
  bindings: Record<ControlAction, string>,
  actions: readonly ControlAction[],
): ControlAction | null {
  const k = normalizeKey(key);
  return actions.find((a) => bindings[a] === k) ?? null;
}

/** Vrátí akci, která už danou klávesu používá (kromě `except`), nebo null. */
export function findConflict(
  key: string,
  bindings: Record<ControlAction, string>,
  actions: readonly ControlAction[],
  except: ControlAction,
): ControlAction | null {
  return actions.find((a) => a !== except && bindings[a] === key) ?? null;
}

/** Akce, jejichž klávesa je duplicitní (např. po přechodu z V4 na V6). */
export function duplicateActions(bindings: Record<ControlAction, string>, actions: readonly ControlAction[]): ControlAction[] {
  return actions.filter((a) => actions.some((b) => b !== a && bindings[b] === bindings[a]));
}
