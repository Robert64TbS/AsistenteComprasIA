import { Injectable } from '@nestjs/common';
import type { Recommendation } from '@asistente-compras/shared';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { ProductCatalogService } from '../product-catalog';
import { formatMoney } from '../../common/format/money';

const MAX_RECOMMENDATIONS = 8;
/** Solo se recomiendan ofertas consultadas en la tienda hace poco. */
const FRESH_DAYS = 7;

interface Candidate {
  offerId: string;
  reason: string;
  basedOnOfferId: string;
  rank: number;
}

/**
 * Recomendaciones a partir de los favoritos (Fase 11), sin IA y explicables:
 * 1. el mismo producto más barato en otra tienda (mismo `productId`);
 * 2. productos equivalentes o alternativos (`ProductRelation`), su oferta más barata.
 * Nunca se recomienda algo agotado, viejo o que ya está en favoritos.
 */
@Injectable()
export class RecommendationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: ProductCatalogService,
  ) {}

  async forUser(userId: string): Promise<Recommendation[]> {
    const favorites = await this.prisma.favorite.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: {
        offer: {
          select: { id: true, title: true, productId: true, price: true, currency: true },
        },
      },
    });
    const excluded = new Set(favorites.map((favorite) => favorite.offer.id));
    const freshSince = new Date(Date.now() - FRESH_DAYS * 86_400_000);
    const available = {
      availability: { not: 'OUT_OF_STOCK' as const },
      fetchedAt: { gte: freshSince },
    };
    const candidates: Candidate[] = [];

    for (const { offer: favorite } of favorites) {
      if (!favorite.productId) continue;

      const cheaper = await this.prisma.productOffer.findFirst({
        where: {
          ...available,
          productId: favorite.productId,
          currency: favorite.currency,
          price: { lt: favorite.price },
          id: { notIn: [...excluded] },
        },
        orderBy: { price: 'asc' },
        select: { id: true, price: true, store: { select: { name: true } } },
      });
      if (cheaper) {
        const saving = favorite.price.toNumber() - cheaper.price.toNumber();
        candidates.push({
          offerId: cheaper.id,
          basedOnOfferId: favorite.id,
          rank: 0,
          reason: `El mismo producto que guardaste, ${formatMoney(saving, favorite.currency)} más barato en ${cheaper.store.name}.`,
        });
      }

      const relations = await this.prisma.productRelation.findMany({
        where: {
          OR: [{ fromProductId: favorite.productId }, { toProductId: favorite.productId }],
        },
        orderBy: { confidence: 'desc' },
        take: 5,
      });
      for (const relation of relations) {
        const otherId =
          relation.fromProductId === favorite.productId
            ? relation.toProductId
            : relation.fromProductId;
        const offer = await this.prisma.productOffer.findFirst({
          where: {
            ...available,
            productId: otherId,
            currency: favorite.currency,
            id: { notIn: [...excluded] },
          },
          orderBy: { price: 'asc' },
          select: { id: true },
        });
        if (!offer) continue;
        const kind = relation.type === 'EQUIVALENT' ? 'Equivalente' : 'Alternativa';
        candidates.push({
          offerId: offer.id,
          basedOnOfferId: favorite.id,
          rank: relation.type === 'EQUIVALENT' ? 1 : 2,
          reason: `${kind} a "${favorite.title}", que guardaste.`,
        });
      }
    }

    const seen = new Set<string>();
    const chosen = candidates
      .sort((a, b) => a.rank - b.rank)
      .filter((candidate) => {
        if (seen.has(candidate.offerId) || excluded.has(candidate.offerId)) return false;
        seen.add(candidate.offerId);
        return true;
      })
      .slice(0, MAX_RECOMMENDATIONS);
    const offers = new Map(
      (await this.catalog.getSummaries(chosen.map((c) => c.offerId))).map((o) => [o.id, o]),
    );
    return chosen.flatMap((candidate) => {
      const offer = offers.get(candidate.offerId);
      return offer
        ? [{ offer, reason: candidate.reason, basedOnOfferId: candidate.basedOnOfferId }]
        : [];
    });
  }
}
