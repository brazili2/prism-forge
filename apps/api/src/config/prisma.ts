import { PrismaClient } from '@prisma/client';
import type { AppEnv } from './env';

declare global {
  // eslint-disable-next-line no-var
  var __prismPrisma: PrismaClient | undefined;
}

export function createPrisma(env: AppEnv): PrismaClient {
  const client =
    globalThis.__prismPrisma ??
    new PrismaClient({
      log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
    });
  if (env.NODE_ENV !== 'production') globalThis.__prismPrisma = client;
  return client;
}
