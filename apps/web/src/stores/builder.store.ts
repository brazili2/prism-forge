'use client';

import { create } from 'zustand';
import {
  ALLOWED_FILE_EXTENSIONS,
  createStarterFiles,
  type GenerationMode,
  type GenerationSseEvent,
  type ProjectDetail,
  type ValidationIssue,
  type ValidationResult,
} from '@prism-forge/shared-types';

/* ─────────────────────────────────────────────────────────────
 * builder.store.ts — état du Builder (Zustand, client uniquement)
 * Le stream SSE met à jour `files` en direct ; un snapshot permet
 * de rollback proprement en cas d'annulation ou d'erreur en cours
 * de fichier.
 * ───────────────────────────────────────────────────────────── */

export type BuilderStatus = 'idle' | 'streaming' | 'done' | 'error' | 'cancelled';
export type BuilderDevice = 'desktop' | 'tablet' | 'mobile';
export type LogLevel = 'log' | 'info' | 'warn' | 'error' | 'debug' | 'system';
export type WebglStatus = 'unknown' | 'ok' | 'context-lost' | 'unavailable';

export interface BuilderError {
  code: string;
  message: string;
  retryable: boolean;
  statusCode?: number;
  requestId?: string;
}

export interface ConsoleLogEntry {
  id: string;
  level: LogLevel;
  text: string;
  timestamp: number;
}

export interface BuilderState {
  projectId: string | null;
  title: string;
  mode: GenerationMode;
  /** Délègue la génération du panneau gauche à Agent Continue (activé par défaut). */
  useAgentContinue: boolean;

  files: Record<string, string>;
  selectedPath: string | null;
  dirty: boolean;

  status: BuilderStatus;
  statusMessage: string;
  generationId: string | null;
  streamingPaths: string[];
  modifiedPaths: string[];
  validation: ValidationResult | null;
  error: BuilderError | null;

  /** Snapshot pré-génération pour rollback (non persisté). */
  generationSnapshot: Record<string, string> | null;
  preGenerationDirty: boolean;

  logs: ConsoleLogEntry[];
  consoleOpen: boolean;

  device: BuilderDevice;
  paused: boolean;
  previewNonce: number;
  fps: number | null;
  webglStatus: WebglStatus;

  // ── Cycle de vie projet ──
  loadProject: (project: ProjectDetail) => void;
  newProject: (mode: GenerationMode) => void;
  setMode: (mode: GenerationMode) => void;
  setTitle: (title: string) => void;
  setProjectId: (projectId: string) => void;
  setUseAgentContinue: (enabled: boolean) => void;

  // ── Édition de fichiers ──
  selectFile: (path: string) => void;
  updateFile: (path: string, content: string) => void;
  addFile: (path: string, content?: string) => boolean;
  deleteFile: (path: string) => boolean;
  /** Applique les fichiers modifiés par un run Agent Continue (rafraîchit éditeur + aperçu). */
  applyAgentFiles: (files: Record<string, string>, modifiedPaths: string[]) => void;

  // ── Génération ──
  beginGeneration: (and: { mode: GenerationMode }) => void;
  applyGenerationEvent: (event: GenerationSseEvent) => void;
  cancelGeneration: () => void;
  failGeneration: (error: BuilderError) => void;
  dismissError: () => void;
  markSaved: (info: { projectId: string; title: string }) => void;

  // ── Prévisualisation / logs ──
  setDevice: (device: BuilderDevice) => void;
  setPaused: (paused: boolean) => void;
  togglePaused: () => void;
  resetPreview: () => void;
  setFps: (fps: number | null) => void;
  setWebglStatus: (status: WebglStatus) => void;
  addLog: (level: LogLevel, text: string) => void;
  clearLogs: () => void;
  setConsoleOpen: (open: boolean) => void;
}

const DEFAULT_TITLES: Record<GenerationMode, string> = {
  'ui-2d': 'Nouvelle interface',
  '3d-scene': 'Nouvelle scène 3D',
  'motion-landing': 'Nouvelle landing animée',
};

export function defaultProjectTitle(mode: GenerationMode): string {
  return DEFAULT_TITLES[mode];
}

let logCounter = 0;
function makeLog(level: LogLevel, text: string): ConsoleLogEntry {
  logCounter += 1;
  return { id: `${Date.now()}-${logCounter}`, level, text: text.slice(0, 4000), timestamp: Date.now() };
}

function sortPaths(paths: string[]): string[] {
  return [...paths].sort((a, b) => a.localeCompare(b));
}

function pickSelected(files: Record<string, string>, preferred: string | null | undefined): string | null {
  if (preferred && Object.prototype.hasOwnProperty.call(files, preferred)) return preferred;
  if (Object.prototype.hasOwnProperty.call(files, 'src/App.tsx')) return 'src/App.tsx';
  return sortPaths(Object.keys(files))[0] ?? null;
}

export function normalizeNewFilePath(raw: string): string | null {
  let path = raw.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '').replace(/\/{2,}/g, '/');
  if (!path || path.length > 160) return null;
  if (!/^[A-Za-z0-9._@/-]+$/.test(path)) return null;
  const segments = path.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) return null;
  if (!path.startsWith('src/') && !path.startsWith('public/')) return null;
  if (!(ALLOWED_FILE_EXTENSIONS as readonly string[]).some((ext) => path.toLowerCase().endsWith(ext))) return null;
  return path;
}

const initialMode: GenerationMode = '3d-scene';

export const useBuilderStore = create<BuilderState>((set, get) => ({
  projectId: null,
  title: DEFAULT_TITLES[initialMode],
  mode: initialMode,
  useAgentContinue: true,
  files: createStarterFiles(initialMode),
  selectedPath: 'src/App.tsx',
  dirty: false,

  status: 'idle',
  statusMessage: 'Prêt à générer.',
  generationId: null,
  streamingPaths: [],
  modifiedPaths: [],
  validation: null,
  error: null,
  generationSnapshot: null,
  preGenerationDirty: false,

  logs: [],
  consoleOpen: true,

  device: 'desktop',
  paused: false,
  previewNonce: 0,
  fps: null,
  webglStatus: 'unknown',

  loadProject: (project) => {
    const files = { ...project.files };
    if (!Object.prototype.hasOwnProperty.call(files, 'src/App.tsx')) {
      // Projet importé sans entrée standard : on garde les fichiers tels quels, l'éditeur
      // signalera l'absence d'entrée à la validation.
    }
    set((state) => ({
      projectId: project.id,
      title: project.title,
      mode: project.mode,
      useAgentContinue: true,
      files,
      selectedPath: pickSelected(files, 'src/App.tsx'),
      dirty: false,
      status: 'idle',
      statusMessage: 'Projet chargé.',
      generationId: null,
      streamingPaths: [],
      modifiedPaths: [],
      validation: null,
      error: null,
      generationSnapshot: null,
      preGenerationDirty: false,
      logs: [makeLog('system', `Projet « ${project.title} » chargé (${Object.keys(files).length} fichiers).`)],
      paused: false,
      previewNonce: state.previewNonce + 1,
      fps: null,
      webglStatus: 'unknown',
    }));
  },

  newProject: (mode) => {
    const files = createStarterFiles(mode);
    set((state) => ({
      projectId: null,
      title: DEFAULT_TITLES[mode],
      mode,
      useAgentContinue: true,
      files,
      selectedPath: 'src/App.tsx',
      dirty: false,
      status: 'idle',
      statusMessage: 'Nouveau projet — décrivez ce que vous voulez générer.',
      generationId: null,
      streamingPaths: [],
      modifiedPaths: [],
      validation: null,
      error: null,
      generationSnapshot: null,
      preGenerationDirty: false,
      logs: [makeLog('system', 'Scaffold initialisé. Décrivez votre idée pour lancer la génération.')],
      paused: false,
      previewNonce: state.previewNonce + 1,
      fps: null,
      webglStatus: 'unknown',
    }));
  },

  setMode: (mode) => {
    const state = get();
    if (state.mode === mode) return;
    if (state.status === 'streaming') return;
    if (state.projectId === null && !state.dirty) {
      const files = createStarterFiles(mode);
      set((current) => ({
        mode,
        title: DEFAULT_TITLES[mode],
        useAgentContinue: true,
        files,
        selectedPath: 'src/App.tsx',
        validation: null,
        error: null,
        modifiedPaths: [],
        status: 'idle',
        statusMessage: `Mode ${mode} sélectionné.`,
        previewNonce: current.previewNonce + 1,
        fps: null,
        webglStatus: 'unknown',
      }));
      return;
    }
    // Projet existant ou édité : on change seulement le mode de la prochaine génération.
    set({ mode, statusMessage: `Prochaine génération en mode ${mode}.` });
  },

  setTitle: (title) => {
    const next = title.slice(0, 120);
    set((state) => (state.title === next ? state : { title: next, dirty: true }));
  },
  setProjectId: (projectId) => set({ projectId }),
  setUseAgentContinue: (useAgentContinue) => set({ useAgentContinue }),

  selectFile: (path) => set((state) => (Object.prototype.hasOwnProperty.call(state.files, path) ? { selectedPath: path } : state)),

  updateFile: (path, content) => {
    const state = get();
    if (state.status === 'streaming') return;
    if (!Object.prototype.hasOwnProperty.call(state.files, path)) return;
    if (state.files[path] === content) return;
    set({
      files: { ...state.files, [path]: content },
      dirty: true,
      error: null,
    });
  },

  addFile: (rawPath, content = '') => {
    const state = get();
    if (state.status === 'streaming') return false;
    const path = normalizeNewFilePath(rawPath);
    if (!path || Object.prototype.hasOwnProperty.call(state.files, path)) return false;
    set({
      files: { ...state.files, [path]: content },
      selectedPath: path,
      dirty: true,
      error: null,
    });
    return true;
  },

  deleteFile: (path) => {
    const state = get();
    if (state.status === 'streaming') return false;
    if (path === 'src/App.tsx' || !Object.prototype.hasOwnProperty.call(state.files, path)) return false;
    const files = { ...state.files };
    delete files[path];
    set({
      files,
      selectedPath: pickSelected(files, state.selectedPath === path ? null : state.selectedPath),
      dirty: true,
      error: null,
    });
    return true;
  },

  applyAgentFiles: (files, modifiedPaths) => {
    const state = get();
    if (state.status === 'streaming') return;
    if (Object.keys(files).length === 0) return;
    const paths = [...new Set(modifiedPaths.map((path) => path.trim()).filter((path) => path.length > 0))].sort((a, b) =>
      a.localeCompare(b),
    );
    if (paths.length === 0) return;
    set({
      files,
      selectedPath: pickSelected(files, state.selectedPath),
      dirty: true,
      modifiedPaths: paths,
      validation: null,
      error: null,
      statusMessage: `Agent Continue : ${paths.length} fichier${paths.length > 1 ? 's' : ''} mis à jour.`,
      previewNonce: state.previewNonce + 1,
      logs: [
        ...state.logs,
        makeLog('system', `Agent Continue a mis à jour ${paths.length} fichier${paths.length > 1 ? 's' : ''} : ${paths.join(', ')}`),
      ].slice(-250),
    });
  },

  beginGeneration: ({ mode }) => {
    const state = get();
    if (state.status === 'streaming') return;
    set({
      mode,
      status: 'streaming',
      statusMessage: 'Connexion au moteur de génération…',
      generationId: null,
      streamingPaths: [],
      modifiedPaths: [],
      validation: null,
      error: null,
      generationSnapshot: { ...state.files },
      preGenerationDirty: state.dirty,
    });
  },

  applyGenerationEvent: (event) => {
    set((state) => {
      switch (event.type) {
        case 'start': {
          return {
            generationId: event.generationId,
            mode: event.mode,
            status: 'streaming' as const,
            statusMessage: event.partial ? 'Mise à jour du projet…' : 'Création du projet…',
            streamingPaths: [],
            modifiedPaths: [],
            validation: null,
            error: null,
          };
        }
        case 'status': {
          return { statusMessage: event.message };
        }
        case 'artifact_start': {
          return {
            statusMessage: event.title ? `Génération : ${event.title}` : 'Génération des fichiers…',
          };
        }
        case 'file_start': {
          const streamingPaths = state.streamingPaths.includes(event.path)
            ? state.streamingPaths
            : [...state.streamingPaths, event.path];
          return {
            files: { ...state.files, [event.path]: '' },
            selectedPath: event.path,
            streamingPaths,
            statusMessage: `Écriture de ${event.path}…`,
          };
        }
        case 'file_delta': {
          const current = state.files[event.path] ?? '';
          return {
            files: { ...state.files, [event.path]: current + event.delta },
          };
        }
        case 'file_end': {
          const modifiedPaths = state.modifiedPaths.includes(event.path)
            ? state.modifiedPaths
            : [...state.modifiedPaths, event.path];
          return {
            files: { ...state.files, [event.path]: event.content },
            streamingPaths: state.streamingPaths.filter((path) => path !== event.path),
            modifiedPaths,
          };
        }
        case 'artifact_end': {
          const added = event.files.filter((path) => !state.modifiedPaths.includes(path));
          return added.length > 0 ? { modifiedPaths: [...state.modifiedPaths, ...added] } : {};
        }
        case 'validation': {
          const errors = event.validation.issues.filter((issue) => issue.severity === 'error').length;
          const warnings = event.validation.issues.length - errors;
          return {
            validation: event.validation,
            statusMessage: event.validation.ok
              ? `Validation réussie${warnings > 0 ? ` (${warnings} avertissement${warnings > 1 ? 's' : ''})` : ''}.`
              : `${errors} erreur${errors > 1 ? 's' : ''} bloquante${errors > 1 ? 's' : ''} détectée${errors > 1 ? 's' : ''}.`,
          };
        }
        case 'done': {
          const files = { ...event.files };
          return {
            files,
            projectId: event.projectId,
            title: event.title,
            mode: event.mode,
            selectedPath: pickSelected(files, state.selectedPath),
            status: 'done' as const,
            statusMessage: `${event.modifiedPaths.length} fichier${event.modifiedPaths.length > 1 ? 's' : ''} mis à jour en ${(event.latencyMs / 1000).toFixed(1)} s.`,
            generationId: null,
            streamingPaths: [],
            modifiedPaths: event.modifiedPaths,
            validation: event.validation,
            error: null,
            dirty: false,
            generationSnapshot: null,
            preGenerationDirty: false,
            logs: [...state.logs, makeLog('system', `Génération terminée : ${event.modifiedPaths.join(', ')}`)].slice(-250),
          };
        }
        case 'error': {
          const snapshot = state.generationSnapshot;
          if (event.code === 'CANCELLED') {
            const files = snapshot ? { ...snapshot } : state.files;
            return {
              files,
              selectedPath: pickSelected(files, state.selectedPath),
              status: 'cancelled' as const,
              statusMessage: 'Génération annulée.',
              generationId: null,
              streamingPaths: [],
              modifiedPaths: [],
              error: null,
              dirty: state.preGenerationDirty,
              generationSnapshot: null,
              preGenerationDirty: false,
              logs: [...state.logs, makeLog('system', 'Génération annulée. Fichiers restaurés.')].slice(-250),
            };
          }
          // Erreur en cours de fichier : on restaure uniquement les fichiers incomplets.
          let files = state.files;
          if (state.streamingPaths.length > 0 && snapshot) {
            files = { ...files };
            for (const path of state.streamingPaths) {
              if (Object.prototype.hasOwnProperty.call(snapshot, path)) files[path] = snapshot[path]!;
              else delete files[path];
            }
          }
          const keptCompleted = state.modifiedPaths.filter((path) => !state.streamingPaths.includes(path));
          const dirty = event.code === 'VALIDATION_FAILED' ? true : state.preGenerationDirty || keptCompleted.length > 0;
          return {
            files,
            selectedPath: pickSelected(files, state.selectedPath),
            status: 'error' as const,
            statusMessage: event.message,
            generationId: null,
            streamingPaths: [],
            modifiedPaths: keptCompleted,
            error: { code: event.code, message: event.message, retryable: event.retryable, ...(event.statusCode ? { statusCode: event.statusCode } : {}), ...(event.requestId ? { requestId: event.requestId } : {}) },
            dirty,
            generationSnapshot: null,
            preGenerationDirty: false,
            logs: [...state.logs, makeLog('error', `[${event.code}] ${event.message}`)].slice(-250),
          };
        }
        default:
          return {};
      }
    });
  },

  cancelGeneration: () => {
    const state = get();
    if (state.status !== 'streaming') return;
    const files = state.generationSnapshot ? { ...state.generationSnapshot } : state.files;
    set({
      files,
      selectedPath: pickSelected(files, state.selectedPath),
      status: 'cancelled',
      statusMessage: 'Génération annulée.',
      generationId: null,
      streamingPaths: [],
      modifiedPaths: [],
      validation: null,
      error: null,
      dirty: state.preGenerationDirty,
      generationSnapshot: null,
      preGenerationDirty: false,
      logs: [...state.logs, makeLog('system', 'Génération annulée par l’utilisateur. Fichiers restaurés.')].slice(-250),
    });
  },

  failGeneration: (error) => {
    const state = get();
    // Rollback des fichiers éventuellement commencés (ex: erreur réseau avant tout event serveur).
    const files = state.generationSnapshot ? { ...state.generationSnapshot } : state.files;
    set({
      files,
      selectedPath: pickSelected(files, state.selectedPath),
      status: 'error',
      statusMessage: error.message,
      generationId: null,
      streamingPaths: [],
      error,
      dirty: state.preGenerationDirty,
      generationSnapshot: null,
      preGenerationDirty: false,
      logs: [...state.logs, makeLog('error', `[${error.code}] ${error.message}`)].slice(-250),
    });
  },

  dismissError: () => set((state) => (state.error ? { error: null } : state)),

  markSaved: ({ projectId, title }) =>
    set((state) => ({
      projectId,
      title: title.slice(0, 120),
      dirty: false,
      logs: [...state.logs, makeLog('system', `Projet enregistré (${Object.keys(state.files).length} fichiers).`)].slice(-250),
    })),

  setDevice: (device) => set({ device }),
  setPaused: (paused) => set({ paused }),
  togglePaused: () => set((state) => ({ paused: !state.paused })),
  resetPreview: () =>
    set((state) => ({
      previewNonce: state.previewNonce + 1,
      paused: false,
      fps: null,
      webglStatus: 'unknown',
      logs: [...state.logs, makeLog('system', 'Prévisualisation réinitialisée.')].slice(-250),
    })),

  setFps: (fps) => set({ fps }),
  setWebglStatus: (webglStatus) => set({ webglStatus }),

  addLog: (level, text) =>
    set((state) => ({ logs: [...state.logs, makeLog(level, text)].slice(-250) })),
  clearLogs: () => set({ logs: [] }),
  setConsoleOpen: (consoleOpen) => set({ consoleOpen }),
}));

/** Sélecteur dérivé : issues de validation (utile aux panneaux). */
export function selectValidationIssues(state: BuilderState): ValidationIssue[] {
  return state.validation?.issues ?? [];
}
