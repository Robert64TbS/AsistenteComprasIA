import type { INestApplication } from '@nestjs/common';
import type { NormalizedAttribute, NormalizedOffer } from '@asistente-compras/shared';
import type { App } from 'supertest/types';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import { ProductCatalogService, offerKey } from '../src/modules/product-catalog';
import { ProductMatchingService } from '../src/modules/product-catalog/matching/product-matching.service';
import { createTestApp, resetUserData } from './support/test-app';

const DEMO = 'demo_pe';
const ML = 'mercadolibre_pe';

const attr = (
  key: string,
  value: string | number,
  unit: string | null = null,
): NormalizedAttribute => ({
  key,
  label: key,
  valueText: typeof value === 'string' ? value : null,
  valueNumber: typeof value === 'number' ? value : null,
  unit,
});

let counter = 0;
function offer(storeCode: string, overrides: Partial<NormalizedOffer> = {}): NormalizedOffer {
  counter++;
  return {
    storeCode,
    externalId: `T-${String(counter)}`,
    externalProductId: null,
    gtin: null,
    title: 'Producto de prueba',
    description: null,
    brand: null,
    model: null,
    url: `https://example.com/t/${String(counter)}`,
    imageUrl: null,
    images: [],
    price: 100,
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
    attributes: [],
    fetchedAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('Matching de productos (Fase 7)', () => {
  let app: INestApplication<App>;
  let catalog: ProductCatalogService;
  let prisma: PrismaService;
  let storeIds: Map<string, string>;

  const save = async (...offers: NormalizedOffer[]) => {
    const saved = await catalog.upsertOffers(offers, storeIds);
    return offers.map((o) => {
      const result = saved.get(offerKey(o.storeCode, o.externalId));
      if (!result) throw new Error(`No se guardó ${o.externalId}`);
      return result;
    });
  };

  beforeAll(async () => {
    app = await createTestApp();
    catalog = app.get(ProductCatalogService);
    prisma = app.get(PrismaService);
    const stores = await prisma.store.findMany({ where: { code: { in: [DEMO, ML] } } });
    storeIds = new Map(stores.map((s) => [s.code, s.id]));
  });

  beforeEach(async () => {
    await resetUserData(app);
  });

  afterAll(async () => {
    await resetUserData(app);
    await app.close();
  });

  it('mismo GTIN en dos tiendas: mismo producto y misma variante', async () => {
    const [a, b] = await save(
      offer(DEMO, {
        gtin: '7750182003124',
        brand: 'Samsung',
        model: 'RT38',
        title: 'Refri Samsung',
      }),
      offer(ML, {
        gtin: '07750182003124',
        brand: 'SAMSUNG',
        title: 'Refrigeradora Samsung RT38 inox',
      }),
    );
    expect(a?.productId).not.toBeNull();
    expect(b?.productId).toBe(a?.productId);
    expect(b?.variantId).toBe(a?.variantId);
    expect(await prisma.product.count()).toBe(1);
  });

  it('el GTIN manda aunque la marca/modelo de la tienda no coincida', async () => {
    const [a, b] = await save(
      offer(DEMO, { gtin: '7750182003124', brand: 'Samsung', model: 'RT38' }),
      offer(ML, { gtin: '7750182003124', brand: 'Samsung', model: 'RT38-PE' }),
    );
    expect(b?.variantId).toBe(a?.variantId);
  });

  it('mismo modelo en dos colores: mismo producto, variantes distintas', async () => {
    const [negro, azul, negro2] = await save(
      offer(DEMO, { brand: 'Samsung', model: 'Galaxy A55', attributes: [attr('color', 'Negro')] }),
      offer(DEMO, { brand: 'Samsung', model: 'Galaxy A55', attributes: [attr('color', 'Azul')] }),
      offer(ML, { brand: 'samsung', model: 'GALAXY-A55', attributes: [attr('color', 'Negra')] }),
    );
    expect(azul?.productId).toBe(negro?.productId);
    expect(azul?.variantId).not.toBe(negro?.variantId);
    expect(negro2?.variantId).toBe(negro?.variantId);
  });

  it('mismo título y distinto modelo: productos distintos', async () => {
    const title = 'Ropero 3 puertas melamina 120 cm';
    const [a, b] = await save(
      offer(DEMO, { title, brand: 'Maderkit', model: 'RP-3P120' }),
      offer(ML, { title, brand: 'Maderkit', model: 'RP-3P120B' }),
    );
    expect(a?.productId).not.toBeNull();
    expect(b?.productId).not.toBe(a?.productId);
  });

  it('sin marca/modelo ni GTIN no se adivina: queda sin producto', async () => {
    const [a, b] = await save(
      offer(DEMO, { title: 'Ropero blanco 80 cm' }),
      offer(ML, { title: 'Ropero blanco 80 cm' }),
    );
    expect(a?.productId).toBeNull();
    expect(b?.productId).toBeNull();
  });

  it('mismo producto de catálogo en la misma tienda: se une aunque falte la marca', async () => {
    const [first, second] = await save(
      offer(ML, { externalProductId: 'MPE20001', brand: 'LG', model: 'GT31BPP' }),
      offer(ML, { externalProductId: 'MPE20001', title: 'Refrigeradora 312 L' }),
    );
    expect(second?.productId).toBe(first?.productId);
  });

  it('el producto toma la categoría de la oferta', async () => {
    const [a] = await save(
      offer(DEMO, { brand: 'LG', model: 'GT31BPP', categorySlug: 'electrohogar/refrigeradoras' }),
    );
    const product = await prisma.product.findUniqueOrThrow({
      where: { id: a?.productId ?? '' },
      include: { category: true },
    });
    expect(product.category?.slug).toBe('electrohogar/refrigeradoras');
  });

  it('relaciones por reglas: equivalente y alternativa, nunca idéntico', async () => {
    const fridge = (brand: string, model: string, capacity: number, noFrost: string) =>
      offer(DEMO, {
        brand,
        model,
        categorySlug: 'electrohogar/refrigeradoras',
        attributes: [
          attr('capacity_l', capacity, 'L'),
          attr('no_frost', noFrost),
          attr('fridge_type', 'top freezer'),
        ],
      });
    const [samsung, lg, mabe] = await save(
      fridge('Samsung', 'RT38', 382, 'si'),
      fridge('LG', 'GT39', 395, 'si'),
      fridge('Mabe', 'RMA300', 300, 'no'),
    );
    const written = await app
      .get(ProductMatchingService)
      .refreshRelations([samsung?.productId ?? '']);
    expect(written).toBeGreaterThan(0);

    const relations = await prisma.productRelation.findMany();
    const between = (x?: string | null, y?: string | null) =>
      relations.find(
        (r) =>
          (r.fromProductId === x && r.toProductId === y) ||
          (r.fromProductId === y && r.toProductId === x),
      );
    expect(between(samsung?.productId, lg?.productId)).toMatchObject({
      type: 'EQUIVALENT',
      method: 'ATTRIBUTE_RULES',
    });
    // Mabe: capacidad y No Frost distintos, solo coincide el tipo (1 de 3) → sin relación.
    expect(between(samsung?.productId, mabe?.productId)).toBeUndefined();
  });

  it('dos vendedores del mismo producto y color comparten variante', async () => {
    // Dos vendedores de ML del mismo producto de catálogo y el mismo color.
    const [a, b] = await save(
      offer(ML, {
        externalProductId: 'MPE1',
        brand: 'LG',
        model: 'TV55UR',
        attributes: [attr('color', 'negro')],
      }),
      offer(ML, {
        externalProductId: 'MPE1',
        brand: 'LG',
        model: 'TV55UR',
        attributes: [attr('color', 'negro')],
      }),
    );
    expect(b?.variantId).toBe(a?.variantId);
  });
});
