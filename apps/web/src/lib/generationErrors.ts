import type { BuilderError } from '@/stores/builder.store';

/**
 * Erreurs du parseur XML de l’ancien flux SSE Assistant Prism.
 * Le panneau gauche délègue désormais Générer à Agent Continue (JSON),
 * donc cette erreur ne doit plus bloquer l’interface.
 */
const MASKED_GENERATION_ERROR_CODES = new Set(['PARSER_ERROR']);

export function isMaskedGenerationError(
  error: Pick<BuilderError, 'code'> | null | undefined,
): boolean {
  return Boolean(error && MASKED_GENERATION_ERROR_CODES.has(error.code));
}

/** Retourne l’erreur à afficher, ou null si elle doit être masquée dans l’UI. */
export function getVisibleGenerationError(error: BuilderError | null): BuilderError | null {
  if (!error || isMaskedGenerationError(error)) return null;
  return error;
}
