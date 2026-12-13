import { z } from 'zod';

/**
 * Formas mínimas de las respuestas de la API de Mercado Libre que usa el conector. Son
 * tolerantes (`looseObject`, campos opcionales o nulos): ML agrega campos sin aviso y no
 * queremos que eso rompa la búsqueda. Sacadas de la documentación pública y de las fuentes de
 * INTEGRATIONS.md §2.3; **no verificadas contra MPE** hasta correr el sondeo (D1).
 */

const nullableString = z.string().nullish();
const nullableNumber = z.number().nullish();

export const MlValueStructSchema = z.looseObject({
  number: z.number(),
  unit: z.string(),
});

export const MlAttributeSchema = z.looseObject({
  id: z.string(),
  name: nullableString,
  value_id: nullableString,
  value_name: nullableString,
  value_struct: MlValueStructSchema.nullish(),
});
export type MlAttribute = z.infer<typeof MlAttributeSchema>;

const MlPictureSchema = z.looseObject({
  url: nullableString,
  secure_url: nullableString,
});

export const MlShippingSchema = z.looseObject({
  free_shipping: z.boolean().nullish(),
});

/** Resultado de `GET /products/search` (producto de catálogo). */
export const MlCatalogProductSchema = z.looseObject({
  id: z.string(),
  name: z.string(),
  domain_id: nullableString,
  status: nullableString,
  permalink: nullableString,
  attributes: z.array(MlAttributeSchema).nullish(),
  pictures: z.array(MlPictureSchema).nullish(),
});
export type MlCatalogProduct = z.infer<typeof MlCatalogProductSchema>;

export const MlPagingSchema = z.looseObject({
  total: nullableNumber,
  offset: nullableNumber,
  limit: nullableNumber,
});

export const MlCatalogSearchResponseSchema = z.looseObject({
  paging: MlPagingSchema.nullish(),
  results: z.array(z.unknown()),
});

/** Resultado de `GET /products/{id}/items` (oferta de un vendedor para un producto). */
export const MlCatalogItemSchema = z.looseObject({
  item_id: z.string(),
  price: z.number(),
  original_price: nullableNumber,
  currency_id: z.string(),
  condition: nullableString,
  seller_id: nullableNumber,
  category_id: nullableString,
  shipping: MlShippingSchema.nullish(),
});
export type MlCatalogItem = z.infer<typeof MlCatalogItemSchema>;

export const MlCatalogItemsResponseSchema = z.looseObject({
  results: z.array(z.unknown()),
});

/** Ítem completo: `GET /items?ids=` (dentro de `body`) y resultados de `/sites/{id}/search`. */
export const MlItemSchema = z.looseObject({
  id: z.string(),
  title: z.string(),
  price: z.number().nullable(),
  original_price: nullableNumber,
  currency_id: z.string(),
  available_quantity: nullableNumber,
  condition: nullableString,
  permalink: nullableString,
  thumbnail: nullableString,
  pictures: z.array(MlPictureSchema).nullish(),
  attributes: z.array(MlAttributeSchema).nullish(),
  catalog_product_id: nullableString,
  category_id: nullableString,
  domain_id: nullableString,
  seller_id: nullableNumber,
  status: nullableString,
  shipping: MlShippingSchema.nullish(),
});
export type MlItem = z.infer<typeof MlItemSchema>;

export const MlMultigetEntrySchema = z.looseObject({
  code: z.number(),
  body: z.unknown(),
});
export const MlMultigetResponseSchema = z.array(MlMultigetEntrySchema);

export const MlSiteSearchResponseSchema = z.looseObject({
  paging: MlPagingSchema.nullish(),
  results: z.array(z.unknown()),
});

export const MlTokenResponseSchema = z.looseObject({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive(),
});
