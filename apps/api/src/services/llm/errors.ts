import type { SseErrorEvent } from '@prism-forge/shared-types';
import { safeErrorLogDetails } from '../../utils/http';
import { LlmProviderError } from './types';

type ProviderFailureCode = Extract<SseErrorEvent['code'], 'INVALID_API_KEY' | 'QUOTA_EXCEEDED' | 'PROVIDER_ERROR'>;

export function mapProviderFailure(error: LlmProviderError): { code: ProviderFailureCode; message: string; retryable: boolean; retryAfterMs?: number } {
  if (error.statusCode === 401 || error.statusCode === 403) return { code: 'INVALID_API_KEY', message: 'Clé API invalide.', retryable: false };
  if (error.statusCode === 402 || error.statusCode === 429) return { code: 'QUOTA_EXCEEDED', message: 'Quota fournisseur épuisé ou temporairement limité.', retryable: error.retryable, ...(error.statusCode === 429 ? { retryAfterMs: error.retryAfterMs ?? 60_000 } : {}) };
  return { code: 'PROVIDER_ERROR', message: error.message.slice(0, 400), retryable: error.retryable };
}

/**
 * Détails structurés et sûrs pour journaliser un échec fournisseur.
 * N'inclut jamais les en-têtes HTTP, les clés API ni le corps de requête.
 */
export interface ProviderFailureLogDetails {
  errorName: string;
  errorMessage: string;
  providerErrorCode: ProviderFailureCode;
  retryable: boolean;
  upstreamStatus?: number;
  upstreamBodyExcerpt?: string;
  causeName?: string;
  causeMessage?: string;
}

export function providerFailureLogDetails(error: LlmProviderError): ProviderFailureLogDetails {
  const details = safeErrorLogDetails(error, false);
  const failure = mapProviderFailure(error);
  const cause = error.cause !== undefined ? safeErrorLogDetails(error.cause, false) : null;
  return {
    errorName: details.name,
    errorMessage: details.message,
    providerErrorCode: failure.code,
    retryable: failure.retryable,
    ...(error.statusCode !== undefined ? { upstreamStatus: error.statusCode } : {}),
    ...(error.upstreamBodyExcerpt ? { upstreamBodyExcerpt: error.upstreamBodyExcerpt } : {}),
    ...(cause ? { causeName: cause.name, causeMessage: cause.message.slice(0, 500) } : {}),
  };
}
