'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Badge, Button, cn } from '@prism-forge/ui';
import { Icon } from '@/components/builder/Icon';
import {
  AGENT_MAX_STEPS_OPTIONS,
  DEFAULT_AGENT_MAX_STEPS,
  applyAgentFileChanges,
  collectModifiedFiles,
  describeAgentError,
  runAgent,
  type AgentRunResponse,
  type AgentStep,
} from '@/lib/agentApi';

const MAX_PROMPT_CHARS = 20_000;

export interface AgentContinueRunRequest {
  id: number;
  prompt: string;
  context?: string;
  maxSteps?: number;
}

export interface AgentContinuePanelProps {
  className?: string;
  /** Fichiers du projet courant joints comme contexte au run. */
  files?: Record<string, string>;
  /** Contexte libre (projet, mode, sélection…). */
  context?: string;
  defaultMaxSteps?: number;
  onClose?: () => void;
  /** Masque l'en-tête interne quand le panneau est intégré sous les onglets du Builder. */
  hideHeader?: boolean;
  /** Exécution déclenchée depuis le formulaire Assistant Prism. */
  runRequest?: AgentContinueRunRequest | null;
  /** Rejoue les fichiers modifiés par l'agent dans le store du Builder. */
  onFilesChanged?: (files: Record<string, string>, modifiedPaths: string[]) => void;
  /** Repli explicite vers Assistant Prism en cas d'erreur réseau / 429 / 404. */
  onFallbackToAssistant?: (prompt: string, reason: string) => void;
}

function toolPath(argumentsValue: Record<string, unknown>): string | null {
  const value = argumentsValue.filepath ?? argumentsValue.dirPath ?? argumentsValue.path;
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function StepDetails({ step }: { step: AgentStep }) {
  const resultsById = new Map(step.toolResults.map((result) => [result.toolCallId, result]));
  return (
    <details className="group rounded-xl border border-white/[0.07] bg-black/20">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-[11px] text-zinc-400 marker:hidden">
        <span className="flex min-w-0 items-center gap-2">
          <Icon name="chevron-right" size={12} className="shrink-0 transition-transform group-open:rotate-90" />
          <span className="font-medium text-zinc-300">Étape {step.index + 1}</span>
          <span className="truncate">
            {step.toolCalls.length > 0
              ? `${step.toolCalls.length} outil${step.toolCalls.length > 1 ? 's' : ''}`
              : 'Réponse finale'}
          </span>
        </span>
        {step.toolCalls.length > 0 ? (
          <span className="shrink-0 tabular-nums">
            {step.toolResults.filter((result) => result.ok).length}/{step.toolResults.length} ok
          </span>
        ) : null}
      </summary>
      <div className="space-y-2 border-t border-white/[0.06] px-3 py-2.5">
        {step.text ? (
          <p className="whitespace-pre-wrap break-words text-[11.5px] leading-relaxed text-zinc-300">{step.text}</p>
        ) : null}
        {step.toolCalls.map((call) => {
          const result = resultsById.get(call.id);
          const target = toolPath(call.arguments);
          return (
            <div key={call.id} className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <code className="text-[10.5px] font-semibold text-violet-200">{call.name}</code>
                {target ? (
                  <code className="min-w-0 truncate text-[10px] text-zinc-500" title={target}>
                    {target}
                  </code>
                ) : null}
                {result ? (
                  <Badge tone={result.ok ? 'emerald' : 'rose'} className="ml-auto !px-1.5 !py-0 !text-[9.5px]">
                    {result.ok ? 'ok' : 'erreur'}
                  </Badge>
                ) : null}
              </div>
              {result && !result.ok ? (
                <p className="mt-1.5 whitespace-pre-wrap break-words text-[10.5px] leading-relaxed text-rose-200/90">
                  {result.output}
                </p>
              ) : null}
            </div>
          );
        })}
        {step.toolCalls.length === 0 && !step.text ? (
          <p className="text-[11px] text-zinc-500">Aucun contenu pour cette étape.</p>
        ) : null}
      </div>
    </details>
  );
}

export function AgentContinuePanel({
  className,
  files,
  context,
  defaultMaxSteps = DEFAULT_AGENT_MAX_STEPS,
  onClose,
  hideHeader = false,
  runRequest = null,
  onFilesChanged,
  onFallbackToAssistant,
}: AgentContinuePanelProps) {
  const promptId = useId();
  const stepsId = useId();
  const abortRef = useRef<AbortController | null>(null);
  const handledRequestIdRef = useRef<number | null>(null);
  const lastPromptRef = useRef('');

  const [prompt, setPrompt] = useState('');
  const [maxSteps, setMaxSteps] = useState<number>(defaultMaxSteps);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCanFallback, setErrorCanFallback] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [result, setResult] = useState<AgentRunResponse | null>(null);

  useEffect(() => {
    return () => {
      const controller = abortRef.current;
      abortRef.current = null;
      controller?.abort();
    };
  }, []);

  const fileCount = files ? Object.keys(files).length : 0;
  const modifiedFiles = result ? collectModifiedFiles(result.steps) : [];

  const run = async (
    rawPrompt: string,
    options: { context?: string; maxSteps?: number } = {},
  ): Promise<void> => {
    const trimmed = rawPrompt.trim();
    if (!trimmed) {
      setError('Saisissez une instruction pour l’agent.');
      setErrorCanFallback(false);
      return;
    }

    const steps = options.maxSteps ?? maxSteps;
    const runContext = options.context ?? context;
    const controller = new AbortController();
    const previous = abortRef.current;
    abortRef.current = controller;
    previous?.abort();

    lastPromptRef.current = trimmed;
    setPrompt(trimmed);
    setMaxSteps(steps);
    setRunning(true);
    setError(null);
    setErrorCanFallback(false);
    setNotice(null);
    setResult(null);

    try {
      const response = await runAgent(
        {
          prompt: trimmed,
          maxSteps: steps,
          ...(files && fileCount > 0 ? { files } : {}),
          ...(runContext?.trim() ? { context: runContext.trim() } : {}),
        },
        { signal: controller.signal },
      );
      if (abortRef.current !== controller) return;

      const changes = applyAgentFileChanges(files ?? {}, response.steps);
      if (onFilesChanged && changes.modifiedPaths.length > 0) {
        onFilesChanged(changes.files, changes.modifiedPaths);
      }

      setResult(response);
      setPrompt('');
    } catch (caught) {
      if (abortRef.current !== controller) return;
      const info = describeAgentError(caught);
      if (info.kind === 'cancelled') {
        setNotice('Exécution annulée.');
      } else {
        setError(info.message);
        setErrorCanFallback(info.canFallback);
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setRunning(false);
      }
    }
  };

  useEffect(() => {
    if (!runRequest || handledRequestIdRef.current === runRequest.id) return;
    handledRequestIdRef.current = runRequest.id;
    void run(runRequest.prompt, {
      ...(runRequest.context !== undefined ? { context: runRequest.context } : {}),
      ...(runRequest.maxSteps !== undefined ? { maxSteps: runRequest.maxSteps } : {}),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runRequest]);

  const submit = async (): Promise<void> => {
    if (running) return;
    await run(prompt);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void submit();
  };

  const cancel = (): void => {
    abortRef.current?.abort();
  };

  const remaining = MAX_PROMPT_CHARS - prompt.length;
  const statusTone = result ? (result.status === 'completed' ? 'emerald' : 'amber') : running ? 'violet' : 'neutral';
  const statusLabel = running
    ? 'Agent en cours'
    : result
      ? result.status === 'completed'
        ? 'Terminé'
        : 'Limite d’étapes atteinte'
      : 'Prêt';

  const fallback = (): void => {
    if (!onFallbackToAssistant) return;
    onFallbackToAssistant(prompt.trim() || lastPromptRef.current, error ?? 'Agent Continue indisponible.');
    setError(null);
    setErrorCanFallback(false);
  };

  // ── Rendu ───────────────────────────────────────────────────
  return (
    <section
      aria-label="Agent Continue"
      className={cn('flex min-h-0 flex-col bg-[#0a0a11] text-zinc-100', className)}
    >
      {!hideHeader ? (
        <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-white/[0.06] px-3.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500/30 to-indigo-500/20 text-violet-200">
              <Icon name="terminal" size={14} />
            </span>
            <h2 className="truncate text-[12.5px] font-semibold text-zinc-100">Agent Continue</h2>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Badge tone={statusTone} dot>
              {statusLabel}
            </Badge>
            {onClose ? (
              <button
                type="button"
                onClick={onClose}
                aria-label="Fermer Agent Continue"
                title="Fermer"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-white"
              >
                <Icon name="x" size={14} />
              </button>
            ) : null}
          </div>
        </header>
      ) : null}

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
        <p className="text-[11.5px] leading-relaxed text-zinc-400">
          L’agent inspecte et modifie les fichiers du workspace via ses outils Continue (
          <code className="text-violet-200/90">read_file</code>, <code className="text-violet-200/90">ls</code>,{' '}
          <code className="text-violet-200/90">create_new_file</code>,{' '}
          <code className="text-violet-200/90">single_find_and_replace</code>,{' '}
          <code className="text-violet-200/90">grep_search</code>).
        </p>

        <form onSubmit={handleSubmit} className="space-y-2.5">
          <div className="space-y-1.5">
            <label htmlFor={promptId} className="block text-[11.5px] font-medium text-zinc-300">
              Instruction
            </label>
            <textarea
              id={promptId}
              value={prompt}
              onChange={(event) => {
                setPrompt(event.target.value);
                setError(null);
                setNotice(null);
              }}
              rows={4}
              maxLength={MAX_PROMPT_CHARS}
              readOnly={running}
              placeholder="Ex. : Analyse apps/web/src/lib/agentApi.ts et ajoute une gestion du timeout…"
              className="min-h-[92px] w-full resize-y rounded-xl border border-white/[0.09] bg-black/30 px-3 py-2.5 text-[12.5px] leading-relaxed text-zinc-100 placeholder:text-zinc-600 transition-colors focus:border-violet-400/50 focus:outline-none focus:ring-2 focus:ring-violet-500/15 read-only:opacity-60"
            />
            <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-500">
              <span>
                {fileCount > 0
                  ? `${fileCount} fichier${fileCount > 1 ? 's' : ''} du projet joint${fileCount > 1 ? 's' : ''} au contexte`
                  : 'Aucun fichier de projet joint'}
              </span>
              <span className={cn('tabular-nums', remaining < 500 && 'text-amber-300')}>
                {prompt.length}/{MAX_PROMPT_CHARS}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-2">
            <div className="space-y-1">
              <label htmlFor={stepsId} className="block text-[11px] font-medium text-zinc-400">
                Étapes max
              </label>
              <select
                id={stepsId}
                value={maxSteps}
                onChange={(event) => setMaxSteps(Number(event.target.value))}
                disabled={running}
                className="h-8 rounded-lg border border-white/[0.1] bg-black/35 px-2.5 text-[11.5px] text-zinc-100 focus:border-violet-400/50 focus:outline-none disabled:opacity-50"
              >
                {AGENT_MAX_STEPS_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {option} étape{option > 1 ? 's' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              {running ? (
                <Button type="button" variant="danger" size="sm" onClick={cancel}>
                  <Icon name="stop" size={12} />
                  Annuler
                </Button>
              ) : null}
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={running}
                disabled={running || prompt.trim().length === 0}
              >
                {!running ? <Icon name="play" size={12} /> : null}
                {running ? 'Exécution…' : 'Exécuter'}
              </Button>
            </div>
          </div>
        </form>

        {error ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-rose-400/25 bg-rose-500/[0.08] px-3 py-2.5 text-[11.5px] leading-relaxed text-rose-100"
          >
            <Icon name="alert" size={14} className="mt-0.5 shrink-0 text-rose-300" />
            <div className="min-w-0 flex-1 space-y-2">
              <p>{error}</p>
              {errorCanFallback && onFallbackToAssistant ? (
                <button
                  type="button"
                  onClick={fallback}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-violet-400/35 bg-violet-500/15 px-2.5 py-1.5 text-[11px] font-medium text-violet-100 transition-colors hover:bg-violet-500/25"
                >
                  <Icon name="sparkles" size={12} />
                  Continuer avec l’Assistant Prism
                </button>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setErrorCanFallback(false);
              }}
              aria-label="Masquer l’erreur"
              className="shrink-0 rounded-md p-0.5 text-rose-300/70 hover:bg-white/[0.06] hover:text-rose-100"
            >
              <Icon name="x" size={13} />
            </button>
          </div>
        ) : null}

        {notice ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-xl border border-amber-400/20 bg-amber-500/[0.06] px-3 py-2.5 text-[11.5px] leading-relaxed text-amber-100"
          >
            <Icon name="alert" size={14} className="mt-0.5 shrink-0 text-amber-300" />
            <p className="min-w-0 flex-1">{notice}</p>
          </div>
        ) : null}

        {running ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-2.5 rounded-xl border border-violet-400/20 bg-violet-500/[0.06] px-3 py-3 text-[11.5px] text-violet-100"
          >
            <span className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-violet-300/70 border-t-transparent" />
            L’agent analyse le workspace et exécute les outils…
          </div>
        ) : null}

        {result ? (
          <div className="space-y-3" aria-live="polite">
            <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[11.5px] font-semibold text-zinc-200">Résultat final</h3>
                <span className="text-[10px] text-zinc-500">
                  {result.model.provider} · {result.model.model}
                </span>
              </div>
              <p className="mt-2 whitespace-pre-wrap break-words text-[12px] leading-relaxed text-zinc-200">
                {result.text || '(réponse vide)'}
              </p>
              <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 border-t border-white/[0.06] pt-2 text-[10px] text-zinc-500">
                <span>
                  {result.steps.length} étape{result.steps.length > 1 ? 's' : ''}
                </span>
                <span>workspace : {result.workspaceDir}</span>
                {typeof result.usage.totalTokens === 'number' ? (
                  <span className="tabular-nums">{result.usage.totalTokens} tokens</span>
                ) : null}
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[11.5px] font-semibold text-zinc-200">Fichiers modifiés</h3>
                <span className="text-[10px] tabular-nums text-zinc-500">{modifiedFiles.length}</span>
              </div>
              {modifiedFiles.length > 0 ? (
                <ul className="mt-2 flex flex-wrap gap-1.5">
                  {modifiedFiles.map((filePath) => (
                    <li
                      key={filePath}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-emerald-400/20 bg-emerald-500/[0.07] px-2 py-1 font-mono text-[10.5px] text-emerald-100"
                    >
                      <Icon name="file" size={11} className="shrink-0 text-emerald-300" />
                      <span className="truncate" title={filePath}>
                        {filePath}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1.5 text-[11px] text-zinc-500">Aucun fichier créé ou modifié via les outils.</p>
              )}
            </div>

            {result.steps.length > 0 ? (
              <div className="space-y-1.5">
                <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-500">Trace des étapes</h3>
                {result.steps.map((step) => (
                  <StepDetails key={step.index} step={step} />
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
