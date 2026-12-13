import { describe, expect, it } from 'vitest';
import {
  AssistantTurnSchema,
  criteriaToQuery,
  mergeCriteria,
  ProductSearchQuerySchema,
  SearchCriteriaPatchSchema,
} from './index';

describe('ProductSearchQuerySchema', () => {
  it('aplica los valores por defecto del contrato', () => {
    const query = ProductSearchQuerySchema.parse({ text: 'armario' });
    expect(query).toEqual({
      text: 'armario',
      attributes: [],
      condition: 'new',
      sort: 'relevance',
      page: 1,
      pageSize: 24,
    });
  });

  it('rechaza un presupuesto con el mínimo mayor que el máximo', () => {
    const result = ProductSearchQuerySchema.safeParse({
      text: 'laptop',
      budget: { min: 3000, max: 2000 },
    });
    expect(result.success).toBe(false);
  });

  it('rechaza claves de atributo que no son snake_case', () => {
    const result = ProductSearchQuerySchema.safeParse({
      text: 'escritorio',
      attributes: [{ key: 'Ancho Cm', op: 'lte', value: 120 }],
    });
    expect(result.success).toBe(false);
  });
});

describe('SearchCriteriaPatchSchema', () => {
  it('no inventa valores por defecto (un patch vacío sigue vacío)', () => {
    expect(SearchCriteriaPatchSchema.parse({})).toEqual({});
  });
});

describe('mergeCriteria', () => {
  const base = {
    text: 'armario',
    categorySlug: 'muebles/armarios',
    budget: { max: 800, currency: 'PEN' as const },
    attributes: [
      { key: 'color', op: 'eq' as const, value: 'blanco', importance: 'preferred' as const },
    ],
  };

  it('cambiar de preferencia a mitad reemplaza el atributo por clave', () => {
    const next = mergeCriteria(base, {
      attributes: [{ key: 'color', op: 'eq', value: 'nogal', importance: 'preferred' }],
    });
    expect(next.attributes).toEqual([
      { key: 'color', op: 'eq', value: 'nogal', importance: 'preferred' },
    ]);
    expect(next.budget).toEqual({ max: 800, currency: 'PEN' });
  });

  it('el presupuesto se fusiona por extremo', () => {
    const next = mergeCriteria(base, { budget: { min: 300, currency: 'PEN' } });
    expect(next.budget).toEqual({ min: 300, max: 800, currency: 'PEN' });
  });

  it('un nuevo máximo por debajo del mínimo anterior descarta el mínimo', () => {
    const withMin = mergeCriteria(base, { budget: { min: 500, currency: 'PEN' } });
    const next = mergeCriteria(withMin, { budget: { max: 400, currency: 'PEN' } });
    expect(next.budget).toEqual({ max: 400, currency: 'PEN' });
  });

  it('quita atributos y campos', () => {
    const next = mergeCriteria(base, { removeAttributes: ['color'], clear: ['budget'] });
    expect(next).toEqual({ text: 'armario', categorySlug: 'muebles/armarios' });
  });

  it('no modifica el objeto original', () => {
    mergeCriteria(base, { text: 'ropero' });
    expect(base.text).toBe('armario');
  });
});

describe('criteriaToQuery', () => {
  it('sin texto no hay búsqueda posible', () => {
    expect(criteriaToQuery({ budget: { max: 500, currency: 'PEN' } })).toBeNull();
  });

  it('completa la consulta con los valores por defecto y los overrides', () => {
    const query = criteriaToQuery({ text: 'laptop' }, { page: 2, sort: 'price_asc' });
    expect(query).toMatchObject({ text: 'laptop', page: 2, sort: 'price_asc', pageSize: 24 });
  });
});

describe('AssistantTurnSchema', () => {
  it('rechaza más de 2 preguntas por turno', () => {
    const result = AssistantTurnSchema.safeParse({
      message: 'Hola',
      questions: [
        { key: 'a', text: '¿a?' },
        { key: 'b', text: '¿b?' },
        { key: 'c', text: '¿c?' },
      ],
    });
    expect(result.success).toBe(false);
  });

  it('rechaza IDs de oferta que no son UUID', () => {
    const result = AssistantTurnSchema.safeParse({
      message: 'Mira esta',
      highlightedOfferIds: ['oferta-1'],
    });
    expect(result.success).toBe(false);
  });
});
