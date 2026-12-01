import type { ReactNode } from 'react';

interface PanelProps {
  /** Kód panelu jako na webu (A-01, B-02, …). */
  code: string;
  title: string;
  className?: string;
  actions?: ReactNode;
  children: ReactNode;
}

export function Panel({ code, title, className, actions, children }: PanelProps) {
  return (
    <section className={`panel${className ? ` ${className}` : ''}`}>
      <header className="panel__head">
        <span className="panel__code">{code}</span>
        <span className="panel__title">{title}</span>
        {actions && <span className="panel__actions">{actions}</span>}
      </header>
      {children}
    </section>
  );
}
