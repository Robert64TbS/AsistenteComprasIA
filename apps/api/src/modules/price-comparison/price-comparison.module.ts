import { Module } from '@nestjs/common';
import { ProductCatalogModule } from '../product-catalog/product-catalog.module';
import { CompareController } from './compare.controller';
import { PriceComparisonService } from './price-comparison.service';

@Module({
  imports: [ProductCatalogModule],
  controllers: [CompareController],
  providers: [PriceComparisonService],
  exports: [PriceComparisonService],
})
export class PriceComparisonModule {}
