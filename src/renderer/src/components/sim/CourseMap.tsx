import { useMemo } from 'react';
import type { Course, CourseElementId, Vec3 } from '@shared/sim/course';
import type { BodyPose, Quat, RunProgress } from '@shared/sim/types';
import { headingDegOf } from '@shared/sim/vec';

export interface CourseMapProps {
  course: Course;
  /** Poloha a natočení ponorky (null = nezobrazí se). */
  rov: BodyPose | null;
  /** Stopa (světové souřadnice). */
  trail: readonly Vec3[];
  /** Poloha objektů; bez ní se kreslí výchozí. */
  pucks?: readonly BodyPose[] | null;
  /** Splněné úkoly: dokončené prvky se obarví. */
  progress?: RunProgress | null;
  className?: string;
}

const MARGIN = 0.4;

/** Obrys oblasti trati (pro viewBox): všechny trubky, deska a start. */
function boundsOf(course: Course): { x: number; z: number; w: number; h: number } {
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  const add = (p: Vec3) => {
    x0 = Math.min(x0, p[0]);
    x1 = Math.max(x1, p[0]);
    z0 = Math.min(z0, p[2]);
    z1 = Math.max(z1, p[2]);
  };
  course.pipes.forEach((p) => {
    add(p.a);
    add(p.b);
  });
  course.boxes.forEach((b) => {
    add(b.min);
    add(b.max);
  });
  add(course.start.pos);
  return { x: x0 - MARGIN, z: z0 - MARGIN, w: x1 - x0 + 2 * MARGIN, h: z1 - z0 + 2 * MARGIN };
}

function doneOf(owner: CourseElementId, p: RunProgress | null | undefined): boolean {
  if (!p) return false;
  switch (owner) {
    case 'startGate':
      return p.startGate;
    case 'slalom':
      return p.slalom.done;
    case 'tunnel':
      return p.tunnel;
    case 'objects':
    case 'plate':
    case 'puck':
      return p.objectsInTarget.every(Boolean);
    case 'dock':
      return p.dock;
    default:
      return false;
  }
}

/** Půdorys soutěžní poloviny bazénu: trať, objekty, ponorka se směrem a stopa. Svět: x doprava, z dolů. */
export function CourseMap({ course, rov, trail, pucks, progress, className }: CourseMapProps) {
  const b = useMemo(() => boundsOf(course), [course]);
  const poles = useMemo(
    () => course.pipes.filter((p) => p.a[0] === p.b[0] && p.a[2] === p.b[2] && p.b[1] > p.a[1]),
    [course],
  );
  const flat = useMemo(() => course.pipes.filter((p) => !(p.a[0] === p.b[0] && p.a[2] === p.b[2])), [course]);
  const plate = course.plate;
  const trailPts = useMemo(() => trail.map((p) => `${p[0].toFixed(2)},${p[2].toFixed(2)}`).join(' '), [trail]);
  const heading = rov ? headingDegOf(rov.quat as Quat) : 0;
  const dockHold = progress ? Math.min(1, progress.dockHoldS / course.rules.dockHoldS) : 0;
  const puckPoses = pucks ?? plate.pucks.map((p) => ({ pos: p.base }));

  return (
    <svg className={`cmap${className ? ` ${className}` : ''}`} viewBox={`${b.x} ${b.z} ${b.w} ${b.h}`} preserveAspectRatio="xMidYMid meet" role="img">
      {/* deska s cílem */}
      <rect
        className={`cmap__plate${progress?.objectsInTarget.every(Boolean) ? ' is-done' : ''}`}
        x={plate.topCenter[0] - plate.sizeX / 2}
        y={plate.topCenter[2] - plate.sizeZ / 2}
        width={plate.sizeX}
        height={plate.sizeZ}
      />
      <circle className="cmap__target" cx={plate.target.center[0]} cy={plate.target.center[2]} r={plate.target.radius} />
      {/* dok */}
      <rect
        className={`cmap__dock${progress?.dock ? ' is-done' : ''}`}
        x={course.dock.floorCenter[0] - course.dock.clearSize / 2}
        y={course.dock.floorCenter[2] - course.dock.clearSize / 2}
        width={course.dock.clearSize}
        height={course.dock.clearSize}
        style={{ fillOpacity: 0.12 + 0.45 * dockHold }}
      />
      {/* tunel */}
      <rect
        className={`cmap__tunnel${progress?.tunnel ? ' is-done' : ''}`}
        x={course.tunnel.floorCenter[0] - course.tunnel.clearWidth / 2}
        y={course.tunnel.floorCenter[2] - course.tunnel.length / 2}
        width={course.tunnel.clearWidth}
        height={course.tunnel.length}
      />
      {/* trubky */}
      {flat.map((p, i) => (
        <line key={i} className={`cmap__pipe${doneOf(p.owner, progress) ? ' is-done' : ''}`} x1={p.a[0]} y1={p.a[2]} x2={p.b[0]} y2={p.b[2]} />
      ))}
      {poles.map((p, i) => (
        <circle key={i} className={`cmap__pole${doneOf(p.owner, progress) ? ' is-done' : ''}`} cx={p.a[0]} cy={p.a[2]} r={0.055} />
      ))}
      {/* objekty */}
      {puckPoses.map((p, i) => (
        <circle key={i} className={`cmap__puck${progress?.objectsInTarget[i] ? ' is-done' : ''}`} cx={p.pos[0]} cy={p.pos[2]} r={0.07} />
      ))}
      {/* start */}
      <g transform={`translate(${course.start.pos[0]} ${course.start.pos[2]})`} className="cmap__start">
        <line x1={-0.12} x2={0.12} y1={0} y2={0} />
        <line x1={0} x2={0} y1={-0.12} y2={0.12} />
      </g>
      {/* stopa */}
      {trail.length > 1 && <polyline className="cmap__trail" points={trailPts} />}
      {/* ponorka (značka je zvětšená, aby byla vidět) */}
      {rov && (
        <g transform={`translate(${rov.pos[0]} ${rov.pos[2]}) rotate(${heading})`} className="cmap__rov">
          <polygon points="0,-0.3 0.17,0.2 0,0.1 -0.17,0.2" />
        </g>
      )}
    </svg>
  );
}
