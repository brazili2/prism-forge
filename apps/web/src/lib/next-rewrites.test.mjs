import { describe, expect, it } from 'vitest';
import nextConfig from '../../next.config.mjs';

const originalNodeEnv = process.env.NODE_ENV;
const originalApiInternalUrl = process.env.API_INTERNAL_URL;

function restoreEnv() {
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalNodeEnv;
  if (originalApiInternalUrl === undefined) delete process.env.API_INTERNAL_URL;
  else process.env.API_INTERNAL_URL = originalApiInternalUrl;
}

describe('next.config.mjs rewrites API', () => {
  it('en production sans API_INTERNAL_URL, /api/agent/run est routé vers l’API Render avec son préfixe', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.API_INTERNAL_URL;
    try {
      const rewrites = await nextConfig.rewrites();
      const agentIndex = rewrites.findIndex((rule) => rule.source === '/api/agent/:path*');
      const genericIndex = rewrites.findIndex((rule) => rule.source === '/api/:path*');

      expect(agentIndex).toBeGreaterThanOrEqual(0);
      expect(genericIndex).toBeGreaterThan(agentIndex);
      expect(rewrites[agentIndex]?.destination).toBe(
        'https://prism-forge-api.onrender.com/api/agent/:path*',
      );
    } finally {
      restoreEnv();
    }
  });

  it('en dev, /api/:path* est réécrit vers Fastify en retirant le préfixe /api', async () => {
    process.env.NODE_ENV = 'development';
    process.env.API_INTERNAL_URL = 'http://api:4000';
    try {
      const rewrites = await nextConfig.rewrites();
      expect(rewrites).toContainEqual({
        source: '/api/:path*',
        destination: 'http://api:4000/:path*',
      });
      expect(rewrites.some((rule) => rule.source === '/api/agent/:path*')).toBe(false);
    } finally {
      restoreEnv();
    }
  });
});
