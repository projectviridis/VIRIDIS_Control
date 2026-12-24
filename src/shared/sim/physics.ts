/**
 * Fyzika ponorky v bazénu (6DOF). Deterministická, bez závislosti na Electronu/DOM → testovatelná.
 *
 * Model (tělesová soustava = soustava 3D modelu, příď −Z):
 *   (m + m_A) · a = F_tíha + F_vztlak + F_trysky + F_odpor + F_kontakty      (diagonální přidaná hmotnost)
 *   I · ω̇ = τ − ω × (I·ω)                                                  (momenty k těžišti)
 * – tíha působí v okamžitém těžišti (suchá hmotnost + voda v balastu), vztlak ve středu vztlaku;
 *   rozdíl dává vratný moment, voda přelitá na jednu stranu dává moment náklonu,
 * – odpor: ½ρC_dA·|v|v + lineární člen, zvlášť pro každou osu, vůči vodě (volitelné proudění),
 * – trysky: tah = T_max · ((střída − mrtvé pásmo)/(1 − mrtvé pásmo))², rozběh s časovou konstantou,
 * – balast: síť komor dvojité stěny z 3D modelu, voda mezi nimi teče otvory u dna (ballast.ts),
 * – kontakty: pružina + tlumič + tření mezi koulemi ponorky a trubkami / deskou / stěnami / objekty,
 * – objekty (puky): posouvají se po desce nebo dně, statické a kinetické tření, padají z desky.
 * Interní krok ≤ 2 ms (tuhé kontakty a malý moment setrvačnosti).
 */
import { BallastNetwork, buildBallastGeometry } from './ballast';
import type { Course, CourseElementId, Vec3 } from './course';
import type { SimParams } from './params';
import type { Quat } from './types';
import {
  add,
  addInPlace,
  closestOnSegment,
  cross,
  dot,
  len,
  mul,
  norm,
  qIntegrate,
  quatFromHeading,
  rotate,
  rotateInv,
  scale,
  sub,
} from './vec';

export const G = 9.80665;
export const RHO = 1000;
const MAX_SUBSTEP = 0.002;

/** Kontaktní model. */
const K_CONTACT = 2000; // N/m
const C_CONTACT = 70; // N·s/m
const MU_ROV = 0.3;
const C_TANGENT = 20; // N·s/m – horní mez „lepivého“ tření
const PUCK_MU_STATIC = 0.45;
const PUCK_MU_KINETIC = 0.3;

/** Koule, ze kterých je složená ponorka (tělesová soustava), pokrývají obálku 140 × 120 × 195 mm. */
export function rovSpheres(env: Vec3): { c: Vec3; r: number }[] {
  // menší koule v mřížce: spodek trupu je skoro plochý, velké koule by nízký objekt přejely místo tlačení
  const r = Math.min(env[0], env[1]) / 4;
  const axis = (extent: number): number[] => {
    const h = extent / 2 - r;
    const n = Math.max(1, Math.ceil((2 * h) / (1.5 * r)));
    return Array.from({ length: n + 1 }, (_, i) => -h + (2 * h * i) / n);
  };
  const out: { c: Vec3; r: number }[] = [];
  for (const x of axis(env[0])) for (const y of axis(env[1])) for (const z of axis(env[2])) out.push({ c: [x, y, z], r });
  return out;
}

// ---------------- stav ----------------

export interface PuckBody {
  pos: Vec3; // střed podstavy
  vel: Vec3;
}

export interface Contact {
  owner: CourseElementId;
  /** Velikost normálové síly [N]. */
  force: number;
}

export interface PhysicsCommand {
  /** Střída 0..1 pro motory 1..6 (0 = vypnuto; mix a failsafe řeší emulace firmwaru). */
  duty: number[];
  /** Čerpadlo balastu −1..1: + = voda dovnitř (plnění), − = ven. */
  pump: number;
}

export class RovPhysics {
  t = 0;
  pos: Vec3 = [0, 0, 0];
  /** Rychlost ve světové soustavě [m/s]. */
  vel: Vec3 = [0, 0, 0];
  q: Quat = [0, 0, 0, 1];
  /** Úhlová rychlost v tělesové soustavě [rad/s]. */
  w: Vec3 = [0, 0, 0];
  /** Těžiště vody v balastu (tělesová soustava), přepočítává se každý krok. */
  waterCg: Vec3 = [0, 0, 0];
  /** Roztočení motorů 0..1 (index = motor − 1). */
  motorLevel = [0, 0, 0, 0, 0, 0];
  pucks: PuckBody[] = [];
  /** Kontakty v posledním kroku (podle vlastníka, největší síla). */
  contacts = new Map<CourseElementId, number>();
  /** Zrychlení ve světové soustavě z posledního kroku (pro akcelerometr). */
  accel: Vec3 = [0, 0, 0];

  private ballast: BallastNetwork;
  private spheres: { c: Vec3; r: number }[];

  constructor(
    private params: SimParams,
    private course: Course,
  ) {
    this.ballast = new BallastNetwork(buildBallastGeometry(params.ballast.capacityMl));
    this.spheres = rovSpheres(params.envelope);
    this.reset();
  }

  /** Voda v balastu [ml]. Přiřazení rozdělí vodu do komor v rovnováze pro aktuální náklon. */
  get ballastMl(): number {
    return this.ballast.totalMl;
  }

  set ballastMl(ml: number) {
    const up = rotateInv(this.q, [0, 1, 0]);
    this.ballast.setTotal(ml, up);
    this.waterCg = this.ballast.cg(up);
  }

  /** Voda v jednotlivých komorách [ml] (pravobok 0..n/2−1 od přídě, pak zrcadlově levobok). */
  get ballastCells(): Float64Array {
    return this.ballast.vol;
  }

  get currentParams(): SimParams {
    return this.params;
  }

  get currentCourse(): Course {
    return this.course;
  }

  setParams(p: SimParams): void {
    const oldCap = this.params.ballast.capacityMl;
    this.params = p;
    this.spheres = rovSpheres(p.envelope);
    if (p.ballast.capacityMl !== oldCap) {
      const ml = this.ballastMl;
      this.ballast = new BallastNetwork(buildBallastGeometry(p.ballast.capacityMl));
      this.ballastMl = ml;
    }
  }

  setCourse(c: Course): void {
    this.course = c;
    this.resetPucks();
  }

  /** Postaví ponorku na start (nebo zadanou polohu) s výchozí vodou v balastu. */
  reset(pos: Vec3 = this.course.start.pos, headingDeg = this.course.start.headingDeg): void {
    this.pos = [...pos];
    this.vel = [0, 0, 0];
    this.q = quatFromHeading(headingDeg);
    this.w = [0, 0, 0];
    this.ballastMl = this.params.initialBallastMl;
    this.motorLevel = [0, 0, 0, 0, 0, 0];
    this.accel = [0, 0, 0];
    this.contacts.clear();
    this.resetPucks();
  }

  resetPucks(): void {
    this.pucks = this.course.plate.pucks.map((p) => ({ pos: [...p.base], vel: [0, 0, 0] }));
  }

  /** Normalizovaný tah motoru 0..1 (po mrtvém pásmu a kvadratické charakteristice). */
  thrustNorm(i: number): number {
    const d0 = this.params.thrustDeadband;
    const l = this.motorLevel[i] ?? 0;
    if (l <= d0) return 0;
    const x = (l - d0) / (1 - d0);
    return x * x;
  }

  /** Celková hmotnost [kg] a těžiště [m, tělesová soustava]. */
  massProps(): { m: number; cg: Vec3 } {
    const mw = this.ballastMl / 1000;
    const m = this.params.dryMass + mw;
    const cg = scale(add(scale(this.params.cgOffset, this.params.dryMass), scale(this.waterCg, mw)), 1 / m);
    return { m, cg };
  }

  /** Ponořená část objemu 0..1 podle polohy středu vůči hladině. */
  submergedFraction(): number {
    const h = this.params.envelope[1];
    return Math.max(0, Math.min(1, (h / 2 - this.pos[1]) / h));
  }

  /** Posune simulaci o dt [s] (interně po ≤ 2 ms). */
  step(dt: number, cmd: PhysicsCommand): void {
    const n = Math.max(1, Math.ceil(dt / MAX_SUBSTEP));
    const h = dt / n;
    this.contacts.clear();
    // balast jednou za krok: přelévání otvory je pomalé (sekundy), omezovač průtoku drží stabilitu
    const p = this.params;
    const up = rotateInv(this.q, [0, 1, 0]);
    const pump = (p.pumpMlPerMin / 60) * Math.max(-1, Math.min(1, cmd.pump));
    this.ballast.step(dt, up, pump, p.ballast.holeAreaMm2 * 1e-6);
    this.waterCg = this.ballast.cg(up);
    for (let i = 0; i < n; i++) this.substep(h, cmd);
  }

  private current(): Vec3 {
    const c = this.params.currentMps;
    if (c <= 0) return [0, 0, 0];
    const t = this.t;
    return [c * Math.sin(0.05 * t + 1.3) * 0.8, 0, c * Math.cos(0.037 * t) * 0.6];
  }

  private substep(dt: number, cmd: PhysicsCommand): void {
    const p = this.params;
    this.t += dt;

    // motory: mrtvé pásmo + rozběh
    const k = Math.min(1, dt / Math.max(1e-3, p.motorTauS));
    for (let i = 0; i < 6; i++) {
      const d = Math.max(0, Math.min(1, cmd.duty[i] ?? 0));
      const target = d < p.thrustDeadband ? 0 : d;
      this.motorLevel[i] += (target - this.motorLevel[i]) * k;
    }

    const { m, cg } = this.massProps();
    const f = this.submergedFraction();
    const V = p.displacedVolume;
    const F: Vec3 = [0, 0, 0]; // tělesová soustava
    const T: Vec3 = [0, 0, 0]; // moment k počátku tělesové soustavy
    const apply = (force: Vec3, at: Vec3) => {
      addInPlace(F, force);
      addInPlace(T, cross(at, force));
    };

    // tíha a vztlak
    apply(rotateInv(this.q, [0, -m * G, 0]), cg);
    apply(rotateInv(this.q, [0, RHO * V * f * G, 0]), p.cbOffset);

    // trysky
    for (const th of p.thrusters) {
      const tn = this.thrustNorm(th.motor - 1);
      if (tn > 0) apply(scale(th.dir, p.thrustMaxN * tn), th.pos);
    }

    // odpor vůči vodě
    const [X, Y, Z] = p.envelope;
    const area: Vec3 = [Y * Z, X * Z, X * Y];
    const vb = rotateInv(this.q, sub(this.vel, this.current()));
    const wet = Math.max(0.2, f);
    const drag: Vec3 = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      drag[i] = -(0.5 * RHO * p.dragCd[i] * area[i] * Math.abs(vb[i]) + p.linearDamping[i]) * vb[i] * wet;
    }
    addInPlace(F, drag);
    for (let i = 0; i < 3; i++) {
      T[i] -= (p.rotDragQuad[i] * Math.abs(this.w[i]) + p.rotDampLin[i]) * this.w[i] * wet;
    }

    // kontakty (svět) → tělesová soustava
    this.collideRov((forceW, pointW) => {
      apply(rotateInv(this.q, forceW), rotateInv(this.q, sub(pointW, this.pos)));
    });

    // translace s přidanou hmotností
    const mEff: Vec3 = [0, 1, 2].map((i) => m + p.addedMassFactor[i] * RHO * V) as Vec3;
    const ab: Vec3 = [F[0] / mEff[0], F[1] / mEff[1], F[2] / mEff[2]];
    const aw = rotate(this.q, ab);
    this.accel = aw;
    addInPlace(this.vel, aw, dt);
    addInPlace(this.pos, this.vel, dt);

    // rotace kolem těžiště
    const Tcg = sub(T, cross(cg, F));
    const ai = 1 + p.addedInertiaFactor;
    const I: Vec3 = [(m * (Y * Y + Z * Z)) / 12 * ai, (m * (X * X + Z * Z)) / 12 * ai, (m * (X * X + Y * Y)) / 12 * ai];
    const gyro = cross(this.w, mul(I, this.w));
    const wd: Vec3 = [(Tcg[0] - gyro[0]) / I[0], (Tcg[1] - gyro[1]) / I[1], (Tcg[2] - gyro[2]) / I[2]];
    addInPlace(this.w, wd, dt);
    this.q = qIntegrate(this.q, this.w, dt);

    this.stepPucks(dt);
  }

  /** Rychlost bodu tělesa ve světové soustavě. */
  private pointVel(pointW: Vec3): Vec3 {
    const rB = rotateInv(this.q, sub(pointW, this.pos));
    return add(this.vel, rotate(this.q, cross(this.w, rB)));
  }

  private contactForce(n: Vec3, depth: number, vRel: Vec3): { force: Vec3; fn: number } {
    const vn = dot(vRel, n);
    const fn = Math.max(0, K_CONTACT * depth - C_CONTACT * vn);
    const vt = sub(vRel, scale(n, vn));
    const vtl = len(vt);
    const ft = vtl > 1e-6 ? scale(norm(vt), -Math.min(MU_ROV * fn, C_TANGENT * vtl)) : ([0, 0, 0] as Vec3);
    return { force: add(scale(n, fn), ft), fn };
  }

  private note(owner: CourseElementId, fn: number): void {
    if (fn <= 0) return;
    this.contacts.set(owner, Math.max(fn, this.contacts.get(owner) ?? 0));
  }

  private collideRov(applyW: (force: Vec3, point: Vec3) => void): void {
    const c = this.course;
    const floor = -c.pool.depth;
    // hrubé předtřídění: jen trubky / objekty v dosahu obalové koule ponorky
    const reach = len(this.params.envelope) / 2 + 0.05;
    const pipes = c.pipes.filter((pp) => len(sub(this.pos, closestOnSegment(this.pos, pp.a, pp.b))) < reach + pp.r);
    const boxes = c.boxes.filter((b) => [0, 1, 2].every((i) => this.pos[i] > b.min[i] - reach && this.pos[i] < b.max[i] + reach));
    const nearPucks = this.pucks.some((pk) => len(sub(this.pos, pk.pos)) < reach + 0.1);
    const nearWall =
      this.pos[1] - reach < floor ||
      this.pos[0] < reach ||
      this.pos[2] < reach ||
      this.pos[0] > c.pool.length - reach ||
      this.pos[2] > c.pool.width - reach;
    if (pipes.length === 0 && boxes.length === 0 && !nearPucks && !nearWall) return;
    for (const s of this.spheres) {
      const cw = add(this.pos, rotate(this.q, s.c));
      const hit = (owner: CourseElementId, nrm: Vec3, depth: number) => {
        const point = sub(cw, scale(nrm, s.r));
        const { force, fn } = this.contactForce(nrm, depth, this.pointVel(point));
        applyW(force, point);
        this.note(owner, fn);
        return force;
      };

      // bazén: dno a stěny
      if (cw[1] - s.r < floor) hit('pool', [0, 1, 0], floor - (cw[1] - s.r));
      if (cw[0] - s.r < 0) hit('pool', [1, 0, 0], s.r - cw[0]);
      if (cw[0] + s.r > c.pool.length) hit('pool', [-1, 0, 0], cw[0] + s.r - c.pool.length);
      if (cw[2] - s.r < 0) hit('pool', [0, 0, 1], s.r - cw[2]);
      if (cw[2] + s.r > c.pool.width) hit('pool', [0, 0, -1], cw[2] + s.r - c.pool.width);

      // trubky
      for (const pipe of pipes) {
        const q = closestOnSegment(cw, pipe.a, pipe.b);
        const d = sub(cw, q);
        const dl = len(d);
        const pen = s.r + pipe.r - dl;
        if (pen > 0 && dl > 1e-9) hit(pipe.owner, scale(d, 1 / dl), pen);
      }

      // deska (kvádr)
      for (const box of boxes) {
        const q: Vec3 = [0, 1, 2].map((i) => Math.max(box.min[i], Math.min(box.max[i], cw[i]))) as Vec3;
        const d = sub(cw, q);
        const dl = len(d);
        if (dl > 1e-9 && dl < s.r) hit(box.owner, scale(d, 1 / dl), s.r - dl);
        else if (dl <= 1e-9) hit(box.owner, [0, 1, 0], s.r + (box.max[1] - cw[1]));
      }

      // objekty (svislé válce)
      if (nearPucks) c.plate.pucks.forEach((spec, i) => {
        const pk = this.pucks[i];
        if (!pk) return;
        const dx = cw[0] - pk.pos[0];
        const dz = cw[2] - pk.pos[2];
        const rho = Math.hypot(dx, dz);
        const k = rho > spec.radius ? spec.radius / rho : 1;
        const q: Vec3 = [pk.pos[0] + dx * k, Math.max(pk.pos[1], Math.min(pk.pos[1] + spec.height, cw[1])), pk.pos[2] + dz * k];
        const d = sub(cw, q);
        const dl = len(d);
        if (dl < s.r && dl > 1e-9) {
          const nrm = scale(d, 1 / dl);
          const point = sub(cw, scale(nrm, s.r));
          const vRel = sub(this.pointVel(point), pk.vel);
          const { force, fn } = this.contactForce(nrm, s.r - dl, vRel);
          applyW(force, point);
          this.note('puck', fn);
          addInPlace(this.puckForce(i), force, -1);
        }
      });
    }
  }

  private puckForces: Vec3[] = [];
  private puckForce(i: number): Vec3 {
    if (!this.puckForces[i]) this.puckForces[i] = [0, 0, 0];
    return this.puckForces[i];
  }

  /** Výška podložky pod bodem (deska nebo dno). */
  supportHeight(x: number, z: number): number {
    const pl = this.course.plate;
    const inside = Math.abs(x - pl.topCenter[0]) <= pl.sizeX / 2 && Math.abs(z - pl.topCenter[2]) <= pl.sizeZ / 2;
    return inside ? pl.topCenter[1] : -this.course.pool.depth;
  }

  /**
   * Objekt, který spadl vedle desky: její hrana je pro něj stěna. Bez toho by ho `supportHeight` při
   * přitlačení k desce „vyzvedla“ zpátky nahoru. Ruší se jen pohyb směrem do desky.
   */
  private blockByPlateEdge(pk: PuckBody, radius: number): void {
    const pl = this.course.plate;
    if (pk.pos[1] >= pl.topCenter[1] - 1e-3) return;
    const dx = pk.pos[0] - pl.topCenter[0];
    const dz = pk.pos[2] - pl.topCenter[2];
    // vzdálenost středu objektu od hrany desky v každé ose (záporná = uvnitř půdorysu)
    const gx = Math.abs(dx) - pl.sizeX / 2;
    const gz = Math.abs(dz) - pl.sizeZ / 2;
    if (gx >= radius || gz >= radius) return;
    if (gx > gz) {
      if (pk.vel[0] * dx < 0) pk.vel[0] = 0;
    } else if (pk.vel[2] * dz < 0) pk.vel[2] = 0;
  }

  private stepPucks(dt: number): void {
    const specs = this.course.plate.pucks;
    // puk–puk: vodorovné kruhy
    for (let i = 0; i < this.pucks.length; i++) {
      for (let j = i + 1; j < this.pucks.length; j++) {
        const a = this.pucks[i];
        const b = this.pucks[j];
        const d: Vec3 = [b.pos[0] - a.pos[0], 0, b.pos[2] - a.pos[2]];
        const dl = len(d);
        const pen = specs[i].radius + specs[j].radius - dl;
        if (pen > 0 && dl > 1e-9 && Math.abs(a.pos[1] - b.pos[1]) < specs[i].height) {
          const nrm = scale(d, 1 / dl);
          const vn = dot(sub(b.vel, a.vel), nrm);
          const fn = Math.max(0, K_CONTACT * pen - C_CONTACT * 0.3 * vn);
          addInPlace(this.puckForce(i), nrm, -fn);
          addInPlace(this.puckForce(j), nrm, fn);
        }
      }
    }

    this.pucks.forEach((pk, i) => {
      const spec = specs[i];
      const F = this.puckForce(i);
      const mVirt = spec.mass + 0.5 * RHO * spec.volume;
      const weight = (spec.mass - RHO * spec.volume) * G; // tíha ve vodě (kladná = klesá)
      const ys = this.supportHeight(pk.pos[0], pk.pos[2]);
      const onSupport = pk.pos[1] <= ys + 1e-4;

      // svisle
      if (!onSupport || F[1] > weight) {
        const vy = pk.vel[1];
        const ay = (F[1] - weight - 2 * vy * Math.abs(vy) - 0.2 * vy) / mVirt;
        pk.vel[1] += ay * dt;
        pk.pos[1] += pk.vel[1] * dt;
        if (pk.pos[1] < ys) {
          pk.pos[1] = ys;
          pk.vel[1] = 0;
        }
      } else {
        pk.pos[1] = ys;
        pk.vel[1] = 0;
      }

      // vodorovně: tření jen na podložce
      const N = pk.pos[1] <= ys + 1e-4 ? Math.max(0, weight - F[1]) : 0;
      const fh: Vec3 = [F[0], 0, F[2]];
      const vh: Vec3 = [pk.vel[0], 0, pk.vel[2]];
      const speed = len(vh);
      const waterDrag = scale(vh, -(0.5 * RHO * 1.0 * spec.radius * 2 * spec.height * speed + 0.05));
      if (speed < 1e-3 && len(fh) <= PUCK_MU_STATIC * N) {
        pk.vel[0] = 0;
        pk.vel[2] = 0;
      } else {
        const dir = speed > 1e-6 ? scale(vh, 1 / speed) : norm(fh);
        const fric = scale(dir, -PUCK_MU_KINETIC * N);
        const a = scale(add(add(fh, fric), waterDrag), 1 / mVirt);
        const nv: Vec3 = [pk.vel[0] + a[0] * dt, 0, pk.vel[2] + a[2] * dt];
        // tření nesmí obrátit směr pohybu
        if (dot(nv, vh) < 0 && len(fh) <= PUCK_MU_STATIC * N) {
          pk.vel[0] = 0;
          pk.vel[2] = 0;
        } else {
          pk.vel[0] = nv[0];
          pk.vel[2] = nv[2];
        }
      }
      this.blockByPlateEdge(pk, spec.radius);
      pk.pos[0] += pk.vel[0] * dt;
      pk.pos[2] += pk.vel[2] * dt;
      // stěny bazénu
      pk.pos[0] = Math.max(spec.radius, Math.min(this.course.pool.length - spec.radius, pk.pos[0]));
      pk.pos[2] = Math.max(spec.radius, Math.min(this.course.pool.width - spec.radius, pk.pos[2]));
      F[0] = F[1] = F[2] = 0;
    });
  }

  /** Rohy obálky ponorky ve světové soustavě (pro dok a kontrolu průjezdu). */
  envelopeCorners(): Vec3[] {
    const [X, Y, Z] = this.params.envelope;
    const out: Vec3[] = [];
    for (const x of [-X / 2, X / 2]) for (const y of [-Y / 2, Y / 2]) for (const z of [-Z / 2, Z / 2]) out.push(add(this.pos, rotate(this.q, [x, y, z])));
    return out;
  }

  /** Měrná síla v tělesové soustavě [m/s²] = co měří akcelerometr (v klidu +g nahoru). */
  specificForceBody(): Vec3 {
    return rotateInv(this.q, sub(this.accel, [0, -G, 0]));
  }
}
