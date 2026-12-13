/**
 * Contrato neutro entre el asistente y los proveedores de IA (AI_ARCHITECTURE.md §3).
 * Los adaptadores traducen este formato a cada SDK y de vuelta; no contienen lógica de negocio.
 */

export type AiProviderName = 'openai' | 'anthropic' | 'fake';

/** Esquema JSON plano (lo que acepta `parameters` / `input_schema` / `json_schema`). */
export type JsonSchema = Record<string, unknown>;

export interface AiToolCall {
  id: string;
  name: string;
  /** Sin validar: el orquestador lo valida con zod antes de ejecutar la tool. */
  arguments: unknown;
}

export interface AiUserMessage {
  role: 'user';
  content: string;
}

export interface AiAssistantMessage {
  role: 'assistant';
  content: string;
  toolCalls?: AiToolCall[];
  /**
   * Contenido original del proveedor (p. ej. bloques `thinking` de Anthropic). Se reenvía tal cual
   * dentro de las rondas de tools de un mismo turno; no se persiste ni se interpreta fuera del adaptador.
   */
  providerState?: unknown;
}

export interface AiToolResultMessage {
  role: 'tool';
  toolCallId: string;
  content: string;
  isError?: boolean;
}

export type AiMessage = AiUserMessage | AiAssistantMessage | AiToolResultMessage;

export interface AiToolDefinition {
  name: string;
  description: string;
  parameters: JsonSchema;
}

/** `main` para la conversación; `cheap` para títulos y tareas auxiliares. */
export type AiModelTier = 'main' | 'cheap';

export interface AiChatRequest {
  system: string;
  messages: AiMessage[];
  tools?: AiToolDefinition[];
  /** Salida estructurada: el texto final debe ser JSON que cumpla este esquema. */
  responseSchema?: { name: string; schema: JsonSchema };
  maxOutputTokens: number;
  tier?: AiModelTier;
  signal?: AbortSignal;
}

export type AiFinishReason = 'stop' | 'tool_calls' | 'length' | 'content_filter';

export interface AiUsage {
  /** Tokens de entrada totales (incluye los leídos o escritos en caché). */
  inputTokens: number;
  outputTokens: number;
  /** Parte de `inputTokens` servida desde la caché del proveedor (se cobra más barata). */
  cachedInputTokens: number;
}

export interface AiChatResponse {
  text: string;
  /** JSON del texto final cuando se pidió `responseSchema` y el texto es JSON válido. Sin validar. */
  structured?: unknown;
  toolCalls: AiToolCall[];
  finishReason: AiFinishReason;
  usage: AiUsage;
  model: string;
  provider: AiProviderName;
  /** Mensaje a añadir al historial para la siguiente ronda (incluye `providerState`). */
  assistantMessage: AiAssistantMessage;
}

export interface AIProvider {
  readonly name: AiProviderName;
  chat(request: AiChatRequest): Promise<AiChatResponse>;
}

export type AiProviderErrorCode =
  | 'TIMEOUT'
  | 'RATE_LIMITED'
  | 'INVALID_OUTPUT'
  | 'UNAVAILABLE'
  | 'AUTH'
  | 'BAD_REQUEST'
  | 'ABORTED';

/**
 * Error de un proveedor ya traducido. El mensaje original del SDK nunca llega al cliente:
 * queda en `cause` solo para logs.
 */
export class AiProviderError extends Error {
  readonly retryAfterMs: number | undefined;

  constructor(
    readonly code: AiProviderErrorCode,
    readonly provider: AiProviderName,
    options?: { cause?: unknown; retryAfterMs?: number },
  ) {
    super(`Error del proveedor de IA (${provider}): ${code}`, { cause: options?.cause });
    this.name = 'AiProviderError';
    this.retryAfterMs = options?.retryAfterMs;
  }
}
