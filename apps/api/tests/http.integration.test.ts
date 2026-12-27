import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createStarterFiles, type GenerationSseEvent } from '@prism-forge/shared-types';
import { buildApp } from '../src/app';
import { loadEnv, type AppEnv } from '../src/config/env';
import { MockProvider } from '../src/services/llm/mock.provider';
import { LlmProviderError, type LlmStreamPart } from '../src/services/llm/types';
import type { StorageService } from '../src/services/storage.service';

/* ─────────────────────────────────────────────────────────────
 * Test d'intégration HTTP : vraie application Fastify (plugins,
 * cookies, JWT, rate-limit mémoire, validation, SSE) branchée sur
 * un Prisma en mémoire. Aucun service externe requis.
 * ───────────────────────────────────────────────────────────── */

type UserRecord = { id: string; email: string; name: string | null; passwordHash: string; createdAt: Date };
type TokenRecord = { id: string; tokenHash: string; userId: string; expiresAt: Date; revokedAt: Date | null };
type ProjectRecord = {
  id: string;
  userId: string;
  title: string;
  mode: string;
  files: Record<string, string>;
  thumbnail: string | null;
  createdAt: Date;
  updatedAt: Date;
};
type AssetRecord = {
  id: string;
  projectId: string;
  filename: string;
  key: string;
  url: string;
  contentType: string;
  size: number;
  createdAt: Date;
};

function pick<T extends object>(record: T, select?: Record<string, boolean>): Partial<T> | T {
  if (!select) return record;
  const out: Record<string, unknown> = {};
  for (const [key, include] of Object.entries(select)) {
    if (include) out[key] = (record as Record<string, unknown>)[key];
  }
  return out as Partial<T>;
}

function createFakePrisma(): PrismaClient {
  const users: UserRecord[] = [];
  const tokens: TokenRecord[] = [];
  const projects: ProjectRecord[] = [];
  const assets: AssetRecord[] = [];
  const llmSettings = new Map<string, { userId: string; ciphertext: string; updatedAt: Date }>();
  const llmUsage = new Map<string, Record<string, unknown>>();

  const prisma = {
    llmSettings: {
      findUnique: async ({ where, select }: { where: { userId: string }; select?: Record<string, boolean> }) => {
        const row = llmSettings.get(where.userId) ?? null;
        return row && select ? pick(row, select) : row;
      },
      upsert: async ({ where, create, update }: { where: { userId: string }; create: { userId: string; ciphertext: string }; update: { ciphertext: string } }) => {
        const row = { userId: where.userId, ciphertext: llmSettings.get(where.userId)?.ciphertext ?? create.ciphertext, updatedAt: new Date() };
        if (llmSettings.has(where.userId)) row.ciphertext = update.ciphertext;
        llmSettings.set(where.userId, row);
        return row;
      },
      update: async ({ where, data }: { where: { userId: string }; data: { ciphertext: string } }) => {
        const row = { userId: where.userId, ciphertext: data.ciphertext, updatedAt: new Date() };
        llmSettings.set(where.userId, row);
        return row;
      },
    },
    llmUsage: {
      findUnique: async ({ where }: { where: { userId: string } }) => llmUsage.get(where.userId) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { ...data, periodStartedAt: new Date(), updatedAt: new Date() };
        llmUsage.set(String(data.userId), row);
        return row;
      },
      upsert: async ({ where, create, update }: { where: { userId: string }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        const current = llmUsage.get(where.userId);
        const row = current ? { ...current, ...update, updatedAt: new Date() } : { ...create, updatedAt: new Date() };
        llmUsage.set(where.userId, row);
        return row;
      },
    },
    user: {
      findUnique: async ({ where, select }: { where: { id?: string; email?: string }; select?: Record<string, boolean> }) => {
        const user = users.find((item) => (where.id ? item.id === where.id : item.email === where.email));
        return user ? pick(user, select) : null;
      },
      create: async ({ data, select }: { data: { email: string; passwordHash: string; name?: string | null }; select?: Record<string, boolean> }) => {
        const user: UserRecord = {
          id: randomUUID(),
          email: data.email,
          name: data.name ?? null,
          passwordHash: data.passwordHash,
          createdAt: new Date(),
        };
        users.push(user);
        return pick(user, select);
      },
    },
    refreshToken: {
      create: async ({ data }: { data: { tokenHash: string; userId: string; expiresAt: Date } }) => {
        const token: TokenRecord = { id: randomUUID(), revokedAt: null, ...data };
        tokens.push(token);
        return token;
      },
      findUnique: async ({ where, include }: { where: { tokenHash: string }; include?: { user?: { select?: Record<string, boolean> } } }) => {
        const token = tokens.find((item) => item.tokenHash === where.tokenHash);
        if (!token) return null;
        if (!include?.user) return token;
        const user = users.find((item) => item.id === token.userId);
        return { ...token, user: user ? pick(user, include.user.select) : null };
      },
      updateMany: async ({ where, data }: { where: { userId?: string; id?: string; tokenHash?: string; revokedAt?: null }; data: { revokedAt: Date } }) => {
        let count = 0;
        for (const token of tokens) {
          if (where.userId !== undefined && token.userId !== where.userId) continue;
          if (where.id !== undefined && token.id !== where.id) continue;
          if (where.tokenHash !== undefined && token.tokenHash !== where.tokenHash) continue;
          if (where.revokedAt === null && token.revokedAt !== null) continue;
          token.revokedAt = data.revokedAt;
          count += 1;
        }
        return { count };
      },
    },
    project: {
      count: async ({ where }: { where: { userId: string } }) => projects.filter((item) => item.userId === where.userId).length,
      findMany: async ({ where }: { where: { userId: string } }) =>
        projects
          .filter((item) => item.userId === where.userId)
          .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()),
      findFirst: async ({
        where,
        include,
      }: {
        where: { id: string; userId: string };
        include?: { assets?: { select?: { key: true } } };
      }) => {
        const project = projects.find((item) => item.id === where.id && item.userId === where.userId);
        if (!project) return null;
        if (!include?.assets) return project;
        return { ...project, assets: assets.filter((asset) => asset.projectId === project.id).map((asset) => ({ key: asset.key })) };
      },
      create: async ({ data }: { data: { userId: string; title: string; mode: string; files: Record<string, string> } }) => {
        const now = new Date();
        const project: ProjectRecord = {
          id: randomUUID(),
          userId: data.userId,
          title: data.title,
          mode: data.mode,
          files: data.files,
          thumbnail: null,
          createdAt: now,
          updatedAt: now,
        };
        projects.push(project);
        return project;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Pick<ProjectRecord, 'title' | 'mode' | 'files'>> }) => {
        const project = projects.find((item) => item.id === where.id);
        if (!project) throw new Error('Project not found');
        if (data.title !== undefined) project.title = data.title;
        if (data.mode !== undefined) project.mode = data.mode;
        if (data.files !== undefined) project.files = data.files;
        project.updatedAt = new Date();
        return project;
      },
      delete: async ({ where }: { where: { id: string } }) => {
        const index = projects.findIndex((item) => item.id === where.id);
        if (index === -1) throw new Error('Project not found');
        const [removed] = projects.splice(index, 1);
        for (let i = assets.length - 1; i >= 0; i -= 1) {
          if (assets[i]!.projectId === where.id) assets.splice(i, 1);
        }
        return removed;
      },
    },
    projectAsset: {
      findMany: async ({ where }: { where: { projectId: string } }) => assets.filter((item) => item.projectId === where.projectId),
      findFirst: async ({ where }: { where: { id: string; projectId: string; project: { userId: string } } }) => {
        const asset = assets.find((item) => item.id === where.id && item.projectId === where.projectId);
        if (!asset) return null;
        const project = projects.find((item) => item.id === asset.projectId);
        return project?.userId === where.project.userId ? asset : null;
      },
      create: async ({ data }: { data: Omit<AssetRecord, 'createdAt'> }) => {
        const asset: AssetRecord = { ...data, createdAt: new Date() };
        assets.push(asset);
        return asset;
      },
      delete: async ({ where }: { where: { id: string } }) => {
        const index = assets.findIndex((item) => item.id === where.id);
        if (index === -1) throw new Error('Asset not found');
        return assets.splice(index, 1)[0];
      },
    },
    $transaction: async <T>(callback: (tx: unknown) => Promise<T>): Promise<T> => callback(prisma),
    $queryRaw: async () => [{ ok: 1 }],
    $disconnect: async () => undefined,
  };

  return prisma as unknown as PrismaClient;
}

function cookieValue(setCookie: string | string[] | undefined, name: string): string | undefined {
  const headers = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  for (const header of headers) {
    const first = header.split(';')[0] ?? '';
    if (first.startsWith(`${name}=`)) return first.slice(name.length + 1);
  }
  return undefined;
}

function parseSse(body: string): { event?: string; data: GenerationSseEvent }[] {
  return body
    .split(/\n\n/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0 && block.includes('data:'))
    .map((block) => {
      const lines = block.split('\n');
      const eventLine = lines.find((line) => line.startsWith('event:'));
      const data = lines
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n');
      return {
        ...(eventLine ? { event: eventLine.slice(6).trim() } : {}),
        data: JSON.parse(data) as GenerationSseEvent,
      };
    });
}

describe('API HTTP — parcours complet (auth → projet → génération SSE → validation)', () => {
  let app: FastifyInstance;
  let env: AppEnv;

  beforeAll(async () => {
    env = loadEnv({ NODE_ENV: 'test', MOCK_LLM_DELAY_MS: '0', JWT_SECRET: 'integration-test-secret-0123456789-abcdefghij' });
    const storage = { deleteObject: async () => undefined } as unknown as StorageService;
    app = await buildApp({
      env,
      prisma: createFakePrisma(),
      redis: null,
      storage,
      llmSelection: { provider: new MockProvider(0), model: 'mock' },
      logger: false,
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('sert /healthz et /readyz', async () => {
    const health = await app.inject({ method: 'GET', url: '/healthz' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ status: 'ok' });
    const ready = await app.inject({ method: 'GET', url: '/readyz' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({ status: 'ready' });
  });

  it('refuse les routes protégées sans session', async () => {
    const projects = await app.inject({ method: 'GET', url: '/v1/projects' });
    expect(projects.statusCode).toBe(401);
    expect(projects.json()).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });

    const generate = await app.inject({
      method: 'POST',
      url: '/v1/generate/stream',
      payload: { prompt: 'Crée une scène', mode: '3d-scene' },
    });
    expect(generate.statusCode).toBe(401);
  });

  it('inscrit, connecte et rafraîchit une session par cookies httpOnly', async () => {
    const weak = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { email: 'camille@example.fr', password: 'court' },
    });
    expect(weak.statusCode).toBe(400);
    expect(weak.json()).toMatchObject({ error: { code: 'INVALID_INPUT' } });

    const register = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'Camille@Example.fr', password: 'mot-de-passe-solide', name: 'Camille' },
    });
    expect(register.statusCode).toBe(201);
    const setCookie = register.headers['set-cookie'];
    const access = cookieValue(setCookie, 'pf_access');
    const refresh = cookieValue(setCookie, 'pf_refresh');
    expect(access).toBeTruthy();
    expect(refresh).toBeTruthy();
    expect(register.json()).toMatchObject({ user: { email: 'camille@example.fr', name: 'Camille' }, expiresIn: 900 });

    const duplicate = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { email: 'camille@example.fr', password: 'mot-de-passe-solide' },
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json()).toMatchObject({ error: { code: 'EMAIL_TAKEN' } });

    const me = await app.inject({ method: 'GET', url: '/v1/auth/me', cookies: { pf_access: access! } });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ user: { email: 'camille@example.fr' } });

    const badLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'camille@example.fr', password: 'mauvais-mot-de-passe' },
    });
    expect(badLogin.statusCode).toBe(401);

    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'camille@example.fr', password: 'mot-de-passe-solide' },
    });
    expect(login.statusCode).toBe(200);
    const refresh2 = cookieValue(login.headers['set-cookie'], 'pf_refresh')!;

    const refreshed = await app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { pf_refresh: refresh2 } });
    expect(refreshed.statusCode).toBe(200);
    const rotatedAccess = cookieValue(refreshed.headers['set-cookie'], 'pf_access')!;
    const rotatedRefresh = cookieValue(refreshed.headers['set-cookie'], 'pf_refresh')!;
    expect(rotatedRefresh).not.toBe(refresh2);

    // Réutilisation d'un refresh token déjà rotaté → 401 et révocation de toute la famille.
    const replay = await app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { pf_refresh: refresh2 } });
    expect(replay.statusCode).toBe(401);
    const afterReplay = await app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { pf_refresh: rotatedRefresh } });
    expect(afterReplay.statusCode).toBe(401);

    // La connexion précédente reste valide (nouvelle famille de tokens).
    const finalLogin = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email: 'camille@example.fr', password: 'mot-de-passe-solide' },
    });
    expect(finalLogin.statusCode).toBe(200);
    expect(rotatedAccess).toBeTruthy();
    refreshSessionCookies.pf_access = cookieValue(finalLogin.headers['set-cookie'], 'pf_access')!;
  });

  const refreshSessionCookies: { pf_access?: string } = {};

  it('crée un projet scaffoldé, le liste et le met à jour', async () => {
    const cookies = { pf_access: refreshSessionCookies.pf_access! };
    const created = await app.inject({
      method: 'POST',
      url: '/v1/projects',
      cookies,
      payload: { title: 'Cristal orbital', mode: '3d-scene' },
    });
    expect(created.statusCode).toBe(201);
    const project = created.json().project as { id: string; title: string; files: Record<string, string> };
    expect(project.title).toBe('Cristal orbital');
    expect(project.files['src/App.tsx']).toContain('export default');
    generationProjectId = project.id;

    const list = await app.inject({ method: 'GET', url: '/v1/projects', cookies });
    expect(list.statusCode).toBe(200);
    expect(list.json().projects).toEqual([expect.objectContaining({ id: project.id, mode: '3d-scene' })]);

    const invalid = await app.inject({
      method: 'PATCH',
      url: `/v1/projects/${project.id}`,
      cookies,
      payload: {
        files: {
          ...project.files,
          'src/App.tsx': 'export default function App() { void fetch("/api/secret"); return <div />; }\n',
        },
      },
    });
    expect(invalid.statusCode).toBe(422);
    expect(invalid.json()).toMatchObject({ error: { code: 'VALIDATION_FAILED' } });
    expect(JSON.stringify(invalid.json())).toContain('NETWORK_CALL');

    const renamed = await app.inject({
      method: 'PATCH',
      url: `/v1/projects/${project.id}`,
      cookies,
      payload: { title: 'Cristal orbital v2' },
    });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json().project.title).toBe('Cristal orbital v2');

    const uuid = randomUUID();
    const missing = await app.inject({ method: 'GET', url: `/v1/projects/${uuid}`, cookies });
    expect(missing.statusCode).toBe(404);
  });

  let generationProjectId = '';

  it('streame une génération SSE complète et persiste le résultat', async () => {
    const cookies = { pf_access: refreshSessionCookies.pf_access! };
    const response = await app.inject({
      method: 'POST',
      url: '/v1/generate/stream',
      cookies,
      payload: {
        prompt: 'Crée une scène de cristal flottant avec un HUD minimaliste.',
        mode: '3d-scene',
        projectId: generationProjectId,
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/event-stream');
    expect(response.headers['cache-control']).toContain('no-cache');

    const events = parseSse(response.body);
    const types = events.map((item) => item.data.type);
    expect(types[0]).toBe('start');
    expect(types[1]).toBe('status');
    expect(types).toContain('artifact_start');
    expect(types).toContain('file_delta');
    expect(types).toContain('validation');
    expect(types).toContain('done');
    expect(types).not.toContain('error');

    for (const item of events) {
      expect(item.event).toBe(item.data.type);
    }
    const done = events.at(-1)!.data;
    expect(done.type).toBe('done');
    if (done.type !== 'done') return;
    expect(done.projectId).toBe(generationProjectId);
    expect(done.validation.ok).toBe(true);
    expect(done.files['src/App.tsx']).toContain('Crystal');
    expect(done.modifiedPaths).toEqual(['src/App.tsx']);

    // Les deltas reconstituent exactement le fichier final.
    const deltas = events
      .filter((item) => item.data.type === 'file_delta')
      .map((item) => (item.data.type === 'file_delta' ? item.data.delta : ''))
      .join('');
    expect(deltas).toBe(done.files['src/App.tsx']);

    const persisted = await app.inject({ method: 'GET', url: `/v1/projects/${generationProjectId}`, cookies });
    expect(persisted.statusCode).toBe(200);
    expect(persisted.json().project.files['src/App.tsx']).toBe(done.files['src/App.tsx']);
  });

  it('refuse une génération sur un projet inconnu ou appartenant à un autre utilisateur', async () => {
    const cookies = { pf_access: refreshSessionCookies.pf_access! };
    const other = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { email: 'autre@example.fr', password: 'un-autre-mot-de-passe' },
    });
    expect(other.statusCode).toBe(201);
    const otherAccess = cookieValue(other.headers['set-cookie'], 'pf_access')!;

    const foreign = await app.inject({
      method: 'POST',
      url: '/v1/generate/stream',
      cookies: { pf_access: otherAccess },
      payload: { prompt: 'Modifie cette scène', mode: '3d-scene', projectId: generationProjectId },
    });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json()).toMatchObject({ error: { code: 'PROJECT_NOT_FOUND' } });

    const foreignRead = await app.inject({
      method: 'GET',
      url: `/v1/projects/${generationProjectId}`,
      cookies: { pf_access: otherAccess },
    });
    expect(foreignRead.statusCode).toBe(404);
    void cookies;
  });

  it('supprime un projet et déconnecte la session', async () => {
    const cookies = { pf_access: refreshSessionCookies.pf_access! };
    const removed = await app.inject({ method: 'DELETE', url: `/v1/projects/${generationProjectId}`, cookies });
    expect(removed.statusCode).toBe(204);
    const gone = await app.inject({ method: 'GET', url: `/v1/projects/${generationProjectId}`, cookies });
    expect(gone.statusCode).toBe(404);

    const login = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email: 'camille@example.fr', password: 'mot-de-passe-solide' },
    });
    const refreshCookie = cookieValue(login.headers['set-cookie'], 'pf_refresh')!;
    const logout = await app.inject({ method: 'POST', url: '/v1/auth/logout', cookies: { pf_refresh: refreshCookie } });
    expect(logout.statusCode).toBe(204);
    const afterLogout = await app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { pf_refresh: refreshCookie } });
    expect(afterLogout.statusCode).toBe(401);
  });

  it('expose POST /api/agent/run derrière authentification et valide le workspace', async () => {
    const unauthorized = await app.inject({
      method: 'POST',
      url: '/api/agent/run',
      payload: { prompt: 'Lis README.md' },
    });
    expect(unauthorized.statusCode).toBe(401);
    expect(unauthorized.json()).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });

    const cookies = { pf_access: refreshSessionCookies.pf_access! };
    const invalid = await app.inject({
      method: 'POST',
      url: '/api/agent/run',
      cookies,
      payload: { prompt: '   ' },
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json()).toMatchObject({ error: { code: 'INVALID_INPUT' } });

    const escaped = await app.inject({
      method: 'POST',
      url: '/api/agent/run',
      cookies,
      payload: { prompt: 'Lis un fichier', workspaceDir: '../outside' },
    });
    expect(escaped.statusCode).toBe(400);
    expect(escaped.json()).toMatchObject({ error: { code: 'INVALID_WORKSPACE' } });

    for (const url of ['/api/agent/run', '/agent/run', '/api/v1/agent/run', '/v1/agent/run']) {
      const response = await app.inject({
        method: 'POST',
        url,
        cookies,
        payload: { prompt: 'Analyse le dépôt', maxSteps: 2 },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        status: 'completed',
        workspaceDir: '.',
        model: { provider: 'mock', model: 'mock', agent: 'mock:mock' },
      });
      expect(response.json().text).toContain('Crystal');
      expect(response.json().steps).toHaveLength(1);
    }

    const withContext = await app.inject({
      method: 'POST',
      url: '/api/agent/run',
      cookies,
      payload: {
        prompt: 'Analyse le contexte fourni',
        maxSteps: 2,
        context: 'Projet : Démo',
        files: { 'src/App.tsx': 'export default function App() { return null; }\n' },
      },
    });
    expect(withContext.statusCode).toBe(200);
    expect(withContext.json()).toMatchObject({ status: 'completed' });
  });

  it('renvoie 502 PROVIDER_ERROR et journalise un échec fournisseur redacté sur POST /api/agent/run', async () => {
    const cookies = { pf_access: refreshSessionCookies.pf_access! };
    const provider = app.llmSelection.provider;
    const originalStream = provider.streamCompletion;
    provider.streamCompletion = async function* (): AsyncGenerator<LlmStreamPart, void, void> {
      throw new LlmProviderError('LLM HTTP 500 — upstream down', {
        statusCode: 500,
        retryable: true,
        upstreamBodyExcerpt: '{"error":"upstream down Authorization: Bearer sk-secretsecret123456"}',
      });
    };
    const errorSpy = vi.spyOn(app.log, 'error');
    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/agent/run',
        cookies,
        payload: { prompt: 'Déclenche une erreur fournisseur', maxSteps: 1 },
      });

      expect(response.statusCode).toBe(502);
      expect(response.json()).toMatchObject({
        error: { code: 'PROVIDER_ERROR', message: 'LLM HTTP 500 — upstream down' },
      });

      const logged = errorSpy.mock.calls.find((call) => call[1] === 'Agent provider failure');
      expect(logged).toBeDefined();
      expect(logged?.[0]).toMatchObject({
        provider: 'mock',
        model: 'mock',
        code: 'PROVIDER_ERROR',
        responseStatus: 502,
        errorName: 'LlmProviderError',
        errorMessage: 'LLM HTTP 500 — upstream down',
        providerErrorCode: 'PROVIDER_ERROR',
        upstreamStatus: 500,
      });
      expect(JSON.stringify(logged?.[0])).not.toContain('sk-secretsecret123456');
      expect(JSON.stringify(logged?.[0])).toContain('[REDACTED]');
    } finally {
      provider.streamCompletion = originalStream;
      errorSpy.mockRestore();
    }
  });

  it('valide les fichiers du brouillon fournis au POST /v1/projects', async () => {
    const cookies = { pf_access: refreshSessionCookies.pf_access! };
    const files = { ...createStarterFiles('ui-2d'), 'src/App.tsx': 'export default function App() { return <div>{require("fs")}</div>; }\n' };
    const rejected = await app.inject({
      method: 'POST',
      url: '/v1/projects',
      cookies,
      payload: { mode: 'ui-2d', files },
    });
    expect(rejected.statusCode).toBe(422);
    expect(rejected.json()).toMatchObject({ error: { code: 'VALIDATION_FAILED' } });
  });
});
