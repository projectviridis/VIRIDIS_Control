import type { MsgKey, Translator } from '@shared/i18n';
import type { MotorId } from '@shared/protocol';
import { motorForNode } from '../../lib/drive';

/** Název uzlu modelu → klíč překladu názvu dílu. */
const PART_KEYS: Record<string, MsgKey> = {
  hull: 'part.hull',
  cover: 'part.cover',
  window: 'part.window',
  camera: 'part.camera',
  ballast: 'part.ballast',
  battery: 'part.battery',
  electronics: 'part.electronics',
  sensors: 'part.sensors',
  switch: 'part.switch',
  tubes: 'part.tubes',
  fasteners: 'part.fasteners',
};

export interface PartInfo {
  title: string;
  subtitle: string | null;
  motor: MotorId | null;
}

/** Popisek dílu pro najetí myší: název dílu a u trysek číslo motoru s rolí. */
export function describePart(node: string, nodeByMotor: Partial<Record<MotorId, string>>, t: Translator): PartInfo {
  const thruster = /^thruster_(\d+)$/.exec(node);
  if (thruster) {
    const motor = motorForNode(nodeByMotor, node);
    return {
      title: t('part.thruster', { n: thruster[1], node }),
      subtitle: motor ? `M${motor} · ${t(`motorRole.${motor}`)}` : t('part.unassigned'),
      motor,
    };
  }
  const key = PART_KEYS[node];
  return { title: key ? t(key) : node, subtitle: node, motor: null };
}
