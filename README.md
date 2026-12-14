# AI Shopping Assistant

Plataforma para encontrar y comparar productos de tiendas online peruanas mediante un asistente conversacional con IA y un catálogo visual, ambos sobre el mismo motor de búsqueda.

Estado: **Fases 1 a 12 implementadas en PRs apilados, pendientes de revisión y merge**. Qué se hizo, qué se decidió y qué falta: `docs/DECISIONES_Y_AVANCE.md`. Plan: `docs/ROADMAP.md`.

## Estructura

```
apps/api         NestJS (API REST, /health)
apps/web         React + Vite + Tailwind + shadcn/ui
packages/shared  Tipos y esquemas zod compartidos
docs/            Arquitectura, BD, IA, integraciones, roadmap y guía de desarrollo
```

## Cómo correrlo

Con Docker (recomendado):

```bash
docker compose up
```

- API: http://localhost:3000/health
- Web: http://localhost:5173

Sin Docker (necesitas PostgreSQL 16 y Redis 7 corriendo):

```bash
pnpm install
cp apps/api/.env.example apps/api/.env   # y completa DATABASE_URL, REDIS_URL, CORS_ORIGIN
pnpm build:shared
pnpm dev:api
pnpm dev:web
```

Comandos de calidad (lint, typecheck, tests) en `docs/DEVELOPMENT_GUIDELINES.md` §10.

## Producción

`docker-compose.prod.yml` con imágenes multi-stage (`docker/api.Dockerfile`, `docker/web.Dockerfile`). Pasos, variables, respaldos, monitoreo y revisión de seguridad en `docs/DEPLOYMENT.md`.
