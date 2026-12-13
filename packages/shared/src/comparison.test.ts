import { describe, expect, it } from 'vitest';
import { attributeLabel, CompareRequestSchema, matchAttributeValue } from './comparison';

describe('matchAttributeValue', () => {
  it('compara números con eq, lte y gte', () => {
    expect(matchAttributeValue(120, { op: 'lte', value: 150 })).toBe(true);
    expect(matchAttributeValue('120', { op: 'gte', value: 150 })).toBe(false);
    expect(matchAttributeValue(3, { op: 'eq', value: 3 })).toBe(true);
  });
  it('texto sin tildes ni mayúsculas, por palabra, y booleanos como sí/no', () => {
    expect(matchAttributeValue('Melamina blanca', { op: 'eq', value: 'melamina' })).toBe(true);
    expect(matchAttributeValue('metal', { op: 'in', value: ['madera', 'melamina'] })).toBe(false);
    expect(matchAttributeValue(true, { op: 'eq', value: 'sí' })).toBe(true);
  });
  it('sin valor no se puede decir', () => {
    expect(matchAttributeValue(null, { op: 'eq', value: 'x' })).toBeNull();
    expect(matchAttributeValue('abc', { op: 'lte', value: 3 })).toBeNull();
  });
});

describe('comparador', () => {
  it('etiquetas conocidas y genéricas', () => {
    expect(attributeLabel('width_cm')).toEqual({ label: 'Ancho', unit: 'cm' });
    expect(attributeLabel('peso_neto')).toEqual({ label: 'Peso neto', unit: null });
  });
  it('pide entre 2 y 4 ofertas distintas', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    const other = '00000000-0000-4000-8000-000000000002';
    expect(CompareRequestSchema.safeParse({ offerIds: [id] }).success).toBe(false);
    expect(CompareRequestSchema.safeParse({ offerIds: [id, id] }).success).toBe(false);
    const ok = CompareRequestSchema.parse({ offerIds: [id, other] });
    expect(ok.preferences.priority).toBe('total');
  });
});
