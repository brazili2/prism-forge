import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Project } from '@prisma/client';
import { z } from 'zod';
import {
  DEFAULT_LIMITS,
  createStarterFiles,
  languageFromPath,
  type GenerationMode,
  type GenerationSseEvent,
  type SseErrorEvent,
} from '@prism-forge/shared-types';
import { classifyPersistenceError, parseOrThrow, safeErrorLogDetails, sendError } from '../utils/http';
import { rateLimitKey } from '../utils/auth';
import { SSE_HEARTBEAT, formatSseEvent } from '../utils/sse';
import { orchestrateGeneration } from '../services/llm/orchestrator.service';
import { decryptSecret } from '../services/llm/crypto';
import { OpenAiProvider } from '../services/llm/openai.provider';
import { AnthropicProvider } from '../services/llm/anthropic.provider';
import { LlmProviderError, type LlmProvider } from '../services/llm/types';
import { createFailoverProvider } from '../services/llm/failover.service';
import { isSmallAdjustment, pruneProjectContext } from '../services/llm/economy.service';
import { mapProviderFailure } from '../services/llm/errors';
import {
  MAX_PROJECTS_PER_USER,
  filesToJson,
  normalizeStoredFiles,
} from '../services/project.service';

/* ─────────────────────────────────────────────────────────────
 * POST /v1/generate/stream
 * Réponse text/event-stream. Le handler "hijack" la réponse pour
 * écrire les événements au fil de l'eau (aucun buffering Fastify).
 * ───────────────────────────────────────────────────────────── */

const modeSchema = z.enum(['ui-2d', '3d-scene', 'motion-landing']);

function statusCodeForGenerationError(code: SseErrorEvent['code']): number {
  if (code === 'INVALID_INPUT') return 400;
  if (code === 'SAVE_CONFLICT' || code === 'SAVE_REFERENCE_CONFLICT') return 409;
  if (code === 'PARSER_ERROR' || code === 'VALIDATION_FAILED' || code === 'PERSISTENCE_VALIDATION_FAILED') return 422;
  if (code === 'UNAUTHENTICATED' || code === 'INVALID_API_KEY') return 401;
  if (code === 'QUOTA_EXCEEDED' || code === 'RATE_LIMITED') return 429;
  if (code === 'DATABASE_UNAVAILABLE') return 503;
  if (code === 'PROVIDER_ERROR') return 502;
  return 500;
}

const generateSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(3, 'La demande doit contenir au moins 3 caractères.')
    .max(DEFAULT_LIMITS.maxPromptChars, `La demande dépasse ${DEFAULT_LIMITS.maxPromptChars} caractères.`),
  mode: modeSchema,
  projectId: z.string().uuid('projectId invalide.').optional(),
  title: z.string().trim().min(1).max(120).optional(),
  focusPaths: z.array(z.string().max(200)).max(16).optional(),
  history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(12_000) })).max(24).optional(),
  files: z
    .record(z.string().min(1).max(200), z.string().max(DEFAULT_LIMITS.maxFileBytes * 2))
    .refine((files) => Object.keys(files).length <= 120, { message: 'Trop de fichiers dans le brouillon (120 max).' })
    .refine(
      (files) => Object.values(files).reduce((total, content) => total + content.length, 0) <= 2_400_000,
      { message: 'Brouillon trop volumineux.' },
    )
    .optional(),
});

const SSE_HEADERS: Record<string, string> = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
  'X-Content-Type-Options': 'nosniff',
};

export async function registerGenerateRoutes(fastify: FastifyInstance): Promise<void> {
  const { env, llmSelection } = fastify;

  fastify.post(
    '/generate/stream',
    {
      preHandler: [fastify.authenticate],
      config: {
        rateLimit: {
          max: env.RATE_LIMIT_GENERATE_PER_MIN,
          timeWindow: '1 minute',
          keyGenerator: rateLimitKey,
        },
      },
    },
    async (request, reply) => {
      const body = parseOrThrow(generateSchema, request.body);
      const userId = request.user.sub;

      /* ── 1) Résolution du projet AVANT d'ouvrir le flux (erreurs HTTP propres) ── */
      let project: Project | null = null;
      if (body.projectId) {
        project = await fastify.prisma.project.findFirst({ where: { id: body.projectId, userId } });
        if (!project) return sendError(reply, 404, 'PROJECT_NOT_FOUND', 'Projet introuvable.');
      } else {
        const count = await fastify.prisma.project.count({ where: { userId } });
        if (count >= MAX_PROJECTS_PER_USER) {
          return sendError(reply, 409, 'PROJECT_LIMIT', `Limite de ${MAX_PROJECTS_PER_USER} projets atteinte.`);
        }
      }

      const mode = body.mode as GenerationMode;
      const draftFiles = body.files ? normalizeStoredFiles(body.files) : {};
      // Le brouillon envoyé par le Builder (édition manuelle non sauvegardée incluse)
      // est la source de vérité de la mise à jour partielle ; sinon on retombe sur
      // la base ou le scaffold. L'appartenance du projet est vérifiée ci-dessus.
      const existingFiles: Record<string, string> =
        Object.keys(draftFiles).length > 0
          ? draftFiles
          : project
            ? normalizeStoredFiles(project.files)
            : createStarterFiles(mode);

      /* ── 2) Ouverture du flux SSE ─────────────────────────────────────────── */
      reply.hijack();
      const raw = reply.raw;
      // Désactive Nagle pour les petits frames SSE (absent des sockets simulées des tests).
      request.raw.socket?.setNoDelay?.(true);
      raw.writeHead(200, SSE_HEADERS);
      raw.flushHeaders();

      const generationId = randomUUID();
      const abortController = new AbortController();
      let closed = false;
      let completed = false;

      const send = (event: GenerationSseEvent): void => {
        if (closed || completed || raw.writableEnded) return;
        try {
          raw.write(formatSseEvent(event));
        } catch {
          closed = true;
          abortController.abort(new Error('WRITE_FAILED'));
        }
      };

      const heartbeat = setInterval(() => {
        if (closed || completed || raw.writableEnded) return;
        try {
          raw.write(SSE_HEARTBEAT);
        } catch {
          closed = true;
          abortController.abort(new Error('HEARTBEAT_FAILED'));
        }
      }, 15_000);
      heartbeat.unref?.();

      const onDisconnect = (): void => {
        if (completed || closed) return;
        closed = true;
        abortController.abort(new Error('CLIENT_DISCONNECTED'));
      };
      raw.on('close', onDisconnect);
      request.raw.on('aborted', onDisconnect);

      const cleanup = (): void => {
        clearInterval(heartbeat);
        raw.off('close', onDisconnect);
        request.raw.off('aborted', onDisconnect);
      };

      const fail = (code: SseErrorEvent['code'], message: string, retryable: boolean, statusCode?: number): void => {
        send({ type: 'error', generationId, code, message, retryable, requestId: request.id, ...(statusCode ? { statusCode } : {}) });
      };

      try {
        const byokSettings = await (fastify.prisma as any).llmSettings.findUnique({ where: { userId } });
        let selectedProvider = llmSelection.provider;
        let selectedModel = llmSelection.model;
        let economyMode = true;
        let providerCacheId = llmSelection.provider.name;
        if (byokSettings) {
          const settings = JSON.parse(decryptSecret(byokSettings.ciphertext, env.BYOK_ENCRYPTION_KEY)) as {
            primary: { provider: string; key: string; model: string };
            fallback?: Array<{ provider: string; key: string; model: string }>;
            economy?: boolean;
          };
          providerCacheId = createHash('sha256').update(JSON.stringify([settings.primary, settings.fallback ?? []])).digest('hex');
          const endpoints: Record<string, string> = { openai: 'https://api.openai.com/v1', gemini: 'https://generativelanguage.googleapis.com/v1beta/openai', openrouter: 'https://openrouter.ai/api/v1', deepseek: 'https://api.deepseek.com/v1', groq: 'https://api.groq.com/openai/v1' };
          const pruned = pruneProjectContext(existingFiles, body.prompt, body.focusPaths);
          const useEconomy = settings.economy !== false && isSmallAdjustment(body.prompt, Object.keys(pruned.files).length);
          economyMode = settings.economy !== false;
          const economyModels: Record<string, string> = { openai: 'gpt-4o-mini', anthropic: 'claude-3-5-haiku-latest', gemini: 'gemini-2.0-flash', openrouter: 'google/gemini-2.0-flash-exp:free', deepseek: 'deepseek-chat', groq: 'llama-3.1-8b-instant' };
          const candidates = [settings.primary, ...(settings.fallback ?? [])].map((entry): { provider: LlmProvider; model: string } => ({
            provider: entry.provider === 'anthropic'
              ? new AnthropicProvider({ apiKey: entry.key, baseUrl: 'https://api.anthropic.com/v1', temperature: 0.55 })
              : new OpenAiProvider({ apiKey: entry.key, baseUrl: endpoints[entry.provider] ?? endpoints.openai!, temperature: 0.55 }),
            model: useEconomy ? (economyModels[entry.provider] ?? entry.model) : entry.model,
          }));
          selectedProvider = createFailoverProvider(candidates);
          selectedModel = candidates[0]!.model;
        }
        const contextDigest = createHash('sha256').update(JSON.stringify(Object.entries(existingFiles).sort(([a], [b]) => a.localeCompare(b)))).digest('hex');
        const cacheKey = `llm:result:${createHash('sha256').update(JSON.stringify([userId, body.prompt, mode, contextDigest, providerCacheId, selectedModel, economyMode, body.focusPaths ?? [], body.history ?? []])).digest('hex')}`;
        let result: Awaited<ReturnType<typeof orchestrateGeneration>> | null = null;
        let cacheHit = false;
        if (fastify.redis) {
          try {
            const cached = await fastify.redis.get(cacheKey);
            if (cached) {
              const parsed = JSON.parse(cached) as Awaited<ReturnType<typeof orchestrateGeneration>>;
              if (parsed.ok) { result = { ...parsed, usage: undefined, latencyMs: 0 }; cacheHit = true; }
            }
          } catch { /* cache failure must never stop a generation */ }
        }
        if (result?.ok) {
          const artifactId = randomUUID();
          send({ type: 'start', generationId, mode, partial: true, timestamp: Date.now() });
          send({ type: 'status', generationId, stage: 'generating', message: 'Résultat identique réutilisé depuis le cache.' });
          send({ type: 'artifact_start', generationId, artifactId, title: result.title, mode });
          for (const path of result.modifiedPaths) {
            const content = result.files[path]!;
            const language = languageFromPath(path);
            send({ type: 'file_start', generationId, artifactId, path, language });
            send({ type: 'file_delta', generationId, artifactId, path, delta: content });
            send({ type: 'file_end', generationId, artifactId, path, content, language });
          }
          send({ type: 'artifact_end', generationId, artifactId, files: result.modifiedPaths });
          send({ type: 'validation', generationId, validation: result.validation });
        } else {
          result = await orchestrateGeneration({
            generationId,
            prompt: body.prompt,
            mode,
            existingFiles,
            signal: abortController.signal,
            onEvent: send,
            ...(body.focusPaths ? { focusPaths: body.focusPaths } : {}),
            history: (body.history ?? []).map(({ role, content }) => ({ role, content })),
            economyMode,
            config: {
              provider: selectedProvider,
              model: selectedModel,
              maxOutputTokens: env.LLM_MAX_OUTPUT_TOKENS,
              timeoutMs: env.LLM_TIMEOUT_MS,
              cache: fastify.redis,
              parserLimits: {
                maxFiles: env.MAX_FILES_PER_GENERATION,
                maxFileBytes: env.MAX_FILE_BYTES,
                maxTotalBytes: env.MAX_TOTAL_BYTES,
              },
              onError: (error) => {
                fastify.log.error(
                  { reqId: request.id, generationId, provider: selectedProvider.name, projectId: project?.id, code: error instanceof LlmProviderError ? error.statusCode : undefined, ...safeErrorLogDetails(error, env.NODE_ENV === 'development') },
                  'Generation provider/parser failure',
                );
              },
            },
          });
          if (result.ok && fastify.redis) {
            await fastify.redis.set(cacheKey, JSON.stringify(result), 'EX', 1800).catch(() => undefined);
          }
        }

        if (closed) return;

        if (!result.ok) {
          if (result.error.code === 'QUOTA_EXCEEDED') {
            const retryAfterMs = result.error.retryAfterMs;
            await (fastify.prisma as any).llmUsage.upsert({
              where: { userId },
              create: { userId, providerQuotaRemaining: 0, ...(retryAfterMs ? { quotaResetAt: new Date(Date.now() + retryAfterMs) } : {}) },
              update: { providerQuotaRemaining: 0, ...(retryAfterMs ? { quotaResetAt: new Date(Date.now() + retryAfterMs) } : {}) },
            });
          }
          if (result.error.code !== 'CANCELLED') {
            fastify.log.warn(
              {
                reqId: request.id,
                generationId,
                provider: 'configured-llm',
                projectId: project?.id,
                code: result.error.code,
                message: result.error.message,
                retryable: result.error.retryable,
                statusCode: statusCodeForGenerationError(result.error.code),
                validationIssues: result.validation?.issues,
              },
              'Generation rejected without saving project files',
            );
            fail(result.error.code, result.error.message, result.error.retryable, statusCodeForGenerationError(result.error.code));
          }
          return;
        }

        if (result.usage && !cacheHit) {
          const usageDb = fastify.prisma as any;
          const currentUsage = await usageDb.llmUsage.findUnique({ where: { userId } });
          const now = Date.now();
          const resetMs = currentUsage?.quotaResetAt ? new Date(currentUsage.quotaResetAt).getTime() : 0;
          const expired = !currentUsage || now >= resetMs || now - new Date(currentUsage.periodStartedAt).getTime() >= 24 * 60 * 60 * 1000;
          const promptTokens = result.usage.promptTokens ?? 0;
          const completionTokens = result.usage.completionTokens ?? 0;
          const inputTokens = (currentUsage?.inputTokens ?? 0) + promptTokens;
          const outputTokens = (currentUsage?.outputTokens ?? 0) + completionTokens;
          const periodInputTokens = (expired ? 0 : currentUsage?.periodInputTokens ?? 0) + promptTokens;
          const periodOutputTokens = (expired ? 0 : currentUsage?.periodOutputTokens ?? 0) + completionTokens;
          await usageDb.llmUsage.upsert({
            where: { userId },
            create: { userId, inputTokens, outputTokens, periodInputTokens, periodOutputTokens, tokensSaved: result.usage.tokensSaved ?? 0, tokenCountsEstimated: result.usage.estimated ?? false, ...(result.usage.providerQuotaRemaining !== undefined ? { providerQuotaRemaining: result.usage.providerQuotaRemaining } : {}), ...(result.usage.quotaResetAt ? { quotaResetAt: new Date(result.usage.quotaResetAt) } : {}) },
            update: { inputTokens, outputTokens, periodInputTokens, periodOutputTokens, tokensSaved: { increment: result.usage.tokensSaved ?? 0 }, tokenCountsEstimated: currentUsage?.tokenCountsEstimated || result.usage.estimated || false, periodStartedAt: expired ? new Date() : currentUsage.periodStartedAt, providerQuotaRemaining: result.usage.providerQuotaRemaining ?? (expired ? null : currentUsage.providerQuotaRemaining), quotaResetAt: result.usage.quotaResetAt ? new Date(result.usage.quotaResetAt) : (expired ? null : currentUsage.quotaResetAt) },
          });
        }

        send({
          type: 'status',
          generationId,
          stage: 'persisting',
          message: 'Enregistrement du projet…',
        });

        let saved: Project;
        if (project) {
          saved = await fastify.prisma.project.update({
            where: { id: project.id },
            data: {
              files: filesToJson(result.files),
              mode: result.mode,
              ...(body.title ? { title: body.title } : {}),
            },
          });
        } else {
          saved = await fastify.prisma.project.create({
            data: {
              userId,
              title: body.title ?? result.title,
              mode: result.mode,
              files: filesToJson(result.files),
            },
          });
        }

        send({
          type: 'done',
          generationId,
          projectId: saved.id,
          title: saved.title,
          mode: result.mode,
          files: result.files,
          modifiedPaths: result.modifiedPaths,
          validation: result.validation,
          ...(result.usage ? { usage: result.usage } : {}),
          latencyMs: result.latencyMs,
        });
        completed = true;
      } catch (error) {
        if (!closed) {
          const persistenceFailure = classifyPersistenceError(error);
          const providerFailure = error instanceof LlmProviderError ? mapProviderFailure(error) : null;
          fastify.log.error(
            {
              reqId: request.id,
              generationId,
              provider: 'configured-llm',
              projectId: project?.id,
              ...(persistenceFailure ? { persistenceCode: (error as { code?: string }).code } : {}),
              ...safeErrorLogDetails(error, env.NODE_ENV === 'development'),
            },
            'Generation request failed before completion',
          );
          if (persistenceFailure) {
            fail(persistenceFailure.code as SseErrorEvent['code'], persistenceFailure.message, persistenceFailure.statusCode >= 500, persistenceFailure.statusCode);
          } else if (providerFailure && error instanceof LlmProviderError) {
            const statusCode = error.statusCode === 401 || error.statusCode === 403 ? 401 : error.statusCode === 402 || error.statusCode === 429 ? error.statusCode : 502;
            fail(providerFailure.code, providerFailure.message, providerFailure.retryable, statusCode);
          } else {
            fail('INTERNAL_ERROR', `Impossible de terminer la génération ou d’enregistrer le projet. Référence : ${request.id}.`, true, 500);
          }
        }
      } finally {
        cleanup();
        try {
          if (!raw.writableEnded) raw.end();
        } catch {
          // La socket peut déjà être détruite (client parti) : rien à faire.
        }
      }
    },
  );
}
