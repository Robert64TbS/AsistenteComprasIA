import { computeCostUsd } from '../internal/pricing';

describe('computeCostUsd', () => {
  const pricing = {
    'model-a': { input: 3, output: 15, cachedInput: 0.3 },
    'model-b': { input: 1, output: 5 },
  };

  it('calcula entrada, caché y salida por millón de tokens', () => {
    const cost = computeCostUsd(pricing, 'model-a', {
      inputTokens: 1_000_000,
      outputTokens: 100_000,
      cachedInputTokens: 500_000,
    });
    // 500k × 3 + 500k × 0.3 + 100k × 15 = 1.5 + 0.15 + 1.5
    expect(cost).toBe(3.15);
  });

  it('acepta nombres con sufijo (prefijo más largo)', () => {
    expect(
      computeCostUsd(pricing, 'model-b-2026-01-01', {
        inputTokens: 1_000_000,
        outputTokens: 0,
        cachedInputTokens: 0,
      }),
    ).toBe(1);
  });

  it('sin precio configurado el coste es 0', () => {
    expect(
      computeCostUsd(pricing, 'otro', { inputTokens: 10, outputTokens: 10, cachedInputTokens: 0 }),
    ).toBe(0);
  });
});
