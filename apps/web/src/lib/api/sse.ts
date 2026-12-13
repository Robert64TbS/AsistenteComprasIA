import { ChatStreamEventSchema, type ChatStreamEvent } from '@asistente-compras/shared';

/**
 * Lee `text/event-stream` por partes: los eventos pueden llegar cortados entre dos chunks.
 * Los que no pasan el esquema se ignoran (la UI nunca pinta datos sin validar).
 */
export class SseParser {
  private buffer = '';

  push(chunk: string): ChatStreamEvent[] {
    this.buffer += chunk.replace(/\r\n/g, '\n');
    const events: ChatStreamEvent[] = [];
    let index = this.buffer.indexOf('\n\n');
    while (index >= 0) {
      const block = this.buffer.slice(0, index);
      this.buffer = this.buffer.slice(index + 2);
      const data = block
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n');
      if (data) {
        try {
          const parsed = ChatStreamEventSchema.safeParse(JSON.parse(data));
          if (parsed.success) events.push(parsed.data);
        } catch {
          // JSON roto: se descarta el bloque.
        }
      }
      index = this.buffer.indexOf('\n\n');
    }
    return events;
  }
}
