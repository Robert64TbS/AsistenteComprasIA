# syntax=docker/dockerfile:1.7
# API de producción (Fase 12). Construir desde la raíz del repo:
#   docker build -f docker/api.Dockerfile -t asistente-api .
# Etapas: `build` compila y sirve también para correr migraciones (tiene el CLI de Prisma);
# `runtime` solo lleva dist + dependencias de producción y corre sin root.

FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /app

FROM base AS build
# Primero solo los manifiestos: la capa de dependencias se reutiliza si no cambian.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
# --ignore-scripts: el postinstall de la API (`prisma generate`) necesita el schema, que aún no está.
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --filter @asistente-compras/api... --filter @asistente-compras/shared
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @asistente-compras/shared build \
 && pnpm --filter @asistente-compras/api exec prisma generate \
 && pnpm --filter @asistente-compras/api build \
 && pnpm --filter @asistente-compras/api deploy --prod --legacy /out

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out/package.json ./package.json
COPY --from=build --chown=node:node /out/node_modules ./node_modules
COPY --from=build --chown=node:node /app/apps/api/dist ./dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-3000}/health" >/dev/null || exit 1
CMD ["node", "dist/main.js"]
