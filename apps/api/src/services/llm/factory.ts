import type { AppEnv } from '../../config/env';
import { AnthropicProvider } from './anthropic.provider';
import { MockProvider } from './mock.provider';
import { OpenAiProvider } from './openai.provider';
import type { LlmProvider } from './types';

export interface ProviderSelection {
  provider: LlmProvider;
  model: string;
}

/** Instancie le provider LLM à partir de l'environnement (clés uniquement côté serveur). */
export function createLlmProvider(env: AppEnv): ProviderSelection {
  const openAiCompatibleSelection = (): ProviderSelection => ({
    provider: new OpenAiProvider({
      apiKey: env.LLM_API_KEY || env.OPENAI_API_KEY,
      baseUrl: env.LLM_BASE_URL ?? env.OPENAI_BASE_URL,
      temperature: 0.55,
    }),
    model: env.LLM_MODEL,
  });

  switch (env.LLM_PROVIDER) {
    case 'openai':
    case 'openai_compatible':
      return openAiCompatibleSelection();
    case 'anthropic':
      return {
        provider: new AnthropicProvider({
          apiKey: env.ANTHROPIC_API_KEY,
          baseUrl: env.ANTHROPIC_BASE_URL,
          temperature: 0.55,
        }),
        model: env.ANTHROPIC_MODEL,
      };
    case 'mock':
    default:
      return {
        provider: new MockProvider(env.MOCK_LLM_DELAY_MS, { fixtureMode: env.NODE_ENV === 'test' }),
        model: 'mock-prism-1',
      };
  }
}
