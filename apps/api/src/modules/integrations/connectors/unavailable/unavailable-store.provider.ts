import type { NormalizedOffer } from '@asistente-compras/shared';
import { ProviderUnavailableError } from '../../domain/provider-errors';
import type {
  AvailabilityInfo,
  ProviderHealth,
  ProviderSearchResult,
  StoreProvider,
} from '../../domain/store-provider';

/**
 * Tienda sin mecanismo de acceso autorizado (Falabella, Sodimac; INTEGRATIONS.md §3-4).
 * Implementa la interfaz para que activarla después sea cambiar esta clase y el estado de la
 * tienda, sin tocar el motor. El registro no la consulta mientras su estado sea UNAVAILABLE.
 */
export class UnavailableStoreProvider implements StoreProvider {
  readonly capabilities = {
    search: false,
    details: false,
    availability: false,
    shippingCost: false,
  };

  constructor(readonly code: string) {}

  searchProducts(): Promise<ProviderSearchResult> {
    return Promise.reject(new ProviderUnavailableError(this.code));
  }

  getProductDetails(): Promise<NormalizedOffer | null> {
    return Promise.reject(new ProviderUnavailableError(this.code));
  }

  getAvailability(): Promise<AvailabilityInfo[]> {
    return Promise.reject(new ProviderUnavailableError(this.code));
  }

  healthCheck(): Promise<ProviderHealth> {
    return Promise.resolve({ ok: false, message: 'Sin integración autorizada' });
  }
}
