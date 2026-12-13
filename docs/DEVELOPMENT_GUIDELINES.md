# Guía de desarrollo

> Estado: **Fase 0 (borrador para aprobación)** · 2026-12-10

## 1. Idioma y nombres

- **Código en inglés** (clases, variables, endpoints, tablas): es lo estándar en NestJS/Prisma y casa con los nombres del brief (`ProductSearchQuery`, `StoreProvider`).
- **Documentación, comentarios de negocio y mensajes al usuario en español.**
- Archivos en `kebab-case` (`product-search.service.ts`), clases en `PascalCase`, constantes en `UPPER_SNAKE_CASE`.
- Endpoints REST en plural y en inglés: `/api/v1/offers`, `/api/v1/conversations/:id/messages`.

## 2. TypeScript

- `strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`.
- Prohibido `any` (regla de ESLint en error). Para datos externos: `unknown` + zod.
- Tipos compartidos front/back solo desde `packages/shared`.

## 3. Estructura de un módulo NestJS

```
modules/product-search/
├─ product-search.module.ts
├─ product-search.controller.ts
├─ product-search.service.ts        # fachada pública (lo único exportado)
├─ dto/                             # DTOs HTTP propios con class-validator
├─ domain/                          # tipos y reglas puras (testeables sin Nest)
├─ internal/                        # helpers, repos, mappers: no se importan desde fuera
└─ __tests__/
```

- Lógica de negocio en servicios / funciones de `domain/`; controllers delgados.
- Acceso a datos con Prisma dentro del módulo dueño de la tabla.
- Comunicación entre módulos: inyectar el servicio exportado, o eventos para efectos secundarios (historial de precios, notificaciones).
- Nada de `forwardRef`: si aparece, el diseño de dependencias está mal.

## 4. Validación y errores

- DTOs de entrada propios de la API: class-validator + `ValidationPipe` global (`whitelist`, `forbidNonWhitelisted`, `transform`).
- Entradas que son un contrato de `packages/shared` (por ejemplo `ProductSearchQuery`): `ZodValidationPipe` con el esquema de `shared` en ese parámetro, sin DTO duplicado. Sus errores salen con el mismo formato `VALIDATION_ERROR` y `details` (ARCHITECTURE A9).
- Salidas de IA y respuestas de APIs externas: zod `safeParse`, nunca confiar en la forma.
- Errores de dominio extienden `DomainError` con `code` estable (`OFFER_NOT_FOUND`, `AI_BUDGET_EXCEEDED`...). El filtro global los traduce a HTTP.
- Formato de error uniforme:
  ```json
  { "statusCode": 404, "code": "OFFER_NOT_FOUND", "message": "La oferta no existe", "requestId": "..." }
  ```
  Solo los errores de validación de entrada (`code: "VALIDATION_ERROR"`) agregan `details: string[]` con los campos que fallaron. El esquema vive en `packages/shared` (`ApiErrorResponseSchema`) y el `requestId` es el mismo que la cabecera `x-request-id`.
- Nunca devolver stack, SQL ni mensajes de proveedores externos al cliente.

## 5. Seguridad

- Claves (IA, tiendas, JWT) solo en variables de entorno del backend. El frontend solo conoce `VITE_API_URL` (opcional: si falta, pide la API al mismo origen, `/api/v1`).
- `.env` fuera del repo; `.env.example` con todas las variables y sin valores.
- Contraseñas con argon2; access token JWT corto (15 min) en memoria del front; refresh token en cookie `httpOnly`, `Secure`, `SameSite=Lax`, con rotación.
- Rate limiting global y más estricto en auth y en mensajes del chat.
- Sanitizar texto de usuario antes de usarlo en prompts (longitud máxima, quitar caracteres de control). El texto del usuario va siempre como mensaje `user`, nunca concatenado en el system prompt.
- URLs de tiendas: solo se aceptan dominios permitidos por conector (allowlist) antes de guardarlas o mostrarlas.
- Logs sin tokens, contraseñas ni API keys (redacción configurada en pino).

## 6. Pruebas

| Tipo | Herramienta | Qué cubre |
|---|---|---|
| Unitarias | Jest (api), Vitest (web) | Dominio, mappers, guard de grounding, ranking, normalización |
| Integración | Jest + Postgres/Redis reales en Docker | Repos, Auth, motor de búsqueda con providers fake, colas |
| Contrato | Suite compartida | Ambos `AIProvider` y cada `StoreProvider` cumplen la misma interfaz |
| E2E API | Supertest | Flujos HTTP completos con `FakeAIProvider` y `DemoStoreProvider` |
| E2E UI | Playwright | Flujos clave del frontend |
| Live (opcional) | Flag `*_LIVE_TESTS=true` | APIs reales, nunca en CI por defecto |

Reglas:
- Mocks y fixtures **solo en tests o en el conector DEMO**, siempre identificados. Nada de datos ficticios en conectores reales.
- Fixtures de APIs externas = respuestas reales grabadas y recortadas, con fecha.
- Cada bug corregido lleva un test que lo reproduce.

## 7. Git

- Rama `main` protegida; trabajo en ramas `feat/fase-N-descripcion`, `fix/...`.
- Conventional Commits (`feat(search): ...`, `fix(ml): ...`).
- Un PR por fase como mínimo, con el informe de la fase en la descripción.
- CI obligatorio verde antes de mergear.

## 8. Definición de terminado (por fase)

- [ ] Criterios de aceptación del ROADMAP cumplidos.
- [ ] Lint, typecheck y tests en verde (suite completa).
- [ ] Sin regresiones en fases anteriores.
- [ ] Documentación y ROADMAP actualizados.
- [ ] `.env.example` al día.
- [ ] Informe de finalización entregado (formato en ROADMAP.md).
- [ ] Aprobación explícita de Roberth.

## 9. Evitar sobreingeniería

- No crear abstracciones para un solo caso hasta que haya un segundo (excepto las interfaces pedidas: `AIProvider` y `StoreProvider`).
- No CQRS, no event sourcing, no microservicios.
- Recommendations y Notifications no se crean hasta su fase; no se dejan módulos vacíos "por si acaso".

## 10. Comandos

| Comando (desde la raíz) | Qué hace |
|---|---|
| `docker compose up` | Levanta postgres, redis, api (`:3000`) y web (`:5173`) con hot reload |
| `pnpm install` | Instala dependencias del monorepo (Node 22, pnpm 10) |
| `pnpm lint` / `pnpm format:check` | ESLint (incluye límites entre módulos) y Prettier |
| `pnpm typecheck` | `tsc --noEmit` en todos los paquetes |
| `pnpm test` | Tests unitarios (Jest en api, Vitest en web y shared) |
| `pnpm test:e2e` | E2E de la API contra PostgreSQL y Redis reales (los de `docker compose`, Redis en la base 15) |
| `pnpm build` | Compila shared, api y web |

Lo mismo corre en CI (`.github/workflows/ci.yml`) en cada PR.
