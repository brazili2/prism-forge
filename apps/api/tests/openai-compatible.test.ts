import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  runAgentLoop,
  type AgentModel,
  type AgentUsage,
} from '@prism-forge/continue-agent';
import { loadEnv } from '../src/config/env';
import { createLlmProvider, type ProviderSelection } from '../src/services/llm/factory';
import { OpenAiProvider } from '../src/services/llm/openai.provider';
import { LlmProviderError } from '../src/services/llm/types';

interface RecordedOpenAiRequest {
  url: string | undefined;
  headers: IncomingHttpHeaders;
  body: {
    model?: string;
    messages?: Array<{ role: string; content: string | null; tool_call_id?: string; tool_calls?: unknown[] }>;
    stream?: boolean;
    max_tokens?: number;
    stream_options?: unknown;
    tools?: unknown[];
    tool_choice?: string;
  };
}

interface FakeNativeToolResponse {
  toolCall: { id: string; name: string; arguments: string };
}

interface FakeOpenAiServer {
  baseUrl: string;
  requests: RecordedOpenAiRequest[];
  close: () => Promise<void>;
}

const cleanupDirs: string[] = [];

afterEach(async () => {
  await Promise.all(cleanupDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeWorkspace(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'prism-openai-compatible-'));
  cleanupDirs.push(dir);
  return dir;
}

function writeSseContent(content: string, res: import('node:http').ServerResponse): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  for (let index = 0; index < content.length; index += 13) {
    const text = content.slice(index, index + 13);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] })}\n\n`);
  }
  res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`);
  res.write(
    `data: ${JSON.stringify({
      choices: [],
      usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
    })}\n\n`,
  );
  res.write('data: [DONE]\n\n');
  res.end();
}

function writeSseToolCall(call: FakeNativeToolResponse['toolCall'], res: import('node:http').ServerResponse): void {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments.slice(0, 12) } }] }, finish_reason: null }] })}\n\n`);
  res.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: call.arguments.slice(12) } }] }, finish_reason: null }] })}\n\n`);
  res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })}\n\n`);
  res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 } })}\n\n`);
  res.write('data: [DONE]\n\n');
  res.end();
}

async function startFakeOpenAi(responses: Array<string | FakeNativeToolResponse>): Promise<FakeOpenAiServer> {
  const requests: RecordedOpenAiRequest[] = [];
  let responseIndex = 0;

  const server = createServer((req, res) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      raw += chunk;
    });
    req.on('end', () => {
      const body = JSON.parse(raw) as RecordedOpenAiRequest['body'];
      requests.push({ url: req.url, headers: req.headers, body });
      const content = responses[responseIndex] ?? 'Réponse vide.';
      responseIndex += 1;
      if (typeof content === 'string') writeSseContent(content, res);
      else writeSseToolCall(content.toolCall, res);
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Adresse du serveur de test indisponible.');
  }

  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    requests,
    close: () => closeServer(server),
  };
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

function toolCall(name: string, args: Array<[string, string]>): string {
  const lines = ['```tool', `TOOL_NAME: ${name}`];
  for (const [key, value] of args) {
    lines.push(`BEGIN_ARG: ${key}`, value, 'END_ARG');
  }
  lines.push('```');
  return lines.join('\n');
}

function toAgentModel(selection: ProviderSelection): AgentModel {
  return {
    name: `${selection.provider.name}:${selection.model}`,
    async *stream(messages, { signal, tools }) {
      const llmMessages = messages.map((message) => ({
        role: message.role,
        content: message.content,
        ...(message.toolCallId ? { toolCallId: message.toolCallId } : {}),
        ...(message.toolCalls ? { toolCalls: message.toolCalls } : {}),
        ...(message.name ? { name: message.name } : {}),
      }));
      for await (const part of selection.provider.streamCompletion(llmMessages, {
        model: selection.model,
        maxOutputTokens: 4096,
        signal,
        ...(tools?.length ? { tools: tools.map((tool) => ({ name: tool.name, description: tool.description, parameters: tool.parameters })), toolChoice: 'auto' as const } : {}),
      })) {
        if (part.type === 'text') {
          yield { type: 'text' as const, text: part.text };
        } else if (part.type === 'tool_call') {
          yield { type: 'tool_call' as const, id: part.id, name: part.name, arguments: part.arguments };
        } else {
          yield { type: 'usage' as const, usage: part.usage as unknown as AgentUsage };
        }
      }
    },
  };
}

describe('provider OpenAI-compatible personnalisé', () => {
  it('accepte LLM_PROVIDER=openai avec LLM_BASE_URL, LLM_MODEL et LLM_API_KEY', () => {
    const env = loadEnv({
      NODE_ENV: 'test',
      LLM_PROVIDER: 'openai',
      LLM_BASE_URL: 'https://api.groq.com/openai/v1',
      LLM_MODEL: 'llama-3.3-70b-versatile',
      LLM_API_KEY: 'gsk_test_key',
    });

    expect(env.LLM_PROVIDER).toBe('openai');
    expect(env.LLM_BASE_URL).toBe('https://api.groq.com/openai/v1');
    expect(env.LLM_MODEL).toBe('llama-3.3-70b-versatile');
    expect(env.LLM_API_KEY).toBe('gsk_test_key');
    expect(env.OPENAI_API_KEY).toBe('');
  });

  it('refuse openai_compatible sans LLM_BASE_URL ou sans clé API', () => {
    expect(() =>
      loadEnv({
        NODE_ENV: 'test',
        LLM_PROVIDER: 'openai_compatible',
        LLM_BASE_URL: 'https://api.groq.com/openai/v1',
      }),
    ).toThrow(/LLM_API_KEY/);

    expect(() =>
      loadEnv({
        NODE_ENV: 'test',
        LLM_PROVIDER: 'openai_compatible',
        LLM_BASE_URL: '   ',
        LLM_API_KEY: 'gsk_test_key',
      }),
    ).toThrow(/LLM_BASE_URL/);

    expect(() => loadEnv({ NODE_ENV: 'test', LLM_PROVIDER: 'openai' })).toThrow(/LLM_API_KEY/);
  });

  it('utilise LLM_API_KEY en priorité, OPENAI_API_KEY en repli et OPENAI_BASE_URL si LLM_BASE_URL est absent', async () => {
    const fake = await startFakeOpenAi(['Réponse 1', 'Réponse 2', 'Réponse 3']);
    try {
      const envWithFallback = loadEnv({
        NODE_ENV: 'test',
        LLM_PROVIDER: 'openai',
        LLM_MODEL: 'gpt-4o-mini',
        OPENAI_BASE_URL: fake.baseUrl,
        OPENAI_API_KEY: 'sk-fallback',
      });
      const withFallback = createLlmProvider(envWithFallback);
      expect(withFallback.provider).toBeInstanceOf(OpenAiProvider);

      const firstChunks: string[] = [];
      for await (const part of withFallback.provider.streamCompletion(
        [{ role: 'user', content: 'Bonjour' }],
        { model: withFallback.model, maxOutputTokens: 128, signal: new AbortController().signal },
      )) {
        if (part.type === 'text') firstChunks.push(part.text);
      }
      expect(firstChunks.join('')).toBe('Réponse 1');

      const envWithExplicitKey = loadEnv({
        NODE_ENV: 'test',
        LLM_PROVIDER: 'openai',
        LLM_BASE_URL: fake.baseUrl,
        LLM_MODEL: 'gpt-4o-mini',
        OPENAI_API_KEY: 'sk-fallback',
        LLM_API_KEY: 'sk-explicit',
      });
      const withExplicitKey = createLlmProvider(envWithExplicitKey);
      const secondChunks: string[] = [];
      for await (const part of withExplicitKey.provider.streamCompletion(
        [{ role: 'user', content: 'Bonjour' }],
        { model: withExplicitKey.model, maxOutputTokens: 128, signal: new AbortController().signal },
      )) {
        if (part.type === 'text') secondChunks.push(part.text);
      }
      expect(secondChunks.join('')).toBe('Réponse 2');

      const envOpenAiWithBaseUrlFallbackKey = loadEnv({
        NODE_ENV: 'test',
        LLM_PROVIDER: 'openai',
        LLM_BASE_URL: fake.baseUrl,
        LLM_MODEL: 'custom-openai-model',
        OPENAI_API_KEY: 'sk-env-fallback',
      });
      const withOpenAiBaseUrl = createLlmProvider(envOpenAiWithBaseUrlFallbackKey);
      const thirdChunks: string[] = [];
      for await (const part of withOpenAiBaseUrl.provider.streamCompletion(
        [{ role: 'user', content: 'Bonjour' }],
        { model: withOpenAiBaseUrl.model, maxOutputTokens: 128, signal: new AbortController().signal },
      )) {
        if (part.type === 'text') thirdChunks.push(part.text);
      }
      expect(thirdChunks.join('')).toBe('Réponse 3');

      expect(fake.requests).toHaveLength(3);
      expect(fake.requests[0]?.url).toBe('/v1/chat/completions');
      expect(fake.requests[0]?.headers.authorization).toBe('Bearer sk-fallback');
      expect(fake.requests[1]?.headers.authorization).toBe('Bearer sk-explicit');
      expect(fake.requests[2]?.url).toBe('/v1/chat/completions');
      expect(fake.requests[2]?.headers.authorization).toBe('Bearer sk-env-fallback');
      expect(fake.requests[2]?.body.model).toBe('custom-openai-model');
    } finally {
      await fake.close();
    }
  });

  it('exécute la boucle agent et les 5 outils Continue via un endpoint OpenAI-compatible', async () => {
    const workspaceDir = await makeWorkspace();
    await writeFile(path.join(workspaceDir, 'hello.txt'), 'hello world\n', 'utf8');
    await mkdir(path.join(workspaceDir, 'src'), { recursive: true });

    const fake = await startFakeOpenAi([
      [
        toolCall('ls', [['dirPath', '.'], ['recursive', 'false']]),
        toolCall('read_file', [['filepath', 'hello.txt']]),
        toolCall('grep_search', [['pattern', 'world'], ['path', '.']]),
      ].join('\n\n'),
      [
        toolCall('single_find_and_replace', [
          ['filepath', 'hello.txt'],
          ['old_string', 'world'],
          ['new_string', 'Continue'],
        ]),
        toolCall('create_new_file', [
          ['filepath', 'src/new.ts'],
          ['contents', 'export const value = 42;\n'],
        ]),
      ].join('\n\n'),
      'Terminé : hello Continue et src/new.ts créé.',
    ]);

    try {
      const env = loadEnv({
        NODE_ENV: 'test',
        LLM_PROVIDER: 'openai_compatible',
        LLM_BASE_URL: fake.baseUrl,
        LLM_MODEL: 'llama-3.3-70b-versatile',
        LLM_API_KEY: 'gsk_test_key',
      });
      const selection = createLlmProvider(env);
      expect(selection.provider).toBeInstanceOf(OpenAiProvider);
      expect(selection.model).toBe('llama-3.3-70b-versatile');

      const result = await runAgentLoop({
        prompt: 'Utilise les outils pour lire, chercher, modifier et créer les fichiers.',
        workspaceDir,
        maxSteps: 5,
        model: toAgentModel(selection),
      });

      expect(result.status).toBe('completed');
      expect(result.text).toBe('Terminé : hello Continue et src/new.ts créé.');
      expect(result.steps).toHaveLength(3);

      const toolNames = result.steps.flatMap((step) => step.toolResults.map((item) => item.name));
      expect(new Set(toolNames)).toEqual(
        new Set(['ls', 'read_file', 'grep_search', 'single_find_and_replace', 'create_new_file']),
      );
      for (const step of result.steps) {
        for (const toolResult of step.toolResults) expect(toolResult.ok).toBe(true);
      }

      expect(await readFile(path.join(workspaceDir, 'hello.txt'), 'utf8')).toBe('hello Continue\n');
      expect(await readFile(path.join(workspaceDir, 'src/new.ts'), 'utf8')).toBe('export const value = 42;\n');
      expect(result.usage.totalTokens).toBe(60);

      expect(fake.requests).toHaveLength(3);
      for (const request of fake.requests) {
        expect(request.url).toBe('/v1/chat/completions');
        expect(request.headers.authorization).toBe('Bearer gsk_test_key');
        expect(request.body.model).toBe('llama-3.3-70b-versatile');
        expect(request.body.stream).toBe(true);
        expect(request.body.stream_options).toBeUndefined();
      }

      const toolOutputsFedBack = (fake.requests[1]?.body.messages ?? [])
        .filter((message) => message.role === 'user')
        .map((message) => message.content)
        .join('\n');
      expect(toolOutputsFedBack).toContain('Tool output for read_file tool call');
      expect(toolOutputsFedBack).toContain('hello world');

      const toolOutputsFedBackLater = (fake.requests[2]?.body.messages ?? [])
        .filter((message) => message.role === 'user')
        .map((message) => message.content)
        .join('\n');
      expect(toolOutputsFedBackLater).toContain('Replaced 1 occurrence(s) in hello.txt.');
    } finally {
      await fake.close();
    }
  });

  it('envoie les tools Continue avec tool_choice auto et conserve les réponses de tool calling natif', async () => {
    const workspaceDir = await makeWorkspace();
    await writeFile(path.join(workspaceDir, 'hello.txt'), 'hello from native tools\n', 'utf8');
    const fake = await startFakeOpenAi([
      { toolCall: { id: 'call_ls_1', name: 'ls', arguments: '{"dirPath":".","recursive":false}' } },
      'Fichiers lus avec les tools natifs.',
    ]);

    try {
      const env = loadEnv({
        NODE_ENV: 'test',
        LLM_PROVIDER: 'openai_compatible',
        LLM_BASE_URL: fake.baseUrl,
        LLM_MODEL: 'openai/gpt-oss-20b',
        LLM_API_KEY: 'test-key',
      });
      const selection = createLlmProvider(env);
      const result = await runAgentLoop({
        prompt: 'Liste les fichiers avec les tools.',
        workspaceDir,
        model: toAgentModel(selection),
      });

      expect(result.status).toBe('completed');
      expect(result.steps[0]?.toolResults[0]?.name).toBe('ls');
      expect(fake.requests).toHaveLength(2);
      expect(fake.requests[0]?.body.tools).toHaveLength(5);
      expect(fake.requests[0]?.body.tool_choice).toBe('auto');
      expect(fake.requests[1]?.body.tool_choice).toBe('auto');
      expect(fake.requests[1]?.body.messages?.some((message) => message.role === 'assistant' && message.tool_calls?.length)).toBe(true);
      expect(fake.requests[1]?.body.messages?.some((message) => message.role === 'tool' && message.tool_call_id === 'call_ls_1')).toBe(true);
    } finally {
      await fake.close();
    }
  });

  it('capture un extrait sûr du corps upstream quand le provider renvoie une erreur HTTP', async () => {
    const server = createServer((_req, res) => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          error: {
            message: 'Upstream exploded with key sk-leakedkey1234567890 and Authorization: Bearer gsk_leakedbearer12345',
          },
        }),
      );
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Adresse du serveur de test indisponible.');

    try {
      const provider = new OpenAiProvider({
        apiKey: 'sk-test-provider-key',
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
        temperature: 0,
      });
      const error = await (async () => {
        try {
          for await (const _part of provider.streamCompletion(
            [{ role: 'user', content: 'Bonjour' }],
            { model: 'test-model', maxOutputTokens: 64, signal: new AbortController().signal },
          )) {
            // Aucun chunk attendu : le provider doit échouer avant le streaming.
          }
          return null;
        } catch (caught) {
          return caught;
        }
      })();

      expect(error).toBeInstanceOf(LlmProviderError);
      const providerError = error as LlmProviderError;
      expect(providerError.statusCode).toBe(500);
      expect(providerError.retryable).toBe(true);
      expect(providerError.message).toContain('LLM HTTP 500');
      expect(providerError.message).toContain('Upstream exploded');
      expect(providerError.upstreamBodyExcerpt).toContain('Upstream exploded');
      expect(providerError.upstreamBodyExcerpt).toContain('[REDACTED_KEY]');
      expect(providerError.upstreamBodyExcerpt).not.toContain('sk-leakedkey1234567890');
      expect(providerError.upstreamBodyExcerpt).not.toContain('gsk_leakedbearer12345');
      expect(providerError.upstreamBodyExcerpt).not.toContain('Authorization: Bearer gsk_');
    } finally {
      await closeServer(server);
    }
  });
});
