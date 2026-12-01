import { formatMm, planViewBox, thrusterRadius, type PlanItem, type PlanLayout } from '@shared/plan';
import type { MotorId } from '@shared/protocol';
import { motorForNode } from '../../lib/drive';
import { useT } from '../../lib/i18n';

interface PlanViewProps {
  layout: PlanLayout;
  nodeByMotor: Partial<Record<MotorId, string>>;
  /** Intenzita 0..1 podle uzlu. */
  glow: Record<string, number>;
  selectedNode: string | null;
  onHover(node: string | null, clientX: number, clientY: number): void;
  onSelect(node: string): void;
}

const MM = 1000;
const PAD_MM = 26;

/**
 * Půdorys jako technický výkres, počítaný za běhu z bboxů uzlů modelu (viz shared/plan.ts).
 * Kreslí se v milimetrech: X doprava (pravobok), Z dolů, příď (−Z) nahoře.
 */
export function PlanView({ layout, nodeByMotor, glow, selectedNode, onHover, onSelect }: PlanViewProps) {
  const t = useT();
  const vb = planViewBox(layout, PAD_MM / MM);
  const { hull, extent } = layout;
  const x0 = (hull.cx - hull.w / 2) * MM;
  const x1 = (hull.cx + hull.w / 2) * MM;
  const z0 = (hull.cz - hull.d / 2) * MM;
  const z1 = (hull.cz + hull.d / 2) * MM;
  const cx = hull.cx * MM;
  const cz = hull.cz * MM;
  const vbx = vb.x * MM - 6;
  const vby = vb.y * MM - 12;
  const vbw = vb.w * MM + 40;
  const vbh = vb.h * MM + 30;
  const dimY = z1 + 14;
  const dimX = x1 + 14;

  return (
    <svg className="plan" viewBox={`${vbx} ${vby} ${vbw} ${vbh}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={t('plan.label')}>
      {/* osy */}
      <line className="plan__axis" x1={cx} y1={extent.minZ * MM - 14} x2={cx} y2={extent.maxZ * MM + 4} />
      <line className="plan__axis" x1={extent.minX * MM - 8} y1={cz} x2={extent.maxX * MM + 8} y2={cz} />

      {/* trup */}
      <rect className="plan__hull" x={x0} y={z0} width={x1 - x0} height={z1 - z0} rx={9} />

      {/* příď */}
      <path className="plan__bow" d={`M ${cx - 6} ${z0 - 5} L ${cx} ${z0 - 12} L ${cx + 6} ${z0 - 5}`} />
      <text className="plan__label" x={cx} y={z0 - 16} textAnchor="middle">
        {t('plan.bow')}
      </text>

      {/* trysky */}
      {layout.thrusters.map((t) => (
        <Thruster
          key={t.node}
          item={t}
          motor={motorForNode(nodeByMotor, t.node)}
          level={glow[t.node] ?? 0}
          selected={selectedNode === t.node}
          onHover={onHover}
          onSelect={onSelect}
        />
      ))}

      {/* kóty: šířka dole, délka vpravo */}
      <Dimension x1={x0} y1={dimY} x2={x1} y2={dimY} text={formatMm(hull.w)} />
      <Dimension x1={dimX} y1={z0} x2={dimX} y2={z1} text={formatMm(hull.d)} vertical />
    </svg>
  );
}

function Thruster(props: {
  item: PlanItem;
  motor: MotorId | null;
  level: number;
  selected: boolean;
  onHover(node: string | null, x: number, y: number): void;
  onSelect(node: string): void;
}) {
  const { item, motor, level, selected, onHover, onSelect } = props;
  const r = thrusterRadius(item) * MM;
  const cx = item.cx * MM;
  const cz = item.cz * MM;
  return (
    <g
      className={`plan__thruster${selected ? ' is-selected' : ''}`}
      onPointerMove={(e) => onHover(item.node, e.clientX, e.clientY)}
      onPointerLeave={() => onHover(null, 0, 0)}
      onClick={() => onSelect(item.node)}
    >
      <circle className="plan__thruster-ring" cx={cx} cy={cz} r={r} />
      <circle className="plan__thruster-fill" cx={cx} cy={cz} r={Math.max(0, r - 1.5)} style={{ opacity: level }} />
      <text className="plan__thruster-text" x={cx} y={cz + 3.6} textAnchor="middle" data-lit={level > 0.35 ? 'true' : 'false'}>
        {motor ? `M${motor}` : '?'}
      </text>
    </g>
  );
}

function Dimension(props: { x1: number; y1: number; x2: number; y2: number; text: string; vertical?: boolean }) {
  const { x1, y1, x2, y2, text, vertical } = props;
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const tick = 3;
  return (
    <g className="plan__dim">
      <line x1={x1} y1={y1} x2={x2} y2={y2} />
      {vertical ? (
        <>
          <line x1={x1 - tick} y1={y1} x2={x1 + tick} y2={y1} />
          <line x1={x2 - tick} y1={y2} x2={x2 + tick} y2={y2} />
          <text x={mx + 6} y={my} transform={`rotate(90 ${mx + 6} ${my})`} textAnchor="middle">
            {text}
          </text>
        </>
      ) : (
        <>
          <line x1={x1} y1={y1 - tick} x2={x1} y2={y1 + tick} />
          <line x1={x2} y1={y2 - tick} x2={x2} y2={y2 + tick} />
          <text x={mx} y={my + 13} textAnchor="middle">
            {text}
          </text>
        </>
      )}
    </g>
  );
}
