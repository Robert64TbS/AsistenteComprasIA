import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module';
import { ProductCatalogModule } from '../product-catalog/product-catalog.module';
import { ProductSearchService } from './product-search.service';
import { SearchController } from './search.controller';

@Module({
  imports: [IntegrationsModule, ProductCatalogModule],
  controllers: [SearchController],
  providers: [ProductSearchService],
  exports: [ProductSearchService],
})
export class ProductSearchModule {}
