/**
 * Formátování čísel pro UI: desetinná čárka (česky) nebo tečka (anglicky), skutečné mínus,
 * „—“ pro neznámou hodnotu. Jazyk se nastavuje `setFormatLang` (store nastavení ho synchronizuje).
 */
import type { Lang } from '@shared/i18n';

export const MINUS = '−';
export const DASH = '—';

let formatLang: Lang = 'cs';

/** Nastaví jazyk formátování (desetinný oddělovač, světové strany). */
export function setFormatLang(lang: Lang): void {
  formatLang = lang;
}

const decimalSeparator = () => (formatLang === 'cs' ? ',' : '.');

/** Převede desetinnou tečku v už zformátovaném čísle na oddělovač aktuálního jazyka. */
export function localizeDecimal(s: string): string {
  return s.replace('.', decimalSeparator());
}

const valid = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n);

/** `fmt(1.234, 1)` → „1,2“; neznámá hodnota → „—“ (nikdy ne 0). */
export function fmt(n: number | null | undefined, digits = 1): string {
  if (!valid(n)) return DASH;
  const raw = Math.abs(n).toFixed(digits);
  const s = localizeDecimal(raw);
  return n < 0 && Number(raw) !== 0 ? MINUS + s : s;
}

/** S vynuceným znaménkem: „+3“ / „−1“. */
export function fmtSigned(n: number | null | undefined, digits = 0): string {
  if (!valid(n)) return DASH;
  const s = fmt(n, digits);
  return n > 0 && s !== fmt(0, digits) ? `+${s}` : s;
}

/** Kód hloubky jako na webu: „−001,8 m“ (hloubka je kladné číslo směrem dolů). */
export function fmtDepthCode(depthM: number | null | undefined, digits = 1): string {
  if (!valid(depthM)) return `${DASH} m`;
  const abs = Math.abs(depthM);
  const [int, frac] = abs.toFixed(digits).split('.');
  const body = frac !== undefined ? `${int.padStart(3, '0')}${decimalSeparator()}${frac}` : int.padStart(3, '0');
  return `${MINUS}${body} m`;
}

/** Stáří dat v sekundách: „0,4 s“. */
export function fmtAge(ms: number | null | undefined): string {
  if (!valid(ms)) return DASH;
  return `${fmt(ms / 1000, 1)} s`;
}

/** Úhel kurzu na 3 číslice: „012“. */
export function fmtHeading(deg: number | null | undefined): string {
  if (!valid(deg)) return DASH;
  return String(Math.round(((deg % 360) + 360) % 360) % 360).padStart(3, '0');
}

const ROSE_16: Record<Lang, readonly string[]> = {
  // S = sever, V = východ, J = jih, Z = západ
  cs: ['S', 'SSV', 'SV', 'VSV', 'V', 'VJV', 'JV', 'JJV', 'J', 'JJZ', 'JZ', 'ZJZ', 'Z', 'ZSZ', 'SZ', 'SSZ'],
  en: ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'],
};

/** Světová strana v aktuálním jazyce, 16dílná růžice (česky S/V/J/Z, anglicky N/E/S/W). */
export function cardinal16(deg: number): string {
  const d = ((deg % 360) + 360) % 360;
  return ROSE_16[formatLang][Math.round(d / 22.5) % 16];
}

/** Hlavní a vedlejší světové strany po 45° (pro popisky na kompasové pásce). */
export function cardinal8(deg: number): string {
  const d = ((deg % 360) + 360) % 360;
  return ROSE_16[formatLang][(Math.round(d / 45) % 8) * 2];
}

/** Čas v ms jako „mm:ss“ (od hodiny „h:mm:ss“). */
export function fmtClock(ms: number | null | undefined): string {
  if (!valid(ms)) return DASH;
  const total = Math.max(0, Math.floor(ms / 1000));
  const s = String(total % 60).padStart(2, '0');
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${String(m).padStart(2, '0')}:${s}`;
}

/** Datum a čas v místním formátu jazyka UI (z ISO řetězce). */
export function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return DASH;
  return d.toLocaleString(formatLang === 'cs' ? 'cs-CZ' : 'en-GB', {
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Velikost souboru: „12,4 MB“. */
export function fmtBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${fmt(bytes / 1024, 0)} kB`;
  if (bytes < 1024 * 1024 * 1024) return `${fmt(bytes / (1024 * 1024), 1)} MB`;
  return `${fmt(bytes / (1024 * 1024 * 1024), 2)} GB`;
}

/** Nejkratší rozdíl úhlů b − a v rozsahu (−180, 180]. */
export function angleDelta(a: number, b: number): number {
  let d = (b - a) % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}
