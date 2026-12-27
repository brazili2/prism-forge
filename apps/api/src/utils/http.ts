import type { FastifyReply } from 'fastify';
import type { ZodTypeAny, z } from 'zod';

export class HttpError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export interface ClassifiedPersistenceError {
  statusCode: 404 | 409 | 422 | 500 | 503;
  code: string;
  message: string;
}

/** Safe schema-drift fields from Prisma's metadata; never logs query values. */
export function persistenceDiagnostic(error: unknown): { prismaCode?: string; schemaTarget?: { model?: string; table?: string; column?: string } } {
  if (!error || typeof error !== 'object') return {};
  const record = error as { code?: unknown; meta?: unknown };
  const prismaCode = typeof record.code === 'string' && /^P\d{4}$/.test(record.code) ? record.code : undefined;
  if (prismaCode !== 'P2021' && prismaCode !== 'P2022') return prismaCode ? { prismaCode } : {};
  const meta = record.meta && typeof record.meta === 'object' ? record.meta as Record<string, unknown> : {};
  const field = (value: unknown): string | undefined => typeof value === 'string' ? value.replace(/[\r\n]/g, '').slice(0, 160) : undefined;
  const schemaTarget = {
    ...(field(meta.modelName) ? { model: field(meta.modelName) } : {}),
    ...(field(meta.table) ? { table: field(meta.table) } : {}),
    ...(field(meta.column) ? { column: field(meta.column) } : {}),
  };
  return { prismaCode, ...(Object.keys(schemaTarget).length ? { schemaTarget } : {}) };
}

/** Convertit les codes Prisma connus en erreurs actionnables sans exposer de détail SQL. */
export function classifyPersistenceError(error: unknown): ClassifiedPersistenceError | null {
  if (!error || typeof error !== 'object' || !('code' in error)) return null;
  const code = String((error as { code?: unknown }).code ?? '');
  switch (code) {
    case 'P2000':
    case 'P2011':
    case 'P2012':
      return { statusCode: 422, code: 'PERSISTENCE_VALIDATION_FAILED', message: 'Les données générées dépassent les contraintes de stockage. Réduisez le projet ou relancez la génération.' };
    case 'P2002':
      return { statusCode: 409, code: 'SAVE_CONFLICT', message: 'Le projet entre en conflit avec un enregistrement existant. Rechargez le projet puis réessayez.' };
    case 'P2003':
      return { statusCode: 409, code: 'SAVE_REFERENCE_CONFLICT', message: 'Le projet a changé pendant l’enregistrement. Rechargez-le puis réessayez.' };
    case 'P2025':
      return { statusCode: 404, code: 'PROJECT_NOT_FOUND', message: 'Le projet n’existe plus ou a été supprimé.' };
    case 'P2021':
    case 'P2022':
      return { statusCode: 500, code: 'DATABASE_SCHEMA_ERROR', message: 'Le schéma de la base de données doit être mis à jour avant de sauvegarder.' };
    case 'P1001':
    case 'P1002':
    case 'P1017':
      return { statusCode: 503, code: 'DATABASE_UNAVAILABLE', message: 'La base de données est momentanément indisponible. Réessayez plus tard.' };
    default:
      return null;
  }
}

/** Extrait de texte redacté (clés API, tokens, en-têtes sensibles). */
export function redactSensitiveText(value: string): string {
  return value
    .replace(/\b(?:sk|rk|pk)[-_][A-Za-z0-9_-]{8,}\b/g, '[REDACTED_KEY]')
    .replace(/\bgsk_[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_KEY]')
    .replace(/\bAIza[0-9A-Za-z_-]{12,}\b/g, '[REDACTED_KEY]')
    .replace(/\bBearer\s+[^\s,;"']+/gi, 'Bearer [REDACTED]')
    .replace(
      /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret|authorization|x-api-key)\s*["']?\s*[:=]\s*["']?)[^\s,;"'&}]+/gi,
      '$1[REDACTED]',
    );
}

/** Error-only logging: never attach request bodies, headers or Prisma query parameters. */
export function safeErrorLogDetails(error: unknown, includeStack: boolean): { name: string; message: string; stack?: string } {
  const source = error instanceof Error ? error : new Error(String(error));
  const redact = redactSensitiveText;
  return {
    name: redact(source.name),
    message: redact(source.message).slice(0, 1200),
    ...(includeStack && source.stack ? { stack: redact(source.stack).slice(0, 8000) } : {}),
  };
}

export function sendError(
  reply: FastifyReply,
  statusCode: number,
  code: string,
  message: string,
  details?: unknown,
): FastifyReply {
  return reply.code(statusCode).send({
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
      requestId: reply.request.id,
    },
  });
}

/** Valide une entrée avec zod ou lève une HttpError 400 homogène. */
export function parseOrThrow<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const details = result.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    const first = details[0];
    throw new HttpError(
      400,
      'INVALID_INPUT',
      first ? `Entrée invalide (${first.path || 'corps'}): ${first.message}` : 'Entrée invalide.',
      details,
    );
  }
  return result.data;
}
