import { describe, expect, it } from 'vitest';
import { applySearchReplacePatch, compressHistory, estimatePrunedTokensSaved, isSmallAdjustment, pruneProjectContext } from '../src/services/llm/economy.service';
import { createFailoverProvider } from '../src/services/llm/failover.service';
import { mapProviderFailure } from '../src/services/llm/errors';
import { LlmProviderError, type LlmMessage, type LlmProvider } from '../src/services/llm/types';

function provider(name: string, status?: number, text = 'ok'): LlmProvider {
  return { name, async *streamCompletion(_messages, _options) { if (status) throw new LlmProviderError('provider failure', { statusCode: status }); yield { type: 'text', text }; } };
}
const options = { model: 'test', maxOutputTokens: 20, signal: new AbortController().signal };
const messages: LlmMessage[] = [{ role: 'user', content: 'hi' }];

describe('token economy', () => {
  it('prunes unrelated files while preserving the concise tree', () => {
    const result = pruneProjectContext({ 'src/App.tsx': 'app', 'src/styles.css': '.x{}', 'src/Heavy.tsx': 'large'.repeat(100) }, 'change the CSS color');
    expect(Object.keys(result.files)).toEqual(['src/styles.css']);
    expect(result.tree).toContain('src/Heavy.tsx');
    expect(result.omitted).toContain('src/Heavy.tsx');
    expect(estimatePrunedTokensSaved({ 'src/styles.css': '.x{}', 'src/Heavy.tsx': 'large'.repeat(100) }, result.files)).toBeGreaterThan(100);
  });
  it('applies only exact unique search/replace blocks', () => {
    expect(applySearchReplacePatch('const color = "red";\n', '<<<<<<< SEARCH\n"red"\n=======\n"blue"\n>>>>>>> REPLACE')).toBe('const color = "blue";\n');
    expect(() => applySearchReplacePatch('red red', '<<<<<<< SEARCH\nred\n=======\nblue\n>>>>>>> REPLACE')).toThrow();
    expect(isSmallAdjustment('Change the button color to blue', 1)).toBe(true);
  });
  it('compresses older history and keeps recent turns', () => {
    const history = Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `turn ${i}` })) as LlmMessage[];
    const compressed = compressHistory(history, 4, 400);
    expect(compressed).toHaveLength(5);
    expect(compressed[0]?.content).toContain('Résumé compact');
    expect(compressed.at(-1)?.content).toBe('turn 9');
  });
});

describe('LLM failover and quota errors', () => {
  it('tries fallback on rate limit before returning any text', async () => {
    const chain = createFailoverProvider([{ provider: provider('primary', 429), model: 'a' }, { provider: provider('backup'), model: 'b' }]);
    const parts = [];
    for await (const part of chain.streamCompletion(messages, options)) parts.push(part);
    expect(parts).toEqual([{ type: 'text', text: 'ok' }]);
  });
  it('keeps a rate-limited provider in cooldown on the next generation', async () => {
    let primaryAttempts = 0;
    const primary: LlmProvider = { name: 'cooldown-primary-test', async *streamCompletion() { primaryAttempts += 1; throw new LlmProviderError('limited', { statusCode: 429, retryAfterMs: 60_000 }); } };
    const chain = createFailoverProvider([{ provider: primary, model: 'a' }, { provider: provider('cooldown-backup-test'), model: 'b' }]);
    for (let call = 0; call < 2; call += 1) for await (const _part of chain.streamCompletion(messages, options)) { /* consume */ }
    expect(primaryAttempts).toBe(1);
  });
  it('does not restart a provider after it has streamed text', async () => {
    const broken: LlmProvider = { name: 'broken', async *streamCompletion() { yield { type: 'text', text: 'partial' }; throw new LlmProviderError('limited', { statusCode: 429 }); } };
    const chain = createFailoverProvider([{ provider: broken, model: 'a' }, { provider: provider('backup'), model: 'b' }]);
    const iterator = chain.streamCompletion(messages, options);
    await expect(iterator.next()).resolves.toEqual({ value: { type: 'text', text: 'partial' }, done: false });
    await expect(iterator.next()).rejects.toMatchObject({ statusCode: 429 });
  });
  it('maps quota and invalid key to distinct SSE codes', () => {
    expect(mapProviderFailure(new LlmProviderError('limited', { statusCode: 429 })).code).toBe('QUOTA_EXCEEDED');
    expect(mapProviderFailure(new LlmProviderError('bad key', { statusCode: 401 })).code).toBe('INVALID_API_KEY');
  });
});
