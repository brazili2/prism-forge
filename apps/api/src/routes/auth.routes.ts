import type { FastifyInstance, FastifyReply } from 'fastify';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import type { AppEnv } from '../config/env';
import { HttpError, parseOrThrow, sendError } from '../utils/http';
import {
  REFRESH_COOKIE,
  clearAuthCookies,
  generateRefreshToken,
  hashRefreshToken,
  parseDurationSeconds,
  publicUser,
  refreshExpiry,
  setAuthCookies,
} from '../utils/auth';

const emailSchema = z
  .string()
  .trim()
  .email('Adresse e-mail invalide.')
  .max(254)
  .transform((value) => value.toLowerCase());

const registerSchema = z.object({
  email: emailSchema,
  password: z
    .string()
    .min(10, 'Le mot de passe doit contenir au moins 10 caractères.')
    .max(128, 'Mot de passe trop long.'),
  name: z.string().trim().max(80).optional(),
});

const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
});

const BCRYPT_ROUNDS = 12;

export interface AuthRoutesOptions {
  env: AppEnv;
}

type UserRecord = { id: string; email: string; name: string | null; createdAt: Date };

export async function registerAuthRoutes(fastify: FastifyInstance, options: AuthRoutesOptions): Promise<void> {
  const { env } = options;
  const authRateLimit = {
    rateLimit: { max: env.RATE_LIMIT_AUTH_PER_MIN, timeWindow: '1 minute' },
  };
  const accessTtlSeconds = parseDurationSeconds(env.JWT_ACCESS_TTL, 900);

  const issueSession = async (reply: FastifyReply, user: UserRecord): Promise<{ user: ReturnType<typeof publicUser>; expiresIn: number }> => {
    const accessToken = await reply.jwtSign(
      { sub: user.id, email: user.email, type: 'access' as const },
      { expiresIn: env.JWT_ACCESS_TTL },
    );
    const { token: refreshToken, tokenHash } = generateRefreshToken();
    await fastify.prisma.refreshToken.create({
      data: { tokenHash, userId: user.id, expiresAt: refreshExpiry(env) },
    });
    setAuthCookies(reply, env, { accessToken, refreshToken });
    return { user: publicUser(user), expiresIn: accessTtlSeconds };
  };

  fastify.post('/register', { config: authRateLimit }, async (request, reply) => {
    const body = parseOrThrow(registerSchema, request.body);
    const existing = await fastify.prisma.user.findUnique({ where: { email: body.email }, select: { id: true } });
    if (existing) throw new HttpError(409, 'EMAIL_TAKEN', 'Un compte existe déjà avec cette adresse e-mail.');

    const passwordHash = await bcrypt.hash(body.password, BCRYPT_ROUNDS);
    let user: UserRecord;
    try {
      user = await fastify.prisma.user.create({
        data: { email: body.email, passwordHash, name: body.name && body.name.length > 0 ? body.name : null },
        select: { id: true, email: true, name: true, createdAt: true },
      });
    } catch (error) {
      if (typeof error === 'object' && error && 'code' in error && (error as { code?: string }).code === 'P2002') {
        throw new HttpError(409, 'EMAIL_TAKEN', 'Un compte existe déjà avec cette adresse e-mail.');
      }
      throw error;
    }

    const session = await issueSession(reply, user);
    return reply.code(201).send(session);
  });

  fastify.post('/login', { config: authRateLimit }, async (request, reply) => {
    const body = parseOrThrow(loginSchema, request.body);
    const user = await fastify.prisma.user.findUnique({ where: { email: body.email } });
    // Comparaison systématique pour réduire les différences de timing (hash factice).
    const hash = user?.passwordHash ?? '$2a$12$C6UzMDM.H6dfI/f/IKxGhuV7f1C.R5J8uJ8W7J6nGQe0kXq1qQe8u';
    const valid = await bcrypt.compare(body.password, hash);
    if (!user || !valid) throw new HttpError(401, 'INVALID_CREDENTIALS', 'E-mail ou mot de passe incorrect.');

    const session = await issueSession(reply, user);
    return reply.send(session);
  });

  fastify.post('/refresh', { config: authRateLimit }, async (request, reply) => {
    const raw = request.cookies?.[REFRESH_COOKIE];
    if (!raw || raw.length < 20) {
      clearAuthCookies(reply, env);
      throw new HttpError(401, 'UNAUTHENTICATED', 'Session absente ou expirée.');
    }
    const tokenHash = hashRefreshToken(raw);
    const stored = await fastify.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: { select: { id: true, email: true, name: true, createdAt: true } } },
    });

    if (!stored) {
      clearAuthCookies(reply, env);
      throw new HttpError(401, 'UNAUTHENTICATED', 'Session invalide.');
    }

    if (stored.revokedAt) {
      // Réutilisation d'un refresh token déjà rotaté : on révoque toute la famille.
      await fastify.prisma.refreshToken.updateMany({
        where: { userId: stored.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      clearAuthCookies(reply, env);
      throw new HttpError(401, 'UNAUTHENTICATED', 'Session révoquée. Reconnectez-vous.');
    }

    if (stored.expiresAt.getTime() <= Date.now()) {
      clearAuthCookies(reply, env);
      throw new HttpError(401, 'UNAUTHENTICATED', 'Session expirée. Reconnectez-vous.');
    }

    const now = new Date();
    const next = generateRefreshToken();
    const rotated = await fastify.prisma.$transaction(async (tx) => {
      const revoked = await tx.refreshToken.updateMany({
        where: { id: stored.id, revokedAt: null },
        data: { revokedAt: now },
      });
      if (revoked.count === 0) return false;
      await tx.refreshToken.create({
        data: { tokenHash: next.tokenHash, userId: stored.userId, expiresAt: refreshExpiry(env) },
      });
      return true;
    });

    if (!rotated) {
      clearAuthCookies(reply, env);
      throw new HttpError(401, 'UNAUTHENTICATED', 'Session déjà utilisée. Reconnectez-vous.');
    }

    const accessToken = await reply.jwtSign(
      { sub: stored.user.id, email: stored.user.email, type: 'access' as const },
      { expiresIn: env.JWT_ACCESS_TTL },
    );
    setAuthCookies(reply, env, { accessToken, refreshToken: next.token });
    return reply.send({ user: publicUser(stored.user), expiresIn: accessTtlSeconds });
  });

  fastify.post('/logout', async (request, reply) => {
    const raw = request.cookies?.[REFRESH_COOKIE];
    if (raw && raw.length > 0) {
      await fastify.prisma.refreshToken.updateMany({
        where: { tokenHash: hashRefreshToken(raw), revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    clearAuthCookies(reply, env);
    return reply.code(204).send();
  });

  fastify.get('/me', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const user = await fastify.prisma.user.findUnique({
      where: { id: request.user.sub },
      select: { id: true, email: true, name: true, createdAt: true },
    });
    if (!user) {
      clearAuthCookies(reply, env);
      return sendError(reply, 401, 'UNAUTHENTICATED', 'Compte introuvable.');
    }
    return reply.send({ user: publicUser(user) });
  });
}
