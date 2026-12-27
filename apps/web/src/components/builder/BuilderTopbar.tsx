'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { MODE_LABELS, type ValidationIssue } from '@prism-forge/shared-types';
import { Badge, Button, cn } from '@prism-forge/ui';
import { ApiError, errorMessage, projectsApi } from '@/lib/api';
import { defaultProjectTitle, useBuilderStore } from '@/stores/builder.store';
import { ExportButton } from './ExportButton';
import { Icon } from './Icon';

export interface BuilderTopbarProps {
  onOpenAgent?: () => void;
}

export function BuilderTopbar({ onOpenAgent }: BuilderTopbarProps) {
  const projectId = useBuilderStore((state) => state.projectId);
  const title = useBuilderStore((state) => state.title);
  const mode = useBuilderStore((state) => state.mode);
  const dirty = useBuilderStore((state) => state.dirty);
  const status = useBuilderStore((state) => state.status);
  const setTitle = useBuilderStore((state) => state.setTitle);

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const savingRef = useRef(false);
  const saveRef = useRef<() => Promise<void>>(async () => undefined);

  const save = useCallback(async (): Promise<void> => {
    if (savingRef.current) return;
    const state = useBuilderStore.getState();
    if (state.status === 'streaming') return;
    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    const cleanTitle = state.title.trim().length > 0 ? state.title.trim() : defaultProjectTitle(state.mode);
    try {
      const payload = { title: cleanTitle, mode: state.mode, files: state.files };
      const project = state.projectId
        ? (await projectsApi.update(state.projectId, payload)).project
        : (await projectsApi.create(payload)).project;
      useBuilderStore.getState().markSaved({ projectId: project.id, title: project.title });
      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        url.searchParams.set('project', project.id);
        url.searchParams.delete('new');
        url.searchParams.delete('mode');
        url.searchParams.delete('template');
        url.searchParams.delete('prompt');
        window.history.replaceState(null, '', `${url.pathname}${url.search}`);
      }
    } catch (caught) {
      let message = errorMessage(caught);
      if (caught instanceof ApiError && caught.status === 422) {
        const details = caught.details as { issues?: ValidationIssue[] } | undefined;
        if (Array.isArray(details?.issues)) {
          useBuilderStore.setState({
            validation: {
              ok: false,
              issues: details.issues,
              stats: {
                files: Object.keys(state.files).length,
                bytes: Object.values(state.files).reduce((total, content) => total + content.length, 0),
              },
            },
          });
          message = 'Validation bloquée : corrigez les erreurs signalées avant d’enregistrer.';
        }
      }
      setSaveError(message);
      useBuilderStore.getState().addLog('error', `Enregistrement impossible : ${message}`);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, []);

  useEffect(() => {
    saveRef.current = save;
  }, [save]);

  // Ctrl+S / Cmd+S
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void saveRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Auto-dismiss de l'erreur d'enregistrement
  useEffect(() => {
    if (!saveError) return;
    const timer = window.setTimeout(() => setSaveError(null), 9_000);
    return () => window.clearTimeout(timer);
  }, [saveError]);

  const streaming = status === 'streaming';
  const canSave = !streaming && !saving && (dirty || projectId === null);

  return (
    <header className="relative z-30 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/[0.07] bg-[#09090f]/95 px-2.5 backdrop-blur sm:px-3.5">
      <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2.5">
        <Link
          href="/dashboard"
          title="Retour au tableau de bord"
          aria-label="Retour au tableau de bord"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-white"
        >
          <Icon name="arrow-left" size={16} />
        </Link>

        <Link href="/" className="hidden shrink-0 items-center gap-2 md:flex" aria-label="Prism Forge — accueil">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500 to-indigo-500 shadow-[0_0_20px_-4px_rgba(139,92,246,0.8)]">
            <Icon name="cube" size={15} className="text-white" />
          </span>
          <span className="text-[13px] font-semibold tracking-tight text-zinc-100">Prism Forge</span>
        </Link>

        <span aria-hidden="true" className="hidden text-zinc-700 md:inline">
          /
        </span>

        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            onBlur={() => {
              if (title.trim().length === 0) setTitle(defaultProjectTitle(mode));
            }}
            maxLength={120}
            aria-label="Titre du projet"
            spellCheck={false}
            placeholder="Titre du projet"
            className="w-full min-w-0 max-w-[280px] truncate rounded-lg border border-transparent bg-transparent px-1.5 py-1 text-[13px] font-semibold text-zinc-100 transition-colors placeholder:text-zinc-600 hover:border-white/10 focus:border-violet-400/50 focus:bg-black/30 focus:outline-none"
          />
          {dirty ? (
            <span
              title="Modifications non enregistrées (Ctrl+S)"
              aria-label="Modifications non enregistrées"
              className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400"
            />
          ) : null}
        </div>

        <Badge tone="violet" className="hidden shrink-0 lg:inline-flex">
          {MODE_LABELS[mode]}
        </Badge>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        {streaming ? (
          <span className="hidden items-center gap-1.5 text-[11px] font-medium text-violet-200 sm:inline-flex">
            <span className="h-3 w-3 animate-spin rounded-full border-2 border-violet-300/70 border-t-transparent" />
            Génération…
          </span>
        ) : null}

        {onOpenAgent ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={onOpenAgent}
            title="Ouvrir l’agent Continue"
            aria-label="Ouvrir Agent Continue"
          >
            <Icon name="terminal" size={14} />
            <span className="hidden md:inline">Agent Continue</span>
          </Button>
        ) : null}

        <Button
          variant="secondary"
          size="sm"
          onClick={() => void save()}
          loading={saving}
          disabled={!canSave}
          title={streaming ? 'Enregistrement impossible pendant la génération' : 'Enregistrer le projet (Ctrl+S)'}
          aria-label="Enregistrer le projet"
        >
          {!saving ? <Icon name="save" size={14} /> : null}
          <span className="hidden sm:inline">{saving ? 'Enregistrement…' : 'Enregistrer'}</span>
        </Button>

        <ExportButton compact />
      </div>

      {saveError ? (
        <div
          role="alert"
          className={cn(
            'absolute right-3 top-[calc(100%+8px)] z-50 flex max-w-sm items-start gap-2 rounded-xl border border-rose-400/25 bg-[#1a0d13] px-3 py-2 text-[11.5px] leading-relaxed text-rose-100 shadow-2xl',
          )}
        >
          <Icon name="alert" size={14} className="mt-0.5 shrink-0 text-rose-300" />
          <p className="min-w-0 flex-1">{saveError}</p>
          <button
            type="button"
            onClick={() => setSaveError(null)}
            aria-label="Masquer l’erreur d’enregistrement"
            className="shrink-0 rounded-md p-0.5 text-rose-300/70 hover:bg-white/[0.06] hover:text-rose-100"
          >
            <Icon name="x" size={13} />
          </button>
        </div>
      ) : null}
    </header>
  );
}
