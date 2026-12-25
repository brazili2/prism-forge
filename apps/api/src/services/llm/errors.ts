import { LlmProviderError } from './types';
import type { SseErrorEvent } from '@prism-forge/shared-types';

type ProviderFailureCode = Extract<SseErrorEvent['code'], 'INVALID_API_KEY' | 'QUOTA_EXCEEDED' | 'PROVIDER_ERROR'>;
export function mapProviderFailure(error: LlmProviderError): { code: ProviderFailureCode; message: string; retryable: boolean; retryAfterMs?: number } {
  if (error.statusCode === 401 || error.statusCode === 403) return { code: 'INVALID_API_KEY', message: 'Clé API invalide.', retryable: false };
  if (error.statusCode === 402 || error.statusCode === 429) return { code: 'QUOTA_EXCEEDED', message: 'Quota fournisseur épuisé ou temporairement limité.', retryable: error.retryable, ...(error.statusCode === 429 ? { retryAfterMs: error.retryAfterMs ?? 60_000 } : {}) };
  return { code: 'PROVIDER_ERROR', message: error.message.slice(0, 400), retryable: error.retryable };
}
