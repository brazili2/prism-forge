#!/usr/bin/env node
/**
 * Contrôle de la CSP et des en-têtes de sécurité sur un build de production.
 *
 *   pnpm --filter @prism-forge/web build
 *   node scripts/check-csp.mjs
 *
 * Le script démarre le serveur de production sur un port local isolé :
 *   • build standalone (CI, Linux) → node apps/web/.next/standalone/apps/web/server.js
 *     (public/ et .next/static doivent être copiés à côté, comme dans l'image Docker)
 *   • build local sans standalone (NEXT_STANDALONE=0) → next start
 *
 * Vérifie :
 *   1. /login         : CSP stricte (pas d'unsafe-eval), X-Frame-Options DENY, nosniff
 *   2. /sandbox/*     : encadrable same-origin, pas de CSP de page, meta CSP limitée au preview
 *   3. /monaco/vs/*   : servi same-origin avec cache long (CSP script-src 'self' respectée)
 *   4. /dashboard     : redirection /login sans session, CSP présente sur la redirection
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const web = path.join(root, 'apps', 'web');
const port = Number(process.env.CSP_CHECK_PORT ?? 3417);
const base = `http://127.0.0.1:${port}`;

const standaloneServer = path.join(web, '.next', 'standalone', 'apps', 'web', 'server.js');
const useStandalone = existsSync(standaloneServer);

const child = useStandalone
  ? spawn(process.execPath, [standaloneServer], {
      cwd: web,
      env: { ...process.env, NODE_ENV: 'production', PORT: String(port), HOSTNAME: '127.0.0.1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  : spawn(
      process.execPath,
      [path.join(web, 'node_modules', 'next', 'dist', 'bin', 'next'), 'start', '-p', String(port), '-H', '127.0.0.1'],
      { cwd: web, env: { ...process.env, NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] },
    );

let serverLogs = '';
child.stdout.on('data', (chunk) => {
  serverLogs += chunk.toString();
});
child.stderr.on('data', (chunk) => {
  serverLogs += chunk.toString();
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForServer() {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) return false;
    try {
      const res = await fetch(`${base}/login`, { redirect: 'manual' });
      if (res.status === 200) return true;
    } catch {
      // serveur pas encore prêt
    }
    await sleep(400);
  }
  return false;
}

const failures = [];
function check(label, condition, detail = '') {
  console.log(`[csp] ${condition ? 'OK ' : 'KO '} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!condition) failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
}

try {
  const ready = await waitForServer();
  if (!ready) {
    console.error('[csp] Le serveur Next n’a pas démarré à temps.');
    console.error(serverLogs.slice(-2000));
    process.exitCode = 1;
  } else {
    console.log(
      `[csp] Mode : ${useStandalone ? 'standalone (.next/standalone/apps/web/server.js)' : 'next start (build local sans standalone)'}`,
    );

    /* 1. Page publique : CSP stricte */
    const login = await fetch(`${base}/login`, { redirect: 'manual' });
    await login.text();
    const cspPage = login.headers.get('content-security-policy') ?? '';
    check('/login répond 200', login.status === 200, `status=${login.status}`);
    check("CSP page : default-src 'self'", cspPage.includes("default-src 'self'"));
    check(
      "CSP page : script-src 'self' 'unsafe-inline' sans unsafe-eval",
      cspPage.includes("script-src 'self' 'unsafe-inline'") && !cspPage.includes("'unsafe-eval'"),
      cspPage,
    );
    check(
      "CSP page : object-src 'none' et frame-ancestors 'none'",
      cspPage.includes("object-src 'none'") && cspPage.includes("frame-ancestors 'none'"),
    );
    check(
      'CSP page : API locale et Monaco autorisés',
      cspPage.includes(
        "connect-src 'self' http://localhost:3000 ws://localhost:3000 http://localhost:4000 ws://localhost:4000",
      ) &&
        cspPage.includes("script-src-elem 'self' 'unsafe-inline'") &&
        cspPage.includes("worker-src 'self' blob:") &&
        cspPage.includes("style-src 'self' 'unsafe-inline'") &&
        cspPage.includes("img-src 'self' data: blob:"),
      cspPage,
    );
    check('/login : X-Frame-Options DENY', login.headers.get('x-frame-options') === 'DENY');
    check('/login : X-Content-Type-Options nosniff', login.headers.get('x-content-type-options') === 'nosniff');
    check('/login : Referrer-Policy', login.headers.get('referrer-policy') === 'strict-origin-when-cross-origin');

    /* 2. Sandbox : iframe same-origin + CSP propre au runtime */
    const sandbox = await fetch(`${base}/sandbox/runtime.html`, { redirect: 'manual' });
    const sandboxBody = await sandbox.text();
    check('/sandbox/runtime.html répond 200', sandbox.status === 200, `status=${sandbox.status}`);
    check('sandbox : X-Frame-Options SAMEORIGIN', sandbox.headers.get('x-frame-options') === 'SAMEORIGIN');
    check(
      'sandbox : aucune CSP de page héritée',
      sandbox.headers.get('content-security-policy') === null,
      String(sandbox.headers.get('content-security-policy')),
    );
    check(
      'sandbox : CSP autorise les connexions du preview',
      /connect-src[^;]*http:\/\/localhost:3000[^;]*ws:\/\/localhost:3000[^;]*http:\/\/localhost:4000[^;]*https:\/\/esm\.sh[^;]*https:\/\/cdn\.jsdelivr\.net[^;]*https:\/\/cdn\.tailwindcss\.com/.test(
        sandboxBody,
      ),
    );
    check('sandbox : meta CSP autorise esm.sh', /script-src[^"]*https:\/\/esm\.sh/.test(sandboxBody));
    check('sandbox : Cache-Control no-store', (sandbox.headers.get('cache-control') ?? '').includes('no-store'));

    /* 3. Monaco : auto-hébergé same-origin */
    const monaco = await fetch(`${base}/monaco/vs/loader.js`, { redirect: 'manual' });
    check(
      '/monaco/vs/loader.js servi same-origin',
      monaco.status === 200 && (monaco.headers.get('content-type') ?? '').includes('javascript'),
      `status=${monaco.status} content-type=${monaco.headers.get('content-type')}`,
    );
    check(
      'Monaco : cache long (max-age=86400)',
      (monaco.headers.get('cache-control') ?? '').includes('max-age=86400'),
      String(monaco.headers.get('cache-control')),
    );

    /* 4. Route protégée sans session */
    const dashboard = await fetch(`${base}/dashboard`, { redirect: 'manual' });
    await dashboard.text();
    const location = dashboard.headers.get('location') ?? '';
    let redirectOk = false;
    try {
      const target = new URL(location, base);
      redirectOk = target.pathname === '/login' && target.searchParams.get('next') === '/dashboard';
    } catch {
      redirectOk = false;
    }
    check(
      '/dashboard sans session → redirection /login?next=/dashboard',
      dashboard.status === 307 && redirectOk,
      `status=${dashboard.status} location=${location}`,
    );
    check(
      'redirection protégée : CSP présente',
      (dashboard.headers.get('content-security-policy') ?? '').includes("default-src 'self'"),
    );
  }
} finally {
  if (child.exitCode === null) child.kill();
}

if (failures.length > 0) {
  console.error(`[csp] ${failures.length} contrôle(s) en échec :\n  - ${failures.join('\n  - ')}`);
  process.exitCode = 1;
} else {
  console.log('[csp] CSP, en-têtes de sécurité et garde de routes conformes.');
}
