import {
  ConversationDetailSchema,
  ConversationSummarySchema,
  type ChatStreamEvent,
  type SearchCriteriaPatch,
} from '@asistente-compras/shared';
import { z } from 'zod';
import { apiFetch, apiJson } from '@/lib/api/client';
import { SseParser } from '@/lib/api/sse';

export const listConversations = () =>
  apiJson('/conversations', z.array(ConversationSummarySchema));

export const getConversation = (id: string) =>
  apiJson(`/conversations/${id}`, ConversationDetailSchema);

export const createConversation = () =>
  apiJson('/conversations', ConversationSummarySchema, { method: 'POST', json: {} });

export const patchCriteria = (id: string, patch: SearchCriteriaPatch) =>
  apiJson(`/conversations/${id}/criteria`, ConversationSummarySchema, {
    method: 'PATCH',
    json: patch,
  });

export const archiveConversation = async (id: string) => {
  await apiFetch(`/conversations/${id}`, { method: 'DELETE' });
};

/**
 * Manda un mensaje y va entregando los eventos SSE. Se usa `fetch` + `ReadableStream` (y no
 * `EventSource`) porque hace falta POST con cuerpo y la cabecera de autorización.
 */
export async function streamMessage(
  id: string,
  content: string,
  onEvent: (event: ChatStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await apiFetch(`/conversations/${id}/messages`, {
    method: 'POST',
    json: { content },
    headers: { accept: 'text/event-stream' },
    ...(signal ? { signal } : {}),
  });
  if (!response.body) throw new Error('La respuesta no trae contenido');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const parser = new SseParser();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    for (const event of parser.push(value)) onEvent(event);
  }
}
