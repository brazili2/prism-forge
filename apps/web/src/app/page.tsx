import Link from 'next/link';
import { cookies } from 'next/headers';
import {
  ALLOWED_DEPENDENCY_VERSIONS,
  GENERATION_MODES,
  MODE_DESCRIPTIONS,
  MODE_LABELS,
  type GenerationMode,
} from '@prism-forge/shared-types';
import { Icon, type IconName } from '@/components/builder/Icon';
import { PROMPT_TEMPLATES } from '@/lib/templates';

const MODE_ICONS: Record<GenerationMode, IconName> = {
  'ui-2d': 'layout',
  '3d-scene': 'cube',
  'motion-landing': 'motion',
};

const MODE_FEATURES: Record<GenerationMode, string[]> = {
  'ui-2d': [
    'Composants React + Tailwind accessibles au clavier',
    'Micro-interactions Framer Motion sobres',
    'États, formulaires, tableaux de bord, cartes produit',
  ],
  '3d-scene': [
    'Géométries procédurales Three.js / React Three Fiber',
    'Lumières équilibrées, OrbitControls, dispose propre',
    'Shaders, matériaux PBR, animations basées sur delta',
  ],
  'motion-landing': [
    'Scroll narratif GSAP + ScrollTrigger (scrub)',
    'Sections hero, fonctionnalités, tarifs, FAQ, footer',
    'Révélations accessibles, prefers-reduced-motion respecté',
  ],
};

const MODE_FILES: Record<GenerationMode, string[]> = {
  'ui-2d': ['src/components/', 'src/App.tsx'],
  '3d-scene': ['src/scenes/', 'public/models/'],
  'motion-landing': ['src/animations/', 'src/components/'],
};

const PIPELINE = [
  {
    step: '01',
    title: 'Décrivez',
    text: 'Un prompt en français, un mode (UI 2D, scène 3D, landing animée) ou l’un des trois modèles de référence.',
    icon: 'chat' as IconName,
  },
  {
    step: '02',
    title: 'Streaming en direct',
    text: 'L’orchestrateur LLM diffuse chaque fichier en SSE : l’arborescence et l’éditeur se remplissent token par token.',
    icon: 'bolt' as IconName,
  },
  {
    step: '03',
    title: 'Validation stricte',
    text: 'Anti-backend, anti-secrets, anti-assets cassés, allowlist de packages et de versions : rien d’invalide n’est conservé.',
    icon: 'shield' as IconName,
  },
  {
    step: '04',
    title: 'Aperçu & export',
    text: 'Le code s’exécute dans un sandbox isolé, puis s’exporte en ZIP prêt pour Vite, avec arborescence normalisée.',
    icon: 'cube' as IconName,
  },
];

const SECURITY_POINTS = [
  {
    title: 'Zéro backend, zéro secret',
    text: 'Les imports serveur (fs, http, express…), require, eval, process.env, fetch et WebSocket sont bloqués avant toute persistance.',
    icon: 'shield' as IconName,
  },
  {
    title: 'Sandbox opaque',
    text: 'Aperçu dans une iframe opaque sandbox="allow-scripts" : connexions limitées aux modules du preview et aux services locaux de développement.',
    icon: 'terminal' as IconName,
  },
  {
    title: 'Allowlist de dépendances',
    text: `React 18, Three.js, R3F, Drei, GSAP, Framer Motion et clsx — versions épinglées (${Object.keys(ALLOWED_DEPENDENCY_VERSIONS).length} packages).`,
    icon: 'code' as IconName,
  },
  {
    title: 'Assets vérifiés',
    text: 'Chaque import local, chaque /public et chaque URL CSS est résolu : un modèle ou une image manquante déclenche une erreur bloquante.',
    icon: 'eye' as IconName,
  },
];

const CRYSTAL_LINES = [
  { w: 'w-[58%]', c: 'bg-violet-400/80' },
  { w: 'w-[34%]', c: 'bg-zinc-600' },
  { w: 'w-[74%]', c: 'bg-sky-400/70' },
  { w: 'w-[46%]', c: 'bg-zinc-600' },
  { w: 'w-[62%]', c: 'bg-emerald-400/60' },
  { w: 'w-[28%]', c: 'bg-zinc-600' },
  { w: 'w-[52%]', c: 'bg-amber-300/70' },
  { w: 'w-[66%]', c: 'bg-zinc-600' },
  { w: 'w-[38%]', c: 'bg-sky-400/70' },
  { w: 'w-[44%]', c: 'bg-violet-400/80' },
  { w: 'w-[72%]', c: 'bg-zinc-600' },
  { w: 'w-[26%]', c: 'bg-zinc-700' },
];

export default function LandingPage() {
  const cookieStore = cookies();
  const hasSession = Boolean(cookieStore.get('pf_refresh')?.value || cookieStore.get('pf_access')?.value);
  const primaryHref = hasSession ? '/dashboard' : '/register';
  const primaryLabel = hasSession ? 'Ouvrir le Builder' : 'Essayer gratuitement';

  const templates = PROMPT_TEMPLATES.map((template) => {
    const target = `/builder?new=1&mode=${template.mode}&template=${template.id}`;
    return {
      ...template,
      href: hasSession ? target : `/register?next=${encodeURIComponent(target)}`,
    };
  });

  return (
    <div className="relative min-h-dvh overflow-x-clip bg-ink-950 text-zinc-100">
      {/* Décor de fond */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-48 left-1/2 h-[560px] w-[820px] -translate-x-1/2 rounded-full bg-violet-600/20 blur-[140px]" />
        <div className="absolute left-[-10%] top-[38%] h-[420px] w-[420px] rounded-full bg-indigo-600/10 blur-[120px]" />
        <div className="absolute right-[-8%] top-[62%] h-[420px] w-[420px] rounded-full bg-fuchsia-600/10 blur-[130px]" />
        <div className="pf-grid-bg pf-radial-fade absolute inset-0 opacity-60" />
      </div>

      {/* Navigation */}
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#06060a]/75 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href="/" className="inline-flex items-center gap-2.5" aria-label="Prism Forge — accueil">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500 to-indigo-500 shadow-[0_0_24px_-6px_rgba(139,92,246,0.9)]">
              <Icon name="cube" size={16} className="text-white" />
            </span>
            <span className="text-sm font-semibold tracking-tight text-white">Prism Forge</span>
          </Link>

          <nav aria-label="Navigation principale" className="hidden items-center gap-7 md:flex">
            <a href="#modes" className="text-[13px] text-zinc-400 transition-colors hover:text-white">
              Modes
            </a>
            <a href="#pipeline" className="text-[13px] text-zinc-400 transition-colors hover:text-white">
              Fonctionnement
            </a>
            <a href="#templates" className="text-[13px] text-zinc-400 transition-colors hover:text-white">
              Modèles
            </a>
            <a href="#securite" className="text-[13px] text-zinc-400 transition-colors hover:text-white">
              Sécurité
            </a>
          </nav>

          <div className="flex items-center gap-2">
            {hasSession ? (
              <Link
                href="/dashboard"
                className="inline-flex h-9 items-center gap-2 rounded-xl bg-violet-500 px-4 text-[13px] font-medium text-white shadow-[0_0_24px_-6px_rgba(139,92,246,0.8)] transition-colors hover:bg-violet-400"
              >
                Tableau de bord
                <Icon name="arrow-right" size={14} />
              </Link>
            ) : (
              <>
                <Link
                  href="/login"
                  className="hidden h-9 items-center rounded-xl px-3.5 text-[13px] font-medium text-zinc-300 transition-colors hover:bg-white/[0.06] hover:text-white sm:inline-flex"
                >
                  Se connecter
                </Link>
                <Link
                  href="/register"
                  className="inline-flex h-9 items-center gap-2 rounded-xl bg-violet-500 px-4 text-[13px] font-medium text-white shadow-[0_0_24px_-6px_rgba(139,92,246,0.8)] transition-colors hover:bg-violet-400"
                >
                  Essayer gratuitement
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="relative z-10">
        {/* ── Hero ─────────────────────────────────────────────── */}
        <section className="mx-auto max-w-6xl px-4 pb-10 pt-16 text-center sm:px-6 sm:pt-24">
          <div className="animate-fade-up">
            <span className="inline-flex items-center gap-2 rounded-full border border-violet-400/25 bg-violet-500/[0.08] px-3.5 py-1.5 text-[11.5px] font-medium text-violet-200">
              <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-violet-300" />
              AI Builder 100 % frontend · scènes 3D, shaders &amp; interfaces
            </span>
          </div>

          <h1 className="mx-auto mt-6 max-w-4xl animate-fade-up text-balance text-4xl font-semibold leading-[1.08] tracking-tight text-white [animation-delay:60ms] sm:text-5xl lg:text-6xl">
            Forgez des expériences <span className="pf-text-gradient">3D et frontend</span> en quelques secondes.
          </h1>

          <p className="mx-auto mt-5 max-w-2xl animate-fade-up text-pretty text-[15px] leading-relaxed text-zinc-400 [animation-delay:120ms] sm:text-base">
            Décrivez une scène WebGL temps réel, une landing animée au scroll ou une interface React/Tailwind :
            Prism Forge écrit les fichiers en streaming, les valide et les exécute dans un sandbox sécurisé. Sans
            jamais générer de backend.
          </p>

          <div className="mt-8 flex animate-fade-up flex-col items-center justify-center gap-3 [animation-delay:180ms] sm:flex-row">
            <Link
              href={primaryHref}
              className="inline-flex h-12 items-center gap-2 rounded-xl bg-violet-500 px-6 text-sm font-medium text-white shadow-[0_0_36px_-8px_rgba(139,92,246,0.9)] transition-colors hover:bg-violet-400"
            >
              {primaryLabel}
              <Icon name="arrow-right" size={16} />
            </Link>
            <a
              href="#templates"
              className="inline-flex h-12 items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-6 text-sm font-medium text-zinc-200 transition-colors hover:border-white/20 hover:bg-white/[0.07]"
            >
              <Icon name="sparkles" size={16} className="text-violet-300" />
              Voir les 3 modèles
            </a>
          </div>

          <dl className="mx-auto mt-10 grid max-w-2xl animate-fade-up grid-cols-2 gap-3 [animation-delay:240ms] sm:grid-cols-4">
            {[
              { value: `${GENERATION_MODES.length} modes`, label: 'UI 2D · 3D · Motion' },
              { value: `${Object.keys(ALLOWED_DEPENDENCY_VERSIONS).length} packages`, label: 'allowlist versionnée' },
              { value: '0 backend', label: 'dans le code généré' },
              { value: 'SSE', label: 'streaming fichier par fichier' },
            ].map((stat) => (
              <div
                key={stat.label}
                className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2.5 backdrop-blur"
              >
                <dt className="text-[15px] font-semibold tracking-tight text-white">{stat.value}</dt>
                <dd className="mt-0.5 text-[10.5px] text-zinc-500">{stat.label}</dd>
              </div>
            ))}
          </dl>

          {/* Aperçu du Builder (maquette CSS) */}
          <div className="relative mx-auto mt-14 max-w-5xl animate-fade-up text-left [animation-delay:300ms]">
            <div
              aria-hidden="true"
              className="absolute -inset-x-8 -top-8 bottom-4 -z-10 rounded-[40px] bg-gradient-to-br from-violet-600/25 via-indigo-600/10 to-transparent blur-3xl"
            />
            <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#0b0b12]/90 shadow-[0_50px_120px_-40px_rgba(0,0,0,0.95)] backdrop-blur-xl">
              <div className="flex h-10 items-center justify-between border-b border-white/[0.07] bg-white/[0.02] px-4">
                <div className="flex items-center gap-1.5" aria-hidden="true">
                  <span className="h-2.5 w-2.5 rounded-full bg-rose-400/70" />
                  <span className="h-2.5 w-2.5 rounded-full bg-amber-300/70" />
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/70" />
                </div>
                <span className="hidden font-mono text-[10.5px] text-zinc-500 sm:inline">
                  builder · crystal-orbit · 3d-scene
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-200">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-300" />
                  Aperçu temps réel
                </span>
              </div>

              <div className="grid h-[360px] grid-cols-1 sm:grid-cols-[1.05fr_1fr_1.2fr] md:h-[400px]">
                {/* Chat */}
                <div className="hidden min-h-0 flex-col border-r border-white/[0.06] bg-[#0a0a11] sm:flex">
                  <div className="flex h-9 items-center gap-2 border-b border-white/[0.06] px-3 text-[11px] font-medium text-zinc-400">
                    <Icon name="sparkles" size={13} className="text-violet-300" />
                    Assistant Prism
                  </div>
                  <div className="flex-1 space-y-3 overflow-hidden p-3">
                    <div className="ml-auto max-w-[92%] rounded-2xl rounded-br-md bg-violet-500/20 px-3 py-2 text-[11px] leading-relaxed text-violet-50 ring-1 ring-inset ring-violet-400/20">
                      Crée une scène 3D de cristal flottant avec un HUD minimaliste, lumières violet/cyan et
                      OrbitControls.
                    </div>
                    <div className="max-w-[94%] rounded-2xl rounded-tl-md border border-white/[0.07] bg-white/[0.03] px-3 py-2 text-[11px] leading-relaxed text-zinc-300">
                      Je génère la scène et ses composants.
                      <div className="mt-2 space-y-1.5 font-mono text-[10px]">
                        <div className="flex items-center gap-1.5 rounded-md border border-emerald-400/20 bg-emerald-500/[0.07] px-2 py-1 text-emerald-200">
                          <Icon name="check" size={10} /> src/scenes/CrystalScene.tsx
                        </div>
                        <div className="flex items-center gap-1.5 rounded-md border border-emerald-400/20 bg-emerald-500/[0.07] px-2 py-1 text-emerald-200">
                          <Icon name="check" size={10} /> src/components/Hud.tsx
                        </div>
                        <div className="flex items-center gap-1.5 rounded-md border border-violet-400/25 bg-violet-500/[0.08] px-2 py-1 text-violet-200">
                          <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-violet-300" />
                          src/App.tsx · écriture…
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="border-t border-white/[0.06] p-2.5">
                    <div className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-black/30 px-3 py-2">
                      <span className="text-[10.5px] text-zinc-600">Décrivez votre prochaine idée…</span>
                      <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-violet-500 text-white">
                        <Icon name="send" size={11} />
                      </span>
                    </div>
                  </div>
                </div>

                {/* Éditeur */}
                <div className="hidden min-h-0 flex-col border-r border-white/[0.06] bg-[#0b0b12] sm:flex">
                  <div className="flex h-9 items-center gap-2 border-b border-white/[0.06] px-3 font-mono text-[10.5px] text-zinc-400">
                    <Icon name="code" size={13} className="text-zinc-500" />
                    src/scenes/CrystalScene.tsx
                  </div>
                  <div className="flex-1 space-y-2.5 overflow-hidden p-4">
                    {CRYSTAL_LINES.map((line, index) => (
                      <div key={index} className="flex items-center gap-3">
                        <span className="w-3 shrink-0 text-right font-mono text-[9.5px] text-zinc-700">
                          {index + 1}
                        </span>
                        <span className={`h-2 rounded-full ${line.w} ${line.c} opacity-80`} />
                      </div>
                    ))}
                  </div>
                </div>

                {/* Aperçu 3D */}
                <div className="relative flex min-h-0 items-center justify-center overflow-hidden bg-[radial-gradient(circle_at_50%_45%,#221a44_0%,#08080f_72%)]">
                  <div className="pf-grid-bg pf-radial-fade absolute inset-0 opacity-50" aria-hidden="true" />
                  <div
                    aria-hidden="true"
                    className="relative h-24 w-24 rotate-45 rounded-[22px] bg-gradient-to-br from-violet-300 via-violet-500 to-indigo-700 shadow-[0_0_90px_-8px_rgba(139,92,246,0.95)] motion-safe:animate-spin [animation-duration:16s] sm:h-28 sm:w-28"
                  >
                    <div className="absolute inset-3 rounded-[15px] border border-white/30 bg-gradient-to-br from-white/25 to-transparent" />
                    <div className="absolute inset-x-3 top-1/2 h-px bg-white/25" />
                  </div>
                  <div className="absolute left-3 top-3 rounded-full border border-white/10 bg-black/40 px-2.5 py-1 font-mono text-[9.5px] text-zinc-300 backdrop-blur">
                    dpr [1, 2] · 60 fps
                  </div>
                  <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/45 px-3 py-2 text-[10px] text-zinc-300 backdrop-blur">
                    <span className="inline-flex items-center gap-1.5">
                      <Icon name="cube" size={11} className="text-violet-300" /> OrbitControls
                    </span>
                    <span className="hidden items-center gap-1.5 md:inline-flex">
                      <Icon name="shield" size={11} className="text-emerald-300" /> Validé
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Icon name="pause" size={11} /> Pause
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── Modes ────────────────────────────────────────────── */}
        <section id="modes" className="mx-auto max-w-6xl scroll-mt-24 px-4 py-20 sm:px-6">
          <div className="max-w-2xl">
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-violet-300/90">Modes de génération</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
              Trois modes, un même contrat de qualité.
            </h2>
            <p className="mt-3 text-[14px] leading-relaxed text-zinc-400">
              Chaque mode applique un guide de prompt dédié : géométries procédurales et lumières équilibrées pour
              la 3D, animations basées sur delta, accessibilité et respect de prefers-reduced-motion partout.
            </p>
          </div>

          <div className="mt-10 grid gap-4 lg:grid-cols-3">
            {GENERATION_MODES.map((mode) => (
              <article
                key={mode}
                className="flex flex-col rounded-2xl border border-white/[0.08] bg-zinc-900/50 p-6 backdrop-blur-xl transition-colors hover:border-violet-400/25"
              >
                <div className="flex items-center justify-between">
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-violet-500/15 text-violet-200">
                    <Icon name={MODE_ICONS[mode]} size={19} />
                  </span>
                  <span className="rounded-full border border-white/10 bg-black/20 px-2 py-0.5 font-mono text-[10px] text-zinc-500">
                    {mode}
                  </span>
                </div>
                <h3 className="mt-4 text-lg font-semibold tracking-tight text-white">{MODE_LABELS[mode]}</h3>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-zinc-400">{MODE_DESCRIPTIONS[mode]}</p>

                <ul className="mt-5 flex-1 space-y-2.5">
                  {MODE_FEATURES[mode].map((feature) => (
                    <li key={feature} className="flex items-start gap-2 text-[12.5px] leading-relaxed text-zinc-300">
                      <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-violet-500/15 text-violet-300">
                        <Icon name="check" size={10} />
                      </span>
                      {feature}
                    </li>
                  ))}
                </ul>

                <div className="mt-5 flex flex-wrap gap-1.5 border-t border-white/[0.06] pt-4">
                  {MODE_FILES[mode].map((file) => (
                    <span
                      key={file}
                      className="rounded-md border border-white/[0.08] bg-black/25 px-2 py-0.5 font-mono text-[10px] text-zinc-400"
                    >
                      {file}
                    </span>
                  ))}
                </div>

                <Link
                  href={hasSession ? `/builder?new=1&mode=${mode}` : `/register?next=${encodeURIComponent(`/builder?new=1&mode=${mode}`)}`}
                  className="mt-5 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-violet-300 transition-colors hover:text-violet-200"
                >
                  Lancer le Builder en {MODE_LABELS[mode]}
                  <Icon name="arrow-right" size={13} />
                </Link>
              </article>
            ))}
          </div>
        </section>

        {/* ── Pipeline ─────────────────────────────────────────── */}
        <section id="pipeline" className="border-y border-white/[0.06] bg-white/[0.015]">
          <div className="mx-auto max-w-6xl scroll-mt-24 px-4 py-20 sm:px-6">
            <div className="max-w-2xl">
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-violet-300/90">Fonctionnement</p>
              <h2 className="mt-3 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
                Du prompt au code exécutable, sans rupture.
              </h2>
              <p className="mt-3 text-[14px] leading-relaxed text-zinc-400">
                Le parseur d’artefacts est incrémental : il décode les entités XML coupées entre deux chunks,
                normalise les chemins et applique les limites de taille et de nombre de fichiers.
              </p>
            </div>

            <ol className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
              {PIPELINE.map((item) => (
                <li
                  key={item.step}
                  className="relative flex flex-col rounded-2xl border border-white/[0.08] bg-[#0b0b12]/80 p-5 backdrop-blur"
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-violet-500/15 text-violet-200">
                      <Icon name={item.icon} size={17} />
                    </span>
                    <span className="font-mono text-[11px] tracking-widest text-zinc-600">{item.step}</span>
                  </div>
                  <h3 className="mt-4 text-[15px] font-semibold text-white">{item.title}</h3>
                  <p className="mt-1.5 text-[12.5px] leading-relaxed text-zinc-400">{item.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ── Modèles ──────────────────────────────────────────── */}
        <section id="templates" className="mx-auto max-w-6xl scroll-mt-24 px-4 py-20 sm:px-6">
          <div className="max-w-2xl">
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-violet-300/90">Prompts de référence</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
              Trois modèles pour démarrer en quelques secondes.
            </h2>
            <p className="mt-3 text-[14px] leading-relaxed text-zinc-400">
              Chaque modèle est un prompt complet et testé : il décrit la direction artistique, la structure des
              fichiers et les contraintes techniques attendues par la validation Prism Forge.
            </p>
          </div>

          <div className="mt-10 grid gap-5 lg:grid-cols-3">
            {templates.map((template) => (
              <article
                key={template.id}
                className="flex flex-col rounded-2xl border border-white/[0.08] bg-gradient-to-b from-zinc-900/70 to-zinc-900/35 p-6 backdrop-blur-xl transition-colors hover:border-violet-400/30"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-violet-400/25 bg-violet-500/10 px-2.5 py-1 text-[10.5px] font-medium text-violet-200">
                    <Icon name={MODE_ICONS[template.mode]} size={12} />
                    {MODE_LABELS[template.mode]}
                  </span>
                  <span className="font-mono text-[10px] text-zinc-600">{template.id}</span>
                </div>

                <h3 className="mt-4 text-lg font-semibold leading-snug tracking-tight text-white">{template.title}</h3>
                <p className="mt-1 text-[11.5px] font-medium text-violet-300/90">{template.tagline}</p>
                <p className="mt-3 text-[12.5px] leading-relaxed text-zinc-400">{template.description}</p>

                <ul className="mt-4 flex-1 space-y-2">
                  {template.highlights.map((highlight) => (
                    <li key={highlight} className="flex items-start gap-2 text-[12px] leading-relaxed text-zinc-300">
                      <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-300">
                        <Icon name="check" size={10} />
                      </span>
                      {highlight}
                    </li>
                  ))}
                </ul>

                <Link
                  href={template.href}
                  className="mt-6 inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-4 text-[12.5px] font-medium text-zinc-100 transition-colors hover:border-violet-400/40 hover:bg-violet-500/15"
                >
                  {hasSession ? 'Générer ce modèle' : 'Créer un compte et générer'}
                  <Icon name="arrow-right" size={14} />
                </Link>
              </article>
            ))}
          </div>
        </section>

        {/* ── Sécurité ─────────────────────────────────────────── */}
        <section id="securite" className="border-y border-white/[0.06] bg-white/[0.015]">
          <div className="mx-auto grid max-w-6xl scroll-mt-24 gap-10 px-4 py-20 sm:px-6 lg:grid-cols-[1fr_1.05fr] lg:items-center">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-violet-300/90">Sécurité par conception</p>
              <h2 className="mt-3 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
                Un code généré que vous pouvez <span className="pf-text-gradient">déployer les yeux fermés</span>.
              </h2>
              <p className="mt-4 text-[14px] leading-relaxed text-zinc-400">
                La validation s’exécute sur le projet fusionné avant toute persistance. En cas d’erreur bloquante,
                rien n’est enregistré et l’interface signale précisément le fichier et la ligne à corriger.
              </p>

              <div className="mt-7 grid gap-4 sm:grid-cols-2">
                {SECURITY_POINTS.map((point) => (
                  <div key={point.title} className="rounded-2xl border border-white/[0.07] bg-[#0b0b12]/70 p-4">
                    <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-violet-500/15 text-violet-200">
                      <Icon name={point.icon} size={15} />
                    </span>
                    <h3 className="mt-3 text-[13px] font-semibold text-white">{point.title}</h3>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-zinc-400">{point.text}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-4">
              <div className="rounded-2xl border border-white/[0.08] bg-[#0b0b12]/85 p-5 shadow-[0_30px_80px_-40px_rgba(0,0,0,0.9)] backdrop-blur-xl">
                <div className="flex items-center gap-2 text-[12px] font-semibold text-zinc-200">
                  <Icon name="shield" size={15} className="text-emerald-300" />
                  Sandbox d’exécution
                </div>
                <ul className="mt-3 space-y-2 font-mono text-[11px] text-zinc-400">
                  <li className="flex items-center justify-between gap-3 rounded-lg bg-black/25 px-3 py-1.5">
                    <span>iframe sandbox</span>
                    <span className="text-emerald-300">&quot;allow-scripts&quot; seul</span>
                  </li>
                  <li className="flex items-center justify-between gap-3 rounded-lg bg-black/25 px-3 py-1.5">
                    <span>CSP runtime</span>
                    <span className="text-emerald-300">CDN allowlist + localhost dev</span>
                  </li>
                  <li className="flex items-center justify-between gap-3 rounded-lg bg-black/25 px-3 py-1.5">
                    <span>Origine du code généré</span>
                    <span className="text-emerald-300">opaque (&quot;null&quot;)</span>
                  </li>
                  <li className="flex items-center justify-between gap-3 rounded-lg bg-black/25 px-3 py-1.5">
                    <span>WebGL perdu</span>
                    <span className="text-emerald-300">overlay + restauration</span>
                  </li>
                </ul>
              </div>

              <div className="rounded-2xl border border-white/[0.08] bg-[#0b0b12]/85 p-5 shadow-[0_30px_80px_-40px_rgba(0,0,0,0.9)] backdrop-blur-xl">
                <div className="flex items-center gap-2 text-[12px] font-semibold text-zinc-200">
                  <Icon name="code" size={15} className="text-violet-300" />
                  Dépendances autorisées (versions épinglées)
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {Object.entries(ALLOWED_DEPENDENCY_VERSIONS).map(([name, version]) => (
                    <span
                      key={name}
                      className="rounded-lg border border-white/[0.08] bg-black/25 px-2.5 py-1 font-mono text-[10.5px] text-zinc-300"
                    >
                      {name}
                      <span className="text-zinc-600">@{version}</span>
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── CTA final ────────────────────────────────────────── */}
        <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <div className="relative overflow-hidden rounded-3xl border border-violet-400/20 bg-gradient-to-br from-violet-600/[0.18] via-indigo-600/[0.08] to-transparent px-6 py-12 text-center sm:px-12 sm:py-16">
            <div aria-hidden="true" className="pf-grid-bg pf-radial-fade absolute inset-0 opacity-40" />
            <div className="relative">
              <h2 className="mx-auto max-w-2xl text-balance text-3xl font-semibold tracking-tight text-white sm:text-4xl">
                Votre prochaine scène 3D commence par une phrase.
              </h2>
              <p className="mx-auto mt-4 max-w-xl text-[14px] leading-relaxed text-zinc-400">
                Créez votre compte, décrivez votre idée et récupérez un projet React/TypeScript complet, validé,
                prévisualisable et exportable en ZIP.
              </p>
              <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Link
                  href={primaryHref}
                  className="inline-flex h-12 items-center gap-2 rounded-xl bg-violet-500 px-7 text-sm font-medium text-white shadow-[0_0_36px_-8px_rgba(139,92,246,0.9)] transition-colors hover:bg-violet-400"
                >
                  {hasSession ? 'Ouvrir le Builder' : 'Créer mon compte gratuitement'}
                  <Icon name="arrow-right" size={16} />
                </Link>
                {!hasSession ? (
                  <Link
                    href="/login"
                    className="inline-flex h-12 items-center rounded-xl border border-white/10 bg-white/[0.03] px-7 text-sm font-medium text-zinc-200 transition-colors hover:border-white/20 hover:bg-white/[0.07]"
                  >
                    J’ai déjà un compte
                  </Link>
                ) : null}
              </div>
            </div>
          </div>
        </section>

        <footer className="border-t border-white/[0.06]">
          <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 py-8 text-center sm:flex-row sm:px-6 sm:text-left">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500 to-indigo-500">
                <Icon name="cube" size={14} className="text-white" />
              </span>
              <span className="text-[12.5px] font-semibold text-zinc-200">Prism Forge</span>
            </div>
            <p className="text-[11.5px] leading-relaxed text-zinc-500">
              React 18 · Three.js · React Three Fiber · Drei · GSAP · Framer Motion · Tailwind CSS — projets générés
              100 % frontend.
            </p>
            <p className="text-[11px] text-zinc-600">© {new Date().getFullYear()} Prism Forge</p>
          </div>
        </footer>
      </main>
    </div>
  );
}
