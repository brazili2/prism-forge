import { describe, expect, it, vi } from 'vitest';
import { ApiError } from './api';
import {
  ASSISTANT_AGENT_MAX_STEPS,
  AgentCancelledError,
  AgentNetworkError,
  AgentTimeoutError,
  applyAgentFileChanges,
  buildAgentContext,
  buildAgentRunRequest,
  buildAssistantAgentRequest,
  collectModifiedFiles,
  describeAgentError,
  runAgent,
  type AgentRunResponse,
  type AgentStep,
} from './agentApi';

describe('agentApi', () => {
  it('construit le corps de /api/agent/run avec prompt, fichiers et contexte', () => {
    const body = buildAgentRunRequest({
      prompt: '  Corrige le panneau  ',
      maxSteps: 99,
      files: { 'src/App.tsx': 'export default function App() { return null; }\n' },
      context: '  Projet : Démo  ',
      history: [
        { role: 'user', content: 'Contexte précédent' },
        { role: 'assistant', content: '   ' },
      ],
    });

    expect(body).toEqual({
      prompt: 'Corrige le panneau',
      maxSteps: 12,
      files: { 'src/App.tsx': 'export default function App() { return null; }\n' },
      context: 'Projet : Démo',
      history: [{ role: 'user', content: 'Contexte précédent' }],
    });
  });

  it('omet les champs optionnels vides', () => {
    expect(buildAgentRunRequest({ prompt: 'Analyse', files: {}, context: '  ', maxSteps: 0 })).toEqual({
      prompt: 'Analyse',
      maxSteps: 1,
    });
  });

  it('déduplique les fichiers modifiés avec succès via les outils', () => {
    const steps: AgentStep[] = [
      {
        index: 0,
        text: '',
        toolCalls: [
          { id: 'c1', name: 'create_new_file', arguments: { filepath: 'src/new.ts', contents: 'x' } },
          { id: 'c2', name: 'single_find_and_replace', arguments: { filepath: 'src/App.tsx' } },
          { id: 'c3', name: 'single_find_and_replace', arguments: { filepath: 'src/Broken.tsx' } },
        ],
        toolResults: [
          { toolCallId: 'c1', name: 'create_new_file', ok: true, output: 'Created src/new.ts' },
          { toolCallId: 'c2', name: 'single_find_and_replace', ok: true, output: 'Replaced 1' },
          { toolCallId: 'c3', name: 'single_find_and_replace', ok: false, output: 'Error' },
        ],
      },
      {
        index: 1,
        text: '',
        toolCalls: [{ id: 'c4', name: 'single_find_and_replace', arguments: { filepath: 'src/App.tsx' } }],
        toolResults: [{ toolCallId: 'c4', name: 'single_find_and_replace', ok: true, output: 'Replaced 1' }],
      },
      {
        index: 2,
        text: 'Terminé',
        toolCalls: [],
        toolResults: [],
      },
    ];

    expect(collectModifiedFiles(steps)).toEqual(['src/App.tsx', 'src/new.ts']);
  });

  it('construit une requête agent bornée depuis Assistant Prism avec le mode actif', () => {
    const request = buildAssistantAgentRequest({
      prompt: '  Ajoute un compteur  ',
      mode: '3d-scene',
      title: 'Démo',
      projectId: 'p-1',
      selectedPath: 'src/App.tsx',
    });

    expect(request).toEqual({
      prompt: 'Ajoute un compteur',
      maxSteps: ASSISTANT_AGENT_MAX_STEPS,
      context: [
        'Projet : Démo',
        'Identifiant projet : p-1',
        'Mode actif : Scène 3D',
        'Fichier sélectionné : src/App.tsx',
      ].join('\n'),
    });
    expect(request.maxSteps).toBe(ASSISTANT_AGENT_MAX_STEPS);
    expect(request.maxSteps).toBe(4);
    expect(buildAgentContext({ mode: 'ui-2d' })).toContain('Mode actif : UI 2D');
    expect(buildAgentContext({ mode: 'motion-landing' })).toContain('Mode actif : Landing animée');
  });

  it('rejoue les créations et remplacements réussis sans les appels en erreur', () => {
    const initial = {
      'src/App.tsx': 'const value = 1;\n',
      'src/keep.ts': 'keep',
    };
    const steps: AgentStep[] = [
      {
        index: 0,
        text: '',
        toolCalls: [
          {
            id: 'c1',
            name: 'single_find_and_replace',
            arguments: { filepath: 'src/App.tsx', old_string: '1', new_string: '2' },
          },
          {
            id: 'c2',
            name: 'create_new_file',
            arguments: { filepath: 'src/agent-helper.ts', contents: 'export const ok = true;\n' },
          },
          {
            id: 'c3',
            name: 'single_find_and_replace',
            arguments: { filepath: 'src/missing.ts', old_string: 'a', new_string: 'b' },
          },
          {
            id: 'c4',
            name: 'create_new_file',
            arguments: { filepath: 'node_modules/pkg/index.js', contents: 'nope' },
          },
        ],
        toolResults: [
          { toolCallId: 'c1', name: 'single_find_and_replace', ok: true, output: 'Replaced' },
          { toolCallId: 'c2', name: 'create_new_file', ok: true, output: 'Created' },
          { toolCallId: 'c3', name: 'single_find_and_replace', ok: false, output: 'Error' },
          { toolCallId: 'c4', name: 'create_new_file', ok: true, output: 'Created' },
        ],
      },
    ];

    const result = applyAgentFileChanges(initial, steps);
    expect(result.files['src/App.tsx']).toBe('const value = 2;\n');
    expect(result.files['src/agent-helper.ts']).toBe('export const ok = true;\n');
    expect(result.files['src/keep.ts']).toBe('keep');
    expect(result.files['node_modules/pkg/index.js']).toBeUndefined();
    expect(result.modifiedPaths).toEqual(['src/agent-helper.ts', 'src/App.tsx']);
    expect(initial['src/App.tsx']).toBe('const value = 1;\n');
  });

  it('signale un repli clair pour les erreurs réseau, 429 et 404', () => {
    for (const error of [
      new AgentNetworkError(),
      new ApiError('Trop de requêtes', 429, 'RATE_LIMITED'),
      new ApiError('Service introuvable', 404, 'NOT_FOUND'),
    ]) {
      const info = describeAgentError(error);
      expect(info.canFallback).toBe(true);
      expect(info.message.length).toBeGreaterThan(10);
    }

    expect(describeAgentError(new AgentTimeoutError(1000)).canFallback).toBe(false);
    expect(describeAgentError(new AgentCancelledError()).canFallback).toBe(false);
    expect(describeAgentError(new ApiError('Erreur serveur', 500, 'PROVIDER_ERROR')).canFallback).toBe(true);
    expect(describeAgentError(new ApiError('Service indisponible', 503, 'DATABASE_UNAVAILABLE')).canFallback).toBe(true);
    expect(describeAgentError(new ApiError('Requête invalide', 400, 'BAD_REQUEST')).canFallback).toBe(false);
  });

  it('convertit un échec réseau en AgentNetworkError exploitable par le repli', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    try {
      await expect(runAgent({ prompt: 'Analyse' })).rejects.toBeInstanceOf(AgentNetworkError);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('expose les erreurs HTTP 429 comme repliables', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Trop de requêtes' } }), {
            status: 429,
            headers: { 'Content-Type': 'application/json' },
          }),
      ),
    );
    try {
      let caught: unknown;
      try {
        await runAgent({ prompt: 'Analyse' });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(ApiError);
      expect((caught as ApiError).status).toBe(429);
      expect(describeAgentError(caught).kind).toBe('rate_limit');
      expect(describeAgentError(caught).canFallback).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('envoie POST /api/agent/run avec les cookies de session et le contexte', async () => {
    const payload: AgentRunResponse = {
      status: 'completed',
      text: 'Terminé',
      steps: [],
      usage: { totalTokens: 12 },
      workspaceDir: '.',
      model: { provider: 'mock', model: 'mock', agent: 'mock:mock' },
    };
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    try {
      const result = await runAgent({
        prompt: 'Analyse le fichier',
        maxSteps: 4,
        files: { 'src/App.tsx': 'export default function App() { return null; }\n' },
        context: 'Projet : Démo',
      });

      expect(result).toEqual(payload);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe('/api/agent/run');
      expect(init.method).toBe('POST');
      expect(init.credentials).toBe('include');
      expect(init.cache).toBe('no-store');
      const headers = init.headers as Headers;
      expect(headers.get('Content-Type')).toBe('application/json');
      expect(headers.get('Accept')).toBe('application/json');
      expect(JSON.parse(String(init.body))).toEqual({
        prompt: 'Analyse le fichier',
        maxSteps: 4,
        files: { 'src/App.tsx': 'export default function App() { return null; }\n' },
        context: 'Projet : Démo',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
