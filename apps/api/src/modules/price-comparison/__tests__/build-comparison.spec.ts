import { ComparePreferencesSchema, type OfferSummary } from '@asistente-compras/shared';
import { buildComparison, offerTotal } from '../internal/build-comparison';

const now = new Date('2026-12-13T12:00:00Z');
let seq = 0;
function offer(overrides: Partial<OfferSummary> = {}): OfferSummary {
  seq++;
  return {
    id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
    productId: null,
    storeCode: 'demo_pe',
    storeName: `Tienda ${String(seq)}`,
    title: `Oferta ${String(seq)}`,
    brand: null,
    price: 100,
    originalPrice: null,
    currency: 'PEN',
    url: 'https://demo.invalid/x',
    imageUrl: null,
    availability: 'in_stock',
    condition: 'new',
    freeShipping: null,
    shippingCost: null,
    attributes: {},
    isDemo: false,
    fetchedAt: '2026-12-13T10:00:00.000Z',
    ...overrides,
  };
}
const prefs = (input: Record<string, unknown> = {}) => ComparePreferencesSchema.parse(input);

describe('offerTotal', () => {
  it('suma el envío informado; gratis = 0; desconocido no se suma', () => {
    expect(offerTotal(offer({ price: 100, shippingCost: 20 }))).toMatchObject({
      total: 120,
      shippingKnown: true,
    });
    expect(offerTotal(offer({ price: 100, freeShipping: true, shippingCost: 30 }))).toMatchObject({
      total: 100,
      shippingCost: 0,
    });
    expect(offerTotal(offer({ price: 100 }))).toMatchObject({
      total: 100,
      shippingKnown: false,
    });
  });
});

describe('buildComparison', () => {
  it('gana el menor precio total con envío, aunque su precio sea mayor', () => {
    const cheapWithShipping = offer({ price: 500, shippingCost: 80 });
    const freeShipping = offer({ price: 540, freeShipping: true });
    const result = buildComparison([cheapWithShipping, freeShipping], prefs(), now);
    expect(result.bestOfferId).toBe(freeShipping.id);
    expect(result.ranking[0]?.reasons[0]).toContain('Precio total más bajo: S/ 540.00');
  });

  it('cada celda trae la tienda y la fecha del dato', () => {
    const a = offer({ attributes: { width_cm: 120, material: 'melamina' } });
    const b = offer({ attributes: { width_cm: 100, material: 'melamina' } });
    const result = buildComparison([a, b], prefs(), now);
    for (const row of result.rows) {
      for (const cell of row.cells) {
        expect(cell.storeName).toMatch(/^Tienda/);
        expect(cell.fetchedAt).toBe('2026-12-13T10:00:00.000Z');
      }
    }
    const width = result.rows.find((row) => row.key === 'width_cm');
    expect(width).toMatchObject({ label: 'Ancho', unit: 'cm', differs: true });
    expect(result.rows.find((row) => row.key === 'material')?.differs).toBe(false);
  });

  it('descarta agotadas, fuera de presupuesto y las que no cumplen un requisito', () => {
    const out = offer({ price: 50, availability: 'out_of_stock' });
    const expensive = offer({ price: 900 });
    const wrong = offer({ price: 60, attributes: { material: 'metal' } });
    const ok = offer({ price: 300, attributes: { material: 'melamina' } });
    const result = buildComparison(
      [out, expensive, wrong, ok],
      prefs({
        budget: { max: 800 },
        attributes: [{ key: 'material', op: 'eq', value: 'melamina', importance: 'required' }],
      }),
      now,
    );
    expect(result.bestOfferId).toBe(ok.id);
    const excluded = result.ranking.filter((entry) => entry.excluded).map((e) => e.offerId);
    expect(excluded.sort()).toEqual([out.id, expensive.id, wrong.id].sort());
    const reasonsOf = (id: string) => result.ranking.find((e) => e.offerId === id)?.reasons ?? [];
    expect(reasonsOf(out.id)).toContain('Agotada en la tienda.');
    expect(reasonsOf(expensive.id)[0]).toContain('presupuesto');
    expect(reasonsOf(wrong.id)[0]).toBe('No cumple: Material melamina.');
  });

  it('con prioridad "match" gana la que cumple más preferencias', () => {
    const cheap = offer({ price: 200, attributes: { material: 'metal', door_count: 2 } });
    const fits = offer({ price: 260, attributes: { material: 'melamina', door_count: 3 } });
    const attributes = [
      { key: 'material', op: 'eq', value: 'melamina' },
      { key: 'door_count', op: 'gte', value: 3 },
    ];
    expect(buildComparison([cheap, fits], prefs({ attributes }), now).bestOfferId).toBe(cheap.id);
    const byMatch = buildComparison([cheap, fits], prefs({ attributes, priority: 'match' }), now);
    expect(byMatch.bestOfferId).toBe(fits.id);
    expect(byMatch.ranking[0]?.reasons[0]).toBe(
      'Cumple más de tus preferencias: 2 de 2 frente a 0.',
    );
  });

  it('es reproducible: el orden de entrada no cambia la mejor opción y los empates se resuelven', () => {
    const a = offer({ price: 300, availability: 'low_stock' });
    const b = offer({ price: 300, availability: 'in_stock' });
    const first = buildComparison([a, b], prefs(), now);
    const second = buildComparison([b, a], prefs(), now);
    expect(first.bestOfferId).toBe(b.id);
    expect(second.bestOfferId).toBe(b.id);
    expect(first.ranking[0]?.reasons[0]).toContain('mejor disponibilidad');
  });

  it('si ninguna pasa los filtros no hay mejor opción', () => {
    const result = buildComparison(
      [offer({ availability: 'out_of_stock' }), offer({ currency: 'USD' })],
      prefs(),
      now,
    );
    expect(result.bestOfferId).toBeNull();
  });
});
