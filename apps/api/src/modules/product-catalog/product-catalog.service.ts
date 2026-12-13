import { Injectable, Logger } from '@nestjs/common';
import type { NormalizedOffer, OfferSummary } from '@asistente-compras/shared';
import { DomainEventsService } from '../../infrastructure/events/domain-events.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import {
  OFFER_SUMMARY_INCLUDE,
  offerColumns,
  toDbAvailability,
  toOfferSummary,
} from './offer-mapper';
import { OFFER_UPDATED_EVENT, type OfferUpdatedEvent } from './product-catalog.constants';

/** Clave de una oferta dentro de una búsqueda: tienda + ID externo. */
export const offerKey = (storeCode: string, externalId: string): string =>
  `${storeCode}:${externalId}`;

/**
 * Persistencia de las ofertas que devuelven las tiendas (A3: se guardan las ofertas vistas,
 * no el catálogo completo). Registra historial de precio y avisa cambios con un evento.
 */
@Injectable()
export class ProductCatalogService {
  private readonly logger = new Logger(ProductCatalogService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: DomainEventsService,
  ) {}

  /**
   * Inserta o actualiza las ofertas. Devuelve `offerKey → offerId`. Si una oferta falla al
   * guardarse se registra y se omite: no debe tumbar la búsqueda entera.
   */
  async upsertOffers(
    offers: NormalizedOffer[],
    storeIds: ReadonlyMap<string, string>,
  ): Promise<Map<string, string>> {
    const ids = new Map<string, string>();
    for (const offer of offers) {
      const storeId = storeIds.get(offer.storeCode);
      if (!storeId) continue;
      try {
        ids.set(offerKey(offer.storeCode, offer.externalId), await this.upsertOne(offer, storeId));
      } catch (error) {
        this.logger.error(
          { err: error, storeCode: offer.storeCode, externalId: offer.externalId },
          'No se pudo guardar una oferta',
        );
      }
    }
    return ids;
  }

  private async upsertOne(offer: NormalizedOffer, storeId: string): Promise<string> {
    const columns = offerColumns(offer);
    const where = { storeId_externalId: { storeId, externalId: offer.externalId } };
    const previous = await this.prisma.productOffer.findUnique({
      where,
      select: { id: true, price: true, originalPrice: true, availability: true },
    });
    const availability = toDbAvailability(offer.availability);
    const changed =
      !previous ||
      previous.price.toNumber() !== offer.price ||
      (previous.originalPrice?.toNumber() ?? null) !== offer.originalPrice ||
      previous.availability !== availability;

    const saved = await this.prisma.$transaction(async (tx) => {
      const row = await tx.productOffer.upsert({
        where,
        create: { storeId, externalId: offer.externalId, ...columns },
        update: columns,
        select: { id: true },
      });
      await tx.productAttribute.deleteMany({ where: { offerId: row.id } });
      if (offer.attributes.length > 0) {
        await tx.productAttribute.createMany({
          data: offer.attributes.map((attribute) => ({ offerId: row.id, ...attribute })),
          skipDuplicates: true,
        });
      }
      if (changed) {
        await tx.priceHistory.create({
          data: {
            offerId: row.id,
            price: offer.price,
            originalPrice: offer.originalPrice,
            currency: offer.currency,
            availability,
            recordedAt: new Date(offer.fetchedAt),
          },
        });
      }
      return row;
    });

    if (previous && changed) {
      const event: OfferUpdatedEvent = {
        offerId: saved.id,
        previousPrice: previous.price.toNumber(),
        price: offer.price,
        previousAvailability: previous.availability,
        availability,
        currency: offer.currency,
      };
      this.events.emit(OFFER_UPDATED_EVENT, event);
    }
    return saved.id;
  }

  /** Ofertas en el orden pedido; las que no existen se omiten. */
  async getSummaries(ids: readonly string[]): Promise<OfferSummary[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.productOffer.findMany({
      where: { id: { in: [...ids] } },
      include: OFFER_SUMMARY_INCLUDE,
    });
    const byId = new Map(rows.map((row) => [row.id, toOfferSummary(row)]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }
}
