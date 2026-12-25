import { createHash, randomBytes } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppEnv } from '../config/env';

export const ACCESS_COOKIE = 'pf_access';
export const REFRESH_COOKIE = 'pf_refresh';
/**
 * Cookie refresh sur "/" pour que le middleware Next puisse détecter une
 * session vivante (il ne voit que les cookies du chemin demandé). La
 * protection CSRF repose sur SameSite=Lax + JSON same-origin, pas sur le path.
 */
export const REFRESH_COOKIE_PATH = '/';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  type: 'access';
}

export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function generateRefreshToken(): { token: string; tokenHash: string } {
  const token = randomBytes(48).toString('base64url');
  return { token, tokenHash: hashRefreshToken(token) };
}

export function refreshExpiry(env: AppEnv): Date {
  return new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000);
}

/** Convertit "15m", "1h", "900" en secondes (pour expiresIn côté client). */
export function parseDurationSeconds(value: string, fallback = 900): number {
  const match = /^(\d+)\s*([smhd]?)$/i.exec(value.trim());
  if (!match) return fallback;
  const amount = Number(match[1]);
  const unit = (match[2] ?? 's').toLowerCase();
  const factor = unit === 'd' ? 86_400 : unit === 'h' ? 3_600 : unit === 'm' ? 60 : 1;
  return Number.isFinite(amount) && amount > 0 ? amount * factor : fallback;
}

function cookieBase(env: AppEnv): {
  httpOnly: true;
  secure: boolean;
  sameSite: 'lax';
  domain?: string;
} {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax',
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  };
}

export function setAuthCookies(
  reply: FastifyReply,
  env: AppEnv,
  tokens: { accessToken: string; refreshToken: string },
): void {
  const base = cookieBase(env);
  const accessMaxAge = parseDurationSeconds(env.JWT_ACCESS_TTL, 900);
  reply.setCookie(ACCESS_COOKIE, tokens.accessToken, {
    ...base,
    path: '/',
    maxAge: accessMaxAge,
  });
  reply.setCookie(REFRESH_COOKIE, tokens.refreshToken, {
    ...base,
    path: REFRESH_COOKIE_PATH,
    maxAge: env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60,
  });
}

export function clearAuthCookies(reply: FastifyReply, env: AppEnv): void {
  const base = cookieBase(env);
  reply.clearCookie(ACCESS_COOKIE, { ...base, path: '/' });
  reply.clearCookie(REFRESH_COOKIE, { ...base, path: REFRESH_COOKIE_PATH });
}

/** Extrait l'access token du cookie (prioritaire, same-origin) ou du header Bearer. */
export function extractAccessToken(request: FastifyRequest): string | null {
  const cookieToken = request.cookies?.[ACCESS_COOKIE];
  if (typeof cookieToken === 'string' && cookieToken.length > 0) return cookieToken;
  const header = request.headers.authorization;
  if (typeof header === 'string' && header.toLowerCase().startsWith('bearer ')) {
    const token = header.slice(7).trim();
    return token.length > 0 ? token : null;
  }
  return null;
}

/** Key generator rate-limit : identifie l'utilisateur via JWT même avant preHandler. */
export function rateLimitKey(request: FastifyRequest): string {
  const token = extractAccessToken(request);
  if (token) {
    try {
      const payload = request.server.jwt.verify<AccessTokenPayload>(token);
      if (payload?.sub) return `user:${payload.sub}`;
    } catch {
      // Token invalide/expiré : on retombe sur l'IP (le preHandler renverra 401).
    }
  }
  return `ip:${request.ip}`;
}

export function publicUser(user: { id: string; email: string; name: string | null; createdAt: Date }): {
  id: string;
  email: string;
  name: string | null;
  createdAt: string;
} {
  return { id: user.id, email: user.email, name: user.name, createdAt: user.createdAt.toISOString() };
}
