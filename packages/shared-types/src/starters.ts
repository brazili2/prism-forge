import {
  ALLOWED_DEPENDENCY_VERSIONS,
  SANDBOX_DEV_DEPENDENCIES,
  type GenerationMode,
} from './index';

/* ─────────────────────────────────────────────────────────────
 * starters.ts — scaffold virtuel Vite + React 18 + TS + Tailwind
 * Partagé par le Web (état initial du Builder) et l'API (contexte
 * de génération si le client n'envoie pas de brouillon).
 * 100 % frontend, aucune dépendance hors allowlist.
 * ───────────────────────────────────────────────────────────── */

export const STARTER_ENTRY = 'src/App.tsx';

function starterPackageJson(): string {
  return `${JSON.stringify(
    {
      name: 'prism-forge-project',
      private: true,
      version: '0.0.0',
      type: 'module',
      scripts: {
        dev: 'vite',
        build: 'tsc --noEmit && vite build',
        preview: 'vite preview',
        typecheck: 'tsc --noEmit',
      },
      dependencies: ALLOWED_DEPENDENCY_VERSIONS,
      devDependencies: SANDBOX_DEV_DEPENDENCIES,
    },
    null,
    2,
  )}\n`;
}

const INDEX_HTML = `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="theme-color" content="#07070c" />
    <meta name="description" content="Projet généré avec Prism Forge — application frontend temps réel." />
    <title>Prism Forge — Projet</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`;

const VITE_CONFIG = `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    target: 'es2020',
    sourcemap: false,
  },
});
`;

const TSCONFIG = `${JSON.stringify(
  {
    compilerOptions: {
      target: 'ES2020',
      useDefineForClassFields: true,
      lib: ['ES2020', 'DOM', 'DOM.Iterable'],
      module: 'ESNext',
      skipLibCheck: true,
      moduleResolution: 'bundler',
      allowImportingTsExtensions: true,
      resolveJsonModule: true,
      isolatedModules: true,
      noEmit: true,
      jsx: 'react-jsx',
      strict: true,
      noUnusedLocals: true,
      noUnusedParameters: true,
      noFallthroughCasesInSwitch: true,
    },
    include: ['src'],
  },
  null,
  2,
)}\n`;

const TAILWIND_CONFIG = `import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {},
  },
  plugins: [],
} satisfies Config;
`;

const POSTCSS_CONFIG = `export default {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
  },
};
`;

const MAIN_TSX = `import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

const container = document.getElementById('root');
if (!container) throw new Error('Élément #root introuvable dans index.html.');

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
`;

const INDEX_CSS = `@tailwind base;
@tailwind components;
@tailwind utilities;

:root {
  color-scheme: dark;
  font-family: ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
  font-synthesis: none;
  text-rendering: optimizeLegibility;
  -webkit-font-smoothing: antialiased;
}

html,
body,
#root {
  min-height: 100%;
}

body {
  margin: 0;
  background: #07070c;
  color: #f4f4f5;
}

:focus-visible {
  outline: 2px solid #a78bfa;
  outline-offset: 3px;
}

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
`;

const MODELS_README = `# public/models

Déposez ici vos modèles 3D locaux (\`.glb\`, \`.gltf\`, textures) via l'onglet Assets du Builder.

Règles :
- Les modèles doivent être chargés avec un chemin absolu : \`useGLTF('/models/mon-modele.glb')\`.
- Un fichier référencé mais absent bloque la validation (anti-asset cassé).
- Par défaut, Prism Forge privilégie les géométries procédurales : aucun modèle externe n'est nécessaire.
- Les fichiers binaires ne sont jamais générés par l'IA.
`;

const UI_2D_APP = `import { useState } from 'react';
import { StarterCard } from './components/StarterCard';

export default function App() {
  const [count, setCount] = useState(0);

  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-[#07070c] px-6 py-16 text-zinc-100">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-32 left-1/2 h-[26rem] w-[26rem] -translate-x-1/2 rounded-full bg-violet-600/25 blur-3xl"
      />
      <StarterCard count={count} onIncrement={() => setCount((value) => value + 1)} />
    </main>
  );
}
`;

const UI_2D_CARD = `export interface StarterCardProps {
  count: number;
  onIncrement: () => void;
}

export function StarterCard({ count, onIncrement }: StarterCardProps) {
  return (
    <section className="relative w-full max-w-md rounded-3xl border border-white/10 bg-zinc-900/70 p-8 shadow-2xl backdrop-blur-xl">
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-violet-300">Prism Forge · UI 2D</p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight text-white">Votre interface commence ici.</h1>
      <p className="mt-3 text-sm leading-relaxed text-zinc-400">
        Décrivez le composant, le dashboard ou le parcours à construire : le scaffold est prêt, la prochaine
        génération remplacera cet écran.
      </p>
      <button
        type="button"
        onClick={onIncrement}
        className="mt-6 inline-flex h-11 items-center gap-2 rounded-xl bg-violet-500 px-5 text-sm font-medium text-white transition-colors hover:bg-violet-400 active:bg-violet-600"
      >
        Interagir
        <span aria-live="polite" className="rounded-md bg-black/20 px-2 py-0.5 text-xs tabular-nums">
          {count}
        </span>
      </button>
    </section>
  );
}
`;

const SCENE_3D_APP = `import { Canvas } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { HeroScene } from './scenes/HeroScene';
import { Hud } from './components/Hud';

export default function App() {
  return (
    <main className="relative h-dvh w-full overflow-hidden bg-[#07070c] text-white">
      <div className="absolute inset-0" aria-hidden="true">
        <Canvas
          shadows
          dpr={[1, 2]}
          gl={{ antialias: true, powerPreference: 'high-performance', alpha: false }}
          camera={{ position: [0, 1.2, 5.2], fov: 42, near: 0.1, far: 100 }}
        >
          <color attach="background" args={['#07070c']} />
          <fog attach="fog" args={['#07070c', 8, 18]} />
          <ambientLight intensity={0.55} />
          <directionalLight position={[4, 6, 3]} intensity={2.2} castShadow shadow-mapSize={[1024, 1024]} />
          <HeroScene />
          <OrbitControls
            makeDefault
            enableDamping
            dampingFactor={0.06}
            minDistance={2.6}
            maxDistance={9}
            maxPolarAngle={Math.PI / 2.05}
          />
        </Canvas>
      </div>
      <Hud />
    </main>
  );
}
`;

const SCENE_3D_SCENE = `import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Float } from '@react-three/drei';
import type { Mesh } from 'three';
import { usePrefersReducedMotion } from '../animations/usePrefersReducedMotion';

export function HeroScene() {
  const mesh = useRef<Mesh>(null);
  const reducedMotion = usePrefersReducedMotion();

  useFrame((_, delta) => {
    if (!mesh.current || reducedMotion) return;
    const dt = Math.min(delta, 0.05);
    mesh.current.rotation.y += dt * 0.45;
    mesh.current.rotation.x += dt * 0.15;
  });

  return (
    <group position={[0, 0.25, 0]}>
      <Float speed={reducedMotion ? 0 : 1.3} rotationIntensity={0.25} floatIntensity={0.7}>
        <mesh ref={mesh} castShadow receiveShadow>
          <torusKnotGeometry args={[1, 0.32, 160, 24]} />
          <meshStandardMaterial color="#8b5cf6" roughness={0.24} metalness={0.68} />
        </mesh>
      </Float>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -1.35, 0]} receiveShadow>
        <circleGeometry args={[4.6, 64]} />
        <meshStandardMaterial color="#11111a" roughness={0.95} />
      </mesh>
    </group>
  );
}
`;

const SCENE_3D_HUD = `export function Hud() {
  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-5 sm:p-8">
      <header className="flex items-center justify-between gap-4">
        <p className="rounded-full border border-white/10 bg-black/30 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.2em] text-violet-200 backdrop-blur-md">
          Prism Forge · Scène 3D
        </p>
        <p className="hidden text-xs text-zinc-400 sm:block">Glisser pour orbiter · molette pour zoomer</p>
      </header>
      <div className="max-w-xl">
        <h1 className="text-balance text-4xl font-semibold tracking-tight text-white sm:text-6xl">
          Matière, lumière, mouvement.
        </h1>
        <p className="mt-4 max-w-md text-sm leading-relaxed text-zinc-300 sm:text-base">
          Scène procédurale de démonstration. Décrivez votre univers pour remplacer ce nœud par une création
          sur mesure.
        </p>
      </div>
    </div>
  );
}
`;

const REDUCED_MOTION_HOOK = `import { useEffect, useState } from 'react';

const QUERY = '(prefers-reduced-motion: reduce)';

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const media = window.matchMedia(QUERY);
    const update = () => setReduced(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  return reduced;
}
`;

const MOTION_APP = `import { useGsapReveal } from './animations/useGsapReveal';

const highlights = [
  { title: 'Rythme narratif', body: 'Des sections qui se dévoilent au scroll sans jamais bloquer la lecture.' },
  { title: 'Mouvement utile', body: 'Chaque transition guide le regard et met en valeur la proposition de valeur.' },
  { title: 'Accessible par défaut', body: 'Contrastes soignés, focus visibles et animations désactivées si nécessaire.' },
];

export default function App() {
  const scope = useGsapReveal<HTMLDivElement>();

  return (
    <div ref={scope} className="min-h-dvh overflow-x-hidden bg-[#07070c] text-zinc-100">
      <main className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col justify-center px-6 py-24 sm:px-10">
        <p
          data-reveal
          className="w-fit rounded-full border border-violet-400/30 bg-violet-500/10 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.2em] text-violet-200"
        >
          Prism Forge · Landing animée
        </p>
        <h1
          data-reveal
          className="mt-6 max-w-3xl text-balance text-5xl font-semibold leading-[0.95] tracking-tight text-white sm:text-7xl"
        >
          Une landing qui se ressent avant de se lire.
        </h1>
        <p data-reveal className="mt-6 max-w-xl text-lg leading-relaxed text-zinc-400">
          Le scaffold GSAP + ScrollTrigger + Framer Motion est prêt. Décrivez votre produit, votre ton et vos
          sections pour générer une page complète.
        </p>
        <div data-reveal className="mt-10 flex flex-wrap gap-3">
          <a
            href="#points"
            className="inline-flex h-12 items-center rounded-xl bg-violet-500 px-6 text-sm font-medium text-white transition-colors hover:bg-violet-400"
          >
            Découvrir
          </a>
          <span className="inline-flex h-12 items-center rounded-xl border border-white/10 px-6 text-sm text-zinc-300">
            GSAP + Framer Motion
          </span>
        </div>
      </main>

      <section id="points" className="mx-auto grid w-full max-w-6xl gap-4 px-6 pb-24 sm:grid-cols-3 sm:px-10">
        {highlights.map((item) => (
          <article
            key={item.title}
            data-reveal
            className="rounded-3xl border border-white/10 bg-white/[0.03] p-6 transition-colors hover:border-violet-400/30 hover:bg-white/[0.05]"
          >
            <h2 className="text-lg font-semibold text-white">{item.title}</h2>
            <p className="mt-2 text-sm leading-relaxed text-zinc-400">{item.body}</p>
          </article>
        ))}
      </section>
    </div>
  );
}
`;

const GSAP_REVEAL_HOOK = `import { useLayoutEffect, useRef } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

/**
 * Révèle les éléments [data-reveal] du scope au scroll.
 * - gsap.context + revert() : nettoie toutes les animations et ScrollTrigger.
 * - gsap.matchMedia : aucune animation si prefers-reduced-motion.
 */
export function useGsapReveal<T extends HTMLElement>() {
  const scope = useRef<T>(null);

  useLayoutEffect(() => {
    const root = scope.current;
    if (!root) return;

    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      const ctx = gsap.context(() => {
        gsap.from('[data-reveal]', {
          y: 36,
          opacity: 0,
          duration: 0.9,
          stagger: 0.12,
          ease: 'power3.out',
          scrollTrigger: {
            trigger: root,
            start: 'top 80%',
            once: true,
          },
        });
      }, root);
      return () => ctx.revert();
    });

    return () => mm.revert();
  }, []);

  return scope;
}
`;

const README = `# Projet Prism Forge

Application frontend 100 % statique générée avec Prism Forge.

## Démarrer

\`\`\`bash
pnpm install
pnpm dev
\`\`\`

## Build

\`\`\`bash
pnpm build
pnpm preview
\`\`\`

## Stack

- React 18 + TypeScript strict + Vite
- Tailwind CSS 3
- Three.js, React Three Fiber, Drei, GSAP, Framer Motion, clsx (déjà déclarés)

## Règles

- Aucun backend, aucune base de données, aucun appel réseau, aucune clé API.
- Aucun asset externe : visuels procéduraux ou fichiers locaux dans \`public/\`.
- Le point d'entrée est \`src/App.tsx\` (export default).
`;

/** Retourne une copie neuve des fichiers de départ pour un mode donné. */
export function createStarterFiles(mode: GenerationMode): Record<string, string> {
  const common: Record<string, string> = {
    'package.json': starterPackageJson(),
    'index.html': INDEX_HTML,
    'vite.config.ts': VITE_CONFIG,
    'tsconfig.json': TSCONFIG,
    'tailwind.config.ts': TAILWIND_CONFIG,
    'postcss.config.js': POSTCSS_CONFIG,
    'src/main.tsx': MAIN_TSX,
    'src/index.css': INDEX_CSS,
    'public/models/README.md': MODELS_README,
    'README.md': README,
  };

  if (mode === 'ui-2d') {
    return {
      ...common,
      'src/App.tsx': UI_2D_APP,
      'src/components/StarterCard.tsx': UI_2D_CARD,
    };
  }

  if (mode === '3d-scene') {
    return {
      ...common,
      'src/App.tsx': SCENE_3D_APP,
      'src/scenes/HeroScene.tsx': SCENE_3D_SCENE,
      'src/components/Hud.tsx': SCENE_3D_HUD,
      'src/animations/usePrefersReducedMotion.ts': REDUCED_MOTION_HOOK,
    };
  }

  return {
    ...common,
    'src/App.tsx': MOTION_APP,
    'src/animations/useGsapReveal.ts': GSAP_REVEAL_HOOK,
  };
}
