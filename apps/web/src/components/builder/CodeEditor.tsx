'use client';

import { Component, useEffect, useMemo, useState, type ErrorInfo, type ReactNode } from 'react';
import Editor, { loader, type BeforeMount } from '@monaco-editor/react';
import { languageFromPath, type FileLanguage } from '@prism-forge/shared-types';
import { cn } from '@prism-forge/ui';
import { useBuilderStore } from '@/stores/builder.store';
import { Icon } from './Icon';

/* ─────────────────────────────────────────────────────────────
 * CodeEditor — Monaco chargé depuis /monaco/vs (auto-hébergé,
 * copié par scripts/copy-monaco.mjs). Aucun CDN tiers : la CSP
 * de l'application reste strictement 'self'. En cas d'échec de
 * chargement (réseau, antivirus…), bascule sur un <textarea>.
 * ───────────────────────────────────────────────────────────── */

// Configure before React mounts <Editor>; configuring in an effect can race the
// wrapper's own mount effect and let its default CDN path win.
loader.config({ paths: { vs: '/monaco/vs' } });

const MONACO_LANGUAGE: Record<FileLanguage, string> = {
  tsx: 'typescript',
  ts: 'typescript',
  jsx: 'javascript',
  js: 'javascript',
  css: 'css',
  html: 'html',
  json: 'json',
  md: 'markdown',
  svg: 'xml',
  glsl: 'plaintext',
  txt: 'plaintext',
};

const configureMonaco: BeforeMount = (monaco) => {
  monaco.editor.defineTheme('prism-forge', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '6b7280', fontStyle: 'italic' },
      { token: 'keyword', foreground: 'c4b5fd' },
      { token: 'string', foreground: '86efac' },
      { token: 'number', foreground: 'fcd34d' },
      { token: 'type', foreground: '7dd3fc' },
      { token: 'tag', foreground: 'f0abfc' },
      { token: 'attribute.name', foreground: '93c5fd' },
    ],
    colors: {
      'editor.background': '#0b0b12',
      'editor.foreground': '#e4e4e7',
      'editorLineNumber.foreground': '#3f3f46',
      'editorLineNumber.activeForeground': '#a1a1aa',
      'editor.lineHighlightBackground': '#ffffff08',
      'editor.selectionBackground': '#8b5cf644',
      'editor.inactiveSelectionBackground': '#8b5cf622',
      'editorCursor.foreground': '#c4b5fd',
      'editorIndentGuide.background1': '#ffffff0d',
      'editorIndentGuide.activeBackground1': '#ffffff26',
      'editorWidget.background': '#12121c',
      'editorWidget.border': '#ffffff1a',
      'scrollbarSlider.background': '#ffffff14',
      'scrollbarSlider.hoverBackground': '#ffffff24',
    },
  });
  monaco.editor.setTheme('prism-forge');
};

function FallbackTextarea({ readOnly }: { readOnly: boolean }) {
  const selectedPath = useBuilderStore((state) => state.selectedPath);
  const files = useBuilderStore((state) => state.files);
  const updateFile = useBuilderStore((state) => state.updateFile);
  const value = selectedPath ? files[selectedPath] ?? '' : '';
  return (
    <textarea
      value={value}
      readOnly={readOnly || !selectedPath}
      spellCheck={false}
      aria-label={selectedPath ? `Éditeur de ${selectedPath}` : 'Éditeur de code'}
      onChange={(event) => {
        if (selectedPath) updateFile(selectedPath, event.target.value);
      }}
      className="h-full w-full resize-none bg-transparent p-4 font-mono text-[12.5px] leading-relaxed text-zinc-200 outline-none"
    />
  );
}

interface BoundaryProps {
  children: ReactNode;
  fallback: ReactNode;
}
interface BoundaryState {
  failed: boolean;
}
class EditorBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { failed: false };
  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }
  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.warn('[Prism Forge] Monaco indisponible, bascule textarea.', error, info.componentStack);
  }
  override render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function CodeEditor({ className }: { className?: string }) {
  const files = useBuilderStore((state) => state.files);
  const selectedPath = useBuilderStore((state) => state.selectedPath);
  const dirty = useBuilderStore((state) => state.dirty);
  const status = useBuilderStore((state) => state.status);
  const streamingPaths = useBuilderStore((state) => state.streamingPaths);
  const updateFile = useBuilderStore((state) => state.updateFile);

  const [monacoReady, setMonacoReady] = useState(false);
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    if (monacoReady) return;
    const timer = window.setTimeout(() => setTimedOut(true), 9_000);
    return () => window.clearTimeout(timer);
  }, [monacoReady]);

  const content = selectedPath ? files[selectedPath] ?? '' : '';
  const isStreamingFile = selectedPath !== null && streamingPaths.includes(selectedPath);
  const readOnly = status === 'streaming';
  const language = useMemo(
    () => (selectedPath ? MONACO_LANGUAGE[languageFromPath(selectedPath)] : 'plaintext'),
    [selectedPath],
  );

  const useFallback = timedOut && !monacoReady;

  return (
    <section className={cn('flex min-h-0 min-w-0 flex-col bg-[#0b0b12]', className)} aria-label="Éditeur de code">
      <div className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-white/[0.06] bg-[#0d0d15]/80 px-3">
        <div className="flex min-w-0 items-center gap-2">
          <Icon name="code" size={14} className="shrink-0 text-zinc-500" />
          {selectedPath ? (
            <span className="truncate font-mono text-[11.5px] text-zinc-300">{selectedPath}</span>
          ) : (
            <span className="text-[11.5px] text-zinc-500">Aucun fichier sélectionné</span>
          )}
          {isStreamingFile ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-violet-400/30 bg-violet-500/10 px-2 py-0.5 text-[10px] font-medium text-violet-200">
              <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-violet-300" />
              écriture en cours
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2 text-[10px] text-zinc-500">
          {dirty && !readOnly ? (
            <span className="inline-flex items-center gap-1 text-amber-300/90">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" /> non enregistré
            </span>
          ) : null}
          {selectedPath ? <span className="font-mono uppercase">{language}</span> : null}
        </div>
      </div>

      <div className="relative min-h-0 flex-1">
        {!selectedPath ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-zinc-500">
            <Icon name="file" size={22} className="text-zinc-600" />
            Sélectionnez un fichier dans l’arborescence pour l’éditer.
          </div>
        ) : useFallback ? (
          <FallbackTextarea readOnly={readOnly} />
        ) : (
          <EditorBoundary fallback={<FallbackTextarea readOnly={readOnly} />}>
            <Editor
              key={selectedPath}
              path={selectedPath}
              language={language}
              value={content}
              theme="prism-forge"
              beforeMount={configureMonaco}
              onMount={() => setMonacoReady(true)}
              onChange={(value) => {
                if (selectedPath && !readOnly) updateFile(selectedPath, value ?? '');
              }}
              loading={
                <div className="flex h-full flex-col items-center justify-center gap-3 text-xs text-zinc-500">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-violet-300/70 border-t-transparent" />
                  Chargement de l’éditeur Monaco…
                </div>
              }
              options={{
                readOnly,
                domReadOnly: readOnly,
                fontSize: 12.5,
                lineHeight: 20,
                fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace",
                fontLigatures: false,
                minimap: { enabled: false },
                scrollBeyondLastLine: false,
                smoothScrolling: true,
                cursorBlinking: 'smooth',
                cursorSmoothCaretAnimation: 'on',
                renderLineHighlight: 'line',
                padding: { top: 12, bottom: 16 },
                tabSize: 2,
                automaticLayout: true,
                wordWrap: 'off',
                scrollbar: { verticalScrollbarSize: 9, horizontalScrollbarSize: 9, useShadows: false },
                overviewRulerLanes: 0,
                hideCursorInOverviewRuler: true,
                overviewRulerBorder: false,
                lineNumbersMinChars: 3,
                glyphMargin: false,
                folding: true,
                contextmenu: true,
                fixedOverflowWidgets: true,
                bracketPairColorization: { enabled: true },
                guides: { indentation: true, bracketPairs: false },
                stickyScroll: { enabled: false },
              }}
            />
          </EditorBoundary>
        )}
      </div>
    </section>
  );
}
