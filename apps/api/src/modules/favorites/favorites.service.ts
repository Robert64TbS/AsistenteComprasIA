import { HttpStatus, Injectable } from '@nestjs/common';
import { MAX_FAVORITES, type FavoriteItem } from '@asistente-compras/shared';
import { DomainError } from '../../common/errors/domain-error';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { ProductCatalogService } from '../product-catalog/product-catalog.service';

const round = (value: number) => Math.round(value * 100) / 100;

/** Favoritos de cada usuario. Guarda el precio del momento para mostrar si cambió. */
@Injectable()
export class FavoritesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: ProductCatalogService,
  ) {}

  async list(userId: string): Promise<FavoriteItem[]> {
    const rows = await this.prisma.favorite.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: MAX_FAVORITES,
    });
    const offers = new Map(
      (await this.catalog.getSummaries(rows.map((row) => row.offerId))).map((o) => [o.id, o]),
    );
    return rows.flatMap((row) => {
      const offer = offers.get(row.offerId);
      if (!offer) return [];
      const priceAtSave = Number(row.priceAtSave);
      return [
        {
          offer,
          priceAtSave,
          priceDiff: round(offer.price - priceAtSave),
          savedAt: row.createdAt.toISOString(),
        },
      ];
    });
  }

  /** Idempotente: guardar dos veces no cambia el precio de referencia. */
  async add(userId: string, offerId: string): Promise<void> {
    const [offer] = await this.catalog.getSummaries([offerId]);
    if (!offer) {
      throw new DomainError('OFFER_NOT_FOUND', 'La oferta no existe', HttpStatus.NOT_FOUND);
    }
    const exists = await this.prisma.favorite.findUnique({
      where: { userId_offerId: { userId, offerId } },
      select: { offerId: true },
    });
    if (exists) return;
    const count = await this.prisma.favorite.count({ where: { userId } });
    if (count >= MAX_FAVORITES) {
      throw new DomainError(
        'FAVORITES_LIMIT',
        `Puedes guardar hasta ${String(MAX_FAVORITES)} favoritos`,
        HttpStatus.CONFLICT,
      );
    }
    await this.prisma.favorite.upsert({
      where: { userId_offerId: { userId, offerId } },
      create: { userId, offerId, priceAtSave: offer.price },
      update: {},
    });
  }

  async remove(userId: string, offerId: string): Promise<void> {
    await this.prisma.favorite.deleteMany({ where: { userId, offerId } });
  }
}
