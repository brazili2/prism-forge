import {
  ALLOWED_DEPENDENCY_VERSIONS,
  ALLOWED_FILE_EXTENSIONS,
  ALLOWED_IMPORT_SPECIFIERS,
  DEFAULT_LIMITS,
  FORBIDDEN_PATH_SEGMENTS,
  SANDBOX_DEV_DEPENDENCIES,
  type GenerationMode,
  type ValidationCode,
  type ValidationIssue,
  type ValidationResult,
  type ValidationSeverity,
} from '@prism-forge/shared-types';
import { sanitizeVirtualPath } from './codeParser.service';

/* ─────────────────────────────────────────────────────────────
 * validator.service.ts — garde-fous anti-backend, anti-secrets,
 * anti-assets cassés. Fonctionne sur le projet fusionné (fichiers
 * existants + fichiers modifiés) avant toute persistance.
 * ───────────────────────────────────────────────────────────── */

export interface ValidateProjectOptions {
  mode?: GenerationMode;
  maxFiles?: number;
  maxFileBytes?: number;
  maxTotalBytes?: number;
  maxIssues?: number;
}

const CODE_EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.mjs'] as const;
const RESOLVE_EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.json', '.css'];

const BACKEND_PACKAGES = [
  'express',
  'fastify',
  'koa',
  'hono',
  '@nestjs/',
  'next/server',
  'prisma',
  '@prisma/',
  'pg',
  'mysql',
  'mysql2',
  'mongoose',
  'mongodb',
  'redis',
  'ioredis',
  'sqlite3',
  'better-sqlite3',
  'jsonwebtoken',
  'bcrypt',
  'bcryptjs',
  'passport',
  'nodemailer',
  'socket.io',
  'ws',
  'stripe',
  '@supabase/',
  'firebase',
  '@aws-sdk/',
  'openai',
  '@anthropic-ai/',
  'axios',
  'node:',
  'fs',
  'child_process',
  'http',
  'https',
  'net',
  'dgram',
  'cluster',
  'worker_threads',
  'vm',
  'module',
  'os',
  'path',
  'crypto',
  'stream',
  'zlib',
  'tls',
  'dns',
  'readline',
  'repl',
] as const;

const ALLOWED_SCRIPTS = new Set(['dev', 'build', 'preview', 'typecheck']);
const DANGEROUS_SCRIPT = /(curl|wget|rm\s+-|del\s+|powershell|bash|sh\s+-c|node\s+-e|tsx\s+-e|npx\s+|pnpm\s+add|npm\s+i|chmod|chown|\.\.\/)/i;

const SECRET_PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: 'clé privée PEM', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/ },
  { name: 'clé OpenAI/Stripe', re: /\b(?:sk|pk|rk)-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}\b/ },
  { name: 'clé Stripe live', re: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/ },
  { name: 'clé AWS', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: 'token GitHub', re: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/ },
  { name: 'clé Google API', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: 'token Slack', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  {
    name: 'JWT / token opaque',
    re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
  },
  {
    name: 'secret littéral',
    re: /\b(?:api[_-]?key|secret[_-]?key|access[_-]?token|private[_-]?key|client[_-]?secret|password)\s*[:=]\s*['"`][^'"`\s]{12,}['"`]/i,
  },
  {
    name: 'variable d’environnement',
    re: /\b(?:process\.env|import\.meta\.env)\b/,
  },
  {
    name: 'variable serveur sensible',
    re: /\b(?:OPENAI_API_KEY|ANTHROPIC_API_KEY|AWS_SECRET_ACCESS_KEY|DATABASE_URL|JWT_SECRET|S3_SECRET_ACCESS_KEY)\b/,
  },
];

const FORBIDDEN_CODE: Array<{ name: string; re: RegExp; code: ValidationCode; message: string }> = [
  { name: 'require()', re: /(^|[^\w.$])require\s*\(/m, code: 'FORBIDDEN_CODE', message: 'require() est interdit : les projets générés sont des modules frontend purs.' },
  { name: 'import() dynamique', re: /\bimport\s*\(\s*['"`][^'"`]+['"`]\s*\)/m, code: 'FORBIDDEN_CODE', message: 'import() dynamique interdit : le runtime sandbox bundle des imports statiques.' },
  { name: 'eval()', re: /(^|[^\w.$])eval\s*\(/m, code: 'FORBIDDEN_CODE', message: 'eval() est interdit dans les projets générés.' },
  { name: 'new Function()', re: /\bnew\s+Function\s*\(/m, code: 'FORBIDDEN_CODE', message: 'new Function() est interdit dans les projets générés.' },
  { name: 'document.write', re: /\bdocument\.write\s*\(/m, code: 'FORBIDDEN_CODE', message: 'document.write() est interdit.' },
  { name: 'javascript: URL', re: /["'`]\s*javascript:/im, code: 'FORBIDDEN_CODE', message: 'Les URL javascript: sont interdites.' },
  { name: 'fetch()', re: /\bfetch\s*\(/m, code: 'NETWORK_CALL', message: 'Appel réseau fetch() interdit : un projet généré est 100 % frontend, sans backend ni API.' },
  { name: 'XMLHttpRequest', re: /\bnew\s+XMLHttpRequest\b/m, code: 'NETWORK_CALL', message: 'XMLHttpRequest est interdit dans les projets générés.' },
  { name: 'WebSocket', re: /\bnew\s+WebSocket\b/m, code: 'NETWORK_CALL', message: 'WebSocket est interdit dans les projets générés.' },
  { name: 'EventSource', re: /\bnew\s+EventSource\b/m, code: 'NETWORK_CALL', message: 'EventSource est interdit dans les projets générés.' },
  { name: 'sendBeacon', re: /\bnavigator\.sendBeacon\s*\(/m, code: 'NETWORK_CALL', message: 'navigator.sendBeacon est interdit dans les projets générés.' },
];

const SERVER_CODE = [
  { name: 'createServer', re: /\b(?:http|https|net)\.createServer\s*\(/m },
  { name: 'listen serveur', re: /\bapp\.listen\s*\(/m },
  { name: 'PrismaClient', re: /\bnew\s+PrismaClient\b/m },
  { name: 'fs', re: /\b(?:fs|node:fs)\.(?:readFile|writeFile|readdir|createReadStream|createWriteStream)Sync?\b/m },
  { name: 'child_process', re: /\bchild_process\b/m },
];

interface ImportRef {
  specifier: string;
  index: number;
  kind: 'static' | 'export';
}

function lineAt(content: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < content.length; i += 1) {
    if (content.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function dirname(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx === -1 ? '' : path.slice(0, idx);
}

function normalizePosix(path: string): string {
  const out: string[] = [];
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

function resolveRelative(fromFile: string, specifier: string, files: Record<string, string>): string | null {
  const clean = specifier.split('?')[0]?.split('#')[0] ?? specifier;
  const base = clean.startsWith('/')
    ? normalizePosix(clean.slice(1))
    : normalizePosix(`${dirname(fromFile)}/${clean}`);

  const candidates: string[] = [base];
  if (!RESOLVE_EXTENSIONS.some((ext) => base.endsWith(ext))) {
    for (const ext of RESOLVE_EXTENSIONS) candidates.push(`${base}${ext}`);
    for (const ext of RESOLVE_EXTENSIONS) candidates.push(`${base}/index${ext}`);
  }
  for (const candidate of candidates) {
    if (Object.prototype.hasOwnProperty.call(files, candidate)) return candidate;
  }
  return null;
}

function packageRoot(specifier: string): string {
  if (specifier.startsWith('@')) return specifier.split('/').slice(0, 2).join('/');
  return specifier.split('/')[0] ?? specifier;
}

function isAllowedBareSpecifier(specifier: string): boolean {
  return (ALLOWED_IMPORT_SPECIFIERS as readonly string[]).some((allowed) =>
    allowed.endsWith('/') ? specifier.startsWith(allowed) : specifier === allowed,
  );
}

function isBackendPackage(specifier: string): boolean {
  const root = packageRoot(specifier);
  return (BACKEND_PACKAGES as readonly string[]).some((pkg) =>
    pkg.endsWith('/') || pkg.endsWith(':') ? specifier.startsWith(pkg) || root === pkg : root === pkg || specifier === pkg,
  );
}

function extractImports(content: string): ImportRef[] {
  const refs: ImportRef[] = [];
  // import x from 'pkg' | import { a, b } from 'pkg' | import 'pkg' | import type { T } from 'pkg'
  const staticRe = /\bimport\s+(?:type\s+)?(?:[^'";]*?\s+from\s+)?["']([^"'\n]+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = staticRe.exec(content)) !== null) {
    const specifier = m[1];
    if (specifier) refs.push({ specifier, index: m.index, kind: 'static' });
  }
  // export { x } from 'pkg' | export * from 'pkg'
  const exportRe = /\bexport\s+(?:type\s+)?(?:\*|\{[^}]*\})\s+from\s+["']([^"'\n]+)["']/g;
  while ((m = exportRe.exec(content)) !== null) {
    const specifier = m[1];
    if (specifier) refs.push({ specifier, index: m.index, kind: 'export' });
  }
  return refs;
}

export function validateProjectFiles(
  files: Record<string, string>,
  options: ValidateProjectOptions = {},
): ValidationResult {
  const maxFiles = options.maxFiles ?? DEFAULT_LIMITS.maxFilesPerGeneration;
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_LIMITS.maxFileBytes;
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_LIMITS.maxTotalBytes;
  const maxIssues = options.maxIssues ?? 200;

  const issues: ValidationIssue[] = [];
  const dedupe = new Set<string>();
  let totalBytes = 0;

  const push = (issue: ValidationIssue): void => {
    if (issues.length >= maxIssues) return;
    const key = `${issue.code}|${issue.severity}|${issue.path ?? ''}|${issue.line ?? 0}|${issue.message}`;
    if (dedupe.has(key)) return;
    dedupe.add(key);
    issues.push(issue);
  };
  const add = (
    code: ValidationCode,
    severity: ValidationSeverity,
    message: string,
    path?: string,
    line?: number,
  ): void => push({ code, severity, message, ...(path ? { path } : {}), ...(line ? { line } : {}) });

  const entries = Object.entries(files);
  if (entries.length > maxFiles) {
    add('FILE_TOO_LARGE', 'error', `Le projet contient ${entries.length} fichiers (max ${maxFiles}).`);
  }

  /* 1) Chemins, tailles, fichiers vides ─────────────────────── */
  const validFiles: Record<string, string> = {};
  for (const [rawPath, content] of entries) {
    let path: string;
    try {
      path = sanitizeVirtualPath(rawPath);
    } catch (error) {
      add('INVALID_PATH', 'error', error instanceof Error ? error.message : 'Chemin invalide.', rawPath);
      continue;
    }
    if (typeof content !== 'string') {
      add('INVALID_PATH', 'error', 'Le contenu du fichier doit être une chaîne.', path);
      continue;
    }
    const bytes = Buffer.byteLength(content, 'utf8');
    totalBytes += bytes;
    if (bytes > maxFileBytes) {
      add('FILE_TOO_LARGE', 'error', `Fichier de ${bytes} octets (max ${maxFileBytes}).`, path);
    }
    if (content.trim().length === 0) {
      add('EMPTY_FILE', 'warning', 'Fichier vide.', path);
    }
    if (path !== rawPath) {
      add('INVALID_PATH', 'warning', `Chemin non normalisé ; utiliser "${path}".`, rawPath);
    }
    validFiles[path] = content;
  }
  if (totalBytes > maxTotalBytes) {
    add('FILE_TOO_LARGE', 'error', `Projet de ${totalBytes} octets (max ${maxTotalBytes}).`);
  }

  /* 2) package.json : dépendances & scripts ─────────────────── */
  const declaredDeps = new Set<string>();
  let hasPackageJson = false;
  const pkgRaw = validFiles['package.json'];
  if (typeof pkgRaw === 'string') {
    hasPackageJson = true;
    let pkg: unknown;
    try {
      pkg = JSON.parse(pkgRaw);
    } catch {
      add('FORBIDDEN_PACKAGE', 'error', 'package.json invalide (JSON attendu).', 'package.json', 1);
      pkg = null;
    }
    if (pkg && typeof pkg === 'object' && !Array.isArray(pkg)) {
      const record = pkg as Record<string, unknown>;
      const deps = record.dependencies;
      if (deps && typeof deps === 'object' && !Array.isArray(deps)) {
        for (const [name, version] of Object.entries(deps as Record<string, unknown>)) {
          declaredDeps.add(name);
          if (!(name in ALLOWED_DEPENDENCY_VERSIONS)) {
            add('FORBIDDEN_PACKAGE', 'error', `Dépendance non autorisée : ${name}.`, 'package.json');
            continue;
          }
          if (version !== ALLOWED_DEPENDENCY_VERSIONS[name]) {
            add(
              'PACKAGE_VERSION_MISMATCH',
              'error',
              `${name} doit être épinglé à ${ALLOWED_DEPENDENCY_VERSIONS[name]} (reçu ${String(version)}).`,
              'package.json',
            );
          }
        }
      }
      const devDeps = record.devDependencies;
      if (devDeps && typeof devDeps === 'object' && !Array.isArray(devDeps)) {
        for (const name of Object.keys(devDeps as Record<string, unknown>)) {
          if (!(name in SANDBOX_DEV_DEPENDENCIES)) {
            add('FORBIDDEN_PACKAGE', 'error', `devDependency non autorisée : ${name}.`, 'package.json');
          }
        }
      }
      const scripts = record.scripts;
      if (scripts && typeof scripts === 'object' && !Array.isArray(scripts)) {
        for (const [name, command] of Object.entries(scripts as Record<string, unknown>)) {
          if (!ALLOWED_SCRIPTS.has(name)) {
            add('FORBIDDEN_CODE', 'error', `Script package.json non autorisé : ${name}.`, 'package.json');
          } else if (typeof command !== 'string' || DANGEROUS_SCRIPT.test(command)) {
            add('FORBIDDEN_CODE', 'error', `Commande de script suspecte : ${name}.`, 'package.json');
          }
        }
      }
    } else if (pkg !== null) {
      add('FORBIDDEN_PACKAGE', 'error', 'package.json doit contenir un objet JSON.', 'package.json');
    }
  }

  /* 3) Analyse des fichiers de code ─────────────────────────── */
  const codeFiles: Array<[string, string]> = [];
  for (const [path, content] of Object.entries(validFiles)) {
    const lower = path.toLowerCase();
    if (lower === 'package.json' || lower === 'README.md') continue;

    const isCode = CODE_EXTENSIONS.some((ext) => lower.endsWith(ext));
    const isConfig = ['vite.config.ts', 'tailwind.config.ts', 'tailwind.config.js', 'postcss.config.js'].includes(path);
    const isMarkup = lower.endsWith('.tsx') || lower.endsWith('.jsx') || lower.endsWith('.html');

    // Secrets : scannés dans TOUS les fichiers texte (y compris .md, .css, .html).
    for (const { name, re } of SECRET_PATTERNS) {
      re.lastIndex = 0;
      const m = re.exec(content);
      if (m) {
        add('SECRET_DETECTED', 'error', `Secret ou accès sensible détecté (${name}).`, path, lineAt(content, m.index ?? 0));
      }
    }

    if (!isCode && !lower.endsWith('.css') && !lower.endsWith('.html')) continue;

    for (const rule of FORBIDDEN_CODE) {
      rule.re.lastIndex = 0;
      const m = rule.re.exec(content);
      if (m) add(rule.code, 'error', rule.message, path, lineAt(content, m.index ?? 0));
    }
    for (const rule of SERVER_CODE) {
      rule.re.lastIndex = 0;
      const m = rule.re.exec(content);
      if (m) add('FORBIDDEN_CODE', 'error', `Logique serveur interdite (${rule.name}).`, path, lineAt(content, m.index ?? 0));
    }

    if (isCode && !isConfig) codeFiles.push([path, content]);

    /* 3a) Imports : allowlist, backend, résolution locale ──── */
    if (isCode && !isConfig) {
      for (const ref of extractImports(content)) {
        const line = lineAt(content, ref.index);
        const spec = ref.specifier;
        if (spec.startsWith('.') || spec.startsWith('/')) {
          const resolved = resolveRelative(path, spec, validFiles);
          if (!resolved) {
            add('MISSING_LOCAL_IMPORT', 'error', `Import local introuvable : "${spec}".`, path, line);
          }
          continue;
        }
        if (isBackendPackage(spec)) {
          add('FORBIDDEN_IMPORT', 'error', `Import backend/serveur interdit : "${spec}".`, path, line);
          continue;
        }
        if (!isAllowedBareSpecifier(spec)) {
          add(
            'FORBIDDEN_IMPORT',
            'error',
            `Package non allowlisté : "${spec}". Autorisés : react, react-dom, three, @react-three/fiber, @react-three/drei, gsap, framer-motion, clsx.`,
            path,
            line,
          );
          continue;
        }
        const root = packageRoot(spec);
        if (hasPackageJson && root !== 'react-dom' && !declaredDeps.has(root)) {
          add('MISSING_DEPENDENCY', 'error', `"${root}" est importé mais absent de package.json.`, path, line);
        } else if (hasPackageJson && root === 'react-dom' && !declaredDeps.has('react-dom')) {
          add('MISSING_DEPENDENCY', 'error', '"react-dom" est importé mais absent de package.json.', path, line);
        }
      }
    }

    /* 3b) Assets : src/href JSX & HTML, chemins publics ─────── */
    if (isMarkup) {
      const attrRe = /\b(src|href)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let m: RegExpExecArray | null;
      while ((m = attrRe.exec(content)) !== null) {
        const attr = m[1];
        const value = (m[2] ?? m[3] ?? '').trim();
        if (!value || value.startsWith('#') || value.startsWith('data:') || value.startsWith('blob:')) continue;
        if (/^(mailto:|tel:)/i.test(value)) continue;
        const line = lineAt(content, m.index);
        if (/^https?:\/\//i.test(value)) {
          add('EXTERNAL_ASSET', 'error', `Asset externe interdit (${attr}="${value}") : utilise des ressources locales ou procédurales.`, path, line);
          continue;
        }
        if (value.startsWith('{{') || value.startsWith('${') || value.includes('${')) continue;

        const clean = value.split('#')[0]?.split('?')[0] ?? value;
        const looksLikeRoute = attr === 'href' && !/\.[a-z0-9]{2,5}$/i.test(clean) && !/^\/(?:models|assets|textures|images)\//.test(clean);
        if (looksLikeRoute) continue;

        let target: string | null = null;
        if (clean.startsWith('/src/')) {
          target = clean.slice(1);
        } else if (clean.startsWith('/')) {
          target = `public/${clean.slice(1)}`;
        } else {
          target = normalizePosix(`${dirname(path)}/${clean}`);
        }
        const exists =
          Object.prototype.hasOwnProperty.call(validFiles, target) ||
          (clean.endsWith('/') && Object.keys(validFiles).some((p) => p.startsWith(`${target}/`)));
        if (!exists) {
          add(
            'MISSING_PUBLIC_ASSET',
            'error',
            `Asset introuvable : "${value}" (attendu dans ${target.startsWith('public/') ? target : `public/${target.replace(/^public\//, '')}`}).`,
            path,
            line,
          );
        }
      }
    }

    /* 3c) Chemins publics référencés en chaîne (loaders Three, etc.) */
    if (isCode && !isConfig) {
      const publicRefRe = /["'`](\/(?:models|assets|textures|images)\/[^"'`\s)]+)["'`]/g;
      let m: RegExpExecArray | null;
      while ((m = publicRefRe.exec(content)) !== null) {
        const raw = m[1];
        if (!raw) continue;
        const clean = raw.split('?')[0]?.split('#')[0] ?? raw;
        const target = `public/${clean.slice(1)}`;
        if (!Object.prototype.hasOwnProperty.call(validFiles, target)) {
          add(
            'MISSING_PUBLIC_ASSET',
            'error',
            `Asset public introuvable : "${raw}". Dépose le fichier dans public${clean} avant de l'utiliser.`,
            path,
            lineAt(content, m.index),
          );
        }
      }
    }
  }

  /* 4) CSS : url(...) et @import ────────────────────────────── */
  for (const [path, content] of Object.entries(validFiles)) {
    if (!path.toLowerCase().endsWith('.css')) continue;

    const urlRe = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]+))\s*\)/gi;
    let m: RegExpExecArray | null;
    while ((m = urlRe.exec(content)) !== null) {
      const value = (m[1] ?? m[2] ?? m[3] ?? '').trim();
      if (!value || value.startsWith('data:') || value.startsWith('blob:') || value.startsWith('#')) continue;
      const line = lineAt(content, m.index);
      if (/^https?:\/\//i.test(value)) {
        add('EXTERNAL_ASSET', 'error', `URL externe interdite dans CSS : "${value}".`, path, line);
        continue;
      }
      const clean = value.split('?')[0]?.split('#')[0] ?? value;
      const target = clean.startsWith('/')
        ? `public/${normalizePosix(clean.slice(1))}`
        : normalizePosix(`${dirname(path)}/${clean}`);
      if (!Object.prototype.hasOwnProperty.call(validFiles, target)) {
        add('MISSING_PUBLIC_ASSET', 'error', `Asset CSS introuvable : "${value}" (attendu ${target}).`, path, line);
      }
    }

    const importRe = /@import\s+(?:url\(\s*)?["']([^"']+)["']/gi;
    while ((m = importRe.exec(content)) !== null) {
      const value = m[1] ?? '';
      if (!value || value.startsWith('http') || value.startsWith('data:')) continue;
      const target = value.startsWith('/')
        ? `public/${normalizePosix(value.slice(1))}`
        : normalizePosix(`${dirname(path)}/${value}`);
      if (!Object.prototype.hasOwnProperty.call(validFiles, target)) {
        add('CSS_IMPORT_MISSING', 'error', `@import CSS introuvable : "${value}".`, path, lineAt(content, m.index));
      }
    }
  }

  /* 5) Entrée de l'application ──────────────────────────────── */
  const appEntry = validFiles['src/App.tsx'];
  if (typeof appEntry !== 'string') {
    add('MISSING_ENTRY', 'error', 'Le point d’entrée src/App.tsx est requis.', 'src/App.tsx');
  } else if (!/\bexport\s+default\b/.test(appEntry)) {
    add('MISSING_ENTRY', 'error', 'src/App.tsx doit exporter un composant par défaut (export default).', 'src/App.tsx');
  }

  const ok = !issues.some((issue) => issue.severity === 'error');
  return {
    ok,
    issues,
    stats: { files: entries.length, bytes: totalBytes },
  };
}

/** Utilitaire : vérifie qu'un chemin est autorisé sans lever d'exception. */
export function isAllowedProjectPath(path: string): boolean {
  try {
    const normalized = sanitizeVirtualPath(path);
    if (!ALLOWED_FILE_EXTENSIONS.some((ext) => normalized.toLowerCase().endsWith(ext))) return false;
    const first = normalized.split('/')[0]?.toLowerCase() ?? '';
    if ((FORBIDDEN_PATH_SEGMENTS as readonly string[]).includes(first)) return false;
    return true;
  } catch {
    return false;
  }
}
