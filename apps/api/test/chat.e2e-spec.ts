import type { INestApplication } from '@nestjs/common';
import {
  ApiErrorResponseSchema,
  ConversationDetailSchema,
  ConversationSummarySchema,
  ProductSearchQuerySchema,
  type OfferSummary,
  type ProductSearchQuery,
  type SearchResponse,
} from '@asistente-compras/shared';
import type Redis from 'ioredis';
import request from 'supertest';
import type { App } from 'supertest/types';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import { REDIS_CLIENT } from '../src/infrastructure/redis/redis.constants';
import { createDemoAssistant } from '../src/modules/ai-assistant/internal/demo-assistant';
import { AI_PROVIDER } from '../src/modules/ai-providers/ai-providers.constants';
import { FakeAIProvider } from '../src/modules/ai-providers';
import { ProductSearchService } from '../src/modules/product-search/product-search.service';
import { eventsOf, registerUser, sendChat } from './support/chat';
import { createTestApp, resetRedis, resetUserData } from './support/test-app';

const OFFERS: OfferSummary[] = [
  {
    id: 'a1111111-1111-4111-8111-111111111111',
    storeCode: 'demo_pe',
    storeName: 'Tienda DEMO',
    title: 'Ropero 2 puertas corredizas 100 cm',
    brand: 'DEMO',
    price: 549.9,
    originalPrice: 649.9,
    currency: 'PEN',
    url: 'https://demo.invalid/ropero-100',
    imageUrl: null,
    availability: 'in_stock',
    condition: 'new',
    freeShipping: true,
    shippingCost: null,
    attributes: { width_cm: 100, material: 'melamina' },
    isDemo: true,
    productId: null,
    fetchedAt: '2026-12-13T10:00:00.000Z',
  },
  {
    id: 'b2222222-2222-4222-8222-222222222222',
    storeCode: 'demo_pe',
    storeName: 'Tienda DEMO',
    title: 'Armario 3 puertas 118 cm',
    brand: 'DEMO',
    price: 759,
    originalPrice: null,
    currency: 'PEN',
    url: 'https://demo.invalid/armario-118',
    imageUrl: null,
    availability: 'low_stock',
    condition: 'new',
    freeShipping: false,
    shippingCost: 25,
    attributes: { width_cm: 118, material: 'melamina' },
    isDemo: true,
    productId: null,
    fetchedAt: '2026-12-13T10:00:00.000Z',
  },
];

/** Búsqueda falsa: registra las consultas y devuelve dos ofertas fijas. */
class FakeSearch {
  readonly queries: ProductSearchQuery[] = [];
  search(query: ProductSearchQuery): Promise<SearchResponse> {
    this.queries.push(query);
    return Promise.resolve({
      searchId: null,
      query,
      results: OFFERS,
      total: OFFERS.length,
      page: query.page,
      pageSize: query.pageSize,
      hasMore: false,
      storeStatuses: [
        {
          storeCode: 'demo_pe',
          storeName: 'Tienda DEMO',
          status: 'ok',
          resultCount: 2,
          durationMs: 3,
        },
      ],
      fromCache: false,
    });
  }
}

describe('Chat (e2e, PostgreSQL y Redis reales, IA falsa)', () => {
  let app: INestApplication<App>;
  let fake: FakeAIProvider;
  const search = new FakeSearch();
  let token: string;
  let userId: string;

  async function newConversation(): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/api/v1/conversations')
      .set('authorization', `Bearer ${token}`)
      .send({})
      .expect(201);
    return ConversationSummarySchema.parse(res.body).id;
  }

  beforeAll(async () => {
    app = await createTestApp({
      override: (builder) => builder.overrideProvider(ProductSearchService).useValue(search),
    });
    await resetUserData(app);
    const provider = app.get<unknown>(AI_PROVIDER);
    if (!(provider instanceof FakeAIProvider)) throw new Error('Los e2e usan AI_PROVIDER=fake');
    fake = provider;
    ({ token, userId } = await registerUser(app));
  });

  beforeEach(async () => {
    await resetRedis(app);
    search.queries.length = 0;
    fake.reset();
    fake.useHandler(createDemoAssistant());
  });

  afterAll(async () => {
    await resetUserData(app);
    await app.close();
  });

  it('sin sesión el chat responde 401 (D3)', async () => {
    await request(app.getHttpServer()).post('/api/v1/conversations').send({}).expect(401);
    const res = await request(app.getHttpServer())
      .post('/api/v1/conversations/a1111111-1111-4111-8111-111111111111/messages')
      .send({ content: 'hola' })
      .expect(401);
    expect(ApiErrorResponseSchema.parse(res.body).code).toBe('UNAUTHORIZED');
  });

  it('flujo "armario": ≤ 2 preguntas por turno y termina en un ProductSearchQuery válido', async () => {
    const id = await newConversation();

    const first = await sendChat(app, token, id, 'Hola, quiero comprar un armario');
    expect(first.status).toBe(200);
    expect(first.events.map((e) => e.type)).toEqual([
      'accepted',
      'status',
      'criteria',
      'turn',
      'done',
    ]);
    const firstTurn = eventsOf(first.events, 'turn')[0]?.message.turn;
    expect(firstTurn?.questions.length).toBeGreaterThan(0);
    expect(firstTurn?.questions.length).toBeLessThanOrEqual(2);
    expect(firstTurn?.questions[0]?.key).toBe('budget');
    expect(search.queries).toHaveLength(0);

    const second = await sendChat(app, token, id, 'Hasta 800 soles, tengo 1.20 m de ancho');
    expect(eventsOf(second.events, 'status').map((e) => e.stage)).toEqual([
      'thinking',
      'searching',
    ]);
    const results = eventsOf(second.events, 'results')[0];
    expect(results?.offers).toHaveLength(2);

    expect(search.queries).toHaveLength(1);
    const query = ProductSearchQuerySchema.parse(search.queries[0]);
    expect(query).toMatchObject({
      text: 'armario',
      categorySlug: 'muebles/armarios',
      budget: { max: 800, currency: 'PEN' },
      attributes: [{ key: 'width_cm', op: 'lte', value: 120, importance: 'required' }],
    });

    const turn = eventsOf(second.events, 'turn')[0]?.message.turn;
    expect(turn?.highlightedOfferIds).toEqual([OFFERS[0]?.id, OFFERS[1]?.id]);
    expect(turn?.questions.length).toBeLessThanOrEqual(2);
    // El precio citado es el real de la oferta: el guard lo deja pasar.
    expect(eventsOf(second.events, 'turn')[0]?.message.content).toContain('S/ 549.90');

    const detail = ConversationDetailSchema.parse(
      (
        await request(app.getHttpServer())
          .get(`/api/v1/conversations/${id}`)
          .set('authorization', `Bearer ${token}`)
          .expect(200)
      ).body,
    );
    expect(detail.title).toBe('Hola, quiero comprar un armario');
    expect(detail.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(detail.offers.map((o) => o.id).sort()).toEqual(OFFERS.map((o) => o.id).sort());

    const usage = await app.get(PrismaService).aiUsage.count({ where: { conversationId: id } });
    expect(usage).toBeGreaterThanOrEqual(5);
  });

  it('cambiar una preferencia a mitad de la conversación actualiza los criterios', async () => {
    const id = await newConversation();
    await sendChat(app, token, id, 'Busco un ropero de melamina');
    await sendChat(app, token, id, 'Mejor de madera, hasta 900');

    const conversation = await app
      .get(PrismaService)
      .conversation.findUniqueOrThrow({ where: { id } });
    expect(conversation.criteria).toMatchObject({
      categorySlug: 'muebles/armarios',
      budget: { max: 900 },
      attributes: [{ key: 'material', value: 'madera' }],
    });
    expect(search.queries.at(-1)?.attributes).toEqual([
      { key: 'material', op: 'eq', value: 'madera', importance: 'preferred' },
    ]);
  });

  it('el GroundingGuard quita IDs, precios y URLs inventados por el modelo', async () => {
    const id = await newConversation();
    fake.useHandler((req) => {
      const sawResults = req.messages.some((m) => m.role === 'tool');
      if (!sawResults && req.messages.length === 1) {
        return {
          toolCalls: [{ id: 't1', name: 'update_criteria', arguments: { text: 'armario' } }],
        };
      }
      if (req.messages.filter((m) => m.role === 'tool').length === 1) {
        return { toolCalls: [{ id: 't2', name: 'search_products', arguments: {} }] };
      }
      return {
        structured: {
          message:
            'El ropero de 100 cm cuesta S/ 549.90. En otra tienda lo vi a S/ 399. Cómpralo en https://estafa.example/oferta.',
          questions: [],
          highlightedOfferIds: [OFFERS[0]?.id, '99999999-9999-4999-8999-999999999999'],
          comparisonNotes: [],
        },
      };
    });

    const { events } = await sendChat(app, token, id, 'quiero un armario hasta S/ 700');
    const message = eventsOf(events, 'turn')[0]?.message;
    expect(message?.content).toBe('El ropero de 100 cm cuesta S/ 549.90.');
    expect(message?.turn?.highlightedOfferIds).toEqual([OFFERS[0]?.id]);
  });

  it('salida con formato inválido: reintenta una vez pasando el error al modelo', async () => {
    const id = await newConversation();
    fake.useHandler((_req, call) =>
      call === 0
        ? { text: 'Claro, te ayudo con eso' }
        : { structured: { message: 'Listo, ¿qué buscas?', questions: [] } },
    );
    const { events } = await sendChat(app, token, id, 'hola');
    expect(eventsOf(events, 'turn')[0]?.message.content).toBe('Listo, ¿qué buscas?');
    const retry = fake.requests[1]?.messages.at(-1);
    expect(retry?.role).toBe('user');
    expect(retry?.content).toMatch(/no cumple el formato JSON/);
  });

  it('si el modelo sigue sin cumplir el formato, responde un mensaje seguro', async () => {
    const id = await newConversation();
    fake.useHandler(() => ({ text: 'no es json' }));
    const { events } = await sendChat(app, token, id, 'hola');
    expect(eventsOf(events, 'turn')[0]?.message.content).toMatch(/No pude preparar/);
    expect(fake.requests).toHaveLength(2);
  });

  it('corta las tools tras 3 rondas por turno', async () => {
    const id = await newConversation();
    fake.useHandler((_req, call) =>
      call < 10
        ? { toolCalls: [{ id: `c${String(call)}`, name: 'update_criteria', arguments: {} }] }
        : { structured: { message: 'fin' } },
    );
    const { events } = await sendChat(app, token, id, 'hola');
    expect(eventsOf(events, 'turn')[0]?.message.content).toMatch(/No pude preparar/);
    const toolMessages = await app
      .get(PrismaService)
      .message.count({ where: { conversationId: id, role: 'TOOL' } });
    expect(toolMessages).toBe(3);
  });

  it('presupuesto diario agotado: 429 antes de abrir el stream', async () => {
    const id = await newConversation();
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
    await app.get<Redis>(REDIS_CLIENT).set(`ai:budget:${userId}:${day}`, '999999999');
    const res = await sendChat(app, token, id, 'hola');
    expect(res.status).toBe(429);
    expect(ApiErrorResponseSchema.parse(res.body).code).toBe('AI_BUDGET_EXCEEDED');
  });

  it('un turno a la vez por conversación (409)', async () => {
    const id = await newConversation();
    await app.get<Redis>(REDIS_CLIENT).set(`chat:lock:${id}`, 'otro-turno', 'PX', 5000);
    const res = await sendChat(app, token, id, 'hola');
    expect(res.status).toBe(409);
    expect(ApiErrorResponseSchema.parse(res.body).code).toBe('CONVERSATION_BUSY');
  });

  it('un usuario no ve ni escribe en conversaciones ajenas (404)', async () => {
    const id = await newConversation();
    const other = await registerUser(app);
    await request(app.getHttpServer())
      .get(`/api/v1/conversations/${id}`)
      .set('authorization', `Bearer ${other.token}`)
      .expect(404);
    const res = await sendChat(app, other.token, id, 'hola');
    expect(res.status).toBe(404);
  });

  it('editar filtros desde la UI actualiza criterios sin gastar IA', async () => {
    const id = await newConversation();
    const res = await request(app.getHttpServer())
      .patch(`/api/v1/conversations/${id}/criteria`)
      .set('authorization', `Bearer ${token}`)
      .send({ text: 'escritorio', budget: { max: 500 } })
      .expect(200);
    expect(ConversationSummarySchema.parse(res.body).criteria).toEqual({
      text: 'escritorio',
      budget: { max: 500, currency: 'PEN' },
    });
    const prisma = app.get(PrismaService);
    expect(await prisma.aiUsage.count({ where: { conversationId: id } })).toBe(0);
    expect(
      await prisma.message.count({ where: { conversationId: id, toolName: 'criteria_edit' } }),
    ).toBe(1);

    await request(app.getHttpServer())
      .patch(`/api/v1/conversations/${id}/criteria`)
      .set('authorization', `Bearer ${token}`)
      .send({ budget: { min: 900, max: 100 } })
      .expect(400);
  });

  it('archivar saca la conversación de la lista y no deja escribir', async () => {
    const id = await newConversation();
    await request(app.getHttpServer())
      .delete(`/api/v1/conversations/${id}`)
      .set('authorization', `Bearer ${token}`)
      .expect(204);
    const list = await request(app.getHttpServer())
      .get('/api/v1/conversations')
      .set('authorization', `Bearer ${token}`)
      .expect(200);
    expect((list.body as { id: string }[]).some((c) => c.id === id)).toBe(false);
    const res = await sendChat(app, token, id, 'hola');
    expect(res.status).toBe(409);
  });
});
