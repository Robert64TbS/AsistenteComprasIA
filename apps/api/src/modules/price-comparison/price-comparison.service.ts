import { HttpStatus, Injectable } from '@nestjs/common';
import type { CompareRequest, Comparison } from '@asistente-compras/shared';
import { DomainError } from '../../common/errors/domain-error';
import { ProductCatalogService } from '../product-catalog/product-catalog.service';
import { buildComparison } from './internal/build-comparison';

/** Compara ofertas ya guardadas. No llama a las tiendas ni a la IA. */
@Injectable()
export class PriceComparisonService {
  constructor(private readonly catalog: ProductCatalogService) {}

  async compare(request: CompareRequest, now = new Date()): Promise<Comparison> {
    const found = await this.catalog.getSummaries(request.offerIds);
    const byId = new Map(found.map((offer) => [offer.id, offer]));
    const missing = request.offerIds.filter((id) => !byId.has(id));
    if (missing.length) {
      throw new DomainError(
        'OFFER_NOT_FOUND',
        'Alguna de las ofertas ya no existe',
        HttpStatus.NOT_FOUND,
        missing,
      );
    }
    // Las columnas siguen el orden en que se pidieron.
    const offers = request.offerIds.flatMap((id) => {
      const offer = byId.get(id);
      return offer ? [offer] : [];
    });
    return buildComparison(offers, request.preferences, now);
  }
}
