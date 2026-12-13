import OpenAI from 'openai';
import type {
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from 'openai/resources/chat/completions/completions';
import type {
  AIProvider,
  AiChatRequest,
  AiChatResponse,
  AiFinishReason,
  AiMessage,
  AiToolCall,
} from '../domain/ai-provider';
import { mapSdkError, parseJsonOrUndefined } from './sdk-errors';

export interface OpenAIProviderOptions {
  apiKey: string;
  model: string;
  cheapModel?: string | undefined;
  timeoutMs: number;
  /** `reasoning_effort` para modelos de razonamiento. Sin valor se usa el del modelo. */
  effort?: 'low' | 'medium' | 'high' | undefined;
  /** Reintentos del SDK (1 por defecto, AI_ARCHITECTURE.md §8). */
  maxRetries?: number;
  /** Solo para tests: sustituye el `fetch` del SDK por respuestas grabadas. */
  fetch?: typeof fetch;
}

const SDK_ERRORS = {
  APIError: OpenAI.APIError,
  APIUserAbortError: OpenAI.APIUserAbortError,
  APIConnectionTimeoutError: OpenAI.APIConnectionTimeoutError,
  APIConnectionError: OpenAI.APIConnectionError,
};

/**
 * Adaptador de Chat Completions de OpenAI.
 *
 * - El system prompt va como mensaje `developer` (el rol que usan los modelos actuales).
 * - Tool calls en `tool_calls` del mensaje assistant; resultados como mensajes `role: tool`.
 * - Salida estructurada con `response_format: json_schema` en modo no estricto (el modo estricto
 *   exige que todos los campos sean obligatorios); la validación real la hace zod.
 */
export class OpenAIProvider implements AIProvider {
  readonly name = 'openai' as const;
  private readonly client: OpenAI;

  constructor(private readonly options: OpenAIProviderOptions) {
    this.client = new OpenAI({
      apiKey: options.apiKey,
      timeout: options.timeoutMs,
      maxRetries: options.maxRetries ?? 1,
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });
  }

  async chat(request: AiChatRequest): Promise<AiChatResponse> {
    const model =
      request.tier === 'cheap'
        ? (this.options.cheapModel ?? this.options.model)
        : this.options.model;
    try {
      const completion = await this.client.chat.completions.create(
        this.buildParams(model, request),
        request.signal ? { signal: request.signal } : undefined,
      );
      const choice = completion.choices[0];
      const message = choice?.message;
      const text = message?.content ?? '';
      const toolCalls: AiToolCall[] = [];
      for (const call of message?.tool_calls ?? []) {
        if (call.type !== 'function') continue;
        toolCalls.push({
          id: call.id,
          name: call.function.name,
          // JSON inválido se deja como texto: zod lo rechazará y el modelo recibirá el error.
          arguments: parseJsonOrUndefined(call.function.arguments) ?? call.function.arguments,
        });
      }
      const structured = request.responseSchema ? parseJsonOrUndefined(text) : undefined;
      const usage = completion.usage;
      return {
        text,
        ...(structured === undefined ? {} : { structured }),
        toolCalls,
        finishReason: message?.refusal ? 'content_filter' : mapFinishReason(choice?.finish_reason),
        usage: {
          inputTokens: usage?.prompt_tokens ?? 0,
          outputTokens: usage?.completion_tokens ?? 0,
          cachedInputTokens: usage?.prompt_tokens_details?.cached_tokens ?? 0,
        },
        model: completion.model,
        provider: this.name,
        assistantMessage: {
          role: 'assistant',
          content: text,
          ...(toolCalls.length ? { toolCalls } : {}),
        },
      };
    } catch (error) {
      throw mapSdkError(error, this.name, SDK_ERRORS);
    }
  }

  private buildParams(
    model: string,
    request: AiChatRequest,
  ): ChatCompletionCreateParamsNonStreaming {
    const tools: ChatCompletionTool[] | undefined = request.tools?.map((tool) => ({
      type: 'function',
      function: { name: tool.name, description: tool.description, parameters: tool.parameters },
    }));
    return {
      model,
      max_completion_tokens: request.maxOutputTokens,
      messages: [
        { role: 'developer', content: request.system },
        ...toOpenAIMessages(request.messages),
      ],
      ...(tools?.length ? { tools } : {}),
      ...(this.options.effort ? { reasoning_effort: this.options.effort } : {}),
      ...(request.responseSchema
        ? {
            response_format: {
              type: 'json_schema',
              json_schema: {
                name: request.responseSchema.name,
                schema: request.responseSchema.schema,
                strict: false,
              },
            },
          }
        : {}),
    };
  }
}

function mapFinishReason(reason: string | undefined): AiFinishReason {
  switch (reason) {
    case 'tool_calls':
    case 'function_call':
      return 'tool_calls';
    case 'length':
      return 'length';
    case 'content_filter':
      return 'content_filter';
    default:
      return 'stop';
  }
}

export function toOpenAIMessages(messages: AiMessage[]): ChatCompletionMessageParam[] {
  return messages.map((message): ChatCompletionMessageParam => {
    if (message.role === 'user') return { role: 'user', content: message.content };
    if (message.role === 'tool') {
      return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
    }
    return {
      role: 'assistant',
      content: message.content || null,
      ...(message.toolCalls?.length
        ? {
            tool_calls: message.toolCalls.map((call) => ({
              id: call.id,
              type: 'function' as const,
              function: {
                name: call.name,
                arguments:
                  typeof call.arguments === 'string'
                    ? call.arguments
                    : JSON.stringify(call.arguments),
              },
            })),
          }
        : {}),
    };
  });
}
