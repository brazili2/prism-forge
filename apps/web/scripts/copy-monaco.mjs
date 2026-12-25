/**
 * Copie l'éditeur Monaco (build AMD minifié) dans public/monaco/vs afin
 * qu'il soit servi same-origin (/monaco/vs/loader.js) : aucune dépendance
 * CDN et CSP script-src 'self' respectée.
 *
 * Exécuté par `predev` et `prebuild`. Si monaco-editor n'est pas installé
 * (installation --prod), on continue : l'éditeur bascule sur son fallback.
 */
import { cp, mkdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(webRoot, 'node_modules', 'monaco-editor', 'min', 'vs');
const destination = path.join(webRoot, 'public', 'monaco', 'vs');

async function exists(target) {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

if (!(await exists(source))) {
  console.warn('[copy-monaco] monaco-editor/min/vs introuvable — fallback textarea actif.');
  process.exit(0);
}

await rm(destination, { recursive: true, force: true });
await mkdir(path.dirname(destination), { recursive: true });
await cp(source, destination, { recursive: true });
console.log(`[copy-monaco] Monaco copié vers ${path.relative(webRoot, destination)}`);
