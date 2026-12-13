import { z } from 'zod';
import { AvailabilitySchema, OfferConditionSchema, StoreCodeSchema } from './search';

/** Atributo de una oferta ya normalizado por el conector (`width_cm: 120`, `material: "melamina"`). */
export const NormalizedAttributeSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
    /** Etiqueta original de la tienda ("Ancho"). */
    label: z.string().min(1).max(120),
    valueText: z.string().max(500).nullable(),
    valueNumber: z.number().nullable(),
    unit: z.string().max(20).nullable(),
  })
  .refine((a) => a.valueText !== null || a.valueNumber !== null, {
    error: 'El atributo necesita un valor',
  });

/**
 * Oferta tal como la entrega un `StoreProvider`, antes de guardarla. Es el contrato entre los
 * conectores y el motor de búsqueda (ARCHITECTURE.md §3): los conectores no conocen la BD.
 */
export const NormalizedOfferSchema = z.object({
  storeCode: StoreCodeSchema,
  /** ID del ítem en la tienda (p. ej. `MPE123456`). */
  externalId: z.string().min(1).max(120),
  /** ID de catálogo de la tienda, si el ítem pertenece a un producto de catálogo. */
  externalProductId: z.string().min(1).max(120).nullable(),
  /** EAN/UPC si la tienda lo informa, solo dígitos. */
  gtin: z
    .string()
    .regex(/^\d{8,14}$/)
    .nullable(),
  title: z.string().min(1).max(500),
  description: z.string().max(5000).nullable(),
  brand: z.string().max(120).nullable(),
  /** Modelo o MPN del fabricante, tal como lo da la tienda. */
  model: z.string().max(120).nullable(),
  url: z.url({ protocol: /^https?$/ }),
  imageUrl: z.url({ protocol: /^https?$/ }).nullable(),
  images: z.array(z.url({ protocol: /^https?$/ })).max(20),
  price: z.number().positive(),
  originalPrice: z.number().positive().nullable(),
  currency: z.string().length(3),
  availability: AvailabilitySchema,
  availableQuantity: z.number().int().nonnegative().nullable(),
  condition: OfferConditionSchema,
  /** null = desconocido; 0 = gratis. */
  shippingCost: z.number().nonnegative().nullable(),
  freeShipping: z.boolean().nullable(),
  sellerName: z.string().max(200).nullable(),
  externalCategoryId: z.string().max(120).nullable(),
  /** Categoría interna, si el conector la pudo mapear. */
  categorySlug: z.string().nullable(),
  attributes: z.array(NormalizedAttributeSchema).max(100),
  fetchedAt: z.iso.datetime(),
  /** Respuesta original recortada, para depurar la normalización. */
  raw: z.unknown().optional(),
});

export type NormalizedAttribute = z.infer<typeof NormalizedAttributeSchema>;
export type NormalizedOffer = z.infer<typeof NormalizedOfferSchema>;

export const OfferIdsQuerySchema = z.object({
  ids: z
    .string()
    .transform((value) =>
      value
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.uuid()).min(1).max(48)),
});

export const StoreSummarySchema = z.object({
  code: z.string(),
  name: z.string(),
  websiteUrl: z.string(),
  status: z.enum(['active', 'degraded', 'planned', 'unavailable', 'disabled', 'demo']),
  notes: z.string().nullable(),
});
export type StoreSummary = z.infer<typeof StoreSummarySchema>;

export const CategorySummarySchema = z.object({
  slug: z.string(),
  name: z.string(),
  parentSlug: z.string().nullable(),
});
export type CategorySummary = z.infer<typeof CategorySummarySchema>;
