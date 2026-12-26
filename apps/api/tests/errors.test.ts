import { describe, expect, it } from 'vitest';
import { classifyPersistenceError, persistenceDiagnostic, safeErrorLogDetails } from '../src/utils/http';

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
});
