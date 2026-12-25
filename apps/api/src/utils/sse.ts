import type { GenerationSseEvent } from '@prism-forge/shared-types';

/** Sérialise un événement au format SSE (event + data JSON sur une ligne). */
export function formatSseEvent(event: GenerationSseEvent): string {
  // JSON.stringify n'émet jamais de saut de ligne brut : data tient sur une ligne.
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

/** Commentaire keep-alive (ignoré par les clients SSE, maintient les proxies ouverts). */
export const SSE_HEARTBEAT = `: ping ${Date.now()}\n\n`;

/** Extrait les valeurs `data:` d'un bloc SSE brut (utile pour les providers LLM). */
export function parseSseBlock(block: string): { event?: string; data: string } | null {
  const lines = block.split(/\r?\n/);
  let event: string | undefined;
  const dataLines: string[] = [];
  for (const line of lines) {
    if (line.startsWith(':')) continue;
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
  }
  if (dataLines.length === 0) return null;
  return { event, data: dataLines.join('\n') };
}
