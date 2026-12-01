// Vygeneruje src/shared/sim/ballastGeometry.ts z 3D modelu trupu.
//
// Vstup: plný CAD (.step – přesná geometrie, výchozí `../3Dmodels/VIRIDIS V4.step`, pokud existuje)
// nebo GLB z aplikace (uzel `hull`, decimovaný). Trup V4 a V6 je stejný.
//
// Postup: trup se zvoxeluje (0,5 mm, parita paprsků ve 3 osách), malé otvory (≤ ~2 mm) se uzavřou
// dilatací, prázdný prostor se rozdělí na souvislé oblasti; uzavřené oblasti jsou komory balastu
// v dvojité stěně. Komory se zpět „dorostou“ do původního tvaru, rozřežou na vodorovné plátky
// a zjistí se, které spolu sousedí a kde je mezi nimi otvor (nejnižší místo styku). Přívod od čerpadla
// = místo, kudy se dutina při uzavření jen ~1mm otvorů pořád spojuje s vnitřkem trupu.
// Propojení obou stran se sjednotí přes zrcadlení a uloží se jen pravoboková polovina (fyzika ji zrcadlí).
//
// node --max-old-space-size=8192 scripts/ballast-from-cad.mjs [cesta.step|cesta.glb]
// STEP potřebuje balíček occt-import-js (není v závislostech projektu – `npm i --no-save occt-import-js`,
// nebo cestu k němu v proměnné OCCT_IMPORT_JS). Načtení celé sestavy trvá ~2–3 min.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultStep = path.resolve(root, '../3Dmodels/VIRIDIS V4.step');
const srcPath = process.argv[2] ?? (fs.existsSync(defaultStep) ? defaultStep : path.join(root, 'src/renderer/src/assets/models/rov4.glb'));
const outPath = path.join(root, 'src/shared/sim/ballastGeometry.ts');
const H = 0.0005; // voxel [m]
const CLOSE = 2; // uzavření otvorů: dilatace o 2 voxely
const SLICE = 0.004; // výška plátku komory [m]

/** Trojúhelníky trupu v soustavě modelu aplikace (příď −Z, pravobok +X, nahoru +Y, počátek = střed obálky) [m]. */
async function loadHull(file) {
  if (/\.(step|stp)$/i.test(file)) return loadStep(file);
  return loadGlb(file);
}

async function loadStep(file) {
  const req = createRequire(import.meta.url);
  let occtInit;
  try {
    occtInit = req(process.env.OCCT_IMPORT_JS ?? 'occt-import-js');
  } catch {
    throw new Error('Chybí occt-import-js: `npm i --no-save occt-import-js` nebo OCCT_IMPORT_JS=<cesta k balíčku>.');
  }
  const occt = await occtInit();
  const res = occt.ReadStepFile(new Uint8Array(fs.readFileSync(file)), {
    linearUnit: 'millimeter',
    linearDeflectionType: 'absolute_value',
    linearDeflection: 0.05,
    angularDeflection: 0.2,
  });
  if (!res.success) throw new Error('STEP se nepodařilo načíst');
  // CAD: nahoru +Z, příď +Y, pravobok +X; aplikace: nahoru +Y, příď −Z → x = X, y = Z − cz, z = −(Y − cy)
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  let hull = null;
  for (const m of res.meshes) {
    const p = m.attributes.position.array;
    for (let k = 0; k < p.length; k++) {
      const c = k % 3;
      if (p[k] < lo[c]) lo[c] = p[k];
      if (p[k] > hi[c]) hi[c] = p[k];
    }
    if (!hull || m.index.array.length > hull.index.array.length) hull = m; // trup je největší těleso
  }
  const cy = (lo[1] + hi[1]) / 2;
  const cz = (lo[2] + hi[2]) / 2;
  const src = hull.attributes.position.array;
  const pos = new Float64Array(src.length);
  for (let k = 0; k < src.length; k += 3) {
    pos[k] = src[k] / 1000;
    pos[k + 1] = (src[k + 2] - cz) / 1000;
    pos[k + 2] = -(src[k + 1] - cy) / 1000;
  }
  console.log(`STEP: trup „${hull.name}“ ${hull.index.array.length / 3} trojúhelníků`);
  return { pos, idx: Uint32Array.from(hull.index.array) };
}

async function loadGlb(file) {
  const buf = fs.readFileSync(file);
  const jl = buf.readUInt32LE(12);
  const gj = JSON.parse(buf.subarray(20, 20 + jl).toString());
  const bin = buf.subarray(20 + jl + 8, 20 + jl + 8 + buf.readUInt32LE(20 + jl));
  await MeshoptDecoder.ready;
  const view = (i) => {
    const bv = gj.bufferViews[i];
    const ext = bv.extensions?.EXT_meshopt_compression;
    if (!ext) return new Uint8Array(bin.buffer, bin.byteOffset + (bv.byteOffset ?? 0), bv.byteLength);
    const src = new Uint8Array(bin.buffer, bin.byteOffset + (ext.byteOffset ?? 0), ext.byteLength);
    const out = new Uint8Array(ext.count * ext.byteStride);
    MeshoptDecoder.decodeGltfBuffer(out, ext.count, ext.byteStride, src, ext.mode, ext.filter ?? 'NONE');
    return out;
  };
  const node = gj.nodes.find((n) => n.name === 'hull');
  const prim = gj.meshes[node.mesh].primitives[0];
  const pa = gj.accessors[prim.attributes.POSITION];
  if (pa.componentType !== 5122) throw new Error('čekám kvantizované int16 pozice');
  const pv = view(pa.bufferView);
  const stride = gj.bufferViews[pa.bufferView].byteStride ?? 6;
  const dv = new DataView(pv.buffer, pv.byteOffset, pv.byteLength);
  const S = node.scale ?? [1, 1, 1];
  const T = node.translation ?? [0, 0, 0];
  const pos = new Float64Array(pa.count * 3);
  for (let k = 0; k < pa.count; k++)
    for (let c = 0; c < 3; c++) pos[k * 3 + c] = Math.max(dv.getInt16((pa.byteOffset ?? 0) + k * stride + c * 2, true) / 32767, -1) * S[c] + T[c];
  const ia = gj.accessors[prim.indices];
  const iv = view(ia.bufferView);
  const idx = ia.componentType === 5125
    ? new Uint32Array(iv.buffer, iv.byteOffset + (ia.byteOffset ?? 0), ia.count)
    : new Uint16Array(iv.buffer, iv.byteOffset + (ia.byteOffset ?? 0), ia.count);
  return { pos, idx };
}

const { pos, idx } = await loadHull(srcPath);

// ---------- voxelizace ----------
const lo = [0, 1, 2].map((c) => { let m = Infinity; for (let k = c; k < pos.length; k += 3) m = Math.min(m, pos[k]); return m - 2 * H; });
const hi = [0, 1, 2].map((c) => { let m = -Infinity; for (let k = c; k < pos.length; k += 3) m = Math.max(m, pos[k]); return m + 2 * H; });
const N = [0, 1, 2].map((c) => Math.ceil((hi[c] - lo[c]) / H));
const [nx, ny, nz] = N;
const L = nx * ny * nz;
const at = (i, j, k) => (k * ny + j) * nx + i;
const votes = new Uint8Array(L);
for (const ax of [0, 1, 2]) {
  const a1 = (ax + 1) % 3, a2 = (ax + 2) % 3;
  const bins = new Map();
  for (let t = 0; t < idx.length / 3; t++) {
    let m1 = Infinity, M1 = -Infinity, m2 = Infinity, M2 = -Infinity;
    for (let v = 0; v < 3; v++) { const p = idx[t * 3 + v] * 3; m1 = Math.min(m1, pos[p + a1]); M1 = Math.max(M1, pos[p + a1]); m2 = Math.min(m2, pos[p + a2]); M2 = Math.max(M2, pos[p + a2]); }
    for (let i = Math.max(0, Math.floor((m1 - lo[a1]) / H - 0.5)); i <= Math.min(N[a1] - 1, Math.ceil((M1 - lo[a1]) / H - 0.5)); i++)
      for (let j = Math.max(0, Math.floor((m2 - lo[a2]) / H - 0.5)); j <= Math.min(N[a2] - 1, Math.ceil((M2 - lo[a2]) / H - 0.5)); j++) {
        const key = i * 100000 + j; let arr = bins.get(key); if (!arr) bins.set(key, (arr = [])); arr.push(t);
      }
  }
  const ijk = [0, 0, 0];
  for (const [key, tris] of bins) {
    const i = Math.floor(key / 100000), j = key % 100000;
    const u = lo[a1] + (i + 0.5) * H + 1.3e-7, w = lo[a2] + (j + 0.5) * H + 2.9e-7;
    const hits = [];
    for (const t of tris) {
      const P0 = idx[t * 3] * 3, P1 = idx[t * 3 + 1] * 3, P2 = idx[t * 3 + 2] * 3;
      const x1 = pos[P0 + a1], y1 = pos[P0 + a2], x2 = pos[P1 + a1], y2 = pos[P1 + a2], x3 = pos[P2 + a1], y3 = pos[P2 + a2];
      const d = (y2 - y3) * (x1 - x3) + (x3 - x2) * (y1 - y3);
      if (Math.abs(d) < 1e-18) continue;
      const l1 = ((y2 - y3) * (u - x3) + (x3 - x2) * (w - y3)) / d;
      const l2 = ((y3 - y1) * (u - x3) + (x1 - x3) * (w - y3)) / d;
      const l3 = 1 - l1 - l2;
      if (l1 < 0 || l2 < 0 || l3 < 0) continue;
      hits.push(l1 * pos[P0 + ax] + l2 * pos[P1 + ax] + l3 * pos[P2 + ax]);
    }
    hits.sort((p, q) => p - q);
    for (let q = 0; q + 1 < hits.length; q += 2)
      for (let s = Math.ceil((hits[q] - lo[ax]) / H - 0.5); s <= Math.floor((hits[q + 1] - lo[ax]) / H - 0.5); s++) {
        ijk[ax] = s; ijk[a1] = i; ijk[a2] = j; votes[at(ijk[0], ijk[1], ijk[2])]++;
      }
  }
}
const solid0 = new Uint8Array(L);
for (let q = 0; q < L; q++) solid0[q] = votes[q] >= 2 ? 1 : 0;

// ---------- uzavřené dutiny ----------
const nb = new Int32Array(6);
const neigh = (q) => {
  const i = q % nx, j = Math.floor(q / nx) % ny, k = Math.floor(q / (nx * ny));
  nb[0] = i > 0 ? q - 1 : -1; nb[1] = i < nx - 1 ? q + 1 : -1; nb[2] = j > 0 ? q - nx : -1;
  nb[3] = j < ny - 1 ? q + nx : -1; nb[4] = k > 0 ? q - nx * ny : -1; nb[5] = k < nz - 1 ? q + nx * ny : -1;
  return i === 0 || j === 0 || k === 0 || i === nx - 1 || j === ny - 1 || k === nz - 1;
};
let solid = solid0;
for (let it = 0; it < CLOSE; it++) {
  const next = solid.slice();
  for (let q = 0; q < L; q++) if (solid[q]) { neigh(q); for (const r of nb) if (r >= 0) next[r] = 1; }
  solid = next;
}
const lab = new Int32Array(L).fill(-1);
const border = [];
const stack = new Int32Array(L);
for (let s = 0; s < L; s++) {
  if (solid[s] || lab[s] >= 0) continue;
  const id = border.length; let touches = false;
  let sp = 0; stack[sp++] = s; lab[s] = id;
  while (sp) {
    const q = stack[--sp];
    if (neigh(q)) touches = true;
    for (const r of nb) if (r >= 0 && !solid[r] && lab[r] < 0) { lab[r] = id; stack[sp++] = r; }
  }
  border.push(touches);
}
let front = [];
for (let q = 0; q < L; q++) if (lab[q] >= 0) front.push(q);
// o pár voxelů víc než uzavření: šikmé otvory přes žebro jsou delší než jeho tloušťka
for (let it = 0; it < CLOSE + 4; it++) {
  const nf = [];
  for (const q of front) { neigh(q); for (const r of nb) if (r >= 0 && !solid0[r] && lab[r] < 0) { lab[r] = lab[q]; nf.push(r); } }
  front = nf;
}

// ---------- komory: objem, plátky, sousedství ----------
const xyz = (q) => [lo[0] + ((q % nx) + 0.5) * H, lo[1] + ((Math.floor(q / nx) % ny) + 0.5) * H, lo[2] + (Math.floor(q / (nx * ny)) + 0.5) * H];
const cells = new Map();
const contacts = new Map();
for (let q = 0; q < L; q++) {
  const a = lab[q];
  if (a < 0 || border[a]) continue;
  const P = xyz(q);
  let c = cells.get(a);
  if (!c) cells.set(a, (c = { n: 0, s: [0, 0, 0], slices: new Map() }));
  c.n++; c.s[0] += P[0]; c.s[1] += P[1]; c.s[2] += P[2];
  const key = Math.floor(P[1] / SLICE);
  let sl = c.slices.get(key); if (!sl) c.slices.set(key, (sl = { n: 0, s: [0, 0, 0] }));
  sl.n++; sl.s[0] += P[0]; sl.s[1] += P[1]; sl.s[2] += P[2];
  neigh(q);
  for (const r of nb) {
    if (r < 0) continue; const b = lab[r];
    if (b < 0 || b === a || border[b] || b < a) continue;
    const k2 = `${a},${b}`; let e = contacts.get(k2); if (!e) contacts.set(k2, (e = []));
    e.push([(P[0] + xyz(r)[0]) / 2, (P[1] + xyz(r)[1]) / 2, (P[2] + xyz(r)[2]) / 2]);
  }
}
const vox = H ** 3 * 1e6; // ml
const all = [...cells.entries()].filter(([, c]) => c.n * vox > 0.1).map(([id, c]) => ({ id, ml: c.n * vox, cen: c.s.map((v) => v / c.n), slices: c.slices }));
const ids = new Set(all.map((c) => c.id));
// pravobok (x ≥ 0) + zrcadlení levoboku na nejbližší pravobokovou komoru
const star = all.filter((c) => c.cen[0] >= 0).sort((a, b) => Math.atan2(a.cen[0], -a.cen[2]) - Math.atan2(b.cen[0], -b.cen[2]) || a.cen[1] - b.cen[1]);
const half = new Map(star.map((c, i) => [c.id, i]));
const mirrorOf = new Map();
for (const c of all) {
  if (half.has(c.id)) { mirrorOf.set(c.id, { i: half.get(c.id), port: false }); continue; }
  let best = -1, bd = Infinity;
  star.forEach((s, i) => { const d = Math.hypot(s.cen[0] + c.cen[0], s.cen[1] - c.cen[1], s.cen[2] - c.cen[2]); if (d < bd) { bd = d; best = i; } });
  mirrorOf.set(c.id, { i: best, port: true });
}
// propojení: nejnižší místo styku; stejné propojení z obou stran se sloučí (nižší otvor vyhrává)
const links = new Map();
for (const [key, pts] of contacts) {
  const [a, b] = key.split(',').map(Number);
  if (!ids.has(a) || !ids.has(b)) continue;
  const A = mirrorOf.get(a), B = mirrorOf.get(b);
  let low = pts[0];
  for (const p of pts) if (p[1] < low[1]) low = p;
  const hole = A.port && B.port ? [-low[0], low[1], low[2]] : low;
  let i = A.i, j = B.i, cross = A.port !== B.port;
  if (i > j) [i, j] = [j, i];
  if (cross && i !== j) continue; // šikmý styk přes střed – ignorovat
  const lk = `${i},${j},${cross ? 'x' : ''}`;
  const prev = links.get(lk);
  const holeStar = [Math.abs(hole[0]), hole[1], hole[2]];
  if (!prev || holeStar[1] < prev.hole[1]) links.set(lk, { a: i, b: j, cross, hole: cross ? [0, low[1], low[2]] : holeStar });
}
const r4 = (v) => Math.round(v * 1e5) / 1e5; // 0,01 mm
const totalMl = all.reduce((s, c) => s + c.ml, 0);
const halfCells = star.map((c) => [...c.slices.values()].sort((p, q) => p.s[1] / p.n - q.s[1] / q.n).map((sl) => [r4(sl.s[0] / sl.n), r4(sl.s[1] / sl.n), r4(sl.s[2] / sl.n), Math.round(sl.n * vox * 1000) / 1000]));
const halfLinks = [...links.values()].sort((p, q) => p.a - q.a || p.b - q.b).map((l) => [l.a, l.b, l.cross ? 1 : 0, ...l.hole.map(r4)]);

// ---------- přívod od čerpadla ----------
// V prostoru s uzavřenými jen ~1mm škvírami se dutina pořád spojuje s vnitřkem trupu → tam vede hadička.
// Hledá se nejkratší cesta z kterékoli komory ven; přívod = poslední voxel komory na té cestě.
let inlet = null;
{
  let s1 = solid0.slice();
  {
    const next = s1.slice();
    for (let q = 0; q < L; q++) if (s1[q]) { neigh(q); for (const r of nb) if (r >= 0) next[r] = 1; }
    s1 = next;
  }
  const isCell = (q) => lab[q] >= 0 && ids.has(lab[q]);
  const prev = new Int32Array(L).fill(-2);
  const queue = new Int32Array(L);
  let qh = 0, qt = 0;
  for (let q = 0; q < L; q++) if (!s1[q] && isCell(q)) { prev[q] = -1; queue[qt++] = q; }
  while (qh < qt && !inlet) {
    const q = queue[qh++];
    if (neigh(q)) {
      let r = q, lastCell = -1;
      while (r >= 0) { if (isCell(r) && lastCell < 0) lastCell = r; r = prev[r]; }
      const m = mirrorOf.get(lab[lastCell]);
      inlet = { cell: m.i, port: m.port, pos: xyz(lastCell).map(r4) };
      break;
    }
    for (const r of [...nb]) if (r >= 0 && !s1[r] && prev[r] === -2) { prev[r] = q; queue[qt++] = r; }
  }
}

const ts = `/**
 * Geometrie balastu z 3D modelu trupu – VYGENEROVÁNO skriptem scripts/ballast-from-cad.mjs, needitovat ručně.
 * Zdroj: ${path.basename(srcPath)} (trup), voxel ${H * 1000} mm, otvory ≤ ~${CLOSE * H * 2000} mm uzavřeny pro rozdělení komor.
 *
 * Balast = dutina mezi dvěma stěnami trupu po celém obvodu (boky, příď, záď), od dna (~${(Math.min(...all.map((c) => Math.min(...[...c.slices.values()].map((s) => s.s[1] / s.n)))) * 1000).toFixed(0)} mm) do ~${(Math.max(...all.map((c) => Math.max(...[...c.slices.values()].map((s) => s.s[1] / s.n)))) * 1000).toFixed(0)} mm.
 * Příčná žebra ji dělí na ${all.length} svislých komor (celkem ${totalMl.toFixed(1)} ml v modelu); sousední komory spojují malé otvory
 * u dna (a nahoře). Uložena je pravoboková polovina (x ≥ 0), levobok vzniká zrcadlením.
 * Souřadnice: tělesová soustava modelu (příď −Z, pravobok +X, nahoru +Y) [m].
 */
export type BallastSlice = readonly [x: number, y: number, z: number, ml: number];
/** [a, b, přesStřed (1 = spoj komory se svým zrcadlem), otvor x, y, z] */
export type BallastLink = readonly [a: number, b: number, cross: 0 | 1, x: number, y: number, z: number];

/** Objem všech komor v modelu [ml]. */
export const BALLAST_MODEL_ML = ${totalMl.toFixed(2)};

/** Komory pravoboku (od přídě k zádi), každá jako svislý sloupec plátků po ${SLICE * 1000} mm odspodu. */
export const BALLAST_HALF_CELLS: readonly (readonly BallastSlice[])[] = ${JSON.stringify(halfCells)};

/** Propojení komor (otvor = nejnižší místo styku). Pro levobok platí zrcadlově. */
export const BALLAST_HALF_LINKS: readonly BallastLink[] = ${JSON.stringify(halfLinks)};

/**
 * Přívod od peristaltického čerpadla: komora, kde se dutina otvírá do vnitřku trupu (tudy vede hadička).
 * \`cell\` = index v polovině, \`port\` = levobok (zrcadlo). null = model přívod neukazuje.
 */
export const BALLAST_INLET: { cell: number; port: boolean; pos: readonly [number, number, number] } | null = ${JSON.stringify(inlet)};
`;
fs.writeFileSync(outPath, ts);
console.log(`komory ${all.length} (pravobok ${star.length}), ${totalMl.toFixed(1)} ml, propojení ${halfLinks.length} → ${path.relative(root, outPath)}`);
console.log('přívod:', inlet ? `komora ${inlet.cell}${inlet.port ? ' (levobok)' : ''} @ ${inlet.pos.map((v) => (v * 1000).toFixed(1)).join(', ')} mm` : 'nenalezen');
for (const l of halfLinks) console.log(`  ${l[0]}–${l[1]}${l[2] ? ' (střed)' : ''}  otvor y ${(l[4] * 1000).toFixed(1)} mm`);
