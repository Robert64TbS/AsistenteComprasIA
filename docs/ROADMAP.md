# Roadmap

> Estado: **Fases 1 a 12 implementadas en PRs apilados (#4 a #11), pendientes de revisión y merge** · Actualizado 2026-12-14

## Protocolo por fase (obligatorio)

Cada fase sigue estos pasos y **no se inicia la siguiente sin aprobación explícita de Roberth**:

1. Analizar requisitos de la fase.
2. Presentar plan breve de implementación.
3. Implementar.
4. Ejecutar pruebas.
5. Corregir errores.
6. Verificar que no se rompió nada anterior (suite completa + typecheck + lint).
7. Actualizar documentación y este roadmap.
8. Informe de finalización con: funcionalidades implementadas, archivos/módulos modificados, pruebas y resultados, problemas detectados, configuración para probar, instrucciones de ejecución, limitaciones conocidas, pendientes.

Una fase **no** se da por terminada solo porque compila: debe cumplir sus criterios de aceptación. Los cambios que se pidan sobre una fase ya cerrada se hacen antes de seguir.

Leyenda de estado: ⬜ pendiente · 🟨 en curso · ✅ aprobada

## Fases

| # | Fase | Estado |
|---|---|---|
| 0 | Análisis y planificación | 🟨 D2–D6 aprobadas; D1 espera el sondeo de ML |
| 1 | Infraestructura | 🟨 implementada, pendiente de aprobación |
| 2 | Base de datos | 🟨 implementada, pendiente de aprobación |
| 3 | Sistema de IA | 🟨 implementada, falta la prueba con claves reales |
| 4 | Conversaciones | 🟨 implementada, faltan los evals con proveedores reales |
| 5 | Motor de búsqueda | 🟨 implementada, pendiente de aprobación |
| 6 | Integración Mercado Libre | 🟨 implementada con fixtures sintéticos; falta la prueba en vivo (D1) |
| 7 | Normalización y matching | ✅ implementada (rama `feat/fase-5-8-busqueda-comparador`) |
| 8 | Comparador | ✅ implementada (rama `feat/fase-5-8-busqueda-comparador`) |
| 9 | Frontend | ✅ implementada (rama `feat/fase-9-frontend`); Playwright escrito, sin correr |
| 10 | Integraciones adicionales | ✅ conector de feeds listo (rama `feat/fase-10-feeds`); falta un feed autorizado real |
| 11 | Funciones avanzadas | ✅ rama `feat/fase-11-avanzadas` |
| 12 | Producción | ✅ preparada (rama `feat/fase-12-produccion`); imágenes sin construir, sin desplegar |

---

### Fase 0: Análisis y planificación
**Entregables**: los 7 documentos de `docs/`.
**Aceptación**: Roberth aprueba las decisiones D1–D6 de ARCHITECTURE.md (o las cambia).
**Paso previo a D1**: correr `scripts/probe-mercadolibre.mjs` con una app registrada en ML Developers y analizar la cobertura del catálogo (pedido por Roberth el 2026-12-10).

**Estado (2026-12-13)**: Roberth aprobó D2 (conector demo), D3 (catálogo anónimo, chat con login) y D6 (sin buscador externo); D4 y D5 quedaron aplicadas en la Fase 1. También aprobó dos ajustes de diseño: `ZodValidationPipe` para los contratos de `shared` (ARCHITECTURE A9) y la clave única de `Product` sobre marca y modelo normalizados (DATABASE_DESIGN §5). D1 sigue pendiente: Roberth corre el sondeo en local con sus credenciales, y tiene que cerrarse antes de la Fase 6. Ninguna decisión abierta bloquea las Fases 2 a 5.

### Fase 1: Infraestructura
**Entregables**
- Monorepo pnpm (`apps/api`, `apps/web`, `packages/shared`), TypeScript estricto, ESLint + Prettier, reglas de límites entre módulos.
- NestJS base: config validada con zod, `nestjs-pino`, `AllExceptionsFilter`, `ValidationPipe` global, helmet, CORS, throttler con Redis, `GET /health` (DB + Redis).
- Vite + React + Tailwind + shadcn/ui vacío con layout base.
- Docker Compose: `postgres`, `redis`, `api`, `web` (dev con hot reload).
- CI (GitHub Actions): lint, typecheck, tests.
**Aceptación**: `docker compose up` levanta todo; `/health` responde OK; un error forzado devuelve JSON uniforme sin stack; falta de env obligatoria impide arrancar; CI verde.

**Estado (2026-12-13)**: implementada en la rama `feat/fase-1-infraestructura`, pendiente de la aprobación de Roberth. Arrancar la Fase 1 aplica de hecho D4 (monorepo pnpm) y D5 (shadcn/ui).
- Criterios verificados en local: `docker compose up` (postgres, redis, install, shared, api, web), `/health` 200 con ambos arriba y 503 si cae Redis, error forzado → JSON uniforme (test e2e), env faltante → la API termina con código 1 y lista las variables, hot reload de API y web.
- CI en verde en GitHub Actions (PR #4).
- Decisiones de implementación: NestJS 11, TypeScript 5.9, ESLint 10 con `eslint-plugin-boundaries` (no `dependency-cruiser`), storage de throttler `@nest-lab/throttler-storage-redis`. `/health` usa un `Pool` de `pg` mínimo (`infrastructure/database`) porque Prisma llega en la Fase 2; ahí se reemplaza por `PrismaService`.

### Fase 2: Base de datos
**Entregables**: schema Prisma de DATABASE_DESIGN.md (reemplaza el `Pool` de `pg` que usa `/health` en la Fase 1), migración inicial + índices `pg_trgm`/FTS, seed (tiendas, categorías base), `PrismaService`, módulos Users y Auth (registro, login, refresh con rotación, guards). `Product` con `brandKey`/`modelKey` normalizados y la función de normalización en `shared`, con tests.
**Aceptación**: `prisma migrate deploy` limpio; tests de integración de Auth contra Postgres real (Testcontainers o compose de test); refresh token reutilizado = revocación de la familia.

**Estado (2026-12-13)**: implementada en la rama `feat/fase-2-base-de-datos`. Detalle y decisiones en [DECISIONES_Y_AVANCE.md](DECISIONES_Y_AVANCE.md#fase-2-base-de-datos).
- Prisma 7.10.1 con adaptador `pg`; cliente generado en `apps/api/src/infrastructure/prisma/generated` (no se versiona, se genera en `postinstall`). Migración `init` con `pg_trgm` y el índice FTS; `prisma migrate diff` contra el schema queda vacío.
- Seed idempotente: 4 tiendas y 12 categorías. `docker compose up` aplica migraciones y seed antes de arrancar la API.
- Users (`GET /users/me`, `PATCH /users/me/preferences`) y Auth (`register`, `login`, `refresh`, `logout`), argon2id, refresh token opaco en cookie `httpOnly` con rotación por familia (`RefreshToken.familyId`).
- `normalizeBrandKey`, `normalizeModelKey` y `normalizeGtin` en `shared`, con tests.
- Verificado: e2e contra PostgreSQL y Redis reales (los de compose o CI, sin Testcontainers): reutilizar un refresh token revoca la familia.

### Fase 3: Sistema de IA
**Entregables**: `AIProvider`, `OpenAIProvider`, `AnthropicProvider`, `AIProviderFactory`, `AiUsageService`, presupuestos en Redis, `FakeAIProvider`.
**Aceptación**: cambiar `AI_PROVIDER` sin tocar código cambia el proveedor; ambos adaptadores pasan la misma suite de contrato (chat, tool call, salida estructurada, error mapping) con fixtures; prueba manual real con cada proveedor documentada.

**Estado (2026-12-13)**: implementada en la rama `feat/fase-3-4-ia-conversaciones`; la suite de contrato pasa con fixtures. Falta la prueba con claves reales. Detalle en [DECISIONES_Y_AVANCE.md](DECISIONES_Y_AVANCE.md#fase-3-sistema-de-ia).

### Fase 4: Conversaciones
**Entregables**: módulos Conversations y AI Assistant: perfiles de categoría (mínimo 5: armarios, escritorios, laptops, refrigeradoras, genérico), `AIOrchestratorService`, tools `update_criteria` y `search_products` (contra un `ProductSearchService` stub), `GroundingGuard`, endpoint SSE.
**Aceptación**: el ejemplo "armario" pregunta ≤ 2 cosas por turno y termina en un `ProductSearchQuery` válido; cambiar preferencia a mitad actualiza criterios; tests del guard con precios/URLs inventados; evals guionados pasan con ambos proveedores; el chat sin sesión responde 401 (D3).

**Estado (2026-12-13)**: implementada en la rama `feat/fase-3-4-ia-conversaciones`. Todo verificado con e2e salvo los evals con proveedores reales (`pnpm --filter api eval`, necesita claves). El guard ya no borra el presupuesto del usuario. Detalle en [DECISIONES_Y_AVANCE.md](DECISIONES_Y_AVANCE.md#fase-4-conversaciones).

### Fase 5: Motor de búsqueda
**Entregables**: `StoreProvider`, `StoreProviderRegistry`, `ProductSearchService` (fan-out, timeouts, reintentos, circuit breaker, caché, ranking, paginación), `NormalizedOffer` en `shared`, `DemoStoreProvider` con fixtures marcados (D2), `ProductCatalogService.upsertOffers`, `ZodValidationPipe` para los endpoints que reciben `ProductSearchQuery` (A9).
**Aceptación**: con 2 providers fake (uno lento y uno que falla), la búsqueda devuelve resultados del sano y `storeStatuses` correcto dentro del timeout; segunda búsqueda igual sale de caché; el catálogo y la tool del chat usan el mismo servicio.

**Estado (2026-12-13)**: implementada en la rama `feat/fase-5-8-busqueda-comparador`. Los criterios de aceptación pasan en e2e (providers falsos lento y caído, caché, chat y catálogo con el mismo servicio). Detalle en [DECISIONES_Y_AVANCE.md](DECISIONES_Y_AVANCE.md#fase-5-motor-de-búsqueda).

> Nota: el modelo `NormalizedOffer` se define aquí (no en la Fase 7), porque el conector de la Fase 6 ya debe devolverlo. La Fase 7 se centra en matching y deduplicación.

### Fase 6: Integración Mercado Libre
**Entregables**: script de sondeo y su resultado en INTEGRATIONS.md, `MercadoLibreProvider` (catálogo `/products/search` + `/products/{id}/items`, `/items?ids=` para detalle, búsqueda pública tras flag), gestión de token, rate limiter, mapper a `NormalizedOffer` y `ProductAttribute`, mapeo de categorías ML → internas.
**Aceptación**: tests del mapper con respuestas reales grabadas; test de integración opcional (`ML_LIVE_TESTS=true`) contra la API real; cobertura medida para 10 búsquedas del dominio y documentada. **Si la cobertura es insuficiente, se revisa D1 antes de seguir.**

**Estado (2026-12-13)**: implementada en la rama `feat/fase-5-8-busqueda-comparador`. Los tests usan respuestas **sintéticas** (no hay credenciales en el entorno donde se hizo), no grabadas. La prueba en vivo y la medición de cobertura están escritas y esperan credenciales (INTEGRATIONS.md §2.4). Se siguió con las fases 7 en adelante sin cerrar D1, por pedido de Roberth. Detalle en [DECISIONES_Y_AVANCE.md](DECISIONES_Y_AVANCE.md#fase-6-integración-mercado-libre).

### Fase 7: Normalización y matching
**Entregables**: normalización de unidades (cm, kg), colores y materiales; matching *idéntico* por GTIN, ID de catálogo de tienda y marca+modelo normalizados (`brandKey`/`modelKey`); `ProductRelation` para equivalentes/alternativos (solo reglas en esta fase); deduplicación en resultados.
**Aceptación**: suite de casos (mismo producto en dos variantes de color **no** se fusiona; mismo nombre distinto modelo **no** se fusiona; mismo GTIN sí).

**Estado (2026-12-13)**: implementada en la rama `feat/fase-5-8-busqueda-comparador`. La suite `test/matching.e2e-spec.ts` cubre los tres casos de aceptación. Dos colores comparten `Product` pero tienen `ProductVariant` distinta, así que nunca se mezclan como la misma oferta. Detalle en [DECISIONES_Y_AVANCE.md](DECISIONES_Y_AVANCE.md#fase-7-normalización-y-matching).

### Fase 8: Comparador
**Entregables**: `PriceComparisonService` (diferencias de atributos, precio total con envío cuando se conoce, ranking según preferencias con explicación por regla), tool `compare_offers`, endpoints.
**Aceptación**: cada celda de la comparación incluye tienda y `fetchedAt`; "mejor opción" es reproducible y explicable sin IA.

**Estado (2026-12-13)**: implementada en la rama `feat/fase-5-8-busqueda-comparador`: `POST /api/v1/compare` (público) y la tool `compare_offers` del chat, con la misma lógica. Detalle en [DECISIONES_Y_AVANCE.md](DECISIONES_Y_AVANCE.md#fase-8-comparador).

### Fase 9: Frontend
**Entregables**: home, chat (SSE, chips de preguntas, tarjetas, filtros editables), catálogo (filtros, orden, paginación), comparador, favoritos, login. Responsive mobile-first.
**Aceptación**: flujos e2e con Playwright (buscar → comparar → ir a la tienda; chat armario → resultados → refinar); Lighthouse accesibilidad ≥ 90; ninguna clave en el bundle.

**Estado (2026-12-13)**: implementada en la rama `feat/fase-9-frontend`, con la API de favoritos que faltaba. Los dos flujos de Playwright están escritos (`apps/web/e2e`) pero **no se corrieron**: en el entorno donde se hizo no se pudo descargar el navegador. Lighthouse tampoco se midió. Sí se verificó que el bundle no trae claves. Detalle en [DECISIONES_Y_AVANCE.md](DECISIONES_Y_AVANCE.md#fase-9-frontend).

### Fase 10: Integraciones adicionales
Depende de acuerdos o feeds autorizados (ver INTEGRATIONS.md §5). Incluye `FeedStoreProvider` si se consigue un feed.

**Estado (2026-12-13)**: `FeedStoreProvider` e importación implementados y probados con un feed local de prueba (INTEGRATIONS.md §5.1). No hay ninguna tienda real conectada: falta conseguir un feed con permiso. Detalle en [DECISIONES_Y_AVANCE.md](DECISIONES_Y_AVANCE.md#fase-10-integraciones-adicionales).

### Fase 11: Funciones avanzadas
Alertas de precio (Notifications), gráficos de historial, Recommendations, matching asistido por IA con revisión.

**Estado (2026-12-14)**: hecho. Alertas con aviso dentro de la app (sin correo), historial con gráfico en `/ofertas/:id`, recomendaciones en Favoritos y matching asistido solo por API (`/admin/match-suggestions`, sin pantalla). Detalle en [DECISIONES_Y_AVANCE.md](DECISIONES_Y_AVANCE.md#fase-11-funciones-avanzadas).

### Fase 12: Producción
Dockerfiles multi-stage, despliegue, backups, observabilidad (logs centralizados, métricas, alertas), hardening, revisión de seguridad, pruebas de carga básicas.

**Estado (2026-12-14)**: preparada, sin desplegar (no se crean cuentas ni servidores sin Roberth). Dockerfiles, `docker-compose.prod.yml`, respaldo probado con restauración, prueba de carga corrida en local (encontró y se corrigió un problema de búsquedas simultáneas) y revisión de seguridad. Las imágenes no se pudieron construir en el entorno donde se hizo. Guía en [DEPLOYMENT.md](DEPLOYMENT.md); detalle en [DECISIONES_Y_AVANCE.md](DECISIONES_Y_AVANCE.md#fase-12-producción).

## Estimación orientativa

Para una persona a tiempo parcial (~15–20 h/semana): Fases 1–9 (MVP) en **10–14 semanas**. La mayor incertidumbre está en la Fase 6 por las restricciones de Mercado Libre.
