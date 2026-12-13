import type { NormalizedAttribute, NormalizedOffer } from '@asistente-compras/shared';
import type { MlAttribute, MlCatalogItem, MlCatalogProduct, MlItem } from './ml.schemas';

export const ML_STORE_CODE = 'mercadolibre_pe';

/**
 * Dominio de ML (`MPE-WARDROBES` → `WARDROBES`) a categoría interna. **No verificado**: los
 * nombres salen de los dominios de otros sitios de ML; se confirman con el sondeo (D1) y lo que
 * no está aquí queda sin categoría (el motor no lo descarta si la búsqueda no filtra por una).
 */
export const ML_DOMAIN_TO_CATEGORY: Record<string, string> = {
  WARDROBES: 'muebles/armarios',
  CLOSETS: 'muebles/armarios',
  DESKS: 'muebles/escritorios',
  COMPUTER_DESKS: 'muebles/escritorios',
  CHAIRS: 'muebles/sillas',
  OFFICE_CHAIRS: 'muebles/sillas',
  GAMER_CHAIRS: 'muebles/sillas',
  NOTEBOOKS: 'tecnologia/laptops',
  CELLPHONES: 'tecnologia/celulares',
  TELEVISIONS: 'tecnologia/televisores',
  REFRIGERATORS: 'electrohogar/refrigeradoras',
  WASHING_MACHINES: 'electrohogar/lavadoras',
};

export function mapDomain(domainId: string | null | undefined): string | null {
  if (!domainId) return null;
  const domain = domainId.replace(/^[A-Z]{3}-/, '');
  return ML_DOMAIN_TO_CATEGORY[domain] ?? null;
}

interface AttributeRule {
  key: string;
  label: string;
  /** Unidad interna para atributos numéricos; sin unidad = texto. */
  unit?: 'cm' | 'GB' | 'pulgadas' | 'L' | 'kg' | 'count';
  boolean?: true;
}

/**
 * Atributos de ML que coinciden con las claves que usan los perfiles de categoría y los filtros
 * (`width_cm`, `ram_gb`…). El resto se guarda con su ID en minúsculas como clave.
 */
const ATTRIBUTE_RULES: Record<string, AttributeRule> = {
  WIDTH: { key: 'width_cm', label: 'Ancho', unit: 'cm' },
  HEIGHT: { key: 'height_cm', label: 'Alto', unit: 'cm' },
  DEPTH: { key: 'depth_cm', label: 'Profundidad', unit: 'cm' },
  MATERIAL: { key: 'material', label: 'Material' },
  MAIN_MATERIAL: { key: 'material', label: 'Material' },
  COLOR: { key: 'color', label: 'Color' },
  MAIN_COLOR: { key: 'color', label: 'Color' },
  DOORS_NUMBER: { key: 'door_count', label: 'Número de puertas', unit: 'count' },
  DRAWERS_NUMBER: { key: 'drawers', label: 'Cajones', unit: 'count' },
  RAM: { key: 'ram_gb', label: 'Memoria RAM', unit: 'GB' },
  RAM_MEMORY: { key: 'ram_gb', label: 'Memoria RAM', unit: 'GB' },
  INTERNAL_MEMORY: { key: 'storage_gb', label: 'Almacenamiento', unit: 'GB' },
  SSD_DATA_STORAGE_CAPACITY: { key: 'storage_gb', label: 'Almacenamiento', unit: 'GB' },
  DISPLAY_SIZE: { key: 'screen_in', label: 'Tamaño de pantalla', unit: 'pulgadas' },
  PROCESSOR_MODEL: { key: 'processor', label: 'Procesador' },
  RESOLUTION_TYPE: { key: 'resolution', label: 'Resolución' },
  TOTAL_CAPACITY: { key: 'capacity_l', label: 'Capacidad', unit: 'L' },
  CAPACITY: { key: 'capacity_l', label: 'Capacidad', unit: 'L' },
  WASHING_CAPACITY: { key: 'capacity_kg', label: 'Capacidad de lavado', unit: 'kg' },
  IS_NO_FROST: { key: 'no_frost', label: 'No Frost', boolean: true },
  WITH_NO_FROST: { key: 'no_frost', label: 'No Frost', boolean: true },
};

/** Atributos que van a columnas propias de la oferta, no a la lista de atributos. */
const IDENTITY_ATTRIBUTES = new Set(['BRAND', 'MODEL', 'GTIN', 'MPN', 'LINE', 'ITEM_CONDITION']);

/** Factores de conversión a la unidad interna. Las unidades vienen como las escribe ML. */
const UNIT_FACTORS: Record<string, Record<string, number>> = {
  cm: { cm: 1, mm: 0.1, m: 100, '"': 2.54, in: 2.54, pulgadas: 2.54 },
  GB: { GB: 1, MB: 1 / 1024, TB: 1024 },
  pulgadas: { '"': 1, in: 1, pulgadas: 1, cm: 1 / 2.54 },
  L: { L: 1, l: 1, ml: 0.001, mL: 0.001, 'ft³': 28.3168 },
  kg: { kg: 1, g: 0.001, lb: 0.453592 },
};

const round = (value: number) => Math.round(value * 100) / 100;

/** Primer número de un texto ("8 GB" → 8, "1,5 m" → 1.5) con su unidad, si la hay. */
function parseNumberWithUnit(text: string): { number: number; unit: string | null } | null {
  const match = /(-?\d+(?:[.,]\d+)?)\s*([a-zA-Z³"]+)?/.exec(text);
  if (!match?.[1]) return null;
  return { number: Number(match[1].replace(',', '.')), unit: match[2] ?? null };
}

function convert(
  number: number,
  unit: string | null,
  target: AttributeRule['unit'],
): number | null {
  if (target === undefined) return null;
  if (target === 'count') return Number.isInteger(number) ? number : null;
  if (unit === null) return number;
  const factor = UNIT_FACTORS[target]?.[unit];
  return factor === undefined ? null : round(number * factor);
}

const YES = new Set(['si', 'sí', 'yes', 'true']);
const NO = new Set(['no', 'false']);

function mapAttribute(attribute: MlAttribute): NormalizedAttribute | null {
  if (IDENTITY_ATTRIBUTES.has(attribute.id)) return null;
  const valueName = attribute.value_name?.trim() ?? '';
  const rule = ATTRIBUTE_RULES[attribute.id];
  if (!rule) {
    const key = attribute.id.toLowerCase();
    if (!valueName || !/^[a-z][a-z0-9_]{0,39}$/.test(key)) return null;
    return {
      key,
      label: (attribute.name?.trim() ?? '') || attribute.id,
      valueText: valueName.slice(0, 500),
      valueNumber: null,
      unit: null,
    };
  }
  if (rule.boolean) {
    const folded = valueName.toLowerCase();
    const value = YES.has(folded) ? 'si' : NO.has(folded) ? 'no' : null;
    return value === null
      ? null
      : { key: rule.key, label: rule.label, valueText: value, valueNumber: null, unit: null };
  }
  if (rule.unit) {
    const parsed = attribute.value_struct
      ? { number: attribute.value_struct.number, unit: attribute.value_struct.unit }
      : parseNumberWithUnit(valueName);
    const number = parsed ? convert(parsed.number, parsed.unit, rule.unit) : null;
    if (number === null) return null;
    return {
      key: rule.key,
      label: rule.label,
      valueText: null,
      valueNumber: number,
      unit: rule.unit === 'count' ? null : rule.unit,
    };
  }
  if (!valueName) return null;
  return {
    key: rule.key,
    label: rule.label,
    valueText: valueName.toLowerCase().slice(0, 500),
    valueNumber: null,
    unit: null,
  };
}

/**
 * Une los atributos del producto de catálogo (normalizados por ML, mandan) con los del ítem.
 * Una clave aparece una sola vez.
 */
export function mapAttributes(
  ...sources: (MlAttribute[] | null | undefined)[]
): NormalizedAttribute[] {
  const byKey = new Map<string, NormalizedAttribute>();
  for (const source of sources) {
    for (const attribute of source ?? []) {
      const mapped = mapAttribute(attribute);
      if (mapped && !byKey.has(mapped.key)) byKey.set(mapped.key, mapped);
    }
  }
  return [...byKey.values()].slice(0, 100);
}

function attributeValue(
  id: string,
  ...sources: (MlAttribute[] | null | undefined)[]
): string | null {
  for (const source of sources) {
    const value = source?.find((a) => a.id === id)?.value_name?.trim();
    if (value) return value;
  }
  return null;
}

/** GTIN de ML ("7501234567890" o "7501234567890,0012345678905"): el primero válido. */
export function pickGtin(raw: string | null): string | null {
  if (!raw) return null;
  for (const candidate of raw.split(/[,;\s]+/)) {
    const digits = candidate.replace(/\D/g, '');
    if (/^\d{8,14}$/.test(digits)) return digits;
  }
  return null;
}

function mapCondition(condition: string | null | undefined): NormalizedOffer['condition'] {
  if (condition === 'new') return 'new';
  if (condition === 'used') return 'used';
  if (condition === 'refurbished') return 'refurbished';
  return 'unknown';
}

function mapAvailability(
  status: string | null | undefined,
  quantity: number | null | undefined,
): NormalizedOffer['availability'] {
  if (status && status !== 'active') return 'out_of_stock';
  if (quantity === null || quantity === undefined) return 'in_stock';
  if (quantity <= 0) return 'out_of_stock';
  return quantity <= 3 ? 'low_stock' : 'in_stock';
}

function httpsUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.replace(/^http:\/\//, 'https://'));
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Solo enlaces a mercadolibre.com.pe; si no, el enlace estándar del ítem. */
export function itemUrl(itemId: string, permalink: string | null | undefined): string {
  const url = httpsUrl(permalink);
  if (url) {
    const host = new URL(url).hostname;
    if (host === 'mercadolibre.com.pe' || host.endsWith('.mercadolibre.com.pe')) return url;
  }
  const match = /^([A-Z]{3})(\d+)$/.exec(itemId);
  return match
    ? `https://articulo.mercadolibre.com.pe/${match[1] ?? ''}-${match[2] ?? ''}`
    : `https://www.mercadolibre.com.pe/`;
}

function pictures(
  ...sources: (
    { url?: string | null | undefined; secure_url?: string | null | undefined }[] | null | undefined
  )[]
): string[] {
  const urls: string[] = [];
  for (const source of sources) {
    for (const picture of source ?? []) {
      const url = httpsUrl(picture.secure_url ?? picture.url);
      if (url && !urls.includes(url)) urls.push(url);
    }
  }
  return urls.slice(0, 20);
}

export interface MlOfferInput {
  /** Ítem completo (multiget o búsqueda pública). */
  item?: MlItem | undefined;
  /** Oferta del producto de catálogo (`/products/{id}/items`), si se llegó por catálogo. */
  catalogItem?: MlCatalogItem | undefined;
  product?: MlCatalogProduct | undefined;
  fetchedAt: Date;
}

/**
 * Convierte lo que se sabe de un ítem de ML en `NormalizedOffer`. Devuelve null si falta lo
 * mínimo (ID, título o precio). El precio del ítem completo manda sobre el del catálogo.
 */
export function toNormalizedOffer({
  item,
  catalogItem,
  product,
  fetchedAt,
}: MlOfferInput): NormalizedOffer | null {
  const externalId = item?.id ?? catalogItem?.item_id;
  const title = item?.title ?? product?.name;
  const price = item?.price ?? catalogItem?.price ?? null;
  const currency = item?.currency_id ?? catalogItem?.currency_id;
  if (!externalId || !title || price === null || price <= 0 || !currency) return null;

  const originalPrice = item?.original_price ?? catalogItem?.original_price ?? null;
  const freeShipping =
    item?.shipping?.free_shipping ?? catalogItem?.shipping?.free_shipping ?? null;
  const images = pictures(product?.pictures, item?.pictures);
  const thumbnail = httpsUrl(item?.thumbnail);
  const domainId = product?.domain_id ?? item?.domain_id ?? null;
  const productAttributes = product?.attributes;
  const itemAttributes = item?.attributes;

  return {
    storeCode: ML_STORE_CODE,
    externalId,
    externalProductId: product?.id ?? item?.catalog_product_id ?? null,
    gtin: pickGtin(attributeValue('GTIN', productAttributes, itemAttributes)),
    title: title.slice(0, 500),
    description: null,
    brand: attributeValue('BRAND', productAttributes, itemAttributes)?.slice(0, 120) ?? null,
    model:
      (
        attributeValue('MODEL', productAttributes, itemAttributes) ??
        attributeValue('MPN', productAttributes, itemAttributes)
      )?.slice(0, 120) ?? null,
    url: itemUrl(externalId, item?.permalink),
    imageUrl: images[0] ?? thumbnail,
    images,
    price,
    originalPrice: originalPrice !== null && originalPrice > price ? originalPrice : null,
    currency,
    availability: mapAvailability(item?.status, item?.available_quantity),
    availableQuantity:
      item?.available_quantity !== null && item?.available_quantity !== undefined
        ? Math.max(0, Math.trunc(item.available_quantity))
        : null,
    condition: mapCondition(item?.condition ?? catalogItem?.condition),
    shippingCost: freeShipping === true ? 0 : null,
    freeShipping,
    sellerName: null,
    externalCategoryId: item?.category_id ?? catalogItem?.category_id ?? null,
    categorySlug: mapDomain(domainId),
    attributes: mapAttributes(productAttributes, itemAttributes),
    fetchedAt: fetchedAt.toISOString(),
  };
}
