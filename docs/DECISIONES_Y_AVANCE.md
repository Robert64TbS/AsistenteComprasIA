# Decisiones y avance (Fases 2 a 12)

> Registro de lo que se hizo en cada fase, las decisiones que tomé con su motivo y la alternativa
> descartada, lo que no se pudo verificar y lo que te toca a ti. Roberth autorizó el 2026-12-13
> avanzar todas las fases decidiendo lo que el roadmap deja abierto, sin esperar aprobación entre
> fases. El merge a `main` sigue siendo tuyo.

## Resumen

| PR | Rama | Fases | Lo principal que falta verificar |
|---|---|---|---|
| #4 | `feat/fase-1-infraestructura` | 1 | Nada: CI verde |
| #5 | `feat/fase-2-base-de-datos` | 2 | Nada importante |
| #6 | `feat/fase-3-4-ia-conversaciones` | 3 y 4 | Prueba y evals con claves reales de OpenAI/Anthropic |
| #7 | `feat/fase-5-8-busqueda-comparador` | 5 a 8 | Mercado Libre en vivo (D1); los tests usan respuestas sintéticas |
| #8 | `feat/fase-9-frontend` | 9 | Playwright y Lighthouse sin correr |
| #9 | `feat/fase-10-feeds` | 10 | Ninguna tienda real conectada por feed |
| #10 | `feat/fase-11-avanzadas` | 11 | Matching con IA real; revisión de precios contra ML real |
| #11 | `feat/fase-12-produccion` | 12 | Imágenes Docker sin construir; nada desplegado |

Cada PR va contra el anterior: se revisan y se mergean en orden, de #4 a #11. Lo que te toca
está al final, en [Lo que te toca](#lo-que-te-toca).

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

## Fase 5: Motor de búsqueda

**Rama**: `feat/fase-5-8-busqueda-comparador`.

### Qué se hizo

- `packages/shared`: `NormalizedOffer` y `NormalizedAttribute` (lo que devuelve cualquier
  conector), `OfferSummary.productId`, condición `unknown`, `StoreSummary`, `CategorySummary`,
  `OfferIdsQuery` y `searchTokens()` (palabras de búsqueda sin tildes ni palabras vacías).
- Módulo `integrations`: interfaz `StoreProvider`, `ProviderError` (qué errores se reintentan,
  `Retry-After`, cuánto abrir el circuito), `StoreProviderRegistry` (qué tiendas se consultan y
  por qué se omiten las demás), `DemoStoreProvider` con 32 productos de ejemplo marcados como
  demo (D2) y `UnavailableStoreProvider` para Falabella y Sodimac.
- Módulo `product-catalog`: `upsertOffers` (oferta + atributos + historial de precios en una
  transacción, evento `offer.updated` cuando cambia el precio), `GET /offers?ids=`,
  `GET /offers/:id`, `GET /stores`, `GET /categories`.
- Módulo `product-search`: `POST /search` (sin sesión, 30 por minuto) y el mismo
  `ProductSearchService` para el chat. Consulta las tiendas en paralelo con tiempo máximo,
  reintentos con espera creciente, circuito por tienda en Redis, valida cada oferta con zod,
  quita duplicados, filtra, ordena, guarda en la BD y en caché, y pagina.
- `DomainEventsService` propio (eventos en el mismo proceso) en lugar de `@nestjs/event-emitter`.

### Decisiones

| Decisión | Motivo | Alternativa descartada |
|---|---|---|
| La caché guarda la **lista ordenada completa** de IDs por búsqueda (sin página) y las páginas salen de ahí | Cambiar de página no vuelve a consultar tiendas y el orden no salta entre páginas | Cachear cada página por separado |
| En un acierto de caché las ofertas se leen de la BD por ID | La caché pesa poco y los datos salen de una sola fuente | Guardar las ofertas completas en Redis |
| Si alguna tienda falló, la caché dura 60 s (no 10 min); si fallaron todas, no se guarda | Una caída pasajera no deja resultados incompletos 10 minutos | El mismo TTL siempre |
| Solo ofertas en soles; las agotadas no se muestran | Comparar precios en distintas monedas engaña; una agotada no se puede comprar | Convertir monedas / mostrar agotadas al final |
| Si un atributo exigido **contradice** la oferta, se descarta; si la tienda no lo informa, se mantiene con menos puntaje | Muchas tiendas no informan medidas; descartarlas dejaría la búsqueda vacía | Descartar todo lo que no informa el atributo |
| Puntaje: texto 50 %, preferencias 25 %, precio 15 %, disponibilidad 10 %, empate por tienda e ID | Reproducible y explicable, sin IA | Ordenar con IA |
| Circuito por tienda en Redis (3 fallos seguidos → 5 min cerrado; el conector puede pedir más, p. ej. 403) | Compartido entre instancias y no castiga la búsqueda con tiendas caídas | Circuito en memoria por proceso |
| Los reintentos caben dentro del tiempo máximo de la tienda, y se espera con `Promise.race` aunque el conector ignore la señal de cancelar | Una tienda lenta nunca alarga la búsqueda más allá del límite | Confiar en que cada conector respete el `AbortSignal` |
| Ofertas inválidas del conector (precio ≤ 0, campos faltantes) se descartan y se registran | Un dato malo de una tienda no tumba la búsqueda | Fallar toda la tienda |
| `SearchQuery` se guarda solo cuando la búsqueda no sale de caché | Evita filas repetidas por cambiar de página | Guardar cada llamada |
| Las tiendas sin conector aparecen en `storeStatuses` como `not_configured` con un mensaje | La UI puede explicar por qué no hay resultados de Falabella o Sodimac | Ocultarlas |
| Eventos de dominio con un `EventEmitter` propio | `@nestjs/event-emitter` v12 solo trae ESM y rompe Jest; con un solo proceso basta | BullMQ desde ya |
| Tienda demo activa por defecto salvo en producción (`ENABLE_DEMO_STORE`) | Desarrollo y pruebas funcionan sin credenciales de ML | Activarla a mano siempre |
| Sin limitador de concurrencia por tienda ni "single-flight" en el motor | El límite de peticiones vive en cada conector (Fase 6); el single-flight se agrega si las métricas lo piden | Implementarlos ya sin datos |

### Verificado

- e2e con tres tiendas falsas (sana, lenta de 4 s y caída con 503): la búsqueda responde dentro
  del tiempo con resultados de la sana y `storeStatuses` = ok / timeout / error; la caída se
  reintenta; la segunda búsqueda igual sale de caché (página 2 incluida); se guarda el historial
  de precios cuando cambia; el circuito se abre y la tienda se omite; `GET /offers` respeta el
  orden y da 400 / 404.
- e2e con la tienda demo: catálogo y chat usan el mismo motor (`SearchQuery` con origen `CHAT`).
- Unit: ranking, filtros, hash de criterios, reintentos, errores de proveedor y tienda demo.
- lint, formato, typecheck, unit (104) y e2e (42).

### No verificado

- Rendimiento con tiendas reales y muchos usuarios a la vez (se mide en la Fase 12).

## Fase 6: Integración Mercado Libre

**Rama**: `feat/fase-5-8-busqueda-comparador`.

### Qué se hizo

- `MercadoLibreClient`: token de aplicación en Redis con lock, límite de peticiones por segundo
  compartido, errores convertidos a `ProviderError` (429/5xx reintentables, `Retry-After`),
  respuestas validadas con zod.
- `MercadoLibreStoreProvider`: búsqueda por catálogo (por defecto) y pública (con flag),
  detalle y disponibilidad con `/items?ids=` en lotes de 20, `healthCheck`.
- Mapper a `NormalizedOffer`: identidad (marca, modelo, GTIN), atributos con unidades
  normalizadas, disponibilidad según stock, enlaces solo a `mercadolibre.com.pe`, dominios de ML
  a categorías internas.
- Fixtures **sintéticos** en `src/modules/integrations/__tests__/fixtures/mercadolibre/` con un
  README que lo dice, prueba en vivo (`ML_LIVE_TESTS=true`) y medición de cobertura de 10
  búsquedas en `mercadolibre.live.spec.ts`.
- Variables `ML_*` en `env.schema.ts` y `.env.example`; INTEGRATIONS.md §2.4.

### Decisiones

| Decisión | Motivo | Alternativa descartada |
|---|---|---|
| **D1 sigue abierta**: se implementó el conector igual y se continuó con las fases siguientes | Pediste avanzar con todas las fases; el conector y el motor no cambian según el resultado, solo cuánto rinde ML | Detener el roadmap hasta tener el sondeo |
| Fixtures sintéticos, marcados como tales | No hay credenciales ni red hacia ML en este entorno; mejor decirlo que hacerlos pasar por grabados | Inventar "respuestas grabadas" |
| Catálogo por defecto; búsqueda pública solo con flag | `/sites/MPE/search` da 403 a apps comunes (reportado) | Intentar siempre la pública primero (una petición perdida por búsqueda) |
| Un 403 de la búsqueda pública la pausa 6 h **en el proceso** y la búsqueda sigue por catálogo | No se pierde la búsqueda del usuario; con pocas instancias el costo es un 403 cada 6 h por instancia | Abrir el circuito de toda la tienda (dejaría a ML fuera aunque el catálogo funcione) |
| 6 productos × 5 ofertas por búsqueda, 3 en paralelo | Unas 9 peticiones a 5 por segundo caben en el tiempo máximo de 6 s por tienda | Traer 20 productos (no entra en el tiempo) |
| Si falla `/items`, las ofertas salen con datos del catálogo | El precio y la condición ya vienen en `/products/{id}/items`; falta solo el stock y el enlace exacto | Descartar las ofertas |
| Producto con 404 en `/products/{id}/items` no cuenta como fallo | Es un producto sin ofertas activas | Tratarlo como error |
| Atributos del catálogo mandan sobre los del ítem | Los normaliza ML; los del vendedor son más sucios | Los del ítem primero |
| Atributos conocidos con claves propias y unidades convertidas; el resto con el ID de ML | Los filtros (`width_cm`, `ram_gb`…) funcionan igual en todas las tiendas | Guardar todo tal cual (no se podría filtrar) |
| Sin filtro de condición en la llamada a ML; filtra el motor | Los IDs de valor de `ITEM_CONDITION` para MPE no están verificados | Mandar los IDs de otros sitios |
| Enlaces solo a `mercadolibre.com.pe`; si no, el enlace estándar del ítem | Evita mandar al usuario a un sitio que no es ML | Confiar en el `permalink` siempre |
| Límite de peticiones con ventana de 1 s en Redis | Compartido entre instancias y simple | Token bucket en memoria (cada instancia con su propio límite) |
| Token de aplicación en Redis sin cifrar, con TTL | Es un token de app de corta vida, sin datos de usuarios; Redis no se expone | Cifrarlo (más piezas sin beneficio claro) |

### Verificado

- Unit con fixtures sintéticos: mapper (atributos, unidades, GTIN, enlaces, categorías,
  disponibilidad), flujo de catálogo completo, token reutilizado y renovado ante 401, 429 con
  `Retry-After`, respuesta con forma inesperada, fallo parcial y total, caída de `/items`,
  búsqueda pública con rango de precios y con 403, lotes de `/items`, tienda sin credenciales.
- e2e: sin credenciales Mercado Libre sale "no configurada" y la búsqueda sigue con las demás.

### No verificado

- **Nada contra la API real**: forma exacta de las respuestas en MPE, nombres de dominios y
  atributos, duración del token, límite real de peticiones y la cobertura del catálogo (D1).
  Se verifica con `ML_LIVE_TESTS=true` (INTEGRATIONS.md §2.4).

## Fase 7: Normalización y matching

**Rama**: `feat/fase-5-8-busqueda-comparador`.

### Qué se hizo

- `shared`: `normalizeColor` (sinónimos en español e inglés: negra → negro, inox → acero
  inoxidable…), `normalizeMaterial` (melamine → melamina, madera maciza → madera…) y
  `convertUnit` (cm/mm/m/pulgadas, kg/g/lb, L/ml).
- `ProductMatchingService` (módulo `product-catalog`): al guardar cada oferta busca su producto en
  este orden: **GTIN** → **ID de catálogo de la misma tienda** (`externalProductId`, p. ej. el
  producto de catálogo de ML) → **marca + modelo normalizados** (`brandKey`/`modelKey`). Si no hay
  ninguno de los tres, la oferta queda **sin producto** (no se adivina por el título).
- Variantes: dentro del producto, la variante se encuentra por GTIN o, si no hay, por color
  normalizado. Dos colores = mismo `Product`, distinta `ProductVariant`.
- Relaciones entre productos **distintos** (`ProductRelation`) por reglas de atributos por
  categoría (`relation-rules.ts`): `EQUIVALENT` si coinciden todos los atributos clave
  comparables (mínimo 2), `ALTERNATIVE` si coincide la mitad o más. Se calculan en segundo plano
  después de cada búsqueda. Nuevo valor `ATTRIBUTE_RULES` en `MatchMethod` (migración
  `20261213233000_match_method_attribute_rules`).
- Deduplicación en resultados: por tienda queda una oferta por variante (o por producto de
  catálogo de ML), la mejor según el ranking; así no salen 5 vendedores del mismo celular negro.

### Decisiones

| Decisión | Motivo | Alternativa descartada |
|---|---|---|
| Orden GTIN → ID de catálogo de la tienda → marca+modelo | Del dato más fiable al menos fiable | Usar el que aparezca primero |
| **Nunca** unir por título ni por similitud de texto | Dos roperos "3 puertas 120 cm" de modelos distintos no son el mismo; un falso "idéntico" engaña al comparar precios | Fuzzy matching por título |
| Oferta sin GTIN, marca+modelo ni ID de catálogo queda sin producto | Mejor no unir que unir mal; igual sale en búsquedas | Crear un producto por oferta (llenaría la tabla de productos de una sola oferta) |
| Colores como variantes del mismo producto | Es lo que pide la aceptación ("no se fusiona") sin perder que es el mismo modelo, útil para "también en azul" | Productos separados por color (se pierde la relación) |
| Si GTIN y marca+modelo apuntan a productos distintos, gana el GTIN y queda un aviso en el log | El GTIN es un código del fabricante; marca/modelo los escribe la tienda | Rechazar la oferta |
| Relaciones solo por reglas, con método propio `ATTRIBUTE_RULES` (migración nueva) | El roadmap pide solo reglas en esta fase; un método propio permite recalcularlas sin tocar las `MANUAL` | Reusar `AI_SUGGESTED` (mentiría sobre el origen) |
| Relaciones en segundo plano tras la búsqueda | No suman tiempo a la respuesta | Calcularlas dentro de la búsqueda |
| Candidatos: misma categoría, con ofertas de los últimos 30 días, máx. 200 | Acota el costo; los productos viejos no aportan | Comparar contra todo el catálogo |
| Si dos guardados simultáneos chocan (P2002), se reintenta una vez | Dos búsquedas a la vez pueden crear el mismo producto | Bloqueo explícito |

### Verificado

- e2e (`test/matching.e2e-spec.ts`, 9 casos): mismo GTIN en dos tiendas → mismo producto y
  variante (incluido GTIN con cero a la izquierda); GTIN manda sobre el modelo; dos colores →
  mismo producto, variantes distintas, y "Negra" en otra tienda cae en la variante "Negro";
  mismo título y distinto modelo → productos distintos; sin datos → sin producto; mismo
  producto de catálogo de ML → unido aunque falte la marca; categoría heredada; refrigeradoras
  parecidas → `EQUIVALENT`, distinta → sin relación.
- Unit: reglas de relación y deduplicación por tienda y variante.

### No verificado

- Que los GTIN y modelos de ML vengan bien llenados en ofertas reales (depende de la prueba en
  vivo). Las tolerancias de las reglas (10 % en capacidad y ancho, etc.) son una primera versión.

## Fase 8: Comparador

**Rama**: `feat/fase-5-8-busqueda-comparador`.

### Qué se hizo

- `shared/comparison.ts`: contratos `CompareRequest`, `Comparison` (filas con celdas que llevan
  tienda y `fetchedAt`, totales, ranking con razones, reglas aplicadas), etiquetas de atributos
  (`ATTRIBUTE_LABELS`) y `matchAttributeValue`, que ahora usan **el mismo** filtro de la búsqueda
  y el comparador.
- Módulo `price-comparison`: `PriceComparisonService` y `buildComparison` (función pura).
  `POST /api/v1/compare`, público (D3), de 2 a 4 ofertas guardadas, sin llamar a tiendas ni a la IA.
- Chat: tool `compare_offers` (toma presupuesto y preferencias de la conversación), evento SSE
  `comparison` para pintar la tabla, regla nueva en el prompt ("no calcules totales por tu
  cuenta") y el modo demo entiende "compáralas" (compara las 3 más baratas de la última búsqueda).

### Decisiones

| Decisión | Motivo | Alternativa descartada |
|---|---|---|
| Mejor opción por reglas fijas: descartar (agotada, otra moneda, fuera de presupuesto, no cumple requisito) → menor total con envío → más preferencias → stock → envío informado → dato más reciente → ID | Reproducible y explicable, como pide la aceptación; el último criterio (ID) garantiza que nunca hay empate | Puntaje con pesos (difícil de explicar en una frase) o que lo decida la IA |
| Prioridad elegible: `total` (por defecto) o `match` | A veces importa más que cumpla lo pedido que ahorrar S/ 20 | Un solo criterio |
| El presupuesto se compara con el **precio** (igual que la búsqueda); si con envío lo pasa, se avisa | Que una oferta que salió en la búsqueda no desaparezca al comparar | Usar el total con envío (inconsistente con la búsqueda) |
| Envío desconocido no se suma y se avisa "el total puede subir"; a igualdad, gana la de envío informado | No inventar un costo de envío | Suponer un costo promedio |
| La razón principal de la mejor opción es la regla que la separa de la segunda, con montos | Es lo que una persona quiere saber ("¿por qué esta?") | Listar todas las reglas para cada oferta |
| `matchAttributeValue` pasó a `shared` y la usan el filtro de búsqueda y el comparador | Que "cumple melamina" signifique lo mismo en los dos lados (y en el frontend) | Dos implementaciones |
| La tool `compare_offers` devuelve al modelo solo diferencias y razones, compactas | Menos tokens y menos espacio para que la IA "interprete" números | Mandar la tabla completa |
| No se implementó `get_offer_details` | No hizo falta: la búsqueda ya da los atributos clave y el comparador el resto | Una tool más que mantener |
| No se agregó `GET /products/:id` | No lo pide la fase; el frontend compara ofertas, no productos | Adelantarlo sin uso |

### Verificado

- Unit (`build-comparison.spec.ts`): total con envío y envío gratis, celdas con tienda y fecha,
  descartes con su razón, prioridad `match`, mismo resultado con otro orden de entrada,
  desempate por stock, sin mejor opción si nada pasa. `shared`: `matchAttributeValue` y el
  contrato.
- e2e (`test/compare.e2e-spec.ts`, con la tienda DEMO y Postgres reales): `/compare` público,
  celdas con tienda y fecha, misma mejor opción en orden inverso, 400 y 404; en el chat,
  "Compáralas" emite la tabla con el presupuesto de la conversación y el turno destaca la mejor.
- Suite completa: 134 unit, 55 e2e, lint, typecheck, formato y build.

### No verificado

- Cómo explica un modelo real (OpenAI/Anthropic) las razones de `compare_offers`: los evals con
  proveedores reales necesitan claves.

## Fase 9: Frontend

**Rama**: `feat/fase-9-frontend` (sobre `feat/fase-5-8-busqueda-comparador`).

### Qué se hizo

- **API de favoritos** (faltaba para la pantalla): módulo `favorites` con `GET /api/v1/favorites`,
  `PUT` y `DELETE /api/v1/favorites/:offerId` (con login). Guarda el precio del momento y
  devuelve cuánto cambió (`priceDiff`). Tope de 200 por usuario.
- **Pantallas**: inicio (buscador → catálogo, botón al asistente), asistente (`/chat/:id?`),
  catálogo (`/catalogo`), comparador (`/comparar`), favoritos (`/favoritos`) y login/registro
  (`/login`). Navegación con contador de la lista de comparación y botón Salir.
- **Chat**: lista de conversaciones, historial, stream SSE con `fetch` (indicador "Pensando… /
  Buscando en las tiendas…"), tarjetas destacadas con la nota del asistente, preguntas con
  opciones como chips (un toque las manda), filtros de la conversación como chips que se quitan
  sin gastar IA (`PATCH /criteria`), tabla de comparación en vivo y botón "Abrir en el
  comparador".
- **Catálogo**: filtros en la URL (texto, categoría, precio, condición, orden, página), avisos
  por tienda caída o lenta, paginación.
- **Comparador**: hasta 4 ofertas guardadas en `localStorage` (solo IDs), prioridad total o
  "lo que pedí", presupuesto, tabla con la mejor opción marcada y sus razones.
- Componentes: `OfferCard` (DEMO siempre marcado, tienda, precio, envío, fecha de consulta,
  enlace a la tienda en otra pestaña con `rel="noopener noreferrer nofollow"`) y
  `ComparisonTable` (cada celda dice tienda y fecha, también para lectores de pantalla).

### Decisiones

| Decisión | Motivo | Alternativa descartada |
|---|---|---|
| TanStack Query para datos del servidor y Zustand para sesión y lista de comparación | Caché y reintentos sin código propio; Zustand es mínimo para el estado local | Redux (mucho para esto) o todo con `useState` |
| El access token vive solo en memoria; al recargar se pide otro con la cookie httpOnly de refresh | Un token en `localStorage` lo puede leer cualquier script inyectado | Guardarlo en `localStorage` |
| SSE con `fetch` + `ReadableStream`, no `EventSource` | Hace falta POST con cuerpo y cabecera `Authorization` | `EventSource` (solo GET y sin cabeceras) |
| Todo lo que llega de la API (JSON y cada evento SSE) se valida con los esquemas zod de `shared` | La UI nunca pinta datos con otra forma; un evento roto se descarta | Confiar en el tipo de TypeScript |
| Ante un 401 se renueva la sesión una vez (una sola renovación aunque fallen varias peticiones a la vez) y se reintenta | El access token dura poco; el usuario no debería notarlo | Mandar al login en cada vencimiento |
| `?next=` del login solo acepta rutas internas (`/x`, no `//x` ni `/\x`) | Evita redirecciones abiertas a otro sitio | Aceptar cualquier valor |
| Filtros del catálogo en la URL | Se pueden compartir y el botón Atrás funciona | Estado interno |
| Lista de comparación en `localStorage` (solo IDs, máx. 4) | Sobrevive a recargas y no necesita cuenta (D3) | Guardarla en el servidor |
| Favoritos sobre la oferta, con el precio al guardar | Es lo que el usuario puede comprar y así ve si bajó (DATABASE_DESIGN) | Favorito sobre el producto |
| `VITE_API_URL` pasó a opcional: sin valor, la API se pide al mismo origen | En producción el frontend y la API van detrás del mismo proxy (Fase 12) | Obligar a compilar con la URL |
| Playwright con dos proyectos (móvil Pixel 7 y escritorio) | La app es mobile-first y la aceptación pide los dos flujos | Solo escritorio |
| No se separó el bundle por rutas | 157 KB con gzip; Vite avisa por pasar 500 KB sin comprimir, pero no vale la complejidad todavía | `lazy()` en cada ruta |

### Verificado

- `vitest` (19 tests): parser SSE (eventos cortados entre chunks, `\r\n`, JSON roto),
  `liveReducer` del chat, lista de comparación (tope 4, sin repetidos), `safeNext`,
  `OfferCard` (DEMO, enlace con `noopener`/`noreferrer`, agregar al comparador),
  `ComparisonTable`, layout y rutas (404, chat sin sesión pide login) y la página del chat con
  `fetch` simulado (historial, tarjeta destacada con su nota, chips de preguntas, quitar un filtro
  manda el `PATCH` correcto).
- e2e de la API (`test/favorites.e2e-spec.ts`): agregar idempotente sin perder el precio
  original, 404, borrar, y que sin login devuelva 401. Suite completa: 134 unit + 57 e2e.
- Typecheck, lint, formato y `vite build`. Se buscó en el bundle nombres de claves y prefijos de
  tokens: no hay ninguna.

### No verificado

- **Playwright**: `apps/web/e2e/buscar-comparar.spec.ts` y `chat-armario.spec.ts` están
  escritos pero no se corrieron (no se pudo descargar Chromium en ese entorno). Para correrlos:
  `docker compose up`, luego `cd apps/web && npx playwright install && pnpm e2e`.
- **Lighthouse ≥ 90 en accesibilidad**: no se midió. Se cuidó lo básico (etiquetas, `aria-live`
  en el chat, foco visible, enlace "Saltar al contenido", contraste de shadcn), pero falta medir.
- Cómo se ve en un teléfono real: solo se probó con jsdom.

## Fase 10: Integraciones adicionales

Rama `feat/fase-10-feeds`. No hay ningún feed real disponible (hace falta un acuerdo con la tienda
o una red de afiliados), así que se construyó todo lo necesario para que conectar una tienda por
feed sea solo configuración, y se probó con un feed de prueba servido en local.

### Qué se hizo

- `FeedStoreProvider` (`integrations/connectors/feed/`): un conector por cada tienda de
  `FEED_STORES`. Busca en las ofertas ya importadas de esa tienda (texto completo de Postgres, sin
  tildes y por prefijo), filtra por categoría y presupuesto, y avisa si los datos están viejos.
- Lector CSV/TSV propio (comillas, saltos de línea dentro de campos, BOM, `\r\n`) y mapeo de las
  columnas de Google Merchant Center a `NormalizedOffer` (precio de oferta, envío, categorías,
  atributos `attr_<clave>` con unidad, GTIN/marca/modelo para el matching).
- `FeedImportService` (`modules/feed-import/`): descarga con tiempo y tamaño máximos, valida,
  guarda con `upsertOffers` (mismo matching e historial que Mercado Libre), marca agotado lo que
  salió del feed y guarda el estado de la importación en Redis.
- Programador sencillo (al arrancar y cada `refreshMinutes`) y comando
  `pnpm --filter @asistente-compras/api feed:import [código] [--force]`.
- Docs: INTEGRATIONS.md §5.1 (formato, columnas, configuración, protecciones) y variables en
  `.env.example`.

### Decisiones

| Decisión | Motivo | Alternativa descartada |
|---|---|---|
| Formato CSV/TSV con columnas de Google Merchant | Es lo que entregan Awin, Admitad y casi todas las redes; sin dependencias nuevas | Soportar XML desde ya |
| Tiendas por feed en `FEED_STORES` (JSON en el entorno) | Son pocas, cambian poco y llevan tokens de afiliado que no deben ir a la BD | Tabla y panel de administración |
| `FeedStoreProvider` lee la BD (solo su tienda) | Un feed es una copia local; buscar en vivo no aplica. Es la única excepción a "los conectores no tocan la BD" | Volver a leer el archivo en cada búsqueda |
| Búsqueda con `to_tsvector('simple')` + quitar tildes con `translate`, filtrando por tienda | Encuentra "escritorio" aunque el feed diga "Escritório" sin instalar `unaccent` ni otro índice | Reusar el índice `spanish` de la Fase 6 (no quita tildes) |
| Sin BullMQ: `setInterval` + candado en Redis | Es un solo trabajo periódico; una cola agrega infraestructura sin beneficio todavía | BullMQ con worker aparte |
| Corte de "oferta vigente" calculado desde la BD (`max(fetchedAt)`), no desde Redis | Si Redis se vacía, la búsqueda sigue funcionando | Leer la fecha de la última importación de Redis |
| No aplicar un feed con >50 % de filas inválidas o con <30 % de las ofertas anteriores (salvo `--force`) | Un feed roto no debe vaciar la tienda | Aplicar siempre |
| La tienda se crea `ACTIVE` en la primera importación; después la importación no cambia su estado | Si un admin la deshabilita, una importación no debe reactivarla | Sobrescribir el estado en cada importación |
| Lo que sale del feed se marca agotado (no se borra) | Conserva historial de precios y favoritos | Borrar las ofertas |
| Importación manual por comando, sin endpoint HTTP | Sin panel de administración, un comando basta y la descarga no queda expuesta por HTTP (ya existe `AdminGuard` si luego hace falta) | `POST /admin/feeds/:code/import` |

### Verificado

- 14 tests unitarios del lector y el mapeo (separadores, comillas, BOM, precios en varios
  formatos, oferta vs. precio normal, envío, categorías, atributos, filas inválidas).
- 6 e2e (`test/feeds.e2e-spec.ts`) con un servidor HTTP local que sirve el feed: importar y
  buscar (con precio de oferta, envío gratis, ancho en cm y búsqueda sin tildes); lo retirado sale
  como agotado y no aparece; un feed caído (500), sin columnas obligatorias o roto no borra nada;
  si se vacía Redis la búsqueda sigue; un feed que se encoge mucho necesita `--force`; dos
  importaciones a la vez: una se salta.
- Suite completa: 148 unit + 63 e2e, typecheck, lint y formato. El comando `feed:import` compila
  y corre (sin feeds configurados avisa y termina bien).

### No verificado

- **Ningún feed real**: no hay acuerdo con ninguna tienda ni red de afiliados. Los datos de las
  pruebas son inventados. Al conseguir uno, revisa que sus columnas coincidan con INTEGRATIONS.md
  §5.1 y prueba primero con `feed:import <código>`.
- Feeds XML y archivos `.gz` (solo se acepta compresión HTTP): no soportados.
- Rendimiento con feeds grandes (decenas de miles de filas): se procesa en lotes de 200, pero no
  se midió.

## Fase 11: Funciones avanzadas

Rama `feat/fase-11-avanzadas`. Migración nueva `fase11_alertas_matching` (tablas `PriceAlert`,
`Notification`, `MatchSuggestion`).

### Qué se hizo

- **Historial de precios**: `GET /offers/:id/price-history?days=30|90|365` (público, D3) con los
  cambios del periodo y mínimo, máximo y si el precio actual es el más bajo. En la web, página
  `/ofertas/:id` con gráfico (SVG propio) y tabla de cambios. Las tarjetas enlazan ahí.
- **Alertas de precio**: `GET/PUT/DELETE /alerts/:offerId` y `GET /notifications`,
  `POST /notifications/read`. Se evalúan con el evento `offer.updated` que ya emitía el catálogo.
  Una revisión periódica vuelve a consultar en la tienda las ofertas con alerta cuyos datos son
  viejos. En la web: formulario en el detalle, sección **Avisos** con contador en el menú.
- **Recomendaciones**: `GET /recommendations` y bloque "Te puede interesar" en Favoritos.
- **Matching asistido por IA**: `POST /admin/match-suggestions/generate`, `GET` para listarlas y
  `POST /:id/approve|reject`. Solo admins (`AdminGuard`).

### Decisiones

| Decisión | Motivo | Alternativa descartada |
|---|---|---|
| Avisos dentro de la app, sin correo | No hay proveedor de correo configurado ni dominio verificado; el modelo `Notification` ya deja lista la tabla para mandar correos después | Elegir y configurar un proveedor de correo ahora |
| Una alerta avisa una vez y queda inactiva | Evita avisos repetidos si el precio sube y baja varias veces; volver a guardarla la reactiva | Avisar en cada bajada |
| No se crea una alerta con objetivo ≥ precio actual (400 `ALERT_TARGET_REACHED`) | Se cumpliría al instante y confunde | Crearla y avisar en seguida |
| Nunca avisar por una oferta agotada | Un precio bajo sin stock no sirve | Avisar igual |
| Revisión periódica (cada 60 min, máx. 50 ofertas, datos de más de 6 h) | Las ofertas de Mercado Libre solo se actualizan cuando alguien las busca; sin esto una alerta podría no saltar nunca. El tope cuida el cupo de la API | Esperar a que alguien busque, o consultar todas siempre |
| Evaluación en el mismo proceso con el evento `offer.updated` (ya existía) | Sin colas ni infraestructura nueva; el emisor no conoce a las alertas | BullMQ |
| Historial guardado solo con cambios; el gráfico es escalonado | El precio se mantiene hasta el siguiente cambio; una línea recta inventaría precios intermedios | Línea entre puntos |
| Gráfico SVG propio | Una sola serie; una librería de gráficos sumaba ~100 KB | Recharts |
| Recomendaciones sin IA: mismo producto más barato en otra tienda y equivalentes/alternativas ya calculados | Explicables ("S/ 20 más barato en …"), baratas y sin riesgo de inventar | Pedirle a la IA que recomiende |
| Matching asistido: la IA solo propone; aprobar crea una relación EQUIVALENT con método MANUAL | Nada que diga la IA llega al usuario sin revisión humana (MatchMethod `AI_SUGGESTED` ya lo pedía) | Usar la opinión de la IA directamente |
| Aprobar "mismo producto" no fusiona los productos | Fusionar mueve ofertas, variantes, favoritos e historial y no se puede deshacer fácil; se deja como equivalente | Fusionar productos |
| Pares candidatos por similitud de nombres (pg_trgm ≥ 0.35) en la misma categoría, sin relación previa | Reduce lo que se le pregunta a la IA; un par descartado no se repite en 30 días | Preguntar por todos los pares |
| El coste del matching asistido cuenta en el presupuesto del admin que lo lanza | Reusa `AiGatewayService` (presupuesto y registro en `AiUsage`) | Presupuesto aparte |
| Matching asistido solo por API, sin pantalla | No hay panel de administración todavía | Hacer el panel ahora |

### Verificado

- 5 e2e nuevos (`test/advanced.e2e-spec.ts`): historial (punto de partida, orden, mínimo,
  validación de `days`, 404); alertas (401, objetivo ya alcanzado, bajada insuficiente no avisa,
  bajada suficiente avisa una vez con el monto correcto, no repite, agotada no avisa, marcar
  leído, borrar); la revisión periódica vuelve a consultar una oferta vieja y dispara la alerta;
  recomendaciones (mismo producto más barato primero, equivalentes, sin repetir favoritos, 401);
  matching (403 a no admin, la IA falsa propone, no hay relación hasta aprobar, aprobar crea la
  relación MANUAL, revisar dos veces da 409, no se vuelve a preguntar).
- Web: 3 tests nuevos (gráfico accesible, sin cambios, página de detalle que cambia el periodo y
  crea la alerta). Suite: 148 unit + 68 e2e de la API, 22 de la web, typecheck, lint, formato y
  `vite build`.

### No verificado

- La revisión periódica contra Mercado Libre real (se probó con la tienda demo).
- Calidad de las opiniones de la IA en el matching: solo se probó con el proveedor falso. Antes
  de usarlo en serio, revisa a mano unas 20 sugerencias.
- Con muchos productos por categoría, la búsqueda de pares (similitud entre todos los nombres de
  la categoría) puede volverse lenta; no se midió.
- Las pantallas nuevas no se probaron en Playwright ni en un teléfono.

## Fase 12: Producción

**Rama**: `feat/fase-12-produccion` (sobre la Fase 11, PR #11). Guía completa en
[DEPLOYMENT.md](DEPLOYMENT.md).

### Qué se hizo

- `docker/api.Dockerfile`: multi-stage. La etapa `build` instala con el lockfile congelado,
  compila `shared` y la API y genera el cliente de Prisma; `runtime` lleva solo `dist` y las
  dependencias de producción (`pnpm deploy --prod`), corre como usuario `node` y tiene
  `HEALTHCHECK` a `/health`.
- `docker/web.Dockerfile` + `docker/nginx.conf`: build de Vite servido por nginx, que reenvía
  `/api` y `/health` a la API (sin buffer para el SSE del chat), con CSP y cabeceras de
  seguridad, caché larga para `/assets` y fallback de SPA.
- `docker-compose.prod.yml`: PostgreSQL, Redis con contraseña y AOF, `migrate` (corre
  `prisma migrate deploy` y termina), API y web. Solo la web publica puerto, en `127.0.0.1`.
  `.env.production.example` con todas las variables y sin valores secretos.
- `TRUST_PROXY` (nueva variable de la API): detrás de nginx, el límite de peticiones ve la IP
  real del cliente y no la de nginx.
- `scripts/backup-db.sh`: `pg_dump` en formato custom, comprueba que el archivo se lea, borra los
  de más de 14 días; funciona con `DATABASE_URL` o dentro de compose.
- `scripts/load-test.mjs`: prueba de carga sin dependencias, con p50/p95/p99 por ruta y los 429
  aparte de los errores.
- **Arreglo encontrado por la prueba de carga**: 50 personas buscando lo mismo con la caché
  vacía disparaban 50 consultas a las tiendas y 50 guardados a la vez; el pool de PostgreSQL se
  agotaba, `/health` fallaba y la búsqueda llegaba a 6 s en p99. Ahora las búsquedas iguales en
  curso se comparten dentro del proceso (`ProductSearchService.loadEntry`).
- Revisión de seguridad con `pnpm audit --prod`: una vulnerabilidad alta en `effect` (llega por
  el CLI de Prisma), parchada con un `override` en `pnpm-workspace.yaml`.
- `DEPLOYMENT.md`: primera vez, TLS con Caddy, variables, actualizar y volver atrás, respaldos y
  restauración, logs, salud, gasto de IA, prueba de carga y tabla de la revisión de seguridad.

### Decisiones

| Decisión | Motivo | Alternativa descartada |
|---|---|---|
| Un servidor con Docker Compose (VPS) | Es lo más barato y simple para empezar; todo el stack cabe en 2 vCPU y 4 GB | Kubernetes o un PaaS por servicio (más costo y más piezas para una persona) |
| No elegir proveedor ni desplegar | Crear cuentas o servidores es decisión tuya y cuesta dinero | Desplegar en uno gratuito por mi cuenta |
| nginx de la web hace de proxy de `/api` (mismo origen) | La cookie de refresh funciona sin CORS ni `SameSite=None`; un solo dominio | Web y API en subdominios distintos |
| TLS fuera del compose (Caddy u otro delante) | El certificado depende del dominio y del proveedor; Caddy lo resuelve en 3 líneas | Meter Certbot dentro del compose |
| Migraciones en un servicio `migrate` con la imagen `build` | La imagen final no lleva el CLI de Prisma ni dependencias de desarrollo; la API no arranca si la migración falla | Migrar al arrancar la API (varias réplicas migrarían a la vez) |
| `TRUST_PROXY` numérico, por defecto 0 | Confiar solo en los saltos que existen; con `true` cualquiera falsifica su IP con `X-Forwarded-For` | `trust proxy = true` |
| Compartir búsquedas iguales en curso solo dentro del proceso | Resuelve el caso real con una réplica, sin locks distribuidos | Lock en Redis (más complejo; sirve recién con varias réplicas) |
| Override de `effect` en vez de esperar a Prisma | Es una dependencia transitiva y el parche es una versión menor compatible | Ignorar la alerta (es del CLI, no del camino de las peticiones, pero queda en la imagen) |
| Logs JSON a la salida estándar, sin agente elegido | Cualquier recolector los lee; cuál usar depende del proveedor | Atar el proyecto a Loki o a un SaaS ahora |
| Sin métricas Prometheus por ahora | Con un servidor, logs + `/health` + monitor externo alcanzan | Montar Prometheus y Grafana desde el día uno |
| Seed manual en producción | El seed toca datos de referencia; mejor que sea un paso consciente | Correrlo en cada despliegue |

### Verificado

- La salida de `pnpm deploy --prod` (lo mismo que copia la etapa `runtime`) arranca con
  `NODE_ENV=production`, responde `/health` y las rutas, sin dependencias de desarrollo.
- `docker compose -f docker-compose.prod.yml config`: falla con un mensaje claro si falta
  `POSTGRES_PASSWORD`, `REDIS_PASSWORD` o `JWT_ACCESS_SECRET`, y arma bien las URLs con valores.
- `backup-db.sh` contra la base local y restauración en una base nueva (migraciones y tiendas
  presentes).
- Prueba de carga en local (4 vCPU, API compilada en modo producción con la tienda demo, sin
  nginx): antes del arreglo, 3 errores y p99 de búsqueda de 6,3 s; después, 0 errores, p99 de
  búsqueda 650 ms, ~700 peticiones correctas por segundo. Sin `--spoof-ip`, el límite por IP
  corta como se espera (100/min por ruta, 30/min la búsqueda).
- e2e nuevo: 5 búsquedas iguales a la vez consultan la tienda una sola vez (falla sin el
  arreglo). `TRUST_PROXY` con test de configuración.
- `pnpm audit --prod` sin vulnerabilidades conocidas después del override.

### No verificado

- **Las imágenes Docker no se construyeron**: no había demonio de Docker donde se hizo. Los
  Dockerfiles siguen los pasos que sí se probaron sueltos, pero el primer `--build` es tuyo.
- nginx no se probó (CSP incluida: si alguna pantalla queda en blanco, revisa la consola del
  navegador por un bloqueo de CSP).
- Nada se desplegó: ni servidor, ni dominio, ni TLS, ni monitoreo externo.
- La prueba de carga fue en la misma máquina que la base y sin red real; en un servidor de
  2 vCPU espera menos.

## Lo que te toca

En orden:

1. **Revisar y mergear los PRs en orden**: #4 → #5 → #6 → #7 → #8 → #9 → #10 → #11. Cada uno va
   contra el anterior, así que al mergear uno el siguiente pasa a apuntar a `main` (si GitHub no
   lo cambia solo, cambia la base a mano).
2. **Borrar la firma "Generated by Claude Code"** de la descripción de los PRs #5 a #11: la
   conexión de GitHub la agrega sola. Los commits no llevan coautor.
3. **Claves de IA**: crea una clave en OpenAI o Anthropic, pon `AI_PROVIDER`, la clave y los
   nombres de modelo en `apps/api/.env` y corre `pnpm --filter @asistente-compras/api eval`
   (Fases 3 y 4). Pon también un límite de gasto en la consola del proveedor.
4. **Mercado Libre (D1)**: registra la app en ML Developers, corre
   `node scripts/probe-mercadolibre.mjs` y luego la prueba en vivo
   (`ML_LIVE_TESTS=true ML_CLIENT_ID=... ML_CLIENT_SECRET=... pnpm --filter @asistente-compras/api test -- mercadolibre.live`,
   INTEGRATIONS.md §2.4). Con eso se cierra D1 y se sabe la cobertura real.
5. **Playwright y Lighthouse** (Fase 9): `pnpm --filter @asistente-compras/web exec playwright install`
   y `pnpm --filter @asistente-compras/web e2e`; Lighthouse sobre `vite preview`.
6. **Feeds** (Fase 10): conseguir el permiso y la URL del feed de alguna tienda.
7. **Matching con IA** (Fase 11): con claves reales, genera sugerencias y revisa unas 20 a mano
   antes de aprobar en serio.
8. **Docker**: en tu máquina, `docker compose -f docker-compose.prod.yml --env-file .env.production up --build`
   con un `.env.production` de prueba, y cuéntame si algo falla.
9. **Cuando decidas desplegar**: elegir proveedor y dominio, y seguir DEPLOYMENT.md (respaldos
   con copia fuera del servidor, monitor de `/health`, límites de tamaño de logs).
10. Antes de abrir a usuarios reales: política de privacidad y términos, y cómo borrar una cuenta
    si alguien lo pide.
