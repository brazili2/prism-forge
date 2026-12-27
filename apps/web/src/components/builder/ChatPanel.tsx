'use client';

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { DEFAULT_LIMITS, MODE_LABELS } from '@prism-forge/shared-types';
import { Badge, Button, cn } from '@prism-forge/ui';
import { useAiStream } from '@/hooks/useAiStream';
import { buildAssistantAgentRequest, type AssistantAgentRequest } from '@/lib/agentApi';
import { getVisibleGenerationError, isMaskedGenerationError } from '@/lib/generationErrors';
import { PROMPT_TEMPLATES, type PromptTemplate } from '@/lib/templates';
import { useBuilderStore } from '@/stores/builder.store';
import { Icon } from './Icon';
import { ModeSelector } from './ModeSelector';
import { ValidationPanel } from './ValidationPanel';

interface ChatEntry {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  tone?: 'neutral' | 'error' | 'success';
}

let entryCounter = 0;
function nextEntryId(): string {
  entryCounter += 1;
  return `entry-${Date.now()}-${entryCounter}`;
}

function welcomeEntry(): ChatEntry {
  return {
    id: nextEntryId(),
    role: 'assistant',
    content:
      'Décrivez la scène 3D, l’interface ou la landing animée à générer. Précisez l’ambiance, les sections, les interactions et les contraintes : je produis des fichiers React/TypeScript complets, validés et prévisualisables immédiatement.',
  };
}

export interface ChatPanelProps {
  className?: string;
  /** Prompt pré-rempli (ex: modèle choisi depuis le Dashboard). */
  initialPrompt?: string | null;
  /** Modèle à mettre en évidence (chip actif). */
  initialTemplateId?: string | null;
  /** Délègue la génération à Agent Continue (case « Utiliser l’agent Continue »). */
  onRunAgent?: (request: AssistantAgentRequest) => void;
  /** Pré-remplit le prompt après un repli depuis Agent Continue. */
  assistantPrefill?: { id: number; prompt: string } | null;
}

export function ChatPanel({
  className,
  initialPrompt = null,
  initialTemplateId = null,
  onRunAgent,
  assistantPrefill = null,
}: ChatPanelProps) {
  const mode = useBuilderStore((state) => state.mode);
  const projectId = useBuilderStore((state) => state.projectId);
  const status = useBuilderStore((state) => state.status);
  const statusMessage = useBuilderStore((state) => state.statusMessage);
  const streamingPaths = useBuilderStore((state) => state.streamingPaths);
  const modifiedPaths = useBuilderStore((state) => state.modifiedPaths);
  const error = useBuilderStore((state) => state.error);
  const useAgentContinue = useBuilderStore((state) => state.useAgentContinue);
  const setMode = useBuilderStore((state) => state.setMode);
  const setUseAgentContinue = useBuilderStore((state) => state.setUseAgentContinue);
  const dismissError = useBuilderStore((state) => state.dismissError);

  const { start, cancel, isStreaming } = useAiStream();

  const [prompt, setPrompt] = useState(initialPrompt ?? '');
  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(initialTemplateId);
  const [entries, setEntries] = useState<ChatEntry[]>(() => [welcomeEntry()]);
  const [formError, setFormError] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const prevStatusRef = useRef(status);
  const prevProjectIdRef = useRef<string | null | undefined>(undefined);
  const prevModeRef = useRef(mode);
  const lastPrefillIdRef = useRef<number | null>(null);

  /* ── Historique : réinitialisé quand on change de projet ───── */
  useEffect(() => {
    const previous = prevProjectIdRef.current;
    prevProjectIdRef.current = projectId;
    if (previous === projectId) return;
    // null → id : première sauvegarde du brouillon courant, on conserve le fil de discussion.
    if (previous === null && projectId !== null) return;
    setEntries([welcomeEntry()]);
  }, [projectId]);

  /* ── Nouveau brouillon : changement de mode → nouveau fil ──── */
  useEffect(() => {
    const previousMode = prevModeRef.current;
    prevModeRef.current = mode;
    if (previousMode === mode) return;
    if (projectId === null) {
      setEntries([welcomeEntry()]);
      setPrompt('');
      setActiveTemplateId(null);
    }
  }, [mode, projectId]);

  /* ── Transitions d'état → messages assistant ───────────────── */
  useEffect(() => {
    const previous = prevStatusRef.current;
    prevStatusRef.current = status;
    if (previous === status) return;
    const state = useBuilderStore.getState();

    if (status === 'done') {
      const count = state.modifiedPaths.length;
      setEntries((items) => [
        ...items,
        {
          id: nextEntryId(),
          role: 'assistant',
          tone: 'success',
          content: state.statusMessage || `Génération terminée : ${count} fichier${count > 1 ? 's' : ''} mis à jour.`,
        },
      ]);
    } else if (status === 'error') {
      const details = state.error;
      // Le parseur XML de l’ancien flux n’est plus utilisé par Générer : on masque PARSER_ERROR.
      if (isMaskedGenerationError(details)) return;
      setEntries((items) => [
        ...items,
        {
          id: nextEntryId(),
          role: 'assistant',
          tone: 'error',
          content: details
            ? `${details.message}\n(code : ${details.code}${details.retryable ? ' — nouvel essai possible' : ''})`
            : 'La génération a échoué.',
        },
      ]);
    } else if (status === 'cancelled') {
      setEntries((items) => [
        ...items,
        {
          id: nextEntryId(),
          role: 'assistant',
          content: 'Génération annulée. Les fichiers ont été restaurés dans leur état précédent.',
        },
      ]);
    }
  }, [status]);

  /* ── Repli Agent Continue → pré-remplit le prompt ──────────── */
  useEffect(() => {
    if (!assistantPrefill || lastPrefillIdRef.current === assistantPrefill.id) return;
    lastPrefillIdRef.current = assistantPrefill.id;
    setPrompt(assistantPrefill.prompt);
    setFormError(null);
    setActiveTemplateId(null);
    textareaRef.current?.focus();
  }, [assistantPrefill]);

  /* ── Auto-scroll du fil ────────────────────────────────────── */
  useEffect(() => {
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [entries, isStreaming, statusMessage, streamingPaths.length, modifiedPaths.length]);

  const applyTemplate = (template: PromptTemplate): void => {
    if (status === 'streaming') return;
    if (template.mode !== mode) setMode(template.mode);
    setPrompt(template.prompt);
    setActiveTemplateId(template.id);
    setFormError(null);
    textareaRef.current?.focus();
  };

  const submit = async (): Promise<void> => {
    if (status === 'streaming') return;
    const text = prompt.trim();
    if (text.length < 3) {
      setFormError('Décrivez votre demande en quelques mots (3 caractères minimum).');
      textareaRef.current?.focus();
      return;
    }
    const state = useBuilderStore.getState();
    setFormError(null);
    setActiveTemplateId(null);

    if (onRunAgent) {
      const request = buildAssistantAgentRequest({
        prompt: text,
        mode: state.mode,
        title: state.title,
        projectId: state.projectId,
        selectedPath: state.selectedPath,
      });
      setEntries((items) => [
        ...items,
        { id: nextEntryId(), role: 'user', content: text },
        {
          id: nextEntryId(),
          role: 'assistant',
          content: `Délégation à Agent Continue (${MODE_LABELS[state.mode]}) — suivez la trace et le résultat dans l’onglet Agent Continue.`,
        },
      ]);
      setPrompt('');
      onRunAgent(request);
      return;
    }

    // Repli historique SSE uniquement si ChatPanel n’est pas relié à Agent Continue.
    setEntries((items) => [...items, { id: nextEntryId(), role: 'user', content: text }]);
    await start({
      prompt: text,
      mode: state.mode,
      files: state.files,
      projectId: state.projectId,
      title: state.title,
      focusPaths: state.selectedPath ? [state.selectedPath] : [],
      history: entries.filter((entry) => entry.role === 'user' || entry.tone === 'success').map((entry) => ({ role: entry.role, content: entry.content })),
    });
    if (useBuilderStore.getState().status === 'done') setPrompt('');
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void submit();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  };

  const remaining = DEFAULT_LIMITS.maxPromptChars - prompt.length;
  const showInspiration = entries.length <= 1 && !isStreaming;
  const activeTemplate = PROMPT_TEMPLATES.find((template) => template.id === activeTemplateId) ?? null;
  const visibleError = getVisibleGenerationError(error);

  return (
    <section className={cn('flex min-h-0 min-w-0 flex-col bg-[#0a0a11]', className)} aria-label="Assistant de génération">
      {/* En-tête */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-white/[0.06] px-3">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500/30 to-indigo-500/20 text-violet-200">
            <Icon name="sparkles" size={14} />
          </span>
          <h2 className="text-[12.5px] font-semibold text-zinc-100">Assistant Prism</h2>
        </div>
        <Badge tone={isStreaming ? 'violet' : status === 'error' ? 'rose' : status === 'done' ? 'emerald' : 'neutral'} dot>
          {isStreaming ? 'Génération' : MODE_LABELS[mode]}
        </Badge>
      </div>

      {/* Mode de génération */}
      <div className="shrink-0 border-b border-white/[0.06] px-3 py-2.5">
        <ModeSelector value={mode} onChange={setMode} disabled={isStreaming} />
      </div>

      {/* Modèles de prompts */}
      <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-white/[0.06] px-3 py-2 no-scrollbar">
        <span className="shrink-0 pr-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-zinc-500">
          Modèles
        </span>
        {PROMPT_TEMPLATES.map((template) => {
          const active = template.id === activeTemplateId;
          return (
            <button
              key={template.id}
              type="button"
              disabled={isStreaming}
              onClick={() => applyTemplate(template)}
              title={`${template.title} — ${template.tagline}`}
              aria-pressed={active}
              className={cn(
                'shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                active
                  ? 'border-violet-400/50 bg-violet-500/15 text-violet-100'
                  : 'border-white/[0.08] bg-white/[0.02] text-zinc-400 hover:border-white/20 hover:text-zinc-200',
              )}
            >
              {template.title}
            </button>
          );
        })}
      </div>

      {/* Fil de discussion */}
      <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3" aria-live="polite">
        {entries.map((entry) =>
          entry.role === 'user' ? (
            <div key={entry.id} className="flex justify-end">
              <div className="max-w-[92%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-violet-500/20 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-violet-50 ring-1 ring-inset ring-violet-400/20">
                {entry.content}
              </div>
            </div>
          ) : (
            <div key={entry.id} className="flex items-start gap-2">
              <span
                className={cn(
                  'mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg',
                  entry.tone === 'error'
                    ? 'bg-rose-500/15 text-rose-300'
                    : entry.tone === 'success'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-white/[0.06] text-violet-200',
                )}
              >
                <Icon name={entry.tone === 'error' ? 'alert' : entry.tone === 'success' ? 'check' : 'sparkles'} size={13} />
              </span>
              <div
                className={cn(
                  'min-w-0 max-w-[92%] whitespace-pre-wrap break-words rounded-2xl rounded-tl-md border px-3.5 py-2.5 text-[12.5px] leading-relaxed',
                  entry.tone === 'error'
                    ? 'border-rose-400/20 bg-rose-500/[0.07] text-rose-100'
                    : entry.tone === 'success'
                      ? 'border-emerald-400/20 bg-emerald-500/[0.06] text-emerald-50'
                      : 'border-white/[0.07] bg-white/[0.03] text-zinc-300',
                )}
              >
                {entry.content}
              </div>
            </div>
          ),
        )}

        {/* Bulle de génération en direct */}
        {isStreaming ? (
          <div className="flex items-start gap-2" role="status" aria-live="polite">
            <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-violet-500/15 text-violet-200">
              <span className="h-3 w-3 animate-spin rounded-full border-2 border-violet-300/70 border-t-transparent" />
            </span>
            <div className="min-w-0 flex-1 rounded-2xl rounded-tl-md border border-violet-400/20 bg-violet-500/[0.06] px-3.5 py-2.5">
              <p className="text-[12.5px] leading-relaxed text-violet-100">{statusMessage || 'Génération en cours…'}</p>
              {streamingPaths.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {streamingPaths.map((path) => (
                    <span
                      key={path}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-violet-400/25 bg-black/25 px-2 py-0.5 font-mono text-[10px] text-violet-200"
                    >
                      <span className="h-1.5 w-1.5 shrink-0 animate-pulse-dot rounded-full bg-violet-300" />
                      <span className="truncate">{path}</span>
                    </span>
                  ))}
                </div>
              ) : null}
              {modifiedPaths.length > 0 && streamingPaths.length === 0 ? (
                <p className="mt-2 text-[10.5px] text-violet-300/80">
                  {modifiedPaths.length} fichier{modifiedPaths.length > 1 ? 's' : ''} reçu{modifiedPaths.length > 1 ? 's' : ''} · validation en cours…
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Inspiration : modèles détaillés quand le fil est vide */}
        {showInspiration ? (
          <div className="space-y-2 pt-1">
            <p className="px-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
              Inspirations prêtes à générer
            </p>
            {PROMPT_TEMPLATES.map((template) => (
              <button
                key={template.id}
                type="button"
                onClick={() => applyTemplate(template)}
                className="group block w-full rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 text-left transition-colors hover:border-violet-400/30 hover:bg-violet-500/[0.06]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-zinc-100 group-hover:text-violet-100">
                    {template.title}
                  </span>
                  <span className="shrink-0 rounded-full border border-white/10 bg-black/20 px-1.5 py-0.5 text-[9.5px] font-medium uppercase tracking-wide text-zinc-400">
                    {MODE_LABELS[template.mode]}
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">{template.description}</p>
                <p className="mt-1.5 text-[10.5px] font-medium text-violet-300/90 opacity-80 group-hover:opacity-100">
                  Utiliser ce modèle →
                </p>
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {activeTemplate ? (
        <p className="shrink-0 border-t border-violet-400/10 bg-violet-500/[0.04] px-3 py-1.5 text-[10.5px] leading-4 text-violet-200/80">
          Modèle « {activeTemplate.title} » chargé — vous pouvez l’ajuster avant de générer.
        </p>
      ) : null}

      <ValidationPanel />

      {/* Erreur actionnable */}
      {visibleError && !isStreaming ? (
        <div className="mx-3 mb-2 flex items-start gap-2 rounded-xl border border-rose-400/20 bg-rose-500/[0.08] px-3 py-2 text-[11.5px] leading-relaxed text-rose-100">
          <Icon name="alert" size={14} className="mt-0.5 shrink-0 text-rose-300" />
          <p className="min-w-0 flex-1">
            {visibleError.message}
            <span className="mt-0.5 block font-mono text-[10px] text-rose-300/80">{visibleError.code}{visibleError.statusCode ? ` · HTTP ${visibleError.statusCode}` : ''}{visibleError.requestId ? ` · ${visibleError.requestId}` : ''}</span>
          </p>
          <button
            type="button"
            onClick={dismissError}
            aria-label="Masquer l’erreur"
            className="shrink-0 rounded-md p-0.5 text-rose-300/70 transition-colors hover:bg-white/[0.06] hover:text-rose-100"
          >
            <Icon name="x" size={13} />
          </button>
        </div>
      ) : null}

      {/* Composer */}
      <form onSubmit={handleSubmit} className="shrink-0 border-t border-white/[0.06] bg-[#0b0b13] p-3">
        <div className="rounded-2xl border border-white/[0.09] bg-black/30 p-2.5 transition-colors focus-within:border-violet-400/50">
          <textarea
            ref={textareaRef}
            value={prompt}
            onChange={(event) => {
              setPrompt(event.target.value);
              setFormError(null);
              if (activeTemplateId && event.target.value.length === 0) setActiveTemplateId(null);
            }}
            onKeyDown={handleKeyDown}
            readOnly={isStreaming}
            rows={activeTemplate ? 5 : 3}
            maxLength={DEFAULT_LIMITS.maxPromptChars}
            placeholder="Ex. : Crée une scène 3D de cristal flottant avec un HUD minimaliste, des lumières violet/cyan et OrbitControls…"
            aria-label="Décrivez ce que vous voulez générer"
            className="block max-h-56 min-h-[64px] w-full resize-y bg-transparent text-[12.5px] leading-relaxed text-zinc-100 placeholder:text-zinc-600 focus:outline-none read-only:opacity-60"
          />
          <label className="mt-1.5 flex cursor-pointer items-center gap-1.5 text-[10.5px] text-zinc-500 transition-colors hover:text-zinc-300">
            <input
              type="checkbox"
              checked={useAgentContinue}
              onChange={(event) => setUseAgentContinue(event.target.checked)}
              disabled={isStreaming}
              className="h-3.5 w-3.5 shrink-0 cursor-pointer rounded border-white/20 bg-black/30 accent-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
            />
            <span className="select-none truncate">
              Utiliser l’agent Continue
              <span className="ml-1 text-zinc-600">
                — délégation par défaut ({MODE_LABELS[mode]})
              </span>
            </span>
          </label>
          <div className="mt-1.5 flex items-center justify-between gap-2">
            <span
              className={cn(
                'truncate text-[10px] tabular-nums',
                remaining < 200 ? 'text-amber-300' : 'text-zinc-600',
              )}
              title={`${prompt.length} / ${DEFAULT_LIMITS.maxPromptChars} caractères`}
            >
              {formError ? (
                <span className="text-rose-300">{formError}</span>
              ) : (
                <>Entrée pour générer · Maj+Entrée pour un saut de ligne</>
              )}
            </span>
            {isStreaming ? (
              <Button type="button" variant="danger" size="sm" onClick={cancel} className="shrink-0">
                <Icon name="stop" size={12} />
                Arrêter
              </Button>
            ) : (
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={prompt.trim().length < 3}
                className="shrink-0"
              >
                <Icon name="send" size={13} />
                Générer
              </Button>
            )}
          </div>
        </div>
      </form>
    </section>
  );
}
