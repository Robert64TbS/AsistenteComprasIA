import type { AssistantTurn, OfferSummary } from '@asistente-compras/shared';
import { GroundingGuard } from '../internal/grounding-guard';

function offer(overrides: Partial<OfferSummary> = {}): OfferSummary {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    storeCode: 'demo_pe',
    storeName: 'Tienda DEMO',
    title: 'Ropero 3 puertas',
    brand: null,
    price: 699.9,
    originalPrice: 899.9,
    currency: 'PEN',
    url: 'https://demo.invalid/ropero-3-puertas',
    imageUrl: null,
    availability: 'in_stock',
    condition: 'new',
    freeShipping: false,
    shippingCost: 30,
    attributes: {},
    isDemo: true,
    productId: null,
    fetchedAt: '2026-12-13T10:00:00.000Z',
    ...overrides,
  };
}

function turn(overrides: Partial<AssistantTurn>): AssistantTurn {
  return {
    message: 'Hola',
    questions: [],
    highlightedOfferIds: [],
    comparisonNotes: [],
    ...overrides,
  };
}

const OTHER_ID = '22222222-2222-4222-8222-222222222222';
const INVENTED_ID = '99999999-9999-4999-8999-999999999999';

describe('GroundingGuard', () => {
  const guard = new GroundingGuard();
  const offers = [
    offer(),
    offer({
      id: OTHER_ID,
      price: 749.9,
      originalPrice: null,
      shippingCost: null,
      url: 'https://demo.invalid/otro',
    }),
  ];

  it('descarta offerIds que no vinieron de una tool', () => {
    const result = guard.apply(turn({ highlightedOfferIds: [offers[0]?.id ?? '', INVENTED_ID] }), {
      offers,
      userAmounts: [],
    });
    expect(result.turn.highlightedOfferIds).toEqual([offers[0]?.id]);
    expect(result.warnings).toHaveLength(1);
  });

  it('quita la frase con un precio inventado y deja las demás', () => {
    const result = guard.apply(
      turn({
        message:
          'Encontré dos roperos. El primero cuesta S/ 699.90 en Tienda DEMO. Otro lo vi a S/ 450 en Saga.',
      }),
      { offers, userAmounts: [] },
    );
    expect(result.turn.message).toBe(
      'Encontré dos roperos. El primero cuesta S/ 699.90 en Tienda DEMO.',
    );
    expect(result.warnings[0]).toMatch(/importe no verificado \(450\.00\)/);
  });

  it('acepta precio original, envío, precio con envío y diferencias entre ofertas', () => {
    const message = [
      'Antes costaba S/ 899.90 y ahorras S/ 200.',
      'El envío cuesta S/ 30, así que el total es S/ 729.90.',
      'La segunda es S/ 50 más cara.',
    ].join(' ');
    const result = guard.apply(turn({ message }), { offers, userAmounts: [] });
    expect(result.turn.message).toBe(message);
    expect(result.warnings).toEqual([]);
  });

  it('no borra el presupuesto que dio el propio usuario (corrige el problema de §7.3)', () => {
    const result = guard.apply(
      turn({
        message:
          'Con tu presupuesto de S/ 800 hay buenas opciones. Busco hasta 1,200 soles si quieres.',
      }),
      { offers: [], userAmounts: [800] },
    );
    expect(result.turn.message).toBe('Con tu presupuesto de S/ 800 hay buenas opciones.');
  });

  it('entiende formatos de importe peruanos y con coma decimal', () => {
    const result = guard.apply(
      turn({ message: 'Está a 699,90 soles. También a PEN 749.90. Y otra a S/1.299,00.' }),
      { offers, userAmounts: [] },
    );
    expect(result.turn.message).toBe('Está a 699,90 soles. También a PEN 749.90.');
  });

  it('quita frases con URLs que no son de una oferta conocida', () => {
    const result = guard.apply(
      turn({
        message:
          'Puedes verlo en https://demo.invalid/ropero-3-puertas. Hay otro en https://tienda-falsa.pe/oferta.',
      }),
      { offers, userAmounts: [] },
    );
    expect(result.turn.message).toBe('Puedes verlo en https://demo.invalid/ropero-3-puertas.');
  });

  it('si no queda nada, usa un mensaje seguro', () => {
    const empty = guard.apply(turn({ message: 'Te lo dejo en S/ 10.' }), {
      offers: [],
      userAmounts: [],
    });
    expect(empty.turn.message).toMatch(/No tengo datos verificados/);

    const withOffers = guard.apply(
      turn({ message: 'Cuesta S/ 1.', highlightedOfferIds: [offers[0]?.id ?? ''] }),
      { offers, userAmounts: [] },
    );
    expect(withOffers.turn.message).toBe('Te muestro las opciones que encontré.');
  });

  it('limpia también las notas de comparación y las preguntas', () => {
    const result = guard.apply(
      turn({
        comparisonNotes: [
          { offerId: offers[0]?.id ?? '', note: 'Incluye envío por S/ 30.' },
          { offerId: offers[0]?.id ?? '', note: 'Tiene 20 % de descuento en S/ 99.' },
          { offerId: INVENTED_ID, note: 'No existe.' },
        ],
        questions: [{ key: 'budget', text: '¿Subimos a S/ 2000?' }],
      }),
      { offers, userAmounts: [] },
    );
    expect(result.turn.comparisonNotes).toEqual([
      { offerId: offers[0]?.id, note: 'Incluye envío por S/ 30.' },
    ]);
    expect(result.turn.questions).toEqual([]);
  });

  it('sin resultados no deja citar productos', () => {
    const result = guard.apply(
      turn({ message: 'No encontré nada.', highlightedOfferIds: [INVENTED_ID] }),
      { offers: [], userAmounts: [] },
    );
    expect(result.turn.highlightedOfferIds).toEqual([]);
    expect(result.turn.message).toBe('No encontré nada.');
  });
});
