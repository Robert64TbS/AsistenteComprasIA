# syntax=docker/dockerfile:1.7
# Web de producción (Fase 12): build estático de Vite servido por nginx, que además hace de
# proxy de /api y /health hacia la API. Así web y API comparten origen (VITE_API_URL vacío,
# cookie de refresh sin CORS).
#   docker build -f docker/web.Dockerfile -t asistente-web .

FROM node:22-alpine AS build
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --filter @asistente-compras/web... --filter @asistente-compras/shared
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
# Vacío = mismo origen: nginx reenvía /api a la API. Solo cambiar si la API vive en otro dominio.
ARG VITE_API_URL=""
ENV VITE_API_URL=$VITE_API_URL
RUN pnpm --filter @asistente-compras/shared build && pnpm --filter @asistente-compras/web build

FROM nginx:1.27-alpine AS runtime
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:8080/ >/dev/null || exit 1
