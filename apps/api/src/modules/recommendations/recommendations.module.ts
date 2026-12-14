import { Module } from '@nestjs/common';
import { ProductCatalogModule } from '../product-catalog';
import { RecommendationsController } from './recommendations.controller';
import { RecommendationsService } from './recommendations.service';

/** Recomendaciones a partir de favoritos (Fase 11). */
@Module({
  imports: [ProductCatalogModule],
  controllers: [RecommendationsController],
  providers: [RecommendationsService],
})
export class RecommendationsModule {}
