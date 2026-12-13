import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NormalizedOffer, ProductSearchQuery } from '@asistente-compras/shared';
import type { Env } from '../../../../config/env.schema';
import { ProviderError } from '../../domain/provider-errors';
import type {
  AvailabilityInfo,
  ProviderContext,
  ProviderHealth,
  ProviderSearchResult,
  StoreProvider,
  StoreProviderCapabilities,
} from '../../domain/store-provider';
import { ML_STORE_CODE, toNormalizedOffer } from './ml-mapper';
import {
  MlCatalogItemSchema,
  MlCatalogItemsResponseSchema,
  MlCatalogProductSchema,
  MlCatalogSearchResponseSchema,
  MlItemSchema,
  MlMultigetResponseSchema,
  MlSiteSearchResponseSchema,
  type MlCatalogItem,
  type MlCatalogProduct,
  type MlItem,
} from './ml.schemas';
import { MercadoLibreClient } from './mercadolibre.client';

/** Un 403 de la búsqueda pública la apaga 6 h (INTEGRATIONS.md §2.2). */
const PUBLIC_SEARCH_403_PAUSE_MS = 6 * 60 * 60 * 1000;
const MULTIGET_BATCH = 20;
const CATALOG_WARNING =
  'Mercado Libre: solo se buscan productos de su catálogo; muchos muebles de fabricantes pequeños no aparecen.';

/** Ejecuta `run` sobre los elementos con a lo sumo `concurrency` a la vez, en orden. */
async function mapLimit<T, R>(
  items: T[],
  concurrency: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

function parseList<T>(
  schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
  values: unknown[],
): T[] {
  const parsed: T[] = [];
  for (const value of values) {
    const result = schema.safeParse(value);
    if (result.success) parsed.push(result.data);
  }
  return parsed;
}

function priceParams(query: ProductSearchQuery): string {
  const min = query.budget?.min;
  const max = query.budget?.max;
  if (min === undefined && max === undefined) return '';
  return `&price=${min === undefined ? '*' : String(min)}-${max === undefined ? '*' : String(max)}`;
}

/**
 * Conector de Mercado Libre Perú (INTEGRATIONS.md §2.2):
 * 1. Por defecto busca en el **catálogo** (`/products/search` → `/products/{id}/items`) y
 *    completa cada ítem con `/items?ids=` (permalink, stock, atributos).
 * 2. Con `ML_PUBLIC_SEARCH_ENABLED=true` usa `/sites/MPE/search`; un 403 abre el circuito 6 h.
 * Sin `ML_CLIENT_ID`/`ML_CLIENT_SECRET` no busca y la tienda sale como "no configurada".
 */
@Injectable()
export class MercadoLibreStoreProvider implements StoreProvider {
  readonly code = ML_STORE_CODE;
  readonly capabilities: StoreProviderCapabilities;
  private readonly logger = new Logger(MercadoLibreStoreProvider.name);
  private readonly siteId: string;
  private readonly publicSearch: boolean;
  private readonly productsPerSearch: number;
  private readonly itemsPerProduct: number;
  /** Hasta cuándo no se intenta la búsqueda pública tras un 403 (por proceso). */
  private publicSearchPausedUntil = 0;

  constructor(
    private readonly client: MercadoLibreClient,
    config: ConfigService<Env, true>,
  ) {
    this.siteId = config.get('ML_SITE_ID', { infer: true });
    this.publicSearch = config.get('ML_PUBLIC_SEARCH_ENABLED', { infer: true });
    this.productsPerSearch = config.get('ML_CATALOG_PRODUCTS_PER_SEARCH', { infer: true });
    this.itemsPerProduct = config.get('ML_ITEMS_PER_PRODUCT', { infer: true });
    const configured = client.configured;
    this.capabilities = {
      search: configured,
      details: configured,
      availability: configured,
      shippingCost: false,
    };
  }

  async searchProducts(
    query: ProductSearchQuery,
    ctx: ProviderContext,
  ): Promise<ProviderSearchResult> {
    if (this.publicSearch && Date.now() >= this.publicSearchPausedUntil) {
      try {
        return await this.searchPublic(query, ctx);
      } catch (error) {
        // Búsqueda pública cerrada: se pausa 6 h y se sigue con el catálogo en esta misma búsqueda.
        if (!(error instanceof ProviderError) || error.status !== 403) throw error;
        this.publicSearchPausedUntil = Date.now() + PUBLIC_SEARCH_403_PAUSE_MS;
        this.logger.warn('ML devolvió 403 en la búsqueda pública; se usa el catálogo por 6 h');
      }
    }
    return this.searchCatalog(query, ctx);
  }

  async getProductDetails(
    externalId: string,
    ctx: ProviderContext,
  ): Promise<NormalizedOffer | null> {
    const [item] = await this.multiget([externalId], ctx);
    return item ? toNormalizedOffer({ item, fetchedAt: new Date() }) : null;
  }

  async getAvailability(externalIds: string[], ctx: ProviderContext): Promise<AvailabilityInfo[]> {
    const items = await this.multiget(externalIds, ctx);
    const fetchedAt = new Date();
    return items.flatMap((item) => {
      const offer = toNormalizedOffer({ item, fetchedAt });
      return offer
        ? [
            {
              externalId: offer.externalId,
              availability: offer.availability,
              price: offer.price,
              fetchedAt: offer.fetchedAt,
            },
          ]
        : [];
    });
  }

  async healthCheck(): Promise<ProviderHealth> {
    if (!this.client.configured) return { ok: false, message: 'Sin credenciales de ML' };
    try {
      await this.client.ping(AbortSignal.timeout(5000));
      return { ok: true };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'Error desconocido' };
    }
  }

  private async searchPublic(
    query: ProductSearchQuery,
    ctx: ProviderContext,
  ): Promise<ProviderSearchResult> {
    const limit = Math.min(ctx.limit, 50);
    const path = `/sites/${this.siteId}/search?q=${encodeURIComponent(query.text)}&limit=${String(limit)}${priceParams(query)}`;
    const response = await this.client.get(path, MlSiteSearchResponseSchema, {
      signal: ctx.signal,
    });
    const fetchedAt = new Date();
    const offers = parseList(MlItemSchema, response.results).flatMap((item) => {
      const offer = toNormalizedOffer({ item, fetchedAt });
      return offer ? [offer] : [];
    });
    const total = response.paging?.total ?? undefined;
    return { offers, total, hasMore: total !== undefined && total > offers.length, warnings: [] };
  }

  private async searchCatalog(
    query: ProductSearchQuery,
    ctx: ProviderContext,
  ): Promise<ProviderSearchResult> {
    const path = `/products/search?status=active&site_id=${this.siteId}&q=${encodeURIComponent(query.text)}&limit=${String(this.productsPerSearch)}`;
    const response = await this.client.get(path, MlCatalogSearchResponseSchema, {
      signal: ctx.signal,
    });
    const products = parseList(MlCatalogProductSchema, response.results).filter(
      (p) => !p.status || p.status === 'active',
    );

    // Ofertas de cada producto. Si falla un producto se sigue con los demás.
    const failures: unknown[] = [];
    const perProduct = await mapLimit(products, 3, async (product) => {
      try {
        const items = await this.client.get(
          `/products/${encodeURIComponent(product.id)}/items?limit=${String(this.itemsPerProduct)}`,
          MlCatalogItemsResponseSchema,
          { signal: ctx.signal },
        );
        return parseList(MlCatalogItemSchema, items.results).map((catalogItem) => ({
          product,
          catalogItem,
        }));
      } catch (error) {
        if (ctx.signal.aborted) throw error;
        // 404 = producto sin ofertas activas; no es un fallo de la tienda.
        if (!(error instanceof ProviderError && error.status === 404)) failures.push(error);
        return [];
      }
    });
    if (products.length > 0 && failures.length === products.length) throw failures[0];

    const pairs = perProduct.flat().slice(0, ctx.limit);
    const details = await this.multigetSafe(
      pairs.map((p) => p.catalogItem.item_id),
      ctx,
    );
    const fetchedAt = new Date();
    const offers = pairs.flatMap(
      ({ product, catalogItem }: { product: MlCatalogProduct; catalogItem: MlCatalogItem }) => {
        const offer = toNormalizedOffer({
          product,
          catalogItem,
          item: details.get(catalogItem.item_id),
          fetchedAt,
        });
        return offer ? [offer] : [];
      },
    );
    const total = response.paging?.total ?? undefined;
    return {
      offers,
      total,
      hasMore: total !== undefined && total > products.length,
      warnings: [CATALOG_WARNING],
    };
  }

  /** Detalle de ítems; si falla, se devuelven las ofertas con los datos del catálogo. */
  private async multigetSafe(ids: string[], ctx: ProviderContext): Promise<Map<string, MlItem>> {
    try {
      return new Map((await this.multiget(ids, ctx)).map((item) => [item.id, item]));
    } catch (error) {
      if (ctx.signal.aborted) throw error;
      this.logger.warn(
        { err: error, requestId: ctx.requestId },
        'Falló /items de ML; se usan datos del catálogo',
      );
      return new Map();
    }
  }

  private async multiget(ids: string[], ctx: ProviderContext): Promise<MlItem[]> {
    const unique = [...new Set(ids)];
    const batches: string[][] = [];
    for (let i = 0; i < unique.length; i += MULTIGET_BATCH)
      batches.push(unique.slice(i, i + MULTIGET_BATCH));
    const results = await mapLimit(batches, 2, (batch) =>
      this.client.get(
        `/items?ids=${batch.map(encodeURIComponent).join(',')}`,
        MlMultigetResponseSchema,
        {
          signal: ctx.signal,
        },
      ),
    );
    return results.flat().flatMap((entry) => {
      if (entry.code !== 200) return [];
      const item = MlItemSchema.safeParse(entry.body);
      return item.success ? [item.data] : [];
    });
  }
}
