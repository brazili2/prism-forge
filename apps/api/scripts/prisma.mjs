#!/usr/bin/env node
/**
 * Lance la CLI Prisma avec l'environnement du monorepo.
 *
 * La CLI Prisma ne lit que le `.env` de son répertoire courant (apps/api) ou du
 * dossier du schéma ; or la configuration locale est portée par le `.env` de la
 * racine du monorepo. Ce wrapper charge donc, sans jamais écraser une variable
 * déjà définie (priorité à l'environnement réel : Docker, CI, shell) :
 *   1. apps/api/.env (surcharge locale éventuelle)
 *   2. .env à la racine du monorepo
 * puis exécute `prisma <args>` avec le même stdio et le même code de sortie.
 *
 *   pnpm --filter @prism-forge/api prisma:generate
 *   pnpm --filter @prism-forge/api prisma:deploy
 *
 * En production (image Docker, Job Kubernetes), les variables viennent
 * directement de l'environnement : ce wrapper n'est pas utilisé.
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';

const here = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(here, '..');
const repoRoot = path.resolve(apiRoot, '..', '..');

loadDotenv({ path: path.join(apiRoot, '.env') });
loadDotenv({ path: path.join(repoRoot, '.env') });
loadDotenv();

const require = createRequire(path.join(apiRoot, 'package.json'));
const prismaCli = require.resolve('prisma/build/index.js');
const result = spawnSync(process.execPath, [prismaCli, ...process.argv.slice(2)], {
  stdio: 'inherit',
  cwd: apiRoot,
  env: process.env,
});

if (result.error) {
  console.error(`[prisma] Impossible de lancer la CLI Prisma : ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
