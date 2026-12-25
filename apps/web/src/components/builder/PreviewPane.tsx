'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BUILDER_MESSAGE_SOURCE,
  SANDBOX_MESSAGE_SOURCE,
  STARTER_ENTRY,
  type BuilderToSandboxMessage,
  type SandboxToBuilderMessage,
} from '@prism-forge/shared-types';
import { cn } from '@prism-forge/ui';
import { SANDBOX_URL } from '@/lib/api';
import { useBuilderStore } from '@/stores/builder.store';
import { ConsolePanel } from './ConsolePanel';
import { DeviceToolbar } from './DeviceToolbar';
import { WebGLErrorBoundary } from './WebGLErrorBoundary';

/* ─────────────────────────────────────────────────────────────
 * PreviewPane — iframe sandbox opaque (sandbox="allow-scripts",
 * sans allow-same-origin) + pont postMessage typé.
 *
 *  Builder → Sandbox : run, pause, reset
 *  Sandbox → Builder : ready, running, rendered, console, error,
 *                      webgl-context-lost/restored, webgl-unavailable,
 *                      paused, metrics (FPS)
 *
 * Le projet n'est (re)lancé que lorsque le stream est terminé, avec
 * un debounce pour l'édition manuelle. Pause fige CSS + timelines
 * GSAP ; Reset remonte l'iframe (nouveau runtime vierge).
 * ───────────────────────────────────────────────────────────── */

const RUN_DEBOUNCE_MS = 800;
const SLOW_LOAD_MS = 12_000;

export function PreviewPane({ className }: { className?: string }) {
  const files = useBuilderStore((state) => state.files);
  const status = useBuilderStore((state) => state.status);
  const statusMessage = useBuilderStore((state) => state.statusMessage);
  const previewNonce = useBuilderStore((state) => state.previewNonce);
  const paused = useBuilderStore((state) => state.paused);
  const device = useBuilderStore((state) => state.device);
  const resetPreview = useBuilderStore((state) => state.resetPreview);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [ready, setReady] = useState(false);
  const [loadSlow, setLoadSlow] = useState(false);
  const [running, setRunning] = useState(false);
  const runCounterRef = useRef(0);
  const lastRunIdRef = useRef<string | null>(null);

  const post = useCallback((message: BuilderToSandboxMessage): void => {
    // Cible "*" obligatoire : l'iframe sandboxée sans allow-same-origin a une origine opaque ("null").
    iframeRef.current?.contentWindow?.postMessage(message, '*');
  }, []);

  // Reset (nouvelle iframe montée via key={previewNonce}) : on attend un nouveau "ready".
  useEffect(() => {
    setReady(false);
    setRunning(false);
    setLoadSlow(false);
    lastRunIdRef.current = null;
  }, [previewNonce]);

  // Alerte si le runtime (CDN esm.sh / Tailwind / Babel) met trop de temps à charger.
  useEffect(() => {
    if (ready) return;
    const timer = window.setTimeout(() => setLoadSlow(true), SLOW_LOAD_MS);
    return () => window.clearTimeout(timer);
  }, [ready, previewNonce]);

  // Canal de messages sandbox → builder.
  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      const iframe = iframeRef.current;
      // Contrôle de source : seule la fenêtre de notre iframe peut nous parler.
      if (!iframe || event.source !== iframe.contentWindow) return;
      const data = event.data as { source?: unknown; type?: unknown } | null;
      if (!data || typeof data !== 'object' || data.source !== SANDBOX_MESSAGE_SOURCE) return;
      const message = data as unknown as SandboxToBuilderMessage;
      const store = useBuilderStore.getState();

      switch (message.type) {
        case 'ready': {
          setReady(true);
          setLoadSlow(false);
          break;
        }
        case 'running': {
          setRunning(true);
          break;
        }
        case 'rendered': {
          if (message.runId === lastRunIdRef.current) setRunning(false);
          store.addLog('system', `Aperçu rendu en ${message.durationMs} ms.`);
          break;
        }
        case 'console': {
          store.addLog(message.level, message.args.join(' ') || '(vide)');
          break;
        }
        case 'error': {
          if (!message.runId || message.runId === lastRunIdRef.current) {
            setRunning(false);
            store.addLog('error', message.message);
          }
          break;
        }
        case 'webgl-context-lost': {
          store.setWebglStatus('context-lost');
          store.addLog('warn', 'Contexte WebGL perdu — attente de la restauration automatique…');
          break;
        }
        case 'webgl-context-restored': {
          store.setWebglStatus('ok');
          store.addLog('system', 'Contexte WebGL restauré.');
          break;
        }
        case 'webgl-unavailable': {
          store.setWebglStatus('unavailable');
          store.addLog('warn', `WebGL indisponible : ${message.reason}`);
          break;
        }
        case 'metrics': {
          if (typeof message.fps === 'number' && Number.isFinite(message.fps)) store.setFps(message.fps);
          break;
        }
        case 'paused':
          break;
        default:
          break;
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Exécution automatique : uniquement hors streaming, après debounce.
  useEffect(() => {
    if (!ready || status === 'streaming') return;
    const timer = window.setTimeout(() => {
      const iframe = iframeRef.current;
      if (!iframe?.contentWindow) return;
      runCounterRef.current += 1;
      const runId = `${previewNonce}-${runCounterRef.current}`;
      lastRunIdRef.current = runId;
      setRunning(true);
      post({
        source: BUILDER_MESSAGE_SOURCE,
        type: 'run',
        runId,
        files: useBuilderStore.getState().files,
        entry: STARTER_ENTRY,
      });
      // Le runtime réinitialise l'état de pause à chaque run : on le réapplique s'il y a lieu.
      if (useBuilderStore.getState().paused) {
        post({ source: BUILDER_MESSAGE_SOURCE, type: 'pause', paused: true });
      }
    }, RUN_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [ready, status, files, previewNonce, post]);

  // Pause / reprise transmise au runtime (CSS animations + timeline GSAP globale).
  useEffect(() => {
    if (!ready) return;
    post({ source: BUILDER_MESSAGE_SOURCE, type: 'pause', paused });
  }, [paused, ready, post]);

  const streaming = status === 'streaming';

  return (
    <section className={cn('flex min-h-0 min-w-0 flex-col bg-[#08080e]', className)} aria-label="Prévisualisation">
      <DeviceToolbar />

      <div className="pf-grid-bg relative flex min-h-0 flex-1 justify-center overflow-hidden bg-[#06060a]">
        <WebGLErrorBoundary resetKey={previewNonce} onReset={resetPreview}>
          <div
            className={cn(
              'relative h-full overflow-hidden bg-[#07070c] transition-[width] duration-300 ease-out',
              device === 'desktop' && 'w-full',
              device === 'tablet' &&
                'w-[768px] max-w-full md:my-3 md:h-[calc(100%-1.5rem)] md:rounded-2xl md:border md:border-white/10 md:shadow-[0_24px_80px_-24px_rgba(0,0,0,0.9)]',
              device === 'mobile' &&
                'w-[390px] max-w-full md:my-3 md:h-[calc(100%-1.5rem)] md:rounded-[28px] md:border md:border-white/10 md:shadow-[0_24px_80px_-24px_rgba(0,0,0,0.9)]',
            )}
          >
            <iframe
              key={previewNonce}
              ref={iframeRef}
              src={SANDBOX_URL}
              title="Prévisualisation du projet généré"
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              className="h-full w-full border-0 bg-transparent"
            />

            {/* Chargement initial du runtime sandbox */}
            {!ready ? (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-[#07070c] p-6 text-center">
                <span className="h-5 w-5 animate-spin rounded-full border-2 border-violet-300/70 border-t-transparent" />
                <p className="text-xs text-zinc-400">Chargement du runtime sandbox…</p>
                {loadSlow ? (
                  <>
                    <p className="max-w-xs text-[11px] leading-relaxed text-zinc-500">
                      Le chargement des modules (React, Three.js) depuis esm.sh / jsDelivr est plus lent que prévu.
                      Vérifiez votre connexion puis réessayez.
                    </p>
                    <button
                      type="button"
                      onClick={resetPreview}
                      className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-[11px] font-medium text-zinc-200 transition-colors hover:bg-white/[0.08]"
                    >
                      Recharger le sandbox
                    </button>
                  </>
                ) : null}
              </div>
            ) : null}

            {/* Bandeau de génération en cours (l'ancien aperçu reste visible) */}
            {streaming ? (
              <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-center bg-gradient-to-b from-black/70 to-transparent px-4 pb-8 pt-3">
                <div className="inline-flex max-w-full items-center gap-2 rounded-full border border-violet-400/30 bg-[#120d24]/95 px-3.5 py-1.5 text-[11px] font-medium text-violet-100 shadow-lg backdrop-blur">
                  <span className="h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-violet-300/70 border-t-transparent" />
                  <span className="truncate">{statusMessage || 'Génération en cours…'}</span>
                </div>
              </div>
            ) : null}

            {/* Fin trait animée pendant l'exécution du module compilé */}
            {ready && running && !streaming ? (
              <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5 overflow-hidden">
                <div className="pf-shimmer h-full w-full bg-gradient-to-r from-transparent via-violet-400 to-transparent" />
              </div>
            ) : null}
          </div>
        </WebGLErrorBoundary>
      </div>

      <ConsolePanel />
    </section>
  );
}
