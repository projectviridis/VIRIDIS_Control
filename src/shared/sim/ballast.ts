/**
 * Balast ve dvojité stěně trupu jako síť komor (geometrie z 3D modelu, viz ballastGeometry.ts).
 *
 * Každá komora je úzký svislý sloupec (≈ 11 × 6 mm, ~85 mm vysoký) popsaný vodorovnými plátky.
 * Voda v komoře leží „dole“ ve směru tíhy; hladina se počítá z objemu přes plátky seřazené podle výšky.
 * Sousední komory spojuje malý otvor u dna žebra: průtok C_d · A · √(2 g Δh) (Torricelli), kde Δh je
 * rozdíl hladin nad otvorem. Proto se voda při náklonu přelévá jen pomalu a po návratu do vodorovné
 * polohy se taky jen pomalu vrací – ponorka po nárazu zůstane nějakou dobu nakloněná.
 * Vzduch z komor uniká horními průduchy (v modelu jsou) – tlak vzduchu se neřeší.
 * Čerpadlo plní komory rovnoměrně (podle plochy hladiny); kudy přesně vede hadička, z modelu nevíme.
 */
import { BALLAST_HALF_CELLS, BALLAST_HALF_LINKS, BALLAST_INLET } from './ballastGeometry';
import type { Vec3 } from './course';

const G = 9.80665;
/** Výtokový součinitel ostrohranného otvoru. */
const CD = 0.6;
/** Pod tímto rozdílem hladin [m] se Torricelli linearizuje (√ má v nule nekonečnou derivaci). */
const DH_LIN = 0.001;
/** „Plocha“ přeplněné komory [ml/m]: 0,01 ml navíc = +2 mm tlakové výšky. */
const FULL_AREA = 5;
/** Čerpadlo plní komory, jejichž hladina je do 1 mm od nejnižší. */
const PUMP_BAND = 0.001;

interface Slice {
  p: Vec3;
  ml: number;
}

export interface BallastGeometry {
  cells: Slice[][];
  links: { a: number; b: number; hole: Vec3 }[];
  /** Komora, do které ústí hadička čerpadla (null = čerpadlo plní všechny komory rovnoměrně odspodu). */
  inlet: number | null;
}

/** Celá síť (pravobok + zrcadlený levobok), objemy přeškálované na `capacityMl`. */
/**
 * Přívod z CAD (BALLAST_INLET) se zatím NEPOUŽÍVÁ: podle propojení komor, jak ho skript vyčetl, by voda
 * od přívodu na zádi zůstala v zadních komorách a ponorka by se při plnění naklonila o ~10° na záď.
 * Tým ale pozoruje, že se při plnění skoro nenaklání – spoje na zádi jsou ve skutečnosti nejspíš jiné
 * (složitá geometrie, analýza nejistá). Do vyjasnění se plní rovnoměrně odspodu (`useInlet = false`).
 */
export function buildBallastGeometry(capacityMl: number, useInlet = false): BallastGeometry {
  // celá síť = 2 × pravobok (levobok modelu se decimací trochu liší, viz BALLAST_MODEL_ML)
  const halfMl = BALLAST_HALF_CELLS.reduce((s, c) => s + c.reduce((t, x) => t + x[3], 0), 0);
  const k = capacityMl / (2 * halfMl);
  const n = BALLAST_HALF_CELLS.length;
  const half = BALLAST_HALF_CELLS.map((c) => c.map(([x, y, z, ml]) => ({ p: [x, y, z] as Vec3, ml: ml * k })));
  const cells = [...half, ...half.map((c) => c.map((s) => ({ p: [-s.p[0], s.p[1], s.p[2]] as Vec3, ml: s.ml })))];
  const links: BallastGeometry['links'] = [];
  for (const [a, b, cross, x, y, z] of BALLAST_HALF_LINKS) {
    if (cross) {
      links.push({ a, b: b + n, hole: [0, y, z] });
    } else {
      links.push({ a, b, hole: [x, y, z] });
      links.push({ a: a + n, b: b + n, hole: [-x, y, z] });
    }
  }
  const inlet = useInlet && BALLAST_INLET ? BALLAST_INLET.cell + (BALLAST_INLET.port ? n : 0) : null;
  return { cells, links, inlet };
}

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Hladina a těžiště vody v jedné komoře pro daný směr „nahoru“. */
interface CellState {
  /** Výška hladiny ve směru `up` [m]. */
  level: number;
  /** dV/dh na hladině [ml/m] (plocha hladiny). */
  area: number;
  /** Výška dna komory [m]. */
  bottom: number;
}

export class BallastNetwork {
  /** Voda v komorách [ml]. */
  readonly vol: Float64Array;
  readonly cap: Float64Array;
  private order: Int32Array[];
  private hgt: Float64Array[];
  private kC: Float64Array[];
  private kH: Float64Array[];
  private st: CellState[];

  constructor(public geom: BallastGeometry) {
    const n = geom.cells.length;
    this.vol = new Float64Array(n);
    this.cap = Float64Array.from(geom.cells.map((c) => c.reduce((s, x) => s + x.ml, 0)));
    this.order = geom.cells.map((c) => new Int32Array(c.length));
    this.hgt = geom.cells.map((c) => new Float64Array(c.length));
    this.kC = geom.cells.map((c) => new Float64Array(c.length));
    this.kH = geom.cells.map((c) => new Float64Array(c.length));
    this.st = geom.cells.map(() => ({ level: 0, area: 1, bottom: 0 }));
  }

  get capacityMl(): number {
    return this.cap.reduce((s, v) => s + v, 0);
  }

  get totalMl(): number {
    let s = 0;
    for (const v of this.vol) s += v;
    return s;
  }

  /** Seřadí plátky každé komory podle výšky ve směru `up` (tělesová soustava, jednotkový). */
  private sortFor(up: Vec3): void {
    this.geom.cells.forEach((cell, i) => {
      const h = this.hgt[i];
      const o = this.order[i];
      for (let k = 0; k < cell.length; k++) {
        h[k] = dot(cell[k].p, up);
        o[k] = k;
      }
      // plátků je ~20 a pořadí se mezi kroky skoro nemění → vkládací řazení je rychlé
      for (let a = 1; a < o.length; a++) {
        const v = o[a];
        let b = a - 1;
        while (b >= 0 && h[o[b]] > h[v]) {
          o[b + 1] = o[b];
          b--;
        }
        o[b + 1] = v;
      }
      const C = this.kC[i];
      const H = this.kH[i];
      let cum = 0;
      for (let k = 0; k < o.length; k++) {
        const ml = cell[o[k]].ml;
        C[k] = cum + ml / 2;
        H[k] = h[o[k]];
        cum += ml;
      }
    });
  }

  /**
   * Uzly křivky objem → hladina: střed plátku k (po seřazení podle výšky) leží ve výšce H_k
   * a pod ním je C_k = (plné plátky pod ním) + půlka jeho objemu. Mezi uzly lineárně, pod prvním
   * uzlem s plochou prvního plátku (dno), nad posledním prodloužením posledního úseku.
   */
  private knots(i: number): { C: Float64Array; H: Float64Array } {
    return { C: this.kC[i], H: this.kH[i] };
  }

  /** Sklon úseku k-1 → k [ml/m]; svislé úseky (stejná výška) nesmí dát nekonečnou plochu. */
  private static seg(C: Float64Array, H: Float64Array, k: number): number {
    return (C[k] - C[k - 1]) / Math.max(1e-5, H[k] - H[k - 1]);
  }

  private static firstArea(C: Float64Array, H: Float64Array): number {
    const dh0 = H.length > 1 ? Math.max(1e-4, (H[1] - H[0]) / 2) : 0.002;
    return C[0] / dh0;
  }

  /**
   * Hladina z objemu (po částech lineární mezi uzly, viz `knots`). Plná komora přenáší tlak:
   * nad kapacitou „hladina“ (tlaková výška) prudce roste s malou plochou `FULL_AREA`, takže voda
   * přes plnou zatopenou komoru protéká dál (jinak by malá plná komora ucpala cestu).
   */
  private levelOf(i: number, v: number): CellState {
    const cap = this.cap[i];
    if (v > cap) {
      const top = this.levelOf(i, cap);
      return { level: top.level + (v - cap) / FULL_AREA, area: FULL_AREA, bottom: top.bottom };
    }
    const { C, H } = this.knots(i);
    const m = C.length;
    if (v <= C[0] || m === 1) {
      const area = Math.max(1e-3, BallastNetwork.firstArea(C, H));
      return { level: H[0] - (C[0] - v) / area, area, bottom: H[0] - C[0] / area };
    }
    let k = 1;
    while (k < m - 1 && v > C[k]) k++;
    const area = Math.max(1e-3, BallastNetwork.seg(C, H, k));
    return { level: H[k - 1] + (v - C[k - 1]) / area, area, bottom: H[0] - C[0] / Math.max(1e-3, BallastNetwork.firstArea(C, H)) };
  }

  /** Objem pod hladinou `level` v komoře – přesná inverze `levelOf`. */
  private volumeBelow(i: number, level: number): number {
    const { C, H } = this.knots(i);
    const m = C.length;
    let v: number;
    if (level <= H[0] || m === 1) {
      v = C[0] - (H[0] - level) * BallastNetwork.firstArea(C, H);
    } else {
      let k = 1;
      while (k < m - 1 && level > H[k]) k++;
      v = C[k - 1] + (level - H[k - 1]) * BallastNetwork.seg(C, H, k);
    }
    return Math.max(0, Math.min(v, this.cap[i]));
  }

  /** Rozdělí `ml` vody do komor ve statické rovnováze (společná hladina) pro směr `up`. */
  setTotal(ml: number, up: Vec3): void {
    const total = Math.max(0, Math.min(ml, this.capacityMl));
    this.sortFor(up);
    if (total <= 0) {
      this.vol.fill(0);
      return;
    }
    let lo = -0.2;
    let hi = 0.2;
    for (let it = 0; it < 50; it++) {
      const m = (lo + hi) / 2;
      let v = 0;
      for (let i = 0; i < this.vol.length; i++) v += this.volumeBelow(i, m);
      if (v < total) lo = m;
      else hi = m;
    }
    let sum = 0;
    for (let i = 0; i < this.vol.length; i++) sum += this.vol[i] = this.volumeBelow(i, hi);
    // dorovnat zaokrouhlení bisekce poměrně
    if (sum > 0) for (let i = 0; i < this.vol.length; i++) this.vol[i] = Math.min(this.cap[i], (this.vol[i] * total) / sum);
  }

  /**
   * Krok: čerpadlo (+ = plnění) a přelévání otvory mezi komorami.
   * @param up směr nahoru v tělesové soustavě (jednotkový)
   * @param pumpMlPerS průtok čerpadla [ml/s]
   * @param holeAreaM2 plocha jednoho otvoru mezi komorami [m²]
   */
  step(dt: number, up: Vec3, pumpMlPerS: number, holeAreaM2: number): void {
    const n = this.vol.length;
    this.sortFor(up);
    for (let i = 0; i < n; i++) this.st[i] = this.levelOf(i, this.vol[i]);

    // čerpadlo: přes přívod (jedna komora; do sousedních voda teče otvory, plná komora tlačí dál),
    // vypouštění jen z ní – když je prázdná, čerpadlo saje vzduch. Bez přívodu rovnoměrně odspodu.
    const dv = pumpMlPerS * dt;
    const inlet = this.geom.inlet;
    if (inlet !== null && dv !== 0) {
      this.vol[inlet] = Math.max(0, this.vol[inlet] + dv);
      // přeplnění celé nádrže: čerpadlo už nic nedostane dovnitř
      const over = this.totalMl - this.capacityMl;
      if (over > 0) this.vol[inlet] = Math.max(0, this.vol[inlet] - over);
    } else if (dv > 0) {
      let minLevel = Infinity;
      for (let i = 0; i < n; i++) if (this.vol[i] < this.cap[i]) minLevel = Math.min(minLevel, this.st[i].level);
      const take = (i: number) => this.vol[i] < this.cap[i] && this.st[i].level <= minLevel + PUMP_BAND;
      let wsum = 0;
      for (let i = 0; i < n; i++) if (take(i)) wsum += this.st[i].area;
      if (wsum > 0)
        for (let i = 0; i < n; i++) {
          if (!take(i)) continue;
          this.vol[i] = Math.min(this.cap[i], this.vol[i] + (dv * this.st[i].area) / wsum);
        }
    } else if (dv < 0) {
      const total = this.totalMl;
      if (total > 0) {
        const k = Math.max(0, 1 + dv / total);
        for (let i = 0; i < n; i++) this.vol[i] *= k;
      }
    }

    // přelévání
    for (const { a, b, hole } of this.geom.links) {
      const hh = dot(hole, up);
      const A = this.st[a];
      const B = this.st[b];
      const la = this.vol[a] > 1e-9 ? Math.max(A.level, hh) : hh;
      const lb = this.vol[b] > 1e-9 ? Math.max(B.level, hh) : hh;
      const d = la - lb;
      if (d === 0) continue;
      const ad = Math.abs(d);
      const v = ad > DH_LIN ? Math.sqrt(2 * G * ad) : Math.sqrt(2 * G * DH_LIN) * (ad / DH_LIN);
      let q = CD * holeAreaM2 * v * 1e6 * dt; // ml
      // nepřestřelit vyrovnání hladin a nebrat víc, než v dárci je / než se vejde
      const eq = (ad * A.area * B.area) / (A.area + B.area);
      const from = d > 0 ? a : b;
      const to = d > 0 ? b : a;
      q = Math.min(q, 0.5 * eq, this.vol[from]);
      if (q <= 0) continue;
      this.vol[from] -= q;
      this.vol[to] += q;
    }
  }

  /** Těžiště vody (tělesová soustava) pro směr `up`; volá se po `step` (používá jeho řazení). */
  cg(up: Vec3, sorted = true): Vec3 {
    if (!sorted) this.sortFor(up);
    const out: Vec3 = [0, 0, 0];
    let tot = 0;
    this.geom.cells.forEach((cell, i) => {
      let left = this.vol[i];
      const o = this.order[i];
      for (let k = 0; k < o.length && left > 1e-12; k++) {
        const s = cell[o[k]];
        const m = Math.min(left, s.ml);
        out[0] += s.p[0] * m;
        out[1] += s.p[1] * m;
        out[2] += s.p[2] * m;
        tot += m;
        left -= m;
      }
    });
    return tot > 0 ? [out[0] / tot, out[1] / tot, out[2] / tot] : [0, 0, 0];
  }
}
