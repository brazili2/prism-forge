import { existsSync } from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  runAgentLoop,
  type AgentMessage,
  type AgentModel,
  type AgentToolDefinition,
  type AgentUsage,
} from '@prism-forge/continue-agent';
import { HttpError, parseOrThrow, sendError } from '../utils/http';
import { rateLimitKey } from '../utils/auth';
import { mapProviderFailure } from '../services/llm/errors';
import { LlmProviderError, type LlmMessage } from '../services/llm/types';
import { providerFailureLogDetails } from '../services/llm/errors';

const agentRunSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(1, 'Le prompt est requis.')
    .max(20_000, 'Le prompt est trop long (20 000 caractères max).'),
  workspaceDir: z.string().trim().min(1).max(500).optional(),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(20_000),
      }),
    )
    .max(24)
    .optional(),
  maxSteps: z.number().int().min(1).max(12).optional(),
  context: z.string().trim().max(20_000, 'Le contexte est trop long (20 000 caractères max).').optional(),
  files: z
    .record(z.string().min(1).max(300), z.string().max(200_000))
    .refine((files) => Object.keys(files).length <= 100, {
      message: 'Trop de fichiers de contexte (100 max).',
    })
    .optional(),
});

const MAX_FILES_CONTEXT_CHARS = 60_000;

/** Compose le prompt final en y annexant le contexte et les fichiers du projet. */
function composeAgentPrompt(input: z.infer<typeof agentRunSchema>): string {
  const sections = [input.prompt];

  if (input.context) {
    sections.push(`Contexte fourni par l'application :\n${input.context}`);
  }

  if (input.files) {
    const entries = Object.entries(input.files).sort(([left], [right]) => left.localeCompare(right));
    if (entries.length > 0) {
      const formatted = entries
        .map(([filePath, content]) => `### ${filePath}\n\`\`\`\n${content}\n\`\`\``)
        .join('\n\n');
      const truncated = formatted.length > MAX_FILES_CONTEXT_CHARS;
      const bundled = truncated
        ? `${formatted.slice(0, MAX_FILES_CONTEXT_CHARS)}\n\n[contexte tronqué]`
        : formatted;
      sections.push(
        `Fichiers du projet courant fournis par l'éditeur (pour contexte ; utilise les outils pour lire ou modifier le workspace) :\n\n${bundled}`,
      );
    }
  }

  return sections.join('\n\n');
}

function repoRoot(): string {
  const configured = process.env.AGENT_WORKSPACE_DIR?.trim();
  if (configured) return path.resolve(configured);
  // In dev/test, locate the monorepo root from any package cwd. In production
  // containers the workspace manifest is absent, so fall back to cwd (/app).
  let current = path.resolve(process.cwd());
  while (true) {
    if (existsSync(path.join(current, 'pnpm-workspace.yaml'))) return current;
    const parent = path.dirname(current);
    if (parent === current) return path.resolve(process.cwd());
    current = parent;
  }
}

function resolveWorkspaceDir(input: string | undefined): string {
  const root = repoRoot();
  if (!input) return root;
  const resolved = path.resolve(root, input);
  const relative = path.relative(root, resolved);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new HttpError(400, 'INVALID_WORKSPACE', 'workspaceDir doit rester dans le dépôt Prism Forge.');
  }
  return resolved;
}

function toLlmMessages(messages: AgentMessage[]): LlmMessage[] {
  return messages.map((message) => ({
    role: message.role,
    content: message.content,
    ...(message.toolCallId ? { toolCallId: message.toolCallId } : {}),
    ...(message.toolCalls ? { toolCalls: message.toolCalls } : {}),
    ...(message.name ? { name: message.name } : {}),
  }));
}

function toLlmTools(tools: AgentToolDefinition[] | undefined) {
  return tools?.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  }));
}

export async function registerAgentRoutes(fastify: FastifyInstance): Promise<void> {
  const { env, llmSelection } = fastify;

  fastify.post(
    '/run',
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
      const body = parseOrThrow(agentRunSchema, request.body);
      const workspaceDir = resolveWorkspaceDir(body.workspaceDir);

      const model: AgentModel = {
        name: `${llmSelection.provider.name}:${llmSelection.model}`,
        async *stream(messages, { signal, tools }) {
          for await (const part of llmSelection.provider.streamCompletion(toLlmMessages(messages), {
            model: llmSelection.model,
            maxOutputTokens: env.LLM_MAX_OUTPUT_TOKENS,
            signal,
            ...(tools?.length ? { tools: toLlmTools(tools), toolChoice: 'auto' as const } : {}),
          })) {
            if (part.type === 'text') {
              yield { type: 'text', text: part.text };
            } else if (part.type === 'tool_call') {
              yield { type: 'tool_call', id: part.id, name: part.name, arguments: part.arguments };
            } else {
              yield { type: 'usage', usage: part.usage as unknown as AgentUsage };
            }
          }
        },
      };

      const abortController = new AbortController();
      const onAborted = (): void => {
        abortController.abort(new Error('CLIENT_DISCONNECTED'));
      };
      request.raw.on('aborted', onAborted);
      const timer = setTimeout(() => {
        abortController.abort(new Error('AGENT_TIMEOUT'));
      }, env.LLM_TIMEOUT_MS);
      timer.unref?.();

      try {
        const result = await runAgentLoop({
          prompt: composeAgentPrompt(body),
          workspaceDir,
          ...(body.history ? { history: body.history } : {}),
          ...(body.maxSteps ? { maxSteps: body.maxSteps } : {}),
          model,
          signal: abortController.signal,
        });

        const relativeWorkspace = path.relative(repoRoot(), result.workspaceDir).split(path.sep).join('/');
        return reply.send({
          status: result.status,
          text: result.text,
          steps: result.steps,
          usage: result.usage,
          workspaceDir: relativeWorkspace || '.',
          model: {
            provider: llmSelection.provider.name,
            model: llmSelection.model,
            agent: result.model,
          },
        });
      } catch (error) {
        if (abortController.signal.aborted) {
          const reason = abortController.signal.reason;
          const timedOut = reason instanceof Error && reason.message === 'AGENT_TIMEOUT';
          if (timedOut) {
            return sendError(reply, 504, 'AGENT_TIMEOUT', "L'agent a dépassé le délai maximal.");
          }
          return sendError(reply, 499, 'CANCELLED', 'Requête agent annulée.');
        }
        if (error instanceof LlmProviderError) {
          const failure = mapProviderFailure(error);
          const statusCode =
            error.statusCode === 401 || error.statusCode === 403
              ? 401
              : error.statusCode === 402 || error.statusCode === 429
                ? 429
                : 502;
          request.log.error(
            {
              reqId: request.id,
              provider: llmSelection.provider.name,
              model: llmSelection.model,
              code: failure.code,
              responseStatus: statusCode,
              ...providerFailureLogDetails(error),
            },
            'Agent provider failure',
          );
          return sendError(reply, statusCode, failure.code, failure.message);
        }
        throw error;
      } finally {
        clearTimeout(timer);
        request.raw.off('aborted', onAborted);
      }
    },
  );
}
