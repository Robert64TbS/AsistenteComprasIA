import { compareSpecs, type Spec } from '../matching/relation-rules';

const spec = (entries: Record<string, string | number>): Spec => new Map(Object.entries(entries));

describe('compareSpecs', () => {
  const fridge = 'electrohogar/refrigeradoras';

  it('equivalente cuando coinciden todos los atributos clave (con tolerancia)', () => {
    const verdict = compareSpecs(
      fridge,
      spec({ capacity_l: 382, no_frost: 'si', fridge_type: 'top freezer' }),
      spec({ capacity_l: 395, no_frost: 'si', fridge_type: 'top freezer' }),
    );
    expect(verdict?.type).toBe('EQUIVALENT');
    expect(verdict?.confidence).toBeGreaterThan(0.9);
  });

  it('alternativa cuando coincide la mitad o más', () => {
    const verdict = compareSpecs(
      fridge,
      spec({ capacity_l: 382, no_frost: 'si', fridge_type: 'top freezer' }),
      spec({ capacity_l: 390, no_frost: 'no', fridge_type: 'top freezer' }),
    );
    expect(verdict?.type).toBe('ALTERNATIVE');
  });

  it('sin relación si coincide menos de la mitad o hay menos de 2 atributos comparables', () => {
    expect(
      compareSpecs(
        fridge,
        spec({ capacity_l: 382, no_frost: 'si', fridge_type: 'top freezer' }),
        spec({ capacity_l: 300, no_frost: 'no', fridge_type: 'top freezer' }),
      ),
    ).toBeNull();
    expect(compareSpecs(fridge, spec({ capacity_l: 382 }), spec({ capacity_l: 382 }))).toBeNull();
  });

  it('categoría sin reglas: sin relación', () => {
    expect(compareSpecs('otros', spec({ a: 1, b: 2 }), spec({ a: 1, b: 2 }))).toBeNull();
  });
});
