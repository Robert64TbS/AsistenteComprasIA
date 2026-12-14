import {
  NormalizedOfferSchema,
  type NormalizedAttribute,
  type NormalizedOffer,
} from '@asistente-compras/shared';
import type { FeedStoreConfig } from '../../../../config/env.schema';

/**
 * Columnas que se leen (las de Google Merchant Center, que es el formato que usan casi todas
 * las redes de afiliados). Las demás se ignoran, salvo las `attr_<clave>`.
 */
export const FEED_COLUMNS = [
  'id',
  'title',
  'description',
  'link',
  'image_link',
  'additional_image_link',
  'price',
  'sale_price',
  'availability',
  'condition',
  'brand',
  'gtin',
  'mpn',
  'item_group_id',
  'product_type',
  'google_product_category',
  'shipping',
  'color',
  'material',
  'size',
] as const;

export const REQUIRED_FEED_COLUMNS = ['id', 'title', 'link', 'price'] as const;

export type FeedRowResult = { ok: true; offer: NormalizedOffer } | { ok: false; reason: string };

/**
 * Precio de un feed: "799.90 PEN", "PEN 799.90", "S/ 1,299.90", "1.299,90".
 * El último `.` o `,` es el decimal si le siguen 1 o 2 dígitos.
 */
export function parseFeedPrice(value: string): { amount: number; currency: string | null } | null {
  const currency = /\b([A-Z]{3})\b/.exec(value)?.[1] ?? null;
  const numeric = /\d[\d.,]*/.exec(value)?.[0];
  if (!numeric) return null;
  const lastSeparator = Math.max(numeric.lastIndexOf('.'), numeric.lastIndexOf(','));
  let normalized: string;
  if (lastSeparator >= 0 && numeric.length - lastSeparator - 1 <= 2) {
    normalized = `${numeric.slice(0, lastSeparator).replace(/[.,]/g, '')}.${numeric.slice(lastSeparator + 1)}`;
  } else {
    normalized = numeric.replace(/[.,]/g, '');
  }
  const amount = Number(normalized);
  return Number.isFinite(amount) ? { amount, currency } : null;
}

const AVAILABILITY: Record<string, NormalizedOffer['availability']> = {
  in_stock: 'in_stock',
  instock: 'in_stock',
  available: 'in_stock',
  disponible: 'in_stock',
  limited_availability: 'low_stock',
  low_stock: 'low_stock',
  out_of_stock: 'out_of_stock',
  outofstock: 'out_of_stock',
  agotado: 'out_of_stock',
};

const CONDITION: Record<string, NormalizedOffer['condition']> = {
  new: 'new',
  nuevo: 'new',
  used: 'used',
  usado: 'used',
  refurbished: 'refurbished',
  reacondicionado: 'refurbished',
};

const ATTRIBUTE_UNITS: Record<string, string> = { cm: 'cm', mm: 'mm', m: 'm', kg: 'kg', l: 'L' };

function slugValue(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

function orNull(value: string | undefined): string | null {
  return value ? value : null;
}

function httpUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

function attributesFrom(values: Record<string, string>): NormalizedAttribute[] {
  const attributes: NormalizedAttribute[] = [];
  for (const key of ['color', 'material', 'size'] as const) {
    const value = values[key];
    if (value) {
      attributes.push({ key, label: key, valueText: value, valueNumber: null, unit: null });
    }
  }
  for (const [column, value] of Object.entries(values)) {
    const match = /^attr_([a-z][a-z0-9_]{0,39})$/.exec(column);
    if (!match?.[1] || !value) continue;
    const key = match[1];
    const unit = ATTRIBUTE_UNITS[key.split('_').at(-1) ?? ''] ?? null;
    const asNumber = Number(value.replace(',', '.'));
    const numeric = value.trim() !== '' && Number.isFinite(asNumber);
    attributes.push({
      key,
      label: key,
      valueText: numeric ? null : value,
      valueNumber: numeric ? asNumber : null,
      unit: numeric ? unit : null,
    });
  }
  return attributes;
}

/** Una fila del feed → `NormalizedOffer`, o el motivo por el que se descarta. */
export function mapFeedRow(
  values: Record<string, string>,
  feed: FeedStoreConfig,
  fetchedAt: Date,
): FeedRowResult {
  const id = values.id;
  if (!id) return { ok: false, reason: 'sin id' };
  const price = parseFeedPrice(values.price ?? '');
  if (!price || price.amount <= 0) return { ok: false, reason: 'precio inválido' };
  const currency = price.currency ?? feed.currency;
  const sale = values.sale_price ? parseFeedPrice(values.sale_price) : null;
  const onSale = sale !== null && sale.amount > 0 && sale.amount < price.amount;

  const shipping = values.shipping ? parseFeedPrice(values.shipping.split(':').at(-1) ?? '') : null;
  const shippingCost = shipping?.amount ?? feed.defaultShippingCost ?? null;

  const category = values.product_type || values.google_product_category || '';
  // "Muebles > Dormitorio > Armarios": se prueba la ruta completa y luego cada nivel.
  const categorySlug =
    feed.categoryMap[category] ??
    category
      .split('>')
      .map((part) => part.trim())
      .reverse()
      .map((part) => feed.categoryMap[part])
      .find((slug) => slug !== undefined) ??
    null;

  const gtin = values.gtin?.replace(/\D/g, '') ?? '';
  const images = (values.additional_image_link ?? '')
    .split(',')
    .map((url) => httpUrl(url.trim()))
    .filter((url): url is string => url !== null)
    .slice(0, 20);

  const candidate = {
    storeCode: feed.code,
    externalId: id,
    externalProductId: orNull(values.item_group_id),
    gtin: /^\d{8,14}$/.test(gtin) ? gtin : null,
    title: values.title ?? '',
    description: values.description ? values.description.slice(0, 5000) : null,
    brand: orNull(values.brand),
    model: orNull(values.mpn),
    url: httpUrl(values.link) ?? '',
    imageUrl: httpUrl(values.image_link),
    images,
    price: onSale ? sale.amount : price.amount,
    originalPrice: onSale ? price.amount : null,
    currency,
    availability: AVAILABILITY[slugValue(values.availability ?? '')] ?? 'unknown',
    availableQuantity: null,
    condition: CONDITION[slugValue(values.condition ?? '')] ?? 'new',
    shippingCost,
    freeShipping: shippingCost === null ? null : shippingCost === 0,
    sellerName: feed.name,
    externalCategoryId: category ? category.slice(0, 120) : null,
    categorySlug,
    attributes: attributesFrom(values),
    fetchedAt: fetchedAt.toISOString(),
  };
  const parsed = NormalizedOfferSchema.safeParse(candidate);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))];
    return { ok: false, reason: `campos inválidos: ${fields.join(', ')}` };
  }
  return { ok: true, offer: parsed.data };
}
