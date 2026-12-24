/**
 * 3D soutěžní bazén jako pozadí obrazovky PONOR v simulátoru. Výchozí pohled je z kamery ponorky
 * (to uvidí pilot na soutěži), HUD je přes něj. Další pohledy: za ponorkou a shora (klávesa C).
 */
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Euler,
  FogExp2,
  Matrix4,
  MeshLambertMaterial,
  Quaternion,
  Vector3,
  type Group,
  type InstancedMesh,
  type Mesh,
  type PerspectiveCamera,
  type Points,
} from 'three';
import { PROFILES } from '@shared/protocol';
import { resolveNodeMap } from '@shared/settings';
import { ROBO2027, type Course, type Vec3 } from '@shared/sim/course';
import { CAMERA_POS } from '@shared/sim/params';
import { courseFor } from '../../lib/simCourse';
import { instantiateRov, SIGNAL, SKY, useRovAsset, type RovAsset } from '../../lib/rovModel';
import { useSession } from '../../store/session';
import { useSettings } from '../../store/settings';
import { simBuffer, useSim } from '../../store/sim';
import { Environment } from '../twin/Rov3D';
import {
  FOG_DENSITY,
  makeCausticField,
  addCaustics,
  makeParticleMaterial,
  makeSurfaceMaterial,
  makeTileTexture,
  TILE_TEXTURE_M,
  WATER_COLOR,
} from './poolMaterials';

const POOL = ROBO2027.pool;
const FLOOR_Y = -POOL.depth;
const DEG = Math.PI / 180;
const WHITE = '#eef2f0';
const RED = '#d4252f';

// ---------------------------------------------------------------------------------------------
// sdílená (mutable) pozice ponorky pro daný snímek: počítá ji `FrameDriver`, čtou ostatní
// ---------------------------------------------------------------------------------------------

const pose = {
  pos: new Vector3(...ROBO2027.start.pos),
  quat: new Quaternion(),
  pucks: ROBO2027.plate.pucks.map((p) => new Vector3(...p.base)),
  puckQuats: ROBO2027.plate.pucks.map(() => new Quaternion()),
  has: false,
};
const qa = new Quaternion();
const qb = new Quaternion();

function samplePose(now: number): void {
  const { prev, next, prevAt, nextAt } = simBuffer;
  if (!next) {
    pose.has = false;
    return;
  }
  pose.has = true;
  // zobrazuje se o jeden interval pozadu: mezi předposledním a posledním stavem
  const a = prev && prev !== next ? Math.min(1, Math.max(0, (now - nextAt) / Math.max(16, nextAt - prevAt))) : 1;
  const from = prev ?? next;
  pose.pos.set(
    from.rov.pos[0] + (next.rov.pos[0] - from.rov.pos[0]) * a,
    from.rov.pos[1] + (next.rov.pos[1] - from.rov.pos[1]) * a,
    from.rov.pos[2] + (next.rov.pos[2] - from.rov.pos[2]) * a,
  );
  qa.set(...from.rov.quat);
  qb.set(...next.rov.quat);
  pose.quat.slerpQuaternions(qa, qb, a);
  for (let i = 0; i < pose.pucks.length; i++) {
    const p1 = next.pucks[i];
    if (!p1) continue;
    const p0 = from.pucks[i] ?? p1;
    pose.pucks[i].set(p0.pos[0] + (p1.pos[0] - p0.pos[0]) * a, p0.pos[1] + (p1.pos[1] - p0.pos[1]) * a, p0.pos[2] + (p1.pos[2] - p0.pos[2]) * a);
    pose.puckQuats[i].set(...p1.quat);
  }
}

/** Před vším ostatním (záporná priorita nevypíná automatické vykreslování). */
function FrameDriver() {
  useFrame(() => samplePose(performance.now()), -10);
  return null;
}

// ---------------------------------------------------------------------------------------------
// bazén
// ---------------------------------------------------------------------------------------------

function Instances({ matrices, children }: { matrices: Matrix4[]; children: ReactNode }) {
  const ref = useRef<InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    matrices.forEach((mat, i) => m.setMatrixAt(i, mat));
    m.instanceMatrix.needsUpdate = true;
  }, [matrices]);
  return (
    <instancedMesh key={matrices.length} ref={ref} args={[undefined, undefined, matrices.length]} frustumCulled={false}>
      {children}
    </instancedMesh>
  );
}

const flatQuat = new Quaternion().setFromEuler(new Euler(-Math.PI / 2, 0, 0));

function PoolShell() {
  const gl = useThree((s) => s.gl);
  const surface = useRef<Mesh>(null);
  const topOverlay = useRef<Mesh>(null);
  const field = useMemo(() => makeCausticField(), []);
  const surfaceMat = useMemo(() => makeSurfaceMaterial(field.texture), [field]);
  const tiles = useMemo(() => {
    const base = makeTileTexture(Math.min(8, gl.capabilities.getMaxAnisotropy()));
    const make = (rx: number, ry: number) => {
      const t = base.clone();
      t.repeat.set(rx / TILE_TEXTURE_M, ry / TILE_TEXTURE_M);
      t.needsUpdate = true;
      return t;
    };
    return {
      floor: make(POOL.length, POOL.width),
      long: make(POOL.length, POOL.depth),
      short: make(POOL.width, POOL.depth),
      dispose: () => base.dispose(),
    };
  }, [gl]);
  const { floorMat, causticStrength } = useMemo(() => {
    const mat = new MeshLambertMaterial({ map: tiles.floor });
    return { floorMat: mat, causticStrength: addCaustics(mat, field.texture) };
  }, [tiles, field]);
  useEffect(
    () => () => {
      field.dispose();
      floorMat.dispose();
      surfaceMat.dispose();
      tiles.floor.dispose();
      tiles.long.dispose();
      tiles.short.dispose();
      tiles.dispose();
    },
    [field, floorMat, surfaceMat, tiles],
  );

  // dráhové čáry: 5 drah po 2,5 m (tmavě modré, podél bazénu) a příčky „T“ u obou konců
  const lanes = useMemo(() => {
    const mats: Matrix4[] = [];
    const add = (x: number, z: number, sx: number, sz: number) =>
      mats.push(new Matrix4().compose(new Vector3(x, FLOOR_Y + 0.003, z), flatQuat, new Vector3(sx, sz, 1)));
    for (let k = 0; k < 5; k++) {
      const z = 1.25 + 2.5 * k;
      add(POOL.length / 2, z, POOL.length - 2.4, 0.22);
      add(1.2, z, 0.22, 1.1);
      add(POOL.length - 1.2, z, 0.22, 1.1);
    }
    return mats;
  }, []);

  // lano na rozhraní přípravné a soutěžní zóny (x = 12,5): červenobílé plováky na hladině
  const floats = useMemo(() => {
    const red: Matrix4[] = [];
    const white: Matrix4[] = [];
    const q = new Quaternion().setFromEuler(new Euler(Math.PI / 2, 0, 0));
    const n = 50;
    for (let i = 0; i < n; i++) {
      const m = new Matrix4().compose(new Vector3(POOL.zoneSplitX, -0.045, ((i + 0.5) * POOL.width) / n), q, new Vector3(1, 1, 1));
      (i % 2 ? red : white).push(m);
    }
    return { red, white };
  }, []);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    field.update(state.gl, t * 0.5);
    surfaceMat.uniforms.uTime.value = t;
    const v = useSim.getState().view;
    if (surface.current) surface.current.visible = v !== 'top';
    if (topOverlay.current) topOverlay.current.visible = v === 'top';
    causticStrength.value = v === 'top' ? 0.26 : 0.4;
  });

  const cx = POOL.length / 2;
  const cz = POOL.width / 2;
  return (
    <group>
      {/* dno */}
      <mesh position={[cx, FLOOR_Y, cz]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[POOL.length, POOL.width]} />
        <primitive object={floorMat} attach="material" />
      </mesh>
      {/* stěny (dovnitř) */}
      <mesh position={[cx, FLOOR_Y / 2, 0]}>
        <planeGeometry args={[POOL.length, POOL.depth]} />
        <meshLambertMaterial map={tiles.long} />
      </mesh>
      <mesh position={[cx, FLOOR_Y / 2, POOL.width]} rotation={[0, Math.PI, 0]}>
        <planeGeometry args={[POOL.length, POOL.depth]} />
        <meshLambertMaterial map={tiles.long} />
      </mesh>
      <mesh position={[0, FLOOR_Y / 2, cz]} rotation={[0, Math.PI / 2, 0]}>
        <planeGeometry args={[POOL.width, POOL.depth]} />
        <meshLambertMaterial map={tiles.short} />
      </mesh>
      <mesh position={[POOL.length, FLOOR_Y / 2, cz]} rotation={[0, -Math.PI / 2, 0]}>
        <planeGeometry args={[POOL.width, POOL.depth]} />
        <meshLambertMaterial map={tiles.short} />
      </mesh>
      {/* dráhové čáry */}
      <Instances matrices={lanes}>
        <planeGeometry args={[1, 1]} />
        <meshLambertMaterial color="#173a78" />
      </Instances>
      {/* hladina zespodu */}
      <mesh ref={surface} position={[cx, 0, cz]} rotation={[Math.PI / 2, 0, 0]}>
        <planeGeometry args={[POOL.length, POOL.width]} />
        <primitive object={surfaceMat} attach="material" />
      </mesh>
      {/* hladina shora (pohled shora): jen lehký závoj, ať je vidět na dno */}
      <mesh ref={topOverlay} position={[cx, 0, cz]} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
        <planeGeometry args={[POOL.length, POOL.width]} />
        <meshBasicMaterial color="#3fb8b8" transparent opacity={0.2} depthWrite={false} fog={false} />
      </mesh>
      {/* lano mezi zónami */}
      <mesh position={[POOL.zoneSplitX, -0.045, cz]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.006, 0.006, POOL.width, 6]} />
        <meshBasicMaterial color="#1b2430" />
      </mesh>
      <Instances matrices={floats.red}>
        <cylinderGeometry args={[0.045, 0.045, 0.2, 10]} />
        <meshLambertMaterial color={RED} />
      </Instances>
      <Instances matrices={floats.white}>
        <cylinderGeometry args={[0.045, 0.045, 0.2, 10]} />
        <meshLambertMaterial color={WHITE} />
      </Instances>
    </group>
  );
}

// ---------------------------------------------------------------------------------------------
// trať
// ---------------------------------------------------------------------------------------------

const Y_AXIS = new Vector3(0, 1, 0);

/** Matice válce o jednotkovém poloměru/výšce mezi dvěma body (střed + natočení + měřítko). */
function segmentMatrix(a: Vec3, b: Vec3, radius: number, length?: number, centerT?: number): Matrix4 {
  const va = new Vector3(...a);
  const dir = new Vector3(...b).sub(va);
  const len = dir.length();
  dir.divideScalar(len || 1);
  const center = va.clone().addScaledVector(dir, centerT ?? len / 2);
  const q = new Quaternion().setFromUnitVectors(Y_AXIS, dir);
  return new Matrix4().compose(center, q, new Vector3(radius, length ?? len, radius));
}

/** Bílé trubky + červené spojky na koncích a červené pásy na značených trubkách (jako na výkresech pravidel). */
function buildPipeInstances(course: Course): { white: Matrix4[]; red: Matrix4[] } {
  const white: Matrix4[] = [];
  const red: Matrix4[] = [];
  for (const p of course.pipes) {
    white.push(segmentMatrix(p.a, p.b, p.r));
    const len = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1], p.b[2] - p.a[2]);
    const sleeve = 0.05;
    red.push(segmentMatrix(p.a, p.b, p.r * 1.3, sleeve, sleeve / 2));
    red.push(segmentMatrix(p.a, p.b, p.r * 1.3, sleeve, len - sleeve / 2));
    if (p.marker && len > 0.35) {
      red.push(segmentMatrix(p.a, p.b, p.r * 1.12, 0.09, len - 0.15));
      if (len > 0.8) red.push(segmentMatrix(p.a, p.b, p.r * 1.12, 0.09, len * 0.5));
    }
  }
  return { white, red };
}

function CourseMeshes({ course }: { course: Course }) {
  const pipes = useMemo(() => buildPipeInstances(course), [course]);
  const { plate } = course;
  const hooks = useMemo(() => [-1, 1] as const, []);
  const pucksRef = useRef<Group>(null);
  const dock = course.dock;

  useFrame(() => {
    const g = pucksRef.current;
    if (!g) return;
    g.children.forEach((m, i) => {
      if (!pose.pucks[i]) return;
      m.position.copy(pose.pucks[i]);
      m.quaternion.copy(pose.puckQuats[i]);
      // pozice puku = střed podstavy; válec se kreslí kolem středu
      m.translateY(plate.pucks[i].height / 2);
    });
  });

  return (
    <group>
      <Instances matrices={pipes.white}>
        <cylinderGeometry args={[1, 1, 1, 12]} />
        <meshLambertMaterial color={WHITE} />
      </Instances>
      <Instances matrices={pipes.red}>
        <cylinderGeometry args={[1, 1, 1, 12]} />
        <meshLambertMaterial color={RED} />
      </Instances>

      {/* deska s cílem Ø300 a úchyty „C“ na kratších stranách */}
      <mesh position={[plate.topCenter[0], plate.topCenter[1] - plate.thickness / 2, plate.topCenter[2]]}>
        <boxGeometry args={[plate.sizeX, plate.thickness, plate.sizeZ]} />
        <meshLambertMaterial color="#e4eaea" />
      </mesh>
      <mesh position={[plate.target.center[0], plate.topCenter[1] + 0.002, plate.target.center[2]]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[plate.target.radius - 0.012, plate.target.radius, 64]} />
        <meshBasicMaterial color={RED} />
      </mesh>
      {hooks.map((sx) => (
        <group key={sx} position={[plate.topCenter[0] + sx * (plate.sizeX / 2 - 0.02), plate.topCenter[1] + 0.012, plate.topCenter[2]]} rotation={[0, (sx * -Math.PI) / 2, 0]}>
          <mesh rotation={[-Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.09, 0.012, 8, 24, Math.PI]} />
            <meshLambertMaterial color={RED} />
          </mesh>
        </group>
      ))}

      {/* objekty (černé válečky) */}
      <group ref={pucksRef}>
        {plate.pucks.map((p) => (
          <mesh key={p.id}>
            <cylinderGeometry args={[p.radius, p.radius, p.height, 28]} />
            <meshLambertMaterial color="#14171a" />
          </mesh>
        ))}
      </group>

      {/* dok: průhledná výplň na dně, ať je vidět cíl 30 s */}
      <mesh position={[dock.floorCenter[0], FLOOR_Y + 0.006, dock.floorCenter[2]]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[dock.clearSize, dock.clearSize]} />
        <meshBasicMaterial color="#e03c3c" transparent opacity={0.16} depthWrite={false} />
      </mesh>
    </group>
  );
}

function CourseScene() {
  const seed = useSim((s) => s.state?.courseSeed ?? null);
  const course = courseFor(seed);
  return <CourseMeshes course={course} />;
}

// ---------------------------------------------------------------------------------------------
// ponorka
// ---------------------------------------------------------------------------------------------

function RovActor({ asset, kind }: { asset: RovAsset; kind: 'V4' | 'V6' }) {
  const overrides = useSettings((s) => s.settings.nodeOverrides);
  const nodeByMotor = useMemo(() => resolveNodeMap(kind, overrides), [kind, overrides]);
  const inst = useMemo(() => instantiateRov(asset), [asset]);
  useEffect(() => () => inst.dispose(), [inst]);
  const group = useRef<Group>(null);
  const levels = useRef<Record<string, number>>({});
  const ballast = useRef(0);

  useFrame((_, rawDt) => {
    const g = group.current;
    if (!g) return;
    const dt = Math.min(rawDt, 0.1);
    const next = simBuffer.next;
    g.visible = pose.has && useSim.getState().view !== 'onboard';
    g.position.copy(pose.pos);
    g.quaternion.copy(pose.quat);
    if (!g.visible) return;

    const k = Math.min(1, dt * 12);
    const target: Record<string, number> = {};
    for (const [motor, node] of Object.entries(nodeByMotor)) if (node) target[node] = next?.thrust[Number(motor) - 1] ?? 0;
    for (const [node, mats] of Object.entries(inst.thrusterMats)) {
      const cur = levels.current[node] ?? 0;
      const lvl = cur + ((target[node] ?? 0) - cur) * k;
      levels.current[node] = lvl;
      for (const m of mats) {
        const base = inst.baseColors.get(m);
        if (base) m.color.copy(base).lerp(SIGNAL, Math.min(1, lvl * 0.9));
        m.emissiveIntensity = lvl * 0.55;
      }
    }
    const pump = next?.pumping ?? 'off';
    ballast.current += ((pump === 'off' ? 0 : 1) - ballast.current) * k;
    const pumpColor = pump === 'in' ? SKY : SIGNAL;
    for (const m of inst.ballastMats) {
      const base = inst.baseColors.get(m);
      if (base) m.color.copy(base).lerp(pumpColor, ballast.current * 0.85);
      m.emissive.copy(pumpColor);
      m.emissiveIntensity = ballast.current * 0.45;
    }
  });

  return (
    <group ref={group} visible={false}>
      <primitive object={inst.root} />
    </group>
  );
}

function Rov({ kind }: { kind: 'V4' | 'V6' }) {
  const state = useRovAsset(PROFILES[kind].model.file, 'full');
  if (state.status !== 'ready') return null;
  return <RovActor asset={state.asset} kind={kind} />;
}

/** Značka polohy v pohledu shora (ponorka má 14 cm, na obrazovce by zanikla). */
function TopMarker() {
  const ref = useRef<Group>(null);
  useFrame(() => {
    const g = ref.current;
    if (!g) return;
    g.visible = pose.has && useSim.getState().view === 'top';
    g.position.set(pose.pos.x, pose.pos.y, pose.pos.z);
    // pouze kurz (rotace kolem svislé osy) z předku ponorky
    const f = new Vector3(0, 0, -1).applyQuaternion(pose.quat);
    g.rotation.set(0, Math.atan2(-f.x, -f.z), 0);
  });
  return (
    <group ref={ref} visible={false} renderOrder={20}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={20}>
        <ringGeometry args={[0.2, 0.235, 40]} />
        <meshBasicMaterial color="#4bff9a" depthTest={false} transparent fog={false} />
      </mesh>
      <mesh position={[0, 0, -0.32]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={20}>
        {/* první vrchol trojúhelníku musí mířit k přídi (−Z), výchozí je +X */}
        <circleGeometry args={[0.1, 3, Math.PI / 2]} />
        <meshBasicMaterial color="#4bff9a" depthTest={false} transparent fog={false} />
      </mesh>
    </group>
  );
}

/** Stopa ponorky na hladině vody (v pohledu zpoza a shora). */
function TrailLine() {
  const trail = useSim((s) => s.trail);
  const view = useSim((s) => s.view);
  const points = useMemo(() => trail.map((p) => new Vector3(p[0], Math.min(p[1], -0.1), p[2])), [trail]);
  if (view === 'onboard' || points.length < 2) return null;
  return <Line points={points} color="#4bff9a" lineWidth={2} transparent opacity={0.75} depthTest={false} renderOrder={15} />;
}

/** Zákal kolem kamery. */
function Particles() {
  const ref = useRef<Points>(null);
  const mat = useMemo(() => makeParticleMaterial(), []);
  const geo = useMemo(() => {
    const n = 420;
    const seed = new Float32Array(n * 3);
    const size = new Float32Array(n);
    let s = 12345;
    const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 0xffffffff;
    for (let i = 0; i < n; i++) {
      seed[i * 3] = rnd();
      seed[i * 3 + 1] = rnd();
      seed[i * 3 + 2] = rnd();
      size[i] = 0.004 + rnd() * 0.008;
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('aSeed', new BufferAttribute(seed, 3));
    g.setAttribute('aSize', new BufferAttribute(size, 1));
    return g;
  }, []);
  useEffect(
    () => () => {
      mat.dispose();
      geo.dispose();
    },
    [mat, geo],
  );
  useFrame((state) => {
    const cam = mat.uniforms.uCam.value as number[];
    cam[0] = state.camera.position.x;
    cam[1] = state.camera.position.y;
    cam[2] = state.camera.position.z;
    mat.uniforms.uScale.value = state.size.height * 0.9;
    if (ref.current) ref.current.visible = useSim.getState().view !== 'top';
  });
  return <points ref={ref} frustumCulled={false} geometry={geo} material={mat} />;
}

// ---------------------------------------------------------------------------------------------
// kamery
// ---------------------------------------------------------------------------------------------

const v1 = new Vector3();
const v2 = new Vector3();
const COURSE_CENTER = { x: 18.75, z: 6.25 };
const TOP_HEIGHT = 7.6;
const TOP_FOV = 50;
const BG_TOP = new Color('#04101c');
const BG_WATER = new Color(WATER_COLOR);

function CameraRig({ kind }: { kind: 'V4' | 'V6' }) {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const state = useRef({ view: 'onboard' as 'onboard' | 'chase' | 'top', chase: new Vector3(), top: new Vector3(), init: false, yaw: new Vector3(1, 0, 0) });

  useFrame((three, rawDt) => {
    const dt = Math.min(rawDt, 0.1);
    const s = state.current;
    const view = useSim.getState().view;
    if (view !== s.view) {
      s.view = view;
      s.init = false;
    }
    const aspect = three.size.width / Math.max(1, three.size.height);
    const fog = three.scene.fog as FogExp2 | null;
    const baseFov = view === 'onboard' ? Math.min(100, Math.max(40, 2 * Math.atan(Math.tan(45 * DEG) / aspect) / DEG)) : view === 'chase' ? 62 : TOP_FOV;
    if (Math.abs(camera.fov - baseFov) > 0.01) {
      camera.fov = baseFov;
      camera.updateProjectionMatrix();
    }
    if (fog) fog.density = view === 'top' ? 0.045 : FOG_DENSITY;
    three.scene.background = view === 'top' ? BG_TOP : BG_WATER;

    const rovPos = pose.has ? pose.pos : v2.set(...ROBO2027.start.pos);
    const rovQuat = pose.has ? pose.quat : qa.identity();

    if (view === 'onboard') {
      camera.up.set(0, 1, 0);
      const c = CAMERA_POS[kind];
      camera.position.set(c[0], c[1], c[2]).applyQuaternion(rovQuat).add(rovPos);
      camera.quaternion.copy(rovQuat);
    } else if (view === 'chase') {
      camera.up.set(0, 1, 0);
      // vodorovný směr přídě; u svislé polohy zůstane poslední známý
      v1.set(0, 0, -1).applyQuaternion(rovQuat);
      v1.y = 0;
      if (v1.lengthSq() > 1e-4) s.yaw.copy(v1.normalize());
      const want = new Vector3().copy(rovPos).addScaledVector(s.yaw, -0.72);
      want.y = Math.min(-0.15, Math.max(FLOOR_Y + 0.1, rovPos.y + 0.28));
      want.x = Math.min(POOL.length - 0.1, Math.max(0.1, want.x));
      want.z = Math.min(POOL.width - 0.1, Math.max(0.1, want.z));
      // u stěny (start je zádí ke stěně) by kamera skončila těsně za trupem → uhnout podél stěny do strany
      const dx = want.x - rovPos.x;
      const dz = want.z - rovPos.z;
      const near = Math.hypot(dx, dz);
      if (near < 0.6) {
        const side = Math.sqrt(0.72 * 0.72 - near * near);
        // kolmo na kurz, na stranu blíž ke středu bazénu
        let px = -s.yaw.z;
        let pz = s.yaw.x;
        if (px * (POOL.length / 2 - rovPos.x) + pz * (POOL.width / 2 - rovPos.z) < 0) {
          px = -px;
          pz = -pz;
        }
        want.x = Math.min(POOL.length - 0.1, Math.max(0.1, want.x + px * side));
        want.z = Math.min(POOL.width - 0.1, Math.max(0.1, want.z + pz * side));
      }
      if (!s.init) {
        s.chase.copy(want);
        s.init = true;
      } else s.chase.lerp(want, 1 - Math.exp(-dt * 4.5));
      camera.position.copy(s.chase);
      camera.lookAt(rovPos.x, rovPos.y + 0.02, rovPos.z);
    } else {
      const dist = TOP_HEIGHT + Math.abs(FLOOR_Y) / 2;
      const halfV = dist * Math.tan((TOP_FOV / 2) * DEG);
      const halfH = halfV * aspect;
      // střed trati; ponorka se drží ve výřezu mimo levý panel HUD (zabírá ~1/3 šířky), na ose Z do 80 % rozsahu
      const cx = Math.min(rovPos.x + halfH * 0.34, Math.max(rovPos.x - halfH * 0.6, COURSE_CENTER.x));
      let cz = COURSE_CENTER.z;
      cz += Math.min(0, rovPos.z - (cz - halfV * 0.8)) + Math.max(0, rovPos.z - (cz + halfV * 0.8));
      if (!s.init) {
        s.top.set(cx, TOP_HEIGHT, cz);
        s.init = true;
      } else s.top.lerp(v1.set(cx, TOP_HEIGHT, cz), 1 - Math.exp(-dt * 3));
      camera.up.set(0, 0, -1);
      camera.position.copy(s.top);
      camera.lookAt(s.top.x, FLOOR_Y, s.top.z);
    }
  });
  return null;
}

// ---------------------------------------------------------------------------------------------
// záznam plátna a obálka
// ---------------------------------------------------------------------------------------------

/** Plátno 3D scény se nabídne nahrávání videa mise (místo webkamery). */
function CanvasStream() {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    let stream: MediaStream | null = null;
    try {
      stream = gl.domElement.captureStream?.(30) ?? null;
    } catch {
      stream = null;
    }
    useSim.getState().setCanvasStream(stream);
    return () => {
      useSim.getState().setCanvasStream(null);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [gl]);
  return null;
}

function Lights() {
  return (
    <>
      <ambientLight intensity={0.5} color="#cfeff0" />
      <hemisphereLight args={['#d8fffa', '#0f4a55', 0.7]} />
      <directionalLight position={[4, 10, 3]} intensity={1.05} color="#f2fffb" />
    </>
  );
}

/** Červený záblesk po okrajích při nárazu do překážky. */
function ContactVignette() {
  const id = useSim((s) => s.flashId);
  if (id === 0) return null;
  return <div key={id} className="pool__flash" />;
}

export function PoolScene() {
  const kind = useSession((s) => s.kind) ?? 'V4';
  return (
    <div className="pool" aria-hidden="true">
      <Canvas
        flat
        dpr={[1, 1.5]}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        camera={{ fov: 64, near: 0.01, far: 60, position: ROBO2027.start.pos }}
      >
        <color attach="background" args={[WATER_COLOR]} />
        <fogExp2 attach="fog" args={[WATER_COLOR, FOG_DENSITY]} />
        <FrameDriver />
        <Lights />
        <Environment />
        <PoolShell />
        <CourseScene />
        <Suspense fallback={null}>
          <Rov kind={kind} />
        </Suspense>
        <TopMarker />
        <TrailLine />
        <Particles />
        <CameraRig kind={kind} />
        <CanvasStream />
      </Canvas>
      <ContactVignette />
    </div>
  );
}
