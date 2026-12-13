import type { INestApplication } from '@nestjs/common';
import {
  AuthResponseSchema,
  ChatStreamEventSchema,
  type ChatStreamEvent,
} from '@asistente-compras/shared';
import request from 'supertest';
import type { App } from 'supertest/types';

let userCounter = 0;

/** Registra un usuario nuevo y devuelve su access token. */
export async function registerUser(
  app: INestApplication<App>,
): Promise<{ token: string; userId: string }> {
  userCounter++;
  const res = await request(app.getHttpServer())
    .post('/api/v1/auth/register')
    .send({
      email: `chat${String(userCounter)}-${String(Date.now())}@correo.pe`,
      password: 'contraseña-segura',
    })
    .expect(201);
  const body = AuthResponseSchema.parse(res.body);
  return { token: body.accessToken, userId: body.user.id };
}

/** Parsea un cuerpo `text/event-stream` en eventos del chat (valida cada uno con zod). */
export function parseSse(body: string): ChatStreamEvent[] {
  return body
    .split('\n\n')
    .map((block) =>
      block
        .split('\n')
        .filter((line) => line.startsWith('data: '))
        .map((line) => line.slice('data: '.length))
        .join('\n'),
    )
    .filter(Boolean)
    .map((data) => ChatStreamEventSchema.parse(JSON.parse(data)));
}

/** Manda un mensaje al chat y devuelve los eventos SSE. */
export async function sendChat(
  app: INestApplication<App>,
  token: string,
  conversationId: string,
  content: string,
): Promise<{ status: number; events: ChatStreamEvent[]; body: unknown }> {
  const res = await request(app.getHttpServer())
    .post(`/api/v1/conversations/${conversationId}/messages`)
    .set('authorization', `Bearer ${token}`)
    .send({ content })
    .buffer(true)
    .parse((response, callback) => {
      let data = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => (data += chunk));
      response.on('end', () => {
        callback(null, data);
      });
    });
  const text = String(res.body);
  if (res.status !== 200) {
    return { status: res.status, events: [], body: JSON.parse(text) as unknown };
  }
  return { status: res.status, events: parseSse(text), body: text };
}

export function eventsOf<T extends ChatStreamEvent['type']>(
  events: ChatStreamEvent[],
  type: T,
): Extract<ChatStreamEvent, { type: T }>[] {
  return events.filter(
    (event): event is Extract<ChatStreamEvent, { type: T }> => event.type === type,
  );
}
