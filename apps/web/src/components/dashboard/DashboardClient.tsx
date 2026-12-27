'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  MODE_LABELS,
  type GenerationMode,
  type ProjectSummary,
  type UserDto,
} from '@prism-forge/shared-types';
import { Badge, Button, cn } from '@prism-forge/ui';
import { Icon, type IconName } from '@/components/builder/Icon';
import { ModeSelector } from '@/components/builder/ModeSelector';
import { ApiError, authApi, errorMessage, projectsApi } from '@/lib/api';
import { PROMPT_TEMPLATES, type PromptTemplate } from '@/lib/templates';
import { AgentDrawer } from '@/components/agent/AgentDrawer';

const MODE_ICON: Record<GenerationMode, IconName> = {
  'ui-2d': 'layout',
  '3d-scene': 'cube',
  'motion-landing': 'motion',
};

const dateFormatter = new Intl.DateTimeFormat('fr-FR', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '—' : dateFormatter.format(date);
}

export function DashboardClient() {
  const router = useRouter();

  const [user, setUser] = useState<UserDto | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [mode, setMode] = useState<GenerationMode>('3d-scene');
  const [creating, setCreating] = useState(false);
  const [templateBusy, setTemplateBusy] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [savingRename, setSavingRename] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);

  const closeAgent = useCallback(() => setAgentOpen(false), []);

  const load = useCallback(async (): Promise<void> => {
    setLoadError(null);
    try {
      const [me, list] = await Promise.all([authApi.me(), projectsApi.list()]);
      setUser(me.user);
      setProjects(list.projects);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return; // redirection gérée par apiFetch
      setLoadError(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const busy = creating || templateBusy !== null;

  const createBlank = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busy) return;
    setActionError(null);
    setCreating(true);
    try {
      const { project } = await projectsApi.create({
        ...(title.trim().length > 0 ? { title: title.trim() } : {}),
        mode,
      });
      router.push(`/builder?project=${encodeURIComponent(project.id)}`);
    } catch (error) {
      setActionError(errorMessage(error));
      setCreating(false);
    }
  };

  const createFromTemplate = async (template: PromptTemplate): Promise<void> => {
    if (busy) return;
    setActionError(null);
    setTemplateBusy(template.id);
    try {
      const { project } = await projectsApi.create({ title: template.title, mode: template.mode });
      router.push(`/builder?project=${encodeURIComponent(project.id)}&template=${encodeURIComponent(template.id)}`);
    } catch (error) {
      setActionError(errorMessage(error));
      setTemplateBusy(null);
    }
  };

  const handleLogout = async (): Promise<void> => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await authApi.logout();
    } catch {
      /* déconnexion best-effort : les cookies expireront d'eux-mêmes */
    }
    router.replace('/login');
    router.refresh();
  };

  const removeProject = async (project: ProjectSummary): Promise<void> => {
    if (deletingId) return;
    if (typeof window !== 'undefined' && !window.confirm(`Supprimer définitivement « ${project.title} » ?`)) return;
    setActionError(null);
    setDeletingId(project.id);
    try {
      await projectsApi.remove(project.id);
      setProjects((items) => items.filter((item) => item.id !== project.id));
      if (renamingId === project.id) setRenamingId(null);
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setDeletingId(null);
    }
  };

  const startRename = (project: ProjectSummary): void => {
    setRenamingId(project.id);
    setRenameValue(project.title);
    setActionError(null);
  };

  const submitRename = async (event: FormEvent<HTMLFormElement>, id: string): Promise<void> => {
    event.preventDefault();
    const value = renameValue.trim();
    if (!value || savingRename) return;
    setSavingRename(true);
    setActionError(null);
    try {
      const { project } = await projectsApi.update(id, { title: value });
      setProjects((items) =>
        items.map((item) =>
          item.id === id ? { ...item, title: project.title, updatedAt: project.updatedAt } : item,
        ),
      );
      setRenamingId(null);
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setSavingRename(false);
    }
  };

  const initials = (user?.name?.trim() || user?.email || '?').slice(0, 1).toUpperCase();

  return (
    <div className="relative min-h-dvh bg-ink-950 text-zinc-100">
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-40 left-1/4 h-[420px] w-[520px] rounded-full bg-violet-600/15 blur-[130px]" />
        <div className="pf-grid-bg pf-radial-fade absolute inset-0 opacity-50" />
      </div>

      {/* Barre supérieure */}
      <header className="relative z-20 border-b border-white/[0.07] bg-[#09090f]/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link href="/" className="inline-flex items-center gap-2.5" aria-label="Prism Forge — accueil">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500 to-indigo-500 shadow-[0_0_24px_-6px_rgba(139,92,246,0.9)]">
              <Icon name="cube" size={16} className="text-white" />
            </span>
            <span className="text-sm font-semibold tracking-tight text-white">Prism Forge</span>
          </Link>

          <div className="flex items-center gap-2 sm:gap-3">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setAgentOpen(true)}
              title="Ouvrir l’agent Continue"
              aria-label="Ouvrir Agent Continue"
            >
              <Icon name="terminal" size={14} />
              <span className="hidden sm:inline">Agent Continue</span>
            </Button>
            {user ? (
              <div className="flex items-center gap-2">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-xs font-semibold text-violet-200">
                  {initials}
                </span>
                <span className="hidden max-w-[220px] truncate text-xs text-zinc-400 sm:inline">
                  {user.name ?? user.email}
                </span>
              </div>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void handleLogout()}
              loading={loggingOut}
              title="Se déconnecter"
            >
              {!loggingOut ? <Icon name="logout" size={14} /> : null}
              <span className="hidden sm:inline">Déconnexion</span>
            </Button>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-violet-300/90">Tableau de bord</p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              {user?.name ? `Bonjour ${user.name.split(' ')[0]},` : 'Bonjour,'} que forgeons-nous aujourd’hui ?
            </h1>
            <p className="mt-2 max-w-xl text-[13px] leading-relaxed text-zinc-400">
              Créez un projet vierge ou partez d’un modèle pour générer une scène 3D, une landing animée ou une
              interface React/Tailwind complète.
            </p>
          </div>
        </div>

        {actionError ? (
          <div
            role="alert"
            className="mt-5 flex items-start gap-2 rounded-xl border border-rose-400/25 bg-rose-500/[0.08] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-rose-100"
          >
            <Icon name="alert" size={15} className="mt-0.5 shrink-0 text-rose-300" />
            <p className="min-w-0 flex-1">{actionError}</p>
            <button
              type="button"
              onClick={() => setActionError(null)}
              aria-label="Masquer l’erreur"
              className="shrink-0 rounded-md p-0.5 text-rose-300/70 hover:bg-white/[0.06] hover:text-rose-100"
            >
              <Icon name="x" size={13} />
            </button>
          </div>
        ) : null}

        {/* Création */}
        <section aria-label="Créer un projet" className="mt-7 grid gap-4 lg:grid-cols-[1.05fr_1fr]">
          <form
            onSubmit={(event) => void createBlank(event)}
            className="rounded-2xl border border-white/[0.08] bg-zinc-900/55 p-5 shadow-[0_24px_70px_-40px_rgba(0,0,0,0.9)] backdrop-blur-xl sm:p-6"
          >
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-violet-500/15 text-violet-200">
                <Icon name="plus" size={16} />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-white">Nouveau projet</h2>
                <p className="text-[11.5px] text-zinc-500">Un scaffold propre, prêt à être transformé par l’IA.</p>
              </div>
            </div>

            <div className="mt-5 space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="pf-project-title" className="block text-[12px] font-medium text-zinc-300">
                  Titre du projet <span className="font-normal text-zinc-500">(optionnel)</span>
                </label>
                <input
                  id="pf-project-title"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  maxLength={120}
                  placeholder="Ex. : Landing Aurora, Configurateur de montre…"
                  className="h-11 w-full rounded-xl border border-white/10 bg-black/30 px-3.5 text-sm text-zinc-100 placeholder:text-zinc-600 transition-colors focus:border-violet-400/60 focus:bg-black/45 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
                />
              </div>

              <div className="space-y-1.5">
                <span className="block text-[12px] font-medium text-zinc-300">Mode de génération</span>
                <ModeSelector value={mode} onChange={setMode} disabled={busy} />
              </div>

              <Button type="submit" variant="primary" size="md" loading={creating} disabled={busy} className="w-full">
                {!creating ? <Icon name="arrow-right" size={15} /> : null}
                {creating ? 'Création du projet…' : 'Créer et ouvrir le Builder'}
              </Button>
            </div>
          </form>

          <div className="rounded-2xl border border-white/[0.08] bg-zinc-900/55 p-5 shadow-[0_24px_70px_-40px_rgba(0,0,0,0.9)] backdrop-blur-xl sm:p-6">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-200">
                <Icon name="sparkles" size={16} />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-white">Démarrer depuis un modèle</h2>
                <p className="text-[11.5px] text-zinc-500">Un prompt de référence complet, prêt à ajuster.</p>
              </div>
            </div>

            <ul className="mt-4 space-y-2">
              {PROMPT_TEMPLATES.map((template) => (
                <li key={template.id}>
                  <button
                    type="button"
                    onClick={() => void createFromTemplate(template)}
                    disabled={busy}
                    className={cn(
                      'group flex w-full items-center gap-3 rounded-xl border border-white/[0.07] bg-white/[0.02] px-3.5 py-3 text-left transition-colors',
                      'hover:border-violet-400/35 hover:bg-violet-500/[0.06] disabled:cursor-not-allowed disabled:opacity-50',
                    )}
                  >
                    <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/[0.05] text-violet-200">
                      {templateBusy === template.id ? (
                        <span className="h-4 w-4 animate-spin rounded-full border-2 border-violet-300/70 border-t-transparent" />
                      ) : (
                        <Icon name={MODE_ICON[template.mode]} size={17} />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-[12.5px] font-semibold text-zinc-100">{template.title}</span>
                        <span className="hidden shrink-0 rounded-full border border-white/10 bg-black/20 px-1.5 py-0.5 text-[9.5px] font-medium uppercase tracking-wide text-zinc-400 sm:inline">
                          {MODE_LABELS[template.mode]}
                        </span>
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] text-zinc-500">{template.tagline}</span>
                    </span>
                    <Icon
                      name="arrow-right"
                      size={15}
                      className="shrink-0 text-zinc-600 transition-transform group-hover:translate-x-0.5 group-hover:text-violet-300"
                    />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Liste des projets */}
        <section aria-label="Mes projets" className="mt-10">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <h2 className="text-base font-semibold tracking-tight text-white">Mes projets</h2>
              <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[11px] font-medium tabular-nums text-zinc-400">
                {projects.length}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                void load();
              }}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium text-zinc-400 transition-colors hover:bg-white/[0.05] hover:text-zinc-200 disabled:opacity-40"
            >
              <Icon name="reset" size={13} />
              Actualiser
            </button>
          </div>

          {loadError ? (
            <div
              role="alert"
              className="mt-4 flex flex-col items-start gap-3 rounded-2xl border border-rose-400/25 bg-rose-500/[0.07] px-4 py-3.5 text-[12.5px] text-rose-100 sm:flex-row sm:items-center"
            >
              <p className="min-w-0 flex-1">Impossible de charger vos projets : {loadError}</p>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setLoading(true);
                  void load();
                }}
              >
                Réessayer
              </Button>
            </div>
          ) : null}

          {loading ? (
            <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-hidden="true">
              {[0, 1, 2].map((index) => (
                <div key={index} className="h-40 animate-pulse rounded-2xl border border-white/[0.06] bg-white/[0.03]" />
              ))}
            </div>
          ) : projects.length === 0 && !loadError ? (
            <div className="mt-4 flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.015] px-6 py-12 text-center">
              <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-violet-500/10 text-violet-300">
                <Icon name="folder-open" size={20} />
              </span>
              <p className="text-sm font-medium text-zinc-200">Aucun projet pour le moment</p>
              <p className="max-w-sm text-[12px] leading-relaxed text-zinc-500">
                Créez votre premier projet ci-dessus ou choisissez un modèle : votre code apparaîtra ici, prêt à
                être repris ou exporté.
              </p>
            </div>
          ) : (
            <ul className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {projects.map((project) => {
                const isRenaming = renamingId === project.id;
                const isDeleting = deletingId === project.id;
                return (
                  <li
                    key={project.id}
                    className="flex flex-col rounded-2xl border border-white/[0.08] bg-zinc-900/55 p-4 shadow-[0_20px_60px_-40px_rgba(0,0,0,0.9)] backdrop-blur-xl transition-colors hover:border-white/[0.14]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <Badge tone="violet">
                        <Icon name={MODE_ICON[project.mode]} size={11} />
                        {MODE_LABELS[project.mode]}
                      </Badge>
                      <span className="text-[10.5px] tabular-nums text-zinc-500">
                        {project.fileCount} fichier{project.fileCount > 1 ? 's' : ''}
                      </span>
                    </div>

                    <div className="mt-3 min-h-[44px]">
                      {isRenaming ? (
                        <form onSubmit={(event) => void submitRename(event, project.id)} className="flex items-center gap-1.5">
                          <input
                            autoFocus
                            value={renameValue}
                            onChange={(event) => setRenameValue(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === 'Escape') setRenamingId(null);
                            }}
                            maxLength={120}
                            aria-label="Nouveau titre du projet"
                            className="h-8 min-w-0 flex-1 rounded-lg border border-violet-400/40 bg-black/40 px-2 text-[12.5px] text-zinc-100 focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={savingRename || renameValue.trim().length === 0}
                            aria-label="Valider le nouveau titre"
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-violet-500/90 text-white hover:bg-violet-400 disabled:opacity-40"
                          >
                            <Icon name="check" size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingId(null)}
                            aria-label="Annuler le renommage"
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200"
                          >
                            <Icon name="x" size={14} />
                          </button>
                        </form>
                      ) : (
                        <h3 className="line-clamp-2 text-[13.5px] font-semibold leading-snug text-zinc-100">
                          {project.title}
                        </h3>
                      )}
                    </div>

                    <p className="mt-1.5 text-[11px] text-zinc-500">Modifié le {formatDate(project.updatedAt)}</p>

                    <div className="mt-4 flex items-center gap-1.5 border-t border-white/[0.06] pt-3">
                      <Button
                        variant="primary"
                        size="sm"
                        className="flex-1"
                        disabled={isDeleting}
                        onClick={() => router.push(`/builder?project=${encodeURIComponent(project.id)}`)}
                      >
                        <Icon name="code" size={13} />
                        Ouvrir
                      </Button>
                      <button
                        type="button"
                        onClick={() => startRename(project)}
                        disabled={isDeleting || isRenaming}
                        aria-label={`Renommer ${project.title}`}
                        title="Renommer"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/[0.07] hover:text-white disabled:opacity-40"
                      >
                        <Icon name="pencil" size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeProject(project)}
                        disabled={isDeleting}
                        aria-label={`Supprimer ${project.title}`}
                        title="Supprimer"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-40"
                      >
                        {isDeleting ? (
                          <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-rose-300/70 border-t-transparent" />
                        ) : (
                          <Icon name="trash" size={14} />
                        )}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <footer className="mt-12 border-t border-white/[0.06] pt-5 text-[11px] text-zinc-600">
          Prism Forge — les projets générés sont 100 % frontend, sans backend, sans clé API et sans données
          serveur dans le code produit.
        </footer>
      </main>

      <AgentDrawer
        open={agentOpen}
        onClose={closeAgent}
        context="Contexte : tableau de bord Prism Forge. Aucun projet ouvert dans l’éditeur."
      />
    </div>
  );
}
