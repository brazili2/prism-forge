'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { REQUIRED_DIRS } from '@prism-forge/shared-types';
import { cn } from '@prism-forge/ui';
import { normalizeNewFilePath, useBuilderStore } from '@/stores/builder.store';
import { Icon } from './Icon';

interface TreeNode {
  name: string;
  /** Chemin complet pour les fichiers ; chemin dossier (sans slash final) pour les dossiers. */
  path: string;
  isDir: boolean;
  children: TreeNode[];
}

function emptyDir(): TreeNode {
  return { name: '', path: '', isDir: true, children: [] };
}

function sortNodes(nodes: TreeNode[]): void {
  nodes.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name, 'fr', { numeric: true, sensitivity: 'base' });
  });
  for (const node of nodes) sortNodes(node.children);
}

function buildTree(files: Record<string, string>): TreeNode {
  const root = emptyDir();
  const ensureDir = (segments: string[]): TreeNode => {
    let current = root;
    for (const segment of segments) {
      let next = current.children.find((child) => child.isDir && child.name === segment);
      if (!next) {
        next = { name: segment, path: '', isDir: true, children: [] };
        current.children.push(next);
      }
      current = next;
    }
    return current;
  };

  // Dossiers requis toujours affichés, même vides.
  for (const dir of REQUIRED_DIRS) {
    const segments = dir.split('/').filter(Boolean);
    ensureDir(segments);
  }

  for (const path of Object.keys(files).sort()) {
    const segments = path.split('/').filter(Boolean);
    if (segments.length === 0) continue;
    const fileName = segments.pop()!;
    const parent = ensureDir(segments);
    if (!parent.children.some((child) => !child.isDir && child.name === fileName)) {
      parent.children.push({ name: fileName, path, isDir: false, children: [] });
    }
  }

  const assignPaths = (node: TreeNode, prefix: string): void => {
    for (const child of node.children) {
      if (child.isDir) {
        const childPath = prefix ? `${prefix}/${child.name}` : child.name;
        child.path = childPath;
        assignPaths(child, childPath);
      }
    }
  };
  assignPaths(root, '');
  sortNodes(root.children);
  return root;
}

interface FileRowProps {
  node: TreeNode;
  depth: number;
  selectedPath: string | null;
  modified: Set<string>;
  streaming: Set<string>;
  collapsed: Set<string>;
  onToggle: (path: string) => void;
  onSelect: (path: string) => void;
}

function FileRow({
  node,
  depth,
  selectedPath,
  modified,
  streaming,
  collapsed,
  onToggle,
  onSelect,
}: FileRowProps) {
  const indent = 8 + depth * 12;

  if (node.isDir) {
    const isCollapsed = collapsed.has(node.path);
    const empty = node.children.length === 0;
    const containsSelected = selectedPath !== null && selectedPath.startsWith(`${node.path}/`);
    const required = (REQUIRED_DIRS as readonly string[]).includes(`${node.path}/`);
    return (
      <li>
        <button
          type="button"
          onClick={() => onToggle(node.path)}
          aria-expanded={!isCollapsed}
          className={cn(
            'flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left text-[12.5px] transition-colors hover:bg-white/[0.04]',
            containsSelected ? 'text-zinc-200' : 'text-zinc-400',
          )}
          style={{ paddingLeft: indent }}
        >
          <Icon
            name={isCollapsed ? 'chevron-right' : 'chevron-down'}
            size={12}
            className="shrink-0 text-zinc-600"
          />
          <Icon
            name={isCollapsed ? 'folder' : 'folder-open'}
            size={14}
            className={cn('shrink-0', containsSelected ? 'text-violet-300/80' : 'text-zinc-500')}
          />
          <span className="truncate font-medium">{node.name}</span>
          {required && empty ? <span className="ml-0.5 text-[10px] text-zinc-600">· vide</span> : null}
        </button>
        {!isCollapsed && !empty ? (
          <ul>
            {node.children.map((child) => (
              <FileRow
                key={`${child.isDir ? 'd' : 'f'}:${child.path}`}
                node={child}
                depth={depth + 1}
                selectedPath={selectedPath}
                modified={modified}
                streaming={streaming}
                collapsed={collapsed}
                onToggle={onToggle}
                onSelect={onSelect}
              />
            ))}
          </ul>
        ) : null}
      </li>
    );
  }

  const selected = selectedPath === node.path;
  const isStreaming = streaming.has(node.path);
  const isModified = modified.has(node.path);
  const ext = node.name.includes('.') ? node.name.split('.').pop()?.toLowerCase() ?? '' : '';
  const accent =
    ext === 'tsx' || ext === 'ts'
      ? 'text-sky-300'
      : ext === 'css'
        ? 'text-pink-300'
        : ext === 'json'
          ? 'text-amber-300'
          : ext === 'md'
            ? 'text-zinc-400'
            : ext === 'svg'
              ? 'text-orange-300'
              : 'text-zinc-500';

  return (
    <li>
      <button
        type="button"
        onClick={() => onSelect(node.path)}
        aria-current={selected ? 'true' : undefined}
        title={node.path}
        className={cn(
          'group flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left text-[12.5px] transition-colors',
          selected
            ? 'bg-violet-500/15 text-violet-100'
            : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200',
        )}
        style={{ paddingLeft: indent + 18 }}
      >
        <Icon name="file" size={13} className={cn('shrink-0', selected ? 'text-violet-300' : accent)} />
        <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]">{node.name}</span>
        {isStreaming ? (
          <span
            aria-label="Écriture en cours"
            className="h-1.5 w-1.5 shrink-0 animate-pulse-dot rounded-full bg-violet-400"
          />
        ) : isModified ? (
          <span
            aria-label="Modifié par la génération"
            className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400"
          />
        ) : null}
      </button>
    </li>
  );
}

export function FileTree({ className }: { className?: string }) {
  const files = useBuilderStore((state) => state.files);
  const selectedPath = useBuilderStore((state) => state.selectedPath);
  const modifiedPaths = useBuilderStore((state) => state.modifiedPaths);
  const streamingPaths = useBuilderStore((state) => state.streamingPaths);
  const status = useBuilderStore((state) => state.status);
  const selectFile = useBuilderStore((state) => state.selectFile);
  const addFile = useBuilderStore((state) => state.addFile);
  const deleteFile = useBuilderStore((state) => state.deleteFile);

  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [newPath, setNewPath] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const tree = useMemo(() => buildTree(files), [files]);
  const modified = useMemo(() => new Set(modifiedPaths), [modifiedPaths]);
  const streaming = useMemo(() => new Set(streamingPaths), [streamingPaths]);
  const locked = status === 'streaming';
  const fileCount = Object.keys(files).length;

  const toggleDir = (path: string): void => {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const submitNewFile = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const normalized = normalizeNewFilePath(newPath);
    if (!normalized) {
      setFormError('Chemin invalide. Exemple : src/components/MonComposant.tsx ou public/logo.svg');
      return;
    }
    if (Object.prototype.hasOwnProperty.call(files, normalized)) {
      setFormError('Ce fichier existe déjà.');
      return;
    }
    const extension = normalized.split('.').pop()?.toLowerCase() ?? '';
    const initial =
      extension === 'json'
        ? '{}\n'
        : extension === 'tsx' || extension === 'ts'
          ? 'export {};\n'
          : extension === 'md'
            ? `# ${normalized.split('/').pop()?.replace(/\.md$/i, '') ?? 'Document'}\n`
            : '';
    if (addFile(normalized, initial)) {
      setNewPath('');
      setFormError(null);
      setAdding(false);
    } else {
      setFormError('Impossible d’ajouter ce fichier.');
    }
  };

  const handleDelete = (): void => {
    if (!selectedPath || selectedPath === 'src/App.tsx' || locked) return;
    if (typeof window !== 'undefined' && !window.confirm(`Supprimer « ${selectedPath} » ?`)) return;
    deleteFile(selectedPath);
  };

  return (
    <div className={cn('flex min-h-0 flex-col', className)}>
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-white/[0.06] px-3">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-400">
            Fichiers
          </span>
          <span className="rounded-full bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-zinc-400">
            {fileCount}
          </span>
        </div>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => {
              setAdding((value) => !value);
              setFormError(null);
            }}
            disabled={locked}
            title="Nouveau fichier"
            aria-label="Nouveau fichier"
            aria-pressed={adding}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/[0.07] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Icon name="plus" size={15} />
          </button>
          <button
            type="button"
            onClick={handleDelete}
            disabled={locked || !selectedPath || selectedPath === 'src/App.tsx'}
            title={selectedPath === 'src/App.tsx' ? 'src/App.tsx est le point d’entrée obligatoire' : 'Supprimer le fichier sélectionné'}
            aria-label="Supprimer le fichier sélectionné"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-rose-500/15 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-30"
          >
            <Icon name="trash" size={14} />
          </button>
        </div>
      </div>

      {adding ? (
        <form onSubmit={submitNewFile} className="shrink-0 space-y-1.5 border-b border-white/[0.06] px-3 py-2.5">
          <input
            autoFocus
            value={newPath}
            onChange={(event) => {
              setNewPath(event.target.value);
              setFormError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setAdding(false);
                setNewPath('');
                setFormError(null);
              }
            }}
            placeholder="src/components/Nouveau.tsx"
            aria-label="Chemin du nouveau fichier"
            spellCheck={false}
            autoComplete="off"
            className="h-8 w-full rounded-lg border border-white/10 bg-black/40 px-2.5 font-mono text-[11.5px] text-zinc-100 placeholder:text-zinc-600 focus:border-violet-400/60 focus:outline-none"
          />
          {formError ? <p className="text-[11px] leading-4 text-rose-300">{formError}</p> : null}
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-zinc-500">src/ ou public/ · extensions autorisées</span>
            <button
              type="submit"
              className="rounded-md bg-violet-500/90 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-violet-400"
            >
              Créer
            </button>
          </div>
        </form>
      ) : null}

      <nav aria-label="Arborescence du projet" className="min-h-0 flex-1 overflow-y-auto px-1.5 py-2">
        <ul className="space-y-0.5">
          {tree.children.map((node) => (
            <FileRow
              key={`${node.isDir ? 'd' : 'f'}:${node.path}`}
              node={node}
              depth={0}
              selectedPath={selectedPath}
              modified={modified}
              streaming={streaming}
              collapsed={collapsed}
              onToggle={toggleDir}
              onSelect={selectFile}
            />
          ))}
        </ul>
      </nav>

      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-white/[0.06] px-3 py-2 text-[10px] text-zinc-500">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-400" /> modifié
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-violet-400" /> en écriture
        </span>
        <span className="ml-auto">src/scenes · components · animations · public/models</span>
      </div>
    </div>
  );
}
