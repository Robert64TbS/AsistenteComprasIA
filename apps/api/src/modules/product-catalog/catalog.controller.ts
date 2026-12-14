import { Controller, Get, HttpStatus, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import {
  OfferIdsQuerySchema,
  PriceHistoryQuerySchema,
  type CategorySummary,
  type OfferSummary,
  type PriceHistory,
  type StoreSummary,
} from '@asistente-compras/shared';
import { DomainError } from '../../common/errors/domain-error';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { StoreProviderRegistry } from '../integrations';
import { ProductCatalogService } from './product-catalog.service';

/** Lectura pública del catálogo (D3: sin login). */
@Controller()
export class CatalogController {
  constructor(
    private readonly catalog: ProductCatalogService,
    private readonly registry: StoreProviderRegistry,
    private readonly prisma: PrismaService,
  ) {}

  /** Para repintar tarjetas (p. ej. al recargar el chat) sin depender del texto de la IA. */
  @Get('offers')
  async getMany(
    @Query(new ZodValidationPipe(OfferIdsQuerySchema)) query: { ids: string[] },
  ): Promise<OfferSummary[]> {
    return this.catalog.getSummaries(query.ids);
  }

  @Get('offers/:id')
  async getOne(@Param('id', ParseUUIDPipe) id: string): Promise<OfferSummary> {
    const [offer] = await this.catalog.getSummaries([id]);
    if (!offer)
      throw new DomainError('OFFER_NOT_FOUND', 'La oferta no existe', HttpStatus.NOT_FOUND);
    return offer;
  }

  @Get('offers/:id/price-history')
  async priceHistory(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(PriceHistoryQuerySchema)) query: { days: number },
  ): Promise<PriceHistory> {
    const history = await this.catalog.getPriceHistory(id, query.days);
    if (!history)
      throw new DomainError('OFFER_NOT_FOUND', 'La oferta no existe', HttpStatus.NOT_FOUND);
    return history;
  }

  @Get('stores')
  async stores(): Promise<StoreSummary[]> {
    const stores = await this.registry.listStores();
    return stores
      .filter((store) => this.registry.isVisible(store))
      .map((store) => ({
        code: store.code,
        name: store.name,
        websiteUrl: store.websiteUrl,
        status: store.integrationStatus.toLowerCase() as StoreSummary['status'],
        notes: store.notes,
      }));
  }

  @Get('categories')
  async categories(): Promise<CategorySummary[]> {
    const categories = await this.prisma.category.findMany({
      select: { slug: true, name: true, parent: { select: { slug: true } } },
      orderBy: { slug: 'asc' },
    });
    return categories.map((category) => ({
      slug: category.slug,
      name: category.name,
      parentSlug: category.parent?.slug ?? null,
    }));
  }
}
