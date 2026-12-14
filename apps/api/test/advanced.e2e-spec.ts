import type { INestApplication } from '@nestjs/common';
import {
  GenerateSuggestionsResultSchema,
  MatchSuggestionSchema,
  NotificationListSchema,
  PriceAlertSchema,
  PriceHistorySchema,
  RecommendationSchema,
  SearchResponseSchema,
} from '@asistente-compras/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { z } from 'zod';
import { AccessTokenService } from '../src/infrastructure/auth/access-token.service';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import { AlertsRefreshService } from '../src/modules/alerts/alerts-refresh.service';
import { type FakeAIProvider } from '../src/modules/ai-providers';
import { AI_PROVIDER } from '../src/modules/ai-providers/ai-providers.constants';
import { DEMO_STORE_CODE, StoreProviderRegistry } from '../src/modules/integrations';
import { ProductCatalogService } from '../src/modules/product-catalog';
import { registerUser } from './support/chat';
import { createTestApp, resetRedis, resetUserData } from './support/test-app';

const TEST_STORE = 'fase11_test';
const auth = (token: string) => ({ authorization: `Bearer ${token}` });

async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  for (let i = 0; i < 40; i++) {
    const value = await read();
    if (done(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return read();
}

describe('Funciones avanzadas (Fase 11)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let offerIds: string[];
  let testStoreId: string;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    await resetUserData(app);
    await resetRedis(app);
    const res = await request(app.getHttpServer())
      .post('/api/v1/search')
      .send({ text: 'armario', categorySlug: 'muebles/armarios' })
      .expect(200);
    offerIds = SearchResponseSchema.parse(res.body).results.map((offer) => offer.id);
    const store = await prisma.store.upsert({
      where: { code: TEST_STORE },
      create: {
        code: TEST_STORE,
        name: 'Tienda Prueba',
        country: 'PE',
        currency: 'PEN',
        websiteUrl: 'https://prueba.example',
        integrationStatus: 'ACTIVE',
      },
      update: {},
    });
    testStoreId = store.id;
  });

  afterAll(async () => {
    await resetUserData(app);
    await prisma.store.deleteMany({ where: { code: TEST_STORE } });
    await app.close();
  });

  /** Vuelve a guardar una oferta demo con otro precio o stock, como haría una búsqueda. */
  async function resave(offerId: string, change: { price?: number; outOfStock?: boolean }) {
    const row = await prisma.productOffer.findUniqueOrThrow({
      where: { id: offerId },
      select: { externalId: true, storeId: true },
    });
    const provider = app.get(StoreProviderRegistry).get(DEMO_STORE_CODE);
    const fresh = await provider?.getProductDetails(row.externalId, {
      signal: new AbortController().signal,
      requestId: 'test',
      limit: 1,
    });
    if (!fresh) throw new Error('sin oferta demo');
    await app.get(ProductCatalogService).upsertOffers(
      [
        {
          ...fresh,
          ...(change.price === undefined ? {} : { price: change.price, originalPrice: null }),
          ...(change.outOfStock ? { availability: 'out_of_stock' as const } : {}),
          fetchedAt: new Date().toISOString(),
        },
      ],
      new Map([[DEMO_STORE_CODE, row.storeId]]),
    );
  }

  it('historial de precios: puntos, estadísticas y validación', async () => {
    const server = app.getHttpServer();
    const offerId = offerIds[0] ?? '';
    const offer = await prisma.productOffer.findUniqueOrThrow({ where: { id: offerId } });
    const price = offer.price.toNumber();
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
    await prisma.priceHistory.createMany({
      data: [
        {
          offerId,
          price: price + 100,
          currency: 'PEN',
          availability: 'IN_STOCK',
          recordedAt: daysAgo(200),
        },
        {
          offerId,
          price: price + 50,
          currency: 'PEN',
          availability: 'IN_STOCK',
          recordedAt: daysAgo(20),
        },
      ],
    });

    const history = PriceHistorySchema.parse(
      (await request(server).get(`/api/v1/offers/${offerId}/price-history?days=90`).expect(200))
        .body,
    );
    // El punto de hace 200 días entra como punto de partida del periodo.
    expect(history.points[0]?.price).toBe(price + 100);
    expect(history.points.map((p) => p.at)).toEqual([...history.points.map((p) => p.at)].sort());
    expect(history.stats).toMatchObject({
      current: price,
      min: price,
      max: price + 100,
      isLowest: true,
    });

    await request(server).get(`/api/v1/offers/${offerId}/price-history?days=7`).expect(400);
    await request(server)
      .get('/api/v1/offers/f0000000-0000-4000-8000-000000000000/price-history')
      .expect(404);
  });

  it('alertas: avisa una sola vez al bajar el precio y nunca por una oferta agotada', async () => {
    const server = app.getHttpServer();
    const user = await registerUser(app);
    const [first, second] = offerIds as [string, string];
    const price = (
      await prisma.productOffer.findUniqueOrThrow({ where: { id: first } })
    ).price.toNumber();

    await request(server).get('/api/v1/alerts').expect(401);
    const reached = await request(server)
      .put(`/api/v1/alerts/${first}`)
      .set(auth(user.token))
      .send({ targetPrice: price })
      .expect(400);
    expect((reached.body as { code: string }).code).toBe('ALERT_TARGET_REACHED');
    await request(server)
      .put(`/api/v1/alerts/${first}`)
      .set(auth(user.token))
      .send({ targetPrice: -1 })
      .expect(400);

    await request(server)
      .put(`/api/v1/alerts/${first}`)
      .set(auth(user.token))
      .send({ targetPrice: price - 50 })
      .expect(200);

    // Baja, pero no lo suficiente: nada.
    await resave(first, { price: price - 10 });
    // Baja por debajo del objetivo: un aviso.
    await resave(first, { price: price - 60 });
    const notifications = await waitFor(
      async () =>
        NotificationListSchema.parse(
          (await request(server).get('/api/v1/notifications').set(auth(user.token)).expect(200))
            .body,
        ),
      (list) => list.items.length > 0,
    );
    expect(notifications.unread).toBe(1);
    expect(notifications.items[0]?.offerId).toBe(first);
    expect(notifications.items[0]?.body).toContain(`S/ ${(price - 60).toFixed(2)}`);

    // Vuelve a bajar: la alerta ya se usó, no repite.
    await resave(first, { price: price - 70 });
    await new Promise((resolve) => setTimeout(resolve, 200));
    const alerts = z
      .array(PriceAlertSchema)
      .parse((await request(server).get('/api/v1/alerts').set(auth(user.token)).expect(200)).body);
    expect(alerts[0]).toMatchObject({ active: false, targetPrice: price - 50 });
    expect(alerts[0]?.triggeredAt).not.toBeNull();

    // Agotada y barata: no avisa.
    const secondPrice = (
      await prisma.productOffer.findUniqueOrThrow({ where: { id: second } })
    ).price.toNumber();
    await request(server)
      .put(`/api/v1/alerts/${second}`)
      .set(auth(user.token))
      .send({ targetPrice: secondPrice - 1 })
      .expect(200);
    await resave(second, { price: 1, outOfStock: true });
    await new Promise((resolve) => setTimeout(resolve, 200));

    await request(server).post('/api/v1/notifications/read').set(auth(user.token)).expect(204);
    const after = NotificationListSchema.parse(
      (await request(server).get('/api/v1/notifications').set(auth(user.token)).expect(200)).body,
    );
    expect(after).toMatchObject({ unread: 0 });
    expect(after.items).toHaveLength(1);

    await request(server).delete(`/api/v1/alerts/${second}`).set(auth(user.token)).expect(204);
  });

  it('la revisión periódica vuelve a consultar ofertas viejas con alerta y dispara la alerta', async () => {
    const server = app.getHttpServer();
    const user = await registerUser(app);
    const offerId = offerIds[2] ?? '';
    const current = (
      await prisma.productOffer.findUniqueOrThrow({ where: { id: offerId } })
    ).price.toNumber();
    // En la BD figura más caro y viejo; la tienda (demo) lo tiene a `current`.
    await prisma.productOffer.update({
      where: { id: offerId },
      data: { price: current + 300, fetchedAt: new Date(Date.now() - 48 * 3_600_000) },
    });
    await request(server)
      .put(`/api/v1/alerts/${offerId}`)
      .set(auth(user.token))
      .send({ targetPrice: current + 1 })
      .expect(200);

    const result = await app.get(AlertsRefreshService).refreshStale();
    expect(result).toMatchObject({ checked: 1, updated: 1, failed: 0, skipped: false });
    const list = await waitFor(
      async () =>
        NotificationListSchema.parse(
          (await request(server).get('/api/v1/notifications').set(auth(user.token)).expect(200))
            .body,
        ),
      (value) => value.items.length > 0,
    );
    expect(list.items[0]?.offerId).toBe(offerId);
  });

  it('recomendaciones: el mismo producto más barato y equivalentes, sin repetir favoritos', async () => {
    const server = app.getHttpServer();
    const user = await registerUser(app);
    const offers = await prisma.productOffer.findMany({
      where: { id: { in: offerIds }, productId: { not: null } },
      select: { id: true, productId: true, price: true },
    });
    const [favorite, related] = offers;
    if (!favorite?.productId || !related?.productId) throw new Error('faltan productos demo');
    await request(server).put(`/api/v1/favorites/${favorite.id}`).set(auth(user.token)).expect(204);

    const cheaper = await prisma.productOffer.create({
      data: {
        storeId: testStoreId,
        externalId: 'rec-1',
        productId: favorite.productId,
        title: 'Mismo armario en otra tienda',
        url: 'https://prueba.example/rec-1',
        images: [],
        price: favorite.price.toNumber() - 20,
        currency: 'PEN',
        availability: 'IN_STOCK',
        fetchedAt: new Date(),
      },
    });
    const [fromProductId, toProductId] = [favorite.productId, related.productId].sort() as [
      string,
      string,
    ];
    await prisma.productRelation.upsert({
      where: { fromProductId_toProductId: { fromProductId, toProductId } },
      create: { fromProductId, toProductId, type: 'EQUIVALENT', method: 'MANUAL', confidence: 1 },
      update: { type: 'EQUIVALENT' },
    });

    const recommendations = z
      .array(RecommendationSchema)
      .parse(
        (await request(server).get('/api/v1/recommendations').set(auth(user.token)).expect(200))
          .body,
      );
    expect(recommendations[0]?.offer.id).toBe(cheaper.id);
    expect(recommendations[0]?.reason).toContain('S/ 20.00 más barato en Tienda Prueba');
    expect(recommendations.some((r) => r.reason.startsWith('Equivalente'))).toBe(true);
    expect(recommendations.some((r) => r.offer.id === favorite.id)).toBe(false);
    await request(server).get('/api/v1/recommendations').expect(401);
  });

  it('matching asistido: la IA propone, solo un admin aprueba y el par no se repite', async () => {
    const server = app.getHttpServer();
    const user = await registerUser(app);
    await request(server).get('/api/v1/admin/match-suggestions').set(auth(user.token)).expect(403);
    const admin = await prisma.user.update({ where: { id: user.userId }, data: { role: 'ADMIN' } });
    const adminToken = await app
      .get(AccessTokenService)
      .sign({ id: admin.id, email: admin.email, role: 'ADMIN' });

    const category = await prisma.category.findFirstOrThrow({
      where: { slug: 'muebles/escritorios' },
    });
    const ids: string[] = [];
    for (const [i, name] of [
      'Escritorio MarcaFase11 melamina blanco 120 cm',
      'Escritorio MarcaFase11 de melamina color blanco 120cm',
    ].entries()) {
      const product = await prisma.product.create({ data: { name, categoryId: category.id } });
      ids.push(product.id);
      await prisma.productOffer.create({
        data: {
          storeId: testStoreId,
          externalId: `match-${String(i)}`,
          productId: product.id,
          title: name,
          url: `https://prueba.example/match-${String(i)}`,
          images: [],
          price: 300,
          currency: 'PEN',
          fetchedAt: new Date(),
        },
      });
    }
    const provider = app.get<FakeAIProvider>(AI_PROVIDER);
    provider.useHandler((request) =>
      request.messages[0]?.content.includes('MarcaFase11')
        ? {
            structured: {
              verdict: 'equivalent',
              confidence: 0.9,
              reason: 'Mismas medidas y material.',
            },
          }
        : { structured: { verdict: 'different', confidence: 0.9, reason: 'No coinciden.' } },
    );

    const generated = GenerateSuggestionsResultSchema.parse(
      (
        await request(server)
          .post('/api/v1/admin/match-suggestions/generate')
          .set(auth(adminToken))
          .expect(201)
      ).body,
    );
    expect(generated.created).toBeGreaterThanOrEqual(1);
    const pending = z
      .array(MatchSuggestionSchema)
      .parse(
        (
          await request(server)
            .get('/api/v1/admin/match-suggestions')
            .set(auth(adminToken))
            .expect(200)
        ).body,
      );
    const mine = pending.find((s) => s.from.name.includes('MarcaFase11'));
    expect(mine).toMatchObject({ verdict: 'equivalent', confidence: 0.9, status: 'pending' });
    // Antes de aprobar no hay relación.
    const [from, to] = ids.sort() as [string, string];
    const key = { fromProductId_toProductId: { fromProductId: from, toProductId: to } };
    expect(await prisma.productRelation.findUnique({ where: key })).toBeNull();

    await request(server)
      .post(`/api/v1/admin/match-suggestions/${mine?.id ?? ''}/approve`)
      .set(auth(adminToken))
      .expect(204);
    expect(await prisma.productRelation.findUnique({ where: key })).toMatchObject({
      type: 'EQUIVALENT',
      method: 'MANUAL',
    });
    await request(server)
      .post(`/api/v1/admin/match-suggestions/${mine?.id ?? ''}/reject`)
      .set(auth(adminToken))
      .expect(409);
    await request(server)
      .post('/api/v1/admin/match-suggestions/f0000000-0000-4000-8000-000000000000/approve')
      .set(auth(adminToken))
      .expect(404);

    // Los pares descartados y el ya aprobado no se vuelven a preguntar.
    const calls = provider.requests.length;
    const again = GenerateSuggestionsResultSchema.parse(
      (
        await request(server)
          .post('/api/v1/admin/match-suggestions/generate')
          .set(auth(adminToken))
          .expect(201)
      ).body,
    );
    expect(again.created).toBe(0);
    expect(
      provider.requests.slice(calls).some((r) => r.messages[0]?.content.includes('MarcaFase11')),
    ).toBe(false);
    provider.reset();
  });
});
