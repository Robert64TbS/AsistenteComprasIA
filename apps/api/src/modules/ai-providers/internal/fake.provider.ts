import type {
  AIProvider,
  AiAssistantMessage,
  AiChatRequest,
  AiChatResponse,
  AiToolCall,
} from '../domain/ai-provider';

/** Lo que devuelve un guion del proveedor falso en cada llamada. */
export interface FakeAiReply {
  text?: string;
  structured?: unknown;
  toolCalls?: AiToolCall[];
  finishReason?: AiChatResponse['finishReason'];
}

export type FakeAiHandler = (
  request: AiChatRequest,
  callIndex: number,
) => FakeAiReply | Promise<FakeAiReply>;

const DEFAULT_HANDLER: FakeAiHandler = () => ({
  text: 'Modo demo: no hay un proveedor de IA configurado.',
});

/**
 * Proveedor determinista, sin red. Lo usan los tests y el modo demo (`AI_PROVIDER=fake`).
 * El comportamiento se define con un guion (`useHandler`); los tokens se estiman por longitud.
 */
export class FakeAIProvider implements AIProvider {
  readonly name = 'fake' as const;
  readonly requests: AiChatRequest[] = [];
  private handler: FakeAiHandler = DEFAULT_HANDLER;

  useHandler(handler: FakeAiHandler): void {
    this.handler = handler;
  }

  reset(): void {
    this.requests.length = 0;
    this.handler = DEFAULT_HANDLER;
  }

  async chat(request: AiChatRequest): Promise<AiChatResponse> {
    this.requests.push(request);
    const reply = await this.handler(request, this.requests.length - 1);
    const toolCalls = reply.toolCalls ?? [];
    const text =
      reply.text ?? (reply.structured === undefined ? '' : JSON.stringify(reply.structured));
    const assistantMessage: AiAssistantMessage = {
      role: 'assistant',
      content: text,
      ...(toolCalls.length ? { toolCalls } : {}),
    };
    const inputChars =
      request.system.length +
      request.messages.reduce((sum, message) => sum + message.content.length, 0);
    return {
      text,
      ...(reply.structured === undefined ? {} : { structured: reply.structured }),
      toolCalls,
      finishReason: reply.finishReason ?? (toolCalls.length ? 'tool_calls' : 'stop'),
      usage: {
        inputTokens: Math.ceil(inputChars / 4),
        outputTokens: Math.ceil(text.length / 4),
        cachedInputTokens: 0,
      },
      model: 'fake',
      provider: this.name,
      assistantMessage,
    };
  }
}
