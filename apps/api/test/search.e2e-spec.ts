import type { INestApplication } from '@nestjs/common';
import {
  OfferSummarySchema,
  SearchResponseSchema,
  type NormalizedOffer,
  type ProductSearchQuery,
} from '@asistente-compras/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import {
  ProviderError,
  STORE_PROVIDERS,
  StoreProviderRegistry,
  type ProviderContext,
  type ProviderSearchResult,
  type StoreProvider,
} from '../src/modules/integrations';
import { eventsOf, registerUser, sendChat } from './support/chat';
import { createTestApp, resetRedis, resetUserData } from './support/test-app';

const capabilities = { search: true, details: false, availability: false, shippingCost: false };

function offer(
  storeCode: string,
  externalId: string,
  title: string,
  price: number,
): NormalizedOffer {
  return {
    storeCode,
    externalId,
    externalProductId: null,
    gtin: null,
    title,
    description: null,
    brand: 'Bosch',
    model: null,
    url: `https://example.com/${externalId}`,
    imageUrl: null,
    images: [],
    price,
    originalPrice: null,
    currency: 'PEN',
    availability: 'in_stock',
    availableQuantity: null,
    condition: 'new',
    shippingCost: null,
    freeShipping: null,
    sellerName: null,
    externalCategoryId: null,
    categorySlug: null,
    attributes: [
      { key: 'power_w', label: 'Potencia', valueText: null, valueNumber: 600, unit: 'W' },
    ],
    fetchedAt: new Date().toISOString(),
  };
}

abstract class FakeProvider implements StoreProvider {
  abstract readonly code: string;
  readonly capabilities = capabilities;
  calls = 0;
  abstract searchProducts(
    query: ProductSearchQuery,
    ctx: ProviderContext,
  ): Promise<ProviderSearchResult>;
  getProductDetails() {
    return Promise.resolve(null);
  }
  getAvailability() {
    return Promise.resolve([]);
  }
  healthCheck() {
    return Promise.resolve({ ok: true });
  }
}

class HealthyProvider extends FakeProvider {
  readonly code = 'fake_ok';
  price = 199.9;
  searchProducts(query: ProductSearchQuery): Promise<ProviderSearchResult> {
    this.calls++;
    return Promise.resolve({
      offers: [
        offer(this.code, 'OK-1', `Taladro percutor ${query.text}`, this.price),
        offer(this.code, 'OK-2', `Taladro inalámbrico ${query.text}`, 349),
        // Inválida (precio negativo): el motor la descarta.
        { ...offer(this.code, 'OK-3', 'Roto', 1), price: -1 },
      ],
      hasMore: false,
      warnings: [],
    });
  }
}

/** Ignora la señal de cancelación a propósito: el motor no debe esperarla. */
class SlowProvider extends FakeProvider {
  readonly code = 'fake_slow';
  searchProducts(): Promise<ProviderSearchResult> {
    this.calls++;
    return new Promise((resolve) =>
      setTimeout(() => {
        resolve({
          offers: [offer(this.code, 'SLOW-1', 'Taladro lento', 99)],
          hasMore: false,
          warnings: [],
        });
      }, 4000).unref(),
    );
  }
}

class FailingProvider extends FakeProvider {
  readonly code = 'fake_fail';
  searchProducts(): Promise<ProviderSearchResult> {
    this.calls++;
    return Promise.reject(ProviderError.fromHttpStatus(this.code, 503, 'Servicio caído'));
  }
}

const search = (app: INestApplication<App>, body: Record<string, unknown>) =>
  request(app.getHttpServer()).post('/api/v1/search').send(body);

describe('Búsqueda con tiendas falsas (Fase 5)', () => {
  let app: INestApplication<App>;
  const healthy = new HealthyProvider();
  const slow = new SlowProvider();
  const failing = new FailingProvider();

  beforeAll(async () => {
    app = await createTestApp({
      override: (builder) =>
        builder.overrideProvider(STORE_PROVIDERS).useValue([healthy, slow, failing]),
    });
    const prisma = app.get(PrismaService);
    for (const code of ['fake_ok', 'fake_slow', 'fake_fail']) {
      await prisma.store.upsert({
        where: { code },
        create: {
          code,
          name: code,
          country: 'PE',
          currency: 'PEN',
          websiteUrl: 'https://example.com',
          integrationStatus: 'ACTIVE',
        },
        update: { integrationStatus: 'ACTIVE' },
      });
    }
    app.get(StoreProviderRegistry).invalidate();
    await resetUserData(app);
  });

  afterAll(async () => {
    await resetUserData(app);
    await app.get(PrismaService).store.deleteMany({ where: { code: { startsWith: 'fake_' } } });
    await app.close();
  });

  it('devuelve lo de la tienda sana dentro del timeout y el estado de cada tienda', async () => {
    const started = Date.now();
    const res = await search(app, { text: 'taladro' }).expect(200);
    expect(Date.now() - started).toBeLessThan(2500);
    const body = SearchResponseSchema.parse(res.body);
    expect(body.results.map((result) => result.title)).toEqual([
      'Taladro percutor taladro',
      'Taladro inalámbrico taladro',
    ]);
    expect(body.fromCache).toBe(false);
    expect(body.searchId).not.toBeNull();
    const statuses = Object.fromEntries(
      body.storeStatuses.map((status) => [status.storeCode, status]),
    );
    expect(statuses['fake_ok']).toMatchObject({ status: 'ok', resultCount: 2 });
    expect(statuses['fake_slow']).toMatchObject({ status: 'timeout' });
    expect(statuses['fake_fail']).toMatchObject({ status: 'error' });
    expect(statuses['falabella_pe']).toMatchObject({ status: 'not_configured' });
    expect(statuses['fake_fail']?.message).not.toMatch(/503|caído/);
    // 1 intento + 1 reintento (SEARCH_MAX_RETRIES=1 en tests).
    expect(failing.calls).toBe(2);
    // La tienda DEMO no está entre los conectores de este test.
    expect(statuses['demo_pe']).toMatchObject({ status: 'not_configured' });
  });

  it('la segunda búsqueda igual sale de caché, también otra página', async () => {
    const callsBefore = healthy.calls;
    const res = await search(app, { text: '  TALADRO ', pageSize: 1, page: 2 }).expect(200);
    const body = SearchResponseSchema.parse(res.body);
    expect(body.fromCache).toBe(true);
    expect(body.results).toHaveLength(1);
    expect(body.total).toBe(2);
    expect(body.hasMore).toBe(false);
    expect(healthy.calls).toBe(callsBefore);
  });

  it('búsquedas iguales a la vez consultan las tiendas una sola vez', async () => {
    await resetRedis(app);
    const callsBefore = healthy.calls;
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => search(app, { text: 'amoladora' }).expect(200)),
    );
    const bodies = responses.map((res) => SearchResponseSchema.parse(res.body));
    expect(healthy.calls - callsBefore).toBe(1);
    expect(new Set(bodies.map((body) => body.searchId)).size).toBe(1);
    expect(bodies.every((body) => body.results.length === 2)).toBe(true);
  });

  it('guarda ofertas, búsqueda e historial de precio', async () => {
    const prisma = app.get(PrismaService);
    healthy.price = 179.9;
    await resetRedis(app);
    await search(app, { text: 'taladro' }).expect(200);
    const saved = await prisma.productOffer.findFirstOrThrow({
      where: { externalId: 'OK-1' },
      include: { priceHistory: { orderBy: { recordedAt: 'asc' } }, attributes: true },
    });
    expect(saved.price.toNumber()).toBe(179.9);
    expect(saved.priceHistory.map((row) => row.price.toNumber())).toEqual([199.9, 179.9]);
    expect(saved.attributes).toEqual([expect.objectContaining({ key: 'power_w' })]);
    const searches = await prisma.searchQuery.findMany({
      include: { results: { orderBy: { rank: 'asc' } } },
    });
    expect(searches.length).toBeGreaterThanOrEqual(2);
    expect(searches[0]?.results).toHaveLength(2);
    expect(await prisma.productOffer.count({ where: { externalId: 'OK-3' } })).toBe(0);
  });

  it('abre el circuito de la tienda que falla y la omite', async () => {
    // El test anterior limpió Redis y dejó 1 fallo; con el umbral de 3, dos búsquedas más lo abren.
    await search(app, { text: 'taladro percutor' }).expect(200);
    await search(app, { text: 'taladro azul' }).expect(200);
    const callsBefore = failing.calls;
    const res = await search(app, { text: 'taladro inalámbrico' }).expect(200);
    const body = SearchResponseSchema.parse(res.body);
    expect(body.storeStatuses.find((status) => status.storeCode === 'fake_fail')).toMatchObject({
      status: 'skipped',
    });
    expect(failing.calls).toBe(callsBefore);
  });

  it('GET /offers devuelve las ofertas en el orden pedido', async () => {
    const prisma = app.get(PrismaService);
    const rows = await prisma.productOffer.findMany({
      orderBy: { externalId: 'asc' },
      select: { id: true },
    });
    const ids = rows.map((row) => row.id).reverse();
    const res = await request(app.getHttpServer())
      .get(`/api/v1/offers?ids=${ids.join(',')}`)
      .expect(200);
    const offers = OfferSummarySchema.array().parse(res.body);
    expect(offers.map((item) => item.id)).toEqual(ids);
    await request(app.getHttpServer()).get('/api/v1/offers?ids=no-es-uuid').expect(400);
    await request(app.getHttpServer())
      .get('/api/v1/offers/00000000-0000-4000-8000-000000000000')
      .expect(404);
  });

  it('valida la consulta con el esquema compartido', async () => {
    const res = await search(app, { text: 'x', budget: { min: 500, max: 100 } }).expect(400);
    expect(JSON.stringify(res.body)).toContain('text');
  });
});

describe('Búsqueda con la tienda DEMO', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp();
    await resetUserData(app);
  });

  afterAll(async () => {
    await app.close();
  });

  it('el catálogo busca en la tienda DEMO, marcada como tal', async () => {
    const res = await search(app, { text: 'ropero', budget: { max: 600 } }).expect(200);
    const body = SearchResponseSchema.parse(res.body);
    expect(body.results.length).toBeGreaterThan(2);
    expect(body.results.every((result) => result.isDemo && result.price <= 600)).toBe(true);
    expect(body.storeStatuses.find((status) => status.storeCode === 'demo_pe')).toMatchObject({
      status: 'ok',
    });
    // Sin ML_CLIENT_ID/ML_CLIENT_SECRET, Mercado Libre no se consulta y lo dice.
    expect(
      body.storeStatuses.find((status) => status.storeCode === 'mercadolibre_pe'),
    ).toMatchObject({ status: 'not_configured' });
  });

  it('el chat usa el mismo motor', async () => {
    const { token } = await registerUser(app);
    const created = await request(app.getHttpServer())
      .post('/api/v1/conversations')
      .set('authorization', `Bearer ${token}`)
      .send({})
      .expect(201);
    const { events } = await sendChat(
      app,
      token,
      (created.body as { id: string }).id,
      'Quiero un ropero de melamina de 120 cm, hasta 700 soles',
    );
    const [results] = eventsOf(events, 'results');
    expect(results?.offers.length).toBeGreaterThan(0);
    expect(results?.offers.every((item) => item.storeCode === 'demo_pe')).toBe(true);
    const saved = await app
      .get(PrismaService)
      .searchQuery.findFirstOrThrow({ where: { source: 'CHAT' } });
    expect(saved.conversationId).toBe((created.body as { id: string }).id);
  });

  it('lista tiendas y categorías', async () => {
    const stores = await request(app.getHttpServer()).get('/api/v1/stores').expect(200);
    expect(stores.body).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'demo_pe', status: 'demo' })]),
    );
    const categories = await request(app.getHttpServer()).get('/api/v1/categories').expect(200);
    expect(categories.body).toEqual(
      expect.arrayContaining([
        { slug: 'muebles/armarios', name: expect.any(String) as string, parentSlug: 'muebles' },
      ]),
    );
  });
});
