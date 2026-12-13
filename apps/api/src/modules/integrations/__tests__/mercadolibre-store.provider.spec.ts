import { ConfigService } from '@nestjs/config';
import { NormalizedOfferSchema, ProductSearchQuerySchema } from '@asistente-compras/shared';
import type Redis from 'ioredis';
import { MercadoLibreStoreProvider } from '../connectors/mercadolibre/mercadolibre-store.provider';
import { MercadoLibreClient } from '../connectors/mercadolibre/mercadolibre.client';
import { ProviderError } from '../domain/provider-errors';
import catalogSearch from './fixtures/mercadolibre/catalog-search.json';
import multiget from './fixtures/mercadolibre/items-multiget.json';
import productItems from './fixtures/mercadolibre/product-items-MPE20001.json';
import siteSearch from './fixtures/mercadolibre/site-search.json';

/** Lo mínimo de Redis que usa el cliente de ML, en memoria. */
class FakeRedis {
  readonly store = new Map<string, string>();
  get(key: string) {
    return Promise.resolve(this.store.get(key) ?? null);
  }
  set(key: string, value: string, ...args: (string | number)[]) {
    if (args.includes('NX') && this.store.has(key)) return Promise.resolve(null);
    this.store.set(key, value);
    return Promise.resolve('OK');
  }
  del(key: string) {
    return Promise.resolve(this.store.delete(key) ? 1 : 0);
  }
  incr(key: string) {
    const value = Number(this.store.get(key) ?? '0') + 1;
    this.store.set(key, String(value));
    return Promise.resolve(value);
  }
  expire() {
    return Promise.resolve(1);
  }
  eval(_script: string, _keys: number, key: string, id: string) {
    if (this.store.get(key) === id) this.store.delete(key);
    return Promise.resolve(1);
  }
}

type Route = (url: URL) => Response | undefined;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

function setup(env: Record<string, unknown> = {}, routes: Route[] = []) {
  const calls: string[] = [];
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    const url = new URL(typeof input === 'string' ? input : (input as Request).url);
    calls.push(`${url.pathname}${url.search}`);
    for (const route of routes) {
      const response = route(url);
      if (response) return Promise.resolve(response);
    }
    if (url.pathname === '/oauth/token') {
      return Promise.resolve(json({ access_token: 'APP-TOKEN', expires_in: 21600 }));
    }
    if (url.pathname === '/products/search') return Promise.resolve(json(catalogSearch));
    if (url.pathname === '/products/MPE20001/items') return Promise.resolve(json(productItems));
    if (url.pathname === '/products/MPE20002/items') {
      return Promise.resolve(json({ message: 'no items', error: 'not_found' }, 404));
    }
    if (url.pathname === '/items') return Promise.resolve(json(multiget));
    if (url.pathname === '/sites/MPE/search') return Promise.resolve(json(siteSearch));
    return Promise.resolve(json({ error: 'not_found' }, 404));
  });
  const config = new ConfigService({
    ML_CLIENT_ID: 'id',
    ML_CLIENT_SECRET: 'secret',
    ML_SITE_ID: 'MPE',
    ML_API_BASE_URL: 'https://api.ml.test',
    ML_MAX_RPS: 50,
    ML_PUBLIC_SEARCH_ENABLED: false,
    ML_CATALOG_PRODUCTS_PER_SEARCH: 6,
    ML_ITEMS_PER_PRODUCT: 5,
    ...env,
  });
  const redis = new FakeRedis();
  const client = new MercadoLibreClient(config as never, redis as unknown as Redis);
  const provider = new MercadoLibreStoreProvider(client, config as never);
  return { provider, calls, fetchMock, redis };
}

const query = ProductSearchQuerySchema.parse({ text: 'refrigeradora' });
const ctx = () => ({ signal: new AbortController().signal, requestId: 'test', limit: 48 });

afterEach(() => jest.restoreAllMocks());

describe('MercadoLibreStoreProvider', () => {
  it('sin credenciales no busca y avisa que no está configurado', async () => {
    const { provider, calls } = setup({ ML_CLIENT_ID: undefined });
    expect(provider.capabilities.search).toBe(false);
    await expect(provider.searchProducts(query, ctx())).rejects.toMatchObject({
      kind: 'not_configured',
    });
    expect(calls).toEqual([]);
  });

  it('busca en el catálogo, completa con /items y devuelve ofertas válidas', async () => {
    const { provider, calls } = setup();
    const result = await provider.searchProducts(query, ctx());

    expect(calls).toEqual([
      '/oauth/token',
      '/products/search?status=active&site_id=MPE&q=refrigeradora&limit=6',
      '/products/MPE20001/items?limit=5',
      '/products/MPE20002/items?limit=5',
      '/items?ids=MPE600000001,MPE600000002,MPE600000003',
    ]);
    expect(result.offers.map((o) => o.externalId)).toEqual([
      'MPE600000001',
      'MPE600000002',
      'MPE600000003',
    ]);
    for (const offer of result.offers) {
      expect(NormalizedOfferSchema.safeParse(offer).success).toBe(true);
    }
    // El ítem 3 no está en /items (404): queda con los datos del catálogo y en USD (el motor lo filtra).
    expect(result.offers[2]?.currency).toBe('USD');
    expect(result.offers[2]?.title).toContain('Samsung');
    // El permalink fuera de ML se reemplaza por el enlace estándar.
    expect(result.offers[1]?.url).toBe('https://articulo.mercadolibre.com.pe/MPE-600000002');
    expect(result.total).toBe(214);
    expect(result.warnings[0]).toContain('catálogo');
  });

  it('guarda el token y lo reutiliza; un 401 lo renueva una vez', async () => {
    let unauthorized = true;
    const { provider, calls } = setup({}, [
      (url) => {
        if (url.pathname === '/products/search' && unauthorized) {
          unauthorized = false;
          return json({ message: 'invalid access token' }, 401);
        }
        return undefined;
      },
    ]);
    await provider.searchProducts(query, ctx());
    await provider.searchProducts(query, ctx());
    expect(calls.filter((c) => c === '/oauth/token')).toHaveLength(2);
    expect(calls.filter((c) => c.startsWith('/products/search'))).toHaveLength(3);
  });

  it('429 sale como error transitorio con Retry-After', async () => {
    const { provider } = setup({}, [
      (url) =>
        url.pathname === '/products/search'
          ? json({ message: 'too many requests' }, 429, { 'retry-after': '2' })
          : undefined,
    ]);
    const error = await provider.searchProducts(query, ctx()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ status: 429, transient: true, retryAfterMs: 2000 });
  });

  it('respuesta con forma inesperada: error invalid_response, no transitorio', async () => {
    const { provider } = setup({}, [
      (url) => (url.pathname === '/products/search' ? json({ hola: 1 }) : undefined),
    ]);
    await expect(provider.searchProducts(query, ctx())).rejects.toMatchObject({
      kind: 'invalid_response',
      transient: false,
    });
  });

  it('si fallan las ofertas de todos los productos, falla la tienda', async () => {
    const { provider } = setup({}, [
      (url) =>
        url.pathname.startsWith('/products/MPE') ? json({ message: 'boom' }, 500) : undefined,
    ]);
    await expect(provider.searchProducts(query, ctx())).rejects.toMatchObject({
      status: 500,
      transient: true,
    });
  });

  it('si falla /items, devuelve las ofertas con los datos del catálogo', async () => {
    const { provider } = setup({}, [
      (url) => (url.pathname === '/items' ? json({ message: 'boom' }, 503) : undefined),
    ]);
    const result = await provider.searchProducts(query, ctx());
    expect(result.offers).toHaveLength(3);
    expect(result.offers[0]).toMatchObject({
      title: 'Refrigeradora Samsung No Frost 382 L RT38CG6420S9 Inox',
      url: 'https://articulo.mercadolibre.com.pe/MPE-600000001',
      availableQuantity: null,
    });
  });

  it('búsqueda pública activada: la usa con el rango de precios', async () => {
    const { provider, calls } = setup({ ML_PUBLIC_SEARCH_ENABLED: true });
    const result = await provider.searchProducts(
      ProductSearchQuerySchema.parse({ text: 'ropero', budget: { max: 700 } }),
      ctx(),
    );
    expect(calls).toContain('/sites/MPE/search?q=ropero&limit=48&price=*-700');
    expect(result.offers.map((o) => o.externalId)).toEqual(['MPE700000001']);
    expect(result.warnings).toEqual([]);
  });

  it('búsqueda pública con 403: sigue por catálogo y no la vuelve a intentar', async () => {
    const { provider, calls } = setup({ ML_PUBLIC_SEARCH_ENABLED: true }, [
      (url) =>
        url.pathname === '/sites/MPE/search' ? json({ message: 'forbidden' }, 403) : undefined,
    ]);
    const first = await provider.searchProducts(query, ctx());
    await provider.searchProducts(query, ctx());
    expect(first.offers.length).toBeGreaterThan(0);
    expect(calls.filter((c) => c.startsWith('/sites/'))).toHaveLength(1);
    expect(calls.filter((c) => c.startsWith('/products/search'))).toHaveLength(2);
  });

  it('getAvailability usa /items en lotes de 20', async () => {
    const { provider, calls } = setup();
    const ids = Array.from({ length: 25 }, (_, i) => `MPE${String(600000001 + i)}`);
    const availability = await provider.getAvailability(ids, ctx());
    expect(calls.filter((c) => c.startsWith('/items'))).toHaveLength(2);
    expect(availability[0]).toMatchObject({
      externalId: 'MPE600000001',
      availability: 'in_stock',
      price: 2499,
    });
  });
});
