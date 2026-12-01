/**
 * Vyhodnocení hodnocené jízdy podle pravidel ROBO 2027 (3.3–3.6, 4.1–4.4).
 *
 * – Startovní brána musí být první; dokud není projetá, ostatní úkoly se nepočítají.
 * – Brána / tunel je splněná, až když CELÁ ponorka projede rovinou (střed za rovinou o polovinu délky)
 *   a do otvoru vjela uvnitř světlosti.
 * – Slalom: vstupní brána → 3 sloupky střídavě z různých stran → koncová brána, v jednom směru
 *   (směr si tým volí). Vynechání nebo stejná strana dvakrát sekvenci zruší.
 * – Objekty: počítá se stav na konci jízdy (celý objekt uvnitř kruhu Ø300 na desce).
 * – Dok (holding position): celá obálka uvnitř čtverce a pod vrškem sloupků, v klidu (rychlost ≤ 2 cm/s)
 *   a ve stálé hloubce (±5 cm od začátku držení) 30 s v kuse, pak jízda končí. Pohyb odpočet vynuluje.
 * – Dotyk s prvkem trati: −2 body za incident (nový incident = po přestávce delší než debounce).
 *   Nepenalizuje se dno a stěny bazénu, deska s objekty (po ní se objekty posouvají) a objekty samotné.
 */
import { compactnessScore, isPenalized, type Course, type CourseElementId, type Gate, type Vec3 } from './course';
import type { RunEndReason, RunProgress, RunState, SimEvent } from './types';

/** Co hodnocení potřebuje vědět o ponorce (fyzika to splňuje). */
export interface ScoredBody {
  pos: Vec3;
  contacts: ReadonlyMap<CourseElementId, number>;
  pucks: { pos: Vec3 }[];
  envelopeCorners(): Vec3[];
}

/** Polovina délky ponorky – o kolik musí střed za rovinu, aby projela celá. */
const HALF_LEN = 0.1;
/** Dok: „úplně v klidu“ = rychlost středu do 2 cm/s. */
const DOCK_STILL_MPS = 0.02;
/** Dok: hloubka se smí od začátku držení změnit nejvýš o 5 cm (ODHAD – pravidla číslo neuvádějí). */
const DOCK_DEPTH_TOL = 0.05;

const emptyProgress = (course: Course): RunProgress => ({
  startGate: false,
  slalom: { entry: false, polesDone: 0, polesTotal: course.slalom.poles.length, exit: false, done: false },
  tunnel: false,
  objectsInTarget: course.plate.pucks.map(() => false),
  dockHoldS: 0,
  dock: false,
});

interface Crossing {
  /** +1 = ve směru normály / osy, −1 = proti. */
  dir: 1 | -1;
}

/** Přechod středu přes rovinu `coord = value` mezi minulou a současnou polohou. */
function crossed(prev: number, cur: number, value: number): Crossing | null {
  if (prev < value && cur >= value) return { dir: 1 };
  if (prev > value && cur <= value) return { dir: -1 };
  return null;
}

export class RunScorer {
  state: RunState;
  private prev: Vec3 | null = null;
  private t = 0;
  private lastTouch = new Map<CourseElementId, number>();
  /** Brána/tunel: vjezd v otvoru, čeká se na úplný průjezd. */
  private armed = new Map<string, 1 | -1>();
  private slalomDir: 0 | 1 | -1 = 0;
  private slalomSides: number[] = [];
  private tunnelDir: 0 | 1 | -1 = 0;
  /** Hloubka (y), ve které začalo držení v doku; null = nedrží. */
  private dockY: number | null = null;

  constructor(
    private course: Course,
    private dMaxMm: number,
  ) {
    this.state = this.initial('free');
  }

  setCourse(c: Course): void {
    this.course = c;
  }

  /** Největší rozměr ponorky [mm] pro kompaktnost (mění se s obálkou v panelu Fyzika). */
  setDMax(mm: number): void {
    this.dMaxMm = mm;
    this.recompute();
  }

  private initial(phase: RunState['phase'], jitterSeed: number | null = null): RunState {
    const compact = compactnessScore(this.dMaxMm, this.course.rules.points.compactnessMax);
    return {
      phase,
      elapsedS: 0,
      limitS: this.course.rules.runTimeS,
      progress: emptyProgress(this.course),
      contacts: 0,
      penalty: 0,
      score: compact,
      scoreBreakdown: { startGate: 0, slalom: 0, tunnel: 0, objects: 0, dock: 0, compactness: compact, penalty: 0 },
      endReason: null,
      jitterSeed,
    };
  }

  /** Připraví hodnocenou jízdu (ponorku na start postaví volající); hodiny se spustí prvním pohybem. */
  startRun(jitterSeed: number | null): SimEvent[] {
    this.state = this.initial('ready', jitterSeed);
    this.resetTracking();
    return [{ t: this.t, type: 'run', phase: 'ready' }];
  }

  /** Volná jízda bez hodnocení. */
  setFree(jitterSeed: number | null = null): SimEvent[] {
    this.state = this.initial('free', jitterSeed);
    this.resetTracking();
    return [{ t: this.t, type: 'run', phase: 'free' }];
  }

  stop(reason: RunEndReason): SimEvent[] {
    if (this.state.phase !== 'running' && this.state.phase !== 'ready') return [];
    this.state = { ...this.state, phase: 'finished', endReason: reason };
    this.recompute();
    return [{ t: this.t, type: 'run', phase: 'finished', reason }];
  }

  private resetTracking(): void {
    this.prev = null;
    this.lastTouch.clear();
    this.armed.clear();
    this.dockY = null;
    this.slalomDir = 0;
    this.slalomSides = [];
    this.tunnelDir = 0;
  }

  /** Jeden krok hodnocení. `moving` = ponorce jde nenulový příkaz (spouští hodiny). */
  update(dt: number, body: ScoredBody, moving: boolean): SimEvent[] {
    this.t += dt;
    const ev: SimEvent[] = [];
    const s = this.state;
    if (s.phase === 'free' || s.phase === 'finished') {
      this.prev = [...body.pos];
      return ev;
    }
    if (s.phase === 'ready') {
      if (!moving) {
        this.prev = [...body.pos];
        return ev;
      }
      s.phase = 'running';
      ev.push({ t: this.t, type: 'run', phase: 'running' });
    }

    s.elapsedS += dt;
    this.contactsStep(body, ev);

    const prev = this.prev ?? body.pos;
    const cur = body.pos;
    const p = s.progress;
    const c = this.course;

    // startovní brána (první povinný prvek)
    if (!p.startGate && this.gateStep('start', c.startGate, prev, cur, 1)) {
      p.startGate = true;
      ev.push({ t: this.t, type: 'progress', item: 'startGate' });
    }

    if (p.startGate) {
      this.slalomStep(prev, cur, ev);
      this.tunnelStep(prev, cur, ev);
      // objekty: aktuální stav (rozhoduje konec jízdy)
      const tgt = c.plate.target;
      p.objectsInTarget = c.plate.pucks.map((spec, i) => {
        const pk = body.pucks[i]?.pos;
        if (!pk) return false;
        const d = Math.hypot(pk[0] - tgt.center[0], pk[2] - tgt.center[2]);
        const onPlate = Math.abs(pk[1] - c.plate.topCenter[1]) < 0.005;
        const inside = onPlate && d + spec.radius <= tgt.radius;
        if (inside && !p.objectsInTarget[i]) ev.push({ t: this.t, type: 'progress', item: 'object', index: i });
        return inside;
      });
      this.dockStep(dt, body, prev, ev);
    }

    this.prev = [...cur];
    this.recompute();

    if (p.dock) ev.push(...this.stop('docked'));
    else if (s.elapsedS >= s.limitS) {
      s.elapsedS = s.limitS;
      ev.push(...this.stop('timeout'));
    }
    return ev;
  }

  private contactsStep(body: ScoredBody, ev: SimEvent[]): void {
    const deb = this.course.rules.contactDebounceS;
    for (const owner of body.contacts.keys()) {
      if (!isPenalized(owner)) continue;
      const last = this.lastTouch.get(owner);
      if (last === undefined || this.t - last > deb) {
        this.state.contacts++;
        ev.push({ t: this.t, type: 'contact', owner });
      }
      this.lastTouch.set(owner, this.t);
    }
  }

  private inGateOpening(g: Gate, p: Vec3): boolean {
    const floor = g.floorCenter[1];
    return Math.abs(p[2] - g.floorCenter[2]) < g.halfWidth && p[1] > floor && p[1] < floor + g.height;
  }

  /**
   * Brána s normálou ±X. Vrací true při dokončení průjezdu ve směru `wantDir` (0 = libovolný).
   * Vjezd se „zapíše“ při přechodu roviny v otvoru, dokončí po ujetí poloviny délky za rovinu.
   */
  private gateStep(key: string, g: Gate, prev: Vec3, cur: Vec3, wantDir: 0 | 1 | -1): 1 | -1 | false {
    const gx = g.floorCenter[0];
    const x = crossed(prev[0], cur[0], gx);
    if (x) {
      if ((wantDir === 0 || x.dir === wantDir) && this.inGateOpening(g, cur)) this.armed.set(key, x.dir);
      else this.armed.delete(key);
    }
    const armed = this.armed.get(key);
    if (armed && crossed(prev[0], cur[0], gx + armed * HALF_LEN)?.dir === armed) {
      this.armed.delete(key);
      return armed;
    }
    // couvnutí zpět přes rovinu vjezd ruší
    if (armed && Math.sign(cur[0] - gx) === -armed) this.armed.delete(key);
    return false;
  }

  private slalomStep(prev: Vec3, cur: Vec3, ev: SimEvent[]): void {
    const sl = this.course.slalom;
    const p = this.state.progress.slalom;
    if (p.done) return;
    const n = sl.poles.length;

    const startNew = (dir: 1 | -1) => {
      this.slalomDir = dir;
      this.slalomSides = [];
      p.entry = true;
      p.polesDone = 0;
      p.exit = false;
      ev.push({ t: this.t, type: 'progress', item: 'slalomEntry' });
    };
    const broken = () => {
      this.slalomDir = 0;
      this.slalomSides = [];
      p.entry = false;
      p.polesDone = 0;
    };

    // vstup: vstupní brána směrem +X, nebo koncová směrem −X (opačný průjezd)
    const inDone = this.gateStep('slalom-in', sl.entry, prev, cur, 0);
    const outDone = this.gateStep('slalom-out', sl.exit, prev, cur, 0);
    if (inDone === 1) startNew(1);
    if (outDone === -1) startNew(-1);

    // sloupky v pořadí podle směru
    if (this.slalomDir !== 0) {
      const dir = this.slalomDir;
      sl.poles.forEach((pole, idx) => {
        const x = crossed(prev[0], cur[0], pole.base[0]);
        if (!x) return;
        const expected = dir === 1 ? this.slalomSides.length : n - 1 - this.slalomSides.length;
        const dz = cur[2] - pole.base[2];
        const side = Math.sign(dz);
        const ok =
          x.dir === dir &&
          idx === expected &&
          Math.abs(dz) < sl.corridorHalfWidth &&
          side !== 0 &&
          (this.slalomSides.length === 0 || side !== this.slalomSides[this.slalomSides.length - 1]);
        if (ok) {
          this.slalomSides.push(side);
          p.polesDone = this.slalomSides.length;
          ev.push({ t: this.t, type: 'progress', item: 'slalomPole', index: idx });
        } else if (x.dir === dir) broken();
      });
    }

    // dokončení: druhou branou ve stejném směru po všech sloupcích
    const finished = (this.slalomDir === 1 && outDone === 1) || (this.slalomDir === -1 && inDone === -1);
    if (finished && this.slalomSides.length === n) {
      p.exit = true;
      p.done = true;
      ev.push({ t: this.t, type: 'progress', item: 'slalomExit' }, { t: this.t, type: 'progress', item: 'slalom' });
    } else if (finished) broken();
  }

  private tunnelStep(prev: Vec3, cur: Vec3, ev: SimEvent[]): void {
    const p = this.state.progress;
    if (p.tunnel) return;
    const tn = this.course.tunnel;
    const [tx, floor, tz] = tn.floorCenter;
    const half = tn.length / 2;
    const inSection = (q: Vec3) => Math.abs(q[0] - tx) < tn.clearWidth / 2 && q[1] > floor && q[1] < floor + tn.clearHeight;

    // vjezd: přes koncovou rovinu dovnitř a v průřezu
    const a = crossed(prev[2], cur[2], tz - half);
    const b = crossed(prev[2], cur[2], tz + half);
    if (a?.dir === 1 && inSection(cur)) this.tunnelDir = 1;
    if (b?.dir === -1 && inSection(cur)) this.tunnelDir = -1;

    if (this.tunnelDir !== 0) {
      const inside = cur[2] > tz - half && cur[2] < tz + half;
      if (inside && !inSection(cur)) this.tunnelDir = 0; // vyjel bokem / nahoru
      // couvnutí ven vjezdem
      if ((this.tunnelDir === 1 && cur[2] < tz - half) || (this.tunnelDir === -1 && cur[2] > tz + half)) this.tunnelDir = 0;
    }
    if (this.tunnelDir !== 0) {
      const exitPlane = tz + this.tunnelDir * (half + HALF_LEN);
      if (crossed(prev[2], cur[2], exitPlane)?.dir === this.tunnelDir) {
        p.tunnel = true;
        this.tunnelDir = 0;
        ev.push({ t: this.t, type: 'progress', item: 'tunnel' });
      }
    }
  }

  private dockStep(dt: number, body: ScoredBody, prev: Vec3, ev: SimEvent[]): void {
    const p = this.state.progress;
    const d = this.course.dock;
    const [dx, floor, dz] = d.floorCenter;
    const h = d.clearSize / 2;
    const cur = body.pos;
    const inside = body
      .envelopeCorners()
      .every((q) => Math.abs(q[0] - dx) < h && Math.abs(q[2] - dz) < h && q[1] < floor + d.poleHeight && q[1] > floor);
    const speed = dt > 0 ? Math.hypot(cur[0] - prev[0], cur[1] - prev[1], cur[2] - prev[2]) / dt : 0;
    const still = speed <= DOCK_STILL_MPS;
    if (!inside || !still) {
      this.dockY = null;
      p.dockHoldS = 0;
    } else if (this.dockY === null || Math.abs(cur[1] - this.dockY) > DOCK_DEPTH_TOL) {
      // začátek držení, nebo hloubka ujela → počítá se znovu od aktuální hloubky
      this.dockY = cur[1];
      p.dockHoldS = 0;
    } else {
      p.dockHoldS += dt;
    }
    p.dockInside = inside;
    if (p.dockHoldS >= this.course.rules.dockHoldS && !p.dock) {
      p.dock = true;
      ev.push({ t: this.t, type: 'progress', item: 'dock' });
    }
  }

  private recompute(): void {
    const s = this.state;
    const pts = this.course.rules.points;
    const p = s.progress;
    const objects = p.objectsInTarget.filter(Boolean).length * pts.perObject;
    const b = {
      startGate: p.startGate ? pts.startGate : 0,
      slalom: p.slalom.done ? pts.slalom : 0,
      tunnel: p.tunnel ? pts.tunnel : 0,
      objects,
      dock: p.dock ? pts.dock : 0,
      compactness: compactnessScore(this.dMaxMm, pts.compactnessMax),
      penalty: s.contacts * this.course.rules.contactPenalty,
    };
    s.penalty = b.penalty;
    s.scoreBreakdown = b;
    const raw = b.startGate + b.slalom + b.tunnel + b.objects + b.dock + b.compactness - b.penalty;
    s.score = Math.max(0, Math.round(raw * 10) / 10);
  }
}
