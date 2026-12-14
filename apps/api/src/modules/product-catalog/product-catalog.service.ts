import { Injectable, Logger } from '@nestjs/common';
import type { NormalizedOffer, OfferSummary, PriceHistory } from '@asistente-compras/shared';
import { DomainEventsService } from '../../infrastructure/events/domain-events.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import {
  availabilityFromDb,
  OFFER_SUMMARY_INCLUDE,
  offerColumns,
  toDbAvailability,
  toOfferSummary,
} from './offer-mapper';
import { ProductMatchingService } from './matching/product-matching.service';
import { OFFER_UPDATED_EVENT, type OfferUpdatedEvent } from './product-catalog.constants';

/** Oferta guardada con su producto y variante, si el matching los encontró. */
export interface SavedOffer {
  id: string;
  productId: string | null;
  variantId: string | null;
}

/** Choque de clave única (dos búsquedas creando el mismo producto a la vez). */
const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';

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
    private readonly matching: ProductMatchingService,
  ) {}

  /**
   * Inserta o actualiza las ofertas y les asigna producto (matching). Devuelve
   * `offerKey → SavedOffer`. Si una oferta falla al guardarse se registra y se omite: no debe
   * tumbar la búsqueda entera. Un choque de clave única se reintenta una vez.
   */
  async upsertOffers(
    offers: NormalizedOffer[],
    storeIds: ReadonlyMap<string, string>,
  ): Promise<Map<string, SavedOffer>> {
    const saved = new Map<string, SavedOffer>();
    for (const offer of offers) {
      const storeId = storeIds.get(offer.storeCode);
      if (!storeId) continue;
      try {
        let result: SavedOffer;
        try {
          result = await this.upsertOne(offer, storeId);
        } catch (error) {
          if (!isUniqueViolation(error)) throw error;
          result = await this.upsertOne(offer, storeId);
        }
        saved.set(offerKey(offer.storeCode, offer.externalId), result);
      } catch (error) {
        this.logger.error(
          { err: error, storeCode: offer.storeCode, externalId: offer.externalId },
          'No se pudo guardar una oferta',
        );
      }
    }
    return saved;
  }

  private async upsertOne(offer: NormalizedOffer, storeId: string): Promise<SavedOffer> {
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
      const match = await this.matching.matchOffer(tx, offer, row.id, storeId);
      return {
        id: row.id,
        productId: match?.productId ?? null,
        variantId: match?.variantId ?? null,
      };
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
    return saved;
  }

  /**
   * Recalcula equivalentes y alternativas de estos productos. Pensado para correr después de
   * responder: los errores se registran y no se propagan.
   */
  refreshRelationsInBackground(productIds: readonly string[]): void {
    if (productIds.length === 0) return;
    this.matching.refreshRelations(productIds).catch((error: unknown) => {
      this.logger.error({ err: error }, 'No se pudieron recalcular las relaciones');
    });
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

  /**
   * Historial de una oferta en los últimos `days` días (Fase 11). Incluye el último cambio
   * anterior al periodo como punto de partida, para que el gráfico no empiece vacío.
   */
  async getPriceHistory(offerId: string, days: number): Promise<PriceHistory | null> {
    const offer = await this.prisma.productOffer.findUnique({
      where: { id: offerId },
      select: { price: true, currency: true },
    });
    if (!offer) return null;
    const since = new Date(Date.now() - days * 86_400_000);
    const [before, rows] = await Promise.all([
      this.prisma.priceHistory.findFirst({
        where: { offerId, recordedAt: { lt: since } },
        orderBy: { recordedAt: 'desc' },
      }),
      this.prisma.priceHistory.findMany({
        where: { offerId, recordedAt: { gte: since } },
        orderBy: { recordedAt: 'asc' },
        take: 1000,
      }),
    ]);
    const points = [...(before ? [{ ...before, recordedAt: since }] : []), ...rows].map((row) => ({
      at: row.recordedAt.toISOString(),
      price: row.price.toNumber(),
      originalPrice: row.originalPrice?.toNumber() ?? null,
      availability: availabilityFromDb(row.availability),
    }));
    const current = offer.price.toNumber();
    const prices = [...points.map((point) => point.price), current];
    const min = Math.min(...prices);
    return {
      offerId,
      currency: offer.currency,
      days,
      points,
      stats: {
        current,
        min,
        max: Math.max(...prices),
        isLowest: points.length >= 2 && current <= min,
      },
    };
  }
}
