import {
  searchTokens,
  type NormalizedOffer,
  type ProductSearchQuery,
} from '@asistente-compras/shared';
import type Redis from 'ioredis';
import type { FeedStoreConfig } from '../../../../config/env.schema';
import type {
  Availability,
  ItemCondition,
  Prisma,
} from '../../../../infrastructure/prisma/generated/client';
import type { PrismaService } from '../../../../infrastructure/prisma/prisma.service';
import type {
  AvailabilityInfo,
  ProviderContext,
  ProviderHealth,
  ProviderSearchResult,
  StoreProvider,
} from '../../domain/store-provider';
import { readFeedStatus } from './feed-status';

const AVAILABILITY: Record<Availability, NormalizedOffer['availability']> = {
  IN_STOCK: 'in_stock',
  LOW_STOCK: 'low_stock',
  OUT_OF_STOCK: 'out_of_stock',
  PREORDER: 'unknown',
  UNKNOWN: 'unknown',
};

const CONDITION: Record<ItemCondition, NormalizedOffer['condition']> = {
  NEW: 'new',
  USED: 'used',
  REFURBISHED: 'refurbished',
  UNKNOWN: 'unknown',
};

type OfferRow = Prisma.ProductOfferGetPayload<{
  include: { attributes: true; product: { include: { category: true } } };
}>;

const OFFER_INCLUDE = { attributes: true, product: { include: { category: true } } } as const;

/** Texto plegado igual que `searchTokens` (sin tildes) para comparar con lo que llega. */
const FOLDED_TEXT = `translate(lower(o."title" || ' ' || coalesce(o."brand", '')), 'áéíóúüñàèìòù', 'aeiouunaeiou')`;

export function toTsQuery(text: string): string | null {
  const tokens = searchTokens(text)
    .map((token) => token.replace(/[^a-z0-9]/g, ''))
    .filter((token) => token.length >= 2)
    .slice(0, 12);
  return tokens.length ? tokens.map((token) => `${token}:*`).join(' | ') : null;
}

function toNormalized(row: OfferRow, code: string): NormalizedOffer {
  return {
    storeCode: code,
    externalId: row.externalId,
    externalProductId: row.externalProductId,
    gtin: null,
    title: row.title,
    description: row.description,
    brand: row.brand,
    model: null,
    url: row.url,
    imageUrl: row.imageUrl,
    images: row.images,
    price: Number(row.price),
    originalPrice: row.originalPrice === null ? null : Number(row.originalPrice),
    currency: row.currency,
    availability: AVAILABILITY[row.availability],
    availableQuantity: row.availableQuantity,
    condition: CONDITION[row.condition],
    shippingCost: row.shippingCost === null ? null : Number(row.shippingCost),
    freeShipping: row.freeShipping,
    sellerName: row.sellerName,
    externalCategoryId: row.externalCategoryId,
    categorySlug: row.product?.category?.slug ?? null,
    attributes: row.attributes.map((attribute) => ({
      key: attribute.key,
      label: attribute.label,
      valueText: attribute.valueText,
      valueNumber: attribute.valueNumber === null ? null : Number(attribute.valueNumber),
      unit: attribute.unit,
    })),
    fetchedAt: row.fetchedAt.toISOString(),
  };
}

/**
 * Tienda que entrega su catálogo como feed autorizado (INTEGRATIONS.md §5). No llama a la
 * tienda al buscar: `FeedImportService` importa el feed a `ProductOffer` cada
 * `refreshMinutes` y aquí se busca en esa copia con Postgres. Por eso es el único conector que
 * lee la BD, y solo las ofertas de su propia tienda.
 */
export class FeedStoreProvider implements StoreProvider {
  readonly code: string;
  readonly capabilities = { search: true, details: true, availability: true, shippingCost: true };
  private storeId: string | null = null;

  constructor(
    private readonly feed: FeedStoreConfig,
    private readonly prisma: PrismaService,
    private readonly redis: Redis,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.code = feed.code;
  }

  private async resolveStoreId(): Promise<string | null> {
    if (this.storeId) return this.storeId;
    const store = await this.prisma.store.findUnique({
      where: { code: this.code },
      select: { id: true },
    });
    this.storeId = store?.id ?? null;
    return this.storeId;
  }

  async searchProducts(
    query: ProductSearchQuery,
    ctx: ProviderContext,
  ): Promise<ProviderSearchResult> {
    const storeId = await this.resolveStoreId();
    const tsQuery = toTsQuery(query.text);
    if (!storeId || !tsQuery) return { offers: [], total: 0, hasMore: false, warnings: [] };
    // Solo lo que vino en la última importación buena (las ofertas activas tienen esa fecha;
    // las que salieron del feed quedaron con una anterior). Se lee de la BD y no de Redis
    // para que la búsqueda siga funcionando aunque Redis pierda el estado.
    const latest = await this.prisma.productOffer.aggregate({
      where: { storeId },
      _max: { fetchedAt: true },
    });
    const since = latest._max.fetchedAt;
    if (!since) return { offers: [], total: 0, hasMore: false, warnings: [] };
    const category = query.categorySlug ?? null;
    const maxPrice = query.budget?.max ?? null;
    const rows = await this.prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT o."id"
         FROM "ProductOffer" o
         LEFT JOIN "Product" p ON p."id" = o."productId"
         LEFT JOIN "Category" c ON c."id" = p."categoryId",
         to_tsquery('simple', $2) q
        WHERE o."storeId" = $1::uuid
          AND o."fetchedAt" >= $3
          AND to_tsvector('simple', ${FOLDED_TEXT}) @@ q
          AND ($4::text IS NULL OR c."slug" = $4 OR c."slug" LIKE $4 || '/%')
          AND ($5::numeric IS NULL OR o."price" <= $5)
        ORDER BY ts_rank(to_tsvector('simple', ${FOLDED_TEXT}), q) DESC, o."price" ASC
        LIMIT $6`,
      storeId,
      tsQuery,
      since,
      category,
      maxPrice,
      ctx.limit + 1,
    );
    const ids = rows.map((row) => row.id).slice(0, ctx.limit);
    const found = await this.prisma.productOffer.findMany({
      where: { id: { in: ids } },
      include: OFFER_INCLUDE,
    });
    const byId = new Map(found.map((row) => [row.id, row]));
    const offers = ids.flatMap((id) => {
      const row = byId.get(id);
      return row ? [toNormalized(row, this.code)] : [];
    });
    const warnings: string[] = [];
    const ageMinutes = (this.now().getTime() - since.getTime()) / 60_000;
    if (ageMinutes > this.feed.refreshMinutes * 3) {
      warnings.push(
        `Los datos de ${this.feed.name} son de hace más de ${String(Math.floor(ageMinutes / 60))} h`,
      );
    }
    return { offers, hasMore: rows.length > ctx.limit, warnings };
  }

  async getProductDetails(externalId: string): Promise<NormalizedOffer | null> {
    const storeId = await this.resolveStoreId();
    if (!storeId) return null;
    const row = await this.prisma.productOffer.findUnique({
      where: { storeId_externalId: { storeId, externalId } },
      include: OFFER_INCLUDE,
    });
    return row ? toNormalized(row, this.code) : null;
  }

  async getAvailability(externalIds: string[]): Promise<AvailabilityInfo[]> {
    const storeId = await this.resolveStoreId();
    if (!storeId || !externalIds.length) return [];
    const rows = await this.prisma.productOffer.findMany({
      where: { storeId, externalId: { in: externalIds } },
      select: { externalId: true, availability: true, price: true, fetchedAt: true },
    });
    return rows.map((row) => ({
      externalId: row.externalId,
      availability: AVAILABILITY[row.availability],
      price: Number(row.price),
      fetchedAt: row.fetchedAt.toISOString(),
    }));
  }

  async healthCheck(): Promise<ProviderHealth> {
    const status = await readFeedStatus(this.redis, this.code);
    if (!status) return { ok: false, message: 'El feed todavía no se importó' };
    if (!status.ok) return { ok: false, message: status.error ?? 'Falló la última importación' };
    return { ok: true };
  }
}
