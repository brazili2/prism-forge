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

interface AnthropicEvent {
  type?: string;
  delta?: { type?: string; text?: string };
  message?: { usage?: { input_tokens?: number; output_tokens?: number } };
  usage?: { output_tokens?: number };
  error?: { message?: string; type?: string };
}

export interface AnthropicProviderConfig {
  apiKey: string;
  baseUrl: string;
  temperature: number;
}

/** Provider Anthropic Messages API en streaming. La clé ne quitte jamais le serveur. */
export class AnthropicProvider implements LlmProvider {
  readonly name = 'anthropic';
  private readonly config: AnthropicProviderConfig;

  constructor(config: AnthropicProviderConfig) {
    if (!config.apiKey) throw new LlmProviderError('ANTHROPIC_API_KEY manquant.', { retryable: false });
    this.config = config;
  }

  async *streamCompletion(messages: LlmMessage[], options: LlmRequestOptions): AsyncGenerator<LlmStreamPart, void, void> {
    const system = messages
      .filter((message) => message.role === 'system')
      .map((message) => message.content)
      .join('\n\n');
    const conversation = messages
      .filter((message) => message.role !== 'system')
      .map((message) => ({ role: message.role, content: message.content }));

    const url = `${this.config.baseUrl.replace(/\/+$/, '')}/messages`;
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'x-api-key': this.config.apiKey,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({
          model: options.model,
          system,
          messages: conversation,
          max_tokens: options.maxOutputTokens,
          temperature: options.temperature ?? this.config.temperature,
          stream: true,
        }),
        signal: options.signal,
      });
    } catch (error) {
      if (options.signal.aborted) throw error;
      throw new LlmProviderError('Impossible de joindre Anthropic.', { retryable: true, cause: error });
    }

    if (!response.ok || !response.body) {
      const text = await response.text().catch(() => '');
      const retrySeconds = Number(response.headers.get('retry-after'));
      throw new LlmProviderError(summarizeProviderError(response.status, text), {
        statusCode: response.status,
        retryAfterMs: Number.isFinite(retrySeconds) ? retrySeconds * 1000 : undefined,
        retryable: response.status === 429 || response.status >= 500,
        upstreamBodyExcerpt: text,
      });
    }

    let promptTokens: number | undefined;
    let completionTokens: number | undefined;
    const remainingHeader = response.headers.get('anthropic-ratelimit-input-tokens-remaining') ?? response.headers.get('anthropic-ratelimit-requests-remaining');
    const providerQuotaRemaining = remainingHeader !== null && Number.isFinite(Number(remainingHeader)) ? Number(remainingHeader) : undefined;
    const resetHeader = response.headers.get('anthropic-ratelimit-input-tokens-reset') ?? response.headers.get('retry-after');
    const resetSeconds = resetHeader ? Number(resetHeader) : NaN;
    const absoluteReset = resetHeader ? Date.parse(resetHeader) : NaN;
    const quotaResetAt = Number.isFinite(resetSeconds) ? new Date(Date.now() + resetSeconds * 1000).toISOString() : Number.isFinite(absoluteReset) ? new Date(absoluteReset).toISOString() : undefined;

    for await (const block of iterateSseBlocks(response.body, options.signal)) {
      const event = safeJsonParse<AnthropicEvent>(block.data);
      if (!event) continue;
      switch (event.type) {
        case 'content_block_delta': {
          const text = event.delta?.type === 'text_delta' ? event.delta.text : undefined;
          if (typeof text === 'string' && text.length > 0) yield { type: 'text', text };
          break;
        }
        case 'message_start': {
          promptTokens = event.message?.usage?.input_tokens ?? promptTokens;
          completionTokens = event.message?.usage?.output_tokens ?? completionTokens;
          break;
        }
        case 'message_delta': {
          completionTokens = event.usage?.output_tokens ?? completionTokens;
          break;
        }
        case 'error': {
          throw new LlmProviderError(`Anthropic : ${event.error?.message ?? 'erreur de streaming'}`, {
            statusCode: event.error?.type === 'invalid_api_key' ? 401 : event.error?.type === 'rate_limit_error' ? 429 : undefined,
            retryable: event.error?.type === 'overloaded_error' || event.error?.type === 'rate_limit_error',
            upstreamBodyExcerpt: JSON.stringify(event.error ?? {}),
          });
        }
        default:
          break;
      }
    }

    const usage: TokenUsage = { promptTokens, completionTokens, ...(providerQuotaRemaining !== undefined ? { providerQuotaRemaining } : {}), ...(quotaResetAt ? { quotaResetAt } : {}) };
    if (promptTokens !== undefined || completionTokens !== undefined) {
      usage.totalTokens = (promptTokens ?? 0) + (completionTokens ?? 0);
      yield { type: 'usage', usage };
    }
    else if (providerQuotaRemaining !== undefined || quotaResetAt) yield { type: 'usage', usage };
  }
}
