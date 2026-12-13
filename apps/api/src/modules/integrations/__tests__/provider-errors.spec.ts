import { ProviderError, parseRetryAfter } from '../domain/provider-errors';
import { ean13 } from '../connectors/demo/demo-store.provider';
import { normalizeGtin } from '@asistente-compras/shared';

describe('ProviderError', () => {
  it('marca como transitorios 429 y 5xx', () => {
    expect(ProviderError.fromHttpStatus('ml', 429, 'x').transient).toBe(true);
    expect(ProviderError.fromHttpStatus('ml', 502, 'x').transient).toBe(true);
    expect(ProviderError.fromHttpStatus('ml', 403, 'x').transient).toBe(false);
  });

  it('lee Retry-After en segundos o como fecha', () => {
    expect(parseRetryAfter('3')).toBe(3000);
    expect(
      parseRetryAfter('Sun, 13 Dec 2026 12:00:10 GMT', Date.parse('2026-12-13T12:00:00Z')),
    ).toBe(10_000);
    expect(parseRetryAfter(null)).toBeUndefined();
  });
});

describe('ean13 de la tienda demo', () => {
  it('genera GTIN válidos', () => {
    const gtin = ean13('880860840211');
    // normalizeGtin lo lleva a GTIN-14: un cero adelante. Que no sea null prueba el dígito verificador.
    expect(normalizeGtin(gtin)).toBe(`0${gtin}`);
  });
});
