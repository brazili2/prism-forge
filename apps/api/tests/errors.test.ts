import { describe, expect, it } from 'vitest';
import { classifyPersistenceError, persistenceDiagnostic, safeErrorLogDetails } from '../src/utils/http';
import { mapProviderFailure, providerFailureLogDetails } from '../src/services/llm/errors';
import { LlmProviderError, safeProviderBodyExcerpt } from '../src/services/llm/types';

describe('persistence error classification and safe diagnostics', () => {
  it('maps storage constraints to clear client-facing statuses', () => {
    expect(classifyPersistenceError({ code: 'P2002' })).toMatchObject({ statusCode: 409, code: 'SAVE_CONFLICT' });
    expect(classifyPersistenceError({ code: 'P2000' })).toMatchObject({ statusCode: 422, code: 'PERSISTENCE_VALIDATION_FAILED' });
    expect(classifyPersistenceError({ code: 'P2022' })).toMatchObject({ statusCode: 500, code: 'DATABASE_SCHEMA_ERROR' });
    expect(classifyPersistenceError({ code: 'P1001' })).toMatchObject({ statusCode: 503, code: 'DATABASE_UNAVAILABLE' });
  });

  it('redacts key-like values while retaining a development stack', () => {
    const details = safeErrorLogDetails(new Error('provider rejected sk-abcdefghijklmnop'), true);
    expect(details.message).toContain('[REDACTED_KEY]');
    expect(details.message).not.toContain('sk-abcdefghijklmnop');
    expect(details.stack).toContain('[REDACTED_KEY]');
  });

  it('logs schema drift targets without logging arbitrary Prisma metadata', () => {
    expect(persistenceDiagnostic({ code: 'P2022', meta: { modelName: 'LlmUsage', column: 'periodStartedAt', value: 'must-not-log' } })).toEqual({
      prismaCode: 'P2022',
      schemaTarget: { model: 'LlmUsage', column: 'periodStartedAt' },
    });
  });

  it('construit un log fournisseur structuré avec statut, classe, message et extrait redacté', () => {
    const error = new LlmProviderError('LLM HTTP 500 — upstream failure', {
      statusCode: 500,
      retryable: true,
      upstreamBodyExcerpt:
        '{"error":{"message":"bad key sk-supersecret123456789 and Authorization: Bearer gsk_secretvalue123456"}}',
    });

    expect(mapProviderFailure(error)).toMatchObject({ code: 'PROVIDER_ERROR', retryable: true });
    expect(mapProviderFailure(new LlmProviderError('nope', { statusCode: 401 }))).toMatchObject({
      code: 'INVALID_API_KEY',
      retryable: false,
    });
    expect(mapProviderFailure(new LlmProviderError('slow down', { statusCode: 429, retryable: true }))).toMatchObject({
      code: 'QUOTA_EXCEEDED',
      retryAfterMs: 60_000,
    });

    const details = providerFailureLogDetails(error);
    expect(details).toMatchObject({
      errorName: 'LlmProviderError',
      errorMessage: 'LLM HTTP 500 — upstream failure',
      providerErrorCode: 'PROVIDER_ERROR',
      retryable: true,
      upstreamStatus: 500,
    });
    expect(details.upstreamBodyExcerpt).toContain('bad key');
    expect(details.upstreamBodyExcerpt).toContain('[REDACTED');
    expect(details.upstreamBodyExcerpt).not.toContain('sk-supersecret123456789');
    expect(details.upstreamBodyExcerpt).not.toContain('gsk_secretvalue123456');
  });

  it('compacte et redacte le corps upstream avant de le conserver', () => {
    const excerpt = safeProviderBodyExcerpt('first line\nsecond line\napi_key=sk-abcdefghijklmnop&x=1');
    expect(excerpt).toBe('first line second line api_key=[REDACTED]&x=1');
  });
});
