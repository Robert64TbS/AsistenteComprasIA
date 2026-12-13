import { ConfigService } from '@nestjs/config';
import { NormalizedOfferSchema, ProductSearchQuerySchema } from '@asistente-compras/shared';
import Redis from 'ioredis';
import { MercadoLibreStoreProvider } from '../connectors/mercadolibre/mercadolibre-store.provider';
import { MercadoLibreClient } from '../connectors/mercadolibre/mercadolibre.client';

/**
 * Prueba contra la API real de Mercado Libre. No corre en CI: necesita
 * `ML_LIVE_TESTS=true`, `ML_CLIENT_ID`, `ML_CLIENT_SECRET` y Redis (`REDIS_URL`).
 * Además mide la cobertura del catálogo para 10 búsquedas del dominio (decisión D1).
 */
const live = process.env.ML_LIVE_TESTS === 'true';
const describeLive = live ? describe : describe.skip;

const QUERIES = [
  'ropero',
  'armario',
  'escritorio',
  'silla de oficina',
  'cama 2 plazas',
  'sofa',
  'refrigeradora',
  'lavadora',
  'laptop',
  'televisor 55',
];

describeLive('Mercado Libre en vivo (ML_LIVE_TESTS=true)', () => {
  let redis: Redis;
  let provider: MercadoLibreStoreProvider;

  beforeAll(() => {
    const config = new ConfigService({
      ML_CLIENT_ID: process.env.ML_CLIENT_ID,
      ML_CLIENT_SECRET: process.env.ML_CLIENT_SECRET,
      ML_SITE_ID: process.env.ML_SITE_ID ?? 'MPE',
      ML_API_BASE_URL: 'https://api.mercadolibre.com',
      ML_MAX_RPS: 4,
      ML_PUBLIC_SEARCH_ENABLED: process.env.ML_PUBLIC_SEARCH_ENABLED === 'true',
      ML_CATALOG_PRODUCTS_PER_SEARCH: 6,
      ML_ITEMS_PER_PRODUCT: 5,
    });
    redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379');
    provider = new MercadoLibreStoreProvider(
      new MercadoLibreClient(config as never, redis),
      config as never,
    );
  });

  afterAll(async () => {
    await redis.quit();
  });

  it('el token y la búsqueda funcionan, y las ofertas pasan el esquema', async () => {
    expect(await provider.healthCheck()).toEqual({ ok: true });
    const result = await provider.searchProducts(
      ProductSearchQuerySchema.parse({ text: 'refrigeradora' }),
      { signal: AbortSignal.timeout(20_000), requestId: 'live', limit: 30 },
    );
    for (const offer of result.offers) {
      expect(NormalizedOfferSchema.safeParse(offer).success).toBe(true);
    }
  }, 30_000);

  it('cobertura del catálogo en 10 búsquedas (resultado en consola)', async () => {
    const rows: Record<string, string | number>[] = [];
    for (const text of QUERIES) {
      try {
        const result = await provider.searchProducts(ProductSearchQuerySchema.parse({ text }), {
          signal: AbortSignal.timeout(30_000),
          requestId: 'live-coverage',
          limit: 30,
        });
        const pen = result.offers.filter((o) => o.currency === 'PEN');
        rows.push({
          busqueda: text,
          catalogo: result.total ?? '-',
          ofertasPEN: pen.length,
          conCategoria: pen.filter((o) => o.categorySlug !== null).length,
        });
      } catch (error) {
        rows.push({ busqueda: text, error: error instanceof Error ? error.message : 'error' });
      }
    }
    console.table(rows);
    expect(rows).toHaveLength(QUERIES.length);
  }, 600_000);
});
