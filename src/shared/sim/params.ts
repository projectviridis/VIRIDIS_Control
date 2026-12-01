/**
 * Fyzikální parametry simulované ponorky. V panelu „Fyzika“ (jen simulátor) jdou upravit;
 * jak je změřit v bazénu, popisuje DOCS/08-simulator-bazen.md.
 *
 * Známé údaje od týmu: rozměry 140 × 120 × 195 mm (š × v × d), hmotnost ~2 kg, výdrž 40 min.
 * Pohon: vodní trysky z čerpadel AD20P-1230E (BLDC, 12 V, max. 240 l/h, výstup Ø6 mm vnitřní).
 * Balast: jedno peristaltické čerpadlo ≈ 39 ml/min; nádrž = prostor mezi dvěma stěnami trupu.
 * Z 3D MODELU (scripts/ballast-from-glb.mjs): výtlak 1,97 l, střed vztlaku 6 mm pod středem obálky,
 * balast 166 ml v 48 svislých komorách po obvodu (boky, příď, záď; dno uprostřed balast nemá),
 * komory spojují otvory Ø ~2,2 mm u dna (STEP). Voda se proto při náklonu přelévá pomalu a po nárazu se pomalu vrací.
 * ODHAD: výška těžiště, plocha otvorů (decimovaný model), odpor, přidaná hmotnost.
 *
 * Tělesová soustava = soustava modelu: příď −Z, pravobok +X, nahoru +Y, počátek ve středu obálky trupu.
 */
import type { MotorId, SubmarineKind } from '../protocol';
import { BallastNetwork, buildBallastGeometry } from './ballast';
import type { Vec3 } from './course';

export interface ThrusterSpec {
  motor: MotorId;
  /** Poloha působiště tahu v tělesové soustavě [m] (střed uzlu thruster_N v GLB). */
  pos: Vec3;
  /** Směr SÍLY působící na ponorku (jednotkový vektor, tělesová soustava) = proti směru výtoku trysky. */
  dir: Vec3;
}

/**
 * Balast ve dvojité stěně: tvar komor je z 3D modelu (ballastGeometry.ts), tady jen to, co jde doladit.
 * Viz ballast.ts – síť komor spojených otvory.
 */
export interface BallastCavity {
  /** Objem všech komor [ml] (model: 166 ml; tvar se zachová, objemy se přeškálují). */
  capacityMl: number;
  /** Plocha jednoho otvoru mezi sousedními komorami [mm²] – určuje, jak rychle se voda přelévá. */
  holeAreaMm2: number;
}

export interface SimParams {
  /** Výtlak (objem obálky trupu) [m³]. */
  displacedVolume: number;
  /** Hmotnost bez vody v balastu [kg]. */
  dryMass: number;
  /** Těžiště suché ponorky vůči středu obálky [m]; záporné Y = těžiště pod středem vztlaku. */
  cgOffset: Vec3;
  /** Střed vztlaku [m]. */
  cbOffset: Vec3;
  ballast: BallastCavity;
  /** Voda v balastu na začátku [ml]. */
  initialBallastMl: number;
  /** Průtok peristaltického čerpadla při PWM 255 [ml/min]; průtok ∝ střída nad minimem. */
  pumpMlPerMin: number;
  /** Tah jedné vodní trysky při PWM 254 [N] (AD20P: ρ·Q·v ≈ 1000 · 6,7e-5 · 2,4 ≈ 0,16 N). */
  thrustMaxN: number;
  /** Střída PWM (0–1), pod kterou se BLDC čerpadlo trysky nerozběhne. */
  thrustDeadband: number;
  /** Časová konstanta rozběhu čerpadla trysky [s]. */
  motorTauS: number;
  thrusters: ThrusterSpec[];
  /** Rozměry obálky (X, Y, Z) [m] – pro odpor, kolize a kompaktnost. */
  envelope: Vec3;
  /** Součinitele odporu C_d pro osy X, Y, Z (příčně, svisle, podélně). */
  dragCd: Vec3;
  /** Lineární tlumení [N·s/m] pro osy X, Y, Z. */
  linearDamping: Vec3;
  /** Přidaná hmotnost jako násobek ρ·V pro osy X, Y, Z. */
  addedMassFactor: Vec3;
  /** Kvadratické rotační tlumení [N·m·s²] kolem X (klopení), Y (zatáčení), Z (náklon). */
  rotDragQuad: Vec3;
  /** Lineární rotační tlumení [N·m·s]. */
  rotDampLin: Vec3;
  /** Přidaný moment setrvačnosti jako násobek vlastního. */
  addedInertiaFactor: number;
  /** Proudění v bazénu: max. rychlost [m/s] (0 = klidná voda). */
  currentMps: number;
  /** Šum senzorů (1 = jako reálný hardware, 0 = ideální). */
  sensorNoise: number;
}

const RHO = 1000;
/** Výtlak z 3D modelu (trup + víko + trysky, otvory do ~2 mm uzavřeny) [m³]. */
const DISPLACED = 1.97e-3;
/**
 * Neutrální vztlak [ml vody v balastu]. Tým: skutečná V4 se začne potápět při 15–20 ml podle telemetrie;
 * telemetrie ukazuje odhad firmwaru (40 ml/min bez ohledu na PWM), skutečné vody je tedy o něco méně.
 * Při prázdném balastu mírně kladný vztlak (pravidla 2.4).
 */
export const NEUTRAL_ML = 15;
/** Střed vztlaku z 3D modelu (těžiště vnějšího objemu) [m]. */
const CB_Y = -0.006;
/** Těžiště pod středem vztlaku [m] – ODHAD, viz `cgOffset`. */
const BG = 0.005;
const CAPACITY_ML = 166;

/**
 * Podélné vyvážení: komory nejsou zepředu dozadu souměrné (u přídě je okno kamery), voda při neutrálu
 * má těžiště kus za středem. Tým ponorku vyvažuje, aby s neutrálním balastem stála rovně → suché
 * těžiště posuneme o tolik dopředu.
 */
function trimZ(): number {
  const net = new BallastNetwork(buildBallastGeometry(CAPACITY_ML));
  net.setTotal(NEUTRAL_ML, [0, 1, 0]);
  const dry = DISPLACED * RHO - NEUTRAL_ML / 1000;
  return -((NEUTRAL_ML / 1000) * net.cg([0, 1, 0])[2]) / dry;
}
const TRIM_Z = Math.round(trimZ() * 1e5) / 1e5;

const common = {
  displacedVolume: DISPLACED,
  // neutrál při 15 ml: m_suchá = ρ·V − 15 g = 1,955 kg (tým uvádí ~2 kg; s 2,00 kg a výtlakem 1,97 l
  // by klesala i s prázdným balastem – zvážit přesně)
  dryMass: DISPLACED * RHO - NEUTRAL_ML / 1000,
  // Výška těžiště (5 mm pod středem vztlaku) je ODHAD podle pozorování týmu: při plnění se nakloní
  // jen o ~1,5°; když ji překážka drží nakloněnou, voda přeteče do nižších komor a po uvolnění
  // zůstane nakloněná ještě desítky sekund (vrací se otvory Ø 2,2 mm). Volná hladina komor ubírá
  // stabilitě po délce ~4 mm – pod 4 mm by se ponorka po délce sama převážila. Změřte (DOCS/08).
  cgOffset: [0, CB_Y - BG, TRIM_Z] as Vec3,
  cbOffset: [0, CB_Y, 0] as Vec3,
  // otvor u dna každého žebra mezi komorami: v CAD (VIRIDIS V4.step) kruhový Ø ≈ 2,2 mm → 3,8 mm²
  ballast: { capacityMl: CAPACITY_ML, holeAreaMm2: 3.8 },
  // ponorka se vkládá do vody s prázdným balastem (plave na hladině), ponoří se čerpadlem
  initialBallastMl: 0,
  pumpMlPerMin: 39,
  thrustMaxN: 0.16,
  thrustDeadband: 0.35,
  motorTauS: 0.3,
  envelope: [0.14, 0.12, 0.195] as Vec3,
  dragCd: [1.1, 1.2, 0.9] as Vec3,
  linearDamping: [0.6, 0.8, 0.4] as Vec3,
  addedMassFactor: [0.6, 0.7, 0.2] as Vec3,
  rotDragQuad: [0.006, 0.006, 0.004] as Vec3,
  // klopení a náklon tlumí hlavně voda kolem trupu (ζ ≈ 0,3 vůči vratnému momentu), zatáčení méně
  rotDampLin: [0.025, 0.006, 0.025] as Vec3,
  addedInertiaFactor: 0.3,
  currentMps: 0,
  sensorNoise: 1,
} satisfies Omit<SimParams, 'thrusters'>;

/**
 * Výška působiště tahu (Y) – ODHAD. Čerpadla jsou v modelu ~12–16 mm pod středem, kam míří výtok trysek
 * nevíme. Při −16 mm a malé stabilitě by plný tah zvedl příď o ~14° a ponorka by stoupala; −8 mm dá ~5°.
 * Změřte: o kolik se při plném W zvedne příď.
 */
const TY = -0.008;

const FWD: Vec3 = [0, 0, -1];
const BACK: Vec3 = [0, 0, 1];

/**
 * Trysky podle mixu ve firmwaru (W = M1+M6, S = M2+M5, D = M1+M5, A = M2+M6):
 * M1/M6 vzadu tlačí vpřed, M2/M5 vpředu tlačí vzad. Polohy = středy uzlů v GLB.
 * V6 M3/M4 (Q/E, „diagonální“): směr NEZNÁMÝ – výchozí je boční posun (Q vlevo, E vpravo).
 */
export const DEFAULT_SIM_PARAMS: Record<SubmarineKind, SimParams> = {
  V4: {
    ...common,
    // středy uzlů z rov4.glb zprůměrované na symetrické (±35, TY, ±44,5 mm) – model se liší o ~2 mm,
    // což by jinak dávalo trvalé stáčení při jízdě rovně
    thrusters: [
      { motor: 1, pos: [-0.035, TY, 0.0445], dir: FWD },
      { motor: 6, pos: [0.035, TY, 0.0445], dir: FWD },
      { motor: 2, pos: [-0.035, TY, -0.0445], dir: BACK },
      { motor: 5, pos: [0.035, TY, -0.0445], dir: BACK },
    ],
  },
  V6: {
    ...common,
    // rov6.glb zprůměrováno: rohy (±39, TY, ±47,5 mm), prostřední (±45, TY, 0)
    thrusters: [
      { motor: 1, pos: [-0.039, TY, 0.0475], dir: FWD },
      { motor: 6, pos: [0.039, TY, 0.0475], dir: FWD },
      { motor: 2, pos: [-0.039, TY, -0.0475], dir: BACK },
      { motor: 5, pos: [0.039, TY, -0.0475], dir: BACK },
      { motor: 3, pos: [-0.045, TY, 0], dir: [-1, 0, 0] },
      { motor: 4, pos: [0.045, TY, 0], dir: [1, 0, 0] },
    ],
  },
};

/** Největší rozměr ponorky [mm] pro bodování kompaktnosti (tým: 140 × 120 × 195 mm). */
export const DMAX_MM: Record<SubmarineKind, number> = { V4: 195, V6: 195 };

/** Poloha kamery v tělesové soustavě (uzel `camera` v GLB) – odtud se kreslí palubní pohled. */
export const CAMERA_POS: Record<SubmarineKind, Vec3> = {
  V4: [0, -0.034, -0.076],
  V6: [0, -0.031, -0.078],
};
