'use client';

import {
  GENERATION_MODES,
  MODE_DESCRIPTIONS,
  MODE_LABELS,
  type GenerationMode,
} from '@prism-forge/shared-types';
import { cn } from '@prism-forge/ui';
import { Icon, type IconName } from './Icon';

const MODE_ICONS: Record<GenerationMode, IconName> = {
  'ui-2d': 'layout',
  '3d-scene': 'cube',
  'motion-landing': 'motion',
};

export interface ModeSelectorProps {
  value: GenerationMode;
  onChange: (mode: GenerationMode) => void;
  disabled?: boolean;
  className?: string;
  /** Affiche la description du mode sous le libellé. */
  showDescription?: boolean;
}

export function ModeSelector({
  value,
  onChange,
  disabled = false,
  className,
  showDescription = false,
}: ModeSelectorProps) {
  return (
    <div
      role="radiogroup"
      aria-label="Mode de génération"
      className={cn('grid grid-cols-3 gap-1.5', className)}
    >
      {GENERATION_MODES.map((mode) => {
        const active = mode === value;
        return (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled}
            title={MODE_DESCRIPTIONS[mode]}
            onClick={() => onChange(mode)}
            className={cn(
              'group flex min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl border px-2 py-2.5 text-center transition-colors duration-150',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950',
              'disabled:cursor-not-allowed disabled:opacity-50',
              active
                ? 'border-violet-400/50 bg-violet-500/15 text-violet-100 shadow-[0_0_24px_-12px_rgba(139,92,246,0.9)]'
                : 'border-white/[0.07] bg-white/[0.02] text-zinc-400 hover:border-white/15 hover:bg-white/[0.05] hover:text-zinc-200',
            )}
          >
            <Icon name={MODE_ICONS[mode]} size={18} className={active ? 'text-violet-300' : 'text-zinc-500 group-hover:text-zinc-300'} />
            <span className="truncate text-[11px] font-semibold leading-4">{MODE_LABELS[mode]}</span>
            {showDescription ? (
              <span className="hidden text-[10px] font-normal leading-4 text-zinc-500 sm:block">
                {MODE_DESCRIPTIONS[mode]}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
