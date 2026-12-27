'use client';

import { useEffect } from 'react';
import { cn } from '@prism-forge/ui';
import { AgentContinuePanel } from './AgentContinuePanel';

export interface AgentDrawerProps {
  open: boolean;
  onClose: () => void;
  files?: Record<string, string>;
  context?: string;
}

export function AgentDrawer({ open, onClose, files, context }: AgentDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Agent Continue">
      <button
        type="button"
        aria-label="Fermer Agent Continue"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/55 backdrop-blur-[2px]"
      />
      <aside
        className={cn(
          'relative z-10 flex h-full w-full max-w-xl flex-col border-l border-white/[0.08] bg-[#0a0a11] shadow-[-24px_0_80px_-30px_rgba(0,0,0,0.95)]',
        )}
      >
        <AgentContinuePanel className="h-full" files={files} context={context} onClose={onClose} />
      </aside>
    </div>
  );
}
