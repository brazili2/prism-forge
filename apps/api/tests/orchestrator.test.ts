import { describe, expect, it } from 'vitest';
import {
  createStarterFiles,
  type GenerationSseEvent,
  type TokenUsage,
} from '@prism-forge/shared-types';
import { orchestrateGeneration, type OrchestrateParams } from '../src/services/llm/orchestrator.service';
import { MockProvider } from '../src/services/llm/mock.provider';
import type { LlmMessage, LlmProvider, LlmRequestOptions, LlmStreamPart } from '../src/services/llm/types';

type Scripted = (messages: LlmMessage[], options: LlmRequestOptions) => AsyncGenerator<LlmStreamPart, void, void>;

class ScriptedProvider implements LlmProvider {
  readonly name = 'scripted';
  constructor(private readonly script: Scripted) {}
  streamCompletion(messages: LlmMessage[], options: LlmRequestOptions): AsyncGenerator<LlmStreamPart, void, void> {
    return this.script(messages, options);
  }
}

function makeParams(overrides: Partial<OrchestrateParams> & { provider: LlmProvider }): {
  params: OrchestrateParams;
  events: GenerationSseEvent[];
} {
  const events: GenerationSseEvent[] = [];
  const controller = new AbortController();
  const params: OrchestrateParams = {
    generationId: 'gen-test-1',
    prompt: 'Crée une scène de cristal flottant avec HUD.',
    mode: '3d-scene',
    existingFiles: createStarterFiles('3d-scene'),
    signal: controller.signal,
    onEvent: (event) => events.push(event),
    config: {
      provider: overrides.provider,
      model: 'test-model',
      maxOutputTokens: 4_000,
      timeoutMs: 2_000,
    },
    ...overrides,
  };
  return { params, events };
}

describe('orchestrateGeneration — flux nominal avec MockProvider', () => {
  it('streame les événements dans l’ordre, fusionne les fichiers et valide', async () => {
    const { params, events } = makeParams({ provider: new MockProvider(0) });
    const result = await orchestrateGeneration(params);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.modifiedPaths).toEqual(['src/App.tsx']);
    expect(result.files['src/App.tsx']).toContain('Crystal');
    // Les fichiers existants non modifiés sont conservés.
    expect(result.files['src/scenes/HeroScene.tsx']).toBe(params.existingFiles['src/scenes/HeroScene.tsx']);
    expect(result.validation.ok).toBe(true);
    expect(result.usage?.totalTokens).toBeGreaterThan(0);

    const types = events.map((event) => event.type);
    expect(types[0]).toBe('start');
    expect(types[1]).toBe('status');
    expect(types).toContain('artifact_start');
    expect(types).toContain('file_start');
    expect(types).toContain('file_delta');
    expect(types).toContain('file_end');
    expect(types).toContain('artifact_end');
    expect(types.at(-1)).toBe('validation');
    expect(types).not.toContain('done');

    // Les deltas reconstituent exactement le contenu final.
    const deltas = events
      .filter((event): event is Extract<GenerationSseEvent, { type: 'file_delta' }> => event.type === 'file_delta')
      .map((event) => event.delta)
      .join('');
    const end = events.find((event): event is Extract<GenerationSseEvent, { type: 'file_end' }> => event.type === 'file_end');
    expect(end?.content).toBe(deltas);
    expect(end?.content).toBe(result.files['src/App.tsx']);
  });

  it('émet start avec partial=false quand le projet est vide', async () => {
    const { params, events } = makeParams({
      provider: new MockProvider(0),
      existingFiles: {},
      mode: 'ui-2d',
    });
    const result = await orchestrateGeneration(params);
    expect(result.ok).toBe(true);
    const start = events[0];
    expect(start?.type === 'start' && start.partial).toBe(false);
  });
});

describe('orchestrateGeneration — erreurs', () => {
  it('renvoie VALIDATION_FAILED et émet validation si le code contient un appel réseau', async () => {
    const badXml =
      '<artifact type="code" title="Bad">\n<file path="src/App.tsx">\nexport default function App() { void fetch("/api"); return <div />; }\n</file>\n</artifact>';
    const provider = new ScriptedProvider(async function* () {
      yield { type: 'text', text: badXml };
    });
    const { params, events } = makeParams({ provider });
    const result = await orchestrateGeneration(params);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('VALIDATION_FAILED');
    expect(result.validation?.ok).toBe(false);
    expect(result.validation?.issues.some((issue) => issue.code === 'NETWORK_CALL')).toBe(true);
    expect(events.some((event) => event.type === 'validation')).toBe(true);
    // Les fichiers streamés restent disponibles pour l'UI, mais rien n'est sauvegardé par l'orchestrateur.
    expect(result.files?.['src/App.tsx']).toContain('fetch');
  });

  it('renvoie PARSER_ERROR si le XML est tronqué', async () => {
    const provider = new ScriptedProvider(async function* () {
      yield { type: 'text', text: '<artifact type="code"><file path="src/App.tsx">\nexport default function App() {' };
    });
    const { params, events } = makeParams({ provider });
    const result = await orchestrateGeneration(params);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('PARSER_ERROR');
    expect(result.error.message).toContain('UNCLOSED_FILE');
    expect(events.at(-1)?.type).toBe('status');
  });

  it('renvoie PARSER_ERROR quand le modèle ne produit aucun artefact', async () => {
    const provider = new ScriptedProvider(async function* () {
      yield { type: 'text', text: 'Désolé, je ne peux pas générer ce projet.' };
    });
    const { params } = makeParams({ provider });
    const result = await orchestrateGeneration(params);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('PARSER_ERROR');
  });

  it('retourne QUOTA_EXCEEDED pour un 429 sans fuite de détail brut', async () => {
    const provider = new ScriptedProvider(async function* () {
      const { LlmProviderError } = await import('../src/services/llm/types');
      throw new LlmProviderError('LLM HTTP 429 — rate limit', { statusCode: 429, retryable: true });
    });
    const { params } = makeParams({ provider });
    const result = await orchestrateGeneration(params);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatchObject({ code: 'QUOTA_EXCEEDED', retryable: true });
  });

  it('retourne PROVIDER_ERROR pour une erreur provider non liée au quota', async () => {
    const provider = new ScriptedProvider(async function* () {
      const { LlmProviderError } = await import('../src/services/llm/types');
      throw new LlmProviderError('upstream unavailable', { statusCode: 500, retryable: true });
    });
    const { params } = makeParams({ provider });
    const result = await orchestrateGeneration(params);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatchObject({ code: 'PROVIDER_ERROR', retryable: true });
  });

  it('annule la génération quand le signal client est avorté', async () => {
    const controller = new AbortController();
    let release: (() => void) | undefined;
    const provider = new ScriptedProvider(async function* (messages, options) {
      yield { type: 'text', text: '<artifact type="code" title="Long"><file path="src/App.tsx">\nexport default function App() {' };
      await new Promise<void>((resolve, reject) => {
        release = resolve;
        options.signal.addEventListener('abort', () => reject(options.signal.reason ?? new Error('ABORTED')), { once: true });
        // Si le signal est déjà avorté entre le yield et l'écoute :
        if (options.signal.aborted) reject(options.signal.reason ?? new Error('ABORTED'));
      });
      yield { type: 'text', text: ' }</file></artifact>' };
    });

    const { params } = makeParams({ provider, signal: controller.signal });
    const promise = orchestrateGeneration(params);
    queueMicrotask(() => {
      controller.abort(new Error('USER_CANCEL'));
      release?.();
    });
    const result = await promise;
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('CANCELLED');
  });

  it('renvoie PROVIDER_ERROR retryable quand le timeout est dépassé', async () => {
    const provider = new ScriptedProvider(async function* (_messages, options) {
      await new Promise<void>((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        if (options.signal.aborted) reject(new Error('aborted'));
      });
    });
    const { params } = makeParams({
      provider,
      config: { provider, model: 'slow', maxOutputTokens: 100, timeoutMs: 40 },
    });
    const result = await orchestrateGeneration(params);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatchObject({ code: 'PROVIDER_ERROR', retryable: true });
    expect(result.error.message).toMatch(/Délai/);
  });
});

describe('MockProvider', () => {
  it.each(['ui-2d', '3d-scene', 'motion-landing'] as const)('produit un artefact valide pour le mode %s', async (mode) => {
    const provider = new MockProvider(0);
    const messages: LlmMessage[] = [
      { role: 'system', content: buildSystemForTest(mode) },
      { role: 'user', content: `[MODE]\n${mode}\n<user_request>\nUne démo\n</user_request>` },
    ];
    let xml = '';
    const usage: TokenUsage[] = [];
    for await (const part of provider.streamCompletion(messages, {
      model: 'mock',
      maxOutputTokens: 1000,
      signal: new AbortController().signal,
    })) {
      if (part.type === 'text') xml += part.text;
      else usage.push(part.usage);
    }
    expect(xml.startsWith(`<artifact type="code" mode="${mode}"`)).toBe(true);
    expect(xml.endsWith('</artifact>')).toBe(true);
    expect(usage).toHaveLength(1);
  });
});

function buildSystemForTest(mode: string): string {
  return `system ${mode}`;
}
