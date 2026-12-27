import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import type { PrismaClient } from '@prisma/client';
import type Redis from 'ioredis';
import { loadEnv, type AppEnv } from './config/env';
import { createPrisma } from './config/prisma';
import { createRedis } from './config/redis';
import { registerAuthenticate } from './plugins/auth';
import { registerAuthRoutes } from './routes/auth.routes';
import { registerAgentRoutes } from './routes/agent.routes';
import { registerGenerateRoutes } from './routes/generate.routes';
import { registerProjectRoutes } from './routes/projects.routes';
import { createLlmProvider, type ProviderSelection } from './services/llm/factory';
import { StorageService } from './services/storage.service';
import { ACCESS_COOKIE } from './utils/auth';
import { classifyPersistenceError, HttpError, persistenceDiagnostic, safeErrorLogDetails, sendError } from './utils/http';

export interface BuildAppOptions {
  env?: AppEnv;
  /** Injectable pour les tests ; `null` désactive Redis (rate-limit en mémoire). */
  redis?: Redis | null;
  prisma?: PrismaClient;
  llmSelection?: ProviderSelection;
  storage?: StorageService;
  logger?: boolean;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const env = options.env ?? loadEnv();
  const ownsPrisma = !options.prisma;
  const ownsRedis = options.redis === undefined;
  const prisma = options.prisma ?? createPrisma(env);
  const redis = options.redis === undefined ? createRedis(env) : options.redis;
  const llmSelection = options.llmSelection ?? createLlmProvider(env);
  const storage = options.storage ?? new StorageService(env);

  const loggerOption: FastifyServerOptions['logger'] =
    options.logger === false || env.NODE_ENV === 'test'
      ? false
      : env.NODE_ENV === 'development'
        ? {
            level: env.LOG_LEVEL,
            transport: {
              target: 'pino-pretty',
              options: { colorize: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname' },
            },
          }
        : { level: env.LOG_LEVEL };

  const app = Fastify({
    logger: loggerOption,
    trustProxy: env.NODE_ENV === 'production',
    bodyLimit: 4_500_000,
    disableRequestLogging: env.NODE_ENV === 'test',
    genReqId: (request) => {
      const incoming = request.headers['x-request-id'];
      if (typeof incoming === 'string' && /^[A-Za-z0-9._-]{8,80}$/.test(incoming)) return incoming;
      return randomUUID();
    },
  });

  app.decorate('env', env);
  app.decorate('prisma', prisma);
  app.decorate('redis', redis);
  app.decorate('llmSelection', llmSelection);
  app.decorate('storage', storage);

  /* ── Plugins de sécurité / transport ──────────────────────── */
  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: false, // API JSON uniquement ; la CSP est gérée par Nginx/Next
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  });

  const allowedOrigins = env.CORS_ORIGINS.split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
  await app.register(cors, {
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
    origin: (origin, callback) => {
      // Requêtes same-origin / curl sans Origin : autorisées (la protection CSRF repose sur SameSite=Lax).
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, origin ?? false);
        return;
      }
      callback(null, false);
    },
  });

  await app.register(jwt, {
    secret: env.JWT_SECRET,
    sign: { expiresIn: env.JWT_ACCESS_TTL },
    cookie: { cookieName: ACCESS_COOKIE, signed: false },
  });

  await app.register(rateLimit, {
    global: false,
    ...(redis ? { redis } : {}),
    errorResponseBuilder: (request, context) => ({
      error: {
        code: 'RATE_LIMITED',
        message: `Trop de requêtes. Réessayez dans ${context.after}.`,
        requestId: request.id,
      },
    }),
  });

  registerAuthenticate(app);

  /* ── Gestion d'erreurs homogène ───────────────────────────── */
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) {
      return sendError(reply, error.statusCode, error.code, error.message, error.details);
    }
    const persistenceError = classifyPersistenceError(error);
    if (persistenceError) {
      request.log.error(
        { reqId: request.id, ...persistenceDiagnostic(error), ...safeErrorLogDetails(error, env.NODE_ENV === 'development') },
        'Persistence request failed',
      );
      return sendError(reply, persistenceError.statusCode, persistenceError.code, persistenceError.message);
    }
    const statusCode = typeof (error as { statusCode?: unknown }).statusCode === 'number'
      ? (error as { statusCode: number }).statusCode
      : 500;
    if (statusCode === 400) {
      return sendError(reply, 400, 'INVALID_INPUT', 'Requête invalide.');
    }
    if (statusCode === 413) {
      return sendError(reply, 413, 'PAYLOAD_TOO_LARGE', 'Corps de requête trop volumineux.');
    }
    if (statusCode === 429) {
      return sendError(reply, 429, 'RATE_LIMITED', 'Trop de requêtes.');
    }
    if (statusCode === 503) {
      request.log.error({ reqId: request.id, ...safeErrorLogDetails(error, env.NODE_ENV === 'development') }, 'Service temporarily unavailable');
      return sendError(reply, 503, 'SERVICE_UNAVAILABLE', 'Le service est momentanément indisponible. Réessayez plus tard.');
    }
    if (statusCode === 422) {
      return sendError(reply, 422, 'VALIDATION_FAILED', 'Les données de la requête ne respectent pas les contraintes du serveur.');
    }
    request.log.error({ reqId: request.id, ...safeErrorLogDetails(error, env.NODE_ENV === 'development') }, 'Unhandled request failure');
    return sendError(reply, 500, 'INTERNAL_ERROR', 'Erreur interne du serveur.');
  });

  app.setNotFoundHandler((request, reply) =>
    sendError(reply, 404, 'NOT_FOUND', `Route introuvable : ${request.method} ${request.url}`),
  );

  /* ── Santé / readiness ────────────────────────────────────── */
  app.get('/healthz', async () => ({ status: 'ok', service: 'prism-forge-api', uptime: process.uptime() }));
  app.get('/readyz', async (_request, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      if (redis) await redis.ping();
      return reply.send({ status: 'ready' });
    } catch {
      return reply.code(503).send({ status: 'not_ready' });
    }
  });

  /* ── Routes métier ────────────────────────────────────────── */
  const mountAuthRoutes = async (instance: FastifyInstance): Promise<void> => {
    await registerAuthRoutes(instance, { env });
  };
  const mountV1Routes = async (instance: FastifyInstance): Promise<void> => {
    await registerProjectRoutes(instance);
    await registerGenerateRoutes(instance);
  };

  // Dev/Nginx strip `/api`; Render forwards it unchanged, so support both
  // external prefixes while keeping the original `/v1/*` API routes intact.
  await app.register(mountAuthRoutes, { prefix: '/v1/auth' });
  await app.register(mountAuthRoutes, { prefix: '/api/v1/auth' });
  await app.register(mountV1Routes, { prefix: '/v1' });
  await app.register(mountV1Routes, { prefix: '/api/v1' });
  // External `/api/agent/run` is stripped to `/agent/run` by Nginx/Next rewrites
  // (Render/Ingress forward `/api/...` unchanged), so expose both prefixes.
  await app.register(registerAgentRoutes, { prefix: '/agent' });
  await app.register(registerAgentRoutes, { prefix: '/api/agent' });
  await app.register(registerAgentRoutes, { prefix: '/api/v1/agent' });
  await app.register(registerAgentRoutes, { prefix: '/v1/agent' });

  app.addHook('onClose', async () => {
    if (ownsPrisma) await prisma.$disconnect().catch(() => undefined);
    if (ownsRedis && redis) {
      try {
        await redis.quit();
      } catch {
        redis.disconnect();
      }
    }
  });

  return app;
}
