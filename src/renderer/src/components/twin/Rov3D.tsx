import { Suspense, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { PMREMGenerator, Vector3, type Group, type PerspectiveCamera } from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { PumpDirection } from '@shared/protocol';
import { instantiateRov, partOf, SIGNAL, SKY, type RovAsset } from '../../lib/rovModel';

export interface Rov3DProps {
  asset: RovAsset;
  /** Intenzita svitu trysek 0..1 podle uzlu. */
  glow: Record<string, number>;
  pump?: PumpDirection;
  /** Náklon [°] z akcelerometru. */
  attitude?: { pitchDeg: number; rollDeg: number } | null;
  /** Pomalu se otáčí kolem svislé osy (úvodní obrazovka). */
  spin?: boolean;
  interactive?: boolean;
  xray?: boolean;
  hovered?: string | null;
  onHover?(part: string | null, clientX: number, clientY: number): void;
  onSelect?(part: string): void;
}

const DEG = Math.PI / 180;
const TARGET = new Vector3(0, -0.01, 0);
const VIEW_DIR = new Vector3(0.3, 0.23, -0.4).normalize();
/** Poloměr obálky modelu [m] (trup 140 × 105 × 197 mm) s rezervou na náklon. */
const FIT_RADIUS = 0.112;

/** Udrží celý model ve výřezu bez ohledu na poměr stran plátna. */
function FitCamera() {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const size = useThree((s) => s.size);
  useLayoutEffect(() => {
    const aspect = size.width / Math.max(1, size.height);
    const vfov = camera.fov * DEG;
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * aspect);
    const dist = FIT_RADIUS / Math.sin(Math.min(vfov, hfov) / 2);
    camera.position.copy(VIEW_DIR).multiplyScalar(dist).add(TARGET);
    camera.lookAt(TARGET);
    camera.updateProjectionMatrix();
  }, [camera, size.width, size.height]);
  return null;
}

/** Procedurální prostředí pro PBR odlesky – bez stahování HDR souborů (aplikace je offline). */
export function Environment() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  useEffect(() => {
    const pmrem = new PMREMGenerator(gl);
    const target = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = target.texture;
    scene.environmentIntensity = 0.4;
    return () => {
      scene.environment = null;
      target.dispose();
      pmrem.dispose();
    };
  }, [gl, scene]);
  return null;
}

function Model(props: Rov3DProps) {
  const { asset, spin, xray } = props;
  const inst = useMemo(() => instantiateRov(asset, { xray }), [asset, xray]);
  useEffect(() => () => inst.dispose(), [inst]);

  const group = useRef<Group>(null);
  const levels = useRef<Record<string, number>>({});
  const ballast = useRef(0);
  const att = useRef({ pitch: 0, roll: 0, yaw: 0 });

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.1);
    const { glow, pump = 'off', attitude, hovered } = props;
    const k = Math.min(1, dt * 12);

    for (const [node, mats] of Object.entries(inst.thrusterMats)) {
      const cur = levels.current[node] ?? 0;
      const next = cur + ((glow[node] ?? 0) - cur) * k;
      levels.current[node] = next;
      // Aktivní tryska se „přebarví“ na signal (čitelné i bez bloomu) a lehce svítí; žádný přepal do bílé.
      const hover = hovered === node ? 0.25 : 0;
      for (const m of mats) {
        const base = inst.baseColors.get(m);
        if (base) m.color.copy(base).lerp(SIGNAL, Math.min(1, next * 0.9 + hover));
        m.emissiveIntensity = next * 0.55 + hover * 0.4;
      }
    }

    const pumpTarget = pump === 'off' ? 0 : 1;
    ballast.current += (pumpTarget - ballast.current) * k;
    const pumpColor = pump === 'in' ? SKY : SIGNAL;
    for (const m of inst.ballastMats) {
      const base = inst.baseColors.get(m);
      if (base) m.color.copy(base).lerp(pumpColor, ballast.current * 0.85);
      m.emissive.copy(pumpColor);
      m.emissiveIntensity = ballast.current * 0.45;
    }

    const g = group.current;
    if (!g) return;
    const s = Math.min(1, dt * 6);
    const targetPitch = (attitude?.pitchDeg ?? 0) * DEG;
    const targetRoll = (attitude?.rollDeg ?? 0) * DEG;
    att.current.pitch += (targetPitch - att.current.pitch) * s;
    att.current.roll += (targetRoll - att.current.roll) * s;
    if (spin) att.current.yaw += dt * 0.35;
    // příď = −Z: kladný pitch zvedá příď (rotace kolem X), kladný roll sklání pravobok (−Z osa k zádi)
    g.rotation.set(att.current.pitch, att.current.yaw, -att.current.roll, 'YXZ');
  });

  const handle = (e: ThreeEvent<PointerEvent>) => {
    if (!props.onHover) return;
    e.stopPropagation();
    props.onHover(partOf(e.object), e.nativeEvent.clientX, e.nativeEvent.clientY);
  };

  return (
    <group ref={group}>
      <primitive
        object={inst.root}
        onPointerMove={props.interactive ? handle : undefined}
        onPointerOut={props.interactive ? () => props.onHover?.(null, 0, 0) : undefined}
        onClick={
          props.interactive
            ? (e: ThreeEvent<MouseEvent>) => {
                if (e.delta > 4) return; // tažení myší = otáčení kamery, ne klik
                const part = partOf(e.object);
                if (part) {
                  e.stopPropagation();
                  props.onSelect?.(part);
                }
              }
            : undefined
        }
      />
    </group>
  );
}

export function Rov3D(props: Rov3DProps) {
  return (
    <Canvas
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: true }}
      camera={{ position: [0.3, 0.23, -0.4], fov: 28, near: 0.02, far: 6 }}
      style={{ background: 'transparent' }}
    >
      <FitCamera />
      <Environment />
      <ambientLight intensity={0.35} />
      <directionalLight position={[0.6, 1.2, -0.8]} intensity={2.4} color="#e6f0ec" />
      <directionalLight position={[-0.8, 0.2, 0.9]} intensity={1.1} color="#4e9fd4" />
      <Suspense fallback={null}>
        <Model {...props} />
      </Suspense>
      {props.interactive && (
        <OrbitControls enablePan={false} minDistance={0.28} maxDistance={1.4} target={TARGET} enableDamping />
      )}
    </Canvas>
  );
}
