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

## Fase 3: Sistema de IA

**Rama**: `feat/fase-3-4-ia-conversaciones` (sobre la Fase 2; un solo PR con la Fase 4).

### Qué se hizo

- Módulo `ai-providers`: contrato neutro `AIProvider` (`domain/ai-provider.ts`), adaptadores
  `AnthropicProvider` (SDK `@anthropic-ai/sdk`) y `OpenAIProvider` (SDK `openai`, Chat
  Completions), `FakeAIProvider` determinista y la fábrica que elige según `AI_PROVIDER`.
- `AiGatewayService`: único punto de llamada. Comprueba el presupuesto diario (usuario y global,
  en Redis, por día de Lima), llama al proveedor y registra cada llamada en `AiUsage` (tokens,
  coste calculado con `AI_PRICING_JSON`, latencia, éxito). Al agotarse el presupuesto responde
  `429 AI_BUDGET_EXCEEDED` con un mensaje que manda al catálogo.
- Errores de los SDK mapeados a `AiProviderError` (`TIMEOUT`, `RATE_LIMITED` con `retryAfterMs`,
  `UNAVAILABLE`, `AUTH`, `BAD_REQUEST`, `ABORTED`, `INVALID_OUTPUT`). Nunca sale al cliente el
  texto del proveedor.
- Variables nuevas (validadas con zod al arrancar, ver `apps/api/.env.example`): `AI_PROVIDER`,
  `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_MODEL_CHEAP`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`,
  `ANTHROPIC_MODEL_CHEAP`, `AI_EFFORT`, `AI_MAX_OUTPUT_TOKENS`, `AI_MAX_CONTEXT_MESSAGES`,
  `AI_REQUEST_TIMEOUT_MS`, `AI_DAILY_TOKEN_BUDGET_USER`, `AI_DAILY_TOKEN_BUDGET_GLOBAL`,
  `AI_PRICING_JSON`. Los nombres de modelo nunca están en el código.

### Decisiones

| Decisión | Motivo | Alternativa descartada |
|---|---|---|
| Sin `chatStream` en el contrato | El SSE transmite eventos del orquestador (`searching`, `results`, `turn`), no tokens: la respuesta es un JSON que hay que validar y pasar por el guard antes de mostrarla | Streaming de tokens (mostraría texto sin validar) |
| El system prompt va en un campo `system` aparte, no como mensaje | Anthropic lo exige así; OpenAI lo recibe como mensaje `developer` desde el adaptador | `role: 'system'` dentro de `messages` (cada adaptador tendría que sacarlo) |
| `AI_PROVIDER=fake` por defecto, prohibido en producción | Desarrollo y demo sin claves (D2); en producción falla al arrancar si no hay proveedor real | Exigir claves siempre |
| `AI_MAX_OUTPUT_TOKENS` 4096 por defecto (el doc decía 1024) y `AI_EFFORT` opcional | En los modelos actuales el razonamiento cuenta dentro del límite de salida; con 1024 se cortaban respuestas | 1024 |
| Esquemas zod → JSON Schema "portátil" (sin `minLength`, `pattern`, `format`...) | Ambos proveedores aceptan ese subconjunto en tools y salida estructurada; zod valida todo después igual | Mandar el JSON Schema completo (lo rechazan) |
| OpenAI con `strict: false` | `strict: true` obliga a que todos los campos sean requeridos y el contrato tiene opcionales | Duplicar los esquemas en versión estricta |
| Caché de prompt en Anthropic (`cache_control` en system y en la última tool) | Las reglas y las tools se repiten en cada llamada del turno: se cobran más baratas | Sin caché |
| Dentro de un turno se reenvían tal cual los bloques del asistente (incluido el razonamiento); entre turnos solo el texto | Es lo que piden las APIs con razonamiento intercalado entre tool calls; entre turnos basta el texto | Reenviar todo siempre (más tokens) o nada (rompe el razonamiento entre tools) |
| Reintentos solo en el SDK (`maxRetries: 1`, respeta `Retry-After`) | Cumple "1 reintento con backoff" de §8 sin multiplicar reintentos en dos capas | Reintentar también en el orquestador |
| Presupuesto por día de America/Lima | El "día" del usuario; las claves duran 2 días | Día UTC |

### Verificado

- Suite de contrato común a los dos adaptadores (`provider-contract.spec.ts`): texto, modelo
  barato, tool call, salida estructurada, serialización del historial, rechazo de contenido,
  429/401/500/400 y timeout. Corre con `fetch` falso y respuestas grabadas, sin red.
- Cálculo de coste y conversión de esquemas con tests propios.

### No verificado

- **No hice la prueba manual con las APIs reales** (la aceptación de la fase la pide): no tengo
  claves. Las fixtures siguen el formato documentado de cada API, pero falta confirmarlo con una
  llamada real. Te toca: poner `AI_PROVIDER` y la clave de cada proveedor en `apps/api/.env` y
  correr los evals (ver Fase 4).

## Fase 4: Conversaciones

**Rama**: `feat/fase-3-4-ia-conversaciones`.

### Qué se hizo

- Contratos en `packages/shared`: `ProductSearchQuery`, criterios de conversación
  (`SearchCriteria`, `SearchCriteriaPatch`, `mergeCriteria`, `criteriaToQuery`), `OfferSummary`,
  `SearchResponse`, `AssistantTurn`, DTO de conversaciones y los eventos SSE del chat
  (`ChatStreamEvent`).
- Módulo `conversations`: `POST /conversations`, `GET /conversations`, `GET /conversations/:id`
  (mensajes y ofertas citadas), `PATCH /conversations/:id/criteria` (chips de la UI, sin IA) y
  `DELETE /conversations/:id` (archiva). Todo con sesión (D3); una conversación ajena da 404.
- Módulo `ai-assistant`:
  - 5 perfiles de categoría (armarios, escritorios, laptops, refrigeradoras y genérico) con
    prioridades, preguntas, opciones y criterios mínimos para buscar.
  - `AIOrchestratorService`: guarda el mensaje, arma el contexto (reglas fijas + perfil +
    criterios vigentes + últimas ofertas + últimos `AI_MAX_CONTEXT_MESSAGES` mensajes), deja usar
    las tools (máx. 3 rondas), valida la salida con zod (1 reintento pasando el error), aplica el
    `GroundingGuard` y guarda todo, tool calls incluidas (`role TOOL`).
  - Tools `update_criteria` y `search_products` (contra un `ProductSearchService` stub que la
    Fase 5 reemplaza).
  - `GroundingGuard`, `POST /conversations/:id/messages` por SSE y un candado por conversación.
  - **Modo demo**: con `AI_PROVIDER=fake` un guion de reglas (`internal/demo-assistant.ts`) hace
    de modelo: detecta categoría, presupuesto, medidas y opciones, pregunta lo que falta y busca.
    Así el chat funciona de punta a punta sin claves.
- Evals: 12 conversaciones guionadas en `apps/api/evals/` (`pnpm --filter api eval`).

### Decisiones

| Decisión | Motivo | Alternativa descartada |
|---|---|---|
| **Arreglo del problema del guard (§7.3)**: además de precios de ofertas, el guard acepta los importes que dio el propio usuario y los del presupuesto vigente, más precio original, ahorro, envío, precio + envío y diferencias entre precios conocidos | Tal como estaba escrito, borraba frases válidas como "con tu presupuesto de S/ 800…" o "es S/ 50 más barata" | Solo precios exactos de ofertas (falsos positivos) o desactivar el chequeo de importes |
| El guard quita **frases**, no el mensaje entero; si no queda nada, pone un mensaje seguro | Conserva lo verificable | Rechazar todo el turno |
| `search_products` busca con los **criterios guardados** de la conversación (solo acepta `page` y `sort`) | Una sola fuente de verdad: lo que busca el chat es lo que muestran los chips de filtros | Que el modelo mande el `ProductSearchQuery` completo (puede divergir de los criterios) |
| `update_criteria` devuelve qué falta preguntar y si ya se puede buscar | El modelo sabe qué preguntar aunque cambie la categoría a mitad de turno | Recalcularlo solo en el prompt del turno siguiente |
| `SearchCriteria` sin valores por defecto, `ProductSearchQuery` con ellos | Guardar criterios no inventa datos ("condición: nuevo" que nadie dijo) | Un solo esquema con defaults |
| Atributos se fusionan por `key`; `removeAttributes` y `clear` para quitar | "Mejor de madera" reemplaza "melamina" sin borrar lo demás | Reemplazar todos los criterios en cada cambio |
| El historial al modelo es solo texto de usuario y asistente; las ofertas viejas van en el prompt (máx. 8) | Ahorra tokens: los resultados de tools anteriores no se reenvían | Reenviar todos los tool results |
| Las ofertas que el guard deja citar son las de las tools de **toda** la conversación (guardadas en los mensajes `TOOL`) | El usuario puede preguntar por algo que se mostró dos turnos antes | Solo las del turno actual |
| Título = inicio del primer mensaje (60 caracteres), sin IA | Cero coste; la cola `conversation-title` con modelo barato queda para después | Generar el título con IA en la Fase 4 |
| SSE por `POST` con `fetch` (no `@Sse` de Nest) | `@Sse` solo admite GET; el mensaje va en el body y el JWT en header (A6) | GET con el mensaje en la URL |
| Errores antes de abrir el stream (401, 404, 400, 409, 429) salen como JSON normal; después, como evento `error` | La UI puede tratar los primeros igual que cualquier error HTTP | Todo como eventos |
| Un turno a la vez por conversación (candado en Redis, 409 `CONVERSATION_BUSY`) | Dos pestañas a la vez desordenaban historial y criterios | Sin control |
| Las tools no cambian dentro de un turno; pasado el límite, cada tool call recibe un error "responde ya" | Cambiar las tools a mitad de turno invalida la caché y el razonamiento preservado | Quitar las tools en la última llamada |
| Modo demo como guion de reglas en el `FakeAIProvider` | Demo y desarrollo sin claves, recorriendo el mismo orquestador y guard que un modelo real | Respuestas fijas sin flujo |
| Evals como suite de Jest aparte (`evals/`, no corre en CI) | Reutiliza ts-jest (los decoradores de Nest necesitan su metadata) y no gasta dinero en CI | Script con `tsx` (no emite metadata de decoradores) |

### Verificado

- e2e (PostgreSQL y Redis reales, IA falsa): flujo "armario" con ≤ 2 preguntas por turno que
  termina en un `ProductSearchQuery` válido; cambio de material a mitad actualiza criterios;
  guard con ID, precio y URL inventados; reintento por formato inválido y mensaje seguro si
  vuelve a fallar; corte a las 3 rondas de tools; 429 por presupuesto, 409 por turno en curso,
  404 en conversaciones ajenas, 401 sin sesión; edición de filtros sin gastar IA; archivado.
- Unit: guard (9 casos), importes en formatos peruanos, perfiles y extracción del modo demo.
- Los 12 evals pasan con el modo demo (sirve para probar el runner, no al modelo).

### No verificado

- **Evals con OpenAI y Anthropic** (la aceptación pide que pasen con ambos): necesitan claves y
  cuestan dinero. Te toca: con las claves en `apps/api/.env`, correr
  `AI_PROVIDER=anthropic pnpm --filter api eval` y lo mismo con `openai`. Si un caso falla, el
  log muestra la conversación y qué comprobación no se cumplió.
