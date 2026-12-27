import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

export type AgentMessageRole = 'system' | 'user' | 'assistant' | 'tool';

export interface AgentMessageToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface AgentMessage {
  role: AgentMessageRole;
  content: string;
  toolCallId?: string;
  toolCalls?: AgentMessageToolCall[];
  name?: string;
}

export interface AgentUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  [key: string]: unknown;
}

export type AgentModelChunk =
  | { type: 'text'; text: string }
  | { type: 'usage'; usage: AgentUsage }
  | { type: 'tool_call'; id: string; name: string; arguments: string };

export interface AgentModel {
  readonly name: string;
  stream(
    messages: AgentMessage[],
    options: { signal: AbortSignal; tools?: AgentToolDefinition[] },
  ): AsyncGenerator<AgentModelChunk, void, void>;
}

export interface AgentToolArgument {
  type: 'string' | 'number' | 'boolean';
  description?: string;
}

export interface AgentToolDefinition {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, AgentToolArgument>;
    required?: string[];
  };
}

export interface AgentToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface AgentToolResult {
  toolCallId: string;
  name: string;
  ok: boolean;
  output: string;
}

export type AgentEvent =
  | { type: 'step_start'; step: number }
  | { type: 'text_delta'; step: number; text: string }
  | { type: 'tool_call'; step: number; toolCall: AgentToolCall }
  | { type: 'tool_result'; step: number; result: AgentToolResult }
  | { type: 'done'; status: 'completed' | 'max_steps'; text: string };

export interface AgentHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AgentStep {
  index: number;
  text: string;
  toolCalls: AgentToolCall[];
  toolResults: AgentToolResult[];
}

export interface RunAgentOptions {
  prompt: string;
  workspaceDir?: string;
  history?: AgentHistoryMessage[];
  maxSteps?: number;
  model: AgentModel;
  signal?: AbortSignal;
  onEvent?: (event: AgentEvent) => void;
}

export interface AgentRunResult {
  status: 'completed' | 'max_steps';
  text: string;
  steps: AgentStep[];
  messages: AgentMessage[];
  usage: AgentUsage;
  workspaceDir: string;
  model: string;
}

const MAX_READ_BYTES = 200_000;
const MAX_LIST_ENTRIES = 300;
const MAX_GREP_MATCHES = 100;
const IGNORED_DIRECTORIES = new Set(['.git', 'node_modules', 'dist', '.next', '.turbo', '.pnpm-store']);
const BLOCKED_PATH_SEGMENTS = new Set(['.git', 'node_modules', '.pnpm-store', '.turbo', '.next']);

function isDeniedPath(root: string, target: string): boolean {
  const relativePath = path.relative(root, target).split(path.sep).join('/');
  if (!relativePath) return false;
  const segments = relativePath.split('/');
  const basename = segments.at(-1) ?? '';
  const isEnvSecret = basename.startsWith('.env') && !basename.endsWith('.example');
  const isKeyFile = /\.(?:pem|key|p12|pfx)$/i.test(basename);
  return (
    segments.some((segment) => BLOCKED_PATH_SEGMENTS.has(segment)) ||
    basename === 'cookies.txt' ||
    isEnvSecret ||
    isKeyFile
  );
}

function assertSafePath(root: string, target: string): void {
  if (isDeniedPath(root, target)) {
    throw new Error(`Access to "${path.relative(root, target).split(path.sep).join('/')}" is denied.`);
  }
}

/**
 * Continue-compatible built-in tools. Names match Continue's built-in tool
 * names so prompts and traces stay aligned with the upstream agent.
 */
export const CONTINUE_AGENT_TOOLS: AgentToolDefinition[] = [
  {
    name: 'read_file',
    description: 'Read the contents of an existing file inside the workspace.',
    parameters: {
      type: 'object',
      required: ['filepath'],
      properties: {
        filepath: {
          type: 'string',
          description: 'Path relative to the workspace root.',
        },
      },
    },
  },
  {
    name: 'ls',
    description: 'List files and directories inside the workspace.',
    parameters: {
      type: 'object',
      properties: {
        dirPath: {
          type: 'string',
          description: 'Directory relative to the workspace root. Defaults to ".".',
        },
        recursive: {
          type: 'boolean',
          description: 'Whether to walk nested directories.',
        },
      },
    },
  },
  {
    name: 'create_new_file',
    description: 'Create a new file inside the workspace. Fails if the file already exists.',
    parameters: {
      type: 'object',
      required: ['filepath', 'contents'],
      properties: {
        filepath: {
          type: 'string',
          description: 'Path relative to the workspace root.',
        },
        contents: {
          type: 'string',
          description: 'Full contents of the new file.',
        },
      },
    },
  },
  {
    name: 'single_find_and_replace',
    description: 'Replace an exact string in an existing workspace file.',
    parameters: {
      type: 'object',
      required: ['filepath', 'old_string', 'new_string'],
      properties: {
        filepath: {
          type: 'string',
          description: 'Path relative to the workspace root.',
        },
        old_string: {
          type: 'string',
          description: 'Exact text to find.',
        },
        new_string: {
          type: 'string',
          description: 'Replacement text.',
        },
        replace_all: {
          type: 'boolean',
          description: 'Replace every occurrence instead of requiring a single match.',
        },
      },
    },
  },
  {
    name: 'grep_search',
    description: 'Search file contents with a regular expression or literal string.',
    parameters: {
      type: 'object',
      required: ['pattern'],
      properties: {
        pattern: {
          type: 'string',
          description: 'Regular expression or literal text to search for.',
        },
        path: {
          type: 'string',
          description: 'Optional subdirectory relative to the workspace root.',
        },
      },
    },
  },
];

const TOOL_BLOCK_PATTERN = /```tool\s*\r?\n([\s\S]*?)```/g;

function renderToolDefinition(tool: AgentToolDefinition): string {
  const lines = [
    '```tool_definition',
    `TOOL_NAME: ${tool.name}`,
    'TOOL_DESCRIPTION:',
    tool.description,
  ];
  for (const [argName, schema] of Object.entries(tool.parameters.properties)) {
    const required = tool.parameters.required?.includes(argName) ? 'required' : 'optional';
    lines.push(`TOOL_ARG: ${argName} (${schema.type}, ${required})`);
    if (schema.description) lines.push(schema.description);
    lines.push('END_ARG');
  }
  lines.push('```');
  return lines.join('\n');
}

function buildSystemMessage(tools: AgentToolDefinition[]): string {
  return [
    'You are the Continue agent running inside Prism Forge. Help the user by inspecting and editing files in the workspace.',
    'You have access to tools. To call a tool, you MUST respond with exactly the tool code block format shown below.',
    '',
    ...tools.map(renderToolDefinition),
    '',
    'RULES FOR TOOL USE:',
    '1. To call a tool, output a ```tool code block using the exact format shown above.',
    '2. Always put the code block on its own lines.',
    '3. Call one tool at a time and put the code block at the end of your response.',
    '4. After a tool output is returned, continue solving the task or give your final answer.',
    '5. Do not invent tools that are not listed above. All paths are relative to the workspace root.',
  ].join('\n');
}

function parseArgValue(raw: string): unknown {
  const trimmed = raw.trim();
  // Only coerce booleans: file contents and replacement strings must keep their
  // exact whitespace/newlines (and must not be JSON-parsed into objects).
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  return raw;
}

/** Parses Continue's system-message tool code blocks from an assistant response. */
export function parseSystemToolCalls(text: string): AgentToolCall[] {
  const calls: AgentToolCall[] = [];
  TOOL_BLOCK_PATTERN.lastIndex = 0;
  let match = TOOL_BLOCK_PATTERN.exec(text);
  while (match) {
    const body = match[1] ?? '';
    const lines = body.split(/\r?\n/);
    let name: string | undefined;
    const args: Record<string, unknown> = {};
    let index = 0;
    while (index < lines.length) {
      const line = (lines[index] ?? '').trim();
      if (/^tool_?name:/i.test(line)) {
        name = line.replace(/^tool_?name:/i, '').trim();
        index += 1;
        continue;
      }
      if (/^begin_?arg:/i.test(line)) {
        const argName = line.replace(/^begin_?arg:/i, '').trim();
        index += 1;
        const valueLines: string[] = [];
        while (index < lines.length && !/^end_?arg/i.test((lines[index] ?? '').trim())) {
          valueLines.push(lines[index] ?? '');
          index += 1;
        }
        if (index < lines.length) index += 1;
        if (argName) args[argName] = parseArgValue(valueLines.join('\n'));
        continue;
      }
      index += 1;
    }
    if (name) {
      calls.push({
        id: `call_${randomUUID().replace(/-/g, '').slice(0, 24)}`,
        name,
        arguments: args,
      });
    }
    match = TOOL_BLOCK_PATTERN.exec(text);
  }
  return calls;
}

function stringArg(args: Record<string, unknown>, key: string, trim = false): string {
  const value = args[key];
  if (value === undefined || value === null) {
    throw new Error(`Missing required argument "${key}".`);
  }
  const raw = typeof value === 'string' ? value : typeof value === 'object' ? JSON.stringify(value) : String(value);
  return trim ? raw.trim() : raw;
}

function booleanArg(args: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const value = args[key];
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    if (value.toLowerCase() === 'true') return true;
    if (value.toLowerCase() === 'false') return false;
  }
  return fallback;
}

async function validateWorkspaceDir(workspaceDir?: string): Promise<string> {
  const root = path.resolve(workspaceDir ?? process.cwd());
  const stat = await fs.stat(root).catch(() => null);
  if (!stat?.isDirectory()) {
    throw new Error(`Workspace directory does not exist: ${root}`);
  }
  return root;
}

function resolveWorkspacePath(root: string, input: string): string {
  const candidate = path.resolve(root, input);
  const relative = path.relative(root, candidate);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Path "${input}" is outside the workspace.`);
  }
  assertSafePath(root, candidate);
  return candidate;
}

async function listDirectory(root: string, args: Record<string, unknown>): Promise<string> {
  const inputDir = typeof args.dirPath === 'string' ? args.dirPath.trim() || '.' : '.';
  const recursive = booleanArg(args, 'recursive', false);
  const target = resolveWorkspacePath(root, inputDir);
  const entries: string[] = [];

  const walk = async (dir: string): Promise<void> => {
    if (entries.length >= MAX_LIST_ENTRIES) return;
    const dirents = await fs.readdir(dir, { withFileTypes: true });
    dirents.sort((a, b) => a.name.localeCompare(b.name));
    for (const dirent of dirents) {
      if (entries.length >= MAX_LIST_ENTRIES) return;
      if (dirent.isDirectory() && IGNORED_DIRECTORIES.has(dirent.name)) continue;
      const fullPath = path.join(dir, dirent.name);
      if (isDeniedPath(root, fullPath)) continue;
      const relativePath = path.relative(root, fullPath).split(path.sep).join('/');
      entries.push(dirent.isDirectory() ? `${relativePath}/` : relativePath);
      if (recursive && dirent.isDirectory()) await walk(fullPath);
    }
  };

  await walk(target);
  const truncated = entries.length >= MAX_LIST_ENTRIES ? '\n[truncated]' : '';
  return entries.length > 0 ? `${entries.join('\n')}${truncated}` : '(empty directory)';
}

async function grepSearch(root: string, args: Record<string, unknown>): Promise<string> {
  const pattern = stringArg(args, 'pattern', true);
  const searchPath = typeof args.path === 'string' && args.path.trim() ? args.path.trim() : '.';
  const start = resolveWorkspacePath(root, searchPath);
  let matcher: RegExp;
  try {
    matcher = new RegExp(pattern);
  } catch {
    matcher = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  }

  const matches: string[] = [];
  const walk = async (current: string): Promise<void> => {
    if (matches.length >= MAX_GREP_MATCHES) return;
    const stat = await fs.stat(current);
    if (stat.isDirectory()) {
      const dirents = await fs.readdir(current, { withFileTypes: true });
      dirents.sort((a, b) => a.name.localeCompare(b.name));
      for (const dirent of dirents) {
        if (matches.length >= MAX_GREP_MATCHES) return;
        if (dirent.isDirectory() && IGNORED_DIRECTORIES.has(dirent.name)) continue;
        const child = path.join(current, dirent.name);
        if (isDeniedPath(root, child)) continue;
        await walk(child);
      }
      return;
    }
    if (isDeniedPath(root, current)) return;
    if (stat.size > MAX_READ_BYTES) return;
    const content = await fs.readFile(current, 'utf8').catch(() => '');
    const lines = content.split(/\r?\n/);
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      if (matches.length >= MAX_GREP_MATCHES) return;
      const line = lines[lineIndex] ?? '';
      matcher.lastIndex = 0;
      if (matcher.test(line)) {
        const relativePath = path.relative(root, current).split(path.sep).join('/');
        matches.push(`${relativePath}:${lineIndex + 1}: ${line}`);
      }
    }
  };

  await walk(start);
  return matches.length > 0 ? matches.join('\n') : 'No matches found.';
}

async function runTool(
  name: string,
  args: Record<string, unknown>,
  root: string,
): Promise<string> {
  switch (name) {
    case 'read_file': {
      const filePath = resolveWorkspacePath(root, stringArg(args, 'filepath', true));
      const content = await fs.readFile(filePath, 'utf8');
      return content.length > MAX_READ_BYTES
        ? `${content.slice(0, MAX_READ_BYTES)}\n\n[truncated at ${MAX_READ_BYTES} characters]`
        : content;
    }
    case 'ls':
      return listDirectory(root, args);
    case 'create_new_file': {
      const filePath = resolveWorkspacePath(root, stringArg(args, 'filepath', true));
      const contents = stringArg(args, 'contents');
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await fs.writeFile(filePath, contents, { encoding: 'utf8', flag: 'wx' });
      return `Created ${path.relative(root, filePath).split(path.sep).join('/')} (${contents.length} characters).`;
    }
    case 'single_find_and_replace': {
      const filePath = resolveWorkspacePath(root, stringArg(args, 'filepath', true));
      const oldString = stringArg(args, 'old_string');
      const newString = stringArg(args, 'new_string');
      const replaceAll = booleanArg(args, 'replace_all', false);
      if (!oldString) throw new Error('old_string must not be empty.');
      const content = await fs.readFile(filePath, 'utf8');
      const occurrences = content.split(oldString).length - 1;
      if (occurrences === 0) throw new Error('old_string was not found in the file.');
      if (occurrences > 1 && !replaceAll) {
        throw new Error(`old_string matched ${occurrences} times; provide more context or set replace_all.`);
      }
      const updated = replaceAll ? content.split(oldString).join(newString) : content.replace(oldString, newString);
      await fs.writeFile(filePath, updated, 'utf8');
      return `Replaced ${replaceAll ? occurrences : 1} occurrence(s) in ${path.relative(root, filePath).split(path.sep).join('/')}.`;
    }
    case 'grep_search':
      return grepSearch(root, args);
    default:
      throw new Error(`Unknown tool "${name}".`);
  }
}

async function executeTool(call: AgentToolCall, root: string): Promise<AgentToolResult> {
  try {
    const output = await runTool(call.name, call.arguments, root);
    return { toolCallId: call.id, name: call.name, ok: true, output };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { toolCallId: call.id, name: call.name, ok: false, output: `Error: ${message}` };
  }
}

function addUsage(total: AgentUsage, part: AgentUsage): void {
  if (typeof part.promptTokens === 'number') {
    total.promptTokens = (total.promptTokens ?? 0) + part.promptTokens;
  }
  if (typeof part.completionTokens === 'number') {
    total.completionTokens = (total.completionTokens ?? 0) + part.completionTokens;
  }
  if (typeof part.totalTokens === 'number') {
    total.totalTokens = (total.totalTokens ?? 0) + part.totalTokens;
  } else if (typeof part.promptTokens === 'number' || typeof part.completionTokens === 'number') {
    total.totalTokens = (total.totalTokens ?? 0) + (part.promptTokens ?? 0) + (part.completionTokens ?? 0);
  }
}

function parseNativeToolCallArguments(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Arguments JSON invalides : on transmet un objet vide pour que l'outil
    // renvoie une erreur actionnable au modèle sans interrompre la boucle.
  }
  return {};
}

function formatToolOutputs(results: AgentToolResult[]): string {
  return results
    .map((result) => `Tool output for ${result.name} tool call:\n\n${result.output}`)
    .join('\n\n');
}

/**
 * Runs a multi-step agent loop using Continue's system-message tool syntax:
 * model response -> tool calls -> tool outputs -> model response, until the
 * model answers without a tool call or `maxSteps` is reached.
 */
export async function runAgentLoop(options: RunAgentOptions): Promise<AgentRunResult> {
  if (!options.prompt.trim()) throw new Error('prompt must not be empty.');
  const maxSteps = Math.min(Math.max(Math.floor(options.maxSteps ?? 6), 1), 20);
  const workspaceDir = await validateWorkspaceDir(options.workspaceDir);
  const signal = options.signal ?? new AbortController().signal;
  const emit = options.onEvent ?? (() => undefined);

  const messages: AgentMessage[] = [
    { role: 'system', content: buildSystemMessage(CONTINUE_AGENT_TOOLS) },
    ...(options.history ?? []).map((message) => ({
      role: message.role,
      content: message.content,
    })),
    { role: 'user', content: options.prompt },
  ];

  const steps: AgentStep[] = [];
  const usage: AgentUsage = {};
  let lastText = '';

  const throwIfAborted = (): void => {
    if (!signal.aborted) return;
    const reason = signal.reason;
    throw reason instanceof Error ? reason : new Error('Agent run aborted.');
  };

  for (let stepIndex = 0; stepIndex < maxSteps; stepIndex += 1) {
    throwIfAborted();
    emit({ type: 'step_start', step: stepIndex });

    let rawText = '';
    const nativeToolCalls: AgentMessageToolCall[] = [];
    for await (const chunk of options.model.stream(messages, { signal, tools: CONTINUE_AGENT_TOOLS })) {
      throwIfAborted();
      if (chunk.type === 'text') {
        rawText += chunk.text;
        emit({ type: 'text_delta', step: stepIndex, text: chunk.text });
      } else if (chunk.type === 'tool_call') {
        if (chunk.name) {
          nativeToolCalls.push({ id: chunk.id, name: chunk.name, arguments: chunk.arguments });
        }
      } else {
        addUsage(usage, chunk.usage);
      }
    }

    const useNativeTools = nativeToolCalls.length > 0;
    const toolCalls: AgentToolCall[] = useNativeTools
      ? nativeToolCalls.map((call) => ({
          id: call.id,
          name: call.name,
          arguments: parseNativeToolCallArguments(call.arguments),
        }))
      : parseSystemToolCalls(rawText);
    lastText = rawText.trim();

    if (toolCalls.length === 0) {
      messages.push({ role: 'assistant', content: lastText });
      steps.push({ index: stepIndex, text: lastText, toolCalls: [], toolResults: [] });
      emit({ type: 'done', status: 'completed', text: lastText });
      return {
        status: 'completed',
        text: lastText,
        steps,
        messages,
        usage,
        workspaceDir,
        model: options.model.name,
      };
    }

    const toolResults: AgentToolResult[] = [];
    for (const toolCall of toolCalls) {
      throwIfAborted();
      emit({ type: 'tool_call', step: stepIndex, toolCall });
      const result = await executeTool(toolCall, workspaceDir);
      toolResults.push(result);
      emit({ type: 'tool_result', step: stepIndex, result });
    }

    steps.push({
      index: stepIndex,
      text: rawText.replace(TOOL_BLOCK_PATTERN, '').trim(),
      toolCalls,
      toolResults,
    });
    if (useNativeTools) {
      messages.push({
        role: 'assistant',
        content: rawText.trim(),
        toolCalls: nativeToolCalls,
      });
      for (const result of toolResults) {
        messages.push({
          role: 'tool',
          content: result.output,
          toolCallId: result.toolCallId,
          name: result.name,
        });
      }
    } else {
      messages.push({ role: 'assistant', content: rawText.trim() });
      messages.push({ role: 'user', content: formatToolOutputs(toolResults) });
    }
  }

  emit({ type: 'done', status: 'max_steps', text: lastText });
  return {
    status: 'max_steps',
    text: lastText,
    steps,
    messages,
    usage,
    workspaceDir,
    model: options.model.name,
  };
}
