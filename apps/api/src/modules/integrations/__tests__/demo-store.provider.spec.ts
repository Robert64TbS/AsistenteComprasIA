import { NormalizedOfferSchema, ProductSearchQuerySchema } from '@asistente-compras/shared';
import { DemoStoreProvider } from '../connectors/demo/demo-store.provider';

const ctx = { signal: new AbortController().signal, requestId: 'test', limit: 48 };
const provider = new DemoStoreProvider(() => new Date('2026-12-13T12:00:00Z'));

describe('DemoStoreProvider', () => {
  it('encuentra por sinónimo y devuelve ofertas válidas del contrato', async () => {
    const result = await provider.searchProducts(
      ProductSearchQuerySchema.parse({ text: 'ropero' }),
      ctx,
    );
    expect(result.offers.length).toBeGreaterThan(3);
    for (const offer of result.offers) {
      expect(NormalizedOfferSchema.safeParse(offer).success).toBe(true);
      expect(offer.categorySlug).toBe('muebles/armarios');
    }
  });

  it('respeta la categoría y el límite', async () => {
    const result = await provider.searchProducts(
      ProductSearchQuerySchema.parse({ text: 'samsung', categorySlug: 'electrohogar' }),
      { ...ctx, limit: 2 },
    );
    expect(result.offers).toHaveLength(2);
    expect(result.hasMore).toBe(true);
    expect(result.offers.every((offer) => offer.categorySlug?.startsWith('electrohogar'))).toBe(
      true,
    );
  });

  it('devuelve detalle y disponibilidad', async () => {
    expect((await provider.getProductDetails('DEMO-TV-002'))?.brand).toBe('LG');
    expect(await provider.getAvailability(['DEMO-ESC-005'])).toEqual([
      expect.objectContaining({ availability: 'out_of_stock' }),
    ]);
  });
});
