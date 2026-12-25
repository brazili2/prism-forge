import type {
  AuthResponse,
  GenerationMode,
  PresignAssetRequest,
  PresignAssetResponse,
  ProjectAssetDto,
  ProjectDetail,
  ProjectSummary,
  UserDto,
} from '@prism-forge/shared-types';

/* ─────────────────────────────────────────────────────────────
 * Client HTTP du Builder. Toutes les requêtes sont same-origin
 * (/api en dev via rewrite Next, /api en prod via Nginx) et
 * s'appuient sur les cookies httpOnly posés par l'API.
 * ───────────────────────────────────────────────────────────── */

export const API_BASE = (process.env.NEXT_PUBLIC_API_BASE ?? '/api').replace(/\/+$/, '');
export const SANDBOX_URL = process.env.NEXT_PUBLIC_SANDBOX_URL ?? '/sandbox/runtime.html';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(message: string, status: number, code = 'INTERNAL_ERROR', details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let refreshInFlight: Promise<boolean> | null = null;

async function performRefresh(): Promise<boolean> {
  try {
    const response = await fetch(`${API_BASE}/v1/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    return response.ok;
  } catch {
    return false;
  }
}

/** Rafraîchit la session une seule fois pour tous les appels concurrents. */
export function refreshSession(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = performRefresh().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

function redirectToLogin(): void {
  if (typeof window === 'undefined') return;
  if (window.location.pathname === '/login' || window.location.pathname === '/register') return;
  const next = encodeURIComponent(window.location.pathname + window.location.search);
  window.location.assign(`/login?next=${next}`);
}

interface FetchOptions {
  /** Ne pas tenter de refresh sur 401 (endpoints auth). */
  skipRefresh?: boolean;
  /** Ne pas rediriger vers /login après un 401 définitif. */
  noRedirect?: boolean;
}

export async function apiFetch<T>(path: string, init: RequestInit = {}, options: FetchOptions = {}): Promise<T> {
  const url = path.startsWith('http') ? path : `${API_BASE}${path}`;
  const headers = new Headers(init.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  if (init.body && !(typeof FormData !== 'undefined' && init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const doRequest = (): Promise<Response> =>
    fetch(url, { ...init, headers, credentials: 'include', cache: 'no-store' });

  let response = await doRequest();

  if (response.status === 401 && !options.skipRefresh && !path.startsWith('/v1/auth/')) {
    const ok = await refreshSession();
    if (ok) response = await doRequest();
  }

  if (response.status === 204) return undefined as T;

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const errorEnvelope = (payload as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
    const message = errorEnvelope?.message ?? `Erreur HTTP ${response.status}`;
    const code = errorEnvelope?.code ?? `HTTP_${response.status}`;
    if (response.status === 401 && !path.startsWith('/v1/auth/') && !options.noRedirect && typeof window !== 'undefined') {
      // Session définitivement invalide après tentative de refresh : retour à la connexion.
      redirectToLogin();
    }
    throw new ApiError(message, response.status, code, errorEnvelope?.details);
  }

  return payload as T;
}

/* ── Auth ──────────────────────────────────────────────────── */

export const authApi = {
  register(input: { email: string; password: string; name?: string }): Promise<AuthResponse> {
    return apiFetch<AuthResponse>(
      '/v1/auth/register',
      { method: 'POST', body: JSON.stringify(input) },
      { skipRefresh: true, noRedirect: true },
    );
  },
  login(input: { email: string; password: string }): Promise<AuthResponse> {
    return apiFetch<AuthResponse>(
      '/v1/auth/login',
      { method: 'POST', body: JSON.stringify(input) },
      { skipRefresh: true, noRedirect: true },
    );
  },
  logout(): Promise<void> {
    return apiFetch<void>('/v1/auth/logout', { method: 'POST' }, { skipRefresh: true, noRedirect: true });
  },
  me(): Promise<{ user: UserDto }> {
    return apiFetch<{ user: UserDto }>('/v1/auth/me');
  },
};

/* ── Projets ───────────────────────────────────────────────── */

export const projectsApi = {
  list(): Promise<{ projects: ProjectSummary[] }> {
    return apiFetch<{ projects: ProjectSummary[] }>('/v1/projects');
  },
  get(id: string): Promise<{ project: ProjectDetail; assets: ProjectAssetDto[] }> {
    return apiFetch<{ project: ProjectDetail; assets: ProjectAssetDto[] }>(`/v1/projects/${encodeURIComponent(id)}`);
  },
  create(input: {
    title?: string;
    mode: GenerationMode;
    files?: Record<string, string>;
  }): Promise<{ project: ProjectDetail }> {
    return apiFetch<{ project: ProjectDetail }>('/v1/projects', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  update(
    id: string,
    input: { title?: string; mode?: GenerationMode; files?: Record<string, string> },
  ): Promise<{ project: ProjectDetail }> {
    return apiFetch<{ project: ProjectDetail }>(`/v1/projects/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },
  remove(id: string): Promise<void> {
    return apiFetch<void>(`/v1/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },
  presignAsset(projectId: string, input: PresignAssetRequest): Promise<PresignAssetResponse> {
    return apiFetch<PresignAssetResponse>(`/v1/projects/${encodeURIComponent(projectId)}/assets/presign`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  listAssets(projectId: string): Promise<{ assets: ProjectAssetDto[] }> {
    return apiFetch<{ assets: ProjectAssetDto[] }>(`/v1/projects/${encodeURIComponent(projectId)}/assets`);
  },
  removeAsset(projectId: string, assetId: string): Promise<void> {
    return apiFetch<void>(
      `/v1/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(assetId)}`,
      { method: 'DELETE' },
    );
  },
};

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Une erreur inattendue est survenue.';
}
