import { describe, expect, it } from 'vitest';
import { SseParser, parseSseJson, type SseMessage } from './sse';

function feedChunks(chunks: string[]): SseMessage[] {
  const parser = new SseParser();
  const messages: SseMessage[] = [];
  for (const chunk of chunks) messages.push(...parser.feed(chunk));
  messages.push(...parser.end());
  return messages;
}

describe('SseParser', () => {
  it('parse plusieurs événements avec event + data JSON', () => {
    const messages = feedChunks([
      'event: start\ndata: {"type":"start","generationId":"g1"}\n\n',
      'event: file_delta\ndata: {"type":"file_delta","delta":"a\\nb"}\n\n',
    ]);
    expect(messages).toHaveLength(2);
    expect(messages[0]).toEqual({ event: 'start', data: '{"type":"start","generationId":"g1"}' });
    expect(parseSseJson<{ type: string; delta: string }>(messages[1]!)).toEqual({
      type: 'file_delta',
      delta: 'a\nb',
    });
  });

  it('reconstitue un message coupé à tous les emplacements possibles', () => {
    const stream = 'event: file_delta\r\ndata: {"type":"file_delta","path":"src/App.tsx","delta":"const x = 1;\\n"}\r\n\r\n: ping\r\nevent: done\r\ndata: {"type":"done"}\r\n\r\n';
    for (let split = 1; split < stream.length; split += 1) {
      const messages = feedChunks([stream.slice(0, split), stream.slice(split)]);
      expect(messages.map((message) => message.event), `split=${split}`).toEqual(['file_delta', 'done']);
      expect(parseSseJson<{ path: string }>(messages[0]!)).toMatchObject({ path: 'src/App.tsx' });
    }
  });

  it('gère les data multi-lignes, les commentaires et les champs id/retry', () => {
    const messages = feedChunks([
      ': keep-alive\n\n',
      'id: 42\nretry: 3000\nevent: custom\ndata: ligne1\ndata: ligne2\n\n',
    ]);
    expect(messages).toEqual([{ event: 'custom', id: '42', data: 'ligne1\nligne2' }]);
  });

  it('ignore les blocs sans data et les commentaires seuls', () => {
    expect(feedChunks([': ping\n\n', 'event: vide\n\n', 'data:\n\n'])).toEqual([]);
  });

  it('traite un dernier événement sans double saut de ligne à la fin', () => {
    const messages = feedChunks(['data: {"type":"error","code":"X"}\n']);
    expect(messages).toHaveLength(1);
    expect(parseSseJson<{ type: string }>(messages[0]!)).toEqual({ type: 'error', code: 'X' });
  });

  it('supprime le BOM et accepte les données sans espace après les deux-points', () => {
    const messages = feedChunks(['\uFEFFevent:start\ndata:{"ok":true}\n\n']);
    expect(messages).toEqual([{ event: 'start', data: '{"ok":true}' }]);
  });
});
