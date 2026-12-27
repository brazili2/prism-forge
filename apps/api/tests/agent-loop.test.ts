import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  parseSystemToolCalls,
  runAgentLoop,
  type AgentEvent,
  type AgentModel,
  type AgentModelChunk,
} from '@prism-forge/continue-agent';

const cleanupDirs: string[] = [];

afterEach(async () => {
  await Promise.all(cleanupDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeWorkspace(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'prism-agent-'));
  cleanupDirs.push(dir);
  return dir;
}

function scriptedModel(responses: string[]): { model: AgentModel; seenPrompts: string[][] } {
  const seenPrompts: string[][] = [];
  let index = 0;
  return {
    seenPrompts,
    model: {
      name: 'scripted:test',
      async *stream(messages): AsyncGenerator<AgentModelChunk> {
        seenPrompts.push(messages.filter((message) => message.role === 'user').map((message) => message.content));
        const response = responses[index] ?? 'No more scripted responses.';
        index += 1;
        yield { type: 'text', text: response };
        yield { type: 'usage', usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } };
      },
    },
  };
}

function toolCall(name: string, args: Array<[string, string]>): string {
  const lines = ['```tool', `TOOL_NAME: ${name}`];
  for (const [key, value] of args) {
    lines.push(`BEGIN_ARG: ${key}`, value, 'END_ARG');
  }
  lines.push('```');
  return lines.join('\n');
}

describe('continue-agent loop', () => {
  it("parse les blocs d'appel d'outil au format Continue", () => {
    const calls = parseSystemToolCalls(
      [
        toolCall('read_file', [['filepath', 'src/App.tsx']]),
        toolCall('single_find_and_replace', [
          ['filepath', 'src/App.tsx'],
          ['old_string', 'Crystal'],
          ['new_string', 'Prism'],
          ['replace_all', 'true'],
        ]),
      ].join('\n\n'),
    );

    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ name: 'read_file', arguments: { filepath: 'src/App.tsx' } });
    expect(calls[1]).toMatchObject({
      name: 'single_find_and_replace',
      arguments: {
        filepath: 'src/App.tsx',
        old_string: 'Crystal',
        new_string: 'Prism',
        replace_all: true,
      },
    });
  });

  it('exécute les outils Continue, réinjecte les sorties et s’arrête sur la réponse finale', async () => {
    const workspaceDir = await makeWorkspace();
    await writeFile(path.join(workspaceDir, 'hello.txt'), 'hello world\n', 'utf8');

    const { model, seenPrompts } = scriptedModel([
      toolCall('read_file', [['filepath', 'hello.txt']]),
      toolCall('single_find_and_replace', [
        ['filepath', 'hello.txt'],
        ['old_string', 'world'],
        ['new_string', 'Continue'],
      ]),
      'Terminé : hello Continue',
    ]);
    const events: AgentEvent[] = [];

    const result = await runAgentLoop({
      prompt: 'Remplace world par Continue dans hello.txt',
      workspaceDir,
      maxSteps: 5,
      model,
      onEvent: (event) => events.push(event),
    });

    expect(result.status).toBe('completed');
    expect(result.text).toBe('Terminé : hello Continue');
    expect(result.steps).toHaveLength(3);
    expect(result.steps[0]?.toolResults[0]).toMatchObject({ name: 'read_file', ok: true, output: 'hello world\n' });
    expect(result.steps[1]?.toolResults[0]).toMatchObject({ name: 'single_find_and_replace', ok: true });
    expect(await readFile(path.join(workspaceDir, 'hello.txt'), 'utf8')).toBe('hello Continue\n');
    expect(seenPrompts[1]?.join('\n')).toContain('Tool output for read_file tool call:\n\nhello world');
    expect(seenPrompts[2]?.join('\n')).toContain('Replaced 1 occurrence(s) in hello.txt.');
    expect(result.usage).toEqual({ promptTokens: 30, completionTokens: 15, totalTokens: 45 });
    expect(events.filter((event) => event.type === 'tool_call')).toHaveLength(2);
    expect(events.filter((event) => event.type === 'tool_result')).toHaveLength(2);
    expect(events.at(-1)).toEqual({ type: 'done', status: 'completed', text: 'Terminé : hello Continue' });
  });

  it('refuse les chemins hors workspace et renvoie l’erreur au modèle', async () => {
    const root = await makeWorkspace();
    const workspaceDir = path.join(root, 'workspace');
    await mkdir(workspaceDir, { recursive: true });
    await writeFile(path.join(root, 'secret.txt'), 'secret', 'utf8');

    const { model } = scriptedModel([
      toolCall('read_file', [['filepath', '../secret.txt']]),
      'Je ne peux pas lire ce fichier.',
    ]);
    const result = await runAgentLoop({ prompt: 'Lis le secret', workspaceDir, maxSteps: 3, model });

    expect(result.status).toBe('completed');
    expect(result.steps[0]?.toolResults[0]).toMatchObject({ name: 'read_file', ok: false });
    expect(result.steps[0]?.toolResults[0]?.output).toContain('outside the workspace');
  });

  it('bloque la lecture des secrets du workspace', async () => {
    const workspaceDir = await makeWorkspace();
    await writeFile(path.join(workspaceDir, '.env'), 'API_KEY=super-secret\n', 'utf8');
    await writeFile(path.join(workspaceDir, 'cookies.txt'), 'session=secret\n', 'utf8');
    const { model } = scriptedModel([
      toolCall('read_file', [['filepath', '.env']]),
      toolCall('grep_search', [['pattern', 'secret']]),
      'Aucun secret accessible.',
    ]);

    const result = await runAgentLoop({ prompt: 'Cherche des secrets', workspaceDir, maxSteps: 4, model });

    expect(result.status).toBe('completed');
    expect(result.steps[0]?.toolResults[0]).toMatchObject({ ok: false });
    expect(result.steps[0]?.toolResults[0]?.output).toContain('denied');
    expect(result.steps[1]?.toolResults[0]).toMatchObject({ ok: true, output: 'No matches found.' });
  });

  it('crée un nouveau fichier avec create_new_file', async () => {
    const workspaceDir = await makeWorkspace();
    const { model } = scriptedModel([
      toolCall('create_new_file', [
        ['filepath', 'src/new.ts'],
        ['contents', 'export const value = 42;\n'],
      ]),
      'Fichier créé.',
    ]);

    const result = await runAgentLoop({ prompt: 'Crée src/new.ts', workspaceDir, maxSteps: 3, model });

    expect(result.status).toBe('completed');
    expect(result.steps[0]?.toolResults[0]?.ok).toBe(true);
    expect(await readFile(path.join(workspaceDir, 'src/new.ts'), 'utf8')).toBe('export const value = 42;\n');
  });

  it('retourne max_steps quand le modèle appelle encore un outil à la dernière étape', async () => {
    const workspaceDir = await makeWorkspace();
    const { model } = scriptedModel([
      toolCall('ls', []),
      toolCall('ls', []),
    ]);

    const result = await runAgentLoop({ prompt: 'Liste', workspaceDir, maxSteps: 2, model });

    expect(result.status).toBe('max_steps');
    expect(result.steps).toHaveLength(2);
  });
});
