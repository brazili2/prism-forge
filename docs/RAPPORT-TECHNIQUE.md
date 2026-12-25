# Prism Forge — Rapport technique

**Plateforme SaaS « 100 % Frontend AI Builder »** — génération de templates 3D temps réel, scènes
WebGL/shaders, animations GSAP / Framer Motion et interfaces frontend.
Public : revue d'architecture & DevOps. Date : 25 décembre 2026. Version du rapport : 1.0.
Documents liés : [`README.md`](../README.md) · [`QA-ACCEPTANCE.md`](QA-ACCEPTANCE.md) ·
[`REFERENCE-PROMPTS.md`](REFERENCE-PROMPTS.md).

---

## 1. Résumé exécutif & périmètre

### 1.1 Ce que fait la plateforme

Prism Forge permet à un utilisateur de **décrire en langage naturel** une interface, une scène 3D ou une
landing animée ; la plateforme :

1. **génère** un projet React 18 + TypeScript strict + Tailwind en **streaming** (SSE) depuis un LLM ;
2. **prévisualise** le projet en direct dans une **sandbox WebGL isolée** (iframe opaque + CSP propre) ;
3. **édite** le code (Monaco auto-hébergé), l'arborescence, la console, la validation, les assets 3D ;
4. **exporte** un ZIP autonome (JSZip) qui compile et tourne **hors Prism Forge**, sans backend.

La plateforme elle-même **est** un SaaS classique (Next.js + Fastify + PostgreSQL + Redis + S3/R2) ; ce
sont **les projets générés** qui sont 100 % frontend.

### 1.2 Contrainte « 100 % frontend » appliquée aux projets générés

Invariant produit : **aucun backend, aucune base de données, aucune clé API, aucun appel réseau, aucun
asset externe non déclaré** dans un projet généré. La contrainte est tenue par **quatre couches
indépendantes** (défense en profondeur) :

| Couche | Mécanisme | Effet si la couche précédente est contournée |
| --- | --- | --- |
| 1. Prompt | `SECURITY_RULES` + `OUTPUT_CONTRACT` (`system.prompt.ts`) | Le modèle n'émet ni backend, ni `fetch`, ni secret, ni CDN |
| 2. Validation serveur | `validator.service.ts` sur le projet **fusionné** ; toute erreur → `422`, aucune persistance | Blocage avant stockage/aperçu |
| 3. Sandbox | iframe `sandbox="allow-scripts"` sans `allow-same-origin` (origine opaque) + CSP interne `connect-src 'none'`, `default-src 'none'` | Aucune requête réseau possible même avec du code hostile ; pas d'accès au parent, aux cookies ni au stockage |
| 4. CSP des pages hôte | Middleware Next : `script-src 'self' 'unsafe-inline'` sans `'unsafe-eval'`, `frame-ancestors 'none'`, etc. | Compromission limitée de l'application hôte |

La CSP de la sandbox autorise `'unsafe-inline'`/`'unsafe-eval'` (requis par Babel standalone) et une liste
blanche de CDN (esm.sh, jsDelivr, Tailwind) pour charger les dépendances ; **`connect-src 'none'`** coupe
la sortie réseau, `frame-src 'none'` et `form-action 'none'` ferment les exfiltrations alternatives.

### 1.3 Modes de génération

| Mode | Cible | Bibliothèques autorisées (allowlist) | Guide de prompt |
| --- | --- | --- | --- |
| `ui-2d` | Interfaces, dashboards, HUD, canvas 2D, formulaires | React, Tailwind, framer-motion, clsx | Composition tailwind, interactivité réelle, accessibilité forte, SVG inline |
| `3d-scene` | Scènes WebGL interactives, shaders, objets procéduraux | + three, @react-three/fiber, @react-three/drei | Géométries procédurales, Canvas `dpr={[1,2]}`, OrbitControls bornés, lumières équilibrées, dispose |
| `motion-landing` | Landings narratives, scroll narratif | + GSAP/ScrollTrigger, framer-motion, three/R3F léger | Une seule boucle de scroll, `gsap.context`/`ctx.revert()`, `prefers-reduced-motion`, sections en composants |

Versions imposées dans le prompt et la sandbox : `react@18.3.1`, `react-dom@18.3.1`, `three@0.160.1`,
`@react-three/fiber@8.15.19`, `@react-three/drei@9.99.0`, `gsap@3.12.5`, `framer-motion@11.0.8`,
`clsx@2.1.1`.

### 1.4 État de livraison et preuves

| Élément | Statut | Preuve |
| --- | --- | --- |
| Monorepo (`apps/web`, `apps/api`, `packages/*`, `infrastructure/`, `.github/`, `docs/`) | Livré | 6 suites API + 1 suite Web, 102 + 6 tests |
| API Fastify (auth, projets, assets présignés, génération SSE, healthz/readyz) | Livré, testé | `pnpm --filter @prism-forge/api test` : **102/102** ; build `tsc` OK |
| Bundle de déploiement API (`pnpm deploy --prod` + `prisma generate`) | Vérifié localement | Smoke test `NODE_ENV=production` : `/healthz` 200, `/v1/auth/me` 401, `/readyz` 503 sans DB/Redis |
| Web Next 14 (landing, auth, dashboard, builder, sandbox, Monaco) | Livré, buildé | Typecheck OK, build production OK (`NEXT_STANDALONE=0` sur Windows), vitest 6/6 |
| Budgets de bundle | Respectés | `/` 94,2 kB · `/login` 99,6 · `/register` 99,6 · `/dashboard` 114,0 · `/builder` 133,0 · shared 87,2 kB (gzip) |
| CSP / en-têtes / garde de routes | Vérifiés | `node scripts/check-csp.mjs` : 0 échec sur serveur `next start` production |
| Infra Docker / Compose dev+prod / Nginx / K8s / workflows CI-CD | Écrits, validés statiquement | YAML : 16 fichiers, 0 erreur de parsing ; **non exécutés** (Docker absent du poste, pas de dépôt git) |

**Hors périmètre de cette version** : collaboration temps réel multi-utilisateurs, marketplace de templates,
facturation/abonnements, backend-as-a-service, exécution de code généré côté serveur, applications générées
multi-pages avec routeur (l'état local React suffit).

---

## 2. Architecture Monorepo & responsabilités

### 2.1 Vue d'ensemble

```text
prism-forge/                         pnpm 9.12.2 · Turborepo 2 · Node ≥ 20.11 · TypeScript 5.5
├─ apps/
│  ├─ api/                           Fastify 4.28 · Prisma 5.16 · PostgreSQL 16 · Redis 7 · ioredis 5.4
│  │  ├─ prisma/                     schema.prisma · migrations/20261225000000_init/migration.sql
│  │  ├─ src/
│  │  │  ├─ config/                  env.ts (zod + règles prod) · prisma.ts · redis.ts
│  │  │  ├─ plugins/auth.ts          décorateur authenticate (cookie pf_access ou Bearer)
│  │  │  ├─ prompts/system.prompt.ts prompt système dynamique + sérialisation du contexte projet
│  │  │  ├─ routes/                  auth.routes · projects.routes · generate.routes
│  │  │  ├─ services/                codeParser · validator · storage · project · llm/{types,factory,openai,anthropic,mock,orchestrator}
│  │  │  ├─ utils/                   auth.ts (cookies, refresh, hash) · http.ts · sse.ts
│  │  │  ├─ app.ts                   buildApp() : DI Prisma/Redis/LLM/storage, plugins, erreurs, health
│  │  │  └─ server.ts                listen + arrêt gracieux SIGTERM/SIGINT (15 s max)
│  │  ├─ tests/                      6 fichiers · 102 tests (dont intégration HTTP/SSE complète)
│  │  └─ Dockerfile                  cibles base → dev / build / runner (non-root, HEALTHCHECK)
│  └─ web/                           Next 14.2.15 App Router · React 18.3.1 · Tailwind 3.4 · Zustand 4.5
│     ├─ public/sandbox/runtime.html runtime d'aperçu (CSP interne, Babel, import map, postMessage)
│     ├─ public/monaco/vs/           Monaco 0.50 auto-hébergé (copié par scripts/copy-monaco.mjs en predev/prebuild)
│     ├─ src/app/                    page.tsx (landing) · login · register · dashboard · builder
│     ├─ src/components/             auth/{AuthShell,AuthForm} · builder/{BuilderShell,BuilderTopbar,ChatPanel,FileTree,
│     │                              CodeEditor,PreviewPane,DeviceToolbar,ConsolePanel,ValidationPanel,ExportButton,
│     │                              ModeSelector,WebGLErrorBoundary,Icon} · dashboard/DashboardClient
│     ├─ src/hooks/useAiStream.ts    client SSE (fetch + ReadableStream, POST, abort, refresh 401)
│     ├─ src/lib/                    api.ts (client typé + refresh single-flight) · sse.ts (SseParser) · zip.ts · templates.ts
│     ├─ src/stores/builder.store.ts Zustand : fichiers, brouillon, snapshot rollback, validation, FPS/WebGL, logs
│     ├─ src/middleware.ts           garde /dashboard & /builder + CSP + en-têtes de sécurité
│     ├─ next.config.mjs             standalone (sauf NEXT_STANDALONE=0) · rewrites /api · en-têtes sandbox/Monaco
│     └─ Dockerfile                  cibles base → dev / builder (standalone) / runner
├─ packages/
│  ├─ shared-types/                  source de vérité : types, ALLOWED_*, DEFAULT_LIMITS, starters, messages sandbox
│  └─ ui/                            Button, Badge, Panel, Spinner, cn (consommé via transpilePackages)
├─ infrastructure/
│  ├─ docker/                        docker-compose.dev.yml · docker-compose.prod.yml
│  ├─ nginx/                         prism-app.conf (locations partagées) · nginx.dev.conf · nginx.prod.conf
│  └─ k8s/base/                      namespace, configmap, secret.example, api/web deployment+service, ingress, hpa, pdb,
│                                    api-migrate-job (hors kustomization), kustomization
├─ scripts/                          check-bundle.mjs · check-csp.mjs
├─ .github/workflows/                ci.yml · deploy.yml
├─ docs/                             QA-ACCEPTANCE.md · REFERENCE-PROMPTS.md · RAPPORT-TECHNIQUE.md
└─ .env.example · .env.production.example · .dockerignore · turbo.json · pnpm-workspace.yaml
```

### 2.2 Responsabilités par workspace

| Workspace | Responsabilité | Ne fait pas |
| --- | --- | --- |
| `apps/web` | UI/UX, auth côté client (cookies gérés par l'API), Builder, Monaco, aperçu sandbox, export ZIP, CSP des pages, garde de routes | Aucune clé LLM/S3, aucun accès direct à PostgreSQL/Redis, aucun parsing XML de génération |
| `apps/api` | Auth & sessions, CRUD projets, présignature S3, rate-limit, prompt système, orchestration LLM, parsing incrémental, validation, persistance, SSE | Aucun rendu de code généré, aucun stockage de binaires (upload direct navigateur → S3) |
| `packages/shared-types` | Contrats partagés : types d'événements SSE, requêtes/réponses, `ALLOWED_DEPENDENCY_VERSIONS`, `ALLOWED_IMPORT_SPECIFIERS`, `ALLOWED_ROOT_FILES`, `DEFAULT_LIMITS`, `createStarterFiles`, protocole `postMessage` | Aucune logique d'exécution |
| `packages/ui` | Primitives visuelles de l'application hôte (pas des projets générés) | Aucune dépendance à l'API |
| `infrastructure/` | Compose dev/prod, Nginx (SSE + TLS), manifestes K8s base (kustomize) | Pas de secrets réels (modèle uniquement) |
| `.github/workflows/` | CI (qualité, budgets, CSP, images, config) et CD (GHCR, migration, rollout) | Pas de secrets en clair |

**Frontière de confiance** : le navigateur ne parle qu'à l'origine publique (`https://app.example.com`) ;
Nginx/Ingress route `/api/*` vers l'API (préfixe retiré) et le reste vers Next. Les cookies `pf_access`
(15 min) et `pf_refresh` (7 j, rotation) sont `HttpOnly`, `SameSite=Lax`, `Secure` en production, `Path=/`.
Le seul appel cross-origin du navigateur est le `PUT` direct vers l'URL S3/R2 présignée (10 min).

### 2.3 API HTTP

| Route | Rôle | Limite / garde |
| --- | --- | --- |
| `POST /v1/auth/register` · `login` · `refresh` · `logout`, `GET /v1/auth/me` | Comptes, cookies, rotation refresh (réutilisation → révocation famille) | Rate-limit 15/min/IP ; bcryptjs coût 12 ; mot de passe ≥ 10 car. |
| `GET/POST /v1/projects`, `GET/PATCH/DELETE /v1/projects/:id` | Projets (200 max/utilisateur), validation des fichiers, suppression best-effort des objets S3 | Validation à l'écriture ; 404 si non-propriétaire |
| `POST /v1/projects/:id/assets/presign`, `DELETE /v1/projects/:id/assets/:assetId` | Ticket d'upload S3/R2 (10 min, 25 Mo, extensions/MIME allowlist, clé `projects/<userId>/<projectId>/<uuid>-<slug>`) | Aucun binaire via l'API |
| `POST /v1/generate/stream` | Génération SSE | 8/min/utilisateur ; body ≤ 4,5 Mo ; prompt 3–4 000 car. |
| `GET /healthz` · `GET /readyz` | Liveness (toujours 200) · readiness (`SELECT 1` PostgreSQL + `PING` Redis, sinon 503) | Probes Kubernetes |

### 2.4 Modèle de données (PostgreSQL, Prisma)

`User` (email unique, hash bcrypt, nom) · `RefreshToken` (hash SHA-256 unique, famille, `expiresAt`,
révoqué, index `[userId]`/`[expiresAt]`) · `Project` (`userId`, `title`, `mode`, `files` JSONB, index
`[userId, updatedAt]`, cascade) · `ProjectAsset` (clé S3 unique 512 car., métadonnées, index `[projectId]`,
cascade). Migration initiale : `apps/api/prisma/migrations/20261225000000_init/migration.sql` (4 tables,
index, FK `ON DELETE CASCADE`).

### 2.5 Topologie de déploiement

- **Compose dev** : `postgres` (127.0.0.1:5432), `redis` (127.0.0.1:6379), `silo` + `silo-init` (S3-compatible,
  `:9000` API S3, `:9001` console ; remplace MinIO dont les images communautaires ne sont plus distribuées),
  `api` (cible `dev`, 127.0.0.1:4000), `web` (cible `dev`, 127.0.0.1:3000), `nginx` (:8080, point d'entrée).
- **Compose prod** : `postgres`, `redis`, **`migrate` (one-shot `prisma migrate deploy`)**, `api` (cible
  `runner`, `command: node dist/server.js`), `web` (cible `runner`), `nginx` (80/443, TLS). Seul Nginx publie
  des ports. Stockage objet **externe** (R2/S3) obligatoire : `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`,
  `S3_PUBLIC_BASE_URL` explicites, car l'URL présignée doit être joignable par le navigateur.
- **Kubernetes** : namespace `prism-forge` en Pod Security `restricted` ; 2 réplicas min API et Web,
  `readOnlyRootFilesystem`, `runAsNonRoot` (uid 1000), `seccompProfile: RuntimeDefault`,
  `automountServiceAccountToken: false`, HPA 2→8 (API, CPU 65 %) / 2→6 (Web, CPU 70 %), PDB
  `minAvailable: 1`, probes `/healthz`+`/readyz` (API) et `/login` (Web), `preStop` 5 s,
  `terminationGracePeriodSeconds: 30` (API). `api-migrate-job.yaml` est **hors kustomization** (Job immuable,
  exécuté avant chaque déploiement). Ingress `ingress-nginx` + `cert-manager` : `/api(/|$)(.*)` → `api:4000`
  (rewrite `/$2`), `(/|$)(.*)` → `web:3000`, annotations SSE (`proxy-buffering: "off"`,
  `proxy-request-buffering: "off"`, `proxy-read-timeout: "300"`, `proxy-body-size: "6m"`).

---

## 3. Flux temps réel (SSE) & sécurité

### 3.1 Séquence de génération

```text
Builder (useAiStream.ts)                Nginx / Ingress                     API Fastify                         LLM
   │ POST /api/v1/generate/stream          │                                   │                                │
   │ { prompt, mode, projectId?, files?, title? }                             │                                │
   ├──────────────────────────────────────►├── proxy_buffering off ───────────►│ authenticate (cookie JWT)      │
   │                                       │                                   │ rate-limit Redis 8/min/user    │
   │                                       │                                   │ zod (prompt 3–4000, fichiers)  │
   │                                       │                                   │ résout le projet (propriétaire)│
   │                                       │                                   │ hijack + 200 text/event-stream │
   │◄──── event: start / status(planning) ─┤◄──── flushHeaders + write ────────┤ prompt système + contexte      │
   │                                       │                                   ├── streamCompletion ──────────►│
   │◄──── status(generating) ──────────────┤                                   │◄── tokens (chunks) ────────────┤
   │◄──── artifact_start ──────────────────┤                                   │ parser.push() → événements     │
   │◄──── file_start / file_delta* ────────┤                                   │ (relayés au fil de l'eau)      │
   │      (store Zustand mis à jour en direct ; PreviewPane suspend l'aperçu) │                                │
   │◄──── file_end / artifact_end ─────────┤                                   │ fusion existing + fichiers     │
   │◄──── status(validating) ──────────────┤                                   │ validateProjectFiles(merged)   │
   │◄──── validation ──────────────────────┤                                   │   errors ? → error + stop      │
   │◄──── done { projectId, files, modifiedPaths, validation } ───────────────┤ persistance Prisma + asset     │
   │  cancel / fermeture onglet → abort fetch → AbortController serveur → abort provider                     │
```

- **TTFB** : l'API écrit les en-têtes (`reply.hijack()`, `writeHead(200, SSE_HEADERS)`, `flushHeaders()`)
  **avant** d'appeler le LLM ; le TTFB est donc indépendant du temps de réponse du modèle.
- **Heartbeat** : commentaire `: ping <timestamp>` toutes les 15 s (timer `unref`), ce qui garde les
  connexions vivantes à travers Nginx/Ingress/ELB et permet de détecter un client parti.
- **Annulation** : `raw.on('close')` / `request.raw.on('aborted')` → `abortController.abort()` →
  annulation du stream provider ; l'orchestrateur renvoie `CANCELLED` et n'écrit rien en base.
- **Erreurs** : si le parseur échoue en cours de flux, l'orchestrateur émet d'abord un dernier `status`
  explicatif puis la route émet `error` (`PARSER_ERROR`, `VALIDATION_FAILED`, `PROVIDER_ERROR`,
  `CANCELLED`, `INTERNAL_ERROR`, `RATE_LIMITED`) ; aucun fichier incomplet n'est persisté.

### 3.2 Protocole SSE

Format : un bloc `event: <type>\ndata: <JSON>\n\n` par événement (`formatSseEvent`, `utils/sse.ts`).
Le champ `data.type` duplique `event:` ; le client rejette un événement incohérent.

| Événement | Charge utile | Consommateur Builder |
| --- | --- | --- |
| `start` | `generationId, mode, partial, timestamp` | `beginGeneration` (snapshot rollback déjà pris par `start()`) |
| `status` | `stage: planning \| generating \| validating, message` | Message d'étape |
| `artifact_start` | `artifactId, kind, title` | Début d'artefact |
| `file_start` | `artifactId, path, language` | Crée le fichier virtuel dans l'arborescence |
| `file_delta` | `artifactId, path, delta` | Ajoute le texte au fichier en direct |
| `file_end` | `path, bytes, truncated?` | Fichier clos |
| `artifact_end` | `artifactId, files[]` | — |
| `validation` | `validation: { ok, issues[], filesCount, totalBytes }` | Panneau de validation ; `ok=false` → avertissement |
| `done` | `projectId, title, files, modifiedPaths, validation, usage?` | `markSaved`, remplace l'état, relance l'aperçu |
| `error` | `code, message, retryable` | `failGeneration`, rollback vers le snapshot |

**Côté client — `apps/web/src/hooks/useAiStream.ts`** :
`fetch(POST)` + `response.body.getReader()` + `TextDecoder(stream: true)` (EventSource ne permet ni POST,
ni corps JSON, ni annulation fine). `SseParser` (`lib/sse.ts`, testé) gère les chunks coupés (ligne, JSON,
caractère multi-octets), les blocs multi-lignes `data:`, CRLF, les commentaires `:`, et ignore les blocs
sans `data:` ou `data:` vide. Particularités : un seul refresh transparent sur `401` puis rejeu ; arrêt dès
`done`/`error` puis `reader.cancel()` ; `AbortController` sur `cancel()` et au démontage ; **pas de retry
automatique** (l'erreur est marquée `retryable`, l'utilisateur relance) ; une seule génération à la fois
(garde `status === 'streaming'`).

**Store Builder (`builder.store.ts`)** : `status: idle | streaming | done | error | cancelled` ; snapshot
pré-génération pour rollback ; les erreurs ou annulations restaurent le snapshot ; `webglStatus`, `fps`,
`logs`, `validation`, `previewNonce` (reset iframe), `paused`.

### 3.3 Parseur incrémental (`codeParser.service.ts`)

Machine à états tolérante et stricte à la fois :

- ignore tout texte hors `<artifact type="code">…</artifact>` ; **un seul** artefact par réponse ;
- à l'intérieur de `<file path="…">`, le contenu est du **texte brut** jusqu'à la séquence fermante
  `</file>` — les `<`, `>`, `&` du TSX/JS restent tels quels, aucun échappement requis ;
- les entités XML (`&lt;`, `&gt;`, `&amp;`, `&quot;`, `&apos;`, numériques) sont décodées **même si elles
  sont coupées entre deux chunks** ; un `&` final est mis en attente (carry) ; les `&` qui ne forment pas une
  entité valide restent littéraux ;
- `file_delta` émis au fil de l'eau ; `file_end` calcule les octets et signale `truncated` ;
- erreurs structurelles (balise fermante manquante, EOF dans un fichier, chemin invalide, artefact
  malformé, taille dépassée) → `CodeParserError` (code, message, ligne/offset) → `PARSER_ERROR` ;
- `sanitizeVirtualPath` refuse les chemins absolus, `..`, `\`, segments interdits (`node_modules`, `.git`,
  `.env`, `dist`, `build`), hors extensions/racines autorisées ;
- limites : `MAX_FILES_PER_GENERATION=40`, `MAX_FILE_BYTES=200 000`, `MAX_TOTAL_BYTES=1 200 000`,
  `MAX_RAW_CHARS=2 600 000` (garde anti-réponse aberrante).

### 3.4 Garde-fous de validation (`validator.service.ts`)

La validation s'applique au **projet fusionné** (fichiers existants/brouillon + fichiers renvoyés), avant
persistance. 16 codes (`ValidationCode` dans `shared-types`) répartis en bloquants (`error`) et
avertisseurs (`warning`) :

| Catégorie | Règles | Codes |
| --- | --- | --- |
| Périmètre backend | ~50 packages interdits (`express`, `fastify`, `koa`, `hono`, `@nestjs/*`, `next/server`, `prisma`, `pg`, `mongoose`, `redis`, `jsonwebtoken`, `bcrypt*`, `stripe`, `@supabase/*`, `firebase`, `@aws-sdk/*`, `openai`, `@anthropic-ai/*`, `axios`, `node:*`, `fs`, `http`, …), imports hors allowlist, `require()`, `import()` dynamique, `eval()`, `new Function()`, `document.write`, `javascript:`, `createServer`, `app.listen`, `PrismaClient`, `child_process` | `FORBIDDEN_PACKAGE`, `FORBIDDEN_IMPORT`, `FORBIDDEN_CODE` |
| Réseau | `fetch()`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `navigator.sendBeacon` | `NETWORK_CALL` |
| Secrets | clés privées PEM, `sk-…`/`pk-…`/`rk-…`, Stripe live, AWS `AKIA/ASIA`, GitHub `gh[pousr]_`, Google `AIza`, Slack `xox…`, JWT, secret littéral (`api_key = "…"`), `process.env`/`import.meta.env`, noms de variables serveur (`OPENAI_API_KEY`, `DATABASE_URL`, …) | `SECRET_DETECTED` |
| Intégrité projet | import local introuvable, asset `public/` référencé absent (HTML/TSX/CSS), asset ou URL externe, `@import` CSS manquant, point d'entrée `src/App.tsx` absent ou sans `export default`, dépendance importée absente de `package.json`, `package.json` hors allowlist ou version non épinglée, scripts npm hors `dev/build/preview/typecheck` ou commandes suspectes (`curl`, `rm -`, `powershell`, `npx`, `../`…) | `MISSING_LOCAL_IMPORT`, `MISSING_PUBLIC_ASSET`, `EXTERNAL_ASSET`, `CSS_IMPORT_MISSING`, `MISSING_ENTRY`, `MISSING_DEPENDENCY`, `PACKAGE_VERSION_MISMATCH`, `UNKNOWN_FILE`, `INVALID_PATH`, `FILE_TOO_LARGE`, `EMPTY_FILE` |

Si au moins une erreur : l'orchestrateur émet `validation` puis la route émet `error`
(`VALIDATION_FAILED`, `retryable: true`) et **n'écrit pas** le projet. Les warnings n'empêchent pas la
sauvegarde mais remontent dans le panneau de validation.

**Limite assumée** : l'analyse est **lexicale (regex)** et non AST ; elle vise le code produit par un LLM,
pas un adversaire déterminé. Les contournements (ex. `globalThis['fe'+'tch']`) restent neutralisés par la
sandbox (`connect-src 'none'`, origine opaque). Voir §6.9 (décision D2).

### 3.5 Nginx & SSE

`infrastructure/nginx/prism-app.conf` (inclus dans le bloc `server` dev/prod) :

```nginx
location = /api/v1/generate/stream {
    proxy_pass http://api:4000/v1/generate/stream;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_buffering off;
    proxy_request_buffering off;
    proxy_cache off;
    gzip off;
    chunked_transfer_encoding on;
    proxy_connect_timeout 10s;
    proxy_read_timeout 300s;
    proxy_send_timeout 300s;
    send_timeout 300s;
}
location /api/ { proxy_pass http://api:4000/; client_max_body_size 6m; ... }
location /    { proxy_pass http://web:3000; proxy_buffering off; ... }
location = /healthz { return 200 "ok\n"; }
```

Aucun `add_header` dans les locations (l'héritage HSTS de `nginx.prod.conf` est préservé) ; la CSP des pages
reste posée par Next (pas de doublon). L'Ingress K8s reproduit le contrat par annotations. Côté API :
`X-Accel-Buffering: no`, `Cache-Control: no-cache, no-transform`, `socket.setNoDelay(true)`.

### 3.6 Synthèse sécurité

| Surface | Menace | Contrôles en place |
| --- | --- | --- |
| Code généré | Backend caché, exfiltration, XSS, vol de session | Prompt + validation 422 + sandbox opaque + CSP `connect-src 'none'` + CSP page sans `unsafe-eval` |
| Comptes | Bourrage d'identifiants, vol de refresh token | bcryptjs 12, rate-limit 15/min/IP, refresh opaque haché SHA-256, rotation + détection de réutilisation, cookies `HttpOnly`/`SameSite=Lax`/`Secure` |
| CSRF | Requêtes forgées | `SameSite=Lax` + API JSON same-origin + CORS liste blanche (`CORS_ORIGINS`) |
| Abus LLM | Coût, déni de service | Auth obligatoire, 8 générations/min/utilisateur (Redis), limites de taille prompt/fichiers/réponse, `LLM_TIMEOUT_MS=180 s`, `LLM_MAX_OUTPUT_TOKENS=12 000` |
| Secrets | Fuite clés LLM/S3 | Clés uniquement côté API, `NEXT_PUBLIC_*` non secrets, `.env*` exclus du dépôt et du contexte Docker, validation de démarrage en prod (`JWT_SECRET` ≥ 48 car. aléatoire, `COOKIE_SECURE=true`, clé du provider actif requise) |
| Uploads | Fichier piégé, collision, binaire via API | Présignature 10 min, 25 Mo max, 8 extensions/MIME, SVG refusé, nom filtré sans chemin/`..`/NUL, clé UUID, PUT direct navigateur → S3 |
| En-têtes | Clickjacking, MIME sniffing, fuite de référent | CSP page, `X-Frame-Options: DENY` (SAMEORIGIN sur `/sandbox/*`), `nosniff`, `Referrer-Policy`, `Permissions-Policy`, COOP, HSTS + TLS 1.2/1.3 (Nginx prod), `helmet` API, `server_tokens off` |
| Chaîne d'appro | Secret commité, dépendance vérolée | Lockfile figé, `--frozen-lockfile` en CI/Docker, `.dockerignore`, dépendances épinglées |

---

## 4. Sandbox WebGL & performance

### 4.1 Architecture de la sandbox

```text
Builder (PreviewPane.tsx)                         iframe sandbox="allow-scripts"  (origine opaque)
  key={previewNonce}  ──────────────────────────►  /sandbox/runtime.html  (meta CSP propre, no-store, SAMEORIGIN)
  postMessage({ source:'prism-forge-builder', type:'run', runId, files, entry }) ─►
                                                    injectProjectCss(files)
                                                    compileProject(files, 'src/App.tsx')   [Babel standalone TSX → ESM]
                                                    import(blob:entry)  →  createRoot(#root).render(<ErrorBoundary><App/></ErrorBoundary>)
  ◄─ { source:'prism-forge-sandbox', type:'ready'|'running'|'rendered'|'console'|'error'|
       'webgl-unavailable'|'webgl-context-lost'|'webgl-context-restored'|'paused'|'metrics' }
```

- L'iframe n'a **pas** `allow-same-origin` : son origine est opaque, `window.parent` est inaccessible, et
  le runtime répond `postMessage(..., '*')` (seul moyen fiable depuis une origine opaque ; aucune donnée
  sensible ne transite : uniquement du code déjà présent dans le Builder).
- **Résolution des modules** : Babel standalone (`@babel/standalone@7.24.7`, preset TypeScript + React) par
  fichier ; imports locaux résolus par extensions (`.tsx/.ts/.jsx/.js/.json/.css`) vers des `blob:` URLs
  avec réécriture des spécificateurs ; packages résolus par l'**import map** figée vers esm.sh
  (`react@18.3.1`, `three@0.160.1`, `@react-three/fiber@8.15.19`, `@react-three/drei@9.99.0`,
  `gsap@3.12.5` + `ScrollTrigger`, `framer-motion@11.0.8`, `clsx@2.1.1`) avec `?external=` pour partager
  React/Three. Les spécificateurs non allowlistés lèvent une erreur explicite.
- **CSS** : `injectProjectCss` injecte les fichiers CSS du projet ; Tailwind est fourni par le CDN
  `cdn.tailwindcss.com` (JIT navigateur) dans l'aperçu, et par PostCSS dans le ZIP exporté.
- **CSP interne** (meta) : `default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'
  blob: https://esm.sh https://cdn.jsdelivr.net https://cdn.tailwindcss.com; style-src 'unsafe-inline'
  https://cdn.tailwindcss.com; img-src 'self' data: blob:; font-src data:; connect-src 'none';
  worker-src blob:; frame-src 'none'; object-src 'none'; media-src data: blob:; base-uri 'none';
  form-action 'none'`.
- **Pause / Reprendre** : `pf-paused` fige toutes les animations/transitions CSS
  (`animation-play-state: paused`) et met en pause `gsap.globalTimeline` ; un événement DOM
  `prism:pause` est émis pour le code généré qui souhaiterait s'y adapter. L'état est réappliqué à chaque
  nouveau `run`.
- **Reset** : `resetPreview()` incrémente `previewNonce` → l'iframe est démontée/remontée (runtime vierge,
  caméra et état réinitialisés) ; le runtime re-poste `ready`.
- **Corrélation** : chaque `run` porte un `runId` (`${previewNonce}-${n}`) ; le Builder ignore les messages
  d'un run obsolète. L'aperçu est **automatiquement relancé** (debounce) dès que les fichiers changent et
  que le streaming est terminé.

### 4.2 Résilience WebGL & erreurs

| Situation | Détection | Comportement |
| --- | --- | --- |
| WebGL absent | `detectWebGL()` au démarrage (contexte `webgl2`/`webgl` + `loseContext()` de sonde) | Message `webgl-unavailable` → badge « WebGL indisponible » dans `DeviceToolbar` + log console ; le code généré affiche son propre fallback (exigé par le prompt : dégradé CSS/SVG, titre, description) |
| Contexte perdu | Écouteur `webglcontextlost` en phase capture ; `event.preventDefault()` | Overlay runtime « Contexte WebGL perdu — Le GPU a interrompu le rendu… » ; `webgl-context-lost` → statut `context-lost` + log ; la restauration R3F/Three est laissée au navigateur |
| Contexte restauré | Écouteur `webglcontextrestored` | Overlay masqué ; `webgl-context-restored` → statut `ok` + log |
| Erreur React du code généré | `SandboxErrorBoundary` (class component `getDerivedStateFromError`/`componentDidCatch`) | Panneau d'erreur intégré dans l'iframe + message `error` (message + stack) vers la console du Builder |
| Erreur de compilation / import | `try/catch` autour de `compileProject` + `import(entryUrl)` | Écran `#pf-fatal` « Le projet ne peut pas être exécuté » + `error` |
| Erreur de l'iframe elle-même | `WebGLErrorBoundary` React autour de l'iframe (`resetKey`, bouton « Recharger le sandbox ») | Filet de sécurité de dernier recours |
| Boucle de rendu | `fpsLoop` (rAF) → `metrics { fps }` chaque seconde | Compteur et tonalité FPS dans la barre d'outils du Builder |

### 4.3 Bibliothèques & versionnement (sandbox)

| Bibliothèque | Version | Rôle |
| --- | --- | --- |
| React / React DOM | 18.3.1 | Rendu de l'application générée |
| three | 0.160.1 | Moteur WebGL, géométries, matériaux, shaders |
| @react-three/fiber | 8.15.19 | `<Canvas>`, `useFrame((state, delta))`, cycle de vie R3F |
| @react-three/drei | 9.99.0 | `OrbitControls`, `Html`, `ContactShadows`, `shaderMaterial`… |
| gsap + `gsap/ScrollTrigger` | 3.12.5 | Timelines, scroll narratif (`scrub`), `gsap.context`/`matchMedia` |
| framer-motion | 11.0.8 | `motion.*`, `AnimatePresence`, `useReducedMotion` |
| clsx | 2.1.1 | Classes conditionnelles |
| @babel/standalone | 7.24.7 | Transpilation TSX/TS dans le navigateur |
| Tailwind Play CDN | — | Compilation utilitaire à la volée dans l'aperçu |

Toutes les versions sont **épinglées** dans `ALLOWED_DEPENDENCY_VERSIONS`, dans l'import map et dans le
`package.json` du scaffold exporté : pas de dérive entre l'aperçu et le ZIP.

### 4.4 Règles de performance imposées au code généré (`QUALITY_RULES` + guides de mode)

- Cible **60 FPS** sur laptop moyen ; pas d'allocation d'objets/géométries/matériaux dans `useFrame` ou le
  rendu ; `useMemo` pour les données coûteuses ; `InstancedMesh` au-delà de ~50 objets répétés.
- **DPR borné `[1, 2]`** (`<Canvas dpr={[1, 2]}>`) ; `gl={{ antialias: true, powerPreference: 'high-performance' }}` ;
  tone mapping ACESFilmic ; pas de shadow map > 2048.
- Budget indicatif scène 3D : ≤ 30 000 triangles visibles, ≤ 60 draw calls, ≤ 5 lumières (1 ambient/hemisphere
  + 1 directionnelle à ombre + 1–2 points).
- **OrbitControls** (drei) : `enableDamping`, `dampingFactor={0.06}`, `minDistance`/`maxDistance`,
  `maxPolarAngle` pour éviter de passer sous le sol ; `autoRotate` désactivé si `prefers-reduced-motion` ;
  bouton HUD de remise à zéro possible.
- **Dispose** : `cancelAnimationFrame`, `removeEventListener`, `disconnect` des observers, `kill`/`revert`
  des timelines GSAP, `ctx.revert()`, `dispose()` des géométries, matériaux, textures, render targets et
  uniformes créés manuellement ; libération des timers.
- **Animations indépendantes du framerate** : `useFrame((state, delta) => …)` avec `dt = Math.min(delta, 0.05)`
  ou horloge `performance.now()` pour les boucles rAF ; amortissements exponentiels `1 - Math.exp(-k·dt)`.
- **Accessibilité** : structure sémantique, contrastes AA, focus visible, cibles ≥ 40 px, `aria-label`,
  `aria-live`, `prefers-reduced-motion` (animations/parallaxe/autoRotate atténués ou supprimés), canvas
  décoratif `aria-hidden` avec rôle image décrit sur le conteneur.
- **Fallback GPU** : rendu de repli lisible si WebGL est indisponible, sans casser l'application.

### 4.5 Performance de l'hôte (mesurée)

| Route | First Load JS (gzip) | Budget | Commentaire |
| --- | ---: | ---: | --- |
| `/` | 94,2 kB | ≤ 120 kB | Landing serveur, aucun three/gsap/monaco dans le bundle hôte |
| `/login`, `/register` | 99,6 kB | ≤ 110 kB | |
| `/dashboard` | 114,0 kB | ≤ 140 kB | |
| `/builder` | 133,0 kB | ≤ 160 kB | Monaco chargé à la demande depuis `/monaco/vs` (cache 86 400 s) |
| Shared by all | 87,2 kB | ≤ 100 kB | `scripts/check-bundle.mjs` bloquant en CI |

### 4.6 Limites connues de la sandbox

1. **Pause générique partielle** : la pause fige CSS + timeline GSAP globale ; les boucles `useFrame`/rAF
   du code généré ne sont pas suspendues génériquement (les templates doivent s'appuyer sur `delta` ; un
   hook `prism:pause` est disponible). « Reset » reste le moyen universel de figer l'aperçu.
2. **Compilation navigateur** : Babel standalone re-transpile tout le projet à chaque `run` ; coût sensible
   pour les projets > ~30 fichiers (non mesuré en CI à ce jour).
3. **Dépendance CDN au runtime d'aperçu** : esm.sh, jsDelivr et Tailwind CDN doivent être joignables par le
   navigateur de l'utilisateur ; le code généré, lui, n'a aucun accès réseau.
4. **Pas de vérification TypeScript réelle** : le prompt exige `strict` et le ZIP compile avec Vite, mais
   l'aperçu se contente de retirer les types via Babel (erreurs de type non bloquantes à l'aperçu).

---

## 5. Stratégie de prompting & contrat de sortie

### 5.1 Architecture du prompt (`apps/api/src/prompts/system.prompt.ts`)

`buildSystemPrompt({ mode })` concatène, dans l'ordre :

1. **Rôle** : ingénieur frontend senior + creative developer (WebGL, R3F, Drei, shaders GLSL, GSAP, Framer
   Motion) + directeur artistique.
2. **Mode demandé** : `mode` + `MODE_LABELS` + `MODE_DESCRIPTIONS`.
3. **`PROMPT_VERSION`** (`2026-12-01.1`) pour tracer les régressions de génération.
4. **`OUTPUT_CONTRACT`** — XML strict, un seul `<artifact type="code">`, fichiers complets.
5. **`SECURITY_RULES`** — périmètre 100 % frontend, allowlist de packages avec versions exactes, imports
   statiques relatifs, assets procéduraux ou locaux.
6. **`PROJECT_CONTRACT`** — entrée `src/App.tsx` (`export default`), scaffold fourni (`src/main.tsx`,
   `index.html`, `vite.config.ts`, `tsconfig.json`, Tailwind, `package.json`), arborescence
   `src/scenes/`, `src/components/`, `src/animations/`, `public/models/`, TypeScript strict.
7. **`QUALITY_RULES`** — performance, dispose, delta, accessibilité, fallback GPU, responsive.
8. **`MODE_PROMPT_GUIDES[mode]`** — directives spécifiques (voir §5.4).
9. **Rappel final** — premier caractère `<`, dernier `>`, fichiers complets, mise à jour partielle.

Le prompt système est **stable pour un mode donné** (aucun horodatage, aucun contenu utilisateur) : il est
compatible avec le prompt caching des providers (non activé explicitement dans les providers actuels) et
peut être versionné/A-B testé via `PROMPT_VERSION`.

### 5.2 Contexte projet & prompt utilisateur

`buildUserPrompt({ prompt, mode, existingFiles, focusPaths, maxContextChars })` produit :

```text
[DEMANDE UTILISATEUR]
<user_request>…prompt.trim()…</user_request>

[MODE]
3d-scene (Scène 3D interactive)

[ÉTAT ACTUEL DU PROJET — N fichier(s)]
<existing_file path="src/App.tsx">…</existing_file>
…
<omitted_files count="K">src/components/Legacy.tsx, …</omitted_files>
(Ces fichiers existent et restent inchangés ; ne les recrée pas sauf nécessité…)

[CONSIGNE DE GÉNÉRATION]
Mise à jour partielle : … renvoie uniquement les fichiers COMPLETS à créer ou modifier …

[FORMAT]
<artifact type="code" mode="3d-scene" title="Titre court du livrable">
<file path="src/App.tsx">
...code complet...
</file>
</artifact>
```

**Budget de contexte** : `maxContextChars = 140 000` caractères ; priorité de sérialisation :
fichiers ouverts dans l'éditeur (`focusPaths`) > `src/App.tsx` > `package.json` >
`src/index.css`/`index.html` > `src/scenes/` > `src/components/` > `src/animations/` > reste ; les fichiers
non inclus sont listés dans `<omitted_files>` pour que le modèle ne les recrée pas.

### 5.3 Contrat de sortie

| Règle | Détail | Application |
| --- | --- | --- |
| Un seul artefact | `<artifact type="code" mode="..." title="...">…</artifact>`, rien avant ni après, pas de Markdown | Parseur ignore le hors-balises ; l'orchestrateur exige ≥ 1 artefact et ≥ 1 fichier |
| Fichiers complets | `<file path="chemin/exact">` … `</file>`, code brut non échappé, jamais de diff/`...`/TODO | `codeParser` ; `file_delta` streame le contenu brut |
| Balise interne interdite | Ne jamais écrire la séquence fermante `</file>` dans le code (chaîne, commentaire) | Sinon le parseur clôt le fichier prématurément → fichier tronqué détecté/erreur de parsing |
| Chemins | `src/**`, `public/**`, et racine `package.json`, `index.html`, `vite.config.ts`, `tsconfig.json`, `tailwind.config.*`, `postcss.config.js`, `README.md` ; pas de `..`, absolu, `node_modules`, `.git`, `.env`, `dist`, `build` | `sanitizeVirtualPath` + `validator` |
| Binaires | Interdit d'en générer ; ne référencer que les assets déjà présents dans `public/models/` | `validator` (`MISSING_PUBLIC_ASSET`) |
| Mise à jour partielle | Renvoyer **uniquement** les fichiers complets créés ou modifiés ; les fichiers inchangés restent côté serveur | Fusion `{ ...existingFiles }` + fichiers reçus ; `modifiedPaths` = chemins reçus ; l'orchestrateur ajoute ceux dont le contenu diffère réellement |

Exemple minimal :

```xml
<artifact type="code" mode="motion-landing" title="Landing Nebula Analytics">
<file path="src/App.tsx">
import Hero from './components/Hero';
export default function App() { return <main><Hero /></main>; }
</file>
</artifact>
```

**Fusion & persistance** : `existingFiles` = brouillon envoyé par le Builder (éditions manuelles non
sauvegardées incluses) sinon `project.files` sinon `createStarterFiles(mode)` ; `mergedFiles = existingFiles
+ fichiers renvoyés` ; validation sur `mergedFiles` ; en cas de succès la route crée ou met à jour le projet
et émet `done` avec `files` (complète), `modifiedPaths`, `validation`, `usage`.

### 5.4 Guides de mode (résumé)

| Mode | Directives structurantes |
| --- | --- |
| `ui-2d` | Interface produit complète et utilisable ; Tailwind ; framer-motion discret (layout, `AnimatePresence`) ; pas de Three.js sauf demande ; état local/Context typé ; interactivité réelle (recherche, tri, modale, formulaire validé, toasts, états vides) ; accessibilité forte (`aria-pressed/expanded/selected`, Échap, focus trap, focus restauré) ; icônes SVG inline 24×24 |
| `3d-scene` | Conteneur plein viewport + `<Canvas>` R3F ; scènes dans `src/scenes/`, HUD dans `src/components/` ; géométries procédurales (aucun GLB/HDR externe non uploadé) ; `OrbitControls` bornés ; lumières équilibrées (ambient 0,4–0,7 + directionnelle 1,5–2,5 + rim éventuel) ; sol/fond dégradé ; `ShaderMaterial` : uniforms en `useMemo`, `uTime.value += dt`, fallback ; sujet principal + profondeur + palette 2–3 couleurs |
| `motion-landing` | Landing narrative complète (hero, valeur, preuves, 3–4 cartes, section narrée, témoignages/pricing, CTA, footer) ; typographie fluide `clamp`, textures procédurales (grain SVG data URI, dégradés, grilles) ; GSAP : `registerPlugin` une fois, `gsap.context` + `ctx.revert()`, `scrub` 0,5–1, `gsap.matchMedia()` ; Framer Motion pour micro-interactions sans animer les mêmes propriétés ; transforms/opacity, une seule boucle de scroll ; `prefers-reduced-motion` |

### 5.5 Bibliothèque de prompts de référence

| id | Mode | Objectif QA | Fichiers attendus (extrait) |
| --- | --- | --- | --- |
| `saas-3d-scroll` | `motion-landing` | Landing « Nebula Analytics », canvas R3F fixe (cristal low-poly procédural), ScrollTrigger scrub, cleanup GSAP | `src/App.tsx`, `src/scenes/BackgroundScene.tsx`, `src/components/{Nav,Reveal,PricingCard,StepPipeline}.tsx`, `src/animations/useScrollReveal.ts` |
| `product-card-3d` | `3d-scene` | Casque « Aura One » procédural, OrbitControls bornés, 3 coloris, hotspots, panneau Framer Motion | `src/App.tsx`, `src/scenes/{HeadphonesScene,HeadphonesModel}.tsx`, `src/components/{ProductPanel,Hotspot,ColorSwatches}.tsx` |
| `particles-hud` | `ui-2d` | HUD « Flux » : canvas 2D 140–260 particules, répulsion/traînée/impulsion, delta borné, sparklines SVG | `src/App.tsx`, `src/components/{ParticleField,Hud,MetricCard,Sparkline}.tsx`, `src/hooks/useReducedMotion.ts` |

Textes intégraux, fichiers attendus et checklists (statique, runtime, mise à jour partielle) :
[`REFERENCE-PROMPTS.md`](REFERENCE-PROMPTS.md). Source unique : `apps/web/src/lib/templates.ts`
(utilisée par le Builder et le Dashboard).

### 5.6 Fournisseurs LLM & modes de défaillance

- Providers : `openai` (Chat Completions streaming), `anthropic` (Messages streaming), `mock` (défaut ;
  diffuse un artefact XML réaliste par petits chunks pour exercer parseur, SSE et rendu sans clé).
- `LLM_TIMEOUT_MS=180 000`, `LLM_MAX_OUTPUT_TOKENS=12 000`, `MAX_RAW_CHARS=2,6 M` ; un timeout déclenche
  l'abort du provider → `PROVIDER_ERROR` retryable.
- **Sorties non conformes** : texte hors balises ignoré ; réponse sans `<file>` → `PARSER_ERROR` ; fichier
  tronqué (limite de tokens) → EOF en cours de fichier → `PARSER_ERROR` ou validation en échec, jamais de
  persistance partielle ; JSON Markdown ```xml → ignoré jusqu'à `<artifact` (mais le prompt l'interdit).
- **Pas de retry automatique** côté orchestrateur ni côté client : l'erreur est signalée (`retryable`),
  l'utilisateur relance ou reformule ; le rollback restaure l'état précédent.

---

## 6. Plan DevOps, CI/CD & KPIs / critères d'acceptation

### 6.1 Images Docker (multi-stage, non-root)

| Image | Cibles | Points clés |
| --- | --- | --- |
| `apps/api/Dockerfile` | `base` (node:20.15-alpine, corepack pnpm 9.12.2) → `dev` / `build` → `runner` | Contexte = racine du monorepo ; installation `--frozen-lockfile --filter @prism-forge/api...` ; `shared-types` buildé ; `pnpm --filter @prism-forge/api deploy --prod /prod/api` (pnpm 9.12, sans `--legacy`) ; `prisma generate` dans `/prod/api` ; `prisma` en **dependencies** (CLI requis pour `migrate deploy`) et `files: ["dist","prisma"]` ; `USER node` ; libc6-compat + openssl ; `HEALTHCHECK` `fetch /healthz` ; `CMD prisma migrate deploy && exec node dist/server.js` (surchargé par Compose prod et K8s : `node dist/server.js`, la migration étant un service/Job dédié) |
| `apps/web/Dockerfile` | `base` (node:20.15-alpine) → `dev` (`NEXT_STANDALONE=0`) / `builder` (`NEXT_STANDALONE=1`, `ARG NEXT_PUBLIC_API_BASE=/api`, `NEXT_PUBLIC_SANDBOX_URL=/sandbox/runtime.html`) → `runner` | Copie `.next/standalone` → `/app`, `.next/static` → `/app/apps/web/.next/static`, `public` → `/app/apps/web/public` (Monaco + sandbox inclus) ; `USER node` ; `HEALTHCHECK` `/login` ; `CMD ["node","apps/web/server.js"]` |

`.dockerignore` exclut `node_modules`, `dist`, `.next`, `docs`, `infrastructure`, `apps/web/public/monaco`,
`.env*` (hors modèles), tests implicites non copiés dans le runner.

### 6.2 Configuration, secrets & stockage

- **Validation d'environnement** (`apps/api/src/config/env.ts`, zod) : en `NODE_ENV=production`, refus de
  démarrer si `JWT_SECRET` est le secret de dev ou fait < 48 caractères, si `COOKIE_SECURE=false`, ou si la
  clé du provider actif (`OPENAI_API_KEY` / `ANTHROPIC_API_KEY`) est absente. `dotenv` charge
  `apps/api/.env` puis, en repli, le `.env` racine (sans jamais écraser l'environnement réel).
- **Secrets** : jamais dans le dépôt ni dans les images ; Compose prod via `--env-file .env.production`
  (`.env.production.example` fourni, variables critiques marquées `:?` pour échouer tôt) ; K8s via Secret
  `prism-secrets` créé hors dépôt (`secret.example.yaml` documente la forme, namespace `prism-forge`).
- **Redis** : `@fastify/rate-limit` (`global: false`, store Redis si disponible) ; 8 générations/min/
  utilisateur (clé `user:<id>`), 15 tentatives auth/min/IP ; réponse d'erreur normalisée
  `{ error: { code: 'RATE_LIMITED', message, requestId } }` ; en test, store mémoire.
- **S3/R2** : client interne (`S3_ENDPOINT`) pour suppressions et opérations serveur, client `presignClient`
  (`S3_PUBLIC_ENDPOINT`, défaut = `S3_ENDPOINT`) pour signer les URLs d'upload navigateur ;
  `S3_PUBLIC_BASE_URL` pour la lecture publique ; `S3_FORCE_PATH_STYLE=true` par défaut.
  `DELETE /v1/projects/:id` supprime les objets (best-effort) puis la cascade Prisma.
- **Dev** : Silo (`pgsty/silo:RELEASE.2026-12-16T00-00-00Z`), bucket `prism-assets` créé par `silo-init`
  (`mc alias set`, `mc mb --ignore-existing`, `mc anonymous set download`), healthcheck `mc ready local`.
  MinIO communautaire n'étant plus distribué publiquement (constat décembre 2026), Silo est le choix de
  remplacement en dev uniquement ; la prod impose un stockage externe.

### 6.3 GitOps / livraison

| Étape | Implémentation |
| --- | --- |
| CI (`ci.yml`, push `main` + PR, concurrence annulable) — job `quality` | `checkout` → pnpm 9.12.2 + Node 20.15 (cache pnpm) → `install --frozen-lockfile` → `prisma:generate` → `shared-types build` → `pnpm typecheck` → tests API → tests Web → `next build` (standalone, log `tee`) → `check-bundle.mjs` (budgets bloquants) → copie `public`/`.next/static` dans le standalone → `check-csp.mjs` → upload du log en échec |
| CI — job `docker` (`needs: quality`) | Buildx, builds API + Web sans push (cache GHA) → `docker compose config` dev + prod → rendu `kubectl kustomize infrastructure/k8s/base` (non vide, images attendues) |
| CD (`deploy.yml`, tags `v*.*.*` ou `workflow_dispatch.image_tag`) | `prepare` (owner minuscule, tag, noms d'images) → `images` (push GHCR `prism-forge-api|web:<tag>` + `:latest`, labels OCI, build-args `NEXT_PUBLIC_*`) → `deploy` (environnement `production`, `KUBE_CONFIG`) : `kubectl delete job --ignore-not-found` → Job `api-migrate` avec l'image du tag (`sed`) → `wait --for=condition=complete` (≤ 300 s) → `kustomize edit set image` ×2 → `kubectl apply -k .` → `rollout status` API + Web (≤ 300 s) → inventaire `get deploy,svc,ingress,hpa,pdb,pods` |
| Rollback | `workflow_dispatch` avec `image_tag=<tag précédent>` (le Job de migration est idempotent, les migrations sont censées être rétro-compatibles expand/contract) ; ou `kubectl rollout undo` en urgence |
| Prérequis premier déploiement | Cluster avec `ingress-nginx` + `cert-manager`, classe `nginx`, ClusterIssuer `letsencrypt-prod` ; domaine réel à substituer à `app.example.com` (`ingress.yaml`, `configmap.yaml`, `CORS_ORIGINS`) ; `prism-secrets` créé ; GitHub Environment `production` (reviewers), secret `KUBE_CONFIG`, visibilité du package GHCR ; images avec `imagePullSecrets` si dépôt privé |

### 6.4 Observabilité

- Logs **pino** JSON structurés (niveau `LOG_LEVEL`), `genReqId` accepte `X-Request-Id` entrant
  (`[A-Za-z0-9._-]{8,80}`) sinon UUID ; `trustProxy` activé en production ; Nginx propage `X-Request-Id` ;
  les logs d'erreur ne contiennent ni clé ni prompt complet ; `disableRequestLogging` en test.
- Santé : `/healthz` (liveness, toujours 200), `/readyz` (PostgreSQL `SELECT 1` + Redis `PING`, 503 sinon) ;
  healthchecks Docker et probes K8s alignés.
- **Non couvert à ce jour** : métriques applicatives (compteur SSE, latences par étape, tokens), tracing
  distribué, dashboards/alerting, remontée d'erreurs front (Sentry…). Voir décision D9.

### 6.5 KPIs & critères d'acceptation (extrait ; détail dans `QA-ACCEPTANCE.md`)

| Domaine | KPI / critère | Cible | Vérification |
| --- | --- | --- | --- |
| **SSE** | TTFB (en-têtes `200 text/event-stream`) p95 | < 300 ms (mock/local) · **< 500 ms** (staging) ; bloquant à 1 s | Mesure client sur pile complète |
| | Premier `file_delta` p95 | < 1,5 s (mock) · < 4 s (provider réel, cible) | Idem |
| | Fin de génération (`done`) | < 10 s (mock) · ≤ 90 s p95 (réel) ; bloquant > 300 s | Idem |
| | Complétude `Σ deltas = fichier final` | 100 % | `http.integration.test.ts` + mesure |
| | Taux de succès SSE | ≥ 99 % (mock) · ≥ 97 % (réel) | Logs / métriques Ingress |
| **Qualité** | Typecheck, tests API, tests Web | 0 erreur · **102/102** · **6/6** | Job `quality` |
| **Bundle** | First Load JS `/builder` · shared · landing | **≤ 160 kB** (mesuré 133,0) · ≤ 100 kB (87,2) · ≤ 120 kB (94,2) | `check-bundle.mjs` (bloquant) |
| **3D / runtime** | FPS p5 (laptop de référence, 1920×1080, DPR ≤ 2) | **≥ 55 FPS** (≥ 30 mobile) | Compteur FPS + DevTools |
| | DPR effectif · stabilité mémoire | ≤ 2 · ±10 % sur 3 min | Revue + profils |
| | Perte de contexte WebGL | Overlay + restauration sans rechargement | Test `WEBGL_lose_context` |
| **Accessibilité** | Lighthouse a11y (landing, login, dashboard, builder) · perf landing | ≥ 95 · ≥ 90 | Lighthouse CI |
| **Sécurité** | CSP pages : `default-src 'self'`, `script-src 'self' 'unsafe-inline'`, **sans `unsafe-eval`**, `frame-ancestors 'none'` | Conforme | `check-csp.mjs` (bloquant) |
| | Sandbox : `X-Frame-Options: SAMEORIGIN`, pas de CSP héritée, meta CSP `connect-src 'none'`, `no-store` | Conforme | `check-csp.mjs` |
| | Monaco : same-origin, cache 86 400 s | Conforme | `check-csp.mjs` |
| | Code backend/réseau/secret | 422 sans persistance | `validator.test.ts` (30 tests) + E2E |
| **SLO** | Disponibilité mensuelle · erreurs 5xx | ≥ 99,5 % · < 1 % | Sonde externe / logs |
| | Readiness · arrêt propre | `/readyz` 503 si dépendance HS · ≤ 15 s après SIGTERM, flux SSE finalisés | Probes + test `delete pod` |
| | Sauvegardes | RPO ≤ 24 h · RTO ≤ 4 h | PITR/snapshots testés |

### 6.6 Risques

| # | Risque | Prob. | Impact | Atténuation actuelle | Plan |
| --- | --- | --- | --- | --- | --- |
| R1 | **Dépendance de l'aperçu aux CDN tiers** (esm.sh, jsDelivr, Tailwind) : indisponibilité, changement d'offre, latence, chaîne d'appro | Moyenne | Élevé (aperçu inutilisable) | Versions épinglées, CSP liste blanche, fallback erreur explicite | D1 : auto-héberger les bundles |
| R2 | **Validation par regex** : faux négatifs (obfuscation), faux positifs sur code légitime | Moyenne | Moyen | Défense en profondeur (sandbox, CSP) ; 30 tests validateur ; allowlist | D2 : contrôle AST + compilation |
| R3 | **Pas de vérification de compilation/typage** avant `done` : l'aperçu peut échouer sur une erreur TS/JSX | Élevée | Moyen (UX) | ErrorBoundary + écran fatal + console ; rollback ; prompt strict | D2 : pré-check esbuild/`tsc` serveur |
| R4 | **Réponses LLM non conformes** (troncature à 12k tokens, `<file>` dans une chaîne, texte hors balises) | Moyenne | Moyen | Parseur tolérant/strict, `PARSER_ERROR` sans persistance, rollback, `retryable` | D3 : retry auto + sorties structurées |
| R5 | **Coût & latence LLM** sur projets volumineux (contexte 140 k car., sortie 12k tokens) | Moyenne | Moyen | Résumé par priorité + `omitted_files`, mise à jour partielle, timeout 180 s, rate-limit 8/min | D3/D6 : quotas, caching, métriques de coût |
| R6 | **Compromission de la sandbox** via `unsafe-eval` nécessaire à Babel (si CSP contournée) | Faible | Élevé | Origine opaque, `connect-src 'none'`, pas de `allow-same-origin`/`forms`/`popups`/`top-navigation` | D1 + audit sécu dédié |
| R7 | **Perte de génération à la déconnexion** (pas de reprise de flux, génération annulée) | Moyenne | Faible/Moyen | Génération stateless, rollback propre, relance manuelle | D6 : jobs asynchrones + reprise SSE (si besoin produit) |
| R8 | **Compose prod non HA** (PostgreSQL/Redis conteneurisés, mono-nœud, pas de sauvegarde intégrée) | Moyenne | Élevé si utilisé tel quel en prod | Compose prod documenté comme cible mono-serveur ; K8s prévu pour la prod | D4 : imposer PostgreSQL/Redis managés + backups |
| R9 | **Exploitation K8s manuelle** (kustomize + `sed`, pas de GitOps, HPA CPU seul pour charges SSE I/O-bound, pas de NetworkPolicy) | Moyenne | Moyen | Job de migration idempotent, PDB, probes, HPA 2→8 | D4 : Argo CD/Helm, métrique custom, NetworkPolicies |
| R10 | **Secrets K8s** gérés à la main (`kubectl create secret`) | Moyenne | Élevé | Secret hors dépôt, modèle non référencé par kustomization, `.dockerignore` | D5 : External Secrets / Sealed Secrets |
| R11 | **Chaîne d'appro incomplète** : pas de scan CVE images, SBOM, signature, `pnpm audit` | Moyenne | Moyen | Lockfile figé, images officielles épinglées, builds CI sans push | D10 : Trivy/Grype + SBOM + signature cosign |
| R12 | **Couverture E2E navigateur absente** : la sandbox, le streaming réel et la CSP ne sont pas exercés dans un vrai navigateur en CI | Élevée | Moyen | Tests d'intégration HTTP/SSE (Fastify réel, Prisma en mémoire), `check-csp.mjs`, tests unitaires parseur/validateur | D11 : Playwright sur 3 templates en mode mock (staging) |
| R13 | **Assets orphelins S3** (suppression best-effort, pas de GC, pas de file de retry) | Faible | Faible/Moyen | Suppression à la suppression du projet, clés préfixées `projects/<userId>/<projectId>/` | D7 : job de réconciliation |
| R14 | **Données envoyées au LLM** (prompts et code projet vers OpenAI/Anthropic) | Certaine | Moyen (conformité) | Aucun secret dans les projets ; pas de télémétrie prompt | D13 : DPA, région, rétention, information utilisateur |
| R15 | **Build standalone Web non validé sur Linux** (EPERM symlink Windows contourné par `NEXT_STANDALONE=0`) | Moyenne | Moyen | Chemins d'artefacts conformes à la doc Next monorepo ; job CI + image Docker prévus | Premier run CI à faire (P0) |

### 6.7 Décisions ouvertes à trancher

| ID | Décision | Options | Recommandation |
| --- | --- | --- | --- |
| **D1** | Distribution des dépendances de la sandbox | (a) CDN esm.sh/jsDelivr/Tailwind (statu quo) · (b) bundles vendorisés auto-hébergés servis same-origin depuis `/sandbox/vendor/*` (+ Tailwind compilé ou préflight) | **(b)** avant GA : supprime la dépendance externe, la latence et le risque de chaîne d'appro ; coût : pipeline de build vendor + cache long ; Babel reste nécessaire (ou esbuild-wasm) |
| **D2** | Niveau de vérification du code généré | (a) Regex (statu quo) · (b) regex + compilation `esbuild` (syntaxe/imports) en serveur · (c) + analyse AST (acorn/ts-morph) des appels dangereux | **(b)** en P0 (élimine R3, quasi gratuit), **(c)** en P1 |
| **D3** | Fiabilité de la génération LLM | (a) Relance manuelle (statu quo) · (b) 1 retry automatique serveur sur erreur parseur/validation (avec rappel correctif) · (c) sorties structurées (tool calling / JSON Schema) | **(b)** en P1 avec métrique de taux de succès par mode ; évaluer (c) par provider ; activer le prompt caching (system stable) |
| **D4** | Cible de production | (a) Compose prod mono-serveur · (b) K8s kustomize + Actions · (c) K8s + Helm/Argo CD, PostgreSQL & Redis managés | **(b)** pour le lancement, **(c)** dès la première équipe SRE : DB/Redis managés obligatoires (R8), Argo CD pour le drift, HPA sur métrique custom (générations concurrentes) |
| **D5** | Gestion des secrets K8s | (a) `kubectl create secret` (statu quo) · (b) Sealed Secrets · (c) External Secrets Operator (Vault/AWS SM/GCP SM) | **(c)** si un coffre existe déjà, sinon **(b)** ; rotation `JWT_SECRET` à documenter (invalide les sessions) |
| **D6** | Modèle d'exécution des générations | (a) SSE synchrone, annulé si le client part (statu quo) · (b) job asynchrone + file (BullMQ/Redis) + reprise SSE par `generationId` · (c) synchrone + persistance des générations pour reprise | **(a)** au lancement (simple, sans état) ; **(c)** si la perte à la déconnexion est remontée comme douleur ; définir aussi un quota de générations concurrentes par utilisateur (actuellement 1 côté client, non garanti serveur) |
| **D7** | Cycle de vie des assets S3 | (a) Best-effort (statu quo) · (b) file de retry + job cron de réconciliation (préfixes orphelins, rétention) | **(b)** en P1 (faible coût, évite la dérive de stockage et les données résiduelles) |
| **D8** | Protection CSRF | (a) `SameSite=Lax` + JSON same-origin + CORS liste blanche (statu quo) · (b) jeton CSRF explicite double-submit | **(a)** suffisant tant que l'app et l'API restent same-site ; passer à **(b)** si un déploiement cross-site ou sous-domaine distinct est requis |
| **D9** | Observabilité | (a) Logs pino + probes (statu quo) · (b) OpenTelemetry (traces SSE, métriques provider/parseur/validation) + Prometheus/Grafana + alerting · (c) + Sentry front | **(b)** en P0/P1 : sans métriques, les KPIs SSE et le taux d'erreur ne sont pas mesurables en continu ; définir 4 alertes (taux d'erreur SSE, latence premier delta p95, `/readyz`, saturation HPA) |
| **D10** | Durcissement chaîne d'appro | (a) Aucun scan (statu quo) · (b) Trivy sur les images + `pnpm audit` + Dependabot/Renovate · (c) + SBOM + signature cosign + politique d'admission | **(b)** en P0, **(c)** avant ouverture commerciale |
| **D11** | Tests E2E navigateur | (a) Recette manuelle (statu quo) · (b) Playwright en staging (login → génération mock → rendu des 3 templates → export ZIP → vérif CSP/console) · (c) + tests de perte de contexte WebGL | **(b)** en P0/P1 : c'est le seul moyen de prouver automatiquement que « ça rend » dans un vrai navigateur |
| **D12** | Rétention & conformité | RGPD : rétention des projets, tokens de refresh expirés, logs, suppression de compte (cascade + S3), export des données | À trancher avant ouverture publique : durées (ex. refresh expirés purgés à J+30, logs 30 j), politique de suppression de compte, mentions légales et information sur le traitement LLM (D13) |
| **D13** | Gouvernance des données LLM | Choix du provider (OpenAI vs Anthropic vs modèle hébergé UE), DPA, région, rétention, opt-out d'entraînement | Choisir selon exigences clients ; rendre le provider configurable par déploiement (déjà le cas : `LLM_PROVIDER`) et documenter dans la politique de confidentialité |

### 6.8 Plan de mise en production proposé

**P0 — avant toute exposition publique** : premier run CI complet (valider standalone Linux, builds Docker,
`compose config`, `kustomize`) · D11 Playwright (3 templates en mock + parcours auth/dashboard/export) ·
D10(b) scan images · D2(b) pré-check compilation · D1 bundles sandbox auto-hébergés · D9(b) métriques SSE
minimales + alertes · domaine/TLS réels + `prism-secrets` + environnement `production` avec reviewers ·
sauvegardes PostgreSQL testées.

**P1 — dans les 3 mois** : D3(b) retry + prompt caching · D4(c) GitOps Argo CD + NetworkPolicies + DB/Redis
managés · D5 External Secrets · D7 GC assets · D2(c) AST · D12 rétention/RGPD.

**P2 — échelle** : reprise SSE (D6), HPA sur métrique custom, multi-région, marketplace de templates,
évaluation automatisée de la qualité visuelle générée.

### 6.9 Ce qui n'a **pas** été vérifié localement (à couvrir par la CI / staging)

- `docker build` des deux images, `docker compose up` dev et prod, exécution réelle de Nginx (SSE/TLS),
  `prisma migrate deploy` sur un PostgreSQL réel, upload présigné vers Silo/S3/R2, CORS du stockage.
- Application des manifestes K8s sur un cluster (seul le parsing YAML a été contrôlé), Ingress +
  cert-manager, HPA/PDB, probes.
- Exécution des workflows GitHub Actions (le dépôt n'est pas initialisé) et build Next **standalone** sous
  Linux (Windows impose `NEXT_STANDALONE=0`).
- Appels réels OpenAI/Anthropic (aucune clé disponible) : seuls le provider `mock` et les tests
  d'orchestration avec providers scénarisés ont été exécutés.

---

## Annexe A — Reproductibilité des vérifications

```bash
# Qualité (équivalent job CI « quality »)
pnpm install --frozen-lockfile
pnpm --filter @prism-forge/api prisma:generate
pnpm --filter @prism-forge/shared-types build
pnpm typecheck
pnpm --filter @prism-forge/api test            # 6 fichiers · 102 tests
pnpm --filter @prism-forge/web test            # 1 fichier · 6 tests
pnpm --filter @prism-forge/web build 2>&1 | tee web-build.log   # Windows : NEXT_STANDALONE=0
node scripts/check-bundle.mjs web-build.log
node scripts/check-csp.mjs

# Infra (sans cluster)
cp .env.example .env && docker compose -f infrastructure/docker/docker-compose.dev.yml --env-file .env config --quiet
cp .env.production.example .env.production && docker compose -f infrastructure/docker/docker-compose.prod.yml --env-file .env.production config --quiet
kubectl kustomize infrastructure/k8s/base > /dev/null
```

| Fichier | Rôle dans la revue |
| --- | --- |
| `apps/api/src/services/llm/orchestrator.service.ts` | Cœur génération : événements, fusion, validation, erreurs, timeout/abort |
| `apps/api/src/services/codeParser.service.ts` | Parseur XML incrémental (29 tests) |
| `apps/api/src/services/validator.service.ts` | Garde-fous anti-backend/secrets/assets (30 tests) |
| `apps/api/src/prompts/system.prompt.ts` | Prompt système dynamique et contrat de sortie |
| `apps/api/src/routes/generate.routes.ts` | SSE : hijack, heartbeat, annulation, persistance |
| `apps/web/src/hooks/useAiStream.ts` · `apps/web/src/lib/sse.ts` | Client SSE et parseur côté navigateur |
| `apps/web/public/sandbox/runtime.html` | Runtime sandbox (Babel, import map, CSP, postMessage, WebGL) |
| `apps/web/src/middleware.ts` · `next.config.mjs` | CSP et en-têtes de l'hôte |
| `infrastructure/nginx/prism-app.conf` | Contrat SSE Nginx (dev/prod) |
| `infrastructure/k8s/base/ingress.yaml` | Contrat SSE Ingress + TLS |
| `.github/workflows/{ci,deploy}.yml` | Portes qualité et chaîne de déploiement |
| `docs/QA-ACCEPTANCE.md` · `docs/REFERENCE-PROMPTS.md` | Critères mesurables et prompts de référence |
