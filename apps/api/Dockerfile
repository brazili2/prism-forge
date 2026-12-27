# syntax=docker/dockerfile:1.7
# ─────────────────────────────────────────────────────────────────────────────
# Prism Forge — image API Fastify
# Le contexte de build est la RACINE du monorepo :
#   docker build -f apps/api/Dockerfile --target runner -t prism-forge-api .
#
# Cibles :
#   dev    → tsx watch + Prisma CLI + migrate deploy au démarrage (compose dev)
#   runner → bundle de production autonome (prisma deploy + node dist/server.js)
# ─────────────────────────────────────────────────────────────────────────────

FROM node:20.15-alpine AS base
# openssl : moteurs Prisma (query engine / schema engine) sur Alpine (musl)
RUN apk add --no-cache libc6-compat openssl \
  && corepack enable \
  && corepack prepare pnpm@9.12.2 --activate
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /repo

# ── dev : sources complètes, outils de développement, hot reload tsx ────────
FROM base AS dev
ENV NODE_ENV=development

# Manifests d'abord : la couche d'installation est mise en cache tant que les
# dépendances ne changent pas. Tous les manifests du workspace sont copiés pour
# que pnpm-lock.yaml reste cohérent avec --frozen-lockfile.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared-types/package.json packages/shared-types/
COPY packages/ui/package.json packages/ui/
COPY packages/continue-agent/package.json packages/continue-agent/
RUN pnpm install --frozen-lockfile --filter @prism-forge/api...

COPY packages/shared-types packages/shared-types
COPY packages/continue-agent packages/continue-agent
COPY apps/api apps/api
RUN pnpm --filter @prism-forge/shared-types build \
  && pnpm --filter @prism-forge/api prisma:generate

EXPOSE 4000
# Les migrations sont appliquées avant le démarrage (idempotent, verrou Prisma).
CMD ["sh", "-c", "pnpm --filter @prism-forge/api prisma:deploy && exec pnpm --filter @prism-forge/api dev"]

# ── build : compilation TypeScript + bundle déployable (dépendances prod) ────
FROM base AS build

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared-types/package.json packages/shared-types/
COPY packages/ui/package.json packages/ui/
COPY packages/continue-agent/package.json packages/continue-agent/
RUN pnpm install --frozen-lockfile --filter @prism-forge/api...

COPY packages/shared-types packages/shared-types
COPY packages/continue-agent packages/continue-agent
COPY apps/api apps/api

# 1) compile @prism-forge/shared-types (consommé en JS CommonJS par l'API)
# 2) compile l'API (dist/)
# 3) pnpm deploy --prod : copie dist/, prisma/ et les dépendances de production
#    dans /prod/api (y compris @prism-forge/shared-types et le CLI Prisma)
# 4) génère le client Prisma pour la plateforme cible (Linux musl)
RUN pnpm --filter @prism-forge/continue-agent build
RUN pnpm --filter @prism-forge/shared-types build
RUN pnpm --filter @prism-forge/api build
RUN pnpm --filter @prism-forge/api deploy --prod /prod/api
RUN cd /prod/api && ./node_modules/.bin/prisma generate --schema prisma/schema.prisma

# ── runner : image de production minimale, non-root ─────────────────────────
FROM node:20.15-alpine AS runner
RUN apk add --no-cache libc6-compat openssl

ENV NODE_ENV=production \
    API_PORT=4000 \
    API_HOST=0.0.0.0

WORKDIR /app
COPY --from=build --chown=node:node /prod/api ./

USER node
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.API_PORT || 4000) + '/healthz').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

STOPSIGNAL SIGTERM
# `prisma migrate deploy` est idempotent et sérialisé par verrou PostgreSQL.
# En Kubernetes, le Job de migration prend le relais et le Deployment démarre
# directement `node dist/server.js` (voir infrastructure/k8s/base/api-deployment.yaml).
CMD ["sh", "-c", "node_modules/.bin/prisma migrate deploy --schema prisma/schema.prisma && exec node dist/server.js"]
