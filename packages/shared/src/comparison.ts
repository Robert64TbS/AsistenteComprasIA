import { z } from 'zod';
import { foldText } from './normalization';
import {
  BudgetSchema,
  OfferSummarySchema,
  SearchAttributeSchema,
  type SearchAttribute,
} from './search';

/** Comparador (Fase 8): todo se calcula por código y es reproducible, sin IA. */

export const MIN_COMPARE_OFFERS = 2;
export const MAX_COMPARE_OFFERS = 4;

export const ComparePreferencesSchema = z.object({
  budget: BudgetSchema.optional(),
  /** Mismas reglas que en la búsqueda: `required` descarta, `preferred` suma. */
  attributes: z.array(SearchAttributeSchema).max(15).default([]),
  /** `total`: gana el precio con envío más bajo. `match`: primero lo que más cumple. */
  priority: z.enum(['total', 'match']).default('total'),
});

export const CompareRequestSchema = z.object({
  offerIds: z
    .array(z.uuid())
    .min(MIN_COMPARE_OFFERS)
    .max(MAX_COMPARE_OFFERS)
    .refine((ids) => new Set(ids).size === ids.length, { error: 'Hay ofertas repetidas' }),
  preferences: ComparePreferencesSchema.default({ attributes: [], priority: 'total' }),
});

export const ComparisonValueSchema = z.union([z.string(), z.number(), z.boolean()]).nullable();

/** Una celda siempre dice de qué tienda viene el dato y cuándo se leyó. */
export const ComparisonCellSchema = z.object({
  offerId: z.uuid(),
  value: ComparisonValueSchema,
  storeName: z.string(),
  fetchedAt: z.iso.datetime(),
});

export const ComparisonRowSchema = z.object({
  key: z.string(),
  label: z.string(),
  unit: z.string().nullable(),
  /** `true` si no todas las ofertas tienen el mismo valor (las vacías no cuentan). */
  differs: z.boolean(),
  cells: z.array(ComparisonCellSchema),
});

export const OfferTotalSchema = z.object({
  offerId: z.uuid(),
  price: z.number(),
  /** null = la tienda no informa el envío. */
  shippingCost: z.number().nullable(),
  total: z.number(),
  shippingKnown: z.boolean(),
  currency: z.string().length(3),
});

export const RankedOfferSchema = z.object({
  offerId: z.uuid(),
  /** 1 = mejor. Las descartadas van al final. */
  position: z.number().int().min(1),
  excluded: z.boolean(),
  matched: z.number().int().nonnegative(),
  wanted: z.number().int().nonnegative(),
  /** Explicación en texto, una frase por regla que se aplicó. */
  reasons: z.array(z.string()),
});

export const ComparisonSchema = z.object({
  offers: z.array(OfferSummarySchema),
  rows: z.array(ComparisonRowSchema),
  totals: z.array(OfferTotalSchema),
  ranking: z.array(RankedOfferSchema),
  /** Mejor opción según las reglas; null si ninguna pasa los filtros. */
  bestOfferId: z.uuid().nullable(),
  /** Reglas aplicadas, en orden, para mostrar "cómo se eligió". */
  rules: z.array(z.string()),
  preferences: ComparePreferencesSchema,
  generatedAt: z.iso.datetime(),
});

export type ComparePreferences = z.infer<typeof ComparePreferencesSchema>;
export type CompareRequest = z.infer<typeof CompareRequestSchema>;
export type ComparisonRow = z.infer<typeof ComparisonRowSchema>;
export type ComparisonCell = z.infer<typeof ComparisonCellSchema>;
export type OfferTotal = z.infer<typeof OfferTotalSchema>;
export type RankedOffer = z.infer<typeof RankedOfferSchema>;
export type Comparison = z.infer<typeof ComparisonSchema>;

/** Nombres para mostrar de los atributos normalizados que usan los conectores. */
export const ATTRIBUTE_LABELS: Readonly<Record<string, { label: string; unit: string | null }>> = {
  width_cm: { label: 'Ancho', unit: 'cm' },
  height_cm: { label: 'Alto', unit: 'cm' },
  depth_cm: { label: 'Profundidad', unit: 'cm' },
  material: { label: 'Material', unit: null },
  color: { label: 'Color', unit: null },
  doors: { label: 'Tipo de puertas', unit: null },
  door_count: { label: 'Puertas', unit: null },
  drawers: { label: 'Cajones', unit: null },
  use: { label: 'Uso', unit: null },
  ram_gb: { label: 'RAM', unit: 'GB' },
  storage_gb: { label: 'Almacenamiento', unit: 'GB' },
  screen_in: { label: 'Pantalla', unit: 'pulg.' },
  processor: { label: 'Procesador', unit: null },
  resolution: { label: 'Resolución', unit: null },
  capacity_l: { label: 'Capacidad', unit: 'L' },
  fridge_type: { label: 'Tipo', unit: null },
  no_frost: { label: 'No Frost', unit: null },
  capacity_kg: { label: 'Capacidad', unit: 'kg' },
  load_type: { label: 'Carga', unit: null },
};

export function attributeLabel(key: string): { label: string; unit: string | null } {
  const known = ATTRIBUTE_LABELS[key];
  if (known) return known;
  const words = key.replace(/_/g, ' ');
  return { label: words.charAt(0).toUpperCase() + words.slice(1), unit: null };
}

/**
 * `true`/`false` si el valor cumple el criterio; `null` si no hay valor o no se puede comparar.
 * La usan el filtro de la búsqueda y el comparador, para que digan lo mismo.
 */
export function matchAttributeValue(
  actual: string | number | boolean | null | undefined,
  criterion: Pick<SearchAttribute, 'op' | 'value'>,
): boolean | null {
  if (actual === null || actual === undefined) return null;
  const { value, op } = criterion;
  if (typeof value === 'number' || ((op === 'lte' || op === 'gte') && !Array.isArray(value))) {
    const target = typeof value === 'number' ? value : Number(value);
    const current = typeof actual === 'number' ? actual : Number(actual);
    if (!Number.isFinite(current) || !Number.isFinite(target)) return null;
    if (op === 'lte') return current <= target;
    if (op === 'gte') return current >= target;
    return current === target;
  }
  const text = typeof actual === 'boolean' ? (actual ? 'si' : 'no') : String(actual);
  const folded = foldText(text);
  const wanted = (Array.isArray(value) ? value : [value]).map(foldText);
  // "melamina" coincide con "melamina blanca"; "si" con "sí".
  return wanted.some((item) => folded === item || folded.split(' ').includes(item));
}
