import type { NormalizedOffer, OfferSummary } from '@asistente-compras/shared';
import {
  Prisma,
  type Availability,
  type ItemCondition,
} from '../../infrastructure/prisma/generated/client';

const AVAILABILITY_TO_DB: Record<NormalizedOffer['availability'], Availability> = {
  in_stock: 'IN_STOCK',
  low_stock: 'LOW_STOCK',
  out_of_stock: 'OUT_OF_STOCK',
  unknown: 'UNKNOWN',
};

const AVAILABILITY_FROM_DB: Record<Availability, OfferSummary['availability']> = {
  IN_STOCK: 'in_stock',
  LOW_STOCK: 'low_stock',
  OUT_OF_STOCK: 'out_of_stock',
  // La UI no distingue preventa: se muestra como "consultar disponibilidad".
  PREORDER: 'unknown',
  UNKNOWN: 'unknown',
};

export function availabilityFromDb(value: Availability): OfferSummary['availability'] {
  return AVAILABILITY_FROM_DB[value];
}

const CONDITION_TO_DB: Record<NormalizedOffer['condition'], ItemCondition> = {
  new: 'NEW',
  used: 'USED',
  refurbished: 'REFURBISHED',
  unknown: 'UNKNOWN',
};

const CONDITION_FROM_DB: Record<ItemCondition, OfferSummary['condition']> = {
  NEW: 'new',
  USED: 'used',
  REFURBISHED: 'refurbished',
  UNKNOWN: 'unknown',
};

export const toDbAvailability = (value: NormalizedOffer['availability']): Availability =>
  AVAILABILITY_TO_DB[value];
export const fromDbAvailability = (value: Availability): OfferSummary['availability'] =>
  AVAILABILITY_FROM_DB[value];

/** Columnas de `ProductOffer` a partir de una oferta normalizada (sin store ni externalId). */
export function offerColumns(offer: NormalizedOffer) {
  return {
    externalProductId: offer.externalProductId,
    title: offer.title,
    description: offer.description,
    brand: offer.brand,
    url: offer.url,
    imageUrl: offer.imageUrl,
    images: offer.images,
    price: offer.price,
    originalPrice: offer.originalPrice,
    currency: offer.currency,
    availability: toDbAvailability(offer.availability),
    availableQuantity: offer.availableQuantity,
    condition: CONDITION_TO_DB[offer.condition],
    shippingCost: offer.shippingCost,
    freeShipping: offer.freeShipping,
    sellerName: offer.sellerName,
    externalCategoryId: offer.externalCategoryId,
    rawData: offer.raw === undefined ? Prisma.DbNull : (offer.raw as Prisma.InputJsonValue),
    fetchedAt: new Date(offer.fetchedAt),
  };
}

export const OFFER_SUMMARY_INCLUDE = {
  store: { select: { code: true, name: true, integrationStatus: true } },
  attributes: { select: { key: true, valueText: true, valueNumber: true } },
} satisfies Prisma.ProductOfferInclude;

export type OfferRow = Prisma.ProductOfferGetPayload<{ include: typeof OFFER_SUMMARY_INCLUDE }>;

export function toOfferSummary(row: OfferRow): OfferSummary {
  const attributes: OfferSummary['attributes'] = {};
  for (const attribute of row.attributes) {
    const value =
      attribute.valueNumber !== null ? attribute.valueNumber.toNumber() : attribute.valueText;
    if (value !== null) attributes[attribute.key] = value;
  }
  return {
    id: row.id,
    productId: row.productId,
    storeCode: row.store.code,
    storeName: row.store.name,
    title: row.title,
    brand: row.brand,
    price: row.price.toNumber(),
    originalPrice: row.originalPrice?.toNumber() ?? null,
    currency: row.currency,
    url: row.url,
    imageUrl: row.imageUrl,
    availability: fromDbAvailability(row.availability),
    condition: CONDITION_FROM_DB[row.condition],
    freeShipping: row.freeShipping,
    shippingCost: row.shippingCost?.toNumber() ?? null,
    attributes,
    isDemo: row.store.integrationStatus === 'DEMO',
    fetchedAt: row.fetchedAt.toISOString(),
  };
}
