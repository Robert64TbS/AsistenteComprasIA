import { HttpStatus, Injectable, type OnModuleInit } from '@nestjs/common';
import { MAX_PRICE_ALERTS, type PriceAlert } from '@asistente-compras/shared';
import { DomainError } from '../../common/errors/domain-error';
import { formatMoney } from '../../common/format/money';
import { DomainEventsService } from '../../infrastructure/events/domain-events.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import {
  OFFER_UPDATED_EVENT,
  ProductCatalogService,
  type OfferUpdatedEvent,
} from '../product-catalog';
import { NotificationsService } from './notifications.service';

/**
 * Alertas de precio (Fase 11). Se evalúan cuando una oferta cambia (`offer.updated`, lo emite
 * el catálogo al guardar). Cada alerta avisa una sola vez: queda inactiva hasta que el usuario
 * la vuelva a guardar. Nunca avisa por una oferta agotada.
 */
@Injectable()
export class AlertsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: ProductCatalogService,
    private readonly notifications: NotificationsService,
    private readonly events: DomainEventsService,
  ) {}

  onModuleInit(): void {
    this.events.on<OfferUpdatedEvent>(OFFER_UPDATED_EVENT, (event) =>
      this.evaluateOffer(event.offerId).then(() => undefined),
    );
  }

  async list(userId: string): Promise<PriceAlert[]> {
    const rows = await this.prisma.priceAlert.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: MAX_PRICE_ALERTS,
    });
    const offers = new Map(
      (await this.catalog.getSummaries(rows.map((row) => row.offerId))).map((o) => [o.id, o]),
    );
    return rows.flatMap((row) => {
      const offer = offers.get(row.offerId);
      if (!offer) return [];
      return [
        {
          offer,
          targetPrice: row.targetPrice.toNumber(),
          priceAtSet: row.priceAtSet.toNumber(),
          active: row.active,
          triggeredAt: row.triggeredAt?.toISOString() ?? null,
          createdAt: row.createdAt.toISOString(),
        },
      ];
    });
  }

  /** Crea o reactiva la alerta del usuario sobre la oferta. */
  async upsert(userId: string, offerId: string, targetPrice: number): Promise<PriceAlert> {
    const [offer] = await this.catalog.getSummaries([offerId]);
    if (!offer) {
      throw new DomainError('OFFER_NOT_FOUND', 'La oferta no existe', HttpStatus.NOT_FOUND);
    }
    if (targetPrice >= offer.price) {
      throw new DomainError(
        'ALERT_TARGET_REACHED',
        `La oferta ya cuesta ${formatMoney(offer.price, offer.currency)}. Elige un precio menor.`,
        HttpStatus.BAD_REQUEST,
      );
    }
    const existing = await this.prisma.priceAlert.findUnique({
      where: { userId_offerId: { userId, offerId } },
      select: { id: true },
    });
    if (!existing) {
      const count = await this.prisma.priceAlert.count({ where: { userId } });
      if (count >= MAX_PRICE_ALERTS) {
        throw new DomainError(
          'ALERT_LIMIT',
          `Puedes tener hasta ${MAX_PRICE_ALERTS} alertas. Borra alguna para crear otra.`,
          HttpStatus.BAD_REQUEST,
        );
      }
    }
    const data = { targetPrice, priceAtSet: offer.price, active: true, triggeredAt: null };
    const row = await this.prisma.priceAlert.upsert({
      where: { userId_offerId: { userId, offerId } },
      create: { userId, offerId, ...data },
      update: data,
    });
    return {
      offer,
      targetPrice: row.targetPrice.toNumber(),
      priceAtSet: row.priceAtSet.toNumber(),
      active: row.active,
      triggeredAt: null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async remove(userId: string, offerId: string): Promise<void> {
    await this.prisma.priceAlert.deleteMany({ where: { userId, offerId } });
  }

  /** Dispara las alertas activas de la oferta cuyo precio objetivo ya se alcanzó. Devuelve cuántas. */
  async evaluateOffer(offerId: string): Promise<number> {
    const offer = await this.prisma.productOffer.findUnique({
      where: { id: offerId },
      select: {
        title: true,
        price: true,
        currency: true,
        availability: true,
        store: { select: { name: true } },
      },
    });
    if (!offer || offer.availability === 'OUT_OF_STOCK') return 0;
    const alerts = await this.prisma.priceAlert.findMany({
      where: { offerId, active: true, targetPrice: { gte: offer.price } },
      select: { id: true, userId: true, targetPrice: true },
    });
    let fired = 0;
    for (const alert of alerts) {
      const price = offer.price.toNumber();
      const done = await this.prisma.$transaction(async (tx) => {
        // Condicional: si dos eventos llegan juntos, solo uno dispara la alerta.
        const { count } = await tx.priceAlert.updateMany({
          where: { id: alert.id, active: true },
          data: { active: false, triggeredAt: new Date() },
        });
        if (count === 0) return false;
        await this.notifications.create(tx, {
          userId: alert.userId,
          type: 'PRICE_ALERT',
          offerId,
          title: `Bajó de precio: ${offer.title}`.slice(0, 200),
          body:
            `Ahora cuesta ${formatMoney(price, offer.currency)} en ${offer.store.name} ` +
            `(tu alerta era ${formatMoney(alert.targetPrice.toNumber(), offer.currency)}).`,
        });
        return true;
      });
      if (done) fired++;
    }
    return fired;
  }
}
