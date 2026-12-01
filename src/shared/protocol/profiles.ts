/**
 * Profily ponorek VIRIDIS V4 a V6.
 * Vše, čím se verze liší, je tady – zbytek aplikace se ptá profilu, ne `if (kind === 'V4')`.
 *
 * Zdroj pravdy: firmwary v kořeni repa
 *   V4 = ponorka_4x_v2.ino (1 deska, 4 MOSFETy, externí tlakoměr)
 *   V6 = ponorla_v6.ino + ponorka_motors.ino (2 desky přes I2C, 6 MOSFETů)
 */

export type SubmarineKind = 'V4' | 'V6';

/** Akce ovládání = písmena, která firmware zná (bity ve flags rámce 0xBB). */
export type ControlAction = 'w' | 's' | 'a' | 'd' | 'q' | 'e' | 'i' | 'k';

export const ALL_ACTIONS: readonly ControlAction[] = ['w', 's', 'a', 'd', 'q', 'e', 'i', 'k'];

// Popisky akcí (`action.<a>`) jsou v slovnících shared/i18n.

/**
 * Bitové pořadí flags v rámci 0xBB.
 * Od sjednocení firmwaru (prosinec 2026) je stejné pro V4 i V6.
 * POZOR: starší build ponorka_4x_v2.ino měl i/k na bitech 4/5 a q/e na 6/7.
 */
export const FLAG_BITS: Record<ControlAction, number> = {
  w: 0x01,
  s: 0x02,
  a: 0x04,
  d: 0x08,
  q: 0x10,
  e: 0x20,
  i: 0x40,
  k: 0x80,
};

/** Logická čísla motorů 1..6 (jak je zná firmware). */
export type MotorId = 1 | 2 | 3 | 4 | 5 | 6;

// Role motorů podle `buildMotorMask` ve firmwaru (shodné pro V4 i V6) jsou v slovnících shared/i18n (`motorRole.<n>`).

export interface PidValues {
  enabled: boolean;
  kp: number;
  ki: number;
  kd: number;
}

export interface SubmarineProfile {
  kind: SubmarineKind;
  displayName: string;
  thrusterCount: number;
  /** Motory, které na desce fyzicky existují. Ostatní se posílají s PWM 0. */
  activeMotors: readonly MotorId[];
  /** Akce, které má smysl nabízet pilotovi (q/e jen V6). */
  controlActions: readonly ControlAction[];
  /** Rámec 0xBF (minimum PWM čerpadla) – jen V6. */
  supportsPumpMin: boolean;
  /** Rámec 0xAA/0x02 a kalibrace 0xBC/0x02 (nulování hloubky) – jen V4. */
  supportsExternalPressure: boolean;
  /** Firmware zastaví motory, pokud tak dlouho nepřijde platný rámec 0xBB. */
  failsafeTimeoutMs: number;
  /** Minimální frekvence odesílání tak, aby interval byl hluboko pod failsafe. */
  minSendRateHz: number;
  maxSendRateHz: number;
  /** Výchozí PID ve firmwaru (když v EEPROM nic není). */
  defaultPid: PidValues;
  /** Firmware zatím napětí ani proud neměří (posílá 0). */
  reportsPower: boolean;
  model: {
    /** Název GLB souboru v resources/models (bez přípony). */
    file: 'rov4' | 'rov6';
    /**
     * Výchozí přiřazení logického motoru k uzlu v 3D modelu.
     * NEOVĚŘENO na hardwaru – uživatel ho může v aplikaci přemapovat.
     */
    thrusterNodeByMotor: Partial<Record<MotorId, string>>;
  };
}

export const PROFILES: Record<SubmarineKind, SubmarineProfile> = {
  V4: {
    kind: 'V4',
    displayName: 'VIRIDIS V4',
    thrusterCount: 4,
    activeMotors: [1, 2, 5, 6],
    controlActions: ['w', 's', 'a', 'd', 'i', 'k'],
    supportsPumpMin: false,
    supportsExternalPressure: true,
    failsafeTimeoutMs: 1000,
    minSendRateHz: 3,
    maxSendRateHz: 10,
    defaultPid: { enabled: true, kp: 80, ki: 5, kd: 20 },
    reportsPower: false,
    model: {
      file: 'rov4',
      // Z mixu ve firmwaru: W = 1+6 (tah vpřed → trysky vzadu), S = 2+5 (vpředu), D = 1+5 → 1 a 2 levobok.
      // Uzly v rov4.glb (příď −Z, pravobok +X): t1 záď-L, t2 příď-L, t3 záď-P, t4 příď-P.
      thrusterNodeByMotor: { 1: 'thruster_1', 2: 'thruster_2', 5: 'thruster_4', 6: 'thruster_3' },
    },
  },
  V6: {
    kind: 'V6',
    displayName: 'VIRIDIS V6',
    thrusterCount: 6,
    activeMotors: [1, 2, 3, 4, 5, 6],
    controlActions: ['w', 's', 'a', 'd', 'q', 'e', 'i', 'k'],
    supportsPumpMin: true,
    supportsExternalPressure: false,
    failsafeTimeoutMs: 2000,
    minSendRateHz: 2,
    maxSendRateHz: 10,
    defaultPid: { enabled: true, kp: 8, ki: 0.5, kd: 2 },
    reportsPower: false,
    model: {
      file: 'rov6',
      // Stejná logika jako V4; Q/E (3/4) jsou prostřední trysky. Uzly v rov6.glb:
      // t1 střed-L, t2 příď-L, t3 záď-L, t4 příď-P, t5 záď-P, t6 střed-P.
      thrusterNodeByMotor: {
        1: 'thruster_3',
        2: 'thruster_2',
        3: 'thruster_1',
        4: 'thruster_6',
        5: 'thruster_4',
        6: 'thruster_5',
      },
    },
  },
};

/** Složí bajt flags ze stisknutých akcí. Akce, které profil nenabízí, se ignorují. */
export function buildFlags(profile: SubmarineProfile, pressed: Iterable<ControlAction>): number {
  let flags = 0;
  for (const a of pressed) {
    if (profile.controlActions.includes(a)) flags |= FLAG_BITS[a];
  }
  return flags;
}

export type PumpDirection = 'off' | 'out' | 'in';

export interface MotorMix {
  /** Které logické motory firmware sepne (index 0 = motor 1). */
  on: boolean[];
  /** Ruční směr čerpadla (i = ven/nahoru, k = dovnitř/dolů). Při zapnutém PID řídí čerpadlo i PID. */
  pump: PumpDirection;
}

/**
 * Přesná kopie `buildMotorMask` z firmwaru – slouží jen pro zobrazení,
 * které trysky by teď měly běžet (firmware stav jednotlivých motorů neposílá).
 */
export function mixMotors(profile: SubmarineProfile, pressed: ReadonlySet<ControlAction>): MotorMix {
  const has = (a: ControlAction) => profile.controlActions.includes(a) && pressed.has(a);
  const w = has('w');
  const s = has('s');
  const a = has('a');
  const d = has('d');
  const q = has('q');
  const e = has('e');
  const fwd = w && !s;
  const rev = s && !w;
  const left = a && !d;
  const right = d && !a;

  let mask = 0;
  if (fwd) mask |= (1 << 0) | (1 << 5);
  else if (rev) mask |= (1 << 1) | (1 << 4);

  if (right) {
    mask &= ~((1 << 1) | (1 << 5));
    mask |= (1 << 0) | (1 << 4);
  } else if (left) {
    mask &= ~((1 << 0) | (1 << 4));
    mask |= (1 << 1) | (1 << 5);
  }

  if (q && !e) mask |= 1 << 2;
  else if (e && !q) mask |= 1 << 3;

  const on = [0, 1, 2, 3, 4, 5].map(
    (i) => (mask & (1 << i)) !== 0 && profile.activeMotors.includes((i + 1) as MotorId),
  );

  const i = has('i');
  const k = has('k');
  const pump: PumpDirection = i && !k ? 'out' : k && !i ? 'in' : 'off';
  return { on, pump };
}
