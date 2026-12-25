'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@prism-forge/ui';
import { useBuilderStore, type LogLevel } from '@/stores/builder.store';
import { Icon } from './Icon';

const LEVEL_STYLE: Record<LogLevel, string> = {
  log: 'text-zinc-300',
  info: 'text-sky-300',
  warn: 'text-amber-300',
  error: 'text-rose-300',
  debug: 'text-zinc-500',
  system: 'text-violet-300',
};

const LEVEL_LABEL: Record<LogLevel, string> = {
  log: 'log',
  info: 'info',
  warn: 'warn',
  error: 'error',
  debug: 'debug',
  system: 'système',
};

function formatTime(timestamp: number): string {
  const date = new Date(timestamp);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function ConsolePanel({ className }: { className?: string }) {
  const logs = useBuilderStore((state) => state.logs);
  const open = useBuilderStore((state) => state.consoleOpen);
  const setConsoleOpen = useBuilderStore((state) => state.setConsoleOpen);
  const clearLogs = useBuilderStore((state) => state.clearLogs);
  const [onlyErrors, setOnlyErrors] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const visibleLogs = useMemo(
    () => (onlyErrors ? logs.filter((entry) => entry.level === 'error' || entry.level === 'warn') : logs),
    [logs, onlyErrors],
  );
  const errorCount = useMemo(() => logs.filter((entry) => entry.level === 'error').length, [logs]);

  useEffect(() => {
    if (!open) return;
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [visibleLogs, open]);

  return (
    <section
      aria-label="Console de prévisualisation"
      className={cn('flex shrink-0 flex-col border-t border-white/[0.06] bg-[#0a0a10]', className)}
    >
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 px-2.5">
        <button
          type="button"
          onClick={() => setConsoleOpen(!open)}
          aria-expanded={open}
          className="inline-flex items-center gap-2 rounded-md px-1 py-0.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-400 transition-colors hover:text-zinc-200"
        >
          <Icon name={open ? 'chevron-down' : 'chevron-right'} size={12} className="text-zinc-600" />
          <Icon name="terminal" size={13} />
          Console
          <span className="rounded-full bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium tabular-nums tracking-normal text-zinc-400">
            {logs.length}
          </span>
          {errorCount > 0 ? (
            <span className="rounded-full border border-rose-400/30 bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-medium tabular-nums tracking-normal text-rose-200">
              {errorCount} erreur{errorCount > 1 ? 's' : ''}
            </span>
          ) : null}
        </button>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setOnlyErrors((value) => !value)}
            aria-pressed={onlyErrors}
            className={cn(
              'rounded-md px-2 py-1 text-[10px] font-medium transition-colors',
              onlyErrors
                ? 'bg-amber-500/15 text-amber-200'
                : 'text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-300',
            )}
          >
            Erreurs &amp; alertes
          </button>
          <button
            type="button"
            onClick={clearLogs}
            disabled={logs.length === 0}
            className="rounded-md px-2 py-1 text-[10px] font-medium text-zinc-500 transition-colors hover:bg-white/[0.06] hover:text-zinc-300 disabled:opacity-30"
          >
            Effacer
          </button>
        </div>
      </div>

      {open ? (
        <div
          ref={scrollRef}
          role="log"
          aria-live="polite"
          aria-relevant="additions"
          className="h-40 overflow-y-auto border-t border-white/[0.05] px-3 py-2 font-mono text-[11px] leading-5"
        >
          {visibleLogs.length === 0 ? (
            <p className="py-6 text-center font-sans text-[11px] text-zinc-600">
              {onlyErrors
                ? 'Aucune erreur ni alerte pour le moment.'
                : 'Les logs console, erreurs d’exécution et métriques du sandbox apparaîtront ici.'}
            </p>
          ) : (
            <ul className="space-y-0.5">
              {visibleLogs.map((entry) => (
                <li key={entry.id} className="flex gap-2">
                  <span className="shrink-0 select-none text-zinc-600">{formatTime(entry.timestamp)}</span>
                  <span className={cn('w-12 shrink-0 select-none text-[10px] uppercase', LEVEL_STYLE[entry.level])}>
                    {LEVEL_LABEL[entry.level]}
                  </span>
                  <span className={cn('min-w-0 flex-1 whitespace-pre-wrap break-words', LEVEL_STYLE[entry.level])}>
                    {entry.text}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}
