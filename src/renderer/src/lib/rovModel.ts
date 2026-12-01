import { useEffect, useState } from 'react';
import { Box3, Color, Mesh, MeshStandardMaterial, type Group, type Material, type Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { projectPlan, type Box3Like, type PlanLayout } from '@shared/plan';
import rov4Url from '../assets/models/rov4.glb?url';
import rov6Url from '../assets/models/rov6.glb?url';
import rov4MobileUrl from '../assets/models/rov4.mobile.glb?url';
import rov6MobileUrl from '../assets/models/rov6.mobile.glb?url';

export type RovFile = 'rov4' | 'rov6';
export type RovVariant = 'full' | 'mobile';

const URLS: Record<RovFile, Record<RovVariant, string>> = {
  rov4: { full: rov4Url, mobile: rov4MobileUrl },
  rov6: { full: rov6Url, mobile: rov6MobileUrl },
};

export const SIGNAL = new Color('#4bff9a');
export const SKY = new Color('#4e9fd4');

export interface RovAsset {
  scene: Group;
  /** Názvy všech pojmenovaných dílů (hull, thruster_1, …). */
  partNames: string[];
  thrusterNodes: string[];
  plan: PlanLayout | null;
}

const PART_RE = /^(hull|cover|window|camera|ballast|battery|electronics|sensors|switch|tubes|fasteners|thruster_\d+)$/;

function collectParts(scene: Group): Record<string, Object3D> {
  const parts: Record<string, Object3D> = {};
  scene.traverse((o) => {
    if (PART_RE.test(o.name)) parts[o.name] = o;
  });
  return parts;
}

function buildAsset(scene: Group): RovAsset {
  scene.updateMatrixWorld(true);
  const parts = collectParts(scene);
  const boxes: Record<string, Box3Like> = {};
  for (const [name, obj] of Object.entries(parts)) {
    const b = new Box3().setFromObject(obj);
    if (b.isEmpty()) continue;
    boxes[name] = { min: [b.min.x, b.min.y, b.min.z], max: [b.max.x, b.max.y, b.max.z] };
  }
  const partNames = Object.keys(parts);
  return {
    scene,
    partNames,
    thrusterNodes: partNames.filter((n) => n.startsWith('thruster_')).sort(),
    plan: projectPlan(boxes),
  };
}

const cache = new Map<string, Promise<RovAsset>>();

export function loadRov(file: RovFile, variant: RovVariant = 'full'): Promise<RovAsset> {
  const url = URLS[file][variant];
  let p = cache.get(url);
  if (!p) {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    p = loader.loadAsync(url).then((gltf) => buildAsset(gltf.scene));
    cache.set(url, p);
  }
  return p;
}

export type AssetState = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; asset: RovAsset };

export function useRovAsset(file: RovFile, variant: RovVariant = 'full'): AssetState {
  const [state, setState] = useState<AssetState>({ status: 'loading' });
  useEffect(() => {
    let alive = true;
    setState({ status: 'loading' });
    loadRov(file, variant).then(
      (asset) => alive && setState({ status: 'ready', asset }),
      (e: unknown) => alive && setState({ status: 'error', message: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      alive = false;
    };
  }, [file, variant]);
  return state;
}

export interface RovInstance {
  root: Group;
  /** Klonované materiály trysek (každá tryska má vlastní, aby mohla svítit jinak). */
  thrusterMats: Record<string, MeshStandardMaterial[]>;
  ballastMats: MeshStandardMaterial[];
  /** Výchozí barva klonovaných materiálů trysek/balastu (aktivní díl se k signal barvě přimíchává). */
  baseColors: Map<MeshStandardMaterial, Color>;
  dispose(): void;
}

function ownMaterial(mesh: Mesh): MeshStandardMaterial | null {
  const src = mesh.material as Material | Material[];
  if (Array.isArray(src)) return null;
  const m = src.clone() as MeshStandardMaterial;
  mesh.material = m;
  return m;
}

/** Barvy „rentgenového“ vzhledu digitálního dvojčete: vše tlumeně šedomodré, barvu mají jen živá data. */
const XRAY = {
  shell: '#9fb5b0',
  inner: '#4d6965',
  thruster: '#26393b',
  fasteners: '#8aa29d',
};

function applyXray(name: string, m: MeshStandardMaterial): void {
  if (name === 'hull' || name === 'cover') {
    m.color.set(XRAY.shell);
    m.transparent = true;
    m.opacity = name === 'hull' ? 0.13 : 0.2;
    m.depthWrite = false;
    m.roughness = 0.3;
  } else if (name === 'window') {
    // akrylové okénko si nechává svou průhlednost
  } else if (name.startsWith('thruster_')) {
    m.color.set(XRAY.thruster);
    m.roughness = 0.45;
    m.metalness = 0.35;
  } else if (name === 'fasteners') {
    m.color.set(XRAY.fasteners);
  } else {
    m.color.set(XRAY.inner);
    m.roughness = 0.55;
  }
}

/** Klon scény pro jedno plátno: trysky a balast dostanou vlastní materiály s emisí. */
export function instantiateRov(asset: RovAsset, opts: { xray?: boolean } = {}): RovInstance {
  const root = asset.scene.clone(true) as Group;
  const thrusterMats: Record<string, MeshStandardMaterial[]> = {};
  const ballastMats: MeshStandardMaterial[] = [];
  const baseColors = new Map<MeshStandardMaterial, Color>();
  const owned: Material[] = [];

  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    // vlastní uzel dílu: buď sám mesh, nebo předek s názvem dílu
    let part: Object3D | null = o;
    while (part && !PART_RE.test(part.name)) part = part.parent;
    const name = part?.name ?? '';
    const isThruster = name.startsWith('thruster_');
    const needsOwn = isThruster || name === 'ballast' || opts.xray;
    if (!needsOwn) return;
    const m = ownMaterial(o);
    if (!m) return;
    owned.push(m);
    if (opts.xray) applyXray(name, m);
    if (isThruster || name === 'ballast') {
      m.emissive = SIGNAL.clone();
      m.emissiveIntensity = 0;
      baseColors.set(m, m.color.clone());
      if (isThruster) (thrusterMats[name] ??= []).push(m);
      else ballastMats.push(m);
    }
  });

  return { root, thrusterMats, ballastMats, baseColors, dispose: () => owned.forEach((m) => m.dispose()) };
}

/** Najde nejbližší předek s názvem dílu modelu (pro hover / klik). */
export function partOf(obj: Object3D | null): string | null {
  let o: Object3D | null = obj;
  while (o) {
    if (PART_RE.test(o.name)) return o.name;
    o = o.parent;
  }
  return null;
}
