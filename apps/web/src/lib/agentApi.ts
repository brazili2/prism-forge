import {
  ALLOWED_FILE_EXTENSIONS,
  MODE_LABELS,
  type GenerationMode,
} from '@prism-forge/shared-types';
import { ApiError, apiFetch } from './api';

/* ─────────────────────────────────────────────────────────────
 * Client de l'agent Continue (POST /api/agent/run).
 *
 * - authentification : cookies httpOnly gérés par apiFetch (refresh 401
 *   automatique + redirection /login si la session est définitivement expirée) ;
 * - contexte : le prompt peut embarquer les fichiers du projet courant et un
 *   contexte libre (titre, mode, fichier sélectionné…) ;
 * - timeout / annulation : AbortController relayé jusqu'à fetch, avec erreurs
 *   dédiées pour distinguer un dépassement de délai d'une annulation.
 * ───────────────────────────────────────────────────────────── */

export const AGENT_RUN_ENDPOINT = '/agent/run';
export const DEFAULT_AGENT_TIMEOUT_MS = 180_000;
export const DEFAULT_AGENT_MAX_STEPS = 6;
export const AGENT_MAX_STEPS_OPTIONS = [2, 4, 6, 8, 12] as const;
/** Plafond d'étapes pour un run lancé depuis le formulaire Assistant Prism. */
export const ASSISTANT_AGENT_MAX_STEPS = 4;

export interface AgentToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface AgentToolResult {
  toolCallId: string;
  name: string;
  ok: boolean;
  output: string;
}

export interface AgentStep {
  index: number;
  text: string;
  toolCalls: AgentToolCall[];
  toolResults: AgentToolResult[];
}

export interface AgentUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  [key: string]: unknown;
}

export interface AgentRunResponse {
  status: 'completed' | 'max_steps';
  text: string;
  steps: AgentStep[];
  usage: AgentUsage;
  workspaceDir: string;
  model: {
    provider: string;
    model: string;
    agent: string;
  };
}

export interface AgentHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AgentRunInput {
  prompt: string;
  /** Étape maximale de la boucle d'agent (1–12 côté API). */
  maxSteps?: number;
  /** Fichiers du projet courant envoyés comme contexte à l'agent. */
  files?: Record<string, string>;
  /** Contexte libre (projet, mode, fichier sélectionné…). */
  context?: string;
  history?: AgentHistoryMessage[];
  workspaceDir?: string;
}

export interface AgentRunOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface AgentRunRequest {
  prompt: string;
  maxSteps?: number;
  files?: Record<string, string>;
  context?: string;
  history?: AgentHistoryMessage[];
  workspaceDir?: string;
}

export class AgentTimeoutError extends Error {
  readonly code = 'AGENT_TIMEOUT';
  readonly timeoutMs: number;

  constructor(timeoutMs: number) {
    super(`L’agent a dépassé le délai maximal (${Math.round(timeoutMs / 1000)} s).`);
    this.name = 'AgentTimeoutError';
    this.timeoutMs = timeoutMs;
  }
}

export class AgentCancelledError extends Error {
  readonly code = 'CANCELLED';

  constructor() {
    super('Requête agent annulée.');
    this.name = 'AgentCancelledError';
  }
}

export class AgentNetworkError extends Error {
  readonly code = 'NETWORK_ERROR';

  constructor() {
    super('Impossible de contacter le serveur de l’agent. Vérifiez votre connexion puis réessayez.');
    this.name = 'AgentNetworkError';
  }
}

export type AgentErrorKind =
  | 'network'
  | 'rate_limit'
  | 'not_found'
  | 'timeout'
  | 'cancelled'
  | 'server'
  | 'client'
  | 'unknown';

export interface AgentErrorInfo {
  kind: AgentErrorKind;
  message: string;
  /** Vrai si l'interface doit proposer un repli vers Assistant Prism. */
  canFallback: boolean;
}

export interface AgentContextInput {
  title?: string;
  projectId?: string | null;
  mode: GenerationMode;
  selectedPath?: string | null;
}

/** Contexte transmis à l'agent (projet, mode actif, sélection). */
export function buildAgentContext({ title, projectId, mode, selectedPath }: AgentContextInput): string {
  return [
    `Projet : ${title?.trim() || 'sans titre'}`,
    projectId ? `Identifiant projet : ${projectId}` : 'Brouillon non enregistré',
    `Mode actif : ${MODE_LABELS[mode]}`,
    selectedPath ? `Fichier sélectionné : ${selectedPath}` : null,
  ]
    .filter((line): line is string => Boolean(line))
    .join('\n');
}

export interface AssistantAgentRequestInput extends AgentContextInput {
  prompt: string;
}

export interface AssistantAgentRequest {
  prompt: string;
  maxSteps: number;
  context: string;
}

/** Run agent déclenché depuis le formulaire Assistant Prism (étapes bornées). */
export function buildAssistantAgentRequest(input: AssistantAgentRequestInput): AssistantAgentRequest {
  return {
    prompt: input.prompt.trim(),
    maxSteps: ASSISTANT_AGENT_MAX_STEPS,
    context: buildAgentContext(input),
  };
}

/** Construit le corps JSON validé par POST /api/agent/run (sans champs vides). */
export function buildAgentRunRequest(input: AgentRunInput): AgentRunRequest {
  const prompt = input.prompt.trim();
  const request: AgentRunRequest = { prompt };

  if (typeof input.maxSteps === 'number' && Number.isFinite(input.maxSteps)) {
    request.maxSteps = Math.min(12, Math.max(1, Math.floor(input.maxSteps)));
  }

  const context = input.context?.trim();
  if (context) request.context = context;

  if (input.files) {
    const entries = Object.entries(input.files).filter(([filePath]) => filePath.trim().length > 0);
    if (entries.length > 0) request.files = Object.fromEntries(entries);
  }

  const history = input.history
    ?.map((message) => ({ role: message.role, content: message.content }))
    .filter((message) => message.content.trim().length > 0);
  if (history && history.length > 0) request.history = history;

  const workspaceDir = input.workspaceDir?.trim();
  if (workspaceDir) request.workspaceDir = workspaceDir;

  return request;
}

/**
 * Lance l'agent Continue. Les erreurs HTTP arrivent sous forme d'ApiError
 * (message et code renvoyés par l'API), le timeout sous forme
 * d'AgentTimeoutError et une annulation utilisateur sous forme
 * d'AgentCancelledError.
 */
export async function runAgent(
  input: AgentRunInput,
  options: AgentRunOptions = {},
): Promise<AgentRunResponse> {
  const timeoutMs = Math.max(1_000, options.timeoutMs ?? DEFAULT_AGENT_TIMEOUT_MS);
  const controller = new AbortController();
  const externalSignal = options.signal;
  let timedOut = false;

  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = (): void => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const body = buildAgentRunRequest(input);
    return await apiFetch<AgentRunResponse>(AGENT_RUN_ENDPOINT, {
      method: 'POST',
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    if (timedOut) throw new AgentTimeoutError(timeoutMs);
    if (externalSignal?.aborted) throw new AgentCancelledError();
    if (error instanceof DOMException && error.name === 'AbortError') throw new AgentCancelledError();
    if (error instanceof Error && error.name === 'AbortError') throw new AgentCancelledError();
    if (error instanceof AgentNetworkError) throw error;
    if (error instanceof TypeError) throw new AgentNetworkError();
    throw error;
  } finally {
    globalThis.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export const agentApi = {
  run: runAgent,
};

const MODIFYING_TOOLS = new Set(['create_new_file', 'single_find_and_replace']);

/** Liste triée et dédupliquée des fichiers modifiés avec succès par les outils de l'agent. */
export function collectModifiedFiles(steps: readonly AgentStep[]): string[] {
  const changes = new Set<string>();
  for (const step of steps) {
    const callsById = new Map(step.toolCalls.map((call) => [call.id, call]));
    for (const result of step.toolResults) {
      if (!result.ok || !MODIFYING_TOOLS.has(result.name)) continue;
      const call = callsById.get(result.toolCallId);
      const filepath = call?.arguments.filepath;
      if (typeof filepath === 'string' && filepath.trim().length > 0) {
        changes.add(filepath.trim());
      }
    }
  }
  return [...changes].sort((a, b) => a.localeCompare(b));
}

function normalizeAgentFilePath(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .replace(/\/{2,}/g, '/');
  if (!normalized || normalized.length > 300) return null;
  const segments = normalized.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) return null;
  return normalized;
}

function isAllowedNewProjectFile(filePath: string): boolean {
  if (!filePath.startsWith('src/') && !filePath.startsWith('public/')) return false;
  return ALLOWED_FILE_EXTENSIONS.some((extension) => filePath.toLowerCase().endsWith(extension));
}

export interface AgentFileChangesResult {
  files: Record<string, string>;
  modifiedPaths: string[];
}

/**
 * Rejoue les modifications réussies de l'agent (création / remplacement) sur
 * les fichiers du Builder afin de rafraîchir l'éditeur et l'aperçu.
 */
export function applyAgentFileChanges(
  files: Record<string, string>,
  steps: readonly AgentStep[],
): AgentFileChangesResult {
  const next: Record<string, string> = { ...files };
  const modified = new Set<string>();
  let changed = false;

  for (const step of steps) {
    const resultsByCallId = new Map(step.toolResults.map((result) => [result.toolCallId, result]));
    for (const call of step.toolCalls) {
      const result = resultsByCallId.get(call.id);
      if (!result?.ok) continue;
      const filePath = normalizeAgentFilePath(call.arguments.filepath);
      if (!filePath) continue;

      if (call.name === 'create_new_file') {
        if (Object.prototype.hasOwnProperty.call(next, filePath)) continue;
        if (!isAllowedNewProjectFile(filePath)) continue;
        const contents = call.arguments.contents;
        if (typeof contents !== 'string') continue;
        next[filePath] = contents;
        changed = true;
        modified.add(filePath);
        continue;
      }

      if (call.name === 'single_find_and_replace') {
        if (!Object.prototype.hasOwnProperty.call(next, filePath)) continue;
        const oldString = call.arguments.old_string;
        const newString = call.arguments.new_string;
        if (typeof oldString !== 'string' || oldString.length === 0 || typeof newString !== 'string') continue;
        const current = next[filePath] ?? '';
        if (!current.includes(oldString)) continue;
        const replaceAllValue = call.arguments.replace_all;
        const replaceAll = replaceAllValue === true || replaceAllValue === 'true';
        const updated = replaceAll
          ? current.split(oldString).join(newString)
          : current.replace(oldString, newString);
        if (updated === current) continue;
        next[filePath] = updated;
        changed = true;
        modified.add(filePath);
      }
    }
  }

  return {
    files: changed ? next : files,
    modifiedPaths: [...modified].sort((a, b) => a.localeCompare(b)),
  };
}

/** Évalue l'erreur d'un run agent pour l'UI (repli, message clair). */
export function describeAgentError(error: unknown): AgentErrorInfo {
  if (error instanceof AgentCancelledError) {
    return { kind: 'cancelled', message: error.message, canFallback: false };
  }
  if (error instanceof AgentTimeoutError) {
    return { kind: 'timeout', message: error.message, canFallback: false };
  }
  if (error instanceof AgentNetworkError) {
    return { kind: 'network', message: error.message, canFallback: true };
  }
  if (error instanceof ApiError) {
    if (error.status === 429) {
      return {
        kind: 'rate_limit',
        message: 'L’agent Continue est temporairement limité (HTTP 429). Réessayez dans un instant ou utilisez l’Assistant Prism.',
        canFallback: true,
      };
    }
    if (error.status === 404) {
      return {
        kind: 'not_found',
        message: 'Le service Agent Continue est introuvable (HTTP 404). Utilisez l’Assistant Prism ou vérifiez le déploiement.',
        canFallback: true,
      };
    }
    if (error.status >= 500) {
      return { kind: 'server', message: `${error.message} (HTTP ${error.status})`, canFallback: true };
    }
    return { kind: 'client', message: error.message, canFallback: false };
  }
  if (error instanceof Error) {
    return { kind: 'unknown', message: error.message || 'Une erreur inattendue est survenue.', canFallback: false };
  }
  return { kind: 'unknown', message: 'Une erreur inattendue est survenue.', canFallback: false };
}

/** Message lisible pour toute erreur survenue pendant un run agent. */
export function agentErrorMessage(error: unknown): string {
  return describeAgentError(error).message;
}
