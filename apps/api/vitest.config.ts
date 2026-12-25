import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 15_000,
    env: {
      NODE_ENV: 'test',
      LLM_PROVIDER: 'mock',
      MOCK_LLM_DELAY_MS: '0',
    },
  },
});
