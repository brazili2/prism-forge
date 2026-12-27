# @prism-forge/continue-agent

Intégration de l'agent Continue dans Prism Forge.

## Sources upstream

Les sources Continue copiées depuis `https://github.com/continuedev/continue` sont conservées telles quelles dans :

- `core/` → `packages/continue-agent/core/`
- `packages/` → `packages/continue-agent/packages/`

Seuls ces deux dossiers ont été copiés (pas de `gui/`, `docs/`, `media/`, `eval/`, ni `package-lock.json`). Leur arbre de dépendances est trop lourd pour être installé dans le workspace pnpm principal : `pnpm-workspace.yaml` les exclut explicitement et ils servent de référence/upstream.

## Boucle d'agent exposée

`src/index.ts` expose la boucle multi-étapes (`runAgentLoop`) et les outils compatibles avec la syntaxe Continue ` ```tool ` :

- `read_file`, `ls`, `create_new_file`, `single_find_and_replace`, `grep_search`
- les chemins sont confinés au workspace ; les secrets (`.env`, `cookies.txt`, clés privées) et dossiers techniques (`.git`, `node_modules`, etc.) sont refusés ;
- les sorties d'outils sont réinjectées dans la conversation jusqu'à la réponse finale ou `maxSteps`.

L'API Prism Forge consomme ce package via `workspace:*` et expose `POST /api/agent/run` (authentifié, rate-limité). Les préfixes `/agent/run` (Nginx/Next stripping `/api`), `/api/agent/run`, `/api/v1/agent/run` et `/v1/agent/run` sont enregistrés.

Côté provider, `LLM_PROVIDER=openai` (avec `LLM_BASE_URL` optionnel) ou `openai_compatible` (`LLM_BASE_URL` requis) cible un endpoint OpenAI-compatible personnalisé (Groq, OpenRouter, Ollama, vLLM…), avec `LLM_MODEL` et `LLM_API_KEY` (repli `OPENAI_API_KEY`). Les tests d'intégration vérifient les cinq outils Continue via un faux endpoint SSE OpenAI-compatible.

Le package est compilé en CommonJS dans `dist/` avant l'API (`apps/api` scripts `build`/`typecheck`/`test`/`dev`).
