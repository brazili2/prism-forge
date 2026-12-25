import Redis from 'ioredis';
import type { AppEnv } from './env';

/**
 * Client Redis dédié au rate-limit et au cache court.
 * maxRetriesPerRequest faible : une panne Redis ne doit pas bloquer l'API
 * indéfiniment (le rate-limit store tombe alors en erreur contrôlée).
 */
export function createRedis(env: AppEnv): Redis {
  const redis = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
    lazyConnect: false,
    retryStrategy: (times) => Math.min(times * 200, 3_000),
  });
  redis.on('error', (error) => {
    if (env.NODE_ENV !== 'test') {
      // eslint-disable-next-line no-console
      console.error('[redis] erreur de connexion:', error.message);
    }
  });
  return redis;
}
