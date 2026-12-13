import { Injectable } from '@nestjs/common';
import type { ProductSearchQuery, SearchResponse } from '@asistente-compras/shared';

export interface SearchContext {
  userId?: string | undefined;
  conversationId?: string | undefined;
  source: 'chat' | 'catalog';
  signal?: AbortSignal | undefined;
}

/**
 * Búsqueda de productos en las tiendas. Fase 4: stub que no consulta ninguna tienda; la
 * Fase 5 lo reemplaza por el fan-out real con caché, timeouts y circuit breaker.
 */
@Injectable()
export class ProductSearchService {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- el stub ignora el contexto
  search(query: ProductSearchQuery, context: SearchContext): Promise<SearchResponse> {
    return Promise.resolve({
      searchId: null,
      query,
      results: [],
      total: 0,
      page: query.page,
      pageSize: query.pageSize,
      hasMore: false,
      storeStatuses: [],
      fromCache: false,
    });
  }
}
