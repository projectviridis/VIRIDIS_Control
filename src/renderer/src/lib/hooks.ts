import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { PROFILES, attitudeFromAccel, type ControlAction, type SubmarineProfile } from '@shared/protocol';
import { computeAlarms, type Alarm } from '@shared/alarms';
import { resolveNodeMap } from '@shared/settings';
import { motorDrive, nodeGlow } from './drive';
import { crcWindowRate, useSession } from '../store/session';
import { useRecording } from '../store/recording';
import { useSettings } from '../store/settings';

/** Aktuální čas, který se obnovuje každých `periodMs` (stáří dat, alarmy). */
export function useNow(periodMs = 250): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), periodMs);
    return () => clearInterval(id);
  }, [periodMs]);
  return now;
}

/** Profil právě připojené ponorky (mimo ponor V4 jako bezpečná výchozí hodnota). */
export function useProfile(): SubmarineProfile {
  const kind = useSession((s) => s.kind);
  return PROFILES[kind ?? 'V4'];
}

/** Stisknuté akce jako Set, omezené na akce, které profil nabízí. */
export function usePressedSet(): ReadonlySet<ControlAction> {
  const pressed = useSession((s) => s.pressed);
  return useMemo(() => new Set(pressed), [pressed]);
}

export function useAttitude(): { pitchDeg: number; rollDeg: number } | null {
  const telemetry = useSession((s) => s.telemetry);
  return useMemo(() => (telemetry ? attitudeFromAccel(telemetry.accelMps2) : null), [telemetry]);
}

/** Rozměry prvku (ResizeObserver); před prvním měřením 0 × 0. */
export function useElementSize<T extends Element>(): [RefObject<T | null>, { w: number; h: number }] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const w = Math.round(r.width);
      const h = Math.round(r.height);
      setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

/** Intenzity motorů a uzlů modelu podle stisknutých kláves, PWM a přiřazení motor → uzel. */
export function useDrive() {
  const profile = useProfile();
  const pressed = usePressedSet();
  const motorPwm = useSettings((s) => s.settings.motorPwm);
  const overrides = useSettings((s) => s.settings.nodeOverrides);
  return useMemo(() => {
    const { intensity, pump } = motorDrive(profile, pressed, motorPwm);
    const nodeByMotor = resolveNodeMap(profile.kind, overrides);
    return { intensity, pump, nodeByMotor, glow: nodeGlow(nodeByMotor, intensity) };
  }, [profile, pressed, motorPwm, overrides]);
}

/** Stáří poslední platné telemetrie [ms]; před první telemetrií od začátku ponoru. */
export function useTelemetryAge(now: number): number {
  const at = useSession((s) => s.telemetryAt);
  const start = useSession((s) => s.diveStartedAt);
  return Math.max(0, now - (at ?? start));
}

export function useAlarms(): Alarm[] {
  const now = useNow(250);
  const profile = useProfile();
  const link = useSession((s) => s.link);
  const telemetry = useSession((s) => s.telemetry);
  const ext = useSession((s) => s.ext);
  const samples = useSession((s) => s.crcSamples);
  const pumpSince = useSession((s) => s.pumpSince);
  const blurUntil = useSession((s) => s.blurAlarmUntil);
  const recordingError = useRecording((s) => s.status.error);
  const age = useTelemetryAge(now);
  return useMemo(() => {
    const crc = crcWindowRate(samples, now);
    return computeAlarms({
      profile,
      linkOpen: link.open,
      linkError: link.linkError,
      telemetryAgeMs: age,
      crcErrorRate: crc.rate,
      crcSamples: crc.total,
      pumpRunMs: pumpSince ? now - pumpSince : 0,
      ext: ext ? { sensorOk: ext.sensorOk, tared: ext.tared } : null,
      telemetry: telemetry ? { bmiCalibrated: telemetry.bmiCalibrated } : null,
      blurWithKeys: now < blurUntil,
      recordingError,
    });
  }, [now, profile, link, telemetry, ext, samples, pumpSince, blurUntil, age, recordingError]);
}

/**
 * Plynule dotahuje zobrazenou hodnotu k cíli a výsledek předává callbacku (bez re-renderu Reactu).
 * První známá hodnota se převezme hned (bez rozjezdu od nuly); `null` = hodnota zatím není.
 * `angular` = úhly ve stupních, interpolace nejkratší cestou.
 */
export function useRafSmooth(
  target: number | null,
  apply: (value: number) => void,
  opts: { rate?: number; angular?: boolean } = {},
) {
  const { rate = 6, angular = false } = opts;
  const targetRef = useRef(target);
  const current = useRef<number | null>(null);
  const applyRef = useRef(apply);
  targetRef.current = target;
  applyRef.current = apply;
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const loop = (t: number) => {
      const dt = Math.min(0.1, (t - last) / 1000);
      last = t;
      const goal = targetRef.current;
      if (goal !== null) {
        if (current.current === null) current.current = goal;
        let diff = goal - current.current;
        if (angular) diff = ((((diff + 180) % 360) + 360) % 360) - 180;
        current.current += diff * (1 - Math.exp(-dt * rate));
        applyRef.current(current.current);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [rate, angular]);
}
