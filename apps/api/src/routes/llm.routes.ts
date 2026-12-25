import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { decryptSecret, encryptSecret } from '../services/llm/crypto';
import { parseOrThrow } from '../utils/http';

const providers = {
  openai: { name: 'OpenAI', guide: 'platform.openai.com/api-keys', baseUrl: 'https://api.openai.com/v1', models: [{ id: 'gpt-4o-mini', cost: 'économique' }, { id: 'gpt-4o', cost: 'puissant' }] },
  anthropic: { name: 'Anthropic', guide: 'console.anthropic.com/settings/keys', baseUrl: 'https://api.anthropic.com/v1', models: [{ id: 'claude-3-5-haiku-latest', cost: 'économique' }, { id: 'claude-3-7-sonnet-latest', cost: 'puissant' }] },
  gemini: { name: 'Gemini', guide: 'aistudio.google.com/app/apikey', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', models: [{ id: 'gemini-2.0-flash', cost: 'économique' }] },
  openrouter: { name: 'OpenRouter', guide: 'openrouter.ai/keys', baseUrl: 'https://openrouter.ai/api/v1', models: [{ id: 'google/gemini-2.0-flash-exp:free', cost: 'gratuit selon disponibilité' }] },
  deepseek: { name: 'DeepSeek', guide: 'platform.deepseek.com/api_keys', baseUrl: 'https://api.deepseek.com/v1', models: [{ id: 'deepseek-chat', cost: 'économique' }] },
  groq: { name: 'Groq', guide: 'console.groq.com/keys', baseUrl: 'https://api.groq.com/openai/v1', models: [{ id: 'llama-3.1-8b-instant', cost: 'économique' }] },
} as const;
type Provider = keyof typeof providers;
const keySchema = z.object({ primary: z.object({ provider: z.enum(['openai','anthropic','gemini','openrouter','deepseek','groq']), key: z.string().min(8), model: z.string().min(1) }), fallback: z.array(z.object({ provider: z.enum(['openai','anthropic','gemini','openrouter','deepseek','groq']), key: z.string().min(8), model: z.string().min(1) })).max(5).default([]), economy: z.boolean().default(true), estimatedQuotaLimit: z.number().int().min(1000).max(100_000_000).default(100_000) });

export async function registerLlmRoutes(app: FastifyInstance): Promise<void> {
  app.get('/llm/providers', async () => ({ providers }));
  app.get('/llm/settings', { preHandler: [app.authenticate] }, async (req) => {
    const row = await (app.prisma as any).llmSettings.findUnique({ where: { userId: req.user.sub } });
    if (!row) return { configured: false, economy: true, estimatedQuotaLimit: 100_000 };
    const config = JSON.parse(decryptSecret(row.ciphertext, app.env.BYOK_ENCRYPTION_KEY)) as { primary: { provider: string; model: string }; fallback?: Array<{ provider: string; model: string }>; economy?: boolean; estimatedQuotaLimit?: number };
    return { configured: true, primary: config.primary, fallback: (config.fallback ?? []).map(({ provider, model }) => ({ provider, model })), economy: config.economy !== false, estimatedQuotaLimit: config.estimatedQuotaLimit ?? 100_000 };
  });
  app.put('/llm/key', { preHandler: [app.authenticate] }, async (req, reply) => {
    const body = parseOrThrow(keySchema, req.body);
    await (app.prisma as any).llmSettings.upsert({ where: { userId: req.user.sub }, create: { userId: req.user.sub, ciphertext: encryptSecret(JSON.stringify(body), app.env.BYOK_ENCRYPTION_KEY) }, update: { ciphertext: encryptSecret(JSON.stringify(body), app.env.BYOK_ENCRYPTION_KEY) } });
    await (app.prisma as any).llmUsage.upsert({ where: { userId: req.user.sub }, create: { userId: req.user.sub, estimatedQuotaLimit: body.estimatedQuotaLimit }, update: { estimatedQuotaLimit: body.estimatedQuotaLimit } });
    return reply.send({ saved: true, primary: body.primary.provider, fallbackCount: body.fallback.length });
  });
  app.patch('/llm/settings', { preHandler: [app.authenticate] }, async (req, reply) => {
    const body = parseOrThrow(z.object({ economy: z.boolean(), estimatedQuotaLimit: z.number().int().min(1000).max(100_000_000) }), req.body);
    const table = app.prisma as any;
    const row = await table.llmSettings.findUnique({ where: { userId: req.user.sub } });
    if (!row) return reply.code(404).send({ error: { code: 'LLM_KEYS_NOT_CONFIGURED', message: 'Enregistrez d’abord une clé API.' } });
    const config = JSON.parse(decryptSecret(row.ciphertext, app.env.BYOK_ENCRYPTION_KEY)) as Record<string, unknown>;
    const ciphertext = encryptSecret(JSON.stringify({ ...config, ...body }), app.env.BYOK_ENCRYPTION_KEY);
    await table.llmSettings.update({ where: { userId: req.user.sub }, data: { ciphertext } });
    await table.llmUsage.upsert({ where: { userId: req.user.sub }, create: { userId: req.user.sub, estimatedQuotaLimit: body.estimatedQuotaLimit }, update: { estimatedQuotaLimit: body.estimatedQuotaLimit } });
    return { saved: true };
  });
  app.post('/llm/key/test', { preHandler: [app.authenticate] }, async (req, reply) => {
    const body = parseOrThrow(z.object({ provider: z.enum(['openai','anthropic','gemini','openrouter','deepseek','groq']), key: z.string().min(8), model: z.string().min(1) }), req.body);
    const preset = providers[body.provider as Provider];
    const start = Date.now();
    try {
      const anthropic = body.provider === 'anthropic';
      const response = await fetch(anthropic ? `${preset.baseUrl}/messages` : `${preset.baseUrl}/chat/completions`, { method: 'POST', headers: { ...(anthropic ? { 'x-api-key': body.key, 'anthropic-version': '2023-06-01' } : { Authorization: `Bearer ${body.key}` }), 'Content-Type': 'application/json' }, body: JSON.stringify(anthropic ? { model: body.model, max_tokens: 2, messages: [{ role: 'user', content: 'Reply OK' }] } : { model: body.model, messages: [{ role: 'user', content: 'Reply OK' }], max_tokens: 2 }), signal: AbortSignal.timeout(12000) });
      if (!response.ok) return reply.code(response.status === 401 || response.status === 403 ? response.status : response.status === 402 || response.status === 429 ? response.status : 400).send({ error: { code: response.status === 401 || response.status === 403 ? 'INVALID_API_KEY' : response.status === 402 || response.status === 429 ? 'QUOTA_EXCEEDED' : 'MODEL_UNAVAILABLE', message: 'Le fournisseur a refusé le test.' } });
      return { ok: true, latencyMs: Date.now() - start, model: body.model };
    } catch { return reply.code(502).send({ error: { code: 'PROVIDER_UNAVAILABLE', message: 'Fournisseur indisponible.' } }); }
  });
  app.get('/llm/usage', { preHandler: [app.authenticate] }, async (req) => {
    const table = app.prisma as any;
    let row = await table.llmUsage.findUnique({ where: { userId: req.user.sub } });
    if (!row) {
      const configured = await table.llmSettings.findUnique({ where: { userId: req.user.sub }, select: { userId: true } });
      if (!configured) return { inputTokens: 0, outputTokens: 0, estimatedRemaining: null, resetAt: null, quotaStatus: 'not_configured' };
      row = await table.llmUsage.create({ data: { userId: req.user.sub } });
    }
    let resetAt = row.quotaResetAt ?? new Date(new Date(row.periodStartedAt).getTime() + 24 * 60 * 60 * 1000);
    const periodExpired = new Date(resetAt).getTime() <= Date.now();
    if (periodExpired && row.quotaResetAt) resetAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    if (periodExpired && !row.quotaResetAt) {
      const duration = 24 * 60 * 60 * 1000;
      resetAt = new Date(new Date(row.periodStartedAt).getTime() + (Math.floor((Date.now() - new Date(row.periodStartedAt).getTime()) / duration) + 1) * duration);
    }
    const consumed = periodExpired ? 0 : row.periodInputTokens + row.periodOutputTokens;
    const providerRemaining = periodExpired ? null : row.providerQuotaRemaining;
    const estimatedRemaining = providerRemaining ?? Math.max(0, row.estimatedQuotaLimit - consumed);
    return { inputTokens: row.inputTokens, outputTokens: row.outputTokens, tokensSaved: row.tokensSaved, tokenCountsEstimated: row.tokenCountsEstimated, estimatedRemaining, resetAt: new Date(resetAt).toISOString(), quotaStatus: providerRemaining === null ? (estimatedRemaining === 0 ? 'estimated_exhausted' : 'estimated') : (estimatedRemaining === 0 ? 'provider_exhausted' : 'provider_reported'), estimated: providerRemaining === null };
  });
}
