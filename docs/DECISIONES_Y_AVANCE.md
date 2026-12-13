# Decisiones y avance (Fases 2 a 12)

> Registro de lo que se hizo en cada fase, las decisiones que tomé con su motivo y la alternativa
> descartada, lo que no se pudo verificar y lo que te toca a ti. Roberth autorizó el 2026-12-13
> avanzar todas las fases decidiendo lo que el roadmap deja abierto, sin esperar aprobación entre
> fases. El merge a `main` sigue siendo tuyo.

## Fase 2: Base de datos

**Rama**: `feat/fase-2-base-de-datos` (sobre la Fase 1, PR #4).

### Qué se hizo

- Schema Prisma de DATABASE_DESIGN.md en `apps/api/prisma/schema.prisma`, migración `init` con
  `pg_trgm`, índice trigram y el índice FTS en español, y seed idempotente (4 tiendas,
  12 categorías).
- `PrismaService` global reemplaza el `Pool` de `pg` de la Fase 1; `/health` consulta con Prisma.
- Users: `GET /users/me` y `PATCH /users/me/preferences`.
- Auth: `POST /auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`. Contraseñas con
  argon2id, access token JWT de 15 min y refresh token opaco en cookie `httpOnly` +
  `SameSite=Lax` limitada a `/api/v1/auth`.
- `normalizeBrandKey`, `normalizeModelKey` y `normalizeGtin` en `packages/shared`.

### Decisiones

| Decisión | Motivo | Alternativa descartada |
|---|---|---|
| Prisma **7.10.1** con generador `prisma-client` (CJS) y `@prisma/adapter-pg` | Es la versión estable actual; Prisma 7 ya no trae motor Rust | Prisma 8 (`latest` en npm apunta a una RC); Prisma 6 (generador viejo, camino de salida) |
| Cliente generado en `src/infrastructure/prisma/generated`, fuera de git, con `postinstall` | Queda dentro de `infrastructure` para las reglas de límites; no ensucia diffs | Versionar el cliente generado |
| Guards (`AuthGuard`, `OptionalAuthGuard`, `AdminGuard`) y `@CurrentUser` en `infrastructure/auth`, no en el módulo Auth | Users necesita el guard y Auth depende de Users: ponerlos en Auth creaba un ciclo (prohibido `forwardRef`) | Exportarlos desde AuthModule (ciclo) o mover `/users/me` a Auth |
| `RefreshToken.familyId` (columna nueva) | La detección de reutilización revoca la familia, no todas las sesiones del usuario | Revocar todos los tokens del usuario (cierra sesión en todos sus dispositivos) |
| Refresh token opaco (32 bytes aleatorios), se guarda el sha256 | Se puede revocar y no lleva datos | Refresh token JWT (no se puede revocar sin lista negra) |
| Consumo atómico del refresh (`updateMany ... where revokedAt IS NULL`) | Dos refresh simultáneos con el mismo token: uno gana y el otro cuenta como reutilización | Leer y luego escribir (carrera) |
| Vencimiento del refresh deslizante (30 días desde el último uso) | Usuarios activos no tienen que reloguearse | Vencimiento absoluto de la familia |
| Contratos de register/login/preferencias en `shared` + `ZodValidationPipe` | La web usa los mismos esquemas en sus formularios (extiende A9 a auth) | DTO con class-validator duplicando el esquema |
| `@node-rs/argon2` | Binarios precompilados: no necesita scripts de instalación (pnpm 10 los bloquea) | `argon2` (compila con node-gyp) |
| Login con correo inexistente verifica contra un hash dummy | No revela qué correos existen por tiempo de respuesta | Responder antes |
| Límite de 10 peticiones/min por IP en `/auth/*` | Fuerza bruta | Solo el límite global de 100/min |
| Tests de integración contra el PostgreSQL/Redis de compose o del servicio de CI | Ya existen y CI los levanta; no hace falta Docker dentro de los tests | Testcontainers (otra dependencia y Docker en el runner de tests) |
| `normalizeModelKey` devuelve `null` para valores de relleno ("genérico", "N/A") y modelos de ≤ 2 caracteres | Evita fusionar productos distintos que comparten un modelo basura | Aceptar cualquier valor |
| `normalizeGtin` valida el dígito verificador y lleva todo a 14 dígitos | EAN-13 y UPC-A del mismo producto quedan iguales; un GTIN mal tipeado no fusiona nada | Comparar el texto tal cual |
| Estados iniciales de tiendas: DEMO (`demo_pe`), ACTIVE (`mercadolibre_pe`), UNAVAILABLE (Falabella, Sodimac) | INTEGRATIONS.md; ML queda activo pero su conector se declara "no configurado" si faltan credenciales | Dejar ML en PLANNED hasta cerrar D1 |

### Verificado

- `prisma migrate deploy` desde cero; `prisma migrate diff` del schema contra la base queda vacío.
- e2e (PostgreSQL y Redis reales): registro, correo duplicado, validación zod, login, 401 sin token
  y con token manipulado, rotación, **reutilizar un refresh token revoca la familia**, logout,
  rate limit de login.
- `node dist/main.js` arranca y responde `/health` y `register` (la cookie sale con `Secure` en
  production).
