import type { INestApplication } from '@nestjs/common';
import {
  ApiErrorResponseSchema,
  ComparisonSchema,
  SearchResponseSchema,
  type OfferSummary,
} from '@asistente-compras/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { createDemoAssistant } from '../src/modules/ai-assistant/internal/demo-assistant';
import { AI_PROVIDER } from '../src/modules/ai-providers/ai-providers.constants';
import { FakeAIProvider } from '../src/modules/ai-providers';
import { eventsOf, registerUser, sendChat } from './support/chat';
import { createTestApp, resetRedis, resetUserData } from './support/test-app';

describe('Comparador (Fase 8, tienda DEMO real)', () => {
  let app: INestApplication<App>;
  let offers: OfferSummary[];

  beforeAll(async () => {
    app = await createTestApp();
    await resetUserData(app);
    await resetRedis(app);
    const provider = app.get<unknown>(AI_PROVIDER);
    if (!(provider instanceof FakeAIProvider)) throw new Error('Los e2e usan AI_PROVIDER=fake');
    provider.reset();
    provider.useHandler(createDemoAssistant());
    const res = await request(app.getHttpServer())
      .post('/api/v1/search')
      .send({ text: 'armario', categorySlug: 'muebles/armarios', pageSize: 10 })
      .expect(200);
    offers = SearchResponseSchema.parse(res.body).results;
    expect(offers.length).toBeGreaterThanOrEqual(3);
  });

  afterAll(async () => {
    await resetUserData(app);
    await app.close();
  });

  it('POST /compare es público y cada celda dice tienda y fecha', async () => {
    const ids = offers.slice(0, 3).map((offer) => offer.id);
    const res = await request(app.getHttpServer())
      .post('/api/v1/compare')
      .send({ offerIds: ids })
      .expect(200);
    const comparison = ComparisonSchema.parse(res.body);
    expect(comparison.offers.map((offer) => offer.id)).toEqual(ids);
    expect(comparison.bestOfferId).not.toBeNull();
    for (const row of comparison.rows) {
      expect(row.cells).toHaveLength(3);
      for (const cell of row.cells) {
        expect(cell.storeName).toBe('Tienda DEMO');
        expect(Date.parse(cell.fetchedAt)).not.toBeNaN();
      }
    }
    expect(comparison.rules.length).toBeGreaterThan(0);
  });

  it('la mejor opción es la misma en cada llamada y no depende del orden', async () => {
    const ids = offers.slice(0, 3).map((offer) => offer.id);
    const compare = async (offerIds: string[]) =>
      ComparisonSchema.parse(
        (
          await request(app.getHttpServer())
            .post('/api/v1/compare')
            .send({ offerIds, preferences: { budget: { max: 2000 } } })
            .expect(200)
        ).body,
      );
    const first = await compare(ids);
    const reversed = await compare([...ids].reverse());
    expect(reversed.bestOfferId).toBe(first.bestOfferId);
    expect(reversed.ranking.map((entry) => entry.offerId)).toEqual(
      first.ranking.map((entry) => entry.offerId),
    );
  });

  it('valida la entrada: mínimo 2, sin repetidas, y 404 si una oferta no existe', async () => {
    const [one] = offers;
    const server = app.getHttpServer();
    await request(server)
      .post('/api/v1/compare')
      .send({ offerIds: [one?.id] })
      .expect(400);
    await request(server)
      .post('/api/v1/compare')
      .send({ offerIds: [one?.id, one?.id] })
      .expect(400);
    const missing = await request(server)
      .post('/api/v1/compare')
      .send({ offerIds: [one?.id, 'f0000000-0000-4000-8000-000000000000'] })
      .expect(404);
    expect(ApiErrorResponseSchema.parse(missing.body).code).toBe('OFFER_NOT_FOUND');
  });

  it('en el chat, "compáralas" llama a compare_offers y emite la tabla', async () => {
    const { token } = await registerUser(app);
    const created = await request(app.getHttpServer())
      .post('/api/v1/conversations')
      .set('authorization', `Bearer ${token}`)
      .send({})
      .expect(201);
    const id = (created.body as { id: string }).id;

    await sendChat(app, token, id, 'Quiero un armario de hasta 1500 soles, 1.50 m de ancho');
    const turn = await sendChat(app, token, id, 'Compáralas');
    expect(turn.status).toBe(200);
    const comparison = eventsOf(turn.events, 'comparison')[0]?.comparison;
    expect(comparison?.offers.length).toBeGreaterThanOrEqual(2);
    expect(comparison?.preferences.budget?.max).toBe(1500);

    const final = eventsOf(turn.events, 'turn')[0]?.message;
    expect(final?.content).toContain('mejor');
    expect(final?.turn?.highlightedOfferIds).toContain(comparison?.bestOfferId);
    expect(final?.turn?.comparisonNotes.length).toBeGreaterThan(0);
  });
});
