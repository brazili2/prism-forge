import { cn } from '../lib/cn';

export function Spinner({ className, label = 'Chargement' }: { className?: string; label?: string }) {
  return (
    <span role="status" aria-label={label} className={cn('inline-flex items-center justify-center', className)}>
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-violet-300/70 border-t-transparent" />
    </span>
  );
}
