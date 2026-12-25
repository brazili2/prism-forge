'use client';

import { cn } from '@prism-forge/ui';
import { useBuilderStore } from '@/stores/builder.store';
import { Icon } from './Icon';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

/**
 * Affiche le résultat de la validation anti-backend / anti-secrets /
 * anti-assets cassés renvoyé par l'API (événement SSE `validation`).
 * Un clic sur une issue localise le fichier dans l'éditeur.
 */
export function ValidationPanel({ className }: { className?: string }) {
  const validation = useBuilderStore((state) => state.validation);
  const files = useBuilderStore((state) => state.files);
  const selectFile = useBuilderStore((state) => state.selectFile);
  const status = useBuilderStore((state) => state.status);

  if (!validation) return null;
  if (status === 'streaming') return null;

  const errors = validation.issues.filter((issue) => issue.severity === 'error');
  const warnings = validation.issues.filter((issue) => issue.severity === 'warning');
  const ok = validation.ok;

  return (
    <section
      aria-label="Résultat de la validation"
      className={cn(
        'shrink-0 border-t px-3 py-2.5',
        ok ? 'border-emerald-400/10 bg-emerald-500/[0.04]' : 'border-rose-400/15 bg-rose-500/[0.06]',
        className,
      )}
    >
      <div className="flex items-center gap-2">
        <span
          className={cn(
            'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full',
            ok ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300',
          )}
        >
          <Icon name={ok ? 'check' : 'alert'} size={12} />
        </span>
        <p className={cn('min-w-0 flex-1 text-[11.5px] font-semibold', ok ? 'text-emerald-200' : 'text-rose-200')}>
          {ok
            ? `Validation réussie${warnings.length > 0 ? ` — ${warnings.length} avertissement${warnings.length > 1 ? 's' : ''}` : ''}`
            : `Validation bloquée — ${errors.length} erreur${errors.length > 1 ? 's' : ''}`}
        </p>
        <span className="shrink-0 text-[10px] tabular-nums text-zinc-500">
          {validation.stats.files} fichiers · {formatBytes(validation.stats.bytes)}
        </span>
      </div>

      {validation.issues.length > 0 ? (
        <ul className="mt-2 max-h-36 space-y-1 overflow-y-auto pr-1">
          {[...errors, ...warnings].map((issue, index) => {
            const canOpen = Boolean(issue.path && Object.prototype.hasOwnProperty.call(files, issue.path));
            const content = (
              <>
                <span
                  className={cn(
                    'mt-0.5 shrink-0 rounded px-1 py-px font-mono text-[9.5px] font-semibold uppercase tracking-wide',
                    issue.severity === 'error'
                      ? 'bg-rose-500/15 text-rose-200'
                      : 'bg-amber-500/15 text-amber-200',
                  )}
                >
                  {issue.code}
                </span>
                <span className="min-w-0 flex-1 text-[11px] leading-4 text-zinc-300">
                  {issue.message}
                  {issue.path ? (
                    <span className="mt-0.5 block font-mono text-[10px] text-zinc-500">
                      {issue.path}
                      {issue.line ? `:${issue.line}` : ''}
                    </span>
                  ) : null}
                </span>
              </>
            );
            return (
              <li key={`${issue.code}-${issue.path ?? 'global'}-${issue.line ?? 0}-${index}`}>
                {canOpen && issue.path ? (
                  <button
                    type="button"
                    onClick={() => selectFile(issue.path!)}
                    className="flex w-full items-start gap-2 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-white/[0.05]"
                    title={`Ouvrir ${issue.path} dans l’éditeur`}
                  >
                    {content}
                  </button>
                ) : (
                  <div className="flex items-start gap-2 px-1.5 py-1">{content}</div>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
