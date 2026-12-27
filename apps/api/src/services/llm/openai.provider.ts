import { randomUUID } from 'node:crypto';
import type { TokenUsage } from '@prism-forge/shared-types';
import {
  iterateSseBlocks,
  LlmProviderError,
  safeJsonParse,
  summarizeProviderError,
  type LlmMessage,
  type LlmProvider,
  type LlmRequestOptions,
  type LlmStreamPart,
} from './types';

interface OpenAiChunk {
  choices?: Array<{
    delta?: {
      content?: string | null;
      tool_calls?: Array<{
        index?: number;
        id?: string;
        type?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null;
  error?: { message?: string; code?: string; type?: string };
}

export interface OpenAiProviderConfig {
  apiKey: string;
  baseUrl: string;
  temperature: number;
}

function parseResetHeader(value: string | null): string | undefined {
  if (!value) return undefined;
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return new Date(numeric > 1e12 ? numeric : Date.now() + numeric * 1000).toISOString();
  const parts = [...value.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h)/g)];
  if (!parts.length) return undefined;
  const milliseconds = parts.reduce((total, match) => total + Number(match[1]) * ({ ms: 1, s: 1000, m: 60_000, h: 3_600_000 }[match[2] as 'ms' | 's' | 'm' | 'h'] ?? 0), 0);
  return new Date(Date.now() + milliseconds).toISOString();
}

/** Provider compatible OpenAI Chat Completions (OpenAI, Azure-compatible, OpenRouter, Groq, Ollama...). */
export class OpenAiProvider implements LlmProvider {
  readonly name = 'openai';
  private readonly config: OpenAiProviderConfig;

  constructor(config: OpenAiProviderConfig) {
    if (!config.apiKey) throw new LlmProviderError('LLM_API_KEY (ou OPENAI_API_KEY) manquant.', { retryable: false });
    this.config = config;
  }

  private serializeMessage(message: LlmMessage): Record<string, unknown> {
    if (message.role === 'tool') {
      return {
        role: 'tool',
        tool_call_id: message.toolCallId ?? '',
        content: message.content,
        ...(message.name ? { name: message.name } : {}),
      };
    }
    if (message.role === 'assistant' && message.toolCalls?.length) {
      return {
        role: 'assistant',
        content: message.content.length > 0 ? message.content : null,
        tool_calls: message.toolCalls.map((toolCall) => ({
          id: toolCall.id,
          type: 'function',
          function: { name: toolCall.name, arguments: toolCall.arguments },
        })),
      };
    }
    return { role: message.role, content: message.content };
  }

  async *streamCompletion(messages: LlmMessage[], options: LlmRequestOptions): AsyncGenerator<LlmStreamPart, void, void> {
    const url = `${this.config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const tools = options.tools?.length
      ? options.tools.map((tool) => ({
          type: 'function',
          function: {
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
          },
        }))
      : undefined;
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({
          model: options.model,
          messages: messages.map((message) => this.serializeMessage(message)),
          stream: true,
          temperature: options.temperature ?? this.config.temperature,
          max_tokens: options.maxOutputTokens,
          ...(tools
            ? {
                tools,
                // OpenAI-compatible routers can return calls even if some backends
                // ignore `none`; keep the request and model behavior consistent.
                tool_choice: 'auto',
              }
            : {}),
          ...(this.config.baseUrl.includes('api.openai.com') ? { stream_options: { include_usage: true } } : {}),
        }),
        signal: options.signal,
      });
    } catch (error) {
      if (options.signal.aborted) throw error;
      throw new LlmProviderError('Impossible de joindre le provider LLM.', { retryable: true, cause: error });
    }

    if (!response.ok || !response.body) {
      const text = await response.text().catch(() => '');
      const retryAfter = response.headers.get('retry-after');
      const retrySeconds = retryAfter ? Number(retryAfter) : NaN;
      throw new LlmProviderError(summarizeProviderError(response.status, text), {
        statusCode: response.status,
        retryAfterMs: Number.isFinite(retrySeconds) ? retrySeconds * 1000 : undefined,
        retryable: response.status === 429 || response.status >= 500,
        upstreamBodyExcerpt: text,
      });
    }

    let usage: TokenUsage | undefined;
    const toolCalls = new Map<number, { id: string; name: string; arguments: string }>();
    const remainingHeader = response.headers.get('x-ratelimit-remaining-tokens') ?? response.headers.get('x-ratelimit-remaining');
    const providerQuotaRemaining = remainingHeader !== null && Number.isFinite(Number(remainingHeader)) ? Number(remainingHeader) : undefined;
    const quotaResetAt = parseResetHeader(response.headers.get('x-ratelimit-reset-tokens') ?? response.headers.get('x-ratelimit-reset') ?? response.headers.get('retry-after'));
    for await (const block of iterateSseBlocks(response.body, options.signal)) {
      if (block.data === '[DONE]') break;
      const chunk = safeJsonParse<OpenAiChunk>(block.data);
      if (!chunk) continue;
      if (chunk.error?.message) {
        const category = `${chunk.error.code ?? ''} ${chunk.error.type ?? ''} ${chunk.error.message}`.toLowerCase();
        const statusCode = /invalid_api_key|authentication|unauthorized/.test(category) ? 401 : /quota|rate.?limit|too many requests/.test(category) ? 429 : undefined;
        throw new LlmProviderError('Le fournisseur a interrompu le flux de génération.', {
          statusCode,
          retryable: statusCode === 429,
          upstreamBodyExcerpt: JSON.stringify(chunk.error),
        });
      }
      const text = chunk.choices?.[0]?.delta?.content;
      if (typeof text === 'string' && text.length > 0) {
        yield { type: 'text', text };
      }
      for (const delta of chunk.choices?.[0]?.delta?.tool_calls ?? []) {
        const index = delta.index ?? toolCalls.size;
        const toolCall = toolCalls.get(index) ?? { id: delta.id ?? randomUUID(), name: '', arguments: '' };
        if (delta.id) toolCall.id = delta.id;
        if (delta.function?.name) toolCall.name += delta.function.name;
        if (delta.function?.arguments) toolCall.arguments += delta.function.arguments;
        toolCalls.set(index, toolCall);
      }
      if (chunk.usage) {
        usage = {
          promptTokens: chunk.usage.prompt_tokens,
          completionTokens: chunk.usage.completion_tokens,
          totalTokens: chunk.usage.total_tokens,
          ...(providerQuotaRemaining !== undefined ? { providerQuotaRemaining } : {}),
          ...(quotaResetAt ? { quotaResetAt } : {}),
        };
      }
    }
    for (const toolCall of toolCalls.values()) {
      if (toolCall.name) yield { type: 'tool_call', ...toolCall };
    }
    if (usage || providerQuotaRemaining !== undefined || quotaResetAt) yield { type: 'usage', usage: usage ?? { providerQuotaRemaining, quotaResetAt } };
  }
}
