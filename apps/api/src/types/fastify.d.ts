import '@fastify/jwt';
import 'fastify';
import type { PrismaClient } from '@prisma/client';
import type Redis from 'ioredis';
import type { AppEnv } from '../config/env';
import type { StorageService } from '../services/storage.service';
import type { ProviderSelection } from '../services/llm/factory';
import type { AccessTokenPayload } from '../utils/auth';

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: AccessTokenPayload;
    user: AccessTokenPayload;
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    prisma: PrismaClient;
    redis: Redis | null;
    storage: StorageService;
    env: AppEnv;
    llmSelection: ProviderSelection;
  }
}
