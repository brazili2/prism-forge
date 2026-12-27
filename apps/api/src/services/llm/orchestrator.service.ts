import {
  DEFAULT_LIMITS,
  type GenerationMode,
  type GenerationSseEvent,
  type SseErrorEvent,
  type TokenUsage,
  type ValidationResult,
} from '@prism-forge/shared-types';
import { buildSystemPrompt, buildUserPrompt } from '../../prompts/system.prompt';
import { applySearchReplacePatch, compressHistory, estimatePrunedTokensSaved, isSmallAdjustment, pruneProjectContext } from './economy.service';
import { PROMPT_VERSION } from '../../prompts/system.prompt';
import { mapProviderFailure } from './errors';
import {
  ArtifactStreamParser,
  CodeParserError,
  type ParserLimits,
} from '../codeParser.service';
import { validateProjectFiles } from '../validator.service';
import { LlmProviderError, type LlmMessage, type LlmProvider } from './types';

/* ─────────────────────────────────────────────────────────────
 * orchestrator.service.ts
 * LLM (stream) → ArtifactStreamParser (incrémental) → SSE → fusion
 * avec les fichiers existants → validation → résultat pour
 * persistance par la route. Aucune écriture DB ici.
 * ───────────────────────────────────────────────────────────── */

export interface OrchestratorConfig {
  provider: LlmProvider;
  model: string;
  maxOutputTokens: number;
  timeoutMs: number;
  cache?: { get(key: string): Promise<string | null>; set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown> } | null;
  parserLimits?: Partial<ParserLimits>;
  onError?: (error: unknown) => void;
}

export interface OrchestrateParams {
  generationId: string;
  prompt: string;
  mode: GenerationMode;
  existingFiles: Record<string, string>;
  signal: AbortSignal;
  onEvent: (event: GenerationSseEvent) => void;
  config: OrchestratorConfig;
  focusPaths?: string[];
  history?: LlmMessage[];
  economyMode?: boolean;
}

export type OrchestratorErrorCode = Extract<
  SseErrorEvent['code'],
  'PROVIDER_ERROR' | 'PARSER_ERROR' | 'VALIDATION_FAILED' | 'CANCELLED' | 'INTERNAL_ERROR' | 'QUOTA_EXCEEDED' | 'INVALID_API_KEY'
>;

export interface OrchestratorSuccess {
  ok: true;
  files: Record<string, string>;
  modifiedPaths: string[];
  title: string;
  mode: GenerationMode;
  validation: ValidationResult;
  usage?: TokenUsage;
  latencyMs: number;
}

export interface OrchestratorFailure {
  ok: false;
  error: { code: OrchestratorErrorCode; message: string; retryable: boolean; retryAfterMs?: number };
  files?: Record<string, string>;
  modifiedPaths?: string[];
  validation?: ValidationResult;
  latencyMs: number;
}

export type OrchestratorResult = OrchestratorSuccess | OrchestratorFailure;

const MAX_RAW_CHARS = 2_600_000;

function cleanTitle(raw: string): string {
  const cleaned = raw.replace(/[\u0000-\u001f<>"]/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.length > 0 ? cleaned.slice(0, 80) : 'Projet sans titre';
}

function deriveTitle(prompt: string): string {
  const firstLine = prompt.trim().split(/\r?\n/)[0] ?? 'Nouveau projet';
  return firstLine.length > 64 ? `${firstLine.slice(0, 61).trimEnd()}…` : firstLine;
}

function summarizeIssues(validation: ValidationResult): string {
  const errors = validation.issues.filter((issue) => issue.severity === 'error');
  const first = errors
    .slice(0, 3)
    .map((issue) => `${issue.code}${issue.path ? ` (${issue.path}${issue.line ? `:${issue.line}` : ''})` : ''}`)
    .join(', ');
  return `Validation bloquante : ${errors.length} erreur(s)${first ? ` — ${first}` : ''}.`;
}

export async function orchestrateGeneration(params: OrchestrateParams): Promise<OrchestratorResult> {
  const { generationId, prompt, mode, existingFiles, signal, onEvent, config } = params;
  const startedAt = Date.now();
  const emit = (event: GenerationSseEvent): void => onEvent(event);
  const elapsed = (): number => Date.now() - startedAt;

  const partial = Object.keys(existingFiles).length > 0;
  const pruned = pruneProjectContext(existingFiles, prompt, params.focusPaths);
  const tokensSaved = estimatePrunedTokensSaved(existingFiles, pruned.files);
  const patchMode = partial && isSmallAdjustment(prompt, Object.keys(pruned.files).length);
  const historyWasCompressed = (params.history?.length ?? 0) > 6;
  const compactHistory = compressHistory(params.history ?? []);
  const summary = historyWasCompressed ? compactHistory.shift()?.content : undefined;
  emit({ type: 'start', generationId, mode, partial, timestamp: startedAt });
  emit({
    type: 'status',
    generationId,
    stage: 'planning',
    message: partial ? 'Analyse du projet et de la demande…' : 'Initialisation du projet…',
  });

  const systemPromptKey = `llm:system:${PROMPT_VERSION}:${mode}:${patchMode ? 'patch' : 'full'}`;
  let systemPrompt = await config.cache?.get(systemPromptKey).catch(() => null);
  if (!systemPrompt) {
    systemPrompt = buildSystemPrompt({ mode, patchMode });
    await config.cache?.set(systemPromptKey, systemPrompt, 'EX', 86_400).catch(() => undefined);
  }
  const messages: LlmMessage[] = [
    { role: 'system', content: systemPrompt },
    ...compactHistory,
    {
      role: 'user',
      content: buildUserPrompt({
        prompt,
        mode,
        existingFiles: pruned.files,
        partialUpdate: partial,
        patchMode,
        fileTree: pruned.tree,
        historySummary: summary,
        ...(params.focusPaths ? { focusPaths: params.focusPaths } : {}),
      }),
    },
  ];

  const llmController = new AbortController();
  let timedOut = false;
  const onOuterAbort = (): void => {
    llmController.abort(signal.reason ?? new Error('CANCELLED_BY_CLIENT'));
  };
  if (signal.aborted) onOuterAbort();
  else signal.addEventListener('abort', onOuterAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    llmController.abort(new Error('LLM_TIMEOUT'));
  }, config.timeoutMs);

  const parser = new ArtifactStreamParser(config.parserLimits);
  const mergedFiles: Record<string, string> = { ...existingFiles };
  const modifiedPaths: string[] = [];
  const modifiedSet = new Set<string>();
  let title: string | undefined;
  let usage: TokenUsage | undefined;
  let rawChars = 0;
  let generatingStarted = false;

  const processParserEvents = (events: ReturnType<ArtifactStreamParser['push']>): void => {
    for (const event of events) {
      switch (event.type) {
        case 'artifact_start': {
          if (!title) title = cleanTitle(event.title ?? deriveTitle(prompt));
          emit({
            type: 'artifact_start',
            generationId,
            artifactId: event.artifactId,
            title,
            mode,
          });
          break;
        }
        case 'file_start':
          if (patchMode) break;
          emit({
            type: 'file_start',
            generationId,
            artifactId: event.artifactId,
            path: event.path,
            language: event.language,
          });
          break;
        case 'file_delta':
          if (patchMode) break;
          emit({
            type: 'file_delta',
            generationId,
            artifactId: event.artifactId,
            path: event.path,
            delta: event.delta,
          });
          break;
        case 'file_end':
          if (patchMode) break;
          emit({
            type: 'file_end',
            generationId,
            artifactId: event.artifactId,
            path: event.path,
            content: event.content,
            language: event.language,
          });
          break;
        case 'artifact_end': {
          const paths: string[] = [];
          for (const file of event.files) {
            let content = file.content;
            if (patchMode) {
              const original = existingFiles[file.path];
              if (original === undefined) throw new CodeParserError('INVALID_PATCH', `Patch path absent du contexte : ${file.path}`);
              try {
                content = applySearchReplacePatch(original, file.content);
              } catch {
                throw new CodeParserError('INVALID_PATCH', `Patch search/replace invalide ou ambigu : ${file.path}`);
              }
              emit({ type: 'file_start', generationId, artifactId: event.artifactId, path: file.path, language: file.language });
              emit({ type: 'file_delta', generationId, artifactId: event.artifactId, path: file.path, delta: content });
              emit({ type: 'file_end', generationId, artifactId: event.artifactId, path: file.path, content, language: file.language });
            }
            mergedFiles[file.path] = content;
            paths.push(file.path);
            if (!modifiedSet.has(file.path)) {
              modifiedSet.add(file.path);
              modifiedPaths.push(file.path);
            }
          }
          emit({ type: 'artifact_end', generationId, artifactId: event.artifactId, files: paths });
          break;
        }
        case 'warning':
          // Les avertissements de parsing (texte hors balises, artefact non-code)
          // ne sont pas transmis au client pour ne pas polluer le protocole SSE.
          break;
      }
    }
  };

  try {
    for await (const part of config.provider.streamCompletion(messages, {
      model: config.model,
      maxOutputTokens: config.maxOutputTokens,
      signal: llmController.signal,
    })) {
      if (part.type === 'usage') {
        usage = part.usage;
        continue;
      }
      if (part.type === 'tool_call') {
        throw new LlmProviderError('Le fournisseur a renvoyé un appel d’outil inattendu pendant la génération de fichiers.', {
          retryable: false,
        });
      }
      if (!generatingStarted) {
        generatingStarted = true;
        emit({ type: 'status', generationId, stage: 'generating', message: 'Génération des fichiers…' });
      }
      rawChars += part.text.length;
      if (rawChars > MAX_RAW_CHARS) {
        throw new LlmProviderError('Réponse du modèle trop volumineuse (limite de sécurité dépassée).', {
          retryable: false,
        });
      }
      processParserEvents(parser.push(part.text));
    }

    if (timedOut) {
      throw new LlmProviderError('Délai de génération dépassé.', { retryable: true });
    }
    if (llmController.signal.aborted) {
      return {
        ok: false,
        error: { code: 'CANCELLED', message: 'Génération annulée.', retryable: false },
        latencyMs: elapsed(),
      };
    }

    processParserEvents(parser.finish());

    if (!usage || usage.promptTokens === undefined || usage.completionTokens === undefined) {
      const estimatedPromptTokens = Math.ceil(messages.reduce((total, message) => total + message.content.length, 0) / 4);
      const estimatedCompletionTokens = Math.ceil(rawChars / 4);
      usage = {
        ...usage,
        promptTokens: usage?.promptTokens ?? estimatedPromptTokens,
        completionTokens: usage?.completionTokens ?? estimatedCompletionTokens,
        totalTokens: (usage?.promptTokens ?? estimatedPromptTokens) + (usage?.completionTokens ?? estimatedCompletionTokens),
        estimated: true,
      };
    }
    usage.tokensSaved = tokensSaved;

    if (parser.getArtifacts().length === 0 || modifiedPaths.length === 0) {
      return {
        ok: false,
        error: {
          code: 'PARSER_ERROR',
          message: 'Aucun fichier complet exploitable reçu (artefact XML absent ou vide).',
          retryable: true,
        },
        latencyMs: elapsed(),
      };
    }

    emit({ type: 'status', generationId, stage: 'validating', message: 'Validation sécurité et intégrité…' });
    const validation = validateProjectFiles(mergedFiles, {
      mode,
      maxFiles: DEFAULT_LIMITS.maxFilesPerGeneration,
      maxFileBytes: config.parserLimits?.maxFileBytes ?? DEFAULT_LIMITS.maxFileBytes,
      maxTotalBytes: config.parserLimits?.maxTotalBytes ?? DEFAULT_LIMITS.maxTotalBytes,
    });
    emit({ type: 'validation', generationId, validation });

    if (!validation.ok) {
      return {
        ok: false,
        error: { code: 'VALIDATION_FAILED', message: summarizeIssues(validation), retryable: true },
        files: mergedFiles,
        modifiedPaths,
        validation,
        latencyMs: elapsed(),
      };
    }

    return {
      ok: true,
      files: mergedFiles,
      modifiedPaths,
      title: title ?? cleanTitle(deriveTitle(prompt)),
      mode,
      validation,
      ...(usage ? { usage } : {}),
      latencyMs: elapsed(),
    };
  } catch (error) {
    if (signal.aborted) {
      return {
        ok: false,
        error: { code: 'CANCELLED', message: 'Génération annulée.', retryable: false },
        latencyMs: elapsed(),
      };
    }
    try {
      config.onError?.(error);
    } catch {
      // Un défaut du logger ne doit pas masquer l'erreur de génération.
    }
    if (error instanceof CodeParserError) {
      // Dernier événement de type `status` : la route émet ensuite l'événement `error`.
      // Aucun fichier incomplet n'est conservé.
      emit({
        type: 'status',
        generationId,
        stage: 'generating',
        message: 'Flux du modèle interrompu — aucun fichier incomplet ne sera conservé.',
      });
      return {
        ok: false,
        error: {
          code: 'PARSER_ERROR',
          message: `Sortie du modèle invalide (${error.code}) : ${error.message}`,
          retryable: true,
        },
        latencyMs: elapsed(),
      };
    }
    if (timedOut || (error instanceof Error && error.name === 'AbortError')) {
      return {
        ok: false,
        error: {
          code: timedOut ? 'PROVIDER_ERROR' : 'CANCELLED',
          message: timedOut ? 'Délai de génération dépassé.' : 'Génération annulée.',
          retryable: timedOut,
        },
        latencyMs: elapsed(),
      };
    }
    if (error instanceof LlmProviderError) {
      return {
        ok: false,
        error: mapProviderFailure(error),
        latencyMs: elapsed(),
      };
    }
    return {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Erreur interne pendant la génération.',
        retryable: true,
      },
      latencyMs: elapsed(),
    };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onOuterAbort);
    // Coupe le corps HTTP du provider si le client a annulé ou si on a fini tôt.
    if (!llmController.signal.aborted) llmController.abort();
  }
}
