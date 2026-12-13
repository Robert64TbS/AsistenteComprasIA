import { z } from 'zod';

/**
 * Contrato único de búsqueda (AI_ARCHITECTURE.md §5.1): lo construyen el catálogo desde sus
 * filtros y el asistente desde la conversación. Un solo contrato, dos orígenes.
 */

export const SEARCH_CURRENCY = 'PEN' as const;
export const MAX_SEARCH_ATTRIBUTES = 15;

export const AttributeOpSchema = z.enum(['eq', 'lte', 'gte', 'in']);
export const AttributeImportanceSchema = z.enum(['required', 'preferred']);

export const SearchAttributeSchema = z.object({
  /** Clave interna en snake_case: `width_cm`, `material`, `ram_gb`. */
  key: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]{0,39}$/, 'La clave debe ir en snake_case'),
  op: AttributeOpSchema,
  value: z.union([
    z.string().trim().min(1).max(60),
    z.number(),
    z.array(z.string().trim().min(1).max(60)).min(1).max(10),
  ]),
  importance: AttributeImportanceSchema.default('preferred'),
});

export const BudgetSchema = z
  .object({
    min: z.number().nonnegative().max(1_000_000).optional(),
    max: z.number().positive().max(1_000_000).optional(),
    currency: z.literal(SEARCH_CURRENCY).default(SEARCH_CURRENCY),
  })
  .refine((b) => b.min === undefined || b.max === undefined || b.min <= b.max, {
    error: 'El mínimo no puede ser mayor que el máximo',
    path: ['min'],
  });

export const ConditionSchema = z.enum(['new', 'used', 'any']);
export const SearchSortSchema = z.enum(['relevance', 'price_asc', 'price_desc']);
export const CategorySlugSchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9-]+(\/[a-z0-9-]+)*$/, 'Slug de categoría no válido')
  .max(80);
export const StoreCodeSchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9_]{2,40}$/);

const searchFields = {
  /** Términos de búsqueda. */
  text: z.string().trim().min(2).max(200),
  categorySlug: CategorySlugSchema,
  budget: BudgetSchema,
  attributes: z.array(SearchAttributeSchema).max(MAX_SEARCH_ATTRIBUTES),
  condition: ConditionSchema,
  /** Distrito o ciudad, nunca una dirección exacta. */
  deliveryLocation: z.string().trim().min(2).max(80),
  stores: z.array(StoreCodeSchema).min(1).max(10),
  sort: SearchSortSchema,
};

export const ProductSearchQuerySchema = z.object({
  text: searchFields.text,
  categorySlug: searchFields.categorySlug.optional(),
  budget: searchFields.budget.optional(),
  attributes: searchFields.attributes.default([]),
  condition: searchFields.condition.default('new'),
  deliveryLocation: searchFields.deliveryLocation.optional(),
  stores: searchFields.stores.optional(),
  sort: searchFields.sort.default('relevance'),
  page: z.number().int().min(1).max(50).default(1),
  pageSize: z.number().int().min(1).max(48).default(24),
});

/**
 * Criterios acumulados de una conversación (`Conversation.criteria`). Todo es opcional: se van
 * completando turno a turno. Sin valores por defecto para que guardarlos no invente datos.
 */
export const SearchCriteriaSchema = z.object({
  text: searchFields.text.optional(),
  categorySlug: searchFields.categorySlug.optional(),
  budget: searchFields.budget.optional(),
  attributes: searchFields.attributes.optional(),
  condition: searchFields.condition.optional(),
  deliveryLocation: searchFields.deliveryLocation.optional(),
  stores: searchFields.stores.optional(),
  sort: searchFields.sort.optional(),
});

/** Campos que se pueden borrar de los criterios (`clear`). */
export const ClearableCriteriaFieldSchema = z.enum([
  'categorySlug',
  'budget',
  'condition',
  'deliveryLocation',
  'stores',
  'sort',
]);

/**
 * Cambio sobre los criterios: lo usan la tool `update_criteria`, el `criteriaUpdate` del turno
 * del asistente y la edición de filtros desde la UI. Los atributos se fusionan por `key`.
 */
export const SearchCriteriaPatchSchema = SearchCriteriaSchema.extend({
  /** Atributos a quitar por clave ("ya no me importa el color"). */
  removeAttributes: z.array(z.string().trim().min(1).max(40)).max(MAX_SEARCH_ATTRIBUTES).optional(),
  clear: z.array(ClearableCriteriaFieldSchema).max(6).optional(),
});

export type SearchAttribute = z.infer<typeof SearchAttributeSchema>;
export type Budget = z.infer<typeof BudgetSchema>;
export type ProductSearchQuery = z.infer<typeof ProductSearchQuerySchema>;
export type ProductSearchQueryInput = z.input<typeof ProductSearchQuerySchema>;
export type SearchCriteria = z.infer<typeof SearchCriteriaSchema>;
export type SearchCriteriaPatch = z.infer<typeof SearchCriteriaPatchSchema>;
export type SearchSort = z.infer<typeof SearchSortSchema>;

/**
 * Aplica un cambio sobre los criterios. Reglas: los campos simples se reemplazan; el presupuesto
 * se fusiona por extremo (cambiar el máximo no borra el mínimo); los atributos se reemplazan por
 * `key`; `removeAttributes` y `clear` borran. Devuelve un objeto nuevo y validado.
 */
export function mergeCriteria(current: SearchCriteria, patch: SearchCriteriaPatch): SearchCriteria {
  const next: SearchCriteria = { ...current };
  const { removeAttributes, clear, attributes, budget, ...simple } = patch;

  for (const [key, value] of Object.entries(simple)) {
    if (value !== undefined) (next as Record<string, unknown>)[key] = value;
  }

  if (budget) {
    const merged = { ...next.budget, ...stripUndefined(budget), currency: SEARCH_CURRENCY };
    // Si el nuevo extremo deja el rango invertido, se descarta el extremo anterior.
    if (merged.min !== undefined && merged.max !== undefined && merged.min > merged.max) {
      if (budget.max !== undefined) delete merged.min;
      else delete merged.max;
    }
    next.budget = merged;
  }

  if (attributes?.length) {
    const byKey = new Map((next.attributes ?? []).map((a) => [a.key, a]));
    for (const attribute of attributes) byKey.set(attribute.key, attribute);
    next.attributes = [...byKey.values()].slice(-MAX_SEARCH_ATTRIBUTES);
  }

  if (removeAttributes?.length && next.attributes) {
    const remove = new Set(removeAttributes);
    next.attributes = next.attributes.filter((a) => !remove.has(a.key));
  }
  if (next.attributes?.length === 0) delete next.attributes;

  if (clear?.length) {
    const cleared = new Set<string>(clear);
    return SearchCriteriaSchema.parse(
      Object.fromEntries(Object.entries(next).filter(([key]) => !cleared.has(key))),
    );
  }

  return SearchCriteriaSchema.parse(next);
}

/** Los criterios bastan para buscar cuando hay texto. Si no, devuelve `null`. */
export function criteriaToQuery(
  criteria: SearchCriteria,
  overrides: { page?: number; pageSize?: number; sort?: SearchSort } = {},
): ProductSearchQuery | null {
  if (!criteria.text) return null;
  const result = ProductSearchQuerySchema.safeParse({ ...criteria, ...stripUndefined(overrides) });
  return result.success ? result.data : null;
}

function stripUndefined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}

// ---------------------------------------------------------------------------------------------
// Resultados

export const AvailabilitySchema = z.enum(['in_stock', 'low_stock', 'out_of_stock', 'unknown']);
export const OfferConditionSchema = z.enum(['new', 'used', 'refurbished', 'unknown']);

/** Lo mínimo para pintar una tarjeta de oferta. Todo dato sale de la tienda, nunca de la IA. */
export const OfferSummarySchema = z.object({
  id: z.uuid(),
  /** Producto canónico al que se asoció la oferta (Fase 7); null si no se pudo identificar. */
  productId: z.uuid().nullable(),
  storeCode: z.string(),
  storeName: z.string(),
  title: z.string(),
  brand: z.string().nullable(),
  price: z.number(),
  originalPrice: z.number().nullable(),
  currency: z.string().length(3),
  url: z.string(),
  imageUrl: z.string().nullable(),
  availability: AvailabilitySchema,
  condition: OfferConditionSchema,
  freeShipping: z.boolean().nullable(),
  shippingCost: z.number().nullable(),
  /** Atributos clave ya normalizados para mostrar y comparar (`width_cm: 120`). */
  attributes: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  /** Ofertas de la tienda DEMO (D2): la UI las marca siempre. */
  isDemo: z.boolean(),
  fetchedAt: z.iso.datetime(),
});

export const StoreSearchStatusSchema = z.object({
  storeCode: z.string(),
  storeName: z.string(),
  status: z.enum(['ok', 'error', 'timeout', 'skipped', 'not_configured']),
  /** Texto para el usuario ("Mercado Libre no respondió"), sin detalles internos. */
  message: z.string().optional(),
  resultCount: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative(),
});

export const SearchResponseSchema = z.object({
  searchId: z.uuid().nullable(),
  query: ProductSearchQuerySchema,
  results: z.array(OfferSummarySchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1),
  hasMore: z.boolean(),
  storeStatuses: z.array(StoreSearchStatusSchema),
  fromCache: z.boolean(),
});

export type Availability = z.infer<typeof AvailabilitySchema>;
export type OfferCondition = z.infer<typeof OfferConditionSchema>;
export type OfferSummary = z.infer<typeof OfferSummarySchema>;
export type StoreSearchStatus = z.infer<typeof StoreSearchStatusSchema>;
export type SearchResponse = z.infer<typeof SearchResponseSchema>;
