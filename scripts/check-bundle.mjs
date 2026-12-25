#!/usr/bin/env node
/**
 * Budgets de bundle Prism Forge — vérifie la sortie de `next build`.
 *
 *   pnpm --filter @prism-forge/web build 2>&1 | tee web-build.log
 *   node scripts/check-bundle.mjs web-build.log
 *
 * Les budgets portent sur le « First Load JS » de chaque route (framework +
 * page + chunks partagés, gzip). Le parseur de fichiers générés (.next) est
 * volontairement évité : on lit le tableau officiel imprimé par Next.
 */
import { readFileSync } from 'node:fs';

const logPath = process.argv[2] ?? process.env.WEB_BUILD_LOG ?? 'web-build.log';

/** Budgets en kB (First Load JS, tel qu'affiché par Next). */
export const BUDGETS_KB = {
  '/': 120,
  '/login': 110,
  '/register': 110,
  '/dashboard': 140,
  '/builder': 160,
  shared: 100,
};

function toKb(value, unit) {
  const numeric = Number(value);
  return unit === 'kB' ? numeric : numeric / 1024;
}

let log;
try {
  log = readFileSync(logPath, 'utf8');
} catch {
  console.error(`[bundle] Sortie de build introuvable : ${logPath}`);
  process.exit(1);
}

const rows = new Map();
// Exemples de lignes du tableau Next :
//   "├ ƒ /builder                             25.2 kB         133 kB"
//   "┌ ƒ /                                    175 B          94.2 kB"
// Le préfixe (arbres, glyphes ƒ/○, éventuelles couleurs ANSI ou différences
// d'encodage console) n'est pas utilisé : seuls le chemin et les deux tailles
// (taille de la route, First Load JS) sont significatifs.
const ansiRe = /\u001b\[[0-9;]*m/g;
const routeRe = /(?:^|\s)(\/\S*)\s+([\d.]+)\s*(B|kB)\s+([\d.]+)\s*(B|kB)\s*$/;
let shared = null;

for (const rawLine of log.split(/\r?\n/)) {
  const line = rawLine.replace(ansiRe, '').trimEnd();
  const route = routeRe.exec(line);
  if (route) rows.set(route[1], toKb(route[4], route[5]));
  const sharedMatch = /First Load JS shared by all\s+([\d.]+)\s*(B|kB)/.exec(line);
  if (sharedMatch) shared = toKb(sharedMatch[1], sharedMatch[2]);
}

if (rows.size === 0 || shared === null) {
  console.error(`[bundle] Tableau des routes illisible dans ${logPath} (build incomplet ?).`);
  process.exit(1);
}

const failures = [];
for (const [route, budget] of Object.entries(BUDGETS_KB)) {
  const actual = route === 'shared' ? shared : rows.get(route);
  if (actual === undefined) {
    console.log(`[bundle] --  ${route.padEnd(10)} absent du build — ignoré`);
    continue;
  }
  const ok = actual <= budget;
  console.log(
    `[bundle] ${ok ? 'OK ' : 'KO '} ${route.padEnd(10)} ${actual.toFixed(1).padStart(6)} kB / budget ${budget} kB`,
  );
  if (!ok) failures.push(`${route} : ${actual.toFixed(1)} kB > ${budget} kB`);
}

if (failures.length > 0) {
  console.error(`[bundle] Budgets dépassés :\n  - ${failures.join('\n  - ')}`);
  process.exit(1);
}
console.log('[bundle] Tous les budgets First Load JS sont respectés.');
