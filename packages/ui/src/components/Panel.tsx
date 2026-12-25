import * as React from 'react';
import { cn } from '../lib/cn';

export interface PanelProps extends React.HTMLAttributes<HTMLDivElement> {
  as?: 'div' | 'section' | 'aside';
}

export function Panel({ as: Tag = 'div', className, children, ...props }: PanelProps) {
  return (
    <Tag
      className={cn(
        'rounded-2xl border border-white/[0.08] bg-zinc-900/60 shadow-[0_20px_60px_-30px_rgba(0,0,0,0.9)] backdrop-blur-xl',
        className,
      )}
      {...props}
    >
      {children}
    </Tag>
  );
}

export function PanelHeader({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'flex h-11 shrink-0 items-center justify-between gap-3 border-b border-white/[0.06] px-3.5',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function PanelTitle({ className, children, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h2 className={cn('text-xs font-semibold uppercase tracking-[0.14em] text-zinc-400', className)} {...props}>
      {children}
    </h2>
  );
}
