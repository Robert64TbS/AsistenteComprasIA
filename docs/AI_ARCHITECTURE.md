# Arquitectura de IA

> Estado: **Fase 0 (borrador para aprobación)** · 2026-12-10

## 1. Objetivos

- Cambiar entre OpenAI y Anthropic con `AI_PROVIDER`, sin tocar módulos de negocio.
- La IA **interpreta y conversa**. No genera productos, precios, stock, características ni enlaces.
- Toda salida de la IA se valida con zod; si no valida, se reintenta una vez y luego se degrada con un mensaje seguro.
- Coste y tokens medidos y limitados.

## 2. Capas

```mermaid
flowchart TD
  Ctrl[ConversationsController / SSE] --> Orch[AIOrchestratorService]
  Orch --> Prompt[PromptBuilder]
  Orch --> Tools[ToolRegistry]
  Orch --> Guard[GroundingGuard]
  Orch --> Port["AIProvider (interfaz)"]
  Port --> OA[OpenAIProvider]
  Port --> AN[AnthropicProvider]
  Factory[AIProviderFactory] -. crea según AI_PROVIDER .-> Port
  Orch --> Usage[AiUsageService]
  Tools --> Search[ProductSearchService]
  Tools --> Conv[ConversationsService]
```

- **AI Providers** (módulo) = adaptadores puros. Traducen un formato neutro a cada SDK y de vuelta. Sin lógica de negocio.
- **AI Assistant** (módulo) = orquestador, prompts, tools, reglas de grounding, esquemas por categoría.

## 3. Contrato neutro

```ts
// ai-provider.interface.ts
export type AiRole = 'system' | 'user' | 'assistant' | 'tool';

export interface AiMessage {
  role: AiRole;
  content: string;
  toolCallId?: string;      // para role 'tool'
  toolCalls?: AiToolCall[]; // para role 'assistant'
}

export interface AiToolDefinition {
  name: string;
  description: string;
  parameters: JsonSchema;   // generado desde zod con zod-to-json-schema
}

export interface AiToolCall {
  id: string;
  name: string;
  arguments: unknown;       // se valida con zod en el orquestador
}

export interface AiChatRequest {
  messages: AiMessage[];
  tools?: AiToolDefinition[];
  responseSchema?: { name: string; schema: JsonSchema }; // salida estructurada
  maxOutputTokens: number;
  temperature?: number;
  signal?: AbortSignal;
}

export interface AiChatResponse {
  text?: string;
  structured?: unknown;
  toolCalls: AiToolCall[];
  finishReason: 'stop' | 'tool_calls' | 'length' | 'content_filter' | 'error';
  usage: { inputTokens: number; outputTokens: number };
  model: string;
  provider: 'openai' | 'anthropic';
}

export interface AIProvider {
  readonly name: 'openai' | 'anthropic';
  chat(req: AiChatRequest): Promise<AiChatResponse>;
  chatStream(req: AiChatRequest): AsyncIterable<AiStreamEvent>;
  countTokens?(messages: AiMessage[]): Promise<number>;
}
```

`AIProviderFactory` lee `AI_PROVIDER` y registra un provider con el token `AI_PROVIDER`. El orquestador solo inyecta `@Inject(AI_PROVIDER) provider: AIProvider`.

### Diferencias que absorben los adaptadores

| Aspecto | OpenAI | Anthropic |
|---|---|---|
| System prompt | Mensaje `system`/`developer` | Parámetro `system` aparte |
| Tool calls | `tool_calls` en el mensaje assistant | Bloques `tool_use` en `content` |
| Tool results | Mensaje `role: tool` | Bloque `tool_result` dentro de un mensaje `user` |
| Salida estructurada | JSON Schema nativo en el formato de respuesta | Tool "forzada" o salida estructurada nativa según versión |
| Errores de rate limit | 429 | 429 / 529 (overloaded) |

Los detalles exactos de cada SDK se verifican contra la documentación oficial vigente al implementar la Fase 3 (cambian con frecuencia).

## 4. Configuración

```env
AI_PROVIDER=anthropic            # openai | anthropic
OPENAI_API_KEY=
OPENAI_MODEL=                    # modelo principal
OPENAI_MODEL_CHEAP=              # títulos y tareas auxiliares
ANTHROPIC_API_KEY=
ANTHROPIC_MODEL=
ANTHROPIC_MODEL_CHEAP=
AI_MAX_OUTPUT_TOKENS=1024
AI_MAX_CONTEXT_MESSAGES=20
AI_REQUEST_TIMEOUT_MS=30000
AI_DAILY_TOKEN_BUDGET_USER=200000
AI_DAILY_TOKEN_BUDGET_GLOBAL=5000000
AI_PRICING_JSON=                 # precios por modelo para calcular costUsd
```

Validado con zod al arrancar: si `AI_PROVIDER=openai`, `OPENAI_API_KEY` y `OPENAI_MODEL` son obligatorios (igual para Anthropic). Los nombres de modelo **no se hardcodean** en el código.

## 5. Contratos de dominio

### 5.1 `ProductSearchQuery` (en `packages/shared`)

```ts
export const ProductSearchQuerySchema = z.object({
  text: z.string().min(2).max(200),                 // términos de búsqueda
  categorySlug: z.string().optional(),              // taxonomía interna
  budget: z.object({
    min: z.number().nonnegative().optional(),
    max: z.number().positive().optional(),
    currency: z.literal('PEN').default('PEN'),
  }).optional(),
  attributes: z.array(z.object({
    key: z.string(),                                // "width_cm", "material", "color"
    op: z.enum(['eq', 'lte', 'gte', 'in']),
    value: z.union([z.string(), z.number(), z.array(z.string())]),
    importance: z.enum(['required', 'preferred']).default('preferred'),
  })).max(15).default([]),
  condition: z.enum(['new', 'used', 'any']).default('new'),
  deliveryLocation: z.string().max(80).optional(), // distrito/ciudad, no dirección exacta
  stores: z.array(z.string()).optional(),          // códigos de tienda
  sort: z.enum(['relevance', 'price_asc', 'price_desc']).default('relevance'),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(48).default(24),
});
```

El catálogo construye el mismo objeto desde los filtros de la UI. **Un solo contrato, dos orígenes.**

### 5.2 Esquemas de criterios por categoría

Para que el asistente sepa qué preguntar sin preguntar todo:

```ts
// ai-assistant/category-profiles/armarios.ts
export const armariosProfile: CategoryProfile = {
  slug: 'muebles/armarios',
  criteria: [
    { key: 'budget',     priority: 1, question: '¿Cuánto quieres gastar como máximo?' },
    { key: 'width_cm',   priority: 2, question: '¿Cuánto espacio de ancho tienes?' , unit: 'cm' },
    { key: 'material',   priority: 3, options: ['melamina', 'madera', 'metal'] },
    { key: 'color',      priority: 4 },
    { key: 'doors',      priority: 5 },
  ],
  minCriteriaToSearch: ['budget'],  // con esto ya se puede buscar
};
```

- Se inyecta en el prompt **solo** el perfil de la categoría detectada (ahorra tokens).
- Si la categoría no tiene perfil, se usa uno genérico (presupuesto + uso + preferencias).
- Los perfiles son código versionado y testeable, no texto suelto en el prompt.

### 5.3 Salida del asistente (`AssistantTurn`)

```ts
export const AssistantTurnSchema = z.object({
  message: z.string().max(1200),                         // texto para el usuario
  questions: z.array(z.object({                          // preguntas sugeridas (chips)
    key: z.string(), text: z.string(), options: z.array(z.string()).max(6).optional(),
  })).max(2).default([]),
  criteriaUpdate: ProductSearchQuerySchema.partial().optional(),
  highlightedOfferIds: z.array(z.string().uuid()).max(6).default([]),
  comparisonNotes: z.array(z.object({
    offerId: z.string().uuid(), note: z.string().max(200),
  })).max(6).default([]),
});
```

## 6. Tools disponibles para el modelo

| Tool | Qué hace | Efecto |
|---|---|---|
| `update_criteria` | Fusiona criterios nuevos con los de la conversación | Escribe `Conversation.criteria` |
| `search_products` | Ejecuta `ProductSearchService.search` con el query validado | Devuelve lista compacta: `offerId`, título, precio, moneda, tienda, disponibilidad, atributos clave |
| `get_offer_details` | Detalle de hasta 4 ofertas por ID | Lectura. **No implementada** (Fase 8): `search_products` ya da los atributos clave y `compare_offers` el detalle que importa para elegir |
| `compare_offers` | Llama a `PriceComparisonService` con 2 a 4 `offerId` y el presupuesto y preferencias de la conversación | Devuelve diferencias, total con envío y mejor opción con razones, calculados por código. Emite el evento SSE `comparison` |

Límite: **máximo 3 rondas de tool calls por turno**; si se supera, se corta y se responde con lo que haya.

## 7. Grounding: cómo evitamos que invente

1. El system prompt lo prohíbe explícitamente y explica que los datos solo vienen de tools.
2. La respuesta es estructurada: los productos se mencionan por `highlightedOfferIds`, no en texto libre.
3. **`GroundingGuard`** (código, no prompt):
   - Descarta `offerId` que no aparezcan en los tool results de ese turno o de la conversación.
   - Escanea `message`, preguntas y notas buscando importes (`S/ 1,234`, `1.299,90 soles`, `US$ 300`) y URLs. Un importe es válido si coincide (tolerancia 0) con: precio, precio original o envío de una oferta conocida; precio + envío; ahorro (original − precio); diferencia entre dos precios conocidos; o un importe que escribió el propio usuario o está en el presupuesto vigente. Si un importe no es válido o hay una URL que no es de una oferta conocida, se elimina esa frase (no el mensaje entero) y se registra un warning. Si no queda texto, se usa un mensaje seguro.
   - *Corregido en la Fase 4*: la versión anterior solo aceptaba precios de ofertas y borraba frases válidas como "con tu presupuesto de S/ 800".
4. El frontend pinta tarjetas con `GET /offers?ids=...`, nunca con el texto del modelo.
5. Si no hubo resultados, la IA debe decirlo y proponer relajar criterios; el guard verifica que no se citen productos.

## 8. Control de errores

| Error | Tratamiento |
|---|---|
| Timeout / 5xx / overloaded | 1 reintento con backoff; luego mensaje "el asistente no está disponible, usa el catálogo" con enlace a los filtros equivalentes |
| 429 del proveedor | Respeta `Retry-After` si ≤ 5 s; si no, error controlado |
| Salida no valida con zod | 1 reintento pasando el error de validación al modelo; luego respuesta genérica segura |
| Tool con argumentos inválidos | Se devuelve el error de validación como tool result para que el modelo corrija (máx. 1 vez) |
| `finishReason = length` | Se marca y se responde con lo obtenido; se registra para ajustar límites |
| Contenido rechazado por el proveedor | Mensaje neutro, sin reenviar |

Errores del SDK se mapean a `AiProviderError` con `code` (`TIMEOUT`, `RATE_LIMITED`, `INVALID_OUTPUT`, `UNAVAILABLE`, `AUTH`). Nunca se devuelve al cliente el mensaje original del proveedor.

## 9. Costes y tokens

- `AiUsageService` registra cada llamada (tokens, modelo, coste calculado con `AI_PRICING_JSON`, latencia).
- Presupuesto diario por usuario y global en Redis (`ai:budget:*`). Al 100 %: el chat se desactiva y la UI ofrece el catálogo.
- **Ventana de contexto**: últimos `AI_MAX_CONTEXT_MESSAGES` mensajes + criterios vigentes (que resumen lo importante de todo lo anterior). No se manda el historial completo.
- Tool results compactos (sin descripciones largas ni `rawData`).
- Prompt caching del proveedor cuando esté disponible para el system prompt y las tools (se evalúa en Fase 3).
- Modelo barato para títulos y tareas auxiliares.

## 10. Historial conversacional

- Se guardan en `Message` los turnos de usuario, del asistente (con `structured`) y los tool results (`role: TOOL`), para poder reconstruir el contexto exacto y auditar.
- El usuario puede editar criterios desde la UI (chips de filtros); eso genera un mensaje de sistema interno "criterios actualizados por el usuario" y relanza la búsqueda, sin gastar IA.

## 11. Pruebas

- Unitarias de cada adaptador con respuestas grabadas del SDK (fixtures), sin red.
- `FakeAIProvider` determinista para tests del orquestador y e2e.
- Tests del `GroundingGuard` con casos de precios y URLs inventados.
- Un set pequeño de **evals** (10–20 conversaciones guionadas) que se corre manualmente contra ambos proveedores antes de cerrar la Fase 4.
