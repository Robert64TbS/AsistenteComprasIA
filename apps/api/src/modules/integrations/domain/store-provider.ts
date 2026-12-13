import type { NormalizedOffer, ProductSearchQuery } from '@asistente-compras/shared';

/** Contexto de una llamada a un conector (INTEGRATIONS.md §1). */
export interface ProviderContext {
  /** Se aborta al vencer el timeout de la tienda o si el cliente se va. */
  signal: AbortSignal;
  requestId: string;
  /** Máximo de ofertas que el motor va a usar de esta tienda. */
  limit: number;
}

export interface ProviderSearchResult {
  offers: NormalizedOffer[];
  /** Total que informa la tienda, si lo informa. */
  total?: number | undefined;
  hasMore: boolean;
  /** Avisos para el usuario, p. ej. "búsqueda limitada a productos de catálogo". */
  warnings: string[];
}

export interface AvailabilityInfo {
  externalId: string;
  availability: NormalizedOffer['availability'];
  price: number | null;
  fetchedAt: string;
}

export interface ProviderHealth {
  ok: boolean;
  message?: string | undefined;
}

export interface StoreProviderCapabilities {
  search: boolean;
  details: boolean;
  availability: boolean;
  shippingCost: boolean;
}

/**
 * Contrato común de los conectores de tienda. Los conectores no conocen la BD ni el motor:
 * reciben un `ProductSearchQuery` y devuelven `NormalizedOffer[]`.
 */
export interface StoreProvider {
  readonly code: string;
  readonly capabilities: StoreProviderCapabilities;
  searchProducts(query: ProductSearchQuery, ctx: ProviderContext): Promise<ProviderSearchResult>;
  getProductDetails(externalId: string, ctx: ProviderContext): Promise<NormalizedOffer | null>;
  getAvailability(externalIds: string[], ctx: ProviderContext): Promise<AvailabilityInfo[]>;
  healthCheck(): Promise<ProviderHealth>;
}
