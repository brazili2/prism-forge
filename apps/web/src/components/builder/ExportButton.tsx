'use client';

import { useState } from 'react';
import { Button, cn } from '@prism-forge/ui';
import { downloadProjectZip, slugifyFilename } from '@/lib/zip';
import { useBuilderStore } from '@/stores/builder.store';
import { Icon } from './Icon';

export function ExportButton({ className, compact = false }: { className?: string; compact?: boolean }) {
  const files = useBuilderStore((state) => state.files);
  const title = useBuilderStore((state) => state.title);
  const status = useBuilderStore((state) => state.status);
  const addLog = useBuilderStore((state) => state.addLog);
  const [busy, setBusy] = useState(false);

  const handleExport = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const count = Object.keys(files).length;
      await downloadProjectZip(files, title);
      addLog('system', `Archive ZIP générée (${count} fichiers) : ${slugifyFilename(title)}.zip`);
    } catch (error) {
      addLog(
        'error',
        `Échec de l’export ZIP : ${error instanceof Error ? error.message : 'erreur inconnue'}`,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button
      variant="secondary"
      size={compact ? 'sm' : 'md'}
      onClick={() => void handleExport()}
      loading={busy}
      disabled={status === 'streaming'}
      className={cn(className)}
      title="Télécharger le projet complet au format ZIP (100 % côté navigateur)"
    >
      {!busy ? <Icon name="download" size={15} /> : null}
      <span>{compact ? 'ZIP' : 'Exporter .zip'}</span>
    </Button>
  );
}
