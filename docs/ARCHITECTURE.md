# Arquitectura

> Estado: **Fase 0** · 2026-12-10 · §1, §4 y §6 ajustados en la Fase 1 (2026-12-13) · D2–D6 y A9 aprobadas por Roberth el 2026-12-13; D1 pendiente

## 1. Estilo: Modular Monolith

Un solo despliegue NestJS, dividido en módulos de dominio con límites explícitos. Elegido porque:

- Un dev (o un equipo pequeño) no necesita la complejidad operativa de microservicios.
- Los límites claros permiten extraer un módulo a servicio más adelante (el candidato obvio es `Integrations` + workers) sin reescribir.
- Transacciones y consultas cruzadas siguen siendo simples (una sola BD).

### Reglas de límites

1. Un módulo solo expone lo que pone en `exports` de su `@Module`: normalmente **un servicio fachada** (`XxxService`) y sus tipos públicos. Repositorios, mappers y clientes HTTP son internos.
2. **Nadie importa archivos internos de otro módulo** (`../other-module/internal/...`). Se fuerza con `eslint-plugin-boundaries` (regla `boundaries/dependencies` en `eslint.config.mjs`): de otro módulo solo se importan `*.module.ts`, `*.service.ts`, `*.constants.ts` o `index.ts`, y `common/`, `infrastructure/` y `config/` no importan módulos de dominio.
3. Las dependencias forman un **grafo acíclico** (ver §3). Si dos módulos se necesitan mutuamente, se resuelve con eventos (`@nestjs/event-emitter`) o extrayendo un contrato a `shared`.
4. Prisma es compartido (un `PrismaService` global), pero **cada módulo solo escribe en sus tablas**. Leer tablas ajenas se hace vía el servicio del módulo dueño.
5. Lo transversal (config, logging, errores, validación, rate limiting) vive en `common/` y `infrastructure/`, no es un módulo de dominio.

## 2. Vista general

```mermaid
flowchart LR
  subgraph Web["apps/web (React + Vite)"]
    Chat[Chat UI]
    Catalog[Catálogo]
    Compare[Comparador]
  end

  subgraph API["apps/api (NestJS)"]
    GW[Controllers REST + SSE]
    Assistant[AI Assistant]
    Conv[Conversations]
    AIP[AI Providers]
    Search[Product Search]
    CatalogM[Product Catalog]
    Cmp[Price Comparison]
    Integr[Integrations]
    Stores[Stores]
    PH[Price History]
    Fav[Favorites]
    Auth[Auth / Users]
  end

  subgraph Infra
    PG[(PostgreSQL)]
    RD[(Redis)]
    Q[[BullMQ workers]]
  end

  Ext1[(Mercado Libre API)]
  Ext2[(OpenAI / Anthropic)]

  Web -->|HTTPS + JWT| GW
  GW --> Assistant & Search & CatalogM & Cmp & Fav & Auth
  Assistant --> Conv & AIP & Search
  Search --> Integr & CatalogM
  Integr --> Stores
  Integr --> Ext1
  AIP --> Ext2
  CatalogM --> PG
  Search --> RD
  Q --> PH & Integr
```

## 3. Módulos y responsabilidades

| Módulo | Responsabilidad | Expone | Depende de | MVP |
|---|---|---|---|---|
| **Auth** | Login, registro, JWT access/refresh, guards | `AuthGuard`, `OptionalAuthGuard`, `CurrentUser` | Users | ✅ |
| **Users** | Perfil y preferencias persistentes del usuario | `UsersService` | — | ✅ |
| **AI Providers** | Abstracción sobre OpenAI/Anthropic: chat, tool use, salida estructurada, conteo de tokens y coste | `AIProvider` (token de inyección), `AiUsageService` | — | ✅ |
| **AI Assistant** | Orquestación del diálogo: esquemas de criterios por categoría, decide preguntar vs buscar, ejecuta tools | `AIOrchestratorService` | AI Providers, Conversations, Product Search | ✅ |
| **Conversations** | Persistencia de conversaciones, mensajes y criterios actuales | `ConversationsService` | — | ✅ |
| **Product Search** | Motor común: recibe `ProductSearchQuery`, cachea, fan-out a tiendas, fusiona, rankea, pagina | `ProductSearchService` | Integrations, Product Catalog | ✅ |
| **Product Catalog** | Dueño de `Product`, `ProductOffer`, atributos, matching; upsert de ofertas normalizadas | `ProductCatalogService` | Stores | ✅ |
| **Stores** | Registro de tiendas, estado de integración, metadatos | `StoresService` | — | ✅ |
| **Integrations** | Conectores `StoreProvider` por tienda, clientes HTTP, OAuth de tienda, normalizadores | `StoreProviderRegistry` | Stores | ✅ |
| **Price Comparison** | Comparación de ofertas, diferencias de atributos, "mejor opción según preferencias" | `PriceComparisonService` | Product Catalog | ✅ |
| **Price History** | Registra cambios de precio/stock (escucha eventos `offer.updated`) | `PriceHistoryService` | — (eventos) | ✅ escritura |
| **Favorites** | Favoritos del usuario | `FavoritesService` | Product Catalog | ✅ |
| **Recommendations** | Sugerencias a partir de favoritos (mismo producto más barato, equivalentes) | `RecommendationsService` | Product Catalog | ✅ Fase 11 |
| **Alerts / Notifications** | Alertas de precio (escuchan `offer.updated`) y avisos dentro de la app; sin correo todavía | `AlertsService`, `NotificationsService` | Product Catalog, Integrations | ✅ Fase 11 |
| **Match Review** | La IA propone pares equivalentes; un admin aprueba o rechaza | `MatchReviewService` | AI Providers | ✅ Fase 11 |

### Grafo de dependencias (sin ciclos)

```mermaid
flowchart TD
  Assistant --> Conversations
  Assistant --> AIProviders[AI Providers]
  Assistant --> Search[Product Search]
  Search --> Integrations
  Search --> Catalog[Product Catalog]
  Comparison[Price Comparison] --> Catalog
  Favorites --> Catalog
  Catalog --> Stores
  Integrations --> Stores
  Auth --> Users
  Catalog -. evento offer.updated .-> PriceHistory[Price History]
  PriceHistory -. evento price.dropped .-> Notifications
```

`Integrations` **no conoce** a `Product Catalog`: devuelve `NormalizedOffer[]` (DTO de dominio) y es `Product Search` quien pide a `Catalog` que los persista. Así los conectores quedan desacoplados del motor y del modelo de BD.

## 4. Estructura de carpetas

Monorepo con **pnpm workspaces** (sin Nx/Turborepo para no sobrecargar; se puede sumar luego).

```
ai-shopping-assistant/
├─ apps/
│  ├─ api/                      # NestJS
│  │  ├─ src/
│  │  │  ├─ main.ts
│  │  │  ├─ app.module.ts
│  │  │  ├─ config/             # @nestjs/config + validación de env con zod
│  │  │  ├─ common/             # filtros, interceptores, pipes, decorators
│  │  │  ├─ infrastructure/     # prisma, redis, bullmq, logger, http client
│  │  │  ├─ setup-app.ts        # helmet, CORS, prefijo /api/v1, pipes y filtro (main y e2e)
│  │  │  └─ modules/
│  │  │     ├─ health/          # GET /health (PostgreSQL + Redis), fuera del prefijo /api/v1
│  │  │     ├─ auth/
│  │  │     ├─ users/
│  │  │     ├─ ai-providers/
│  │  │     │  ├─ ai-provider.interface.ts
│  │  │     │  ├─ providers/openai.provider.ts
│  │  │     │  ├─ providers/anthropic.provider.ts
│  │  │     │  └─ ai-provider.factory.ts
│  │  │     ├─ ai-assistant/
│  │  │     ├─ conversations/
│  │  │     ├─ product-search/
│  │  │     ├─ product-catalog/
│  │  │     ├─ stores/
│  │  │     ├─ integrations/
│  │  │     │  ├─ store-provider.interface.ts
│  │  │     │  ├─ store-provider.registry.ts
│  │  │     │  └─ connectors/
│  │  │     │     ├─ mercadolibre/
│  │  │     │     ├─ falabella/      # stub UNAVAILABLE
│  │  │     │     ├─ sodimac/        # stub UNAVAILABLE
│  │  │     │     └─ demo/           # fixtures, solo dev
│  │  │     ├─ price-comparison/
│  │  │     ├─ price-history/
│  │  │     └─ favorites/
│  │  ├─ prisma/schema.prisma
│  │  └─ test/                  # e2e
│  └─ web/                      # React + Vite
│     └─ src/
│        ├─ app/                # router, providers
│        ├─ features/           # chat, catalog, compare, favorites, auth
│        ├─ components/ui/      # shadcn/ui
│        ├─ lib/api/            # cliente tipado + TanStack Query hooks
│        └─ stores/             # Zustand (solo estado global real: sesión, lista de comparación)
├─ packages/
│  └─ shared/                   # tipos y esquemas zod compartidos (ProductSearchQuery, DTOs de respuesta)
├─ docker/                    # dev.Dockerfile; api.Dockerfile, web.Dockerfile y nginx.conf de producción
├─ docker-compose.yml          # desarrollo
├─ docker-compose.prod.yml     # producción (docs/DEPLOYMENT.md)
├─ scripts/                    # sondeo de ML, respaldo de la BD, prueba de carga
└─ docs/
```

## 5. Flujos principales

### 5.1 Búsqueda (catálogo y chat usan el mismo camino)

```mermaid
sequenceDiagram
  participant C as Cliente (catálogo o tool del chat)
  participant S as ProductSearchService
  participant R as Redis
  participant I as StoreProviderRegistry
  participant ML as MercadoLibreProvider
  participant X as Otro provider
  participant K as ProductCatalogService

  C->>S: search(ProductSearchQuery)
  S->>R: GET search:{hash(query)}
  alt cache hit (TTL 10 min)
    R-->>S: offerIds + metadatos
  else miss
    S->>I: getActiveProviders(query.category)
    par fan-out con timeout por tienda (p.ej. 6 s)
      S->>ML: searchProducts(query)
      S->>X: searchProducts(query)
    end
    ML-->>S: NormalizedOffer[]
    X--xS: timeout → registrado como fallo parcial
    S->>K: upsertOffers(offers)  (emite offer.updated si cambió precio)
    S->>S: filtrar, deduplicar, rankear
    S->>R: SET search:{hash}
  end
  S-->>C: { results, page, storeStatuses: [{store, status, error?}] }
```

- `Promise.allSettled` + `AbortController` por tienda; el resultado incluye `storeStatuses` para que la UI diga "Sodimac no respondió".
- Concurrencia por tienda con un limitador (`p-limit` o la cola de BullMQ con `limiter`) para respetar los rate limits de cada API.
- Reintentos: solo en errores transitorios (5xx, timeout, 429 con `Retry-After`), máximo 2, con backoff exponencial + jitter. Nunca en 4xx.
- **Circuit breaker** simple por tienda (estado en Redis): tras N fallos seguidos, se omite la tienda durante X minutos. Necesario por el 403 de Mercado Libre.

### 5.2 Conversación

1. `POST /conversations/:id/messages` guarda el mensaje del usuario.
2. `AIOrchestratorService` arma el contexto (system prompt + criterios actuales + últimos N mensajes) y llama al proveedor con las tools disponibles.
3. Si la IA llama `search_products`, se valida el argumento con zod, se ejecuta `ProductSearchService.search` y se devuelve a la IA un resumen compacto (ID, título, precio, tienda) para ahorrar tokens.
4. La respuesta final de la IA es un objeto estructurado (`AssistantTurn`, ver AI_ARCHITECTURE.md) que solo **referencia** `offerIds`. El backend verifica que esos IDs vinieron del tool result de ese turno; si no, se descartan.
5. Respuesta al cliente por **SSE** (streaming de texto + eventos `searching`, `results`, `question`), así el chat no se queda congelado.

### 5.3 Trabajo en segundo plano (BullMQ)

| Cola | Trabajo | Disparo |
|---|---|---|
| `offer-refresh` | Refrescar precio/stock de ofertas favoritas o vistas recientemente | Cron cada X h + al abrir un comparador con datos > 1 h |
| `price-history` | Insertar fila de historial si cambió precio/stock | Evento `offer.updated` |
| `conversation-title` | Generar título de la conversación con IA (modelo barato) | Tras el 2.º mensaje |
| `notifications` | (post-MVP) alertas | Evento `price.dropped` |

Los workers corren en el mismo proceso en dev y como **segundo contenedor** (`api-worker`, mismo código, otro entrypoint) en producción.

## 6. Caché (Redis)

| Clave | Contenido | TTL |
|---|---|---|
| `search:{sha1(queryNormalizada)}:{page}` | IDs de ofertas + storeStatuses | 10 min |
| `offer:{offerId}` | Oferta serializada | 15 min |
| `store:{code}:token` | Token OAuth de la tienda | expira con el token |
| `store:{code}:circuit` | Estado del circuit breaker | variable |
| (prefijo de la librería) | Contadores de `@nestjs/throttler` (storage `@nest-lab/throttler-storage-redis`) | ventana |
| `ai:budget:{userId}:{yyyy-mm-dd}` | Tokens consumidos hoy | 24 h |

Los precios se muestran siempre con su `fetchedAt`; nada se presenta como "precio actual" si tiene más de 1 h sin refrescar (la UI lo indica).

## 7. Transversales

- **Config**: `@nestjs/config` + esquema zod; la app no arranca si falta una variable requerida.
- **Logging**: `nestjs-pino` (JSON en prod, pretty en dev), `requestId` por petición, redacción de headers sensibles.
- **Errores**: `AllExceptionsFilter` global que mapea errores de dominio (`DomainError` con `code`) a HTTP y nunca filtra stack ni mensajes de proveedores externos al cliente.
- **Validación**: `ValidationPipe` global (`whitelist`, `forbidNonWhitelisted`, `transform`) con class-validator para DTOs HTTP propios de la API. Los endpoints que reciben un contrato de `packages/shared` (por ejemplo `ProductSearchQuery`) usan un `ZodValidationPipe` con ese mismo esquema, sin duplicarlo en class-validator (A9). zod también para salidas de IA y respuestas de APIs externas.
- **Rate limiting**: `@nestjs/throttler` con storage Redis, más estricto en `/messages` (coste de IA) y en endpoints anónimos.
- **Seguridad HTTP**: `helmet`, CORS restringido al origen del frontend, cookies `httpOnly` + `SameSite` para el refresh token.

## 8. Frontend

- React + Vite + TypeScript estricto, Tailwind, **shadcn/ui** (gratis, componentes copiados al repo, basados en Radix → accesibles).
- TanStack Query para todo lo que viene del servidor; Zustand solo para sesión y "lista de comparación" (hasta 4 productos).
- React Router con rutas: `/`, `/chat/:id?`, `/catalogo`, `/comparar`, `/favoritos`, `/login`.
- El chat consume SSE con `fetch` + `ReadableStream` (no `EventSource`, para poder mandar el JWT en header).
- Las tarjetas de producto se pintan desde los datos del endpoint, nunca desde texto de la IA.

## 9. Decisiones tomadas (ADR resumidos)

| # | Decisión | Alternativa descartada | Motivo |
|---|---|---|---|
| A1 | Modular monolith NestJS | Microservicios | Equipo pequeño, menor coste operativo |
| A2 | Producto canónico separado de oferta de tienda | Una tabla `Product` con precio | Requisito explícito; permite comparar y deduplicar |
| A3 | Búsqueda federada en vivo + persistencia de ofertas vistas | Indexar todo el catálogo de las tiendas | Las APIs no permiten crawling masivo, y no tenemos permiso para replicar catálogos |
| A4 | PostgreSQL FTS + `pg_trgm` para buscar en ofertas ya guardadas | Elasticsearch/Meilisearch | Volumen MVP bajo; se evalúa Meilisearch si crece |
| A5 | La IA referencia ofertas por ID, nunca escribe datos comerciales | Dejar que la IA redacte las fichas | Requisito de no inventar datos |
| A6 | SSE para el chat | WebSockets | Unidireccional basta, más simple con NestJS y proxies |
| A7 | pnpm workspaces + paquete `shared` con zod | Duplicar tipos front/back | Un solo contrato para `ProductSearchQuery` |
| A8 | class-validator en DTOs HTTP propios, zod en IA/APIs externas | Solo uno de los dos | class-validator es lo idiomático en Nest; zod es mejor para JSON Schema de tools |
| A9 | `ZodValidationPipe` para los endpoints que reciben un contrato de `shared` (aprobada por Roberth el 2026-12-13) | Reescribir el esquema zod como DTO de class-validator | Un solo esquema por contrato: front, back y tools de IA validan con el mismo |

## Decisiones de la Fase 0

Aprobadas por Roberth:

- **D2. Conector demo** (aprobada el 2026-12-13). Incluir `DemoStoreProvider` con fixtures marcados como DEMO para desarrollo y presentaciones, deshabilitado en producción.
- **D3. Uso anónimo** (aprobada el 2026-12-13). El catálogo y el comparador se usan sin login; el chat con el asistente exige login, para controlar el coste de IA (el presupuesto de tokens va por `userId`, ver §6).
- **D4. Monorepo pnpm** con `apps/api`, `apps/web`, `packages/shared` (aplicada en la Fase 1).
- **D5. shadcn/ui** como biblioteca de componentes (aplicada en la Fase 1).
- **D6. Sin motor de búsqueda externo** en MVP, solo Postgres FTS + trigram (aprobada el 2026-12-13).

Pendiente:

- **D1. Alcance real del MVP.** Con Mercado Libre restringiendo la búsqueda pública y sin API de Falabella/Sodimac, el MVP compararía solo sobre Mercado Libre (catálogo de productos). **Decisión de Roberth (2026-12-10): validar primero la cobertura del catálogo de ML con `scripts/probe-mercadolibre.mjs` antes de fijar el alcance.** Roberth corre el sondeo en local con su app de ML Developers. Tiene que cerrarse antes de la Fase 6.
