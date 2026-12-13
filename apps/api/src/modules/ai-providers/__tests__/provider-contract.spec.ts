import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
  AiProviderError,
  type AIProvider,
  type AiChatRequest,
  type AiMessage,
} from '../domain/ai-provider';
import { AnthropicProvider } from '../internal/anthropic.provider';
import { toProviderJsonSchema } from '../internal/json-schema';
import { OpenAIProvider } from '../internal/openai.provider';

/**
 * Suite de contrato común a ambos adaptadores (ROADMAP Fase 3). Cada caso usa respuestas
 * grabadas con el formato de la API real y un `fetch` falso: se prueba el SDK de verdad
 * (serialización y parseo), sin red ni claves.
 */

/** Elemento `index` de la lista; falla el test si no existe. */
function nth<T>(list: readonly T[], index: number): T {
  const item = list[index];
  if (item === undefined) throw new Error(`No existe el elemento ${index}`);
  return item;
}

type Recorded = { url: string; body: Record<string, unknown> };

function fixture(provider: string, name: string): unknown {
  return JSON.parse(readFileSync(join(__dirname, 'fixtures', provider, `${name}.json`), 'utf8'));
}

function fakeFetch(
  responder: () => Response | Promise<Response>,
  recorded: Recorded[],
): typeof fetch {
  return async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const raw = init?.body;
    recorded.push({
      url,
      body: typeof raw === 'string' ? (JSON.parse(raw) as Record<string, unknown>) : {},
    });
    return responder();
  };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

interface Adapter {
  name: 'anthropic' | 'openai';
  create(fetchImpl: typeof fetch, timeoutMs?: number): AIProvider;
  /** Lee los mensajes enviados (sin el system prompt) del cuerpo grabado. */
  sentMessages(body: Record<string, unknown>): unknown[];
  sentSystem(body: Record<string, unknown>): string;
  sentToolNames(body: Record<string, unknown>): string[];
  sentResponseSchema(body: Record<string, unknown>): unknown;
  errorBody: unknown;
}

const adapters: Adapter[] = [
  {
    name: 'anthropic',
    create: (fetchImpl, timeoutMs = 5000) =>
      new AnthropicProvider({
        apiKey: 'test-key',
        model: 'claude-test-model',
        cheapModel: 'claude-test-cheap',
        timeoutMs,
        maxRetries: 0,
        fetch: fetchImpl,
      }),
    sentMessages: (body) => body['messages'] as unknown[],
    sentSystem: (body) => (body['system'] as { text: string }[])[0]?.text ?? '',
    sentToolNames: (body) => ((body['tools'] ?? []) as { name: string }[]).map((tool) => tool.name),
    sentResponseSchema: (body) =>
      (body['output_config'] as { format?: { schema: unknown } } | undefined)?.format?.schema,
    errorBody: { type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } },
  },
  {
    name: 'openai',
    create: (fetchImpl, timeoutMs = 5000) =>
      new OpenAIProvider({
        apiKey: 'test-key',
        model: 'gpt-test-model',
        cheapModel: 'gpt-test-cheap',
        timeoutMs,
        maxRetries: 0,
        fetch: fetchImpl,
      }),
    sentMessages: (body) => (body['messages'] as unknown[]).slice(1),
    sentSystem: (body) => (body['messages'] as { content: string }[])[0]?.content ?? '',
    sentToolNames: (body) =>
      ((body['tools'] ?? []) as { function: { name: string } }[]).map((tool) => tool.function.name),
    sentResponseSchema: (body) =>
      (body['response_format'] as { json_schema?: { schema: unknown } } | undefined)?.json_schema
        ?.schema,
    errorBody: { error: { message: 'slow down', type: 'rate_limit_error' } },
  },
];

const SearchArgs = z.object({
  text: z.string().min(2),
  budget: z.object({ max: z.number() }).optional(),
});
const TurnSchema = z.object({
  message: z.string().max(1200),
  highlightedOfferIds: z.array(z.string()),
});

const baseRequest: AiChatRequest = {
  system: 'Eres un asistente de compras.',
  messages: [{ role: 'user', content: 'Busco un armario' }],
  maxOutputTokens: 1024,
};

describe.each(adapters)('Contrato AIProvider: $name', (adapter) => {
  it('chat de texto: mapea texto, motivo de fin y uso de tokens', async () => {
    const recorded: Recorded[] = [];
    const provider = adapter.create(fakeFetch(() => json(fixture(adapter.name, 'text')), recorded));

    const response = await provider.chat(baseRequest);

    expect(response.text).toBe('Hola, ¿qué estás buscando?');
    expect(response.finishReason).toBe('stop');
    expect(response.toolCalls).toEqual([]);
    // Anthropic informa la caché aparte (120 + 80); OpenAI la incluye en prompt_tokens (120).
    expect(response.usage).toEqual({
      inputTokens: adapter.name === 'anthropic' ? 200 : 120,
      outputTokens: 15,
      cachedInputTokens: 80,
    });
    expect(response.provider).toBe(adapter.name);
    expect(adapter.sentSystem(nth(recorded, 0).body)).toBe('Eres un asistente de compras.');
    expect(nth(recorded, 0).body['model']).toBe(
      adapter.name === 'anthropic' ? 'claude-test-model' : 'gpt-test-model',
    );
  });

  it('usa el modelo barato con tier "cheap"', async () => {
    const recorded: Recorded[] = [];
    const provider = adapter.create(fakeFetch(() => json(fixture(adapter.name, 'text')), recorded));
    await provider.chat({ ...baseRequest, tier: 'cheap' });
    expect(nth(recorded, 0).body['model']).toBe(
      adapter.name === 'anthropic' ? 'claude-test-cheap' : 'gpt-test-cheap',
    );
  });

  it('tool call: envía las tools y devuelve argumentos parseados', async () => {
    const recorded: Recorded[] = [];
    const provider = adapter.create(
      fakeFetch(() => json(fixture(adapter.name, 'tool-call')), recorded),
    );

    const response = await provider.chat({
      ...baseRequest,
      tools: [
        {
          name: 'search_products',
          description: 'Busca productos',
          parameters: toProviderJsonSchema(SearchArgs),
        },
      ],
    });

    expect(adapter.sentToolNames(nth(recorded, 0).body)).toEqual(['search_products']);
    expect(response.finishReason).toBe('tool_calls');
    expect(response.toolCalls).toHaveLength(1);
    expect(nth(response.toolCalls, 0).name).toBe('search_products');
    expect(SearchArgs.parse(nth(response.toolCalls, 0).arguments)).toEqual({
      text: 'armario melamina',
      budget: { max: 600 },
    });
    expect(response.assistantMessage.toolCalls).toEqual(response.toolCalls);
  });

  it('salida estructurada: envía el esquema y parsea el JSON final', async () => {
    const recorded: Recorded[] = [];
    const provider = adapter.create(
      fakeFetch(() => json(fixture(adapter.name, 'structured')), recorded),
    );

    const schema = toProviderJsonSchema(TurnSchema);
    const response = await provider.chat({
      ...baseRequest,
      responseSchema: { name: 'assistant_turn', schema },
    });

    expect(adapter.sentResponseSchema(nth(recorded, 0).body)).toEqual(schema);
    expect(TurnSchema.parse(response.structured)).toEqual({
      message: 'Te muestro 2 opciones.',
      highlightedOfferIds: [],
    });
  });

  it('serializa el historial con tool calls y tool results', async () => {
    const recorded: Recorded[] = [];
    const provider = adapter.create(fakeFetch(() => json(fixture(adapter.name, 'text')), recorded));
    const messages: AiMessage[] = [
      { role: 'user', content: 'Busco un armario' },
      {
        role: 'assistant',
        content: '',
        toolCalls: [
          { id: 'call_a', name: 'search_products', arguments: { text: 'armario' } },
          { id: 'call_b', name: 'update_criteria', arguments: { budget: { max: 600 } } },
        ],
      },
      { role: 'tool', toolCallId: 'call_a', content: '{"offers":[]}' },
      { role: 'tool', toolCallId: 'call_b', content: 'argumentos inválidos', isError: true },
    ];

    await provider.chat({ ...baseRequest, messages });
    const sent = adapter.sentMessages(nth(recorded, 0).body);

    if (adapter.name === 'anthropic') {
      // Los dos tool results van juntos en un único mensaje user.
      expect(sent).toHaveLength(3);
      expect(sent[2]).toEqual({
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'call_a', content: '{"offers":[]}' },
          {
            type: 'tool_result',
            tool_use_id: 'call_b',
            content: 'argumentos inválidos',
            is_error: true,
          },
        ],
      });
    } else {
      expect(sent).toHaveLength(4);
      expect(sent[1]).toMatchObject({
        role: 'assistant',
        tool_calls: [
          {
            id: 'call_a',
            type: 'function',
            function: { name: 'search_products', arguments: '{"text":"armario"}' },
          },
          { id: 'call_b', type: 'function' },
        ],
      });
      expect(sent[3]).toEqual({
        role: 'tool',
        tool_call_id: 'call_b',
        content: 'argumentos inválidos',
      });
    }
  });

  it('rechazo del proveedor → finishReason content_filter', async () => {
    const provider = adapter.create(fakeFetch(() => json(fixture(adapter.name, 'refusal')), []));
    const response = await provider.chat(baseRequest);
    expect(response.finishReason).toBe('content_filter');
  });

  it.each([
    [429, 'RATE_LIMITED'],
    [401, 'AUTH'],
    [500, 'UNAVAILABLE'],
    [400, 'BAD_REQUEST'],
  ] as const)('HTTP %i → AiProviderError %s', async (status, code) => {
    const provider = adapter.create(
      fakeFetch(() => json(adapter.errorBody, status, { 'retry-after': '2' }), []),
    );
    const error = await provider.chat(baseRequest).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AiProviderError);
    expect((error as AiProviderError).code).toBe(code);
    if (code === 'RATE_LIMITED') expect((error as AiProviderError).retryAfterMs).toBe(2000);
    // Nunca se expone el mensaje del proveedor.
    expect((error as AiProviderError).message).not.toContain('slow down');
  });

  it('timeout → AiProviderError TIMEOUT', async () => {
    const hanging: typeof fetch = (_input: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          // Error con name AbortError: el DOMException de otro "realm" (jest) no lo reconoce el SDK.
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        });
      });
    const provider = adapter.create(hanging, 50);
    const error = await provider.chat(baseRequest).catch((caught: unknown) => caught);
    expect((error as AiProviderError).code).toBe('TIMEOUT');
  });
});

describe('AnthropicProvider: bloques thinking', () => {
  it('reenvía el contenido original (con thinking) en la siguiente ronda del turno', async () => {
    const recorded: Recorded[] = [];
    let call = 0;
    const provider = nth(adapters, 0).create(
      fakeFetch(() => json(fixture('anthropic', call++ === 0 ? 'tool-call' : 'text')), recorded),
    );
    const first = await provider.chat(baseRequest);
    await provider.chat({
      ...baseRequest,
      messages: [
        ...baseRequest.messages,
        first.assistantMessage,
        { role: 'tool', toolCallId: 'toolu_01', content: '{"offers":[]}' },
      ],
    });
    const sent = nth(recorded, 1).body['messages'] as {
      role: string;
      content: { type: string }[];
    }[];
    expect(nth(sent, 1).content.map((block) => block.type)).toEqual([
      'thinking',
      'text',
      'tool_use',
    ]);
  });
});
