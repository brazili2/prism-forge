import type { FastifyInstance } from 'fastify';
import { extractAccessToken, type AccessTokenPayload } from '../utils/auth';

/**
 * Décorateur `authenticate` : vérifie le JWT d'accès (cookie httpOnly
 * prioritaire ou header Bearer) et alimente request.user.
 */
export function registerAuthenticate(fastify: FastifyInstance): void {
  fastify.decorate('authenticate', async (request, reply) => {
    try {
      if (!extractAccessToken(request)) {
        reply.code(401).send({
          error: { code: 'UNAUTHENTICATED', message: 'Authentification requise.', requestId: request.id },
        });
        return;
      }
      const payload = await request.jwtVerify<AccessTokenPayload>();
      if (payload.type !== 'access' || typeof payload.sub !== 'string') {
        reply.code(401).send({
          error: { code: 'UNAUTHENTICATED', message: 'Jeton invalide.', requestId: request.id },
        });
        return;
      }
      request.user = payload;
    } catch {
      reply.code(401).send({
        error: { code: 'UNAUTHENTICATED', message: 'Session expirée ou invalide.', requestId: request.id },
      });
    }
  });
}
