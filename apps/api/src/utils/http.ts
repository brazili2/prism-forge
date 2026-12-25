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
