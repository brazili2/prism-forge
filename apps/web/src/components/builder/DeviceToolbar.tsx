'use client';

import { cn } from '@prism-forge/ui';
import { useBuilderStore, type BuilderDevice } from '@/stores/builder.store';
import { Icon, type IconName } from './Icon';

const DEVICES: { id: BuilderDevice; label: string; icon: IconName; width: string }[] = [
  { id: 'desktop', label: 'Bureau', icon: 'monitor', width: '100 %' },
  { id: 'tablet', label: 'Tablette', icon: 'tablet', width: '768 px' },
  { id: 'mobile', label: 'Mobile', icon: 'smartphone', width: '390 px' },
];

export function DeviceToolbar({ className }: { className?: string }) {
  const device = useBuilderStore((state) => state.device);
  const paused = useBuilderStore((state) => state.paused);
  const fps = useBuilderStore((state) => state.fps);
  const webglStatus = useBuilderStore((state) => state.webglStatus);
  const status = useBuilderStore((state) => state.status);
  const setDevice = useBuilderStore((state) => state.setDevice);
  const togglePaused = useBuilderStore((state) => state.togglePaused);
  const resetPreview = useBuilderStore((state) => state.resetPreview);

  const streaming = status === 'streaming';
  const fpsTone =
    fps === null ? 'text-zinc-500' : fps >= 50 ? 'text-emerald-300' : fps >= 30 ? 'text-amber-300' : 'text-rose-300';

  return (
    <div
      className={cn(
        'flex h-11 shrink-0 items-center justify-between gap-2 border-b border-white/[0.06] bg-[#0d0d15]/90 px-2.5',
        className,
      )}
    >
      {/* Périphériques */}
      <div role="group" aria-label="Taille de prévisualisation" className="flex items-center gap-0.5 rounded-lg bg-black/30 p-0.5">
        {DEVICES.map((item) => {
          const active = device === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              aria-label={`Aperçu ${item.label} (${item.width})`}
              title={`${item.label} — ${item.width}`}
              onClick={() => setDevice(item.id)}
              className={cn(
                'inline-flex h-7 w-8 items-center justify-center rounded-md transition-colors',
                active
                  ? 'bg-white/[0.1] text-white shadow-sm'
                  : 'text-zinc-500 hover:bg-white/[0.05] hover:text-zinc-200',
              )}
            >
              <Icon name={item.icon} size={15} />
            </button>
          );
        })}
      </div>

      {/* Lecture / Pause / Reset */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={togglePaused}
          aria-pressed={paused}
          title={paused ? 'Reprendre les animations' : 'Mettre les animations en pause'}
          className={cn(
            'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-medium transition-colors',
            paused
              ? 'border-amber-400/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
              : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/[0.08] hover:text-white',
          )}
        >
          <Icon name={paused ? 'play' : 'pause'} size={13} />
          <span className="hidden sm:inline">{paused ? 'Reprendre' : 'Pause'}</span>
        </button>
        <button
          type="button"
          onClick={resetPreview}
          title="Redémarrer la prévisualisation (réinitialise le runtime, la caméra et l’état)"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 text-[11px] font-medium text-zinc-300 transition-colors hover:bg-white/[0.08] hover:text-white"
        >
          <Icon name="reset" size={13} />
          <span className="hidden sm:inline">Réinitialiser</span>
        </button>
      </div>

      {/* Métriques */}
      <div className="flex items-center gap-2 text-[10px] font-medium tabular-nums">
        <span
          className={cn('inline-flex items-center gap-1', fpsTone)}
          title="Images par seconde mesurées dans le sandbox"
        >
          <span className={cn('h-1.5 w-1.5 rounded-full', fps === null ? 'bg-zinc-600' : 'bg-current')} />
          {fps === null ? '—' : fps} FPS
        </span>
        {webglStatus === 'unavailable' ? (
          <span
            className="inline-flex items-center gap-1 rounded-full border border-rose-400/30 bg-rose-500/10 px-1.5 py-0.5 text-rose-200"
            title="WebGL n’est pas disponible dans ce navigateur ou sur ce GPU"
          >
            WebGL indisponible
          </span>
        ) : webglStatus === 'context-lost' ? (
          <span
            className="inline-flex items-center gap-1 rounded-full border border-amber-400/30 bg-amber-500/10 px-1.5 py-0.5 text-amber-200"
            title="Le contexte WebGL a été perdu ; restauration automatique en cours"
          >
            Contexte WebGL perdu
          </span>
        ) : streaming ? (
          <span className="inline-flex items-center gap-1 text-violet-300">
            <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-violet-400" />
            génération
          </span>
        ) : null}
      </div>
    </div>
  );
}
