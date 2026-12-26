/* ─────────────────────────────────────────────────────────────
 * Prism Forge — contrats partagés Web ⇄ API
 * Aucune dépendance runtime : ce package est importable côté
 * navigateur, Node et tests.
 * ───────────────────────────────────────────────────────────── */

export type GenerationMode = 'ui-2d' | '3d-scene' | 'motion-landing';

export const GENERATION_MODES: readonly GenerationMode[] = [
  'ui-2d',
  '3d-scene',
  'motion-landing',
] as const;

export const MODE_LABELS: Record<GenerationMode, string> = {
  'ui-2d': 'UI 2D',
  '3d-scene': 'Scène 3D',
  'motion-landing': 'Landing animée',
};

export const MODE_DESCRIPTIONS: Record<GenerationMode, string> = {
  'ui-2d': 'Interfaces React/Tailwind, composants accessibles, micro-interactions.',
  '3d-scene': 'Scènes Three.js / R3F / Drei procédurales, lumières et OrbitControls.',
  'motion-landing': 'Landings GSAP + Framer Motion, scroll narratif et sections riches.',
};

/* ── Fichiers virtuels ─────────────────────────────────────── */

export type FileLanguage =
  | 'tsx'
  | 'ts'
  | 'jsx'
  | 'js'
  | 'css'
  | 'html'
  | 'json'
  | 'md'
  | 'svg'
  | 'glsl'
  | 'txt';

export interface VirtualFile {
  path: string;
  content: string;
  language: FileLanguage;
}

export interface ParsedArtifact {
  id: string;
  type: 'code';
  title?: string;
  mode?: GenerationMode;
  files: VirtualFile[];
}

export function languageFromPath(path: string): FileLanguage {
  const clean = path.split('?')[0]?.toLowerCase() ?? '';
  if (clean.endsWith('.tsx')) return 'tsx';
  if (clean.endsWith('.ts')) return 'ts';
  if (clean.endsWith('.jsx')) return 'jsx';
  if (clean.endsWith('.js') || clean.endsWith('.mjs') || clean.endsWith('.cjs')) return 'js';
  if (clean.endsWith('.css') || clean.endsWith('.scss')) return 'css';
  if (clean.endsWith('.html')) return 'html';
  if (clean.endsWith('.json')) return 'json';
  if (clean.endsWith('.md')) return 'md';
  if (clean.endsWith('.svg')) return 'svg';
  if (clean.endsWith('.glsl') || clean.endsWith('.vert') || clean.endsWith('.frag') || clean.endsWith('.wgsl')) return 'glsl';
  return 'txt';
}

/* ── Arborescence et politiques de fichiers ────────────────── */

/** Dossiers toujours visibles dans le FileTree, même vides. */
export const REQUIRED_DIRS = [
  'src/scenes/',
  'src/components/',
  'src/animations/',
  'public/models/',
] as const;

/** Fichiers de configuration que l'IA peut mettre à jour (deps allowlistées). */
export const ALLOWED_ROOT_FILES = [
  'package.json',
  'index.html',
  'vite.config.ts',
  'tsconfig.json',
  'tailwind.config.ts',
  'tailwind.config.js',
  'postcss.config.js',
  'README.md',
] as const;

export const ALLOWED_FILE_EXTENSIONS = [
  '.tsx',
  '.ts',
  '.jsx',
  '.js',
  '.mjs',
  '.css',
  '.html',
  '.json',
  '.md',
  '.svg',
  '.glsl',
  '.vert',
  '.frag',
  '.wgsl',
  '.txt',
] as const;

export const FORBIDDEN_PATH_SEGMENTS = [
  'node_modules',
  '.git',
  '.next',
  '.env',
  'dist',
  'build',
] as const;

/** Packages autorisés dans les projets générés (le runtime sandbox les fournit). */
export const ALLOWED_DEPENDENCY_VERSIONS: Readonly<Record<string, string>> = {
  react: '18.3.1',
  'react-dom': '18.3.1',
  three: '0.160.1',
  '@react-three/fiber': '8.15.19',
  '@react-three/drei': '9.99.0',
  gsap: '3.12.5',
  'framer-motion': '11.0.8',
  clsx: '2.1.1',
};

/** Préfixes d'import bare autorisés (les sous-chemins de trois et gsap inclus). */
export const ALLOWED_IMPORT_SPECIFIERS = [
  'react',
  'react-dom',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
  'react-dom/client',
  'three',
  'three/addons/',
  'three/examples/jsm/',
  '@react-three/fiber',
  '@react-three/drei',
  'gsap',
  'gsap/',
  'framer-motion',
  'clsx',
] as const;

export const SANDBOX_DEV_DEPENDENCIES: Readonly<Record<string, string>> = {
  '@types/react': '18.3.3',
  '@types/react-dom': '18.3.0',
  '@types/three': '0.160.0',
  '@vitejs/plugin-react': '4.3.1',
  autoprefixer: '10.4.19',
  postcss: '8.4.39',
  tailwindcss: '3.4.6',
  typescript: '5.5.3',
  vite: '5.3.4',
};

/* ── Validation ────────────────────────────────────────────── */

export type ValidationSeverity = 'error' | 'warning';

export type ValidationCode =
  | 'FORBIDDEN_PACKAGE'
  | 'FORBIDDEN_IMPORT'
  | 'FORBIDDEN_CODE'
  | 'SECRET_DETECTED'
  | 'NETWORK_CALL'
  | 'MISSING_LOCAL_IMPORT'
  | 'MISSING_PUBLIC_ASSET'
  | 'EXTERNAL_ASSET'
  | 'MISSING_ENTRY'
  | 'INVALID_PATH'
  | 'FILE_TOO_LARGE'
  | 'EMPTY_FILE'
  | 'UNKNOWN_FILE'
  | 'PACKAGE_VERSION_MISMATCH'
  | 'MISSING_DEPENDENCY'
  | 'CSS_IMPORT_MISSING';

export interface ValidationIssue {
  code: ValidationCode;
  severity: ValidationSeverity;
  message: string;
  path?: string;
  line?: number;
}

export interface ValidationResult {
  ok: boolean;
  issues: ValidationIssue[];
  stats: {
    files: number;
    bytes: number;
  };
}

/* ── Événements du parseur de code (sortie LLM → artefacts) ── */

export interface ParserWarning {
  code: string;
  message: string;
}

export type CodeParserEvent =
  | { type: 'artifact_start'; artifactId: string; title?: string; mode?: string }
  | { type: 'file_start'; artifactId: string; path: string; language: FileLanguage }
  | { type: 'file_delta'; artifactId: string; path: string; delta: string }
  | {
      type: 'file_end';
      artifactId: string;
      path: string;
      content: string;
      language: FileLanguage;
    }
  | { type: 'artifact_end'; artifactId: string; files: ParsedArtifact['files'] }
  | { type: 'warning'; warning: ParserWarning };

/* ── Protocole SSE de génération ───────────────────────────── */

export type GenerationStage =
  | 'queued'
  | 'planning'
  | 'generating'
  | 'validating'
  | 'persisting'
  | 'done';

export interface TokenUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  /** Provider-reported remaining tokens, when its rate-limit headers expose them. */
  providerQuotaRemaining?: number;
  quotaResetAt?: string;
  estimated?: boolean;
  tokensSaved?: number;
}

export interface SseStartEvent {
  type: 'start';
  generationId: string;
  mode: GenerationMode;
  partial: boolean;
  timestamp: number;
}

export interface SseStatusEvent {
  type: 'status';
  generationId: string;
  stage: GenerationStage;
  message: string;
}

export interface SseArtifactStartEvent {
  type: 'artifact_start';
  generationId: string;
  artifactId: string;
  title?: string;
  mode: GenerationMode;
}

export interface SseFileStartEvent {
  type: 'file_start';
  generationId: string;
  artifactId: string;
  path: string;
  language: FileLanguage;
}

export interface SseFileDeltaEvent {
  type: 'file_delta';
  generationId: string;
  artifactId: string;
  path: string;
  delta: string;
}

export interface SseFileEndEvent {
  type: 'file_end';
  generationId: string;
  artifactId: string;
  path: string;
  content: string;
  language: FileLanguage;
}

export interface SseArtifactEndEvent {
  type: 'artifact_end';
  generationId: string;
  artifactId: string;
  files: string[];
}

export interface SseValidationEvent {
  type: 'validation';
  generationId: string;
  validation: ValidationResult;
}

export interface SseDoneEvent {
  type: 'done';
  generationId: string;
  projectId: string;
  title: string;
  mode: GenerationMode;
  files: Record<string, string>;
  modifiedPaths: string[];
  validation: ValidationResult;
  usage?: TokenUsage;
  latencyMs: number;
}

export interface SseErrorEvent {
  type: 'error';
  generationId?: string;
  code:
    | 'UNAUTHENTICATED'
    | 'INVALID_INPUT'
    | 'RATE_LIMITED'
    | 'PROVIDER_ERROR'
      | 'QUOTA_EXCEEDED'
      | 'INVALID_API_KEY'
    | 'PARSER_ERROR'
    | 'VALIDATION_FAILED'
    | 'CANCELLED'
    | 'SAVE_CONFLICT'
    | 'SAVE_REFERENCE_CONFLICT'
    | 'PERSISTENCE_VALIDATION_FAILED'
    | 'DATABASE_SCHEMA_ERROR'
    | 'DATABASE_UNAVAILABLE'
    | 'INTERNAL_ERROR';
  message: string;
  retryable: boolean;
  statusCode?: number;
  requestId?: string;
}

export type GenerationSseEvent =
  | SseStartEvent
  | SseStatusEvent
  | SseArtifactStartEvent
  | SseFileStartEvent
  | SseFileDeltaEvent
  | SseFileEndEvent
  | SseArtifactEndEvent
  | SseValidationEvent
  | SseDoneEvent
  | SseErrorEvent;

/* ── Requêtes / réponses HTTP ──────────────────────────────── */

export interface GenerateRequest {
  prompt: string;
  mode: GenerationMode;
  /** Si fourni : mise à jour partielle du projet (fichiers existants côté serveur). */
  projectId?: string;
  /** Brouillon non encore sauvegardé (utilisé seulement sans projectId ou si conflit). */
  files?: Record<string, string>;
  title?: string;
  focusPaths?: string[];
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
}

export interface UserDto {
  id: string;
  email: string;
  name: string | null;
  createdAt: string;
}

export interface AuthResponse {
  user: UserDto;
  expiresIn: number;
}

export interface ProjectSummary {
  id: string;
  title: string;
  mode: GenerationMode;
  updatedAt: string;
  createdAt: string;
  fileCount: number;
}

export interface ProjectDetail extends ProjectSummary {
  files: Record<string, string>;
}

export interface ProjectAssetDto {
  id: string;
  projectId: string;
  filename: string;
  key: string;
  url: string;
  contentType: string;
  size: number;
  createdAt: string;
}

export interface PresignAssetRequest {
  filename: string;
  contentType: string;
  size: number;
}

export interface PresignAssetResponse {
  assetId: string;
  uploadUrl: string;
  key: string;
  publicUrl: string;
  expiresIn: number;
  headers: Record<string, string>;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
  };
}

/* ── Limites serveur (partagées pour l'UI et les tests) ───── */

export const DEFAULT_LIMITS = {
  maxFilesPerGeneration: 40,
  maxFileBytes: 200_000,
  maxTotalBytes: 1_200_000,
  maxProjectsPerUser: 200,
  maxPromptChars: 4_000,
  maxAssetBytes: 25 * 1024 * 1024,
} as const;

export const SANDBOX_MESSAGE_SOURCE = 'prism-forge-sandbox' as const;
export const BUILDER_MESSAGE_SOURCE = 'prism-forge-builder' as const;

export type SandboxToBuilderMessage =
  | { source: typeof SANDBOX_MESSAGE_SOURCE; type: 'ready' }
  | { source: typeof SANDBOX_MESSAGE_SOURCE; type: 'running'; runId: string }
  | { source: typeof SANDBOX_MESSAGE_SOURCE; type: 'rendered'; runId: string; durationMs: number }
  | {
      source: typeof SANDBOX_MESSAGE_SOURCE;
      type: 'console';
      runId?: string;
      level: 'log' | 'info' | 'warn' | 'error' | 'debug';
      args: string[];
      timestamp: number;
    }
  | { source: typeof SANDBOX_MESSAGE_SOURCE; type: 'error'; runId?: string; message: string; stack?: string }
  | { source: typeof SANDBOX_MESSAGE_SOURCE; type: 'webgl-context-lost'; runId?: string }
  | { source: typeof SANDBOX_MESSAGE_SOURCE; type: 'webgl-context-restored'; runId?: string }
  | { source: typeof SANDBOX_MESSAGE_SOURCE; type: 'webgl-unavailable'; runId?: string; reason: string }
  | { source: typeof SANDBOX_MESSAGE_SOURCE; type: 'paused'; paused: boolean }
  | { source: typeof SANDBOX_MESSAGE_SOURCE; type: 'metrics'; fps: number; runId?: string };

export type BuilderToSandboxMessage =
  | { source: typeof BUILDER_MESSAGE_SOURCE; type: 'run'; runId: string; files: Record<string, string>; entry?: string }
  | { source: typeof BUILDER_MESSAGE_SOURCE; type: 'pause'; paused: boolean }
  | { source: typeof BUILDER_MESSAGE_SOURCE; type: 'reset' };

/* ── Scaffold virtuel partagé Web ⇄ API ────────────────────── */

export { createStarterFiles, STARTER_ENTRY } from './starters';
