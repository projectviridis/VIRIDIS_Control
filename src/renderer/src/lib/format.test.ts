import { afterEach, describe, expect, it } from 'vitest';
import {
  angleDelta,
  cardinal16,
  cardinal8,
  DASH,
  fmt,
  fmtAge,
  fmtDepthCode,
  fmtHeading,
  fmtSigned,
  localizeDecimal,
  MINUS,
  setFormatLang,
} from './format';

describe('formátování', () => {
  afterEach(() => setFormatLang('cs'));

  it('desetinná čárka a skutečné mínus', () => {
    expect(fmt(1.234, 1)).toBe('1,2');
    expect(fmt(-1.82, 2)).toBe(`${MINUS}1,82`);
    expect(fmt(-0.001, 1)).toBe('0,0'); // žádné „−0,0“
  });

  it('neznámá hodnota je pomlčka, nikdy 0', () => {
    expect(fmt(null)).toBe(DASH);
    expect(fmt(undefined)).toBe(DASH);
    expect(fmt(Number.NaN)).toBe(DASH);
    expect(fmtSigned(null)).toBe(DASH);
    expect(fmtAge(null)).toBe(DASH);
  });

  it('znaménko u náklonu', () => {
    expect(fmtSigned(3.4)).toBe('+3');
    expect(fmtSigned(-1.2)).toBe(`${MINUS}1`);
    expect(fmtSigned(0.2)).toBe('0');
  });

  it('kód hloubky jako na webu', () => {
    expect(fmtDepthCode(1.82)).toBe(`${MINUS}001,8 m`);
    expect(fmtDepthCode(0)).toBe(`${MINUS}000,0 m`);
    expect(fmtDepthCode(null)).toBe(`${DASH} m`);
  });

  it('kurz na 3 číslice a světová strana česky', () => {
    expect(fmtHeading(12)).toBe('012');
    expect(fmtHeading(359.7)).toBe('000');
    expect(cardinal16(12)).toBe('SSV');
    expect(cardinal16(90)).toBe('V');
    expect(cardinal16(270)).toBe('Z');
    expect(cardinal16(359)).toBe('S');
  });

  it('anglicky: desetinná tečka, světové strany N/E/S/W, mínus zůstává', () => {
    setFormatLang('en');
    expect(fmt(1.234, 1)).toBe('1.2');
    expect(fmt(-1.82, 2)).toBe(`${MINUS}1.82`);
    expect(fmt(-0.001, 1)).toBe('0.0');
    expect(fmtSigned(3.4)).toBe('+3');
    expect(fmtAge(400)).toBe('0.4 s');
    expect(fmtDepthCode(1.82)).toBe(`${MINUS}001.8 m`);
    expect(localizeDecimal('2.5')).toBe('2.5');
    expect(fmt(null)).toBe(DASH);
    expect(cardinal16(12)).toBe('NNE');
    expect(cardinal16(90)).toBe('E');
    expect(cardinal16(270)).toBe('W');
    expect(cardinal8(180)).toBe('S');
    expect(cardinal8(315)).toBe('NW');
    setFormatLang('cs');
    expect(localizeDecimal('2.5')).toBe('2,5');
    expect(cardinal8(180)).toBe('J');
    expect(cardinal8(315)).toBe('SZ');
  });

  it('nejkratší rozdíl úhlů přes 0°', () => {
    expect(angleDelta(350, 10)).toBe(20);
    expect(angleDelta(10, 350)).toBe(-20);
    expect(angleDelta(0, 180)).toBe(180);
  });
});
