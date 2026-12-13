import type { Comparison, OfferSummary } from '@asistente-compras/shared';

export function offer(overrides: Partial<OfferSummary> = {}): OfferSummary {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    productId: null,
    storeCode: 'demo',
    storeName: 'Tienda Demo',
    title: 'Armario 2 puertas 120 cm',
    brand: 'Marca',
    price: 799.9,
    originalPrice: null,
    currency: 'PEN',
    url: 'https://tienda.example/armario',
    imageUrl: null,
    availability: 'in_stock',
    condition: 'new',
    freeShipping: true,
    shippingCost: null,
    attributes: { width_cm: 120 },
    isDemo: true,
    fetchedAt: '2026-12-13T15:00:00.000Z',
    ...overrides,
  };
}

export function comparison(): Comparison {
  const a = offer();
  const b = offer({
    id: '22222222-2222-4222-8222-222222222222',
    title: 'Armario 3 puertas',
    price: 899,
    freeShipping: false,
    shippingCost: 20,
    storeName: 'Otra Tienda',
  });
  return {
    offers: [a, b],
    rows: [
      {
        key: 'total',
        label: 'Total',
        unit: null,
        differs: true,
        cells: [
          { offerId: a.id, value: 799.9, storeName: a.storeName, fetchedAt: a.fetchedAt },
          { offerId: b.id, value: 919, storeName: b.storeName, fetchedAt: b.fetchedAt },
        ],
      },
    ],
    totals: [
      {
        offerId: a.id,
        price: 799.9,
        shippingCost: 0,
        total: 799.9,
        shippingKnown: true,
        currency: 'PEN',
      },
      {
        offerId: b.id,
        price: 899,
        shippingCost: 20,
        total: 919,
        shippingKnown: true,
        currency: 'PEN',
      },
    ],
    ranking: [
      {
        offerId: a.id,
        position: 1,
        excluded: false,
        matched: 0,
        wanted: 0,
        reasons: ['Menor total'],
      },
      {
        offerId: b.id,
        position: 2,
        excluded: false,
        matched: 0,
        wanted: 0,
        reasons: [],
      },
    ],
    bestOfferId: a.id,
    rules: ['Gana el menor total'],
    preferences: { attributes: [], priority: 'total' },
    generatedAt: '2026-12-13T15:01:00.000Z',
  };
}
