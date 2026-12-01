import { Component, type ErrorInfo, type ReactNode } from 'react';
import { translate } from '@shared/i18n';
import { useSettings } from '../store/settings';

/** Pošle chybu do logu hlavního procesu (nikdy nevyhodí – chyba hlášení nesmí shodit UI). */
export function reportUiError(where: string, err: unknown, componentStack?: string): void {
  try {
    const e = err instanceof Error ? err : new Error(typeof err === 'string' ? err : JSON.stringify(err));
    window.viridis?.logError({ where, message: `${e.name}: ${e.message}`, stack: e.stack, componentStack });
  } catch {
    // nic
  }
}

/** Globální zachytávání chyb mimo React (události, časovače, promisy). Volá se jednou při startu. */
export function installGlobalErrorHandlers(): void {
  window.addEventListener('error', (e) => reportUiError('window', e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => reportUiError('promise', e.reason));
}

const tr = (key: Parameters<typeof translate>[1]) => translate(useSettings.getState().settings.language, key);

interface Props {
  /** Název do logu a do hlášky („kompas“, „dvojče“ …). */
  name: string;
  /**
   * `panel` = malé hlášení na místě panelu, zbytek obrazovky běží dál (video, ovládání);
   * `screen` = celá aplikace (poslední záchrana) s tlačítky Zkusit znovu / Znovu načíst / Logy.
   */
  variant?: 'panel' | 'screen';
  /** Vlastní náhrada (např. hlavička s tlačítkem Hladina, které musí zůstat). */
  fallback?: (retry: () => void) => ReactNode;
  className?: string;
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Chyba při vykreslení jednoho panelu nesmí shodit celou obrazovku PONOR: video, simulátor
 * a řídicí smyčka (heartbeat v DiveScreen) běží dál, místo panelu se ukáže hlášení s „Zkusit znovu“.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    reportUiError(this.props.name, error, info.componentStack ?? undefined);
  }

  private retry = (): void => this.setState({ error: null });

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.fallback) return this.props.fallback(this.retry);
    if (this.props.variant === 'screen') {
      return (
        <div className="crash" role="alert">
          <div className="crash__box">
            <div className="crash__code">ERR</div>
            <h1 className="crash__title">{tr('err.ui.title')}</h1>
            <p className="crash__text">{tr('err.ui.text')}</p>
            <pre className="crash__msg">{error.message}</pre>
            <div className="crash__actions">
              <button className="btn" onClick={this.retry}>
                {tr('err.ui.retry')}
              </button>
              <button className="btn btn--ghost" onClick={() => window.location.reload()}>
                {tr('err.ui.reload')}
              </button>
              <button className="btn btn--ghost" onClick={() => void window.viridis.openLogs()}>
                {tr('err.ui.logs')}
              </button>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className={`crash-panel ${this.props.className ?? ''}`} role="alert" title={`${this.props.name}: ${error.message}`}>
        <span className="crash-panel__label">{tr('err.ui.panel')}</span>
        <button className="btn btn--sm btn--ghost" onClick={this.retry} tabIndex={-1}>
          {tr('err.ui.retry')}
        </button>
      </div>
    );
  }
}
