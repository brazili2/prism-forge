'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { GenerateRequest, GenerationMode, GenerationSseEvent } from '@prism-forge/shared-types';
import { API_BASE, refreshSession } from '@/lib/api';
import { SseParser, parseSseJson, type SseMessage } from '@/lib/sse';
import { useBuilderStore, type BuilderError } from '@/stores/builder.store';

/* ─────────────────────────────────────────────────────────────
 * useAiStream.ts
 * Consomme le flux SSE de POST /v1/generate/stream (fetch + ReadableStream,
 * car EventSource ne permet ni POST ni corps JSON ni annulation fine).
 *
 *  - parsing incrémental : SseParser + TextDecoder(stream) gèrent les
 *    chunks coupés au milieu d'un événement, d'un JSON ou d'un caractère ;
 *  - chaque événement met à jour les fichiers virtuels en direct dans
 *    le store Zustand (file_start → file_delta* → file_end → done) ;
 *  - annulation : AbortController → rollback du snapshot côté store ;
 *  - 401 : un seul refresh de session puis rejeu de la requête ;
 *  - erreurs : événement SSE `error`, erreur HTTP ou flux interrompu.
 * ───────────────────────────────────────────────────────────── */

export interface StartGenerationInput {
  prompt: string;
  mode?: GenerationMode;
  projectId?: string | null;
  files?: Record<string, string>;
  title?: string;
  focusPaths?: string[];
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
}

export interface UseAiStreamResult {
  start: (input: StartGenerationInput) => Promise<void>;
  cancel: () => void;
  isStreaming: boolean;
  status: ReturnType<typeof useBuilderStore.getState>['status'];
  statusMessage: string;
  error: BuilderError | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asGenerationEvent(value: unknown): GenerationSseEvent | null {
  if (!isRecord(value) || typeof value.type !== 'string') return null;
  return value as unknown as GenerationSseEvent;
}

function mapHttpError(status: number, payload: unknown): BuilderError {
  const envelope = isRecord(payload) && isRecord(payload.error) ? payload.error : null;
  const serverCode = typeof envelope?.code === 'string' ? envelope.code : null;
  const serverMessage = typeof envelope?.message === 'string' ? envelope.message : null;
  const fallbackCode =
    status === 401
      ? 'UNAUTHENTICATED'
      : status === 429
        ? 'RATE_LIMITED'
        : status === 400 || status === 404 || status === 409 || status === 413
          ? 'INVALID_INPUT'
          : 'PROVIDER_ERROR';
  const fallbackMessage =
    status === 401
      ? 'Session expirée. Reconnectez-vous pour continuer.'
      : status === 429
        ? 'Trop de générations en peu de temps. Réessayez dans une minute.'
        : `Le serveur a refusé la génération (HTTP ${status}).`;
  return {
    code: serverCode ?? fallbackCode,
    message: serverMessage ?? fallbackMessage,
    retryable: status === 429 || status >= 500,
  };
}

export function useAiStream(): UseAiStreamResult {
  const abortRef = useRef<AbortController | null>(null);
  const status = useBuilderStore((state) => state.status);
  const statusMessage = useBuilderStore((state) => state.statusMessage);
  const error = useBuilderStore((state) => state.error);

  const cancel = useCallback(() => {
    const controller = abortRef.current;
    if (controller) {
      abortRef.current = null;
      controller.abort();
    }
  }, []);

  const start = useCallback(async (input: StartGenerationInput): Promise<void> => {
    const store = useBuilderStore.getState();
    if (store.status === 'streaming') {
      // Une seule génération à la fois : on ignore les doubles soumissions.
      return;
    }

    const prompt = input.prompt.trim();
    if (prompt.length < 3) {
      store.failGeneration({
        code: 'INVALID_INPUT',
        message: 'Décrivez votre demande en quelques mots (3 caractères minimum).',
        retryable: true,
      });
      return;
    }

    const mode = input.mode ?? store.mode;
    const files = input.files ?? store.files;
    store.beginGeneration({ mode });

    const controller = new AbortController();
    abortRef.current = controller;

    const payload: GenerateRequest = {
      prompt,
      mode,
      ...(input.projectId ? { projectId: input.projectId } : {}),
      ...(Object.keys(files).length > 0 ? { files } : {}),
      ...(input.title ? { title: input.title } : {}),
      ...(input.focusPaths?.length ? { focusPaths: input.focusPaths } : {}),
      ...(input.history?.length ? { history: input.history.slice(-24) } : {}),
    };

    const requestInit: RequestInit = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(payload),
      credentials: 'include',
      cache: 'no-store',
      signal: controller.signal,
    };

    const url = `${API_BASE}/v1/generate/stream`;

    try {
      let response = await fetch(url, requestInit);

      // Access token expiré (15 min) : un seul refresh transparent puis rejeu.
      if (response.status === 401 && !controller.signal.aborted) {
        const refreshed = await refreshSession();
        if (refreshed && !controller.signal.aborted) {
          response = await fetch(url, requestInit);
        }
      }

      if (controller.signal.aborted) {
        useBuilderStore.getState().cancelGeneration();
        return;
      }

      if (!response.ok) {
        let errorPayload: unknown = null;
        try {
          errorPayload = await response.json();
        } catch {
          errorPayload = null;
        }
        const mapped = mapHttpError(response.status, errorPayload);
        if ((mapped.code === 'INVALID_API_KEY' || mapped.code === 'QUOTA_EXCEEDED') && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('prism:quota-error', { detail: { code: mapped.code } }));
        }
        useBuilderStore.getState().failGeneration(mapped);
        if (response.status === 401 && typeof window !== 'undefined') {
          const next = encodeURIComponent(window.location.pathname + window.location.search);
          window.location.assign(`/login?next=${next}`);
        }
        return;
      }

      if (!response.body) {
        useBuilderStore.getState().failGeneration({
          code: 'PROVIDER_ERROR',
          message: 'Le navigateur ne supporte pas la lecture des flux de réponse.',
          retryable: false,
        });
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      const parser = new SseParser();
      let terminal = false;

      const dispatch = (messages: SseMessage[]): void => {
        for (const message of messages) {
          if (terminal) return;
          const event = asGenerationEvent(parseSseJson<unknown>(message));
          if (!event) {
            useBuilderStore.getState().addLog('warn', 'Événement SSE illisible ignoré.');
            continue;
          }
          // Le champ `event:` et `data.type` doivent coïncider (durcissement protocole).
          if (message.event && message.event !== event.type) {
            useBuilderStore.getState().addLog('warn', `Événement SSE incohérent ignoré (${message.event} ≠ ${event.type}).`);
            continue;
          }
          useBuilderStore.getState().applyGenerationEvent(event);
          if (event.type === 'error' && (event.code === 'INVALID_API_KEY' || event.code === 'QUOTA_EXCEEDED')) {
            window.dispatchEvent(new CustomEvent('prism:quota-error', { detail: { code: event.code } }));
          }
          if (event.type === 'done' || event.type === 'error') terminal = true;
        }
      };

      while (!terminal) {
        const { value, done } = await reader.read();
        if (done) {
          const tail = decoder.decode();
          if (tail.length > 0) dispatch(parser.feed(tail));
          if (!terminal) dispatch(parser.end());
          break;
        }
        dispatch(parser.feed(decoder.decode(value, { stream: true })));
      }

      if (terminal) {
        // Le serveur a émis l'événement terminal ; on libère le reader sans attendre la fin TCP.
        await reader.cancel().catch(() => undefined);
      }

      if (!terminal && !controller.signal.aborted) {
        useBuilderStore.getState().failGeneration({
          code: 'PROVIDER_ERROR',
          message: 'Le flux de génération s’est interrompu avant la fin. Relancez la génération.',
          retryable: true,
        });
      }
    } catch (caught) {
      if (controller.signal.aborted) {
        useBuilderStore.getState().cancelGeneration();
        return;
      }
      useBuilderStore.getState().failGeneration({
        code: 'INTERNAL_ERROR',
        message:
          caught instanceof Error && caught.message
            ? `Erreur réseau pendant la génération : ${caught.message}`
            : 'Erreur réseau inattendue pendant la génération.',
        retryable: true,
      });
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, []);

  // Annulation automatique au démontage du composant (navigation hors du Builder).
  useEffect(
    () => () => {
      const controller = abortRef.current;
      abortRef.current = null;
      controller?.abort();
    },
    [],
  );

  return {
    start,
    cancel,
    isStreaming: status === 'streaming',
    status,
    statusMessage,
    error,
  };
}
