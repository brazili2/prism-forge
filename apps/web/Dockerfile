# syntax=docker/dockerfile:1.7
# ─────────────────────────────────────────────────────────────────────────────
# Prism Forge — image Web Next.js 14 (App Router, output standalone)
# Le contexte de build est la RACINE du monorepo :
#   docker build -f apps/web/Dockerfile --target runner -t prism-forge-web .
#
# Cibles :
#   dev    → next dev (compose dev)
#   runner → serveur standalone minimal (server.js + public + .next/static)
# ─────────────────────────────────────────────────────────────────────────────

FROM node:20.15-alpine AS base
RUN apk add --no-cache libc6-compat \
  && corepack enable \
  && corepack prepare pnpm@9.12.2 --activate
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /repo

# ── dev : next dev avec HMR ─────────────────────────────────────────────────
FROM base AS dev
ENV NODE_ENV=development \
    NEXT_STANDALONE=0

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY apps/api/package.json apps/api/
COPY packages/shared-types/package.json packages/shared-types/
COPY packages/ui/package.json packages/ui/
RUN pnpm install --frozen-lockfile --filter @prism-forge/web...

COPY packages/shared-types packages/shared-types
COPY packages/ui packages/ui
COPY apps/web apps/web
RUN pnpm --filter @prism-forge/shared-types build

EXPOSE 3000
CMD ["pnpm", "--filter", "@prism-forge/web", "dev"]

# ── builder : build de production standalone ────────────────────────────────
FROM base AS builder
ENV NEXT_STANDALONE=1

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY apps/api/package.json apps/api/
COPY packages/shared-types/package.json packages/shared-types/
COPY packages/ui/package.json packages/ui/
RUN pnpm install --frozen-lockfile --filter @prism-forge/web...

COPY packages/shared-types packages/shared-types
COPY packages/ui packages/ui
COPY apps/web apps/web

# NEXT_PUBLIC_* est figé au build (inliné dans le bundle client).
ARG NEXT_PUBLIC_API_BASE=/api
ARG NEXT_PUBLIC_SANDBOX_URL=/sandbox/runtime.html
ENV NEXT_PUBLIC_API_BASE=$NEXT_PUBLIC_API_BASE \
    NEXT_PUBLIC_SANDBOX_URL=$NEXT_PUBLIC_SANDBOX_URL

# prebuild : copie Monaco dans public/monaco/vs (servi same-origin, sans CDN)
RUN pnpm --filter @prism-forge/shared-types build \
  && pnpm --filter @prism-forge/web build

# ── runner : serveur Next standalone, non-root ──────────────────────────────
FROM node:20.15-alpine AS runner
RUN apk add --no-cache libc6-compat

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

WORKDIR /app
# Arborescence du standalone (outputFileTracingRoot = racine du monorepo) :
#   /app/node_modules, /app/packages/*, /app/apps/web/server.js, /app/apps/web/.next
COPY --from=builder --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=builder --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder --chown=node:node /repo/apps/web/public ./apps/web/public

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/login').then((r) => process.exit(r.status < 500 ? 0 : 1)).catch(() => process.exit(1))"

STOPSIGNAL SIGTERM
CMD ["node", "apps/web/server.js"]
