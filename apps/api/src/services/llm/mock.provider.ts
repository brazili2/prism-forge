import { GENERATION_MODES, type GenerationMode } from '@prism-forge/shared-types';
import {
  LlmProviderError,
  type LlmMessage,
  type LlmProvider,
  type LlmRequestOptions,
  type LlmStreamPart,
} from './types';

/* ─────────────────────────────────────────────────────────────
 * MockProvider — fixture déterministe pour les tests du parseur incrémental
 * et du SSE. Le factory de l'API n'active pas les fixtures en développement :
 * sans provider réel, la génération échoue explicitement au lieu de renvoyer Crystal.
 * ───────────────────────────────────────────────────────────── */

const MOCK_3D_APP = `import { useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Float, OrbitControls } from '@react-three/drei';
import type { Mesh } from 'three';

function Crystal() {
  const mesh = useRef<Mesh>(null);

  useFrame((_, delta) => {
    if (!mesh.current) return;
    const dt = Math.min(delta, 0.05);
    mesh.current.rotation.y += dt * 0.45;
    mesh.current.rotation.x += dt * 0.16;
  });

  return (
    <Float speed={1.3} rotationIntensity={0.3} floatIntensity={0.8}>
      <mesh ref={mesh} castShadow receiveShadow>
        <icosahedronGeometry args={[1.25, 0]} />
        <meshStandardMaterial color="#8b5cf6" roughness={0.2} metalness={0.72} />
      </mesh>
    </Float>
  );
}

export default function App() {
  return (
    <main className="relative h-dvh w-full overflow-hidden bg-[#07070c] text-white">
      <div className="absolute inset-0" aria-hidden="true">
        <Canvas
          shadows
          dpr={[1, 2]}
          gl={{ antialias: true, powerPreference: 'high-performance', alpha: false }}
          camera={{ position: [0, 1.4, 5], fov: 42 }}
        >
          <color attach="background" args={['#07070c']} />
          <fog attach="fog" args={['#07070c', 8, 18]} />
          <ambientLight intensity={0.55} />
          <directionalLight position={[4, 6, 3]} intensity={2.3} castShadow shadow-mapSize={[1024, 1024]} />
          <Crystal />
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -1.45, 0]} receiveShadow>
            <circleGeometry args={[5, 64]} />
            <meshStandardMaterial color="#101018" roughness={0.95} />
          </mesh>
          <OrbitControls makeDefault enableDamping dampingFactor={0.06} maxPolarAngle={Math.PI / 2.05} />
        </Canvas>
      </div>
      <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-6 sm:p-10">
        <p className="w-fit rounded-full border border-white/10 bg-black/30 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.2em] text-violet-200 backdrop-blur-md">
          Prism Forge · Démo 3D
        </p>
        <div className="max-w-xl">
          <h1 className="text-4xl font-semibold tracking-tight sm:text-6xl">Cristal procédural</h1>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-zinc-300 sm:text-base">
            Scène Three.js / React Three Fiber générée en mode démonstration. Glissez pour orbiter.
          </p>
        </div>
      </div>
    </main>
  );
}
`;

const MOCK_UI_APP = `import { useMemo, useState } from 'react';
import clsx from 'clsx';

type Filter = 'toutes' | 'actives' | 'terminees';

interface Task {
  id: number;
  label: string;
  done: boolean;
}

const INITIAL_TASKS: Task[] = [
  { id: 1, label: 'Cadrer la direction artistique', done: true },
  { id: 2, label: 'Composer le tableau de bord', done: false },
  { id: 3, label: 'Vérifier les états accessibles', done: false },
];

export default function App() {
  const [tasks, setTasks] = useState<Task[]>(INITIAL_TASKS);
  const [filter, setFilter] = useState<Filter>('toutes');
  const [draft, setDraft] = useState('');

  const visible = useMemo(() => {
    if (filter === 'actives') return tasks.filter((task) => !task.done);
    if (filter === 'terminees') return tasks.filter((task) => task.done);
    return tasks;
  }, [filter, tasks]);

  const addTask = () => {
    const label = draft.trim();
    if (!label) return;
    setTasks((current) => [...current, { id: Date.now(), label, done: false }]);
    setDraft('');
  };

  return (
    <main className="min-h-dvh bg-[#f6f5f2] px-5 py-14 text-zinc-900">
      <section className="mx-auto w-full max-w-xl rounded-3xl border border-zinc-200 bg-white p-6 shadow-xl shadow-zinc-900/5 sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-violet-600">Prism Forge · Démo UI</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Fil de travail</h1>

        <form
          className="mt-6 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            addTask();
          }}
        >
          <label htmlFor="task" className="sr-only">Nouvelle tâche</label>
          <input
            id="task"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Ajouter une tâche…"
            className="h-11 flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-4 text-sm outline-none focus:border-violet-400"
          />
          <button type="submit" className="h-11 rounded-xl bg-zinc-900 px-4 text-sm font-medium text-white hover:bg-zinc-700">
            Ajouter
          </button>
        </form>

        <div role="tablist" aria-label="Filtrer les tâches" className="mt-5 flex gap-2">
          {(['toutes', 'actives', 'terminees'] as const).map((value) => (
            <button
              key={value}
              role="tab"
              aria-selected={filter === value}
              onClick={() => setFilter(value)}
              className={clsx(
                'rounded-full px-3 py-1.5 text-xs font-medium capitalize transition-colors',
                filter === value ? 'bg-violet-600 text-white' : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200',
              )}
            >
              {value}
            </button>
          ))}
        </div>

        <ul className="mt-5 space-y-2">
          {visible.map((task) => (
            <li key={task.id}>
              <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-zinc-100 px-4 py-3 hover:bg-zinc-50">
                <input
                  type="checkbox"
                  checked={task.done}
                  onChange={() =>
                    setTasks((current) =>
                      current.map((item) => (item.id === task.id ? { ...item, done: !item.done } : item)),
                    )
                  }
                  className="h-4 w-4 accent-violet-600"
                />
                <span className={clsx('text-sm', task.done && 'text-zinc-400 line-through')}>{task.label}</span>
              </label>
            </li>
          ))}
        </ul>
        {visible.length === 0 ? <p className="mt-5 text-sm text-zinc-500">Aucune tâche dans ce filtre.</p> : null}
      </section>
    </main>
  );
}
`;

const MOCK_MOTION_APP = `import { useLayoutEffect, useRef } from 'react';
import gsap from 'gsap';

const FEATURES = [
  { title: 'Clarté', body: 'Un récit en trois temps, lisible sur mobile comme sur grand écran.' },
  { title: 'Rythme', body: 'Des révélations mesurées qui accompagnent la lecture sans la ralentir.' },
  { title: 'Impact', body: 'Un appel à l’action clair, unique et accessible au clavier.' },
];

export default function App() {
  const root = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const node = root.current;
    if (!node) return;
    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      const ctx = gsap.context(() => {
        gsap.from('[data-animate]', {
          y: 28,
          opacity: 0,
          duration: 0.8,
          stagger: 0.1,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
        });
      }, node);
      return () => ctx.revert();
    });
    return () => mm.revert();
  }, []);

  return (
    <div ref={root} className="min-h-dvh overflow-x-hidden bg-[#09090f] text-white">
      <main className="relative mx-auto flex min-h-dvh max-w-5xl flex-col justify-center px-6 py-24">
        <div aria-hidden="true" className="pointer-events-none absolute -left-24 top-16 h-72 w-72 rounded-full bg-violet-600/25 blur-3xl" />
        <p data-animate className="w-fit rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs uppercase tracking-[0.2em] text-violet-200">
          Prism Forge · Démo Motion
        </p>
        <h1 data-animate className="mt-6 max-w-3xl text-balance text-5xl font-semibold leading-[0.95] tracking-tight sm:text-7xl">
          Le mouvement au service du message.
        </h1>
        <p data-animate className="mt-6 max-w-xl text-lg leading-relaxed text-zinc-400">
          Landing de démonstration animée avec GSAP. Décrivez votre produit pour générer une narration complète.
        </p>
        <div className="mt-12 grid gap-4 sm:grid-cols-3">
          {FEATURES.map((feature) => (
            <article data-animate key={feature.title} className="rounded-3xl border border-white/10 bg-white/[0.03] p-6">
              <h2 className="text-lg font-semibold">{feature.title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-zinc-400">{feature.body}</p>
            </article>
          ))}
        </div>
      </main>
    </div>
  );
}
`;

const MOCK_APPS: Record<GenerationMode, string> = {
  'ui-2d': MOCK_UI_APP,
  '3d-scene': MOCK_3D_APP,
  'motion-landing': MOCK_MOTION_APP,
};

function escapeXmlAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function detectMode(messages: LlmMessage[]): GenerationMode {
  const user = [...messages].reverse().find((message) => message.role === 'user')?.content ?? '';
  const match = /\[MODE\]\s*\n?\s*(ui-2d|3d-scene|motion-landing)/.exec(user);
  const candidate = match?.[1];
  return (GENERATION_MODES as readonly string[]).includes(candidate ?? '') ? (candidate as GenerationMode) : '3d-scene';
}

function detectTitle(messages: LlmMessage[]): string {
  const user = [...messages].reverse().find((message) => message.role === 'user')?.content ?? '';
  const match = /<user_request>\s*([\s\S]*?)\s*<\/user_request>/.exec(user);
  const raw = (match?.[1] ?? 'Démo Prism Forge').replace(/\s+/g, ' ').trim();
  return raw.length > 70 ? `${raw.slice(0, 67)}…` : raw;
}

export class MockProvider implements LlmProvider {
  readonly name = 'mock';
  private readonly delayMs: number;
  private readonly fixtureMode: boolean;

  constructor(delayMs = 8, options: { fixtureMode?: boolean } = {}) {
    this.delayMs = delayMs;
    // Fixture mode is opt-in for tests. A normal dev server must never present
    // a canned Crystal response as if it had generated the requested project.
    this.fixtureMode = options.fixtureMode ?? true;
  }

  async *streamCompletion(messages: LlmMessage[], options: LlmRequestOptions): AsyncGenerator<LlmStreamPart, void, void> {
    if (!this.fixtureMode) {
      throw new LlmProviderError(
        'Le provider configuré est « mock » : il ne génère pas de projets personnalisés. Configurez LLM_PROVIDER=openai ou anthropic avec la clé correspondante.',
        { retryable: false },
      );
    }
    const mode = detectMode(messages);
    const title = escapeXmlAttr(detectTitle(messages));
    const xml = `<artifact type="code" mode="${mode}" title="${title}">\n<file path="src/App.tsx">\n${MOCK_APPS[mode]}</file>\n</artifact>`;
    const chunks = Array.from(xml).reduce<string[]>((acc, _char, index, chars) => {
      if (index % 43 === 0) acc.push(chars.slice(index, index + 43).join(''));
      return acc;
    }, []);

    for (const chunk of chunks) {
      if (options.signal.aborted) throw options.signal.reason ?? new Error('ABORTED');
      if (this.delayMs > 0) await abortableSleep(this.delayMs, options.signal);
      yield { type: 'text', text: chunk };
    }
    const completionTokens = Math.ceil(xml.length / 4);
    yield { type: 'usage', usage: { promptTokens: 420, completionTokens, totalTokens: 420 + completionTokens } };
  }
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason ?? new Error('ABORTED'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new Error('ABORTED'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
