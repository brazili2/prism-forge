import type { LlmMessage } from './types';

const CSS_HINTS = /\b(css|style|styl|couleur|couleurs|color|palette|margin|padding|typo|typographie|font|tailwind|border|ombre|shadow)\b/i;
const TEXT_HINTS = /\b(texte|copy|libellé|label|titre|title|bouton|button|phrase|contenu|wording)\b/i;
const SMALL_HINTS = /\b(css|style|styl|couleur|color|palette|typo|typographie|font|texte|copy|libellé|label|titre|title|bouton|button|padding|margin|border|ombre|shadow|couleur|couleurs)\b/i;
const IMPORT_RE = /(?:import|export)\s+(?:[^'";]*?\s+from\s+)?["'](\.[^"']+)["']/g;

export interface PrunedContext {
  files: Record<string, string>;
  tree: string;
  omitted: string[];
}

function importTargets(path: string, content: string, allPaths: Set<string>): string[] {
  const targets: string[] = [];
  const base = path.split('/').slice(0, -1).join('/');
  for (const match of content.matchAll(IMPORT_RE)) {
    const parts = `${base}/${match[1]}`.split('/');
    const normalized: string[] = [];
    for (const part of parts) {
      if (!part || part === '.') continue;
      if (part === '..') normalized.pop();
      else normalized.push(part);
    }
    const stem = normalized.join('/');
    for (const candidate of [stem, ...['.tsx', '.ts', '.jsx', '.js', '.css'].map((ext) => `${stem}${ext}`), ...['index.tsx', 'index.ts'].map((file) => `${stem}/${file}`)]) {
      if (allPaths.has(candidate)) { targets.push(candidate); break; }
    }
  }
  return targets;
}

export function pruneProjectContext(
  files: Record<string, string>,
  prompt: string,
  focusPaths: string[] = [],
  maxFiles = 8,
): PrunedContext {
  const paths = Object.keys(files).sort();
  const allPaths = new Set(paths);
  const selected = new Set(focusPaths.filter((path) => allPaths.has(path)));
  for (const path of paths) {
    const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:^|\\s|["'\x60])${escaped}(?:$|\\s|["'\x60])`, 'i').test(prompt)) selected.add(path);
  }
  const words = prompt.toLowerCase().split(/[^\p{L}\p{N}_-]+/u).filter((word) => word.length > 3);
  if (selected.size === 0) {
    for (const path of paths) {
      const basename = path.split('/').pop()!.toLowerCase();
      const stem = basename.replace(/\.[^.]+$/, '');
      if (words.some((word) => stem.includes(word) || word.includes(stem))) selected.add(path);
    }
  }
  if (selected.size === 0 && CSS_HINTS.test(prompt)) {
    for (const path of paths.filter((item) => /\.css$/i.test(item))) selected.add(path);
  }
  if (selected.size === 0 && TEXT_HINTS.test(prompt)) {
    for (const path of paths.filter((item) => /(?:app|home|hero|header|footer|nav|button|copy|text)/i.test(item))) selected.add(path);
  }
  if (selected.size === 0) {
    if (allPaths.has('src/App.tsx')) selected.add('src/App.tsx');
    else if (paths[0]) selected.add(paths[0]!);
  }
  const small = SMALL_HINTS.test(prompt);
  if (!small) {
    for (const entry of [...selected]) {
      for (const dependency of importTargets(entry, files[entry] ?? '', allPaths)) selected.add(dependency);
    }
  }
  const ordered = [...selected].sort((a, b) => a.localeCompare(b));
  const limited = new Set(ordered.slice(0, Math.max(maxFiles, focusPaths.length)));
  const pruned: Record<string, string> = {};
  for (const path of limited) pruned[path] = files[path]!;
  const omitted = paths.filter((path) => !limited.has(path));
  const tree = paths.map((path) => `${limited.has(path) ? '•' : '·'} ${path}`).join('\n');
  return { files: pruned, tree, omitted };
}

export function isSmallAdjustment(prompt: string, selectedFileCount: number): boolean {
  return selectedFileCount <= 2 && SMALL_HINTS.test(prompt);
}

export function estimatePrunedTokensSaved(fullFiles: Record<string, string>, includedFiles: Record<string, string>): number {
  const fullChars = Object.values(fullFiles).reduce((total, content) => total + content.length, 0);
  const includedChars = Object.values(includedFiles).reduce((total, content) => total + content.length, 0);
  return Math.max(0, Math.ceil((fullChars - includedChars) / 4));
}

export function applySearchReplacePatch(original: string, patch: string): string {
  const marker = /<<<<<<< SEARCH\r?\n([\s\S]*?)\r?\n=======\r?\n([\s\S]*?)\r?\n>>>>>>> REPLACE/g;
  let result = original;
  let found = false;
  for (const match of patch.matchAll(marker)) {
    const search = match[1] ?? '';
    const replacement = match[2] ?? '';
    if (!search || result.split(search).length !== 2) throw new Error('Patch search block must match exactly once.');
    result = result.replace(search, replacement);
    found = true;
  }
  if (!found || patch.replace(marker, '').trim()) throw new Error('Patch format is invalid.');
  return result;
}

export function compressHistory(messages: LlmMessage[], maxRecent = 6, summaryChars = 2400): LlmMessage[] {
  if (messages.length <= maxRecent) return messages;
  const older = messages.slice(0, -maxRecent);
  const recent = messages.slice(-maxRecent);
  const summary = older.map(({ role, content }) => `${role}: ${content.replace(/\s+/g, ' ').trim()}`).join('\n').slice(0, summaryChars);
  return [{ role: 'assistant', content: `Résumé compact de l’historique précédent (conserver les décisions, contraintes et changements déjà réalisés):\n${summary}` }, ...recent];
}
