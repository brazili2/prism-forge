import type { ReactNode } from 'react';
import Link from 'next/link';
import { Icon } from '@/components/builder/Icon';

const BULLETS = [
  'Génération en streaming de scènes WebGL, shaders et interfaces React/Tailwind',
  'Validation automatique : zéro backend, zéro secret, zéro asset cassé',
  'Prévisualisation sandbox temps réel + export ZIP prêt à déployer',
];

export interface AuthShellProps {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer: ReactNode;
}

export function AuthShell({ title, subtitle, children, footer }: AuthShellProps) {
  return (
    <div className="relative flex min-h-dvh flex-col lg:grid lg:grid-cols-[1.05fr_1fr]">
      {/* Panneau marque (desktop) */}
      <aside className="relative hidden overflow-hidden border-r border-white/[0.06] bg-[#07070d] lg:flex lg:flex-col lg:justify-between lg:p-10 xl:p-14">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          <div className="absolute -left-24 -top-24 h-[420px] w-[420px] rounded-full bg-violet-600/25 blur-[110px]" />
          <div className="absolute -bottom-32 right-0 h-[460px] w-[460px] rounded-full bg-indigo-600/20 blur-[130px]" />
          <div className="pf-grid-bg pf-radial-fade absolute inset-0 opacity-70" />
        </div>

        <Link href="/" className="relative z-10 inline-flex w-fit items-center gap-2.5">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-indigo-500 shadow-[0_0_28px_-6px_rgba(139,92,246,0.9)]">
            <Icon name="cube" size={18} className="text-white" />
          </span>
          <span className="text-base font-semibold tracking-tight text-white">Prism Forge</span>
        </Link>

        <div className="relative z-10 max-w-lg">
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-violet-300/90">
            AI Builder · 3D &amp; Frontend
          </p>
          <h2 className="mt-4 text-3xl font-semibold leading-[1.15] tracking-tight text-white xl:text-4xl">
            De l’idée au <span className="pf-text-gradient">code frontend</span> en temps réel.
          </h2>
          <p className="mt-4 text-sm leading-relaxed text-zinc-400">
            Décrivez une scène 3D, une landing animée ou une interface. Prism Forge écrit les fichiers, les
            valide et les exécute dans un sandbox sécurisé — sans jamais générer de backend.
          </p>
          <ul className="mt-7 space-y-3">
            {BULLETS.map((bullet) => (
              <li key={bullet} className="flex items-start gap-2.5 text-[13px] leading-relaxed text-zinc-300">
                <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-violet-500/15 text-violet-300">
                  <Icon name="check" size={12} />
                </span>
                {bullet}
              </li>
            ))}
          </ul>
        </div>

        <p className="relative z-10 text-[11px] text-zinc-600">
          React 18 · Three.js · React Three Fiber · GSAP · Framer Motion · Tailwind CSS
        </p>
      </aside>

      {/* Formulaire */}
      <main className="relative flex flex-1 flex-col items-center justify-center px-5 py-10 sm:px-8">
        <div className="pointer-events-none absolute inset-0 overflow-hidden lg:hidden">
          <div className="absolute -top-32 left-1/2 h-80 w-80 -translate-x-1/2 rounded-full bg-violet-600/20 blur-[100px]" />
        </div>

        <div className="relative z-10 w-full max-w-sm">
          <Link href="/" className="mb-8 inline-flex items-center gap-2.5 lg:hidden">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500 to-indigo-500">
              <Icon name="cube" size={16} className="text-white" />
            </span>
            <span className="text-sm font-semibold tracking-tight text-white">Prism Forge</span>
          </Link>

          <h1 className="text-2xl font-semibold tracking-tight text-white">{title}</h1>
          <p className="mt-2 text-[13px] leading-relaxed text-zinc-400">{subtitle}</p>

          <div className="mt-7">{children}</div>
          <div className="mt-6 text-center text-[12.5px] text-zinc-500">{footer}</div>
        </div>
      </main>
    </div>
  );
}
