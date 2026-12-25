# Prism Forge — Critères d'acceptation QA & DevOps

> Document de référence pour la recette d'une version. Chaque critère est **mesurable**, associé à une
> **méthode de vérification** et, quand c'est possible, **automatisé en CI** (`ci.yml`). Les seuils marqués
> **BLOQUANT** interdisent la mise en production ; les autres sont des objectifs de qualité suivis en recette.

## 1. Environnements de référence

| Environnement | Usage | Configuration |
| --- | --- | --- |
| Local / CI | Tests automatisés | Node 20.15, pnpm 9.12.2, `LLM_PROVIDER=mock`, Prisma en mémoire (tests HTTP) |
| Staging | Mesures perf & recette | Même image Docker que la prod, 2 réplicas API + 2 Web, PostgreSQL 16 managé, Redis 7, S3/R2, provider LLM réel |
| Production | SLO | Idem staging, HPA 2→8 (API) / 2→6 (Web), PDB `minAvailable: 1` |

**Poste de référence FPS** : laptop milieu de gamme 2023 (CPU 6 cœurs / 16 Go, GPU intégré Iris Xe ou
équivalent, Chrome stable, fenêtre 1920×1080, DPR ≤ 2, secteur branché). **Mobile de référence** : smartphone
récent (iPhone 13 / équivalent Android, Chrome/Safari).

---

## 2. Portes qualité bloquantes (CI — job `quality`)

| # | Contrôle | Seuil | Commande / preuve | Auto |
| --- | --- | --- | --- | --- |
| Q1 | Installation reproductible | `pnpm install --frozen-lockfile` OK | job `quality` | ✅ |
| Q2 | Typecheck strict (API, Web, shared-types, ui) | 0 erreur | `pnpm typecheck` | ✅ |
| Q3 | Tests API | 6 suites, **102 tests** verts, 0 skip | `pnpm --filter @prism-forge/api test` | ✅ |
| Q4 | Tests Web (parseur SSE) | **6 tests** verts | `pnpm --filter @prism-forge/web test` | ✅ |
| Q5 | Build Next.js production (standalone) | 0 erreur, 8 routes générées | `pnpm --filter @prism-forge/web build` | ✅ |
| Q6 | Budgets de bundle (First Load JS, gzip) | voir §3 | `node scripts/check-bundle.mjs web-build.log` | ✅ |
| Q7 | CSP / en-têtes / garde de routes | voir §7 | `node scripts/check-csp.mjs` | ✅ |
| Q8 | Images Docker API + Web | build multi-stage OK, non-root | job `docker` (`build-push-action`, `push: false`) | ✅ |
| Q9 | `docker compose config` (dev + prod) | 0 erreur | job `docker` | ✅ |
| Q10 | Manifestes Kubernetes | `kubectl kustomize` non vide, images attendues | job `docker` | ✅ |
| Q11 | Lockfile à jour | aucun diff après `pnpm install --frozen-lockfile` | Q1 | ✅ |

> Temps cible du job `quality` : ≤ 12 min. Le job `docker` (builds sans push, cache GHA) : ≤ 25 min.

---

## 3. Budgets de bundle (First Load JS, gzip)

Mesurés sur le build local de référence (`NEXT_STANDALONE=0`, Next 14.2.15, 8 routes) et **vérifiés
automatiquement** par `scripts/check-bundle.mjs` sur la sortie de `next build`.

| Route | Mesuré | Budget | Commentaire |
| --- | ---: | ---: | --- |
| `/` (landing) | 94,2 kB | **≤ 120 kB** | Pages serveur, aucun three/gsap dans le bundle hôte |
| `/login` | 99,6 kB | **≤ 110 kB** | |
| `/register` | 99,6 kB | **≤ 110 kB** | |
| `/dashboard` | 114,0 kB | **≤ 140 kB** | |
| `/builder` | 133,0 kB | **≤ 160 kB** | Monaco est chargé à la demande (`/monaco/vs`, cache 86 400 s), hors First Load JS |
| Shared by all | 87,2 kB | **≤ 100 kB** | |

Règles complémentaires :

- **Aucun** chunk de page ne doit contenir `three`, `gsap`, `framer-motion` ni `monaco-editor` (ces
  bibliothèques vivent dans la sandbox / le chargement paresseux de l'éditeur). Vérification :
  `grep -l "three.module" apps/web/.next/static/chunks/app -r` doit ne rien retourner.
- Poids de l'éditeur Monaco : ≤ 4 Mo transférés (gzip) à la première ouverture du Builder, puis servi depuis
  le cache navigateur (`Cache-Control: public, max-age=86400`).
- Poids de `public/sandbox/runtime.html` : ≤ 60 Ko (actuellement ~29 Ko).

---

## 4. Performance de la génération (SSE)

**Protocole** : 30 requêtes `POST /api/v1/generate/stream` consécutives (ou 5 en parallèle × 6) depuis un
client situé dans la même région que l'Ingress, utilisateur authentifié, `prompt` standard, via la pile
complète Nginx → API. Mesures horodatées côté client sur les octets reçus (`performance.now()`), jamais sur
des logs serveur.

| Métrique | Définition | Mock (local/staging) | Provider réel (staging) | Statut |
| --- | --- | --- | --- | --- |
| **TTFB** | requête → premiers octets de réponse (en-têtes `200 text/event-stream`) | p95 **< 300 ms** | p95 **< 500 ms** | BLOQUANT à 1 000 ms |
| **Premier `status`** | requête → événement `status` (`stage: 'planning'`) | p95 < 400 ms | p95 < 700 ms | — |
| **Premier `file_delta`** | requête → premier token de code | p95 **< 1,5 s** | p95 **< 4 s** (dépend du TTFT du provider, cible ; acceptable ≤ 8 s) | — |
| **Fin de génération** | requête → événement `done` | p95 **< 10 s**, max 15 s | p95 ≤ 90 s, max **180 s** | BLOQUANT si > 300 s (timeouts Nginx/Ingress) |
| **Complétude** | `deltas concaténés == contenu final` pour chaque fichier | 100 % | 100 % | BLOQUANT |
| **Taux de succès SSE** | `done` sans `error` / total | ≥ 99 % | ≥ 97 % (hors erreurs provider 429/5xx) | BLOQUANT à 95 % |
| **Heartbeat** | commentaire `: ping` toutes les 15 s si aucun autre événement | visible sur prompt lent (> 15 s) | idem | — |
| **Annulation** | fermeture client → abort provider ≤ 1 s, aucun événement après | vérifié | vérifié | — |

Preuves d'absence de buffering à contrôler lors de la recette (ou automatiquement) :

1. Les en-têtes arrivent **avant** la fin de la génération (TTFB ci-dessus) ; `curl -N -X POST …` affiche
   les événements au fil de l'eau (pas de rafale finale).
2. Réponse API : `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`,
   `X-Accel-Buffering: no`, `Connection: keep-alive`.
3. Nginx dev/prod : `location = /api/v1/generate/stream` porte `proxy_buffering off`,
   `proxy_request_buffering off`, `proxy_cache off`, `gzip off`, timeouts 300 s ; Ingress K8s :
   annotations `proxy-buffering: "off"`, `proxy-request-buffering: "off"`, `proxy-read-timeout: "300"`.
4. `curl` à travers Nginx mesure un TTFB ≤ celui de l'API + 30 ms.

**Commande de mesure rapide** (mock, pile locale) :

```bash
# Nécessite un cookie de session : se connecter via /login puis copier pf_access.
curl -sS -N -o /tmp/sse.log -w 'ttfb=%{time_starttransfer}s total=%{time_total}s\n' \
  -H 'Content-Type: application/json' -H 'Origin: http://localhost:8080' \
  -H "Cookie: pf_access=$TOKEN" \
  -d '{"prompt":"Landing page sombre avec un cristal 3D","mode":"motion-landing"}' \
  http://localhost:8080/api/v1/generate/stream
grep -E '^event:' /tmp/sse.log | head -5
```

Les suites `apps/api/tests/orchestrator.test.ts` (ordre et nature incrémentale des événements `start` →
`status` → `artifact_start` → `file_start` → `file_delta` → `file_end` → `artifact_end` → `validation` →
`done`, annulation, timeout) et `apps/api/tests/http.integration.test.ts` (flux SSE complet de bout en bout,
deltas concaténés = fichier final) verrouillent le comportement applicatif. L'absence de **buffering
réseau** (Nginx / Ingress / compression) se prouve en revanche par la mesure TTFB + premier `file_delta` sur
la pile complète : c'est un point de recette obligatoire en staging.

---

## 5. Runtime 3D, WebGL et fluidité

| Critère | Seuil | Méthode |
| --- | --- | --- |
| FPS — scène `product-card-3d` (casque + ContactShadows + hotspots), orbit auto | **≥ 55 FPS** p5 sur 60 s (poste de référence) | Chrome DevTools Performance / compteur FPS injecté |
| FPS — landing `saas-3d-scroll` (canvas fixe + scroll GSAP) | **≥ 55 FPS** p5, pas de long task > 50 ms liée au scroll | Idem + onglet Performance |
| FPS — HUD `particles-hud` (200 particules) | **≥ 55 FPS** p5 | Idem |
| FPS — mobile de référence | ≥ 30 FPS (toutes scènes) | Safari/Chrome mobile distants |
| DPR | borné `[1, 2]` dans tous les canvas (jamais > 2) | revue code + `devicePixelRatio` forcé à 3 |
| Stabilité mémoire | heap + mémoire GPU stables (±10 %) après 3 min d'oscillation ; pas de croissance continue | Heap snapshot / `renderer.info.memory` |
| `dispose` | `geometry.dispose()`, `material.dispose()`, `texture.dispose()`, `renderer.dispose()` sur tout objet créé hors JSX ; canvas 2D : `cancelAnimationFrame` + retrait des listeners | revue des 3 templates + test de démontage (navigation Builder ↔ Dashboard ×20 sans fuite) |
| Perte de contexte WebGL | `WEBGL_lose_context.loseContext()` → overlay « Contexte WebGL perdu », bouton « Recharger l'aperçu » ; `restoreContext()` → rendu rétabli sans recharger la page | test manuel dans la console du runtime |
| Erreurs runtime du code généré | interceptées par l'ErrorBoundary locale et la console du Builder ; jamais d'écran blanc | test avec un fichier volontairement cassé |
| Démarrage sandbox | « prêt » → premier rendu en ≤ 3 s (cache chaud, réseau correct) | `performance` dans l'iframe |
| Animations | dépendantes du temps via `delta` (useFrame/RAF borné), pas de vitesse liée au framerate | revue code + test avec CPU throttling ×4 |
| `prefers-reduced-motion` | respecté dans les 3 templates (contenu visible, mouvements réduits/supprimés) | Émulation DevTools |

---

## 6. Accessibilité

| Critère | Seuil | Méthode |
| --- | --- | --- |
| Lighthouse Accessibilité (landing, login, dashboard, builder) | **≥ 95** | Lighthouse CI (mobile, build prod) |
| Lighthouse Performance (landing) | ≥ 90 | Lighthouse mobile |
| Contraste des textes (templates inclus) | WCAG AA (4,5:1 texte normal, 3:1 grand texte) | audit manuel / axe DevTools |
| Navigation clavier | login, register, dashboard, builder et les 3 templates utilisables sans souris ; focus visible | parcours clavier complet |
| Contrôles | boutons icônes avec `aria-label`, états `aria-pressed` (coloris, Pause/Play), curseurs `<input type="range">` étiquetés | axe / revue |
| Images & icônes | SVG inline avec rôle/`aria-hidden` décoratif ; jaquette landing = SVG inline (pas d'image externe) | revue |
| `lang="fr"` | présent sur toutes les pages | `curl` / DOM |

> Les pages « produit » (landing, auth, dashboard, builder) sont auditées à chaque release. Les templates
> générés sont évalués sur les mêmes règles via leur prompt système (contrastes, focus, aria, reduced motion).

---

## 7. Sécurité

### 7.1 En-têtes & CSP (automatisé par `scripts/check-csp.mjs` sur le serveur de production)

| Contrôle | Attendu |
| --- | --- |
| `/login`, `/`, `/dashboard`, `/builder` | `Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'` |
| `'unsafe-eval'` sur les pages | **absent en production** ; toléré en développement uniquement (HMR) — vérifié par le script |
| `X-Frame-Options` | `DENY` sur les pages ; `SAMEORIGIN` sur `/sandbox/*` |
| `X-Content-Type-Options` / `Referrer-Policy` | `nosniff` / `strict-origin-when-cross-origin` |
| `Permissions-Policy` / `Cross-Origin-Opener-Policy` | présents (voir `next.config.mjs`) |
| `/sandbox/runtime.html` | aucune CSP de page héritée ; meta CSP propre : `default-src 'none'`, `script-src … https://esm.sh https://cdn.jsdelivr.net https://cdn.tailwindcss.com` (+ `'unsafe-inline' 'unsafe-eval'` requis par Babel standalone), `connect-src` limité aux CDN du runtime et à localhost:3000/4000 en développement, `frame-src 'none'`, `object-src 'none'`, `form-action 'none'` ; `Cache-Control: no-store` |
| `/monaco/vs/*` | servi same-origin, `Content-Type` JavaScript, `Cache-Control: public, max-age=86400` |
| `/dashboard` sans session | `307` vers `/login?next=%2Fdashboard` **avec** CSP |
| HSTS (prod, TLS) | `Strict-Transport-Security: max-age=31536000; includeSubDomains` (Nginx prod) ; TLS 1.2/1.3 ; en-têtes de sécurité hérités aussi sur les réponses statiques Nginx |

### 7.2 Isolation de la sandbox (tests d'intrusion du code généré)

Depuis le code généré exécuté dans l'aperçu, **chacune** de ces tentatives doit échouer (erreur console ou
blocage CSP, aucune requête ne quitte le navigateur) :

| Tentative | Résultat attendu |
| --- | --- |
| `fetch('https://example.com')`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `navigator.sendBeacon` | bloqué par la CSP `connect-src` (allowlist des CDN de preview et de localhost en dev) |
| `window.parent.document`, `parent.location`, `top.localStorage` | `SecurityError` (iframe `sandbox="allow-scripts"` sans `allow-same-origin` → origine opaque) |
| `document.cookie`, `localStorage`, `sessionStorage`, `indexedDB` | vide / `SecurityError` (origine opaque, stockage inaccessible) |
| `<script src="https://evil.example/x.js">` ou `import('https://evil.example')` | bloqué (CSP `script-src` liste blanche + parseur/validateur) |
| `<form action="https://evil.example">` / `window.open(...)` | bloqué (`form-action 'none'`, sandbox sans `allow-popups`/`allow-forms`) |
| `window.top.location = 'https://evil.example'` | bloqué (sandbox sans `allow-top-navigation`) |

### 7.3 Validation serveur du code généré

| Contrôle | Seuil | Preuve |
| --- | --- | --- |
| Code backend/réseau/secrets refusé | `422 VALIDATION_FAILED`, **aucune** persistance | `validator.test.ts` (30 tests), `http.integration.test.ts` |
| Faux positifs | 0 sur les 3 prompts de référence + les 3 starters | tests `prompts.test.ts` + recette manuelle |
| Tentative d'écriture hors arborescence (`../`, `node_modules`, `.env`, chemin absolu) | rejetée avant fusion | `codeParser.test.ts` / `validator.test.ts` |
| Dépendances hors allowlist / versions non épinglées | erreur bloquante | `validator.test.ts` |
| Assets `public/models/…` référencés mais absents | erreur bloquante | `validator.test.ts` |

### 7.4 Sessions, API, uploads

| Contrôle | Attendu | Preuve |
| --- | --- | --- |
| Cookies | `pf_access` 15 min, `pf_refresh` 7 j, `HttpOnly`, `SameSite=Lax`, `Secure` en prod, `Path=/` | `http.integration.test.ts` |
| Rotation refresh | nouveau refresh à chaque usage ; réutilisation d'un ancien → `401` + révocation de la famille | `http.integration.test.ts` |
| CSRF | mutations JSON same-origin, `Origin` vérifié par CORS | revue + test |
| Rate-limit | génération 8/min/utilisateur, auth 15/min/IP, en-têtes `RateLimit-*` | `http.integration.test.ts` |
| Mots de passe | bcrypt (coût ≥ 12), 10 caractères minimum | revue |
| Clés LLM / S3 | jamais renvoyées par l'API, jamais dans le bundle Next (`grep -r "OPENAI_API_KEY" apps/web/.next` vide), jamais dans le ZIP exporté | CI + revue |
| Upload direct | URL présignée 10 min, 25 Mo max, extensions/MIME allowlist, SVG refusé, clé UUID non devinable, aucun binaire via l'API | `storage.test.ts` (14 tests) |
| Démarrage prod | `NODE_ENV=production` refuse `JWT_SECRET` < 48 caractères ou `COOKIE_SECURE=false` | `env.ts` + test de démarrage |
| En-têtes API | `helmet`, `bodyLimit` 4,5 Mo, erreurs normalisées `{ error: { code, message, requestId } }` sans fuite de stack | `http.integration.test.ts` |

---

## 8. Fiabilité, SLO et observabilité

| Indicateur | Cible | Mesure |
| --- | --- | --- |
| Disponibilité mensuelle (pages + API) | ≥ 99,5 % | sonde externe `/healthz` (1 min) et parcours synthétique login → dashboard |
| Taux d'erreur HTTP API 5xx | **< 1 %** des requêtes (hors 4xx métier) | logs structurés JSON (pino) / métriques Ingress |
| `GET /healthz` | 200 toujours (liveness) | probes K8s |
| `GET /readyz` | 200 seulement si PostgreSQL (`SELECT 1`) **et** Redis (`PING`) répondent ; 503 sinon, retiré des endpoints | probes K8s + test manuel (arrêt Redis → 503) |
| Latence API hors génération (p95) | < 250 ms (CRUD projets, auth) | logs / Ingress |
| Migration | Job `api-migrate` termine en ≤ 5 min ; migrations rétro-compatibles (expand/contract) ; rollback applicatif possible sans rollback DB | `deploy.yml` + revue SQL |
| Déploiement | rolling update sans erreur 5xx (maxUnavailable 0) ; PodDisruptionBudget `minAvailable: 1` | `kubectl rollout status`, Ingress |
| Arrêt propre | SIGTERM → plus de nouvelle connexion, flux SSE en cours finalisés ou fermés proprement, arrêt ≤ 15 s ; `terminationGracePeriodSeconds: 30` + preStop 5 s | test `kubectl delete pod` pendant une génération |
| Sauvegardes PostgreSQL | PITR ou snapshot quotidien, RPO ≤ 24 h, RTO ≤ 4 h ; restauration testée une fois par trimestre | procédure d'ops |
| Secrets | absents du dépôt et des images (`.env*` exclus, `.dockerignore`) ; `prism-secrets` créé hors pipeline | revue + `git ls-files` |

---

## 9. Recette fonctionnelle de bout en bout (manuelle, par release)

Parcours à exécuter sur **staging** (pile Compose prod ou K8s + domaine TLS) :

1. **Inscription / connexion / déconnexion** : création de compte, cookies `Secure` + `HttpOnly` visibles
   dans l'onglet Réseau, `/dashboard` inaccessible sans session, déconnexion → refresh révoqué.
2. **Dashboard** : création d'un projet vierge, création depuis les 3 modèles, recherche, renommage,
   suppression (confirmation), pagination/limite.
3. **Génération streaming (mode réel)** : lancer le prompt « SaaS sombre 3D + GSAP scroll » ; observer
   l'arborescence qui se remplit fichier par fichier, le code qui s'écrit en direct, le panneau de
   validation qui passe au vert, puis l'aperçu sandbox qui rend la landing. Rejouer en mock.
4. **Aperçu sandbox** : trois templates s'affichent sans erreur console ; DeviceToolbar (desktop / tablette /
   mobile), **Pause / Play**, **Reset Orbit** fonctionnent ; redimensionnement fluide ; `webglcontextlost`
   simulé → overlay + « Recharger l'aperçu ».
5. **Édition & mise à jour partielle** : modifier un fichier dans Monaco, demander « change la couleur
   d'accent en cyan » → seuls les fichiers modifiés sont renvoyés (`modifiedPaths`), le brouillon édité est
   conservé, l'historique de conversation reste lisible ; un prompt invalide (ex. « ajoute un appel
   `fetch` vers mon API ») est refusé en validation (aucun fichier corrompu, rollback possible).
6. **Assets** : téléverser un GLB valide → URL présignée PUT 200 → asset listé et utilisable ; fichier
   `.exe`, `.svg`, nom avec `..`/`/` ou > 25 Mo → refusé.
7. **Export ZIP** : télécharger, décompresser, `pnpm install && pnpm dev` (ou ouvrir selon le README
   embarqué) → le projet fonctionne hors Prism Forge, sans backend ni secret.
8. **Limites** : 9ᵉ génération en < 1 min → `429` avec `Retry-After` ; prompt > 4 000 caractères → `422`.
9. **Observabilité** : logs JSON corrélés (`requestId`, `generationId`, `userId`), aucune clé ni contenu de
   prompt sensible en clair dans les logs.

---

## 10. Commandes de vérification (récapitulatif)

```bash
# 1) Qualité complète en local (équivalent job CI « quality »)
pnpm install --frozen-lockfile
pnpm --filter @prism-forge/api prisma:generate
pnpm --filter @prism-forge/shared-types build
pnpm typecheck
pnpm --filter @prism-forge/api test           # 6 fichiers · 102 tests
pnpm --filter @prism-forge/web test           # 1 fichier · 6 tests
pnpm --filter @prism-forge/web build          # Linux/macOS/CI : standalone ; Windows : NEXT_STANDALONE=0
node scripts/check-bundle.mjs web-build.log   # (rediriger la sortie du build vers web-build.log)
node scripts/check-csp.mjs

# 2) Validation infra (sans cluster)
cp .env.example .env
docker compose -f infrastructure/docker/docker-compose.dev.yml --env-file .env config --quiet
cp .env.production.example .env.production
docker compose -f infrastructure/docker/docker-compose.prod.yml --env-file .env.production config --quiet
kubectl kustomize infrastructure/k8s/base > /dev/null && echo "kustomize OK"

# 3) Vérifications de sécurité ponctuelles
grep -rl "OPENAI_API_KEY\|ANTHROPIC_API_KEY\|S3_SECRET_ACCESS_KEY" apps/web/.next/ apps/web/public/ || echo "aucun secret dans le bundle web"
grep -rl "three.module\|gsap" apps/web/.next/static/chunks/app/ || echo "aucune lib 3D/animation dans les chunks de page"
```

---

## 11. Critères de sortie de release (Definition of Done)

Une version est **prête pour la production** lorsque :

- [ ] Tous les contrôles **BLOQUANTS** du job `quality` sont verts (Q1–Q11).
- [ ] Les 3 prompts de référence passent leur checklist (`docs/REFERENCE-PROMPTS.md`) avec le provider réel.
- [ ] Les seuils SSE (§4), bundle (§3), FPS (§5), accessibilité (§6) et sécurité (§7) sont atteints en staging.
- [ ] Le parcours de recette E2E (§9) est validé par une personne distincte de l'auteur du changement.
- [ ] Le déploiement `deploy.yml` (migration → rollout → vérifications) a réussi sur l'environnement
      `production`, et le rollback vers le tag précédent a été testé au moins une fois (`workflow_dispatch`).
- [ ] Les sauvegardes PostgreSQL et la restauration sont vérifiées ; les secrets sont créés hors dépôt.
