import { describe, expect, it } from 'vitest';
import { getVisibleGenerationError, isMaskedGenerationError } from './generationErrors';

describe('generationErrors', () => {
  it('masque PARSER_ERROR du flux Assistant Prism historique', () => {
    const parserError = { code: 'PARSER_ERROR', message: 'Réponse XML invalide', retryable: false };
    expect(isMaskedGenerationError(parserError)).toBe(true);
    expect(getVisibleGenerationError(parserError)).toBeNull();
  });

  it('conserve les autres erreurs de génération', () => {
    const rateLimitError = { code: 'RATE_LIMITED', message: 'Trop de requêtes', retryable: true };
    expect(isMaskedGenerationError(rateLimitError)).toBe(false);
    expect(isMaskedGenerationError(null)).toBe(false);
    expect(getVisibleGenerationError(rateLimitError)).toEqual(rateLimitError);
    expect(getVisibleGenerationError(null)).toBeNull();
  });
});
