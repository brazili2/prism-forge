'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { GENERATION_MODES, MODE_LABELS, type GenerationMode } from '@prism-forge/shared-types';
import { cn } from '@prism-forge/ui';
import { ApiError, errorMessage, projectsApi } from '@/lib/api';
import { getTemplateById } from '@/lib/templates';
import { useBuilderStore } from '@/stores/builder.store';
import { ASSISTANT_AGENT_MAX_STEPS, type AssistantAgentRequest } from '@/lib/agentApi';
import { AgentContinuePanel, type AgentContinueRunRequest } from '@/components/agent/AgentContinuePanel';
import { AgentDrawer } from '@/components/agent/AgentDrawer';
import { BuilderTopbar } from './BuilderTopbar';
import { ChatPanel } from './ChatPanel';
import { CodeEditor } from './CodeEditor';
import { FileTree } from './FileTree';
import { Icon, type IconName } from './Icon';
import { PreviewPane } from './PreviewPane';

type MobileTab = 'chat' | 'code' | 'preview';
type LeftTab = 'assistant' | 'agent';

const LEFT_TABS: { id: LeftTab; label: string; icon: IconName }[] = [
  { id: 'assistant', label: 'Assistant Prism', icon: 'sparkles' },
  { id: 'agent', label: 'Agent Continue', icon: 'terminal' },
];

const MOBILE_TABS: { id: MobileTab; label: string; icon: IconName }[] = [
  { id: 'chat', label: 'Assistant', icon: 'chat' },
  { id: 'code', label: 'Code', icon: 'code' },
  { id: 'preview', label: 'Aperçu', icon: 'eye' },
];

function parseMode(value: string | undefined): GenerationMode | null {
  return (GENERATION_MODES as readonly string[]).includes(value ?? '') ? (value as GenerationMode) : null;
}

export interface BuilderShellProps {
  projectParam?: string;
  modeParam?: string;
  templateParam?: string;
  promptParam?: string;
  newParam?: string;
}

export function BuilderShell({
  projectParam,
  modeParam,
  templateParam,
  promptParam,
  newParam,
}: BuilderShellProps) {
  const router = useRouter();
  const [booting, setBooting] = useState<boolean>(Boolean(projectParam));
  const [tab, setTab] = useState<MobileTab>('chat');
  const [leftTab, setLeftTab] = useState<LeftTab>('assistant');
  const [agentOpen, setAgentOpen] = useState(false);
  const [agentRunRequest, setAgentRunRequest] = useState<AgentContinueRunRequest | null>(null);
  const [assistantPrefill, setAssistantPrefill] = useState<{ id: number; prompt: string } | null>(null);
  const runRequestIdRef = useRef(0);
  const prefillIdRef = useRef(0);

  const status = useBuilderStore((state) => state.status);
  const projectId = useBuilderStore((state) => state.projectId);
  const title = useBuilderStore((state) => state.title);
  const mode = useBuilderStore((state) => state.mode);
  const files = useBuilderStore((state) => state.files);
  const selectedPath = useBuilderStore((state) => state.selectedPath);
  const streamingPaths = useBuilderStore((state) => state.streamingPaths);
  const fps = useBuilderStore((state) => state.fps);

  const agentContext = useMemo(
    () =>
      [
        `Projet : ${title || 'sans titre'}`,
        projectId ? `Identifiant projet : ${projectId}` : 'Brouillon non enregistré',
        `Mode : ${MODE_LABELS[mode]}`,
        selectedPath ? `Fichier sélectionné : ${selectedPath}` : null,
      ]
        .filter((line): line is string => Boolean(line))
        .join('\n'),
    [title, projectId, mode, selectedPath],
  );

  const initialTemplate = useMemo(() => getTemplateById(templateParam), [templateParam]);

  /* ── Bootstrap : chargement du projet ou nouveau brouillon ─── */
  const bootKey = `${projectParam ?? ''}|${newParam ?? ''}|${modeParam ?? ''}|${templateParam ?? ''}`;
  const lastBootKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (lastBootKeyRef.current === bootKey) return;
    lastBootKeyRef.current = bootKey;

    const run = async (): Promise<void> => {
      const store = useBuilderStore.getState();
      const template = getTemplateById(templateParam);
      const modeFromUrl: GenerationMode = parseMode(modeParam) ?? template?.mode ?? '3d-scene';

      if (projectParam) {
        setBooting(true);
        try {
          const { project } = await projectsApi.get(projectParam);
          store.loadProject(project);
        } catch (error) {
          if (error instanceof ApiError && error.status === 401) return; // apiFetch redirige vers /login
          store.newProject(modeFromUrl);
          store.addLog(
            'warn',
            error instanceof ApiError && error.status === 404
              ? 'Projet introuvable : un nouveau brouillon a été créé.'
              : `Chargement du projet impossible (${errorMessage(error)}). Nouveau brouillon créé.`,
          );
          router.replace(`/builder?mode=${modeFromUrl}`);
        } finally {
          setBooting(false);
        }
        return;
      }

      // Sans projet : ?new=1, ?mode=… ou ?template=… → nouveau brouillon.
      // Sinon, on conserve l'état en mémoire (navigation SPA) ou le scaffold par défaut.
      if (newParam === '1' || modeParam || templateParam) {
        store.newProject(modeFromUrl);
      }
    };

    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bootKey]);

  /* ── URL synchronisée après la première génération ─────────── */
  useEffect(() => {
    if (!projectId || status !== 'done' || typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('project') === projectId) return;
    url.searchParams.set('project', projectId);
    url.searchParams.delete('new');
    url.searchParams.delete('mode');
    url.searchParams.delete('template');
    url.searchParams.delete('prompt');
    window.history.replaceState(null, '', `${url.pathname}${url.search}`);
  }, [projectId, status]);

  /* ── Délégation Assistant Prism → Agent Continue ───────────── */
  const handleRunAgent = (request: AssistantAgentRequest): void => {
    runRequestIdRef.current += 1;
    setAgentRunRequest({
      id: runRequestIdRef.current,
      prompt: request.prompt,
      context: request.context,
      maxSteps: request.maxSteps,
    });
    setLeftTab('agent');
    setTab('chat');
  };

  const handleAgentFilesChanged = (nextFiles: Record<string, string>, modifiedPaths: string[]): void => {
    useBuilderStore.getState().applyAgentFiles(nextFiles, modifiedPaths);
  };

  const handleFallbackToAssistant = (prompt: string, reason: string): void => {
    prefillIdRef.current += 1;
    setAssistantPrefill({ id: prefillIdRef.current, prompt });
    setLeftTab('assistant');
    setTab('chat');
    useBuilderStore.getState().addLog(
      'warn',
      `Agent Continue indisponible (${reason}) — repli vers l’Assistant Prism.`,
    );
  };

  /* ── Mobile : bascule automatique vers l'aperçu en fin de génération ── */
  const prevStatusRef = useRef(status);
  useEffect(() => {
    const previous = prevStatusRef.current;
    prevStatusRef.current = status;
    if (previous === status) return;
    if (status === 'done' && typeof window !== 'undefined' && window.innerWidth < 1280) {
      setTab('preview');
    }
  }, [status]);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-ink-950 text-zinc-100">
      <BuilderTopbar onOpenAgent={() => setAgentOpen(true)} />

      {/* Onglets mobiles / tablette (< xl) */}
      <nav
        aria-label="Panneaux du builder"
        className="flex shrink-0 items-center gap-1 border-b border-white/[0.07] bg-[#09090f] px-2 py-1.5 xl:hidden"
      >
        {MOBILE_TABS.map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              aria-pressed={active}
              className={cn(
                'inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg text-[12px] font-medium transition-colors',
                active
                  ? 'bg-violet-500/15 text-violet-100 ring-1 ring-inset ring-violet-400/30'
                  : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200',
              )}
            >
              <Icon name={item.icon} size={14} />
              {item.label}
              {item.id === 'chat' && status === 'streaming' ? (
                <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-violet-300" />
              ) : null}
              {item.id === 'code' && streamingPaths.length > 0 ? (
                <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-violet-300" />
              ) : null}
              {item.id === 'preview' && fps !== null ? (
                <span className="text-[10px] tabular-nums text-zinc-500">{fps}</span>
              ) : null}
            </button>
          );
        })}
      </nav>

      {booting ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-[#07070c] text-zinc-400">
          <span className="h-6 w-6 animate-spin rounded-full border-2 border-violet-300/70 border-t-transparent" />
          <p className="text-xs">Chargement du projet…</p>
        </div>
      ) : (
        <main className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden xl:grid-cols-[minmax(310px,350px)_minmax(0,1fr)_minmax(0,1.18fr)]">
          <div
            className={cn(
              'min-h-0 min-w-0 flex-col border-white/[0.06] xl:flex xl:border-r',
              tab === 'chat' ? 'flex' : 'hidden',
            )}
          >
            {/* Onglets du panneau gauche */}
            <nav
              aria-label="Onglets du panneau gauche"
              className="flex shrink-0 items-center gap-1 border-b border-white/[0.06] bg-[#09090f] px-1.5 py-1"
            >
              {LEFT_TABS.map((item) => {
                const active = leftTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setLeftTab(item.id)}
                    aria-pressed={active}
                    className={cn(
                      'inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded-lg text-[11.5px] font-medium transition-colors',
                      active
                        ? 'bg-violet-500/15 text-violet-100 ring-1 ring-inset ring-violet-400/30'
                        : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200',
                    )}
                  >
                    <Icon name={item.icon} size={13} />
                    {item.label}
                  </button>
                );
              })}
            </nav>

            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <ChatPanel
                className={cn(
                  'min-h-0 min-w-0 flex-1',
                  leftTab === 'assistant' ? 'flex' : 'hidden',
                )}
                initialPrompt={initialTemplate?.prompt ?? null}
                initialTemplateId={initialTemplate?.id ?? null}
                onRunAgent={handleRunAgent}
                assistantPrefill={assistantPrefill}
              />
              <AgentContinuePanel
                className={cn(
                  'min-h-0 min-w-0 flex-1',
                  leftTab === 'agent' ? 'flex' : 'hidden',
                )}
                hideHeader
                files={files}
                context={agentContext}
                defaultMaxSteps={ASSISTANT_AGENT_MAX_STEPS}
                runRequest={agentRunRequest}
                onFilesChanged={handleAgentFilesChanged}
                onFallbackToAssistant={handleFallbackToAssistant}
              />
            </div>
          </div>

          <div
            className={cn(
              'min-h-0 min-w-0 flex-col md:flex-row xl:flex',
              tab === 'code' ? 'flex' : 'hidden',
            )}
          >
            <FileTree className="max-h-44 shrink-0 border-b border-white/[0.06] bg-[#0a0a11] md:max-h-none md:w-56 md:border-b-0 md:border-r" />
            <CodeEditor className="min-h-0 flex-1" />
          </div>

          <PreviewPane
            className={cn(
              'min-h-0 border-white/[0.06] xl:flex xl:border-l',
              tab === 'preview' ? 'flex' : 'hidden',
            )}
          />
        </main>
      )}

      <AgentDrawer
        open={agentOpen}
        onClose={() => setAgentOpen(false)}
        files={files}
        context={agentContext}
      />
    </div>
  );
}
