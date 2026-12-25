import { LlmProviderError, type LlmMessage, type LlmProvider, type LlmRequestOptions, type LlmStreamPart } from './types';

export interface FailoverCandidate { provider: LlmProvider; model: string }
const cooldowns = new Map<string, number>();

export function createFailoverProvider(candidates: FailoverCandidate[]): LlmProvider {
  if (candidates.length === 0) throw new Error('At least one LLM provider is required.');
  return {
    name: `failover:${candidates.map(({ provider }) => provider.name).join(',')}`,
    async *streamCompletion(messages: LlmMessage[], options: LlmRequestOptions): AsyncGenerator<LlmStreamPart, void, void> {
      let streamedText = false;
      const now = Date.now();
      const ready = candidates.filter(({ provider, model }) => (cooldowns.get(`${provider.name}:${model}`) ?? 0) <= now);
      if (ready.length === 0) {
        const retryAfterMs = Math.max(1000, Math.min(...candidates.map(({ provider, model }) => (cooldowns.get(`${provider.name}:${model}`) ?? now + 1000) - now)));
        throw new LlmProviderError('Tous les fournisseurs sont en période de cooldown.', { statusCode: 429, retryable: true, retryAfterMs });
      }
      const failures: unknown[] = [];
      for (let index = 0; index < ready.length; index += 1) {
        const candidate = ready[index]!;
        try {
          for await (const part of candidate.provider.streamCompletion(messages, { ...options, model: candidate.model })) {
            if (part.type === 'text' && part.text) streamedText = true;
            yield part;
          }
          return;
        } catch (error) {
          failures.push(error);
          const status = error instanceof LlmProviderError ? error.statusCode : undefined;
          if (status === 429) cooldowns.set(`${candidate.provider.name}:${candidate.model}`, Date.now() + (error instanceof LlmProviderError ? error.retryAfterMs ?? 60_000 : 60_000));
          if (streamedText || ![401, 402, 429].includes(status ?? 0) || index === ready.length - 1) {
            const hasQuota = failures.some((failure) => failure instanceof LlmProviderError && [402, 429].includes(failure.statusCode ?? 0));
            const allInvalid = failures.every((failure) => failure instanceof LlmProviderError && failure.statusCode === 401);
            if (hasQuota && error instanceof LlmProviderError) {
              throw new LlmProviderError('Tous les quotas de secours disponibles sont épuisés.', { statusCode: 429, retryable: true, retryAfterMs: error.retryAfterMs });
            }
            if (allInvalid) throw new LlmProviderError('Toutes les clés API configurées sont invalides.', { statusCode: 401, retryable: false });
            throw error;
          }
        }
      }
    },
  };
}
