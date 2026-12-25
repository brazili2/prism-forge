import * as React from 'react';
import { cn } from '../lib/cn';

export type BadgeTone = 'neutral' | 'violet' | 'emerald' | 'amber' | 'rose' | 'sky';

const tones: Record<BadgeTone, string> = {
  neutral: 'border-white/10 bg-white/[0.04] text-zinc-300',
  violet: 'border-violet-400/30 bg-violet-500/10 text-violet-200',
  emerald: 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200',
  amber: 'border-amber-400/30 bg-amber-500/10 text-amber-200',
  rose: 'border-rose-400/30 bg-rose-500/10 text-rose-200',
  sky: 'border-sky-400/30 bg-sky-500/10 text-sky-200',
};

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  dot?: boolean;
}

export function Badge({ tone = 'neutral', dot = false, className, children, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4',
        tones[tone],
        className,
      )}
      {...props}
    >
      {dot ? <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" /> : null}
      {children}
    </span>
  );
}
