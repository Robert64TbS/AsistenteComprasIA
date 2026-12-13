import { extractAmounts, parseAmount } from '../internal/amounts';

describe('parseAmount', () => {
  it.each([
    ['1,299.90', 1299.9],
    ['1.299,90', 1299.9],
    ['1 299', 1299],
    ['2.500', 2500],
    ['2,500', 2500],
    ['2.50', 2.5],
    ['699,9', 699.9],
    ['1.000.000', 1_000_000],
    ['800', 800],
  ])('%s → %d', (raw, expected) => {
    expect(parseAmount(raw)).toBe(expected);
  });
});

describe('extractAmounts', () => {
  it('reconoce S/, PEN, soles y dólares', () => {
    expect(
      extractAmounts('S/ 1,299.90, S/.50, PEN 300, 800 soles, 20 lucas, US$ 15 y 10 dólares'),
    ).toEqual(expect.arrayContaining([1299.9, 50, 300, 800, 20, 15, 10]));
  });

  it('no confunde medidas con importes', () => {
    expect(extractAmounts('Mide 120 cm de ancho y tiene 16 GB de RAM')).toEqual([]);
  });
});
