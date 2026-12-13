import { ProductSearchQuerySchema, type NormalizedOffer } from '@asistente-compras/shared';
import { DEMO_ITEMS, demoItemToOffer } from '../../integrations';
import { attributeMatches, filterOffers } from '../internal/offer-filter';
import { criteriaHash } from '../internal/query-hash';
import { collapseSameVariant, dedupeOffers, rankOffers } from '../internal/ranking';

const now = new Date('2026-12-13T12:00:00Z');
const all = DEMO_ITEMS.map((item) => demoItemToOffer(item, now));
const byId = (id: string): NormalizedOffer => {
  const offer = all.find((candidate) => candidate.externalId === id);
  if (!offer) throw new Error(id);
  return offer;
};
const query = (input: Record<string, unknown>) => ProductSearchQuerySchema.parse(input);

describe('filterOffers', () => {
  const wardrobes = all.filter((offer) => offer.categorySlug === 'muebles/armarios');

  it('aplica presupuesto, stock y condición', () => {
    const { kept, discarded } = filterOffers(
      [...wardrobes, byId('DEMO-ESC-005'), byId('DEMO-LAP-006')],
      query({ text: 'armario', budget: { max: 600 } }),
    );
    expect(kept.every((offer) => offer.price <= 600)).toBe(true);
    expect(kept.map((offer) => offer.externalId)).not.toContain('DEMO-ESC-005');
    expect(discarded).toMatchObject({ out_of_stock: 1, condition: 1 });
  });

  it('descarta solo si un atributo obligatorio se incumple, no si falta', () => {
    const noWidth = { ...byId('DEMO-ARM-001'), externalId: 'X', attributes: [] };
    const { kept } = filterOffers(
      [...wardrobes, noWidth],
      query({
        text: 'armario',
        attributes: [{ key: 'width_cm', op: 'lte', value: 100, importance: 'required' }],
      }),
    );
    expect(kept.map((offer) => offer.externalId).sort()).toEqual([
      'DEMO-ARM-001',
      'DEMO-ARM-004',
      'X',
    ]);
  });

  it('descarta ofertas en otra moneda', () => {
    const usd = { ...byId('DEMO-TV-001'), currency: 'USD' };
    expect(filterOffers([usd], query({ text: 'tv' })).kept).toHaveLength(0);
  });
});

describe('attributeMatches', () => {
  it('compara textos sin tildes y números con operador', () => {
    const offer = byId('DEMO-REF-001');
    expect(
      attributeMatches(offer, { key: 'no_frost', op: 'eq', value: 'si', importance: 'preferred' }),
    ).toBe(true);
    expect(
      attributeMatches(offer, {
        key: 'capacity_l',
        op: 'gte',
        value: 300,
        importance: 'preferred',
      }),
    ).toBe(true);
    expect(
      attributeMatches(offer, {
        key: 'capacity_l',
        op: 'lte',
        value: 300,
        importance: 'preferred',
      }),
    ).toBe(false);
    expect(
      attributeMatches(offer, {
        key: 'material',
        op: 'eq',
        value: 'madera',
        importance: 'preferred',
      }),
    ).toBeNull();
    expect(
      attributeMatches(byId('DEMO-ARM-002'), {
        key: 'material',
        op: 'in',
        value: ['madera', 'melamina'],
        importance: 'preferred',
      }),
    ).toBe(true);
  });
});

describe('rankOffers', () => {
  it('prioriza coincidencia de texto y preferencias, y es reproducible', () => {
    const q = query({
      text: 'ropero melamina blanco',
      attributes: [{ key: 'color', op: 'eq', value: 'blanco' }],
    });
    const wardrobes = all.filter((offer) => offer.categorySlug === 'muebles/armarios');
    const first = rankOffers(wardrobes, q).map((item) => item.offer.externalId);
    const second = rankOffers([...wardrobes].reverse(), q).map((item) => item.offer.externalId);
    expect(first).toEqual(second);
    expect(first[0]).toBe('DEMO-ARM-001');
  });

  it('ordena por precio si se pide', () => {
    const ranked = rankOffers(
      all.filter((offer) => offer.categorySlug === 'tecnologia/laptops'),
      query({ text: 'laptop', sort: 'price_asc' }),
    );
    const prices = ranked.map((item) => item.offer.price);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    expect(ranked.every((item) => item.score >= 0 && item.score <= 1)).toBe(true);
  });
});

describe('dedupeOffers y criteriaHash', () => {
  it('quita repetidos de la misma tienda', () => {
    expect(dedupeOffers([byId('DEMO-TV-001'), byId('DEMO-TV-001')])).toHaveLength(1);
  });

  it('el hash ignora paginación, mayúsculas y orden de atributos', () => {
    const a = query({
      text: 'Laptop  gamer',
      page: 1,
      attributes: [
        { key: 'ram_gb', op: 'gte', value: 16 },
        { key: 'use', op: 'eq', value: 'gaming' },
      ],
    });
    const b = query({
      text: 'laptop gamer',
      page: 3,
      pageSize: 12,
      attributes: [
        { key: 'use', op: 'eq', value: 'gaming' },
        { key: 'ram_gb', op: 'gte', value: 16 },
      ],
    });
    expect(criteriaHash(a)).toBe(criteriaHash(b));
    expect(criteriaHash(a)).not.toBe(
      criteriaHash({ ...b, budget: { max: 3000, currency: 'PEN' } }),
    );
  });
});

describe('collapseSameVariant', () => {
  const offer = (storeCode: string, externalId: string, externalProductId: string | null) => ({
    ...byId(all[0]?.externalId ?? ''),
    storeCode,
    externalId,
    externalProductId,
  });

  it('deja una oferta por tienda y variante, pero no junta colores ni tiendas', () => {
    const items = [
      { offer: offer('mercadolibre_pe', '1', 'MPE1'), variantId: 'negro' },
      { offer: offer('mercadolibre_pe', '2', 'MPE1'), variantId: 'negro' },
      { offer: offer('mercadolibre_pe', '3', 'MPE1'), variantId: 'azul' },
      { offer: offer('demo_pe', '4', null), variantId: 'negro' },
      { offer: offer('mercadolibre_pe', '5', 'MPE9'), variantId: null },
      { offer: offer('mercadolibre_pe', '6', 'MPE9'), variantId: null },
      { offer: offer('demo_pe', '7', null), variantId: null },
      { offer: offer('demo_pe', '8', null), variantId: null },
    ];
    expect(collapseSameVariant(items).map((item) => item.offer.externalId)).toEqual([
      '1',
      '3',
      '4',
      '5',
      '7',
      '8',
    ]);
  });
});
