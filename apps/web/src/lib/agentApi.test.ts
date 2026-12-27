import { describe, expect, it, vi } from 'vitest';
import {
  buildAgentRunRequest,
  collectModifiedFiles,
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
