import { NextResponse, type NextRequest } from 'next/server';

/**
 * Middleware Edge :
 *  1. Garde de routes (présence d'un cookie de session pf_refresh / pf_access).
 *     La validation cryptographique reste faite par l'API Fastify.
 *  2. En-têtes de sécurité des pages de l'application, dont la CSP.
 *
 * La CSP n'est PAS appliquée à /sandbox/* ni à /monaco/* :
 *  - le runtime sandbox porte sa propre meta CSP (esm.sh, cdn.jsdelivr.net,
 *    cdn.tailwindcss.com et connexions locales de preview) et doit être encadré
 *    same-origin ;
 *  - Monaco est servi same-origin (/monaco/vs) et n'a besoin d'aucune origine
 *    tierce.
 */
const PROTECTED_PREFIXES = ['/dashboard', '/builder'];
const AUTH_PAGES = new Set(['/login', '/register']);

function safeNext(value: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return '/dashboard';
  return value;
}

function buildCsp(): string {
  const isDev = process.env.NODE_ENV !== 'production';
  return [
    "default-src 'self'",
    // Next injecte des scripts inline (bootstrap RSC) : 'unsafe-inline' requis sans nonce.
    // 'unsafe-eval' n'est ajouté qu'en développement (webpack HMR / React Refresh).
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
    // Monaco est auto-hébergé dans /monaco/vs ; cette directive couvre explicitement les scripts externes.
    "script-src-elem 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    // Le client utilise /api (proxy same-origin), mais autorise aussi l'API locale directe et son WS en dev.
    "connect-src 'self' http://localhost:3000 ws://localhost:3000 http://localhost:4000 ws://localhost:4000",
    "worker-src 'self' blob:",
    "frame-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

function harden(response: NextResponse): NextResponse {
  response.headers.set('Content-Security-Policy', buildCsp());
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  return response;
}

export function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const hasSession = Boolean(request.cookies.get('pf_refresh')?.value || request.cookies.get('pf_access')?.value);

  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

  if (isProtected && !hasSession) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.search = `next=${encodeURIComponent(pathname + search)}`;
    return harden(NextResponse.redirect(url));
  }

  if (AUTH_PAGES.has(pathname) && hasSession) {
    const url = request.nextUrl.clone();
    url.pathname = safeNext(request.nextUrl.searchParams.get('next'));
    url.search = '';
    return harden(NextResponse.redirect(url));
  }

  return harden(NextResponse.next());
}

export const config = {
  // Tout sauf l'API (routée vers Fastify), les assets Next, le sandbox et Monaco.
  matcher: ['/((?!api|_next/static|_next/image|sandbox|monaco|favicon.ico).*)'],
};
