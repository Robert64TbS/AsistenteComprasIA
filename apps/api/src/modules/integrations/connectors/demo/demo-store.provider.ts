import {
  foldText,
  searchTokens,
  type NormalizedAttribute,
  type NormalizedOffer,
  type ProductSearchQuery,
} from '@asistente-compras/shared';
import type {
  AvailabilityInfo,
  ProviderContext,
  ProviderHealth,
  ProviderSearchResult,
  StoreProvider,
} from '../../domain/store-provider';
import { DEMO_STORE_CODE } from '../../integrations.constants';
import {
  DEMO_ATTRIBUTE_LABELS,
  DEMO_CATEGORY_WORDS,
  DEMO_ITEMS,
  type DemoItem,
} from './demo-fixtures';

/** EAN-13 a partir de sus 12 primeros dígitos. */
export function ean13(base12: string): string {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(base12[i]) * (i % 2 === 0 ? 1 : 3);
  return `${base12}${String((10 - (sum % 10)) % 10)}`;
}

function toAttributes(attrs: DemoItem['attrs']): NormalizedAttribute[] {
  return Object.entries(attrs).map(([key, value]) => ({
    key,
    label: DEMO_ATTRIBUTE_LABELS[key]?.label ?? key,
    valueText: typeof value === 'string' ? value : null,
    valueNumber: typeof value === 'number' ? value : null,
    unit: DEMO_ATTRIBUTE_LABELS[key]?.unit ?? null,
  }));
}

export function demoItemToOffer(item: DemoItem, fetchedAt: Date): NormalizedOffer {
  return {
    storeCode: DEMO_STORE_CODE,
    externalId: item.id,
    externalProductId: item.catalogId ?? null,
    gtin: item.ean12 ? ean13(item.ean12) : null,
    title: item.title,
    description: null,
    brand: item.brand,
    model: item.model,
    url: `https://example.com/demo/${item.id.toLowerCase()}`,
    imageUrl: null,
    images: [],
    price: item.price,
    originalPrice: item.originalPrice ?? null,
    currency: 'PEN',
    availability: item.availability ?? 'in_stock',
    availableQuantity: null,
    condition: item.condition ?? 'new',
    shippingCost: item.shipping ?? null,
    freeShipping: item.shipping === undefined ? null : item.shipping === 0,
    sellerName: item.seller,
    externalCategoryId: item.category,
    categorySlug: item.category,
    attributes: toAttributes(item.attrs),
    fetchedAt: fetchedAt.toISOString(),
  };
}

/** Texto en el que se busca: título, marca, modelo, categoría y sus sinónimos, atributos. */
function haystack(item: DemoItem): Set<string> {
  const parts = [
    item.title,
    item.brand,
    item.model ?? '',
    item.category.replace('/', ' '),
    ...(DEMO_CATEGORY_WORDS[item.category] ?? []),
    ...Object.values(item.attrs).map(String),
  ];
  return new Set(foldText(parts.join(' ')).split(' '));
}

/**
 * Tienda de demostración (D2). Busca en memoria sobre `DEMO_ITEMS` con la misma interfaz que
 * un conector real, para desarrollar la UI y el comparador sin depender de Mercado Libre.
 */
export class DemoStoreProvider implements StoreProvider {
  readonly code = DEMO_STORE_CODE;
  readonly capabilities = { search: true, details: true, availability: true, shippingCost: true };
  private readonly index = DEMO_ITEMS.map((item) => ({ item, words: haystack(item) }));

  constructor(private readonly now: () => Date = () => new Date()) {}

  searchProducts(query: ProductSearchQuery, ctx: ProviderContext): Promise<ProviderSearchResult> {
    const tokens = searchTokens(query.text);
    const matches = this.index
      .filter(({ item, words }) => {
        if (query.categorySlug && !item.category.startsWith(query.categorySlug)) return false;
        // Basta con una palabra que coincida (también por prefijo: "refri" → "refrigeradora");
        // el motor ordena por cuántas coinciden.
        return tokens.some((token) =>
          [...words].some(
            (word) => word === token || (token.length >= 4 && word.startsWith(token)),
          ),
        );
      })
      .map(({ item }) => demoItemToOffer(item, this.now()));
    return Promise.resolve({
      offers: matches.slice(0, ctx.limit),
      total: matches.length,
      hasMore: matches.length > ctx.limit,
      warnings: [],
    });
  }

  getProductDetails(externalId: string): Promise<NormalizedOffer | null> {
    const item = DEMO_ITEMS.find((candidate) => candidate.id === externalId);
    return Promise.resolve(item ? demoItemToOffer(item, this.now()) : null);
  }

  getAvailability(externalIds: string[]): Promise<AvailabilityInfo[]> {
    const fetchedAt = this.now().toISOString();
    return Promise.resolve(
      DEMO_ITEMS.filter((item) => externalIds.includes(item.id)).map((item) => ({
        externalId: item.id,
        availability: item.availability ?? 'in_stock',
        price: item.price,
        fetchedAt,
      })),
    );
  }

  healthCheck(): Promise<ProviderHealth> {
    return Promise.resolve({ ok: true });
  }
}
