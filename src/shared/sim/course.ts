/**
 * Soutěžní bazén ROBO-VEHICLE PILSEN 2027, kategorie ROV (DOCS/ROBO2027_ROV_Category_guide.pdf).
 *
 * Data přečtená z výkresů Obr. 4–13 (rozměry v mm v souřadnicích plánu u/v):
 *   u = podél hlavní trati (od startovní brány doprava), v = kolmo dolů na Obr. 4 (směrem k desce s objekty).
 *   Počátek plánu = střed startovní brány na podélné trubce.
 *
 * Co je jisté (kóty na výkresech): bazén 25 × 12,5 m, hloubka 2,2 m, rozestupy stanic 880/1790/880/880/880,
 * výšky sloupků 1030/950/1240/1240/1240/950, světlost startovní brány 615, tunel 580 × 580 × 2000,
 * deska 2000 × 1600 s cílem Ø300, dok 600 × 600 se sloupky 1260, odstupy 840/2580/640/245/2800/560.
 * Co je ODHAD (z obrázků bez kót): průměr trubek (Ø32), délka příčných patek (±470), že stanice 2–4 jsou
 * jednotlivé sloupky na ose trati (slalom), že koncová brána má horní příčku, rozměr a hmotnost objektů
 * (Ø80 × 30 mm, 180 g – „lehké“, ve vodě ~30 g), tloušťka desky (40 mm), umístění trati v soutěžní polovině bazénu.
 * Pořadatel smí každou překážku posunout o ±100 mm – viz `jitterCourse`.
 *
 * Svět: metry, osa Y nahoru, hladina y = 0, dno y = −pool.depth. Bazén x ∈ [0, 25], z ∈ [0, 12,5].
 * Přípravná zóna x < 12,5, soutěžní x ≥ 12,5. Plán → svět: x = U0 + u/1000, z = V0 + v/1000.
 * Kurz (kompas): 0° = −Z (sever), 90° = +X. Trať tedy vede na východ (90°).
 */

export type Vec3 = [number, number, number];

export interface Pool {
  length: number;
  width: number;
  depth: number;
  /** Hranice přípravné a soutěžní zóny (x). */
  zoneSplitX: number;
}

/** Brána: rovina kolmá na osu trati, průjezd otvorem mezi sloupky. */
export interface Gate {
  id: string;
  /** Střed otvoru na dně (svět). */
  floorCenter: Vec3;
  /** Normála roviny brány (vodorovná, jednotková) = kladný směr průjezdu. */
  normal: Vec3;
  /** Polovina světlosti (mezi vnitřními líci sloupků). */
  halfWidth: number;
  /** Výška otvoru nade dnem (horní příčka nebo vršek sloupků). */
  height: number;
  hasTopBar: boolean;
}

/** Slalomový sloupek na ose trati – objíždí se střídavě z obou stran. */
export interface SlalomPole {
  id: string;
  base: Vec3;
  height: number;
}

export interface Tunnel {
  /** Střed podlahy tunelu (svět). */
  floorCenter: Vec3;
  /** Osa tunelu (vodorovná, jednotková). */
  axis: Vec3;
  length: number;
  clearWidth: number;
  clearHeight: number;
}

export interface Dock {
  floorCenter: Vec3;
  /** Vnitřní světlost čtverce (mezi líci trubek). */
  clearSize: number;
  poleHeight: number;
}

export interface Puck {
  id: string;
  /** Výchozí poloha středu podstavy (svět, na horní ploše desky). */
  base: Vec3;
  radius: number;
  height: number;
  /** Hmotnost ve vzduchu [kg] a objem [m³] – určuje tíhu ve vodě. */
  mass: number;
  volume: number;
}

export interface Plate {
  /** Střed horní plochy desky (svět). */
  topCenter: Vec3;
  /** Rozměr v ose X a Z [m]. */
  sizeX: number;
  sizeZ: number;
  thickness: number;
  target: { center: Vec3; radius: number };
  pucks: Puck[];
}

/** Kolizní trubka (kapsle). */
export interface Pipe {
  a: Vec3;
  b: Vec3;
  r: number;
  /** K čemu patří – pro hlášení kontaktu („dotyk: tunel“). */
  owner: CourseElementId;
  /** Červená spojka / značka na trubce (jen vizuál). */
  marker?: boolean;
}

/** Kolizní kvádr osově zarovnaný (deska). */
export interface Box {
  min: Vec3;
  max: Vec3;
  owner: CourseElementId;
}

/** `objects` = sloupky u desky; `plate` = deska, po které se objekty posouvají; `puck` = objekt. */
export type CourseElementId = 'startGate' | 'slalom' | 'tunnel' | 'objects' | 'plate' | 'puck' | 'dock' | 'pool';

/** Dotyk se nepenalizuje: dno a stěny bazénu, deska s objekty a objekty samotné (úkol je posouvat je). */
export function isPenalized(owner: CourseElementId): boolean {
  return owner !== 'pool' && owner !== 'plate' && owner !== 'puck';
}

export interface Course {
  id: string;
  name: string;
  pool: Pool;
  start: { pos: Vec3; headingDeg: number };
  startGate: Gate;
  slalom: { entry: Gate; poles: SlalomPole[]; exit: Gate; corridorHalfWidth: number };
  tunnel: Tunnel;
  plate: Plate;
  dock: Dock;
  rules: {
    runTimeS: number;
    dockHoldS: number;
    contactPenalty: number;
    /** Přestávka mezi dvěma počítanými dotyky téže překážky [s]. */
    contactDebounceS: number;
    points: { startGate: number; slalom: number; tunnel: number; perObject: number; dock: number; compactnessMax: number };
  };
  pipes: Pipe[];
  boxes: Box[];
}

const PIPE_R = 0.016;
const POOL: Pool = { length: 25, width: 12.5, depth: 2.2, zoneSplitX: 12.5 };
const FLOOR = -POOL.depth;

// Plán → svět: obálka trati u ∈ [0, 6622], v ∈ [−470, 4160] se vystředí v soutěžní polovině.
const U0 = 18.75 - 3.311;
const V0 = 6.25 - 1.845;
const W = (u: number, v: number, y = FLOOR): Vec3 => [U0 + u / 1000, y, V0 + v / 1000];
const up = (p: Vec3, h: number): Vec3 => [p[0], p[1] + h, p[2]];

const STATIONS_U = [0, 905, 2745, 3650, 4555, 5460];
const PATCH_V = 470;
const GATE_HALF = 0.615 / 2;

function gate(id: string, u: number, heightMm: number, hasTopBar: boolean): Gate {
  return { id, floorCenter: W(u, 0), normal: [1, 0, 0], halfWidth: GATE_HALF, height: heightMm / 1000, hasTopBar };
}

function buildPipes(c: Omit<Course, 'pipes' | 'boxes'>): { pipes: Pipe[]; boxes: Box[] } {
  const pipes: Pipe[] = [];
  const add = (a: Vec3, b: Vec3, owner: CourseElementId, marker = false) => pipes.push({ a, b, r: PIPE_R, owner, marker });
  const fl = FLOOR + PIPE_R;

  // hlavní trať: podélná trubka po dně + příčné patky na každé stanici
  add(W(0, 0, fl), W(5460, 0, fl), 'slalom');
  for (const u of STATIONS_U) add(W(u, -PATCH_V, fl), W(u, PATCH_V, fl), u === 0 ? 'startGate' : 'slalom');

  // brány: dva sloupky (osa sloupku = světlost/2 + poloměr), volitelně horní příčka
  const gatePoles = (g: Gate, owner: CourseElementId) => {
    const off = g.halfWidth + PIPE_R;
    const [x, , z] = g.floorCenter;
    // normála je ±X → sloupky leží ve směru Z
    const l: Vec3 = [x, FLOOR, z - off];
    const r: Vec3 = [x, FLOOR, z + off];
    add(l, up(l, g.height), owner, true);
    add(r, up(r, g.height), owner, true);
    if (g.hasTopBar) add(up(l, g.height), up(r, g.height), owner);
  };
  gatePoles(c.startGate, 'startGate');
  gatePoles(c.slalom.entry, 'slalom');
  gatePoles(c.slalom.exit, 'slalom');
  for (const p of c.slalom.poles) add(p.base, up(p.base, p.height), 'slalom', true);

  // tunel: osa ve směru Z; 4 podélné hrany + 3 rámy (konce a střed)
  {
    const t = c.tunnel;
    const hw = t.clearWidth / 2 + PIPE_R;
    const hh = t.clearHeight + 2 * PIPE_R;
    const [cx, , cz] = t.floorCenter;
    const y0 = FLOOR + PIPE_R;
    const y1 = FLOOR + PIPE_R + hh;
    const half = t.length / 2;
    for (const [dx, y] of [[-hw, y0], [hw, y0], [-hw, y1], [hw, y1]] as const) {
      add([cx + dx, y, cz - half], [cx + dx, y, cz + half], 'tunnel');
    }
    for (const dz of [-half, 0, half]) {
      const z = cz + dz;
      add([cx - hw, y0, z], [cx + hw, y0, z], 'tunnel');
      add([cx - hw, y1, z], [cx + hw, y1, z], 'tunnel');
      add([cx - hw, y0, z], [cx - hw, y1, z], 'tunnel', true);
      add([cx + hw, y0, z], [cx + hw, y1, z], 'tunnel', true);
    }
  }

  // dok: čtverec po dně + 4 rohové sloupky
  {
    const d = c.dock;
    const h = d.clearSize / 2 + PIPE_R;
    const [cx, , cz] = d.floorCenter;
    const y = FLOOR + PIPE_R;
    const corners: Vec3[] = [
      [cx - h, y, cz - h],
      [cx + h, y, cz - h],
      [cx + h, y, cz + h],
      [cx - h, y, cz + h],
    ];
    for (let i = 0; i < 4; i++) add(corners[i], corners[(i + 1) % 4], 'dock');
    for (const p of corners) add([p[0], FLOOR, p[2]], [p[0], FLOOR + d.poleHeight, p[2]], 'dock', true);
  }

  // deska s objekty: kvádr + dva sloupky u úchytů „C“ na kratších stranách
  const p = c.plate;
  const boxes: Box[] = [
    {
      min: [p.topCenter[0] - p.sizeX / 2, FLOOR, p.topCenter[2] - p.sizeZ / 2],
      max: [p.topCenter[0] + p.sizeX / 2, p.topCenter[1], p.topCenter[2] + p.sizeZ / 2],
      owner: 'plate',
    },
  ];
  for (const sx of [-1, 1]) {
    const base: Vec3 = [p.topCenter[0] + sx * (p.sizeX / 2 - 0.08), p.topCenter[1], p.topCenter[2]];
    add(base, up(base, 1.24), 'objects', true);
  }

  return { pipes, boxes };
}

function makeCourse(): Course {
  const plateTop = W(2200, 2120, FLOOR + 0.04);
  const puck = (id: string, du: number, dv: number): Puck => ({
    id,
    base: [plateTop[0] + du / 1000, plateTop[1], plateTop[2] + dv / 1000],
    radius: 0.04,
    height: 0.03,
    mass: 0.18,
    volume: Math.PI * 0.04 * 0.04 * 0.03,
  });
  const base: Omit<Course, 'pipes' | 'boxes'> = {
    id: 'robo2027',
    name: 'ROBO-VEHICLE PILSEN 2027',
    pool: POOL,
    // startovní brána nemá horní příčku, otvor je jen do výšky sloupků (1030 mm nade dnem = 1,17 m pod hladinou)
    // ponorku někdo vloží do vody: na hladině u boční stěny (z = 0) na úrovni 1,5 m před startovní
    // bránou, přídí do bazénu (k ose trati); balast prázdný (params.initialBallastMl = 0)
    start: { pos: [U0 - 1.5, -0.06, 0.3], headingDeg: 180 },
    startGate: gate('start', 0, 1030, false),
    slalom: {
      entry: gate('slalom-in', 905, 950, false),
      poles: [2745, 3650, 4555].map((u, i) => ({ id: `pole-${i + 1}`, base: W(u, 0), height: 1.24 })),
      exit: gate('slalom-out', 5460, 950, true),
      corridorHalfWidth: 1.2,
    },
    tunnel: { floorCenter: W(6306, 2750), axis: [0, 0, 1], length: 2.0, clearWidth: 0.58, clearHeight: 0.58 },
    plate: {
      topCenter: plateTop,
      sizeX: 2.0,
      sizeZ: 1.6,
      thickness: 0.04,
      target: { center: plateTop, radius: 0.15 },
      pucks: [puck('obj-1', -250, -220), puck('obj-2', 250, -220), puck('obj-3', 0, 280)],
    },
    dock: { floorCenter: W(655, 3860), clearSize: 0.6 - 2 * PIPE_R, poleHeight: 1.26 },
    rules: {
      runTimeS: 600,
      dockHoldS: 30,
      contactPenalty: 2,
      contactDebounceS: 1,
      points: { startGate: 10, slalom: 10, tunnel: 10, perObject: 10, dock: 15, compactnessMax: 15 },
    },
  };
  return { ...base, ...buildPipes(base) };
}

export const ROBO2027: Course = makeCourse();

/** Bodování kompaktnosti podle 3.5: 15 × (500 − Dmax) / 500, zaokrouhleno na 0,1. */
export function compactnessScore(dMaxMm: number, max = 15): number {
  if (dMaxMm > 500) return 0;
  // celočíselně, ať 9,15 zaokrouhlí nahoru na 9,2 (15 · 0,61 je v plovoucí čárce 9,1499…)
  return Math.round((max * (500 - dMaxMm) * 10) / 500) / 10;
}

/**
 * Náhodně posune každou překážku v toleranci pořadatele (±100 mm vodorovně, 3.1),
 * aby šlo trénovat s rezervou. Deterministické podle `seed`.
 */
export function jitterCourse(c: Course, seed: number, maxM = 0.1): Course {
  let s = seed >>> 0 || 1;
  const rnd = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) / 0xffffffff) * 2 - 1;
  };
  const off = (): Vec3 => {
    const a = Math.PI * rnd();
    const d = maxM * Math.abs(rnd());
    return [Math.cos(a) * d, 0, Math.sin(a) * d];
  };
  const mv = (p: Vec3, o: Vec3): Vec3 => [p[0] + o[0], p[1], p[2] + o[2]];
  const main = off(); // hlavní trať je jeden svařenec – posouvá se celá
  const tun = off();
  const plt = off();
  const dck = off();
  const base: Omit<Course, 'pipes' | 'boxes'> = {
    ...c,
    startGate: { ...c.startGate, floorCenter: mv(c.startGate.floorCenter, main) },
    slalom: {
      ...c.slalom,
      entry: { ...c.slalom.entry, floorCenter: mv(c.slalom.entry.floorCenter, main) },
      exit: { ...c.slalom.exit, floorCenter: mv(c.slalom.exit.floorCenter, main) },
      poles: c.slalom.poles.map((p) => ({ ...p, base: mv(p.base, main) })),
    },
    tunnel: { ...c.tunnel, floorCenter: mv(c.tunnel.floorCenter, tun) },
    plate: {
      ...c.plate,
      topCenter: mv(c.plate.topCenter, plt),
      target: { ...c.plate.target, center: mv(c.plate.target.center, plt) },
      pucks: c.plate.pucks.map((p) => ({ ...p, base: mv(p.base, plt) })),
    },
    dock: { ...c.dock, floorCenter: mv(c.dock.floorCenter, dck) },
  };
  // podélná trubka a patky hlavní trati se v buildPipes počítají z konstant plánu – posuneme je dodatečně
  const built = buildPipes(base);
  const mainOwners = new Set<CourseElementId>(['startGate', 'slalom']);
  const pipes = built.pipes.map((p, i) =>
    mainOwners.has(p.owner) && i <= STATIONS_U.length ? { ...p, a: mv(p.a, main), b: mv(p.b, main) } : p,
  );
  return { ...base, pipes, boxes: built.boxes };
}
