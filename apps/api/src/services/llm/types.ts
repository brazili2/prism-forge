import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import type { TokenUsage } from '@prism-forge/shared-types';
import { redactSensitiveText } from '../../utils/http';

export interface LlmToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  toolCallId?: string;
  toolCalls?: LlmToolCall[];
  name?: string;
}

export interface LlmToolDefinition {
  name: string;
  description: string;
  parameters: unknown;
}

export interface LlmRequestOptions {
  model: string;
  maxOutputTokens: number;
  temperature?: number;
  signal: AbortSignal;
  tools?: LlmToolDefinition[];
  /** Le provider utilise 'auto' dès que des tools sont fournis. */
  toolChoice?: 'auto';
}

export type LlmStreamPart =
  | { type: 'text'; text: string }
  | { type: 'usage'; usage: TokenUsage }
  | { type: 'tool_call'; id: string; name: string; arguments: string };

export interface LlmProvider {
  readonly name: string;
  streamCompletion(messages: LlmMessage[], options: LlmRequestOptions): AsyncGenerator<LlmStreamPart, void, void>;
}

export class LlmProviderError extends Error {
  readonly statusCode?: number;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
  /** Extrait compact et redacté du corps HTTP/SSE upstream (jamais d'en-têtes ni de clé). */
  readonly upstreamBodyExcerpt?: string;

  constructor(
    message: string,
    options: {
      statusCode?: number;
      retryable?: boolean;
      retryAfterMs?: number;
      cause?: unknown;
      upstreamBodyExcerpt?: string;
    } = {},
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'LlmProviderError';
    this.statusCode = options.statusCode;
    this.retryable = options.retryable ?? true;
    this.retryAfterMs = options.retryAfterMs;
    this.upstreamBodyExcerpt = options.upstreamBodyExcerpt
      ? safeProviderBodyExcerpt(options.upstreamBodyExcerpt)
      : undefined;
  }
}

const PROVIDER_BODY_EXCERPT_MAX_CHARS = 600;

/** Prépare un extrait sûr du body upstream pour les logs (sans secret, sans saut de ligne). */
export function safeProviderBodyExcerpt(bodyText: string, maxChars = PROVIDER_BODY_EXCERPT_MAX_CHARS): string {
  const compact = bodyText
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return redactSensitiveText(compact).slice(0, maxChars);
}

/** Lit un corps HTTP text/event-stream et yield les blocs SSE complets. */
export async function* iterateSseBlocks(
  body: WebReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<{ event?: string; data: string }, void, void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      if (signal?.aborted) throw signal.reason ?? new Error('ABORTED');
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary = findBoundary(buffer);
      while (boundary.index !== -1) {
        const rawBlock = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary.length);
        const parsed = parseBlock(rawBlock);
        if (parsed) yield parsed;
        boundary = findBoundary(buffer);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim().length > 0) {
      const parsed = parseBlock(buffer);
      if (parsed) yield parsed;
    }
  } finally {
    reader.releaseLock();
  }
}

function findBoundary(buffer: string): { index: number; length: number } {
  const lf = buffer.indexOf('\n\n');
  const crlf = buffer.indexOf('\r\n\r\n');
  if (lf === -1 && crlf === -1) return { index: -1, length: 0 };
  if (lf !== -1 && (crlf === -1 || lf < crlf)) return { index: lf, length: 2 };
  return { index: crlf, length: 4 };
}

function parseBlock(block: string): { event?: string; data: string } | null {
  let event: string | undefined;
  const data: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith(':') || line.trim() === '') continue;
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
  }
  if (data.length === 0) return null;
  return event ? { event, data: data.join('\n') } : { data: data.join('\n') };
}

export function safeJsonParse<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/** Extrait un message d'erreur court et sans secret d'un corps d'erreur provider. */
export function summarizeProviderError(status: number, bodyText: string): string {
  const parsed = safeJsonParse<{ error?: { message?: string } | string; message?: string }>(bodyText);
  const raw =
    (typeof parsed?.error === 'string' ? parsed.error : parsed?.error?.message) ??
    parsed?.message ??
    bodyText.slice(0, 300);
  const clean = redactSensitiveText(raw.replace(/\s+/g, ' ').trim()).slice(0, 300);
  return `LLM HTTP ${status}${clean ? ` — ${clean}` : ''}`;
}
