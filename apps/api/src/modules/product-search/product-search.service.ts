import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  NormalizedOfferSchema,
  type NormalizedOffer,
  type ProductSearchQuery,
  type SearchResponse,
  type StoreSearchStatus,
} from '@asistente-compras/shared';
import type Redis from 'ioredis';
import type { Env } from '../../config/env.schema';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { REDIS_CLIENT } from '../../infrastructure/redis/redis.constants';
import { ProviderError, StoreProviderRegistry, type SearchTarget } from '../integrations';
import { ProductCatalogService, offerKey } from '../product-catalog';
import { CircuitBreaker } from './internal/circuit-breaker';
import { filterOffers } from './internal/offer-filter';
import { criteriaHash } from './internal/query-hash';
import {
  collapseSameVariant,
  dedupeOffers,
  rankOffers,
  type RankedOffer,
} from './internal/ranking';
import { withRetry } from './internal/retry';
import { SearchCache, type CachedSearch } from './internal/search-cache';

export interface SearchContext {
  userId?: string | undefined;
  conversationId?: string | undefined;
  source: 'chat' | 'catalog';
  signal?: AbortSignal | undefined;
  requestId?: string | undefined;
}

interface StoreOutcome {
  offers: NormalizedOffer[];
  status: StoreSearchStatus;
}

/** Máximo de resultados rankeados que se guardan y se cachean por búsqueda. */
export const MAX_RANKED_RESULTS = 200;
/** Si alguna tienda falló, la caché dura poco: que se vuelva a intentar pronto. */
const PARTIAL_CACHE_TTL_SECONDS = 60;

class StoreTimeoutError extends Error {
  constructor() {
    super('Tiempo de la tienda agotado');
    this.name = 'StoreTimeoutError';
  }
}

/**
 * Motor de búsqueda federada (ARCHITECTURE.md §5.1). Lo usan el catálogo y la tool
 * `search_products` del chat. Consulta las tiendas en paralelo con timeout, reintentos y
 * circuit breaker; filtra, deduplica y rankea; guarda las ofertas y cachea el ranking.
 */
@Injectable()
export class ProductSearchService {
  private readonly logger = new Logger(ProductSearchService.name);
  private readonly cache: SearchCache;
  /** Búsquedas en curso por hash de criterios (solo este proceso). */
  private readonly inFlight = new Map<string, Promise<CachedSearch>>();
  private readonly circuit: CircuitBreaker;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly perStoreLimit: number;
  private readonly cacheTtl: number;

  constructor(
    private readonly registry: StoreProviderRegistry,
    private readonly catalog: ProductCatalogService,
    private readonly prisma: PrismaService,
    @Inject(REDIS_CLIENT) redis: Redis,
    config: ConfigService<Env, true>,
  ) {
    this.cache = new SearchCache(redis);
    this.timeoutMs = config.get('SEARCH_STORE_TIMEOUT_MS', { infer: true });
    this.maxRetries = config.get('SEARCH_MAX_RETRIES', { infer: true });
    this.perStoreLimit = config.get('SEARCH_MAX_RESULTS_PER_STORE', { infer: true });
    this.cacheTtl = config.get('SEARCH_CACHE_TTL_SECONDS', { infer: true });
    this.circuit = new CircuitBreaker(redis, {
      threshold: config.get('CIRCUIT_FAILURE_THRESHOLD', { infer: true }),
      openMs: config.get('CIRCUIT_OPEN_SECONDS', { infer: true }) * 1000,
      failureWindowMs: 10 * 60_000,
    });
  }

  async search(query: ProductSearchQuery, context: SearchContext): Promise<SearchResponse> {
    const hash = criteriaHash(query);
    const { entry, fromCache } = await this.loadEntry(query, hash, context);

    const start = (query.page - 1) * query.pageSize;
    const pageIds = entry.offerIds.slice(start, start + query.pageSize);
    // Los datos de cada oferta salen de la BD aunque el ranking venga de caché: así reflejan
    // el último refresco de precio.
    const results = await this.catalog.getSummaries(pageIds);
    return {
      searchId: entry.searchId,
      query,
      results,
      total: entry.offerIds.length,
      page: query.page,
      pageSize: query.pageSize,
      hasMore: start + query.pageSize < entry.offerIds.length,
      storeStatuses: entry.storeStatuses,
      fromCache,
    };
  }

  /**
   * Ranking de la búsqueda: de caché, de una búsqueda igual que ya está en curso en este
   * proceso, o consultando las tiendas. Sin lo segundo, N personas buscando lo mismo con la
   * caché vacía disparaban N consultas a las tiendas y N guardados en paralelo, y el pool de
   * PostgreSQL se agotaba (lo mostró la prueba de carga de la Fase 12).
   */
  private async loadEntry(
    query: ProductSearchQuery,
    hash: string,
    context: SearchContext,
  ): Promise<{ entry: CachedSearch; fromCache: boolean }> {
    const cached = this.cacheTtl > 0 ? await this.cache.get(hash) : null;
    if (cached) return { entry: cached, fromCache: true };

    const pending = this.inFlight.get(hash);
    if (pending) {
      try {
        return { entry: await pending, fromCache: false };
      } catch (error) {
        // La búsqueda compartida falló o la canceló quien la empezó: si esta petición sigue
        // viva, busca por su cuenta.
        if (context.signal?.aborted) throw error;
      }
    }

    const run = this.runSearch(query, hash, context).finally(() => {
      if (this.inFlight.get(hash) === run) this.inFlight.delete(hash);
    });
    this.inFlight.set(hash, run);
    return { entry: await run, fromCache: false };
  }

  private async runSearch(
    query: ProductSearchQuery,
    hash: string,
    context: SearchContext,
  ): Promise<CachedSearch> {
    const plan = await this.registry.planSearch(query.stores);
    const requestId = context.requestId ?? randomUUID();
    const outcomes = await Promise.all(
      plan.targets.map((target) => this.searchStore(target, query, requestId, context.signal)),
    );
    if (context.signal?.aborted) throw context.signal.reason as Error;

    const offers = dedupeOffers(outcomes.flatMap((outcome) => outcome.offers));
    const { kept, discarded } = filterOffers(offers, query);
    const ranked = rankOffers(kept, query).slice(0, MAX_RANKED_RESULTS);
    const storeIds = new Map(plan.targets.map(({ store }) => [store.code, store.id]));
    const ids = await this.catalog.upsertOffers(
      ranked.map(({ offer }) => offer),
      storeIds,
    );
    const persisted = collapseSameVariant(
      ranked.flatMap((item) => {
        const saved = ids.get(offerKey(item.offer.storeCode, item.offer.externalId));
        return saved ? [{ ...item, ...saved }] : [];
      }),
    );
    this.catalog.refreshRelationsInBackground([
      ...new Set(persisted.flatMap((item) => (item.productId ? [item.productId] : []))),
    ]);
    const storeStatuses = [...outcomes.map((outcome) => outcome.status), ...plan.skipped];
    this.logger.log(
      {
        requestId,
        hash,
        received: offers.length,
        kept: kept.length,
        discarded,
        stores: storeStatuses,
      },
      'Búsqueda en tiendas',
    );

    const searchId = await this.saveSearch(query, hash, context, persisted, storeStatuses);
    const entry: CachedSearch = {
      searchId,
      offerIds: persisted.map((item) => item.id),
      storeStatuses,
    };
    const okCount = outcomes.filter((outcome) => outcome.status.status === 'ok').length;
    if (okCount > 0) {
      const ttl =
        okCount === outcomes.length
          ? this.cacheTtl
          : Math.min(this.cacheTtl, PARTIAL_CACHE_TTL_SECONDS);
      await this.cache.set(hash, entry, ttl);
    }
    return entry;
  }

  private async searchStore(
    { provider, store }: SearchTarget,
    query: ProductSearchQuery,
    requestId: string,
    parentSignal: AbortSignal | undefined,
  ): Promise<StoreOutcome> {
    const started = Date.now();
    const status = (
      value: StoreSearchStatus['status'],
      message?: string,
      resultCount = 0,
    ): StoreSearchStatus => ({
      storeCode: store.code,
      storeName: store.name,
      status: value,
      ...(message ? { message } : {}),
      resultCount,
      durationMs: Date.now() - started,
    });

    if ((await this.circuit.remainingOpenMs(store.code)) > 0) {
      return {
        offers: [],
        status: status(
          'skipped',
          `${store.name} no está respondiendo; la volveremos a consultar en unos minutos.`,
        ),
      };
    }

    const timeout = new AbortController();
    const timer = setTimeout(() => {
      timeout.abort(new StoreTimeoutError());
    }, this.timeoutMs);
    const signal = parentSignal ? AbortSignal.any([parentSignal, timeout.signal]) : timeout.signal;
    // Por si el conector ignora la señal: la carrera garantiza que nunca se pasa del tiempo.
    const aborted = new Promise<never>((_, reject) => {
      signal.addEventListener(
        'abort',
        () => {
          reject(signal.reason as Error);
        },
        { once: true },
      );
    });
    aborted.catch(() => undefined);

    try {
      const result = await Promise.race([
        withRetry(
          () =>
            provider.searchProducts(
              { ...query, page: 1 },
              { signal, requestId, limit: this.perStoreLimit },
            ),
          { maxRetries: this.maxRetries, deadline: started + this.timeoutMs, signal },
        ),
        aborted,
      ]);
      await this.circuit.onSuccess(store.code);
      const valid = this.validOffers(result.offers, store.code, requestId);
      return {
        offers: valid,
        status: status('ok', result.warnings.join(' ') || undefined, valid.length),
      };
    } catch (error) {
      if (parentSignal?.aborted) return { offers: [], status: status('skipped') };
      if (
        error instanceof ProviderError &&
        (error.kind === 'unavailable' || error.kind === 'not_configured')
      ) {
        return {
          offers: [],
          status: status(
            'not_configured',
            `Aún no tenemos acceso autorizado a los productos de ${store.name}.`,
          ),
        };
      }
      const timedOut = timeout.signal.aborted;
      await this.circuit.onFailure(
        store.code,
        error instanceof ProviderError ? error.openCircuitForMs : undefined,
      );
      this.logger.warn(
        { err: error, store: store.code, requestId, timedOut },
        'Falló la búsqueda en una tienda',
      );
      return {
        offers: [],
        status: timedOut
          ? status('timeout', `${store.name} no respondió a tiempo.`)
          : status('error', `No pudimos consultar ${store.name} en este momento.`),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /** Lo que viene de una tienda es dato externo: se valida con zod y se descarta lo inválido. */
  private validOffers(
    offers: NormalizedOffer[],
    storeCode: string,
    requestId: string,
  ): NormalizedOffer[] {
    return offers.filter((offer) => {
      const parsed = NormalizedOfferSchema.safeParse(offer);
      if (parsed.success && offer.storeCode === storeCode) return true;
      this.logger.warn(
        {
          store: storeCode,
          requestId,
          externalId: offer.externalId,
          issues: parsed.error?.issues.slice(0, 3),
        },
        'Oferta inválida descartada',
      );
      return false;
    });
  }

  private async saveSearch(
    query: ProductSearchQuery,
    hash: string,
    context: SearchContext,
    ranked: (RankedOffer & { id: string })[],
    storeStatuses: StoreSearchStatus[],
  ): Promise<string | null> {
    try {
      const saved = await this.prisma.searchQuery.create({
        data: {
          userId: context.userId ?? null,
          conversationId: context.conversationId ?? null,
          source: context.source === 'chat' ? 'CHAT' : 'CATALOG',
          text: query.text,
          criteria: query,
          criteriaHash: hash,
          storeStatuses,
          totalResults: ranked.length,
          results: {
            createMany: {
              data: ranked.map((item, index) => ({
                offerId: item.id,
                rank: index + 1,
                score: item.score,
                priceAtSearch: item.offer.price,
              })),
            },
          },
        },
        select: { id: true },
      });
      return saved.id;
    } catch (error) {
      // El registro es analítica: si falla, la búsqueda sigue.
      this.logger.error({ err: error }, 'No se pudo registrar la búsqueda');
      return null;
    }
  }
}
