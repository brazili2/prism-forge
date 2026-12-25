'use client';

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from '@prism-forge/ui';

/* ─────────────────────────────────────────────────────────────
 * WebGLErrorBoundary — filet de sécurité React autour de l'iframe
 * de prévisualisation. Attrape les erreurs de rendu du Builder
 * (ex: iframe bloquée, échec de montage) et propose un redémarrage.
 * Les erreurs *à l'intérieur* du code généré sont gérées par le
 * runtime sandbox (ErrorBoundary + webglcontextlost/restored).
 * ───────────────────────────────────────────────────────────── */

export interface WebGLErrorBoundaryProps {
  children: ReactNode;
  /** Incrémenté par le parent pour réinitialiser l'état d'erreur. */
  resetKey?: number;
  onReset?: () => void;
}

interface State {
  hasError: boolean;
  message: string;
}

export class WebGLErrorBoundary extends Component<WebGLErrorBoundaryProps, State> {
  override state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: unknown): State {
    const message = error instanceof Error ? error.message : String(error);
    return { hasError: true, message };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[Prism Forge] Erreur de la prévisualisation :', error, info.componentStack);
  }

  override componentDidUpdate(prevProps: WebGLErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, message: '' });
    }
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false, message: '' });
    this.props.onReset?.();
  };

  override render(): ReactNode {
    if (!this.state.hasError) return this.props.children;

    return (
      <div
        role="alert"
        className="flex h-full w-full flex-col items-center justify-center gap-4 bg-[radial-gradient(circle_at_50%_20%,#1b1433_0%,#07070c_65%)] p-6 text-center"
      >
        <div className="inline-flex items-center gap-2 rounded-full border border-amber-400/30 bg-amber-500/10 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-amber-200">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-300" />
          Prévisualisation interrompue
        </div>
        <h3 className="max-w-md text-lg font-semibold text-zinc-100">
          La prévisualisation n’a pas pu être affichée
        </h3>
        <p className="max-w-md text-[12.5px] leading-relaxed text-zinc-400">
          Une erreur est survenue dans le moteur de prévisualisation ou WebGL n’est pas disponible dans cet
          environnement. Vos fichiers sont intacts : réinitialisez l’aperçu pour relancer le rendu.
        </p>
        {this.state.message ? (
          <pre className="max-h-28 max-w-lg overflow-auto rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-left font-mono text-[11px] leading-relaxed text-rose-200">
            {this.state.message}
          </pre>
        ) : null}
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button variant="primary" size="sm" onClick={this.handleRetry}>
            Réinitialiser l’aperçu
          </Button>
          <a
            href="https://get.webgl.org/"
            target="_blank"
            rel="noreferrer noopener"
            className="rounded-lg px-3 py-1.5 text-xs font-medium text-zinc-400 underline-offset-4 transition-colors hover:text-zinc-200 hover:underline"
          >
            Tester WebGL dans mon navigateur
          </a>
        </div>
      </div>
    );
  }
}
