/* ─────────────────────────────────────────────────────────────
 * SseParser — parseur SSE incrémental côté navigateur.
 * Gère : blocs séparés par \n\n ou \r\n\r\n, data multi-lignes,
 * commentaires ": ping", champs event/id/retry, BOM, chunks coupés
 * au milieu d'un bloc ou d'un caractère UTF-8 (via TextDecoder stream).
 * ───────────────────────────────────────────────────────────── */

export interface SseMessage {
  event?: string;
  data: string;
  id?: string;
}

export class SseParser {
  private buffer = '';

  /** Alimente le parseur et retourne les messages complets. */
  feed(chunk: string): SseMessage[] {
    if (!chunk) return [];
    if (this.buffer.length === 0 && chunk.charCodeAt(0) === 0xfeff) chunk = chunk.slice(1);
    this.buffer += chunk;

    const messages: SseMessage[] = [];
    while (true) {
      const boundary = /\r?\n\r?\n/.exec(this.buffer);
      if (!boundary) break;
      const rawBlock = this.buffer.slice(0, boundary.index);
      this.buffer = this.buffer.slice(boundary.index + boundary[0].length);
      const message = parseBlock(rawBlock);
      if (message) messages.push(message);
    }
    return messages;
  }

  /** À appeler en fin de flux : traite un dernier bloc sans double saut de ligne. */
  end(): SseMessage[] {
    const rest = this.buffer;
    this.buffer = '';
    if (rest.trim().length === 0) return [];
    const message = parseBlock(rest);
    return message ? [message] : [];
  }
}

export function parseBlock(block: string): SseMessage | null {
  let event: string | undefined;
  let id: string | undefined;
  const dataLines: string[] = [];

  for (const line of block.split(/\r?\n/)) {
    if (line.length === 0 || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);

    switch (field) {
      case 'event':
        event = value;
        break;
      case 'data':
        dataLines.push(value);
        break;
      case 'id':
        if (!value.includes('\0')) id = value;
        break;
      default:
        // retry et champs inconnus ignorés
        break;
    }
  }

  // Un bloc sans data (ou avec un unique `data:` vide, comme les heartbeats
  // de certains proxies) ne transporte aucun événement exploitable.
  if (dataLines.length === 0 || dataLines.every((line) => line.length === 0)) return null;
  return {
    ...(event !== undefined ? { event } : {}),
    ...(id !== undefined ? { id } : {}),
    data: dataLines.join('\n'),
  };
}

/** Parse un `data` JSON de événement de génération ; retourne null si invalide. */
export function parseSseJson<T>(message: SseMessage): T | null {
  try {
    return JSON.parse(message.data) as T;
  } catch {
    return null;
  }
}
