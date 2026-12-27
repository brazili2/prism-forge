import path from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

// Charge d'abord apps/api/.env (ou le .env du répertoire courant), puis, en
// repli, le .env de la racine du monorepo : `pnpm dev` s'exécute avec
// cwd = apps/api, et c'est le .env racine qui porte la configuration locale.
// dotenv ne remplace jamais une variable déjà définie (priorité à l'env réel,
// donc à Docker Compose / Kubernetes).
loadDotenv();
loadDotenv({ path: path.resolve(__dirname, '../../../../.env') });

const boolFromString = z.preprocess((value) => {
  if (typeof value === 'string') return ['true', '1', 'yes', 'on'].includes(value.toLowerCase());
  return value;
}, z.boolean());

const intFromString = (fallback: number, min: number, max: number) =>
  z.preprocess(
    (value) => (value === undefined || value === '' ? fallback : Number(value)),
    z.number().int().min(min).max(max),
  );

const optionalUrlFromString = z.preprocess(
  (value) => {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      return trimmed.length > 0 ? trimmed : undefined;
    }
    return value;
  },
  z.string().url().optional(),
);

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    API_PORT: intFromString(4000, 1, 65535),
    API_HOST: z.string().default('0.0.0.0'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    DATABASE_URL: z
      .string()
      .default('postgresql://prism:prism@localhost:5432/prism?schema=public')
      .refine((value) => value.startsWith('postgresql://') || value.startsWith('postgres://'), {
        message: 'DATABASE_URL doit être une URL PostgreSQL.',
      }),
    REDIS_URL: z.string().default('redis://localhost:6379'),
    JWT_SECRET: z.string().min(32, 'JWT_SECRET doit contenir au moins 32 caractères.').default('dev-only-secret-change-me-0123456789abcdef'),
    JWT_ACCESS_TTL: z.string().default('15m'),
    JWT_REFRESH_TTL_DAYS: intFromString(7, 1, 30),
    CORS_ORIGINS: z.string().default('http://localhost:3000'),
    COOKIE_DOMAIN: z.string().optional().default(''),
    COOKIE_SECURE: boolFromString.default(false),

    LLM_PROVIDER: z.enum(['mock', 'openai', 'openai_compatible', 'anthropic']).default('mock'),
    LLM_MODEL: z.string().default('gpt-4o-mini'),
    /** Endpoint OpenAI-compatible personnalisé (Groq, OpenRouter, Ollama, vLLM...). */
    LLM_BASE_URL: optionalUrlFromString,
    /** Clé du provider actif ; à défaut, OPENAI_API_KEY sert de repli. */
    LLM_API_KEY: z.string().trim().optional().default(''),
    OPENAI_API_KEY: z.string().optional().default(''),
    OPENAI_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
    ANTHROPIC_API_KEY: z.string().optional().default(''),
    ANTHROPIC_MODEL: z.string().default('claude-3-5-sonnet-latest'),
    ANTHROPIC_BASE_URL: z.string().url().default('https://api.anthropic.com/v1'),
    LLM_MAX_OUTPUT_TOKENS: intFromString(12_000, 256, 64_000),
    LLM_TIMEOUT_MS: intFromString(180_000, 10_000, 600_000),
    MOCK_LLM_DELAY_MS: intFromString(8, 0, 1_000),

    MAX_FILES_PER_GENERATION: intFromString(40, 1, 120),
    MAX_FILE_BYTES: intFromString(200_000, 1_000, 2_000_000),
    MAX_TOTAL_BYTES: intFromString(1_200_000, 10_000, 10_000_000),
    RATE_LIMIT_GENERATE_PER_MIN: intFromString(8, 1, 1_000),
    RATE_LIMIT_AUTH_PER_MIN: intFromString(15, 1, 1_000),

    S3_ENDPOINT: z.string().url().default('http://localhost:9000'),
    // Endpoint utilisé pour SIGNER les URLs d'upload navigateur. Il doit être
    // joignable depuis le navigateur (ex. http://localhost:9000 en dev compose
    // alors que l'API appelle http://minio:9000). Vide → même valeur que S3_ENDPOINT.
    S3_PUBLIC_ENDPOINT: z.preprocess(
      (value) => (value === '' || value === undefined ? undefined : value),
      z.string().url().optional(),
    ),
    S3_REGION: z.string().default('us-east-1'),
    S3_BUCKET: z.string().default('prism-assets'),
    S3_ACCESS_KEY_ID: z.string().default('minioadmin'),
    S3_SECRET_ACCESS_KEY: z.string().default('minioadmin'),
    S3_FORCE_PATH_STYLE: boolFromString.default(true),
    S3_PUBLIC_BASE_URL: z.string().url().default('http://localhost:9000/prism-assets'),
  })
  .superRefine((value, ctx) => {
    if (value.NODE_ENV === 'production') {
      if (value.JWT_SECRET.startsWith('dev-only') || value.JWT_SECRET.length < 48) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_SECRET'],
          message: 'En production, JWT_SECRET doit être un secret aléatoire de 48 caractères minimum.',
        });
      }
      if (!value.COOKIE_SECURE) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['COOKIE_SECURE'],
          message: 'COOKIE_SECURE doit être true en production.',
        });
      }
    }
    const usesOpenAiCompatibleApi =
      value.LLM_PROVIDER === 'openai' || value.LLM_PROVIDER === 'openai_compatible';
    if (usesOpenAiCompatibleApi && !(value.LLM_API_KEY || value.OPENAI_API_KEY)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['LLM_API_KEY'],
        message: `LLM_API_KEY (ou OPENAI_API_KEY en repli) est requis lorsque LLM_PROVIDER=${value.LLM_PROVIDER}.`,
      });
    }
    if (value.LLM_PROVIDER === 'openai_compatible' && !value.LLM_BASE_URL) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['LLM_BASE_URL'],
        message: 'LLM_BASE_URL est requis lorsque LLM_PROVIDER=openai_compatible.',
      });
    }
    if (value.LLM_PROVIDER === 'anthropic' && !value.ANTHROPIC_API_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ANTHROPIC_API_KEY'],
        message: 'ANTHROPIC_API_KEY est requis lorsque LLM_PROVIDER=anthropic.',
      });
    }
  });

export type AppEnv = z.infer<typeof envSchema>;

let cached: AppEnv | null = null;

/** Charge et valide l'environnement. En test, des valeurs sûres par défaut sont utilisées. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  if (cached && source === process.env) return cached;
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`).join('\n');
    throw new Error(`Configuration d'environnement invalide :\n${details}`);
  }
  if (source === process.env) cached = parsed.data;
  return parsed.data;
}

/** Réinitialise le cache (tests uniquement). */
export function resetEnvCache(): void {
  cached = null;
}

export const env: AppEnv = loadEnv();
