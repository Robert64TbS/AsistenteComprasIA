import Anthropic from '@anthropic-ai/sdk';
import type {
  ContentBlockParam,
  MessageCreateParamsNonStreaming,
  MessageParam,
  Tool,
} from '@anthropic-ai/sdk/resources/messages/messages';
import type {
  AIProvider,
  AiChatRequest,
  AiChatResponse,
  AiFinishReason,
  AiMessage,
  AiToolCall,
} from '../domain/ai-provider';
import { mapSdkError, parseJsonOrUndefined } from './sdk-errors';

export interface AnthropicProviderOptions {
  apiKey: string;
  model: string;
  cheapModel?: string | undefined;
  timeoutMs: number;
  /** `output_config.effort`. Sin valor se usa el del modelo. */
  effort?: 'low' | 'medium' | 'high' | undefined;
  /** Reintentos del SDK (1 por defecto, AI_ARCHITECTURE.md §8). */
  maxRetries?: number;
  /** Solo para tests: sustituye el `fetch` del SDK por respuestas grabadas. */
  fetch?: typeof fetch;
}

const SDK_ERRORS = {
  APIError: Anthropic.APIError,
  APIUserAbortError: Anthropic.APIUserAbortError,
  APIConnectionTimeoutError: Anthropic.APIConnectionTimeoutError,
  APIConnectionError: Anthropic.APIConnectionError,
};

/**
 * Adaptador de la Messages API de Anthropic.
 *
 * - El system prompt va en `system`, no como mensaje.
 * - Los tool results de una misma ronda van juntos en un único mensaje `user` (bloques `tool_result`).
 * - La respuesta original (incluidos los bloques `thinking`) se guarda en `providerState` y se
 *   reenvía sin cambios en las rondas siguientes del mismo turno. Entre turnos se reconstruye el
 *   historial solo con texto: quitar todos los bloques `thinking` anteriores es válido para la API.
 * - System prompt y tools llevan `cache_control` para aprovechar la caché de prompts.
 */
export class AnthropicProvider implements AIProvider {
  readonly name = 'anthropic' as const;
  private readonly client: Anthropic;

  constructor(private readonly options: AnthropicProviderOptions) {
    this.client = new Anthropic({
      apiKey: options.apiKey,
      timeout: options.timeoutMs,
      // Un reintento con backoff (respeta Retry-After); AI_ARCHITECTURE.md §8.
      maxRetries: options.maxRetries ?? 1,
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });
  }

  async chat(request: AiChatRequest): Promise<AiChatResponse> {
    const model =
      request.tier === 'cheap'
        ? (this.options.cheapModel ?? this.options.model)
        : this.options.model;
    const params = this.buildParams(model, request);
    try {
      const response = await this.client.messages.create(
        params,
        request.signal ? { signal: request.signal } : undefined,
      );
      let text = '';
      const toolCalls: AiToolCall[] = [];
      for (const block of response.content) {
        if (block.type === 'text') text += block.text;
        else if (block.type === 'tool_use') {
          toolCalls.push({ id: block.id, name: block.name, arguments: block.input });
        }
      }
      const usage = response.usage;
      const cacheRead = usage.cache_read_input_tokens ?? 0;
      const cacheWrite = usage.cache_creation_input_tokens ?? 0;
      const structured = request.responseSchema ? parseJsonOrUndefined(text) : undefined;
      return {
        text,
        ...(structured === undefined ? {} : { structured }),
        toolCalls,
        finishReason: mapStopReason(response.stop_reason),
        usage: {
          inputTokens: usage.input_tokens + cacheRead + cacheWrite,
          outputTokens: usage.output_tokens,
          cachedInputTokens: cacheRead,
        },
        model: response.model,
        provider: this.name,
        assistantMessage: {
          role: 'assistant',
          content: text,
          ...(toolCalls.length ? { toolCalls } : {}),
          providerState: response.content,
        },
      };
    } catch (error) {
      throw mapSdkError(error, this.name, SDK_ERRORS);
    }
  }

  private buildParams(model: string, request: AiChatRequest): MessageCreateParamsNonStreaming {
    const tools: Tool[] | undefined = request.tools?.map((tool, index, all) => ({
      name: tool.name,
      description: tool.description,
      input_schema: { ...tool.parameters, type: 'object' },
      ...(index === all.length - 1 ? { cache_control: { type: 'ephemeral' as const } } : {}),
    }));
    const outputConfig = {
      ...(this.options.effort ? { effort: this.options.effort } : {}),
      ...(request.responseSchema
        ? { format: { type: 'json_schema' as const, schema: request.responseSchema.schema } }
        : {}),
    };
    return {
      model,
      max_tokens: request.maxOutputTokens,
      system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }],
      messages: toAnthropicMessages(request.messages),
      ...(tools?.length ? { tools } : {}),
      ...(Object.keys(outputConfig).length ? { output_config: outputConfig } : {}),
    };
  }
}

function mapStopReason(reason: string | null): AiFinishReason {
  switch (reason) {
    case 'tool_use':
      return 'tool_calls';
    case 'max_tokens':
    case 'model_context_window_exceeded':
      return 'length';
    case 'refusal':
      return 'content_filter';
    default:
      return 'stop';
  }
}

/** Convierte el historial neutro al formato de Anthropic, agrupando tool results consecutivos. */
export function toAnthropicMessages(messages: AiMessage[]): MessageParam[] {
  const out: MessageParam[] = [];
  const pushUserBlocks = (blocks: ContentBlockParam[]) => {
    const last = out.at(-1);
    if (last?.role === 'user' && Array.isArray(last.content)) {
      last.content.push(...blocks);
    } else {
      out.push({ role: 'user', content: blocks });
    }
  };

  for (const message of messages) {
    if (message.role === 'user') {
      pushUserBlocks([{ type: 'text', text: message.content }]);
    } else if (message.role === 'tool') {
      pushUserBlocks([
        {
          type: 'tool_result',
          tool_use_id: message.toolCallId,
          content: message.content,
          ...(message.isError ? { is_error: true } : {}),
        },
      ]);
    } else if (Array.isArray(message.providerState)) {
      out.push({ role: 'assistant', content: message.providerState as ContentBlockParam[] });
    } else {
      const blocks: ContentBlockParam[] = [];
      if (message.content) blocks.push({ type: 'text', text: message.content });
      for (const call of message.toolCalls ?? []) {
        blocks.push({ type: 'tool_use', id: call.id, name: call.name, input: call.arguments });
      }
      if (blocks.length) out.push({ role: 'assistant', content: blocks });
    }
  }
  return out;
}
