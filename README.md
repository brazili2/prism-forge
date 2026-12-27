# Prism Forge

> **Plateforme SaaS « 100 % Frontend AI Builder »** — décrivez en français une interface, une scène 3D
> temps réel ou une landing animée ; Prism Forge génère un projet React/TypeScript autonome, le prévisualise
> dans une sandbox WebGL isolée, le rend éditable (Monaco) et l'exporte en ZIP.
> Les projets générés ne contiennent **jamais** de backend, de base de données, de secret ni d'appel réseau.

| Mode | Usage | Bibliothèques disponibles dans la sandbox |
| --- | --- | --- |
| `ui-2d` | Interfaces, dashboards, HUD, canvas 2D | React, Tailwind, framer-motion, clsx |
| `3d-scene` | Scènes WebGL interactives | three, @react-three/fiber, @react-three/drei |
| `motion-landing` | Landings narratives animées | GSAP + ScrollTrigger, framer-motion, three/R3F |

---

## 1. Fonctionnalités

- **Génération en streaming (SSE)** : `POST /v1/generate/stream` relaie les tokens du LLM et les événements
  incrémentaux (`start`, `status`, `artifact_start`, `file_start`, `file_delta`, `file_end`, `artifact_end`,
  `validation`, `done`, `error`) sans buffering (Nginx `proxy_buffering off`, `X-Accel-Buffering: no`).
- **Parseur XML incrémental** (`codeParser.service.ts`) : le contenu d'un fichier est du texte brut jusqu'à
  `</file>` (aucun échappement requis dans les délimiteurs), les entités XML sont décodées même coupées entre
  deux chunks, les blocs incomplets sont retenus puis repris au chunk suivant.
- **Validation anti-backend / anti-secrets / anti-assets cassés** (`validator.service.ts`, 16 codes d'erreur) :
  imports serveur (`express`, `fs`, `prisma`…), `fetch`/`WebSocket`/`EventSource`, `eval`, `require`, clés
  (`sk-…`, AWS, JWT…), imports locaux ou assets `public/` manquants, dépendances hors allowlist, chemins interdits.
  Un projet invalide est refusé en `422 VALIDATION_FAILED` avant toute persistance.
- **Mise à jour partielle** : l'IA ne renvoie que les fichiers complets modifiés ; l'orchestrateur fusionne
  (brouillon édité dans le Builder > base > scaffold), persiste et renvoie `modifiedPaths`.
- **Builder** : chat, arborescence (`src/scenes/`, `src/components/`, `src/animations/`, `public/models/`),
  éditeur Monaco **auto-hébergé** (`/monaco/vs`, fallback `<textarea>` après 9 s), aperçu sandbox, toolbar
  responsive (desktop / tablette / mobile), **Pause / Play / Reset Orbit**, console, panneau de validation,
  export ZIP (JSZip) avec `package.json` (dépendances épinglées), `index.html`, `vite.config.ts`, `README.md`.
- **Sandbox WebGL isolée** : `<iframe sandbox="allow-scripts">` (origine opaque, sans `allow-same-origin`),
  runtime `public/sandbox/runtime.html` (import map esm.sh + Babel standalone + Tailwind CDN), **CSP interne
  limitée aux CDN du runtime et aux services localhost en développement**, protocole `postMessage`, gestion
  `webglcontextlost`, ErrorBoundary, DeviceToolbar.
- **Comptes & projets** : JWT d'accès 15 min en cookie `httpOnly`, refresh token 7 jours **rotatif** avec
  détection de réutilisation et révocation de famille, dashboard, 3 templates de référence.
- **Assets 3D** : upload direct navigateur → S3/R2 par **URL présignée** (10 min, 25 Mo max, extensions/MIME
  contrôlés, clé non devinable) ; aucun binaire ne transite par l'API.

## 2. Stack & versions

Node ≥ 20.11 · pnpm 9.12.2 · Turborepo 2 · TypeScript 5.5 · React 18.3.1 · Next.js 14.2.15 (App Router) ·
Tailwind 3.4 · Zustand 4.5 · Monaco 0.50 (`@monaco-editor/react` 4.6) · Fastify 4.28 · Prisma 5.16 ·
PostgreSQL 16 · Redis 7 · zod 3.23 · ioredis 5.4 · AWS SDK S3 3.609 · Vitest 1.6 ·
three 0.160.1 / @react-three/fiber 8.15.19 / drei 9.99.0 / GSAP 3.12.5 / framer-motion 11.0.8 (sandbox).

## 3. Architecture du monorepo

```text
prism-forge/
├─ apps/
│  ├─ api/                          # Fastify 4 + Prisma 5 + Redis (TypeScript → CommonJS)
│  │  ├─ prisma/
│  │  │  ├─ schema.prisma           # User, RefreshToken, Project, ProjectAsset
│  │  │  └─ migrations/20261225000000_init/migration.sql
│  │  ├─ src/
│  │  │  ├─ config/                 # env.ts (zod), prisma.ts, redis.ts
│  │  │  ├─ plugins/auth.ts         # décorateur authenticate (JWT cookie/Bearer)
│  │  │  ├─ prompts/system.prompt.ts# prompt système dynamique (3 modes)
│  │  │  ├─ routes/                 # auth.routes.ts, projects.routes.ts, generate.routes.ts
│  │  │  ├─ services/
│  │  │  │  ├─ codeParser.service.ts
│  │  │  │  ├─ validator.service.ts
│  │  │  │  ├─ storage.service.ts
│  │  │  │  ├─ project.service.ts
│  │  │  │  └─ llm/                 # types, factory, openai, anthropic, mock, orchestrator.service
│  │  │  ├─ utils/                  # auth.ts (cookies/refresh), http.ts, sse.ts
│  │  │  ├─ app.ts                  # buildApp() testable (injection Prisma/Redis/LLM/storage)
│  │  │  └─ server.ts               # listen + arrêt gracieux (SIGTERM/SIGINT)
│  │  ├─ tests/                     # 6 suites, 102 tests (dont intégration HTTP/SSE complète)
│  │  └─ Dockerfile                 # cibles dev / build / runner
│  └─ web/                          # Next.js 14 App Router + Tailwind + Zustand
│     ├─ public/
│     │  ├─ sandbox/runtime.html    # runtime sandbox (CSP interne, postMessage)
│     │  └─ monaco/vs/              # Monaco auto-hébergé (généré par scripts/copy-monaco.mjs)
│     ├─ scripts/copy-monaco.mjs
│     ├─ src/
│     │  ├─ app/                    # page.tsx (landing), login, register, dashboard, builder
│     │  ├─ components/auth/        # AuthShell, AuthForm
│     │  ├─ components/builder/     # BuilderShell, BuilderTopbar, ChatPanel, FileTree, CodeEditor,
│     │  │                          # PreviewPane, DeviceToolbar, ConsolePanel, ValidationPanel,
│     │  │                          # ExportButton, ModeSelector, WebGLErrorBoundary, Icon
│     │  ├─ components/dashboard/   # DashboardClient
│     │  ├─ hooks/useAiStream.ts    # client SSE (fetch + ReadableStream, POST)
│     │  ├─ lib/                    # api.ts, sse.ts (+ sse.test.ts), zip.ts, templates.ts
│     │  ├─ stores/builder.store.ts # Zustand (fichiers, brouillon, rollback, validation)
│     │  └─ middleware.ts           # garde de routes + CSP/en-têtes de sécurité
│     └─ Dockerfile                 # cibles dev / builder / runner (standalone)
├─ packages/
│  ├─ shared-types/                 # types, constantes/limits, starters, ALLOWED_* (source de vérité)
│  └─ ui/                           # Button, Badge, Panel, Spinner, cn (consommé via transpilePackages)
├─ infrastructure/
│  ├─ docker/                       # docker-compose.dev.yml, docker-compose.prod.yml
│  ├─ nginx/                        # nginx.dev.conf, nginx.prod.conf, prism-app.conf (SSE + TLS)
│  └─ k8s/base/                     # kustomize : namespace, configmap, secret.example, deployments,
│                                   # services, ingress, hpa, pdb, api-migrate-job
├─ scripts/                         # check-bundle.mjs, check-csp.mjs
├─ docs/                            # QA-ACCEPTANCE.md, REFERENCE-PROMPTS.md
├─ .github/workflows/               # ci.yml, deploy.yml
├─ .env.example · .env.production.example · .dockerignore
└─ package.json · pnpm-workspace.yaml · turbo.json · tsconfig.base.json
```

### Flux de génération

```text
Builder (useAiStream.ts, POST /api/v1/generate/stream)
   │  { prompt, mode, projectId?, title?, files? (brouillon) }
   ▼
Nginx  location = /api/v1/generate/stream   (proxy_buffering off, gzip off, 300 s)
   ▼
Fastify  generate.routes.ts  →  rate-limit Redis (8/min)  →  orchestrateGeneration()
   ├─ prompt système dynamique (mode, fichiers existants, règles de mise à jour partielle)
   ├─ provider LLM (openai | openai_compatible | anthropic | mock) - clé strictement serveur
   ├─ codeParser incrémental → événements file_start / file_delta / file_end
   ├─ fusion fichiers existants + fichiers modifiés
   ├─ validator (anti-backend / anti-secrets / anti-assets) → événement validation
   └─ persistance Prisma → événement done { projectId, files, modifiedPaths, validation }
   ▼
Builder : Application des deltas en direct, validation, preview sandbox, export ZIP
```

### API HTTP

| Méthode & route | Rôle |
| --- | --- |
| `POST /v1/auth/register` · `login` · `refresh` · `logout`, `GET /v1/auth/me` | Comptes, cookies `pf_access` (15 min) / `pf_refresh` (7 j, rotation), rate-limit 15/min |
| `GET/POST /v1/projects`, `GET/PATCH/DELETE /v1/projects/:id` | Projets (200 max/utilisateur), validation des fichiers au PATCH/POST |
| `POST /v1/projects/:id/assets/presign`, `DELETE /v1/projects/:id/assets/:assetId` | Upload S3/R2 présigné (10 min) et suppression d'asset |
| `POST /v1/generate/stream` | Génération SSE (8/min/utilisateur) |
| `GET /healthz`, `GET /readyz` | Liveness / readiness (PostgreSQL `SELECT 1` + Redis `PING`) |

> Derrière Nginx (prod), l'API est exposée sous `/api/v1/...` (le préfixe `/api` est retiré).
> En dev Next réécrit `/api/*` → `API_INTERNAL_URL` (`http://localhost:4000`).

### Fichiers clés

| Fichier | Rôle |
| --- | --- |
| `apps/web/src/hooks/useAiStream.ts` | Client SSE `fetch` + `ReadableStream` (POST, cookies, parsing incrémental, reconnexion/abort) |
| `apps/web/src/lib/sse.ts` | `SseParser` (blocs `event:`/`data:`, multi-lignes, ignore `data:` vide, CRLF) |
| `apps/api/src/services/codeParser.service.ts` | Parseur incrémental des artefacts `<artifact>` / `<file path="…">` |
| `apps/api/src/prompts/system.prompt.ts` | Prompt système dynamique (3 modes, géométries procédurales, DPR `[1, 2]`, `dispose`, `delta`, accessibilité, SVG inline, sortie XML stricte, mise à jour partielle) |
| `apps/api/src/services/llm/orchestrator.service.ts` | Orchestration provider → parseur → validation → événements SSE → résultat |
| `apps/web/src/stores/builder.store.ts` | État du Builder (fichiers, brouillon, snapshot de rollback, `markSaved`, validation) |
| `apps/web/public/sandbox/runtime.html` | Runtime sandbox : import map esm.sh, Babel, Tailwind CDN, CSP interne, pont `postMessage` |
| `apps/web/src/middleware.ts` | Garde `/dashboard` & `/builder` + CSP stricte des pages (hors sandbox/Monaco) |

## 4. Démarrage rapide

### 4.1 Prérequis

- Node.js ≥ 20.11 et pnpm 9.12 (`corepack enable` puis `corepack prepare pnpm@9.12.2 --activate`)
- Docker + Docker Compose v2 (pour PostgreSQL, Redis, stockage S3 local et les images)

### 4.2 Développement local (hot reload)

```bash
cp .env.example .env                 # défauts : LLM_PROVIDER=mock, MinIO/Silo local, Postgres/Redis locaux
pnpm install
# Services d'infrastructure uniquement (Postgres 16, Redis 7, Silo S3-compatible + bucket) :
docker compose -f infrastructure/docker/docker-compose.dev.yml up -d postgres redis silo silo-init
pnpm --filter @prism-forge/api prisma:generate
pnpm --filter @prism-forge/api prisma:deploy    # applique la migration initiale
pnpm dev                                        # shared-types (watch) + API :4000 + Web :3000
```

> Les scripts `prisma:*` passent par `apps/api/scripts/prisma.mjs`, qui charge `apps/api/.env` puis le `.env`
> racine (sans jamais écraser une variable déjà définie) : la CLI Prisma lit bien `DATABASE_URL` depuis la
> racine du monorepo. `prisma:deploy` échoue en `P1001` si PostgreSQL n'est pas démarré
> (`pnpm --filter @prism-forge/api prisma:deploy` après `docker compose … up -d postgres`).

Ouvrir <http://localhost:3000> → **Créer un compte** → dashboard → Builder.
Pour les tests, le `MockProvider` diffuse une fixture XML réaliste afin d’exercer le parseur, SSE et sandbox.
En développement normal, `LLM_PROVIDER=mock` refuse explicitement les générations personnalisées ; choisissez
`openai` (ou `openai_compatible` + `LLM_BASE_URL`) ou `anthropic` et configurez la clé correspondante pour produire vos projets.

### 4.3 Pile Docker de développement (tout-en-un)

```bash
cp .env.example .env
pnpm infra:dev        # docker compose -f infrastructure/docker/docker-compose.dev.yml --env-file .env up --build
```

| URL | Service |
| --- | --- |
| <http://localhost:8080> | **Point d'entrée** Nginx (`/` → Web, `/api` → API, SSE non bufferisé) |
| <http://localhost:3000> | Next.js en direct (dev) |
| <http://localhost:4000> | Fastify en direct (`/healthz`, `/readyz`) |
| <http://localhost:9001> | Console Silo (stockage S3-compatible, ex-MinIO) |

> `minio/minio` n'est plus publié sur Docker Hub (fin 2025) ; la pile utilise **Silo** (`pgsty/silo`), fork
> communautaire maintenu du serveur MinIO, compatible S3, `MINIO_*` et console. Les URLs d'upload présignées
> sont signées avec `S3_PUBLIC_ENDPOINT=http://localhost:9000` (joignable par le navigateur) tandis que l'API
> appelle `http://silo:9000` en interne.

### 4.4 Production — Docker Compose + Nginx TLS

```bash
cp .env.production.example .env.production   # renseigner secrets, domaine, endpoint S3/R2
# Déposer fullchain.pem / privkey.pem dans le volume `nginx-certs` (ou monter vos certificats)
docker compose -f infrastructure/docker/docker-compose.prod.yml --env-file .env.production up -d --build
```

- Services : `postgres`, `redis`, `migrate` (one-shot `prisma migrate deploy`), `api`, `web`, `nginx` (80/443).
- Seul Nginx publie des ports ; l'API et le Web ne sont pas exposés sur l'hôte.
- Stockage objet **externe** (Cloudflare R2, AWS S3, MinIO géré) : `S3_ENDPOINT` doit être joignable par l'API,
  `S3_PUBLIC_BASE_URL` est l'URL publique de lecture des objets.
- `NODE_ENV=production` impose `JWT_SECRET` ≥ 48 caractères aléatoires et `COOKIE_SECURE=true` (l'API refuse
  de démarrer sinon).

### 4.5 Kubernetes

```bash
# 1) Namespace, configmap, deployments, services, ingress, hpa, pdb
kubectl apply -k infrastructure/k8s/base

# 2) Secret prism-secrets : à créer hors dépôt (secret.example.yaml documente sa forme ;
#    ne jamais appliquer le modèle tel quel). Exemple :
kubectl -n prism-forge create secret generic prism-secrets \
  --from-literal=DATABASE_URL='postgresql://…' --from-literal=REDIS_URL='redis://…' \
  --from-literal=JWT_SECRET="$(openssl rand -base64 48)" --from-literal=OPENAI_API_KEY='sk-…' \
  --from-literal=S3_ENDPOINT='https://…' --from-literal=S3_PUBLIC_ENDPOINT='' \
  --from-literal=S3_ACCESS_KEY_ID='…' --from-literal=S3_SECRET_ACCESS_KEY='…'

# 3) Migration Prisma (Job one-shot) avant le premier déploiement
kubectl -n prism-forge apply -f infrastructure/k8s/base/api-migrate-job.yaml
kubectl -n prism-forge wait --for=condition=complete job/api-migrate --timeout=300s
```

- `kustomization.yaml` porte les images (`kustomize edit set image …`) ; l'Ingress suppose `ingress-nginx` +
  `cert-manager` et à adapter le domaine (`app.example.com`) dans `ingress.yaml` et `configmap.yaml`.
- Pods non-root, `readOnlyRootFilesystem`, `seccompProfile: RuntimeDefault`, namespace en Pod Security
  `restricted`, 2 réplicas minimum, HPA 2→8 (API), PDB, probes `/healthz` `/readyz` (API) et `/login` (Web).
- Le workflow `deploy.yml` automatise migration → apply → rollout → vérification.

## 5. Variables d'environnement

Modèles complets : [`.env.example`](.env.example) (local / compose dev) et
[`.env.production.example`](.env.production.example). Variables principales :

| Variable | Défaut / exemple | Notes |
| --- | --- | --- |
| `NODE_ENV` | `development` | `production` exige `JWT_SECRET` ≥ 48 car. et `COOKIE_SECURE=true` |
| `DATABASE_URL` | `postgresql://prism:prism@localhost:5432/prism?schema=public` | PostgreSQL |
| `REDIS_URL` | `redis://localhost:6379` | Rate-limit distribué |
| `JWT_SECRET`, `JWT_ACCESS_TTL`, `JWT_REFRESH_TTL_DAYS` | secret de dev, `15m`, `7` | Cookies `pf_access` / `pf_refresh` |
| `CORS_ORIGINS`, `COOKIE_DOMAIN`, `COOKIE_SECURE` | `http://localhost:3000,http://localhost:8080`, vide, `false` | `true` en prod |
| `LLM_PROVIDER` | `mock` | `openai` (optionnellement `LLM_BASE_URL`), `openai_compatible` (`LLM_BASE_URL` requis) \| `anthropic` |
| `LLM_MODEL`, `LLM_BASE_URL`, `LLM_API_KEY` | `gpt-4o-mini`, vide, vide | Endpoint OpenAI-compatible (Groq, OpenRouter, Ollama…) ; `LLM_API_KEY` prioritaire sur `OPENAI_API_KEY` |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `LLM_MAX_OUTPUT_TOKENS`, `LLM_TIMEOUT_MS` | —, —, `12000`, `180000` | Clés **strictement serveur** |
| `MOCK_LLM_DELAY_MS` | `8` | Cadence de diffusion du provider mock |
| `MAX_FILES_PER_GENERATION`, `MAX_FILE_BYTES`, `MAX_TOTAL_BYTES` | `40`, `200000`, `1200000` | Limites parseur/validation |
| `RATE_LIMIT_GENERATE_PER_MIN`, `RATE_LIMIT_AUTH_PER_MIN` | `8`, `15` | Par utilisateur / IP (Redis) |
| `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT` | `http://localhost:9000`, vide | Endpoint API / endpoint de signature navigateur |
| `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE` | `prism-assets`, `us-east-1`, `minioadmin`, `minioadmin`, `true` | S3 / R2 / Silo |
| `S3_PUBLIC_BASE_URL` | `http://localhost:9000/prism-assets` | Lecture publique des objets |
| `NEXT_PUBLIC_API_BASE`, `NEXT_PUBLIC_SANDBOX_URL` | `/api`, `/sandbox/runtime.html` | **Figés au build** Next |
| `API_INTERNAL_URL` | `http://localhost:4000` | Rewrites Next (dev) |
| `REGISTRY`, `IMAGE_TAG` | `ghcr.io/your-org`, `latest` | Images compose prod |

## 6. Sécurité

- **Défense en profondeur contre le code généré** : 1) prompt système interdisant backend/réseau/secrets,
  2) validation statique serveur (blocage `422`), 3) sandbox iframe `allow-scripts` sans `allow-same-origin`
  (origine opaque, stockage et cookies inaccessibles) avec CSP interne limitée aux CDN du runtime et aux
  services localhost de développement, 4) CSP stricte des pages de l'application.
- **CSP des pages** (middleware Next, vérifiée en CI par `scripts/check-csp.mjs`) :
  `default-src 'self'; script-src 'self' 'unsafe-inline'` (sans `'unsafe-eval'` en production) ;
  `style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self';
  worker-src 'self' blob:; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self';
  frame-ancestors 'none'` + `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`.
- **Sandbox** : `/sandbox/*` n'hérite pas de la CSP des pages (meta CSP propre : `esm.sh`, `cdn.jsdelivr.net`,
  `cdn.tailwindcss.com`, localhost:3000 et localhost:4000 en développement), est encadrable same-origin (`X-Frame-Options: SAMEORIGIN`,
  `Cache-Control: no-store`). Monaco est servi same-origin depuis `/monaco/vs`.
- **Sessions** : JWT court en cookie `httpOnly` SameSite=Lax (+ Secure en prod), refresh token opaque haché
  (SHA-256) en base, rotation à chaque refresh, réutilisation détectée → révocation de toute la famille.
  CSRF couvert par SameSite=Lax + API JSON same-origin. Mots de passe bcrypt (cost 12, 10 caractères min).
- **Secrets** : seuls l'API détient les clés LLM/S3 ; aucune clé `NEXT_PUBLIC_*` secrète ; la sandbox et le ZIP
  exporté ne contiennent que du code frontend. `.env*` exclu du dépôt et du contexte Docker.
- **Uploads** : validation stricte (nom sans chemin ni `..`, 120 car. max, ASCII, 8 extensions/MIME autorisés,
  25 Mo max, SVG refusé), clé `projects/<userId>/<projectId>/<uuid>-<fichier>` non devinable, URL présignée 10 min.
- **Transport** : HSTS (Nginx prod), TLS 1.2/1.3, `server_tokens off`, `helmet` sur l'API, en-têtes de sécurité
  Next, rate-limit Redis, `bodyLimit` 4,5 Mo, Nginx `client_max_body_size 6m`.

## 7. Tests & qualité

```bash
pnpm --filter @prism-forge/shared-types build
pnpm --filter @prism-forge/api prisma:generate
pnpm --filter @prism-forge/api test        # 6 suites · 102 tests (parseur, validateur, prompts, orchestrateur, stockage, HTTP/SSE)
pnpm --filter @prism-forge/web test        # SseParser · 6 tests
pnpm typecheck                             # tous les workspaces
NEXT_STANDALONE=0 pnpm --filter @prism-forge/web build   # Windows sans privilège symlink ; en CI/Linux : build standalone
node scripts/check-bundle.mjs web-build.log             # budgets First Load JS (bloquant en CI)
node scripts/check-csp.mjs                              # CSP, en-têtes, garde de routes (bloquant en CI)
```

- Tests d'intégration HTTP : vraie application Fastify (plugins, cookies, JWT, rate-limit, validation, SSE)
  branchée sur un Prisma en mémoire — aucun service externe requis (`tests/http.integration.test.ts`).
- Critères QA mesurables (TTFB SSE, budgets de bundle, FPS, CSP, sécurité, SLO) :
  **[`docs/QA-ACCEPTANCE.md`](docs/QA-ACCEPTANCE.md)**.
- 3 prompts de référence et leurs critères d'acceptation : **[`docs/REFERENCE-PROMPTS.md`](docs/REFERENCE-PROMPTS.md)**.

## 8. CI/CD

- **`ci.yml`** (push `main`, PR) :
  - `quality` : `pnpm install --frozen-lockfile` → Prisma generate → typecheck → tests API + Web → build Next
    standalone → budgets de bundle → contrôle CSP/en-têtes sur serveur standalone → artifact du log en échec.
  - `docker` : build des images API et Web (sans push, cache GHA), `docker compose config` dev + prod,
    rendu `kubectl kustomize` des manifestes.
- **`deploy.yml`** (tag `v*.*.*` ou `workflow_dispatch` avec `image_tag`) : build & push GHCR
  (`prism-forge-api`, `prism-forge-web`, tags version + `latest`), puis sur l'environnement `production`
  (secret `KUBE_CONFIG`) : Job `api-migrate` → attente complétion → `kustomize edit set image` + `kubectl apply -k`
  → `rollout status` API/Web → inventaire post-déploiement. Rollback = `workflow_dispatch` avec le tag précédent
  (ou `kubectl rollout undo`).

## 9. Choix techniques & limites connues

- **`NEXT_STANDALONE=0` sur Windows** : la copie finale du build standalone échoue sans privilège de lien
  symbolique (EPERM). En Docker/Linux, `output: 'standalone'` reste actif (cible par défaut des Dockerfiles).
- **SSE & scalabilité** : l'API est sans état (projets en PostgreSQL, rate-limit dans Redis) ; les flux SSE
  ouverts traversent Nginx/Ingress avec `proxy_buffering off` et des timeouts de 300 s (heartbeat serveur 15 s).
- **Prisma CLI en dépendance de production** de l'API : nécessaire pour `prisma migrate deploy` dans l'image
  runner, le Job Kubernetes et le bundle `pnpm deploy`.
- **Stockage** : Silo (fork MinIO) en dev ; S3/R2 externe en production (les images MinIO communautaires ne sont
  plus distribuées publiquement). `S3_PUBLIC_ENDPOINT` découple l'endpoint serveur de l'endpoint navigateur.
- **Polices système** (aucune Google Fonts) : CSP sans domaine tiers et pas de requête au chargement.
- **Sandbox** : les dépendances (React, three, R3F, drei, GSAP, framer-motion) sont chargées depuis esm.sh.
  Les connexions du preview sont limitées par la CSP aux CDN nécessaires et aux services localhost de dev.

## 10. Documentation

- [`docs/RAPPORT-TECHNIQUE.md`](docs/RAPPORT-TECHNIQUE.md) — rapport d'architecture & DevOps (revue, risques, décisions ouvertes).
- [`docs/QA-ACCEPTANCE.md`](docs/QA-ACCEPTANCE.md) — critères d'acceptation mesurables et recette.
- [`docs/REFERENCE-PROMPTS.md`](docs/REFERENCE-PROMPTS.md) — prompts de référence, fichiers attendus, contrôles.
- [`infrastructure/k8s/base/secret.example.yaml`](infrastructure/k8s/base/secret.example.yaml) — forme du Secret.
