import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { SearchResponseSchema } from '@asistente-compras/shared';
import request from 'supertest';
import type { App } from 'supertest/types';
import type { FeedStoreConfig } from '../src/config/env.schema';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import { FeedImportService } from '../src/modules/feed-import/feed-import.service';
import { FEED_CONFIGS, StoreProviderRegistry } from '../src/modules/integrations';
import { createTestApp, resetRedis, resetUserData } from './support/test-app';

const CODE = 'feed_prueba_pe';
const HEADER =
  'id\ttitle\tlink\tprice\tsale_price\tavailability\tbrand\tproduct_type\tattr_width_cm';
const ROWS = [
  'AR-1\tArmario 2 puertas melamina\thttps://feed.example/ar-1\t899.00 PEN\t799.00 PEN\tin stock\tMaderas\tArmarios\t120',
  'AR-2\tArmario ropero 3 puertas\thttps://feed.example/ar-2\t1299.00 PEN\t\tin stock\tMaderas\tArmarios\t150',
  'LA-1\tLámpara de escritorio LED\thttps://feed.example/la-1\t59.90 PEN\t\tin stock\tLuz\tIluminación\t',
];

describe('Tiendas por feed (Fase 10)', () => {
  let app: INestApplication<App>;
  let server: Server;
  let body = '';
  let status = 200;

  const feed = (): FeedStoreConfig => ({
    code: CODE,
    name: 'Feed de prueba',
    websiteUrl: 'https://feed.example',
    url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/feed.tsv`,
    currency: 'PEN',
    refreshMinutes: 60,
    categoryMap: { Armarios: 'muebles/armarios' },
    defaultShippingCost: 0,
  });
  const imports = () => app.get(FeedImportService);
  const search = (text: string) =>
    request(app.getHttpServer())
      .post('/api/v1/search')
      .send({ text, stores: [CODE] })
      .expect(200)
      .then((res) => SearchResponseSchema.parse(res.body));

  beforeAll(async () => {
    server = createServer((_req, res) => {
      res.writeHead(status, { 'content-type': 'text/tab-separated-values; charset=utf-8' });
      res.end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const config = feed();
    app = await createTestApp({
      override: (builder) => builder.overrideProvider(FEED_CONFIGS).useValue([config]),
    });
    await resetUserData(app);
    await resetRedis(app);
  });

  beforeEach(() => {
    body = [HEADER, ...ROWS].join('\n');
    status = 200;
  });

  afterAll(async () => {
    const prisma = app.get(PrismaService);
    await prisma.productOffer.deleteMany({ where: { store: { code: CODE } } });
    await prisma.store.deleteMany({ where: { code: CODE } });
    await app.close();
    await new Promise((resolve) => server.close(resolve));
  });

  it('importa el feed, crea la tienda y la búsqueda la encuentra con su precio y fecha', async () => {
    const result = await imports().importStore(CODE);
    expect(result).toMatchObject({ ok: true, rows: 3, imported: 3, rejected: 0, retired: 0 });

    // El registro guarda las tiendas 30 s en caché: se recrea para ver la tienda nueva.
    await app.get(StoreProviderRegistry).listStores();
    const response = await search('armario');
    const status = response.storeStatuses.find((entry) => entry.storeCode === CODE);
    expect(status?.status).toBe('ok');
    const titles = response.results.map((offer) => offer.title);
    expect(titles).toEqual(
      expect.arrayContaining(['Armario 2 puertas melamina', 'Armario ropero 3 puertas']),
    );
    expect(titles).not.toContain('Lámpara de escritorio LED');
    const sale = response.results.find((offer) => offer.title.includes('2 puertas'));
    expect(sale).toMatchObject({
      price: 799,
      originalPrice: 899,
      freeShipping: true,
      isDemo: false,
    });
    expect(sale?.attributes.width_cm).toBe(120);

    // Sin tildes también encuentra.
    const lamp = await search('lampara');
    expect(lamp.results.map((offer) => offer.title)).toContain('Lámpara de escritorio LED');
  });

  it('lo que sale del feed deja de aparecer y queda agotado', async () => {
    body = [HEADER, ROWS[0], ROWS[2]].join('\n');
    const result = await imports().importStore(CODE);
    expect(result).toMatchObject({ ok: true, imported: 2, retired: 1 });

    const response = await search('armario ropero');
    expect(response.results.map((offer) => offer.title)).not.toContain('Armario ropero 3 puertas');
    const retired = await app.get(PrismaService).productOffer.findFirst({
      where: { externalId: 'AR-2', store: { code: CODE } },
    });
    expect(retired?.availability).toBe('OUT_OF_STOCK');
  });

  it('un feed roto o caído no borra nada: la búsqueda sigue con la última importación buena', async () => {
    body = `${HEADER}\nX\t\t\t\t\t\t\t\t\nY\tSin precio\thttps://feed.example/y\tconsultar\t\t\t\t\t`;
    const broken = await imports().importStore(CODE);
    expect(broken).toMatchObject({ ok: false, imported: 0 });
    expect('ok' in broken && broken.lastSuccessAt).toBeTruthy();

    status = 500;
    const down = await imports().importStore(CODE);
    expect(down).toMatchObject({ ok: false, error: 'El servidor del feed respondió 500' });

    status = 200;
    body = 'id\ttitle\nA\tB';
    const missing = await imports().importStore(CODE);
    expect(missing).toMatchObject({ ok: false, error: 'Faltan columnas en el feed: link, price' });

    const response = await search('armario');
    expect(response.results.length).toBeGreaterThan(0);
  });

  it('si Redis pierde el estado de los feeds, la búsqueda sigue funcionando', async () => {
    await resetRedis(app);
    const response = await search('armario');
    expect(response.results.length).toBeGreaterThan(0);
  });

  it('no aplica un feed mucho más chico sin --force', async () => {
    const many = Array.from(
      { length: 10 },
      (_, i) =>
        `M-${String(i)}\tMesa ${String(i)}\thttps://feed.example/m-${String(i)}\t100 PEN\t\tin stock\t\t\t`,
    );
    body = [HEADER, ...many].join('\n');
    expect(await imports().importStore(CODE)).toMatchObject({ ok: true, imported: 10 });

    body = [HEADER, many[0]].join('\n');
    const shrunk = await imports().importStore(CODE);
    expect(shrunk).toMatchObject({ ok: false, imported: 0 });
    expect(await imports().importStore(CODE, { force: true })).toMatchObject({
      ok: true,
      imported: 1,
      retired: 9,
    });
  });

  it('dos importaciones a la vez: la segunda espera su turno', async () => {
    const [first, second] = await Promise.all([
      imports().importStore(CODE),
      imports().importStore(CODE),
    ]);
    const skipped = [first, second].filter((result) => 'skipped' in result);
    expect(skipped).toHaveLength(1);
  });
});
