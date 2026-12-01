import { useCallback, useState } from 'react';
import { useAttitude, useDrive, useProfile } from '../../lib/hooks';
import { useT } from '../../lib/i18n';
import { useRovAsset } from '../../lib/rovModel';
import { useSettings } from '../../store/settings';
import { useUi } from '../../store/ui';
import { Panel } from '../Panel';
import { describePart } from './parts';
import { PlanView } from './PlanView';
import { Rov3D } from './Rov3D';

interface HoverState {
  part: string;
  x: number;
  y: number;
}

/** B-01 DIGITÁLNÍ DVOJČE: 3D model nebo půdorys, trysky svítí podle PWM, najetí ukáže díl a roli motoru. */
export function TwinPanel() {
  const t = useT();
  const profile = useProfile();
  const mode = useSettings((s) => s.settings.twinMode);
  const updateSettings = useSettings((s) => s.update);
  const state = useRovAsset(profile.model.file, 'full');
  const attitude = useAttitude();
  const drive = useDrive();
  const selectedNode = useUi((s) => s.selectedNode);
  const [hover, setHover] = useState<HoverState | null>(null);

  const onHover = useCallback((part: string | null, x: number, y: number) => {
    setHover(part ? { part, x, y } : null);
  }, []);

  const onSelect = useCallback((node: string) => {
    if (!node.startsWith('thruster_')) return;
    const ui = useUi.getState();
    ui.selectNode(node);
    ui.openDrawer('mixer');
  }, []);

  const info = hover ? describePart(hover.part, drive.nodeByMotor, t) : null;

  return (
    <Panel
      code="B-01"
      title={t('twin.title')}
      className="twin"
      actions={
        <div className="seg" role="tablist" aria-label={t('twin.view')}>
          <button role="tab" aria-selected={mode === '3d'} className={mode === '3d' ? 'is-on' : ''} onClick={() => updateSettings({ twinMode: '3d' })}>
            3D
          </button>
          <button role="tab" aria-selected={mode === 'plan'} className={mode === 'plan' ? 'is-on' : ''} onClick={() => updateSettings({ twinMode: 'plan' })}>
            {t('twin.plan')}
          </button>
        </div>
      }
    >
      <div className="twin__stage">
        {state.status === 'loading' && <div className="twin__note">{t('twin.loading')}</div>}
        {state.status === 'error' && <div className="twin__note twin__note--err">{t('twin.loadError', { message: state.message })}</div>}
        {state.status === 'ready' && mode === '3d' && (
          <Rov3D
            asset={state.asset}
            glow={drive.glow}
            pump={drive.pump}
            attitude={attitude}
            interactive
            xray
            hovered={hover?.part ?? null}
            onHover={onHover}
            onSelect={onSelect}
          />
        )}
        {state.status === 'ready' && mode === 'plan' && state.asset.plan && (
          <PlanView
            layout={state.asset.plan}
            nodeByMotor={drive.nodeByMotor}
            glow={drive.glow}
            selectedNode={selectedNode}
            onHover={onHover}
            onSelect={onSelect}
          />
        )}
      </div>
      {info && hover && (
        <div className="tooltip" style={{ left: hover.x + 14, top: hover.y + 14 }}>
          <div className="tooltip__title">{info.title}</div>
          {info.subtitle && <div className="tooltip__sub">{info.subtitle}</div>}
        </div>
      )}
    </Panel>
  );
}
